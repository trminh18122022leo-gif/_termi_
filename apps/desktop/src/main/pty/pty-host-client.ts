import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import {
  buildPtyHostPipeNameFromHashes,
  decodeTph1DataOut,
  decodeTph1ReplayChunk,
  encodeTph1Ack,
  encodeTph1Frame,
  encodeTph1Json,
  encodeTph1Resize,
  encodeTph1Write,
  isRemoteTransportCommand,
  Osc7501StreamParser,
  OscIntegrationParser,
  TerminalOutputShield,
  TPH1_MSG,
  Tph1AttachReadySchema,
  Tph1CloseOkSchema,
  Tph1ErrorSchema,
  Tph1FrameDecoder,
  Tph1HelloAckSchema,
  Tph1ListOkSchema,
  Tph1SessionExitSchema,
  Tph1ShutdownAckSchema,
  Tph1SpawnOkSchema,
  type PtyHostStatus,
  type ShellIntegrationCapability,
  type TerminalSessionInfo,
} from '@termi/shared';
import type { PlatformAdapter } from '@termi/platform';
import type { CredentialVaultService } from '../security/credentials.js';
import { resolveBundledConptyDir, type PtyDiagnostics, type PtyService, type PtyServiceCallbacks } from './pty-service.js';
import type { CreateSessionOptions, PtyBackend, PtyHostPolicyConfig, ReattachSnapshot } from './pty-backend.js';

const META_VERSION = 1;
const RPC_TIMEOUT_MS = 10_000;
const SHUTDOWN_TIMEOUT_MS = 3_000;
const PING_INTERVAL_MS = 30_000;

interface HostMetaFile {
  version: number;
  hostPid: number;
  pipeName: string;
  ilTag: 'm' | 'h';
  startedAt: number;
  exeSha256: string;
}

interface HostSessionRecord {
  info: TerminalSessionInfo;
  parser: OscIntegrationParser;
  osc7501: Osc7501StreamParser;
  liveShield: TerminalOutputShield;
  activeCommandLine: string;
  activeCommandStartedAt: number | null;
  lastSeq: bigint;
}

interface PendingRpc {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  replayChunks: Array<{ data: Uint8Array; seqStart: bigint; seqEnd: bigint }>;
}

export class PtyHostDisconnectedError extends Error {
  constructor(message = 'PTY Host disconnected unexpectedly.') {
    super(message);
    this.name = 'PtyHostDisconnectedError';
  }
}

export function resolvePtyHostBinaryPath(options?: {
  resourcesPath?: string;
  moduleDir?: string;
  cwd?: string;
}): string | null {
  if (process.platform !== 'win32') return null;
  const resourcesPath = options?.resourcesPath ?? (process.resourcesPath || '');
  const moduleDir = options?.moduleDir ?? __dirname;
  const cwd = options?.cwd ?? process.cwd();
  const candidates = [
    resourcesPath ? path.join(resourcesPath, 'pty-host', 'termi-pty-host.exe') : '',
    path.resolve(moduleDir, '..', '..', 'resources', 'pty-host', 'termi-pty-host.exe'),
    path.resolve(moduleDir, '..', '..', '..', 'resources', 'pty-host', 'termi-pty-host.exe'),
    path.resolve(cwd, 'apps', 'desktop', 'resources', 'pty-host', 'termi-pty-host.exe'),
    path.resolve(cwd, 'resources', 'pty-host', 'termi-pty-host.exe'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function getCurrentUserSidSafe(): string {
  if (process.platform !== 'win32') return 'non-win32';
  try {
    const out = execFileSync(
      'whoami.exe',
      ['/user', '/fo', 'csv', '/nh'],
      { encoding: 'utf8', windowsHide: true, timeout: 4000 }
    ).trim();
    const parts = out.split(',');
    const sid = (parts[parts.length - 1] ?? '').replace(/^"|"$/g, '').trim();
    if (sid.startsWith('S-1-')) return sid;
  } catch {
    // Fallback to username
  }
  return `${process.env.USERDOMAIN ?? ''}\\${process.env.USERNAME ?? 'user'}`;
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex').toLowerCase();
}

function hmacSha256Hex(key: Buffer, msg: string): string {
  return crypto.createHmac('sha256', key).update(msg, 'utf8').digest('hex').toLowerCase();
}

function ctEqHex(a: string, b: string): boolean {
  const ba = Buffer.from(a.toLowerCase(), 'utf8');
  const bb = Buffer.from(b.toLowerCase(), 'utf8');
  if (ba.byteLength !== bb.byteLength) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function tryKillPid(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
      timeout: 3000,
    });
  } catch {
    // Process may already be gone
  }
}

export class PtyHostClient implements PtyBackend {
  private readonly hostDir: string;
  private readonly ilTag: 'm' | 'h';
  private readonly metaPath: string;
  private readonly tokPath: string;
  private readonly pipeName: string;
  private readonly exePath: string | null;
  private readonly conptyDir: string | null;

  private socket: net.Socket | null = null;
  private decoder = new Tph1FrameDecoder();
  private pendingRpcs = new Map<number, PendingRpc>();
  private nextReqId = 1;
  private sessions = new Map<string, HostSessionRecord>();

  private authToken: Buffer | null = null;
  private hostPid: number | null = null;
  private breakawaySupported = false;
  private persistentRestartEnabled = false;
  private hostState: PtyHostStatus['state'] = 'ready';
  private fallbackActive = false;
  private fallbackReason: string | null = null;
  private conptyRuntime: PtyDiagnostics['conptyRuntime'] = 'system-conpty';
  private conptyBinaryPath: string | null = null;
  private conptyVersion: string | null = null;
  private conptyFallbackReason: string | null = null;
  private totalSessionsSpawned = 0;
  private totalBytesStreamed = 0;
  private recoveredSessionCount = 0;
  private intentionalShutdown = false;
  private ecoPaused = false;
  private pingTimer: NodeJS.Timeout | null = null;
  private initPromise: Promise<void> | null = null;

  private policy: PtyHostPolicyConfig = {
    keepSessionsAliveOnQuit: false,
    idleTtlMs: 30 * 60 * 1000,
    crashRecoveryTtlMs: 5 * 60 * 1000,
    osc52ReadPolicy: 'deny',
    blockDangerousQueries: true,
  };

  constructor(
    private readonly platform: PlatformAdapter,
    private readonly shellScriptsDir: string,
    userDataDir: string,
    isElevated: boolean,
    private readonly credentialVault: CredentialVaultService,
    private readonly callbacks: PtyServiceCallbacks,
    private readonly fallbackService: PtyService,
    private readonly onHostStateChange?: (status: PtyHostStatus) => void
  ) {
    this.hostDir = path.join(userDataDir, 'pty-host');
    this.ilTag = isElevated ? 'h' : 'm';
    this.metaPath = path.join(this.hostDir, `host-${this.ilTag}.meta.json`);
    this.tokPath = path.join(this.hostDir, `host-${this.ilTag}.tok`);

    const sid = getCurrentUserSidSafe();
    const canonicalUserData = path.resolve(userDataDir).toLowerCase();
    this.pipeName = buildPtyHostPipeNameFromHashes(
      sha256Hex(sid).slice(0, 8),
      sha256Hex(canonicalUserData).slice(0, 8),
      isElevated
    );

    this.exePath = resolvePtyHostBinaryPath();
    const conptyResolved = resolveBundledConptyDir();
    this.conptyDir = conptyResolved ? path.dirname(conptyResolved.dllPath) : null;
    this.conptyVersion = conptyResolved?.version ?? null;
  }

  public async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.doInit();
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    if (process.platform !== 'win32') {
      this.activateFallback('non-win32-platform');
      return;
    }
    if (!this.exePath) {
      this.activateFallback('termi-pty-host.exe not found');
      return;
    }

    // Attempt reconnecting to a live surviving host first (post kill-Main or background mode)
    const reconnected = await this.tryReconnectExistingHost();
    if (reconnected) {
      return;
    }

    // Otherwise lazily spawn on first createSession (keeps cold startup fast)
    this.persistentRestartEnabled = this.credentialVault.getStatus().osEncryptionAvailable;
    this.hostState = 'ready';
    this.emitState();
  }

  private activateFallback(reason: string): void {
    this.fallbackActive = true;
    this.fallbackReason = reason;
    this.hostState = 'fallback';
    this.fallbackService.setFallbackReason(reason);
    this.emitState();
  }

  private emitState(): void {
    this.onHostStateChange?.(this.getHostStatus());
  }

  public getHostStatus(): PtyHostStatus {
    if (this.fallbackActive) {
      return {
        mode: 'in-process-fallback',
        hostPid: null,
        pipeConnected: false,
        breakawaySupported: false,
        persistentRestartEnabled: false,
        recoveredSessionCount: 0,
        fallbackReason: this.fallbackReason,
        state: 'fallback',
      };
    }
    return {
      mode: 'external-host',
      hostPid: this.hostPid,
      pipeConnected: Boolean(this.socket && !this.socket.destroyed),
      breakawaySupported: this.breakawaySupported,
      persistentRestartEnabled: this.persistentRestartEnabled,
      recoveredSessionCount: this.recoveredSessionCount,
      fallbackReason: this.fallbackReason,
      state: this.hostState,
    };
  }

  private persistHostTokenAndMeta(hostPid: number, token: Buffer): void {
    fs.mkdirSync(this.hostDir, { recursive: true });
    const exeSha256 = this.exePath && fs.existsSync(this.exePath) ? sha256Hex(fs.readFileSync(this.exePath)) : '';
    const meta: HostMetaFile = {
      version: META_VERSION,
      hostPid,
      pipeName: this.pipeName,
      ilTag: this.ilTag,
      startedAt: Date.now(),
      exeSha256,
    };
    const metaTmp = `${this.metaPath}.${process.pid}.tmp`;
    fs.writeFileSync(metaTmp, JSON.stringify(meta, null, 2), 'utf8');
    fs.renameSync(metaTmp, this.metaPath);

    // Strictly fail-closed: only persist auth token when OS safeStorage is available
    if (this.credentialVault.getStatus().osEncryptionAvailable) {
      try {
        const cipher = this.credentialVault.encryptSecret(token.toString('base64'));
        const tokTmp = `${this.tokPath}.${process.pid}.tmp`;
        fs.writeFileSync(tokTmp, cipher);
        fs.renameSync(tokTmp, this.tokPath);
        this.persistentRestartEnabled = true;
      } catch {
        this.persistentRestartEnabled = false;
        this.safeUnlink(this.tokPath);
      }
    } else {
      this.persistentRestartEnabled = false;
      this.safeUnlink(this.tokPath);
    }
  }

  private clearPersistedMeta(): void {
    this.safeUnlink(this.metaPath);
    this.safeUnlink(this.tokPath);
  }

  private safeUnlink(filePath: string): void {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore cleanup race
    }
  }

  private async tryReconnectExistingHost(): Promise<boolean> {
    if (!fs.existsSync(this.metaPath) || !fs.existsSync(this.tokPath)) {
      return false;
    }
    if (!this.credentialVault.getStatus().osEncryptionAvailable) {
      return false;
    }

    let meta: HostMetaFile | undefined;
    let token: Buffer;
    try {
      meta = JSON.parse(fs.readFileSync(this.metaPath, 'utf8')) as HostMetaFile;
      if (meta.version !== META_VERSION || meta.pipeName !== this.pipeName || meta.ilTag !== this.ilTag) {
        if (meta.hostPid > 0) tryKillPid(meta.hostPid);
        this.clearPersistedMeta();
        return false;
      }
      const cipher = fs.readFileSync(this.tokPath);
      const tokenB64 = this.credentialVault.decryptSecret(cipher);
      token = Buffer.from(tokenB64, 'base64');
      if (token.byteLength !== 32) {
        if (meta.hostPid > 0) tryKillPid(meta.hostPid);
        this.clearPersistedMeta();
        return false;
      }
    } catch (err) {
      console.warn('[pty-host] reconnect meta/token load failed:', err instanceof Error ? err.message : String(err));
      if (meta && meta.hostPid > 0) tryKillPid(meta.hostPid);
      this.clearPersistedMeta();
      return false;
    }

    try {
      this.authToken = token;
      await this.connectAndHandshake(this.pipeName, token, 2500);
      this.hostPid = meta.hostPid;
      this.persistentRestartEnabled = true;
      this.hostState = 'ready';

      // Sync current policy immediately
      this.sendPolicyFrame();

      // Hydrate surviving sessions (do NOT call listSessions() which awaits initPromise!)
      const list = await this.listSessionsRaw();
      let runningCount = 0;
      for (const s of list) {
        if (s.status === 'running') {
          runningCount += 1;
          this.ensureSessionRecord(s);
        }
      }
      this.recoveredSessionCount = runningCount;
      this.startPingTimer();
      this.emitState();
      return true;
    } catch (err) {
      console.warn('[pty-host] reconnect handshake/list failed:', err instanceof Error ? err.message : String(err));
      this.disconnectSocketOnly();
      if (meta && meta.hostPid > 0) tryKillPid(meta.hostPid);
      this.clearPersistedMeta();
      this.authToken = null;
      return false;
    }
  }

  private async ensureConnectedHost(): Promise<void> {
    if (this.fallbackActive) return;
    if (this.socket && !this.socket.destroyed && this.hostState === 'ready') return;
    if (!this.exePath) {
      this.activateFallback('termi-pty-host.exe not found');
      return;
    }

    // Generate fresh 32-byte CSPRNG session token (passed exclusively via stdin pipe!)
    const token = crypto.randomBytes(32);
    const args = ['--daemonize', '--pipe', this.pipeName, '--meta', this.metaPath];
    if (this.conptyDir) {
      args.push('--conpty-dir', this.conptyDir);
    }

    let spawnInfo: { pid: number; breakawaySupported: boolean };
    try {
      spawnInfo = await new Promise<{ pid: number; breakawaySupported: boolean }>((resolve, reject) => {
        const launcher = spawn(this.exePath!, args, {
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
        });
        let stdout = '';
        const timer = setTimeout(() => {
          try {
            launcher.kill();
          } catch {}
          reject(new Error('PTY Host daemonize timed out'));
        }, 5000);
        launcher.stdout.on('data', (d: Buffer) => {
          stdout += d.toString('utf8');
        });
        launcher.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        launcher.on('close', (code) => {
          clearTimeout(timer);
          if (code !== 0) {
            reject(new Error(`PTY Host daemonize exited ${code}: ${stdout.trim()}`));
            return;
          }
          try {
            const parsed = JSON.parse(stdout.trim()) as { pid?: number; breakawaySupported?: boolean; error?: string };
            if (!parsed.pid || parsed.pid <= 0) {
              reject(new Error(parsed.error || 'Missing child pid from daemonize'));
              return;
            }
            resolve({ pid: parsed.pid, breakawaySupported: Boolean(parsed.breakawaySupported) });
          } catch (e) {
            reject(new Error(`Invalid daemonize response: ${stdout.trim()} (${(e as Error).message})`));
          }
        });
        launcher.stdin.write(token);
        launcher.stdin.end();
      });
    } catch (err) {
      this.activateFallback(err instanceof Error ? err.message : String(err));
      return;
    }

    this.hostPid = spawnInfo.pid;
    this.breakawaySupported = spawnInfo.breakawaySupported;
    this.authToken = token;
    this.intentionalShutdown = false;

    // Wait briefly for the detached Named Pipe server to listen, then handshake
    const deadline = Date.now() + 4000;
    let lastErr: unknown = null;
    while (Date.now() < deadline) {
      try {
        await this.connectAndHandshake(this.pipeName, token, 1000);
        this.persistHostTokenAndMeta(this.hostPid, token);
        this.hostState = 'ready';
        this.fallbackReason = null;
        this.sendPolicyFrame();
        this.startPingTimer();
        this.emitState();
        return;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 60));
      }
    }

    tryKillPid(this.hostPid);
    this.hostPid = null;
    this.authToken = null;
    this.activateFallback(
      `Failed to connect to PTY Host pipe: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`
    );
  }

  private connectAndHandshake(pipeName: string, token: Buffer, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(pipeName);
      this.decoder = new Tph1FrameDecoder();
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          sock.destroy();
        } catch {}
        reject(err);
      };
      const timer = setTimeout(() => fail(new Error('Named pipe connect/handshake timeout')), timeoutMs);

      sock.once('error', (err) => fail(err));
      sock.once('connect', () => {
        this.socket = sock;
        this.attachSocketListeners(sock);

        const clientNonce = crypto.randomBytes(16).toString('hex');
        const clientMac = hmacSha256Hex(token, `termi-pty-v1:client:${clientNonce}`);

        this.sendRpc(TPH1_MSG.HELLO, { clientNonce, clientMac }, 2500)
          .then((raw) => {
            const parsed = Tph1HelloAckSchema.parse(raw);
            const expectedServerMac = hmacSha256Hex(
              token,
              `termi-pty-v1:server:${clientNonce}:${parsed.serverNonce}`
            );
            if (!ctEqHex(expectedServerMac, parsed.serverMac)) {
              throw new Error('PTY Host mutual HMAC verification failed');
            }
            this.hostPid = parsed.hostPid;
            this.conptyRuntime = parsed.conptyRuntime;
            this.conptyBinaryPath = parsed.conptyBinaryPath ?? null;
            this.conptyFallbackReason = parsed.conptyFallbackReason ?? null;
            this.breakawaySupported = parsed.breakawaySupported;
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve();
            }
          })
          .catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
      });
    });
  }

  private attachSocketListeners(sock: net.Socket): void {
    sock.on('data', (chunk: Buffer) => {
      try {
        this.decoder.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
        while (true) {
          const frame = this.decoder.nextFrame();
          if (!frame) break;
          this.handleIncomingFrame(frame.msgType, frame.requestId, frame.payload);
        }
      } catch (err) {
        this.handleUnexpectedDisconnect(err instanceof Error ? err.message : 'Protocol error');
      }
    });

    sock.on('close', () => {
      if (this.socket === sock) {
        this.socket = null;
        if (!this.intentionalShutdown) {
          this.handleUnexpectedDisconnect('PTY Host pipe closed unexpectedly');
        }
      }
    });

    sock.on('error', () => {
      // 'close' event handles cleanup
    });
  }

  private handleUnexpectedDisconnect(reason: string): void {
    this.stopPingTimer();
    this.disconnectSocketOnly();

    for (const [reqId, rpc] of this.pendingRpcs.entries()) {
      clearTimeout(rpc.timer);
      rpc.reject(new PtyHostDisconnectedError(reason));
      this.pendingRpcs.delete(reqId);
    }

    // Mark active sessions exited without hanging UI or dropping rendered scrollback
    for (const [sid, rec] of this.sessions.entries()) {
      if (rec.info.status === 'running') {
        rec.info.status = 'exited';
        rec.info.exitCode = -1;
        this.callbacks.onExit({ sessionId: sid, exitCode: -1 });
      }
    }
    this.sessions.clear();
    this.clearPersistedMeta();
    this.hostPid = null;
    this.authToken = null;
    this.hostState = 'crashed';
    this.fallbackReason = reason;
    this.emitState();
  }

  private disconnectSocketOnly(): void {
    if (this.socket) {
      try {
        this.socket.removeAllListeners();
        this.socket.destroy();
      } catch {}
      this.socket = null;
    }
  }

  private handleIncomingFrame(msgType: number, requestId: number, payload: Uint8Array): void {
    if (msgType === TPH1_MSG.DATA_OUT) {
      const { sessionId, seq, data } = decodeTph1DataOut(payload);
      this.handleDataOut(sessionId, seq, data);
      return;
    }

    if (msgType === TPH1_MSG.REPLAY_CHUNK) {
      const rpc = this.pendingRpcs.get(requestId);
      if (rpc) {
        const decoded = decodeTph1ReplayChunk(payload);
        rpc.replayChunks.push({
          data: decoded.data,
          seqStart: decoded.seqStart,
          seqEnd: decoded.seqEnd,
        });
      }
      return;
    }

    if (msgType === TPH1_MSG.SESSION_EXIT) {
      try {
        const evt = Tph1SessionExitSchema.parse(JSON.parse(Buffer.from(payload).toString('utf8')));
        const rec = this.sessions.get(evt.sessionId);
        if (rec) {
          rec.info.status = 'exited';
          rec.info.exitCode = evt.exitCode;
          this.sessions.delete(evt.sessionId);
        }
        this.callbacks.onExit({ sessionId: evt.sessionId, exitCode: evt.exitCode });
      } catch {
        // Ignore malformed exit frame
      }
      return;
    }

    if (msgType === TPH1_MSG.PONG) {
      const rpc = this.pendingRpcs.get(requestId);
      if (rpc) {
        clearTimeout(rpc.timer);
        this.pendingRpcs.delete(requestId);
        rpc.resolve(payload);
      }
      return;
    }

    const rpc = this.pendingRpcs.get(requestId);
    if (!rpc) return;
    clearTimeout(rpc.timer);
    this.pendingRpcs.delete(requestId);

    if (msgType === TPH1_MSG.ERROR) {
      try {
        const err = Tph1ErrorSchema.parse(JSON.parse(Buffer.from(payload).toString('utf8')));
        rpc.reject(new Error(`${err.code}: ${err.message}`));
      } catch {
        rpc.reject(new Error('PTY Host returned an unparseable error'));
      }
      return;
    }

    try {
      const json = JSON.parse(Buffer.from(payload).toString('utf8'));
      rpc.resolve(json);
    } catch (e) {
      rpc.reject(new Error(`Invalid JSON in TPH1 response 0x${msgType.toString(16)}: ${(e as Error).message}`));
    }
  }

  private isSessionTrustedForOsc7501(rec: HostSessionRecord): boolean {
    const mode = this.policy.osc7501TrustMode ?? 'local-only';
    if (mode === 'off') return false;
    if (mode === 'allow-remote') return true;
    // local-only (default): block untrusted SSH/remote sessions & remote transport commands
    if (rec.info.sshContext) return false;
    if (isRemoteTransportCommand(rec.activeCommandLine)) return false;
    return true;
  }

  private handleDataOut(sessionId: string, seq: bigint, rawBytes: Uint8Array): void {
    const rec = this.sessions.get(sessionId);
    if (!rec) return;
    rec.lastSeq = seq;

    // Zero-trust Host invariant: run CWE-150 / OSC 52 shield in Main before parser & renderer!
    const filtered = rec.liveShield.filterBytes(rawBytes, {
      isReplay: false,
      osc52ReadPolicy: this.policy.osc52ReadPolicy,
      blockDangerousQueries: this.policy.blockDangerousQueries,
    });
    if (filtered.byteLength === 0) {
      this.acknowledgeData(sessionId, rawBytes.byteLength);
      return;
    }

    // Extract & strip OSC 7501 Program Status Protocol metadata safely (preserves split UTF-8 & fast-path)
    const osc7501Res = rec.osc7501.feedBytes(filtered, {
      trusted: this.isSessionTrustedForOsc7501(rec),
      isReplay: false,
    });
    if (osc7501Res.changed) {
      rec.info.agentStatus = osc7501Res.snapshot ?? undefined;
      this.callbacks.onMeta({
        sessionId,
        agentStatus: osc7501Res.snapshot,
      });
    }

    const emitBytes = osc7501Res.cleanedBytes;
    if (emitBytes.byteLength === 0) {
      this.acknowledgeData(sessionId, rawBytes.byteLength);
      return;
    }

    this.totalBytesStreamed += emitBytes.byteLength;
    const text = Buffer.from(emitBytes.buffer, emitBytes.byteOffset, emitBytes.byteLength).toString('utf8');
    this.processOscMeta(rec, text, false);

    // Emit raw Uint8Array slice (copy only if pooled buffer) to Electron IPC
    const safeSlice = new Uint8Array(emitBytes.byteLength);
    safeSlice.set(emitBytes);
    this.callbacks.onData({
      sessionId,
      data: safeSlice,
      seq: Number(seq),
    });
  }

  private processOscMeta(rec: HostSessionRecord, chunkText: string, isReplay: boolean): void {
    const metaEvent = rec.parser.feed(chunkText);
    if (!metaEvent) return;
    let dirty = false;
    const update: Parameters<PtyServiceCallbacks['onMeta']>[0] = { sessionId: rec.info.sessionId };

    if (metaEvent.cwd && metaEvent.cwd !== rec.info.cwd) {
      rec.info.cwd = metaEvent.cwd;
      update.cwd = metaEvent.cwd;
      dirty = true;
      if (!isReplay) this.callbacks.onContextInvalidated?.(metaEvent.cwd);
    }
    if (metaEvent.commandLine && !rec.info.isSecretInput) {
      rec.activeCommandLine = metaEvent.commandLine;
      rec.activeCommandStartedAt = Date.now();
      update.activeCommand = metaEvent.commandLine;
      dirty = true;
      if (!isReplay) {
        this.callbacks.onCommandExecuted?.({
          sessionId: rec.info.sessionId,
          commandLine: metaEvent.commandLine,
          cwd: rec.info.cwd,
        });
      }
    }
    if (metaEvent.title && metaEvent.title !== rec.info.title) {
      rec.info.title = metaEvent.title;
      update.title = metaEvent.title;
      dirty = true;
    }
    if (metaEvent.exitCode !== undefined && metaEvent.exitCode !== rec.info.exitCode) {
      rec.info.exitCode = metaEvent.exitCode;
      update.exitCode = metaEvent.exitCode;
      dirty = true;
    }
    if (metaEvent.promptState && metaEvent.promptState !== rec.info.promptState) {
      rec.info.promptState = metaEvent.promptState;
      update.promptState = metaEvent.promptState;
      dirty = true;
    }
    if (metaEvent.osc133Marker) {
      update.osc133Marker = metaEvent.osc133Marker;
      if (metaEvent.osc133Marker === 'A' && !isReplay) {
        const resetRes = rec.osc7501.onPromptReset();
        if (resetRes.changed) {
          rec.info.agentStatus = resetRes.snapshot ?? undefined;
          update.agentStatus = resetRes.snapshot;
        }
      }
      if (metaEvent.osc133Marker === 'D' && rec.activeCommandLine && !rec.info.isSecretInput && !isReplay) {
        const durationMs =
          rec.activeCommandStartedAt !== null ? Math.max(0, Date.now() - rec.activeCommandStartedAt) : 0;
        this.callbacks.onCommandCompleted?.({
          sessionId: rec.info.sessionId,
          commandLine: rec.activeCommandLine,
          cwd: rec.info.cwd,
          exitCode: metaEvent.exitCode ?? rec.info.exitCode ?? 0,
          durationMs,
        });
        rec.activeCommandLine = '';
        rec.activeCommandStartedAt = null;
      }
      dirty = true;
    }
    if (metaEvent.liveBuffer !== undefined && !isReplay) {
      update.liveBuffer = metaEvent.liveBuffer;
      if (metaEvent.liveCursor !== undefined) update.liveCursor = metaEvent.liveCursor;
      dirty = true;
    }
    if (metaEvent.progress && !isReplay) {
      rec.info.progress = metaEvent.progress;
      update.progress = metaEvent.progress;
      dirty = true;
    }
    if (metaEvent.isAlternateScreen !== undefined && metaEvent.isAlternateScreen !== rec.info.isAlternateScreen) {
      rec.info.isAlternateScreen = metaEvent.isAlternateScreen;
      update.isAlternateScreen = metaEvent.isAlternateScreen;
      dirty = true;
    }
    if (metaEvent.isSecretInput !== undefined && metaEvent.isSecretInput !== rec.info.isSecretInput) {
      rec.info.isSecretInput = metaEvent.isSecretInput;
      update.isSecretInput = metaEvent.isSecretInput;
      dirty = true;
    }
    if (metaEvent.capability && metaEvent.capability.protocol !== 'none' && !rec.info.shellIntegrationActive) {
      rec.info.shellIntegrationActive = true;
      update.shellIntegrationActive = true;
      dirty = true;
    }
    if (dirty && !isReplay) {
      this.callbacks.onMeta(update);
    }
  }

  private ensureSessionRecord(info: TerminalSessionInfo): HostSessionRecord {
    const existing = this.sessions.get(info.sessionId);
    if (existing) {
      // Preserve live parsed OSC 7501 metadata when LIST/ATTACH metadata arrives from host
      const preservedAgentStatus = existing.info.agentStatus ?? info.agentStatus;
      existing.info = preservedAgentStatus
        ? { ...info, agentStatus: preservedAgentStatus }
        : info;
      return existing;
    }
    const rec: HostSessionRecord = {
      info,
      parser: new OscIntegrationParser(),
      osc7501: new Osc7501StreamParser(),
      liveShield: new TerminalOutputShield(),
      activeCommandLine: '',
      activeCommandStartedAt: null,
      lastSeq: 0n,
    };
    this.sessions.set(info.sessionId, rec);
    return rec;
  }

  private sendRaw(bytes: Uint8Array): boolean {
    if (!this.socket || this.socket.destroyed) return false;
    try {
      this.socket.write(bytes);
      return true;
    } catch {
      return false;
    }
  }

  private sendRpcWithChunks(
    msgType: number,
    payload: unknown,
    timeoutMs = RPC_TIMEOUT_MS
  ): Promise<{ json: unknown; chunks: Array<{ data: Uint8Array; seqStart: bigint; seqEnd: bigint }> }> {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.destroyed) {
        reject(new PtyHostDisconnectedError('PTY Host not connected'));
        return;
      }
      const reqId = this.nextReqId++;
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(reqId);
        reject(new Error(`PTY Host RPC 0x${msgType.toString(16)} timed out`));
      }, timeoutMs);
      const entry: PendingRpc = {
        resolve: (json) => resolve({ json, chunks: entry.replayChunks }),
        reject,
        timer,
        replayChunks: [],
      };
      this.pendingRpcs.set(reqId, entry);
      const encoded = encodeTph1Json(msgType, payload, { requestId: reqId });
      if (!this.sendRaw(encoded)) {
        clearTimeout(timer);
        this.pendingRpcs.delete(reqId);
        reject(new PtyHostDisconnectedError('Failed to write to PTY Host pipe'));
      }
    });
  }

  private async sendRpc(msgType: number, payload: unknown, timeoutMs = RPC_TIMEOUT_MS): Promise<unknown> {
    const res = await this.sendRpcWithChunks(msgType, payload, timeoutMs);
    return res.json;
  }

  private sendPolicyFrame(): void {
    if (!this.socket || this.socket.destroyed) return;
    this.sendRaw(
      encodeTph1Json(TPH1_MSG.SET_POLICY, {
        keepSessionsAliveOnQuit: this.policy.keepSessionsAliveOnQuit,
        idleTtlMs: this.policy.idleTtlMs,
        crashRecoveryTtlMs: this.policy.crashRecoveryTtlMs,
      })
    );
  }

  private startPingTimer(): void {
    this.stopPingTimer();
    if (this.ecoPaused) return;
    this.pingTimer = setInterval(() => {
      if (this.ecoPaused || !this.socket || this.socket.destroyed) return;
      const buf = new Uint8Array(8);
      new DataView(buf.buffer).setBigUint64(0, BigInt(Date.now()), true);
      const reqId = this.nextReqId++;
      this.sendRaw(encodeTph1Frame(TPH1_MSG.PING, buf, { requestId: reqId }));
    }, PING_INTERVAL_MS);
    this.pingTimer.unref?.();
  }

  private stopPingTimer(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  public setPolicy(policy: PtyHostPolicyConfig): void {
    this.policy = { ...policy };
    this.fallbackService.setPolicy(policy);
    this.sendPolicyFrame();
  }

  public setEcoPaused(paused: boolean): void {
    this.ecoPaused = paused;
    if (paused) {
      this.stopPingTimer();
    } else if (this.socket && !this.socket.destroyed) {
      this.startPingTimer();
    }
  }

  public async createSession(options: CreateSessionOptions): Promise<TerminalSessionInfo> {
    await this.init();
    if (this.fallbackActive) {
      return this.fallbackService.createSession(options);
    }
    await this.ensureConnectedHost();
    if (this.fallbackActive) {
      return this.fallbackService.createSession(options);
    }

    const sessionId = `sess_${crypto.randomBytes(6).toString('hex')}`;
    const resolvedCwd = this.platform.resolveCwd(options.cwd || options.profile.cwd);
    const hasExplicitCommand = Array.isArray(options.command) && options.command.length > 0;
    const integrationPlan = hasExplicitCommand
      ? { mode: 'none' as const, argsPrefix: [] as string[], envOverlay: {} as Record<string, string> }
      : this.platform.getShellIntegrationPlan(
          options.profile,
          this.shellScriptsDir,
          options.shellIntegration
        );

    const executable = hasExplicitCommand ? options.command![0] : options.profile.executable;
    const spawnArgs = hasExplicitCommand
      ? options.command!.slice(1)
      : [...options.profile.args, ...integrationPlan.argsPrefix];
    const env = this.platform.buildTerminalEnv(process.env, {
      ...(options.profile.env ?? {}),
      ...integrationPlan.envOverlay,
      ...(options.deepPsReadLineSync ? { TERMI_DEEP_PSREADLINE: '1' } : {}),
    });

    const raw = await this.sendRpc(TPH1_MSG.SPAWN, {
      sessionId,
      profileId: options.profile.id,
      shellName: options.profile.name,
      shellKind: options.profile.shellKind,
      executable,
      args: spawnArgs,
      cwd: resolvedCwd,
      env,
      cols: options.cols,
      rows: options.rows,
      shellIntegrationActive: integrationPlan.mode !== 'none',
      ringBufferBytes: 512 * 1024,
      ...(options.sshContext ? { sshContext: options.sshContext } : {}),
    });

    const parsed = Tph1SpawnOkSchema.parse(raw);
    this.conptyRuntime = parsed.conptyRuntime;
    this.conptyBinaryPath = parsed.conptyBinaryPath ?? null;
    this.conptyFallbackReason = parsed.conptyFallbackReason ?? null;

    const info: TerminalSessionInfo = {
      sessionId: parsed.session.sessionId,
      profileId: parsed.session.profileId,
      shellName: parsed.session.shellName,
      shellKind: parsed.session.shellKind as TerminalSessionInfo['shellKind'],
      pid: parsed.session.pid,
      cwd: parsed.session.cwd,
      title: parsed.session.title,
      cols: parsed.session.cols,
      rows: parsed.session.rows,
      createdAt: parsed.session.createdAt,
      exitCode: parsed.session.exitCode,
      status: parsed.session.status,
      promptState: 'unknown',
      isAlternateScreen: false,
      isSecretInput: false,
      shellIntegrationActive: parsed.session.shellIntegrationActive,
      ...(options.sshContext ? { sshContext: options.sshContext } : {}),
    };
    this.ensureSessionRecord(info);
    this.totalSessionsSpawned += 1;
    return { ...info };
  }

  public write(sessionId: string, data: string): boolean {
    if (this.fallbackActive) return this.fallbackService.write(sessionId, data);
    if (!this.sessions.has(sessionId) || !this.socket || this.socket.destroyed) return false;
    return this.sendRaw(encodeTph1Write(sessionId, data));
  }

  public resize(sessionId: string, cols: number, rows: number): boolean {
    if (this.fallbackActive) return this.fallbackService.resize(sessionId, cols, rows);
    const rec = this.sessions.get(sessionId);
    if (!rec || !this.socket || this.socket.destroyed) return false;
    const safeCols = Math.max(10, Math.min(500, Math.floor(cols)));
    const safeRows = Math.max(4, Math.min(200, Math.floor(rows)));
    if (rec.info.cols === safeCols && rec.info.rows === safeRows) return true;
    rec.info.cols = safeCols;
    rec.info.rows = safeRows;
    return this.sendRaw(encodeTph1Resize(sessionId, safeCols, safeRows));
  }

  public acknowledgeData(sessionId: string, bytes: number): void {
    if (this.fallbackActive) {
      this.fallbackService.acknowledgeData(sessionId, bytes);
      return;
    }
    if (!this.socket || this.socket.destroyed || bytes <= 0) return;
    this.sendRaw(encodeTph1Ack(sessionId, bytes));
  }

  public async killSession(sessionId: string): Promise<boolean> {
    if (this.fallbackActive) return this.fallbackService.killSession(sessionId);
    this.sessions.delete(sessionId);
    if (!this.socket || this.socket.destroyed) return false;
    try {
      const raw = await this.sendRpc(TPH1_MSG.CLOSE, { sessionId }, 5000);
      return Tph1CloseOkSchema.parse(raw).ok;
    } catch {
      return false;
    }
  }

  public async listSessions(): Promise<TerminalSessionInfo[]> {
    await this.init();
    if (this.fallbackActive) return this.fallbackService.listSessions();
    return this.listSessionsRaw();
  }

  private async listSessionsRaw(): Promise<TerminalSessionInfo[]> {
    if (!this.socket || this.socket.destroyed) return [];
    try {
      const raw = await this.sendRpc(TPH1_MSG.LIST, {}, 4000);
      const parsed = Tph1ListOkSchema.parse(raw);
      return parsed.sessions
        .filter((s) => s.status === 'running')
        .map((s) => {
          const existing = this.sessions.get(s.sessionId);
          if (existing) {
            existing.info.status = s.status;
            existing.info.cols = s.cols;
            existing.info.rows = s.rows;
            if (s.pid > 0) existing.info.pid = s.pid;
            return { ...existing.info };
          }
          const info: TerminalSessionInfo = {
            sessionId: s.sessionId,
            profileId: s.profileId,
            shellName: s.shellName,
            shellKind: s.shellKind as TerminalSessionInfo['shellKind'],
            pid: s.pid,
            cwd: s.cwd,
            title: s.title,
            cols: s.cols,
            rows: s.rows,
            createdAt: s.createdAt,
            exitCode: s.exitCode,
            status: s.status,
            promptState: 'unknown',
            isAlternateScreen: false,
            isSecretInput: false,
            shellIntegrationActive: s.shellIntegrationActive,
            ...(s.sshContext ? { sshContext: s.sshContext as unknown as TerminalSessionInfo['sshContext'] } : {}),
          };
          this.ensureSessionRecord(info);
          return info;
        })
        .sort((a, b) => a.createdAt - b.createdAt);
    } catch {
      return [];
    }
  }

  public async getReattachSnapshot(
    sessionId: string,
    opts?: { fromSeq?: number; maxLines?: number }
  ): Promise<ReattachSnapshot | null> {
    await this.init();
    if (this.fallbackActive) {
      return this.fallbackService.getReattachSnapshot(sessionId, opts);
    }
    if (!this.socket || this.socket.destroyed) return null;
    try {
      const { json, chunks } = await this.sendRpcWithChunks(
        TPH1_MSG.ATTACH,
        {
          sessionId,
          lastSeenSeq: opts?.fromSeq ?? 0,
          maxLines: opts?.maxLines ?? 1000,
          maxBytes: 512 * 1024,
        },
        5000
      );
      const parsed = Tph1AttachReadySchema.parse(json);
      const info: TerminalSessionInfo = {
        sessionId: parsed.session.sessionId,
        profileId: parsed.session.profileId,
        shellName: parsed.session.shellName,
        shellKind: parsed.session.shellKind as TerminalSessionInfo['shellKind'],
        pid: parsed.session.pid,
        cwd: parsed.session.cwd,
        title: parsed.session.title,
        cols: parsed.session.cols,
        rows: parsed.session.rows,
        createdAt: parsed.session.createdAt,
        exitCode: parsed.session.exitCode,
        status: parsed.session.status,
        promptState: 'unknown',
        isAlternateScreen: Boolean(parsed.inAltScreen),
        isSecretInput: false,
        shellIntegrationActive: parsed.session.shellIntegrationActive,
        ...(parsed.session.sshContext
          ? { sshContext: parsed.session.sshContext as unknown as TerminalSessionInfo['sshContext'] }
          : {}),
      };
      const rec = this.ensureSessionRecord(info);
      rec.lastSeq = BigInt(parsed.currentSeq);

      // Strictly filter ALL replay chunks through Main-side TerminalOutputShield (isReplay: true)
      const replayShield = new TerminalOutputShield();
      const filteredParts: Buffer[] = [];
      let totalFiltered = 0;
      for (const ch of chunks) {
        const clean = replayShield.filterBytes(ch.data, {
          isReplay: true,
          osc52ReadPolicy: 'deny',
          blockDangerousQueries: true,
        });
        if (clean.byteLength > 0) {
          filteredParts.push(Buffer.from(clean.buffer, clean.byteOffset, clean.byteLength));
          totalFiltered += clean.byteLength;
        }
      }
      const flushed = replayShield.flush({
        isReplay: true,
        osc52ReadPolicy: 'deny',
        blockDangerousQueries: true,
      });
      if (flushed.byteLength > 0) {
        filteredParts.push(Buffer.from(flushed.buffer, flushed.byteOffset, flushed.byteLength));
        totalFiltered += flushed.byteLength;
      }

      const replayBuf = totalFiltered > 0 ? Buffer.concat(filteredParts, totalFiltered) : Buffer.alloc(0);
      if (replayBuf.byteLength > 0) {
        // Hydrate parser state WITHOUT firing command history/workflow side effects
        this.processOscMeta(rec, replayBuf.toString('utf8'), true);
      }

      return {
        session: { ...rec.info },
        replayBase64: replayBuf.toString('base64'),
        currentSeq: parsed.currentSeq,
        inAltScreen: Boolean(parsed.inAltScreen),
      };
    } catch {
      return null;
    }
  }

  public getSessionIntelliSenseState(sessionId: string): {
    info: TerminalSessionInfo;
    capability: ShellIntegrationCapability;
  } | null {
    if (this.fallbackActive) return this.fallbackService.getSessionIntelliSenseState(sessionId);
    const rec = this.sessions.get(sessionId);
    if (!rec) return null;
    return { info: { ...rec.info }, capability: rec.parser.getCapability() };
  }

  public getDiagnostics(): PtyDiagnostics {
    if (this.fallbackActive) {
      return this.fallbackService.getDiagnostics();
    }
    const ownedPids: number[] = [];
    for (const rec of this.sessions.values()) {
      if (rec.info.status === 'running' && rec.info.pid > 0) ownedPids.push(rec.info.pid);
    }
    return {
      activeSessionCount: ownedPids.length,
      totalSessionsSpawned: this.totalSessionsSpawned,
      totalBytesStreamed: this.totalBytesStreamed,
      backpressurePauseEvents: 0,
      droppedOverflowBytes: 0,
      queuedBytesTotal: 0,
      ownedPids,
      conptyRuntime: this.conptyRuntime,
      conptyBinaryPath: this.conptyBinaryPath,
      conptyVersion: this.conptyVersion,
      conptyFallbackReason: this.conptyFallbackReason,
      ptyHostMode: 'external-host',
      hostPid: this.hostPid,
      pipeConnected: Boolean(this.socket && !this.socket.destroyed),
      breakawaySupported: this.breakawaySupported,
      ptyHostFallbackReason: this.fallbackReason,
      recoveredSessionCount: this.recoveredSessionCount,
    };
  }

  public detachAll(): void {
    if (this.fallbackActive) return;
    if (this.socket && !this.socket.destroyed) {
      this.sendRaw(encodeTph1Json(TPH1_MSG.DETACH, { sessionId: '*' }));
    }
  }

  public async shutdownHost(mode: 'kill-all' | 'detach-idle'): Promise<void> {
    this.stopPingTimer();
    this.intentionalShutdown = true;

    if (this.fallbackActive) {
      await this.fallbackService.shutdownHost(mode);
      return;
    }

    const hostPid = this.hostPid;
    if (this.socket && !this.socket.destroyed) {
      try {
        const raw = await this.sendRpc(
          TPH1_MSG.SHUTDOWN,
          { mode, idleTtlMs: this.policy.idleTtlMs },
          SHUTDOWN_TIMEOUT_MS
        );
        Tph1ShutdownAckSchema.parse(raw);
      } catch {
        // Proceed to cleanup fallback below
      }
      this.disconnectSocketOnly();
    }

    if (mode === 'kill-all') {
      if (hostPid && hostPid > 0) {
        // Wait briefly for clean self-exit before force terminating
        const deadline = Date.now() + 1500;
        while (Date.now() < deadline && isPidAlive(hostPid)) {
          await new Promise((r) => setTimeout(r, 80));
        }
        if (isPidAlive(hostPid)) {
          tryKillPid(hostPid);
        }
      }
      this.clearPersistedMeta();
      this.hostPid = null;
      this.sessions.clear();
    }

    if (this.authToken) {
      this.authToken.fill(0);
      this.authToken = null;
    }
  }

  public disposeAll(): void {
    this.stopPingTimer();
    this.intentionalShutdown = true;
    this.fallbackService.disposeAll();
    if (this.socket && !this.socket.destroyed) {
      try {
        this.socket.write(encodeTph1Json(TPH1_MSG.SHUTDOWN, { mode: 'kill-all' }));
      } catch {}
    }
    this.disconnectSocketOnly();
    if (this.hostPid && this.hostPid > 0) {
      tryKillPid(this.hostPid);
      this.hostPid = null;
    }
    this.clearPersistedMeta();
    this.sessions.clear();
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
