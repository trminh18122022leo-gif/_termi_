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

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);

/**
 * Validates external URLs opened from terminal hyperlinks or UI links.
 * Blocks javascript:, file:, cmd:, ms-msdt:, data:, smb:, control characters, etc.
 */
export function validateSafeExternalUrl(rawUrl: string): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, reason: 'URL is empty or exceeds maximum allowed length' };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, reason: 'Blocked URL containing control characters' };
  }
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      return { ok: false, reason: `Blocked disallowed URL scheme: ${parsed.protocol}` };
    }
    if (parsed.protocol === 'mailto:') {
      const target = decodeURIComponent(parsed.pathname || '').trim();
      if (!target || !target.includes('@') || /[\s<>]/.test(target)) {
        return { ok: false, reason: 'Malformed mailto recipient' };
      }
      return { ok: true, url: parsed.toString() };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, reason: 'Malformed URL' };
  }
}

/**
 * Produces an unambiguous display summary (real scheme + host/recipient) for OSC 8
 * hyperlink hover previews so deceptive link labels cannot spoof destinations.
 */
export function describeExternalLinkTarget(rawUrl: string): {
  ok: boolean;
  scheme: string;
  hostOrTarget: string;
  summary: string;
  reason?: string;
} {
  const check = validateSafeExternalUrl(rawUrl);
  if (!check.ok) {
    let scheme = 'unknown:';
    try {
      scheme = new URL(rawUrl.trim()).protocol || 'unknown:';
    } catch {
      const match = rawUrl.trim().match(/^([a-zA-Z][a-zA-Z0-9+.-]*:)/);
      if (match) scheme = match[1].toLowerCase();
    }
    return {
      ok: false,
      scheme,
      hostOrTarget: rawUrl.trim().slice(0, 64),
      summary: `Blocked (${scheme})`,
      reason: check.reason,
    };
  }

  const parsed = new URL(check.url);
  if (parsed.protocol === 'mailto:') {
    const recipient = parsed.pathname.slice(0, 96);
    return {
      ok: true,
      scheme: 'mailto:',
      hostOrTarget: recipient,
      summary: `mailto: ${recipient}`,
    };
  }
  const host = parsed.host;
  return {
    ok: true,
    scheme: parsed.protocol,
    hostOrTarget: host,
    summary: `${parsed.protocol}//${host}`,
  };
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
