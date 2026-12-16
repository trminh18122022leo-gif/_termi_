import type { SafeProcessRunner } from '../execution/safe-runner.js';

export interface GpgKeyInfo {
  fingerprint: string;
  keyId: string;
  algorithm: string;
  bits: number;
  createdAt: string | null;
  expiresAt: string | null;
  validity: string;
  revoked: boolean;
  expired: boolean;
  capabilities: string[];
  uids: string[];
  hasSecretKey: boolean;
  hardwareBacked: boolean;
}

export interface GpgOverview {
  gpgInstalled: boolean;
  gpgVersion: string | null;
  agentRunning: boolean;
  pinentryConfigured: string | null;
  keys: GpgKeyInfo[];
  privateKeyExportEnabled: false;
  policyNote: string;
}

function formatEpoch(raw: string): string | null {
  if (!raw) return null;
  const sec = Number.parseInt(raw, 10);
  if (Number.isNaN(sec) || sec <= 0) return null;
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

function decodeCapabilities(capStr: string): string[] {
  const out: string[] = [];
  if (capStr.includes('s') || capStr.includes('S')) out.push('sign');
  if (capStr.includes('c') || capStr.includes('C')) out.push('certify');
  if (capStr.includes('e') || capStr.includes('E')) out.push('encrypt');
  if (capStr.includes('a') || capStr.includes('A')) out.push('authenticate');
  return out;
}

/**
 * Native GnuPG manager using machine-readable `--with-colons` interfaces and full fingerprints.
 * Security invariants:
 * - Private-key export is strictly disabled.
 * - Never stores passphrases (delegates to native Pinentry).
 * - Never alters trust levels or revokes/deletes keys automatically.
 */
export class GpgManagerService {
  constructor(private readonly runner: SafeProcessRunner) {}

  public async getOverview(gnupgHomeOverride?: string): Promise<GpgOverview> {
    const envOverlay = gnupgHomeOverride ? { GNUPGHOME: gnupgHomeOverride } : undefined;

    const verRes = await this.runner.run({
      id: `gpg_ver_${Date.now()}`,
      source: 'credential-op',
      action: 'gpg-version',
      executable: 'gpg',
      args: ['--version'],
      cwd: process.cwd(),
      envOverlay,
      timeoutMs: 4000,
      readOnly: true,
    });

    if (!verRes.ok) {
      return {
        gpgInstalled: false,
        gpgVersion: null,
        agentRunning: false,
        pinentryConfigured: null,
        keys: [],
        privateKeyExportEnabled: false,
        policyNote: 'GnuPG is not installed on PATH.',
      };
    }

    const gpgVersion = verRes.stdout.trim().split(/\r?\n/)[0] ?? null;

    // Inspect pinentry via gpgconf and verify live gpg-agent ping via gpg-connect-agent
    let agentRunning = false;
    let pinentryConfigured: string | null = null;
    const [confRes, agentRes] = await Promise.all([
      this.runner.run({
        id: `gpgconf_${Date.now()}`,
        source: 'credential-op',
        action: 'gpgconf-check',
        executable: 'gpgconf',
        args: ['--list-components'],
        cwd: process.cwd(),
        envOverlay,
        timeoutMs: 3000,
        readOnly: true,
      }),
      this.runner.run({
        id: `gpg_agent_ping_${Date.now()}`,
        source: 'credential-op',
        action: 'gpg-agent-ping',
        executable: 'gpg-connect-agent',
        args: ['--no-autostart', 'GETINFO version', '/bye'],
        cwd: process.cwd(),
        envOverlay,
        timeoutMs: 2500,
        readOnly: true,
      }),
    ]);
    if (confRes.ok) {
      const pinLine = confRes.stdout.split(/\r?\n/).find((l) => l.startsWith('pinentry:'));
      if (pinLine) {
        pinentryConfigured = pinLine.split(':').slice(2).join(':').trim() || 'native pinentry';
      }
    }
    agentRunning = agentRes.ok && agentRes.stdout.includes('OK');

    // Machine-readable public keys + secret keys
    const [pubRes, secRes] = await Promise.all([
      this.runner.run({
        id: `gpg_pub_${Date.now()}`,
        source: 'credential-op',
        action: 'gpg-list-keys',
        executable: 'gpg',
        args: ['--batch', '--with-colons', '--fingerprint', '--list-keys'],
        cwd: process.cwd(),
        envOverlay,
        timeoutMs: 6000,
        readOnly: true,
      }),
      this.runner.run({
        id: `gpg_sec_${Date.now()}`,
        source: 'credential-op',
        action: 'gpg-list-secret-keys',
        executable: 'gpg',
        args: ['--batch', '--with-colons', '--fingerprint', '--list-secret-keys'],
        cwd: process.cwd(),
        envOverlay,
        timeoutMs: 6000,
        readOnly: true,
      }),
    ]);

    const secretFingerprints = new Map<string, { hardwareBacked: boolean }>();
    if (secRes.ok) {
      let inSec = false;
      let hardware = false;
      for (const line of secRes.stdout.split(/\r?\n/)) {
        const fields = line.split(':');
        if (fields[0] === 'sec') {
          inSec = true;
          hardware = fields[14] === '>' || fields[14] === 'card';
        } else if (fields[0] === 'fpr' && inSec && fields[9]) {
          secretFingerprints.set(fields[9], { hardwareBacked: hardware });
          inSec = false;
        }
      }
    }

    const keys = pubRes.ok ? parseGpgColons(pubRes.stdout, secretFingerprints) : [];

    return {
      gpgInstalled: true,
      gpgVersion,
      agentRunning,
      pinentryConfigured: pinentryConfigured ?? 'Native GnuPG Pinentry',
      keys,
      privateKeyExportEnabled: false,
      policyNote:
        'Private-key export is disabled. Passphrases are handled exclusively by native Pinentry and never stored by Termi.',
    };
  }

  public async exportPublicKey(
    fingerprint: string,
    gnupgHomeOverride?: string
  ): Promise<{ ok: boolean; armoredPublicKey?: string; error?: string }> {
    if (!/^[A-Fa-f0-9]{16,40}$/.test(fingerprint)) {
      return { ok: false, error: 'Expected a valid hexadecimal GPG fingerprint.' };
    }
    const res = await this.runner.run({
      id: `gpg_exp_${Date.now()}`,
      source: 'credential-op',
      action: 'gpg-export-public',
      executable: 'gpg',
      args: ['--batch', '--armor', '--export', fingerprint],
      cwd: process.cwd(),
      envOverlay: gnupgHomeOverride ? { GNUPGHOME: gnupgHomeOverride } : undefined,
      timeoutMs: 5000,
      readOnly: true,
    });
    if (!res.ok || !res.stdout.includes('BEGIN PGP PUBLIC KEY BLOCK')) {
      return { ok: false, error: res.stderr || 'Public key not found.' };
    }
    return { ok: true, armoredPublicKey: res.stdout };
  }
}

function parseGpgColons(
  stdout: string,
  secretMap: Map<string, { hardwareBacked: boolean }>
): GpgKeyInfo[] {
  const keys: GpgKeyInfo[] = [];
  let current: GpgKeyInfo | null = null;
  let waitingPrimaryFpr = false;

  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    const f = line.split(':');
    const type = f[0];

    if (type === 'pub') {
      const validity = f[1] || 'unknown';
      current = {
        fingerprint: '',
        keyId: f[4] || '',
        algorithm: f[3] || 'unknown',
        bits: Number.parseInt(f[2] || '0', 10) || 0,
        createdAt: formatEpoch(f[5] || ''),
        expiresAt: formatEpoch(f[6] || ''),
        validity,
        revoked: validity === 'r',
        expired: validity === 'e',
        capabilities: decodeCapabilities(f[11] || ''),
        uids: [],
        hasSecretKey: false,
        hardwareBacked: false,
      };
      waitingPrimaryFpr = true;
      keys.push(current);
    } else if (type === 'fpr' && current && waitingPrimaryFpr && f[9]) {
      current.fingerprint = f[9];
      const secInfo = secretMap.get(f[9]);
      if (secInfo) {
        current.hasSecretKey = true;
        current.hardwareBacked = secInfo.hardwareBacked;
      }
      waitingPrimaryFpr = false;
    } else if (type === 'uid' && current && f[9]) {
      current.uids.push(f[9].replace(/\\x3a/gi, ':'));
    }
  }

  return keys;
}
