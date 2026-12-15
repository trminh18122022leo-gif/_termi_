/**
 * Separation of command execution origins for Phase 1 security foundation
 * and Phase 2-4 automation, AI agent, package manager, and plugin authorization.
 */
export type CommandExecutionOrigin =
  | 'user-interactive'
  | 'workflow-automation'
  | 'ai-agent'
  | 'package-operation'
  | 'plugin';

export type ApprovalRequirement = 'none' | 'explicit-confirm' | 'elevated-confirm' | 'deny';

export interface AuthorizationPolicy {
  origin: CommandExecutionOrigin;
  defaultRequirement: ApprovalRequirement;
  allowAutoExecute: boolean;
  auditLogRequired: boolean;
}

export const DEFAULT_AUTHORIZATION_POLICIES: Record<CommandExecutionOrigin, AuthorizationPolicy> = {
  'user-interactive': {
    origin: 'user-interactive',
    defaultRequirement: 'none',
    allowAutoExecute: true,
    auditLogRequired: false,
  },
  'workflow-automation': {
    origin: 'workflow-automation',
    defaultRequirement: 'explicit-confirm',
    allowAutoExecute: false,
    auditLogRequired: true,
  },
  'ai-agent': {
    origin: 'ai-agent',
    defaultRequirement: 'explicit-confirm',
    allowAutoExecute: false,
    auditLogRequired: true,
  },
  'package-operation': {
    origin: 'package-operation',
    defaultRequirement: 'explicit-confirm',
    allowAutoExecute: false,
    auditLogRequired: true,
  },
  plugin: {
    origin: 'plugin',
    defaultRequirement: 'explicit-confirm',
    allowAutoExecute: false,
    auditLogRequired: true,
  },
};

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:']);

/**
 * Validates external URLs opened from terminal hyperlinks or UI links.
 * Blocks javascript:, file:, cmd:, ms-msdt:, data:, smb:, etc.
 */
export function validateSafeExternalUrl(rawUrl: string): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, reason: 'URL is empty or exceeds maximum allowed length' };
  }
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      return { ok: false, reason: `Blocked disallowed URL scheme: ${parsed.protocol}` };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, reason: 'Malformed URL' };
  }
}

const SENSITIVE_PATTERNS: RegExp[] = [
  /(?:api[_-]?key|token|secret|password|passwd|authorization)\s*[:=]\s*['"]?([^\s'"]{6,})/gi,
  /gh[pousr]_[A-Za-z0-9_]{20,}/g,
  /sk-[A-Za-z0-9]{20,}/g,
  /-----BEGIN (?:OPENSSH |RSA |EC |PGP )?PRIVATE KEY-----[\s\S]*?-----END [^\n]+-----/g,
];

/**
 * Scrubs sensitive credential patterns before writing any diagnostic log.
 */
export function redactSensitiveText(input: string): string {
  let out = input;
  for (const pattern of SENSITIVE_PATTERNS) {
    out = out.replace(pattern, '[REDACTED]');
  }
  return out;
}
