import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');

function getArg(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const platform = getArg('--platform', process.platform === 'darwin' ? 'mac' : 'linux');
const arch = getArg('--arch', process.arch === 'arm64' ? 'arm64' : 'x64');

if (platform !== 'mac' && platform !== 'linux') {
  console.error(`[package-posix] Unsupported --platform "${platform}". Expected: mac | linux`);
  process.exit(1);
}

const env = { ...process.env };
if (!env.CSC_LINK && !env.CSC_NAME) {
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
}

function run(cmd, args) {
  const res = spawnSync(cmd, args, {
    cwd: desktopDir,
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

run('node', ['./scripts/build-electron.mjs']);
run('corepack', ['pnpm', 'exec', 'vite', 'build']);

if (platform === 'mac') {
  run('corepack', [
    'pnpm',
    'exec',
    'electron-builder',
    '--mac',
    'dmg',
    `--${arch}`,
    '--publish',
    'never',
    '--config',
    './electron-builder.yml',
  ]);
} else {
  run('corepack', [
    'pnpm',
    'exec',
    'electron-builder',
    '--linux',
    'deb',
    'AppImage',
    `--${arch}`,
    '--publish',
    'never',
    '--config',
    './electron-builder.yml',
  ]);
}
