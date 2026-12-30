/**
 * Encrypted Private Git Sync Service (Prompt 16).
 *
 * Syncs non-secret Termi configuration (Groups, Hosts, non-secret/Zero-Secret Identities,
 * Port Forward rules, optional non-secret Settings) across machines via the user's own Git repo.
 *
 * Layout (per-entity encrypted files for clean two-machine merges):
 * - `vault/kdf.json` (Argon2id salt, params, encrypted canary)
 * - `vault/groups/<id>.enc.json`
 * - `vault/hosts/<id>.enc.json`
 * - `vault/identities/<id>.enc.json`
 * - `vault/port-forwards/<id>.enc.json`
 * - `vault/settings.enc.json` (optional)
 *
 * Security invariants:
 * - Zero plaintext configuration or secrets ever enter the Git working tree or history.
 * - Passphrase is NEVER persisted to disk, logs, or config JSON.
 * - All `git` invocations use `spawn(gitBin, ['-c', 'protocol.ext.allow=never', ...args], { shell: false })`.
 * - Warns loudly and requires explicit confirmation before first push or pushing to a public repo.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseHostedGitRepo,
  validateGitBranchName,
  validateGitCommitHash,
  validateGitRemoteUrl,
  type ConnectionGroup,
  type ConnectionHost,
  type GitSyncCommitEntry,
  type GitSyncConfig,
  type GitSyncConflictItem,
  type GitSyncConflictResolution,
  type GitSyncEntityType,
  type GitSyncRemoteCheckResult,
  type GitSyncStatusSnapshot,
  type KeychainIdentity,
  type PortForwardRule,
} from '@termi/shared';
import type { ConnectionVaultService } from './connection-vault.js';
import type { PortForwardManagerService } from './port-forward-manager.js';
import {
  createKdfMetadata,
  decryptEntityEnvelope,
  encryptEntityEnvelope,
  OWASP_ARGON2ID_PARAMS,
  verifyKdfPassphrase,
  type Argon2idParams,
  type EncryptedEntityEnvelope,
  type GitSyncKdfMetadata,
} from './git-sync-crypto.js';

export interface GitSyncSettingsAdapter {
  getSyncableSettings(): Record<string, unknown>;
  applySyncableSettings(settings: Record<string, unknown>): void;
}

export interface GitSyncServiceOptions {
  repoDir?: string;
  gitBin?: string;
  argon2Params?: Argon2idParams;
  fetchFn?: typeof fetch;
  settingsAdapter?: GitSyncSettingsAdapter;
  authorName?: string;
  authorEmail?: string;
}

export interface GitSyncRunResult {
  ok: boolean;
  status:
    | 'synced'
    | 'conflict'
    | 'needs-first-push-confirm'
    | 'needs-public-repo-confirm'
    | 'error';
  commitHash?: string;
  pulled?: boolean;
  pushed?: boolean;
  conflicts?: GitSyncConflictItem[];
  warning?: string;
  error?: string;
  state: GitSyncStatusSnapshot;
}

interface GitCmdResult {
  code: number | null;
  stdout: string;
  stderr: string;
  enoent: boolean;
}

const DEFAULT_CONFIG: GitSyncConfig = {
  enabled: false,
  remoteUrl: '',
  branch: 'main',
  syncSettings: false,
  confirmedFirstPushRemote: null,
  confirmedPublicRemote: null,
  lastSyncAt: null,
  lastCommitHash: null,
  lastVisibility: null,
  lastError: null,
};

function runGit(
  gitBin: string,
  args: string[],
  cwd?: string,
  timeoutMs = 30_000
): Promise<GitCmdResult> {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';

    const finish = (res: GitCmdResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(gitBin, ['-c', 'protocol.ext.allow=never', '-c', 'commit.gpgsign=false', ...args], {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish({
        code: null,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        enoent: (err as NodeJS.ErrnoException)?.code === 'ENOENT',
      });
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {}
      finish({ code: null, stdout, stderr: stderr || 'Git command timed out.', enoent: false });
    }, timeoutMs);

    child.stdout?.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.once('error', (err) => {
      finish({
        code: null,
        stdout,
        stderr: err.message,
        enoent: (err as NodeJS.ErrnoException)?.code === 'ENOENT',
      });
    });
    child.once('close', (code) => {
      finish({ code, stdout, stderr, enoent: false });
    });
  });
}

function sanitizeEntityId(id: string): string {
  const cleaned = id.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 96);
  return cleaned || `item-${crypto.randomUUID().slice(0, 8)}`;
}

function parseEntityPath(relPath: string): { type: GitSyncEntityType; id: string } | null {
  const norm = relPath.replace(/\\/g, '/');
  if (norm === 'vault/settings.enc.json') return { type: 'settings', id: 'settings' };
  const m = /^vault\/(groups|hosts|identities|port-forwards)\/([^/]+)\.enc\.json$/.exec(norm);
  if (!m) return null;
  const folder = m[1];
  const id = m[2];
  const typeMap: Record<string, GitSyncEntityType> = {
    groups: 'group',
    hosts: 'host',
    identities: 'identity',
    'port-forwards': 'port-forward',
  };
  return { type: typeMap[folder], id };
}

function summarizeEntity(type: GitSyncEntityType, data: unknown): { label: string; summary: string } {
  if (!data || typeof data !== 'object') return { label: type, summary: 'empty' };
  const obj = data as Record<string, unknown>;
  if (type === 'host') {
    const name = String(obj.name ?? 'host');
    const hostName = String(obj.hostName ?? '');
    const port = String(obj.port ?? 22);
    return { label: name, summary: `${name} (${hostName}:${port})` };
  }
  if (type === 'group') {
    const name = String(obj.name ?? 'group');
    return { label: name, summary: `Group: ${name}` };
  }
  if (type === 'identity') {
    const name = String(obj.name ?? 'identity');
    const mode = String(obj.secretStorageMode ?? 'safe-storage');
    return { label: name, summary: `${name} [${mode}]` };
  }
  if (type === 'port-forward') {
    const name = String(obj.name ?? 'tunnel');
    const mode = String(obj.mode ?? 'local');
    return { label: name, summary: `${name} (${mode}:${String(obj.localPort ?? '')})` };
  }
  return { label: 'settings', summary: 'Settings snapshot' };
}

function canonicalJson(val: unknown): string {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(canonicalJson).join(',')}]`;
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(5).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export class GitSyncService {
  private readonly configPath: string | null;
  private readonly repoDir: string;
  private readonly gitBin: string;
  private readonly argon2Params: Argon2idParams;
  private readonly fetchFn: typeof fetch;
  private settingsAdapter?: GitSyncSettingsAdapter;
  private readonly authorName: string;
  private readonly authorEmail: string;

  private config: GitSyncConfig = { ...DEFAULT_CONFIG };
  private cachedConflicts: GitSyncConflictItem[] = [];

  constructor(
    storageDir: string | undefined,
    private readonly vault: ConnectionVaultService,
    private readonly portForwards: PortForwardManagerService,
    opts?: GitSyncServiceOptions
  ) {
    this.configPath = storageDir ? path.join(storageDir, 'git-sync-config.json') : null;
    this.repoDir =
      opts?.repoDir ??
      (storageDir ? path.join(storageDir, 'git-sync-repo') : path.join(process.cwd(), '.tmp-termi-git-sync'));
    this.gitBin = opts?.gitBin ?? 'git';
    this.argon2Params = opts?.argon2Params ?? OWASP_ARGON2ID_PARAMS;
    this.fetchFn = opts?.fetchFn ?? fetch;
    this.settingsAdapter = opts?.settingsAdapter;
    this.authorName = opts?.authorName ?? 'Termi Sync';
    this.authorEmail = opts?.authorEmail ?? 'sync@local.invalid';
    this.loadConfig();
  }

  public setSettingsAdapter(adapter: GitSyncSettingsAdapter): void {
    this.settingsAdapter = adapter;
  }

  private loadConfig(): void {
    if (!this.configPath || !fs.existsSync(this.configPath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<GitSyncConfig>;
      if (parsed && typeof parsed === 'object') {
        this.config = { ...DEFAULT_CONFIG, ...parsed };
      }
    } catch {
      this.config = { ...DEFAULT_CONFIG };
    }
  }

  private saveConfig(): void {
    if (!this.configPath) return;
    atomicWriteJson(this.configPath, this.config);
  }

  public async getStatus(): Promise<GitSyncStatusSnapshot> {
    const verRes = await runGit(this.gitBin, ['--version'], undefined, 4000);
    const gitAvailable = !verRes.enoent && verRes.code === 0;
    const gitVersion = gitAvailable ? verRes.stdout.trim() || null : null;
    const repoInitialized = fs.existsSync(path.join(this.repoDir, '.git'));
    return {
      config: { ...this.config },
      gitAvailable,
      gitVersion,
      repoInitialized,
      hasConflicts: this.cachedConflicts.length > 0,
      conflicts: this.cachedConflicts.map((c) => ({ ...c })),
    };
  }

  public async updateConfig(patch: {
    enabled?: boolean;
    remoteUrl?: string;
    branch?: string;
    syncSettings?: boolean;
  }): Promise<{ ok: true; state: GitSyncStatusSnapshot } | { ok: false; error: string; state: GitSyncStatusSnapshot }> {
    if (patch.remoteUrl !== undefined && patch.remoteUrl.trim().length > 0) {
      const v = validateGitRemoteUrl(patch.remoteUrl);
      if (!v.ok) {
        return { ok: false, error: v.error, state: await this.getStatus() };
      }
      if (v.value !== this.config.remoteUrl) {
        this.config.confirmedFirstPushRemote = null;
        this.config.confirmedPublicRemote = null;
        this.config.lastVisibility = null;
      }
      this.config.remoteUrl = v.value;
    } else if (patch.remoteUrl === '') {
      this.config.remoteUrl = '';
      this.config.confirmedFirstPushRemote = null;
      this.config.confirmedPublicRemote = null;
      this.config.lastVisibility = null;
    }

    if (patch.branch !== undefined) {
      const b = validateGitBranchName(patch.branch);
      if (!b.ok) {
        return { ok: false, error: b.error, state: await this.getStatus() };
      }
      this.config.branch = b.value;
    }
    if (patch.enabled !== undefined) this.config.enabled = patch.enabled;
    if (patch.syncSettings !== undefined) this.config.syncSettings = patch.syncSettings;

    this.saveConfig();
    return { ok: true, state: await this.getStatus() };
  }

  public async checkRemoteVisibility(rawUrl?: string): Promise<GitSyncRemoteCheckResult> {
    const targetUrl = (rawUrl ?? this.config.remoteUrl).trim();
    const urlRes = validateGitRemoteUrl(targetUrl);
    if (!urlRes.ok) {
      return {
        ok: false,
        visibility: 'unknown',
        hostKind: 'other',
        warning: 'Verify that the remote repository is Private before pushing.',
        error: urlRes.error,
      };
    }
    if (urlRes.isLocal) {
      this.config.lastVisibility = 'local';
      this.saveConfig();
      return {
        ok: true,
        visibility: 'local',
        hostKind: 'local',
        warning: 'Local bare repository path configured (no network upload).',
      };
    }

    const hosted = parseHostedGitRepo(urlRes.value);
    if (!hosted) {
      this.config.lastVisibility = 'unknown';
      this.saveConfig();
      return {
        ok: true,
        visibility: 'unknown',
        hostKind: 'other',
        warning:
          'Unable to automatically verify visibility for this host. Confirm the repository is PRIVATE before pushing.',
      };
    }

    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      const res = await this.fetchFn(hosted.apiUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Termi-GitSync-VisibilityCheck',
        },
        signal: ctrl.signal,
      });
      clearTimeout(t);

      if (res.status === 200) {
        let isPublic = true;
        try {
          const data = (await res.json()) as { private?: boolean; visibility?: string };
          if (data.private === true || data.visibility === 'private') {
            isPublic = false;
          }
        } catch {
          // HTTP 200 without auth on GitHub/GitLab repo API implies public
          isPublic = true;
        }
        if (isPublic) {
          this.config.lastVisibility = 'public';
          this.saveConfig();
          return {
            ok: true,
            visibility: 'public',
            hostKind: hosted.host,
            warning:
              'WARNING: This repository appears to be PUBLIC! Even though files are encrypted with AES-256-GCM + Argon2id, metadata (commit count, timing, file count) is exposed. Strongly recommend switching to a PRIVATE repository.',
          };
        }
      }

      if (res.status === 401 || res.status === 403 || res.status === 404) {
        this.config.lastVisibility = 'private-or-auth-required';
        this.saveConfig();
        return {
          ok: true,
          visibility: 'private-or-auth-required',
          hostKind: hosted.host,
          warning:
            'Unauthenticated API returned private/not-found. Confirm the target URL belongs to your PRIVATE repository before pushing.',
        };
      }

      this.config.lastVisibility = 'unknown';
      this.saveConfig();
      return {
        ok: true,
        visibility: 'unknown',
        hostKind: hosted.host,
        warning: `Could not verify repository visibility (HTTP ${res.status}). Confirm the repository is PRIVATE.`,
      };
    } catch {
      this.config.lastVisibility = 'unknown';
      this.saveConfig();
      return {
        ok: true,
        visibility: 'unknown',
        hostKind: hosted.host,
        warning:
          'Network check failed; visibility unknown. Confirm the repository is PRIVATE before pushing.',
      };
    }
  }

  private async ensureRepoInitialized(remoteUrl: string, branch: string): Promise<{ ok: true } | { ok: false; error: string }> {
    fs.mkdirSync(this.repoDir, { recursive: true });
    if (!fs.existsSync(path.join(this.repoDir, '.git'))) {
      const initRes = await runGit(this.gitBin, ['init', '-b', branch], this.repoDir);
      if (initRes.enoent) {
        return { ok: false, error: 'Git CLI is not installed or not on PATH.' };
      }
      if (initRes.code !== 0) {
        // Fallback for older Git without -b
        const init2 = await runGit(this.gitBin, ['init'], this.repoDir);
        if (init2.code !== 0) {
          return { ok: false, error: init2.stderr.trim() || 'git init failed.' };
        }
        await runGit(this.gitBin, ['checkout', '-B', branch], this.repoDir);
      }
    }
    await runGit(this.gitBin, ['config', 'user.name', this.authorName], this.repoDir);
    await runGit(this.gitBin, ['config', 'user.email', this.authorEmail], this.repoDir);
    await runGit(this.gitBin, ['config', 'pull.rebase', 'false'], this.repoDir);
    await runGit(this.gitBin, ['config', 'commit.gpgsign', 'false'], this.repoDir);
    await runGit(this.gitBin, ['config', 'tag.gpgsign', 'false'], this.repoDir);

    const remCheck = await runGit(this.gitBin, ['remote', 'get-url', 'origin'], this.repoDir);
    if (remCheck.code !== 0) {
      const addRes = await runGit(this.gitBin, ['remote', 'add', 'origin', remoteUrl], this.repoDir);
      if (addRes.code !== 0) return { ok: false, error: addRes.stderr.trim() || 'git remote add failed.' };
    } else if (remCheck.stdout.trim() !== remoteUrl) {
      const setRes = await runGit(this.gitBin, ['remote', 'set-url', 'origin', remoteUrl], this.repoDir);
      if (setRes.code !== 0) return { ok: false, error: setRes.stderr.trim() || 'git remote set-url failed.' };
    }
    return { ok: true };
  }

  private async readRemoteKdfIfPresent(branch: string): Promise<GitSyncKdfMetadata | null> {
    const fetchRes = await runGit(this.gitBin, ['fetch', 'origin', branch], this.repoDir);
    if (fetchRes.code !== 0) return null;
    const showRes = await runGit(this.gitBin, ['show', `origin/${branch}:vault/kdf.json`], this.repoDir);
    if (showRes.code !== 0 || !showRes.stdout.trim()) return null;
    try {
      return JSON.parse(showRes.stdout) as GitSyncKdfMetadata;
    } catch {
      return null;
    }
  }

  private collectLocalEntityMap(): Map<string, unknown> {
    const map = new Map<string, unknown>();
    const snap = this.vault.exportSyncSnapshot();
    for (const g of snap.groups) {
      map.set(`vault/groups/${sanitizeEntityId(g.id)}.enc.json`, g);
    }
    for (const h of snap.hosts) {
      map.set(`vault/hosts/${sanitizeEntityId(h.id)}.enc.json`, h);
    }
    for (const i of snap.identities) {
      // Double-enforce: zero secret flags leaked/exported as raw secrets
      map.set(`vault/identities/${sanitizeEntityId(i.id)}.enc.json`, {
        ...i,
        hasPasswordSecret: false,
        hasPassphraseSecret: false,
        hasPrivateKeySecret: false,
      });
    }
    for (const r of this.portForwards.exportSyncRules()) {
      map.set(`vault/port-forwards/${sanitizeEntityId(r.id)}.enc.json`, r);
    }
    if (this.config.syncSettings && this.settingsAdapter) {
      map.set('vault/settings.enc.json', this.settingsAdapter.getSyncableSettings());
    }
    return map;
  }

  private writeChangedEncryptedEntities(key: Buffer, entities: Map<string, unknown>): void {
    const vaultDir = path.join(this.repoDir, 'vault');
    fs.mkdirSync(vaultDir, { recursive: true });

    // Only write a new ciphertext (fresh nonce) when canonical plaintext actually changed.
    // This keeps unchanged entity files identical across machines for clean Git merges!
    for (const [relPath, payload] of entities.entries()) {
      const fullPath = path.join(this.repoDir, relPath);
      if (fs.existsSync(fullPath)) {
        try {
          const existingEnv = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as EncryptedEntityEnvelope;
          const dec = decryptEntityEnvelope<unknown>(relPath, existingEnv, key);
          if (dec.ok && canonicalJson(dec.data) === canonicalJson(payload)) {
            continue;
          }
        } catch {
          // Overwrite corrupt local file with freshly encrypted snapshot
        }
      }
      const env = encryptEntityEnvelope(relPath, payload, key);
      atomicWriteJson(fullPath, env);
    }

    // Remove deleted local entity files from working tree
    const existingFiles = this.listEncryptedFilesOnDisk();
    for (const rel of existingFiles) {
      if (!entities.has(rel)) {
        try {
          fs.unlinkSync(path.join(this.repoDir, rel));
        } catch {}
      }
    }
  }

  private listEncryptedFilesOnDisk(): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.enc.json')) {
          out.push(path.relative(this.repoDir, full).replace(/\\/g, '/'));
        }
      }
    };
    walk(path.join(this.repoDir, 'vault'));
    return out.sort();
  }

  private applyDecryptedEntitiesToLocal(entities: Map<string, unknown>): void {
    const groups: ConnectionGroup[] = [];
    const hosts: ConnectionHost[] = [];
    const identities: KeychainIdentity[] = [];
    const portForwards: PortForwardRule[] = [];
    let settingsObj: Record<string, unknown> | null = null;

    for (const [relPath, payload] of entities.entries()) {
      const meta = parseEntityPath(relPath);
      if (!meta || !payload || typeof payload !== 'object') continue;
      if (meta.type === 'group') groups.push(payload as ConnectionGroup);
      else if (meta.type === 'host') hosts.push(payload as ConnectionHost);
      else if (meta.type === 'identity') identities.push(payload as KeychainIdentity);
      else if (meta.type === 'port-forward') portForwards.push(payload as PortForwardRule);
      else if (meta.type === 'settings') settingsObj = payload as Record<string, unknown>;
    }

    this.vault.applySyncSnapshot({ groups, hosts, identities });
    this.portForwards.applySyncRules(portForwards);
    if (this.config.syncSettings && settingsObj && this.settingsAdapter) {
      this.settingsAdapter.applySyncableSettings(settingsObj);
    }
  }

  private decryptWorkingTree(key: Buffer): { ok: true; entities: Map<string, unknown> } | { ok: false; error: string } {
    const map = new Map<string, unknown>();
    for (const rel of this.listEncryptedFilesOnDisk()) {
      const full = path.join(this.repoDir, rel);
      try {
        const env = JSON.parse(fs.readFileSync(full, 'utf8')) as EncryptedEntityEnvelope;
        const dec = decryptEntityEnvelope<unknown>(rel, env, key);
        if (!dec.ok) {
          return { ok: false, error: `${rel}: ${dec.error}` };
        }
        map.set(rel, dec.data);
      } catch (err) {
        return { ok: false, error: `Failed to parse ${rel}: ${err instanceof Error ? err.message : String(err)}` };
      }
    }
    return { ok: true, entities: map };
  }

  private async collectConflicts(key: Buffer): Promise<GitSyncConflictItem[]> {
    const diffRes = await runGit(this.gitBin, ['diff', '--name-only', '--diff-filter=U'], this.repoDir);
    const files = diffRes.stdout
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/\\/g, '/'))
      .filter((s) => s.endsWith('.enc.json'));

    const items: GitSyncConflictItem[] = [];
    for (const rel of files) {
      const meta = parseEntityPath(rel);
      if (!meta) continue;
      let localLabel = meta.id;
      let localSummary = 'local version';
      let remoteLabel = meta.id;
      let remoteSummary = 'remote version';

      const localShow = await runGit(this.gitBin, ['show', `:2:${rel}`], this.repoDir);
      if (localShow.code === 0 && localShow.stdout.trim()) {
        try {
          const env = JSON.parse(localShow.stdout) as EncryptedEntityEnvelope;
          const dec = decryptEntityEnvelope<unknown>(rel, env, key);
          if (dec.ok) {
            const s = summarizeEntity(meta.type, dec.data);
            localLabel = s.label;
            localSummary = s.summary;
          }
        } catch {}
      }
      const remoteShow = await runGit(this.gitBin, ['show', `:3:${rel}`], this.repoDir);
      if (remoteShow.code === 0 && remoteShow.stdout.trim()) {
        try {
          const env = JSON.parse(remoteShow.stdout) as EncryptedEntityEnvelope;
          const dec = decryptEntityEnvelope<unknown>(rel, env, key);
          if (dec.ok) {
            const s = summarizeEntity(meta.type, dec.data);
            remoteLabel = s.label;
            remoteSummary = s.summary;
          }
        } catch {}
      }
      items.push({
        entityPath: rel,
        entityType: meta.type,
        entityId: meta.id,
        localLabel,
        remoteLabel,
        localSummary,
        remoteSummary,
      });
    }
    return items;
  }

  public async sync(opts: {
    passphrase: string;
    confirmFirstPush?: boolean;
    confirmPublicRepo?: boolean;
  }): Promise<GitSyncRunResult> {
    if (!opts.passphrase || opts.passphrase.length === 0) {
      return {
        ok: false,
        status: 'error',
        error: 'Sync passphrase is required.',
        state: await this.getStatus(),
      };
    }

    const urlRes = validateGitRemoteUrl(this.config.remoteUrl);
    if (!urlRes.ok) {
      return { ok: false, status: 'error', error: urlRes.error, state: await this.getStatus() };
    }
    const branchRes = validateGitBranchName(this.config.branch);
    if (!branchRes.ok) {
      return { ok: false, status: 'error', error: branchRes.error, state: await this.getStatus() };
    }
    const remoteUrl = urlRes.value;
    const branch = branchRes.value;

    // Visibility & first-push confirmations before touching remote
    const isFirstPush = this.config.confirmedFirstPushRemote !== remoteUrl;
    const vis = await this.checkRemoteVisibility(remoteUrl);
    if (vis.visibility === 'public' && this.config.confirmedPublicRemote !== remoteUrl) {
      if (!opts.confirmPublicRepo) {
        return {
          ok: false,
          status: 'needs-public-repo-confirm',
          warning: vis.warning,
          error: 'Public repository warning must be explicitly confirmed before pushing.',
          state: await this.getStatus(),
        };
      }
      this.config.confirmedPublicRemote = remoteUrl;
    }
    if (isFirstPush && !opts.confirmFirstPush) {
      return {
        ok: false,
        status: 'needs-first-push-confirm',
        warning: vis.warning,
        error: 'Explicit confirmation is required before the first push to this remote.',
        state: await this.getStatus(),
      };
    }
    if (opts.confirmFirstPush) {
      this.config.confirmedFirstPushRemote = remoteUrl;
    }
    this.saveConfig();

    const init = await this.ensureRepoInitialized(remoteUrl, branch);
    if (!init.ok) {
      this.config.lastError = init.error;
      this.saveConfig();
      return { ok: false, status: 'error', error: init.error, state: await this.getStatus() };
    }

    let key: Buffer | null = null;
    try {
      const kdfPath = path.join(this.repoDir, 'vault', 'kdf.json');
      const localHasKdf = fs.existsSync(kdfPath);
      let remoteHasBranch = false;

      if (!localHasKdf) {
        const remoteKdf = await this.readRemoteKdfIfPresent(branch);
        if (remoteKdf) {
          remoteHasBranch = true;
          const v = verifyKdfPassphrase(remoteKdf, opts.passphrase);
          if (!v.ok) {
            this.config.lastError = v.error;
            this.saveConfig();
            return { ok: false, status: 'error', error: v.error, state: await this.getStatus() };
          }
          key = v.key;
          // Fresh clone from remote: pull remote first and hydrate local vault if local vault is empty
          const coRes = await runGit(this.gitBin, ['checkout', '-B', branch, `origin/${branch}`], this.repoDir);
          if (coRes.code !== 0) {
            return {
              ok: false,
              status: 'error',
              error: coRes.stderr.trim() || 'Failed to checkout remote sync branch.',
              state: await this.getStatus(),
            };
          }
          const decTree = this.decryptWorkingTree(key);
          if (!decTree.ok) {
            return { ok: false, status: 'error', error: decTree.error, state: await this.getStatus() };
          }
          const localSnap = this.vault.exportSyncSnapshot();
          if (localSnap.hosts.length === 0 && localSnap.groups.length === 0 && localSnap.identities.length === 0) {
            this.applyDecryptedEntitiesToLocal(decTree.entities);
            const headRes = await runGit(this.gitBin, ['rev-parse', 'HEAD'], this.repoDir);
            this.config.lastCommitHash = headRes.stdout.trim() || null;
            this.config.lastSyncAt = new Date().toISOString();
            this.config.lastError = null;
            this.saveConfig();
            return {
              ok: true,
              status: 'synced',
              pulled: true,
              pushed: false,
              commitHash: this.config.lastCommitHash ?? undefined,
              state: await this.getStatus(),
            };
          }
        } else {
          const created = createKdfMetadata(opts.passphrase, this.argon2Params);
          key = created.key;
          atomicWriteJson(kdfPath, created.metadata);
        }
      } else {
        const kdfMeta = JSON.parse(fs.readFileSync(kdfPath, 'utf8')) as GitSyncKdfMetadata;
        const v = verifyKdfPassphrase(kdfMeta, opts.passphrase);
        if (!v.ok) {
          this.config.lastError = v.error;
          this.saveConfig();
          return { ok: false, status: 'error', error: v.error, state: await this.getStatus() };
        }
        key = v.key;
      }

      // Encrypt changed local entities into working tree
      const localEntities = this.collectLocalEntityMap();
      this.writeChangedEncryptedEntities(key, localEntities);

      // Commit local changes if any
      await runGit(this.gitBin, ['add', '-A', 'vault'], this.repoDir);
      const stRes = await runGit(this.gitBin, ['status', '--porcelain'], this.repoDir);
      if (stRes.stdout.trim().length > 0) {
        const commitRes = await runGit(
          this.gitBin,
          ['commit', '-m', `termi-sync: ${new Date().toISOString()}`],
          this.repoDir
        );
        if (commitRes.code !== 0) {
          return {
            ok: false,
            status: 'error',
            error: commitRes.stderr.trim() || 'git commit failed.',
            state: await this.getStatus(),
          };
        }
      }

      // Fetch & merge remote if remote branch exists
      let pulled = false;
      const fetchRes = await runGit(this.gitBin, ['fetch', 'origin', branch], this.repoDir);
      if (fetchRes.code === 0) {
        remoteHasBranch = true;
      }
      if (remoteHasBranch) {
        const mergeRes = await runGit(
          this.gitBin,
          ['merge', '--no-edit', '--allow-unrelated-histories', `origin/${branch}`],
          this.repoDir
        );
        if (mergeRes.code !== 0) {
          const conflicts = await this.collectConflicts(key);
          if (conflicts.length > 0) {
            this.cachedConflicts = conflicts;
            this.config.lastError = `${conflicts.length} sync conflict(s) require resolution.`;
            this.saveConfig();
            return {
              ok: false,
              status: 'conflict',
              conflicts,
              error: this.config.lastError,
              state: await this.getStatus(),
            };
          }
          return {
            ok: false,
            status: 'error',
            error: mergeRes.stderr.trim() || 'git merge failed.',
            state: await this.getStatus(),
          };
        }
        pulled = true;
        // Re-decrypt merged tree and update local vault
        const merged = this.decryptWorkingTree(key);
        if (!merged.ok) {
          return { ok: false, status: 'error', error: merged.error, state: await this.getStatus() };
        }
        this.applyDecryptedEntitiesToLocal(merged.entities);
      }

      // Push to remote
      const pushRes = await runGit(this.gitBin, ['push', '-u', 'origin', branch], this.repoDir);
      if (pushRes.code !== 0) {
        this.config.lastError = pushRes.stderr.trim() || 'git push failed.';
        this.saveConfig();
        return { ok: false, status: 'error', error: this.config.lastError, state: await this.getStatus() };
      }

      this.cachedConflicts = [];
      const headRes = await runGit(this.gitBin, ['rev-parse', 'HEAD'], this.repoDir);
      this.config.lastCommitHash = headRes.stdout.trim() || null;
      this.config.lastSyncAt = new Date().toISOString();
      this.config.lastError = null;
      this.saveConfig();

      return {
        ok: true,
        status: 'synced',
        commitHash: this.config.lastCommitHash ?? undefined,
        pulled,
        pushed: true,
        warning: vis.visibility === 'public' ? vis.warning : undefined,
        state: await this.getStatus(),
      };
    } finally {
      if (key) key.fill(0);
    }
  }

  public async resolveConflict(opts: {
    entityPath: string;
    resolution: GitSyncConflictResolution;
    passphrase: string;
  }): Promise<GitSyncRunResult> {
    const meta = parseEntityPath(opts.entityPath);
    if (!meta) {
      return {
        ok: false,
        status: 'error',
        error: `Invalid entity path "${opts.entityPath}".`,
        state: await this.getStatus(),
      };
    }

    const kdfPath = path.join(this.repoDir, 'vault', 'kdf.json');
    if (!fs.existsSync(kdfPath)) {
      return {
        ok: false,
        status: 'error',
        error: 'Sync repository is not initialized.',
        state: await this.getStatus(),
      };
    }
    const kdfMeta = JSON.parse(fs.readFileSync(kdfPath, 'utf8')) as GitSyncKdfMetadata;
    const v = verifyKdfPassphrase(kdfMeta, opts.passphrase);
    if (!v.ok) {
      return { ok: false, status: 'error', error: v.error, state: await this.getStatus() };
    }
    const key = v.key;

    try {
      const fullPath = path.join(this.repoDir, opts.entityPath);
      if (opts.resolution === 'keep-local') {
        const localShow = await runGit(this.gitBin, ['show', `:2:${opts.entityPath}`], this.repoDir);
        if (localShow.code !== 0) {
          return { ok: false, status: 'error', error: 'Unable to read local version.', state: await this.getStatus() };
        }
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, localShow.stdout, 'utf8');
        await runGit(this.gitBin, ['add', opts.entityPath], this.repoDir);
      } else if (opts.resolution === 'keep-remote') {
        const remoteShow = await runGit(this.gitBin, ['show', `:3:${opts.entityPath}`], this.repoDir);
        if (remoteShow.code !== 0) {
          return { ok: false, status: 'error', error: 'Unable to read remote version.', state: await this.getStatus() };
        }
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, remoteShow.stdout, 'utf8');
        await runGit(this.gitBin, ['add', opts.entityPath], this.repoDir);
      } else {
        // keep-both: keep remote at original path and save local copy under new ID
        const localShow = await runGit(this.gitBin, ['show', `:2:${opts.entityPath}`], this.repoDir);
        const remoteShow = await runGit(this.gitBin, ['show', `:3:${opts.entityPath}`], this.repoDir);
        if (localShow.code !== 0 || remoteShow.code !== 0) {
          return { ok: false, status: 'error', error: 'Unable to read both conflict versions.', state: await this.getStatus() };
        }
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, remoteShow.stdout, 'utf8');
        await runGit(this.gitBin, ['add', opts.entityPath], this.repoDir);

        const localEnv = JSON.parse(localShow.stdout) as EncryptedEntityEnvelope;
        const decLocal = decryptEntityEnvelope<Record<string, unknown>>(opts.entityPath, localEnv, key);
        if (decLocal.ok && meta.type !== 'settings') {
          const copyId = `${meta.id}-copy-${crypto.randomBytes(2).toString('hex')}`;
          const folder = path.posix.dirname(opts.entityPath);
          const copyPath = `${folder}/${sanitizeEntityId(copyId)}.enc.json`;
          const copyObj: Record<string, unknown> = {
            ...decLocal.data,
            id: copyId,
            name: `${String(decLocal.data.name ?? meta.id)} (local copy)`.slice(0, 80),
          };
          atomicWriteJson(path.join(this.repoDir, copyPath), encryptEntityEnvelope(copyPath, copyObj, key));
          await runGit(this.gitBin, ['add', copyPath], this.repoDir);
        }
      }

      const remaining = await this.collectConflicts(key);
      this.cachedConflicts = remaining;
      if (remaining.length > 0) {
        return {
          ok: false,
          status: 'conflict',
          conflicts: remaining,
          error: `${remaining.length} conflict(s) remaining.`,
          state: await this.getStatus(),
        };
      }

      // Finish merge commit
      const commitRes = await runGit(
        this.gitBin,
        ['commit', '-m', `termi-sync: resolve conflicts (${new Date().toISOString()})`],
        this.repoDir
      );
      if (commitRes.code !== 0) {
        return { ok: false, status: 'error', error: commitRes.stderr.trim() || 'Merge commit failed.', state: await this.getStatus() };
      }

      const merged = this.decryptWorkingTree(key);
      if (!merged.ok) {
        return { ok: false, status: 'error', error: merged.error, state: await this.getStatus() };
      }
      this.applyDecryptedEntitiesToLocal(merged.entities);

      const pushRes = await runGit(this.gitBin, ['push', '-u', 'origin', this.config.branch], this.repoDir);
      if (pushRes.code !== 0) {
        return { ok: false, status: 'error', error: pushRes.stderr.trim() || 'git push failed.', state: await this.getStatus() };
      }

      const headRes = await runGit(this.gitBin, ['rev-parse', 'HEAD'], this.repoDir);
      this.config.lastCommitHash = headRes.stdout.trim() || null;
      this.config.lastSyncAt = new Date().toISOString();
      this.config.lastError = null;
      this.saveConfig();

      return {
        ok: true,
        status: 'synced',
        commitHash: this.config.lastCommitHash ?? undefined,
        pulled: true,
        pushed: true,
        state: await this.getStatus(),
      };
    } finally {
      key.fill(0);
    }
  }

  public async listHistory(limit = 20): Promise<GitSyncCommitEntry[]> {
    if (!fs.existsSync(path.join(this.repoDir, '.git'))) return [];
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
    const sep = '\x1f';
    const res = await runGit(
      this.gitBin,
      ['log', `-n`, String(safeLimit), `--pretty=format:%H${sep}%h${sep}%aI${sep}%an${sep}%s`],
      this.repoDir
    );
    if (res.code !== 0 || !res.stdout.trim()) return [];
    return res.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [hash, shortHash, date, author, message] = line.split(sep);
        return { hash, shortHash, date, author, message };
      });
  }

  public async restoreCommit(opts: {
    commitHash: string;
    passphrase: string;
  }): Promise<GitSyncRunResult> {
    const hashRes = validateGitCommitHash(opts.commitHash);
    if (!hashRes.ok) {
      return { ok: false, status: 'error', error: hashRes.error, state: await this.getStatus() };
    }
    const commitHash = hashRes.value;

    const kdfShow = await runGit(this.gitBin, ['show', `${commitHash}:vault/kdf.json`], this.repoDir);
    if (kdfShow.code !== 0 || !kdfShow.stdout.trim()) {
      return {
        ok: false,
        status: 'error',
        error: 'Target commit does not contain vault/kdf.json.',
        state: await this.getStatus(),
      };
    }
    const kdfMeta = JSON.parse(kdfShow.stdout) as GitSyncKdfMetadata;
    const v = verifyKdfPassphrase(kdfMeta, opts.passphrase);
    if (!v.ok) {
      return { ok: false, status: 'error', error: v.error, state: await this.getStatus() };
    }
    const key = v.key;

    try {
      const treeRes = await runGit(
        this.gitBin,
        ['ls-tree', '-r', '--name-only', commitHash, 'vault'],
        this.repoDir
      );
      if (treeRes.code !== 0) {
        return { ok: false, status: 'error', error: treeRes.stderr.trim() || 'git ls-tree failed.', state: await this.getStatus() };
      }
      const encFiles = treeRes.stdout
        .split(/\r?\n/)
        .map((s) => s.trim().replace(/\\/g, '/'))
        .filter((s) => s.endsWith('.enc.json'));

      const restoredMap = new Map<string, unknown>();
      for (const rel of encFiles) {
        const fileShow = await runGit(this.gitBin, ['show', `${commitHash}:${rel}`], this.repoDir);
        if (fileShow.code !== 0) {
          return { ok: false, status: 'error', error: `Failed to read ${rel} at ${commitHash}.`, state: await this.getStatus() };
        }
        const env = JSON.parse(fileShow.stdout) as EncryptedEntityEnvelope;
        const dec = decryptEntityEnvelope<unknown>(rel, env, key);
        if (!dec.ok) {
          return { ok: false, status: 'error', error: `Failed to decrypt ${rel}: ${dec.error}`, state: await this.getStatus() };
        }
        restoredMap.set(rel, dec.data);
      }

      // Apply restored entities locally AND commit restored encrypted tree (preserving Git history!)
      this.applyDecryptedEntitiesToLocal(restoredMap);
      this.writeChangedEncryptedEntities(key, restoredMap);
      atomicWriteJson(path.join(this.repoDir, 'vault', 'kdf.json'), kdfMeta);

      await runGit(this.gitBin, ['add', '-A', 'vault'], this.repoDir);
      const stRes = await runGit(this.gitBin, ['status', '--porcelain'], this.repoDir);
      if (stRes.stdout.trim().length > 0) {
        await runGit(
          this.gitBin,
          ['commit', '-m', `termi-sync: restore ${commitHash.slice(0, 7)}`],
          this.repoDir
        );
      }
      if (this.config.remoteUrl) {
        await runGit(this.gitBin, ['push', '-u', 'origin', this.config.branch], this.repoDir);
      }

      this.cachedConflicts = [];
      const headRes = await runGit(this.gitBin, ['rev-parse', 'HEAD'], this.repoDir);
      this.config.lastCommitHash = headRes.stdout.trim() || null;
      this.config.lastSyncAt = new Date().toISOString();
      this.config.lastError = null;
      this.saveConfig();

      return {
        ok: true,
        status: 'synced',
        commitHash: this.config.lastCommitHash ?? undefined,
        pulled: true,
        pushed: Boolean(this.config.remoteUrl),
        state: await this.getStatus(),
      };
    } finally {
      key.fill(0);
    }
  }
}
