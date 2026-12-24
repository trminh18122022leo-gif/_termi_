import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface KittyFileGuardOptions {
  /** Strictly allowlisted temporary directory root (defaults to OS temp dir) */
  allowedTempDir?: string;
  /** Maximum permitted file size in bytes (defaults to 8 MB) */
  maxBytes?: number;
}

export interface KittyFileGuardResult {
  ok: boolean;
  resolvedPath?: string;
  sizeBytes?: number;
  reason?: string;
}

const RESERVED_WIN_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
const SHORT_8_3_SEGMENT_RE = /~[0-9]+(?:\.|$)/;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Contour 0.8.0-grade Windows & POSIX hardening for Kitty Graphics Protocol
 * file-transfer (`t=f` / `t=t`) payloads.
 *
 * Strictly enforces:
 * - No null bytes or C0/C1 control characters
 * - No UNC paths (`\\server\share`) or Win32 device paths (`\\?\`, `\\.\`, `CON`/`NUL`/`AUX`/`PRN`)
 * - No NTFS Alternate Data Streams (`:` after drive letter prefix)
 * - No Windows 8.3 short-name aliases (`~1` segments)
 * - No `..` traversal segments
 * - Regular non-symlink/non-junction file strictly inside `allowedTempDir` (verified via `realpathSync`)
 * - Bounded file size (default <= 8 MB)
 */
export function validateKittyGraphicsFileTransfer(
  rawPath: string,
  options?: KittyFileGuardOptions
): KittyFileGuardResult {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    return { ok: false, reason: 'Empty Kitty graphics file path.' };
  }
  if (rawPath.length > 1024) {
    return { ok: false, reason: 'Kitty graphics file path exceeds 1024 chars.' };
  }
  if (/[\x00-\x1f\x7f-\x9f]/.test(rawPath)) {
    return { ok: false, reason: 'Control characters rejected in Kitty graphics file path.' };
  }

  const normalizedSlashes = rawPath.replace(/\//g, '\\');

  // Block UNC and Win32 extended/device namespaces
  if (
    normalizedSlashes.startsWith('\\\\') ||
    rawPath.startsWith('//') ||
    /^\\\\[?.]\\/.test(normalizedSlashes)
  ) {
    return { ok: false, reason: 'UNC and Win32 device paths are blocked for Kitty file transfers.' };
  }

  // Block NTFS Alternate Data Streams (allow colon ONLY as single drive letter prefix like C:\)
  const afterDrive = /^[A-Za-z]:[\\/]/.test(rawPath) ? rawPath.slice(2) : rawPath;
  if (afterDrive.includes(':')) {
    return { ok: false, reason: 'NTFS Alternate Data Streams (":") are strictly blocked.' };
  }

  const rawSegments = rawPath.split(/[\\/]/).filter(Boolean);
  for (const seg of rawSegments) {
    if (seg === '..') {
      return { ok: false, reason: 'Path traversal ("..") is blocked.' };
    }
    if (SHORT_8_3_SEGMENT_RE.test(seg)) {
      return { ok: false, reason: `Windows 8.3 short-name alias ("${seg}") is blocked.` };
    }
    if (RESERVED_WIN_DEVICE_RE.test(seg)) {
      return { ok: false, reason: `Reserved Windows device name ("${seg}") is blocked.` };
    }
  }

  const allowedRoot = path.resolve(options?.allowedTempDir ?? os.tmpdir());
  const resolvedCandidate = path.resolve(rawPath);

  if (!fs.existsSync(allowedRoot)) {
    return { ok: false, reason: 'Allowlisted temp directory does not exist.' };
  }
  const realRoot = fs.realpathSync(allowedRoot);

  // Check existence and reject symlinks/junctions/reparse points BEFORE realpath
  let lstat: fs.Stats;
  try {
    lstat = fs.lstatSync(resolvedCandidate);
  } catch {
    return { ok: false, reason: 'Kitty graphics file does not exist or is inaccessible.' };
  }
  if (lstat.isSymbolicLink()) {
    return { ok: false, reason: 'Symlinks/junctions are strictly blocked for Kitty file transfers.' };
  }
  if (!lstat.isFile()) {
    return { ok: false, reason: 'Only regular files are permitted for Kitty file transfers.' };
  }

  let realCandidate: string;
  try {
    realCandidate = fs.realpathSync(resolvedCandidate);
  } catch {
    return { ok: false, reason: 'Failed to resolve canonical realpath of Kitty graphics file.' };
  }

  const rootCmp = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot;
  const candCmp = process.platform === 'win32' ? realCandidate.toLowerCase() : realCandidate;
  const sep = path.sep;
  if (candCmp !== rootCmp && !candCmp.startsWith(`${rootCmp.replace(/[\\/]+$/, '')}${sep}`)) {
    return { ok: false, reason: `Kitty graphics file escapes allowlisted temp directory (${allowedRoot}).` };
  }

  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  if (lstat.size > maxBytes) {
    return { ok: false, reason: `Kitty graphics file exceeds ${maxBytes} byte safety cap.` };
  }

  return {
    ok: true,
    resolvedPath: realCandidate,
    sizeBytes: lstat.size,
  };
}
