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

function getArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const phase = getArg('--phase', 'after');
const runs = Math.max(1, Number.parseInt(getArg('--runs', '3'), 10) || 3);
const baselinePath = getArg('--baseline', '');
const outPath = path.resolve(process.cwd(), getArg('--out', 'reports/p19-memory-benchmark.json'));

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

function round1(v) {
  return Number((Number(v) || 0).toFixed(1));
}

function round2(v) {
  return Number((Number(v) || 0).toFixed(2));
}

function median(values) {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? round2(valid[mid]) : round2((valid[mid - 1] + valid[mid]) / 2);
}

function percentile(values, p) {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const idx = Math.min(valid.length - 1, Math.max(0, Math.ceil((valid.length * p) / 100) - 1));
  return round2(valid[idx]);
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

function sampleWin32Tree(rootPid, extraPids = []) {
  const seeds = [...new Set([rootPid, ...extraPids].filter((p) => Number.isInteger(p) && p > 0))];
  if (seeds.length === 0 || process.platform !== 'win32') return [];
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
      handleCount = [int]$gp.HandleCount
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
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function sampleGpuCountersWin32(gpuPid) {
  if (process.platform !== 'win32' || !Number.isInteger(gpuPid) || gpuPid <= 0) {
    return { dedicatedGpuMb: null, sharedGpuMb: null };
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
    return raw ? JSON.parse(raw) : { dedicatedGpuMb: null, sharedGpuMb: null };
  } catch {
    return { dedicatedGpuMb: null, sharedGpuMb: null };
  }
}

async function sampleDetailedMemory(app, page, rootPid, userDataDir, opts = {}) {
  const info = await page.evaluate(async () => {
    const diag = await window.termi.diagnostics.getMetrics();
    const rendererJsHeapMb = performance.memory
      ? Number((performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1))
      : null;
    const rendererName =
      document.querySelector('[data-testid="status-renderer"]')?.textContent?.trim() ?? 'unknown';
    const hosts = Array.from(document.querySelectorAll('.termi-xterm-host'));
    const suspendedCount = hosts.filter((h) => h.getAttribute('data-render-suspended') === 'true').length;
    const overlays = Array.from(document.querySelectorAll('[data-testid="kitty-graphics-overlay"]'));
    const liveBitmaps = overlays.reduce(
      (acc, el) => acc + Number(el.getAttribute('data-active-bitmaps') ?? '0'),
      0
    );
    return { diag, rendererJsHeapMb, rendererName, totalHosts: hosts.length, suspendedCount, liveBitmaps };
  });
  const mainNodeHeapMb = await app.evaluate(() =>
    Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1))
  );
  const extraPids = [
    ...(info.diag.pty.ownedPids ?? []),
    ...(Number.isInteger(info.diag.pty.hostPid) ? [info.diag.pty.hostPid] : []),
    ...readPtyHostMetaPids(userDataDir),
  ];
  const winRows = sampleWin32Tree(rootPid, extraPids);
  const winByPid = new Map(winRows.map((r) => [r.pid, r]));
  const electronTypeByPid = new Map(info.diag.processes.map((p) => [p.pid, p.type]));
  const gpuProc = info.diag.processes.find((p) => p.type === 'GPU') ?? null;

  const emptyBucket = () => ({ wsMb: 0, privateWsMb: 0, commitMb: 0, handleCount: 0, count: 0 });
  const roles = {
    main: emptyBucket(),
    renderer: emptyBucket(),
    gpu: emptyBucket(),
    utility: emptyBucket(),
    ptyHost: emptyBucket(),
    conpty: emptyBucket(),
    shell: emptyBucket(),
  };

  for (const r of winRows) {
    const lower = String(r.name ?? '').toLowerCase();
    const eType = electronTypeByPid.get(r.pid);
    let bucket = roles.shell;
    if (lower === 'termi-pty-host') {
      bucket = roles.ptyHost;
    } else if (lower === 'openconsole' || lower === 'conhost') {
      bucket = roles.conpty;
    } else if (eType === 'Browser') {
      bucket = roles.main;
    } else if (eType === 'Tab') {
      bucket = roles.renderer;
    } else if (eType === 'GPU') {
      bucket = roles.gpu;
    } else if (eType || lower === 'electron' || lower === 'termi') {
      bucket = roles.utility;
    }
    bucket.wsMb = round1(bucket.wsMb + (Number(r.wsMb) || 0));
    bucket.privateWsMb = round1(bucket.privateWsMb + (Number(r.pwsMb) || 0));
    bucket.commitMb = round1(bucket.commitMb + (Number(r.commitMb) || 0));
    bucket.handleCount += Number(r.handleCount) || 0;
    bucket.count += 1;
  }

  const termiWsMb = round1(
    roles.main.wsMb + roles.renderer.wsMb + roles.gpu.wsMb + roles.utility.wsMb + roles.ptyHost.wsMb
  );
  const termiPrivateWsMb = round1(
    roles.main.privateWsMb +
      roles.renderer.privateWsMb +
      roles.gpu.privateWsMb +
      roles.utility.privateWsMb +
      roles.ptyHost.privateWsMb
  );
  const termiSharedWsMb = round1(Math.max(0, termiWsMb - termiPrivateWsMb));
  const termiCommitMb = round1(
    roles.main.commitMb +
      roles.renderer.commitMb +
      roles.gpu.commitMb +
      roles.utility.commitMb +
      roles.ptyHost.commitMb
  );
  const totalHandles = winRows.reduce((a, r) => a + (Number(r.handleCount) || 0), 0);
  const gpuCounters =
    opts.includeGpuCounters && gpuProc
      ? sampleGpuCountersWin32(gpuProc.pid)
      : { dedicatedGpuMb: null, sharedGpuMb: null };

  return {
    rendererEngine: info.rendererName,
    windowReadyToShowMs: info.diag.startupTimings.windowReadyToShowMs,
    dom: {
      totalHosts: info.totalHosts,
      suspendedCount: info.suspendedCount,
      liveBitmaps: info.liveBitmaps,
    },
    heaps: {
      mainNodeHeapMb,
      rendererJsHeapMb: info.rendererJsHeapMb,
    },
    roles,
    termiTotal: {
      workingSetMb: termiWsMb,
      privateWorkingSetMb: termiPrivateWsMb,
      sharedWorkingSetMb: termiSharedWsMb,
      privateCommitMb: termiCommitMb,
      handleCount: totalHandles,
      processCount: winRows.length,
    },
    gpuVram: gpuCounters,
    electronReported: {
      totalWorkingSetMb: info.diag.totalWorkingSetMb,
      totalPrivateMb: info.diag.totalPrivateMb,
      gpuWorkingSetMb: gpuProc?.workingSetMb ?? null,
      gpuPrivateMb:
        gpuProc?.privateMb ??
        (gpuProc ? (winByPid.get(gpuProc.pid)?.commitMb ?? null) : null),
    },
    ownedPids: info.diag.pty.ownedPids ?? [],
  };
}

async function measureEcho(page, sessionId, sampleCount = 20) {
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
    samples.push(round2(rtt));
    await sleep(35);
  }
  await page.evaluate((sid) => window.termi.pty.write(sid, '\x03'), sessionId);
  await sleep(250);
  return {
    p50Ms: percentile(samples, 50),
    p95Ms: percentile(samples, 95),
    samples,
  };
}

async function launchAndWait(userDataDir) {
  const t0 = performance.now();
  const app = await electron.launch({
    args: [appRoot],
    env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
  });
  const rootPid = app.process()?.pid ?? 0;
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1360, height: 840 });
  await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
    timeout: 45_000,
  });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const cnt = await page.evaluate(async () => (await window.termi.pty.list()).sessions.length);
    if (cnt >= 1) break;
    await sleep(200);
  }
  const totalReadyMs = Math.round(performance.now() - t0);
  return { app, page, rootPid, totalReadyMs };
}

async function waitForTabCount(page, target, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cnt = await page.evaluate(async () => (await window.termi.pty.list()).sessions.length);
    if (cnt >= target) return cnt;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${target} PTY sessions`);
}

async function runSingleOneTab() {
  const userDataDir = makeTempDir('termi-p19-1t-');
  let app;
  try {
    const launched = await launchAndWait(userDataDir);
    app = launched.app;
    await sleep(1500);
    const initial = await sampleDetailedMemory(app, launched.page, launched.rootPid, userDataDir, {
      includeGpuCounters: true,
    });
    const sessionId = (
      await launched.page.evaluate(async () => (await window.termi.pty.list()).sessions)
    )[0].sessionId;
    const echo = await measureEcho(launched.page, sessionId, 20);
    const burst5Mb = await launched.page.evaluate(async (sid) => {
      return new Promise((resolve, reject) => {
        let bytes = 0;
        let buf = '';
        const dec = new TextDecoder();
        const t0 = performance.now();
        const marker = '__TERMI_P19_5MB_END__';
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
        const cmd = `node -e "const s='0123456789abcdef'.repeat(4)+'\\n'; for(let i=0;i<80000;i++) process.stdout.write(s); console.log('__TERMI_P19_'+'5MB_END__');"\r`;
        void window.termi.pty.write(sid, cmd);
      });
    }, sessionId);
    const postBurstDiag = await launched.page.evaluate(() => window.termi.diagnostics.getMetrics());
    const postBurstMem = await sampleDetailedMemory(app, launched.page, launched.rootPid, userDataDir);
    return {
      totalReadyMs: launched.totalReadyMs,
      initial,
      echo,
      burst5Mb: {
        ...burst5Mb,
        droppedOverflowBytes: postBurstDiag.pty.droppedOverflowBytes,
      },
      postBurstPrivateWsMb: postBurstMem.termiTotal.privateWorkingSetMb,
      postBurstRendererJsHeapMb: postBurstMem.heaps.rendererJsHeapMb,
    };
  } finally {
    if (app) await app.close();
    await sleep(600);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

async function runSingleFiveTabs() {
  const userDataDir = makeTempDir('termi-p19-5t-');
  let app;
  try {
    const launched = await launchAndWait(userDataDir);
    app = launched.app;
    for (let i = 0; i < 4; i++) {
      await launched.page.click('[data-testid="btn-new-tab"]');
      await sleep(180);
    }
    await waitForTabCount(launched.page, 5, 25_000);
    await sleep(1500);
    const mem = await sampleDetailedMemory(app, launched.page, launched.rootPid, userDataDir, {
      includeGpuCounters: true,
    });
    return { mem };
  } finally {
    if (app) await app.close();
    await sleep(600);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

async function runSingleTwentyHiddenTabs(pngB64) {
  const userDataDir = makeTempDir('termi-p19-20t-');
  let app;
  try {
    const launched = await launchAndWait(userDataDir);
    app = launched.app;
    for (let i = 0; i < 19; i++) {
      await launched.page.click('[data-testid="btn-new-tab"]');
      await sleep(150);
    }
    await waitForTabCount(launched.page, 20, 45_000);
    await sleep(1200);
    const allSessions = await launched.page.evaluate(async () => (await window.termi.pty.list()).sessions);
    for (let i = 0; i < Math.min(5, allSessions.length); i++) {
      await launched.page.locator('.termi-tab').nth(i).click();
      await sleep(220);
      await launched.page.evaluate(
        async ({ sid, b64 }) => {
          await window.termi.pty.write(
            sid,
            `node -e "process.stdout.write('\\x1b_Ga=T,f=100,i=1,c=8,r=4,q=2;${b64}\\x1b\\\\KITTY_OK\\r\\n')"\r`
          );
        },
        { sid: allSessions[i].sessionId, b64: pngB64 }
      );
      await sleep(420);
    }
    await launched.page.locator('.termi-tab').nth(allSessions.length - 1).click();
    await sleep(2500);
    const mem = await sampleDetailedMemory(app, launched.page, launched.rootPid, userDataDir, {
      includeGpuCounters: true,
    });
    const activeEcho = await measureEcho(
      launched.page,
      allSessions[allSessions.length - 1].sessionId,
      5
    );
    return { mem, activeEcho };
  } finally {
    if (app) await app.close();
    await sleep(800);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

function summarizeMemoryRuns(memSamples) {
  const roleMedian = (role) => ({
    wsMb: median(memSamples.map((m) => m.roles[role].wsMb)),
    privateWsMb: median(memSamples.map((m) => m.roles[role].privateWsMb)),
    commitMb: median(memSamples.map((m) => m.roles[role].commitMb)),
    handleCount: median(memSamples.map((m) => m.roles[role].handleCount)),
  });
  return {
    windowReadyToShowMs: median(memSamples.map((m) => m.windowReadyToShowMs)),
    roles: {
      main: roleMedian('main'),
      renderer: roleMedian('renderer'),
      gpu: roleMedian('gpu'),
      utility: roleMedian('utility'),
      ptyHost: roleMedian('ptyHost'),
      conpty: roleMedian('conpty'),
      shell: roleMedian('shell'),
    },
    termiTotal: {
      workingSetMb: median(memSamples.map((m) => m.termiTotal.workingSetMb)),
      privateWorkingSetMb: median(memSamples.map((m) => m.termiTotal.privateWorkingSetMb)),
      sharedWorkingSetMb: median(memSamples.map((m) => m.termiTotal.sharedWorkingSetMb)),
      privateCommitMb: median(memSamples.map((m) => m.termiTotal.privateCommitMb)),
      handleCount: median(memSamples.map((m) => m.termiTotal.handleCount)),
    },
    heaps: {
      mainNodeHeapMb: median(memSamples.map((m) => m.heaps.mainNodeHeapMb)),
      rendererJsHeapMb: median(memSamples.map((m) => m.heaps.rendererJsHeapMb)),
    },
    gpuVram: {
      dedicatedGpuMb: median(memSamples.map((m) => m.gpuVram.dedicatedGpuMb)),
      sharedGpuMb: median(memSamples.map((m) => m.gpuVram.sharedGpuMb)),
    },
    dom: {
      suspendedCount: median(memSamples.map((m) => m.dom.suspendedCount)),
      liveBitmaps: median(memSamples.map((m) => m.dom.liveBitmaps)),
    },
  };
}

function buildDelta(beforeVal, afterVal) {
  if (beforeVal === null || afterVal === null) return null;
  const diff = round2(afterVal - beforeVal);
  const pct = beforeVal !== 0 ? round1((diff / beforeVal) * 100) : 0;
  return { before: beforeVal, after: afterVal, delta: diff, pct };
}

async function main() {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const pngB64 = createSolidPngBase64(128, 128, [56, 189, 248, 255]);

  const oneTabRuns = [];
  const fiveTabRuns = [];
  const twentyTabRuns = [];

  for (let i = 0; i < runs; i++) {
    console.error(`[benchmark-memory] ${phase} run ${i + 1}/${runs}: 1 tab...`);
    oneTabRuns.push(await runSingleOneTab());
  }
  for (let i = 0; i < runs; i++) {
    console.error(`[benchmark-memory] ${phase} run ${i + 1}/${runs}: 5 tabs...`);
    fiveTabRuns.push(await runSingleFiveTabs());
  }
  for (let i = 0; i < runs; i++) {
    console.error(`[benchmark-memory] ${phase} run ${i + 1}/${runs}: 20 hidden tabs...`);
    twentyTabRuns.push(await runSingleTwentyHiddenTabs(pngB64));
  }

  const summary = {
    oneTab: {
      ...summarizeMemoryRuns(oneTabRuns.map((r) => r.initial)),
      totalReadyMs: median(oneTabRuns.map((r) => r.totalReadyMs)),
      echoLatencyMs: {
        p50Ms: median(oneTabRuns.map((r) => r.echo.p50Ms)),
        p95Ms: median(oneTabRuns.map((r) => r.echo.p95Ms)),
      },
      burst5Mb: {
        mbPerSec: median(oneTabRuns.map((r) => r.burst5Mb.mbPerSec)),
        elapsedMs: median(oneTabRuns.map((r) => r.burst5Mb.elapsedMs)),
        droppedOverflowBytes: Math.max(...oneTabRuns.map((r) => r.burst5Mb.droppedOverflowBytes)),
      },
      postBurstPrivateWsMb: median(oneTabRuns.map((r) => r.postBurstPrivateWsMb)),
      postBurstRendererJsHeapMb: median(oneTabRuns.map((r) => r.postBurstRendererJsHeapMb)),
    },
    fiveTabs: summarizeMemoryRuns(fiveTabRuns.map((r) => r.mem)),
    twentyHiddenTabs: {
      ...summarizeMemoryRuns(twentyTabRuns.map((r) => r.mem)),
      activeEchoLatencyMs: {
        p50Ms: median(twentyTabRuns.map((r) => r.activeEcho.p50Ms)),
        p95Ms: median(twentyTabRuns.map((r) => r.activeEcho.p95Ms)),
      },
    },
  };

  let comparison = null;
  if (baselinePath && fs.existsSync(baselinePath)) {
    const base = JSON.parse(fs.readFileSync(baselinePath, 'utf8')).median;
    const compareScenario = (b, a) => ({
      termiPrivateWsMb: buildDelta(b.termiTotal.privateWorkingSetMb, a.termiTotal.privateWorkingSetMb),
      termiTotalWsMb: buildDelta(b.termiTotal.workingSetMb, a.termiTotal.workingSetMb),
      termiSharedWsMb: buildDelta(b.termiTotal.sharedWorkingSetMb, a.termiTotal.sharedWorkingSetMb),
      mainPrivateWsMb: buildDelta(b.roles.main.privateWsMb, a.roles.main.privateWsMb),
      rendererPrivateWsMb: buildDelta(b.roles.renderer.privateWsMb, a.roles.renderer.privateWsMb),
      gpuPrivateWsMb: buildDelta(b.roles.gpu.privateWsMb, a.roles.gpu.privateWsMb),
      utilityPrivateWsMb: buildDelta(b.roles.utility.privateWsMb, a.roles.utility.privateWsMb),
      ptyHostPrivateWsMb: buildDelta(b.roles.ptyHost.privateWsMb, a.roles.ptyHost.privateWsMb),
      dedicatedGpuMb: buildDelta(b.gpuVram.dedicatedGpuMb, a.gpuVram.dedicatedGpuMb),
      mainNodeHeapMb: buildDelta(b.heaps.mainNodeHeapMb, a.heaps.mainNodeHeapMb),
      rendererJsHeapMb: buildDelta(b.heaps.rendererJsHeapMb, a.heaps.rendererJsHeapMb),
      handleCount: buildDelta(b.termiTotal.handleCount, a.termiTotal.handleCount),
    });
    comparison = {
      oneTab: {
        ...compareScenario(base.oneTab, summary.oneTab),
        postBurstPrivateWsMb: buildDelta(base.oneTab.postBurstPrivateWsMb, summary.oneTab.postBurstPrivateWsMb),
        postBurstRendererJsHeapMb: buildDelta(
          base.oneTab.postBurstRendererJsHeapMb,
          summary.oneTab.postBurstRendererJsHeapMb
        ),
        echoP50Ms: buildDelta(base.oneTab.echoLatencyMs.p50Ms, summary.oneTab.echoLatencyMs.p50Ms),
        echoP95Ms: buildDelta(base.oneTab.echoLatencyMs.p95Ms, summary.oneTab.echoLatencyMs.p95Ms),
        windowReadyToShowMs: buildDelta(base.oneTab.windowReadyToShowMs, summary.oneTab.windowReadyToShowMs),
      },
      fiveTabs: compareScenario(base.fiveTabs, summary.fiveTabs),
      twentyHiddenTabs: {
        ...compareScenario(base.twentyHiddenTabs, summary.twentyHiddenTabs),
        activeEchoP50Ms: buildDelta(
          base.twentyHiddenTabs.activeEchoLatencyMs.p50Ms,
          summary.twentyHiddenTabs.activeEchoLatencyMs.p50Ms
        ),
      },
    };
  }

  const report = {
    measuredAt: new Date().toISOString(),
    phase,
    runs,
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    artifacts: {
      electronHarness: sha256File(electronExePath),
      mainBundle: sha256File(path.resolve(appRoot, 'dist/main/index.cjs')),
    },
    median: summary,
    ...(comparison ? { comparisonVsBefore: comparison } : {}),
    rawRuns: {
      oneTab: oneTabRuns,
      fiveTabs: fiveTabRuns,
      twentyHiddenTabs: twentyTabRuns,
    },
  };

  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify({ phase, runs, median: summary, ...(comparison ? { comparisonVsBefore: comparison } : {}) }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
