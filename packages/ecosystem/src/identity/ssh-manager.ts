import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type { SafeProcessRunner } from '../execution/safe-runner.js';
import type { ApprovalChallenge } from '../execution/types.js';

export interface SshPublicKeyInfo {
  name: string;
  publicKeyPath: string;
  hasPrivateKeySibling: boolean;
  algorithm: string;
  bits: number | null;
  fingerprint: string;
  comment: string;
  publicKeyLine: string;
  loadedInAgent: boolean;
}

export interface SshHostProfile {
  host: string;
  hostName?: string;
  user?: string;
  port?: string;
  identityFile?: string;
  securityWarnings: string[];
}

export interface SshOverview {
  sshInstalled: boolean;
  sshVersion: string | null;
  agentAvailable: boolean;
  agentLoadedFingerprints: string[];
  sshDir: string;
  publicKeys: SshPublicKeyInfo[];
  hostProfiles: SshHostProfile[];
  knownHostsCount: number;
  environmentScope: 'windows-native' | 'unix-native';
}

const SAFE_KEY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function isSafeSshKeyName(keyName: string): boolean {
  return SAFE_KEY_NAME_RE.test(keyName) && !keyName.includes('..');
}

/**
 * Native OpenSSH manager.
 * Security invariants:
 * - NEVER reads, logs, or exposes private-key contents to renderer, AI, or plugins.
 * - Prefers Ed25519; never overwrites existing key files.
 * - Never auto-loads keys into ssh-agent, never enables ForwardAgent, never disables host-key verification.
 */
export class SshManagerService {
  constructor(
    private readonly policy: ExecutionPolicyEngine,
    private readonly runner: SafeProcessRunner,
    private readonly defaultSshDir = path.join(os.homedir(), '.ssh')
  ) {}

  public async getOverview(sshDirOverride?: string): Promise<SshOverview> {
    const sshDir = path.resolve(sshDirOverride ?? this.defaultSshDir);

    const verRes = await this.runner.run({
      id: `ssh_ver_${Date.now()}`,
      source: 'credential-op',
      action: 'ssh-version',
      executable: 'ssh',
      args: ['-V'],
      cwd: process.cwd(),
      timeoutMs: 3000,
      readOnly: true,
    });
    const sshVersion = (`${verRes.stdout}\n${verRes.stderr}`).trim().split(/\r?\n/)[0] || null;
    const sshInstalled = Boolean(sshVersion && /OpenSSH/i.test(sshVersion));

    // Check ssh-agent loaded fingerprints
    let agentAvailable = false;
    const agentLoadedFingerprints: string[] = [];
    if (sshInstalled) {
      const addRes = await this.runner.run({
        id: `ssh_add_l_${Date.now()}`,
        source: 'credential-op',
        action: 'ssh-agent-list',
        executable: 'ssh-add',
        args: ['-l'],
        cwd: process.cwd(),
        timeoutMs: 3000,
        readOnly: true,
      });
      // Exit code 0 = keys listed; exit code 1 with "no identities" = agent running but empty
      if (addRes.exitCode === 0) {
        agentAvailable = true;
        for (const line of addRes.stdout.split(/\r?\n/)) {
          const m = /^\d+\s+(SHA256:\S+|MD5:\S+)/.exec(line.trim());
          if (m) agentLoadedFingerprints.push(m[1]);
        }
      } else if (/no identities/i.test(`${addRes.stdout}\n${addRes.stderr}`)) {
        agentAvailable = true;
      }
    }

    // List .pub files ONLY (strictly never reading private keys)
    const publicKeys: SshPublicKeyInfo[] = [];
    if (fs.existsSync(sshDir)) {
      const entries = fs.readdirSync(sshDir);
      const pubFiles = entries.filter((f) => f.endsWith('.pub'));
      for (const pubFile of pubFiles) {
        const pubPath = path.join(sshDir, pubFile);
        const privPath = pubPath.slice(0, -4);
        let pubLine = '';
        try {
          pubLine = fs.readFileSync(pubPath, 'utf8').trim().split(/\r?\n/)[0] ?? '';
        } catch {
          continue;
        }
        const parts = pubLine.split(/\s+/);
        let algorithm = parts[0] ?? 'unknown';
        let comment = parts.slice(2).join(' ');
        let bits: number | null = null;
        let fingerprint = 'unavailable';

        if (sshInstalled) {
          const fpRes = await this.runner.run({
            id: `ssh_fp_${pubFile}`,
            source: 'credential-op',
            action: 'ssh-fingerprint',
            executable: 'ssh-keygen',
            args: ['-lf', pubPath],
            cwd: process.cwd(),
            timeoutMs: 3000,
            readOnly: true,
          });
          if (fpRes.ok) {
            const m = /^(\d+)\s+(\S+)\s+(.*)\s+\(([^)]+)\)$/.exec(fpRes.stdout.trim());
            if (m) {
              bits = Number.parseInt(m[1], 10);
              fingerprint = m[2];
              comment = m[3] || comment;
              algorithm = m[4];
            }
          }
        }

        publicKeys.push({
          name: pubFile.slice(0, -4),
          publicKeyPath: pubPath,
          hasPrivateKeySibling: fs.existsSync(privPath),
          algorithm,
          bits,
          fingerprint,
          comment,
          publicKeyLine: pubLine,
          loadedInAgent: agentLoadedFingerprints.includes(fingerprint),
        });
      }
    }

    const hostProfiles = parseSshConfig(path.join(sshDir, 'config'));
    let knownHostsCount = 0;
    const khPath = path.join(sshDir, 'known_hosts');
    if (fs.existsSync(khPath)) {
      try {
        knownHostsCount = fs
          .readFileSync(khPath, 'utf8')
          .split(/\r?\n/)
          .filter((l) => l.trim() && !l.trim().startsWith('#')).length;
      } catch {}
    }

    return {
      sshInstalled,
      sshVersion,
      agentAvailable,
      agentLoadedFingerprints,
      sshDir,
      publicKeys,
      hostProfiles,
      knownHostsCount,
      environmentScope: process.platform === 'win32' ? 'windows-native' : 'unix-native',
    };
  }

  public createGenerateKeyApproval(params: {
    keyName: string;
    comment: string;
    algorithm?: 'ed25519' | 'rsa';
    sshDir?: string;
  }): { ok: true; challenge: ApprovalChallenge; targetPath: string } | { ok: false; error: string } {
    if (!isSafeSshKeyName(params.keyName)) {
      return { ok: false, error: 'Invalid SSH key name. Must start with alphanumeric and not contain "..".' };
    }
    const sshDir = path.resolve(params.sshDir ?? this.defaultSshDir);
    const targetPath = path.join(sshDir, params.keyName);
    if (fs.existsSync(targetPath) || fs.existsSync(`${targetPath}.pub`)) {
      return { ok: false, error: `Refusing to overwrite existing key "${params.keyName}". Choose a new name.` };
    }

    const alg = params.algorithm ?? 'ed25519';
    const args =
      alg === 'rsa'
        ? ['-t', 'rsa', '-b', '4096', '-C', params.comment.trim() || 'termi', '-f', targetPath]
        : ['-t', 'ed25519', '-C', params.comment.trim() || 'termi', '-f', targetPath];

    const challenge = this.policy.createApprovalChallenge({
      source: 'credential-op',
      action: `ssh:keygen:${params.keyName}`,
      executable: 'ssh-keygen',
      args,
      cwd: sshDir,
      expectedChanges: `Creates new ${alg.toUpperCase()} SSH keypair at ${targetPath} and ${targetPath}.pub. Private key is never exposed to Termi UI.`,
    });

    return { ok: true, challenge, targetPath };
  }

  public async executeApprovedKeygen(params: {
    keyName: string;
    comment: string;
    algorithm?: 'ed25519' | 'rsa';
    passphrase?: string;
    sshDir?: string;
    approvalToken: string;
  }): Promise<{ ok: boolean; publicKeyPath?: string; error?: string }> {
    if (!isSafeSshKeyName(params.keyName)) {
      return { ok: false, error: 'Invalid SSH key name.' };
    }
    const sshDir = path.resolve(params.sshDir ?? this.defaultSshDir);
    const targetPath = path.join(sshDir, params.keyName);
    if (fs.existsSync(targetPath) || fs.existsSync(`${targetPath}.pub`)) {
      return { ok: false, error: `Key "${params.keyName}" already exists; refusing overwrite.` };
    }

    const alg = params.algorithm ?? 'ed25519';
    const baseArgs =
      alg === 'rsa'
        ? ['-t', 'rsa', '-b', '4096', '-C', params.comment.trim() || 'termi', '-f', targetPath]
        : ['-t', 'ed25519', '-C', params.comment.trim() || 'termi', '-f', targetPath];

    // Authorize against the exact challenge fingerprint (excluding passphrase so secret never enters audit)
    const auth = this.policy.authorizeRequest({
      id: `ssh_kg_auth_${Date.now()}`,
      source: 'credential-op',
      action: `ssh:keygen:${params.keyName}`,
      executable: 'ssh-keygen',
      args: baseArgs,
      cwd: sshDir,
      approvalToken: params.approvalToken,
    });
    if (!auth.ok) return { ok: false, error: auth.reason };

    fs.mkdirSync(sshDir, { recursive: true });
    const runArgs = [...baseArgs, '-N', params.passphrase ?? ''];
    const res = await this.runner.run({
      id: `ssh_kg_${Date.now()}`,
      source: 'credential-op',
      action: `ssh:keygen:${params.keyName}`,
      executable: 'ssh-keygen',
      args: runArgs,
      cwd: sshDir,
      timeoutMs: 15_000,
      readOnly: true, // Already authorized & audited below without passphrase
    });

    this.policy.recordAudit({
      source: 'credential-op',
      action: `ssh:keygen:${params.keyName}`,
      executable: 'ssh-keygen',
      args: baseArgs,
      cwd: sshDir,
      riskLevel: 'caution',
      approved: true,
      ok: res.ok,
      exitCode: res.exitCode,
      elapsedMs: res.elapsedMs,
      note: res.ok ? `Created ${alg} keypair (passphrase protected: ${Boolean(params.passphrase)})` : res.stderr,
    });

    if (!res.ok) return { ok: false, error: res.stderr || res.error || 'ssh-keygen failed' };
    return { ok: true, publicKeyPath: `${targetPath}.pub` };
  }
}

function parseSshConfig(configPath: string): SshHostProfile[] {
  if (!fs.existsSync(configPath)) return [];
  try {
    const lines = fs.readFileSync(configPath, 'utf8').split(/\r?\n/);
    const profiles: SshHostProfile[] = [];
    let current: SshHostProfile | null = null;

    for (const rawLine of lines) {
      const line = rawLine.replace(/#.*$/, '').trim();
      if (!line) continue;
      const m = /^(\S+)\s+(.+)$/.exec(line);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].trim();

      if (key === 'host') {
        current = { host: val, securityWarnings: [] };
        profiles.push(current);
      } else if (current) {
        if (key === 'hostname') current.hostName = val;
        else if (key === 'user') current.user = val;
        else if (key === 'port') current.port = val;
        else if (key === 'identityfile') current.identityFile = val;
        else if (key === 'forwardagent' && val.toLowerCase() === 'yes') {
          current.securityWarnings.push('ForwardAgent is enabled (exposes local agent to remote host).');
        } else if (key === 'stricthostkeychecking' && val.toLowerCase() === 'no') {
          current.securityWarnings.push('StrictHostKeyChecking is disabled (vulnerable to MITM).');
        }
      }
    }
    return profiles;
  } catch {
    return [];
  }
}
