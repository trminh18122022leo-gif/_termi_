/**
 * Encrypted Private Git Sync Contracts & URL/Ref Validators.
 * Pure browser + Node ES (zero `node:*` imports).
 *
 * Security invariants:
 * - Only ciphertext (AES-256-GCM + Argon2id derived key) enters the Git repository.
 * - Never allow `ext::`, `fd::`, leading `-`, or shell metacharacters in Git remote URLs.
 * - Warn loudly and require explicit confirmation when pushing to a public repository.
 */
import { z } from 'zod';

export const GitSyncRemoteVisibilitySchema = z.enum([
  'public',
  'private-or-auth-required',
  'unknown',
  'local',
]);
export type GitSyncRemoteVisibility = z.infer<typeof GitSyncRemoteVisibilitySchema>;

export const GitSyncEntityTypeSchema = z.enum([
  'group',
  'host',
  'identity',
  'port-forward',
  'settings',
]);
export type GitSyncEntityType = z.infer<typeof GitSyncEntityTypeSchema>;

export const GitSyncConflictResolutionSchema = z.enum([
  'keep-local',
  'keep-remote',
  'keep-both',
]);
export type GitSyncConflictResolution = z.infer<typeof GitSyncConflictResolutionSchema>;

export interface GitSyncConfig {
  enabled: boolean;
  remoteUrl: string;
  branch: string;
  syncSettings: boolean;
  confirmedFirstPushRemote: string | null;
  confirmedPublicRemote: string | null;
  lastSyncAt: string | null;
  lastCommitHash: string | null;
  lastVisibility: GitSyncRemoteVisibility | null;
  lastError: string | null;
}

export interface GitSyncConflictItem {
  entityPath: string;
  entityType: GitSyncEntityType;
  entityId: string;
  localLabel: string;
  remoteLabel: string;
  localSummary: string;
  remoteSummary: string;
}

export interface GitSyncCommitEntry {
  hash: string;
  shortHash: string;
  date: string;
  message: string;
  author: string;
}

export interface GitSyncStatusSnapshot {
  config: GitSyncConfig;
  gitAvailable: boolean;
  gitVersion: string | null;
  repoInitialized: boolean;
  hasConflicts: boolean;
  conflicts: GitSyncConflictItem[];
}

export interface GitSyncRemoteCheckResult {
  ok: boolean;
  visibility: GitSyncRemoteVisibility;
  hostKind: 'github' | 'gitlab' | 'local' | 'other';
  warning: string;
  error?: string;
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f-\x9f]/;
const FORBIDDEN_GIT_PROTO_RE = /^(?:ext|fd|git\+ext|file-ext)::/i;
const SAFE_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;
const SAFE_COMMIT_HASH_RE = /^[0-9a-f]{7,40}$/i;

export function validateGitRemoteUrl(
  rawUrl: string
): { ok: true; value: string; isLocal: boolean } | { ok: false; error: string } {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, error: 'Git remote URL or local bare repo path is required.' };
  }
  if (rawUrl.length > 512) {
    return { ok: false, error: 'Git remote URL is too long.' };
  }
  if (CONTROL_CHAR_RE.test(rawUrl)) {
    return { ok: false, error: 'Control characters are forbidden in Git remote URL.' };
  }
  const url = rawUrl.trim();
  if (url.startsWith('-') || url.includes('--upload-pack') || url.includes('--receive-pack')) {
    return { ok: false, error: 'Unsafe option-like prefix detected in Git remote URL.' };
  }
  if (FORBIDDEN_GIT_PROTO_RE.test(url)) {
    return { ok: false, error: 'Forbidden Git transport protocol (ext:: / fd::).' };
  }
  if (/[;|&`<>]|\$\(/.test(url)) {
    return { ok: false, error: 'Shell metacharacters are forbidden in Git remote URL.' };
  }

  // Hosted HTTPS / HTTP / SSH / git@host:owner/repo.git
  if (/^https?:\/\/\S+$/i.test(url) || /^ssh:\/\/\S+$/i.test(url)) {
    return { ok: true, value: url, isLocal: false };
  }
  if (/^file:\/\/\S+$/i.test(url)) {
    return { ok: true, value: url, isLocal: true };
  }
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:[A-Za-z0-9._/-]+$/.test(url)) {
    return { ok: true, value: url, isLocal: false };
  }
  // Local Windows or POSIX absolute path (for local bare repositories)
  if (/^[A-Za-z]:[\\/]/.test(url) || url.startsWith('/')) {
    return { ok: true, value: url, isLocal: true };
  }

  return {
    ok: false,
    error: 'Unsupported Git remote URL. Use https://, ssh://, git@host:owner/repo.git, or an absolute local path.',
  };
}

export function validateGitBranchName(
  rawBranch: string
): { ok: true; value: string } | { ok: false; error: string } {
  const b = (rawBranch ?? '').trim();
  if (!SAFE_BRANCH_RE.test(b) || b.includes('..') || b.endsWith('/') || b.endsWith('.lock')) {
    return { ok: false, error: `Invalid Git branch name "${rawBranch}".` };
  }
  return { ok: true, value: b };
}

export function validateGitCommitHash(
  rawHash: string
): { ok: true; value: string } | { ok: false; error: string } {
  const h = (rawHash ?? '').trim();
  if (!SAFE_COMMIT_HASH_RE.test(h)) {
    return { ok: false, error: 'Invalid Git commit hash format.' };
  }
  return { ok: true, value: h.toLowerCase() };
}

export interface HostedRepoDescriptor {
  host: 'github' | 'gitlab';
  owner: string;
  repo: string;
  apiUrl: string;
}

export function parseHostedGitRepo(rawUrl: string): HostedRepoDescriptor | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return null;

  // HTTPS / SSH URL formats
  const urlMatch = /^(?:https?|ssh):\/\/(?:[^@/]+@)?(github\.com|gitlab\.com)(?::\d+)?\/([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i.exec(
    trimmed
  );
  if (urlMatch) {
    const host = urlMatch[1].toLowerCase() === 'github.com' ? 'github' : 'gitlab';
    const owner = urlMatch[2];
    const repo = urlMatch[3];
    const apiUrl =
      host === 'github'
        ? `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
        : `https://gitlab.com/api/v4/projects/${encodeURIComponent(`${owner}/${repo}`)}`;
    return { host, owner, repo, apiUrl };
  }

  // SCP-style git@github.com:owner/repo.git
  const scpMatch = /^[^@\s]+@(github\.com|gitlab\.com):([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i.exec(
    trimmed
  );
  if (scpMatch) {
    const host = scpMatch[1].toLowerCase() === 'github.com' ? 'github' : 'gitlab';
    const owner = scpMatch[2];
    const repo = scpMatch[3];
    const apiUrl =
      host === 'github'
        ? `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
        : `https://gitlab.com/api/v4/projects/${encodeURIComponent(`${owner}/${repo}`)}`;
    return { host, owner, repo, apiUrl };
  }

  return null;
}
