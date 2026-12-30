import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { flipFuses, FuseVersion, FuseV1Options } from '@electron/fuses';
import { syncAllConptyInDir } from '../../../scripts/sync-conpty.mjs';
import { verifyPackagedConpty } from '../../../scripts/verify-conpty.mjs';
import { verifyPtyHostBinary } from '../../../scripts/verify-pty-host.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoVersionJsonPath = path.resolve(__dirname, '../../../resources/conpty/VERSION.json');

function findWindowsBinariesRecursive(rootDir, baseDir = rootDir) {
  if (!fs.existsSync(rootDir)) return [];
  const hits = [];
  for (const dirent of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, dirent.name);
    if (dirent.isDirectory()) {
      hits.push(...findWindowsBinariesRecursive(full, baseDir));
    } else if (/\.(exe|dll)$/i.test(dirent.name)) {
      hits.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return hits;
}

function findFilesNamedRecursive(rootDir, targetFileName) {
  if (!fs.existsSync(rootDir)) return [];
  const hits = [];
  for (const dirent of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, dirent.name);
    if (dirent.isDirectory()) {
      hits.push(...findFilesNamedRecursive(full, targetFileName));
    } else if (dirent.name === targetFileName) {
      hits.push(full);
    }
  }
  return hits;
}

function resolveLinuxExecutable(appOutDir, packager, productFilename) {
  const candidates = [
    packager.executableName,
    productFilename.toLowerCase(),
    productFilename,
  ].filter(Boolean);
  for (const name of candidates) {
    const candidatePath = path.join(appOutDir, name);
    if (fs.existsSync(candidatePath)) return candidatePath;
  }
  return path.join(appOutDir, packager.executableName || productFilename.toLowerCase());
}

/**
 * electron-builder afterPack hook.
 * Flips mandatory Electron security fuses on packaged desktop executables.
 */
export default async function afterPack(context) {
  const { electronPlatformName, appOutDir, packager } = context;
  const productFilename = packager.appInfo.productFilename;

  let executablePath;
  if (electronPlatformName === 'darwin') {
    const helpers = findFilesNamedRecursive(appOutDir, 'spawn-helper');
    for (const helper of helpers) {
      try {
        fs.chmodSync(helper, 0o755);
        console.log(`[termi:cross-platform] Ensured executable mode 0755 on ${helper}`);
      } catch (err) {
        throw new Error(
          `[termi:cross-platform] Failed to chmod spawn-helper ${helper}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  if (electronPlatformName === 'win32') {
    executablePath = path.join(appOutDir, `${productFilename}.exe`);
  } else if (electronPlatformName === 'darwin') {
    executablePath = path.join(appOutDir, `${productFilename}.app`);
  } else {
    executablePath = resolveLinuxExecutable(appOutDir, packager, productFilename);
  }

  console.log(`[termi:fuses] Flipping security fuses on ${executablePath}`);

  if (electronPlatformName !== 'win32') {
    const leakedWinBins = findWindowsBinariesRecursive(appOutDir);
    if (leakedWinBins.length > 0) {
      throw new Error(
        `[termi:cross-platform] Windows binary leak detected in ${electronPlatformName} bundle: ${leakedWinBins
          .slice(0, 12)
          .join(', ')}`
      );
    }
  }

  if (electronPlatformName === 'darwin') {
    const helpers = findFilesNamedRecursive(appOutDir, 'spawn-helper');
    for (const helper of helpers) {
      try {
        fs.chmodSync(helper, 0o755);
        console.log(`[termi:cross-platform] Ensured executable mode 0755 on ${helper}`);
      } catch (err) {
        throw new Error(
          `[termi:cross-platform] Failed to chmod spawn-helper ${helper}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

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
    const ensureDirs = [];
    const unpackedPrebuildDir = path.join(nodePtyUnpacked, 'prebuilds', archDir);
    if (fs.existsSync(unpackedPrebuildDir)) {
      ensureDirs.push(path.join(unpackedPrebuildDir, 'conpty'));
    }
    const unpackedReleaseDir = path.join(nodePtyUnpacked, 'build', 'Release');
    if (fs.existsSync(path.join(unpackedReleaseDir, 'conpty.node'))) {
      ensureDirs.push(path.join(unpackedReleaseDir, 'conpty'));
    }
    if (hasBundledConpty && fs.existsSync(nodePtyUnpacked)) {
      const otherWinArch = archDir === 'win32-arm64' ? 'win32-x64' : 'win32-arm64';
      const syncResults = syncAllConptyInDir(bundledConpty, nodePtyUnpacked, {
        copyVersionJson: true,
        ensureDirs,
        excludeRelPrefixes: ['third_party', `prebuilds/${otherWinArch}`, 'prebuilds/darwin-x64', 'prebuilds/darwin-arm64'],
      });
      const updated = syncResults.filter((r) => r.synced.length > 0);
      console.log(
        `[termi:conpty] Synced bundled ConPTY into ${syncResults.length} node-pty dir(s) (${
          updated.length > 0
            ? updated.map((r) => `${path.relative(nodePtyUnpacked, r.targetDir)}:[${r.synced.join(',')}]`).join('; ')
            : 'all up-to-date'
        }).`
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

    const ptyHostPath = path.join(appOutDir, 'resources', 'pty-host', 'termi-pty-host.exe');
    const ptyHostRes = verifyPtyHostBinary(ptyHostPath);
    if (!ptyHostRes.ok) {
      throw new Error(
        `[termi:pty-host] Packaged PTY Host verification FAILED:\n${ptyHostRes.errors.join('\n')}`
      );
    }
    console.log(
      `[termi:pty-host] Verified ${ptyHostPath} (${ptyHostRes.bytes} bytes, GuardFlags=0x${ptyHostRes.peSecurity.guardFlags.toString(16)}, v${ptyHostRes.peVersion.fileVersion}).`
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
