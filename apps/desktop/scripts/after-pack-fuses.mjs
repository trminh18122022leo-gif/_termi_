import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { flipFuses, FuseVersion, FuseV1Options } from '@electron/fuses';
import { syncConptyToDir } from '../../../scripts/sync-conpty.mjs';
import { verifyPackagedConpty } from '../../../scripts/verify-conpty.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoVersionJsonPath = path.resolve(__dirname, '../../../resources/conpty/VERSION.json');

/**
 * electron-builder afterPack hook.
 * Flips mandatory Electron security fuses on packaged desktop executables.
 */
export default async function afterPack(context) {
  const { electronPlatformName, appOutDir, packager } = context;
  const productFilename = packager.appInfo.productFilename;

  let executablePath;
  if (electronPlatformName === 'win32') {
    executablePath = path.join(appOutDir, `${productFilename}.exe`);
  } else if (electronPlatformName === 'darwin') {
    executablePath = path.join(appOutDir, `${productFilename}.app`);
  } else {
    executablePath = path.join(appOutDir, packager.executableName || productFilename.toLowerCase());
  }

  console.log(`[termi:fuses] Flipping security fuses on ${executablePath}`);

  if (electronPlatformName === 'win32') {
    const bundledConpty = path.join(appOutDir, 'resources', 'conpty');
    const archDir = context.arch === 3 ? 'win32-arm64' : 'win32-x64';
    const hasBundledConpty =
      fs.existsSync(path.join(bundledConpty, 'conpty.dll')) &&
      fs.existsSync(path.join(bundledConpty, 'OpenConsole.exe'));
    const nodePtyUnpacked = path.join(
      appOutDir,
      'resources',
      'app.asar.unpacked',
      'node_modules',
      'node-pty'
    );
    const unpackedConpty = path.join(nodePtyUnpacked, 'prebuilds', archDir, 'conpty');
    if (hasBundledConpty && fs.existsSync(unpackedConpty)) {
      const syncRes = syncConptyToDir(bundledConpty, unpackedConpty, { copyVersionJson: true });
      console.log(
        `[termi:conpty] Synced bundled ConPTY ${syncRes.version ?? ''} into packaged node-pty (${syncRes.synced.join(', ') || 'up-to-date'}).`
      );
    }
    const unpackedReleaseDir = path.join(nodePtyUnpacked, 'build', 'Release');
    const unpackedReleaseConpty = path.join(unpackedReleaseDir, 'conpty');
    if (hasBundledConpty && fs.existsSync(path.join(unpackedReleaseDir, 'conpty.node'))) {
      const syncRes = syncConptyToDir(bundledConpty, unpackedReleaseConpty, { copyVersionJson: true });
      console.log(
        `[termi:conpty] Synced bundled ConPTY ${syncRes.version ?? ''} into packaged node-pty build/Release (${syncRes.synced.join(', ') || 'up-to-date'}).`
      );
    }
    const verifyRes = verifyPackagedConpty({
      appOutDir,
      expectedVersionJsonPath: repoVersionJsonPath,
    });
    if (!verifyRes.ok) {
      throw new Error(
        `[termi:conpty] Packaged ConPTY integrity check FAILED:\n${verifyRes.errors.join('\n')}`
      );
    }
    console.log(
      `[termi:conpty] Verified ${verifyRes.checkedFiles.length} ConPTY binaries (v${verifyRes.packageVersion}) across resources & app.asar.unpacked.`
    );
  }

  await flipFuses(executablePath, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: electronPlatformName === 'darwin',
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });

  console.log('[termi:fuses] All 6 mandatory Electron security fuses flipped successfully.');
}
