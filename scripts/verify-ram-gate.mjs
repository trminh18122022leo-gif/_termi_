import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * P5 Merge-Blocking Regression Ceilings (~15% headroom above real P5 baseline
 * measured 2026-12-28 on Electron 45.8.2 + WebGL2 + ConPTY 1.25.261221001).
 *
 * Distinct from the long-term optimization target:
 *   - Termi Private Working Set (Task Manager metric): ALREADY 170.3 MB (<= 200 MB).
 *   - Total Working Set (shared Chromium/OS DLLs): 423.5 MB (long-term target <= 200 MB).
 */
export const DEFAULT_RAM_GATE_LIMITS = {
  maxTermiPrivateWsInitialMb: 196,
  maxTermiPrivateWsFiveTabMb: 260,
  maxTotalWsInitialMb: 490,
  maxTotalWsFiveTabMb: 560,
  maxTermiPrivateWsLeakMb: 48,
  maxTotalWsLeakMb: 55,
  maxOsHandleDelta: 150,
  longTermTotalWsGoalMb: 200,
};

export function evaluateRamGate(report, limits = DEFAULT_RAM_GATE_LIMITS) {
  const errors = [];
  const warnings = [];
  const cold = report?.cold;
  const tab = cold?.tabCycleCheck;
  const initMem = cold?.memoryBreakdownMb?.initial;
  const fiveMem = cold?.memoryBreakdownMb?.fiveTab;

  if (!cold || !tab) {
    return {
      ok: false,
      status: 'FAIL',
      errors: ['RAM gate report is missing required cold or tabCycleCheck measurements.'],
      warnings,
      metrics: null,
      limits,
    };
  }

  const metrics = {
    termiPrivateWsInitialMb: initMem?.termiPrivateWorkingSetMb ?? null,
    termiPrivateWsFiveTabMb: fiveMem?.termiPrivateWorkingSetMb ?? tab.termiPrivateWsFiveTabsMb ?? null,
    termiPrivateWsAfterMb: tab.termiPrivateWsAfterMb ?? null,
    termiPrivateWsDeltaMb: tab.termiPrivateWsDeltaMb ?? null,
    termiPrivateCommitInitialMb: initMem?.termiPrivateCommitMb ?? null,
    termiPrivateCommitFiveTabMb: fiveMem?.termiPrivateCommitMb ?? tab.termiPrivateCommitFiveTabsMb ?? null,
    totalWsInitialMb: cold.initialWorkingSetMb ?? null,
    totalWsFiveTabMb: cold.fiveTabWorkingSetMb ?? tab.fiveTabWorkingSetMb ?? null,
    totalWsDeltaMb: tab.deltaMb ?? null,
    conptyWsInitialMb: initMem?.conptyWorkingSetMb ?? null,
    shellWsInitialMb: initMem?.shellWorkingSetMb ?? null,
    totalTreeWsInitialMb: initMem?.totalTreeWorkingSetMb ?? null,
    osHandleDelta: tab.osHandleDelta ?? null,
    leakedClosedPtyPids: tab.leakedClosedPtyPids ?? [],
    leakedPtyPidsAfterClose: cold.leakedPtyPidsAfterClose ?? [],
    sftpActiveHandlesAfter: tab.sftpActiveHandlesAfter ?? 0,
    sftpActiveProcessesAfter: tab.sftpActiveProcessesAfter ?? 0,
  };

  if (metrics.termiPrivateWsInitialMb === null) {
    errors.push('Missing Termi Private Working Set measurement (initial).');
  } else if (metrics.termiPrivateWsInitialMb > limits.maxTermiPrivateWsInitialMb) {
    errors.push(
      `Termi Private Working Set (initial) ${metrics.termiPrivateWsInitialMb} MB exceeds CI ceiling ${limits.maxTermiPrivateWsInitialMb} MB.`
    );
  }

  if (metrics.termiPrivateWsFiveTabMb === null) {
    errors.push('Missing Termi Private Working Set measurement (5 tabs).');
  } else if (metrics.termiPrivateWsFiveTabMb > limits.maxTermiPrivateWsFiveTabMb) {
    errors.push(
      `Termi Private Working Set (5 tabs) ${metrics.termiPrivateWsFiveTabMb} MB exceeds CI ceiling ${limits.maxTermiPrivateWsFiveTabMb} MB.`
    );
  }

  if (metrics.totalWsInitialMb === null) {
    errors.push('Missing total Working Set measurement (initial).');
  } else if (metrics.totalWsInitialMb > limits.maxTotalWsInitialMb) {
    errors.push(
      `Total Working Set (initial) ${metrics.totalWsInitialMb} MB exceeds CI ceiling ${limits.maxTotalWsInitialMb} MB.`
    );
  } else if (metrics.totalWsInitialMb > limits.longTermTotalWsGoalMb) {
    warnings.push(
      `Total Working Set (initial) ${metrics.totalWsInitialMb} MB is within P5 CI regression ceiling (${limits.maxTotalWsInitialMb} MB) but still above long-term <= ${limits.longTermTotalWsGoalMb} MB goal.`
    );
  }

  if (metrics.totalWsFiveTabMb !== null && metrics.totalWsFiveTabMb > limits.maxTotalWsFiveTabMb) {
    errors.push(
      `Total Working Set (5 tabs) ${metrics.totalWsFiveTabMb} MB exceeds CI ceiling ${limits.maxTotalWsFiveTabMb} MB.`
    );
  }

  if (metrics.termiPrivateWsDeltaMb !== null && metrics.termiPrivateWsDeltaMb > limits.maxTermiPrivateWsLeakMb) {
    errors.push(
      `5-tab Termi Private Working Set delta +${metrics.termiPrivateWsDeltaMb} MB exceeds leak ceiling +${limits.maxTermiPrivateWsLeakMb} MB.`
    );
  }

  if (metrics.totalWsDeltaMb !== null && metrics.totalWsDeltaMb > limits.maxTotalWsLeakMb) {
    errors.push(
      `5-tab total Working Set delta +${metrics.totalWsDeltaMb} MB exceeds leak ceiling +${limits.maxTotalWsLeakMb} MB.`
    );
  }

  if (metrics.osHandleDelta !== null && metrics.osHandleDelta > limits.maxOsHandleDelta) {
    errors.push(
      `5-tab OS HandleCount delta +${metrics.osHandleDelta} exceeds ceiling +${limits.maxOsHandleDelta}.`
    );
  }

  if (metrics.leakedClosedPtyPids.length > 0) {
    errors.push(`Leaked PTY PIDs after closing 4 extra tabs: ${metrics.leakedClosedPtyPids.join(', ')}`);
  }

  if (metrics.leakedPtyPidsAfterClose.length > 0) {
    errors.push(`Leaked PTY PIDs after app close: ${metrics.leakedPtyPidsAfterClose.join(', ')}`);
  }

  if (metrics.sftpActiveHandlesAfter > 0 || metrics.sftpActiveProcessesAfter > 0) {
    errors.push(
      `Leaked SFTP resources after tab cycle: handles=${metrics.sftpActiveHandlesAfter}, processes=${metrics.sftpActiveProcessesAfter}`
    );
  }

  return {
    ok: errors.length === 0,
    status: errors.length === 0 ? (warnings.length > 0 ? 'PASS_WITH_LONG_TERM_WARNING' : 'PASS') : 'FAIL',
    metrics,
    limits,
    warnings,
    errors,
  };
}

function getArg(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const reportPath = path.resolve(process.cwd(), getArg('--report', 'reports/ram-gate.json'));
  if (!fs.existsSync(reportPath)) {
    console.error(`[verify-ram-gate] Report not found: ${reportPath}`);
    process.exit(1);
  }
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const numArg = (flag, fallback) => {
    const raw = getArg(flag, '');
    return raw !== '' ? Number(raw) : fallback;
  };
  const limits = {
    maxTermiPrivateWsInitialMb: numArg(
      '--max-termi-private-ws-mb',
      DEFAULT_RAM_GATE_LIMITS.maxTermiPrivateWsInitialMb
    ),
    maxTermiPrivateWsFiveTabMb: numArg(
      '--max-termi-private-ws-5tab-mb',
      DEFAULT_RAM_GATE_LIMITS.maxTermiPrivateWsFiveTabMb
    ),
    maxTotalWsInitialMb: numArg('--max-total-ws-mb', DEFAULT_RAM_GATE_LIMITS.maxTotalWsInitialMb),
    maxTotalWsFiveTabMb: numArg('--max-total-ws-5tab-mb', DEFAULT_RAM_GATE_LIMITS.maxTotalWsFiveTabMb),
    maxTermiPrivateWsLeakMb: numArg(
      '--max-private-leak-mb',
      DEFAULT_RAM_GATE_LIMITS.maxTermiPrivateWsLeakMb
    ),
    maxTotalWsLeakMb: numArg('--max-ws-leak-mb', DEFAULT_RAM_GATE_LIMITS.maxTotalWsLeakMb),
    maxOsHandleDelta: numArg('--max-os-handle-delta', DEFAULT_RAM_GATE_LIMITS.maxOsHandleDelta),
    longTermTotalWsGoalMb: DEFAULT_RAM_GATE_LIMITS.longTermTotalWsGoalMb,
  };

  const result = evaluateRamGate(report, limits);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    process.exit(1);
  }
}
