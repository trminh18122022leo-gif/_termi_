import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..');

export const MIN_CONPTY_PACKAGE_VERSION = '1.25.261221001';

export const WITHDRAWN_CONPTY_VERSIONS = new Set([
  '1.25.261218001',
  '1.25.2612.18001',
  '1.25.3521.0',
]);

export const WITHDRAWN_CONPTY_SHA256 = new Set([
  '0942fb3251d93a0da10fdb14a67addd841ed884fa2e3198edebcf11a226d6a12',
  'df8593637a0609b291633c5652bdf887b3d7375c2e68194f56a6593525744980',
]);

const CONPTY_BASENAMES = new Map([
  ['conpty.dll', 'conpty.dll'],
  ['openconsole.exe', 'OpenConsole.exe'],
]);

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

function parsePackageVersionTuple(version) {
  if (typeof version !== 'string') return null;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function comparePackageVersions(a, b) {
  const ta = parsePackageVersionTuple(a);
  const tb = parsePackageVersionTuple(b);
  if (!ta || !tb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (ta[i] !== tb[i]) return ta[i] - tb[i];
  }
  return 0;
}

function validateVersionMetadata(meta, sourcePath) {
  const errors = [];
  if (!meta || typeof meta !== 'object') {
    errors.push(`[invalid-version-json] ${sourcePath}: metadata is not a JSON object`);
    return errors;
  }
  if (meta.packageId !== 'Microsoft.Windows.Console.ConPTY') {
    errors.push(
      `[invalid-version-json] ${sourcePath}: unexpected packageId "${meta.packageId}"`
    );
  }
  if (typeof meta.packageVersion !== 'string' || !meta.packageVersion.trim()) {
    errors.push(`[invalid-version-json] ${sourcePath}: missing packageVersion`);
    return errors;
  }
  if (WITHDRAWN_CONPTY_VERSIONS.has(meta.packageVersion.trim())) {
    errors.push(
      `[withdrawn-conpty-detected] ${sourcePath}: packageVersion "${meta.packageVersion}" is withdrawn (v1.25.3521.0 non-AVX crash #21082)`
    );
  }
  const cmp = comparePackageVersions(meta.packageVersion, MIN_CONPTY_PACKAGE_VERSION);
  if (cmp === null || cmp < 0) {
    errors.push(
      `[conpty-version-too-old] ${sourcePath}: packageVersion "${meta.packageVersion}" is below required minimum "${MIN_CONPTY_PACKAGE_VERSION}"`
    );
  }
  for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
    const spec = meta.files?.[fileName];
    if (!spec || typeof spec !== 'object') {
      errors.push(`[invalid-version-json] ${sourcePath}: missing files["${fileName}"]`);
      continue;
    }
    if (WITHDRAWN_CONPTY_VERSIONS.has(String(spec.fileVersion ?? '').trim())) {
      errors.push(
        `[withdrawn-conpty-detected] ${sourcePath}: files["${fileName}"].fileVersion "${spec.fileVersion}" is withdrawn`
      );
    }
    if (WITHDRAWN_CONPTY_VERSIONS.has(String(spec.productVersion ?? '').trim())) {
      errors.push(
        `[withdrawn-conpty-detected] ${sourcePath}: files["${fileName}"].productVersion "${spec.productVersion}" is withdrawn`
      );
    }
    if (WITHDRAWN_CONPTY_SHA256.has(String(spec.sha256 ?? '').trim().toLowerCase())) {
      errors.push(
        `[withdrawn-conpty-detected] ${sourcePath}: files["${fileName}"].sha256 "${spec.sha256}" matches withdrawn 1.25.261218001 binary`
      );
    }
    if (typeof spec.fileVersion !== 'string' || !spec.fileVersion.trim()) {
      errors.push(
        `[invalid-version-json] ${sourcePath}: missing files["${fileName}"].fileVersion`
      );
    }
    if (typeof spec.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(spec.sha256)) {
      errors.push(
        `[invalid-version-json] ${sourcePath}: invalid files["${fileName}"].sha256`
      );
    }
    if (typeof spec.bytes !== 'number' || !Number.isInteger(spec.bytes) || spec.bytes <= 0) {
      errors.push(
        `[invalid-version-json] ${sourcePath}: invalid files["${fileName}"].bytes`
      );
    }
  }
  return errors;
}

/**
 * Pure Node.js PE VS_VERSION_INFO parser (reads VS_FIXEDFILEINFO + UTF-16LE StringFileInfo).
 */
export function readPeVersionInfo(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 64 || buf[0] !== 0x4d || buf[1] !== 0x5a) {
    return null;
  }
  const marker = Buffer.from('VS_VERSION_INFO\0', 'utf16le');
  const idx = buf.indexOf(marker);
  if (idx < 0) {
    return null;
  }
  let off = idx + marker.length;
  while (off % 4 !== 0) off += 1;
  if (off + 52 > buf.length) {
    return null;
  }
  const sig = buf.readUInt32LE(off);
  if (sig !== 0xfeef04bd) {
    return null;
  }
  const ms = buf.readUInt32LE(off + 8);
  const ls = buf.readUInt32LE(off + 12);
  const fixedVersion = [
    (ms >>> 16) & 0xffff,
    ms & 0xffff,
    (ls >>> 16) & 0xffff,
    ls & 0xffff,
  ].join('.');

  const blockStart = idx >= 6 ? idx - 6 : idx;
  const blockLen = idx >= 6 ? buf.readUInt16LE(blockStart) : Math.min(4096, buf.length - idx);
  const slice = buf.subarray(blockStart, Math.min(buf.length, blockStart + blockLen));

  function readStringValue(key) {
    const keyBuf = Buffer.from(`${key}\0`, 'utf16le');
    const keyIdx = slice.indexOf(keyBuf);
    if (keyIdx < 0) return null;
    let valOff = keyIdx + keyBuf.length;
    while (valOff % 4 !== 0) valOff += 1;
    let end = valOff;
    while (end + 1 < slice.length && !(slice[end] === 0 && slice[end + 1] === 0)) {
      end += 2;
    }
    return slice.subarray(valOff, end).toString('utf16le');
  }

  return {
    fixedVersion,
    fileVersion: readStringValue('FileVersion'),
    productVersion: readStringValue('ProductVersion'),
  };
}

export function verifyConptyBinary(filePath, expectedSpec, label = filePath) {
  const errors = [];
  if (!fs.existsSync(filePath)) {
    return {
      ok: false,
      label,
      path: filePath,
      errors: [`[missing-binary] ${label}: file not found`],
    };
  }

  const stat = fs.statSync(filePath);
  const bytes = stat.size;
  const sha256 = sha256File(filePath);
  const pe = readPeVersionInfo(filePath);

  if (WITHDRAWN_CONPTY_SHA256.has(sha256)) {
    errors.push(
      `[withdrawn-conpty-detected] ${label}: SHA-256 ${sha256} matches withdrawn 1.25.261218001 release`
    );
  }

  if (!pe) {
    errors.push(`[invalid-pe-version-info] ${label}: missing valid MZ/VS_VERSION_INFO header`);
  } else {
    for (const v of [pe.fileVersion, pe.fixedVersion, pe.productVersion]) {
      if (v && WITHDRAWN_CONPTY_VERSIONS.has(v.trim())) {
        errors.push(
          `[withdrawn-conpty-detected] ${label}: PE version "${v}" matches withdrawn 1.25.261218001 release`
        );
      }
    }
    if (pe.fileVersion !== expectedSpec.fileVersion) {
      errors.push(
        `[file-version-mismatch] ${label}: expected FileVersion "${expectedSpec.fileVersion}", got "${pe.fileVersion}"`
      );
    }
    if (pe.fixedVersion !== expectedSpec.fileVersion) {
      errors.push(
        `[file-version-mismatch] ${label}: expected fixed PE version "${expectedSpec.fileVersion}", got "${pe.fixedVersion}"`
      );
    }
    if (expectedSpec.productVersion && pe.productVersion !== expectedSpec.productVersion) {
      errors.push(
        `[product-version-mismatch] ${label}: expected ProductVersion "${expectedSpec.productVersion}", got "${pe.productVersion}"`
      );
    }
  }

  if (bytes !== expectedSpec.bytes) {
    errors.push(
      `[size-mismatch] ${label}: expected ${expectedSpec.bytes} bytes, got ${bytes} bytes`
    );
  }

  if (sha256 !== expectedSpec.sha256.toLowerCase()) {
    errors.push(
      `[sha256-mismatch] ${label}: expected SHA-256 ${expectedSpec.sha256.toLowerCase()}, got ${sha256}`
    );
  }

  return {
    ok: errors.length === 0,
    label,
    path: filePath,
    bytes,
    sha256,
    fileVersion: pe?.fileVersion ?? null,
    fixedVersion: pe?.fixedVersion ?? null,
    productVersion: pe?.productVersion ?? null,
    errors,
  };
}

function walkFilesRecursive(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFilesRecursive(full, results);
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function loadVersionJson(versionJsonPath) {
  if (!fs.existsSync(versionJsonPath)) {
    return { meta: null, errors: [`[missing-version-json] ${versionJsonPath}: not found`] };
  }
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
  } catch (err) {
    return {
      meta: null,
      errors: [`[invalid-version-json] ${versionJsonPath}: ${err.message}`],
    };
  }
  return { meta, errors: validateVersionMetadata(meta, versionJsonPath) };
}

function compareExpectedMetadata(actualMeta, expectedMeta, label) {
  const errors = [];
  if (actualMeta.packageVersion !== expectedMeta.packageVersion) {
    errors.push(
      `[version-json-mismatch] ${label}: packageVersion "${actualMeta.packageVersion}" !== expected "${expectedMeta.packageVersion}"`
    );
  }
  for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
    const a = actualMeta.files?.[fileName];
    const e = expectedMeta.files?.[fileName];
    if (!a || !e) continue;
    if (a.fileVersion !== e.fileVersion) {
      errors.push(
        `[version-json-mismatch] ${label}: ${fileName} fileVersion "${a.fileVersion}" !== expected "${e.fileVersion}"`
      );
    }
    if (a.sha256?.toLowerCase() !== e.sha256?.toLowerCase()) {
      errors.push(
        `[version-json-mismatch] ${label}: ${fileName} sha256 "${a.sha256}" !== expected "${e.sha256}"`
      );
    }
    if (a.bytes !== e.bytes) {
      errors.push(
        `[version-json-mismatch] ${label}: ${fileName} bytes ${a.bytes} !== expected ${e.bytes}`
      );
    }
  }
  return errors;
}

export function verifyWorkspaceConpty({
  repoRoot = defaultRepoRoot,
  nodePtyRoot: customNodePtyRoot = null,
  archDir: customArchDir = null,
} = {}) {
  const versionJsonPath = path.join(repoRoot, 'resources', 'conpty', 'VERSION.json');
  const { meta, errors: metaErrors } = loadVersionJson(versionJsonPath);
  const errors = [...metaErrors];
  const checkedFiles = [];

  if (!meta || metaErrors.length > 0) {
    return { ok: false, mode: 'workspace', packageVersion: meta?.packageVersion ?? null, checkedFiles, errors };
  }

  for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
    const full = path.join(repoRoot, 'resources', 'conpty', fileName);
    const res = verifyConptyBinary(full, meta.files[fileName], path.relative(repoRoot, full));
    checkedFiles.push(res);
    errors.push(...res.errors);
  }

  let nodePtyRoot = customNodePtyRoot;
  if (!nodePtyRoot) {
    const req = createRequire(import.meta.url);
    try {
      const desktopDir = path.join(repoRoot, 'apps', 'desktop');
      const nodePtyEntry = req.resolve('node-pty', { paths: [desktopDir, repoRoot] });
      nodePtyRoot = path.dirname(path.dirname(nodePtyEntry));
    } catch (err) {
      errors.push(`[node-pty-not-found] failed to resolve node-pty: ${err.message}`);
    }
  }

  if (nodePtyRoot) {
    const archDir =
      customArchDir ??
      (process.platform === 'win32' && process.arch === 'arm64' ? 'win32-arm64' : 'win32-x64');
    const otherWinArch = archDir === 'win32-arm64' ? 'win32-x64' : 'win32-arm64';
    const excludePrefixes = [
      'third_party',
      `prebuilds/${otherWinArch}`,
      'prebuilds/darwin-x64',
      'prebuilds/darwin-arm64',
    ];
    const checkedPaths = new Set();
    const recordCheck = (fullPath, label) => {
      const norm = path.resolve(fullPath).toLowerCase();
      if (checkedPaths.has(norm)) return;
      checkedPaths.add(norm);
      const res = verifyConptyBinary(fullPath, meta.files[CONPTY_BASENAMES.get(path.basename(fullPath).toLowerCase())], label);
      checkedFiles.push(res);
      errors.push(...res.errors);
    };

    const requiredDirs = [];
    const buildReleaseDir = path.join(nodePtyRoot, 'build', 'Release');
    if (fs.existsSync(path.join(buildReleaseDir, 'conpty.node'))) {
      requiredDirs.push({
        label: 'node-pty/build/Release/conpty',
        dir: path.join(buildReleaseDir, 'conpty'),
      });
    }
    const prebuildDir = path.join(nodePtyRoot, 'prebuilds', archDir);
    if (fs.existsSync(prebuildDir)) {
      requiredDirs.push({
        label: `node-pty/prebuilds/${archDir}/conpty`,
        dir: path.join(prebuildDir, 'conpty'),
      });
    }
    if (requiredDirs.length === 0) {
      errors.push('[missing-node-pty-conpty] neither build/Release/conpty.node nor prebuilds dir found');
    }
    for (const target of requiredDirs) {
      for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
        recordCheck(path.join(target.dir, fileName), `${target.label}/${fileName}`);
      }
    }

    // Recursively scan every packable file inside node-pty (matches electron-builder.yml)
    // so stale copies like build/Release/conpty without conpty.node are ALWAYS caught before packaging.
    const allNodePtyFiles = walkFilesRecursive(nodePtyRoot);
    const dirsCheckedForSibling = new Set();
    for (const filePath of allNodePtyFiles) {
      const base = path.basename(filePath).toLowerCase();
      if (!CONPTY_BASENAMES.has(base)) continue;
      const rel = path.relative(nodePtyRoot, filePath).replace(/\\/g, '/');
      const relLower = rel.toLowerCase();
      if (excludePrefixes.some((ex) => relLower === ex || relLower.startsWith(`${ex}/`))) {
        continue;
      }
      recordCheck(filePath, `node-pty/${rel}`);
      const parent = path.dirname(filePath);
      if (!dirsCheckedForSibling.has(parent)) {
        dirsCheckedForSibling.add(parent);
        const canonical = CONPTY_BASENAMES.get(base);
        const sibling = canonical === 'conpty.dll' ? 'OpenConsole.exe' : 'conpty.dll';
        if (!fs.existsSync(path.join(parent, sibling))) {
          const relParent = path.relative(nodePtyRoot, parent).replace(/\\/g, '/');
          errors.push(`[missing-sibling] node-pty/${relParent}: missing companion binary "${sibling}"`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    mode: 'workspace',
    packageVersion: meta.packageVersion,
    releaseTag: meta.releaseTag ?? null,
    checkedFiles,
    errors,
  };
}

export function verifyPackagedConpty({ appOutDir, expectedVersionJsonPath } = {}) {
  if (!appOutDir || !fs.existsSync(appOutDir)) {
    return {
      ok: false,
      mode: 'packaged',
      appOutDir: appOutDir ?? null,
      packageVersion: null,
      checkedFiles: [],
      errors: [`[missing-app-out-dir] ${appOutDir}: directory not found`],
    };
  }

  const resourcesDir = path.join(appOutDir, 'resources');
  const packagedVersionJsonPath = path.join(resourcesDir, 'conpty', 'VERSION.json');
  const { meta: pkgMeta, errors: pkgMetaErrors } = loadVersionJson(packagedVersionJsonPath);
  const errors = [...pkgMetaErrors];
  const checkedFiles = [];

  let refMeta = pkgMeta;
  if (expectedVersionJsonPath) {
    const { meta: expMeta, errors: expMetaErrors } = loadVersionJson(expectedVersionJsonPath);
    errors.push(...expMetaErrors);
    if (expMeta) {
      refMeta = expMeta;
      if (pkgMeta) {
        errors.push(...compareExpectedMetadata(pkgMeta, expMeta, packagedVersionJsonPath));
      }
    }
  }

  if (!refMeta || errors.some((e) => e.startsWith('[invalid-version-json]') || e.startsWith('[missing-version-json]'))) {
    return {
      ok: false,
      mode: 'packaged',
      appOutDir,
      packageVersion: refMeta?.packageVersion ?? null,
      checkedFiles,
      errors,
    };
  }

  const unpackedRoot = path.join(resourcesDir, 'app.asar.unpacked');
  if (!fs.existsSync(unpackedRoot)) {
    errors.push(`[missing-unpacked-dir] ${unpackedRoot}: directory not found`);
  }

  // Ensure required resource copies exist
  for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
    const resBin = path.join(resourcesDir, 'conpty', fileName);
    if (!fs.existsSync(resBin)) {
      errors.push(`[missing-binary] resources/conpty/${fileName}: file not found`);
    }
  }

  // Ensure active node-pty runtime directories inside app.asar.unpacked contain BOTH files
  const nodePtyUnpacked = path.join(unpackedRoot, 'node_modules', 'node-pty');
  const unpackedBuildRelease = path.join(nodePtyUnpacked, 'build', 'Release');
  if (fs.existsSync(path.join(unpackedBuildRelease, 'conpty.node'))) {
    for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
      const full = path.join(unpackedBuildRelease, 'conpty', fileName);
      if (!fs.existsSync(full)) {
        errors.push(
          `[missing-binary] app.asar.unpacked/node_modules/node-pty/build/Release/conpty/${fileName}: file not found`
        );
      }
    }
  }
  for (const archDir of ['win32-x64', 'win32-arm64']) {
    const prebuildDir = path.join(nodePtyUnpacked, 'prebuilds', archDir);
    if (fs.existsSync(prebuildDir)) {
      for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
        const full = path.join(prebuildDir, 'conpty', fileName);
        if (!fs.existsSync(full)) {
          errors.push(
            `[missing-binary] app.asar.unpacked/node_modules/node-pty/prebuilds/${archDir}/conpty/${fileName}: file not found`
          );
        }
      }
    }
  }

  // Recursively scan EVERY file under resources/ (including ALL of app.asar.unpacked)
  const allFiles = walkFilesRecursive(resourcesDir);
  const discovered = allFiles.filter((f) => CONPTY_BASENAMES.has(path.basename(f).toLowerCase()));

  const unpackedDiscovered = discovered.filter((f) =>
    path.resolve(f).toLowerCase().startsWith(path.resolve(unpackedRoot).toLowerCase() + path.sep)
  );
  const unpackedDllCount = unpackedDiscovered.filter(
    (f) => path.basename(f).toLowerCase() === 'conpty.dll'
  ).length;
  const unpackedExeCount = unpackedDiscovered.filter(
    (f) => path.basename(f).toLowerCase() === 'openconsole.exe'
  ).length;
  if (unpackedDllCount === 0) {
    errors.push('[missing-binary] app.asar.unpacked: found 0 copies of conpty.dll');
  }
  if (unpackedExeCount === 0) {
    errors.push('[missing-binary] app.asar.unpacked: found 0 copies of OpenConsole.exe');
  }

  // Every directory containing one of the pair must also contain its sibling
  const dirsChecked = new Set();
  for (const filePath of discovered) {
    const canonicalName = CONPTY_BASENAMES.get(path.basename(filePath).toLowerCase());
    const rel = path.relative(appOutDir, filePath).replace(/\\/g, '/');
    const res = verifyConptyBinary(filePath, refMeta.files[canonicalName], rel);
    checkedFiles.push(res);
    errors.push(...res.errors);

    const parent = path.dirname(filePath);
    if (!dirsChecked.has(parent)) {
      dirsChecked.add(parent);
      const sibling = canonicalName === 'conpty.dll' ? 'OpenConsole.exe' : 'conpty.dll';
      if (!fs.existsSync(path.join(parent, sibling))) {
        const relParent = path.relative(appOutDir, parent).replace(/\\/g, '/');
        errors.push(`[missing-sibling] ${relParent}: missing companion binary "${sibling}"`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    mode: 'packaged',
    appOutDir,
    packageVersion: refMeta.packageVersion,
    releaseTag: refMeta.releaseTag ?? null,
    checkedFiles,
    errors,
  };
}

function resolveRealPath(targetPath) {
  try {
    return fs.realpathSync.native(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

export function verifyAppxConpty({ appxPath, expectedVersionJsonPath } = {}) {
  if (!appxPath || !fs.existsSync(appxPath)) {
    return {
      ok: false,
      mode: 'appx',
      appxPath: appxPath ?? null,
      packageVersion: null,
      checkedFiles: [],
      errors: [`[missing-appx] ${appxPath}: file not found`],
    };
  }
  const resolvedAppxPath = resolveRealPath(appxPath);
  const rawTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-appx-conpty-'));
  const tmpDir = resolveRealPath(rawTmpDir);
  try {
    const extractDir = path.join(tmpDir, 'extracted');
    fs.mkdirSync(extractDir, { recursive: true });
    // Extract .appx directly with .NET ZipFile (no Expand-Archive, no 8.3 short path quirks, no makeappx.exe dependency)
    const extractRes = spawnSync(
      'powershell.exe',
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:TERMI_APPX_SRC, $env:TERMI_APPX_DST)",
      ],
      {
        env: {
          ...process.env,
          TERMI_APPX_SRC: resolvedAppxPath,
          TERMI_APPX_DST: extractDir,
        },
        encoding: 'utf8',
        windowsHide: true,
      }
    );
    if (extractRes.error || extractRes.status !== 0) {
      const details = [
        `exit=${extractRes.status ?? 'null'}`,
        extractRes.error ? `error=${extractRes.error.message}` : '',
        extractRes.stdout?.trim() ? `stdout=${extractRes.stdout.trim()}` : '',
        extractRes.stderr?.trim() ? `stderr=${extractRes.stderr.trim()}` : '',
      ]
        .filter(Boolean)
        .join('; ');
      return {
        ok: false,
        mode: 'appx',
        appxPath: resolvedAppxPath,
        packageVersion: null,
        checkedFiles: [],
        errors: [`[appx-extract-failed] ${details}`],
      };
    }

    const appDir = path.join(extractDir, 'app');
    if (!fs.existsSync(appDir)) {
      const topLevel = fs.existsSync(extractDir) ? fs.readdirSync(extractDir).sort() : [];
      return {
        ok: false,
        mode: 'appx',
        appxPath: resolvedAppxPath,
        packageVersion: null,
        checkedFiles: [],
        errors: [
          `[missing-app-out-dir] ${appDir}: directory not found (top-level extracted entries: ${
            topLevel.length > 0 ? topLevel.join(', ') : '<empty>'
          })`,
        ],
      };
    }

    const res = verifyPackagedConpty({ appOutDir: appDir, expectedVersionJsonPath });
    return { ...res, mode: 'appx', appxPath: resolvedAppxPath };
  } catch (err) {
    return {
      ok: false,
      mode: 'appx',
      appxPath: resolvedAppxPath,
      packageVersion: null,
      checkedFiles: [],
      errors: [`[appx-extract-failed] ${err.message}`],
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'win32' && process.argv.includes('--allow-non-win32-skip')) {
    console.log(
      JSON.stringify(
        { ok: true, skipped: true, platform: process.platform, reason: 'ConPTY is Windows-only' },
        null,
        2
      )
    );
    process.exit(0);
  }
  const mode = getArgValue('--mode') ?? 'workspace';
  const expectedJson = path.join(defaultRepoRoot, 'resources', 'conpty', 'VERSION.json');

  let result;
  if (mode === 'workspace') {
    result = verifyWorkspaceConpty({ repoRoot: defaultRepoRoot });
  } else if (mode === 'packaged') {
    const dir = getArgValue('--dir');
    if (!dir) {
      console.error('[verify-conpty] Missing required --dir <appOutDir> for --mode packaged');
      process.exit(1);
    }
    result = verifyPackagedConpty({
      appOutDir: path.resolve(dir),
      expectedVersionJsonPath: expectedJson,
    });
  } else if (mode === 'appx') {
    const file = getArgValue('--file');
    if (!file) {
      console.error('[verify-conpty] Missing required --file <appxPath> for --mode appx');
      process.exit(1);
    }
    result = verifyAppxConpty({
      appxPath: path.resolve(file),
      expectedVersionJsonPath: expectedJson,
    });
  } else {
    console.error(`[verify-conpty] Unsupported --mode "${mode}". Expected: workspace | packaged | appx`);
    process.exit(1);
  }

  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
