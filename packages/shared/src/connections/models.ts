/**
 * Shared Connection Vault, Nested Groups, Keychain Identity, FIDO2/Certificate,
 * and Local Session Log contracts + pure inheritance/cycle helpers.
 * Pure browser + Node ES (zero `node:*` imports).
 */
import { z } from 'zod';
import type { SshEnvTag } from '../terminal/resilient-session.js';
import {
  SecretStorageModeSchema,
  ZeroSecretProviderIdSchema,
  type SecretStorageMode,
  type ZeroSecretProviderId,
} from './zero-secret.js';

const ConnSshEnvTagSchema = z.enum(['prod', 'staging', 'dev', 'default']);

export const ConnectionProtocolSchema = z.enum(['ssh', 'local', 'sftp', 'wsl']);
export type ConnectionProtocol = z.infer<typeof ConnectionProtocolSchema>;

export const KeychainAuthTypeSchema = z.enum([
  'password',
  'private-key',
  'fido2-sk',
  'ssh-certificate',
  'agent',
]);
export type KeychainAuthType = z.infer<typeof KeychainAuthTypeSchema>;

export const Fido2AlgorithmSchema = z.enum(['ed25519-sk', 'ecdsa-sk']);
export type Fido2Algorithm = z.infer<typeof Fido2AlgorithmSchema>;

export const ConnectionSourceSchema = z.enum([
  'manual',
  'ssh-config',
  'putty',
  'mobaxterm',
  'csv',
  'migrated',
]);
export type ConnectionSource = z.infer<typeof ConnectionSourceSchema>;

export const SshProxyTypeSchema = z.enum(['none', 'http', 'socks5']);
export type SshProxyType = z.infer<typeof SshProxyTypeSchema>;

/**
 * Proxy metadata ONLY — proxy password is NEVER stored in this schema
 * and is kept encrypted inside connections-secrets.bin via OS safeStorage.
 */
export const SshProxyConfigSchema = z.object({
  type: SshProxyTypeSchema.default('none'),
  host: z.string().max(260).default(''),
  port: z.number().int().min(1).max(65535).default(1080),
  username: z.string().max(128).optional(),
  hasPasswordSecret: z.boolean().optional(),
});
export type SshProxyConfig = z.infer<typeof SshProxyConfigSchema>;

export const JumpHopSpecSchema = z.object({
  hostId: z.string().max(128).optional(),
  alias: z.string().max(128).optional(),
  hostName: z.string().min(1).max(260),
  port: z.number().int().min(1).max(65535).default(22),
  user: z.string().max(128).optional(),
  identityFile: z.string().max(512).optional(),
  certificateFile: z.string().max(512).optional(),
});
export type JumpHopSpec = z.infer<typeof JumpHopSpecSchema>;

export const PortForwardModeSchema = z.enum(['local', 'remote', 'dynamic']);
export type PortForwardMode = z.infer<typeof PortForwardModeSchema>;

export const PortForwardStatusSchema = z.enum([
  'stopped',
  'starting',
  'active',
  'reconnecting',
  'error',
]);
export type PortForwardStatus = z.infer<typeof PortForwardStatusSchema>;

export const PortForwardErrorKindSchema = z.enum([
  'port-in-use',
  'auth-failed',
  'connection-refused',
  'network-dropped',
  'host-key-failed',
  'config-invalid',
  'proxy-failed',
  'unknown',
]);
export type PortForwardErrorKind = z.infer<typeof PortForwardErrorKindSchema>;

export const PortForwardRuleSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(80),
  hostId: z.string().min(1).max(128),
  mode: PortForwardModeSchema,
  bindAddress: z.string().min(1).max(128).default('127.0.0.1'),
  localPort: z.number().int().min(1).max(65535),
  remoteHost: z.string().max(260).optional(),
  remotePort: z.number().int().min(1).max(65535).optional(),
  autoReconnect: z.boolean().default(true),
  maxReconnectAttempts: z.number().int().min(1).max(10).default(5),
  linkedSessionId: z.string().max(128).nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PortForwardRule = z.infer<typeof PortForwardRuleSchema>;

export interface PortForwardRuntimeState {
  ruleId: string;
  status: PortForwardStatus;
  pid: number | null;
  reconnectAttempts: number;
  maxReconnectAttempts: number;
  nextRetryDelayMs: number | null;
  errorKind: PortForwardErrorKind | null;
  errorMessage: string | null;
  startedAt?: string;
  lastErrorAt?: string;
  activeBindLabel: string;
}

export const ConnectionGroupDefaultsSchema = z.object({
  protocol: ConnectionProtocolSchema.optional(),
  identityId: z.string().max(128).nullable().optional(),
  proxyJump: z.string().max(260).optional(),
  jumpHostIds: z.array(z.string().min(1).max(128)).max(8).optional(),
  forwardAgent: z.boolean().optional(),
  proxy: SshProxyConfigSchema.nullable().optional(),
  startupSnippet: z.string().max(2048).optional(),
  env: z.record(z.string().min(1).max(128), z.string().max(1024)).optional(),
  themeId: z.string().max(64).optional(),
  tag: ConnSshEnvTagSchema.optional(),
});
export type ConnectionGroupDefaults = z.infer<typeof ConnectionGroupDefaultsSchema>;

export const ConnectionGroupSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(80),
  parentId: z.string().max(128).nullable().default(null),
  description: z.string().max(240).optional(),
  defaults: ConnectionGroupDefaultsSchema.default({}),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ConnectionGroup = z.infer<typeof ConnectionGroupSchema>;

/**
 * Non-sensitive identity metadata ONLY.
 * Raw passwords, passphrases, and private key contents are NEVER stored in this schema
 * and NEVER returned over IPC to the renderer.
 */
export const KeychainIdentitySchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(80),
  username: z.string().max(128).optional(),
  authType: KeychainAuthTypeSchema.default('private-key'),
  privateKeyPath: z.string().max(512).optional(),
  certificatePath: z.string().max(512).optional(),
  fido2Algorithm: Fido2AlgorithmSchema.optional(),
  fido2Resident: z.boolean().optional(),
  fido2VerifyRequired: z.boolean().optional(),
  hasPasswordSecret: z.boolean().default(false),
  hasPassphraseSecret: z.boolean().default(false),
  hasPrivateKeySecret: z.boolean().default(false),
  secretStorageMode: SecretStorageModeSchema.default('safe-storage'),
  secretProvider: ZeroSecretProviderIdSchema.optional(),
  secretReference: z.string().max(512).optional(),
  keepassDbPath: z.string().max(512).optional(),
  notes: z.string().max(300).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type KeychainIdentity = z.infer<typeof KeychainIdentitySchema>;

export const ConnectionHostSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(128),
  hostName: z.string().min(1).max(260),
  port: z.number().int().min(1).max(65535).default(22),
  groupId: z.string().max(128).nullable().default(null),
  identityId: z.string().max(128).nullable().default(null),
  protocol: ConnectionProtocolSchema.optional(),
  user: z.string().max(128).optional(),
  privateKeyPath: z.string().max(512).optional(),
  certificatePath: z.string().max(512).optional(),
  proxyJump: z.string().max(260).optional(),
  jumpHostIds: z.array(z.string().min(1).max(128)).max(8).optional(),
  forwardAgent: z.boolean().optional(),
  proxy: SshProxyConfigSchema.nullable().optional(),
  startupSnippet: z.string().max(2048).optional(),
  env: z.record(z.string().min(1).max(128), z.string().max(1024)).optional(),
  themeId: z.string().max(64).optional(),
  tag: ConnSshEnvTagSchema.optional(),
  tmuxAttach: z.boolean().optional(),
  knownHostsFile: z.string().max(512).optional(),
  knownHostsFingerprint: z.string().max(256).optional(),
  sessionLoggingEnabled: z.boolean().optional(),
  source: ConnectionSourceSchema.default('manual'),
  importedFrom: z.string().max(260).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ConnectionHost = z.infer<typeof ConnectionHostSchema>;

export type EffectiveFieldSource = 'host' | 'group' | 'identity' | 'default';

export interface EffectiveHostConfig {
  hostId: string;
  name: string;
  hostName: string;
  port: number;
  protocol: ConnectionProtocol;
  user?: string;
  identityId: string | null;
  identityName?: string;
  authType: KeychainAuthType;
  privateKeyPath?: string;
  certificatePath?: string;
  fido2Algorithm?: Fido2Algorithm;
  fido2Resident?: boolean;
  fido2VerifyRequired?: boolean;
  hasStoredSecret: boolean;
  secretStorageMode?: SecretStorageMode;
  secretProvider?: ZeroSecretProviderId;
  secretReference?: string;
  proxyJump?: string;
  jumpHostIds: string[];
  forwardAgent: boolean;
  proxy: SshProxyConfig | null;
  proxyOwner?: { kind: 'group' | 'host'; id: string };
  startupSnippet?: string;
  env: Record<string, string>;
  themeId?: string;
  tag: SshEnvTag;
  tmuxAttach: boolean;
  knownHostsFile?: string;
  sessionLoggingEnabled: boolean;
  inheritedFromGroupIds: string[];
  inheritedGroupNames: string[];
  fieldSources: Record<string, EffectiveFieldSource>;
  cycleDetected: boolean;
}

/**
 * Checks whether assigning `candidateParentId` as the parent of `groupId`
 * would introduce a cycle in the group tree (self-parent or ancestor loop).
 */
export function wouldCreateGroupCycle(
  groupId: string,
  candidateParentId: string | null | undefined,
  groups: readonly ConnectionGroup[]
): boolean {
  if (!candidateParentId) return false;
  if (candidateParentId === groupId) return true;

  const byId = new Map<string, ConnectionGroup>();
  for (const g of groups) {
    byId.set(g.id, g);
  }

  const visited = new Set<string>([groupId]);
  let cursor: string | null | undefined = candidateParentId;
  while (cursor) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}

/**
 * Resolves the effective configuration for a host by merging:
 *   1. Ancestor group chain (root -> leaf; cycle-safe)
 *   2. Host explicit overrides
 *   3. Linked KeychainIdentity defaults (lowest override priority against explicit host fields,
 *      while always keeping username/auth/key/cert synchronized when not overridden on the host)
 */
export function resolveEffectiveHostConfig(
  host: ConnectionHost,
  groups: readonly ConnectionGroup[],
  identities: readonly KeychainIdentity[]
): EffectiveHostConfig {
  const groupsById = new Map<string, ConnectionGroup>();
  for (const g of groups) groupsById.set(g.id, g);

  const identitiesById = new Map<string, KeychainIdentity>();
  for (const id of identities) identitiesById.set(id.id, id);

  // Build ancestor chain from leaf up to root with cycle detection
  const chainLeafToRoot: ConnectionGroup[] = [];
  const visited = new Set<string>();
  let cycleDetected = false;
  let currentGroupId = host.groupId;

  while (currentGroupId) {
    if (visited.has(currentGroupId)) {
      cycleDetected = true;
      break;
    }
    const grp = groupsById.get(currentGroupId);
    if (!grp) break;
    visited.add(currentGroupId);
    chainLeafToRoot.push(grp);
    currentGroupId = grp.parentId;
  }

  // Reverse so root defaults are applied first and nearer parent groups override them
  const chainRootToLeaf = [...chainLeafToRoot].reverse();

  let protocol: ConnectionProtocol = 'ssh';
  let identityId: string | null = null;
  let proxyJump: string | undefined;
  let jumpHostIds: string[] = [];
  let forwardAgent = false;
  let proxy: SshProxyConfig | null = null;
  let proxyOwner: { kind: 'group' | 'host'; id: string } | undefined;
  let startupSnippet: string | undefined;
  let env: Record<string, string> = {};
  let themeId: string | undefined;
  let tag: SshEnvTag = 'default';

  const fieldSources: Record<string, EffectiveFieldSource> = {
    protocol: 'default',
    identityId: 'default',
    tag: 'default',
    user: 'default',
    authType: 'default',
    forwardAgent: 'default',
  };

  for (const grp of chainRootToLeaf) {
    const d = grp.defaults;
    if (d.protocol !== undefined) {
      protocol = d.protocol;
      fieldSources.protocol = 'group';
    }
    if (d.identityId !== undefined && d.identityId !== null) {
      identityId = d.identityId;
      fieldSources.identityId = 'group';
    }
    if (d.proxyJump !== undefined && d.proxyJump.trim().length > 0) {
      proxyJump = d.proxyJump;
      fieldSources.proxyJump = 'group';
    }
    if (d.jumpHostIds !== undefined && d.jumpHostIds.length > 0) {
      jumpHostIds = [...d.jumpHostIds];
      fieldSources.jumpHostIds = 'group';
    }
    if (d.forwardAgent !== undefined) {
      forwardAgent = Boolean(d.forwardAgent);
      fieldSources.forwardAgent = 'group';
    }
    if (d.proxy !== undefined && d.proxy !== null) {
      if (d.proxy.type === 'none') {
        proxy = null;
        proxyOwner = undefined;
      } else {
        proxy = { ...d.proxy };
        proxyOwner = { kind: 'group', id: grp.id };
      }
      fieldSources.proxy = 'group';
    }
    if (d.startupSnippet !== undefined && d.startupSnippet.trim().length > 0) {
      startupSnippet = d.startupSnippet;
      fieldSources.startupSnippet = 'group';
    }
    if (d.env && Object.keys(d.env).length > 0) {
      env = { ...env, ...d.env };
      fieldSources.env = 'group';
    }
    if (d.themeId !== undefined && d.themeId.trim().length > 0) {
      themeId = d.themeId;
      fieldSources.themeId = 'group';
    }
    if (d.tag !== undefined) {
      tag = d.tag;
      fieldSources.tag = 'group';
    }
  }

  // Host overrides group defaults
  if (host.protocol !== undefined) {
    protocol = host.protocol;
    fieldSources.protocol = 'host';
  }
  if (host.identityId !== undefined && host.identityId !== null) {
    identityId = host.identityId;
    fieldSources.identityId = 'host';
  }
  if (host.proxyJump !== undefined && host.proxyJump.trim().length > 0) {
    proxyJump = host.proxyJump;
    fieldSources.proxyJump = 'host';
  }
  if (host.jumpHostIds !== undefined) {
    jumpHostIds = [...host.jumpHostIds];
    fieldSources.jumpHostIds = 'host';
  }
  if (host.forwardAgent !== undefined) {
    forwardAgent = Boolean(host.forwardAgent);
    fieldSources.forwardAgent = 'host';
  }
  if (host.proxy !== undefined) {
    if (host.proxy === null || host.proxy.type === 'none') {
      proxy = null;
      proxyOwner = undefined;
    } else {
      proxy = { ...host.proxy };
      proxyOwner = { kind: 'host', id: host.id };
    }
    fieldSources.proxy = 'host';
  }
  if (host.startupSnippet !== undefined && host.startupSnippet.trim().length > 0) {
    startupSnippet = host.startupSnippet;
    fieldSources.startupSnippet = 'host';
  }
  if (host.env && Object.keys(host.env).length > 0) {
    env = { ...env, ...host.env };
    fieldSources.env = 'host';
  }
  if (host.themeId !== undefined && host.themeId.trim().length > 0) {
    themeId = host.themeId;
    fieldSources.themeId = 'host';
  }
  if (host.tag !== undefined) {
    tag = host.tag;
    fieldSources.tag = 'host';
  }

  const identity = identityId ? identitiesById.get(identityId) ?? null : null;

  let user: string | undefined;
  let privateKeyPath: string | undefined;
  let certificatePath: string | undefined;
  let authType: KeychainAuthType = 'agent';
  let fido2Algorithm: Fido2Algorithm | undefined;
  let fido2Resident: boolean | undefined;
  let fido2VerifyRequired: boolean | undefined;
  let hasStoredSecret = false;
  let secretStorageMode: SecretStorageMode | undefined;
  let secretProvider: ZeroSecretProviderId | undefined;
  let secretReference: string | undefined;

  if (identity) {
    authType = identity.authType;
    fieldSources.authType = 'identity';
    if (identity.username) {
      user = identity.username;
      fieldSources.user = 'identity';
    }
    if (identity.privateKeyPath) {
      privateKeyPath = identity.privateKeyPath;
      fieldSources.privateKeyPath = 'identity';
    }
    if (identity.certificatePath) {
      certificatePath = identity.certificatePath;
      fieldSources.certificatePath = 'identity';
    }
    fido2Algorithm = identity.fido2Algorithm;
    fido2Resident = identity.fido2Resident;
    fido2VerifyRequired = identity.fido2VerifyRequired;
    secretStorageMode = identity.secretStorageMode;
    secretProvider = identity.secretProvider;
    secretReference = identity.secretReference;
    hasStoredSecret = Boolean(
      identity.hasPasswordSecret ||
        identity.hasPassphraseSecret ||
        identity.hasPrivateKeySecret ||
        (identity.secretStorageMode === 'zero-secret' && identity.secretReference)
    );
  }

  // Host explicit auth field overrides
  if (host.user !== undefined && host.user.trim().length > 0) {
    user = host.user;
    fieldSources.user = 'host';
  }
  if (host.privateKeyPath !== undefined && host.privateKeyPath.trim().length > 0) {
    privateKeyPath = host.privateKeyPath;
    fieldSources.privateKeyPath = 'host';
    if (!identity) {
      authType = 'private-key';
      fieldSources.authType = 'host';
    }
  }
  if (host.certificatePath !== undefined && host.certificatePath.trim().length > 0) {
    certificatePath = host.certificatePath;
    fieldSources.certificatePath = 'host';
    if (!identity) {
      authType = 'ssh-certificate';
      fieldSources.authType = 'host';
    }
  }

  return {
    hostId: host.id,
    name: host.name,
    hostName: host.hostName,
    port: host.port,
    protocol,
    user,
    identityId: identity ? identity.id : identityId,
    identityName: identity?.name,
    authType,
    privateKeyPath,
    certificatePath,
    fido2Algorithm,
    fido2Resident,
    fido2VerifyRequired,
    hasStoredSecret,
    secretStorageMode,
    secretProvider,
    secretReference,
    proxyJump,
    jumpHostIds,
    forwardAgent,
    proxy,
    proxyOwner,
    startupSnippet,
    env,
    themeId,
    tag,
    tmuxAttach: Boolean(host.tmuxAttach),
    knownHostsFile: host.knownHostsFile,
    sessionLoggingEnabled: Boolean(host.sessionLoggingEnabled),
    inheritedFromGroupIds: chainRootToLeaf.map((g) => g.id),
    inheritedGroupNames: chainRootToLeaf.map((g) => g.name),
    fieldSources,
    cycleDetected,
  };
}

export const SessionLogRetentionConfigSchema = z.object({
  enabledByDefault: z.boolean().default(false),
  encryptAtRest: z.boolean().default(false),
  retentionDays: z.number().int().min(1).max(365).default(30),
  maxTotalMb: z.number().int().min(1).max(2048).default(100),
});
export type SessionLogRetentionConfig = z.infer<typeof SessionLogRetentionConfigSchema>;

export const SessionLogBookmarkSchema = z.object({
  id: z.string().min(1).max(128),
  logId: z.string().min(1).max(128),
  lineNumber: z.number().int().min(1),
  label: z.string().min(1).max(120),
  excerpt: z.string().max(300),
  createdAt: z.string(),
});
export type SessionLogBookmark = z.infer<typeof SessionLogBookmarkSchema>;

export const SessionLogMetadataSchema = z.object({
  id: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(128),
  hostId: z.string().min(1).max(128),
  hostName: z.string().min(1).max(128),
  startedAt: z.string(),
  updatedAt: z.string(),
  endedAt: z.string().optional(),
  encrypted: z.boolean().default(false),
  byteSize: z.number().int().min(0).default(0),
  lineCount: z.number().int().min(0).default(0),
  redactedCount: z.number().int().min(0).default(0),
  fileName: z.string().min(1).max(200),
});
export type SessionLogMetadata = z.infer<typeof SessionLogMetadataSchema>;

export const SshCertificateInfoSchema = z.object({
  path: z.string(),
  valid: z.boolean(),
  status: z.enum(['valid', 'expiring-soon', 'expired', 'forever', 'unknown']),
  keyType: z.string().optional(),
  keyId: z.string().optional(),
  serial: z.string().optional(),
  validAfter: z.string().optional(),
  validBefore: z.string().optional(),
  daysRemaining: z.number().nullable().optional(),
  principals: z.array(z.string()).default([]),
  extensions: z.array(z.string()).default([]),
  error: z.string().optional(),
});
export type SshCertificateInfo = z.infer<typeof SshCertificateInfoSchema>;

export const WindowsFido2CapabilitySchema = z.object({
  sshInstalled: z.boolean(),
  sshVersion: z.string().nullable(),
  supportsSkEd25519: z.boolean(),
  supportsSkEcdsa: z.boolean(),
  supportsCertificates: z.boolean(),
  skHelperPresent: z.boolean(),
  webAuthnDllPresent: z.boolean(),
  platform: z.string(),
  physicalKeyTestStatus: z.literal('unverified-no-hardware').default('unverified-no-hardware'),
});
export type WindowsFido2Capability = z.infer<typeof WindowsFido2CapabilitySchema>;
