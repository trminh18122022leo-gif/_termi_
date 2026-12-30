import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/**
 * Resolve the packaged Electron binary path for fuse inspection across platforms.
 */
export function resolvePackagedBinaryPath({
  platform = process.platform,
  releaseDir = path.resolve(process.cwd(), 'release'),
  explicitPath = '',
  existsSync = fs.existsSync,
} = {}) {
  if (explicitPath) {
    return path.resolve(process.cwd(), explicitPath);
  }

  const candidates =
    platform === 'win32'
      ? [path.join(releaseDir, 'win-unpacked', 'Termi.exe')]
      : platform === 'darwin'
        ? [
            path.join(releaseDir, 'mac-arm64', 'Termi.app', 'Contents', 'MacOS', 'Termi'),
            path.join(releaseDir, 'mac-universal', 'Termi.app', 'Contents', 'MacOS', 'Termi'),
            path.join(releaseDir, 'mac', 'Termi.app', 'Contents', 'MacOS', 'Termi'),
          ]
        : [
            path.join(releaseDir, 'linux-unpacked', 'termi'),
            path.join(releaseDir, 'linux-unpacked', 'Termi'),
            path.join(releaseDir, 'linux-arm64-unpacked', 'termi'),
          ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

export async function verifyFusesOnBinary(exePath) {
  const require = createRequire(import.meta.url);
  // Resolve @electron/fuses from apps/desktop/node_modules
  const fusesPkgPath = require.resolve('@electron/fuses', {
    paths: [path.resolve(process.cwd(), 'apps/desktop')],
  });
  const { getCurrentFuseWire, FuseState, FuseV1Options } = require(fusesPkgPath);

  if (!fs.existsSync(exePath)) {
    return {
      binary: exePath,
      status: 'FAIL',
      error: `[verify-fuses] Binary not found: ${exePath}`,
      fuses: [],
    };
  }

  const wire = await getCurrentFuseWire(exePath);

  const expected = [
    { name: 'RunAsNode', opt: FuseV1Options.RunAsNode, want: FuseState.DISABLE },
    { name: 'EnableCookieEncryption', opt: FuseV1Options.EnableCookieEncryption, want: FuseState.ENABLE },
    { name: 'EnableNodeOptionsEnvironmentVariable', opt: FuseV1Options.EnableNodeOptionsEnvironmentVariable, want: FuseState.DISABLE },
    { name: 'EnableNodeCliInspectArguments', opt: FuseV1Options.EnableNodeCliInspectArguments, want: FuseState.DISABLE },
    { name: 'EnableEmbeddedAsarIntegrityValidation', opt: FuseV1Options.EnableEmbeddedAsarIntegrityValidation, want: FuseState.ENABLE },
    { name: 'OnlyLoadAppFromAsar', opt: FuseV1Options.OnlyLoadAppFromAsar, want: FuseState.ENABLE },
  ];

  const results = [];
  let allOk = true;
  for (const item of expected) {
    const actual = wire[item.opt];
    const pass = actual === item.want;
    if (!pass) allOk = false;
    results.push({
      fuse: item.name,
      expected: item.want === FuseState.ENABLE ? 'ENABLE' : 'DISABLE',
      actual: actual === FuseState.ENABLE ? 'ENABLE' : actual === FuseState.DISABLE ? 'DISABLE' : String(actual),
      pass,
    });
  }

  return { binary: exePath, status: allOk ? 'PASS' : 'FAIL', fuses: results };
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const exePath = resolvePackagedBinaryPath({
    platform: process.platform,
    releaseDir: path.resolve(process.cwd(), 'release'),
    explicitPath: process.argv[2] || '',
  });
  const report = await verifyFusesOnBinary(exePath);
  if (report.error) {
    console.error(report.error);
    process.exit(1);
  }
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'PASS') process.exit(1);
}
