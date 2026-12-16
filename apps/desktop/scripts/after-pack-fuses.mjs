import path from 'node:path';
import { flipFuses, FuseVersion, FuseV1Options } from '@electron/fuses';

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
