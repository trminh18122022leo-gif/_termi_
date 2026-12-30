import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluateElectronLifecycle,
  FALLBACK_ELECTRON_SCHEDULE,
} from '../../scripts/verify-electron-lifecycle.mjs';
import { scanEntriesForBannedPackages } from '../../scripts/verify-packaged-asar.mjs';
import { DEFAULT_RAM_GATE_LIMITS, evaluateRamGate } from '../../scripts/verify-ram-gate.mjs';

const rootDir = path.resolve(import.meta.dirname, '..', '..');

function loadJsYaml() {
  const require = createRequire(import.meta.url);
  const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
  const candidates = [rootDir];
  for (const name of fs.readdirSync(pnpmDir)) {
    if (name.startsWith('js-yaml@')) {
      candidates.push(path.join(pnpmDir, name, 'node_modules'));
    }
  }
  return require(require.resolve('js-yaml', { paths: candidates }));
}

function makeRamReport(overrides = {}) {
  return {
    cold: {
      initialWorkingSetMb: 423.5,
      fiveTabWorkingSetMb: 482.3,
      leakedPtyPidsAfterClose: [],
      memoryBreakdownMb: {
        initial: {
          termiWorkingSetMb: 424.0,
          termiPrivateWorkingSetMb: 170.3,
          termiSharedWorkingSetMb: 253.7,
          termiPrivateCommitMb: 357.0,
          conptyWorkingSetMb: 8.9,
          shellWorkingSetMb: 96.1,
          totalTreeWorkingSetMb: 529.0,
        },
        fiveTab: {
          termiWorkingSetMb: 482.0,
          termiPrivateWorkingSetMb: 225.1,
          termiSharedWorkingSetMb: 256.9,
          termiPrivateCommitMb: 541.3,
        },
      },
      tabCycleCheck: {
        cycles: 2,
        afterWorkingSetMb: 467.6,
        deltaMb: 43.6,
        termiPrivateWsFiveTabsMb: 225.1,
        termiPrivateWsPeakMb: 225.1,
        termiPrivateWsAfterCycle1Mb: 205.0,
        termiPrivateWsAfterCycle2Mb: 209.5,
        termiPrivateWsSteadyStateLeakMb: 4.5,
        termiPrivateWsAfterMb: 209.5,
        termiPrivateWsDeltaMb: 39.2,
        termiPrivateCommitFiveTabsMb: 541.3,
        sharedWsInitialMb: 253.7,
        sharedWsFiveTabMb: 256.9,
        sharedWsAfterCycle2Mb: 258.1,
        osHandleDelta: 51,
        osHandleSteadyStateDelta: 4,
        leakedClosedPtyPids: [],
        sftpActiveHandlesAfter: 0,
        sftpActiveProcessesAfter: 0,
      },
      ...overrides,
    },
  };
}

describe('P5 CI Gates — Electron Lifecycle, RAM Regression, Packaged ASAR & Workflow YAML', () => {
  it('passes active Electron 45.8.2 and detects EOL, near-EOL, warn window, and stale offline fallback', () => {
    const active = evaluateElectronLifecycle({
      electronVersion: '45.8.2',
      cycles: FALLBACK_ELECTRON_SCHEDULE.cycles,
      asOfDate: new Date('2026-12-28T00:00:00Z'),
      failWithinDays: 14,
      warnWithinDays: 45,
    });
    expect(active.ok).toBe(true);
    expect(active.status).toBe('PASS');
    expect(active.daysUntilEol).toBeGreaterThan(100);

    const eol = evaluateElectronLifecycle({
      electronVersion: '42.11.18',
      cycles: FALLBACK_ELECTRON_SCHEDULE.cycles,
      asOfDate: new Date('2026-12-28T00:00:00Z'),
    });
    expect(eol.ok).toBe(false);
    expect(eol.isEol).toBe(true);

    const nearEol = evaluateElectronLifecycle({
      electronVersion: '45.8.2',
      cycles: FALLBACK_ELECTRON_SCHEDULE.cycles,
      asOfDate: new Date('2027-04-20T00:00:00Z'),
      failWithinDays: 14,
    });
    expect(nearEol.ok).toBe(false);
    expect(nearEol.status).toBe('FAIL');

    const warn = evaluateElectronLifecycle({
      electronVersion: '45.8.2',
      cycles: FALLBACK_ELECTRON_SCHEDULE.cycles,
      asOfDate: new Date('2027-03-25T00:00:00Z'),
      failWithinDays: 14,
      warnWithinDays: 45,
    });
    expect(warn.ok).toBe(true);
    expect(warn.status).toBe('WARN');

    const staleFallback = evaluateElectronLifecycle({
      electronVersion: '45.8.2',
      cycles: FALLBACK_ELECTRON_SCHEDULE.cycles,
      asOfDate: new Date('2027-04-01T00:00:00Z'),
      dataSource: 'offline-fallback',
      snapshotDate: '2026-12-28',
      maxSnapshotAgeDays: 60,
    });
    expect(staleFallback.ok).toBe(false);
    expect(staleFallback.errors.join(' ')).toContain('days old');

    const outdatedPatch = evaluateElectronLifecycle({
      electronVersion: '45.8.1',
      cycles: FALLBACK_ELECTRON_SCHEDULE.cycles,
      asOfDate: new Date('2026-12-28T00:00:00Z'),
      checkLatestPatch: true,
      failOnOutdatedPatch: false,
    });
    expect(outdatedPatch.ok).toBe(true);
    expect(outdatedPatch.patchOutdated).toBe(true);
    expect(outdatedPatch.status).toBe('WARN');
  });

  it('passes valid 2-cycle baseline (even with SwiftShader shared WS) and fails on Private WS / steady-state leak / PTY leak', () => {
    const pass = evaluateRamGate(makeRamReport(), DEFAULT_RAM_GATE_LIMITS);
    expect(pass.ok).toBe(true);
    expect(pass.warnings.length).toBeGreaterThan(0);

    // GPU-less VM simulation: SwiftShader/WARP inflates Total/Shared WS to 599.5 MB while Private WS & steady-state leak stay clean
    const swiftShaderPass = evaluateRamGate(
      makeRamReport({
        fiveTabWorkingSetMb: 599.5,
        tabCycleCheck: {
          ...makeRamReport().cold.tabCycleCheck,
          termiPrivateWsAfterCycle1Mb: 208.0,
          termiPrivateWsAfterCycle2Mb: 210.9,
          termiPrivateWsSteadyStateLeakMb: 2.9,
          sharedWsFiveTabMb: 373.6,
          deltaMb: 128.9,
        },
      }),
      DEFAULT_RAM_GATE_LIMITS
    );
    expect(swiftShaderPass.ok).toBe(true);
    expect(swiftShaderPass.metrics?.sharedWsFiveTabMb).toBe(373.6);

    const badPriv = evaluateRamGate(
      makeRamReport({
        memoryBreakdownMb: {
          initial: { termiPrivateWorkingSetMb: 240, termiWorkingSetMb: 424 },
          fiveTab: { termiPrivateWorkingSetMb: 250 },
        },
      }),
      DEFAULT_RAM_GATE_LIMITS
    );
    expect(badPriv.ok).toBe(false);
    expect(badPriv.errors.join(' ')).toContain('Private Working Set (initial)');

    const badPeak = evaluateRamGate(
      makeRamReport({
        tabCycleCheck: {
          ...makeRamReport().cold.tabCycleCheck,
          termiPrivateWsPeakMb: 295.0,
        },
      }),
      DEFAULT_RAM_GATE_LIMITS
    );
    expect(badPeak.ok).toBe(false);
    expect(badPeak.errors.join(' ')).toContain('Private Working Set (5 tabs)');

    const badSteadyLeak = evaluateRamGate(
      makeRamReport({
        tabCycleCheck: {
          ...makeRamReport().cold.tabCycleCheck,
          termiPrivateWsAfterCycle1Mb: 200.0,
          termiPrivateWsAfterCycle2Mb: 228.5,
          termiPrivateWsSteadyStateLeakMb: 28.5,
          leakedClosedPtyPids: [99999],
        },
      }),
      DEFAULT_RAM_GATE_LIMITS
    );
    expect(badSteadyLeak.ok).toBe(false);
    expect(badSteadyLeak.errors.join(' ')).toContain('Steady-state Private WS leak');
    expect(badSteadyLeak.errors.join(' ')).toContain('99999');

    // Negative CLI check: verify-ram-gate.mjs exits 1 on steady-state leak > 20 MB
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-ram-gate-neg-'));
    try {
      const badReportPath = path.join(tmpDir, 'bad-ram.json');
      fs.writeFileSync(
        badReportPath,
        JSON.stringify(
          makeRamReport({
            tabCycleCheck: {
              ...makeRamReport().cold.tabCycleCheck,
              termiPrivateWsAfterCycle1Mb: 195.0,
              termiPrivateWsAfterCycle2Mb: 222.0,
              termiPrivateWsSteadyStateLeakMb: 27.0,
            },
          })
        ),
        'utf8'
      );
      const cli = spawnSync(
        process.execPath,
        [path.join(rootDir, 'scripts', 'verify-ram-gate.mjs'), '--report', badReportPath],
        { cwd: rootDir, encoding: 'utf8' }
      );
      expect(cli.status).toBe(1);
      expect(cli.stdout).toContain('exceeds CI ceiling +20 MB');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('detects banned dev-only/build-only packages inside packaged ASAR entries', () => {
    const clean = ['/package.json', '/dist/main/index.cjs', '/node_modules/node-pty/lib/index.js'];
    expect(scanEntriesForBannedPackages(clean)).toEqual([]);

    const dirty = [
      '/node_modules/tar/index.js',
      '/node_modules/extract-zip/index.js',
      '/node_modules/caniuse-lite/data/agents.js',
    ];
    const hits = scanEntriesForBannedPackages(dirty);
    expect(hits.map((h) => h.package).sort()).toEqual(['caniuse-lite', 'extract-zip', 'tar']);
  });

  it('parses all GitHub workflow YAML files and verifies required P5 merge-blocking gates', () => {
    const yaml = loadJsYaml();
    const workflowsDir = path.join(rootDir, '.github', 'workflows');
    const files = ['ci-windows.yml', 'weekly-security-check.yml', 'ci.yml', 'security-audit.yml'];

    for (const file of files) {
      const content = fs.readFileSync(path.join(workflowsDir, file), 'utf8');
      const parsed = yaml.load(content);
      expect(parsed).toBeTruthy();
      expect(typeof parsed).toBe('object');
      expect(parsed.jobs).toBeTruthy();
    }

    const ciWin = fs.readFileSync(path.join(workflowsDir, 'ci-windows.yml'), 'utf8');
    for (const token of [
      'corepack pnpm --filter @termi/desktop exec install-electron',
      'GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}',
      "createRequire(path.resolve('apps/desktop/package.json'))('electron')",
      'corepack pnpm audit --prod',
      'corepack pnpm audit',
      'verify-electron-lifecycle.mjs',
      'corepack pnpm build',
      'corepack pnpm typecheck',
      'corepack pnpm test',
      'corepack pnpm test:e2e',
      'verify-conpty.mjs --mode workspace',
      'verify-conpty.mjs --mode packaged',
      'verify-conpty.mjs --mode appx',
      'corepack pnpm verify:fuses',
      'verify-packaged-asar.mjs',
      'verify-sbom-and-licenses.mjs',
      'benchmark.mjs --mode ram-gate',
      'verify-ram-gate.mjs',
      'node-version: 24',
    ]) {
      expect(ciWin).toContain(token);
    }
    expect(ciWin).not.toContain("-Filter 'electron@*'");

    const weekly = fs.readFileSync(path.join(workflowsDir, 'weekly-security-check.yml'), 'utf8');
    expect(weekly).toContain("cron: '0 3 * * 1'");
    expect(weekly).toContain("ELECTRON_SKIP_BINARY_DOWNLOAD: '1'");
    expect(weekly).toContain('--offline-policy fail');
    expect(weekly).toContain('--check-latest-patch');
    expect(weekly).toContain('corepack pnpm audit --prod');
    expect(weekly).toContain('corepack pnpm audit');
    expect(weekly).toContain('node scripts/sync-conpty.mjs');
    expect(weekly).toContain('verify-sbom-and-licenses.mjs');

    const parsedWeekly = yaml.load(weekly);
    const weeklyInstallStep = parsedWeekly.jobs['weekly-security-check'].steps.find(
      (step) => step.name === 'Install dependencies (frozen lockfile)'
    );
    expect(weeklyInstallStep?.env?.ELECTRON_SKIP_BINARY_DOWNLOAD).toBe('1');
  });
});
