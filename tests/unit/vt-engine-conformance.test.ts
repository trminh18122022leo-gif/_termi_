import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  Osc7501StreamParser,
  OscIntegrationParser,
} from '../../packages/shared/src/index.js';

const require = createRequire(path.resolve(process.cwd(), 'apps/desktop/package.json'));
const xtermPkg = require('@xterm/xterm') as {
  Terminal: new (opts: { cols: number; rows: number; allowProposedApi?: boolean }) => {
    write(data: string | Uint8Array, cb?: () => void): void;
    buffer: {
      active: {
        type: 'normal' | 'alternate';
        cursorX: number;
        cursorY: number;
        getLine(y: number): {
          translateToString(trimRight?: boolean): string;
          getCell(x: number): {
            getChars(): string;
            getCode(): number;
            getWidth(): number;
            getFgColorMode(): number;
            getFgColor(): number;
            getBgColorMode(): number;
            getBgColor(): number;
            isBold(): number;
            isItalic(): number;
            isUnderline(): number;
            isInverse(): number;
          } | undefined;
        } | undefined;
      };
    };
    dispose(): void;
  };
};

interface VtCell {
  chars: string;
  width: number;
  fgRgb: [number, number, number] | null;
  bgRgb: [number, number, number] | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
}

interface VtHarness {
  name: string;
  write(data: string): Promise<void>;
  getLineText(row: number): string;
  getCell(row: number, col: number): VtCell | null;
  getCursor(): { x: number; y: number };
  isAlternateScreen(): boolean;
  dispose(): void;
}

async function createXtermHarness(cols = 80, rows = 24): Promise<VtHarness> {
  const term = new xtermPkg.Terminal({ cols, rows, allowProposedApi: true });
  return {
    name: 'xterm.js@6.0.0',
    write(data: string) {
      return new Promise<void>((resolve) => {
        term.write(data, () => resolve());
      });
    },
    getLineText(row: number) {
      return term.buffer.active.getLine(row)?.translateToString(true) ?? '';
    },
    getCell(row: number, col: number) {
      const cell = term.buffer.active.getLine(row)?.getCell(col);
      if (!cell) return null;
      const fg = cell.getFgColor();
      const bg = cell.getBgColor();
      const fgIsRgb = cell.getFgColorMode() === 0x03000000;
      const bgIsRgb = cell.getBgColorMode() === 0x03000000;
      return {
        chars: cell.getChars(),
        width: cell.getWidth(),
        fgRgb: fgIsRgb ? [(fg >> 16) & 0xff, (fg >> 8) & 0xff, fg & 0xff] : null,
        bgRgb: bgIsRgb ? [(bg >> 16) & 0xff, (bg >> 8) & 0xff, bg & 0xff] : null,
        bold: Boolean(cell.isBold()),
        italic: Boolean(cell.isItalic()),
        underline: Boolean(cell.isUnderline()),
        inverse: Boolean(cell.isInverse()),
      };
    },
    getCursor() {
      return { x: term.buffer.active.cursorX, y: term.buffer.active.cursorY };
    },
    isAlternateScreen() {
      return term.buffer.active.type === 'alternate';
    },
    dispose() {
      term.dispose();
    },
  };
}

async function createGhosttyHarness(cols = 80, rows = 24): Promise<VtHarness> {
  const modPath = path.resolve(
    process.cwd(),
    'apps/desktop/node_modules/ghostty-web/dist/ghostty-web.js'
  );
  const wasmPath = path.resolve(
    process.cwd(),
    'apps/desktop/node_modules/ghostty-web/ghostty-vt.wasm'
  );
  const ghosttyUrl = `file:///${modPath.replace(/\\/g, '/')}`;
  const mod = (await import(ghosttyUrl)) as {
    Ghostty: new (inst: WebAssembly.Instance) => {
      createTerminal(c: number, r: number): {
        write(data: string): void;
        getLine(y: number): Array<{
          codepoint: number;
          fg_r: number;
          fg_g: number;
          fg_b: number;
          bg_r: number;
          bg_g: number;
          bg_b: number;
          flags: number;
          width: number;
        }> | null;
        getGraphemeString(row: number, col: number): string;
        getCursor(): { x: number; y: number };
        isAlternateScreen(): boolean;
        free(): void;
      };
    };
  };
  const wasmBytes = fs.readFileSync(wasmPath);
  const wasmModule = await WebAssembly.compile(wasmBytes);
  const inst = await WebAssembly.instantiate(wasmModule, { env: { log: () => {} } });
  const ghostty = new mod.Ghostty(inst);
  const term = ghostty.createTerminal(cols, rows);
  return {
    name: 'ghostty-web@0.4.0 (libghostty-vt WASM)',
    async write(data: string) {
      term.write(data);
    },
    getLineText(row: number) {
      const cells = term.getLine(row);
      if (!cells) return '';
      let out = '';
      for (let col = 0; col < cells.length; col++) {
        const c = cells[col];
        if (!c || c.width === 0) continue;
        const g = term.getGraphemeString(row, col);
        out += g && g !== '\u0000' ? g : c.codepoint > 0 ? String.fromCodePoint(c.codepoint) : ' ';
      }
      return out.replace(/[\x00 ]+$/, '');
    },
    getCell(row: number, col: number) {
      const cells = term.getLine(row);
      const c = cells?.[col];
      if (!c) return null;
      return {
        chars: term.getGraphemeString(row, col) || (c.codepoint > 0 ? String.fromCodePoint(c.codepoint) : ''),
        width: c.width,
        fgRgb: [c.fg_r, c.fg_g, c.fg_b],
        bgRgb: [c.bg_r, c.bg_g, c.bg_b],
        bold: Boolean(c.flags & 1),
        italic: Boolean(c.flags & 2),
        underline: Boolean(c.flags & 4),
        inverse: Boolean(c.flags & 16),
      };
    },
    getCursor() {
      const c = term.getCursor();
      return { x: c.x, y: c.y };
    },
    isAlternateScreen() {
      return term.isAlternateScreen();
    },
    dispose() {
      term.free();
    },
  };
}

export async function runVtConformanceChecks(factory: () => Promise<VtHarness>) {
  const results: Array<{ id: string; pass: boolean; detail: string }> = [];

  const check = async (id: string, fn: (h: VtHarness) => Promise<void>) => {
    const h = await factory();
    try {
      await fn(h);
      results.push({ id, pass: true, detail: 'PASS' });
    } catch (err) {
      results.push({
        id,
        pass: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      h.dispose();
    }
  };

  await check('cursor-addressing', async (h) => {
    await h.write('\x1b[5;10HABC\x1b7\x1b[1;1HTOP\x1b8X\x1b[2A\x1b[12GU\x1b[3d\x1b[1CV');
    if (h.getLineText(0) !== 'TOP') throw new Error(`Row 0 expected TOP got "${h.getLineText(0)}"`);
    if (!h.getLineText(4).includes('ABCX')) {
      throw new Error(`Row 4 expected ABCX got "${h.getLineText(4)}"`);
    }
    if (h.getLineText(2)[11] !== 'U' || h.getLineText(2)[13] !== 'V') {
      throw new Error(`Row 2 CUP/CHA/VPA mismatch: "${h.getLineText(2)}"`);
    }
  });

  await check('decstbm-scroll-region', async (h) => {
    await h.write('\x1b[1;1HHEADER1\x1b[2;1HHEADER2\x1b[7;1HFOOTER7');
    await h.write('\x1b[3;6r\x1b[3;1HL1\r\nL2\r\nL3\r\nL4\r\nL5\r\nL6');
    if (h.getLineText(0) !== 'HEADER1' || h.getLineText(1) !== 'HEADER2') {
      throw new Error(`Header corrupted: "${h.getLineText(0)}" / "${h.getLineText(1)}"`);
    }
    if (h.getLineText(6) !== 'FOOTER7') {
      throw new Error(`Footer corrupted: "${h.getLineText(6)}"`);
    }
    if (h.getLineText(2) !== 'L3' || h.getLineText(5) !== 'L6') {
      throw new Error(`Region scroll mismatch: r2="${h.getLineText(2)}", r5="${h.getLineText(5)}"`);
    }
  });

  await check('sgr-truecolor', async (h) => {
    await h.write('\x1b[1;3;4;7;38;2;255;64;128;48;2;16;32;48mT\x1b[0mN');
    const c = h.getCell(0, 0);
    if (!c) throw new Error('Missing cell (0,0)');
    if (c.fgRgb?.[0] !== 255 || c.fgRgb?.[1] !== 64 || c.fgRgb?.[2] !== 128) {
      throw new Error(`FG RGB mismatch: ${JSON.stringify(c.fgRgb)}`);
    }
    if (c.bgRgb?.[0] !== 16 || c.bgRgb?.[1] !== 32 || c.bgRgb?.[2] !== 48) {
      throw new Error(`BG RGB mismatch: ${JSON.stringify(c.bgRgb)}`);
    }
    if (!c.bold || !c.italic || !c.underline || !c.inverse) {
      throw new Error(`Style flags mismatch: ${JSON.stringify(c)}`);
    }
    const n = h.getCell(0, 1);
    if (n?.bold || n?.italic || n?.inverse) {
      throw new Error('SGR 0 reset did not clear attributes');
    }
  });

  await check('wide-cjk-vietnamese-combining', async (h) => {
    await h.write('Tiếng Việt e\u0301 中文 🚀');
    const line = h.getLineText(0);
    if (!line.includes('Tiếng Việt')) throw new Error(`Vietnamese missing: "${line}"`);
    if (!line.includes('中文')) throw new Error(`CJK missing: "${line}"`);
    if (!line.includes('🚀')) throw new Error(`Emoji missing: "${line}"`);
    // Find width of '中'
    let foundWideCjk = false;
    for (let col = 0; col < 40; col++) {
      const c = h.getCell(0, col);
      if (c && c.chars.includes('中') && c.width === 2) {
        foundWideCjk = true;
        break;
      }
    }
    if (!foundWideCjk) throw new Error('CJK glyph "中" did not report cell width 2');
  });

  await check('alternate-screen-buffer', async (h) => {
    await h.write('PRIMARY_TEXT\x1b[3;5H');
    const curBefore = h.getCursor();
    await h.write('\x1b[?1049h\x1b[1;1HALT_SCREEN');
    if (!h.isAlternateScreen()) throw new Error('Did not enter alternate screen');
    if (!h.getLineText(0).includes('ALT_SCREEN')) throw new Error('Alt screen text missing');
    await h.write('\x1b[?1049l');
    if (h.isAlternateScreen()) throw new Error('Did not exit alternate screen');
    if (!h.getLineText(0).includes('PRIMARY_TEXT')) {
      throw new Error(`Primary buffer lost: "${h.getLineText(0)}"`);
    }
    const curAfter = h.getCursor();
    if (curAfter.x !== curBefore.x || curAfter.y !== curBefore.y) {
      throw new Error(`Cursor not restored: before=${JSON.stringify(curBefore)} after=${JSON.stringify(curAfter)}`);
    }
  });

  await check('decset-2026-sync-output', async (h) => {
    await h.write('\x1b[?2026hFRAME_1\x1b[1;1HFRAME_2\x1b[?2026l');
    if (h.getLineText(0) !== 'FRAME_2') {
      throw new Error(`Expected FRAME_2 got "${h.getLineText(0)}"`);
    }
  });

  await check('osc-133-and-7501-clean-stream', async (h) => {
    const raw =
      '\x1b]133;A\x07$ \x1b]133;B\x07ls\x1b]133;C\x07\x1b]7501;state=working:app=claude\x07OK\x1b]133;D;0\x07';
    const osc7501 = new Osc7501StreamParser();
    const oscRes = osc7501.feedBytes(new TextEncoder().encode(raw), {
      trusted: true,
      isReplay: false,
    });
    if (oscRes.snapshot?.status !== 'running' || oscRes.snapshot?.app !== 'claude') {
      throw new Error(`OSC 7501 failed to parse state=working: ${JSON.stringify(oscRes.snapshot)}`);
    }
    const osc133 = new OscIntegrationParser();
    const meta = osc133.feed(new TextDecoder().decode(oscRes.cleanedBytes));
    if (meta?.osc133Marker !== 'D' || meta?.exitCode !== 0) {
      throw new Error(`OSC 133 marker parse mismatch: ${JSON.stringify(meta)}`);
    }
    await h.write(new TextDecoder().decode(oscRes.cleanedBytes));
    const rendered = h.getLineText(0);
    if (rendered !== '$ lsOK') {
      throw new Error(`OSC markers leaked into screen text: "${rendered}"`);
    }
  });

  return results;
}

describe('VT Engine Core Conformance (vttest-style) — xterm.js vs libghostty-vt WASM', () => {
  it('xterm.js@6.0.0 passes all 7 core VT conformance checks', async () => {
    const results = await runVtConformanceChecks(() => createXtermHarness(80, 24));
    const failed = results.filter((r) => !r.pass);
    expect(failed).toEqual([]);
    expect(results).toHaveLength(7);
  });

  it('ghostty-web@0.4.0 (libghostty-vt WASM) passes all 7 core VT conformance checks', async () => {
    const results = await runVtConformanceChecks(() => createGhosttyHarness(80, 24));
    const failed = results.filter((r) => !r.pass);
    expect(failed).toEqual([]);
    expect(results).toHaveLength(7);
  });
});
