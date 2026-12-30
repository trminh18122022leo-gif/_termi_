import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ELECTRON_LIFECYCLE_API_URL = 'https://endoflife.date/api/electron.json';
export const ELECTRON_RELEASES_API_URL = 'https://releases.electronjs.org/releases.json';
export const NODEJS_SECURITY_WG_URL =
  'https://raw.githubusercontent.com/nodejs/security-wg/main/vuln/core/index.json';
export const OSV_QUERY_API_URL = 'https://api.osv.dev/v1/query';

/**
 * Verified offline fallback snapshot captured from endoflife.date/api/electron.json
 * and official Electron release timelines. Only used when `--offline-policy=fallback`
 * and the network request fails. Fails automatically if snapshot age exceeds 60 days.
 */
export const FALLBACK_ELECTRON_SCHEDULE = {
  snapshotDate: '2026-12-30',
  source: ELECTRON_LIFECYCLE_API_URL,
  maxAgeDays: 60,
  exactReleases: {
    '45.8.3': {
      date: '2026-12-29',
      chrome: '156.0.8078.159',
      node: '24.24.0',
      v8: '15.6.75.113-electron.c7ba4130c1049e77',
      modules: '150',
    },
    '45.8.2': {
      date: '2026-12-18',
      chrome: '156.0.8078.159',
      node: '24.24.0',
      v8: '15.6.75.113-electron.c7ba4130c1049e77',
      modules: '150',
    },
  },
  cycles: [
    {
      cycle: '45',
      releaseDate: '2026-10-20',
      eol: '2027-04-27',
      latest: '45.8.3',
      latestReleaseDate: '2026-12-29',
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

function matchSingleComparator(version, token) {
  const t = token.trim();
  if (!t || t === '*') return true;

  if (t.startsWith('^')) {
    const base = parseSemver(t.slice(1));
    if (!base) return false;
    if (compareSemver(version, base) < 0) return false;
    if (base.major > 0) return version.major === base.major;
    if (base.minor > 0) return version.major === 0 && version.minor === base.minor;
    return version.major === 0 && version.minor === 0 && version.patch === base.patch;
  }

  if (t.startsWith('~')) {
    const base = parseSemver(t.slice(1));
    if (!base) return false;
    if (compareSemver(version, base) < 0) return false;
    return version.major === base.major && version.minor === base.minor;
  }

  const wildcard = /^(\d+)\.(x|X|\*)(?:\.(x|X|\*))?$/.exec(t);
  if (wildcard) {
    return version.major === Number(wildcard[1]);
  }
  const minorWildcard = /^(\d+)\.(\d+)\.(x|X|\*)$/.exec(t);
  if (minorWildcard) {
    return version.major === Number(minorWildcard[1]) && version.minor === Number(minorWildcard[2]);
  }
  const majorOnly = /^(\d+)$/.exec(t);
  if (majorOnly) {
    return version.major === Number(majorOnly[1]);
  }

  const opMatch = /^(>=|<=|>|<|=)?\s*(v?\d+\.\d+\.\d+)$/.exec(t);
  if (!opMatch) return false;
  const op = opMatch[1] || '=';
  const target = parseSemver(opMatch[2]);
  if (!target) return false;
  const cmp = compareSemver(version, target);
  if (op === '>=') return cmp >= 0;
  if (op === '<=') return cmp <= 0;
  if (op === '>') return cmp > 0;
  if (op === '<') return cmp < 0;
  return cmp === 0;
}

/**
 * Zero-dependency SemVer range matcher supporting `||`, AND comparators,
 * wildcards (`24.x`, `24.22.x`, `*`), `^`, `~`, `>=`, `<=`, `>`, `<`, `=`.
 */
export function satisfiesSemverRange(versionStr, rangeStr) {
  const version = parseSemver(versionStr);
  if (!version) return false;
  const rawRange = String(rangeStr ?? '').trim();
  if (!rawRange) return false;
  if (rawRange === '*') return true;

  const orBranches = rawRange.split('||').map((s) => s.trim()).filter(Boolean);
  for (const branch of orBranches) {
    // Handle spaced comparators like `>= 24.0.0 < 24.24.0`
    const normalizedBranch = branch.replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1');
    const tokens = normalizedBranch.split(/\s+/).filter(Boolean);
    if (tokens.length > 0 && tokens.every((tok) => matchSingleComparator(version, tok))) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves exact embedded Chromium and Node.js versions for an Electron release
 * from the official releases.electronjs.org/releases.json feed.
 */
export function resolveElectronReleaseMetadata(electronVersion, releasesList) {
  const target = parseSemver(electronVersion);
  if (!target || !Array.isArray(releasesList)) return null;
  const entry = releasesList.find(
    (item) => String(item?.version ?? '').trim().replace(/^v/i, '') === target.raw
  );
  if (!entry) return null;
  return {
    version: target.raw,
    date: entry.date ?? null,
    chrome: entry.chrome ?? null,
    node: entry.node ?? null,
    v8: entry.v8 ?? null,
    modules: entry.modules ? String(entry.modules) : null,
  };
}

/**
 * Evaluates official nodejs/security-wg core/index.json advisories against an exact Node.js version.
 */
export function evaluateNodeSecurityWgAdvisories(nodeVersion, advisoryIndex) {
  const blockingCves = [];
  const warnings = [];
  if (!nodeVersion || !advisoryIndex || typeof advisoryIndex !== 'object') {
    return { blockingCves, warnings };
  }

  for (const [id, entry] of Object.entries(advisoryIndex)) {
    if (!entry || typeof entry !== 'object') continue;
    const vulnerableRange = String(entry.vulnerable ?? '').trim();
    if (!vulnerableRange || !satisfiesSemverRange(nodeVersion, vulnerableRange)) continue;

    const patchedRange = String(entry.patched ?? '').trim();
    if (patchedRange && satisfiesSemverRange(nodeVersion, patchedRange)) continue;

    const severity = String(entry.severity ?? 'unknown').toLowerCase();
    const cves = Array.isArray(entry.cve) && entry.cve.length > 0 ? entry.cve : [`NODE-WG-${id}`];
    const finding = {
      source: 'nodejs/security-wg',
      target: `node@${nodeVersion}`,
      ids: cves,
      severity,
      vulnerable: vulnerableRange,
      patched: patchedRange || 'none',
      summary: String(entry.description ?? '').slice(0, 180),
      ref: entry.ref ?? null,
    };

    if (severity === 'critical' || severity === 'high') {
      blockingCves.push(finding);
    } else {
      warnings.push(finding);
    }
  }

  return { blockingCves, warnings };
}

function scoreToSeverity(score) {
  if (!Number.isFinite(score)) return 'unknown';
  if (score >= 9.0) return 'critical';
  if (score >= 7.0) return 'high';
  if (score >= 4.0) return 'medium';
  if (score > 0) return 'low';
  return 'unknown';
}

function estimateCvssV3BaseScore(vector) {
  const m = /^CVSS:3\.[01]\//.exec(String(vector ?? '').trim());
  if (!m) return NaN;
  const parts = {};
  for (const seg of String(vector).split('/').slice(1)) {
    const [k, v] = seg.split(':');
    if (k && v) parts[k] = v;
  }
  const av = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }[parts.AV];
  const ac = { L: 0.77, H: 0.44 }[parts.AC];
  const scopeChanged = parts.S === 'C';
  const pr = scopeChanged
    ? { N: 0.85, L: 0.68, H: 0.5 }[parts.PR]
    : { N: 0.85, L: 0.62, H: 0.27 }[parts.PR];
  const ui = { N: 0.85, R: 0.62 }[parts.UI];
  const c = { N: 0, L: 0.22, H: 0.56 }[parts.C];
  const i = { N: 0, L: 0.22, H: 0.56 }[parts.I];
  const a = { N: 0, L: 0.22, H: 0.56 }[parts.A];
  if ([av, ac, pr, ui, c, i, a].some((v) => v === undefined)) return NaN;

  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  if (iss <= 0) return 0;
  const impact = scopeChanged
    ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15)
    : 6.42 * iss;
  const exploitability = 8.22 * av * ac * pr * ui;
  const raw = scopeChanged
    ? Math.min(1.08 * (impact + exploitability), 10)
    : Math.min(impact + exploitability, 10);
  return Math.ceil(raw * 10) / 10;
}

export function classifyOsvSeverity(vuln) {
  const dbSev = String(vuln?.database_specific?.severity ?? '').trim().toUpperCase();
  if (dbSev === 'CRITICAL') return 'critical';
  if (dbSev === 'HIGH') return 'high';
  if (dbSev === 'MODERATE' || dbSev === 'MEDIUM') return 'medium';
  if (dbSev === 'LOW') return 'low';

  if (Array.isArray(vuln?.severity)) {
    for (const s of vuln.severity) {
      const scoreStr = String(s?.score ?? '').trim();
      const numeric = Number(scoreStr);
      if (Number.isFinite(numeric) && scoreStr !== '') {
        return scoreToSeverity(numeric);
      }
      if (scoreStr.startsWith('CVSS:3.')) {
        const est = estimateCvssV3BaseScore(scoreStr);
        if (Number.isFinite(est)) return scoreToSeverity(est);
      }
    }
  }
  return 'unknown';
}

export function evaluateOsvVulnerabilities(targetLabel, vulns) {
  const blockingCves = [];
  const warnings = [];
  if (!Array.isArray(vulns)) return { blockingCves, warnings };

  for (const vuln of vulns) {
    if (!vuln || typeof vuln !== 'object') continue;
    const severity = classifyOsvSeverity(vuln);
    const ids = [vuln.id, ...(Array.isArray(vuln.aliases) ? vuln.aliases : [])].filter(Boolean);
    const finding = {
      source: 'osv.dev',
      target: targetLabel,
      ids,
      severity,
      summary: String(vuln.summary ?? vuln.details ?? '').slice(0, 180),
    };
    if (severity === 'critical' || severity === 'high') {
      blockingCves.push(finding);
    } else {
      warnings.push(finding);
    }
  }

  return { blockingCves, warnings };
}

export function evaluateRuntimeAdvisories({
  electronVersion,
  chromeVersion,
  nodeVersion,
  nodeSecurityWgIndex = null,
  osvByTarget = {},
  checkedAt = new Date().toISOString().slice(0, 10),
  sources = [],
}) {
  const blockingCves = [];
  const warnings = [];

  if (nodeSecurityWgIndex && nodeVersion) {
    const wg = evaluateNodeSecurityWgAdvisories(nodeVersion, nodeSecurityWgIndex);
    blockingCves.push(...wg.blockingCves);
    warnings.push(...wg.warnings);
  }

  const targets = [
    { key: 'electron', label: `electron@${electronVersion}` },
    { key: 'chromium', label: chromeVersion ? `chromium@${chromeVersion}` : 'chromium' },
    { key: 'node', label: nodeVersion ? `node@${nodeVersion}` : 'node' },
  ];
  for (const t of targets) {
    const vulns = osvByTarget[t.key];
    if (Array.isArray(vulns)) {
      const evaluated = evaluateOsvVulnerabilities(t.label, vulns);
      blockingCves.push(...evaluated.blockingCves);
      warnings.push(...evaluated.warnings);
    }
  }

  return {
    ok: blockingCves.length === 0,
    checkedAt,
    sources,
    counts: {
      blocking: blockingCves.length,
      nonBlocking: warnings.length,
    },
    blockingCves,
    warnings,
  };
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

async function fetchJson(url, { method = 'GET', body = null, timeoutMs = 8_000, retries = 1 } = {}) {
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'termi-ci-lifecycle-check',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error(`Failed to fetch ${url}`);
}

async function fetchElectronSchedule(url = ELECTRON_LIFECYCLE_API_URL, timeoutMs = 10_000) {
  const data = await fetchJson(url, { timeoutMs, retries: 2 });
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Unexpected empty JSON array from endoflife.date');
  }
  return data;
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
  const skipCve = hasFlag('--skip-cve');
  const overrideVersion = getArg('--override-version', '');
  const asOfArg = getArg('--as-of', '');
  const asOfDate = asOfArg ? parseIsoDate(asOfArg) ?? new Date() : new Date();

  const lifecycleUrl = getArg('--lifecycle-url', ELECTRON_LIFECYCLE_API_URL);
  const releasesUrl = getArg('--releases-url', ELECTRON_RELEASES_API_URL);
  const nodeAdvisoriesUrl = getArg('--node-advisories-url', NODEJS_SECURITY_WG_URL);
  const osvUrl = getArg('--osv-url', OSV_QUERY_API_URL);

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
    cycles = await fetchElectronSchedule(lifecycleUrl);
  } catch (err) {
    if (offlinePolicy === 'fail') {
      console.error(
        JSON.stringify(
          {
            ok: false,
            status: 'FAIL',
            electronVersion,
            dataSource: 'offline-error',
            errors: [`Failed to fetch ${lifecycleUrl} with --offline-policy=fail: ${err.message}`],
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

  // Resolve exact embedded Chromium and Node.js versions from official Electron releases.json
  let runtimeVersions = null;
  try {
    const releases = await fetchJson(releasesUrl, { timeoutMs: 8_000, retries: 1 });
    const exact = resolveElectronReleaseMetadata(result.electronVersion, releases);
    if (exact) {
      runtimeVersions = { ...exact, source: releasesUrl };
    }
  } catch (err) {
    if (offlinePolicy === 'fail' && !skipCve) {
      result.errors.push(`Failed to fetch Electron releases metadata (${releasesUrl}): ${err.message}`);
    } else {
      result.warnings.push(`Could not fetch ${releasesUrl} (${err.message}); using fallback metadata if available.`);
    }
  }

  if (!runtimeVersions) {
    const fb = FALLBACK_ELECTRON_SCHEDULE.exactReleases?.[result.electronVersion];
    if (fb) {
      runtimeVersions = { version: result.electronVersion, ...fb, source: 'offline-fallback' };
    }
  }

  result.runtimeVersions = runtimeVersions;

  if (!skipCve) {
    const chromeVersion = runtimeVersions?.chrome ?? null;
    const nodeVersion = runtimeVersions?.node ?? null;
    const fetchErrors = [];
    const activeSources = [];

    const tasks = [
      (async () => {
        try {
          const data = await fetchJson(nodeAdvisoriesUrl, { timeoutMs: 8_000, retries: 1 });
          activeSources.push(nodeAdvisoriesUrl);
          return { key: 'nodeWg', ok: true, data };
        } catch (err) {
          fetchErrors.push(`nodejs/security-wg (${nodeAdvisoriesUrl}): ${err.message}`);
          return { key: 'nodeWg', ok: false, data: null };
        }
      })(),
      (async () => {
        try {
          const data = await fetchJson(osvUrl, {
            method: 'POST',
            body: { package: { name: 'electron', ecosystem: 'npm' }, version: result.electronVersion },
            timeoutMs: 8_000,
          });
          activeSources.push(`${osvUrl} (electron npm)`);
          return { key: 'electron', ok: true, data: Array.isArray(data?.vulns) ? data.vulns : [] };
        } catch (err) {
          fetchErrors.push(`OSV electron (${osvUrl}): ${err.message}`);
          return { key: 'electron', ok: false, data: null };
        }
      })(),
      (async () => {
        if (!chromeVersion) return { key: 'chromium', ok: false, data: null };
        try {
          const data = await fetchJson(osvUrl, {
            method: 'POST',
            body: { package: { name: 'chromium', ecosystem: 'Debian:13' }, version: `${chromeVersion}-1` },
            timeoutMs: 8_000,
          });
          activeSources.push(`${osvUrl} (chromium Debian:13)`);
          return { key: 'chromium', ok: true, data: Array.isArray(data?.vulns) ? data.vulns : [] };
        } catch (err) {
          fetchErrors.push(`OSV chromium (${osvUrl}): ${err.message}`);
          return { key: 'chromium', ok: false, data: null };
        }
      })(),
      (async () => {
        if (!nodeVersion) return { key: 'node', ok: false, data: null };
        try {
          const data = await fetchJson(osvUrl, {
            method: 'POST',
            body: { package: { name: 'node' }, version: nodeVersion },
            timeoutMs: 8_000,
          });
          activeSources.push(`${osvUrl} (node)`);
          return { key: 'node', ok: true, data: Array.isArray(data?.vulns) ? data.vulns : [] };
        } catch (err) {
          fetchErrors.push(`OSV node (${osvUrl}): ${err.message}`);
          return { key: 'node', ok: false, data: null };
        }
      })(),
    ];

    const settled = await Promise.all(tasks);
    const nodeSecurityWgIndex = settled.find((t) => t.key === 'nodeWg')?.data ?? null;
    const osvByTarget = {
      electron: settled.find((t) => t.key === 'electron')?.data ?? null,
      chromium: settled.find((t) => t.key === 'chromium')?.data ?? null,
      node: settled.find((t) => t.key === 'node')?.data ?? null,
    };

    const cveAudit = evaluateRuntimeAdvisories({
      electronVersion: result.electronVersion,
      chromeVersion,
      nodeVersion,
      nodeSecurityWgIndex,
      osvByTarget,
      checkedAt: asOfDate.toISOString().slice(0, 10),
      sources: activeSources,
    });
    cveAudit.fetchErrors = fetchErrors;
    result.cveAudit = cveAudit;

    if (cveAudit.blockingCves.length > 0) {
      for (const f of cveAudit.blockingCves) {
        result.errors.push(
          `Unpatched ${f.severity.toUpperCase()} advisory in ${f.target} (${f.source}): ${f.ids.join(', ')}${f.patched ? ` (patched: ${f.patched})` : ''}`
        );
      }
    }
    if (fetchErrors.length > 0) {
      if (offlinePolicy === 'fail') {
        result.errors.push(...fetchErrors.map((e) => `CVE feed fetch failed with --offline-policy=fail: ${e}`));
      } else {
        result.warnings.push(...fetchErrors.map((e) => `CVE feed unavailable (fallback mode): ${e}`));
      }
    }

    result.ok = result.errors.length === 0;
    result.status = result.errors.length > 0 ? 'FAIL' : result.warnings.length > 0 ? 'WARN' : 'PASS';
  }

  console.log(JSON.stringify(result, null, 2));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = [
      '### Electron Lifecycle & Runtime CVE Check',
      `- **Status:** \`${result.status}\` (\`dataSource: ${result.dataSource}\`)`,
      `- **Installed:** \`${result.electronVersion}\` (cycle \`${result.cycle ?? '?'}\`, latest in cycle \`${result.latestInCycle ?? '?'}\`, newest cycle \`${result.newestStableCycle ?? '?'}\`)`,
      `- **Embedded:** Chromium \`${result.runtimeVersions?.chrome ?? result.chromeVersion ?? '?'}\` / Node \`${result.runtimeVersions?.node ?? result.nodeVersion ?? '?'}\``,
      `- **EOL:** \`${result.eolDate ?? 'unknown'}\` (${result.daysUntilEol ?? '?'} days remaining)`,
      ...(result.cveAudit
        ? [`- **CVE Audit:** blocking=\`${result.cveAudit.counts.blocking}\`, nonBlocking=\`${result.cveAudit.counts.nonBlocking}\``]
        : []),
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
