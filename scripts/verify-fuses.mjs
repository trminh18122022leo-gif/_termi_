import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Resolve @electron/fuses from apps/desktop/node_modules
const fusesPkgPath = require.resolve('@electron/fuses', {
  paths: [path.resolve(process.cwd(), 'apps/desktop')],
});
const { getCurrentFuseWire, FuseState, FuseV1Options } = require(fusesPkgPath);

const exePath = path.resolve(
  process.cwd(),
  process.argv[2] || 'release/win-unpacked/Termi.exe'
);

if (!fs.existsSync(exePath)) {
  console.error(`[verify-fuses] Binary not found: ${exePath}`);
  process.exit(1);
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

console.log(JSON.stringify({ binary: exePath, status: allOk ? 'PASS' : 'FAIL', fuses: results }, null, 2));
if (!allOk) process.exit(1);
