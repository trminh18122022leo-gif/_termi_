import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRootDir = path.resolve(__dirname, '..');

/**
 * Locate `@electron/rebuild/lib/cli.js` without requiring it as a direct workspace dependency.
 * Checks `apps/desktop/node_modules`, root `node_modules`, and pnpm's `.pnpm/@electron+rebuild@*` store.
 */
export function resolveElectronRebuildCli(rootDir = defaultRootDir) {
  const directCandidates = [
    path.join(rootDir, 'apps', 'desktop', 'node_modules', '@electron', 'rebuild', 'lib', 'cli.js'),
    path.join(rootDir, 'node_modules', '@electron', 'rebuild', 'lib', 'cli.js'),
  ];
  for (const candidate of directCandidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
  if (fs.existsSync(pnpmDir)) {
    const entries = fs
      .readdirSync(pnpmDir)
      .filter((name) => name.startsWith('@electron+rebuild@'))
      .sort()
      .reverse();
    for (const name of entries) {
      const candidate = path.join(
        pnpmDir,
        name,
        'node_modules',
        '@electron',
        'rebuild',
        'lib',
        'cli.js'
      );
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

/**
 * Locate the installed `node-pty` package root directory from `apps/desktop`.
 */
export function resolveNodePtyRoot(rootDir = defaultRootDir) {
  const desktopPkg = path.join(rootDir, 'apps', 'desktop', 'package.json');
  const req = createRequire(desktopPkg);
  const entry = req.resolve('node-pty');
  return path.dirname(path.dirname(entry));
}

/**
 * Ensure POSIX `node-pty` `spawn-helper` binaries have executable permissions (`0o755`).
 * Prebuilt `node-pty@1.1.0` tarballs on macOS can lose execute bits on extraction,
 * causing `Error: posix_spawnp failed.` at runtime.
 */
export function ensurePosixSpawnHelperPermissions(
  nodePtyRoot,
  platform = process.platform
) {
  const relCandidates = [
    path.join('prebuilds', 'darwin-arm64', 'spawn-helper'),
    path.join('prebuilds', 'darwin-x64', 'spawn-helper'),
    path.join('build', 'Release', 'spawn-helper'),
  ];

  const found = [];
  const updated = [];
  for (const rel of relCandidates) {
    const full = path.join(nodePtyRoot, rel);
    if (!fs.existsSync(full)) continue;
    found.push(full);
    if (platform !== 'win32') {
      const st = fs.statSync(full);
      if ((st.mode & 0o111) !== 0o111) {
        fs.chmodSync(full, 0o755);
        updated.push(full);
      }
    }
  }
  return { found, updated };
}

function runCli() {
  const chmodOnly = process.argv.includes('--chmod-only');
  const rootDir = defaultRootDir;
  const nodePtyRoot = resolveNodePtyRoot(rootDir);

  if (chmodOnly) {
    const res = ensurePosixSpawnHelperPermissions(nodePtyRoot);
    console.log(
      `[rebuild-node-pty] chmod-only checked ${res.found.length} spawn-helper binary(ies), updated ${res.updated.length}.`
    );
    for (const p of res.updated) {
      console.log(`[rebuild-node-pty] chmod 0755 -> ${p}`);
    }
    return;
  }

  const rebuildCli = resolveElectronRebuildCli(rootDir);
  if (!rebuildCli) {
    console.error('[rebuild-node-pty] Unable to locate @electron/rebuild/lib/cli.js in workspace.');
    process.exit(1);
  }

  const desktopDir = path.join(rootDir, 'apps', 'desktop');
  const desktopPkgPath = path.join(desktopDir, 'package.json');
  const desktopPkg = JSON.parse(fs.readFileSync(desktopPkgPath, 'utf8'));
  const electronVersion = desktopPkg.devDependencies?.electron;
  if (!electronVersion) {
    console.error('[rebuild-node-pty] Missing devDependencies.electron in apps/desktop/package.json.');
    process.exit(1);
  }

  const desktopReq = createRequire(desktopPkgPath);
  const electronDir = path.dirname(desktopReq.resolve('electron/package.json'));

  console.log(
    `[rebuild-node-pty] Rebuilding node-pty from source for Electron ${electronVersion} using ${rebuildCli}`
  );
  const res = spawnSync(
    process.execPath,
    [
      rebuildCli,
      '--module-dir',
      desktopDir,
      '--only',
      'node-pty',
      '--force',
      '--build-from-source',
      '--version',
      electronVersion,
      '--electron-prebuilt-dir',
      electronDir,
    ],
    {
      cwd: rootDir,
      stdio: 'inherit',
      env: process.env,
    }
  );
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }

  const permRes = ensurePosixSpawnHelperPermissions(nodePtyRoot);
  console.log(
    `[rebuild-node-pty] Verified ${permRes.found.length} spawn-helper binary(ies), updated ${permRes.updated.length}.`
  );
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  runCli();
}
