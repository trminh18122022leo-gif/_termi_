import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { redactSensitiveText } from '@termi/shared';
import type {
  ApprovalChallenge,
  AuditRecord,
  ExecutionPreview,
  ExecutionRequest,
  ExecutionSource,
  RiskLevel,
} from './types.js';

const APPROVAL_TTL_MS = 5 * 60 * 1000;
const MAX_AUDIT_RECORDS = 500;

const DESTRUCTIVE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\brm\s+-[^\s]*r[^\s]*f|\brm\s+-[^\s]*f[^\s]*r/i, reason: 'Recursive forced file deletion (rm -rf)' },
  { re: /\bRemove-Item\b.*-Recurse.*-Force|\bRemove-Item\b.*-Force.*-Recurse/i, reason: 'Recursive forced deletion (Remove-Item)' },
  { re: /\bgit\s+reset\s+--hard\b/i, reason: 'Discards uncommitted working-tree changes (git reset --hard)' },
  { re: /\bgit\s+push\b.*(?:--force(?!-with-lease)|-f\b)/i, reason: 'Force-push overwrites remote Git history' },
  { re: /\bgit\s+clean\b.*-[^\s]*f/i, reason: 'Deletes untracked files permanently (git clean -f)' },
  { re: /\bdocker\s+(?:system|volume|image)\s+prune\b/i, reason: 'Removes Docker containers, volumes, or images' },
  { re: /\b(?:format|mkfs|diskpart|dd\s+if=|bcdedit)\b/i, reason: 'Low-level disk or boot-sector operation' },
  { re: /\b(?:reg\s+delete|Remove-ItemProperty)\b/i, reason: 'Deletes registry keys/values' },
  { re: /\b(?:winget|choco|scoop|brew|apt|dnf|pacman)\s+(?:uninstall|remove|purge)\b/i, reason: 'Uninstalls software packages' },
];

const CAUTION_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\b(?:winget|choco|scoop|brew|apt|dnf|pacman|npm|pnpm|pip|uv|cargo)\s+(?:install|upgrade|update|add|sync)\b/i, reason: 'Installs or modifies packages/dependencies' },
  { re: /\bgit\s+(?:config|rebase|merge|checkout|switch|commit|push|tag)\b/i, reason: 'Mutates Git state or configuration' },
  { re: /\b(?:ssh-keygen|ssh-add|gpg\s+--(?:gen-key|full-generate-key|import))\b/i, reason: 'Modifies SSH/GPG identity or agent state' },
  { re: /\b(?:sudo|runas|gsudo|Start-Process\s+.*-Verb\s+RunAs)\b/i, reason: 'Requests elevated privileges' },
  { re: /\b(?:curl|wget|Invoke-WebRequest|iwr)\b.*(?:\|\s*(?:sh|bash|pwsh|powershell|iex))/i, reason: 'Pipes remote script into shell (high risk)' },
  { re: /\b(?:chmod|chown|icacls|Set-ExecutionPolicy)\b/i, reason: 'Modifies filesystem or execution permissions' },
];

/**
 * Advisory risk classifier. Does NOT rely solely on blacklists — state-changing
 * non-interactive sources always require explicit approval regardless of risk label.
 */
export function classifyCommandRisk(commandText: string): {
  riskLevel: RiskLevel;
  reasons: string[];
} {
  const reasons: string[] = [];
  for (const rule of DESTRUCTIVE_PATTERNS) {
    if (rule.re.test(commandText)) {
      reasons.push(rule.reason);
    }
  }
  if (reasons.length > 0) {
    return { riskLevel: 'destructive', reasons };
  }
  for (const rule of CAUTION_PATTERNS) {
    if (rule.re.test(commandText)) {
      reasons.push(rule.reason);
    }
  }
  if (reasons.length > 0) {
    return { riskLevel: 'caution', reasons };
  }
  return { riskLevel: 'safe', reasons: [] };
}

export function sourceRequiresApproval(source: ExecutionSource, readOnly?: boolean): boolean {
  if (source === 'user-typed') return false;
  if (readOnly) return false;
  // All state-changing non-interactive operations require explicit approval
  return (
    source === 'package-op' ||
    source === 'workflow' ||
    source === 'ai-draft' ||
    source === 'plugin' ||
    source === 'credential-op' ||
    source === 'system-integration' ||
    source === 'app-generated'
  );
}

export function computeRequestFingerprint(input: {
  source: ExecutionSource;
  executable: string;
  args: string[];
  cwd: string;
}): string {
  const payload = JSON.stringify({
    source: input.source,
    executable: input.executable,
    args: input.args,
    cwd: path.resolve(input.cwd),
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Enforces non-bypassable main-process approval checkpoints and maintains
 * redacted structured audit logs for all executed ecosystem actions.
 */
export class ExecutionPolicyEngine {
  private readonly pendingChallenges = new Map<string, ApprovalChallenge>();
  private readonly auditRecords: AuditRecord[] = [];
  private readonly auditFilePath: string | null;

  constructor(auditFilePath?: string) {
    this.auditFilePath = auditFilePath ?? null;
    if (this.auditFilePath) {
      this.loadAuditFromDisk();
    }
  }

  private loadAuditFromDisk(): void {
    if (!this.auditFilePath) return;
    try {
      if (!fs.existsSync(this.auditFilePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.auditFilePath, 'utf8'));
      if (Array.isArray(parsed)) {
        this.auditRecords.push(...(parsed.slice(0, MAX_AUDIT_RECORDS) as AuditRecord[]));
      }
    } catch {
      // Ignore corrupt audit log
    }
  }

  private persistAuditToDisk(): void {
    if (!this.auditFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.auditFilePath), { recursive: true });
      const tmp = `${this.auditFilePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.auditRecords, null, 2), 'utf8');
      fs.renameSync(tmp, this.auditFilePath);
    } catch {
      // Non-fatal
    }
  }

  public createApprovalChallenge(preview: Omit<ExecutionPreview, 'riskLevel' | 'riskReasons' | 'requiresApproval'> & {
    riskLevel?: RiskLevel;
    riskReasons?: string[];
  }): ApprovalChallenge {
    this.pruneExpired();
    const joined = `${preview.executable} ${preview.args.join(' ')}`;
    const risk = classifyCommandRisk(joined);
    const fullPreview: ExecutionPreview = {
      ...preview,
      riskLevel: preview.riskLevel ?? risk.riskLevel,
      riskReasons: preview.riskReasons ?? risk.reasons,
      requiresApproval: sourceRequiresApproval(preview.source, false),
    };

    const fingerprint = computeRequestFingerprint({
      source: fullPreview.source,
      executable: fullPreview.executable,
      args: fullPreview.args,
      cwd: fullPreview.cwd,
    });

    const token = `appr_${crypto.randomBytes(16).toString('hex')}`;
    const challenge: ApprovalChallenge = {
      token,
      fingerprint,
      expiresAt: Date.now() + APPROVAL_TTL_MS,
      preview: fullPreview,
    };

    this.pendingChallenges.set(token, challenge);
    return challenge;
  }

  public authorizeRequest(request: ExecutionRequest): { ok: true; riskLevel: RiskLevel } | { ok: false; reason: string } {
    this.pruneExpired();
    const joined = `${request.executable} ${request.args.join(' ')}`;
    const risk = classifyCommandRisk(joined);

    if (!sourceRequiresApproval(request.source, request.readOnly)) {
      return { ok: true, riskLevel: risk.riskLevel };
    }

    if (!request.approvalToken) {
      return {
        ok: false,
        reason: `Explicit user approval is required before executing ${request.source} action "${request.action}".`,
      };
    }

    const challenge = this.pendingChallenges.get(request.approvalToken);
    if (!challenge) {
      return {
        ok: false,
        reason: 'Invalid, expired, or already-consumed approval token.',
      };
    }

    const fingerprint = computeRequestFingerprint({
      source: request.source,
      executable: request.executable,
      args: request.args,
      cwd: request.cwd,
    });

    if (challenge.fingerprint !== fingerprint) {
      return {
        ok: false,
        reason: 'Approval token does not match the exact command arguments or working directory.',
      };
    }

    // Single-use token consumption prevents replay
    this.pendingChallenges.delete(request.approvalToken);
    return { ok: true, riskLevel: risk.riskLevel };
  }

  public recordAudit(entry: Omit<AuditRecord, 'id' | 'timestamp' | 'argsPreview'> & { args: string[] }): AuditRecord {
    const safeArgs = redactSensitiveText(entry.args.join(' ')).slice(0, 400);
    const record: AuditRecord = {
      id: `aud_${crypto.randomBytes(5).toString('hex')}`,
      timestamp: Date.now(),
      source: entry.source,
      action: entry.action,
      executable: entry.executable,
      argsPreview: safeArgs,
      cwd: entry.cwd,
      riskLevel: entry.riskLevel,
      approved: entry.approved,
      ok: entry.ok,
      exitCode: entry.exitCode,
      elapsedMs: entry.elapsedMs,
      note: entry.note ? redactSensitiveText(entry.note).slice(0, 300) : undefined,
    };

    this.auditRecords.unshift(record);
    if (this.auditRecords.length > MAX_AUDIT_RECORDS) {
      this.auditRecords.length = MAX_AUDIT_RECORDS;
    }
    this.persistAuditToDisk();
    return record;
  }

  public getAuditRecords(limit = 100): AuditRecord[] {
    return this.auditRecords.slice(0, limit);
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [token, challenge] of this.pendingChallenges.entries()) {
      if (challenge.expiresAt <= now) {
        this.pendingChallenges.delete(token);
      }
    }
  }
}
