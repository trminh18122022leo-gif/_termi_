import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { _electron as electron } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const rootPkgMeta = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
const desktopPkgMeta = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
const appVersion = String(rootPkgMeta.version || '1.0.0');
const electronVersion = String(desktopPkgMeta.devDependencies?.electron || '45.8.3');
const require = createRequire(path.join(appRoot, 'package.json'));
const electronExePath = require('electron');
const packagedExePath = path.resolve(process.cwd(), 'release', 'win-unpacked', 'Termi.exe');
const modeIdx = process.argv.indexOf('--mode');
const benchMode = modeIdx >= 0 && process.argv[modeIdx + 1] ? process.argv[modeIdx + 1] : 'full';
if (!['full', 'ram-gate'].includes(benchMode)) {
  console.error(`[benchmark] Unsupported --mode "${benchMode}". Expected: full | ram-gate`);
  process.exit(1);
}
const outIdx = process.argv.indexOf('--out');
const outPath = path.resolve(
  process.cwd(),
  outIdx >= 0 && process.argv[outIdx + 1]
    ? process.argv[outIdx + 1]
    : benchMode === 'ram-gate'
      ? 'reports/ram-gate.json'
      : 'reports/benchmarks.json'
);

function makeRealTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
}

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

async function waitForPidsToExit(pids, maxWaitMs = 3000) {
  const deadline = Date.now() + maxWaitMs;
  let alive = getAlivePids(pids);
  while (alive.length > 0 && Date.now() < deadline) {
    await sleep(250);
    alive = getAlivePids(alive);
  }
  return alive;
}

function readPtyHostMetaPid(userDataDir) {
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

function collectExtraPtyPids(diag, userDataDir) {
  const pids = [];
  if (Number.isInteger(diag?.pty?.hostPid) && diag.pty.hostPid > 0) {
    pids.push(diag.pty.hostPid);
  }
  if (Array.isArray(diag?.pty?.ownedPids)) {
    for (const pid of diag.pty.ownedPids) {
      if (Number.isInteger(pid) && pid > 0) pids.push(pid);
    }
  }
  if (userDataDir) {
    pids.push(...readPtyHostMetaPid(userDataDir));
  }
  return [...new Set(pids)];
}

function sampleProcessTreeWin32(rootPid, extraPids = []) {
  const seeds = [...new Set([rootPid, ...extraPids].filter((p) => Number.isInteger(p) && p > 0))];
  if (seeds.length === 0) return [];
  const seedLiteral = seeds.join(',');
  const ps = `
$seeds = @(${seedLiteral})
$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize
$byParent = @{}
foreach ($p in $all) {
  $pp = [int]$p.ParentProcessId
  if (-not $byParent.ContainsKey($pp)) { $byParent[$pp] = @() }
  $byParent[$pp] += $p
}
$queue = New-Object System.Collections.Queue
$seen = @{}
foreach ($s in $seeds) {
  if (-not $seen.ContainsKey($s)) {
    $queue.Enqueue($s)
    $seen[$s] = $true
  }
}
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
$privateWsByPid = @{}
if ($treeIds.Count -gt 0) {
  $perfRows = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction SilentlyContinue | Where-Object { $seen.ContainsKey([int]$_.IDProcess) })
  if ($perfRows.Count -eq 0) {
    Start-Sleep -Milliseconds 250
    $perfRows = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction SilentlyContinue | Where-Object { $seen.ContainsKey([int]$_.IDProcess) })
  }
  if ($perfRows.Count -lt $treeIds.Count) {
    $rawRows = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process -ErrorAction SilentlyContinue | Where-Object { $seen.ContainsKey([int]$_.IDProcess) })
    foreach ($rr in $rawRows) {
      $rid = [int]$rr.IDProcess
      if (-not $privateWsByPid.ContainsKey($rid) -and $rr.WorkingSetPrivate) {
        $privateWsByPid[$rid] = [double]$rr.WorkingSetPrivate
      }
    }
  }
  foreach ($pr in $perfRows) {
    if ($pr.WorkingSetPrivate) {
      $privateWsByPid[[int]$pr.IDProcess] = [double]$pr.WorkingSetPrivate
    }
  }
}
$rows = @()
foreach ($id in $treeIds) {
  $gp = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($gp) {
    $pws = if ($privateWsByPid.ContainsKey($id)) { $privateWsByPid[$id] } else { 0 }
    $rows += [pscustomobject]@{
      pid = $id
      name = $gp.ProcessName
      cpuSec = [double]$gp.TotalProcessorTime.TotalSeconds
      wsMb = [math]::Round(($gp.WorkingSet64 / 1MB), 1)
      privateWsMb = [math]::Round(($pws / 1MB), 1)
      privateCommitMb = [math]::Round(($gp.PrivateMemorySize64 / 1MB), 1)
      handleCount = [int]$gp.HandleCount
    }
  }
}
$rows | ConvertTo-Json -Compress
`;
  const raw = execFileSync('powershell.exe', ['-NoLogo', '-NonInteractive', '-NoProfile', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 35000,
  }).trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function classifyProcessRole(procName) {
  const n = String(procName ?? '').toLowerCase();
  if (n === 'termi' || n === 'electron' || n === 'termi-pty-host') return 'termi';
  if (n === 'openconsole' || n === 'conhost') return 'conpty';
  return 'shell';
}

function summarizeMemoryBreakdown(rows) {
  const round1 = (v) => Number(v.toFixed(1));
  let termiWs = 0;
  let termiPws = 0;
  let termiCommit = 0;
  let conptyWs = 0;
  let conptyPws = 0;
  let conptyCommit = 0;
  let shellWs = 0;
  let shellPws = 0;
  let shellCommit = 0;
  let totalHandles = 0;
  for (const r of rows) {
    const ws = Number(r.wsMb) || 0;
    const pws = Number(r.privateWsMb) || 0;
    const commit = Number(r.privateCommitMb) || 0;
    totalHandles += Number(r.handleCount) || 0;
    const role = classifyProcessRole(r.name);
    if (role === 'termi') {
      termiWs += ws;
      termiPws += pws;
      termiCommit += commit;
    } else if (role === 'conpty') {
      conptyWs += ws;
      conptyPws += pws;
      conptyCommit += commit;
    } else {
      shellWs += ws;
      shellPws += pws;
      shellCommit += commit;
    }
  }
  return {
    termiWorkingSetMb: round1(termiWs),
    termiPrivateWorkingSetMb: round1(termiPws),
    termiSharedWorkingSetMb: round1(Math.max(0, termiWs - termiPws)),
    termiPrivateCommitMb: round1(termiCommit),
    conptyWorkingSetMb: round1(conptyWs),
    conptyPrivateWorkingSetMb: round1(conptyPws),
    conptyPrivateCommitMb: round1(conptyCommit),
    shellWorkingSetMb: round1(shellWs),
    shellPrivateWorkingSetMb: round1(shellPws),
    shellPrivateCommitMb: round1(shellCommit),
    totalTreeWorkingSetMb: round1(termiWs + conptyWs + shellWs),
    totalTreePrivateWorkingSetMb: round1(termiPws + conptyPws + shellPws),
    totalTreePrivateCommitMb: round1(termiCommit + conptyCommit + shellCommit),
    totalHandleCount: totalHandles,
    processCount: rows.length,
    processes: rows.map((p) => ({
      pid: p.pid,
      name: p.name,
      role: classifyProcessRole(p.name),
      workingSetMb: Number(p.wsMb) || 0,
      privateWorkingSetMb: Number(p.privateWsMb) || 0,
      privateCommitMb: Number(p.privateCommitMb) || 0,
      handleCount: Number(p.handleCount) || 0,
    })),
  };
}

function sampleProcessTreeSnapshotWin32(rootPid, extraPids = []) {
  if (process.platform !== 'win32' || (!Number.isInteger(rootPid) || rootPid <= 0) && extraPids.length === 0) {
    return summarizeMemoryBreakdown([]);
  }
  return summarizeMemoryBreakdown(sampleProcessTreeWin32(rootPid, extraPids));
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
  const userDataDir = makeRealTempDir(`termi-bench-eco-${scenarioName}-`);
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

    const hostPids = readPtyHostMetaPid(userDataDir);
    const t0 = performance.now();
    const s0 = sampleProcessTreeWin32(child.pid, hostPids);
    await sleep(15_000);
    const hostPids1 = [...new Set([...hostPids, ...readPtyHostMetaPid(userDataDir)])];
    const s1 = sampleProcessTreeWin32(child.pid, hostPids1);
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
        role: classifyProcessRole(p.name),
        deltaCpuSec: Number(d.toFixed(4)),
        singleCoreCpuPercent: Number(((d / elapsedSec) * 100).toFixed(3)),
        workingSetMb: p.wsMb,
        privateWorkingSetMb: Number(p.privateWsMb) || 0,
        privateCommitMb: Number(p.privateCommitMb) || 0,
        handleCount: Number(p.handleCount) || 0,
      };
    });

    const memoryBreakdownMb = summarizeMemoryBreakdown(s1);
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
      memoryBreakdownMb,
      totalHandleCount,
      processes: perProcess,
      leakedPidsAfterExit: [],
    };
  } finally {
    const remainingHostPids = readPtyHostMetaPid(userDataDir);
    try {
      if (child.pid) {
        execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
          timeout: 8000,
        });
      }
    } catch {}
    for (const hpid of remainingHostPids) {
      try {
        execFileSync('taskkill.exe', ['/PID', String(hpid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
          timeout: 5000,
        });
      } catch {}
    }
    await sleep(1000);
    leakedPidsAfterExit = getAlivePids([...new Set([...trackedPids, ...remainingHostPids])]);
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
    timeout: 45_000,
  });
  const initPtyDeadline = Date.now() + 15_000;
  while (Date.now() < initPtyDeadline) {
    const cnt = await page.evaluate(async () => (await window.termi.pty.list()).sessions.length);
    if (cnt >= 1) break;
    await page.waitForTimeout(250);
  }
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
  const initialMemory = sampleProcessTreeSnapshotWin32(rootPid, collectExtraPtyPids(metrics.diag, userDataDir));

  let latencies = [];
  let throughput = undefined;
  let throughput5Mb = undefined;

  if (!opts.skipInteractiveBench) {
    // Measure interactive input round-trip latency (5 samples of single-character echo)
    const sessionId = metrics.sessions[0].sessionId;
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

    throughput = await runBurst(6400, '__TERMI_BENCH_END__');
    await page.waitForTimeout(250);
    // M7.2: 5 MB sustained log burst (80,000 lines * 65 bytes ≈ 5.2 MB)
    throughput5Mb = opts.run5MbBurst ? await runBurst(80000, '__TERMI_5MB_DONE__') : undefined;
  }

  // 2-cycle steady-state 5-tab RAM footprint & open/close PTY PID + OS HandleCount + SFTP leak check
  // Cycle 1 warms up Chromium/V8 allocators and GPU shader/glyph atlas caches.
  // Cycle 2 measures steady-state linear leak (afterCycle2 - afterCycle1).
  let tabCycleCheck = undefined;
  let fiveTabWorkingSetMb = undefined;
  let fiveTabMemory = undefined;
  let afterTabCycleMemory = undefined;
  if (opts.runTabCycleCheck) {
    const runSingleCycle = async (knownInitialPids) => {
      for (let i = 0; i < 4; i++) {
        await page.click('[data-testid="btn-new-tab"]');
        await page.waitForTimeout(300);
      }
      const openDeadline = Date.now() + 25_000;
      while (Date.now() < openDeadline) {
        const cnt = await page.evaluate(async () => (await window.termi.pty.list()).sessions.length);
        if (cnt >= 5) break;
        await page.waitForTimeout(250);
      }
      await page.waitForTimeout(1000);
      const peakDiag = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
      const peakMem = sampleProcessTreeSnapshotWin32(rootPid, collectExtraPtyPids(peakDiag, userDataDir));
      const spawnedPids = peakDiag.pty.ownedPids.filter((pid) => !knownInitialPids.has(pid));

      for (let i = 0; i < 4; i++) {
        const closeButtons = page.locator('.termi-tab-close');
        const count = await closeButtons.count();
        if (count > 1) {
          await closeButtons.nth(count - 1).click();
          await page.waitForTimeout(250);
        }
      }
      const closeDeadline = Date.now() + 15_000;
      while (Date.now() < closeDeadline) {
        const cnt = await page.evaluate(async () => (await window.termi.pty.list()).sessions.length);
        if (cnt <= 1) break;
        await page.waitForTimeout(250);
      }
      // Wait for OS handle teardown & deterministic V8 GC settle after closing all 4 extra tabs
      await page.waitForTimeout(1500);
      try {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('HeapProfiler.collectGarbage');
        await page.waitForTimeout(500);
        await cdp.send('HeapProfiler.collectGarbage');
        await cdp.detach();
      } catch {
        // Ignore if CDP GC is unavailable
      }
      await page.waitForTimeout(2000);
      const afterDiag = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
      const afterMem = sampleProcessTreeSnapshotWin32(rootPid, collectExtraPtyPids(afterDiag, userDataDir));
      const leakedPids = await waitForPidsToExit(spawnedPids, 3000);
      return { peakDiag, peakMem, spawnedPids, afterDiag, afterMem, leakedPids };
    };

    const round1 = (v) => Number(v.toFixed(1));
    const before = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
    const osMemBefore = sampleProcessTreeSnapshotWin32(rootPid, collectExtraPtyPids(before, userDataDir));
    const initialPids = new Set(before.pty.ownedPids);

    // Cycle 1: warmup
    const cycle1 = await runSingleCycle(initialPids);
    // Cycle 2: steady-state leak check
    const cycle2 = await runSingleCycle(initialPids);

    fiveTabMemory =
      cycle2.peakMem.termiPrivateWorkingSetMb >= cycle1.peakMem.termiPrivateWorkingSetMb
        ? cycle2.peakMem
        : cycle1.peakMem;
    fiveTabWorkingSetMb = Math.max(cycle1.peakDiag.totalWorkingSetMb, cycle2.peakDiag.totalWorkingSetMb);
    afterTabCycleMemory = cycle2.afterMem;
    const after = cycle2.afterDiag;
    const allSpawnedPids = [...new Set([...cycle1.spawnedPids, ...cycle2.spawnedPids])];
    const leakedClosedPtyPids = [...new Set([...cycle1.leakedPids, ...cycle2.leakedPids])];

    tabCycleCheck = {
      cycles: 2,
      tabsPerCycle: 4,
      totalTabsOpened: 9,
      beforeWorkingSetMb: before.totalWorkingSetMb,
      fiveTabWorkingSetMb,
      afterWorkingSetMb: after.totalWorkingSetMb,
      deltaMb: round1(after.totalWorkingSetMb - before.totalWorkingSetMb),
      termiWsBeforeMb: osMemBefore.termiWorkingSetMb,
      termiWsFiveTabsMb: fiveTabMemory.termiWorkingSetMb,
      termiWsAfterCycle1Mb: cycle1.afterMem.termiWorkingSetMb,
      termiWsAfterCycle2Mb: cycle2.afterMem.termiWorkingSetMb,
      termiWsSteadyStateLeakMb: round1(cycle2.afterMem.termiWorkingSetMb - cycle1.afterMem.termiWorkingSetMb),
      termiWsAfterMb: afterTabCycleMemory.termiWorkingSetMb,
      termiWsDeltaMb: round1(afterTabCycleMemory.termiWorkingSetMb - osMemBefore.termiWorkingSetMb),
      termiPrivateWsBeforeMb: osMemBefore.termiPrivateWorkingSetMb,
      termiPrivateWsFiveTabsMb: fiveTabMemory.termiPrivateWorkingSetMb,
      termiPrivateWsPeakCycle1Mb: cycle1.peakMem.termiPrivateWorkingSetMb,
      termiPrivateWsPeakCycle2Mb: cycle2.peakMem.termiPrivateWorkingSetMb,
      termiPrivateWsPeakMb: Math.max(
        cycle1.peakMem.termiPrivateWorkingSetMb,
        cycle2.peakMem.termiPrivateWorkingSetMb
      ),
      termiPrivateWsAfterCycle1Mb: cycle1.afterMem.termiPrivateWorkingSetMb,
      termiPrivateWsAfterCycle2Mb: cycle2.afterMem.termiPrivateWorkingSetMb,
      termiPrivateWsSteadyStateLeakMb: round1(
        cycle2.afterMem.termiPrivateWorkingSetMb - cycle1.afterMem.termiPrivateWorkingSetMb
      ),
      termiPrivateWsAfterMb: afterTabCycleMemory.termiPrivateWorkingSetMb,
      termiPrivateWsDeltaMb: round1(
        afterTabCycleMemory.termiPrivateWorkingSetMb - osMemBefore.termiPrivateWorkingSetMb
      ),
      termiPrivateCommitBeforeMb: osMemBefore.termiPrivateCommitMb,
      termiPrivateCommitFiveTabsMb: fiveTabMemory.termiPrivateCommitMb,
      termiPrivateCommitAfterCycle1Mb: cycle1.afterMem.termiPrivateCommitMb,
      termiPrivateCommitAfterCycle2Mb: cycle2.afterMem.termiPrivateCommitMb,
      termiPrivateCommitSteadyStateLeakMb: round1(
        cycle2.afterMem.termiPrivateCommitMb - cycle1.afterMem.termiPrivateCommitMb
      ),
      termiPrivateCommitAfterMb: afterTabCycleMemory.termiPrivateCommitMb,
      termiPrivateCommitDeltaMb: round1(
        afterTabCycleMemory.termiPrivateCommitMb - osMemBefore.termiPrivateCommitMb
      ),
      sharedWsInitialMb: osMemBefore.termiSharedWorkingSetMb,
      sharedWsFiveTabMb: fiveTabMemory.termiSharedWorkingSetMb,
      sharedWsAfterCycle1Mb: cycle1.afterMem.termiSharedWorkingSetMb,
      sharedWsAfterCycle2Mb: cycle2.afterMem.termiSharedWorkingSetMb,
      activePtysAfter: after.pty.activeSessionCount,
      spawnedTabPids: allSpawnedPids,
      leakedClosedPtyPids,
      osHandleCountBefore: osMemBefore.totalHandleCount,
      osHandleCountFiveTabs: fiveTabMemory.totalHandleCount,
      osHandleCountAfterCycle1: cycle1.afterMem.totalHandleCount,
      osHandleCountAfterCycle2: cycle2.afterMem.totalHandleCount,
      osHandleSteadyStateDelta: cycle2.afterMem.totalHandleCount - cycle1.afterMem.totalHandleCount,
      osHandleCountAfter: afterTabCycleMemory.totalHandleCount,
      osHandleDelta: afterTabCycleMemory.totalHandleCount - osMemBefore.totalHandleCount,
      sftpActiveHandlesBefore: before.sftp?.activeHandles ?? 0,
      sftpActiveHandlesAfter: after.sftp?.activeHandles ?? 0,
      sftpActiveProcessesAfter: after.sftp?.activeProcesses ?? 0,
    };
  }

  await page.waitForTimeout(1000);
  const postBurstDiag = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
  const postBurstMemory = sampleProcessTreeSnapshotWin32(rootPid, collectExtraPtyPids(postBurstDiag, userDataDir));
  let idleDiag = postBurstDiag;
  let settledIdleMemory = undefined;
  let settledIdleCpuPercent = undefined;
  let settledIdleWorkingSetMb = undefined;
  if (opts.measureSettledIdle) {
    await page.waitForTimeout(8000);
    idleDiag = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
    settledIdleMemory = sampleProcessTreeSnapshotWin32(rootPid, collectExtraPtyPids(idleDiag, userDataDir));
    settledIdleCpuPercent = idleDiag.totalCpuPercent;
    settledIdleWorkingSetMb = idleDiag.totalWorkingSetMb;
  }
  const ownedPidsBeforeClose = collectExtraPtyPids(idleDiag, userDataDir);
  const mainHeapMb = await app.evaluate(() => Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1)));
  await app.close();
  await sleep(600);
  const leakedPtyPidsAfterClose = await waitForPidsToExit(ownedPidsBeforeClose, 3000);

  const sortedLat = [...latencies].sort((a, b) => a - b);
  return {
    label,
    totalReadyMs: readyMs,
    windowReadyToShowMs: metrics.diag.startupTimings.windowReadyToShowMs,
    rendererEngine: metrics.renderer,
    initialWorkingSetMb: metrics.diag.totalWorkingSetMb,
    initialPrivateMb: metrics.diag.totalPrivateMb ?? null,
    postBurstWorkingSetMb: postBurstDiag.totalWorkingSetMb,
    ...(settledIdleWorkingSetMb !== undefined ? { settledIdleWorkingSetMb } : {}),
    memoryBreakdownMb: {
      initial: initialMemory,
      ...(fiveTabMemory ? { fiveTab: fiveTabMemory } : {}),
      ...(afterTabCycleMemory ? { afterTabCycle: afterTabCycleMemory } : {}),
      postBurst: postBurstMemory,
      ...(settledIdleMemory ? { settledIdle: settledIdleMemory } : {}),
    },
    appHeapBreakdownMb: {
      mainNodeHeapMb: mainHeapMb,
      rendererJsHeapMb: metrics.rendererJsHeapMb,
    },
    postBurstCpuPercent: postBurstDiag.totalCpuPercent,
    ...(settledIdleCpuPercent !== undefined ? { settledIdleCpuPercent } : {}),
    idleCpuPercent: idleDiag.totalCpuPercent,
    processes: idleDiag.processes,
    ...(sortedLat.length > 0
      ? {
          inputEchoLatencyMs: {
            samples: latencies,
            medianMs: sortedLat[Math.floor(sortedLat.length / 2)],
            p95Ms: sortedLat[Math.min(sortedLat.length - 1, Math.ceil(sortedLat.length * 0.95) - 1)],
            minMs: sortedLat[0],
            maxMs: sortedLat[sortedLat.length - 1],
          },
        }
      : {}),
    ...(throughput ? { ptyThroughput: throughput } : {}),
    ...(throughput5Mb ? { ptyThroughput5Mb: throughput5Mb } : {}),
    backpressurePauseEvents: idleDiag.pty.backpressurePauseEvents,
    droppedOverflowBytes: idleDiag.pty.droppedOverflowBytes,
    sftpDiagnostics: idleDiag.sftp ?? null,
    leakedPtyPidsAfterClose,
    ...(fiveTabWorkingSetMb !== undefined ? { fiveTabWorkingSetMb } : {}),
    ...(tabCycleCheck ? { tabCycleCheck } : {}),
  };
}

function seedSettingsJson(userDataDir, settingsObj) {
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(path.join(userDataDir, 'settings.json'), JSON.stringify(settingsObj, null, 2), 'utf8');
}

async function main() {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const dirDefault = makeRealTempDir('termi-bench-def-');
  const dirWasm = makeRealTempDir('termi-bench-wasm-');
  const dirLowMem = makeRealTempDir('termi-bench-low-');
  seedSettingsJson(dirWasm, {
    performanceMode: false,
    terminal: { rendererPreference: 'wasm' },
  });
  seedSettingsJson(dirLowMem, {
    performanceMode: true,
    backdropMaterial: 'none',
    retroEffect: false,
    terminal: { rendererPreference: 'dom', scrollback: 1000 },
  });
  try {
    const playwrightHarnessBinary = hashFileInfo(electronExePath);
    const packagedBinary = fs.existsSync(packagedExePath) ? hashFileInfo(packagedExePath) : null;

    if (benchMode === 'ram-gate') {
      const cold = await measureLaunch('ram-gate-webgl', dirDefault, {
        skipInteractiveBench: true,
        runTabCycleCheck: true,
      });
      const report = {
        mode: 'ram-gate',
        measuredAt: new Date().toISOString(),
        version: appVersion,
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version,
        packagedBinary,
        playwrightHarnessBinary,
        cold,
        thresholds: {
          zeroLeakedPtyPidsAndSftpHandles:
            cold.tabCycleCheck.leakedClosedPtyPids.length === 0 &&
            cold.leakedPtyPidsAfterClose.length === 0 &&
            cold.tabCycleCheck.sftpActiveHandlesAfter === 0 &&
            cold.tabCycleCheck.sftpActiveProcessesAfter === 0,
          workingSetRamUnder200Mb: cold.initialWorkingSetMb < 200,
          termiPrivateWorkingSetUnder200Mb:
            cold.memoryBreakdownMb.initial.termiPrivateWorkingSetMb < 200,
        },
      };
      fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    if (!fs.existsSync(packagedExePath)) {
      throw new Error(
        `Packaged binary missing: ${packagedExePath}. Run "corepack pnpm package:win:rc" before benchmarking.`
      );
    }
    const ecoPausedOutsidePlaywright = await measureEcoPausedOutsidePlaywright(packagedExePath);

    const cold = await measureLaunch('default-webgl-cold', dirDefault, {
      runTabCycleCheck: true,
      run5MbBurst: true,
      measureSettledIdle: true,
    });
    const warm = await measureLaunch('default-webgl-warm', dirDefault);
    const wasm = await measureLaunch('wasm-ghostty-vt', dirWasm, {
      run5MbBurst: true,
      measureSettledIdle: true,
    });
    const lightweight = await measureLaunch('lightweight-low-memory-dom', dirLowMem, {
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
      mode: 'full',
      measuredAt: new Date().toISOString(),
      version: appVersion,
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      packagedBinary,
      playwrightHarnessBinary,
      playwrightHarnessNote:
        `Packaged Termi.exe has RunAsNode and EnableNodeCliInspectArguments fuses disabled by design; Playwright CDP interactive echo/burst/5-tab checks use the matching Electron ${electronVersion} dev harness, while standalone Eco · Paused runs directly on packaged Termi.exe.`,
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
