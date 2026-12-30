/**
 * OpenSSH Port Forwarding Manager (-L / -R / -D), Multi-Hop Jump Host (-F),
 * Loopback HTTP/SOCKS5 Proxy Bridge Lifecycle, Bounded Reconnect & Clean PID Reaping.
 *
 * Security invariants:
 * - Always executes native OpenSSH (`ssh.exe`) via `spawn(sshBin, args, { shell: false })`.
 * - Never writes passwords/proxy secrets to temp `-F` config files or command lines.
 * - Locks ephemeral `-F` config files strictly to the current user (`0o600` + Windows `icacls`).
 * - Redacts stderr output before storing/emitting error messages.
 * - Reaps entire `ssh.exe` process trees (including `-J` children) on stop, session exit, or quit.
 */
import crypto from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  buildSshTunnelArgs,
  classifySshTunnelFailure,
  formatForwardSpecLabel,
  generateJumpHostSshConfig,
  redactSessionLogText,
  TunnelReconnectStateMachine,
  validateBindAddress,
  validateForwardHost,
  validatePortNumber,
  type PortForwardMode,
  type PortForwardRule,
  type PortForwardRuntimeState,
} from '@termi/shared';
import type { ConnectionVaultService } from './connection-vault.js';
import { LoopbackProxyBridge } from './proxy-bridge.js';

export interface PortForwardStateSnapshot {
  rules: PortForwardRule[];
  runtimes: Record<string, PortForwardRuntimeState>;
}

export interface UpsertPortForwardInput {
  id?: string;
  name: string;
  hostId: string;
  mode: PortForwardMode;
  bindAddress?: string;
  localPort: number;
  remoteHost?: string;
  remotePort?: number;
  autoReconnect?: boolean;
  maxReconnectAttempts?: number;
  linkedSessionId?: string | null;
}

export interface PreparedSshLaunch {
  runtimeId: string;
  hostName: string;
  port: number;
  user?: string;
  identityFile?: string;
  certificateFile?: string;
  proxyJump?: string;
  forwardAgent: boolean;
  configFile?: string;
  targetAlias?: string;
  hostKeyAlias?: string;
  connectHostOverride?: string;
  connectPortOverride?: number;
}

interface ActiveTunnelHandle {
  rule: PortForwardRule;
  child: ChildProcess | null;
  bridge: LoopbackProxyBridge | null;
  tempConfigPath: string | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  machine: TunnelReconnectStateMachine;
  state: PortForwardRuntimeState;
  stopping: boolean;
  stderrBuf: string;
  knownHostsOverride?: string;
  linkedSessionId?: string | null;
}

interface InteractiveRuntimeHandle {
  bridge: LoopbackProxyBridge | null;
  tempConfigPath: string | null;
}

function resolveOpenSshBinary(): string {
  if (process.platform === 'win32') {
    const systemPath = path.join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'OpenSSH',
      'ssh.exe'
    );
    if (fs.existsSync(systemPath)) return systemPath;
    return 'ssh.exe';
  }
  return 'ssh';
}

function lockTempFileToCurrentUser(filePath: string): void {
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {}
  if (process.platform === 'win32') {
    try {
      const user = os.userInfo().username;
      execFileSync('icacls.exe', [filePath, '/inheritance:r', '/grant:r', `${user}:F`], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {}
  }
}

function killProcessTree(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null || child.killed) {
    return Promise.resolve();
  }
  const pid = child.pid;
  return new Promise((resolve) => {
    let settled = false;
    let escalateTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (escalateTimer) clearTimeout(escalateTimer);
      resolve();
    };
    child.once('close', finish);
    child.once('exit', finish);
    const timer = setTimeout(finish, 2500);

    try {
      if (process.platform === 'win32' && pid && pid > 0) {
        execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
      } else if (pid && pid > 0) {
        try {
          process.kill(-pid, 'SIGTERM');
        } catch {
          child.kill('SIGTERM');
        }
        escalateTimer = setTimeout(() => {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            try {
              child.kill('SIGKILL');
            } catch {}
          }
        }, 400);
        escalateTimer.unref?.();
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      try {
        child.kill();
      } catch {}
    }
  });
}

function probeLocalPortAvailable(bindAddress: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    const host = bindAddress.trim() === '*' ? '0.0.0.0' : bindAddress.trim() || '127.0.0.1';
    srv.once('error', () => resolve(false));
    srv.listen(port, host, () => {
      srv.close(() => resolve(true));
    });
  });
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(5).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export class PortForwardManagerService {
  private readonly rulesPath: string | null;
  private readonly runtimeDir: string;
  private readonly sshBin: string;
  private readonly knownHostsOverride?: string;
  private readonly reconnectBaseDelayMs: number;
  private onStateChanged?: (snapshot: PortForwardStateSnapshot) => void;

  private rules: PortForwardRule[] = [];
  private readonly handles = new Map<string, ActiveTunnelHandle>();
  private readonly interactiveRuntimes = new Map<string, InteractiveRuntimeHandle>();

  constructor(
    storageDir: string | undefined,
    private readonly vault: ConnectionVaultService,
    opts?: {
      sshBin?: string;
      knownHostsOverride?: string;
      reconnectBaseDelayMs?: number;
      onStateChanged?: (snapshot: PortForwardStateSnapshot) => void;
    }
  ) {
    this.rulesPath = storageDir ? path.join(storageDir, 'port-forwards.json') : null;
    this.runtimeDir = storageDir
      ? path.join(storageDir, 'ssh-runtime')
      : path.join(os.tmpdir(), 'termi-ssh-runtime');
    this.sshBin = opts?.sshBin ?? resolveOpenSshBinary();
    this.knownHostsOverride = opts?.knownHostsOverride;
    this.reconnectBaseDelayMs = opts?.reconnectBaseDelayMs ?? 1000;
    this.onStateChanged = opts?.onStateChanged;
    this.loadRules();
  }

  public setOnStateChanged(cb: (snapshot: PortForwardStateSnapshot) => void): void {
    this.onStateChanged = cb;
  }

  private loadRules(): void {
    if (!this.rulesPath || !fs.existsSync(this.rulesPath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.rulesPath, 'utf8'));
      if (Array.isArray(parsed?.rules)) {
        this.rules = parsed.rules as PortForwardRule[];
      }
    } catch {
      this.rules = [];
    }
  }

  private saveRules(): void {
    if (!this.rulesPath) return;
    atomicWriteJson(this.rulesPath, { schemaVersion: 1, rules: this.rules });
  }

  private buildRuntimeSnapshot(rule: PortForwardRule): PortForwardRuntimeState {
    const existing = this.handles.get(rule.id);
    if (existing) {
      return { ...existing.state };
    }
    return {
      ruleId: rule.id,
      status: 'stopped',
      pid: null,
      reconnectAttempts: 0,
      maxReconnectAttempts: rule.maxReconnectAttempts,
      nextRetryDelayMs: null,
      errorKind: null,
      errorMessage: null,
      activeBindLabel: formatForwardSpecLabel(rule),
    };
  }

  public getState(): PortForwardStateSnapshot {
    const runtimes: Record<string, PortForwardRuntimeState> = {};
    for (const rule of this.rules) {
      runtimes[rule.id] = this.buildRuntimeSnapshot(rule);
    }
    return {
      rules: this.rules.map((r) => ({ ...r })),
      runtimes,
    };
  }

  public exportSyncRules(): PortForwardRule[] {
    return this.rules.map((r) => ({ ...r, linkedSessionId: null }));
  }

  public applySyncRules(rules: PortForwardRule[]): void {
    this.rules = rules.map((r) => ({ ...r }));
    this.saveRules();
    this.emit();
  }

  private emit(): void {
    this.onStateChanged?.(this.getState());
  }

  public upsertRule(
    input: UpsertPortForwardInput
  ): { ok: true; data: PortForwardRule } | { ok: false; error: string } {
    const name = input.name.trim();
    if (!name) return { ok: false, error: 'Tunnel name is required.' };
    if (!this.vault.getHostById(input.hostId)) {
      return { ok: false, error: `Host "${input.hostId}" not found.` };
    }
    const bindRes = validateBindAddress(input.bindAddress ?? '127.0.0.1');
    if (!bindRes.ok) return bindRes;
    const lpRes = validatePortNumber(input.localPort);
    if (!lpRes.ok) return lpRes;

    let remoteHost: string | undefined;
    let remotePort: number | undefined;
    if (input.mode !== 'dynamic') {
      const rhRes = validateForwardHost(input.remoteHost ?? '127.0.0.1');
      if (!rhRes.ok) return rhRes;
      const rpRes = validatePortNumber(input.remotePort ?? input.localPort);
      if (!rpRes.ok) return rpRes;
      remoteHost = rhRes.value;
      remotePort = rpRes.value;
    }

    const id = input.id?.trim() || `pf-${crypto.randomUUID().slice(0, 12)}`;
    const idx = this.rules.findIndex((r) => r.id === id);
    const now = new Date().toISOString();
    const record: PortForwardRule = {
      id,
      name: name.slice(0, 80),
      hostId: input.hostId,
      mode: input.mode,
      bindAddress: bindRes.value,
      localPort: lpRes.value,
      remoteHost,
      remotePort,
      autoReconnect: input.autoReconnect ?? true,
      maxReconnectAttempts: Math.min(10, Math.max(1, input.maxReconnectAttempts ?? 5)),
      linkedSessionId: input.linkedSessionId ?? (idx >= 0 ? this.rules[idx].linkedSessionId : null),
      createdAt: idx >= 0 ? this.rules[idx].createdAt : now,
      updatedAt: now,
    };

    if (idx >= 0) this.rules[idx] = record;
    else this.rules.push(record);
    this.saveRules();
    this.emit();
    return { ok: true, data: record };
  }

  public async deleteRule(ruleId: string): Promise<{ ok: boolean; error?: string }> {
    const idx = this.rules.findIndex((r) => r.id === ruleId);
    if (idx < 0) return { ok: false, error: `Rule "${ruleId}" not found.` };
    await this.stopTunnel(ruleId);
    this.rules.splice(idx, 1);
    this.handles.delete(ruleId);
    this.saveRules();
    this.emit();
    return { ok: true };
  }

  public getTrackedPids(): number[] {
    const pids: number[] = [];
    for (const h of this.handles.values()) {
      if (h.state.pid && h.state.pid > 0) pids.push(h.state.pid);
    }
    return pids;
  }

  private writeTempConfig(prefix: string, configText: string): string {
    fs.mkdirSync(this.runtimeDir, { recursive: true });
    const filePath = path.join(this.runtimeDir, `${prefix}-${crypto.randomBytes(5).toString('hex')}.conf`);
    fs.writeFileSync(filePath, configText, { encoding: 'utf8', mode: 0o600 });
    lockTempFileToCurrentUser(filePath);
    return filePath;
  }

  private cleanupFile(filePath: string | null): void {
    if (!filePath) return;
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {}
  }

  public async startTunnel(
    ruleId: string,
    overrides?: { knownHostsFile?: string; linkedSessionId?: string }
  ): Promise<{ ok: boolean; state: PortForwardRuntimeState }> {
    const rule = this.rules.find((r) => r.id === ruleId);
    if (!rule) {
      return {
        ok: false,
        state: {
          ruleId,
          status: 'error',
          pid: null,
          reconnectAttempts: 0,
          maxReconnectAttempts: 5,
          nextRetryDelayMs: null,
          errorKind: 'config-invalid',
          errorMessage: `Port forward rule "${ruleId}" not found.`,
          activeBindLabel: '',
        },
      };
    }

    await this.stopTunnel(ruleId);

    const handle: ActiveTunnelHandle = {
      rule,
      child: null,
      bridge: null,
      tempConfigPath: null,
      retryTimer: null,
      machine: new TunnelReconnectStateMachine(rule.maxReconnectAttempts, this.reconnectBaseDelayMs),
      state: {
        ruleId: rule.id,
        status: 'starting',
        pid: null,
        reconnectAttempts: 0,
        maxReconnectAttempts: rule.maxReconnectAttempts,
        nextRetryDelayMs: null,
        errorKind: null,
        errorMessage: null,
        activeBindLabel: formatForwardSpecLabel(rule),
      },
      stopping: false,
      stderrBuf: '',
      knownHostsOverride: overrides?.knownHostsFile ?? this.knownHostsOverride,
      linkedSessionId: overrides?.linkedSessionId ?? rule.linkedSessionId,
    };
    this.handles.set(rule.id, handle);
    this.emit();

    await this.launchAttempt(handle);
    return {
      ok: handle.state.status === 'active' || handle.state.status === 'starting',
      state: { ...handle.state },
    };
  }

  private async launchAttempt(handle: ActiveTunnelHandle): Promise<void> {
    if (handle.stopping) return;
    handle.machine.onStarting();
    handle.stderrBuf = '';
    handle.state.status = 'starting';
    handle.state.errorKind = null;
    handle.state.errorMessage = null;
    handle.state.nextRetryDelayMs = null;
    this.emit();

    const { rule } = handle;
    // Fast pre-flight bind check for local/dynamic tunnels to detect EADDRINUSE deterministically
    if (rule.mode === 'local' || rule.mode === 'dynamic') {
      const available = await probeLocalPortAvailable(rule.bindAddress, rule.localPort);
      if (!available) {
        this.handleFailure(
          handle,
          'port-in-use',
          `Local port ${rule.bindAddress}:${rule.localPort} is already in use (EADDRINUSE).`
        );
        return;
      }
    }

    const chainRes = this.vault.resolveJumpChainForHost(rule.hostId);
    if (!chainRes.ok) {
      this.handleFailure(handle, 'config-invalid', chainRes.error);
      return;
    }

    const { target, hops, effective, proxyPassword } = chainRes.data;
    const knownHostsFile = handle.knownHostsOverride ?? effective.knownHostsFile;

    let bridgePort: number | undefined;
    if (effective.proxy && effective.proxy.type !== 'none') {
      try {
        const firstHop = hops.length > 0 ? hops[0] : target;
        const bridge = new LoopbackProxyBridge(
          effective.proxy,
          proxyPassword,
          firstHop.hostName,
          firstHop.port
        );
        const ep = await bridge.start();
        handle.bridge = bridge;
        bridgePort = ep.port;
      } catch (err) {
        this.handleFailure(
          handle,
          'proxy-failed',
          err instanceof Error ? err.message : 'Failed to start loopback proxy bridge'
        );
        return;
      }
    }

    let configFile: string | undefined;
    let targetAlias: string | undefined;
    if (hops.length > 0 || bridgePort !== undefined) {
      const cfg = generateJumpHostSshConfig({
        hops,
        target,
        forwardAgent: effective.forwardAgent,
        knownHostsFile,
        firstHopBridgePort: bridgePort,
      });
      if (!cfg.ok) {
        await handle.bridge?.close();
        handle.bridge = null;
        this.handleFailure(handle, 'config-invalid', cfg.error);
        return;
      }
      configFile = this.writeTempConfig(`pf-${rule.id}`, cfg.configText);
      handle.tempConfigPath = configFile;
      targetAlias = cfg.targetAlias;
    }

    let args: string[];
    try {
      args = buildSshTunnelArgs({
        hostName: target.hostName,
        port: target.port,
        user: target.user,
        identityFile: target.identityFile,
        certificateFile: target.certificateFile,
        knownHostsFile,
        mode: rule.mode,
        bindAddress: rule.bindAddress,
        localPort: rule.localPort,
        remoteHost: rule.remoteHost,
        remotePort: rule.remotePort,
        proxyJump: hops.length === 0 ? effective.proxyJump : undefined,
        forwardAgent: effective.forwardAgent,
        configFile,
        targetAlias,
        batchMode: true,
        verbose: true,
      });
    } catch (err) {
      await handle.bridge?.close();
      handle.bridge = null;
      this.cleanupFile(handle.tempConfigPath);
      handle.tempConfigPath = null;
      this.handleFailure(handle, 'config-invalid', err instanceof Error ? err.message : String(err));
      return;
    }

    let child: ChildProcess;
    try {
      child = spawn(this.sshBin, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      await handle.bridge?.close();
      handle.bridge = null;
      this.cleanupFile(handle.tempConfigPath);
      handle.tempConfigPath = null;
      this.handleFailure(handle, 'unknown', err instanceof Error ? err.message : String(err));
      return;
    }

    handle.child = child;
    handle.state.pid = child.pid ?? null;
    this.emit();

    const markActive = () => {
      if (handle.stopping || handle.state.status === 'active') return;
      handle.machine.onActive();
      handle.state.status = 'active';
      handle.state.reconnectAttempts = 0;
      handle.state.nextRetryDelayMs = null;
      handle.state.errorKind = null;
      handle.state.errorMessage = null;
      handle.state.startedAt = new Date().toISOString();
      this.emit();
    };

    const onStderr = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      handle.stderrBuf = (handle.stderrBuf + text).slice(-16_384);
      const lower = handle.stderrBuf.toLowerCase();
      if (
        lower.includes('entering interactive session') ||
        lower.includes('local connections to') ||
        lower.includes('allocated port') ||
        lower.includes('remote forward success') ||
        lower.includes('forwarding listen')
      ) {
        markActive();
      }
    };
    child.stderr?.on('data', onStderr);

    await new Promise<void>((resolve) => {
      let resolved = false;
      const done = () => {
        if (resolved) return;
        resolved = true;
        clearTimeout(startupTimer);
        resolve();
      };

      const startupTimer = setTimeout(() => {
        // Still running without early exit -> mark active if ssh didn't fail
        if (child.exitCode === null && !handle.stopping) {
          markActive();
        }
        done();
      }, 2200);

      child.stderr?.on('data', () => {
        if (handle.state.status === 'active') done();
      });

      child.once('error', async (err) => {
        handle.child = null;
        handle.state.pid = null;
        await handle.bridge?.close();
        handle.bridge = null;
        this.cleanupFile(handle.tempConfigPath);
        handle.tempConfigPath = null;
        if (!handle.stopping) {
          this.handleFailure(handle, 'unknown', err.message);
        }
        done();
      });

      child.once('close', async (code) => {
        handle.child = null;
        handle.state.pid = null;
        await handle.bridge?.close();
        handle.bridge = null;
        this.cleanupFile(handle.tempConfigPath);
        handle.tempConfigPath = null;
        if (!handle.stopping) {
          const kind = classifySshTunnelFailure(handle.stderrBuf, code);
          const scrubbed = redactSessionLogText(handle.stderrBuf).text.trim().split('\n').slice(-3).join(' | ');
          this.handleFailure(handle, kind, scrubbed || `SSH tunnel exited with code ${String(code)}`);
        }
        done();
      });
    });
  }

  private handleFailure(
    handle: ActiveTunnelHandle,
    kind: PortForwardRuntimeState['errorKind'] & string,
    message: string
  ): void {
    const res = handle.machine.onFailure(kind, handle.rule.autoReconnect);
    const ms = handle.machine.getState();
    handle.state.status = res.nextStatus;
    handle.state.errorKind = kind;
    handle.state.errorMessage = redactSessionLogText(message).text.slice(0, 320);
    handle.state.reconnectAttempts = ms.attempts;
    handle.state.nextRetryDelayMs = res.delayMs;
    handle.state.lastErrorAt = new Date().toISOString();
    this.emit();

    if (res.shouldRetry && res.delayMs !== null && !handle.stopping) {
      handle.retryTimer = setTimeout(() => {
        handle.retryTimer = null;
        void this.launchAttempt(handle);
      }, res.delayMs);
    }
  }

  public async stopTunnel(ruleId: string): Promise<void> {
    const handle = this.handles.get(ruleId);
    if (!handle) return;
    handle.stopping = true;
    if (handle.retryTimer) {
      clearTimeout(handle.retryTimer);
      handle.retryTimer = null;
    }
    const child = handle.child;
    handle.child = null;
    await killProcessTree(child);
    if (handle.bridge) {
      await handle.bridge.close();
      handle.bridge = null;
    }
    this.cleanupFile(handle.tempConfigPath);
    handle.tempConfigPath = null;
    handle.machine.onStopped();
    handle.state = {
      ...handle.state,
      status: 'stopped',
      pid: null,
      reconnectAttempts: 0,
      nextRetryDelayMs: null,
      errorKind: null,
      errorMessage: null,
    };
    this.emit();
  }

  public async stopTunnelsForSession(sessionId: string): Promise<void> {
    const toStop: string[] = [];
    for (const [id, h] of this.handles.entries()) {
      if (h.linkedSessionId === sessionId) {
        toStop.push(id);
      }
    }
    for (const id of toStop) {
      await this.stopTunnel(id);
    }
  }

  /**
   * Prepares ephemeral `-F` Jump Host config + optional loopback HTTP/SOCKS5 proxy bridge
   * for an interactive SSH terminal tab launched from `ConnectionsView`.
   */
  public async prepareInteractiveSshLaunch(
    hostId: string,
    opts?: { knownHostsFile?: string }
  ): Promise<{ ok: true; data: PreparedSshLaunch } | { ok: false; error: string }> {
    const chainRes = this.vault.resolveJumpChainForHost(hostId);
    if (!chainRes.ok) return { ok: false, error: chainRes.error };

    const { target, hops, effective, proxyPassword } = chainRes.data;
    const knownHostsFile = opts?.knownHostsFile ?? this.knownHostsOverride ?? effective.knownHostsFile;
    const runtimeId = `sshrt-${crypto.randomUUID().slice(0, 12)}`;

    let bridge: LoopbackProxyBridge | null = null;
    let bridgePort: number | undefined;
    if (effective.proxy && effective.proxy.type !== 'none') {
      const firstHop = hops.length > 0 ? hops[0] : target;
      bridge = new LoopbackProxyBridge(
        effective.proxy,
        proxyPassword,
        firstHop.hostName,
        firstHop.port
      );
      const ep = await bridge.start();
      bridgePort = ep.port;
    }

    let tempConfigPath: string | null = null;
    let targetAlias: string | undefined;
    if (hops.length > 0 || bridgePort !== undefined) {
      const cfg = generateJumpHostSshConfig({
        hops,
        target,
        forwardAgent: effective.forwardAgent,
        knownHostsFile,
        firstHopBridgePort: bridgePort,
      });
      if (!cfg.ok) {
        await bridge?.close();
        return { ok: false, error: cfg.error };
      }
      tempConfigPath = this.writeTempConfig(`ssh-${runtimeId}`, cfg.configText);
      targetAlias = cfg.targetAlias;
    }

    this.interactiveRuntimes.set(runtimeId, { bridge, tempConfigPath });
    return {
      ok: true,
      data: {
        runtimeId,
        hostName: target.hostName,
        port: target.port,
        user: target.user,
        identityFile: target.identityFile,
        certificateFile: target.certificateFile,
        proxyJump: hops.length === 0 ? effective.proxyJump : undefined,
        forwardAgent: effective.forwardAgent,
        configFile: tempConfigPath ?? undefined,
        targetAlias,
        hostKeyAlias: bridgePort !== undefined && hops.length === 0 ? target.hostName : undefined,
      },
    };
  }

  public async releaseInteractiveSshRuntime(runtimeId: string): Promise<void> {
    const rt = this.interactiveRuntimes.get(runtimeId);
    if (!rt) return;
    this.interactiveRuntimes.delete(runtimeId);
    if (rt.bridge) await rt.bridge.close();
    this.cleanupFile(rt.tempConfigPath);
  }

  public async disposeAll(): Promise<void> {
    const ruleIds = [...this.handles.keys()];
    await Promise.all(ruleIds.map((id) => this.stopTunnel(id)));

    const rtIds = [...this.interactiveRuntimes.keys()];
    await Promise.all(rtIds.map((id) => this.releaseInteractiveSshRuntime(id)));

    try {
      if (fs.existsSync(this.runtimeDir)) {
        for (const f of fs.readdirSync(this.runtimeDir)) {
          this.cleanupFile(path.join(this.runtimeDir, f));
        }
      }
    } catch {}
  }
}
