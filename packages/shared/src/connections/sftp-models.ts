/**
 * Shared Dual-Pane SFTP contracts, resumable transfer queue state helpers,
 * remote-edit conflict detection, path/filename sanitization, and safe POSIX sudo builders.
 *
 * Zero `node:*` imports — safe in Electron Main, ecosystem packages, renderer, and unit tests.
 */
import { z } from 'zod';

export const SftpDualModeSchema = z.enum(['local-remote', 'remote-remote']);
export type SftpDualMode = z.infer<typeof SftpDualModeSchema>;

export const SftpEditorPresetSchema = z.enum(['default', 'vscode', 'notepadpp']);
export type SftpEditorPreset = z.infer<typeof SftpEditorPresetSchema>;

export const SftpTransferStatusSchema = z.enum([
  'queued',
  'running',
  'paused',
  'resuming',
  'completed',
  'failed',
  'cancelled',
]);
export type SftpTransferStatus = z.infer<typeof SftpTransferStatusSchema>;

export const SftpTransferKindSchema = z.enum(['upload', 'download', 'remote-to-remote']);
export type SftpTransferKind = z.infer<typeof SftpTransferKindSchema>;

export const SftpEntryItemSchema = z.object({
  name: z.string(),
  path: z.string(),
  isDir: z.boolean(),
  isSymlink: z.boolean(),
  symlinkTarget: z.string().optional(),
  size: z.number().int().min(0),
  permissions: z.string(),
  mtime: z.string().optional(),
  mtimeMs: z.number().optional(),
});
export type SftpEntryItem = z.infer<typeof SftpEntryItemSchema>;

export interface SftpTransferItem {
  id: string;
  kind: SftpTransferKind;
  fileName: string;
  sourceLabel: string;
  destLabel: string;
  sourcePath: string;
  destPath: string;
  sourceHostId?: string;
  destHostId?: string;
  totalBytes: number;
  transferredBytes: number;
  percent: number;
  speedBytesPerSec: number;
  status: SftpTransferStatus;
  resumable: boolean;
  resumeOffsetBytes: number;
  verifiedSha256?: boolean;
  error?: string;
  permissionDenied?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RemoteFileStatSnapshot {
  exists: boolean;
  size: number;
  mtimeEpochSec: number;
  sha256?: string;
}

export type RemoteEditStatus =
  | 'watching'
  | 'dirty-prompt'
  | 'conflict'
  | 'uploading'
  | 'sudo-required'
  | 'synced'
  | 'error'
  | 'closed';

export interface RemoteEditSessionView {
  editId: string;
  hostId: string;
  hostLabel: string;
  remotePath: string;
  fileName: string;
  localTempPath: string;
  editor: SftpEditorPreset;
  status: RemoteEditStatus;
  baseline: RemoteFileStatSnapshot;
  currentRemote?: RemoteFileStatSnapshot;
  localHash: string;
  lastError?: string;
  needsSudo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DualSftpStateSnapshot {
  transfers: SftpTransferItem[];
  editSessions: RemoteEditSessionView[];
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const UNSAFE_SHELL_CHAR_RE = /[;|&$`<>'"\\]/;
const WINDOWS_RESERVED_NAME_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

/**
 * Safely wraps a POSIX argument in single quotes after rejecting NUL/newline bytes.
 * Guarantees zero shell expansion (`$()`, backticks, `;`, `|`, `&`, globs) on POSIX remotes.
 */
export function posixSingleQuote(
  value: string
): { ok: true; quoted: string } | { ok: false; error: string } {
  if (/[\x00\r\n]/.test(value)) {
    return { ok: false, error: 'POSIX argument contains NUL or newline characters.' };
  }
  return { ok: true, quoted: `'${value.replace(/'/g, `'\\''`)}'` };
}

/**
 * Escapes an argument for OpenSSH `sftp -b -` batch mode double-quoted strings.
 */
export function escapeSftpBatchArg(
  value: string
): { ok: true; escaped: string } | { ok: false; error: string } {
  if (CONTROL_CHAR_RE.test(value)) {
    return { ok: false, error: 'SFTP batch argument contains control characters.' };
  }
  const inner = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return { ok: true, escaped: `"${inner}"` };
}

/**
 * Strict validator for remote POSIX paths used in Dual-Pane SFTP, Remote Edit, and safe `sudo`.
 * Allows full Unicode (Vietnamese diacritics), spaces, and benign punctuation (`-`, `_`, `.`, `(`, `)`).
 * Strictly blocks NUL/control chars, `..` traversal segments, and shell metacharacters.
 */
export function validateSafeRemotePathStrict(
  remotePath: string
): { ok: true; path: string } | { ok: false; error: string } {
  const raw = remotePath.trim();
  if (!raw || raw.length > 1024) {
    return { ok: false, error: 'Remote path must be 1–1024 characters.' };
  }
  if (CONTROL_CHAR_RE.test(raw) || UNSAFE_SHELL_CHAR_RE.test(raw)) {
    return { ok: false, error: 'Remote path contains forbidden control or shell metacharacters.' };
  }
  const segments = raw.split('/');
  if (segments.some((seg) => seg === '..')) {
    return { ok: false, error: 'Path traversal segment ("..") is strictly blocked.' };
  }
  // Collapse duplicate slashes without destroying leading `/` or trailing non-slash Unicode names
  const collapsed = raw.replace(/\/{2,}/g, '/');
  const normalized = collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
  if (!normalized || normalized === '..' || normalized.startsWith('../')) {
    return { ok: false, error: 'Invalid normalized remote path.' };
  }
  return { ok: true, path: normalized };
}

/**
 * Sanitizes a remote filename for safe creation inside an isolated local temp directory.
 * Preserves Unicode Vietnamese characters and spaces while neutralizing traversal,
 * Windows reserved device names, and illegal filesystem characters.
 */
export function sanitizeLocalTempFileName(
  remotePath: string
): { ok: true; fileName: string } | { ok: false; error: string } {
  if (!remotePath || CONTROL_CHAR_RE.test(remotePath)) {
    return { ok: false, error: 'Invalid remote file path.' };
  }
  const parts = remotePath.replace(/\\/g, '/').split('/').filter(Boolean);
  const rawBase = parts[parts.length - 1] ?? '';
  if (!rawBase || rawBase === '.' || rawBase === '..' || rawBase.includes('..')) {
    return { ok: false, error: 'Unsafe remote filename (path traversal blocked).' };
  }
  let cleaned = rawBase.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').replace(/[. ]+$/, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return { ok: false, error: 'Filename is empty after sanitization.' };
  }
  if (WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  if (cleaned.length > 120) {
    const extIdx = cleaned.lastIndexOf('.');
    const ext = extIdx > 0 && cleaned.length - extIdx <= 16 ? cleaned.slice(extIdx) : '';
    cleaned = cleaned.slice(0, 120 - ext.length) + ext;
  }
  return { ok: true, fileName: cleaned };
}

export type RemoteConflictReason = 'deleted' | 'size-changed' | 'mtime-changed' | 'hash-changed';

export function detectRemoteEditConflict(
  baseline: RemoteFileStatSnapshot,
  current: RemoteFileStatSnapshot
): { hasConflict: boolean; reasons: RemoteConflictReason[] } {
  const reasons: RemoteConflictReason[] = [];
  if (baseline.exists && !current.exists) {
    reasons.push('deleted');
    return { hasConflict: true, reasons };
  }
  if (!baseline.exists && current.exists) {
    reasons.push('size-changed');
    return { hasConflict: true, reasons };
  }
  if (baseline.size !== current.size) {
    reasons.push('size-changed');
  }
  if (baseline.mtimeEpochSec !== current.mtimeEpochSec) {
    reasons.push('mtime-changed');
  }
  if (baseline.sha256 && current.sha256 && baseline.sha256 !== current.sha256) {
    reasons.push('hash-changed');
  }
  return { hasConflict: reasons.length > 0, reasons };
}

export function computeResumePlan(
  totalBytes: number,
  existingPartBytes: number
): { mode: 'fresh' | 'resume' | 'already-complete' | 'restart-oversized'; offsetBytes: number } {
  const safeTotal = Math.max(0, Math.floor(totalBytes));
  const safePart = Math.max(0, Math.floor(existingPartBytes));
  if (safePart === 0) {
    return { mode: 'fresh', offsetBytes: 0 };
  }
  if (safeTotal > 0 && safePart === safeTotal) {
    return { mode: 'already-complete', offsetBytes: safeTotal };
  }
  if (safeTotal > 0 && safePart > safeTotal) {
    return { mode: 'restart-oversized', offsetBytes: 0 };
  }
  return { mode: 'resume', offsetBytes: safePart };
}

const VALID_TRANSFER_TRANSITIONS: Record<SftpTransferStatus, SftpTransferStatus[]> = {
  queued: ['running', 'resuming', 'paused', 'cancelled', 'failed'],
  running: ['paused', 'completed', 'failed', 'cancelled'],
  paused: ['resuming', 'running', 'cancelled'],
  resuming: ['running', 'paused', 'completed', 'failed', 'cancelled'],
  completed: [],
  failed: ['resuming', 'running', 'queued', 'cancelled'],
  cancelled: ['queued', 'running'],
};

export function canTransitionTransferStatus(
  from: SftpTransferStatus,
  to: SftpTransferStatus
): boolean {
  if (from === to) return true;
  return VALID_TRANSFER_TRANSITIONS[from].includes(to);
}

/**
 * Builds a hardened remote POSIX command to promote a user-uploaded temporary file
 * to a root-owned destination via `sudo -S -p ""`.
 *
 * Security invariants:
 * - Password is NEVER embedded in this command string, CLI args, env, or logs (piped via stdin once).
 * - Disables shell history (`HISTFILE=/dev/null`).
 * - Passes file paths strictly as positional args (`$1`, `$2`) with POSIX single-quoting and `--`.
 * - Installs an `EXIT` trap so the remote temporary file is always deleted even if `sudo` fails.
 */
export function buildSafeSudoPromoteRemoteCommand(
  remoteTempPath: string,
  remoteTargetPath: string
): { ok: true; command: string } | { ok: false; error: string } {
  const tempChk = validateSafeRemotePathStrict(remoteTempPath);
  if (!tempChk.ok) return { ok: false, error: `Unsafe remote temp path: ${tempChk.error}` };
  const targetChk = validateSafeRemotePathStrict(remoteTargetPath);
  if (!targetChk.ok) return { ok: false, error: `Unsafe remote target path: ${targetChk.error}` };

  const qTemp = posixSingleQuote(tempChk.path);
  if (!qTemp.ok) return qTemp;
  const qTarget = posixSingleQuote(targetChk.path);
  if (!qTarget.ok) return qTarget;

  const command = `HISTFILE=/dev/null sh -c 'trap "rm -f -- \\"$1\\"" EXIT; sudo -S -p "" cp -- "$1" "$2" && rm -f -- "$1"' _ ${qTemp.quoted} ${qTarget.quoted}`;
  return { ok: true, command };
}
