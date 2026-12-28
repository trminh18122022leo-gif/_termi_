import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { _electron as electron } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const require = createRequire(path.join(appRoot, 'package.json'));
const electronExePath = require('electron');
const packagedExePath = path.resolve(process.cwd(), 'release', 'win-unpacked', 'Termi.exe');
const outPath = path.resolve(process.cwd(), 'reports', 'benchmarks.json');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hashFileInfo(filePath) {
  const st = fs.statSync(filePath);
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return {
    path: filePath,
    bytes: st.size,
    sha256: hash.digest('hex'),
  };
}

function getAlivePids(pids) {
  const unique = [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))];
  if (unique.length === 0) return [];
  if (process.platform === 'win32') {
    try {
      const idList = unique.join(',');
      const raw = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `$ids = @(${idList}); $alive = Get-Process -Id $ids -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id; if ($alive) { $alive -join ',' }`,
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 8000 }
      ).trim();
      if (!raw) return [];
      return raw
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    } catch {
      return [];
    }
  }
  return unique.filter((pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });
}

function sampleProcessTreeWin32(rootPid) {
  const ps = `
$root = ${rootPid}
$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize
$byParent = @{}
foreach ($p in $all) {
  $pp = [int]$p.ParentProcessId
  if (-not $byParent.ContainsKey($pp)) { $byParent[$pp] = @() }
  $byParent[$pp] += $p
}
$queue = New-Object System.Collections.Queue
$seen = @{}
$queue.Enqueue($root)
$seen[$root] = $true
$treeIds = @()
while ($queue.Count -gt 0) {
  $id = [int]$queue.Dequeue()
  $treeIds += $id
  if ($byParent.ContainsKey($id)) {
    foreach ($c in $byParent[$id]) {
      $cid = [int]$c.ProcessId
      if (-not $seen.ContainsKey($cid)) {
        $seen[$cid] = $true
        $queue.Enqueue($cid)
      }
    }
  }
}
$rows = @()
foreach ($id in $treeIds) {
  $gp = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($gp) {
    $rows += [pscustomobject]@{
      pid = $id
      name = $gp.ProcessName
      cpuSec = [double]$gp.TotalProcessorTime.TotalSeconds
      wsMb = [math]::Round(($gp.WorkingSet64 / 1MB), 1)
      handleCount = [int]$gp.HandleCount
    }
  }
}
$rows | ConvertTo-Json -Compress
`;
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  }).trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function sampleProcessTreeHandlesWin32(rootPid) {
  if (process.platform !== 'win32' || !Number.isInteger(rootPid) || rootPid <= 0) {
    return { totalHandleCount: 0, processCount: 0, processes: [] };
  }
  const rows = sampleProcessTreeWin32(rootPid);
  const totalHandleCount = rows.reduce((sum, p) => sum + (Number(p.handleCount) || 0), 0);
  return {
    totalHandleCount,
    processCount: rows.length,
    processes: rows.map((p) => ({
      pid: p.pid,
      name: p.name,
      handleCount: Number(p.handleCount) || 0,
      workingSetMb: p.wsMb,
    })),
  };
}

function applyWindowStateWin32(rootPid, action) {
  const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class TermiBenchWin32 {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
$gp = Get-Process -Id ${rootPid} -ErrorAction SilentlyContinue
if (-not $gp) { [pscustomobject]@{ ok = $false; reason = 'process-missing' } | ConvertTo-Json -Compress; exit 0 }
$hWnd = $gp.MainWindowHandle
if ($hWnd -eq [IntPtr]::Zero) {
  $all = Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${rootPid} }
  foreach ($c in $all) {
    $cgp = Get-Process -Id ([int]$c.ProcessId) -ErrorAction SilentlyContinue
    if ($cgp -and $cgp.MainWindowHandle -ne [IntPtr]::Zero) { $hWnd = $cgp.MainWindowHandle; break }
  }
}
if ($hWnd -eq [IntPtr]::Zero) {
  [pscustomobject]@{ ok = $false; reason = 'hwnd-zero' } | ConvertTo-Json -Compress
  exit 0
}
if ('${action}' -eq 'minimize') {
  [void][TermiBenchWin32]::ShowWindowAsync($hWnd, 6)
  Start-Sleep -Milliseconds 350
  $iconic = [TermiBenchWin32]::IsIconic($hWnd)
  [pscustomobject]@{ ok = $iconic; hwnd = $hWnd.ToInt64(); visible = [TermiBenchWin32]::IsWindowVisible($hWnd); iconic = $iconic; unfocused = ([TermiBenchWin32]::GetForegroundWindow() -ne $hWnd) } | ConvertTo-Json -Compress
} else {
  $tray = [TermiBenchWin32]::FindWindow('Shell_TrayWnd', $null)
  if ($tray -ne [IntPtr]::Zero) { [void][TermiBenchWin32]::SetForegroundWindow($tray) }
  Start-Sleep -Milliseconds 400
  $vis = [TermiBenchWin32]::IsWindowVisible($hWnd)
  $ico = [TermiBenchWin32]::IsIconic($hWnd)
  $unfoc = ([TermiBenchWin32]::GetForegroundWindow() -ne $hWnd)
  [pscustomobject]@{ ok = ($vis -and (-not $ico) -and $unfoc); hwnd = $hWnd.ToInt64(); visible = $vis; iconic = $ico; unfocused = $unfoc } | ConvertTo-Json -Compress
}
`;
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  }).trim();
  return raw ? JSON.parse(raw) : { ok: false, reason: 'empty-output' };
}

async function runStandaloneEcoScenario(scenarioName, exePath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `termi-bench-eco-${scenarioName}-`));
  // Configure real Eco · Paused settings via settings.json (zero hidden CLI flags!)
  fs.writeFileSync(
    path.join(userDataDir, 'settings.json'),
    JSON.stringify(
      {
        schemaVersion: 2,
        performanceMode: false,
        reducedMotion: false,
        retroEffect: true,
        ambient: {
          cursorTrail: 'sweep',
          pauseOnBattery: true,
          pauseWhenUnfocused: true,
        },
      },
      null,
      2
    ),
    'utf8'
  );

  // Spawn packaged release/win-unpacked/Termi.exe directly with ZERO CLI flags
  const child = spawn(exePath, [], {
    env: {
      ...process.env,
      TERMI_USER_DATA_DIR: userDataDir,
    },
    stdio: 'ignore',
    windowsHide: false,
  });

  const logicalCpus = Math.max(1, os.cpus().length);
  let trackedPids = [];
  let leakedPidsAfterExit = [];

  try {
    await sleep(5000);
    const winAction = scenarioName === 'minimized' ? 'minimize' : 'unfocus-visible';
    const stateRes = applyWindowStateWin32(child.pid, winAction);
    if (!stateRes.ok) {
      throw new Error(
        `Failed to enter real Eco · Paused state (${scenarioName}) on Termi.exe: ${JSON.stringify(stateRes)}`
      );
    }

    // >= 8.5s quiet settle window outside Playwright/CDP
    await sleep(8500);

    const t0 = performance.now();
    const s0 = sampleProcessTreeWin32(child.pid);
    await sleep(15_000);
    const s1 = sampleProcessTreeWin32(child.pid);
    const elapsedSec = (performance.now() - t0) / 1000;

    trackedPids = [...new Set([...s0.map((p) => p.pid), ...s1.map((p) => p.pid)])];

    const cpu0ByPid = new Map(s0.map((p) => [p.pid, p.cpuSec]));
    let totalDeltaCpuSec = 0;
    let totalWsMb = 0;
    let totalHandleCount = 0;
    const perProcess = s1.map((p) => {
      const prev = cpu0ByPid.get(p.pid) ?? p.cpuSec;
      const d = Math.max(0, p.cpuSec - prev);
      totalDeltaCpuSec += d;
      totalWsMb += p.wsMb;
      totalHandleCount += Number(p.handleCount) || 0;
      return {
        pid: p.pid,
        name: p.name,
        deltaCpuSec: Number(d.toFixed(4)),
        singleCoreCpuPercent: Number(((d / elapsedSec) * 100).toFixed(3)),
        workingSetMb: p.wsMb,
        handleCount: Number(p.handleCount) || 0,
      };
    });

    const settledSingleCoreCpuPercent = Number(((totalDeltaCpuSec / elapsedSec) * 100).toFixed(3));
    const settledNormalizedCpuPercent = Number((settledSingleCoreCpuPercent / logicalCpus).toFixed(4));

    return {
      scenario: scenarioName,
      triggerMethod:
        scenarioName === 'minimized'
          ? 'settings.json + Win32 SW_MINIMIZE (zero CLI flags)'
          : 'settings.json + visible unfocused window via Shell_TrayWnd focus (zero CLI flags)',
      windowStateConfirmed: {
        visible: Boolean(stateRes.visible),
        iconic: Boolean(stateRes.iconic),
        unfocused: Boolean(stateRes.unfocused),
      },
      flags: [],
      logicalCpus,
      startupWaitMs: 5000,
      quietSettleMs: 8500,
      sampleWindowMs: Math.round(elapsedSec * 1000),
      totalDeltaCpuSec: Number(totalDeltaCpuSec.toFixed(4)),
      settledSingleCoreCpuPercent,
      settledNormalizedCpuPercent,
      settledWorkingSetMb: Number(totalWsMb.toFixed(1)),
      totalHandleCount,
      processes: perProcess,
      leakedPidsAfterExit: [],
    };
  } finally {
    try {
      if (child.pid) {
        execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
          timeout: 8000,
        });
      }
    } catch {}
    await sleep(1000);
    leakedPidsAfterExit = getAlivePids(trackedPids);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
    runStandaloneEcoScenario.lastLeakedPids = leakedPidsAfterExit;
  }
}

async function measureEcoPausedOutsidePlaywright(exePath) {
  if (process.platform !== 'win32') {
    return { skipped: true, reason: 'Windows Win32 process-tree CPU sampler required.' };
  }
  const packagedBinary = hashFileInfo(exePath);
  const minimized = await runStandaloneEcoScenario('minimized', exePath);
  minimized.leakedPidsAfterExit = runStandaloneEcoScenario.lastLeakedPids ?? [];

  const visibleIdle = await runStandaloneEcoScenario('visible-idle', exePath);
  visibleIdle.leakedPidsAfterExit = runStandaloneEcoScenario.lastLeakedPids ?? [];

  return {
    packagedBinary,
    activationConditions: [
      'window-minimized',
      'window-unfocused (pauseWhenUnfocused=true)',
      'on-battery (pauseOnBattery=true)',
      'reduced-motion',
      'performance-mode',
      'low-memory-mode',
    ],
    minimized,
    visibleIdle,
    leakedPidsAfterExit: [...new Set([...minimized.leakedPidsAfterExit, ...visibleIdle.leakedPidsAfterExit])],
  };
}

async function measureLaunch(label, userDataDir, opts = {}) {
  const launchArgs = [appRoot, ...(opts.extraArgs ?? [])];
  const start = performance.now();
  const app = await electron.launch({
    args: launchArgs,
    env: {
      ...process.env,
      TERMI_USER_DATA_DIR: userDataDir,
      ...(opts.env ?? {}),
    },
  });
  const rootPid = app.process()?.pid ?? 0;
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
    timeout: 20_000,
  });
  const readyMs = Math.round(performance.now() - start);
  await page.waitForTimeout(1400);

  const metrics = await page.evaluate(async () => {
    const diag = await window.termi.diagnostics.getMetrics();
    const sessions = (await window.termi.pty.list()).sessions;
    const renderer = document.querySelector('[data-testid="status-renderer"]')?.textContent?.trim() ?? 'unknown';
    const jsHeap = performance.memory
      ? Number((performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1))
      : null;
    return { diag, sessions, renderer, rendererJsHeapMb: jsHeap };
  });

  // Measure interactive input round-trip latency (5 samples of single-character echo)
  const sessionId = metrics.sessions[0].sessionId;
  const latencies = [];
  for (let i = 0; i < 5; i++) {
    const token = ['q', 'w', 'x', 'y', 'z'][i];
    const rtt = await page.evaluate(
      async ({ sid, ch }) => {
        return new Promise((resolve, reject) => {
          const t0 = performance.now();
          let buf = '';
          let lastPlain = '';
          const timer = setTimeout(() => {
            unsub();
            reject(new Error(`RTT timeout for ${ch}; seen=${JSON.stringify(lastPlain.slice(-80))}`));
          }, 5000);
          const decoder = new TextDecoder();
          const unsub = window.termi.pty.onData((evt) => {
            if (evt.sessionId !== sid) return;
            buf += evt.data instanceof Uint8Array ? decoder.decode(evt.data, { stream: true }) : evt.data;
            const plain = buf.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
            lastPlain = plain;
            if (plain.includes(ch)) {
              clearTimeout(timer);
              unsub();
              resolve(performance.now() - t0);
            }
          });
          void window.termi.pty.write(sid, ch);
        });
      },
      { sid: sessionId, ch: token }
    );
    latencies.push(Number(rtt.toFixed(2)));
    await page.waitForTimeout(80);
  }
  await page.evaluate((sid) => window.termi.pty.write(sid, '\x03'), sessionId);
  await page.waitForTimeout(250);

  // Measure PTY burst throughput (~423KB output burst)
  const runBurst = async (lineCount, markerToken) =>
    page.evaluate(
      async ({ sid, count, marker }) => {
        return new Promise((resolve, reject) => {
          let bytes = 0;
          let buf = '';
          const decoder = new TextDecoder();
          const t0 = performance.now();
          const timer = setTimeout(() => {
            unsub();
            reject(new Error(`Throughput timeout (${marker})`));
          }, 45000);

          const unsub = window.termi.pty.onData((evt) => {
            if (evt.sessionId !== sid) return;
            const chunkLen = evt.data instanceof Uint8Array ? evt.data.byteLength : evt.data.length;
            bytes += chunkLen;
            const text =
              evt.data instanceof Uint8Array ? decoder.decode(evt.data, { stream: true }) : evt.data;
            buf += text;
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

          const prefix = marker.slice(0, 8);
          const suffix = marker.slice(8);
          const cmd = `node -e "const s='0123456789abcdef'.repeat(4)+'\\n'; for(let i=0;i<${count};i++) process.stdout.write(s); console.log('${prefix}'+'${suffix}');"\r`;
          void window.termi.pty.write(sid, cmd);
        });
      },
      { sid: sessionId, count: lineCount, marker: markerToken }
    );

  const throughput = await runBurst(6400, '__TERMI_BENCH_END__');
  await page.waitForTimeout(250);
  // M7.2: 5 MB sustained log burst (80,000 lines * 65 bytes ≈ 5.2 MB)
  const throughput5Mb = opts.run5MbBurst ? await runBurst(80000, '__TERMI_5MB_DONE__') : undefined;

  // Optional 5-tab RAM footprint & open/close PTY PID + OS HandleCount + SFTP handle leak check
  let tabCycleCheck = undefined;
  let fiveTabWorkingSetMb = undefined;
  if (opts.runTabCycleCheck) {
    const before = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
    const osHandlesBefore = sampleProcessTreeHandlesWin32(rootPid);
    const initialPids = new Set(before.pty.ownedPids);
    for (let i = 0; i < 4; i++) {
      await page.click('[data-testid="btn-new-tab"]');
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(500);
    const fiveTabDiag = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
    const osHandlesFiveTabs = sampleProcessTreeHandlesWin32(rootPid);
    fiveTabWorkingSetMb = fiveTabDiag.totalWorkingSetMb;
    const spawnedDuringCycle = fiveTabDiag.pty.ownedPids.filter((pid) => !initialPids.has(pid));
    for (let i = 0; i < 4; i++) {
      const closeButtons = page.locator('.termi-tab-close');
      const count = await closeButtons.count();
      if (count > 1) {
        await closeButtons.nth(count - 1).click();
        await page.waitForTimeout(250);
      }
    }
    // Wait for OS handle teardown & GC settle after closing all 4 extra tabs
    await page.waitForTimeout(2500);
    const after = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
    const osHandlesAfter = sampleProcessTreeHandlesWin32(rootPid);
    const leakedClosedPtyPids = getAlivePids(spawnedDuringCycle);
    tabCycleCheck = {
      cycles: 4,
      totalTabsOpened: 5,
      beforeWorkingSetMb: before.totalWorkingSetMb,
      fiveTabWorkingSetMb,
      afterWorkingSetMb: after.totalWorkingSetMb,
      deltaMb: Number((after.totalWorkingSetMb - before.totalWorkingSetMb).toFixed(1)),
      activePtysAfter: after.pty.activeSessionCount,
      spawnedTabPids: spawnedDuringCycle,
      leakedClosedPtyPids,
      osHandleCountBefore: osHandlesBefore.totalHandleCount,
      osHandleCountFiveTabs: osHandlesFiveTabs.totalHandleCount,
      osHandleCountAfter: osHandlesAfter.totalHandleCount,
      osHandleDelta: osHandlesAfter.totalHandleCount - osHandlesBefore.totalHandleCount,
      sftpActiveHandlesBefore: before.sftp?.activeHandles ?? 0,
      sftpActiveHandlesAfter: after.sftp?.activeHandles ?? 0,
      sftpActiveProcessesAfter: after.sftp?.activeProcesses ?? 0,
    };
  }

  await page.waitForTimeout(1000);
  const postBurstDiag = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
  let idleDiag = postBurstDiag;
  let settledIdleCpuPercent = undefined;
  let settledIdleWorkingSetMb = undefined;
  if (opts.measureSettledIdle) {
    await page.waitForTimeout(8000);
    idleDiag = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
    settledIdleCpuPercent = idleDiag.totalCpuPercent;
    settledIdleWorkingSetMb = idleDiag.totalWorkingSetMb;
  }
  const ownedPidsBeforeClose = idleDiag.pty.ownedPids;
  const mainHeapMb = await app.evaluate(() => Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1)));
  await app.close();
  await sleep(600);
  const leakedPtyPidsAfterClose = getAlivePids(ownedPidsBeforeClose);

  const sortedLat = [...latencies].sort((a, b) => a - b);
  return {
    label,
    totalReadyMs: readyMs,
    windowReadyToShowMs: metrics.diag.startupTimings.windowReadyToShowMs,
    rendererEngine: metrics.renderer,
    initialWorkingSetMb: metrics.diag.totalWorkingSetMb,
    postBurstWorkingSetMb: postBurstDiag.totalWorkingSetMb,
    ...(settledIdleWorkingSetMb !== undefined ? { settledIdleWorkingSetMb } : {}),
    appHeapBreakdownMb: {
      mainNodeHeapMb: mainHeapMb,
      rendererJsHeapMb: metrics.rendererJsHeapMb,
    },
    postBurstCpuPercent: postBurstDiag.totalCpuPercent,
    ...(settledIdleCpuPercent !== undefined ? { settledIdleCpuPercent } : {}),
    idleCpuPercent: idleDiag.totalCpuPercent,
    processes: idleDiag.processes,
    inputEchoLatencyMs: {
      samples: latencies,
      medianMs: sortedLat[Math.floor(sortedLat.length / 2)],
      p95Ms: sortedLat[Math.min(sortedLat.length - 1, Math.ceil(sortedLat.length * 0.95) - 1)],
      minMs: sortedLat[0],
      maxMs: sortedLat[sortedLat.length - 1],
    },
    ptyThroughput: throughput,
    ...(throughput5Mb ? { ptyThroughput5Mb: throughput5Mb } : {}),
    backpressurePauseEvents: idleDiag.pty.backpressurePauseEvents,
    droppedOverflowBytes: idleDiag.pty.droppedOverflowBytes,
    sftpDiagnostics: idleDiag.sftp ?? null,
    leakedPtyPidsAfterClose,
    ...(fiveTabWorkingSetMb !== undefined ? { fiveTabWorkingSetMb } : {}),
    ...(tabCycleCheck ? { tabCycleCheck } : {}),
  };
}

async function main() {
  if (!fs.existsSync(packagedExePath)) {
    throw new Error(
      `Packaged binary missing: ${packagedExePath}. Run "corepack pnpm package:win:rc" before benchmarking.`
    );
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const dirDefault = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-bench-def-'));
  const dirWasm = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-bench-wasm-'));
  const dirLowMem = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-bench-low-'));
  try {
    const packagedBinary = hashFileInfo(packagedExePath);
    const playwrightHarnessBinary = hashFileInfo(electronExePath);
    const ecoPausedOutsidePlaywright = await measureEcoPausedOutsidePlaywright(packagedExePath);

    const cold = await measureLaunch('default-webgl-cold', dirDefault, {
      runTabCycleCheck: true,
      run5MbBurst: true,
      measureSettledIdle: true,
    });
    const warm = await measureLaunch('default-webgl-warm', dirDefault);
    const wasm = await measureLaunch('wasm-ghostty-vt', dirWasm, {
      extraArgs: ['--termi-wasm-engine'],
      run5MbBurst: true,
      measureSettledIdle: true,
    });
    const lightweight = await measureLaunch('lightweight-low-memory-dom', dirLowMem, {
      extraArgs: ['--termi-low-memory'],
      enableLightweightSettings: true,
    });

    const ecoMinPass =
      !ecoPausedOutsidePlaywright.skipped &&
      ecoPausedOutsidePlaywright.minimized.settledSingleCoreCpuPercent < 0.3;
    const ecoVisPass =
      !ecoPausedOutsidePlaywright.skipped &&
      ecoPausedOutsidePlaywright.visibleIdle.settledSingleCoreCpuPercent < 0.3;

    const thresholds = {
      ecoPausedMinimizedCpuUnder0_3: ecoMinPass,
      ecoPausedVisibleIdleCpuUnder0_3: ecoVisPass,
      ecoPausedCpuUnder0_3: ecoMinPass && ecoVisPass,
      webglEchoP50Under5ms: cold.inputEchoLatencyMs.medianMs <= 5,
      startupUnder1000ms: cold.windowReadyToShowMs < 1000,
      burst5MbZeroDrops: cold.droppedOverflowBytes === 0,
      zeroLeakedPtyPidsAndSftpHandles:
        cold.tabCycleCheck.leakedClosedPtyPids.length === 0 &&
        cold.leakedPtyPidsAfterClose.length === 0 &&
        cold.tabCycleCheck.sftpActiveHandlesAfter === 0 &&
        cold.tabCycleCheck.sftpActiveProcessesAfter === 0 &&
        ecoPausedOutsidePlaywright.leakedPidsAfterExit.length === 0,
      workingSetRamUnder200Mb:
        (cold.settledIdleWorkingSetMb ?? cold.initialWorkingSetMb) < 200,
    };

    const report = {
      measuredAt: new Date().toISOString(),
      version: '0.2.0',
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      packagedBinary,
      playwrightHarnessBinary,
      playwrightHarnessNote:
        'Packaged Termi.exe has RunAsNode and EnableNodeCliInspectArguments fuses disabled by design; Playwright CDP interactive echo/burst/5-tab checks use the matching Electron 45.8.2 dev harness, while standalone Eco · Paused runs directly on packaged Termi.exe.',
      ecoPausedOutsidePlaywright,
      cold,
      warm,
      wasm,
      lightweight,
      thresholds,
    };
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    try {
      fs.rmSync(dirDefault, { recursive: true, force: true });
      fs.rmSync(dirWasm, { recursive: true, force: true });
      fs.rmSync(dirLowMem, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
