import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REQUIRED_VENDORED_COMPONENTS = [
  'termi-pty-host',
  'Microsoft.Windows.Console.ConPTY',
  'ghostty-vt.wasm',
  'node-pty-native-win32-x64',
  'sixel',
  'inwasm',
  'xterm-wasm-parts',
  'vscode-base-common-subset',
  'chromium-embedded',
  'nodejs-embedded',
];

export const REQUIRED_RUNTIME_LICENSES = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
]);

export const STRONG_COPYLEFT_RE = /\b(GPL|LGPL|AGPL|SSPL|EUPL|CPAL)\b/i;

export const REQUIRED_NOTICE_STRINGS = [
  'electron',
  'chromium-embedded',
  'nodejs-embedded',
  'multi-license',
  'LICENSES.chromium.html',
  'Microsoft.Windows.Console.ConPTY',
  'termi-pty-host',
  '1.25.261221001',
  'ghostty-web',
  'ghostty-vt.wasm',
  'node-sixel',
  'inwasm',
  'xterm-wasm-parts',
  'vs/base/common',
  'node-pty',
  'winpty',
];

function getLicenseId(comp) {
  const ids = (comp.licenses ?? []).map((l) => l?.license?.id || l?.expression || '').filter(Boolean);
  return ids.join(' OR ') || 'UNKNOWN';
}

function indexByKey(sbom) {
  const map = new Map();
  for (const c of sbom.components ?? []) {
    const key = c.purl || `${c.name}@${c.version}`;
    map.set(key, {
      name: c.name,
      version: c.version,
      scope: c.scope ?? 'optional',
      license: getLicenseId(c),
    });
  }
  return map;
}

const PLATFORM_OPTIONAL_PKG_RE = /^(?:@esbuild\/|@rollup\/rollup-|fsevents$)/;

function isAllowedPlatformOptionalScopeSwap(name, base, curr) {
  if (!PLATFORM_OPTIONAL_PKG_RE.test(name)) return false;
  if (base.license !== curr.license) return false;
  return (
    (base.scope === 'optional' && curr.scope === 'excluded') ||
    (base.scope === 'excluded' && curr.scope === 'optional')
  );
}

export function diffSboms(baselineSbom, currentSbom, allowDiff = {}) {
  const allowedKeys = new Set([
    ...(allowDiff.allowAdded ?? []),
    ...(allowDiff.allowRemoved ?? []),
    ...(allowDiff.allowChanged ?? []),
  ]);
  const baseMap = indexByKey(baselineSbom);
  const currMap = indexByKey(currentSbom);

  const added = [];
  const removed = [];
  const changed = [];

  for (const [key, curr] of currMap.entries()) {
    if (!baseMap.has(key)) {
      if (!allowedKeys.has(key) && !allowedKeys.has(`${curr.name}@${curr.version}`)) {
        added.push(`${curr.name}@${curr.version} (${curr.scope}, ${curr.license})`);
      }
      continue;
    }
    const base = baseMap.get(key);
    if (base.scope !== curr.scope || base.license !== curr.license) {
      if (isAllowedPlatformOptionalScopeSwap(curr.name, base, curr)) {
        continue;
      }
      if (!allowedKeys.has(key) && !allowedKeys.has(`${curr.name}@${curr.version}`)) {
        changed.push(
          `${curr.name}@${curr.version}: scope ${base.scope}->${curr.scope}, license ${base.license}->${curr.license}`
        );
      }
    }
  }

  for (const [key, base] of baseMap.entries()) {
    if (!currMap.has(key)) {
      if (!allowedKeys.has(key) && !allowedKeys.has(`${base.name}@${base.version}`)) {
        removed.push(`${base.name}@${base.version} (${base.scope}, ${base.license})`);
      }
    }
  }

  return {
    ok: added.length === 0 && removed.length === 0 && changed.length === 0,
    baselineCount: baseMap.size,
    currentCount: currMap.size,
    added,
    removed,
    changed,
  };
}

export function auditSbomLicenses(sbom) {
  const errors = [];
  const components = sbom.components ?? [];
  const names = new Set(components.map((c) => c.name));

  for (const reqName of REQUIRED_VENDORED_COMPONENTS) {
    if (!names.has(reqName)) {
      errors.push(`Missing required vendored/embedded component in SBOM: ${reqName}`);
    }
  }

  for (const c of components) {
    const lic = getLicenseId(c);
    if (!lic || lic === 'UNKNOWN') {
      errors.push(`Unknown/missing license: ${c.name}@${c.version}`);
      continue;
    }
    if (STRONG_COPYLEFT_RE.test(lic)) {
      errors.push(`Forbidden strong-copyleft license (${lic}): ${c.name}@${c.version}`);
      continue;
    }
    if (c.scope === 'required' && !REQUIRED_RUNTIME_LICENSES.has(lic)) {
      errors.push(`Non-allowlisted license for required runtime component (${lic}): ${c.name}@${c.version}`);
    }
  }

  return {
    ok: errors.length === 0,
    checkedCount: components.length,
    errors,
  };
}

export function auditNoticesFile(noticesText, sbom) {
  const errors = [];
  for (const token of REQUIRED_NOTICE_STRINGS) {
    if (!noticesText.includes(token)) {
      errors.push(`Missing required notice/attribution in THIRD_PARTY_NOTICES.md: "${token}"`);
    }
  }
  const totalCount = (sbom.components ?? []).length;
  if (!noticesText.includes(`${totalCount} total SBOM components`)) {
    errors.push(
      `THIRD_PARTY_NOTICES.md component count does not match SBOM (${totalCount} total SBOM components)`
    );
  }
  return {
    ok: errors.length === 0,
    errors,
  };
}

export function verifySbomAndLicenses({ sbomPath, baselinePath, noticesPath, allowDiffPath }) {
  const sbom = JSON.parse(fs.readFileSync(sbomPath, 'utf8'));
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const noticesText = fs.readFileSync(noticesPath, 'utf8');
  const allowDiff =
    allowDiffPath && fs.existsSync(allowDiffPath)
      ? JSON.parse(fs.readFileSync(allowDiffPath, 'utf8'))
      : {};

  const diff = diffSboms(baseline, sbom, allowDiff);
  const licenses = auditSbomLicenses(sbom);
  const notices = auditNoticesFile(noticesText, sbom);

  const errors = [];
  if (!diff.ok) {
    if (diff.added.length) errors.push(`SBOM added (${diff.added.length}): ${diff.added.join(', ')}`);
    if (diff.removed.length) errors.push(`SBOM removed (${diff.removed.length}): ${diff.removed.join(', ')}`);
    if (diff.changed.length) errors.push(`SBOM changed (${diff.changed.length}): ${diff.changed.join(', ')}`);
  }
  errors.push(...licenses.errors);
  errors.push(...notices.errors);

  return {
    ok: errors.length === 0,
    diff,
    licenses,
    notices,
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
  const sbomPath = path.resolve(process.cwd(), getArg('--sbom', 'reports/sbom.cdx.json'));
  const baselinePath = path.resolve(process.cwd(), getArg('--baseline', 'scripts/sbom-baseline.json'));
  const noticesPath = path.resolve(process.cwd(), getArg('--notices', 'THIRD_PARTY_NOTICES.md'));
  const allowDiffArg = getArg('--allow-diff-file', '');
  const allowDiffPath = allowDiffArg ? path.resolve(process.cwd(), allowDiffArg) : null;

  const result = verifySbomAndLicenses({ sbomPath, baselinePath, noticesPath, allowDiffPath });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    process.exit(1);
  }
}
