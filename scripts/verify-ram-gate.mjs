import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * P5 GPU-Independent Merge-Blocking RAM & Steady-State Leak Gate.
 *
 * Blocks merge strictly on metrics Termi controls consistently across real-GPU
 * workstations and SwiftShader/WARP headless CI VMs:
 *   - Termi Private Working Set (initial): <= 196 MB
 *   - Termi Private Working Set (5-tab peak): <= 260 MB
 *   - Termi Private Working Set steady-state leak (Cycle 2 - Cycle 1): <= 20 MB
 *   - OS HandleCount delta & zero leaked PTY PIDs / SFTP handles
 *
 * Total Working Set and OS Shared Working Set (DLLs / SwiftShader / WARP) are
 * always measured, reported, and warned against the long-term <= 200 MB goal,
 * but do NOT cause false merge failures on GPU-less CI runners.
 */
export const DEFAULT_RAM_GATE_LIMITS = {
  maxTermiPrivateWsInitialMb: 196,
  maxTermiPrivateWsFiveTabMb: 260,
  maxTermiPrivateWsSteadyStateLeakMb: 20,
  maxOsHandleDelta: 150,
  longTermTotalWsGoalMb: 200,
};

function round1(val) {
  return Number(val.toFixed(1));
}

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

  const termiPrivateWsInitialMb = initMem?.termiPrivateWorkingSetMb ?? null;
  const termiPrivateWsFiveTabMb =
    tab.termiPrivateWsPeakMb ?? fiveMem?.termiPrivateWorkingSetMb ?? tab.termiPrivateWsFiveTabsMb ?? null;
  const termiPrivateWsAfterCycle1Mb = tab.termiPrivateWsAfterCycle1Mb ?? null;
  const termiPrivateWsAfterCycle2Mb = tab.termiPrivateWsAfterCycle2Mb ?? tab.termiPrivateWsAfterMb ?? null;
  const termiPrivateWsSteadyStateLeakMb =
    tab.termiPrivateWsSteadyStateLeakMb ??
    (termiPrivateWsAfterCycle1Mb !== null && termiPrivateWsAfterCycle2Mb !== null
      ? round1(termiPrivateWsAfterCycle2Mb - termiPrivateWsAfterCycle1Mb)
      : null);

  const totalWsInitialMb = cold.initialWorkingSetMb ?? null;
  const totalWsFiveTabMb = cold.fiveTabWorkingSetMb ?? tab.fiveTabWorkingSetMb ?? null;
  const totalWsAfterMb = tab.afterWorkingSetMb ?? null;
  const sharedWsInitialMb =
    tab.sharedWsInitialMb ??
    (totalWsInitialMb !== null && termiPrivateWsInitialMb !== null
      ? round1(Math.max(0, totalWsInitialMb - termiPrivateWsInitialMb))
      : null);
  const sharedWsFiveTabMb =
    tab.sharedWsFiveTabMb ??
    (totalWsFiveTabMb !== null && termiPrivateWsFiveTabMb !== null
      ? round1(Math.max(0, totalWsFiveTabMb - termiPrivateWsFiveTabMb))
      : null);
  const sharedWsAfterMb =
    tab.sharedWsAfterCycle2Mb ??
    (totalWsAfterMb !== null && termiPrivateWsAfterCycle2Mb !== null
      ? round1(Math.max(0, totalWsAfterMb - termiPrivateWsAfterCycle2Mb))
      : null);

  const metrics = {
    termiPrivateWsInitialMb,
    termiPrivateWsFiveTabMb,
    termiPrivateWsAfterCycle1Mb,
    termiPrivateWsAfterCycle2Mb,
    termiPrivateWsSteadyStateLeakMb,
    termiPrivateWsDeltaFromInitialMb: tab.termiPrivateWsDeltaMb ?? null,
    termiPrivateCommitInitialMb: initMem?.termiPrivateCommitMb ?? null,
    termiPrivateCommitFiveTabMb: fiveMem?.termiPrivateCommitMb ?? tab.termiPrivateCommitFiveTabsMb ?? null,
    totalWsInitialMb,
    totalWsFiveTabMb,
    totalWsAfterMb,
    sharedWsInitialMb,
    sharedWsFiveTabMb,
    sharedWsAfterMb,
    conptyWsInitialMb: initMem?.conptyWorkingSetMb ?? null,
    shellWsInitialMb: initMem?.shellWorkingSetMb ?? null,
    totalTreeWsInitialMb: initMem?.totalTreeWorkingSetMb ?? null,
    osHandleDelta: tab.osHandleDelta ?? null,
    osHandleSteadyStateDelta: tab.osHandleSteadyStateDelta ?? null,
    leakedClosedPtyPids: tab.leakedClosedPtyPids ?? [],
    leakedPtyPidsAfterClose: cold.leakedPtyPidsAfterClose ?? [],
    sftpActiveHandlesAfter: tab.sftpActiveHandlesAfter ?? 0,
    sftpActiveProcessesAfter: tab.sftpActiveProcessesAfter ?? 0,
  };

  // Hard merge-blocking checks (Termi-controlled Private WS, steady-state leak, OS handles & PIDs)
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

  if (metrics.termiPrivateWsSteadyStateLeakMb === null) {
    errors.push('Missing 2-cycle steady-state leak measurement (termiPrivateWsSteadyStateLeakMb).');
  } else if (metrics.termiPrivateWsSteadyStateLeakMb > limits.maxTermiPrivateWsSteadyStateLeakMb) {
    errors.push(
      `Steady-state Private WS leak (Cycle 2 - Cycle 1) +${metrics.termiPrivateWsSteadyStateLeakMb} MB exceeds CI ceiling +${limits.maxTermiPrivateWsSteadyStateLeakMb} MB.`
    );
  }

  if (metrics.osHandleDelta !== null && metrics.osHandleDelta > limits.maxOsHandleDelta) {
    errors.push(
      `5-tab OS HandleCount delta +${metrics.osHandleDelta} exceeds ceiling +${limits.maxOsHandleDelta}.`
    );
  }

  if (metrics.leakedClosedPtyPids.length > 0) {
    errors.push(`Leaked PTY PIDs after closing extra tabs: ${metrics.leakedClosedPtyPids.join(', ')}`);
  }

  if (metrics.leakedPtyPidsAfterClose.length > 0) {
    errors.push(`Leaked PTY PIDs after app close: ${metrics.leakedPtyPidsAfterClose.join(', ')}`);
  }

  if (metrics.sftpActiveHandlesAfter > 0 || metrics.sftpActiveProcessesAfter > 0) {
    errors.push(
      `Leaked SFTP resources after tab cycle: handles=${metrics.sftpActiveHandlesAfter}, processes=${metrics.sftpActiveProcessesAfter}`
    );
  }

  // Informational / long-term goal warnings (NOT merge-blocking on GPU-less SwiftShader/WARP VMs)
  if (totalWsInitialMb !== null && totalWsInitialMb > limits.longTermTotalWsGoalMb) {
    warnings.push(
      `Total Working Set (initial) ${totalWsInitialMb} MB (shared=${sharedWsInitialMb ?? '?'} MB) exceeds long-term <= ${limits.longTermTotalWsGoalMb} MB goal; tracked without blocking on OS/SwiftShader shared DLL pages.`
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
    process.exitCode = 1;
  } else {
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
      maxTermiPrivateWsSteadyStateLeakMb: numArg(
        '--max-steady-state-leak-mb',
        DEFAULT_RAM_GATE_LIMITS.maxTermiPrivateWsSteadyStateLeakMb
      ),
      maxOsHandleDelta: numArg('--max-os-handle-delta', DEFAULT_RAM_GATE_LIMITS.maxOsHandleDelta),
      longTermTotalWsGoalMb: DEFAULT_RAM_GATE_LIMITS.longTermTotalWsGoalMb,
    };

    const result = evaluateRamGate(report, limits);
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) {
      process.exitCode = 1;
    }
  }
}
