import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ELECTRON_LIFECYCLE_API_URL = 'https://endoflife.date/api/electron.json';

/**
 * Verified offline fallback snapshot captured from endoflife.date/api/electron.json
 * and official Electron release timelines. Only used when `--offline-policy=fallback`
 * and the network request fails. Fails automatically if snapshot age exceeds 60 days.
 */
export const FALLBACK_ELECTRON_SCHEDULE = {
  snapshotDate: '2026-12-28',
  source: ELECTRON_LIFECYCLE_API_URL,
  maxAgeDays: 60,
  cycles: [
    {
      cycle: '45',
      releaseDate: '2026-10-20',
      eol: '2027-04-27',
      latest: '45.8.2',
      latestReleaseDate: '2026-12-18',
      chromeVersion: 'M156',
      nodeVersion: '24',
    },
    {
      cycle: '44',
      releaseDate: '2026-08-24',
      eol: '2027-03-02',
      latest: '44.13.3',
      latestReleaseDate: '2026-12-18',
      chromeVersion: 'M152',
      nodeVersion: '24',
    },
    {
      cycle: '43',
      releaseDate: '2026-06-30',
      eol: '2026-12-15',
      latest: '43.10.1',
      latestReleaseDate: '2026-12-09',
      chromeVersion: 'M150',
      nodeVersion: '24',
    },
    {
      cycle: '42',
      releaseDate: '2026-05-05',
      eol: '2026-10-20',
      latest: '42.11.18',
      latestReleaseDate: '2026-10-16',
      chromeVersion: 'M148',
      nodeVersion: '24',
    },
  ],
};

function parseSemver(ver) {
  const clean = String(ver ?? '').trim().replace(/^[^0-9]*/, '');
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(clean);
  if (!m) return null;
  return {
    raw: clean,
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ?? null,
  };
}

function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  return 0;
}

function diffDaysUtc(laterDate, earlierDate) {
  const utcLater = Date.UTC(laterDate.getUTCFullYear(), laterDate.getUTCMonth(), laterDate.getUTCDate());
  const utcEarlier = Date.UTC(earlierDate.getUTCFullYear(), earlierDate.getUTCMonth(), earlierDate.getUTCDate());
  return Math.round((utcLater - utcEarlier) / (24 * 60 * 60 * 1000));
}

function parseIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function evaluateElectronLifecycle({
  electronVersion,
  cycles,
  asOfDate = new Date(),
  failWithinDays = 14,
  warnWithinDays = 45,
  checkLatestPatch = false,
  failOnOutdatedPatch = false,
  dataSource = 'live',
  snapshotDate = null,
  maxSnapshotAgeDays = FALLBACK_ELECTRON_SCHEDULE.maxAgeDays,
}) {
  const errors = [];
  const warnings = [];
  const parsed = parseSemver(electronVersion);

  if (!parsed) {
    return {
      ok: false,
      status: 'FAIL',
      electronVersion,
      dataSource,
      errors: [`Invalid Electron version string: "${electronVersion}"`],
      warnings,
    };
  }

  if (dataSource === 'offline-fallback') {
    const snap = parseIsoDate(snapshotDate);
    if (!snap) {
      errors.push('Offline fallback schedule is missing a valid snapshotDate.');
    } else {
      const ageDays = diffDaysUtc(asOfDate, snap);
      if (ageDays > maxSnapshotAgeDays) {
        errors.push(
          `Offline fallback Electron schedule (${snapshotDate}) is ${ageDays} days old (max allowed: ${maxSnapshotAgeDays} days).`
        );
      } else {
        warnings.push(
          `Using offline fallback Electron schedule snapshot from ${snapshotDate} (${ageDays}d old).`
        );
      }
    }
  }

  if (!Array.isArray(cycles) || cycles.length === 0) {
    errors.push('Electron lifecycle schedule dataset is empty.');
    return {
      ok: false,
      status: 'FAIL',
      electronVersion: parsed.raw,
      major: parsed.major,
      dataSource,
      errors,
      warnings,
    };
  }

  const entry = cycles.find((c) => String(c.cycle) === String(parsed.major));
  if (!entry) {
    errors.push(
      `Electron major cycle ${parsed.major} (${parsed.raw}) was not found in lifecycle dataset (${dataSource}).`
    );
    return {
      ok: false,
      status: 'FAIL',
      electronVersion: parsed.raw,
      major: parsed.major,
      dataSource,
      errors,
      warnings,
    };
  }

  let daysUntilEol = null;
  let isEol = false;
  if (entry.eol === true) {
    isEol = true;
    errors.push(`Electron ${parsed.raw} (cycle ${entry.cycle}) is already EOL.`);
  } else if (typeof entry.eol === 'string') {
    const eolDate = parseIsoDate(entry.eol);
    if (!eolDate) {
      errors.push(`Invalid EOL date "${entry.eol}" for Electron cycle ${entry.cycle}.`);
    } else {
      daysUntilEol = diffDaysUtc(eolDate, asOfDate);
      if (daysUntilEol <= 0) {
        isEol = true;
        errors.push(
          `Electron ${parsed.raw} (cycle ${entry.cycle}) reached EOL on ${entry.eol} (${Math.abs(daysUntilEol)} days ago).`
        );
      } else if (daysUntilEol <= failWithinDays) {
        errors.push(
          `Electron ${parsed.raw} (cycle ${entry.cycle}) reaches EOL on ${entry.eol} (only ${daysUntilEol} days remaining; fail threshold <= ${failWithinDays} days).`
        );
      } else if (daysUntilEol <= warnWithinDays) {
        warnings.push(
          `Electron ${parsed.raw} (cycle ${entry.cycle}) reaches EOL on ${entry.eol} (${daysUntilEol} days remaining; warn threshold <= ${warnWithinDays} days).`
        );
      }
    }
  }

  let patchOutdated = false;
  const latestInCycle = entry.latest ? parseSemver(entry.latest) : null;
  if (checkLatestPatch && latestInCycle && compareSemver(parsed, latestInCycle) < 0) {
    patchOutdated = true;
    const msg = `Newer Electron patch available in cycle ${entry.cycle}: installed ${parsed.raw} -> latest ${latestInCycle.raw} (released ${entry.latestReleaseDate ?? 'unknown'}).`;
    if (failOnOutdatedPatch) {
      errors.push(msg);
    } else {
      warnings.push(msg);
    }
  }

  const newestMajor = cycles
    .map((c) => Number(c.cycle))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => b - a)[0];

  const status = errors.length > 0 ? 'FAIL' : warnings.length > 0 ? 'WARN' : 'PASS';
  return {
    ok: errors.length === 0,
    status,
    electronVersion: parsed.raw,
    cycle: String(entry.cycle),
    latestInCycle: entry.latest ?? null,
    newestStableCycle: Number.isFinite(newestMajor) ? String(newestMajor) : null,
    chromeVersion: entry.chromeVersion ?? null,
    nodeVersion: entry.nodeVersion ?? null,
    eolDate: entry.eol ?? null,
    daysUntilEol,
    isEol,
    patchOutdated,
    dataSource,
    asOfDate: asOfDate.toISOString().slice(0, 10),
    errors,
    warnings,
  };
}

async function fetchElectronSchedule(timeoutMs = 10_000) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(ELECTRON_LIFECYCLE_API_URL, {
        headers: { Accept: 'application/json', 'User-Agent': 'termi-ci-lifecycle-check' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const data = await res.json();
      if (!Array.isArray(data) || data.length === 0) {
        throw new Error('Unexpected empty JSON array from endoflife.date');
      }
      return data;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error('Failed to fetch Electron lifecycle schedule');
}

function getArg(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  await runCli();
}

async function runCli() {
  const rootDir = process.cwd();
  const desktopPkgPath = path.resolve(rootDir, getArg('--pkg', 'apps/desktop/package.json'));
  const offlinePolicy = getArg('--offline-policy', 'fallback');
  const failWithinDays = Number(getArg('--fail-within-days', '14'));
  const warnWithinDays = Number(getArg('--warn-within-days', '45'));
  const checkLatestPatch = hasFlag('--check-latest-patch');
  const failOnOutdatedPatch = hasFlag('--fail-on-outdated-patch');
  const overrideVersion = getArg('--override-version', '');
  const asOfArg = getArg('--as-of', '');
  const asOfDate = asOfArg ? parseIsoDate(asOfArg) ?? new Date() : new Date();

  if (!['fallback', 'fail'].includes(offlinePolicy)) {
    console.error(`[verify-electron-lifecycle] Invalid --offline-policy "${offlinePolicy}". Expected: fallback | fail`);
    process.exitCode = 1;
    return;
  }

  let electronVersion = overrideVersion;
  if (!electronVersion) {
    const pkg = JSON.parse(fs.readFileSync(desktopPkgPath, 'utf8'));
    electronVersion = pkg.devDependencies?.electron ?? pkg.dependencies?.electron ?? '';
  }

  let cycles;
  let dataSource = 'live';
  let snapshotDate = null;
  try {
    cycles = await fetchElectronSchedule();
  } catch (err) {
    if (offlinePolicy === 'fail') {
      console.error(
        JSON.stringify(
          {
            ok: false,
            status: 'FAIL',
            electronVersion,
            dataSource: 'offline-error',
            errors: [`Failed to fetch ${ELECTRON_LIFECYCLE_API_URL} with --offline-policy=fail: ${err.message}`],
            warnings: [],
          },
          null,
          2
        )
      );
      process.exitCode = 1;
      return;
    }
    cycles = FALLBACK_ELECTRON_SCHEDULE.cycles;
    dataSource = 'offline-fallback';
    snapshotDate = FALLBACK_ELECTRON_SCHEDULE.snapshotDate;
  }

  const result = evaluateElectronLifecycle({
    electronVersion,
    cycles,
    asOfDate,
    failWithinDays,
    warnWithinDays,
    checkLatestPatch,
    failOnOutdatedPatch,
    dataSource,
    snapshotDate,
  });

  console.log(JSON.stringify(result, null, 2));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = [
      '### Electron Lifecycle Check',
      `- **Status:** \`${result.status}\` (\`dataSource: ${result.dataSource}\`)`,
      `- **Installed:** \`${result.electronVersion}\` (cycle \`${result.cycle ?? '?'}\`, latest in cycle \`${result.latestInCycle ?? '?'}\`, newest cycle \`${result.newestStableCycle ?? '?'}\`)`,
      `- **EOL:** \`${result.eolDate ?? 'unknown'}\` (${result.daysUntilEol ?? '?'} days remaining)`,
      ...result.warnings.map((w) => `- **Warning:** ${w}`),
      ...result.errors.map((e) => `- **Error:** ${e}`),
      '',
    ];
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'), 'utf8');
  }

  if (!result.ok) {
    process.exitCode = 1;
  }
}
