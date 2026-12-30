import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  KittyApcStreamExtractor,
  KittyGraphicsGlobalQuota,
  KittyGraphicsSessionStore,
  TerminalOutputShield,
  type KittyBitmapFactory,
  type KittyBitmapLike,
} from '../../packages/shared/src/index.js';

function createMinimalPng(width = 2, height = 2, rgba: [number, number, number, number] = [255, 0, 0, 255]): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rawRows: number[] = [];
  for (let y = 0; y < height; y++) {
    rawRows.push(0); // filter None
    for (let x = 0; x < width; x++) rawRows.push(...rgba);
  }
  const idat = zlib.deflateSync(Buffer.from(rawRows));
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]));
}

function createFakePngHeader(width: number, height: number): Uint8Array {
  const buf = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return new Uint8Array(buf);
}

function createTrackingBitmapFactory() {
  let created = 0;
  let closed = 0;
  const factory: KittyBitmapFactory = {
    async createBitmapFromPng(_bytes, width, height): Promise<KittyBitmapLike> {
      created += 1;
      let isClosed = false;
      return {
        width,
        height,
        close() {
          if (!isClosed) {
            isClosed = true;
            closed += 1;
          }
        },
      };
    },
    async createBitmapFromRgba(_rgba, width, height): Promise<KittyBitmapLike> {
      created += 1;
      let isClosed = false;
      return {
        width,
        height,
        close() {
          if (!isClosed) {
            isClosed = true;
            closed += 1;
          }
        },
      };
    },
  };
  return {
    factory,
    get created() {
      return created;
    },
    get closed() {
      return closed;
    },
    get live() {
      return created - closed;
    },
  };
}

describe('Kitty Graphics Protocol — Parser, Formats, Security Guards & Hidden Tab Suspension', () => {
  it('extracts split APC G sequences mixed with Vietnamese UTF-8 without corrupting text', () => {
    const extractor = new KittyApcStreamExtractor();
    const raw = `Xin chào \x1b_Ga=T,f=100;AAAA\x1b\\ Tiếng Việt! \x9fGa=d,d=A\x9c END`;
    const enc = new TextEncoder().encode(raw);
    const segs = [];
    for (let i = 0; i < enc.byteLength; i += 3) {
      segs.push(...extractor.feed(enc.subarray(i, i + 3)));
    }
    segs.push(...extractor.flush());
    const textParts: Uint8Array[] = [];
    const textEncoder = new TextEncoder();
    for (const s of segs) {
      if (s.kind !== 'text') continue;
      textParts.push(typeof s.data === 'string' ? textEncoder.encode(s.data) : s.data);
    }
    const mergedLen = textParts.reduce((acc, p) => acc + p.byteLength, 0);
    const merged = new Uint8Array(mergedLen);
    let off = 0;
    for (const p of textParts) {
      merged.set(p, off);
      off += p.byteLength;
    }
    const text = new TextDecoder().decode(merged);
    const kitties = segs.filter((s) => s.kind === 'kitty').map((s) => s.body);
    expect(text).toBe('Xin chào  Tiếng Việt!  END');
    expect(kitties).toEqual(['Ga=T,f=100;AAAA', 'Ga=d,d=A']);
  });

  it('supports chunked m=1/0, PNG (f=100), RGB (f=24), RGBA (f=32), zlib (o=z), placement (a=p), delete (a=d), and q=0/1/2', async () => {
    const tracker = createTrackingBitmapFactory();
    const store = new KittyGraphicsSessionStore({ bitmapFactory: tracker.factory });
    const cursor = { absRow: 4, col: 2, isAlternateScreen: false };

    // 1. Chunked PNG (f=100, a=T, q=0)
    const pngB64 = Buffer.from(createMinimalPng(4, 4)).toString('base64');
    const mid = Math.floor(pngB64.length / 2);
    const c1 = await store.handleCommand(`Ga=T,f=100,i=10,c=2,r=1,m=1,q=0;${pngB64.slice(0, mid)}`, cursor);
    expect(c1.ok).toBe(true);
    expect(c1.changed).toBe(false);
    expect(c1.response).toBeNull();

    const c2 = await store.handleCommand(`Gm=0;${pngB64.slice(mid)}`, cursor);
    expect(c2.ok).toBe(true);
    expect(c2.changed).toBe(true);
    expect(c2.response).toBe('\x1b_Gi=10;OK\x1b\\');
    expect(store.getStats().imageCount).toBe(1);
    expect(store.getStats().placementCount).toBe(1);

    // 2. RGB24 (f=24, a=t quiet=1) + later placement (a=p)
    const rgb = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]);
    const rgbRes = await store.handleCommand(
      `Ga=t,f=24,s=2,v=2,i=20,q=1;${rgb.toString('base64')}`,
      cursor
    );
    expect(rgbRes.ok).toBe(true);
    expect(rgbRes.response).toBeNull(); // q=1 suppresses OK
    const placeRes = await store.handleCommand(`Ga=p,i=20,p=3,c=5,r=2,X=4,Y=6,q=0`, cursor);
    expect(placeRes.ok).toBe(true);
    expect(placeRes.changed).toBe(true);
    expect(store.getStats().placementCount).toBe(2);

    // 3. Zlib-compressed RGBA32 (f=32, o=z, q=2 silent)
    const rgba = Buffer.alloc(4 * 4 * 4, 0x80);
    const zRgba = zlib.deflateSync(rgba);
    const zRes = await store.handleCommand(
      `Ga=T,f=32,o=z,s=4,v=4,i=30,q=2;${zRgba.toString('base64')}`,
      cursor
    );
    expect(zRes.ok).toBe(true);
    expect(zRes.response).toBeNull(); // q=2 always silent
    expect(store.getStats().imageCount).toBe(3);
    expect(tracker.live).toBe(3);

    // 4. Delete by id freeing data (`a=d,d=I,i=10`)
    const delId = await store.handleCommand('Ga=d,d=I,i=10,q=0', cursor);
    expect(delId.ok).toBe(true);
    expect(store.getImage(10)).toBeUndefined();
    expect(tracker.live).toBe(2);

    // 5. Delete at cursor (`a=d,d=c`)
    const delCur = await store.handleCommand('Ga=d,d=c,q=0', cursor);
    expect(delCur.ok).toBe(true);
    expect(store.getStats().placementCount).toBe(0);

    // 6. Delete all freeing data (`a=d,d=A`)
    const delAll = await store.handleCommand('Ga=d,d=A,q=0', cursor);
    expect(delAll.ok).toBe(true);
    expect(store.getStats().imageCount).toBe(0);
    expect(tracker.live).toBe(0);

    store.dispose();
  });

  it('SECURITY: blocks t=f, t=t, and t=s targeting a real temp file without ever reading disk', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-kitty-sec-'));
    const secretFile = path.join(tmpDir, 'secret-token.txt');
    fs.writeFileSync(secretFile, 'SUPER_SECRET_SHOULD_NEVER_BE_READ', 'utf8');
    const b64Path = Buffer.from(secretFile, 'utf8').toString('base64');

    const readSpy = vi.spyOn(fs, 'readFileSync');
    const openSpy = vi.spyOn(fs, 'openSync');
    const tracker = createTrackingBitmapFactory();
    const store = new KittyGraphicsSessionStore({ bitmapFactory: tracker.factory });
    const shield = new TerminalOutputShield();
    const cursor = { absRow: 0, col: 0, isAlternateScreen: false };

    try {
      for (const mode of ['f', 't', 's']) {
        const seq = `\x1b_Ga=T,t=${mode},f=100,i=99;${b64Path}\x1b\\`;
        // Layer 1: Main output-shield (live AND replay)
        expect(shield.filterString(seq, { isReplay: false })).toBe('');
        expect(shield.filterString(seq, { isReplay: true })).toBe('');

        // Layer 2: Renderer Kitty store
        const res = await store.handleCommand(`Ga=T,t=${mode},f=100,i=99;${b64Path}`, cursor);
        expect(res.ok).toBe(false);
        expect(res.errorCode).toBe('EBADF:FILE_TRANSFER_BLOCKED');
      }

      expect(store.getStats().blockedCount).toBe(3);
      expect(store.getStats().imageCount).toBe(0);
      expect(readSpy).not.toHaveBeenCalled();
      expect(openSpy).not.toHaveBeenCalled();
    } finally {
      readSpy.mockRestore();
      openSpy.mockRestore();
      store.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('SECURITY: rejects oversized dimensions, forged PNG IHDR bombs, zlib bombs, and spam rate limits', async () => {
    const tracker = createTrackingBitmapFactory();
    let fakeNow = 1000;
    const store = new KittyGraphicsSessionStore({
      bitmapFactory: tracker.factory,
      nowFn: () => fakeNow,
      limits: {
        maxDecompressedBytes: 256 * 1024, // 256 KB cap for fast deterministic bomb test
        maxEncodedPayloadBytes: 512 * 1024,
        maxCommandsPerSecond: 120,
      },
    });
    const cursor = { absRow: 0, col: 0, isAlternateScreen: false };

    // 1. Oversized explicit dimensions
    const hugeDims = await store.handleCommand('Ga=T,f=32,s=4097,v=100;AAAA', cursor);
    expect(hugeDims.ok).toBe(false);
    expect(hugeDims.errorCode).toBe('DIMENSIONS_TOO_LARGE');

    // 2. Forged PNG IHDR header claiming 5000x5000 pixels
    const fakePngB64 = Buffer.from(createFakePngHeader(5000, 5000)).toString('base64');
    const ihdrBomb = await store.handleCommand(`Ga=T,f=100;${fakePngB64}`, cursor);
    expect(ihdrBomb.ok).toBe(false);
    expect(ihdrBomb.errorCode).toBe('DIMENSIONS_TOO_LARGE');

    // 3. Zlib zip bomb: 2 MB of zeros compressed to ~2 KB > 256 KB cap
    const bombBytes = zlib.deflateSync(Buffer.alloc(2 * 1024 * 1024, 0));
    const bombRes = await store.handleCommand(
      `Ga=T,f=32,o=z,s=8,v=8;${bombBytes.toString('base64')}`,
      cursor
    );
    expect(bombRes.ok).toBe(false);
    expect(bombRes.errorCode).toBe('ZLIB_BOMB_BLOCKED');
    expect(tracker.live).toBe(0);

    // 4. Rate limit spam burst: 160 commands in the same millisecond
    const outcomes = await Promise.all(
      Array.from({ length: 160 }, () => store.handleCommand('Ga=q,q=2', cursor))
    );
    const rateLimited = outcomes.filter((o) => o.rateLimited).length;
    expect(rateLimited).toBeGreaterThan(0);
    expect(store.getStats().rateLimitedCount).toBe(rateLimited);

    // Advances clock -> rate limit resets cleanly
    fakeNow += 1500;
    const afterCooldown = await store.handleCommand('Ga=q,q=0', cursor);
    expect(afterCooldown.ok).toBe(true);

    store.dispose();
  });

  it('enforces per-tab & global LRU eviction and releases all bitmaps on suspend/resume/dispose', async () => {
    const quota = new KittyGraphicsGlobalQuota(1200);
    const tracker = createTrackingBitmapFactory();
    const s1 = new KittyGraphicsSessionStore({
      bitmapFactory: tracker.factory,
      globalQuota: quota,
      limits: { maxTabMemoryBytes: 1000, maxAppMemoryBytes: 1200 },
    });
    const s2 = new KittyGraphicsSessionStore({
      bitmapFactory: tracker.factory,
      globalQuota: quota,
      limits: { maxTabMemoryBytes: 1000, maxAppMemoryBytes: 1200 },
    });
    const cursor = { absRow: 0, col: 0, isAlternateScreen: false };

    const pngB64 = Buffer.from(createMinimalPng(10, 10)).toString('base64');
    // Each 10x10 PNG occupies ~480+ bytes (sourceBytes + 400 RGBA) -> 3 images > 1200 global cap
    await s1.handleCommand(`Ga=T,f=100,i=1;${pngB64}`, cursor);
    await s1.handleCommand(`Ga=T,f=100,i=2;${pngB64}`, cursor);
    await s2.handleCommand(`Ga=T,f=100,i=3;${pngB64}`, cursor);

    // Total memory strictly bounded and oldest evicted
    expect(quota.getTotalMemoryBytes()).toBeLessThanOrEqual(1200);
    expect(s1.getStats().evictedCount + s2.getStats().evictedCount).toBeGreaterThanOrEqual(1);
    expect(tracker.live).toBe(s1.getStats().activeBitmapCount + s2.getStats().activeBitmapCount);

    // Suspend s2 -> zero live bitmaps in s2, placement metadata preserved
    const placementsBefore = s2.getStats().placementCount;
    s2.suspend();
    expect(s2.getStats().suspended).toBe(true);
    expect(s2.getStats().activeBitmapCount).toBe(0);
    expect(s2.getStats().placementCount).toBe(placementsBefore);

    // Resume s2 -> bitmaps re-created cleanly
    await s2.resume();
    expect(s2.getStats().suspended).toBe(false);
    expect(s2.getStats().activeBitmapCount).toBeGreaterThan(0);

    // Dispose both -> zero leaked bitmaps and zero quota bytes
    s1.dispose();
    s2.dispose();
    expect(tracker.live).toBe(0);
    expect(quota.getTotalMemoryBytes()).toBe(0);
  });
});
