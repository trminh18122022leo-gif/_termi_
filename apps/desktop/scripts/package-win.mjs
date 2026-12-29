import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');

const modeIdx = process.argv.indexOf('--mode');
const mode = modeIdx >= 0 ? process.argv[modeIdx + 1] : 'rc';

if (!['rc', 'prod', 'msix'].includes(mode)) {
  console.error(`[package-win] Unsupported mode "${mode}". Expected: rc | prod | msix`);
  process.exit(1);
}

const env = { ...process.env };

function runStep(cmd, args, stepEnv = env) {
  const isWinCmd = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(cmd);
  const res = isWinCmd
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `"\"${cmd}\" ${args.map((a) => `"${a}"`).join(' ')}"`], {
        cwd: desktopDir,
        env: stepEnv,
        stdio: 'inherit',
        windowsVerbatimArguments: true,
      })
    : spawnSync(cmd, args, {
        cwd: desktopDir,
        env: stepEnv,
        stdio: 'inherit',
      });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const builderBin = path.join(
  desktopDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder'
);
const viteBin = path.join(
  desktopDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'vite.cmd' : 'vite'
);
const localElectronDist = path.join(desktopDir, 'node_modules', 'electron', 'dist');
const electronDistArgs =
  process.platform === 'win32' &&
  process.arch === 'x64' &&
  fs.existsSync(path.join(localElectronDist, 'electron.exe'))
    ? [`-c.electronDist=${localElectronDist}`]
    : [];

if (process.platform === 'win32') {
  console.log('[package-win] Syncing and verifying bundled ConPTY PE FileVersion & SHA-256 (pre-package gate)...');
  runStep(process.execPath, [path.resolve(__dirname, '../../../scripts/sync-conpty.mjs')], env);
  runStep(process.execPath, [path.resolve(__dirname, '../../../scripts/verify-conpty.mjs'), '--mode', 'workspace'], env);
}

if (mode === 'rc') {
  env.TERMI_SIGNED_BUILD = '0';
  env.TERMI_RELEASE_CHANNEL = 'unsigned-rc';
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

  console.log('[package-win:rc] Building unsigned Windows x64 RC artifacts (Fuses enabled, autoUpdate disabled)...');
  runStep(process.execPath, [path.join(__dirname, 'build-electron.mjs')], env);
  runStep(viteBin, ['build'], env);
  runStep(
    builderBin,
    ['--win', 'nsis', 'portable', '--x64', '--config', './electron-builder.yml', ...electronDistArgs],
    env
  );
  process.exit(0);
}

if (mode === 'prod') {
  const hasPfx = Boolean(env.WIN_CSC_LINK && env.WIN_CSC_KEY_PASSWORD);
  const hasAzure = Boolean(
    env.AZURE_TRUSTED_SIGNING_ENDPOINT &&
      env.AZURE_TRUSTED_SIGNING_ACCOUNT &&
      env.AZURE_TRUSTED_SIGNING_CERT_PROFILE
  );

  if (!hasPfx && !hasAzure) {
    console.error(
      [
        '[package-win:prod] REFUSING TO BUILD UNSIGNED GA ARTIFACT.',
        'Production Windows GA builds require valid code-signing credentials:',
        '  Option A (Authenticode PFX/HSM): set WIN_CSC_LINK and WIN_CSC_KEY_PASSWORD',
        '  Option B (Azure Trusted Signing): set AZURE_TRUSTED_SIGNING_ENDPOINT, AZURE_TRUSTED_SIGNING_ACCOUNT, and AZURE_TRUSTED_SIGNING_CERT_PROFILE',
        'Use `corepack pnpm package:win:rc` to build explicitly labeled unsigned release candidates.',
      ].join('\n')
    );
    process.exit(1);
  }

  env.TERMI_SIGNED_BUILD = '1';
  env.TERMI_RELEASE_CHANNEL = 'signed-release';

  const extraConfig = [
    '-c.nsis.artifactName=${productName}-${version}-win-${arch}-setup.${ext}',
    '-c.portable.artifactName=${productName}-${version}-win-${arch}-portable.${ext}',
    '-c.publish.provider=github',
    '-c.publish.owner=termi-dev',
    '-c.publish.repo=termi',
  ];

  if (hasAzure) {
    extraConfig.push(
      `-c.win.azureSignOptions.endpoint=${env.AZURE_TRUSTED_SIGNING_ENDPOINT}`,
      `-c.win.azureSignOptions.codeSigningAccountName=${env.AZURE_TRUSTED_SIGNING_ACCOUNT}`,
      `-c.win.azureSignOptions.certificateProfileName=${env.AZURE_TRUSTED_SIGNING_CERT_PROFILE}`
    );
    if (env.AZURE_TRUSTED_SIGNING_PUBLISHER) {
      extraConfig.push(`-c.win.azureSignOptions.publisherName=${env.AZURE_TRUSTED_SIGNING_PUBLISHER}`);
    }
  }

  console.log('[package-win:prod] Building SIGNED Windows x64 GA artifacts + latest.yml...');
  runStep(process.execPath, [path.join(__dirname, 'build-electron.mjs')], env);
  runStep(viteBin, ['build'], env);
  runStep(
    builderBin,
    [
      '--win',
      'nsis',
      'portable',
      '--x64',
      '--publish',
      'never',
      '--config',
      './electron-builder.yml',
      ...electronDistArgs,
      ...extraConfig,
    ],
    env
  );
  process.exit(0);
}

if (mode === 'msix') {
  env.TERMI_SIGNED_BUILD = '0';
  env.TERMI_RELEASE_CHANNEL = 'msix-store';
  if (!env.WIN_CSC_LINK) {
    env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  }
  const identityName = env.WIN_STORE_IDENTITY_NAME || 'Katarinabluu.Termi';
  const publisher = env.WIN_STORE_PUBLISHER || 'CN=E1D47F77-4A83-491A-988E-77E0D945C830';
  const publisherDisplayName = env.WIN_STORE_PUBLISHER_DISPLAY_NAME || 'Katarinabluu';
  console.log(
    `[package-win:msix] Building Windows Store MSIX/AppX package (identity=${identityName}, publisher=${publisher}, autoUpdate disabled)...`
  );
  runStep(process.execPath, [path.join(__dirname, 'build-electron.mjs')], env);
  runStep(viteBin, ['build'], env);
  runStep(
    builderBin,
    [
      '--win',
      'appx',
      '--x64',
      '--config',
      './electron-builder.yml',
      ...electronDistArgs,
      `-c.appx.identityName=${identityName}`,
      `-c.appx.publisher=${publisher}`,
      `-c.appx.publisherDisplayName=${publisherDisplayName}`,
    ],
    env
  );
  process.exit(0);
}
