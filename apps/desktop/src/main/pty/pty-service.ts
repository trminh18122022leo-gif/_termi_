import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import * as pty from 'node-pty';
import {
  OscIntegrationParser,
  type ShellIntegrationCapability,
  type ShellProfile,
  type TerminalProgressState,
  type TerminalSessionInfo,
} from '@termi/shared';
import type { PlatformAdapter } from '@termi/platform';

const HIGH_WATERMARK_BYTES = 512 * 1024;
const LOW_WATERMARK_BYTES = 128 * 1024;
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
const FLUSH_INTERVAL_MS = 4;
const MAX_CHUNK_SEND_BYTES = 128 * 1024;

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
}

export interface PtyServiceCallbacks {
  onData: (event: PtyDataEvent) => void;
  onExit: (event: PtyExitEvent) => void;
  onMeta: (event: PtyMetaEvent) => void;
  onCommandExecuted?: (event: { sessionId: string; commandLine: string; cwd: string }) => void;
  onContextInvalidated?: (cwd: string) => void;
}

interface ManagedSession {
  info: TerminalSessionInfo;
  process: pty.IPty;
  parser: OscIntegrationParser;
  queue: Buffer[];
  queuedBytes: number;
  inFlightBytes: number;
  isPaused: boolean;
  seq: number;
  flushTimer: NodeJS.Timeout | null;
  disposed: boolean;
}

export interface PtyDiagnostics {
  activeSessionCount: number;
  totalSessionsSpawned: number;
  totalBytesStreamed: number;
  backpressurePauseEvents: number;
  droppedOverflowBytes: number;
  queuedBytesTotal: number;
  ownedPids: number[];
}

export class PtyService {
  private readonly sessions = new Map<string, ManagedSession>();
  private totalSessionsSpawned = 0;
  private totalBytesStreamed = 0;
  private backpressurePauseEvents = 0;
  private droppedOverflowBytes = 0;

  constructor(
    private readonly platform: PlatformAdapter,
    private readonly shellScriptsDir: string,
    private readonly callbacks: PtyServiceCallbacks
  ) {}

  public createSession(options: {
    profile: ShellProfile;
    cwd?: string;
    cols: number;
    rows: number;
    shellIntegration: boolean;
    deepPsReadLineSync?: boolean;
    command?: string[];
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
        ptyProc = pty.spawn(executable, spawnArgs, {
          ...basePtyOpts,
          useConpty: true,
          useConptyDll: true,
        });
      } catch {
        ptyProc = pty.spawn(executable, spawnArgs, {
          ...basePtyOpts,
          useConpty: true,
        });
      }
    } else {
      ptyProc = pty.spawn(executable, spawnArgs, basePtyOpts);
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
    };

    const managed: ManagedSession = {
      info,
      process: ptyProc,
      parser: new OscIntegrationParser(),
      queue: [],
      queuedBytes: 0,
      inFlightBytes: 0,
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
    const chunkBytes = Buffer.byteLength(chunk, 'utf8');
    this.totalBytesStreamed += chunkBytes;

    // Parse OSC 133/633/7/title/alt-screen metadata without mutating stream
    const metaEvent = managed.parser.feed(chunk);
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

    const chunkBuf = Buffer.from(chunk, 'utf8');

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
      managed.flushTimer = setTimeout(() => {
        managed.flushTimer = null;
        this.flushQueue(managed);
      }, FLUSH_INTERVAL_MS);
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
      }, FLUSH_INTERVAL_MS);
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
    const pid = managed.info.pid;
    try {
      managed.process.kill();
    } catch {
      // Process may already be gone
    }
    this.sessions.delete(sessionId);

    // Ensure child tree of ONLY this Termi-owned PID is cleaned up on Windows
    if (process.platform === 'win32' && pid > 0) {
      terminateOwnedWindowsTree(pid);
    }
    return true;
  }

  public listSessions(): TerminalSessionInfo[] {
    return Array.from(this.sessions.values()).map((s) => ({ ...s.info }));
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
