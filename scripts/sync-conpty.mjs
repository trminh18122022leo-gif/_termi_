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

export function syncConptyToNodePty(customRepoRoot = repoRoot) {
  if (process.platform !== 'win32') {
    return { ok: true, skipped: true, reason: 'non-win32' };
  }
  const sourceDir = path.join(customRepoRoot, 'resources', 'conpty');
  if (!fs.existsSync(path.join(sourceDir, 'conpty.dll'))) {
    return { ok: true, skipped: true, reason: 'no-bundled-conpty' };
  }

  const require = createRequire(import.meta.url);
  const desktopDir = path.join(customRepoRoot, 'apps', 'desktop');
  const nodePtyEntry = require.resolve('node-pty', { paths: [desktopDir, customRepoRoot] });
  // node-pty entry resolves to <node-pty>/lib/index.js
  const nodePtyRoot = path.dirname(path.dirname(nodePtyEntry));
  const archDir = process.arch === 'arm64' ? 'win32-arm64' : 'win32-x64';
  const prebuildTargetDir = path.join(nodePtyRoot, 'prebuilds', archDir, 'conpty');
  const releaseDir = path.join(nodePtyRoot, 'build', 'Release');
  const releaseTargetDir = path.join(releaseDir, 'conpty');

  const targets = [];
  if (fs.existsSync(prebuildTargetDir)) {
    targets.push(prebuildTargetDir);
  }
  if (fs.existsSync(path.join(releaseDir, 'conpty.node'))) {
    targets.push(releaseTargetDir);
  }

  if (targets.length === 0) {
    return { ok: true, skipped: true, reason: `target-missing:${archDir}` };
  }

  const results = [];
  for (const targetDir of targets) {
    const result = syncConptyToDir(sourceDir, targetDir, { copyVersionJson: true });
    if (result.synced.length > 0) {
      console.log(
        `[sync-conpty] Synced ConPTY ${result.version ?? 'bundled'} (${result.synced.join(', ')}) -> ${targetDir}`
      );
    }
    results.push(result);
  }

  return results[results.length - 1];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = syncConptyToNodePty();
  console.log(JSON.stringify(res, null, 2));
}
