import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');

export const SIGNING_ENV_VARS_TO_STRIP = [
  'WIN_CSC_LINK',
  'WIN_CSC_KEY_PASSWORD',
  'WIN_CSC_PUBLISHER_NAME',
  'WIN_CSC_CERT_THUMBPRINT',
  'WIN_CSC_RFC3161_TIMESTAMP_SERVER',
  'WIN_CSC_TIMESTAMP_SERVER',
  'CSC_LINK',
  'CSC_KEY_PASSWORD',
  'AZURE_TRUSTED_SIGNING_ENDPOINT',
  'AZURE_TRUSTED_SIGNING_ACCOUNT',
  'AZURE_TRUSTED_SIGNING_CERT_PROFILE',
  'AZURE_TRUSTED_SIGNING_PUBLISHER',
  'AZURE_TRUSTED_SIGNING_USE_CLI_CREDENTIAL',
  'TERMI_SIGNER_PUBLISHER',
  'TERMI_SIGNER_THUMBPRINT',
];

export function stripSigningEnv(sourceEnv) {
  const clean = { ...sourceEnv };
  for (const key of SIGNING_ENV_VARS_TO_STRIP) {
    delete clean[key];
  }
  return clean;
}

function isLikelyLocalPfxPath(rawLink) {
  const trimmed = rawLink.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return false;
  if (/^file:\/\//i.test(trimmed)) return true;
  if (/\.(pfx|p12)$/i.test(trimmed)) return true;
  // Base64 blobs are long and typically lack path separators or drive letters; reject only obvious paths
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) return true;
  if (trimmed.startsWith('./') || trimmed.startsWith('.\\') || trimmed.startsWith('\\\\')) return true;
  return false;
}

/**
 * Pure, fail-closed validator for production Windows code-signing configuration.
 * Supports Azure Trusted Signing and Authenticode PFX via environment variables only.
 */
export function resolveProdSigningConfig(env, options = {}) {
  const fileExists = options.fileExists ?? ((p) => fs.existsSync(p));
  const errors = [];

  const azureKeys = [
    env.AZURE_TRUSTED_SIGNING_ENDPOINT,
    env.AZURE_TRUSTED_SIGNING_ACCOUNT,
    env.AZURE_TRUSTED_SIGNING_CERT_PROFILE,
    env.AZURE_TRUSTED_SIGNING_PUBLISHER,
    env.AZURE_TRUSTED_SIGNING_USE_CLI_CREDENTIAL,
  ];
  const anyAzure = azureKeys.some((v) => Boolean(v && String(v).trim()));

  const anyPfx = Boolean(
    (env.WIN_CSC_LINK && String(env.WIN_CSC_LINK).trim()) ||
      (env.WIN_CSC_KEY_PASSWORD && String(env.WIN_CSC_KEY_PASSWORD).trim())
  );

  if (anyAzure) {
    const endpoint = String(env.AZURE_TRUSTED_SIGNING_ENDPOINT ?? '').trim();
    const account = String(env.AZURE_TRUSTED_SIGNING_ACCOUNT ?? '').trim();
    const profile = String(env.AZURE_TRUSTED_SIGNING_CERT_PROFILE ?? '').trim();
    const publisher = String(env.AZURE_TRUSTED_SIGNING_PUBLISHER ?? '').trim();

    if (!endpoint) errors.push('Missing required env var: AZURE_TRUSTED_SIGNING_ENDPOINT');
    if (!account) errors.push('Missing required env var: AZURE_TRUSTED_SIGNING_ACCOUNT');
    if (!profile) errors.push('Missing required env var: AZURE_TRUSTED_SIGNING_CERT_PROFILE');
    if (!publisher) errors.push('Missing required env var: AZURE_TRUSTED_SIGNING_PUBLISHER');

    const hasEntraSecret = Boolean(
      env.AZURE_TENANT_ID?.trim() &&
        env.AZURE_CLIENT_ID?.trim() &&
        (env.AZURE_CLIENT_SECRET?.trim() || env.AZURE_FEDERATED_TOKEN_FILE?.trim())
    );
    const hasCliOptIn = env.AZURE_TRUSTED_SIGNING_USE_CLI_CREDENTIAL === '1';
    if (!hasEntraSecret && !hasCliOptIn) {
      errors.push(
        'Missing Entra ID authentication for Azure Trusted Signing: set AZURE_TENANT_ID + AZURE_CLIENT_ID + (AZURE_CLIENT_SECRET or AZURE_FEDERATED_TOKEN_FILE), or explicitly set AZURE_TRUSTED_SIGNING_USE_CLI_CREDENTIAL=1.'
      );
    }

    if (errors.length > 0) {
      return { ok: false, errors };
    }

    return {
      ok: true,
      provider: 'azure',
      publisherName: publisher,
      endpoint,
      account,
      profile,
      timestampRfc3161:
        String(env.WIN_CSC_RFC3161_TIMESTAMP_SERVER ?? '').trim() || 'http://timestamp.acs.microsoft.com',
    };
  }

  if (anyPfx) {
    const link = String(env.WIN_CSC_LINK ?? '').trim();
    const password = String(env.WIN_CSC_KEY_PASSWORD ?? '').trim();

    if (!link) errors.push('Missing required env var: WIN_CSC_LINK');
    if (!password) errors.push('Missing required env var: WIN_CSC_KEY_PASSWORD');

    if (link && isLikelyLocalPfxPath(link)) {
      const resolvedPath = /^file:\/\//i.test(link) ? fileURLToPath(link) : path.resolve(link);
      if (!fileExists(resolvedPath)) {
        errors.push(`WIN_CSC_LINK certificate file does not exist: ${resolvedPath}`);
      }
    }

    if (errors.length > 0) {
      return { ok: false, errors };
    }

    const rfc3161 =
      String(env.WIN_CSC_RFC3161_TIMESTAMP_SERVER ?? '').trim() || 'http://timestamp.digicert.com';
    const legacyTs = String(env.WIN_CSC_TIMESTAMP_SERVER ?? '').trim() || rfc3161;
    const publisherName = String(env.WIN_CSC_PUBLISHER_NAME ?? '').trim();
    const certThumbprint = String(env.WIN_CSC_CERT_THUMBPRINT ?? '').replace(/\s+/g, '').trim();

    if (!publisherName && !certThumbprint) {
      errors.push(
        'Missing required pinning env var for PFX signed release: set WIN_CSC_PUBLISHER_NAME and/or WIN_CSC_CERT_THUMBPRINT.'
      );
      return { ok: false, errors };
    }

    return {
      ok: true,
      provider: 'pfx',
      publisherName,
      certThumbprint,
      rfc3161TimeStampServer: rfc3161,
      timeStampServer: legacyTs,
    };
  }

  return {
    ok: false,
    errors: [
      '[package-win:prod] REFUSING TO BUILD UNSIGNED GA ARTIFACT.',
      'Production Windows GA builds require valid code-signing credentials from environment variables:',
      '  Option A (Authenticode PFX): set WIN_CSC_LINK and WIN_CSC_KEY_PASSWORD (optional WIN_CSC_PUBLISHER_NAME, WIN_CSC_RFC3161_TIMESTAMP_SERVER)',
      '  Option B (Azure Trusted Signing): set AZURE_TRUSTED_SIGNING_ENDPOINT, AZURE_TRUSTED_SIGNING_ACCOUNT, AZURE_TRUSTED_SIGNING_CERT_PROFILE, AZURE_TRUSTED_SIGNING_PUBLISHER, plus Entra ID credentials',
      'Use `corepack pnpm package:win:rc` to build explicitly labeled unsigned release candidates.',
    ],
  };
}

/**
 * Generates electron-builder compatible `latest.yml` content with real SHA-512 (base64) and byte size.
 */
export function buildLatestYmlContent({ version, installerPath, installerFileName, releaseDate }) {
  const buf = fs.readFileSync(installerPath);
  const sha512 = crypto.createHash('sha512').update(buf).digest('base64');
  const size = buf.length;
  const isoDate = releaseDate ?? new Date().toISOString();
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${installerFileName}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${installerFileName}`,
    `sha512: ${sha512}`,
    `releaseDate: '${isoDate}'`,
    '',
  ].join('\n');
}

function getArgValue(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : null;
}

function writeTempOverlayConfig(overlayObj) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-eb-cfg-'));
  const cfgPath = path.join(tmpDir, 'electron-builder.override.json');
  const merged = {
    extends: path.join(desktopDir, 'electron-builder.yml'),
    ...overlayObj,
  };
  fs.writeFileSync(cfgPath, JSON.stringify(merged, null, 2), 'utf8');
  return {
    cfgPath,
    cleanup() {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Non-fatal temp cleanup
      }
    },
  };
}

function runStep(cmd, args, stepEnv) {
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

function runCli() {
  const argv = process.argv.slice(2);
  const mode = getArgValue(argv, '--mode') ?? 'rc';
  const outputOverride = getArgValue(argv, '--output');
  const versionOverride = getArgValue(argv, '--version-override');
  const installerOnly = argv.includes('--installer-only');

  if (!['rc', 'prod', 'msix'].includes(mode)) {
    console.error(`[package-win] Unsupported mode "${mode}". Expected: rc | prod | msix`);
    process.exit(1);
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
  const hasLocalElectronDist =
    process.platform === 'win32' &&
    process.arch === 'x64' &&
    fs.existsSync(path.join(localElectronDist, 'electron.exe'));

  if (process.platform === 'win32') {
    console.log('[package-win] Syncing and verifying bundled ConPTY PE FileVersion & SHA-256 (pre-package gate)...');
    runStep(process.execPath, [path.resolve(__dirname, '../../../scripts/sync-conpty.mjs')], { ...process.env });
    runStep(
      process.execPath,
      [path.resolve(__dirname, '../../../scripts/verify-conpty.mjs'), '--mode', 'workspace'],
      { ...process.env }
    );
  }

  if (mode === 'rc') {
    const env = stripSigningEnv(process.env);
    env.npm_config_user_agent = env.npm_config_user_agent || 'pnpm/10.34.10';
    env.TERMI_SIGNED_BUILD = '0';
    env.TERMI_RELEASE_CHANNEL = 'unsigned-rc';
    env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

    const overlay = {
      publish: null,
      ...(hasLocalElectronDist ? { electronDist: localElectronDist } : {}),
      ...(outputOverride ? { directories: { output: path.resolve(outputOverride), buildResources: 'build-resources' } } : {}),
    };
    const tempCfg = writeTempOverlayConfig(overlay);
    try {
      console.log('[package-win:rc] Building unsigned Windows x64 RC artifacts (Fuses enabled, autoUpdate disabled)...');
      runStep(process.execPath, [path.join(__dirname, 'build-electron.mjs')], env);
      runStep(viteBin, ['build'], env);
      runStep(
        builderBin,
        ['--win', 'nsis', 'portable', '--x64', '--publish', 'never', '--config', tempCfg.cfgPath],
        env
      );
    } finally {
      tempCfg.cleanup();
    }
    return;
  }

  if (mode === 'prod') {
    const cfg = resolveProdSigningConfig(process.env);
    if (!cfg.ok) {
      console.error(cfg.errors.join('\n'));
      process.exit(1);
    }

    const env = { ...process.env };
    const updateOwner = env.TERMI_UPDATE_OWNER || 'trminh18122022leo-gif';
    const updateRepo = env.TERMI_UPDATE_REPO || '_termi_';
    const pkgJson = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
    const effectiveVersion = versionOverride || pkgJson.version;
    const outDir = outputOverride ? path.resolve(outputOverride) : path.resolve(desktopDir, '../../release');

    env.npm_config_user_agent = env.npm_config_user_agent || 'pnpm/10.34.10';
    env.TERMI_SIGNED_BUILD = '1';
    env.TERMI_RELEASE_CHANNEL = 'signed-release';
    env.TERMI_SIGNER_PUBLISHER = cfg.publisherName || '';
    env.TERMI_SIGNER_THUMBPRINT = cfg.certThumbprint || '';
    env.TERMI_UPDATE_OWNER = updateOwner;
    env.TERMI_UPDATE_REPO = updateRepo;

    const winOverlay = {
      verifyUpdateCodeSignature: true,
      signExts: ['!OpenConsole.exe', '!conpty.dll'],
    };
    if (cfg.provider === 'azure') {
      winOverlay.azureSignOptions = {
        endpoint: cfg.endpoint,
        codeSigningAccountName: cfg.account,
        certificateProfileName: cfg.profile,
        publisherName: cfg.publisherName,
        fileDigest: 'SHA256',
        timestampDigest: 'SHA256',
        timestampRfc3161: cfg.timestampRfc3161,
      };
    } else {
      winOverlay.signtoolOptions = {
        signingHashAlgorithms: ['sha256'],
        ...(cfg.publisherName ? { publisherName: [cfg.publisherName] } : {}),
        ...(env.ELECTRON_BUILDER_OFFLINE !== 'true'
          ? {
              rfc3161TimeStampServer: cfg.rfc3161TimeStampServer,
              timeStampServer: cfg.timeStampServer,
            }
          : {}),
      };
    }

    const overlay = {
      ...(hasLocalElectronDist ? { electronDist: localElectronDist } : {}),
      directories: {
        output: outDir,
        buildResources: 'build-resources',
      },
      extraMetadata: {
        main: 'dist/main/index.cjs',
        ...(versionOverride ? { version: versionOverride } : {}),
      },
      win: winOverlay,
      nsis: {
        artifactName: '${productName}-${version}-win-${arch}-setup.${ext}',
      },
      portable: {
        artifactName: '${productName}-${version}-win-${arch}-portable.${ext}',
      },
      publish: {
        provider: 'github',
        owner: updateOwner,
        repo: updateRepo,
      },
    };

    const targets = installerOnly ? ['nsis'] : ['nsis', 'portable'];
    const tempCfg = writeTempOverlayConfig(overlay);
    try {
      console.log(
        `[package-win:prod] Building SIGNED Windows x64 artifact(s) (${targets.join(', ')}, provider=${cfg.provider}, version=${effectiveVersion}) + latest.yml...`
      );
      runStep(process.execPath, [path.join(__dirname, 'build-electron.mjs')], env);
      runStep(viteBin, ['build'], env);
      runStep(
        builderBin,
        ['--win', ...targets, '--x64', '--publish', 'never', '--config', tempCfg.cfgPath],
        env
      );

      const expectedInstallerName = `Termi-${effectiveVersion}-win-x64-setup.exe`;
      const expectedInstallerPath = path.join(outDir, expectedInstallerName);
      if (!fs.existsSync(expectedInstallerPath)) {
        console.error(`[package-win:prod] Expected signed installer missing: ${expectedInstallerPath}`);
        process.exit(1);
      }

      const latestYmlPath = path.join(outDir, 'latest.yml');
      const latestYmlContent = buildLatestYmlContent({
        version: effectiveVersion,
        installerPath: expectedInstallerPath,
        installerFileName: expectedInstallerName,
      });
      fs.writeFileSync(latestYmlPath, latestYmlContent, 'utf8');
      console.log(`[package-win:prod] Wrote verified update manifest: ${latestYmlPath}`);
    } finally {
      tempCfg.cleanup();
    }
    return;
  }

  if (mode === 'msix') {
    const env = stripSigningEnv(process.env);
    env.npm_config_user_agent = env.npm_config_user_agent || 'pnpm/10.34.10';
    env.TERMI_SIGNED_BUILD = '0';
    env.TERMI_RELEASE_CHANNEL = 'msix-store';
    env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

    const identityName = env.WIN_STORE_IDENTITY_NAME || 'Katarinabluu.Termi';
    const publisher = env.WIN_STORE_PUBLISHER || 'CN=E1D47F77-4A83-491A-988E-77E0D945C830';
    const publisherDisplayName = env.WIN_STORE_PUBLISHER_DISPLAY_NAME || 'Katarinabluu';

    const overlay = {
      publish: null,
      ...(hasLocalElectronDist ? { electronDist: localElectronDist } : {}),
      ...(outputOverride ? { directories: { output: path.resolve(outputOverride), buildResources: 'build-resources' } } : {}),
      appx: {
        identityName,
        publisher,
        publisherDisplayName,
      },
    };
    const tempCfg = writeTempOverlayConfig(overlay);
    try {
      console.log(
        `[package-win:msix] Building Windows Store MSIX/AppX package (identity=${identityName}, publisher=${publisher}, autoUpdate disabled, signing secrets stripped)...`
      );
      runStep(process.execPath, [path.join(__dirname, 'build-electron.mjs')], env);
      runStep(viteBin, ['build'], env);
      runStep(
        builderBin,
        ['--win', 'appx', '--x64', '--publish', 'never', '--config', tempCfg.cfgPath],
        env
      );
    } finally {
      tempCfg.cleanup();
    }
  }
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  runCli();
}
