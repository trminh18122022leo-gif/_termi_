/**
 * Centralized Connection Vault Service:
 * - Nested Groups with cycle prevention & multi-level default inheritance
 * - Centralized Keychain Identities (metadata separated from OS safeStorage-encrypted secrets)
 * - Fail-closed secret persistence (REFUSES to store secrets if safeStorage unavailable)
 * - Idempotent legacy migration (v1 JSON host files + existing ~/.ssh/config)
 * - Bulk operations (move group, assign identity, delete)
 * - Multi-format import orchestration (OpenSSH config/known_hosts, PuTTY .reg & HKCU read-only, MobaXterm, CSV)
 */
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseCsvHostsImport,
  parseKnownHostsImport,
  parseMobaXtermImport,
  parsePuttyRegImport,
  parsePuttyRegQueryOutput,
  parseSshConfigImport,
  parseZeroSecretReference,
  resolveEffectiveHostConfig,
  validateKeepassDbPath,
  wouldCreateGroupCycle,
  type ConnectionGroup,
  type ConnectionGroupDefaults,
  type ConnectionHost,
  type ConnectionProtocol,
  type EffectiveHostConfig,
  type Fido2Algorithm,
  type HostImportPreview,
  type ImportFormatKind,
  type JumpHopSpec,
  type KeychainAuthType,
  type KeychainIdentity,
  type SecretStorageMode,
  type SshEnvTag,
  type SshProxyConfig,
  type ZeroSecretProviderId,
} from '@termi/shared';
import type { SecretProtectorAdapter } from '../ai/remote-ai-provider.js';

export interface IdentitySecretBundle {
  password?: string;
  passphrase?: string;
  privateKeyContent?: string;
  proxyPassword?: string;
}

interface PersistedVaultMetadata {
  schemaVersion: 2;
  groups: ConnectionGroup[];
  identities: KeychainIdentity[];
  hosts: ConnectionHost[];
  migratedSources: string[];
  zeroSecretGlobalMode?: boolean;
}

export interface MigrationSummary {
  migratedHosts: number;
  migratedGroups: number;
  sources: string[];
}

export interface ConnectionVaultState {
  groups: ConnectionGroup[];
  identities: KeychainIdentity[];
  hosts: ConnectionHost[];
  osEncryptionAvailable: boolean;
  encryptionBackend: string;
  zeroSecretGlobalMode: boolean;
  migrationSummary: MigrationSummary;
}

export type VaultErrorCode =
  | 'SAFE_STORAGE_UNAVAILABLE'
  | 'ZERO_SECRET_ENFORCED'
  | 'GROUP_CYCLE_DETECTED'
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'IMPORT_ERROR';

export type VaultResult<T> = { ok: true; data: T } | { ok: false; code: VaultErrorCode; error: string };

export interface UpsertGroupInput {
  id?: string;
  name: string;
  parentId?: string | null;
  description?: string;
  defaults?: ConnectionGroupDefaults;
  proxyPassword?: string;
  clearProxyPassword?: boolean;
}

export interface UpsertIdentityInput {
  id?: string;
  name: string;
  username?: string;
  authType: KeychainAuthType;
  privateKeyPath?: string;
  certificatePath?: string;
  fido2Algorithm?: Fido2Algorithm;
  fido2Resident?: boolean;
  fido2VerifyRequired?: boolean;
  secretStorageMode?: SecretStorageMode;
  secretProvider?: ZeroSecretProviderId;
  secretReference?: string;
  keepassDbPath?: string;
  notes?: string;
  password?: string;
  passphrase?: string;
  privateKeyContent?: string;
  clearSecrets?: boolean;
}

export interface UpsertHostInput {
  id?: string;
  name: string;
  hostName: string;
  port?: number;
  groupId?: string | null;
  identityId?: string | null;
  protocol?: ConnectionProtocol;
  user?: string;
  privateKeyPath?: string;
  certificatePath?: string;
  proxyJump?: string;
  jumpHostIds?: string[];
  forwardAgent?: boolean;
  proxy?: SshProxyConfig | null;
  proxyPassword?: string;
  clearProxyPassword?: boolean;
  startupSnippet?: string;
  env?: Record<string, string>;
  themeId?: string;
  tag?: SshEnvTag;
  tmuxAttach?: boolean;
  knownHostsFile?: string;
  sessionLoggingEnabled?: boolean;
  source?: ConnectionHost['source'];
  importedFrom?: string;
}

export interface ConnectionVaultOptions {
  sshConfigPath?: string;
  legacyHostsPath?: string;
  platform?: NodeJS.Platform;
  regQueryRunner?: () => string;
  autoMigrate?: boolean;
}

const MAX_INCLUDE_FILES = 16;

function atomicWriteFile(filePath: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, filePath);
}

function decodeTextWithBom(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  return buf.toString('utf8');
}

export class ConnectionVaultService {
  private readonly metadataPath: string | null;
  private readonly secretsPath: string | null;
  private readonly sshConfigPath: string;
  private readonly legacyHostsPath: string | null;
  private readonly platform: NodeJS.Platform;
  private readonly regQueryRunner: () => string;

  private state: PersistedVaultMetadata = {
    schemaVersion: 2,
    groups: [],
    identities: [],
    hosts: [],
    migratedSources: [],
  };

  private migrationSummary: MigrationSummary = {
    migratedHosts: 0,
    migratedGroups: 0,
    sources: [],
  };

  constructor(
    private readonly storageDir: string | undefined,
    private readonly secretProtector: SecretProtectorAdapter,
    opts?: ConnectionVaultOptions
  ) {
    this.metadataPath = storageDir ? path.join(storageDir, 'connections-vault.json') : null;
    this.secretsPath = storageDir ? path.join(storageDir, 'connections-secrets.bin') : null;
    this.sshConfigPath = opts?.sshConfigPath ?? path.join(os.homedir(), '.ssh', 'config');
    this.legacyHostsPath =
      opts?.legacyHostsPath ?? (storageDir ? path.join(storageDir, 'legacy-hosts.json') : null);
    this.platform = opts?.platform ?? process.platform;
    this.regQueryRunner =
      opts?.regQueryRunner ??
      (() => {
        if (this.platform !== 'win32') return '';
        try {
          return execFileSync(
            'reg.exe',
            ['query', 'HKCU\\Software\\SimonTatham\\PuTTY\\Sessions', '/s'],
            { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }
          );
        } catch {
          return '';
        }
      });

    this.loadMetadata();
    if (opts?.autoMigrate !== false) {
      this.migrateLegacyData();
    }
  }

  private loadMetadata(): void {
    if (!this.metadataPath || !fs.existsSync(this.metadataPath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.metadataPath, 'utf8')) as Partial<PersistedVaultMetadata>;
      if (parsed && parsed.schemaVersion === 2) {
        this.state = {
          schemaVersion: 2,
          groups: Array.isArray(parsed.groups) ? parsed.groups : [],
          identities: Array.isArray(parsed.identities) ? parsed.identities : [],
          hosts: Array.isArray(parsed.hosts) ? parsed.hosts : [],
          migratedSources: Array.isArray(parsed.migratedSources) ? parsed.migratedSources : [],
          zeroSecretGlobalMode: Boolean(parsed.zeroSecretGlobalMode),
        };
      }
    } catch {
      // Keep clean empty vault on corrupt JSON without crashing app startup
    }
  }

  private saveMetadata(): void {
    if (!this.metadataPath) return;
    atomicWriteFile(this.metadataPath, JSON.stringify(this.state, null, 2));
  }

  private loadSecretsMap(): VaultResult<Record<string, IdentitySecretBundle>> {
    if (!this.secretsPath || !fs.existsSync(this.secretsPath)) {
      return { ok: true, data: {} };
    }
    if (!this.secretProtector.isAvailable()) {
      return {
        ok: false,
        code: 'SAFE_STORAGE_UNAVAILABLE',
        error: 'OS credential encryption (safeStorage) is unavailable; encrypted secrets cannot be unlocked.',
      };
    }
    try {
      const encrypted = fs.readFileSync(this.secretsPath);
      const plaintext = this.secretProtector.decrypt(encrypted);
      const parsed = JSON.parse(plaintext) as Record<string, IdentitySecretBundle>;
      return { ok: true, data: parsed && typeof parsed === 'object' ? parsed : {} };
    } catch {
      return {
        ok: false,
        code: 'SAFE_STORAGE_UNAVAILABLE',
        error: 'Failed to decrypt Keychain secrets via OS safeStorage.',
      };
    }
  }

  private saveSecretsMap(map: Record<string, IdentitySecretBundle>): VaultResult<void> {
    if (!this.secretProtector.isAvailable()) {
      return {
        ok: false,
        code: 'SAFE_STORAGE_UNAVAILABLE',
        error:
          'OS credential encryption (safeStorage) is unavailable; refusing to persist secrets in plaintext.',
      };
    }
    if (!this.secretsPath) {
      return { ok: true, data: undefined };
    }
    try {
      const encrypted = this.secretProtector.encrypt(JSON.stringify(map));
      atomicWriteFile(this.secretsPath, encrypted);
      return { ok: true, data: undefined };
    } catch (err) {
      return {
        ok: false,
        code: 'SAFE_STORAGE_UNAVAILABLE',
        error: `safeStorage encryption failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  public getState(): ConnectionVaultState {
    return {
      groups: this.state.groups.map((g) => ({ ...g, defaults: { ...g.defaults } })),
      identities: this.state.identities.map((id) => ({ ...id })),
      hosts: this.state.hosts.map((h) => ({ ...h })),
      osEncryptionAvailable: this.secretProtector.isAvailable(),
      encryptionBackend: this.secretProtector.getBackendName(),
      zeroSecretGlobalMode: Boolean(this.state.zeroSecretGlobalMode),
      migrationSummary: { ...this.migrationSummary, sources: [...this.migrationSummary.sources] },
    };
  }

  public isZeroSecretGlobalMode(): boolean {
    return Boolean(this.state.zeroSecretGlobalMode);
  }

  public setZeroSecretGlobalMode(enabled: boolean): void {
    this.state.zeroSecretGlobalMode = Boolean(enabled);
    this.saveMetadata();
  }

  /**
   * Exports non-secret metadata ONLY for encrypted Git Sync.
   * NEVER reads or exports `connections-secrets.bin`.
   */
  public exportSyncSnapshot(): {
    groups: ConnectionGroup[];
    identities: KeychainIdentity[];
    hosts: ConnectionHost[];
  } {
    return {
      groups: this.state.groups.map((g) => ({ ...g, defaults: { ...g.defaults } })),
      identities: this.state.identities.map((id) => ({
        ...id,
        hasPasswordSecret: false,
        hasPassphraseSecret: false,
        hasPrivateKeySecret: false,
      })),
      hosts: this.state.hosts.map((h) => ({ ...h })),
    };
  }

  /**
   * Applies a decrypted non-secret snapshot from Git Sync while preserving local
   * safeStorage secret availability flags for any identity that already exists locally.
   */
  public applySyncSnapshot(snapshot: {
    groups: ConnectionGroup[];
    identities: KeychainIdentity[];
    hosts: ConnectionHost[];
  }): void {
    const prevFlags = new Map<
      string,
      { pw: boolean; pp: boolean; pk: boolean }
    >();
    for (const id of this.state.identities) {
      prevFlags.set(id.id, {
        pw: Boolean(id.hasPasswordSecret),
        pp: Boolean(id.hasPassphraseSecret),
        pk: Boolean(id.hasPrivateKeySecret),
      });
    }
    this.state.groups = snapshot.groups.map((g) => ({ ...g, defaults: { ...(g.defaults ?? {}) } }));
    this.state.identities = snapshot.identities.map((id) => {
      const prev = prevFlags.get(id.id);
      return {
        ...id,
        secretStorageMode: id.secretStorageMode ?? 'safe-storage',
        hasPasswordSecret: prev?.pw ?? false,
        hasPassphraseSecret: prev?.pp ?? false,
        hasPrivateKeySecret: prev?.pk ?? false,
      };
    });
    this.state.hosts = snapshot.hosts.map((h) => ({ ...h }));
    this.saveMetadata();
  }

  public getGroupById(groupId: string): ConnectionGroup | undefined {
    return this.state.groups.find((g) => g.id === groupId);
  }

  public getIdentityById(identityId: string): KeychainIdentity | undefined {
    return this.state.identities.find((i) => i.id === identityId);
  }

  public getHostById(hostId: string): ConnectionHost | undefined {
    return this.state.hosts.find((h) => h.id === hostId);
  }

  /**
   * Main-process internal helper — NEVER expose directly to renderer IPC.
   */
  public getIdentitySecret(identityId: string): VaultResult<IdentitySecretBundle | null> {
    const mapRes = this.loadSecretsMap();
    if (!mapRes.ok) return mapRes;
    return { ok: true, data: mapRes.data[identityId] ?? null };
  }

  private ensureGroupPath(groupPath: string | undefined): { groupId: string | null; createdCount: number } {
    if (!groupPath || !groupPath.trim()) return { groupId: null, createdCount: 0 };
    const segments = groupPath
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    if (segments.length === 0) return { groupId: null, createdCount: 0 };

    let parentId: string | null = null;
    let createdCount = 0;
    const now = new Date().toISOString();

    for (const seg of segments) {
      let existing = this.state.groups.find(
        (g) => g.parentId === parentId && g.name.toLowerCase() === seg.toLowerCase()
      );
      if (!existing) {
        existing = {
          id: `grp-${crypto.randomUUID().slice(0, 12)}`,
          name: seg.slice(0, 80),
          parentId,
          defaults: {},
          createdAt: now,
          updatedAt: now,
        };
        this.state.groups.push(existing);
        createdCount += 1;
      }
      parentId = existing.id;
    }

    return { groupId: parentId, createdCount };
  }

  /**
   * Main-process internal helper — NEVER expose directly to renderer IPC.
   */
  public getProxyPassword(ownerKind: 'group' | 'host', ownerId: string): VaultResult<string | undefined> {
    const key = `proxy:${ownerKind}:${ownerId}`;
    const mapRes = this.loadSecretsMap();
    if (!mapRes.ok) return mapRes;
    return { ok: true, data: mapRes.data[key]?.proxyPassword };
  }

  private saveProxySecret(
    ownerKind: 'group' | 'host',
    ownerId: string,
    proxyPassword: string | undefined,
    clearProxyPassword: boolean | undefined
  ): VaultResult<boolean | undefined> {
    const key = `proxy:${ownerKind}:${ownerId}`;
    const hasIncoming = proxyPassword !== undefined && proxyPassword.length > 0;
    if (hasIncoming && this.state.zeroSecretGlobalMode) {
      return {
        ok: false,
        code: 'ZERO_SECRET_ENFORCED',
        error:
          'Zero-Secret Mode is active; refusing to store proxy passwords locally. Disable Zero-Secret Mode or use an external secret reference.',
      };
    }
    if (hasIncoming && !this.secretProtector.isAvailable()) {
      return {
        ok: false,
        code: 'SAFE_STORAGE_UNAVAILABLE',
        error:
          'OS credential encryption (safeStorage) is unavailable; refusing to store proxy password in plaintext.',
      };
    }
    if (clearProxyPassword) {
      if (this.secretsPath && fs.existsSync(this.secretsPath)) {
        const loaded = this.loadSecretsMap();
        if (!loaded.ok) return loaded;
        delete loaded.data[key];
        const saved = this.saveSecretsMap(loaded.data);
        if (!saved.ok) return saved;
      }
      return { ok: true, data: false };
    }
    if (hasIncoming) {
      const loaded = this.loadSecretsMap();
      if (!loaded.ok) return loaded;
      loaded.data[key] = { proxyPassword };
      const saved = this.saveSecretsMap(loaded.data);
      if (!saved.ok) return saved;
      return { ok: true, data: true };
    }
    return { ok: true, data: undefined };
  }

  /**
   * Resolves a host's effective config together with its ordered multi-hop Jump Host chain
   * and (Main-process only) decrypted proxy password if configured.
   */
  public resolveJumpChainForHost(
    hostId: string,
    opts?: { maxDepth?: number }
  ): VaultResult<{
    target: JumpHopSpec;
    hops: JumpHopSpec[];
    effective: EffectiveHostConfig;
    proxyPassword?: string;
  }> {
    const effRes = this.resolveHost(hostId);
    if (!effRes.ok) return effRes;
    const eff = effRes.data;

    const toHopSpec = (e: EffectiveHostConfig): JumpHopSpec => ({
      hostId: e.hostId,
      alias: e.name,
      hostName: e.hostName,
      port: e.port,
      user: e.user,
      identityFile: e.privateKeyPath,
      certificateFile: e.certificatePath,
    });

    const maxDepth = Math.min(8, Math.max(1, opts?.maxDepth ?? 6));
    const visited = new Set<string>([hostId]);
    const hops: JumpHopSpec[] = [];

    const expandHopChain = (jumpIds: string[], depth: number): VaultResult<void> => {
      if (depth > maxDepth) {
        return { ok: false, code: 'GROUP_CYCLE_DETECTED', error: 'Jump host chain exceeded max depth.' };
      }
      for (const jid of jumpIds) {
        if (visited.has(jid)) {
          return {
            ok: false,
            code: 'GROUP_CYCLE_DETECTED',
            error: `Circular jump host reference detected involving "${jid}".`,
          };
        }
        const hopRes = this.resolveHost(jid);
        if (!hopRes.ok) {
          return { ok: false, code: 'NOT_FOUND', error: `Jump host "${jid}" not found in vault.` };
        }
        visited.add(jid);
        // If a bastion hop itself depends on upstream jump hosts, expand them first
        if (hopRes.data.jumpHostIds.length > 0) {
          const nested = expandHopChain(hopRes.data.jumpHostIds, depth + 1);
          if (!nested.ok) return nested;
        }
        hops.push(toHopSpec(hopRes.data));
      }
      return { ok: true, data: undefined };
    };

    const expanded = expandHopChain(eff.jumpHostIds, 0);
    if (!expanded.ok) return expanded;

    let proxyPassword: string | undefined;
    if (eff.proxy && eff.proxy.type !== 'none' && eff.proxyOwner) {
      const pwRes = this.getProxyPassword(eff.proxyOwner.kind, eff.proxyOwner.id);
      if (pwRes.ok) proxyPassword = pwRes.data;
    }

    return {
      ok: true,
      data: {
        target: toHopSpec(eff),
        hops,
        effective: eff,
        proxyPassword,
      },
    };
  }

  public upsertGroup(input: UpsertGroupInput): VaultResult<ConnectionGroup> {
    const name = input.name.trim();
    if (!name) return { ok: false, code: 'INVALID_INPUT', error: 'Group name is required.' };

    const targetId = input.id?.trim() || `grp-${crypto.randomUUID().slice(0, 12)}`;
    const parentId = input.parentId === undefined ? null : input.parentId || null;

    if (parentId && !this.state.groups.some((g) => g.id === parentId)) {
      return { ok: false, code: 'NOT_FOUND', error: `Parent group "${parentId}" not found.` };
    }
    if (wouldCreateGroupCycle(targetId, parentId, this.state.groups)) {
      return {
        ok: false,
        code: 'GROUP_CYCLE_DETECTED',
        error: 'Cannot set parent group because it would create a circular hierarchy.',
      };
    }

    const secretRes = this.saveProxySecret('group', targetId, input.proxyPassword, input.clearProxyPassword);
    if (!secretRes.ok) return secretRes;

    const now = new Date().toISOString();
    const existingIdx = this.state.groups.findIndex((g) => g.id === targetId);
    const prevDefaults = existingIdx >= 0 ? this.state.groups[existingIdx].defaults : {};
    const nextDefaults: ConnectionGroupDefaults = input.defaults
      ? { ...input.defaults }
      : { ...prevDefaults };
    if (nextDefaults.proxy) {
      nextDefaults.proxy = {
        ...nextDefaults.proxy,
        hasPasswordSecret:
          secretRes.data !== undefined
            ? secretRes.data
            : prevDefaults.proxy?.hasPasswordSecret ?? nextDefaults.proxy.hasPasswordSecret,
      };
    }

    const record: ConnectionGroup = {
      id: targetId,
      name: name.slice(0, 80),
      parentId,
      description: input.description?.trim().slice(0, 240) || undefined,
      defaults: nextDefaults,
      createdAt: existingIdx >= 0 ? this.state.groups[existingIdx].createdAt : now,
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      this.state.groups[existingIdx] = record;
    } else {
      this.state.groups.push(record);
    }
    this.saveMetadata();
    return { ok: true, data: record };
  }

  public deleteGroup(
    groupId: string,
    mode: 'reparent-to-parent' | 'cascade' = 'reparent-to-parent'
  ): VaultResult<{ deletedGroupIds: string[]; affectedHosts: number }> {
    const target = this.state.groups.find((g) => g.id === groupId);
    if (!target) return { ok: false, code: 'NOT_FOUND', error: `Group "${groupId}" not found.` };

    if (mode === 'cascade') {
      const toDelete = new Set<string>([groupId]);
      let added = true;
      while (added) {
        added = false;
        for (const g of this.state.groups) {
          if (g.parentId && toDelete.has(g.parentId) && !toDelete.has(g.id)) {
            toDelete.add(g.id);
            added = true;
          }
        }
      }
      const beforeHosts = this.state.hosts.length;
      this.state.hosts = this.state.hosts.filter((h) => !h.groupId || !toDelete.has(h.groupId));
      this.state.groups = this.state.groups.filter((g) => !toDelete.has(g.id));
      this.saveMetadata();
      return {
        ok: true,
        data: { deletedGroupIds: [...toDelete], affectedHosts: beforeHosts - this.state.hosts.length },
      };
    }

    const fallbackParent = target.parentId;
    let affectedHosts = 0;
    for (const g of this.state.groups) {
      if (g.parentId === groupId) g.parentId = fallbackParent;
    }
    for (const h of this.state.hosts) {
      if (h.groupId === groupId) {
        h.groupId = fallbackParent;
        affectedHosts += 1;
      }
    }
    this.state.groups = this.state.groups.filter((g) => g.id !== groupId);
    this.saveMetadata();
    return { ok: true, data: { deletedGroupIds: [groupId], affectedHosts } };
  }

  public upsertIdentity(input: UpsertIdentityInput): VaultResult<KeychainIdentity> {
    const name = input.name.trim();
    if (!name) return { ok: false, code: 'INVALID_INPUT', error: 'Identity name is required.' };

    const targetId = input.id?.trim() || `idn-${crypto.randomUUID().slice(0, 12)}`;
    const existingIdx = this.state.identities.findIndex((i) => i.id === targetId);
    const existing = existingIdx >= 0 ? this.state.identities[existingIdx] : undefined;

    const secretStorageMode: SecretStorageMode =
      input.secretStorageMode ?? existing?.secretStorageMode ?? 'safe-storage';
    const hasIncomingSecret = Boolean(
      (input.password !== undefined && input.password.length > 0) ||
        (input.passphrase !== undefined && input.passphrase.length > 0) ||
        (input.privateKeyContent !== undefined && input.privateKeyContent.length > 0)
    );

    // Zero-Secret enforcement: never persist raw secrets when global Zero-Secret or identity Zero-Secret mode is on
    if (hasIncomingSecret && (this.state.zeroSecretGlobalMode || secretStorageMode === 'zero-secret')) {
      return {
        ok: false,
        code: 'ZERO_SECRET_ENFORCED',
        error:
          'Zero-Secret Mode is enabled; refusing to store local passwords, passphrases, or private key content. Use an external provider reference (op://, bw://, keepassxc://, wincred://).',
      };
    }

    let secretProvider = input.secretProvider ?? existing?.secretProvider;
    let secretReference =
      input.secretReference !== undefined ? input.secretReference.trim() || undefined : existing?.secretReference;
    let keepassDbPath =
      input.keepassDbPath !== undefined ? input.keepassDbPath.trim() || undefined : existing?.keepassDbPath;

    if (secretStorageMode === 'zero-secret') {
      if (!secretReference) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          error: 'Zero-Secret identity requires an external reference (op://, bw://, keepassxc://, or wincred://).',
        };
      }
      const refCheck = parseZeroSecretReference(secretReference);
      if (!refCheck.ok) {
        return { ok: false, code: 'INVALID_INPUT', error: refCheck.error };
      }
      secretProvider = refCheck.ref.provider;
      secretReference = refCheck.ref.raw;
      if (secretProvider === 'keepassxc' && keepassDbPath) {
        const dbCheck = validateKeepassDbPath(keepassDbPath);
        if (!dbCheck.ok) {
          return { ok: false, code: 'INVALID_INPUT', error: dbCheck.error };
        }
        keepassDbPath = dbCheck.value;
      }
    }

    // Fail-closed: NEVER accept or store secrets when OS safeStorage is unavailable
    if (hasIncomingSecret && !this.secretProtector.isAvailable()) {
      return {
        ok: false,
        code: 'SAFE_STORAGE_UNAVAILABLE',
        error:
          'OS credential encryption (safeStorage) is unavailable; refusing to save passwords, passphrases, or private key content in plaintext.',
      };
    }

    let hasPasswordSecret = existing?.hasPasswordSecret ?? false;
    let hasPassphraseSecret = existing?.hasPassphraseSecret ?? false;
    let hasPrivateKeySecret = existing?.hasPrivateKeySecret ?? false;

    if (input.clearSecrets) {
      if (fs.existsSync(this.secretsPath ?? '')) {
        const loaded = this.loadSecretsMap();
        if (!loaded.ok) return loaded;
        delete loaded.data[targetId];
        const saved = this.saveSecretsMap(loaded.data);
        if (!saved.ok) return saved;
      }
      hasPasswordSecret = false;
      hasPassphraseSecret = false;
      hasPrivateKeySecret = false;
    }

    if (hasIncomingSecret) {
      const loaded = this.loadSecretsMap();
      if (!loaded.ok) return loaded;
      const nextBundle: IdentitySecretBundle = { ...(loaded.data[targetId] ?? {}) };
      if (input.password !== undefined && input.password.length > 0) {
        nextBundle.password = input.password;
        hasPasswordSecret = true;
      }
      if (input.passphrase !== undefined && input.passphrase.length > 0) {
        nextBundle.passphrase = input.passphrase;
        hasPassphraseSecret = true;
      }
      if (input.privateKeyContent !== undefined && input.privateKeyContent.length > 0) {
        nextBundle.privateKeyContent = input.privateKeyContent;
        hasPrivateKeySecret = true;
      }
      loaded.data[targetId] = nextBundle;
      const saved = this.saveSecretsMap(loaded.data);
      if (!saved.ok) return saved;
    }

    const now = new Date().toISOString();
    const record: KeychainIdentity = {
      id: targetId,
      name: name.slice(0, 80),
      username: input.username?.trim() || undefined,
      authType: input.authType,
      privateKeyPath: input.privateKeyPath?.trim() || undefined,
      certificatePath: input.certificatePath?.trim() || undefined,
      fido2Algorithm: input.fido2Algorithm,
      fido2Resident: input.fido2Resident,
      fido2VerifyRequired: input.fido2VerifyRequired,
      hasPasswordSecret,
      hasPassphraseSecret,
      hasPrivateKeySecret,
      secretStorageMode,
      secretProvider: secretStorageMode === 'zero-secret' ? secretProvider : undefined,
      secretReference: secretStorageMode === 'zero-secret' ? secretReference : undefined,
      keepassDbPath: secretStorageMode === 'zero-secret' ? keepassDbPath : undefined,
      notes: input.notes?.trim().slice(0, 300) || undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      this.state.identities[existingIdx] = record;
    } else {
      this.state.identities.push(record);
    }
    this.saveMetadata();
    return { ok: true, data: record };
  }

  public deleteIdentity(identityId: string): VaultResult<{ affectedHosts: number }> {
    const idx = this.state.identities.findIndex((i) => i.id === identityId);
    if (idx < 0) return { ok: false, code: 'NOT_FOUND', error: `Identity "${identityId}" not found.` };

    this.state.identities.splice(idx, 1);
    let affectedHosts = 0;
    for (const h of this.state.hosts) {
      if (h.identityId === identityId) {
        h.identityId = null;
        affectedHosts += 1;
      }
    }
    for (const g of this.state.groups) {
      if (g.defaults.identityId === identityId) {
        g.defaults.identityId = null;
      }
    }

    if (this.secretsPath && fs.existsSync(this.secretsPath) && this.secretProtector.isAvailable()) {
      const loaded = this.loadSecretsMap();
      if (loaded.ok && identityId in loaded.data) {
        delete loaded.data[identityId];
        this.saveSecretsMap(loaded.data);
      }
    }

    this.saveMetadata();
    return { ok: true, data: { affectedHosts } };
  }

  public upsertHost(input: UpsertHostInput): VaultResult<ConnectionHost> {
    const name = input.name.trim();
    const hostName = input.hostName.trim();
    if (!name || !hostName) {
      return { ok: false, code: 'INVALID_INPUT', error: 'Host alias and hostName are required.' };
    }
    if (input.groupId && !this.state.groups.some((g) => g.id === input.groupId)) {
      return { ok: false, code: 'NOT_FOUND', error: `Group "${input.groupId}" not found.` };
    }
    if (input.identityId && !this.state.identities.some((i) => i.id === input.identityId)) {
      return { ok: false, code: 'NOT_FOUND', error: `Identity "${input.identityId}" not found.` };
    }

    const port = input.port ?? 22;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, code: 'INVALID_INPUT', error: 'Port must be between 1 and 65535.' };
    }

    const targetId = input.id?.trim() || `hst-${crypto.randomUUID().slice(0, 12)}`;
    const existingIdx = this.state.hosts.findIndex((h) => h.id === targetId);
    const existing = existingIdx >= 0 ? this.state.hosts[existingIdx] : undefined;

    const secretRes = this.saveProxySecret('host', targetId, input.proxyPassword, input.clearProxyPassword);
    if (!secretRes.ok) return secretRes;

    const nextProxy: SshProxyConfig | null | undefined =
      input.proxy === undefined
        ? existing?.proxy
        : input.proxy === null
          ? null
          : {
              ...input.proxy,
              hasPasswordSecret:
                secretRes.data !== undefined
                  ? secretRes.data
                  : existing?.proxy?.hasPasswordSecret ?? input.proxy.hasPasswordSecret,
            };

    const now = new Date().toISOString();

    const record: ConnectionHost = {
      id: targetId,
      name: name.slice(0, 128),
      hostName: hostName.slice(0, 260),
      port,
      groupId: input.groupId === undefined ? existing?.groupId ?? null : input.groupId || null,
      identityId: input.identityId === undefined ? existing?.identityId ?? null : input.identityId || null,
      protocol: input.protocol,
      user: input.user?.trim() || undefined,
      privateKeyPath: input.privateKeyPath?.trim() || undefined,
      certificatePath: input.certificatePath?.trim() || undefined,
      proxyJump: input.proxyJump?.trim() || undefined,
      jumpHostIds: input.jumpHostIds ?? existing?.jumpHostIds,
      forwardAgent: input.forwardAgent ?? existing?.forwardAgent,
      proxy: nextProxy,
      startupSnippet: input.startupSnippet?.trim() || undefined,
      env: input.env,
      themeId: input.themeId?.trim() || undefined,
      tag: input.tag,
      tmuxAttach: input.tmuxAttach,
      knownHostsFile: input.knownHostsFile?.trim() || undefined,
      sessionLoggingEnabled: input.sessionLoggingEnabled,
      source: input.source ?? existing?.source ?? 'manual',
      importedFrom: input.importedFrom ?? existing?.importedFrom,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      this.state.hosts[existingIdx] = record;
    } else {
      this.state.hosts.push(record);
    }
    this.saveMetadata();
    return { ok: true, data: record };
  }

  public deleteHost(hostId: string): VaultResult<void> {
    const before = this.state.hosts.length;
    this.state.hosts = this.state.hosts.filter((h) => h.id !== hostId);
    if (this.state.hosts.length === before) {
      return { ok: false, code: 'NOT_FOUND', error: `Host "${hostId}" not found.` };
    }
    this.saveMetadata();
    return { ok: true, data: undefined };
  }

  public resolveHost(hostId: string): VaultResult<EffectiveHostConfig> {
    const host = this.state.hosts.find((h) => h.id === hostId);
    if (!host) return { ok: false, code: 'NOT_FOUND', error: `Host "${hostId}" not found.` };
    return {
      ok: true,
      data: resolveEffectiveHostConfig(host, this.state.groups, this.state.identities),
    };
  }

  public resolveAllHosts(): EffectiveHostConfig[] {
    return this.state.hosts.map((h) =>
      resolveEffectiveHostConfig(h, this.state.groups, this.state.identities)
    );
  }

  public bulkAction(req: {
    hostIds: string[];
    action: 'move-group' | 'assign-identity' | 'delete';
    targetGroupId?: string | null;
    targetIdentityId?: string | null;
  }): VaultResult<{ affectedCount: number }> {
    const idSet = new Set(req.hostIds);
    const now = new Date().toISOString();

    if (req.action === 'move-group') {
      const targetGroupId = req.targetGroupId || null;
      if (targetGroupId && !this.state.groups.some((g) => g.id === targetGroupId)) {
        return { ok: false, code: 'NOT_FOUND', error: `Target group "${targetGroupId}" not found.` };
      }
      let affected = 0;
      for (const h of this.state.hosts) {
        if (idSet.has(h.id)) {
          h.groupId = targetGroupId;
          h.updatedAt = now;
          affected += 1;
        }
      }
      this.saveMetadata();
      return { ok: true, data: { affectedCount: affected } };
    }

    if (req.action === 'assign-identity') {
      const targetIdentityId = req.targetIdentityId || null;
      if (targetIdentityId && !this.state.identities.some((i) => i.id === targetIdentityId)) {
        return { ok: false, code: 'NOT_FOUND', error: `Target identity "${targetIdentityId}" not found.` };
      }
      let affected = 0;
      for (const h of this.state.hosts) {
        if (idSet.has(h.id)) {
          h.identityId = targetIdentityId;
          h.updatedAt = now;
          affected += 1;
        }
      }
      this.saveMetadata();
      return { ok: true, data: { affectedCount: affected } };
    }

    const before = this.state.hosts.length;
    this.state.hosts = this.state.hosts.filter((h) => !idSet.has(h.id));
    const affected = before - this.state.hosts.length;
    this.saveMetadata();
    return { ok: true, data: { affectedCount: affected } };
  }

  /**
   * Idempotent automatic migration of legacy host files (v1 JSON) and `~/.ssh/config`.
   * NEVER modifies `~/.ssh/config` or deletes legacy files.
   */
  public migrateLegacyData(): MigrationSummary {
    let migratedHosts = 0;
    let migratedGroups = 0;
    const sources: string[] = [];

    const existingKeys = new Set(
      this.state.hosts.map((h) => `${h.name.toLowerCase()}|${h.hostName.toLowerCase()}|${h.port}`)
    );
    const existingNames = new Set(this.state.hosts.map((h) => h.name.toLowerCase()));

    // 1. Legacy v1 JSON host list (`legacy-hosts.json` or `ssh-hosts.json`)
    const candidateJsonFiles = [
      this.legacyHostsPath,
      this.storageDir ? path.join(this.storageDir, 'ssh-hosts.json') : null,
    ].filter((p): p is string => Boolean(p));

    for (const jsonPath of candidateJsonFiles) {
      const marker = `json:${path.resolve(jsonPath)}`;
      if (this.state.migratedSources.includes(marker) || !fs.existsSync(jsonPath)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        const list: Array<Record<string, unknown>> = Array.isArray(raw)
          ? raw
          : Array.isArray(raw?.hosts)
            ? raw.hosts
            : [];
        const now = new Date().toISOString();
        let fileMigrated = 0;
        for (const item of list) {
          const name = String(item.name ?? item.host ?? item.alias ?? '').trim();
          const hostName = String(item.hostName ?? item.hostname ?? name).trim();
          const port = Number.parseInt(String(item.port ?? '22'), 10) || 22;
          if (!name || !hostName) continue;
          const dedupKey = `${name.toLowerCase()}|${hostName.toLowerCase()}|${port}`;
          if (existingKeys.has(dedupKey) || existingNames.has(name.toLowerCase())) continue;

          const folderStr = typeof item.folder === 'string' ? item.folder : undefined;
          const grp = this.ensureGroupPath(folderStr);
          migratedGroups += grp.createdCount;

          const tagRaw = typeof item.tag === 'string' ? item.tag.toLowerCase() : undefined;
          const tag: SshEnvTag | undefined =
            tagRaw === 'prod' || tagRaw === 'staging' || tagRaw === 'dev' || tagRaw === 'default'
              ? tagRaw
              : undefined;

          this.state.hosts.push({
            id: `hst-${crypto.randomUUID().slice(0, 12)}`,
            name: name.slice(0, 128),
            hostName: hostName.slice(0, 260),
            port: Math.min(65535, Math.max(1, port)),
            groupId: grp.groupId,
            identityId: null,
            user: typeof item.user === 'string' && item.user.trim() ? item.user.trim() : undefined,
            privateKeyPath:
              typeof item.identityFile === 'string' && item.identityFile.trim()
                ? item.identityFile.trim()
                : undefined,
            tag,
            tmuxAttach: Boolean(item.tmuxAttach),
            source: 'migrated',
            importedFrom: jsonPath,
            createdAt: now,
            updatedAt: now,
          });
          existingKeys.add(dedupKey);
          existingNames.add(name.toLowerCase());
          migratedHosts += 1;
          fileMigrated += 1;
        }
        this.state.migratedSources.push(marker);
        if (fileMigrated > 0) sources.push(jsonPath);
      } catch {
        // Never block startup on malformed legacy JSON
      }
    }

    // 2. Existing ~/.ssh/config (read-only migration)
    const sshMarker = `ssh-config:${path.resolve(this.sshConfigPath)}`;
    if (!this.state.migratedSources.includes(sshMarker) && fs.existsSync(this.sshConfigPath)) {
      try {
        const content = fs.readFileSync(this.sshConfigPath, 'utf8');
        const preview = parseSshConfigImport(content, {
          existingHostNames: existingNames,
          existingKeys,
          resolveInclude: (pattern) => this.resolveSshIncludes(pattern, path.dirname(this.sshConfigPath)),
        });
        const now = new Date().toISOString();
        for (const c of preview.valid) {
          const grp = this.ensureGroupPath(c.groupPath);
          migratedGroups += grp.createdCount;
          this.state.hosts.push({
            id: `hst-${crypto.randomUUID().slice(0, 12)}`,
            name: c.name,
            hostName: c.hostName,
            port: c.port,
            groupId: grp.groupId,
            identityId: null,
            user: c.user,
            privateKeyPath: c.identityFile,
            certificatePath: c.certificateFile,
            proxyJump: c.proxyJump,
            tag: c.tag,
            tmuxAttach: c.tmuxAttach,
            source: 'migrated',
            importedFrom: this.sshConfigPath,
            createdAt: now,
            updatedAt: now,
          });
          migratedHosts += 1;
        }
        this.state.migratedSources.push(sshMarker);
        if (preview.valid.length > 0) sources.push(this.sshConfigPath);
      } catch {
        // Ignore unreadable SSH config
      }
    }

    if (migratedHosts > 0 || migratedGroups > 0 || sources.length > 0) {
      this.saveMetadata();
    }
    this.migrationSummary = { migratedHosts, migratedGroups, sources };
    return this.migrationSummary;
  }

  private resolveSshIncludes(
    pattern: string,
    baseDir: string
  ): Array<{ path: string; content: string }> {
    const results: Array<{ path: string; content: string }> = [];
    const cleaned = pattern.trim().replace(/^['"]|['"]$/g, '');
    if (!cleaned || /[\x00-\x1f\x7f]/.test(cleaned)) return results;

    const expanded = cleaned.startsWith('~/') || cleaned.startsWith('~\\')
      ? path.join(os.homedir(), cleaned.slice(2))
      : path.isAbsolute(cleaned)
        ? cleaned
        : path.join(baseDir, cleaned);

    const normalizedBase = path.resolve(baseDir);
    const tryAddFile = (filePath: string) => {
      if (results.length >= MAX_INCLUDE_FILES) return;
      const resolved = path.resolve(filePath);
      // Restrict Include resolution to stay inside baseDir to prevent arbitrary file reads
      if (!resolved.toLowerCase().startsWith(normalizedBase.toLowerCase())) return;
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return;
      try {
        results.push({ path: resolved, content: fs.readFileSync(resolved, 'utf8') });
      } catch {
        // Skip unreadable include file
      }
    };

    if (expanded.includes('*')) {
      const dir = path.dirname(expanded);
      const basePattern = path.basename(expanded);
      const resolvedDir = path.resolve(dir);
      if (
        !resolvedDir.toLowerCase().startsWith(normalizedBase.toLowerCase()) ||
        !fs.existsSync(resolvedDir)
      ) {
        return results;
      }
      const re = new RegExp(
        '^' +
          basePattern
            .replace(/[.+^${}()|[\]\\]/g, '\\$&')
            .replace(/\*/g, '.*')
            .replace(/\?/g, '.') +
          '$',
        this.platform === 'win32' ? 'i' : ''
      );
      for (const entry of fs.readdirSync(resolvedDir)) {
        if (re.test(entry)) {
          tryAddFile(path.join(resolvedDir, entry));
        }
      }
    } else {
      tryAddFile(expanded);
    }

    return results;
  }

  public previewImport(req: {
    format: ImportFormatKind;
    content?: string;
    filePath?: string;
  }): VaultResult<HostImportPreview> {
    const existingNames = this.state.hosts.map((h) => h.name);
    const existingKeys = this.state.hosts.map(
      (h) => `${h.name.toLowerCase()}|${h.hostName.toLowerCase()}|${h.port}`
    );

    if (req.format === 'putty-registry') {
      const raw = req.content ?? this.regQueryRunner();
      return {
        ok: true,
        data: parsePuttyRegQueryOutput(raw, { existingHostNames: existingNames, existingKeys }),
      };
    }

    let text = req.content ?? '';
    let baseDir = path.dirname(this.sshConfigPath);

    if (!text && req.filePath) {
      const resolved = path.resolve(req.filePath);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        return { ok: false, code: 'IMPORT_ERROR', error: `Import file not found: ${req.filePath}` };
      }
      const stat = fs.statSync(resolved);
      if (stat.size > 4 * 1024 * 1024) {
        return { ok: false, code: 'IMPORT_ERROR', error: 'Import file exceeds 4 MiB limit.' };
      }
      text = decodeTextWithBom(fs.readFileSync(resolved));
      baseDir = path.dirname(resolved);
    }

    switch (req.format) {
      case 'ssh-config':
        return {
          ok: true,
          data: parseSshConfigImport(text, {
            existingHostNames: existingNames,
            existingKeys,
            resolveInclude: (pattern) => this.resolveSshIncludes(pattern, baseDir),
          }),
        };
      case 'known-hosts':
        return { ok: true, data: parseKnownHostsImport(text) };
      case 'putty-reg':
        return {
          ok: true,
          data: parsePuttyRegImport(text, { existingHostNames: existingNames, existingKeys }),
        };
      case 'mobaxterm':
        return {
          ok: true,
          data: parseMobaXtermImport(text, { existingHostNames: existingNames, existingKeys }),
        };
      case 'csv':
        return {
          ok: true,
          data: parseCsvHostsImport(text, { existingHostNames: existingNames, existingKeys }),
        };
    }
  }

  public applyImport(req: {
    format: ImportFormatKind;
    content?: string;
    filePath?: string;
    overwriteDuplicates?: boolean;
    defaultGroupId?: string | null;
  }): VaultResult<{ importedCount: number; updatedCount: number; createdGroups: number; preview: HostImportPreview }> {
    const previewRes = this.previewImport(req);
    if (!previewRes.ok) return previewRes;
    const preview = previewRes.data;

    let importedCount = 0;
    let updatedCount = 0;
    let createdGroups = 0;
    const now = new Date().toISOString();

    for (const c of preview.valid) {
      let groupId = req.defaultGroupId ?? null;
      if (c.groupPath) {
        const grp = this.ensureGroupPath(c.groupPath);
        groupId = grp.groupId;
        createdGroups += grp.createdCount;
      }
      this.state.hosts.push({
        id: `hst-${crypto.randomUUID().slice(0, 12)}`,
        name: c.name,
        hostName: c.hostName,
        port: c.port,
        groupId,
        identityId: null,
        user: c.user,
        privateKeyPath: c.identityFile,
        certificatePath: c.certificateFile,
        proxyJump: c.proxyJump,
        tag: c.tag,
        tmuxAttach: c.tmuxAttach,
        source: c.source,
        importedFrom: req.filePath ?? req.format,
        createdAt: now,
        updatedAt: now,
      });
      importedCount += 1;
    }

    if (req.overwriteDuplicates) {
      for (const d of preview.duplicates) {
        const existing = this.state.hosts.find((h) => h.name.toLowerCase() === d.name.toLowerCase());
        if (!existing) continue;
        if (d.groupPath) {
          const grp = this.ensureGroupPath(d.groupPath);
          existing.groupId = grp.groupId;
          createdGroups += grp.createdCount;
        }
        existing.hostName = d.hostName;
        existing.port = d.port;
        existing.user = d.user ?? existing.user;
        existing.privateKeyPath = d.identityFile ?? existing.privateKeyPath;
        existing.certificatePath = d.certificateFile ?? existing.certificatePath;
        existing.proxyJump = d.proxyJump ?? existing.proxyJump;
        existing.tag = d.tag ?? existing.tag;
        existing.updatedAt = now;
        updatedCount += 1;
      }
    }

    if (importedCount > 0 || updatedCount > 0 || createdGroups > 0) {
      this.saveMetadata();
    }

    return { ok: true, data: { importedCount, updatedCount, createdGroups, preview } };
  }
}
