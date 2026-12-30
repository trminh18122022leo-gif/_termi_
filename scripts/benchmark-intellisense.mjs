import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appRoot = path.resolve(repoRoot, 'apps', 'desktop');
const outPath = path.resolve(repoRoot, 'reports', 'benchmarks-phase2.json');

function percentile(arr, p) {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

async function main() {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p2-bench-'));

  const app = await electron.launch({
    args: [appRoot],
    env: { ...process.env, TERMI_USER_DATA_DIR: userDataDir },
  });

  try {
    const page = await app.firstWindow();
    await page.waitForSelector('[data-testid="termi-app"][data-initialized="true"]', {
      timeout: 20_000,
    });
    await page.waitForTimeout(1500);

    // cd into repo root so real Git repo + real package.json + real paths are benchmarked
    const sessions = await page.evaluate(async () => (await window.termi.pty.list()).sessions);
    const sid = sessions[0].sessionId;

    await page.evaluate(async ({ sessionId, targetCwd }) => {
      const escapedCwd = targetCwd.replace(/'/g, "''");
      return new Promise((resolve) => {
        const decoder = new TextDecoder();
        let buf = '';
        const unsub = window.termi.pty.onData((e) => {
          if (e.sessionId !== sessionId) return;
          buf += typeof e.data === 'string' ? e.data : decoder.decode(e.data, { stream: true });
          if (buf.includes('BENCH_READY')) {
            unsub();
            resolve(true);
          }
        });
        void window.termi.pty.write(sessionId, `Set-Location '${escapedCwd}'; echo BENCH_READY\r`);
      });
    }, { sessionId: sid, targetCwd: repoRoot });
    await page.waitForTimeout(500);

    const workloads = [
      'gi',
      'git ',
      'git ch',
      'git status --',
      'pnpm run ',
      'pnpm run b',
      'docker co',
      'Get-ChildItem -',
      'cd packages/',
      'echo $env:PA',
    ];

    // Measure uncached IPC round-trip (pass 1) and cached IPC round-trip (pass 2 & 3)
    const results = await page.evaluate(
      async ({ sessionId, queries }) => {
        const uncachedIpcMs = [];
        const cachedIpcMs = [];
        let seq = 100;

        // Pass 1: uncached
        for (const q of queries) {
          seq += 1;
          const t0 = performance.now();
          const res = await window.termi.intellisense.query({
            sessionId,
            requestId: `bench-u-${seq}`,
            sequenceId: seq,
            commandLine: q,
            cursorIndex: q.length,
            triggerKind: 'character',
          });
          uncachedIpcMs.push({
            query: q,
            ipcMs: Number((performance.now() - t0).toFixed(2)),
            engineMs: res.elapsedMs,
            items: res.items.length,
            cacheHit: res.cacheHit,
          });
        }

        // Pass 2 & 3: cached
        for (let pass = 0; pass < 2; pass++) {
          for (const q of queries) {
            seq += 1;
            const t0 = performance.now();
            const res = await window.termi.intellisense.query({
              sessionId,
              requestId: `bench-c-${pass}-${seq}`,
              sequenceId: seq,
              commandLine: q,
              cursorIndex: q.length,
              triggerKind: 'character',
            });
            cachedIpcMs.push({
              query: q,
              ipcMs: Number((performance.now() - t0).toFixed(2)),
              engineMs: res.elapsedMs,
              items: res.items.length,
              cacheHit: res.cacheHit,
            });
          }
        }

        const engineMetrics = await window.termi.intellisense.getMetrics();
        const diag = await window.termi.diagnostics.getMetrics();
        return { uncachedIpcMs, cachedIpcMs, engineMetrics, diag };
      },
      { sessionId: sid, queries: workloads }
    );

    const uIpc = results.uncachedIpcMs.map((r) => r.ipcMs);
    const cIpc = results.cachedIpcMs.map((r) => r.ipcMs);

    const report = {
      measuredAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      cwd: repoRoot,
      summary: {
        uncachedIpcP50Ms: percentile(uIpc, 50),
        uncachedIpcP95Ms: percentile(uIpc, 95),
        cachedIpcP50Ms: percentile(cIpc, 50),
        cachedIpcP95Ms: percentile(cIpc, 95),
        engineP50Ms: results.engineMetrics.p50LatencyMs,
        engineP95Ms: results.engineMetrics.p95LatencyMs,
        engineCachedP50Ms: results.engineMetrics.cachedP50LatencyMs,
        engineUncachedP50Ms: results.engineMetrics.uncachedP50LatencyMs,
        totalWorkingSetMb: results.diag.totalWorkingSetMb,
        idleCpuPercent: results.diag.totalCpuPercent,
      },
      uncachedSamples: results.uncachedIpcMs,
      engineMetrics: results.engineMetrics,
    };

    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await app.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
