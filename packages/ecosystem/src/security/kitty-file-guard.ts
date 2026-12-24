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

function resolveCanonicalPath(p: string): string {
  const realpathFn =
    typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native : fs.realpathSync;
  return realpathFn(p);
}

function isUnderRoot(candidate: string, root: string): boolean {
  const candCmp = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
  const rootCmp = (process.platform === 'win32' ? root.toLowerCase() : root).replace(/[\\/]+$/, '');
  return candCmp === rootCmp || candCmp.startsWith(`${rootCmp}${path.sep}`);
}

/**
 * Contour 0.8.0-grade Windows & POSIX hardening for Kitty Graphics Protocol
 * file-transfer (`t=f` / `t=t`) payloads.
 *
 * Strictly enforces:
 * - No null bytes or C0/C1 control characters
 * - No UNC paths (`\\server\share`) or Win32 device paths (`\\?\`, `\\.\`, `CON`/`NUL`/`AUX`/`PRN`)
 * - No NTFS Alternate Data Streams (`:` after drive letter prefix)
 * - No Windows 8.3 short-name aliases (`~1` segments) in the untrusted relative path
 *   (allows OS-assigned short names inside the trusted `allowedTempDir` prefix such as
 *   `C:\Users\RUNNER~1\AppData\Local\Temp` on GitHub Actions `windows-latest`)
 * - No `..` traversal segments
 * - Regular non-symlink/non-junction file strictly inside `allowedTempDir` (verified via `realpathSync.native`)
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
    if (RESERVED_WIN_DEVICE_RE.test(seg)) {
      return { ok: false, reason: `Reserved Windows device name ("${seg}") is blocked.` };
    }
  }

  const allowedRoot = path.resolve(options?.allowedTempDir ?? os.tmpdir());
  const resolvedCandidate = path.resolve(rawPath);
  const rootExists = fs.existsSync(allowedRoot);
  const realRoot = rootExists ? resolveCanonicalPath(allowedRoot) : null;

  // Check Windows 8.3 short-name aliases on the UNTRUSTED portion of the path
  // (excluding any OS-generated short-name segment inside the trusted allowedTempDir prefix).
  let segmentsToCheckFor8_3 = rawSegments;
  if (isUnderRoot(resolvedCandidate, allowedRoot)) {
    segmentsToCheckFor8_3 = path.relative(allowedRoot, resolvedCandidate).split(/[\\/]/).filter(Boolean);
  } else if (realRoot && isUnderRoot(resolvedCandidate, realRoot)) {
    segmentsToCheckFor8_3 = path.relative(realRoot, resolvedCandidate).split(/[\\/]/).filter(Boolean);
  }
  for (const seg of segmentsToCheckFor8_3) {
    if (SHORT_8_3_SEGMENT_RE.test(seg)) {
      return { ok: false, reason: `Windows 8.3 short-name alias ("${seg}") is blocked.` };
    }
  }

  if (!rootExists || !realRoot) {
    return { ok: false, reason: 'Allowlisted temp directory does not exist.' };
  }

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
    realCandidate = resolveCanonicalPath(resolvedCandidate);
  } catch {
    return { ok: false, reason: 'Failed to resolve canonical realpath of Kitty graphics file.' };
  }

  if (!isUnderRoot(realCandidate, realRoot)) {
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
