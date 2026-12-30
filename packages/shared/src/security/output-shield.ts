/**
 * Streaming Main-process Terminal Output Security Shield (CWE-150 Hardening).
 * Zero `node:*` imports — safe in both Electron Main and unit tests.
 *
 * Treats ALL PTY Host / PTY output bytes as untrusted:
 * - Preserves split UTF-8 multi-byte chars and ANSI/OSC/DCS/APC sequences across frames
 * - Fast-path zero-copy pass-through when no ESC/C1 control introducer is present
 * - In `live` mode: strips XTWINOPS (`CSI 20–23 t`), `DECRQSS` (`DCS $ q ... ST`),
 *   `OSC 52` read (`?`) when `osc52ReadPolicy === 'deny'`, and Kitty Graphics
 *   file/shared-memory transfers (`APC G ... t=f/t=t/t=s`).
 * - In `replay` mode: strips ALL side-effecting or echo-back query sequences:
 *   ALL `OSC 52` (read & write), `CSI 20–23 t`, `DECRQSS`, `CSI ? u` (Kitty query),
 *   `DA1`/`DA2` (`CSI c`, `CSI > c`), `DSR`/`CPR` (`CSI 5 n`, `CSI 6 n`),
 *   `OSC 10/11/12;?`, `OSC 9;4`, and Kitty Graphics `t=f/t=t/t=s`.
 */
import type { Osc52ReadPolicy } from './terminal-shield.js';

export interface OutputShieldOptions {
  isReplay: boolean;
  osc52ReadPolicy?: Osc52ReadPolicy;
  blockDangerousQueries?: boolean;
}

const MAX_CARRY_BYTES = 4096;
const MAX_KITTY_APC_CARRY_BYTES = 2 * 1024 * 1024;
const BLOCKED_KITTY_TRANSMISSION_RE = /(?:^|,)\s*t=(?:f|t|s)(?:,|$)/i;
const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

function hasEscapeIntroducer(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.byteLength; i++) {
    const b = bytes[i];
    if (b === 0x1b || b === 0x9b || b === 0x90 || b === 0x9d || b === 0x9f) {
      return true;
    }
  }
  return false;
}

function shouldDropCsi(params: string, finalChar: string, opts: OutputShieldOptions): boolean {
  const blockQueries = opts.blockDangerousQueries !== false;
  if (blockQueries && finalChar === 't') {
    const firstPart = params.split(';')[0] ?? '';
    if (firstPart === '20' || firstPart === '21' || firstPart === '22' || firstPart === '23') {
      return true;
    }
  }
  if (opts.isReplay) {
    // Prevent echo-back storms into live shell stdin during replay
    if (finalChar === 'u' && params.startsWith('?')) return true; // Kitty keyboard query
    if (finalChar === 'c' && (params === '' || params === '0' || params === '>' || params === '>0')) {
      return true; // DA1 / DA2
    }
    if (finalChar === 'n' && (params === '5' || params === '6' || params === '?6')) {
      return true; // DSR / CPR
    }
    if (finalChar === 't') {
      const firstPart = params.split(';')[0] ?? '';
      if (firstPart === '14' || firstPart === '16' || firstPart === '18' || firstPart === '19' || firstPart === '20' || firstPart === '21' || firstPart === '22' || firstPart === '23') {
        return true;
      }
    }
  }
  return false;
}

function shouldDropOsc(body: string, opts: OutputShieldOptions): boolean {
  const semi = body.indexOf(';');
  if (semi < 0) return false;
  const code = body.slice(0, semi);
  const rest = body.slice(semi + 1);

  if (code === '52') {
    if (opts.isReplay) return true; // Never re-trigger clipboard write or read prompt on replay
    const semi2 = rest.indexOf(';');
    const payload = semi2 >= 0 ? rest.slice(semi2 + 1) : '';
    if (payload === '?' && (opts.osc52ReadPolicy ?? 'deny') === 'deny') {
      return true;
    }
  }

  if (opts.isReplay) {
    if (code === '7501') return true; // Never re-emit stale OSC 7501 agent status on replay
    if (code === '9' && rest.startsWith('4;')) return true; // Stale download progress bar
    if ((code === '10' || code === '11' || code === '12') && rest === '?') return true; // Color queries
  }

  return false;
}

function shouldDropDcs(body: string, opts: OutputShieldOptions): boolean {
  if (opts.blockDangerousQueries === false && !opts.isReplay) return false;
  // Block DECRQSS (`DCS $ q ... ST`)
  return body.startsWith('$q');
}

function shouldDropApc(body: string, _opts: OutputShieldOptions): boolean {
  if (!body.startsWith('G')) return false;
  // Unconditionally block Kitty Graphics file, temp-file, and shared-memory transfers
  // (`t=f`, `t=t`, `t=s`) in BOTH live and replay modes.
  const semi = body.indexOf(';');
  const controls = semi >= 0 ? body.slice(1, semi) : body.slice(1);
  return BLOCKED_KITTY_TRANSMISSION_RE.test(controls);
}

/**
 * Stateful per-session filter keeping up to 4 KiB carry-over for split CSI/OSC/DCS sequences,
 * up to 2 MiB carry-over for split direct Kitty Graphics (`APC G`) payloads,
 * and up to 3 bytes carry-over for split UTF-8 codepoints.
 */
export class TerminalOutputShield {
  private carry = '';
  private utf8Tail: Uint8Array = new Uint8Array(0);
  private droppingRunawayApc = false;
  public strippedCount = 0;

  public reset(): void {
    this.carry = '';
    this.utf8Tail = new Uint8Array(0);
    this.droppingRunawayApc = false;
  }

  public filterBytes(input: Uint8Array, opts: OutputShieldOptions): Uint8Array {
    if (input.byteLength === 0) return input;

    // Zero-copy fast-path for plain interactive / burst text chunks
    if (
      this.carry.length === 0 &&
      this.utf8Tail.byteLength === 0 &&
      !this.droppingRunawayApc &&
      !hasEscapeIntroducer(input) &&
      findIncompleteUtf8TailLen(input) === 0
    ) {
      return input;
    }

    let combinedBytes = input;
    if (this.utf8Tail.byteLength > 0) {
      combinedBytes = new Uint8Array(this.utf8Tail.byteLength + input.byteLength);
      combinedBytes.set(this.utf8Tail, 0);
      combinedBytes.set(input, this.utf8Tail.byteLength);
      this.utf8Tail = new Uint8Array(0);
    }

    // Hold back incomplete trailing UTF-8 sequence (max 3 bytes)
    const cut = findIncompleteUtf8TailLen(combinedBytes);
    let readyBytes = combinedBytes;
    if (cut > 0) {
      this.utf8Tail = combinedBytes.subarray(combinedBytes.byteLength - cut).slice();
      readyBytes = combinedBytes.subarray(0, combinedBytes.byteLength - cut);
    }

    const chunkText = textDecoder.decode(readyBytes);
    const filteredText = this.filterString(chunkText, opts);
    if (!filteredText) return new Uint8Array(0);
    return textEncoder.encode(filteredText);
  }

  public flush(opts: OutputShieldOptions): Uint8Array {
    const outParts: string[] = [];
    if (this.utf8Tail.byteLength > 0) {
      outParts.push(textDecoder.decode(this.utf8Tail));
      this.utf8Tail = new Uint8Array(0);
    }
    if (this.droppingRunawayApc) {
      this.droppingRunawayApc = false;
      this.carry = '';
    } else if (this.carry.length > 0) {
      const rem = this.carry;
      this.carry = '';
      // Do not flush truncated dangerous query fragments on replay
      if (!opts.isReplay) {
        outParts.push(rem);
      }
    }
    const merged = outParts.join('');
    return merged ? textEncoder.encode(merged) : new Uint8Array(0);
  }

  public filterString(chunk: string, opts: OutputShieldOptions): string {
    const s = this.carry + chunk;
    this.carry = '';
    if (!s) return '';

    let out = '';
    let i = 0;
    const len = s.length;

    if (this.droppingRunawayApc) {
      while (i < len) {
        const c = s.charCodeAt(i);
        if (c === 0x9c /* C1 ST */) {
          this.droppingRunawayApc = false;
          i += 1;
          break;
        }
        if (c === 0x1b) {
          if (i + 1 >= len) {
            this.carry = '\x1b';
            return '';
          }
          if (s.charCodeAt(i + 1) === 0x5c /* '\' */) {
            this.droppingRunawayApc = false;
            i += 2;
            break;
          }
        }
        i += 1;
      }
      if (this.droppingRunawayApc) {
        return '';
      }
    }

    while (i < len) {
      const ch = s.charCodeAt(i);
      const isEsc = ch === 0x1b;
      const isC1Csi = ch === 0x9b;
      const isC1Dcs = ch === 0x90;
      const isC1Osc = ch === 0x9d;
      const isC1Apc = ch === 0x9f;

      if (!isEsc && !isC1Csi && !isC1Dcs && !isC1Osc && !isC1Apc) {
        // Bulk copy until next control introducer
        let next = i + 1;
        while (next < len) {
          const c = s.charCodeAt(next);
          if (c === 0x1b || c === 0x9b || c === 0x90 || c === 0x9d || c === 0x9f) break;
          next++;
        }
        out += s.slice(i, next);
        i = next;
        continue;
      }

      if (isEsc && i + 1 >= len) {
        this.carry = s.slice(i);
        break;
      }

      const nextCh = isEsc ? s.charCodeAt(i + 1) : 0;

      // CSI: ESC [ or C1 0x9B
      if ((isEsc && nextCh === 0x5b /* '[' */) || isC1Csi) {
        const start = i + (isEsc ? 2 : 1);
        let j = start;
        while (j < len) {
          const c = s.charCodeAt(j);
          if (c >= 0x40 && c <= 0x7e) break;
          j++;
        }
        if (j >= len) {
          if (len - i <= MAX_CARRY_BYTES) {
            this.carry = s.slice(i);
            break;
          }
          // Overflow guard: emit as-is or drop if replay
          if (!opts.isReplay) out += s.slice(i);
          break;
        }
        const params = s.slice(start, j);
        const finalChar = s[j];
        if (shouldDropCsi(params, finalChar, opts)) {
          this.strippedCount += 1;
        } else {
          out += s.slice(i, j + 1);
        }
        i = j + 1;
        continue;
      }

      // OSC (ESC ] / 0x9D), DCS (ESC P / 0x90), APC (ESC _ / 0x9F)
      const isOsc = (isEsc && nextCh === 0x5d /* ']' */) || isC1Osc;
      const isDcs = (isEsc && nextCh === 0x50 /* 'P' */) || isC1Dcs;
      const isApc = (isEsc && nextCh === 0x5f /* '_' */) || isC1Apc;

      if (isOsc || isDcs || isApc) {
        const bodyStart = i + (isEsc ? 2 : 1);
        let j = bodyStart;
        let termEnd = -1;
        while (j < len) {
          const c = s.charCodeAt(j);
          if (isOsc && c === 0x07 /* BEL */) {
            termEnd = j + 1;
            break;
          }
          if (c === 0x9c /* C1 ST */) {
            termEnd = j + 1;
            break;
          }
          if (c === 0x1b) {
            if (j + 1 >= len) {
              // Incomplete ST (`ESC` at end of chunk)
              termEnd = -2;
              break;
            }
            if (s.charCodeAt(j + 1) === 0x5c /* '\' */) {
              termEnd = j + 2;
              break;
            }
          }
          j++;
        }

        if (termEnd < 0) {
          const isKittyApc = isApc && bodyStart < len && s.charCodeAt(bodyStart) === 0x47 /* 'G' */;
          if (isKittyApc) {
            const partialBody = s.slice(bodyStart);
            const semiIdx = partialBody.indexOf(';');
            if (semiIdx >= 0) {
              const ctrlPrefix = partialBody.slice(1, semiIdx);
              if (BLOCKED_KITTY_TRANSMISSION_RE.test(ctrlPrefix)) {
                this.strippedCount += 1;
                this.droppingRunawayApc = true;
                if (termEnd === -2) this.carry = '\x1b';
                break;
              }
            }
            if (len - i <= MAX_KITTY_APC_CARRY_BYTES) {
              this.carry = s.slice(i);
              break;
            }
            // Exceeded bounded Kitty APC carry-over: drop runaway sequence cleanly until ST
            this.strippedCount += 1;
            this.droppingRunawayApc = true;
            if (termEnd === -2) this.carry = '\x1b';
            break;
          }
          if (len - i <= MAX_CARRY_BYTES) {
            this.carry = s.slice(i);
            break;
          }
          // Exceeded bounded carry-over: drop malformed runaway sequence safely
          this.strippedCount += 1;
          i = j;
          continue;
        }

        const bodyEnd =
          s.charCodeAt(termEnd - 1) === 0x5c && termEnd - 2 >= bodyStart && s.charCodeAt(termEnd - 2) === 0x1b
            ? termEnd - 2
            : termEnd - 1;
        const body = s.slice(bodyStart, bodyEnd);
        const drop = isOsc
          ? shouldDropOsc(body, opts)
          : isDcs
            ? shouldDropDcs(body, opts)
            : shouldDropApc(body, opts);

        if (drop) {
          this.strippedCount += 1;
        } else {
          out += s.slice(i, termEnd);
        }
        i = termEnd;
        continue;
      }

      // Any other 2-byte ESC sequence passes through safely
      out += s.slice(i, i + 2);
      i += 2;
    }

    return out;
  }
}

function findIncompleteUtf8TailLen(bytes: Uint8Array): number {
  const len = bytes.byteLength;
  const maxLookback = Math.min(3, len);
  for (let back = 1; back <= maxLookback; back++) {
    const idx = len - back;
    const b = bytes[idx];
    if ((b & 0x80) === 0) return 0; // ASCII terminates
    if ((b & 0xc0) === 0x80) continue; // continuation byte
    // Leading byte of multi-byte UTF-8 sequence
    const expectedLen =
      (b & 0xe0) === 0xc0 ? 2 : (b & 0xf0) === 0xe0 ? 3 : (b & 0xf8) === 0xf0 ? 4 : 1;
    return back < expectedLen ? back : 0;
  }
  return 0;
}
