export type ExecutionSource =
  | 'user-typed'
  | 'app-generated'
  | 'package-op'
  | 'workflow'
  | 'ai-draft'
  | 'plugin'
  | 'credential-op'
  | 'system-integration';

export type RiskLevel = 'safe' | 'caution' | 'destructive';

export interface ExecutionPreview {
  source: ExecutionSource;
  action: string;
  executable: string;
  args: string[];
  shell?: string;
  cwd: string;
  riskLevel: RiskLevel;
  riskReasons: string[];
  requiresApproval: boolean;
  expectedChanges?: string;
  limitationsNote?: string;
}

export interface ApprovalChallenge {
  token: string;
  fingerprint: string;
  expiresAt: number;
  preview: ExecutionPreview;
}

export interface ExecutionRequest {
  id: string;
  source: ExecutionSource;
  action: string;
  executable: string;
  args: string[];
  cwd: string;
  shell?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  envOverlay?: Record<string, string>;
  /** Must match an unconsumed ApprovalChallenge token when source requires approval */
  approvalToken?: string;
  /** Optional text piped to stdin and closed immediately */
  stdin?: string;
  /** Read-only probes (e.g. git status, --version, winget list) explicitly marked readOnly */
  readOnly?: boolean;
}

export interface ExecutionResult {
  requestId: string;
  source: ExecutionSource;
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  cancelled: boolean;
  timedOut: boolean;
  elapsedMs: number;
  startedAt: number;
  finishedAt: number;
  error?: string;
}

export interface AuditRecord {
  id: string;
  timestamp: number;
  source: ExecutionSource;
  action: string;
  executable: string;
  argsPreview: string;
  cwd: string;
  riskLevel: RiskLevel;
  approved: boolean;
  ok: boolean;
  exitCode: number | null;
  elapsedMs: number;
  note?: string;
}
