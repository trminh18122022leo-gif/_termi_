import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '..', '..');
const crateDir = path.join(repoRoot, 'native', 'pty-host');
const manifestPath = path.join(crateDir, 'Cargo.toml');
const targetExePath = path.join(
  crateDir,
  'target',
  'release',
  'termi-pty-host.exe'
);
const outputDir = path.join(desktopDir, 'resources', 'pty-host');
const outputExePath = path.join(outputDir, 'termi-pty-host.exe');

export function buildPtyHost() {
  if (process.platform !== 'win32') {
    console.log('[build-pty-host] Skipping Windows PTY Host build on non-win32 platform.');
    return { skipped: true };
  }

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`[build-pty-host] Cargo manifest not found: ${manifestPath}`);
  }

  console.log('[build-pty-host] Building zero-crate Rust PTY Host (release, CFG/ASLR/DEP)...');
  const res = spawnSync(
    'cargo',
    ['build', '--release'],
    {
      cwd: crateDir,
      stdio: 'inherit',
      env: { ...process.env },
    }
  );
  if (res.error) {
    throw new Error(`[build-pty-host] Failed to execute cargo: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`[build-pty-host] cargo build --release exited with status ${res.status}`);
  }
  if (!fs.existsSync(targetExePath)) {
    throw new Error(`[build-pty-host] Expected built binary missing: ${targetExePath}`);
  }

  fs.mkdirSync(outputDir, { recursive: true });
  fs.copyFileSync(targetExePath, outputExePath);
  const bytes = fs.statSync(outputExePath).size;
  console.log(`[build-pty-host] Ready: ${outputExePath} (${bytes.toLocaleString()} bytes)`);
  return { skipped: false, exePath: outputExePath, bytes };
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCli) {
  buildPtyHost();
}
