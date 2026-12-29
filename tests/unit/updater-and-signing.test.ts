import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compareSemverVersions,
  evaluateAuthenticodeVerification,
  parseLatestYml,
  validateUpdateArtifactFilename,
  validateUpdateSourceUrl,
  verifyBase64Sha512Digest,
  type AuthenticodeSignatureInfo,
} from '../../packages/shared/src/index.js';
import {
  buildLatestYmlContent,
  resolveProdSigningConfig,
  stripSigningEnv,
} from '../../apps/desktop/scripts/package-win.mjs';
import {
  UpdateService,
  verifyWindowsAuthenticodeSignature,
} from '../../apps/desktop/src/main/updater/update-service.js';

const rootDir = path.resolve(import.meta.dirname, '..', '..');
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha512Base64(buf: Buffer | string): string {
  return crypto.createHash('sha512').update(buf).digest('base64');
}

function makeLatestYml(version: string, fileName: string, buf: Buffer, overrideSha?: string): string {
  const digest = overrideSha ?? sha512Base64(buf);
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${fileName}`,
    `    sha512: ${digest}`,
    `    size: ${buf.length}`,
    `path: ${fileName}`,
    `sha512: ${digest}`,
    "releaseDate: '2026-12-29T08:00:00.000Z'",
    '',
  ].join('\n');
}

function makeChunkedResponse(buf: Buffer, truncateAtBytes?: number): Response {
  const payload = truncateAtBytes !== undefined ? buf.subarray(0, truncateAtBytes) : buf;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(payload));
      if (truncateAtBytes !== undefined) {
        controller.error(new Error('Simulated TCP reset mid-download'));
      } else {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Length': String(buf.length) },
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('P7 — Fail-Closed Production Signing Config', () => {
  it('fails closed when signing env vars are missing or partial', () => {
    expect(resolveProdSigningConfig({}).ok).toBe(false);

    const partialPfx = resolveProdSigningConfig({ WIN_CSC_LINK: 'C:\\missing.pfx' });
    expect(partialPfx.ok).toBe(false);
    expect(partialPfx.errors.join(' ')).toContain('WIN_CSC_KEY_PASSWORD');

    const missingPfxFile = resolveProdSigningConfig(
      {
        WIN_CSC_LINK: 'C:\\nonexistent\\cert.pfx',
        WIN_CSC_KEY_PASSWORD: 'pw',
        WIN_CSC_PUBLISHER_NAME: 'CN=Termi Test',
      },
      { fileExists: () => false }
    );
    expect(missingPfxFile.ok).toBe(false);
    expect(missingPfxFile.errors.join(' ')).toContain('does not exist');

    const missingPinPfx = resolveProdSigningConfig(
      { WIN_CSC_LINK: 'C:\\secure\\cert.pfx', WIN_CSC_KEY_PASSWORD: 'pw' },
      { fileExists: () => true }
    );
    expect(missingPinPfx.ok).toBe(false);
    expect(missingPinPfx.errors.join(' ')).toContain('WIN_CSC_PUBLISHER_NAME');
    expect(missingPinPfx.errors.join(' ')).toContain('WIN_CSC_CERT_THUMBPRINT');

    const partialAzure = resolveProdSigningConfig({
      AZURE_TRUSTED_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net/',
      AZURE_TRUSTED_SIGNING_ACCOUNT: 'termi-acct',
    });
    expect(partialAzure.ok).toBe(false);
    expect(partialAzure.errors.join(' ')).toContain('AZURE_TRUSTED_SIGNING_CERT_PROFILE');
    expect(partialAzure.errors.join(' ')).toContain('AZURE_TRUSTED_SIGNING_PUBLISHER');
    expect(partialAzure.errors.join(' ')).toContain('Entra ID');
  });

  it('accepts complete PFX and Azure Trusted Signing env configurations and strips secrets cleanly', () => {
    const okPfx = resolveProdSigningConfig(
      {
        WIN_CSC_LINK: 'C:\\secure\\termi.pfx',
        WIN_CSC_KEY_PASSWORD: 'dummy-password',
        WIN_CSC_PUBLISHER_NAME: 'CN=Termi Test',
      },
      { fileExists: () => true }
    );
    expect(okPfx.ok).toBe(true);
    expect(okPfx.provider).toBe('pfx');
    expect(okPfx.publisherName).toBe('CN=Termi Test');

    const okAzure = resolveProdSigningConfig({
      AZURE_TRUSTED_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net/',
      AZURE_TRUSTED_SIGNING_ACCOUNT: 'termi-acct',
      AZURE_TRUSTED_SIGNING_CERT_PROFILE: 'termi-profile',
      AZURE_TRUSTED_SIGNING_PUBLISHER: 'CN=Katarinabluu',
      AZURE_TENANT_ID: 'tenant-id',
      AZURE_CLIENT_ID: 'client-id',
      AZURE_CLIENT_SECRET: 'client-secret',
    });
    expect(okAzure.ok).toBe(true);
    expect(okAzure.provider).toBe('azure');
    expect(okAzure.publisherName).toBe('CN=Katarinabluu');

    const stripped = stripSigningEnv({
      PATH: 'C:\\Windows',
      WIN_CSC_LINK: 'secret.pfx',
      WIN_CSC_KEY_PASSWORD: 'pw',
      WIN_CSC_CERT_THUMBPRINT: 'AABBCC',
      AZURE_TRUSTED_SIGNING_ENDPOINT: 'https://example',
      TERMI_SIGNER_PUBLISHER: 'CN=X',
      TERMI_SIGNER_THUMBPRINT: 'AABBCC',
    });
    expect(stripped.PATH).toBe('C:\\Windows');
    expect(stripped.WIN_CSC_LINK).toBeUndefined();
    expect(stripped.WIN_CSC_KEY_PASSWORD).toBeUndefined();
    expect(stripped.WIN_CSC_CERT_THUMBPRINT).toBeUndefined();
    expect(stripped.AZURE_TRUSTED_SIGNING_ENDPOINT).toBeUndefined();
    expect(stripped.TERMI_SIGNER_PUBLISHER).toBeUndefined();
    expect(stripped.TERMI_SIGNER_THUMBPRINT).toBeUndefined();
  });

  it('exits non-zero when package-win.mjs --mode prod is invoked without signing env vars', () => {
    const cleanEnv = stripSigningEnv({ ...process.env });
    delete cleanEnv.AZURE_TENANT_ID;
    delete cleanEnv.AZURE_CLIENT_ID;
    delete cleanEnv.AZURE_CLIENT_SECRET;
    delete cleanEnv.AZURE_FEDERATED_TOKEN_FILE;
    const res = spawnSync(
      process.execPath,
      [path.join(rootDir, 'apps', 'desktop', 'scripts', 'package-win.mjs'), '--mode', 'prod'],
      { cwd: rootDir, env: cleanEnv, encoding: 'utf8' }
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('REFUSING TO BUILD UNSIGNED GA ARTIFACT');
  });

  it('generates valid latest.yml matching the actual installer bytes', () => {
    const dir = makeTempDir('termi-latest-yml-');
    const installer = path.join(dir, 'Termi-0.2.0-test.2-win-x64-setup.exe');
    const content = Buffer.from('signed-installer-payload-bytes');
    fs.writeFileSync(installer, content);
    const yml = buildLatestYmlContent({
      version: '0.2.0-test.2',
      installerPath: installer,
      installerFileName: 'Termi-0.2.0-test.2-win-x64-setup.exe',
      releaseDate: '2026-12-29T08:00:00.000Z',
    });
    const parsed = parseLatestYml(yml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.manifest.version).toBe('0.2.0-test.2');
      expect(parsed.manifest.size).toBe(content.length);
      expect(verifyBase64Sha512Digest(sha512Base64(content), parsed.manifest.sha512)).toBe(true);
    }
  });
});

describe('P7 — latest.yml Parser, SemVer, URL Origin & Authenticode Verification', () => {
  it('compares SemVer versions including prerelease tags accurately', () => {
    expect(compareSemverVersions('0.2.0-test.1', '0.2.0-test.2')).toBe(-1);
    expect(compareSemverVersions('0.2.0-test.2', '0.2.0')).toBe(-1);
    expect(compareSemverVersions('0.2.0', '0.2.1')).toBe(-1);
    expect(compareSemverVersions('0.2.1', '0.2.1')).toBe(0);
    expect(compareSemverVersions('0.2.1', '0.2.0')).toBe(1);
    expect(compareSemverVersions('0.2.0-test.10', '0.2.0-test.2')).toBe(1);
  });

  it('rejects path traversal, invalid filenames, CRLF edge cases & bad SHA-512 in latest.yml', () => {
    expect(validateUpdateArtifactFilename('Termi-0.2.1-win-x64-setup.exe')).toBe(true);
    expect(validateUpdateArtifactFilename('../evil.exe')).toBe(false);
    expect(validateUpdateArtifactFilename('sub/Termi.exe')).toBe(false);
    expect(validateUpdateArtifactFilename('C:\\Termi.exe')).toBe(false);
    expect(validateUpdateArtifactFilename('Termi.bat')).toBe(false);

    const payload = Buffer.from('abc');
    const crlfYml = makeLatestYml('0.2.0-test.2', 'Termi-0.2.0-test.2-win-x64-setup.exe', payload).replace(/\n/g, '\r\n');
    expect(parseLatestYml(crlfYml).ok).toBe(true);

    const traversalYml = makeLatestYml('0.2.0-test.2', '../evil.exe', payload);
    expect(parseLatestYml(traversalYml).ok).toBe(false);

    const badShaYml = makeLatestYml('0.2.0-test.2', 'Termi-0.2.0-test.2-win-x64-setup.exe', payload, 'not-a-valid-sha512');
    expect(parseLatestYml(badShaYml).ok).toBe(false);
  });

  it('gates loopback HTTP strictly behind explicit opt-in while enforcing trusted HTTPS origins by default', () => {
    expect(
      validateUpdateSourceUrl('https://github.com/trminh18122022leo-gif/_termi_/releases/latest/download/latest.yml').ok
    ).toBe(true);
    expect(validateUpdateSourceUrl('http://127.0.0.1:49152/latest.yml').ok).toBe(false);
    expect(validateUpdateSourceUrl('http://127.0.0.1:49152/latest.yml', { allowLoopbackHttp: true }).ok).toBe(true);
    expect(validateUpdateSourceUrl('http://evil.example.com/latest.yml', { allowLoopbackHttp: true }).ok).toBe(false);
  });

  it('enforces strict Authenticode status and publisher matching', () => {
    const valid: AuthenticodeSignatureInfo = {
      status: 'Valid',
      signerSubject: 'CN=Termi P7 Test Signing, O=Termi',
      signerThumbprint: 'ABCDEF',
    };
    expect(evaluateAuthenticodeVerification(valid, 'CN=Termi P7 Test Signing').ok).toBe(true);
    expect(
      evaluateAuthenticodeVerification(valid, {
        expectedPublisher: 'CN=Termi P7 Test Signing',
        expectedThumbprint: 'abcdef',
      }).ok
    ).toBe(true);
    expect(
      evaluateAuthenticodeVerification(valid, {
        expectedPublisher: 'CN=Termi P7 Test Signing',
        expectedThumbprint: 'DEADBEEF',
      })
    ).toMatchObject({ ok: false, code: 'PUBLISHER_MISMATCH' });
    expect(evaluateAuthenticodeVerification(valid)).toMatchObject({
      ok: false,
      code: 'PUBLISHER_MISMATCH',
    });
    expect(evaluateAuthenticodeVerification(valid, 'CN=Other Publisher')).toMatchObject({
      ok: false,
      code: 'PUBLISHER_MISMATCH',
    });
    expect(evaluateAuthenticodeVerification({ status: 'NotSigned' }, 'CN=Termi P7 Test Signing')).toMatchObject({
      ok: false,
      code: 'SIGNATURE_INVALID',
    });
    expect(
      evaluateAuthenticodeVerification({ status: 'HashMismatch', signerSubject: 'CN=Termi P7 Test Signing' })
    ).toMatchObject({ ok: false, code: 'SIGNATURE_INVALID' });
    expect(
      evaluateAuthenticodeVerification({ status: 'NotTrusted', signerSubject: 'CN=Termi P7 Test Signing' })
    ).toMatchObject({ ok: false, code: 'SIGNATURE_INVALID' });
    expect(
      evaluateAuthenticodeVerification(
        { status: 'VerifierError', verifierError: true, statusMessage: 'ParserError' },
        'CN=Termi P7 Test Signing'
      )
    ).toMatchObject({ ok: false, code: 'SIGNATURE_VERIFIER_ERROR' });
  });

  it(
    'runs real PowerShell Authenticode verification (no mock) on signed OpenConsole.exe and an unsigned temp .exe',
    async () => {
      if (process.platform !== 'win32') return;

      const openConsolePath = path.join(rootDir, 'resources', 'conpty', 'OpenConsole.exe');
      const signedSig = await verifyWindowsAuthenticodeSignature(openConsolePath);
      expect(signedSig.verifierError, `signedSig=${JSON.stringify(signedSig)}`).toBeFalsy();
      expect(signedSig.status, `signedSig=${JSON.stringify(signedSig)}`).toBe('Valid');
      expect(signedSig.signerSubject, `signedSig=${JSON.stringify(signedSig)}`).toContain(
        'CN=Microsoft Corporation'
      );
      expect(signedSig.signerThumbprint, `signedSig=${JSON.stringify(signedSig)}`).toMatch(
        /^[0-9A-F]{40}$/i
      );
      expect(evaluateAuthenticodeVerification(signedSig, 'CN=Microsoft Corporation').ok).toBe(true);

      // Regression guard: must succeed even when launched from PowerShell 7 (pwsh) with a polluted PSModulePath
      const prevPsModulePath = process.env.PSModulePath;
      try {
        process.env.PSModulePath = [
          'C:\\Program Files\\PowerShell\\7\\Modules',
          prevPsModulePath ?? '',
        ]
          .filter(Boolean)
          .join(path.delimiter);
        const pwshEnvSig = await verifyWindowsAuthenticodeSignature(openConsolePath);
        expect(pwshEnvSig.verifierError, `pwshEnvSig=${JSON.stringify(pwshEnvSig)}`).toBeFalsy();
        expect(pwshEnvSig.status, `pwshEnvSig=${JSON.stringify(pwshEnvSig)}`).toBe('Valid');
        expect(pwshEnvSig.signerSubject, `pwshEnvSig=${JSON.stringify(pwshEnvSig)}`).toContain(
          'CN=Microsoft Corporation'
        );
      } finally {
        if (prevPsModulePath === undefined) {
          delete process.env.PSModulePath;
        } else {
          process.env.PSModulePath = prevPsModulePath;
        }
      }

      const tmpDir = makeTempDir('termi-unsigned-auth-');
      const unsignedExe = path.join(tmpDir, 'unsigned-sample.exe');
      // Build a real unsigned PE executable by zeroing IMAGE_DIRECTORY_ENTRY_SECURITY on a temp copy
      const peBuf = Buffer.from(fs.readFileSync(openConsolePath));
      const peOffset = peBuf.readUInt32LE(0x3c);
      const optMagic = peBuf.readUInt16LE(peOffset + 24);
      const secDirOffset = peOffset + 24 + (optMagic === 0x20b ? 144 : 128);
      const certOffset = peBuf.readUInt32LE(secDirOffset);
      peBuf.writeUInt32LE(0, secDirOffset);
      peBuf.writeUInt32LE(0, secDirOffset + 4);
      fs.writeFileSync(unsignedExe, certOffset > 0 ? peBuf.subarray(0, certOffset) : peBuf);
      const unsignedSig = await verifyWindowsAuthenticodeSignature(unsignedExe);
      expect(unsignedSig.verifierError, `unsignedSig=${JSON.stringify(unsignedSig)}`).toBeFalsy();
      expect(unsignedSig.status, `unsignedSig=${JSON.stringify(unsignedSig)}`).toBe('NotSigned');
      expect(evaluateAuthenticodeVerification(unsignedSig, 'CN=Microsoft Corporation')).toMatchObject({
        ok: false,
        code: 'SIGNATURE_INVALID',
      });
    },
    60_000
  );
});

describe('P7 — UpdateService Channel Gating, Verification & Rollback Recovery', () => {
  it('hard-disables updates on Microsoft Store, unsigned-rc, and development with zero network calls', async () => {
    const fetchSpy = vi.fn<typeof fetch>();

    for (const ctx of [
      { isPackaged: false, isSignedBuild: false, expected: 'development' },
      { isPackaged: true, isSignedBuild: false, expected: 'unsigned-rc' },
      { isPackaged: true, isSignedBuild: true, isWindowsStore: true, expected: 'msix-store' },
      { isPackaged: true, isSignedBuild: true, releaseChannel: 'msix-store' as const, expected: 'msix-store' },
    ]) {
      const svc = new UpdateService({
        userDataDir: makeTempDir('termi-upd-disabled-'),
        currentVersion: '0.2.0',
        isPackaged: ctx.isPackaged,
        isSignedBuild: ctx.isSignedBuild,
        isWindowsStore: ctx.isWindowsStore,
        releaseChannel: ctx.releaseChannel,
        deps: { fetchFn: fetchSpy },
      });
      expect(svc.getPolicy().channel).toBe(ctx.expected);
      expect(svc.getPolicy().autoUpdateEnabled).toBe(false);
      const res = await svc.checkForUpdates();
      expect(res.phase).toBe('disabled');
      expect(res.errorCode).toBe('UPDATE_DISABLED_CHANNEL');
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('completes full check → download → SHA-512 → Authenticode → install for signed 0.2.0-test.1 → 0.2.0-test.2', async () => {
    const userDataDir = makeTempDir('termi-upd-ok-');
    const installerBytes = Buffer.from('MZ-fake-signed-installer-v2-payload');
    const yml = makeLatestYml('0.2.0-test.2', 'Termi-0.2.0-test.2-win-x64-setup.exe', installerBytes);

    const fetchFn = vi.fn<typeof fetch>(async (url) => {
      if (String(url).endsWith('latest.yml')) return new Response(yml, { status: 200 });
      return makeChunkedResponse(installerBytes);
    });
    const spawnFn = vi.fn(async () => ({ started: true, exitCode: 0 }));

    const svc = new UpdateService({
      userDataDir,
      currentVersion: '0.2.0-test.1',
      isPackaged: true,
      isSignedBuild: true,
      expectedPublisher: 'CN=Termi P7 Test Signing',
      deps: {
        fetchFn,
        verifySignatureFn: async () => ({
          status: 'Valid',
          signerSubject: 'CN=Termi P7 Test Signing',
        }),
        spawnInstallerFn: spawnFn,
      },
    });

    const checked = await svc.checkForUpdates();
    expect(checked.phase).toBe('available');
    expect(checked.availableVersion).toBe('0.2.0-test.2');

    const downloaded = await svc.downloadUpdate();
    expect(downloaded.phase).toBe('ready');
    expect(downloaded.verifiedSigner).toBe('CN=Termi P7 Test Signing');
    expect(downloaded.stagedFilePath && fs.existsSync(downloaded.stagedFilePath)).toBe(true);

    const installed = await svc.installUpdate({ silent: true, waitForExit: true });
    expect(installed.phase).toBe('installing');
    expect(spawnFn).toHaveBeenCalledTimes(1);
  });

  it('rejects tampered SHA-512, invalid signature, wrong publisher, and interrupted downloads and deletes .part files', async () => {
    const goodBytes = Buffer.from('MZ-good-payload-for-negative-tests');
    const tamperedBytes = Buffer.from('MZ-BAD!-payload-for-negative-tests');
    const fileName = 'Termi-0.2.0-test.2-win-x64-setup.exe';

    // 1. Tampered byte (SHA-512 mismatch)
    {
      const userDataDir = makeTempDir('termi-upd-sha-');
      const yml = makeLatestYml('0.2.0-test.2', fileName, goodBytes);
      const svc = new UpdateService({
        userDataDir,
        currentVersion: '0.2.0-test.1',
        isPackaged: true,
        isSignedBuild: true,
        expectedPublisher: 'CN=Termi P7 Test Signing',
        deps: {
          fetchFn: async (url) =>
            String(url).endsWith('latest.yml') ? new Response(yml, { status: 200 }) : makeChunkedResponse(tamperedBytes),
          verifySignatureFn: async () => ({ status: 'Valid', signerSubject: 'CN=Termi P7 Test Signing' }),
        },
      });
      await svc.checkForUpdates();
      const res = await svc.downloadUpdate();
      expect(res.phase).toBe('error');
      expect(res.errorCode).toBe('SHA512_MISMATCH');
      expect(fs.readdirSync(path.join(userDataDir, 'updates', 'staging'))).toEqual([]);
    }

    // 2. Recomputed SHA-512 but invalid Authenticode signature
    {
      const userDataDir = makeTempDir('termi-upd-sig-');
      const yml = makeLatestYml('0.2.0-test.2', fileName, tamperedBytes);
      const svc = new UpdateService({
        userDataDir,
        currentVersion: '0.2.0-test.1',
        isPackaged: true,
        isSignedBuild: true,
        expectedPublisher: 'CN=Termi P7 Test Signing',
        deps: {
          fetchFn: async (url) =>
            String(url).endsWith('latest.yml') ? new Response(yml, { status: 200 }) : makeChunkedResponse(tamperedBytes),
          verifySignatureFn: async () => ({ status: 'NotSigned', statusMessage: 'Unsigned binary' }),
        },
      });
      await svc.checkForUpdates();
      const res = await svc.downloadUpdate();
      expect(res.phase).toBe('error');
      expect(res.errorCode).toBe('SIGNATURE_INVALID');
      expect(fs.readdirSync(path.join(userDataDir, 'updates', 'staging'))).toEqual([]);
    }

    // 3. Valid signature from wrong publisher
    {
      const userDataDir = makeTempDir('termi-upd-pub-');
      const yml = makeLatestYml('0.2.0-test.2', fileName, goodBytes);
      const svc = new UpdateService({
        userDataDir,
        currentVersion: '0.2.0-test.1',
        isPackaged: true,
        isSignedBuild: true,
        expectedPublisher: 'CN=Termi P7 Test Signing',
        deps: {
          fetchFn: async (url) =>
            String(url).endsWith('latest.yml') ? new Response(yml, { status: 200 }) : makeChunkedResponse(goodBytes),
          verifySignatureFn: async () => ({ status: 'Valid', signerSubject: 'CN=Attacker Corp' }),
        },
      });
      await svc.checkForUpdates();
      const res = await svc.downloadUpdate();
      expect(res.phase).toBe('error');
      expect(res.errorCode).toBe('PUBLISHER_MISMATCH');
      expect(fs.readdirSync(path.join(userDataDir, 'updates', 'staging'))).toEqual([]);
    }

    // 4. Interrupted download mid-stream
    {
      const userDataDir = makeTempDir('termi-upd-drop-');
      const yml = makeLatestYml('0.2.0-test.2', fileName, goodBytes);
      const svc = new UpdateService({
        userDataDir,
        currentVersion: '0.2.0-test.1',
        isPackaged: true,
        isSignedBuild: true,
        expectedPublisher: 'CN=Termi P7 Test Signing',
        deps: {
          fetchFn: async (url) =>
            String(url).endsWith('latest.yml') ? new Response(yml, { status: 200 }) : makeChunkedResponse(goodBytes, 10),
          verifySignatureFn: async () => ({ status: 'Valid', signerSubject: 'CN=Termi P7 Test Signing' }),
        },
      });
      await svc.checkForUpdates();
      const res = await svc.downloadUpdate();
      expect(res.phase).toBe('rolled-back');
      expect(res.errorCode).toBe('DOWNLOAD_INTERRUPTED');
      expect(fs.readdirSync(path.join(userDataDir, 'updates', 'staging'))).toEqual([]);
    }
  });

  it('rolls back cleanly on non-zero installer exit and reconciles interrupted startup journal', async () => {
    const userDataDir = makeTempDir('termi-upd-rollback-');
    const installerBytes = Buffer.from('MZ-installer-exit-fail');
    const fileName = 'Termi-0.2.0-test.2-win-x64-setup.exe';
    const yml = makeLatestYml('0.2.0-test.2', fileName, installerBytes);

    const svc = new UpdateService({
      userDataDir,
      currentVersion: '0.2.0-test.1',
      isPackaged: true,
      isSignedBuild: true,
      expectedPublisher: 'CN=Termi P7 Test Signing',
      deps: {
        fetchFn: async (url) =>
          String(url).endsWith('latest.yml') ? new Response(yml, { status: 200 }) : makeChunkedResponse(installerBytes),
        verifySignatureFn: async () => ({ status: 'Valid', signerSubject: 'CN=Termi P7 Test Signing' }),
        spawnInstallerFn: async () => ({ started: true, exitCode: 1603 }),
      },
    });

    await svc.checkForUpdates();
    const dl = await svc.downloadUpdate();
    expect(dl.phase).toBe('ready');

    const inst = await svc.installUpdate({ silent: true, waitForExit: true });
    expect(inst.phase).toBe('rolled-back');
    expect(inst.errorCode).toBe('INSTALL_FAILED_ROLLED_BACK');
    expect(fs.readdirSync(path.join(userDataDir, 'updates', 'staging'))).toEqual([]);

    // Startup crash reconciliation with stale `.part` file
    const stagingDir = path.join(userDataDir, 'updates', 'staging');
    const journalPath = path.join(userDataDir, 'updates', 'update-state.json');
    fs.mkdirSync(stagingDir, { recursive: true });
    const stalePart = path.join(stagingDir, `${fileName}.part`);
    fs.writeFileSync(stalePart, 'partial-leftover');
    fs.writeFileSync(
      journalPath,
      JSON.stringify({
        stage: 'installing',
        previousVersion: '0.2.0-test.1',
        targetVersion: '0.2.0-test.2',
        stagedFilePath: stalePart,
        sha512: sha512Base64(installerBytes),
        updatedAt: new Date().toISOString(),
      })
    );

    const recovered = svc.reconcileStartupRecovery();
    expect(recovered.phase).toBe('rolled-back');
    expect(recovered.errorCode).toBe('INSTALL_FAILED_ROLLED_BACK');
    expect(fs.existsSync(stalePart)).toBe(false);
    expect(fs.existsSync(journalPath)).toBe(false);
  });

  it('blocks downgrade/same-version updates, HTTPS->HTTP redirects, and ignores loopback overrides in production mode', async () => {
    const fileName = 'Termi-0.2.0-test.2-win-x64-setup.exe';
    const bytes = Buffer.from('MZ-payload');

    // 1. Anti-downgrade & same-version
    for (const candidateVer of ['0.2.0-test.1', '0.2.0-test.2']) {
      const fetchSpy = vi.fn<typeof fetch>(async () =>
        new Response(makeLatestYml(candidateVer, fileName, bytes), { status: 200 })
      );
      const svc = new UpdateService({
        userDataDir: makeTempDir('termi-upd-downgrade-'),
        currentVersion: '0.2.0-test.2',
        isPackaged: true,
        isSignedBuild: true,
        expectedPublisher: 'CN=Termi P7 Test Signing',
        deps: { fetchFn: fetchSpy },
      });
      const res = await svc.checkForUpdates();
      expect(res.phase).toBe('up-to-date');
      expect(res.availableVersion).toBeNull();
      const dl = await svc.downloadUpdate();
      expect(dl.phase).toBe('error');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    }

    // 2. Post-redirect HTTPS -> HTTP downgrade rejected
    {
      const downgradedResp = new Response(makeLatestYml('0.2.0-test.3', fileName, bytes), { status: 200 });
      Object.defineProperty(downgradedResp, 'url', {
        value: 'http://evil.example.com/latest.yml',
      });
      const svc = new UpdateService({
        userDataDir: makeTempDir('termi-upd-redir-'),
        currentVersion: '0.2.0-test.2',
        isPackaged: true,
        isSignedBuild: true,
        expectedPublisher: 'CN=Termi P7 Test Signing',
        deps: { fetchFn: async () => downgradedResp },
      });
      const res = await svc.checkForUpdates();
      expect(res.phase).toBe('error');
      expect(res.errorCode).toBe('ORIGIN_UNTRUSTED');
    }

    // 3. Production mode ignores loopback feed override even when passed
    {
      let requestedUrl = '';
      const svc = new UpdateService({
        userDataDir: makeTempDir('termi-upd-prodloop-'),
        currentVersion: '0.2.0-test.2',
        isPackaged: true,
        isSignedBuild: true,
        expectedPublisher: 'CN=Termi P7 Test Signing',
        feedUrlOverride: 'http://127.0.0.1:49321/',
        allowLoopbackFeed: false,
        deps: {
          fetchFn: async (url) => {
            requestedUrl = String(url);
            return new Response('', { status: 404 });
          },
        },
      });
      await svc.checkForUpdates();
      expect(requestedUrl.startsWith('https://github.com/')).toBe(true);
    }
  });
});
