import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

export function syncConptyToDir(sourceDir, targetDir, options = {}) {
  const dllSrc = path.join(sourceDir, 'conpty.dll');
  const exeSrc = path.join(sourceDir, 'OpenConsole.exe');
  const versionSrc = path.join(sourceDir, 'VERSION.json');

  if (!fs.existsSync(dllSrc) || !fs.existsSync(exeSrc)) {
    return { ok: false, reason: 'missing-source-binaries', synced: [] };
  }

  let versionMeta = null;
  if (fs.existsSync(versionSrc)) {
    versionMeta = JSON.parse(fs.readFileSync(versionSrc, 'utf8'));
    for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
      const expected = versionMeta?.files?.[fileName]?.sha256?.toLowerCase();
      if (expected) {
        const actual = sha256File(path.join(sourceDir, fileName));
        if (actual !== expected) {
          throw new Error(
            `[sync-conpty] SHA-256 mismatch for ${fileName}: expected ${expected}, got ${actual}`
          );
        }
      }
    }
  }

  fs.mkdirSync(targetDir, { recursive: true });
  const synced = [];
  for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
    const src = path.join(sourceDir, fileName);
    const dst = path.join(targetDir, fileName);
    const srcHash = sha256File(src);
    const dstHash = fs.existsSync(dst) ? sha256File(dst) : null;
    if (srcHash !== dstHash) {
      fs.copyFileSync(src, dst);
      synced.push(fileName);
    }
  }

  if (options.copyVersionJson && fs.existsSync(versionSrc)) {
    fs.copyFileSync(versionSrc, path.join(targetDir, 'VERSION.json'));
  }

  return {
    ok: true,
    version: versionMeta?.packageVersion ?? null,
    targetDir,
    synced,
  };
}

const CONPTY_BASENAMES = new Set(['conpty.dll', 'openconsole.exe']);

export function findConptyDirs(searchRoot, { excludeRelPrefixes = [] } = {}) {
  const dirs = new Set();
  if (!fs.existsSync(searchRoot)) return [];
  const normExcludes = excludeRelPrefixes.map((p) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase());

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(searchRoot, full).replace(/\\/g, '/').toLowerCase();
      if (normExcludes.some((ex) => rel === ex || rel.startsWith(`${ex}/`))) {
        continue;
      }
      if (entry.isDirectory()) {
        walk(full);
      } else if (CONPTY_BASENAMES.has(entry.name.toLowerCase())) {
        dirs.add(path.dirname(full));
      }
    }
  };
  walk(searchRoot);
  return [...dirs].sort();
}

function getNodePtyExcludePrefixes(hostArchDir) {
  const otherWinArch = hostArchDir === 'win32-arm64' ? 'win32-x64' : 'win32-arm64';
  return ['third_party', `prebuilds/${otherWinArch}`, 'prebuilds/darwin-x64', 'prebuilds/darwin-arm64'];
}

export function syncAllConptyInDir(sourceDir, searchRoot, options = {}) {
  const { excludeRelPrefixes = [], ensureDirs = [], copyVersionJson = true } = options;
  const targets = new Set(findConptyDirs(searchRoot, { excludeRelPrefixes }));
  for (const dir of ensureDirs) {
    targets.add(path.resolve(dir));
  }
  const results = [];
  for (const targetDir of [...targets].sort()) {
    const result = syncConptyToDir(sourceDir, targetDir, { copyVersionJson });
    if (result.synced.length > 0) {
      console.log(
        `[sync-conpty] Synced ConPTY ${result.version ?? 'bundled'} (${result.synced.join(', ')}) -> ${targetDir}`
      );
    }
    results.push(result);
  }
  return results;
}

export function syncConptyToNodePty(customRepoRoot = repoRoot, options = {}) {
  if (process.platform !== 'win32' && !options.nodePtyRoot) {
    return { ok: true, skipped: true, reason: 'non-win32' };
  }
  const sourceDir = path.join(customRepoRoot, 'resources', 'conpty');
  if (!fs.existsSync(path.join(sourceDir, 'conpty.dll'))) {
    return { ok: true, skipped: true, reason: 'no-bundled-conpty' };
  }

  let nodePtyRoot = options.nodePtyRoot ?? null;
  if (!nodePtyRoot) {
    const require = createRequire(import.meta.url);
    const desktopDir = path.join(customRepoRoot, 'apps', 'desktop');
    const nodePtyEntry = require.resolve('node-pty', { paths: [desktopDir, customRepoRoot] });
    // node-pty entry resolves to <node-pty>/lib/index.js
    nodePtyRoot = path.dirname(path.dirname(nodePtyEntry));
  }

  const archDir =
    options.archDir ??
    (process.platform === 'win32' && process.arch === 'arm64' ? 'win32-arm64' : 'win32-x64');
  const ensureDirs = [];
  const prebuildDir = path.join(nodePtyRoot, 'prebuilds', archDir);
  if (fs.existsSync(prebuildDir)) {
    ensureDirs.push(path.join(prebuildDir, 'conpty'));
  }
  const releaseDir = path.join(nodePtyRoot, 'build', 'Release');
  if (fs.existsSync(path.join(releaseDir, 'conpty.node'))) {
    ensureDirs.push(path.join(releaseDir, 'conpty'));
  }

  const excludeRelPrefixes = getNodePtyExcludePrefixes(archDir);
  const results = syncAllConptyInDir(sourceDir, nodePtyRoot, {
    excludeRelPrefixes,
    ensureDirs,
    copyVersionJson: true,
  });

  if (results.length === 0) {
    return { ok: true, skipped: true, reason: `target-missing:${archDir}` };
  }

  const version = results.find((r) => r.version)?.version ?? null;
  const allSynced = results.flatMap((r) =>
    r.synced.map((f) => `${path.relative(nodePtyRoot, r.targetDir).replace(/\\/g, '/')}/${f}`)
  );
  return {
    ok: true,
    version,
    syncedDirs: results,
    synced: allSynced,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = syncConptyToNodePty();
  console.log(JSON.stringify(res, null, 2));
}
