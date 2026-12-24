import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SshEnvTag } from '@termi/shared';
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
  tag: SshEnvTag;
  folder?: string;
  tmuxAttach?: boolean;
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

  public createSaveSshHostApproval(params: {
    host: string;
    hostName: string;
    user?: string;
    port?: string;
    identityFile?: string;
    tag?: SshEnvTag;
    folder?: string;
    tmuxAttach?: boolean;
    sshDir?: string;
  }): { ok: true; challenge: ApprovalChallenge; configPath: string } | { ok: false; error: string } {
    const validated = validateSshHostInput(params);
    if (!validated.ok) return validated;

    const sshDir = path.resolve(params.sshDir ?? this.defaultSshDir);
    const configPath = path.join(sshDir, 'config');
    const challenge = this.policy.createApprovalChallenge({
      source: 'credential-op',
      action: `ssh:config-save:${validated.clean.host}`,
      executable: 'write-ssh-config',
      args: [
        configPath,
        validated.clean.host,
        validated.clean.hostName,
        validated.clean.user ?? '',
        validated.clean.port ?? '22',
        validated.clean.tag,
      ],
      cwd: sshDir,
      expectedChanges: `Updates or appends Host "${validated.clean.host}" (${validated.clean.tag.toUpperCase()}) in ${configPath} without modifying other hosts or private keys.`,
    });
    return { ok: true, challenge, configPath };
  }

  public applyApprovedSaveSshHost(params: {
    host: string;
    hostName: string;
    user?: string;
    port?: string;
    identityFile?: string;
    tag?: SshEnvTag;
    folder?: string;
    tmuxAttach?: boolean;
    sshDir?: string;
    approvalToken: string;
  }): { ok: boolean; configPath?: string; error?: string } {
    const validated = validateSshHostInput(params);
    if (!validated.ok) return validated;
    const c = validated.clean;

    const sshDir = path.resolve(params.sshDir ?? this.defaultSshDir);
    const configPath = path.join(sshDir, 'config');
    const auth = this.policy.authorizeRequest({
      id: `ssh_cfg_save_${Date.now()}`,
      source: 'credential-op',
      action: `ssh:config-save:${c.host}`,
      executable: 'write-ssh-config',
      args: [configPath, c.host, c.hostName, c.user ?? '', c.port ?? '22', c.tag],
      cwd: sshDir,
      approvalToken: params.approvalToken,
    });
    if (!auth.ok) return { ok: false, error: auth.reason };

    const blockLines = [
      `# @termi-tag: ${c.tag}`,
      ...(c.folder ? [`# @termi-folder: ${c.folder}`] : []),
      ...(c.tmuxAttach ? ['# @termi-tmux: true'] : []),
      `Host ${c.host}`,
      `    HostName ${c.hostName}`,
      ...(c.user ? [`    User ${c.user}`] : []),
      ...(c.port ? [`    Port ${c.port}`] : []),
      ...(c.identityFile ? [`    IdentityFile ${c.identityFile}`] : []),
      '    StrictHostKeyChecking accept-new',
    ];
    const newBlock = blockLines.join('\n');

    fs.mkdirSync(sshDir, { recursive: true });
    let existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';

    // Replace existing matching Host block (including preceding @termi-* metadata comments) or append
    const lines = existing.split(/\r?\n/);
    const out: string[] = [];
    let i = 0;
    let replaced = false;
    while (i < lines.length) {
      const trimmed = lines[i].trim();
      const hostMatch = /^host\s+(.+)$/i.exec(trimmed.replace(/#.*$/, '').trim());
      if (hostMatch && hostMatch[1].trim() === c.host) {
        // Drop immediately preceding @termi-* comments attached to this block
        while (out.length > 0 && /^#\s*@termi-(?:tag|folder|tmux):/i.test(out[out.length - 1].trim())) {
          out.pop();
        }
        out.push(...newBlock.split('\n'));
        replaced = true;
        i += 1;
        while (i < lines.length) {
          const nextTrim = lines[i].trim();
          const nextHost = /^host\s+/i.test(nextTrim.replace(/#.*$/, '').trim());
          const nextMeta = /^#\s*@termi-(?:tag|folder|tmux):/i.test(nextTrim);
          if (nextHost || nextMeta) break;
          i += 1;
        }
        continue;
      }
      out.push(lines[i]);
      i += 1;
    }

    const finalContent = replaced
      ? `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
      : `${existing.trimEnd() ? `${existing.trimEnd()}\n\n` : ''}${newBlock}\n`;

    const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, finalContent, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, configPath);

    this.policy.recordAudit({
      source: 'credential-op',
      action: `ssh:config-save:${c.host}`,
      executable: 'write-ssh-config',
      args: [configPath, c.host, c.tag],
      cwd: sshDir,
      riskLevel: 'caution',
      approved: true,
      ok: true,
      exitCode: 0,
      elapsedMs: 1,
    });
    return { ok: true, configPath };
  }
}

const SAFE_SSH_ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SAFE_HOSTNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,252}$/;
const SAFE_USER_RE = /^[A-Za-z0-9._-]{1,64}$/;

function validateSshHostInput(params: {
  host: string;
  hostName: string;
  user?: string;
  port?: string;
  identityFile?: string;
  tag?: SshEnvTag;
  folder?: string;
  tmuxAttach?: boolean;
}):
  | {
      ok: true;
      clean: {
        host: string;
        hostName: string;
        user?: string;
        port?: string;
        identityFile?: string;
        tag: SshEnvTag;
        folder?: string;
        tmuxAttach?: boolean;
      };
    }
  | { ok: false; error: string } {
  const host = params.host.trim();
  const hostName = params.hostName.trim();
  if (!SAFE_SSH_ALIAS_RE.test(host) || host.includes('..')) {
    return { ok: false, error: 'Invalid SSH host alias. Use alphanumeric, dot, underscore, or dash.' };
  }
  if (!SAFE_HOSTNAME_RE.test(hostName) || /[\r\n\0]/.test(hostName)) {
    return { ok: false, error: 'Invalid SSH HostName or IP address.' };
  }
  const user = params.user?.trim() || undefined;
  if (user && !SAFE_USER_RE.test(user)) {
    return { ok: false, error: 'Invalid SSH username.' };
  }
  const port = params.port?.trim() || undefined;
  if (port) {
    const n = Number.parseInt(port, 10);
    if (!Number.isInteger(n) || n < 1 || n > 65535 || String(n) !== port) {
      return { ok: false, error: 'SSH port must be an integer between 1 and 65535.' };
    }
  }
  const identityFile = params.identityFile?.trim() || undefined;
  if (identityFile && (/[\r\n\0]/.test(identityFile) || identityFile.includes('..') || identityFile.startsWith('-'))) {
    return { ok: false, error: 'Invalid IdentityFile path.' };
  }
  const rawFolder = params.folder?.trim().replace(/[\r\n\0]/g, '').slice(0, 48) || undefined;
  const tag: SshEnvTag =
    params.tag === 'prod' || params.tag === 'staging' || params.tag === 'dev'
      ? params.tag
      : 'default';
  return {
    ok: true,
    clean: {
      host,
      hostName,
      user,
      port,
      identityFile,
      tag,
      folder: rawFolder,
      tmuxAttach: Boolean(params.tmuxAttach),
    },
  };
}

function inferHostTag(host: string, hostName?: string): SshEnvTag {
  const s = `${host} ${hostName ?? ''}`;
  if (/\b(?:prod|production|prd)\b/i.test(s) || /(?:^|[-_.])(prod|prd)(?:$|[-_.])/i.test(s)) return 'prod';
  if (/\b(?:staging|stage|stg|uat|preprod)\b/i.test(s) || /(?:^|[-_.])(staging|stg|uat)(?:$|[-_.])/i.test(s)) return 'staging';
  if (/\b(?:dev|development|sandbox|local)\b/i.test(s) || /(?:^|[-_.])(dev)(?:$|[-_.])/i.test(s)) return 'dev';
  return 'default';
}

export function parseSshConfig(configPath: string): SshHostProfile[] {
  if (!fs.existsSync(configPath)) return [];
  try {
    const lines = fs.readFileSync(configPath, 'utf8').split(/\r?\n/);
    const profiles: SshHostProfile[] = [];
    let current: SshHostProfile | null = null;
    let pendingTag: SshEnvTag | null = null;
    let pendingFolder: string | undefined;
    let pendingTmux = false;

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      const tagMeta = /^#\s*@termi-tag:\s*(prod|staging|dev|default)\s*$/i.exec(trimmed);
      if (tagMeta) {
        pendingTag = tagMeta[1].toLowerCase() as SshEnvTag;
        continue;
      }
      const folderMeta = /^#\s*@termi-folder:\s*(.+)$/i.exec(trimmed);
      if (folderMeta) {
        pendingFolder = folderMeta[1].trim().slice(0, 48) || undefined;
        continue;
      }
      const tmuxMeta = /^#\s*@termi-tmux:\s*(true|1|yes)\s*$/i.exec(trimmed);
      if (tmuxMeta) {
        pendingTmux = true;
        continue;
      }

      const line = rawLine.replace(/#.*$/, '').trim();
      if (!line) continue;
      const m = /^(\S+)\s+(.+)$/.exec(line);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].trim();

      if (key === 'host') {
        current = {
          host: val,
          tag: pendingTag ?? inferHostTag(val),
          folder: pendingFolder,
          tmuxAttach: pendingTmux || undefined,
          securityWarnings: [],
        };
        pendingTag = null;
        pendingFolder = undefined;
        pendingTmux = false;
        profiles.push(current);
      } else if (current) {
        if (key === 'hostname') {
          current.hostName = val;
          if (current.tag === 'default') current.tag = inferHostTag(current.host, val);
        } else if (key === 'user') current.user = val;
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
