import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const BANNED_PACKAGED_PACKAGES = [
  'tar',
  'minimatch',
  'semver',
  'extract-zip',
  '@electron-internal/extract-zip',
  'node-gyp',
  'electron-builder',
  'app-builder-lib',
  '@isaacs/nonrecursive-glob-match',
  'argparse',
  'caniuse-lite',
  'graceful-fs',
  'isexe',
  'sanitize-filename',
  'sax',
  'truncate-utf8-bytes',
  'type-fest',
  'utf8-byte-length',
];

export const REQUIRED_NOTICE_FILES = [
  'LICENSES.chromium.html',
  'LICENSE.electron.txt',
];

function normalizeEntryPath(entry) {
  return String(entry ?? '').replace(/\\/g, '/');
}

function entryMatchesPackage(normalizedPath, pkgName) {
  const needle = `/node_modules/${pkgName}/`;
  const padded = normalizedPath.startsWith('/') ? normalizedPath : `/${normalizedPath}`;
  return padded.includes(needle) || padded.endsWith(`/node_modules/${pkgName}`);
}

export function scanEntriesForBannedPackages(entries, bannedPackages = BANNED_PACKAGED_PACKAGES) {
  const hits = [];
  for (const raw of entries) {
    const norm = normalizeEntryPath(raw);
    for (const pkg of bannedPackages) {
      if (entryMatchesPackage(norm, pkg)) {
        hits.push({ package: pkg, entry: norm });
      }
    }
  }
  return hits;
}

function listFilesRecursive(dir, baseDir = dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, dirent.name);
    if (dirent.isDirectory()) {
      results.push(...listFilesRecursive(full, baseDir));
    } else {
      results.push('/' + path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return results;
}

function loadAsarModule(rootDir) {
  const require = createRequire(import.meta.url);
  const candidates = [path.join(rootDir, 'apps', 'desktop'), rootDir];
  const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
  if (fs.existsSync(pnpmDir)) {
    for (const name of fs.readdirSync(pnpmDir)) {
      if (name.startsWith('@electron+asar@')) {
        candidates.push(path.join(pnpmDir, name, 'node_modules'));
      }
    }
  }
  const asarEntry = require.resolve('@electron/asar', { paths: candidates });
  return require(asarEntry);
}

function resolveBundleLayout(appOutDir) {
  const trimmed = appOutDir.replace(/[\\/]+$/, '');
  if (trimmed.endsWith('.app')) {
    return {
      isMacApp: true,
      bundleRoot: trimmed,
      resourcesDir: path.join(trimmed, 'Contents', 'Resources'),
    };
  }
  if (fs.existsSync(appOutDir)) {
    const entries = fs.readdirSync(appOutDir, { withFileTypes: true });
    const appBundle = entries.find((d) => d.isDirectory() && d.name.endsWith('.app'));
    if (appBundle) {
      const bundleRoot = path.join(appOutDir, appBundle.name);
      return {
        isMacApp: true,
        bundleRoot,
        resourcesDir: path.join(bundleRoot, 'Contents', 'Resources'),
      };
    }
  }
  return {
    isMacApp: false,
    bundleRoot: appOutDir,
    resourcesDir: path.join(appOutDir, 'resources'),
  };
}

export function scanEntriesForWindowsBinaries(entries) {
  return entries
    .map(normalizeEntryPath)
    .filter((norm) => /\.(exe|dll)$/i.test(norm));
}

export function verifyPackagedAsar({ appOutDir, rejectWindowsBinaries = false }) {
  const layout = resolveBundleLayout(appOutDir);
  const asarPath = path.join(layout.resourcesDir, 'app.asar');
  const unpackedDir = path.join(layout.resourcesDir, 'app.asar.unpacked');
  const errors = [];

  if (!fs.existsSync(asarPath)) {
    return {
      ok: false,
      appOutDir,
      asarEntryCount: 0,
      unpackedFileCount: 0,
      asarHits: [],
      unpackedHits: [],
      windowsBinaryHits: [],
      missingNoticeFiles: layout.isMacApp ? [] : [...REQUIRED_NOTICE_FILES],
      errors: [`Missing packaged archive: ${asarPath}`],
    };
  }

  const rootDir = process.cwd();
  const asar = loadAsarModule(rootDir);
  const asarEntries = asar.listPackage(asarPath);
  const unpackedEntries = listFilesRecursive(unpackedDir);

  const asarHits = scanEntriesForBannedPackages(asarEntries);
  const unpackedHits = scanEntriesForBannedPackages(unpackedEntries);

  let windowsBinaryHits = [];
  if (rejectWindowsBinaries) {
    const allBundleEntries = listFilesRecursive(appOutDir);
    windowsBinaryHits = scanEntriesForWindowsBinaries([
      ...allBundleEntries,
      ...unpackedEntries,
    ]);
    windowsBinaryHits = [...new Set(windowsBinaryHits)];
    if (windowsBinaryHits.length > 0) {
      errors.push(
        `Found ${windowsBinaryHits.length} Windows binary file(s) (.exe/.dll) in non-Windows bundle: ${windowsBinaryHits
          .slice(0, 12)
          .join(', ')}`
      );
    }
  }

  if (asarHits.length > 0) {
    errors.push(
      `Found ${asarHits.length} banned/dev-only package hit(s) in app.asar: ${asarHits
        .slice(0, 10)
        .map((h) => `${h.package} (${h.entry})`)
        .join(', ')}`
    );
  }
  if (unpackedHits.length > 0) {
    errors.push(
      `Found ${unpackedHits.length} banned/dev-only package hit(s) in app.asar.unpacked: ${unpackedHits
        .slice(0, 10)
        .map((h) => `${h.package} (${h.entry})`)
        .join(', ')}`
    );
  }

  const missingNoticeFiles = [];
  if (!layout.isMacApp) {
    for (const noticeFile of REQUIRED_NOTICE_FILES) {
      const full = path.join(appOutDir, noticeFile);
      if (!fs.existsSync(full)) {
        missingNoticeFiles.push(noticeFile);
        errors.push(`Missing required packaged license notice file: ${full}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    appOutDir,
    isMacApp: layout.isMacApp,
    asarEntryCount: asarEntries.length,
    unpackedFileCount: unpackedEntries.length,
    bannedPackagesChecked: BANNED_PACKAGED_PACKAGES.length,
    asarHits,
    unpackedHits,
    windowsBinaryHits,
    missingNoticeFiles,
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
  const appOutDir = path.resolve(process.cwd(), getArg('--dir', 'release/win-unpacked'));
  const rejectWindowsBinaries = process.argv.includes('--reject-windows-binaries');
  const result = verifyPackagedAsar({ appOutDir, rejectWindowsBinaries });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    process.exit(1);
  }
}
