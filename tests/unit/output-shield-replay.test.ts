import { describe, expect, it } from 'vitest';
import { TerminalOutputShield } from '../../packages/shared/src/security/output-shield.js';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

function filterChunked(
  shield: TerminalOutputShield,
  raw: Uint8Array,
  chunkSize: number,
  opts: { isReplay: boolean; osc52ReadPolicy?: 'deny' | 'ask' | 'allow' }
): string {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < raw.byteLength; i += chunkSize) {
    parts.push(shield.filterBytes(raw.subarray(i, i + chunkSize), opts));
  }
  parts.push(shield.flush(opts));
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const merged = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    merged.set(p, off);
    off += p.byteLength;
  }
  return dec.decode(merged);
}

describe('TerminalOutputShield — live CWE-150 & replay sanitization', () => {
  it('passes plain ASCII chunks through zero-copy fast-path', () => {
    const shield = new TerminalOutputShield();
    const input = enc.encode('Hello plain terminal burst output 1234567890\r\n');
    const out = shield.filterBytes(input, { isReplay: false });
    expect(out).toBe(input);
    expect(shield.strippedCount).toBe(0);
  });

  it('strips XTWINOPS (CSI 20-23 t), DECRQSS (DCS $ q), and denied OSC 52 reads in live mode', () => {
    const shield = new TerminalOutputShield();
    const payload = [
      'A',
      '\x1b[21t',
      '\x1b[22;0t',
      '\x1b[23t',
      '\x1bP$qm\x1b\\',
      '\x1b]52;c;?\x07',
      '\x1b]52;c;SGVsbG8=\x07', // write allowed in live mode
      'B',
    ].join('');
    const out = filterChunked(shield, enc.encode(payload), 3, {
      isReplay: false,
      osc52ReadPolicy: 'deny',
    });
    expect(out).toBe('A\x1b]52;c;SGVsbG8=\x07B');
    expect(shield.strippedCount).toBe(5);
  });

  it('allows OSC 52 read prompt through in live mode when policy is ask/allow, but blocks ALL OSC 52 in replay', () => {
    const live = new TerminalOutputShield();
    const osc52Read = '\x1b]52;c;?\x07';
    const osc52Write = '\x1b]52;c;U0VD\x07';
    expect(
      filterChunked(live, enc.encode(`X${osc52Read}${osc52Write}Y`), 7, {
        isReplay: false,
        osc52ReadPolicy: 'ask',
      })
    ).toBe(`X${osc52Read}${osc52Write}Y`);

    const replay = new TerminalOutputShield();
    expect(
      filterChunked(replay, enc.encode(`X${osc52Read}${osc52Write}Y`), 4, {
        isReplay: true,
        osc52ReadPolicy: 'allow',
      })
    ).toBe('XY');
    expect(replay.strippedCount).toBe(2);
  });

  it('strips echo-back queries, progress bars, and Kitty file transfer payloads during replay', () => {
    const shield = new TerminalOutputShield();
    const payload = [
      'START:',
      '\x1b[?u', // Kitty keyboard query
      '\x1b[c', // DA1
      '\x1b[>0c', // DA2
      '\x1b[5n', // DSR
      '\x1b[6n', // CPR
      '\x1b[18t', // window size query
      '\x1b]10;?\x07', // FG color query
      '\x1b]11;?\x1b\\', // BG color query
      '\x1b]12;?\x07', // cursor color query
      '\x1b]9;4;1;50\x07', // stale taskbar progress
      '\x1b_Gt=f,a=T;L3RtcC9zZWNyZXQ=\x1b\\', // Kitty graphics file transfer
      '\x1b_Gt=t;L3RtcC90bXA=\x1b\\', // Kitty graphics temp file transfer
      '\x1b[32mSAFE_GREEN\x1b[0m', // normal SGR color MUST survive
      ':END',
    ].join('');

    const out = filterChunked(shield, enc.encode(payload), 5, { isReplay: true });
    expect(out).toBe('START:\x1b[32mSAFE_GREEN\x1b[0m:END');
    expect(shield.strippedCount).toBe(12);
  });

  it('handles C1 introducers (0x9B CSI, 0x90 DCS, 0x9D OSC) and split Vietnamese UTF-8 across chunks', () => {
    const shield = new TerminalOutputShield();
    const raw = 'Xin chào thế giới tiếng Việt \u009b21t\u009d52;c;ZGF0YQ==\u009c\u0090$qm\u009cOK';
    const out = filterChunked(shield, enc.encode(raw), 2, { isReplay: true });
    expect(out).toBe('Xin chào thế giới tiếng Việt OK');
    expect(shield.strippedCount).toBe(3);
  });

  it('drops truncated trailing escape fragments on replay flush', () => {
    const shield = new TerminalOutputShield();
    const first = shield.filterBytes(enc.encode('OK\x1b]52;c;TRUNC'), { isReplay: true });
    const flushed = shield.flush({ isReplay: true });
    expect(dec.decode(first) + dec.decode(flushed)).toBe('OK');
  });

  it('unconditionally blocks Kitty t=f, t=t, and t=s in LIVE mode even when chunk-split', () => {
    const shield = new TerminalOutputShield();
    const payload = [
      'A',
      '\x1b_Ga=T,t=f,f=100;QzpcV2luZG93c1xTeXN0ZW0zMlxjb25maWc=\x1b\\',
      '\x1b_Ga=T,t=t,f=100;L3RtcC9zZWNyZXQ=\x1b\\',
      '\x1b_Ga=T,t=s,f=32;c2htLW5hbWU=\x1b\\',
      'B',
    ].join('');
    const out = filterChunked(shield, enc.encode(payload), 3, {
      isReplay: false,
      osc52ReadPolicy: 'ask',
    });
    expect(out).toBe('AB');
    expect(shield.strippedCount).toBe(3);
  });

  it('preserves legitimate direct Kitty t=d APC sequences larger than 4 KiB split across chunks', () => {
    const shield = new TerminalOutputShield();
    const b64 = 'A'.repeat(6144);
    const kitty = `\x1b_Ga=T,t=d,f=100;${b64}\x1b\\`;
    const out = filterChunked(shield, enc.encode(`PRE${kitty}POST`), 512, {
      isReplay: false,
    });
    expect(out).toBe(`PRE${kitty}POST`);
    expect(shield.strippedCount).toBe(0);
  });
});
