import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { syncConptyToNodePty } from '../../../scripts/sync-conpty.mjs';
import { buildPtyHost } from './build-pty-host.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function build() {
  const outMain = path.join(rootDir, 'dist', 'main');
  const outPreload = path.join(rootDir, 'dist', 'preload');
  const outResources = path.join(rootDir, 'dist', 'resources');

  fs.mkdirSync(outMain, { recursive: true });
  fs.mkdirSync(outPreload, { recursive: true });
  fs.mkdirSync(outResources, { recursive: true });

  const isSignedBuild = process.env.TERMI_SIGNED_BUILD === '1';
  const releaseChannel = process.env.TERMI_RELEASE_CHANNEL || (isSignedBuild ? 'signed-release' : 'unsigned-rc');
  const signerPublisher = process.env.TERMI_SIGNER_PUBLISHER || '';
  const signerThumbprint = process.env.TERMI_SIGNER_THUMBPRINT || '';
  const updateOwner = process.env.TERMI_UPDATE_OWNER || 'trminh18122022leo-gif';
  const updateRepo = process.env.TERMI_UPDATE_REPO || '_termi_';

  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src', 'main', 'index.ts')],
      outfile: path.join(outMain, 'index.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      sourcemap: true,
      external: ['electron', 'node-pty'],
      define: {
        __TERMI_SIGNED_BUILD__: JSON.stringify(isSignedBuild),
        __TERMI_RELEASE_CHANNEL__: JSON.stringify(releaseChannel),
        __TERMI_SIGNER_PUBLISHER__: JSON.stringify(signerPublisher),
        __TERMI_SIGNER_THUMBPRINT__: JSON.stringify(signerThumbprint),
        __TERMI_UPDATE_OWNER__: JSON.stringify(updateOwner),
        __TERMI_UPDATE_REPO__: JSON.stringify(updateRepo),
      },
      logLevel: 'info',
    }),
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src', 'preload', 'index.ts')],
      outfile: path.join(outPreload, 'index.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      sourcemap: true,
      external: ['electron'],
      logLevel: 'info',
    }),
  ]);

  // Sync verified bundled ConPTY v1.25+ into node-pty on Windows so runtime loads v1.25+
  if (process.platform === 'win32') {
    syncConptyToNodePty(path.resolve(rootDir, '..', '..'));
  }

  // Build zero-crate Rust out-of-process PTY Host on Windows (no-op on macOS/Linux)
  if (process.platform === 'win32') {
    buildPtyHost();
  }

  // Copy shell integration helper scripts (session-only, never modifies user profiles)
  const srcScripts = path.join(rootDir, 'resources', 'shell-integration');
  const dstScripts = path.join(outResources, 'shell-integration');
  if (fs.existsSync(srcScripts)) {
    fs.mkdirSync(dstScripts, { recursive: true });
    for (const entry of fs.readdirSync(srcScripts)) {
      fs.copyFileSync(path.join(srcScripts, entry), path.join(dstScripts, entry));
    }
  }
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
