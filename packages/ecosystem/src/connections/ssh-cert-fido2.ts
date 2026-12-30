/**
 * Windows OpenSSH FIDO2 (`sk-ssh-ed25519` / `sk-ecdsa-sha2-nistp256`) &
 * SSH Certificate inspection helpers.
 *
 * Security invariants:
 * - Always invokes `ssh.exe` / `ssh-keygen.exe` using array arguments (`execFileSync` with `shell: false`).
 * - Never reads or exposes private key contents.
 * - Key generation is gated by `ExecutionPolicyEngine` single-use SHA-256 approval tokens.
 * - Never fabricates hardware FIDO2 test results; reports `physicalKeyTestStatus: 'unverified-no-hardware'` honestly.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  Fido2Algorithm,
  SshCertificateInfo,
  WindowsFido2Capability,
} from '@termi/shared';
import type { ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type { ApprovalChallenge } from '../execution/types.js';

export interface SshToolRunner {
  runText(executable: string, args: string[], timeoutMs?: number): {
    ok: boolean;
    stdout: string;
    stderr: string;
  };
  fileExists(filePath: string): boolean;
}

const DEFAULT_RUNNER: SshToolRunner = {
  runText(executable: string, args: string[], timeoutMs = 5000) {
    try {
      const res = spawnSync(executable, args, {
        encoding: 'utf8',
        windowsHide: true,
        timeout: timeoutMs,
        shell: false,
      });
      return {
        ok: res.status === 0,
        stdout: res.stdout ?? '',
        stderr: res.stderr ?? '',
      };
    } catch (err) {
      return {
        ok: false,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
      };
    }
  },
  fileExists(filePath: string) {
    try {
      return fs.existsSync(filePath);
    } catch {
      return false;
    }
  },
};

function resolveOpenSshBinary(name: 'ssh' | 'ssh-keygen', platform = process.platform): string {
  if (platform === 'win32') {
    const systemPath = path.join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'OpenSSH',
      `${name}.exe`
    );
    if (fs.existsSync(systemPath)) return systemPath;
    return `${name}.exe`;
  }
  return name;
}

/**
 * Probes real local OpenSSH capabilities for FIDO2 (`sk-ssh-ed25519`, `sk-ecdsa-sha2-nistp256`)
 * and SSH Certificates (`*-cert-v01@openssh.com`), plus Windows WebAuthn helper presence.
 */
export function probeWindowsFido2Support(opts?: {
  runner?: SshToolRunner;
  platform?: NodeJS.Platform;
}): WindowsFido2Capability {
  const runner = opts?.runner ?? DEFAULT_RUNNER;
  const platform = opts?.platform ?? process.platform;
  const sshBin = resolveOpenSshBinary('ssh', platform);

  const verRes = runner.runText(sshBin, ['-V']);
  const combinedVer = `${verRes.stdout} ${verRes.stderr}`.trim();
  const verMatch = /OpenSSH[^\r\n]*/i.exec(combinedVer);
  const sshInstalled = Boolean(verMatch);
  const sshVersion = verMatch ? verMatch[0].trim() : null;

  const qKeyRes = sshInstalled ? runner.runText(sshBin, ['-Q', 'key']) : { ok: false, stdout: '', stderr: '' };
  const keyLines = qKeyRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);

  const supportsSkEd25519 = keyLines.some((k) => k === 'sk-ssh-ed25519@openssh.com');
  const supportsSkEcdsa = keyLines.some((k) => k === 'sk-ecdsa-sha2-nistp256@openssh.com');
  const supportsCertificates = keyLines.some((k) => k.includes('-cert-v01@openssh.com'));

  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const skHelperPresent =
    platform === 'win32'
      ? runner.fileExists(path.join(systemRoot, 'System32', 'OpenSSH', 'ssh-sk-helper.exe'))
      : false;
  const webAuthnDllPresent =
    platform === 'win32'
      ? runner.fileExists(path.join(systemRoot, 'System32', 'webauthn.dll'))
      : false;

  return {
    sshInstalled,
    sshVersion,
    supportsSkEd25519,
    supportsSkEcdsa,
    supportsCertificates,
    skHelperPresent,
    webAuthnDllPresent,
    platform,
    physicalKeyTestStatus: 'unverified-no-hardware',
  };
}

const EXPIRING_SOON_DAYS = 14;

/**
 * Parses `ssh-keygen -L -f <cert>` stdout into structured SSH certificate metadata.
 */
export function parseSshKeygenCertOutput(
  stdout: string,
  certPath: string,
  nowMs = Date.now()
): SshCertificateInfo {
  const lines = stdout.split(/\r?\n/);
  let keyType: string | undefined;
  let keyId: string | undefined;
  let serial: string | undefined;
  let validAfter: string | undefined;
  let validBefore: string | undefined;
  let status: SshCertificateInfo['status'] = 'unknown';
  let daysRemaining: number | null = null;
  const principals: string[] = [];
  const extensions: string[] = [];

  let section: 'none' | 'principals' | 'extensions' = 'none';

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Match section headers first (OpenSSH 9.5p1 on Windows indents them alongside values)
    const typeMatch = /^Type:\s*(.+)$/i.exec(trimmed);
    if (typeMatch) {
      section = 'none';
      keyType = typeMatch[1].trim();
      continue;
    }

    const idMatch = /^Key ID:\s*"?(.*?)"?$/i.exec(trimmed);
    if (idMatch) {
      section = 'none';
      keyId = idMatch[1].trim();
      continue;
    }

    const serialMatch = /^Serial:\s*(.+)$/i.exec(trimmed);
    if (serialMatch) {
      section = 'none';
      serial = serialMatch[1].trim();
      continue;
    }

    const validForever = /^Valid:\s*forever$/i.exec(trimmed);
    if (validForever) {
      section = 'none';
      status = 'forever';
      continue;
    }

    const validRange = /^Valid:\s*from\s+(\S+)\s+to\s+(\S+)$/i.exec(trimmed);
    if (validRange) {
      section = 'none';
      validAfter = validRange[1];
      validBefore = validRange[2];
      const beforeMs = Date.parse(validBefore);
      if (Number.isFinite(beforeMs)) {
        const diffDays = Math.ceil((beforeMs - nowMs) / (24 * 60 * 60 * 1000));
        daysRemaining = diffDays;
        if (beforeMs < nowMs) {
          status = 'expired';
        } else if (diffDays <= EXPIRING_SOON_DAYS) {
          status = 'expiring-soon';
        } else {
          status = 'valid';
        }
      }
      continue;
    }

    if (/^Principals:/i.test(trimmed)) {
      section = 'principals';
      continue;
    }
    if (/^Extensions:/i.test(trimmed)) {
      section = 'extensions';
      continue;
    }
    if (/^[A-Za-z][A-Za-z0-9 ]*:/.test(trimmed)) {
      section = 'none';
      continue;
    }

    if (rawLine.startsWith('        ') || rawLine.startsWith('\t')) {
      if (section === 'principals') {
        if (trimmed !== '(none)') principals.push(trimmed);
        continue;
      }
      if (section === 'extensions') {
        if (trimmed !== '(none)') extensions.push(trimmed);
        continue;
      }
    }
  }

  return {
    path: certPath,
    valid: Boolean(keyType),
    status,
    keyType,
    keyId,
    serial,
    validAfter,
    validBefore,
    daysRemaining,
    principals,
    extensions,
  };
}

function validateSafeLocalPath(filePath: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = filePath.trim();
  if (!trimmed) return { ok: false, error: 'Path is required.' };
  if (/[\x00-\x1f\x7f]/.test(trimmed) || trimmed.startsWith('-')) {
    return { ok: false, error: 'Invalid path characters.' };
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(trimmed)) {
    return { ok: false, error: 'Path traversal (..) is not allowed.' };
  }
  const expanded =
    trimmed.startsWith('~/') || trimmed.startsWith('~\\')
      ? path.join(os.homedir(), trimmed.slice(2))
      : trimmed;
  return { ok: true, value: path.resolve(expanded) };
}

/**
 * Inspects an SSH certificate file read-only via `ssh-keygen -L -f <certPath>`.
 */
export function inspectSshCertificate(
  certPath: string,
  opts?: { runner?: SshToolRunner; nowMs?: number }
): SshCertificateInfo {
  const validated = validateSafeLocalPath(certPath);
  if (!validated.ok) {
    return {
      path: certPath,
      valid: false,
      status: 'unknown',
      principals: [],
      extensions: [],
      error: validated.error,
    };
  }

  const runner = opts?.runner ?? DEFAULT_RUNNER;
  if (!runner.fileExists(validated.value)) {
    return {
      path: validated.value,
      valid: false,
      status: 'unknown',
      principals: [],
      extensions: [],
      error: 'Certificate file does not exist.',
    };
  }

  const keygenBin = resolveOpenSshBinary('ssh-keygen');
  const res = runner.runText(keygenBin, ['-L', '-f', validated.value]);
  if (!res.ok) {
    return {
      path: validated.value,
      valid: false,
      status: 'unknown',
      principals: [],
      extensions: [],
      error: res.stderr.trim() || 'ssh-keygen failed to parse certificate.',
    };
  }

  return parseSshKeygenCertOutput(res.stdout, validated.value, opts?.nowMs);
}

/**
 * Builds validated array arguments for `ssh-keygen` to generate a FIDO2 security-key pair.
 * Never constructs shell strings.
 */
export function buildFido2KeygenArgs(req: {
  algorithm: Fido2Algorithm;
  outputPath: string;
  comment?: string;
  resident?: boolean;
  verifyRequired?: boolean;
}): { ok: true; args: string[]; resolvedPath: string } | { ok: false; error: string } {
  const validated = validateSafeLocalPath(req.outputPath);
  if (!validated.ok) return validated;

  const args: string[] = ['-t', req.algorithm, '-f', validated.value];
  if (req.resident) {
    args.push('-O', 'resident');
  }
  if (req.verifyRequired) {
    args.push('-O', 'verify-required');
  }
  if (req.comment && req.comment.trim()) {
    const cleanComment = req.comment.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128);
    if (cleanComment && !cleanComment.startsWith('-')) {
      args.push('-C', cleanComment);
    }
  }
  return { ok: true, args, resolvedPath: validated.value };
}

export function createFido2KeygenApproval(
  policy: ExecutionPolicyEngine,
  req: {
    algorithm: Fido2Algorithm;
    outputPath: string;
    comment?: string;
    resident?: boolean;
    verifyRequired?: boolean;
  }
): { ok: true; challenge: ApprovalChallenge; args: string[] } | { ok: false; error: string } {
  const built = buildFido2KeygenArgs(req);
  if (!built.ok) return built;
  const keygenBin = resolveOpenSshBinary('ssh-keygen');
  const challenge = policy.createApprovalChallenge({
    source: 'credential-op',
    action: 'fido2-keygen',
    executable: keygenBin,
    args: built.args,
    cwd: path.dirname(built.resolvedPath),
    expectedChanges: `Generate FIDO2 hardware key (${req.algorithm}) at ${built.resolvedPath}. Touch your security key when prompted.`,
  });
  return { ok: true, challenge, args: built.args };
}

export function executeApprovedFido2Keygen(
  policy: ExecutionPolicyEngine,
  req: {
    algorithm: Fido2Algorithm;
    outputPath: string;
    comment?: string;
    resident?: boolean;
    verifyRequired?: boolean;
    approvalToken: string;
  }
): { ok: true; outputPath: string; message: string } | { ok: false; error: string } {
  const built = buildFido2KeygenArgs(req);
  if (!built.ok) return built;
  const keygenBin = resolveOpenSshBinary('ssh-keygen');
  const auth = policy.authorizeRequest({
    id: `fido2-kg-${Date.now()}`,
    source: 'credential-op',
    action: 'fido2-keygen',
    executable: keygenBin,
    args: built.args,
    cwd: path.dirname(built.resolvedPath),
    approvalToken: req.approvalToken,
  });
  if (!auth.ok) return { ok: false, error: auth.reason };

  try {
    fs.mkdirSync(path.dirname(built.resolvedPath), { recursive: true });
    execFileSync(keygenBin, built.args, {
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: false,
      stdio: ['inherit', 'pipe', 'pipe'],
    });
    return {
      ok: true,
      outputPath: built.resolvedPath,
      message: `Generated FIDO2 key at ${built.resolvedPath}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: `ssh-keygen failed (ensure a FIDO2 security key or Windows Hello authenticator is available): ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}
