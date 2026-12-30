/**
 * Kitty Graphics Protocol — Pure Browser & Node Implementation (Zero `node:*` imports).
 *
 * Security invariants:
 * - Direct transmission (`t=d` or omitted) ONLY.
 * - Unconditionally rejects `t=f` (file path), `t=t` (temp file path), `t=s` (shared memory),
 *   and any non-direct transmission mode — NEVER accesses the filesystem or shared memory.
 * - Strict bounds on base64 chunk length, encoded image size, zlib (`o=z`) decompressed bytes
 *   (anti zip-bomb streaming cancellation), PNG IHDR dimensions, pixel count, per-tab memory
 *   (64 MB default), app-wide memory (192 MB default with LRU eviction), chunk count, and
 *   command rate (120 cmd/s sliding window).
 * - Guaranteed `ImageBitmap.close()` and `URL.revokeObjectURL()` on delete, LRU eviction,
 *   hidden-tab `suspend()`, `clear()`, and `dispose()`.
 */

export interface KittyGraphicsLimits {
  maxBase64ChunkChars: number;
  maxEncodedPayloadBytes: number;
  maxDecompressedBytes: number;
  maxWidth: number;
  maxHeight: number;
  maxPixels: number;
  maxTabMemoryBytes: number;
  maxAppMemoryBytes: number;
  maxCommandsPerSecond: number;
  maxChunksPerImage: number;
}

export const DEFAULT_KITTY_GRAPHICS_LIMITS: KittyGraphicsLimits = {
  maxBase64ChunkChars: 2 * 1024 * 1024,
  maxEncodedPayloadBytes: 16 * 1024 * 1024,
  maxDecompressedBytes: 32 * 1024 * 1024,
  maxWidth: 4096,
  maxHeight: 4096,
  maxPixels: 16_777_216,
  maxTabMemoryBytes: 64 * 1024 * 1024,
  maxAppMemoryBytes: 192 * 1024 * 1024,
  maxCommandsPerSecond: 120,
  maxChunksPerImage: 4096,
};

export interface KittyBitmapLike {
  readonly width: number;
  readonly height: number;
  close(): void;
}

export interface KittyBitmapFactory {
  createBitmapFromPng(bytes: Uint8Array, width: number, height: number): Promise<KittyBitmapLike>;
  createBitmapFromRgba(rgba: Uint8ClampedArray, width: number, height: number): Promise<KittyBitmapLike>;
  revokeObjectUrl?(url: string): void;
}

export type KittyStreamSegment =
  | { kind: 'text'; data: Uint8Array | string }
  | { kind: 'kitty'; body: string };

const MAX_EXTRACTOR_CARRY_BYTES = 2 * 1024 * 1024;
const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

function hasApcIntroducer(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.byteLength; i++) {
    const b = bytes[i];
    if (b === 0x1b || b === 0x9f) return true;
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

/**
 * Streaming extractor that separates Kitty Graphics APC sequences (`ESC _ G ... ESC \`
 * or C1 `0x9F G ... 0x9C`) from regular terminal text without disturbing other escapes.
 *
 * Zero-copy fast path for ordinary text chunks (no 0x1b / 0x9f bytes).
 */
export class KittyApcStreamExtractor {
  private carry = '';
  private utf8Tail: Uint8Array = new Uint8Array(0);
  private droppingRunaway = false;
  public droppedRunawayCount = 0;

  public reset(): void {
    this.carry = '';
    this.utf8Tail = new Uint8Array(0);
    this.droppingRunaway = false;
  }

  public feed(input: Uint8Array | string): KittyStreamSegment[] {
    if (typeof input === 'string') {
      if (input.length === 0) return [];
      if (
        this.carry.length === 0 &&
        this.utf8Tail.byteLength === 0 &&
        !this.droppingRunaway &&
        input.indexOf('\x1b') < 0 &&
        input.indexOf('\x9f') < 0
      ) {
        return [{ kind: 'text', data: input }];
      }
      const segments = this.feedString(input);
      return segments;
    }

    if (input.byteLength === 0) return [];
    if (
      this.carry.length === 0 &&
      this.utf8Tail.byteLength === 0 &&
      !this.droppingRunaway &&
      !hasApcIntroducer(input) &&
      findIncompleteUtf8TailLen(input) === 0
    ) {
      return [{ kind: 'text', data: input }];
    }

    let combined = input;
    if (this.utf8Tail.byteLength > 0) {
      combined = new Uint8Array(this.utf8Tail.byteLength + input.byteLength);
      combined.set(this.utf8Tail, 0);
      combined.set(input, this.utf8Tail.byteLength);
      this.utf8Tail = new Uint8Array(0);
    }

    const cut = findIncompleteUtf8TailLen(combined);
    let ready = combined;
    if (cut > 0) {
      this.utf8Tail = combined.subarray(combined.byteLength - cut).slice();
      ready = combined.subarray(0, combined.byteLength - cut);
    }

    const text = textDecoder.decode(ready);
    const segments = this.feedString(text);
    // Preserve binary slice semantics when no Kitty sequence was extracted in string path
    if (segments.length === 1 && segments[0].kind === 'text' && typeof segments[0].data === 'string') {
      return [{ kind: 'text', data: textEncoder.encode(segments[0].data) }];
    }
    return segments;
  }

  public flush(): KittyStreamSegment[] {
    const out: KittyStreamSegment[] = [];
    if (this.utf8Tail.byteLength > 0) {
      out.push({ kind: 'text', data: textDecoder.decode(this.utf8Tail) });
      this.utf8Tail = new Uint8Array(0);
    }
    if (this.droppingRunaway) {
      this.droppingRunaway = false;
      this.carry = '';
    } else if (this.carry.length > 0) {
      // If incomplete Kitty APC remained at EOF, drop it instead of leaking raw payload
      if (!this.carry.startsWith('\x1b_G') && !this.carry.startsWith('\x9fG')) {
        out.push({ kind: 'text', data: this.carry });
      }
      this.carry = '';
    }
    return out;
  }

  private feedString(chunk: string): KittyStreamSegment[] {
    const s = this.carry + chunk;
    this.carry = '';
    if (!s) return [];

    const segments: KittyStreamSegment[] = [];
    let textStart = 0;
    let i = 0;
    const len = s.length;

    const pushText = (end: number) => {
      if (end > textStart) {
        segments.push({ kind: 'text', data: s.slice(textStart, end) });
      }
    };

    if (this.droppingRunaway) {
      while (i < len) {
        const c = s.charCodeAt(i);
        if (c === 0x9c) {
          this.droppingRunaway = false;
          i += 1;
          textStart = i;
          break;
        }
        if (c === 0x1b) {
          if (i + 1 >= len) {
            this.carry = '\x1b';
            return segments;
          }
          if (s.charCodeAt(i + 1) === 0x5c) {
            this.droppingRunaway = false;
            i += 2;
            textStart = i;
            break;
          }
        }
        i += 1;
      }
      if (this.droppingRunaway) {
        return segments;
      }
    }

    while (i < len) {
      const ch = s.charCodeAt(i);
      if (ch !== 0x1b && ch !== 0x9f) {
        i += 1;
        continue;
      }

      if (ch === 0x1b) {
        if (i + 1 >= len) {
          pushText(i);
          this.carry = '\x1b';
          return segments;
        }
        if (s.charCodeAt(i + 1) !== 0x5f /* '_' */) {
          i += 1;
          continue;
        }
      }

      // We have ESC _ or C1 0x9F (APC)
      const bodyStart = ch === 0x1b ? i + 2 : i + 1;
      if (bodyStart >= len) {
        pushText(i);
        this.carry = s.slice(i);
        return segments;
      }

      if (s.charCodeAt(bodyStart) !== 0x47 /* 'G' */) {
        // Non-Kitty APC — pass through as text
        i = bodyStart;
        continue;
      }

      // Scan for ST (`ESC \` or C1 `0x9C`)
      let j = bodyStart + 1;
      let termEnd = -1;
      while (j < len) {
        const c = s.charCodeAt(j);
        if (c === 0x9c) {
          termEnd = j + 1;
          break;
        }
        if (c === 0x1b) {
          if (j + 1 >= len) {
            termEnd = -2;
            break;
          }
          if (s.charCodeAt(j + 1) === 0x5c) {
            termEnd = j + 2;
            break;
          }
        }
        j += 1;
      }

      if (termEnd < 0) {
        pushText(i);
        if (len - i <= MAX_EXTRACTOR_CARRY_BYTES) {
          this.carry = s.slice(i);
          return segments;
        }
        this.droppedRunawayCount += 1;
        this.droppingRunaway = true;
        if (termEnd === -2) this.carry = '\x1b';
        return segments;
      }

      pushText(i);
      const bodyEnd =
        s.charCodeAt(termEnd - 1) === 0x5c &&
        termEnd - 2 >= bodyStart &&
        s.charCodeAt(termEnd - 2) === 0x1b
          ? termEnd - 2
          : termEnd - 1;
      segments.push({ kind: 'kitty', body: s.slice(bodyStart, bodyEnd) });
      i = termEnd;
      textStart = i;
    }

    pushText(len);
    return segments;
  }
}

export class KittyLimitError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'KittyLimitError';
  }
}

export interface KittyProtocolFrame {
  action: 't' | 'T' | 'p' | 'd' | 'q' | string;
  transmission: string;
  format: number;
  compression: string | null;
  moreChunks: boolean;
  imageId: number | null;
  imageNumber: number | null;
  placementId: number | null;
  width: number;
  height: number;
  srcX: number;
  srcY: number;
  srcWidth: number;
  srcHeight: number;
  offsetX: number;
  offsetY: number;
  cols: number;
  rows: number;
  zIndex: number;
  cursorPolicy: number;
  deleteTarget: string;
  quiet: 0 | 1 | 2;
  payload: string;
  rawControls: Record<string, string>;
}

const CLEAN_BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function parseNonNegInt(val: string | undefined, fallback = 0): number {
  if (val === undefined || val === '') return fallback;
  if (!/^\d+$/.test(val)) return fallback;
  const n = Number.parseInt(val, 10);
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
}

function parseSignedInt(val: string | undefined, fallback = 0): number {
  if (val === undefined || val === '') return fallback;
  if (!/^-?\d+$/.test(val)) return fallback;
  const n = Number.parseInt(val, 10);
  return Number.isSafeInteger(n) ? n : fallback;
}

export function parseKittyProtocolFrame(rawApcBody: string): KittyProtocolFrame | null {
  if (!rawApcBody || !rawApcBody.startsWith('G')) return null;

  const rest = rawApcBody.slice(1);
  const semiIdx = rest.indexOf(';');
  const controlStr = semiIdx >= 0 ? rest.slice(0, semiIdx) : rest;
  const payload = semiIdx >= 0 ? rest.slice(semiIdx + 1) : '';

  const controls: Record<string, string> = {};
  if (controlStr) {
    for (const pair of controlStr.split(',')) {
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const key = pair.slice(0, eq).trim();
        const val = pair.slice(eq + 1).trim();
        if (key) controls[key] = val;
      }
    }
  }

  const qRaw = parseNonNegInt(controls.q, 0);
  const quiet: 0 | 1 | 2 = qRaw === 1 ? 1 : qRaw === 2 ? 2 : 0;

  return {
    action: controls.a ?? 't',
    transmission: controls.t ?? 'd',
    format: parseNonNegInt(controls.f, 32),
    compression: controls.o ?? null,
    moreChunks: controls.m === '1',
    imageId: controls.i !== undefined ? parseNonNegInt(controls.i, 0) || null : null,
    imageNumber: controls.I !== undefined ? parseNonNegInt(controls.I, 0) || null : null,
    placementId: controls.p !== undefined ? parseNonNegInt(controls.p, 0) || null : null,
    width: parseNonNegInt(controls.s, 0),
    height: parseNonNegInt(controls.v, 0),
    srcX: parseNonNegInt(controls.x, 0),
    srcY: parseNonNegInt(controls.y, 0),
    srcWidth: parseNonNegInt(controls.w, 0),
    srcHeight: parseNonNegInt(controls.h, 0),
    offsetX: parseNonNegInt(controls.X, 0),
    offsetY: parseNonNegInt(controls.Y, 0),
    cols: parseNonNegInt(controls.c, 0),
    rows: parseNonNegInt(controls.r, 0),
    zIndex: parseSignedInt(controls.z, 0),
    cursorPolicy: parseNonNegInt(controls.C, 0),
    deleteTarget: controls.d ?? 'a',
    quiet,
    payload,
    rawControls: controls,
  };
}

export function decodeBase64Bytes(b64: string, maxDecodedBytes: number): Uint8Array {
  const compact = b64.replace(/[\r\n\t ]+/g, '');
  if (!compact) return new Uint8Array(0);
  const maxB64Chars = Math.ceil((maxDecodedBytes * 4) / 3) + 4;
  if (compact.length > maxB64Chars) {
    throw new KittyLimitError(
      'PAYLOAD_TOO_LARGE',
      `Kitty payload exceeds ${maxDecodedBytes} byte limit.`
    );
  }
  if (!CLEAN_BASE64_RE.test(compact)) {
    throw new KittyLimitError('INVALID_BASE64', 'Invalid base64 characters in Kitty payload.');
  }
  let out: Uint8Array;
  if (typeof atob === 'function') {
    const bin = atob(compact);
    out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
  } else if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(compact, 'base64');
    out = new Uint8Array(buf.byteLength);
    out.set(buf);
  } else {
    throw new KittyLimitError('NO_BASE64_DECODER', 'Base64 decoder unavailable.');
  }
  if (out.byteLength > maxDecodedBytes) {
    throw new KittyLimitError(
      'PAYLOAD_TOO_LARGE',
      `Kitty decoded payload exceeds ${maxDecodedBytes} byte limit.`
    );
  }
  return out;
}

/**
 * Streaming RFC 1950 zlib decompressor backed by Web `DecompressionStream('deflate')`.
 * Strictly aborts and cancels the stream as soon as cumulative output exceeds `maxOutputBytes`,
 * defending against zip/zlib bombs without allocating unbounded memory.
 */
export async function inflateZlibBounded(
  compressed: Uint8Array,
  maxOutputBytes: number
): Promise<Uint8Array> {
  if (compressed.byteLength === 0) return new Uint8Array(0);
  if (typeof DecompressionStream !== 'function') {
    throw new KittyLimitError('DECOMPRESSION_UNAVAILABLE', 'DecompressionStream is unavailable.');
  }

  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  const writePromise = (async () => {
    try {
      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      await writer.write(copy);
      await writer.close();
    } catch {
      // Aborted by reader on limit breach or malformed zlib stream
    }
  })();

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (totalBytes + value.byteLength > maxOutputBytes) {
        await reader.cancel().catch(() => {});
        await writer.abort().catch(() => {});
        throw new KittyLimitError(
          'ZLIB_BOMB_BLOCKED',
          `Kitty zlib stream exceeded ${maxOutputBytes} byte decompressed safety limit.`
        );
      }
      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } catch (err) {
    if (err instanceof KittyLimitError) throw err;
    throw new KittyLimitError(
      'ZLIB_INVALID',
      `Invalid zlib stream in Kitty payload: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    try {
      reader.releaseLock();
    } catch {}
    await writePromise;
  }

  const out = new Uint8Array(totalBytes);
  let off = 0;
  for (const ch of chunks) {
    out.set(ch, off);
    off += ch.byteLength;
  }
  return out;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function inspectPngHeader(
  bytes: Uint8Array,
  limits: Pick<KittyGraphicsLimits, 'maxWidth' | 'maxHeight' | 'maxPixels' | 'maxDecompressedBytes'>
): { width: number; height: number } {
  if (bytes.byteLength < 33) {
    throw new KittyLimitError('PNG_INVALID', 'PNG payload too small for header.');
  }
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (bytes[i] !== PNG_SIG[i]) {
      throw new KittyLimitError('PNG_INVALID', 'Invalid PNG signature.');
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdrLen = view.getUint32(8, false);
  const isIhdr =
    bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52;
  if (ihdrLen !== 13 || !isIhdr) {
    throw new KittyLimitError('PNG_INVALID', 'Missing or malformed PNG IHDR chunk.');
  }
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  validateImageDimensions(width, height, limits);
  return { width, height };
}

function validateImageDimensions(
  width: number,
  height: number,
  limits: Pick<KittyGraphicsLimits, 'maxWidth' | 'maxHeight' | 'maxPixels' | 'maxDecompressedBytes'>
): void {
  if (width <= 0 || height <= 0) {
    throw new KittyLimitError('INVALID_DIMENSIONS', `Invalid image dimensions: ${width}x${height}.`);
  }
  if (width > limits.maxWidth || height > limits.maxHeight) {
    throw new KittyLimitError(
      'DIMENSIONS_TOO_LARGE',
      `Image dimensions (${width}x${height}) exceed ${limits.maxWidth}x${limits.maxHeight} cap.`
    );
  }
  const pixels = width * height;
  if (pixels > limits.maxPixels) {
    throw new KittyLimitError(
      'PIXEL_LIMIT_EXCEEDED',
      `Image pixel count (${pixels}) exceeds ${limits.maxPixels} cap.`
    );
  }
  if (pixels * 4 > limits.maxDecompressedBytes) {
    throw new KittyLimitError(
      'MEMORY_LIMIT_EXCEEDED',
      `Decoded RGBA buffer (${pixels * 4} bytes) exceeds ${limits.maxDecompressedBytes} byte cap.`
    );
  }
}

function expandRgbToRgba(rgb: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const pixelCount = width * height;
  const required = pixelCount * 3;
  if (rgb.byteLength < required) {
    throw new KittyLimitError(
      'RGB_TRUNCATED',
      `RGB24 payload too short (${rgb.byteLength} < ${required}).`
    );
  }
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0, j = 0; i < pixelCount; i++, j += 4) {
    const src = i * 3;
    rgba[j] = rgb[src];
    rgba[j + 1] = rgb[src + 1];
    rgba[j + 2] = rgb[src + 2];
    rgba[j + 3] = 255;
  }
  return rgba;
}

export function createBrowserKittyBitmapFactory(): KittyBitmapFactory {
  return {
    async createBitmapFromPng(bytes: Uint8Array): Promise<KittyBitmapLike> {
      const g = globalThis as unknown as {
        createImageBitmap?: (source: unknown) => Promise<KittyBitmapLike>;
      };
      if (typeof g.createImageBitmap !== 'function') {
        throw new KittyLimitError('BITMAP_UNAVAILABLE', 'createImageBitmap is unavailable.');
      }
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: 'image/png' });
      return g.createImageBitmap(blob);
    },
    async createBitmapFromRgba(
      rgba: Uint8ClampedArray,
      width: number,
      height: number
    ): Promise<KittyBitmapLike> {
      const g = globalThis as unknown as {
        ImageData?: new (data: Uint8ClampedArray, w: number, h: number) => unknown;
        createImageBitmap?: (source: unknown) => Promise<KittyBitmapLike>;
      };
      if (typeof g.createImageBitmap !== 'function' || typeof g.ImageData !== 'function') {
        throw new KittyLimitError('BITMAP_UNAVAILABLE', 'ImageData/createImageBitmap unavailable.');
      }
      const copy = new Uint8ClampedArray(rgba.byteLength);
      copy.set(rgba);
      const imageData = new g.ImageData(copy, width, height);
      return g.createImageBitmap(imageData);
    },
    revokeObjectUrl(url: string): void {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    },
  };
}

export interface StoredKittyImage {
  id: number;
  imageNumber: number | null;
  format: 24 | 32 | 100;
  width: number;
  height: number;
  /** Bounded raw bytes kept so hidden tabs can close ImageBitmap and seamlessly re-decode on resume. */
  sourceBytes: Uint8Array;
  objectUrl: string | null;
  bitmap: KittyBitmapLike | null;
  estimatedBytes: number;
  lastUsedAt: number;
}

export interface KittyPlacement {
  key: string;
  imageId: number;
  placementId: number;
  absRow: number;
  col: number;
  cols: number;
  rows: number;
  srcX: number;
  srcY: number;
  srcWidth: number;
  srcHeight: number;
  offsetX: number;
  offsetY: number;
  zIndex: number;
  isAlternateScreen: boolean;
}

export interface KittyCursorContext {
  absRow: number;
  col: number;
  isAlternateScreen: boolean;
}

export interface KittyCommandOutcome {
  ok: boolean;
  action: string;
  changed: boolean;
  response: string | null;
  rejectedReason?: string;
  errorCode?: string;
  rateLimited?: boolean;
}

export interface KittyStoreStats {
  imageCount: number;
  placementCount: number;
  activeBitmapCount: number;
  memoryBytes: number;
  suspended: boolean;
  blockedCount: number;
  evictedCount: number;
  rateLimitedCount: number;
}

interface PendingChunkAssembly {
  header: KittyProtocolFrame;
  chunks: string[];
  totalBase64Chars: number;
  cursor: KittyCursorContext;
}

function formatKittyResponse(
  imageId: number | null,
  quiet: 0 | 1 | 2,
  ok: boolean,
  errorCode?: string
): string | null {
  if (quiet === 2) return null;
  if (ok && quiet === 1) return null;
  const safeId = imageId && imageId > 0 ? `i=${imageId}` : '';
  const body = ok ? 'OK' : (errorCode ?? 'EINVAL:ERROR').replace(/[^A-Za-z0-9_:.-]/g, '_').slice(0, 64);
  return safeId ? `\x1b_G${safeId};${body}\x1b\\` : `\x1b_G;${body}\x1b\\`;
}

/**
 * Shared global memory quota across all open terminal tabs.
 * Enforces `maxAppMemoryBytes` (default 192 MB) via cross-tab LRU eviction.
 */
export class KittyGraphicsGlobalQuota {
  private readonly stores = new Set<KittyGraphicsSessionStore>();

  constructor(private readonly maxAppMemoryBytes: number = DEFAULT_KITTY_GRAPHICS_LIMITS.maxAppMemoryBytes) {}

  public register(store: KittyGraphicsSessionStore): void {
    this.stores.add(store);
  }

  public unregister(store: KittyGraphicsSessionStore): void {
    this.stores.delete(store);
  }

  public getTotalMemoryBytes(): number {
    let total = 0;
    for (const s of this.stores) total += s.getMemoryBytes();
    return total;
  }

  public getMaxAppMemoryBytes(): number {
    return this.maxAppMemoryBytes;
  }

  public evictIfNeeded(incomingBytes: number): number {
    let evicted = 0;
    while (this.getTotalMemoryBytes() + incomingBytes > this.maxAppMemoryBytes) {
      let oldestStore: KittyGraphicsSessionStore | null = null;
      let oldestTs = Infinity;
      for (const s of this.stores) {
        const ts = s.getOldestImageTimestamp();
        if (ts !== null && ts < oldestTs) {
          oldestTs = ts;
          oldestStore = s;
        }
      }
      if (!oldestStore) break;
      if (oldestStore.evictOldestImage()) {
        evicted += 1;
      } else {
        break;
      }
    }
    return evicted;
  }
}

export const defaultKittyGlobalQuota = new KittyGraphicsGlobalQuota();

export class KittyGraphicsSessionStore {
  private readonly limits: KittyGraphicsLimits;
  private readonly bitmapFactory: KittyBitmapFactory;
  private readonly quota: KittyGraphicsGlobalQuota;
  private readonly nowFn: () => number;

  private readonly images = new Map<number, StoredKittyImage>();
  private readonly placements = new Map<string, KittyPlacement>();
  private inFlightChunk: PendingChunkAssembly | null = null;
  private commandTimestamps: number[] = [];
  private opChain: Promise<unknown> = Promise.resolve();
  private nextImageId = 1;
  private memoryBytes = 0;
  private suspended = false;
  private disposed = false;
  private blockedCount = 0;
  private evictedCount = 0;
  private rateLimitedCount = 0;
  private clockSeq = 0;

  constructor(options?: {
    limits?: Partial<KittyGraphicsLimits>;
    bitmapFactory?: KittyBitmapFactory;
    globalQuota?: KittyGraphicsGlobalQuota;
    nowFn?: () => number;
  }) {
    this.limits = { ...DEFAULT_KITTY_GRAPHICS_LIMITS, ...(options?.limits ?? {}) };
    this.bitmapFactory = options?.bitmapFactory ?? createBrowserKittyBitmapFactory();
    this.quota = options?.globalQuota ?? defaultKittyGlobalQuota;
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.quota.register(this);
  }

  private tickLru(): number {
    this.clockSeq += 1;
    return this.nowFn() * 1000 + (this.clockSeq % 1000);
  }

  public getMemoryBytes(): number {
    return this.memoryBytes;
  }

  public getOldestImageTimestamp(): number | null {
    const first = this.images.values().next();
    return first.done ? null : first.value.lastUsedAt;
  }

  public hasPlacements(): boolean {
    return this.placements.size > 0;
  }

  public getPlacements(): KittyPlacement[] {
    return Array.from(this.placements.values());
  }

  public getImage(imageId: number): StoredKittyImage | undefined {
    return this.images.get(imageId);
  }

  public getStats(): KittyStoreStats {
    let activeBitmapCount = 0;
    for (const img of this.images.values()) {
      if (img.bitmap) activeBitmapCount += 1;
    }
    return {
      imageCount: this.images.size,
      placementCount: this.placements.size,
      activeBitmapCount,
      memoryBytes: this.memoryBytes,
      suspended: this.suspended,
      blockedCount: this.blockedCount,
      evictedCount: this.evictedCount,
      rateLimitedCount: this.rateLimitedCount,
    };
  }

  public handleCommand(rawApcBody: string, cursor: KittyCursorContext): Promise<KittyCommandOutcome> {
    if (this.disposed) {
      return Promise.resolve({ ok: false, action: 'none', changed: false, response: null });
    }

    // Synchronous sliding-window rate limit check prevents queue flooding DoS
    const now = this.nowFn();
    const cutoff = now - 1000;
    while (this.commandTimestamps.length > 0 && this.commandTimestamps[0] <= cutoff) {
      this.commandTimestamps.shift();
    }
    if (this.commandTimestamps.length >= this.limits.maxCommandsPerSecond) {
      this.rateLimitedCount += 1;
      this.blockedCount += 1;
      return Promise.resolve({
        ok: false,
        action: 'rate-limit',
        changed: false,
        response: null,
        rateLimited: true,
        errorCode: 'EBUSY:RATE_LIMITED',
        rejectedReason: `Kitty graphics rate limit (${this.limits.maxCommandsPerSecond} cmd/s) exceeded.`,
      });
    }
    this.commandTimestamps.push(now);

    const run = this.opChain.then(() => this.processCommandSerial(rawApcBody, cursor));
    this.opChain = run.catch(() => {});
    return run;
  }

  private async processCommandSerial(
    rawApcBody: string,
    cursor: KittyCursorContext
  ): Promise<KittyCommandOutcome> {
    if (this.disposed) {
      return { ok: false, action: 'none', changed: false, response: null };
    }

    const frame = parseKittyProtocolFrame(rawApcBody);
    if (!frame) {
      return { ok: false, action: 'invalid', changed: false, response: null };
    }

    // Handle active continuation chunk BEFORE inspecting action defaults
    if (this.inFlightChunk) {
      if (frame.transmission !== 'd' && frame.rawControls.t !== undefined) {
        this.inFlightChunk = null;
        this.blockedCount += 1;
        return {
          ok: false,
          action: frame.action,
          changed: false,
          errorCode: 'EBADF:FILE_TRANSFER_BLOCKED',
          rejectedReason: `Kitty graphics transmission t=${frame.transmission} is strictly blocked.`,
          response: formatKittyResponse(frame.imageId, frame.quiet, false, 'EBADF:FILE_TRANSFER_BLOCKED'),
        };
      }
      if (frame.payload.length > this.limits.maxBase64ChunkChars) {
        this.inFlightChunk = null;
        this.blockedCount += 1;
        return {
          ok: false,
          action: this.inFlightChunk ? 'chunk' : frame.action,
          changed: false,
          errorCode: 'EFBIG:CHUNK_TOO_LARGE',
          rejectedReason: 'Kitty chunk exceeds maxBase64ChunkChars limit.',
          response: formatKittyResponse(frame.imageId, frame.quiet, false, 'EFBIG:CHUNK_TOO_LARGE'),
        };
      }
      const assembly = this.inFlightChunk;
      if (assembly.chunks.length >= this.limits.maxChunksPerImage) {
        this.inFlightChunk = null;
        this.blockedCount += 1;
        return {
          ok: false,
          action: assembly.header.action,
          changed: false,
          errorCode: 'EFBIG:TOO_MANY_CHUNKS',
          rejectedReason: `Kitty image exceeded ${this.limits.maxChunksPerImage} chunk limit.`,
          response: formatKittyResponse(
            assembly.header.imageId,
            assembly.header.quiet,
            false,
            'EFBIG:TOO_MANY_CHUNKS'
          ),
        };
      }
      const maxTotalB64 = Math.ceil((this.limits.maxEncodedPayloadBytes * 4) / 3) + 4;
      if (assembly.totalBase64Chars + frame.payload.length > maxTotalB64) {
        this.inFlightChunk = null;
        this.blockedCount += 1;
        return {
          ok: false,
          action: assembly.header.action,
          changed: false,
          errorCode: 'EFBIG:PAYLOAD_TOO_LARGE',
          rejectedReason: `Kitty chunked payload exceeds ${this.limits.maxEncodedPayloadBytes} byte cap.`,
          response: formatKittyResponse(
            assembly.header.imageId,
            assembly.header.quiet,
            false,
            'EFBIG:PAYLOAD_TOO_LARGE'
          ),
        };
      }
      assembly.chunks.push(frame.payload);
      assembly.totalBase64Chars += frame.payload.length;
      if (frame.moreChunks) {
        return { ok: true, action: assembly.header.action, changed: false, response: null };
      }
      this.inFlightChunk = null;
      return this.finalizeTransmission(
        assembly.header,
        assembly.chunks.join(''),
        assembly.cursor
      );
    }

    // Hard security block on file / temp-file / shared-memory transmission modes
    if (frame.transmission !== 'd') {
      this.blockedCount += 1;
      const errCode = 'EBADF:FILE_TRANSFER_BLOCKED';
      return {
        ok: false,
        action: frame.action,
        changed: false,
        errorCode: errCode,
        rejectedReason: `Kitty graphics transmission t=${frame.transmission} is strictly blocked (direct t=d only).`,
        response: formatKittyResponse(frame.imageId, frame.quiet, false, errCode),
      };
    }

    // Handle delete action immediately
    if (frame.action === 'd') {
      const changed = this.handleDelete(frame, cursor);
      return {
        ok: true,
        action: 'd',
        changed,
        response: formatKittyResponse(frame.imageId, frame.quiet, true),
      };
    }

    // Handle placement of existing image
    if (frame.action === 'p') {
      return this.handlePlace(frame, cursor);
    }

    // Handle safe query (no side effects, no disk reads)
    if (frame.action === 'q') {
      if (frame.width > 0 && frame.height > 0) {
        try {
          validateImageDimensions(frame.width, frame.height, this.limits);
        } catch (err) {
          const code = err instanceof KittyLimitError ? err.code : 'EINVAL';
          return {
            ok: false,
            action: 'q',
            changed: false,
            errorCode: code,
            rejectedReason: err instanceof Error ? err.message : String(err),
            response: formatKittyResponse(frame.imageId, frame.quiet, false, code),
          };
        }
      }
      return {
        ok: true,
        action: 'q',
        changed: false,
        response: formatKittyResponse(frame.imageId, frame.quiet, true),
      };
    }

    // Transmit (`a=t`) or Transmit+Display (`a=T`)
    if (frame.action === 't' || frame.action === 'T') {
      if (frame.payload.length > this.limits.maxBase64ChunkChars) {
        this.blockedCount += 1;
        return {
          ok: false,
          action: frame.action,
          changed: false,
          errorCode: 'EFBIG:CHUNK_TOO_LARGE',
          rejectedReason: 'Kitty chunk exceeds maxBase64ChunkChars limit.',
          response: formatKittyResponse(frame.imageId, frame.quiet, false, 'EFBIG:CHUNK_TOO_LARGE'),
        };
      }
      if (frame.moreChunks) {
        this.inFlightChunk = {
          header: frame,
          chunks: [frame.payload],
          totalBase64Chars: frame.payload.length,
          cursor,
        };
        return { ok: true, action: frame.action, changed: false, response: null };
      }
      return this.finalizeTransmission(frame, frame.payload, cursor);
    }

    return {
      ok: false,
      action: frame.action,
      changed: false,
      errorCode: 'ENOSYS:UNSUPPORTED_ACTION',
      rejectedReason: `Unsupported Kitty graphics action a=${frame.action}.`,
      response: formatKittyResponse(frame.imageId, frame.quiet, false, 'ENOSYS:UNSUPPORTED_ACTION'),
    };
  }

  private async finalizeTransmission(
    frame: KittyProtocolFrame,
    combinedBase64: string,
    cursor: KittyCursorContext
  ): Promise<KittyCommandOutcome> {
    try {
      if (frame.format !== 24 && frame.format !== 32 && frame.format !== 100) {
        throw new KittyLimitError(
          'UNSUPPORTED_FORMAT',
          `Unsupported Kitty image format f=${frame.format} (expected 24, 32, or 100).`
        );
      }
      if (frame.compression !== null && frame.compression !== 'z') {
        throw new KittyLimitError(
          'UNSUPPORTED_COMPRESSION',
          `Unsupported Kitty compression o=${frame.compression}.`
        );
      }

      if (frame.width > 0 && frame.height > 0) {
        validateImageDimensions(frame.width, frame.height, this.limits);
      }

      const decoded = decodeBase64Bytes(combinedBase64, this.limits.maxEncodedPayloadBytes);
      const rawBytes =
        frame.compression === 'z'
          ? await inflateZlibBounded(decoded, this.limits.maxDecompressedBytes)
          : decoded;

      let width = frame.width;
      let height = frame.height;
      let sourceBytes: Uint8Array;
      let bitmap: KittyBitmapLike | null = null;

      if (frame.format === 100) {
        const pngMeta = inspectPngHeader(rawBytes, this.limits);
        width = pngMeta.width;
        height = pngMeta.height;
        sourceBytes = rawBytes;
        if (!this.suspended) {
          bitmap = await this.bitmapFactory.createBitmapFromPng(sourceBytes, width, height);
        }
      } else {
        validateImageDimensions(width, height, this.limits);
        if (frame.format === 24) {
          const rgba = expandRgbToRgba(rawBytes, width, height);
          sourceBytes = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
          if (!this.suspended) {
            bitmap = await this.bitmapFactory.createBitmapFromRgba(rgba, width, height);
          }
        } else {
          const required = width * height * 4;
          if (rawBytes.byteLength < required) {
            throw new KittyLimitError(
              'RGBA_TRUNCATED',
              `RGBA32 payload too short (${rawBytes.byteLength} < ${required}).`
            );
          }
          const exact = rawBytes.byteLength === required ? rawBytes : rawBytes.subarray(0, required);
          sourceBytes = exact;
          if (!this.suspended) {
            const clamped = new Uint8ClampedArray(exact.buffer, exact.byteOffset, exact.byteLength);
            bitmap = await this.bitmapFactory.createBitmapFromRgba(clamped, width, height);
          }
        }
      }

      const imageId = frame.imageId ?? this.nextImageId++;
      if (imageId >= this.nextImageId) this.nextImageId = imageId + 1;

      const estimatedBytes = sourceBytes.byteLength + width * height * 4;
      if (estimatedBytes > this.limits.maxTabMemoryBytes) {
        bitmap?.close();
        throw new KittyLimitError(
          'IMAGE_EXCEEDS_TAB_CAP',
          `Image (${estimatedBytes} bytes) exceeds per-tab limit (${this.limits.maxTabMemoryBytes} bytes).`
        );
      }

      // Evict previous image with same ID if replacing
      if (this.images.has(imageId)) {
        this.removeImage(imageId, true);
      }

      // Enforce per-tab LRU limit
      while (this.memoryBytes + estimatedBytes > this.limits.maxTabMemoryBytes) {
        if (!this.evictOldestImage()) break;
      }
      // Enforce app-wide LRU limit across all tabs
      this.quota.evictIfNeeded(estimatedBytes);

      const stored: StoredKittyImage = {
        id: imageId,
        imageNumber: frame.imageNumber,
        format: frame.format === 100 ? 100 : 32,
        width,
        height,
        sourceBytes,
        objectUrl: null,
        bitmap,
        estimatedBytes,
        lastUsedAt: this.tickLru(),
      };
      this.images.set(imageId, stored);
      this.memoryBytes += estimatedBytes;

      let changed = false;
      if (frame.action === 'T') {
        this.upsertPlacement(imageId, frame, cursor);
        changed = true;
      }

      return {
        ok: true,
        action: frame.action,
        changed,
        response: formatKittyResponse(imageId, frame.quiet, true),
      };
    } catch (err) {
      this.blockedCount += 1;
      const code = err instanceof KittyLimitError ? err.code : 'EINVAL:DECODE_FAILED';
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        action: frame.action,
        changed: false,
        errorCode: code,
        rejectedReason: msg,
        response: formatKittyResponse(frame.imageId, frame.quiet, false, code),
      };
    }
  }

  private upsertPlacement(imageId: number, frame: KittyProtocolFrame, cursor: KittyCursorContext): void {
    const placementId = frame.placementId ?? 1;
    const key = `${imageId}:${placementId}`;
    this.placements.set(key, {
      key,
      imageId,
      placementId,
      absRow: cursor.absRow,
      col: cursor.col,
      cols: frame.cols,
      rows: frame.rows,
      srcX: frame.srcX,
      srcY: frame.srcY,
      srcWidth: frame.srcWidth,
      srcHeight: frame.srcHeight,
      offsetX: frame.offsetX,
      offsetY: frame.offsetY,
      zIndex: frame.zIndex,
      isAlternateScreen: cursor.isAlternateScreen,
    });
  }

  private touchImage(imageId: number): void {
    const img = this.images.get(imageId);
    if (!img) return;
    this.images.delete(imageId);
    img.lastUsedAt = this.tickLru();
    this.images.set(imageId, img);
  }

  private handlePlace(frame: KittyProtocolFrame, cursor: KittyCursorContext): KittyCommandOutcome {
    if (!frame.imageId || !this.images.has(frame.imageId)) {
      return {
        ok: false,
        action: 'p',
        changed: false,
        errorCode: 'ENOENT:IMAGE_NOT_FOUND',
        rejectedReason: `Kitty image id=${frame.imageId ?? 0} not found.`,
        response: formatKittyResponse(frame.imageId, frame.quiet, false, 'ENOENT:IMAGE_NOT_FOUND'),
      };
    }
    this.touchImage(frame.imageId);
    this.upsertPlacement(frame.imageId, frame, cursor);
    return {
      ok: true,
      action: 'p',
      changed: true,
      response: formatKittyResponse(frame.imageId, frame.quiet, true),
    };
  }

  private handleDelete(frame: KittyProtocolFrame, cursor: KittyCursorContext): boolean {
    const target = frame.deleteTarget || 'a';
    const freeData = target === target.toUpperCase();
    const kind = target.toLowerCase();
    let changed = false;

    if (kind === 'a') {
      if (this.placements.size > 0 || (freeData && this.images.size > 0)) {
        changed = this.placements.size > 0;
        this.placements.clear();
        if (freeData) {
          this.releaseAllImages();
          changed = true;
        }
      }
      return changed;
    }

    if (kind === 'i') {
      if (!frame.imageId) return false;
      for (const [k, p] of this.placements.entries()) {
        if (p.imageId === frame.imageId && (!frame.placementId || p.placementId === frame.placementId)) {
          this.placements.delete(k);
          changed = true;
        }
      }
      if (freeData && this.images.has(frame.imageId)) {
        this.removeImage(frame.imageId, false);
        changed = true;
      }
      return changed;
    }

    if (kind === 'c') {
      for (const [k, p] of this.placements.entries()) {
        if (
          p.isAlternateScreen === cursor.isAlternateScreen &&
          p.absRow === cursor.absRow &&
          p.col === cursor.col
        ) {
          this.placements.delete(k);
          changed = true;
          if (freeData && !this.hasAnyPlacementFor(p.imageId)) {
            this.removeImage(p.imageId, false);
          }
        }
      }
      return changed;
    }

    if (kind === 'z') {
      for (const [k, p] of this.placements.entries()) {
        if (p.zIndex === frame.zIndex) {
          this.placements.delete(k);
          changed = true;
          if (freeData && !this.hasAnyPlacementFor(p.imageId)) {
            this.removeImage(p.imageId, false);
          }
        }
      }
      return changed;
    }

    if (kind === 'x') {
      for (const [k, p] of this.placements.entries()) {
        if (p.col === frame.srcX) {
          this.placements.delete(k);
          changed = true;
        }
      }
      return changed;
    }

    if (kind === 'y') {
      for (const [k, p] of this.placements.entries()) {
        if (p.absRow === cursor.absRow) {
          this.placements.delete(k);
          changed = true;
        }
      }
      return changed;
    }

    if (kind === 'p') {
      for (const [k, p] of this.placements.entries()) {
        if (
          (!frame.imageId || p.imageId === frame.imageId) &&
          (!frame.placementId || p.placementId === frame.placementId)
        ) {
          this.placements.delete(k);
          changed = true;
          if (freeData && !this.hasAnyPlacementFor(p.imageId)) {
            this.removeImage(p.imageId, false);
          }
        }
      }
      return changed;
    }

    return changed;
  }

  private hasAnyPlacementFor(imageId: number): boolean {
    for (const p of this.placements.values()) {
      if (p.imageId === imageId) return true;
    }
    return false;
  }

  private releaseImageResources(img: StoredKittyImage): void {
    if (img.bitmap) {
      try {
        img.bitmap.close();
      } catch {}
      img.bitmap = null;
    }
    if (img.objectUrl) {
      try {
        this.bitmapFactory.revokeObjectUrl?.(img.objectUrl);
      } catch {}
      img.objectUrl = null;
    }
  }

  private removeImage(imageId: number, keepPlacements: boolean): void {
    const img = this.images.get(imageId);
    if (!img) return;
    this.releaseImageResources(img);
    this.memoryBytes = Math.max(0, this.memoryBytes - img.estimatedBytes);
    this.images.delete(imageId);
    if (!keepPlacements) {
      for (const [k, p] of this.placements.entries()) {
        if (p.imageId === imageId) this.placements.delete(k);
      }
    }
  }

  private releaseAllImages(): void {
    for (const img of this.images.values()) {
      this.releaseImageResources(img);
    }
    this.images.clear();
    this.memoryBytes = 0;
  }

  public evictOldestImage(): boolean {
    const first = this.images.keys().next();
    if (first.done) return false;
    this.removeImage(first.value, false);
    this.evictedCount += 1;
    return true;
  }

  /**
   * Releases all live GPU-backed `ImageBitmap`s & ObjectURLs while retaining bounded
   * source bytes & placement metadata so the tab restores cleanly when focused again.
   */
  public suspend(): void {
    this.suspended = true;
    for (const img of this.images.values()) {
      this.releaseImageResources(img);
    }
  }

  /**
   * Marks the session active again and lazily re-decodes `ImageBitmap`s for visible placements.
   */
  public async resume(): Promise<void> {
    this.suspended = false;
    const neededIds = new Set<number>();
    for (const p of this.placements.values()) neededIds.add(p.imageId);
    for (const id of neededIds) {
      if (this.suspended || this.disposed) break;
      await this.ensureBitmap(id);
    }
  }

  public async ensureBitmap(imageId: number): Promise<KittyBitmapLike | null> {
    if (this.disposed || this.suspended) return null;
    const img = this.images.get(imageId);
    if (!img) return null;
    if (img.bitmap) return img.bitmap;
    try {
      if (img.format === 100) {
        img.bitmap = await this.bitmapFactory.createBitmapFromPng(
          img.sourceBytes,
          img.width,
          img.height
        );
      } else {
        const clamped = new Uint8ClampedArray(
          img.sourceBytes.buffer,
          img.sourceBytes.byteOffset,
          img.sourceBytes.byteLength
        );
        img.bitmap = await this.bitmapFactory.createBitmapFromRgba(
          clamped,
          img.width,
          img.height
        );
      }
      if (this.disposed || this.suspended) {
        this.releaseImageResources(img);
        return null;
      }
      return img.bitmap;
    } catch {
      return null;
    }
  }

  public clear(): void {
    this.inFlightChunk = null;
    this.placements.clear();
    this.releaseAllImages();
  }

  public dispose(): void {
    this.disposed = true;
    this.inFlightChunk = null;
    this.placements.clear();
    this.releaseAllImages();
    this.quota.unregister(this);
  }
}
