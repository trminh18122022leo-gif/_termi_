import type {
  Osc52ReadPolicy,
  Osc7501TrustMode,
  PtyHostMode,
  PtyHostStatus,
  ShellIntegrationCapability,
  ShellProfile,
  SshSessionContext,
  TerminalSessionInfo,
} from '@termi/shared';
import type { PtyDiagnostics } from './pty-service.js';

export interface CreateSessionOptions {
  profile: ShellProfile;
  cwd?: string;
  cols: number;
  rows: number;
  shellIntegration: boolean;
  deepPsReadLineSync?: boolean;
  command?: string[];
  sshContext?: SshSessionContext;
}

export interface PtyHostPolicyConfig {
  keepSessionsAliveOnQuit: boolean;
  idleTtlMs: number;
  crashRecoveryTtlMs: number;
  osc52ReadPolicy: Osc52ReadPolicy;
  osc7501TrustMode?: Osc7501TrustMode;
  blockDangerousQueries: boolean;
}

export interface ReattachSnapshot {
  session: TerminalSessionInfo;
  replayBase64: string;
  currentSeq?: number;
  inAltScreen?: boolean;
}

export interface PtyBackend {
  init(): Promise<void>;
  createSession(options: CreateSessionOptions): Promise<TerminalSessionInfo> | TerminalSessionInfo;
  write(sessionId: string, data: string): boolean;
  resize(sessionId: string, cols: number, rows: number): boolean;
  killSession(sessionId: string): Promise<boolean> | boolean;
  acknowledgeData(sessionId: string, bytes: number): void;
  listSessions(): Promise<TerminalSessionInfo[]> | TerminalSessionInfo[];
  getReattachSnapshot(
    sessionId: string,
    opts?: { fromSeq?: number; maxLines?: number }
  ): Promise<ReattachSnapshot | null> | ReattachSnapshot | null;
  getSessionIntelliSenseState(sessionId: string): {
    info: TerminalSessionInfo;
    capability: ShellIntegrationCapability;
  } | null;
  getDiagnostics(): PtyDiagnostics;
  getHostStatus(): PtyHostStatus;
  setPolicy(policy: PtyHostPolicyConfig): void;
  setEcoPaused(paused: boolean): void;
  detachAll(): void;
  shutdownHost(mode: 'kill-all' | 'detach-idle'): Promise<void>;
  disposeAll(): void;
}

export type { PtyDiagnostics, PtyHostMode, PtyHostStatus };
