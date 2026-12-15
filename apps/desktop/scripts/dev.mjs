import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, '..');

async function startDev() {
  // 1. Build main & preload
  await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'build-electron.mjs')], {
      cwd: appDir,
      stdio: 'inherit',
    });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build-electron exited ${code}`))));
  });

  // 2. Start Vite renderer server on 127.0.0.1:5173
  const server = await createServer({
    configFile: path.join(appDir, 'vite.config.ts'),
  });
  await server.listen();
  const address = server.resolvedUrls?.local?.[0] ?? 'http://127.0.0.1:5173';
  console.log(`[termi] Renderer dev server ready at ${address}`);

  // 3. Launch Electron pointing to dev server
  const electronBin = process.platform === 'win32'
    ? path.join(appDir, 'node_modules', '.bin', 'electron.cmd')
    : path.join(appDir, 'node_modules', '.bin', 'electron');

  const child = spawn(electronBin, ['.'], {
    cwd: appDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      TERMI_DEV_SERVER_URL: address,
    },
  });

  child.on('exit', async (code) => {
    await server.close();
    process.exit(code ?? 0);
  });
}

startDev().catch((err) => {
  console.error(err);
  process.exit(1);
});
