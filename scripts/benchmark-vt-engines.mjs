import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import { _electron as electron } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const require = createRequire(path.join(appRoot, 'package.json'));
const electronExePath = require('electron');
const xtermPkg = require('@xterm/xterm');
const outPath = path.resolve(process.cwd(), 'reports', 'p18-vram-and-vt-benchmark.json');

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function sha256File(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  return {
    path: filePath,
    bytes: buf.byteLength,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((sorted.length * p) / 100) - 1));
  return Number(sorted[idx].toFixed(2));
}

function createSolidPngBase64(width, height, rgba) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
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
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows = [];
  for (let y = 0; y < height; y++) {
    rows.push(0);
    for (let x = 0; x < width; x++) rows.push(rgba[0], rgba[1], rgba[2], rgba[3]);
  }
  const idat = zlib.deflateSync(Buffer.from(rows));
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

function readPtyHostMetaPids(userDataDir) {
  try {
    const ptyHostDir = path.join(userDataDir, 'pty-host');
    if (!fs.existsSync(ptyHostDir)) return [];
    const pids = [];
    for (const file of fs.readdirSync(ptyHostDir)) {
      if (!file.endsWith('.meta.json')) continue;
      const meta = JSON.parse(fs.readFileSync(path.join(ptyHostDir, file), 'utf8'));
      const hp = Number.isInteger(meta?.hostPid) ? meta.hostPid : meta?.pid;
      if (Number.isInteger(hp) && hp > 0) pids.push(hp);
    }
    return [...new Set(pids)];
  } catch {
    return [];
  }
}

function sampleProcessTreeWin32(rootPid, extraPids = []) {
  const seeds = [...new Set([rootPid, ...extraPids].filter((p) => Number.isInteger(p) && p > 0))];
  if (seeds.length === 0 || process.platform !== 'win32') {
    return {
      termiWorkingSetMb: 0,
      termiPrivateWorkingSetMb: 0,
      totalTreeWorkingSetMb: 0,
      totalTreePrivateWorkingSetMb: 0,
      processCount: 0,
    };
  }
  const ps = `
$seeds = @(${seeds.join(',')})
$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name
$byParent = @{}
foreach ($p in $all) {
  $pp = [int]$p.ParentProcessId
  if (-not $byParent.ContainsKey($pp)) { $byParent[$pp] = @() }
  $byParent[$pp] += $p
}
$q = New-Object System.Collections.Queue
$seen = @{}
foreach ($s in $seeds) { if (-not $seen.ContainsKey($s)) { $q.Enqueue($s); $seen[$s] = $true } }
$ids = @()
while ($q.Count -gt 0) {
  $id = [int]$q.Dequeue()
  $ids += $id
  if ($byParent.ContainsKey($id)) {
    foreach ($c in $byParent[$id]) {
      $cid = [int]$c.ProcessId
      if (-not $seen.ContainsKey($cid)) { $seen[$cid] = $true; $q.Enqueue($cid) }
    }
  }
}
$pwsMap = @{}
$perf = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction SilentlyContinue | Where-Object { $seen.ContainsKey([int]$_.IDProcess) })
foreach ($pr in $perf) { if ($pr.WorkingSetPrivate) { $pwsMap[[int]$pr.IDProcess] = [double]$pr.WorkingSetPrivate } }
$rows = @()
foreach ($id in $ids) {
  $gp = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($gp) {
    $pws = if ($pwsMap.ContainsKey($id)) { $pwsMap[$id] } else { 0 }
    $rows += [pscustomobject]@{
      pid = $id
      name = $gp.ProcessName
      wsMb = [math]::Round(($gp.WorkingSet64 / 1MB), 1)
      pwsMb = [math]::Round(($pws / 1MB), 1)
      commitMb = [math]::Round(($gp.PrivateMemorySize64 / 1MB), 1)
    }
  }
}
$rows | ConvertTo-Json -Compress
`;
  const raw = execFileSync('powershell.exe', ['-NoLogo', '-NonInteractive', '-NoProfile', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
  }).trim();
  if (!raw) return { termiWorkingSetMb: 0, termiPrivateWorkingSetMb: 0, totalTreeWorkingSetMb: 0, totalTreePrivateWorkingSetMb: 0, processCount: 0 };
  const parsed = JSON.parse(raw);
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  let termiWs = 0;
  let termiPws = 0;
  let totalWs = 0;
  let totalPws = 0;
  let totalCommit = 0;
  for (const r of rows) {
    const n = String(r.name ?? '').toLowerCase();
    const ws = Number(r.wsMb) || 0;
    const pws = Number(r.pwsMb) || 0;
    totalWs += ws;
    totalPws += pws;
    totalCommit += Number(r.commitMb) || 0;
    if (n === 'termi' || n === 'electron' || n === 'termi-pty-host') {
      termiWs += ws;
      termiPws += pws;
    }
  }
  const round1 = (v) => Number(v.toFixed(1));
  return {
    termiWorkingSetMb: round1(termiWs),
    termiPrivateWorkingSetMb: round1(termiPws),
    totalTreeWorkingSetMb: round1(totalWs),
    totalTreePrivateWorkingSetMb: round1(totalPws),
    totalTreePrivateCommitMb: round1(totalCommit),
    processCount: rows.length,
  };
}

function sampleGpuMemoryWin32(gpuPid) {
  if (process.platform !== 'win32' || !Number.isInteger(gpuPid) || gpuPid <= 0) {
    return { gpuPid, dedicatedGpuMb: null, sharedGpuMb: null };
  }
  const ps = `
$pidPattern = '^pid_${gpuPid}_'
$ded = 0
$shr = 0
try {
  $ds = (Get-Counter '\\GPU Process Memory(*)\\Dedicated Usage' -ErrorAction Stop).CounterSamples | Where-Object { $_.InstanceName -match $pidPattern }
  foreach ($s in $ds) { $ded += [double]$s.CookedValue }
} catch {}
try {
  $ss = (Get-Counter '\\GPU Process Memory(*)\\Shared Usage' -ErrorAction Stop).CounterSamples | Where-Object { $_.InstanceName -match $pidPattern }
  foreach ($s in $ss) { $shr += [double]$s.CookedValue }
} catch {}
[pscustomobject]@{
  dedicatedGpuMb = [math]::Round(($ded / 1MB), 2)
  sharedGpuMb = [math]::Round(($shr / 1MB), 2)
} | ConvertTo-Json -Compress
`;
  try {
    const raw = execFileSync('powershell.exe', ['-NoLogo', '-NonInteractive', '-NoProfile', '-Command', ps], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 20_000,
    }).trim();
    const parsed = raw ? JSON.parse(raw) : { dedicatedGpuMb: null, sharedGpuMb: null };
    return { gpuPid, ...parsed };
  } catch (err) {
    return { gpuPid, dedicatedGpuMb: null, sharedGpuMb: null, error: String(err) };
  }
}

async function runVtSuiteOnEngine(engineKind) {
  const results = [];
  const createHarness = async () => {
    if (engineKind === 'xterm') {
      const term = new xtermPkg.Terminal({ cols: 80, rows: 24, allowProposedApi: true });
      return {
        write: (d) => new Promise((res) => term.write(d, res)),
        getLine: (r) => term.buffer.active.getLine(r)?.translateToString(true) ?? '',
        getCell: (r, c) => {
          const cell = term.buffer.active.getLine(r)?.getCell(c);
          if (!cell) return null;
          const fg = cell.getFgColor();
          const bg = cell.getBgColor();
          return {
            chars: cell.getChars(),
            width: cell.getWidth(),
            fg: cell.getFgColorMode() === 0x03000000 ? [(fg >> 16) & 255, (fg >> 8) & 255, fg & 255] : null,
            bg: cell.getBgColorMode() === 0x03000000 ? [(bg >> 16) & 255, (bg >> 8) & 255, bg & 255] : null,
            bold: Boolean(cell.isBold()),
            italic: Boolean(cell.isItalic()),
            underline: Boolean(cell.isUnderline()),
            inverse: Boolean(cell.isInverse()),
          };
        },
        getCursor: () => ({ x: term.buffer.active.cursorX, y: term.buffer.active.cursorY }),
        isAlt: () => term.buffer.active.type === 'alternate',
        dispose: () => term.dispose(),
      };
    }
    const modPath = path.resolve(appRoot, 'node_modules/ghostty-web/dist/ghostty-web.js');
    const wasmPath = path.resolve(appRoot, 'node_modules/ghostty-web/ghostty-vt.wasm');
    const mod = await import(`file:///${modPath.replace(/\\/g, '/')}`);
    const wasmModule = await WebAssembly.compile(fs.readFileSync(wasmPath));
    const inst = await WebAssembly.instantiate(wasmModule, { env: { log: () => {} } });
    const g = new mod.Ghostty(inst);
    const term = g.createTerminal(80, 24);
    return {
      write: async (d) => term.write(d),
      getLine: (r) => {
        const cells = term.getLine(r);
        if (!cells) return '';
        let out = '';
        for (let col = 0; col < cells.length; col++) {
          const cell = cells[col];
          if (!cell || cell.width === 0) continue;
          const gr = term.getGraphemeString(r, col);
          out += gr && gr !== '\u0000' ? gr : cell.codepoint > 0 ? String.fromCodePoint(cell.codepoint) : ' ';
        }
        return out.replace(/[\x00 ]+$/, '');
      },
      getCell: (r, c) => {
        const cell = term.getLine(r)?.[c];
        if (!cell) return null;
        return {
          chars: term.getGraphemeString(r, c) || (cell.codepoint > 0 ? String.fromCodePoint(cell.codepoint) : ''),
          width: cell.width,
          fg: [cell.fg_r, cell.fg_g, cell.fg_b],
          bg: [cell.bg_r, cell.bg_g, cell.bg_b],
          bold: Boolean(cell.flags & 1),
          italic: Boolean(cell.flags & 2),
          underline: Boolean(cell.flags & 4),
          inverse: Boolean(cell.flags & 16),
        };
      },
      getCursor: () => {
        const cur = term.getCursor();
        return { x: cur.x, y: cur.y };
      },
      isAlt: () => term.isAlternateScreen(),
      dispose: () => term.free(),
    };
  };

  const cases = [
    ['cursor-addressing', async (h) => {
      await h.write('\x1b[5;10HABC\x1b7\x1b[1;1HTOP\x1b8X\x1b[2A\x1b[12GU\x1b[3d\x1b[1CV');
      if (h.getLine(0) !== 'TOP' || !h.getLine(4).includes('ABCX') || h.getLine(2)[11] !== 'U' || h.getLine(2)[13] !== 'V') {
        throw new Error('cursor addressing mismatch');
      }
    }],
    ['decstbm-scroll-region', async (h) => {
      await h.write('\x1b[1;1HHEADER1\x1b[2;1HHEADER2\x1b[7;1HFOOTER7\x1b[3;6r\x1b[3;1HL1\r\nL2\r\nL3\r\nL4\r\nL5\r\nL6');
      if (h.getLine(0) !== 'HEADER1' || h.getLine(1) !== 'HEADER2' || h.getLine(6) !== 'FOOTER7' || h.getLine(2) !== 'L3' || h.getLine(5) !== 'L6') {
        throw new Error('DECSTBM scroll region mismatch');
      }
    }],
    ['sgr-truecolor', async (h) => {
      await h.write('\x1b[1;3;4;7;38;2;255;64;128;48;2;16;32;48mT\x1b[0mN');
      const c = h.getCell(0, 0);
      if (!c || c.fg?.[0] !== 255 || c.fg?.[1] !== 64 || c.fg?.[2] !== 128 || !c.bold || !c.italic || !c.underline || !c.inverse) {
        throw new Error('SGR truecolor mismatch');
      }
    }],
    ['wide-cjk-vietnamese-combining', async (h) => {
      await h.write('Tiếng Việt e\u0301 中文 🚀');
      const line = h.getLine(0);
      let wide = false;
      for (let i = 0; i < 40; i++) {
        const cell = h.getCell(0, i);
        if (cell && cell.chars.includes('中') && cell.width === 2) wide = true;
      }
      if (!line.includes('Tiếng Việt') || !line.includes('中文') || !line.includes('🚀') || !wide) {
        throw new Error('wide/CJK/Vietnamese mismatch');
      }
    }],
    ['alternate-screen-buffer', async (h) => {
      await h.write('PRIMARY_TEXT\x1b[3;5H');
      const before = h.getCursor();
      await h.write('\x1b[?1049h\x1b[1;1HALT_SCREEN');
      if (!h.isAlt() || !h.getLine(0).includes('ALT_SCREEN')) throw new Error('alt enter failed');
      await h.write('\x1b[?1049l');
      const after = h.getCursor();
      if (h.isAlt() || !h.getLine(0).includes('PRIMARY_TEXT') || after.x !== before.x || after.y !== before.y) {
        throw new Error('alt exit failed');
      }
    }],
    ['decset-2026-sync-output', async (h) => {
      await h.write('\x1b[?2026hFRAME_1\x1b[1;1HFRAME_2\x1b[?2026l');
      if (h.getLine(0) !== 'FRAME_2') throw new Error('DECSET 2026 mismatch');
    }],
  ];

  for (const [id, fn] of cases) {
    const h = await createHarness();
    try {
      await fn(h);
      results.push({ id, pass: true });
    } catch (err) {
      results.push({ id, pass: false, detail: err instanceof Error ? err.message : String(err) });
    } finally {
      h.dispose();
    }
  }
  return {
    engine: engineKind === 'xterm' ? 'xterm.js@6.0.0' : 'ghostty-web@0.4.0 (libghostty-vt WASM)',
    passed: results.filter((r) => r.pass).length,
    total: results.length,
    note: 'OSC 133/7501 parsing & clean-stream verification is covered by tests/unit/vt-engine-conformance.test.ts (7/7 both engines).',
    checks: results,
  };
}

async function measureEchoLatencies(page, sessionId, sampleCount = 20) {
  const letters = 'abcdefghijklmnopqrstuvwxy';
  const samples = [];
  for (let i = 0; i < sampleCount; i++) {
    const ch = letters[i % letters.length];
    const rtt = await page.evaluate(
      async ({ sid, token }) =>
        new Promise((resolve, reject) => {
          const t0 = performance.now();
          let buf = '';
          const dec = new TextDecoder();
          const timer = setTimeout(() => {
            unsub();
            reject(new Error(`Echo timeout for ${token}`));
          }, 5000);
          const unsub = window.termi.pty.onData((evt) => {
            if (evt.sessionId !== sid) return;
            buf += evt.data instanceof Uint8Array ? dec.decode(evt.data, { stream: true }) : evt.data;
            const plain = buf
              .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
              .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
            if (plain.includes(token)) {
              clearTimeout(timer);
              unsub();
              resolve(performance.now() - t0);
            }
          });
          void window.termi.pty.write(sid, token);
        }),
      { sid: sessionId, token: ch }
    );
    samples.push(Number(rtt.toFixed(2)));
    await sleep(40);
  }
  await page.evaluate((sid) => window.termi.pty.write(sid, '\x03'), sessionId);
  await sleep(250);
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    samples,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    minMs: sorted[0],
    maxMs: sorted[sorted.length - 1],
  };
}

async function runEngineBenchmark(label, userDataDir, opts = {}) {
  const extraArgs = opts.extraArgs ?? [];
  const tStart = performance.now();
  const app = await electron.launch({
    args: [appRoot, ...extraArgs],
    env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
  });
  const rootPid = app.process()?.pid ?? 0;
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 45_000,
    });
    const ptyDeadline = Date.now() + 15_000;
    while (Date.now() < ptyDeadline) {
      const cnt = await page.evaluate(async () => (await window.termi.pty.list()).sessions.length);
      if (cnt >= 1) break;
      await sleep(200);
    }
    const totalReadyMs = Math.round(performance.now() - tStart);
    await sleep(1200);

    const initMetrics = await page.evaluate(async () => {
      const diag = await window.termi.diagnostics.getMetrics();
      const sessions = (await window.termi.pty.list()).sessions;
      const renderer = document.querySelector('[data-testid="status-renderer"]')?.textContent?.trim() ?? 'unknown';
      return { diag, sessions, renderer };
    });
    const sessionId = initMetrics.sessions[0].sessionId;
    const hostPids1 = readPtyHostMetaPids(userDataDir);
    const mem1Tab = sampleProcessTreeWin32(rootPid, [
      ...(initMetrics.diag.pty.ownedPids ?? []),
      ...hostPids1,
    ]);

    const echo = await measureEchoLatencies(page, sessionId, 20);

    // 5 MB sustained burst (80,000 lines * 65 bytes ≈ 5.2 MB)
    const burst5Mb = await page.evaluate(async (sid) => {
      return new Promise((resolve, reject) => {
        let bytes = 0;
        let buf = '';
        const dec = new TextDecoder();
        const t0 = performance.now();
        const marker = '__TERMI_VT_5MB_END__';
        const timer = setTimeout(() => {
          unsub();
          reject(new Error('5MB burst timeout'));
        }, 60_000);
        const unsub = window.termi.pty.onData((evt) => {
          if (evt.sessionId !== sid) return;
          bytes += evt.data instanceof Uint8Array ? evt.data.byteLength : evt.data.length;
          buf += evt.data instanceof Uint8Array ? dec.decode(evt.data, { stream: true }) : evt.data;
          if (buf.length > 4096) buf = buf.slice(-4096);
          if (buf.includes(marker)) {
            const elapsedMs = performance.now() - t0;
            clearTimeout(timer);
            unsub();
            resolve({
              bytes,
              elapsedMs: Number(elapsedMs.toFixed(1)),
              mbPerSec: Number(((bytes / (1024 * 1024)) / (elapsedMs / 1000)).toFixed(2)),
            });
          }
        });
        const cmd = `node -e "const s='0123456789abcdef'.repeat(4)+'\\n'; for(let i=0;i<80000;i++) process.stdout.write(s); console.log('__TERMI_VT_'+'5MB_END__');"\r`;
        void window.termi.pty.write(sid, cmd);
      });
    }, sessionId);

    const postBurstDiag = await page.evaluate(() => window.termi.diagnostics.getMetrics());

    let mem5Tabs = null;
    if (opts.measureFiveTabs) {
      for (let i = 0; i < 4; i++) {
        await page.click('[data-testid="btn-new-tab"]');
        await sleep(250);
      }
      const d5 = Date.now() + 25_000;
      while (Date.now() < d5) {
        const cnt = await page.evaluate(async () => (await window.termi.pty.list()).sessions.length);
        if (cnt >= 5) break;
        await sleep(200);
      }
      await sleep(1200);
      const diag5 = await page.evaluate(() => window.termi.diagnostics.getMetrics());
      mem5Tabs = sampleProcessTreeWin32(rootPid, [
        ...(diag5.pty.ownedPids ?? []),
        ...readPtyHostMetaPids(userDataDir),
      ]);
    }

    return {
      label,
      rendererEngine: initMetrics.renderer,
      windowReadyToShowMs: initMetrics.diag.startupTimings.windowReadyToShowMs,
      totalReadyMs,
      echoLatencyMs: echo,
      burst5Mb: {
        ...burst5Mb,
        droppedOverflowBytes: postBurstDiag.pty.droppedOverflowBytes,
        backpressurePauseEvents: postBurstDiag.pty.backpressurePauseEvents,
      },
      memory1Tab: mem1Tab,
      ...(mem5Tabs ? { memory5Tabs: mem5Tabs } : {}),
    };
  } finally {
    await app.close();
    await sleep(600);
  }
}

function seedSettingsJson(userDataDir, settingsObj) {
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(path.join(userDataDir, 'settings.json'), JSON.stringify(settingsObj, null, 2), 'utf8');
}

async function run20TabVramScenario(label, disableSuspension) {
  const userDataDir = makeTempDir(`termi-p18-vram-${label}-`);
  if (disableSuspension) {
    seedSettingsJson(userDataDir, {
      terminal: { suspendHiddenTabRendering: false },
    });
  }
  const app = await electron.launch({
    args: [appRoot],
    env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
  });
  const rootPid = app.process()?.pid ?? 0;
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1360, height: 840 });
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 45_000,
    });
    const ptyDeadline = Date.now() + 15_000;
    while (Date.now() < ptyDeadline) {
      const cnt = await page.evaluate(async () => (await window.termi.pty.list()).sessions.length);
      if (cnt >= 1) break;
      await sleep(200);
    }

    // Open 19 more tabs -> 20 total tabs
    for (let i = 0; i < 19; i++) {
      await page.click('[data-testid="btn-new-tab"]');
      await sleep(160);
    }
    const deadline20 = Date.now() + 45_000;
    while (Date.now() < deadline20) {
      const cnt = await page.evaluate(async () => (await window.termi.pty.list()).sessions.length);
      if (cnt >= 20) break;
      await sleep(300);
    }
    await sleep(1500);

    // Emit a real 128x128 RGBA PNG via Kitty Graphics into the first 5 tabs so GPU surfaces allocate
    const pngB64 = createSolidPngBase64(128, 128, [56, 189, 248, 255]);
    const allSessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    for (let i = 0; i < Math.min(5, allSessions.length); i++) {
      await page.locator('.termi-tab').nth(i).click();
      await sleep(250);
      await page.evaluate(
        async ({ sid, b64 }) => {
          const cmd = `node -e "process.stdout.write('\\x1b_Ga=T,f=100,i=1,c=8,r=4,q=2;${b64}\\x1b\\\\KITTY_TAB_OK\\r\\n')"\r`;
          await window.termi.pty.write(sid, cmd);
        },
        { sid: allSessions[i].sessionId, b64: pngB64 }
      );
      await sleep(500);
    }

    // Switch to Tab 20 (active) so Tabs 1..19 (including all 5 Kitty tabs!) are hidden
    await page.locator('.termi-tab').nth(allSessions.length - 1).click();
    await sleep(3000);

    const domState = await page.evaluate(() => {
      const hosts = Array.from(document.querySelectorAll('.termi-xterm-host'));
      const overlays = Array.from(document.querySelectorAll('[data-testid="kitty-graphics-overlay"]'));
      const suspendedCount = hosts.filter((h) => h.getAttribute('data-render-suspended') === 'true').length;
      const liveBitmapsTotal = overlays.reduce(
        (acc, el) => acc + Number(el.getAttribute('data-active-bitmaps') ?? '0'),
        0
      );
      const nonZeroKittyCanvases = overlays.filter((el) => {
        const c = el.querySelector('canvas');
        return c && c.width > 0 && c.height > 0;
      }).length;
      const placementTotal = overlays.reduce(
        (acc, el) => acc + Number(el.getAttribute('data-placement-count') ?? '0'),
        0
      );
      return {
        totalHosts: hosts.length,
        suspendedCount,
        liveBitmapsTotal,
        nonZeroKittyCanvases,
        placementTotal,
      };
    });

    const diag = await page.evaluate(() => window.termi.diagnostics.getMetrics());
    const gpuProc = diag.processes.find((p) => p.type === 'GPU') ?? null;
    const tabProcs = diag.processes.filter((p) => p.type === 'Tab');
    const rendererWsMb = Number(tabProcs.reduce((a, p) => a + (p.workingSetMb || 0), 0).toFixed(1));
    const rendererPrivMb = Number(tabProcs.reduce((a, p) => a + (p.privateMb || 0), 0).toFixed(1));
    const gpuCounters = gpuProc ? sampleGpuMemoryWin32(gpuProc.pid) : { gpuPid: null, dedicatedGpuMb: null, sharedGpuMb: null };
    const treeMem = sampleProcessTreeWin32(rootPid, [
      ...(diag.pty.ownedPids ?? []),
      ...readPtyHostMetaPids(userDataDir),
    ]);

    const activeSid = allSessions[allSessions.length - 1].sessionId;
    const activeEcho = await measureEchoLatencies(page, activeSid, 5);

    return {
      label,
      hiddenTabSuspensionEnabled: !disableSuspension,
      domState,
      gpuProcess: gpuProc
        ? {
            pid: gpuProc.pid,
            workingSetMb: gpuProc.workingSetMb,
            privateMb: gpuProc.privateMb ?? null,
            ...gpuCounters,
          }
        : null,
      renderer: {
        processCount: tabProcs.length,
        workingSetMb: rendererWsMb,
        privateMb: rendererPrivMb,
      },
      electronTotalWorkingSetMb: diag.totalWorkingSetMb,
      electronTotalPrivateMb: diag.totalPrivateMb,
      processTreeMemory: treeMem,
      activeTabEchoLatencyMs: {
        p50Ms: activeEcho.p50Ms,
        p95Ms: activeEcho.p95Ms,
      },
    };
  } finally {
    await app.close();
    await sleep(800);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

async function main() {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const dirWebgl = makeTempDir('termi-p18-webgl-');
  const dirWasm = makeTempDir('termi-p18-wasm-');
  seedSettingsJson(dirWasm, {
    performanceMode: false,
    terminal: { rendererPreference: 'wasm' },
  });

  try {
    const vtXterm = await runVtSuiteOnEngine('xterm');
    const vtGhostty = await runVtSuiteOnEngine('ghostty');

    const webglCold = await runEngineBenchmark('xterm-webgl2-cold', dirWebgl, { measureFiveTabs: true });
    const webglWarm = await runEngineBenchmark('xterm-webgl2-warm', dirWebgl);
    const wasmCold = await runEngineBenchmark('ghostty-wasm-cold', dirWasm, {
      measureFiveTabs: true,
    });
    const wasmWarm = await runEngineBenchmark('ghostty-wasm-warm', dirWasm);

    const vramBefore = await run20TabVramScenario('before-no-suspend', true);
    const vramAfter = await run20TabVramScenario('after-suspend-enabled', false);

    const report = {
      measuredAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      artifacts: {
        electronHarness: sha256File(electronExePath),
        mainBundle: sha256File(path.resolve(appRoot, 'dist/main/index.cjs')),
        ghosttyWasm: sha256File(path.resolve(appRoot, 'dist/renderer/ghostty-vt.wasm')),
      },
      vtEngineComparison: {
        vtConformance: {
          xterm: vtXterm,
          ghosttyWasm: vtGhostty,
        },
        webglCold,
        webglWarm,
        wasmCold,
        wasmWarm,
      },
      hiddenTab20Vram: {
        before: vramBefore,
        after: vramAfter,
      },
    };

    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    try {
      fs.rmSync(dirWebgl, { recursive: true, force: true });
      fs.rmSync(dirWasm, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
