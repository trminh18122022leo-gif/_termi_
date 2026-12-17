import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { _electron as electron } from '@playwright/test';

const appRoot = path.resolve(process.cwd(), 'apps', 'desktop');
const outPath = path.resolve(process.cwd(), 'reports', 'benchmarks.json');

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
    const token = `L${i}`;
    const rtt = await page.evaluate(
      async ({ sid, ch }) => {
        return new Promise((resolve, reject) => {
          const t0 = performance.now();
          let buf = '';
          const timer = setTimeout(() => {
            unsub();
            reject(new Error('RTT timeout'));
          }, 5000);
          const decoder = new TextDecoder();
          const unsub = window.termi.pty.onData((evt) => {
            if (evt.sessionId !== sid) return;
            buf += evt.data instanceof Uint8Array ? decoder.decode(evt.data, { stream: true }) : evt.data;
            if (buf.includes(ch)) {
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

  // Optional 5-cycle tab open/close memory-leak check
  let tabCycleCheck = undefined;
  if (opts.runTabCycleCheck) {
    const before = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
    for (let c = 0; c < 4; c++) {
      await page.click('[data-testid="btn-new-tab"]');
      await page.waitForTimeout(350);
      const closeButtons = page.locator('.termi-tab-close');
      const count = await closeButtons.count();
      if (count > 1) {
        await closeButtons.nth(count - 1).click();
        await page.waitForTimeout(250);
      }
    }
    await page.waitForTimeout(600);
    const after = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
    tabCycleCheck = {
      cycles: 4,
      beforeWorkingSetMb: before.totalWorkingSetMb,
      afterWorkingSetMb: after.totalWorkingSetMb,
      deltaMb: Number((after.totalWorkingSetMb - before.totalWorkingSetMb).toFixed(1)),
      activePtysAfter: after.pty.activeSessionCount,
    };
  }

  await page.waitForTimeout(1000);
  const idleDiag = await page.evaluate(async () => window.termi.diagnostics.getMetrics());
  const mainHeapMb = await app.evaluate(() => Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1)));
  await app.close();

  const sortedLat = [...latencies].sort((a, b) => a - b);
  return {
    label,
    totalReadyMs: readyMs,
    windowReadyToShowMs: metrics.diag.startupTimings.windowReadyToShowMs,
    rendererEngine: metrics.renderer,
    initialWorkingSetMb: metrics.diag.totalWorkingSetMb,
    postBurstWorkingSetMb: idleDiag.totalWorkingSetMb,
    appHeapBreakdownMb: {
      mainNodeHeapMb: mainHeapMb,
      rendererJsHeapMb: metrics.rendererJsHeapMb,
    },
    idleCpuPercent: idleDiag.totalCpuPercent,
    processes: idleDiag.processes,
    inputEchoLatencyMs: {
      samples: latencies,
      medianMs: sortedLat[Math.floor(sortedLat.length / 2)],
      minMs: sortedLat[0],
      maxMs: sortedLat[sortedLat.length - 1],
    },
    ptyThroughput: throughput,
    ...(throughput5Mb ? { ptyThroughput5Mb: throughput5Mb } : {}),
    backpressurePauseEvents: idleDiag.pty.backpressurePauseEvents,
    droppedOverflowBytes: idleDiag.pty.droppedOverflowBytes,
    ...(tabCycleCheck ? { tabCycleCheck } : {}),
  };
}

async function main() {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const dirDefault = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-bench-def-'));
  const dirLowMem = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-bench-low-'));
  try {
    const cold = await measureLaunch('default-webgl-cold', dirDefault, {
      runTabCycleCheck: true,
      run5MbBurst: true,
    });
    const warm = await measureLaunch('default-webgl-warm', dirDefault);
    const lightweight = await measureLaunch('lightweight-low-memory-dom', dirLowMem, {
      extraArgs: ['--termi-low-memory'],
      enableLightweightSettings: true,
    });
    const report = {
      measuredAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      cold,
      warm,
      lightweight,
    };
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    try {
      fs.rmSync(dirDefault, { recursive: true, force: true });
      fs.rmSync(dirLowMem, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
