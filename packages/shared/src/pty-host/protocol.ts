/**
 * TPH1 Binary Framed Protocol Codec (zero `node:*` imports — browser + Node compatible).
 * Matches `native/pty-host/src/protocol.rs` byte-for-byte.
 */
import { z } from 'zod';

export const TPH1_MAGIC = 0x54504831; // "TPH1"
export const TPH1_VERSION = 1;
export const TPH1_HEADER_SIZE = 20;

export const TPH1_FLAG_RESPONSE = 0x0001;
export const TPH1_FLAG_END_STREAM = 0x0002;
export const TPH1_ALLOWED_FLAGS_MASK = TPH1_FLAG_RESPONSE | TPH1_FLAG_END_STREAM;

export const TPH1_MAX_CONTROL_PAYLOAD = 256 * 1024;
export const TPH1_MAX_SPAWN_PAYLOAD = 128 * 1024;
export const TPH1_MAX_DATA_PAYLOAD = 64 * 1024;
export const TPH1_MAX_FRAME_PAYLOAD = 1024 * 1024;

export const TPH1_MSG = {
  HELLO: 0x01,
  SPAWN: 0x02,
  LIST: 0x03,
  ATTACH: 0x04,
  DETACH: 0x05,
  RESIZE: 0x06,
  WRITE: 0x07,
  REPLAY: 0x08,
  ACK: 0x09,
  CLOSE: 0x0a,
  SHUTDOWN: 0x0b,
  PING: 0x0c,
  SET_POLICY: 0x0d,

  HELLO_ACK: 0x81,
  SPAWN_OK: 0x82,
  LIST_OK: 0x83,
  ATTACH_READY: 0x84,
  CLOSE_OK: 0x8a,
  SHUTDOWN_ACK: 0x8b,
  PONG: 0x8c,

  DATA_OUT: 0x90,
  REPLAY_CHUNK: 0x91,
  SESSION_EXIT: 0x92,
  ERROR: 0x9f,
} as const;

const VALID_OPCODES = new Set<number>(Object.values(TPH1_MSG));

export function isValidTph1Opcode(op: number): boolean {
  return VALID_OPCODES.has(op);
}

export function maxPayloadForTph1Opcode(op: number): number {
  if (op === TPH1_MSG.SPAWN) return TPH1_MAX_SPAWN_PAYLOAD;
  if (op === TPH1_MSG.DATA_OUT || op === TPH1_MSG.REPLAY_CHUNK || op === TPH1_MSG.WRITE) {
    return TPH1_MAX_DATA_PAYLOAD + 256;
  }
  return TPH1_MAX_CONTROL_PAYLOAD;
}

/** CRC-32C (Castagnoli, reflected polynomial 0x82F63B78). */
export function tph1Crc32c(header16: Uint8Array, payload: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < header16.byteLength; i++) {
    crc ^= header16[i];
    for (let b = 0; b < 8; b++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0x82f63b78 & mask);
    }
  }
  for (let i = 0; i < payload.byteLength; i++) {
    crc ^= payload[i];
    for (let b = 0; b < 8; b++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0x82f63b78 & mask);
    }
  }
  return (~crc) >>> 0;
}

export interface Tph1Frame {
  msgType: number;
  flags: number;
  requestId: number;
  payload: Uint8Array;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

export function encodeTph1Frame(
  msgType: number,
  payload: Uint8Array = new Uint8Array(0),
  opts?: { flags?: number; requestId?: number }
): Uint8Array {
  if (!isValidTph1Opcode(msgType)) {
    throw new Error(`Invalid TPH1 opcode: 0x${msgType.toString(16)}`);
  }
  const flags = opts?.flags ?? 0;
  if ((flags & ~TPH1_ALLOWED_FLAGS_MASK) !== 0) {
    throw new Error(`Reserved TPH1 flags set: 0x${flags.toString(16)}`);
  }
  const requestId = opts?.requestId ?? 0;
  const maxLen = Math.min(maxPayloadForTph1Opcode(msgType), TPH1_MAX_FRAME_PAYLOAD);
  if (payload.byteLength > maxLen) {
    throw new Error(`TPH1 payload ${payload.byteLength} exceeds max ${maxLen} for 0x${msgType.toString(16)}`);
  }

  const out = new Uint8Array(TPH1_HEADER_SIZE + payload.byteLength);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, TPH1_MAGIC, true);
  view.setUint8(4, TPH1_VERSION);
  view.setUint8(5, msgType);
  view.setUint16(6, flags, true);
  view.setUint32(8, requestId >>> 0, true);
  view.setUint32(12, payload.byteLength >>> 0, true);
  const crc = tph1Crc32c(out.subarray(0, 16), payload);
  view.setUint32(16, crc, true);
  if (payload.byteLength > 0) {
    out.set(payload, TPH1_HEADER_SIZE);
  }
  return out;
}

export function encodeTph1Json(
  msgType: number,
  obj: unknown,
  opts?: { flags?: number; requestId?: number }
): Uint8Array {
  return encodeTph1Frame(msgType, textEncoder.encode(JSON.stringify(obj)), opts);
}

export function encodeTph1Write(sessionId: string, data: Uint8Array | string): Uint8Array {
  const sidBytes = textEncoder.encode(sessionId);
  const raw = typeof data === 'string' ? textEncoder.encode(data) : data;
  if (sidBytes.byteLength === 0 || sidBytes.byteLength > 128) {
    throw new Error('Invalid sessionId length for TPH1 WRITE');
  }
  const payload = new Uint8Array(1 + sidBytes.byteLength + raw.byteLength);
  payload[0] = sidBytes.byteLength;
  payload.set(sidBytes, 1);
  payload.set(raw, 1 + sidBytes.byteLength);
  return encodeTph1Frame(TPH1_MSG.WRITE, payload);
}

export function encodeTph1Ack(sessionId: string, bytes: number): Uint8Array {
  const sidBytes = textEncoder.encode(sessionId);
  const payload = new Uint8Array(1 + sidBytes.byteLength + 4);
  payload[0] = sidBytes.byteLength;
  payload.set(sidBytes, 1);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  view.setUint32(1 + sidBytes.byteLength, Math.max(0, Math.floor(bytes)) >>> 0, true);
  return encodeTph1Frame(TPH1_MSG.ACK, payload);
}

export function encodeTph1Resize(sessionId: string, cols: number, rows: number): Uint8Array {
  const sidBytes = textEncoder.encode(sessionId);
  const payload = new Uint8Array(1 + sidBytes.byteLength + 4);
  payload[0] = sidBytes.byteLength;
  payload.set(sidBytes, 1);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  view.setUint16(1 + sidBytes.byteLength, Math.max(10, Math.min(500, Math.floor(cols))), true);
  view.setUint16(1 + sidBytes.byteLength + 2, Math.max(4, Math.min(200, Math.floor(rows))), true);
  return encodeTph1Frame(TPH1_MSG.RESIZE, payload);
}

export function decodeTph1DataOut(payload: Uint8Array): {
  sessionId: string;
  seq: bigint;
  data: Uint8Array;
} {
  if (payload.byteLength < 10) {
    throw new Error('Truncated DATA_OUT payload');
  }
  const sidLen = payload[0];
  if (sidLen === 0 || sidLen > 128 || payload.byteLength < 1 + sidLen + 8) {
    throw new Error('Invalid DATA_OUT sessionId prefix');
  }
  const sessionId = textDecoder.decode(payload.subarray(1, 1 + sidLen));
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const seq = view.getBigUint64(1 + sidLen, true);
  const data = payload.subarray(1 + sidLen + 8);
  return { sessionId, seq, data };
}

export function decodeTph1ReplayChunk(payload: Uint8Array): {
  sessionId: string;
  seqStart: bigint;
  seqEnd: bigint;
  data: Uint8Array;
} {
  if (payload.byteLength < 18) {
    throw new Error('Truncated REPLAY_CHUNK payload');
  }
  const sidLen = payload[0];
  if (sidLen === 0 || sidLen > 128 || payload.byteLength < 1 + sidLen + 16) {
    throw new Error('Invalid REPLAY_CHUNK sessionId prefix');
  }
  const sessionId = textDecoder.decode(payload.subarray(1, 1 + sidLen));
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const seqStart = view.getBigUint64(1 + sidLen, true);
  const seqEnd = view.getBigUint64(1 + sidLen + 8, true);
  const data = payload.subarray(1 + sidLen + 16);
  return { sessionId, seqStart, seqEnd, data };
}

export class Tph1FrameDecoder {
  private buf: Uint8Array = new Uint8Array(0);
  private bufLen = 0;

  public push(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    if (this.bufLen + chunk.byteLength > this.buf.byteLength) {
      const nextCap = Math.max(this.bufLen + chunk.byteLength, Math.max(4096, this.buf.byteLength * 2));
      const next = new Uint8Array(nextCap);
      if (this.bufLen > 0) {
        next.set(this.buf.subarray(0, this.bufLen), 0);
      }
      this.buf = next;
    }
    this.buf.set(chunk, this.bufLen);
    this.bufLen += chunk.byteLength;
  }

  public nextFrame(): Tph1Frame | null {
    if (this.bufLen < TPH1_HEADER_SIZE) return null;
    const view = new DataView(this.buf.buffer, this.buf.byteOffset, this.bufLen);
    const magic = view.getUint32(0, true);
    if (magic !== TPH1_MAGIC) {
      throw new Error(`TPH1 bad magic: 0x${magic.toString(16)}`);
    }
    const version = view.getUint8(4);
    if (version !== TPH1_VERSION) {
      throw new Error(`TPH1 unsupported version: ${version}`);
    }
    const msgType = view.getUint8(5);
    if (!isValidTph1Opcode(msgType)) {
      throw new Error(`TPH1 unknown opcode: 0x${msgType.toString(16)}`);
    }
    const flags = view.getUint16(6, true);
    if ((flags & ~TPH1_ALLOWED_FLAGS_MASK) !== 0) {
      throw new Error(`TPH1 reserved flags set: 0x${flags.toString(16)}`);
    }
    const requestId = view.getUint32(8, true);
    const payloadLen = view.getUint32(12, true);
    const maxLen = Math.min(maxPayloadForTph1Opcode(msgType), TPH1_MAX_FRAME_PAYLOAD);
    if (payloadLen > maxLen || payloadLen > TPH1_MAX_FRAME_PAYLOAD) {
      throw new Error(`TPH1 payload ${payloadLen} exceeds max ${maxLen} for 0x${msgType.toString(16)}`);
    }
    const total = TPH1_HEADER_SIZE + payloadLen;
    if (this.bufLen < total) return null;

    const expectedCrc = view.getUint32(16, true);
    const header16 = this.buf.subarray(0, 16);
    const payloadView = this.buf.subarray(TPH1_HEADER_SIZE, total);
    const actualCrc = tph1Crc32c(header16, payloadView);
    if (expectedCrc !== actualCrc) {
      throw new Error(
        `TPH1 CRC-32C mismatch: expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`
      );
    }

    const payload = payloadView.slice();
    const remaining = this.bufLen - total;
    if (remaining > 0) {
      this.buf.copyWithin(0, total, this.bufLen);
    }
    this.bufLen = remaining;
    return { msgType, flags, requestId, payload };
  }
}

export function buildPtyHostPipeNameFromHashes(
  sidHash8: string,
  profileHash8: string,
  isElevated: boolean
): string {
  const s = sidHash8.toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 8);
  const p = profileHash8.toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 8);
  const il = isElevated ? 'h' : 'm';
  return `\\\\.\\pipe\\termi-pty-v1-${s}-${p}-${il}`;
}

export const Tph1HelloAckSchema = z.object({
  hostVersion: z.string(),
  hostPid: z.number().int().positive(),
  serverNonce: z.string().min(16),
  serverMac: z.string().regex(/^[0-9a-f]{64}$/i),
  conptyRuntime: z.enum(['bundled-conpty-dll', 'system-conpty', 'unix-pty']),
  conptyBinaryPath: z.string().nullable().optional(),
  conptyFallbackReason: z.string().nullable().optional(),
  breakawaySupported: z.boolean(),
  sessionCount: z.number().int().min(0),
  idleTtlMs: z.number().int().min(1000),
  crashRecoveryTtlMs: z.number().int().min(1000),
});

export const Tph1SessionMetaSchema = z.object({
  sessionId: z.string().min(1).max(128),
  profileId: z.string().max(128),
  shellName: z.string().max(160),
  shellKind: z.string().max(40),
  pid: z.number().int().min(0),
  cwd: z.string().max(2048),
  title: z.string().max(512),
  cols: z.number().int().min(1).max(1000),
  rows: z.number().int().min(1).max(500),
  createdAt: z.number(),
  status: z.enum(['starting', 'running', 'exited', 'error']),
  exitCode: z.number().int().nullable(),
  shellIntegrationActive: z.boolean(),
  sshContext: z.record(z.string(), z.unknown()).optional(),
});

export const Tph1SpawnOkSchema = z.object({
  session: Tph1SessionMetaSchema,
  conptyRuntime: z.enum(['bundled-conpty-dll', 'system-conpty', 'unix-pty']),
  conptyBinaryPath: z.string().nullable().optional(),
  conptyFallbackReason: z.string().nullable().optional(),
});

export const Tph1ListOkSchema = z.object({
  sessions: z.array(Tph1SessionMetaSchema),
});

export const Tph1AttachReadySchema = z.object({
  session: Tph1SessionMetaSchema,
  currentSeq: z.number().min(0),
  replayStartSeq: z.number().min(0),
  replayBytes: z.number().int().min(0),
  replayTruncated: z.boolean(),
  inAltScreen: z.boolean().optional(),
});

export const Tph1SessionExitSchema = z.object({
  sessionId: z.string().min(1).max(128),
  exitCode: z.number().int(),
  exitedAt: z.number().optional(),
});

export const Tph1ErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  fatal: z.boolean().optional(),
});

export const Tph1CloseOkSchema = z.object({
  ok: z.boolean(),
});

export const Tph1ShutdownAckSchema = z.object({
  ok: z.boolean(),
  mode: z.string(),
});
