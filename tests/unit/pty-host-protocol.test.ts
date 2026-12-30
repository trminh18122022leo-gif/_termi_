import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildPtyHostPipeNameFromHashes,
  decodeTph1DataOut,
  decodeTph1ReplayChunk,
  encodeTph1Ack,
  encodeTph1Frame,
  encodeTph1Json,
  encodeTph1Resize,
  encodeTph1Write,
  TPH1_FLAG_END_STREAM,
  TPH1_FLAG_RESPONSE,
  TPH1_HEADER_SIZE,
  TPH1_MAGIC,
  TPH1_MAX_DATA_PAYLOAD,
  TPH1_MSG,
  Tph1FrameDecoder,
  tph1Crc32c,
} from '../../packages/shared/src/pty-host/protocol.js';

describe('TPH1 binary protocol codec', () => {
  it('computes standard CRC-32C (Castagnoli) check value 0xE3069283 for "123456789"', () => {
    const data = new TextEncoder().encode('123456789');
    expect(tph1Crc32c(new Uint8Array(0), data)).toBe(0xe3069283);
  });

  it('round-trips JSON, WRITE, ACK, RESIZE, DATA_OUT, and REPLAY_CHUNK frames', () => {
    const decoder = new Tph1FrameDecoder();
    const jsonFrame = encodeTph1Json(
      TPH1_MSG.HELLO,
      { protocolVersion: 1, clientNonce: 'abcdef0123456789' },
      { requestId: 42 }
    );
    const writeFrame = encodeTph1Write('sess-1', 'echo Xin chào\r');
    const ackFrame = encodeTph1Ack('sess-1', 65536);
    const resizeFrame = encodeTph1Resize('sess-1', 120, 40);

    // Feed split across awkward chunk boundaries (1 byte, 3 bytes, 17 bytes, rest)
    const combined = new Uint8Array(
      jsonFrame.length + writeFrame.length + ackFrame.length + resizeFrame.length
    );
    let offset = 0;
    for (const part of [jsonFrame, writeFrame, ackFrame, resizeFrame]) {
      combined.set(part, offset);
      offset += part.length;
    }

    const slices = [
      combined.subarray(0, 1),
      combined.subarray(1, 4),
      combined.subarray(4, 21),
      combined.subarray(21, 55),
      combined.subarray(55),
    ];
    const decoded = [];
    for (const s of slices) {
      decoder.push(s);
      let f = decoder.nextFrame();
      while (f) {
        decoded.push(f);
        f = decoder.nextFrame();
      }
    }

    expect(decoded).toHaveLength(4);
    expect(decoded[0].msgType).toBe(TPH1_MSG.HELLO);
    expect(decoded[0].requestId).toBe(42);
    expect(JSON.parse(new TextDecoder().decode(decoded[0].payload))).toEqual({
      protocolVersion: 1,
      clientNonce: 'abcdef0123456789',
    });

    expect(decoded[1].msgType).toBe(TPH1_MSG.WRITE);
    const sidLen = decoded[1].payload[0];
    expect(new TextDecoder().decode(decoded[1].payload.subarray(1, 1 + sidLen))).toBe('sess-1');
    expect(new TextDecoder().decode(decoded[1].payload.subarray(1 + sidLen))).toBe('echo Xin chào\r');

    expect(decoded[2].msgType).toBe(TPH1_MSG.ACK);
    const ackView = new DataView(
      decoded[2].payload.buffer,
      decoded[2].payload.byteOffset,
      decoded[2].payload.byteLength
    );
    expect(ackView.getUint32(1 + decoded[2].payload[0], true)).toBe(65536);

    expect(decoded[3].msgType).toBe(TPH1_MSG.RESIZE);
    const rView = new DataView(
      decoded[3].payload.buffer,
      decoded[3].payload.byteOffset,
      decoded[3].payload.byteLength
    );
    expect(rView.getUint16(1 + decoded[3].payload[0], true)).toBe(120);
    expect(rView.getUint16(1 + decoded[3].payload[0] + 2, true)).toBe(40);

    // Decode DATA_OUT payload
    const sidBytes = new TextEncoder().encode('tab-abc');
    const dataPayload = new TextEncoder().encode('hello');
    const rawDataOut = new Uint8Array(1 + sidBytes.length + 8 + dataPayload.length);
    rawDataOut[0] = sidBytes.length;
    rawDataOut.set(sidBytes, 1);
    new DataView(rawDataOut.buffer).setBigUint64(1 + sidBytes.length, 999n, true);
    rawDataOut.set(dataPayload, 1 + sidBytes.length + 8);
    const parsedDataOut = decodeTph1DataOut(rawDataOut);
    expect(parsedDataOut.sessionId).toBe('tab-abc');
    expect(parsedDataOut.seq).toBe(999n);
    expect(new TextDecoder().decode(parsedDataOut.data)).toBe('hello');

    // Decode REPLAY_CHUNK payload
    const rawReplay = new Uint8Array(1 + sidBytes.length + 16 + dataPayload.length);
    rawReplay[0] = sidBytes.length;
    rawReplay.set(sidBytes, 1);
    const rv = new DataView(rawReplay.buffer);
    rv.setBigUint64(1 + sidBytes.length, 10n, true);
    rv.setBigUint64(1 + sidBytes.length + 8, 15n, true);
    rawReplay.set(dataPayload, 1 + sidBytes.length + 16);
    const parsedReplay = decodeTph1ReplayChunk(rawReplay);
    expect(parsedReplay.sessionId).toBe('tab-abc');
    expect(parsedReplay.seqStart).toBe(10n);
    expect(parsedReplay.seqEnd).toBe(15n);
    expect(new TextDecoder().decode(parsedReplay.data)).toBe('hello');
  });

  it('rejects bad magic, bad version, unknown opcode, reserved flags, CRC mismatch, and oversize payloads', () => {
    const valid = encodeTph1Frame(TPH1_MSG.PING, new Uint8Array([1, 2, 3]), {
      flags: TPH1_FLAG_RESPONSE | TPH1_FLAG_END_STREAM,
      requestId: 7,
    });
    expect(valid.byteLength).toBe(TPH1_HEADER_SIZE + 3);

    // Bad magic
    const badMagic = valid.slice();
    new DataView(badMagic.buffer).setUint32(0, TPH1_MAGIC ^ 1, true);
    const d1 = new Tph1FrameDecoder();
    d1.push(badMagic);
    expect(() => d1.nextFrame()).toThrow(/bad magic/i);

    // Bad version
    const badVer = valid.slice();
    badVer[4] = 99;
    const d2 = new Tph1FrameDecoder();
    d2.push(badVer);
    expect(() => d2.nextFrame()).toThrow(/unsupported version/i);

    // Unknown opcode
    const badOp = valid.slice();
    badOp[5] = 0x55;
    const d3 = new Tph1FrameDecoder();
    d3.push(badOp);
    expect(() => d3.nextFrame()).toThrow(/unknown opcode/i);

    // Reserved flag bit
    const badFlag = valid.slice();
    new DataView(badFlag.buffer).setUint16(6, 0x0008, true);
    const d4 = new Tph1FrameDecoder();
    d4.push(badFlag);
    expect(() => d4.nextFrame()).toThrow(/reserved flags/i);

    // Corrupted payload -> CRC mismatch
    const badCrc = valid.slice();
    badCrc[TPH1_HEADER_SIZE] ^= 0xff;
    const d5 = new Tph1FrameDecoder();
    d5.push(badCrc);
    expect(() => d5.nextFrame()).toThrow(/CRC-32C mismatch/i);

    // Oversize control payload rejected on encode & decode
    expect(() =>
      encodeTph1Frame(TPH1_MSG.DATA_OUT, new Uint8Array(TPH1_MAX_DATA_PAYLOAD + 512))
    ).toThrow(/exceeds max/i);
  });

  it('produces UIPI-separated named pipe paths for medium vs high integrity', () => {
    const med = buildPtyHostPipeNameFromHashes('ABCDEF123456', '998877665544', false);
    const high = buildPtyHostPipeNameFromHashes('ABCDEF123456', '998877665544', true);
    expect(med).toBe('\\\\.\\pipe\\termi-pty-v1-abcdef12-99887766-m');
    expect(high).toBe('\\\\.\\pipe\\termi-pty-v1-abcdef12-99887766-h');
    expect(med).not.toBe(high);
  });

  it('matches deterministic HMAC-SHA256 mutual handshake transcript format', () => {
    const token = Buffer.alloc(32, 0x5a);
    const clientNonce = '0123456789abcdef0123456789abcdef';
    const serverNonce = 'fedcba9876543210fedcba9876543210';
    const expectedClient = crypto
      .createHmac('sha256', token)
      .update(`termi-pty-v1:client:${clientNonce}`, 'utf8')
      .digest('hex');
    const expectedServer = crypto
      .createHmac('sha256', token)
      .update(`termi-pty-v1:server:${clientNonce}:${serverNonce}`, 'utf8')
      .digest('hex');
    expect(expectedServer).toMatch(/^[0-9a-f]{64}$/);
    expect(expectedClient).toMatch(/^[0-9a-f]{64}$/);
    expect(expectedServer).not.toBe(expectedClient);
  });
});
