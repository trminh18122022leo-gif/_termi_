import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import * as pty from 'node-pty';
import {
  isRemoteTransportCommand,
  Osc7501StreamParser,
  OscIntegrationParser,
  TerminalOutputShield,
  type AgentStatusSnapshot,
  type Osc52ReadPolicy,
  type Osc7501TrustMode,
  type PtyHostMode,
  type PtyHostStatus,
  type ShellIntegrationCapability,
  type ShellProfile,
  type SshSessionContext,
  type TerminalProgressState,
  type TerminalSessionInfo,
} from '@termi/shared';
import type { PlatformAdapter } from '@termi/platform';
import type { PtyBackend, PtyHostPolicyConfig, ReattachSnapshot } from './pty-backend.js';

const HIGH_WATERMARK_BYTES = 512 * 1024;
const LOW_WATERMARK_BYTES = 128 * 1024;
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
const FLUSH_INTERVAL_FAST_MS = 4;
const FLUSH_INTERVAL_LOADED_MS = 8;
const MAX_CHUNK_SEND_BYTES = 64 * 1024;

export interface PtyDataEvent {
  sessionId: string;
  data: Uint8Array;
  seq: number;
}

export interface PtyExitEvent {
  sessionId: string;
  exitCode: number;
  signal?: number;
}

export interface PtyMetaEvent {
  sessionId: string;
  cwd?: string;
  title?: string;
  exitCode?: number | null;
  promptState?: TerminalSessionInfo['promptState'];
  osc133Marker?: 'A' | 'B' | 'C' | 'D';
  activeCommand?: string;
  liveBuffer?: string;
  liveCursor?: number;
  progress?: TerminalProgressState;
  isAlternateScreen?: boolean;
  isSecretInput?: boolean;
  shellIntegrationActive?: boolean;
  agentStatus?: AgentStatusSnapshot | null;
}

export interface PtyServiceCallbacks {
  onData: (event: PtyDataEvent) => void;
  onExit: (event: PtyExitEvent) => void;
  onMeta: (event: PtyMetaEvent) => void;
  onCommandExecuted?: (event: { sessionId: string; commandLine: string; cwd: string }) => void;
  onCommandCompleted?: (event: {
    sessionId: string;
    commandLine: string;
    cwd: string;
    exitCode: number | null;
    durationMs: number;
  }) => void;
  onContextInvalidated?: (cwd: string) => void;
}

const MAX_REATTACH_BUFFER_BYTES = 64 * 1024;

interface ManagedSession {
  info: TerminalSessionInfo;
  process: pty.IPty;
  parser: OscIntegrationParser;
  osc7501: Osc7501StreamParser;
  liveShield: TerminalOutputShield;
  queue: Buffer[];
  queuedBytes: number;
  inFlightBytes: number;
  reattachChunks: Buffer[];
  reattachBytes: number;
  activeCommandLine: string;
  activeCommandStartedAt: number | null;
  isPaused: boolean;
  seq: number;
  flushTimer: NodeJS.Timeout | null;
  disposed: boolean;
}

let macOsSpawnHelperChecked = false;

/**
 * Ensures macOS `node-pty` `spawn-helper` binaries retain execute permission (`0o755`).
 * `node-pty@1.1.0` macOS prebuilds can ship without `+x`, triggering `posix_spawnp failed.`.
 */
export function ensureMacOsSpawnHelperExecutable(): void {
  if (process.platform !== 'darwin' || macOsSpawnHelperChecked) return;
  macOsSpawnHelperChecked = true;

  const nodePtyRoots = new Set<string>();
  try {
    const nodePtyEntry = require.resolve('node-pty');
    nodePtyRoots.add(path.dirname(path.dirname(nodePtyEntry)));
  } catch {
    // Ignore resolution failure
  }
  if (process.resourcesPath) {
    nodePtyRoots.add(
      path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'node-pty')
    );
  }

  const relCandidates = [
    path.join('prebuilds', 'darwin-arm64', 'spawn-helper'),
    path.join('prebuilds', 'darwin-x64', 'spawn-helper'),
    path.join('build', 'Release', 'spawn-helper'),
  ];

  for (const root of nodePtyRoots) {
    for (const rel of relCandidates) {
      const helperPath = path.join(root, rel);
      try {
        if (!fs.existsSync(helperPath)) continue;
        const st = fs.statSync(helperPath);
        if ((st.mode & 0o111) !== 0o111) {
          fs.chmodSync(helperPath, 0o755);
        }
      } catch {
        // Ignore read-only bundle or missing helper errors
      }
    }
  }
}

export interface ResolvedBundledConpty {
  dllPath: string;
  openConsolePath: string;
  version: string | null;
}

/**
 * Resolves the verified bundled ConPTY directory containing BOTH `conpty.dll` and
 * matching `OpenConsole.exe` (preferring packaged `resources/conpty`, then workspace
 * `resources/conpty`, then node-pty's prebuilt `conpty/` folder).
 */
export function resolveBundledConptyDir(options?: {
  resourcesPath?: string;
  moduleDir?: string;
  cwd?: string;
}): ResolvedBundledConpty | null {
  if (process.platform !== 'win32') return null;
  const archDir = process.arch === 'arm64' ? 'win32-arm64' : 'win32-x64';
  const resourcesPath = options?.resourcesPath ?? (process.resourcesPath || '');
  const moduleDir = options?.moduleDir ?? __dirname;
  const cwd = options?.cwd ?? process.cwd();

  const candidates = [
    resourcesPath ? path.join(resourcesPath, 'conpty') : '',
    path.resolve(moduleDir, '..', '..', '..', '..', 'resources', 'conpty'),
    path.resolve(moduleDir, '..', '..', '..', '..', '..', 'resources', 'conpty'),
    path.resolve(cwd, 'resources', 'conpty'),
    resourcesPath
      ? path.join(
          resourcesPath,
          'app.asar.unpacked',
          'node_modules',
          'node-pty',
          'build',
          'Release',
          'conpty'
        )
      : '',
    resourcesPath
      ? path.join(
          resourcesPath,
          'app.asar.unpacked',
          'node_modules',
          'node-pty',
          'prebuilds',
          archDir,
          'conpty'
        )
      : '',
  ].filter(Boolean);

  try {
    const nodePtyEntry = require.resolve('node-pty');
    const nodePtyRoot = path.dirname(path.dirname(nodePtyEntry));
    candidates.push(path.join(nodePtyRoot, 'build', 'Release', 'conpty'));
    candidates.push(path.join(nodePtyRoot, 'prebuilds', archDir, 'conpty'));
  } catch {
    // Ignore resolution failure
  }

  for (const dir of candidates) {
    const dllPath = path.join(dir, 'conpty.dll');
    const openConsolePath = path.join(dir, 'OpenConsole.exe');
    if (fs.existsSync(dllPath) && fs.existsSync(openConsolePath)) {
      let version: string | null = null;
      const versionFile = path.join(dir, 'VERSION.json');
      if (fs.existsSync(versionFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(versionFile, 'utf8')) as {
            packageVersion?: string;
            files?: { 'conpty.dll'?: { fileVersion?: string } };
          };
          version = parsed.packageVersion ?? parsed.files?.['conpty.dll']?.fileVersion ?? null;
        } catch {
          version = null;
        }
      }
      return { dllPath, openConsolePath, version };
    }
  }
  return null;
}

export interface PtyDiagnostics {
  activeSessionCount: number;
  totalSessionsSpawned: number;
  totalBytesStreamed: number;
  backpressurePauseEvents: number;
  droppedOverflowBytes: number;
  queuedBytesTotal: number;
  ownedPids: number[];
  conptyRuntime: 'bundled-conpty-dll' | 'system-conpty' | 'unix-pty';
  conptyBinaryPath: string | null;
  conptyVersion: string | null;
  conptyFallbackReason: string | null;
  ptyHostMode?: PtyHostMode;
  hostPid?: number | null;
  pipeConnected?: boolean;
  breakawaySupported?: boolean;
  ptyHostFallbackReason?: string | null;
  recoveredSessionCount?: number;
}

export class PtyService implements PtyBackend {
  private readonly sessions = new Map<string, ManagedSession>();
  private totalSessionsSpawned = 0;
  private totalBytesStreamed = 0;
  private backpressurePauseEvents = 0;
  private droppedOverflowBytes = 0;
  private conptyRuntime: PtyDiagnostics['conptyRuntime'] =
    process.platform === 'win32' ? 'system-conpty' : 'unix-pty';
  private conptyBinaryPath: string | null = null;
  private conptyVersion: string | null = null;
  private conptyFallbackReason: string | null = null;
  private osc52ReadPolicy: Osc52ReadPolicy = 'deny';
  private osc7501TrustMode: Osc7501TrustMode = 'local-only';
  private blockDangerousQueries = true;
  private ptyHostFallbackReason: string | null = null;

  constructor(
    private readonly platform: PlatformAdapter,
    private readonly shellScriptsDir: string,
    private readonly callbacks: PtyServiceCallbacks,
    private readonly ptySpawnFn: typeof pty.spawn = pty.spawn
  ) {}

  public async init(): Promise<void> {}

  public setPolicy(policy: PtyHostPolicyConfig): void {
    this.osc52ReadPolicy = policy.osc52ReadPolicy;
    this.osc7501TrustMode = policy.osc7501TrustMode ?? 'local-only';
    this.blockDangerousQueries = policy.blockDangerousQueries;
  }

  public setFallbackReason(reason: string | null): void {
    this.ptyHostFallbackReason = reason;
  }

  public setEcoPaused(_paused: boolean): void {}

  public detachAll(): void {}

  public async shutdownHost(mode: 'kill-all' | 'detach-idle'): Promise<void> {
    if (mode === 'kill-all') {
      this.disposeAll();
    }
  }

  public getHostStatus(): PtyHostStatus {
    return {
      mode: 'in-process-fallback',
      hostPid: null,
      pipeConnected: false,
      breakawaySupported: false,
      persistentRestartEnabled: false,
      recoveredSessionCount: 0,
      fallbackReason:
        this.ptyHostFallbackReason ??
        (process.platform === 'win32' ? null : 'posix-in-process-pty'),
      state: 'fallback',
    };
  }

  public createSession(options: {
    profile: ShellProfile;
    cwd?: string;
    cols: number;
    rows: number;
    shellIntegration: boolean;
    deepPsReadLineSync?: boolean;
    command?: string[];
    sshContext?: SshSessionContext;
  }): TerminalSessionInfo {
    const sessionId = `sess_${crypto.randomBytes(6).toString('hex')}`;
    const resolvedCwd = this.platform.resolveCwd(options.cwd || options.profile.cwd);

    // If an explicit structured command array was requested (e.g. `termi -- git status`),
    // spawn it directly without shell interpolation so arbitrary args cannot inject shell code.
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

    const basePtyOpts = {
      name: 'xterm-256color',
      cols: options.cols,
      rows: options.rows,
      cwd: resolvedCwd,
      env,
    };
    let ptyProc: pty.IPty;
    if (process.platform === 'win32') {
      try {
        ptyProc = this.ptySpawnFn(executable, spawnArgs, {
          ...basePtyOpts,
          useConpty: true,
          useConptyDll: true,
        });
        this.conptyRuntime = 'bundled-conpty-dll';
        this.conptyFallbackReason = null;
        const resolved = resolveBundledConptyDir();
        this.conptyBinaryPath = resolved?.dllPath ?? null;
        this.conptyVersion = resolved?.version ?? null;
      } catch (err) {
        this.conptyFallbackReason = err instanceof Error ? err.message : String(err);
        ptyProc = this.ptySpawnFn(executable, spawnArgs, {
          ...basePtyOpts,
          useConpty: true,
        });
        this.conptyRuntime = 'system-conpty';
        this.conptyBinaryPath = null;
        this.conptyVersion = null;
      }
    } else {
      ensureMacOsSpawnHelperExecutable();
      ptyProc = this.ptySpawnFn(executable, spawnArgs, basePtyOpts);
      this.conptyRuntime = 'unix-pty';
      this.conptyBinaryPath = null;
      this.conptyVersion = null;
      this.conptyFallbackReason = null;
    }

    const info: TerminalSessionInfo = {
      sessionId,
      profileId: options.profile.id,
      shellName: options.profile.name,
      shellKind: options.profile.shellKind,
      pid: ptyProc.pid,
      cwd: resolvedCwd,
      title: options.profile.name,
      cols: options.cols,
      rows: options.rows,
      createdAt: Date.now(),
      exitCode: null,
      status: 'running',
      promptState: 'unknown',
      isAlternateScreen: false,
      isSecretInput: false,
      shellIntegrationActive: integrationPlan.mode !== 'none',
      ...(options.sshContext ? { sshContext: options.sshContext } : {}),
    };

    const managed: ManagedSession = {
      info,
      process: ptyProc,
      parser: new OscIntegrationParser(),
      osc7501: new Osc7501StreamParser(),
      liveShield: new TerminalOutputShield(),
      queue: [],
      queuedBytes: 0,
      inFlightBytes: 0,
      reattachChunks: [],
      reattachBytes: 0,
      activeCommandLine: '',
      activeCommandStartedAt: null,
      isPaused: false,
      seq: 0,
      flushTimer: null,
      disposed: false,
    };

    this.sessions.set(sessionId, managed);
    this.totalSessionsSpawned += 1;

    ptyProc.onData((chunk: string) => {
      if (managed.disposed) return;
      this.handleIncomingPtyData(managed, chunk);
    });

    ptyProc.onExit(({ exitCode, signal }) => {
      managed.info.status = 'exited';
      managed.info.exitCode = exitCode;
      this.flushQueue(managed);
      if (managed.flushTimer) {
        clearTimeout(managed.flushTimer);
        managed.flushTimer = null;
      }
      this.callbacks.onExit({ sessionId, exitCode, signal });
      this.sessions.delete(sessionId);
    });

    return { ...info };
  }

  private handleIncomingPtyData(managed: ManagedSession, chunk: string): void {
    const rawChunkBuf = Buffer.from(chunk, 'utf8');
    const filteredUint8 = managed.liveShield.filterBytes(
      new Uint8Array(rawChunkBuf.buffer, rawChunkBuf.byteOffset, rawChunkBuf.byteLength),
      {
        isReplay: false,
        osc52ReadPolicy: this.osc52ReadPolicy,
        blockDangerousQueries: this.blockDangerousQueries,
      }
    );
    const rawBuf = Buffer.from(
      filteredUint8.buffer,
      filteredUint8.byteOffset,
      filteredUint8.byteLength
    );
    if (rawBuf.byteLength === 0) return;

    const isTrustedOsc7501 =
      this.osc7501TrustMode === 'allow-remote'
        ? true
        : this.osc7501TrustMode === 'off'
          ? false
          : !managed.info.sshContext && !isRemoteTransportCommand(managed.activeCommandLine);

    const osc7501Res = managed.osc7501.feedBytes(
      new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength),
      { trusted: isTrustedOsc7501, isReplay: false }
    );
    if (osc7501Res.changed) {
      managed.info.agentStatus = osc7501Res.snapshot ?? undefined;
      this.callbacks.onMeta({
        sessionId: managed.info.sessionId,
        agentStatus: osc7501Res.snapshot,
      });
    }

    const chunkBuf = Buffer.from(
      osc7501Res.cleanedBytes.buffer,
      osc7501Res.cleanedBytes.byteOffset,
      osc7501Res.cleanedBytes.byteLength
    );
    if (chunkBuf.byteLength === 0) return;

    const chunkBytes = chunkBuf.byteLength;
    this.totalBytesStreamed += chunkBytes;

    // Parse OSC 133/633/7/title/alt-screen metadata without mutating stream
    const filteredStr = chunkBuf.toString('utf8');
    const metaEvent = managed.parser.feed(filteredStr);
    if (metaEvent) {
      let dirty = false;
      const update: PtyMetaEvent = { sessionId: managed.info.sessionId };

      if (metaEvent.cwd && metaEvent.cwd !== managed.info.cwd) {
        managed.info.cwd = metaEvent.cwd;
        update.cwd = metaEvent.cwd;
        dirty = true;
        this.callbacks.onContextInvalidated?.(metaEvent.cwd);
      }
      if (metaEvent.commandLine && !managed.info.isSecretInput) {
        managed.activeCommandLine = metaEvent.commandLine;
        managed.activeCommandStartedAt = Date.now();
        update.activeCommand = metaEvent.commandLine;
        dirty = true;
        this.callbacks.onCommandExecuted?.({
          sessionId: managed.info.sessionId,
          commandLine: metaEvent.commandLine,
          cwd: managed.info.cwd,
        });
      }
      if (metaEvent.title && metaEvent.title !== managed.info.title) {
        managed.info.title = metaEvent.title;
        update.title = metaEvent.title;
        dirty = true;
      }
      if (metaEvent.exitCode !== undefined && metaEvent.exitCode !== managed.info.exitCode) {
        managed.info.exitCode = metaEvent.exitCode;
        update.exitCode = metaEvent.exitCode;
        dirty = true;
      }
      if (metaEvent.exitCode !== undefined) {
        // Command finished — invalidate git/project metadata cache for current CWD
        this.callbacks.onContextInvalidated?.(managed.info.cwd);
      }
      if (metaEvent.promptState && metaEvent.promptState !== managed.info.promptState) {
        managed.info.promptState = metaEvent.promptState;
        update.promptState = metaEvent.promptState;
        dirty = true;
      }
      if (metaEvent.osc133Marker) {
        update.osc133Marker = metaEvent.osc133Marker;
        if (metaEvent.osc133Marker === 'A') {
          const resetRes = managed.osc7501.onPromptReset();
          if (resetRes.changed) {
            managed.info.agentStatus = resetRes.snapshot ?? undefined;
            update.agentStatus = resetRes.snapshot;
          }
        }
        if (metaEvent.osc133Marker === 'C' && managed.activeCommandStartedAt === null) {
          managed.activeCommandStartedAt = Date.now();
        }
        if (metaEvent.osc133Marker === 'D' && managed.activeCommandLine && !managed.info.isSecretInput) {
          const durationMs =
            managed.activeCommandStartedAt !== null
              ? Math.max(0, Date.now() - managed.activeCommandStartedAt)
              : 0;
          this.callbacks.onCommandCompleted?.({
            sessionId: managed.info.sessionId,
            commandLine: managed.activeCommandLine,
            cwd: managed.info.cwd,
            exitCode: metaEvent.exitCode ?? managed.info.exitCode ?? 0,
            durationMs,
          });
          managed.activeCommandLine = '';
          managed.activeCommandStartedAt = null;
        }
        dirty = true;
      }
      if (metaEvent.liveBuffer !== undefined) {
        update.liveBuffer = metaEvent.liveBuffer;
        if (metaEvent.liveCursor !== undefined) {
          update.liveCursor = metaEvent.liveCursor;
        }
        dirty = true;
      }
      if (metaEvent.progress) {
        managed.info.progress = metaEvent.progress;
        update.progress = metaEvent.progress;
        dirty = true;
      }
      if (
        metaEvent.isAlternateScreen !== undefined &&
        metaEvent.isAlternateScreen !== managed.info.isAlternateScreen
      ) {
        managed.info.isAlternateScreen = metaEvent.isAlternateScreen;
        update.isAlternateScreen = metaEvent.isAlternateScreen;
        dirty = true;
      }
      if (
        metaEvent.isSecretInput !== undefined &&
        metaEvent.isSecretInput !== managed.info.isSecretInput
      ) {
        managed.info.isSecretInput = metaEvent.isSecretInput;
        update.isSecretInput = metaEvent.isSecretInput;
        dirty = true;
      }
      if (metaEvent.capability && metaEvent.capability.protocol !== 'none') {
        if (!managed.info.shellIntegrationActive) {
          managed.info.shellIntegrationActive = true;
          update.shellIntegrationActive = true;
          dirty = true;
        }
      }

      if (dirty) {
        this.callbacks.onMeta(update);
      }
    }

    // Maintain bounded 64 KB replay ring buffer for durable renderer-reload reattachment
    managed.reattachChunks.push(chunkBuf);
    managed.reattachBytes += chunkBuf.byteLength;
    while (managed.reattachBytes > MAX_REATTACH_BUFFER_BYTES && managed.reattachChunks.length > 0) {
      const removed = managed.reattachChunks.shift()!;
      managed.reattachBytes -= removed.byteLength;
    }

    // Bounded output queue protection
    while (managed.queuedBytes + chunkBytes > MAX_BUFFERED_BYTES && managed.queue.length > 0) {
      const evicted = managed.queue.shift()!;
      managed.queuedBytes -= evicted.byteLength;
      this.droppedOverflowBytes += evicted.byteLength;
    }

    managed.queue.push(chunkBuf);
    managed.queuedBytes += chunkBuf.byteLength;

    // Backpressure: pause PTY if renderer falls behind high watermark
    if (!managed.isPaused && managed.inFlightBytes + managed.queuedBytes >= HIGH_WATERMARK_BYTES) {
      try {
        managed.process.pause();
        managed.isPaused = true;
        this.backpressurePauseEvents += 1;
      } catch {
        // Ignore if already exited
      }
    }

    // Immediate <1ms flush for small interactive keystrokes to keep latency <=15ms,
    // otherwise coalesce rapid burst output into binary Uint8Array slices (up to 128KB / 4ms).
    if (
      managed.queue.length === 1 &&
      chunkBuf.byteLength <= 512 &&
      managed.inFlightBytes < LOW_WATERMARK_BYTES
    ) {
      this.flushQueue(managed);
    } else if (managed.queuedBytes >= MAX_CHUNK_SEND_BYTES) {
      if (managed.flushTimer) {
        clearTimeout(managed.flushTimer);
        managed.flushTimer = null;
      }
      this.flushQueue(managed);
    } else if (!managed.flushTimer) {
      const adaptiveWindowMs =
        managed.inFlightBytes >= MAX_CHUNK_SEND_BYTES
          ? FLUSH_INTERVAL_LOADED_MS
          : FLUSH_INTERVAL_FAST_MS;
      managed.flushTimer = setTimeout(() => {
        managed.flushTimer = null;
        this.flushQueue(managed);
      }, adaptiveWindowMs);
    }
  }

  private flushQueue(managed: ManagedSession): void {
    if (managed.queue.length === 0) return;

    const batch: Buffer[] = [];
    let payloadBytes = 0;
    while (managed.queue.length > 0) {
      const next = managed.queue[0];
      if (payloadBytes > 0 && payloadBytes + next.byteLength > MAX_CHUNK_SEND_BYTES) {
        break;
      }
      managed.queue.shift();
      managed.queuedBytes -= next.byteLength;
      batch.push(next);
      payloadBytes += next.byteLength;
    }

    if (payloadBytes > 0) {
      managed.seq += 1;
      managed.inFlightBytes += payloadBytes;
      const merged = batch.length === 1 ? batch[0] : Buffer.concat(batch, payloadBytes);
      // Transfer raw Uint8Array slice over Electron IPC (avoids UTF-16 string re-encoding on burst streams)
      const uint8 = new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
      this.callbacks.onData({
        sessionId: managed.info.sessionId,
        data: uint8,
        seq: managed.seq,
      });
    }

    if (managed.queue.length > 0 && !managed.flushTimer) {
      managed.flushTimer = setTimeout(() => {
        managed.flushTimer = null;
        this.flushQueue(managed);
      }, managed.inFlightBytes >= MAX_CHUNK_SEND_BYTES ? FLUSH_INTERVAL_LOADED_MS : FLUSH_INTERVAL_FAST_MS);
    }
  }

  public acknowledgeData(sessionId: string, bytes: number): void {
    const managed = this.sessions.get(sessionId);
    if (!managed || managed.disposed) return;

    managed.inFlightBytes = Math.max(0, managed.inFlightBytes - bytes);
    if (managed.isPaused && managed.inFlightBytes + managed.queuedBytes <= LOW_WATERMARK_BYTES) {
      try {
        managed.process.resume();
        managed.isPaused = false;
      } catch {
        // Ignore if exited
      }
    }
  }

  public write(sessionId: string, data: string): boolean {
    const managed = this.sessions.get(sessionId);
    if (!managed || managed.disposed || managed.info.status !== 'running') return false;
    managed.process.write(data);
    return true;
  }

  public resize(sessionId: string, cols: number, rows: number): boolean {
    const managed = this.sessions.get(sessionId);
    if (!managed || managed.disposed || managed.info.status !== 'running') return false;
    const safeCols = Math.max(10, Math.min(500, Math.floor(cols)));
    const safeRows = Math.max(4, Math.min(200, Math.floor(rows)));
    if (managed.info.cols === safeCols && managed.info.rows === safeRows) return true;
    try {
      managed.process.resize(safeCols, safeRows);
      managed.info.cols = safeCols;
      managed.info.rows = safeRows;
      return true;
    } catch {
      return false;
    }
  }

  public killSession(sessionId: string): boolean {
    const managed = this.sessions.get(sessionId);
    if (!managed) return false;
    managed.disposed = true;
    if (managed.flushTimer) {
      clearTimeout(managed.flushTimer);
      managed.flushTimer = null;
    }
    managed.queue.length = 0;
    managed.queuedBytes = 0;
    managed.reattachChunks.length = 0;
    managed.reattachBytes = 0;
    const pid = managed.info.pid;
    try {
      managed.process.kill();
    } catch {
      // Process may already be gone
    }
    this.sessions.delete(sessionId);

    // Ensure child tree of ONLY this Termi-owned PID is cleaned up on all platforms
    if (pid > 0) {
      if (process.platform === 'win32') {
        terminateOwnedWindowsTree(pid);
      } else {
        terminateOwnedPosixTree(pid);
      }
    }
    return true;
  }

  public listSessions(): TerminalSessionInfo[] {
    return Array.from(this.sessions.values()).map((s) => ({ ...s.info }));
  }

  public getReattachSnapshot(
    sessionId: string,
    _opts?: { fromSeq?: number; maxLines?: number }
  ): ReattachSnapshot | null {
    const managed = this.sessions.get(sessionId);
    if (!managed || managed.disposed) return null;
    let replayBase64 = '';
    if (managed.reattachChunks.length > 0) {
      const rawReplay = Buffer.concat(managed.reattachChunks, managed.reattachBytes);
      const replayShield = new TerminalOutputShield();
      const filtered = replayShield.filterBytes(
        new Uint8Array(rawReplay.buffer, rawReplay.byteOffset, rawReplay.byteLength),
        {
          isReplay: true,
          osc52ReadPolicy: 'deny',
          blockDangerousQueries: true,
        }
      );
      replayBase64 = Buffer.from(
        filtered.buffer,
        filtered.byteOffset,
        filtered.byteLength
      ).toString('base64');
    }
    return {
      session: { ...managed.info },
      replayBase64,
    };
  }

  public getSessionIntelliSenseState(sessionId: string): {
    info: TerminalSessionInfo;
    capability: ShellIntegrationCapability;
  } | null {
    const managed = this.sessions.get(sessionId);
    if (!managed || managed.disposed) return null;
    return {
      info: { ...managed.info },
      capability: managed.parser.getCapability(),
    };
  }

  public getDiagnostics(): PtyDiagnostics {
    let queuedBytesTotal = 0;
    const ownedPids: number[] = [];
    for (const session of this.sessions.values()) {
      queuedBytesTotal += session.queuedBytes;
      if (session.info.pid > 0) ownedPids.push(session.info.pid);
    }
    return {
      activeSessionCount: this.sessions.size,
      totalSessionsSpawned: this.totalSessionsSpawned,
      totalBytesStreamed: this.totalBytesStreamed,
      backpressurePauseEvents: this.backpressurePauseEvents,
      droppedOverflowBytes: this.droppedOverflowBytes,
      queuedBytesTotal,
      ownedPids,
      conptyRuntime: this.conptyRuntime,
      conptyBinaryPath: this.conptyBinaryPath,
      conptyVersion: this.conptyVersion,
      conptyFallbackReason: this.conptyFallbackReason,
      ptyHostMode: 'in-process-fallback',
      hostPid: null,
      pipeConnected: false,
      breakawaySupported: false,
      ptyHostFallbackReason: this.ptyHostFallbackReason,
      recoveredSessionCount: 0,
    };
  }

  public disposeAll(): void {
    const ids = Array.from(this.sessions.keys());
    for (const id of ids) {
      this.killSession(id);
    }
  }
}

function terminateOwnedWindowsTree(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    execFile(
      'taskkill.exe',
      ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true, timeout: 3000 },
      () => {
        // Best-effort cleanup; ignore "process not found" if pty.kill already succeeded
      }
    );
  } catch {
    // Ignore
  }
}

function sendPosixSignalToTree(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Already exited
    }
  }
}

/**
 * Cleanly terminates a POSIX PTY process group:
 * sends SIGTERM first, then escalates to SIGKILL after 250 ms if still alive.
 */
function terminateOwnedPosixTree(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  sendPosixSignalToTree(pid, 'SIGTERM');
  const killTimer = setTimeout(() => {
    try {
      process.kill(pid, 0);
      sendPosixSignalToTree(pid, 'SIGKILL');
    } catch {
      // Process already exited cleanly
    }
  }, 250);
  killTimer.unref?.();
}
