import type { ShellKind } from '../terminal/types.js';

/**
 * 2026 Terminal Security Shield (CWE-150 Hardening)
 * Pure browser + Node compatible helpers (zero `node:*` imports).
 */

export type Osc52ReadPolicy = 'deny' | 'ask';
export type Osc52WritePolicy = 'focused-only' | 'deny';

export interface ParsedOsc52 {
  selection: string;
  operation: 'read' | 'write';
  decodedText?: string;
  byteLength?: number;
}

const VALID_OSC52_SELECTION_RE = /^[cps0-7]*$/;
const CLEAN_BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

function decodeBase64ToUtf8(b64: string, maxDecodedBytes: number): { ok: true; text: string; bytes: number } | { ok: false; reason: string } {
  const compact = b64.replace(/[\r\n\t ]+/g, '');
  if (!compact) {
    return { ok: true, text: '', bytes: 0 };
  }
  // Reject oversized base64 before allocating decoded buffer
  const maxB64Chars = Math.ceil((maxDecodedBytes * 4) / 3) + 4;
  if (compact.length > maxB64Chars) {
    return { ok: false, reason: `OSC 52 payload exceeds ${maxDecodedBytes} byte safety limit` };
  }
  if (!CLEAN_BASE64_RE.test(compact)) {
    return { ok: false, reason: 'Invalid base64 characters in OSC 52 payload' };
  }

  try {
    let bytes: Uint8Array;
    if (typeof atob === 'function') {
      const bin = atob(compact);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
    } else if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(compact, 'base64');
      bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } else {
      return { ok: false, reason: 'No base64 decoder available' };
    }

    if (bytes.byteLength > maxDecodedBytes) {
      return { ok: false, reason: `OSC 52 decoded payload exceeds ${maxDecodedBytes} byte limit` };
    }
    return { ok: true, text: textDecoder.decode(bytes), bytes: bytes.byteLength };
  } catch {
    return { ok: false, reason: 'Malformed base64 payload in OSC 52 sequence' };
  }
}

export function encodeUtf8ToBase64(text: string): string {
  const bytes = textEncoder.encode(text);
  if (typeof btoa === 'function') {
    let bin = '';
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}

export function parseOsc52Payload(
  rawData: string,
  maxDecodedBytes = 262_144
): { ok: true; value: ParsedOsc52 } | { ok: false; reason: string } {
  const semiIdx = rawData.indexOf(';');
  if (semiIdx < 0) {
    return { ok: false, reason: 'Malformed OSC 52 sequence (missing delimiter)' };
  }

  const selectionRaw = rawData.slice(0, semiIdx);
  if (!VALID_OSC52_SELECTION_RE.test(selectionRaw)) {
    return { ok: false, reason: 'Invalid OSC 52 selection target' };
  }
  const selection = selectionRaw || 'c';
  const payload = rawData.slice(semiIdx + 1);

  if (payload === '?') {
    return {
      ok: true,
      value: { selection, operation: 'read' },
    };
  }

  const decoded = decodeBase64ToUtf8(payload, maxDecodedBytes);
  if (!decoded.ok) {
    return decoded;
  }

  return {
    ok: true,
    value: {
      selection,
      operation: 'write',
      decodedText: decoded.text,
      byteLength: decoded.bytes,
    },
  };
}

export function evaluateOsc52Policy(
  parsed: ParsedOsc52,
  opts: {
    readPolicy: Osc52ReadPolicy;
    writePolicy: Osc52WritePolicy;
    windowFocused: boolean;
  }
): { decision: 'allow' | 'ask' | 'deny'; reason: string } {
  if (parsed.operation === 'read') {
    if (opts.readPolicy === 'ask') {
      return { decision: 'ask', reason: 'osc52-read-requires-confirmation' };
    }
    return { decision: 'deny', reason: 'osc52-read-denied' };
  }

  if (opts.writePolicy === 'deny') {
    return { decision: 'deny', reason: 'osc52-write-disabled' };
  }
  if (!opts.windowFocused) {
    return { decision: 'deny', reason: 'osc52-write-requires-focus' };
  }
  return { decision: 'allow', reason: 'osc52-write-allowed' };
}

/**
 * Blocks dangerous XTWINOPS (`CSI 20/21/22/23 t`) title/icon readback & stack queries
 * that enable CWE-150 echo/exfiltration loops when combined with untrusted titles.
 */
export function isBlockedXtwinopsParam(ps: number): boolean {
  return ps === 20 || ps === 21 || ps === 22 || ps === 23;
}

const BLOCKED_XTWINOPS_RE = /\x1b\[(?:20|21|22|23)(?:;\d*)*t/;
const BLOCKED_DECRQSS_RE = /\x1bP\$q/;

export function isBlockedVtQuerySequence(seq: string): boolean {
  return BLOCKED_XTWINOPS_RE.test(seq) || BLOCKED_DECRQSS_RE.test(seq);
}

/**
 * Bounded parser hook for Kitty Graphics Protocol (`APC G <controls>;<payload> ST`).
 * Enforces strict pixel & payload memory limits; NEVER auto-writes responses to stdin.
 */
export interface KittyGraphicsCommand {
  action: string;
  format: number;
  transmission: string;
  imageId: number | null;
  width: number;
  height: number;
  moreChunks: boolean;
  payloadBytes: number;
  filePath?: string;
  rejectedReason?: string;
}

export function parseKittyGraphicsApc(
  rawApcBody: string,
  limits?: { maxPayloadBytes?: number; maxPixels?: number }
): KittyGraphicsCommand | null {
  if (!rawApcBody || !rawApcBody.startsWith('G')) return null;

  const maxPayloadBytes = limits?.maxPayloadBytes ?? 8 * 1024 * 1024;
  const maxPixels = limits?.maxPixels ?? 4_194_304;

  const body = rawApcBody.slice(1);
  const semiIdx = body.indexOf(';');
  const controlStr = semiIdx >= 0 ? body.slice(0, semiIdx) : body;
  const payloadStr = semiIdx >= 0 ? body.slice(semiIdx + 1) : '';

  const controls: Record<string, string> = {};
  if (controlStr) {
    for (const pair of controlStr.split(',')) {
      const eq = pair.indexOf('=');
      if (eq > 0) {
        controls[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
      }
    }
  }

  const width = Math.max(0, Number.parseInt(controls.s ?? '0', 10) || 0);
  const height = Math.max(0, Number.parseInt(controls.v ?? '0', 10) || 0);
  const format = Number.parseInt(controls.f ?? '32', 10) || 32;
  const imageId = controls.i !== undefined ? Number.parseInt(controls.i, 10) || null : null;
  const payloadBytes = Math.floor((payloadStr.replace(/\s+/g, '').length * 3) / 4);

  const transmission = controls.t ?? 'd';
  let filePath: string | undefined;
  let rejectedReason: string | undefined;
  if (payloadBytes > maxPayloadBytes) {
    rejectedReason = `Kitty graphics payload exceeds ${maxPayloadBytes} byte cap`;
  } else if (width > 0 && height > 0 && width * height > maxPixels) {
    rejectedReason = `Kitty graphics dimensions (${width}x${height}) exceed ${maxPixels} pixel cap`;
  } else if (transmission === 'f' || transmission === 't' || transmission === 's') {
    rejectedReason =
      'Kitty graphics file/shared-memory transfer (t=f/t=t/t=s) is strictly disabled for security.';
    if (payloadStr) {
      const decodedPath = decodeBase64ToUtf8(payloadStr, 1024);
      if (decodedPath.ok) {
        // Inert diagnostic string only — NEVER opened or read from disk.
        filePath = decodedPath.text;
      }
    }
  }

  return {
    action: controls.a ?? 't',
    format,
    transmission,
    imageId,
    width,
    height,
    moreChunks: controls.m === '1',
    payloadBytes,
    ...(filePath !== undefined ? { filePath } : {}),
    ...(rejectedReason ? { rejectedReason } : {}),
  };
}

/**
 * Strips ESC, C0 (0x00-0x1F, 0x7F), C1 (0x80-0x9F), and Unicode bidi override chars.
 */
export function stripTerminalControlChars(input: string): string {
  return input
    .replace(/[\x00-\x1f\x7f-\x9f]/g, '')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
}

/**
 * Translates Windows drive paths automatically when dropping into WSL or Git Bash panes.
 */
export function translatePathForShell(rawPath: string, shellKind: ShellKind): string {
  const clean = stripTerminalControlChars(rawPath).trim();
  if (!clean) return '';

  const winDriveMatch = clean.match(/^([A-Za-z]):(?:[\\/](.*))?$/);
  if (winDriveMatch) {
    const drive = winDriveMatch[1].toLowerCase();
    const rest = (winDriveMatch[2] ?? '').replace(/\\/g, '/');
    if (shellKind === 'wsl') {
      return rest ? `/mnt/${drive}/${rest}` : `/mnt/${drive}`;
    }
    if (shellKind === 'git-bash') {
      return rest ? `/${drive}/${rest}` : `/${drive}`;
    }
  }

  return clean;
}

/**
 * Quotes a sanitized file path safely for the target shell without allowing command injection.
 */
export function quotePathForShell(filePath: string, shellKind: ShellKind): string {
  const clean = stripTerminalControlChars(filePath);
  if (!clean) return '';

  if (shellKind === 'pwsh' || shellKind === 'powershell') {
    if (/[\s&|;<>()$'"`#{}[\],]/.test(clean)) {
      return `'${clean.replace(/'/g, "''")}'`;
    }
    return clean;
  }

  if (shellKind === 'cmd') {
    const noQuotes = clean.replace(/"/g, '');
    if (/[\s&|<>^%();]/.test(noQuotes)) {
      return `"${noQuotes}"`;
    }
    return noQuotes;
  }

  // POSIX shells: wsl, git-bash, bash, zsh, fish, sh, custom
  if (/[\s&|;<>()$`"'\\*?{}[\]!#~]/.test(clean)) {
    return `'${clean.replace(/'/g, "'\\''")}'`;
  }
  return clean;
}

export function formatDroppedPathsForShell(rawPaths: string[], shellKind: ShellKind): string {
  return rawPaths
    .map((p) => translatePathForShell(p, shellKind))
    .map((p) => quotePathForShell(p, shellKind))
    .filter(Boolean)
    .join(' ');
}

/**
 * Sanitizes clipboard text before inserting into a Bracketed Paste terminal stream.
 * Strips spoofed paste start/end markers (`ESC [ 200~`, `ESC [ 201~`, C1 CSI equivalents)
 * and unsafe C0/C1 control characters while preserving tabs (`\t`) and newlines (`\r`, `\n`).
 */
export function sanitizeBracketedPasteText(rawText: string): {
  sanitized: string;
  strippedMarkers: number;
  strippedControls: number;
  hadSpoofedPasteEnd: boolean;
} {
  let strippedMarkers = 0;
  let hadSpoofedPasteEnd = false;

  const withoutMarkers = rawText.replace(/(?:\x1b\[|\x9b)(200|201)~/g, (_match, code: string) => {
    strippedMarkers += 1;
    if (code === '201') hadSpoofedPasteEnd = true;
    return '';
  });

  let strippedControls = 0;
  const sanitized = withoutMarkers.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, () => {
    strippedControls += 1;
    return '';
  });

  return {
    sanitized,
    strippedMarkers,
    strippedControls,
    hadSpoofedPasteEnd,
  };
}

/**
 * Lightweight fuzzy subsequence scorer for Global Settings Search and Command Palette.
 * Returns `-1` when no match exists, or a positive score rewarding prefix, word-boundary,
 * and consecutive character matches.
 */
export function fuzzyMatchScore(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();

  const exactIdx = t.indexOf(q);
  if (exactIdx === 0) return 1000 + q.length * 10 - t.length * 0.01;
  if (exactIdx > 0) {
    const isBoundary = /[\s\-_./:(]/.test(t[exactIdx - 1]);
    return (isBoundary ? 800 : 500) + q.length * 10 - exactIdx * 0.5 - t.length * 0.01;
  }

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      consecutive += 1;
      const isBoundary = ti === 0 || /[\s\-_./:(]/.test(t[ti - 1]);
      score += 10 + consecutive * 6 + (isBoundary ? 12 : 0);
      qi += 1;
    } else {
      consecutive = 0;
    }
  }

  return qi === q.length ? score - t.length * 0.01 : -1;
}
