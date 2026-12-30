/**
 * OSC 7501 — Program Status Protocol streaming parser.
 * Zero `node:*` imports — safe in Electron Main, renderer, and unit tests.
 *
 * Follows Mitchell Hashimoto's OSC 7501 specification (Oct 2026):
 *   ESC ] 7501 ; key=value[:key=value...] (BEL | ST)
 *   - Supports BEL (\x07), 7-bit ST (\x1b\\), and 8-bit C1 (\x9d ... \x9c)
 *   - Total sequence limit: 4096 bytes
 *   - Decoded `msg` limit: 2048 bytes; decoded `title` limit: 256 bytes
 *   - Max active hierarchical records per session: 32; max `id` depth: 8 segments
 *   - Zero-copy fast-path when no ESC (0x1B) or C1 OSC (0x9D) introducer is present
 *   - Preserves split UTF-8 multi-byte codepoints (e.g. Vietnamese ớ = E1 BB 9B)
 */

export const MAX_OSC7501_SEQUENCE_BYTES = 4096;
export const MAX_OSC7501_MSG_BYTES = 2048;
export const MAX_OSC7501_TITLE_BYTES = 256;
export const MAX_OSC7501_RECORDS = 32;
export const MAX_OSC7501_ID_DEPTH = 8;
const MAX_OSC7501_PAIRS = 32;

export type Osc7501RawState = 'idle' | 'working' | 'blocked' | 'done' | 'error' | 'clear';
export type Osc7501BlockKind = 'permission' | 'question' | 'auth';
export type AgentCockpitStatus = 'idle' | 'running' | 'waiting_input' | 'done' | 'error';
export type Osc7501TrustMode = 'local-only' | 'allow-remote' | 'off';

export interface Osc7501Record {
  id: string;
  rawState: Exclude<Osc7501RawState, 'clear'>;
  status: AgentCockpitStatus;
  kind?: Osc7501BlockKind;
  progress?: number;
  app?: string;
  title?: string;
  message?: string;
  updatedAt: number;
}

export interface AgentStatusSnapshot {
  status: AgentCockpitStatus;
  source: 'osc7501' | 'heuristic';
  app?: string;
  kind?: Osc7501BlockKind;
  progress?: number;
  title?: string;
  message?: string;
  recordId?: string;
  recordsCount?: number;
  updatedAt: number;
}

export type Osc7501ParseResult =
  | { kind: 'query' }
  | { kind: 'clear'; id?: string }
  | { kind: 'record'; record: Osc7501Record }
  | { kind: 'invalid'; reason: string };

const ALLOWED_STATES = new Set<string>(['idle', 'working', 'blocked', 'done', 'error', 'clear']);
const ALLOWED_BLOCK_KINDS = new Set<string>(['permission', 'question', 'auth']);
const APP_ID_RE = /^[A-Za-z0-9._-]{1,32}$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]{1,32}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

const STATUS_PRIORITY: Record<AgentCockpitStatus, number> = {
  waiting_input: 5,
  error: 4,
  running: 3,
  done: 2,
  idle: 1,
};

const REMOTE_TRANSPORT_CMD_RE = /^\s*(?:ssh|ssh\.exe|mosh|telnet|sftp|sftp\.exe|scp|scp\.exe)(?:\s|$)/i;

export function isRemoteTransportCommand(commandLine?: string): boolean {
  if (!commandLine) return false;
  return REMOTE_TRANSPORT_CMD_RE.test(commandLine);
}

function mapRawStateToCockpitStatus(raw: Exclude<Osc7501RawState, 'clear'>): AgentCockpitStatus {
  switch (raw) {
    case 'working':
      return 'running';
    case 'blocked':
      return 'waiting_input';
    case 'done':
      return 'done';
    case 'error':
      return 'error';
    case 'idle':
    default:
      return 'idle';
  }
}

function stripControlChars(str: string): string {
  // Replace C0, DEL, C1 controls with space or drop cleanly, collapse whitespace
  return str
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeBase64Utf8(b64: string, maxDecodedBytes: number): string | null {
  if (!b64) return '';
  // Reject non-base64 chars and absurdly long encoded inputs before decoding
  const maxEncodedLen = Math.ceil(maxDecodedBytes / 3) * 4 + 4;
  if (b64.length > maxEncodedLen) return null;
  if (!BASE64_RE.test(b64)) return null;
  // Normalize missing padding defensively
  const padded = b64.length % 4 === 0 ? b64 : b64 + '='.repeat(4 - (b64.length % 4));
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    return null;
  }
  if (binary.length > maxDecodedBytes) return null;
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return stripControlChars(textDecoder.decode(out));
}

function isValidHierarchicalId(rawId: string): boolean {
  if (!rawId || rawId.length > 260) return false;
  const parts = rawId.split('/');
  if (parts.length < 1 || parts.length > MAX_OSC7501_ID_DEPTH) return false;
  return parts.every((seg) => SEGMENT_RE.test(seg));
}

export function parseOsc7501Payload(payload: string, now = Date.now()): Osc7501ParseResult {
  if (!payload) return { kind: 'invalid', reason: 'empty-payload' };
  if (payload === '?') return { kind: 'query' };
  if (textEncoder.encode(payload).byteLength > MAX_OSC7501_SEQUENCE_BYTES) {
    return { kind: 'invalid', reason: 'payload-too-large' };
  }

  const pairs = payload.split(':');
  if (pairs.length > MAX_OSC7501_PAIRS) {
    return { kind: 'invalid', reason: 'too-many-fields' };
  }

  let state: Osc7501RawState | null = null;
  let kind: Osc7501BlockKind | undefined;
  let progress: number | undefined;
  let app: string | undefined;
  let title: string | undefined;
  let message: string | undefined;
  let id: string | undefined;

  for (const pair of pairs) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    if (eq <= 0) return { kind: 'invalid', reason: 'malformed-kv' };
    const key = pair.slice(0, eq);
    const val = pair.slice(eq + 1);

    if (key === 'state') {
      if (!ALLOWED_STATES.has(val)) return { kind: 'invalid', reason: 'invalid-state' };
      state = val as Osc7501RawState;
    } else if (key === 'kind') {
      if (!ALLOWED_BLOCK_KINDS.has(val)) return { kind: 'invalid', reason: 'invalid-kind' };
      kind = val as Osc7501BlockKind;
    } else if (key === 'progress') {
      if (!/^\d{1,3}$/.test(val)) return { kind: 'invalid', reason: 'invalid-progress' };
      const num = Number.parseInt(val, 10);
      if (num < 0 || num > 100) return { kind: 'invalid', reason: 'progress-out-of-range' };
      progress = num;
    } else if (key === 'app') {
      if (!APP_ID_RE.test(val)) return { kind: 'invalid', reason: 'invalid-app' };
      app = val;
    } else if (key === 'id') {
      if (!isValidHierarchicalId(val)) return { kind: 'invalid', reason: 'invalid-id' };
      id = val;
    } else if (key === 'title') {
      const decoded = decodeBase64Utf8(val, MAX_OSC7501_TITLE_BYTES);
      if (decoded === null) return { kind: 'invalid', reason: 'invalid-title-b64' };
      if (decoded) title = decoded;
    } else if (key === 'msg') {
      const decoded = decodeBase64Utf8(val, MAX_OSC7501_MSG_BYTES);
      if (decoded === null) return { kind: 'invalid', reason: 'invalid-msg-b64' };
      if (decoded) message = decoded;
    }
    // Unknown extension keys are ignored cleanly per spec
  }

  if (!state) return { kind: 'invalid', reason: 'missing-state' };
  if (state === 'clear') return { kind: 'clear', id };

  const record: Osc7501Record = {
    id: id ?? 'default',
    rawState: state,
    status: mapRawStateToCockpitStatus(state),
    updatedAt: now,
    ...(kind && state === 'blocked' ? { kind } : {}),
    ...(progress !== undefined && (state === 'working' || state === 'blocked') ? { progress } : {}),
    ...(app ? { app } : {}),
    ...(title ? { title } : {}),
    ...(message ? { message } : {}),
  };

  return { kind: 'record', record };
}

function hasOscIntroducer(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.byteLength; i++) {
    const b = bytes[i];
    if (b === 0x1b || b === 0x9d) return true;
  }
  return false;
}

function findIncompleteUtf8TailLen(bytes: Uint8Array): number {
  const len = bytes.byteLength;
  const maxLookback = Math.min(3, len);
  for (let back = 1; back <= maxLookback; back++) {
    const idx = len - back;
    const b = bytes[idx];
    if ((b & 0x80) === 0) return 0;
    if ((b & 0xc0) === 0x80) continue;
    const expectedLen =
      (b & 0xe0) === 0xc0 ? 2 : (b & 0xf0) === 0xe0 ? 3 : (b & 0xf8) === 0xf0 ? 4 : 1;
    return back < expectedLen ? back : 0;
  }
  return 0;
}

function snapshotEquals(a: AgentStatusSnapshot | null, b: AgentStatusSnapshot | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.status === b.status &&
    a.source === b.source &&
    a.app === b.app &&
    a.kind === b.kind &&
    a.progress === b.progress &&
    a.title === b.title &&
    a.message === b.message &&
    a.recordId === b.recordId &&
    a.recordsCount === b.recordsCount
  );
}

/**
 * Stateful streaming parser that extracts and strips OSC 7501 sequences
 * while preserving unrelated VT sequences and split UTF-8 characters.
 */
export class Osc7501StreamParser {
  private carry = '';
  private utf8Tail: Uint8Array = new Uint8Array(0);
  private records = new Map<string, Osc7501Record>();
  private currentSnapshot: AgentStatusSnapshot | null = null;

  public reset(): void {
    this.carry = '';
    this.utf8Tail = new Uint8Array(0);
    this.records.clear();
    this.currentSnapshot = null;
  }

  public getSnapshot(): AgentStatusSnapshot | null {
    return this.currentSnapshot ? { ...this.currentSnapshot } : null;
  }

  public getRecords(): Osc7501Record[] {
    return Array.from(this.records.values()).map((r) => ({ ...r }));
  }

  private recomputeSnapshot(): AgentStatusSnapshot | null {
    if (this.records.size === 0) return null;
    let best: Osc7501Record | null = null;
    for (const rec of this.records.values()) {
      if (!best) {
        best = rec;
        continue;
      }
      const pRec = STATUS_PRIORITY[rec.status];
      const pBest = STATUS_PRIORITY[best.status];
      if (pRec > pBest || (pRec === pBest && rec.updatedAt >= best.updatedAt)) {
        best = rec;
      }
    }
    if (!best) return null;
    return {
      status: best.status,
      source: 'osc7501',
      updatedAt: best.updatedAt,
      recordId: best.id,
      recordsCount: this.records.size,
      ...(best.app ? { app: best.app } : {}),
      ...(best.kind ? { kind: best.kind } : {}),
      ...(best.progress !== undefined ? { progress: best.progress } : {}),
      ...(best.title ? { title: best.title } : {}),
      ...(best.message ? { message: best.message } : {}),
    };
  }

  private applyClear(id?: string): void {
    if (!id) {
      this.records.clear();
      return;
    }
    const prefix = `${id}/`;
    for (const key of Array.from(this.records.keys())) {
      if (key === id || key.startsWith(prefix)) {
        this.records.delete(key);
      }
    }
  }

  private applyRecord(record: Osc7501Record): void {
    if (!this.records.has(record.id) && this.records.size >= MAX_OSC7501_RECORDS) {
      // Evict oldest record to keep memory strictly bounded
      let oldestKey: string | null = null;
      let oldestTs = Infinity;
      for (const [k, v] of this.records.entries()) {
        if (v.updatedAt < oldestTs) {
          oldestTs = v.updatedAt;
          oldestKey = k;
        }
      }
      if (oldestKey !== null) this.records.delete(oldestKey);
    }
    this.records.set(record.id, record);
  }

  /**
   * Per OSC 7501 spec: transient `working` and `blocked` records drop on fresh
   * prompt (OSC 133;A), whereas `done`, `error`, and `idle` persist until cleared.
   */
  public onPromptReset(): { snapshot: AgentStatusSnapshot | null; changed: boolean } {
    let removed = false;
    for (const [k, rec] of Array.from(this.records.entries())) {
      if (rec.rawState === 'working' || rec.rawState === 'blocked') {
        this.records.delete(k);
        removed = true;
      }
    }
    if (!removed) return { snapshot: this.getSnapshot(), changed: false };
    const prev = this.currentSnapshot;
    const next = this.recomputeSnapshot();
    this.currentSnapshot = next;
    return { snapshot: next ? { ...next } : null, changed: !snapshotEquals(prev, next) };
  }

  public onProcessExit(): { snapshot: AgentStatusSnapshot | null; changed: boolean } {
    return this.onPromptReset();
  }

  public feedBytes(
    bytes: Uint8Array,
    opts: { trusted: boolean; isReplay: boolean; now?: number }
  ): {
    cleanedBytes: Uint8Array;
    snapshot: AgentStatusSnapshot | null;
    changed: boolean;
    ignoredUntrustedCount: number;
    droppedMalformedCount: number;
  } {
    if (bytes.byteLength === 0) {
      return {
        cleanedBytes: bytes,
        snapshot: this.getSnapshot(),
        changed: false,
        ignoredUntrustedCount: 0,
        droppedMalformedCount: 0,
      };
    }

    // Zero-copy fast-path when no ESC/C1 OSC byte is present and no carry-over is active
    if (
      this.carry.length === 0 &&
      this.utf8Tail.byteLength === 0 &&
      !hasOscIntroducer(bytes) &&
      findIncompleteUtf8TailLen(bytes) === 0
    ) {
      return {
        cleanedBytes: bytes,
        snapshot: this.getSnapshot(),
        changed: false,
        ignoredUntrustedCount: 0,
        droppedMalformedCount: 0,
      };
    }

    let combined = bytes;
    if (this.utf8Tail.byteLength > 0) {
      combined = new Uint8Array(this.utf8Tail.byteLength + bytes.byteLength);
      combined.set(this.utf8Tail, 0);
      combined.set(bytes, this.utf8Tail.byteLength);
      this.utf8Tail = new Uint8Array(0);
    }

    const cut = findIncompleteUtf8TailLen(combined);
    let ready = combined;
    if (cut > 0) {
      this.utf8Tail = combined.subarray(combined.byteLength - cut).slice();
      ready = combined.subarray(0, combined.byteLength - cut);
    }

    const text = this.carry + textDecoder.decode(ready);
    this.carry = '';

    const prevSnapshot = this.currentSnapshot;
    const now = opts.now ?? Date.now();
    let ignoredUntrustedCount = 0;
    let droppedMalformedCount = 0;
    let saw7501 = false;
    let out = '';

    let i = 0;
    const len = text.length;
    while (i < len) {
      const ch = text.charCodeAt(i);
      const isEsc = ch === 0x1b;
      const isC1Osc = ch === 0x9d;

      if (!isEsc && !isC1Osc) {
        let next = i + 1;
        while (next < len) {
          const c = text.charCodeAt(next);
          if (c === 0x1b || c === 0x9d) break;
          next++;
        }
        out += text.slice(i, next);
        i = next;
        continue;
      }

      if (isEsc && i + 1 >= len) {
        this.carry = text.slice(i);
        break;
      }

      const isOsc = (isEsc && text.charCodeAt(i + 1) === 0x5d /* ']' */) || isC1Osc;
      if (!isOsc) {
        // Non-OSC ESC sequence — preserve untouched
        out += text[i];
        i += 1;
        continue;
      }

      const codeStart = i + (isEsc ? 2 : 1);
      // Wait for at least "7501;" prefix to know whether this OSC is 7501
      const available = len - codeStart;
      if (available < 5 && '7501;'.startsWith(text.slice(codeStart))) {
        this.carry = text.slice(i);
        break;
      }

      if (!text.startsWith('7501;', codeStart)) {
        // Not OSC 7501 — preserve introducer so OscIntegrationParser / xterm receives it
        out += text.slice(i, codeStart);
        i = codeStart;
        continue;
      }

      saw7501 = true;
      const payloadStart = codeStart + 5;
      let j = payloadStart;
      let termEnd = -1;
      let exceeded = false;

      while (j < len) {
        const c = text.charCodeAt(j);
        if (c === 0x07 /* BEL */ || c === 0x9c /* C1 ST */) {
          termEnd = j + 1;
          break;
        }
        if (c === 0x1b) {
          if (j + 1 >= len) {
            termEnd = -2; // Split ST (`\x1b` at end of chunk)
            break;
          }
          if (text.charCodeAt(j + 1) === 0x5c /* '\\' */) {
            termEnd = j + 2;
            break;
          }
        }
        if (j - i > MAX_OSC7501_SEQUENCE_BYTES) {
          exceeded = true;
          break;
        }
        j++;
      }

      if (exceeded) {
        // Drain until terminator or end of chunk without buffering unbounded memory
        droppedMalformedCount += 1;
        let k = j;
        while (k < len) {
          const c = text.charCodeAt(k);
          if (c === 0x07 || c === 0x9c) {
            k += 1;
            break;
          }
          if (c === 0x1b && k + 1 < len && text.charCodeAt(k + 1) === 0x5c) {
            k += 2;
            break;
          }
          k++;
        }
        i = k;
        continue;
      }

      if (termEnd < 0) {
        if (len - i <= MAX_OSC7501_SEQUENCE_BYTES) {
          this.carry = text.slice(i);
          break;
        }
        droppedMalformedCount += 1;
        break;
      }

      const payloadEnd =
        text.charCodeAt(termEnd - 1) === 0x5c &&
        termEnd - 2 >= payloadStart &&
        text.charCodeAt(termEnd - 2) === 0x1b
          ? termEnd - 2
          : termEnd - 1;
      const payload = text.slice(payloadStart, payloadEnd);
      i = termEnd;

      // Always strip OSC 7501 from output stream; only mutate state when live + trusted
      if (opts.isReplay) {
        continue;
      }
      if (!opts.trusted) {
        ignoredUntrustedCount += 1;
        continue;
      }

      const parsed = parseOsc7501Payload(payload, now);
      if (parsed.kind === 'clear') {
        this.applyClear(parsed.id);
      } else if (parsed.kind === 'record') {
        this.applyRecord(parsed.record);
      } else if (parsed.kind === 'invalid') {
        droppedMalformedCount += 1;
      }
    }

    let nextSnapshot = this.currentSnapshot;
    let changed = false;
    if (saw7501 && !opts.isReplay && opts.trusted) {
      nextSnapshot = this.recomputeSnapshot();
      this.currentSnapshot = nextSnapshot;
      changed = !snapshotEquals(prevSnapshot, nextSnapshot);
    }

    const cleanedBytes = out.length > 0 ? textEncoder.encode(out) : new Uint8Array(0);
    return {
      cleanedBytes,
      snapshot: nextSnapshot ? { ...nextSnapshot } : null,
      changed,
      ignoredUntrustedCount,
      droppedMalformedCount,
    };
  }
}
