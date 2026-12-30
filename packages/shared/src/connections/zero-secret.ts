/**
 * Zero-Secret External Password Manager Contracts & Reference Validators.
 * Pure browser + Node ES (zero `node:*` imports).
 *
 * Supported providers:
 * - 1Password CLI (`op`): op://<vault>/<item>[/<section>]/<field>
 * - Bitwarden CLI (`bw`): bw://<item>/<field> (field: password | username | notes | totp)
 * - KeePassXC CLI (`keepassxc-cli`): keepassxc://<entryPath>[#<attribute>]
 * - Windows Credential Manager (`CredReadW`): wincred://<targetName>[#password|#username]
 */
import { z } from 'zod';

export const ZeroSecretProviderIdSchema = z.enum([
  'onepassword',
  'bitwarden',
  'keepassxc',
  'wincred',
]);
export type ZeroSecretProviderId = z.infer<typeof ZeroSecretProviderIdSchema>;

export const SecretStorageModeSchema = z.enum(['safe-storage', 'zero-secret']);
export type SecretStorageMode = z.infer<typeof SecretStorageModeSchema>;

export type ZeroSecretErrorCode =
  | 'PROVIDER_NOT_INSTALLED'
  | 'VAULT_LOCKED'
  | 'TIMEOUT'
  | 'INVALID_REFERENCE'
  | 'INJECTION_BLOCKED'
  | 'SECRET_NOT_FOUND'
  | 'PROVIDER_ERROR'
  | 'UNSUPPORTED_PLATFORM'
  | 'PLATFORM_UNSUPPORTED';

export interface ZeroSecretProviderStatus {
  id: ZeroSecretProviderId;
  available: boolean;
  version: string | null;
  vaultStatus: 'ready' | 'locked' | 'not-installed' | 'unknown' | 'unsupported';
  detail?: string;
}

export interface ZeroSecretResolveSummary {
  ok: boolean;
  provider?: ZeroSecretProviderId;
  byteLength?: number;
  code?: ZeroSecretErrorCode;
  error?: string;
}

export type ParsedZeroSecretRef =
  | {
      provider: 'onepassword';
      raw: string;
      vault: string;
      item: string;
      section?: string;
      field: string;
    }
  | {
      provider: 'bitwarden';
      raw: string;
      item: string;
      field: 'password' | 'username' | 'notes' | 'totp';
    }
  | {
      provider: 'keepassxc';
      raw: string;
      entryPath: string;
      attribute: string;
    }
  | {
      provider: 'wincred';
      raw: string;
      targetName: string;
      field: 'password' | 'username';
    };

export type ParseZeroSecretResult =
  | { ok: true; ref: ParsedZeroSecretRef }
  | { ok: false; code: 'INVALID_REFERENCE' | 'INJECTION_BLOCKED'; error: string };

const MAX_REF_LENGTH = 512;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f-\x9f]/;
const SHELL_METACHAR_RE = /[;|&`<>]|\$\(/;

function hasInjectionRisk(value: string): boolean {
  return CONTROL_CHAR_RE.test(value) || SHELL_METACHAR_RE.test(value);
}

function isUnsafeSegment(seg: string): boolean {
  return (
    !seg ||
    seg.trim().length === 0 ||
    seg.startsWith('-') ||
    seg === '.' ||
    seg === '..' ||
    hasInjectionRisk(seg)
  );
}

export function parseZeroSecretReference(rawInput: string): ParseZeroSecretResult {
  if (typeof rawInput !== 'string') {
    return { ok: false, code: 'INVALID_REFERENCE', error: 'Secret reference must be a string.' };
  }
  if (rawInput.length === 0 || rawInput.length > MAX_REF_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_REFERENCE',
      error: `Secret reference must be between 1 and ${MAX_REF_LENGTH} characters.`,
    };
  }
  if (CONTROL_CHAR_RE.test(rawInput)) {
    return {
      ok: false,
      code: 'INJECTION_BLOCKED',
      error: 'Control characters or newlines are forbidden in secret references.',
    };
  }
  const raw = rawInput.trim();
  if (!raw || raw.startsWith('-')) {
    return {
      ok: false,
      code: 'INJECTION_BLOCKED',
      error: 'Secret reference cannot be empty or start with "-".',
    };
  }
  if (SHELL_METACHAR_RE.test(raw)) {
    return {
      ok: false,
      code: 'INJECTION_BLOCKED',
      error: 'Forbidden shell operator detected in secret reference.',
    };
  }

  const schemeMatch = /^(op|bw|keepassxc|wincred):\/\/(.+)$/.exec(raw);
  if (!schemeMatch) {
    return {
      ok: false,
      code: 'INVALID_REFERENCE',
      error:
        'Unsupported reference scheme. Expected op://, bw://, keepassxc://, or wincred://.',
    };
  }

  const scheme = schemeMatch[1];
  const rest = schemeMatch[2];

  if (scheme === 'op') {
    if (rest.includes('#') || rest.includes('?')) {
      return {
        ok: false,
        code: 'INVALID_REFERENCE',
        error: '1Password reference cannot contain "#" or "?" characters.',
      };
    }
    const parts = rest.split('/');
    if (parts.length !== 3 && parts.length !== 4) {
      return {
        ok: false,
        code: 'INVALID_REFERENCE',
        error: 'Expected op://<vault>/<item>/<field> or op://<vault>/<item>/<section>/<field>.',
      };
    }
    if (parts.some((p) => isUnsafeSegment(p))) {
      return {
        ok: false,
        code: 'INJECTION_BLOCKED',
        error: '1Password reference contains empty or unsafe path segment.',
      };
    }
    if (parts.length === 3) {
      return {
        ok: true,
        ref: {
          provider: 'onepassword',
          raw,
          vault: parts[0],
          item: parts[1],
          field: parts[2],
        },
      };
    }
    return {
      ok: true,
      ref: {
        provider: 'onepassword',
        raw,
        vault: parts[0],
        item: parts[1],
        section: parts[2],
        field: parts[3],
      },
    };
  }

  if (scheme === 'bw') {
    const parts = rest.split('/');
    if (parts.length !== 2) {
      return {
        ok: false,
        code: 'INVALID_REFERENCE',
        error: 'Expected bw://<item>/<field> (password, username, notes, or totp).',
      };
    }
    const [item, fieldRaw] = parts;
    if (isUnsafeSegment(item) || isUnsafeSegment(fieldRaw)) {
      return {
        ok: false,
        code: 'INJECTION_BLOCKED',
        error: 'Bitwarden reference contains empty or unsafe segment.',
      };
    }
    const field = fieldRaw.toLowerCase();
    if (field !== 'password' && field !== 'username' && field !== 'notes' && field !== 'totp') {
      return {
        ok: false,
        code: 'INVALID_REFERENCE',
        error: `Unsupported Bitwarden field "${fieldRaw}". Use password, username, notes, or totp.`,
      };
    }
    return {
      ok: true,
      ref: { provider: 'bitwarden', raw, item, field },
    };
  }

  if (scheme === 'keepassxc') {
    const hashIdx = rest.indexOf('#');
    const entryPath = (hashIdx >= 0 ? rest.slice(0, hashIdx) : rest).replace(/^\/+/, '');
    const attrRaw = hashIdx >= 0 ? rest.slice(hashIdx + 1) : 'Password';
    if (!entryPath) {
      return {
        ok: false,
        code: 'INVALID_REFERENCE',
        error: 'Expected keepassxc://<entryPath>[#<attribute>].',
      };
    }
    const segs = entryPath.split('/');
    if (segs.some((s) => isUnsafeSegment(s))) {
      return {
        ok: false,
        code: 'INJECTION_BLOCKED',
        error: 'KeePassXC entry path contains empty or unsafe segment.',
      };
    }
    if (!attrRaw || isUnsafeSegment(attrRaw) || !/^[A-Za-z0-9._-]+$/.test(attrRaw)) {
      return {
        ok: false,
        code: 'INJECTION_BLOCKED',
        error: 'KeePassXC attribute name contains invalid characters.',
      };
    }
    return {
      ok: true,
      ref: { provider: 'keepassxc', raw, entryPath, attribute: attrRaw },
    };
  }

  // wincred
  const hashIdx = rest.indexOf('#');
  const targetName = hashIdx >= 0 ? rest.slice(0, hashIdx) : rest;
  const fieldRaw = (hashIdx >= 0 ? rest.slice(hashIdx + 1) : 'password').toLowerCase();
  if (!targetName || targetName.startsWith('-') || hasInjectionRisk(targetName)) {
    return {
      ok: false,
      code: 'INJECTION_BLOCKED',
      error: 'Windows Credential target name is empty or unsafe.',
    };
  }
  if (fieldRaw !== 'password' && fieldRaw !== 'username') {
    return {
      ok: false,
      code: 'INVALID_REFERENCE',
      error: `Unsupported Windows Credential field "${fieldRaw}". Use password or username.`,
    };
  }
  return {
    ok: true,
    ref: { provider: 'wincred', raw, targetName, field: fieldRaw },
  };
}

export function validateKeepassDbPath(
  rawPath: string
): { ok: true; value: string } | { ok: false; code: 'INVALID_REFERENCE' | 'INJECTION_BLOCKED'; error: string } {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { ok: false, code: 'INVALID_REFERENCE', error: 'KeePassXC database path is required.' };
  }
  if (rawPath.length > 512) {
    return { ok: false, code: 'INVALID_REFERENCE', error: 'KeePassXC database path is too long.' };
  }
  if (CONTROL_CHAR_RE.test(rawPath) || SHELL_METACHAR_RE.test(rawPath)) {
    return {
      ok: false,
      code: 'INJECTION_BLOCKED',
      error: 'KeePassXC database path contains forbidden control or shell characters.',
    };
  }
  const trimmed = rawPath.trim();
  if (trimmed.startsWith('-')) {
    return {
      ok: false,
      code: 'INJECTION_BLOCKED',
      error: 'KeePassXC database path cannot start with "-".',
    };
  }
  if (/(^|[\\/])\.\.([\\/]|$)/.test(trimmed)) {
    return {
      ok: false,
      code: 'INJECTION_BLOCKED',
      error: 'KeePassXC database path cannot contain parent traversal segments ("..").',
    };
  }
  if (!trimmed.toLowerCase().endsWith('.kdbx')) {
    return {
      ok: false,
      code: 'INVALID_REFERENCE',
      error: 'KeePassXC database file must end with .kdbx.',
    };
  }
  return { ok: true, value: trimmed };
}
