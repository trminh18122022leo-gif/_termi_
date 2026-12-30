import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  readPeVersionInfo,
  verifyPackagedConpty,
  verifyWorkspaceConpty,
} from '../../scripts/verify-conpty.mjs';
import { syncConptyToNodePty } from '../../scripts/sync-conpty.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const verifyScript = path.join(repoRoot, 'scripts', 'verify-conpty.mjs');
const repoConptyDir = path.join(repoRoot, 'resources', 'conpty');

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

function createFakePackagedAppOut(rootDir: string): string {
  const appOutDir = path.join(rootDir, 'win-unpacked');
  const targets = [
    path.join(appOutDir, 'resources', 'conpty'),
    path.join(appOutDir, 'resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'build', 'Release', 'conpty'),
    path.join(appOutDir, 'resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'prebuilds', 'win32-x64', 'conpty'),
  ];
  for (const dir of targets) {
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(repoConptyDir, 'conpty.dll'), path.join(dir, 'conpty.dll'));
    fs.copyFileSync(path.join(repoConptyDir, 'OpenConsole.exe'), path.join(dir, 'OpenConsole.exe'));
    fs.copyFileSync(path.join(repoConptyDir, 'VERSION.json'), path.join(dir, 'VERSION.json'));
  }
  // Marker so active build/Release & prebuilds/win32-x64 slot checks engage
  fs.writeFileSync(
    path.join(appOutDir, 'resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'build', 'Release', 'conpty.node'),
    'stub-node-marker'
  );
  return appOutDir;
}

function patchPeFileVersion(filePath: string, newVersion: string, newBuildLs: number): Buffer {
  const buf = Buffer.from(fs.readFileSync(filePath));
  const marker = Buffer.from('VS_VERSION_INFO\0', 'utf16le');
  const idx = buf.indexOf(marker);
  if (idx < 0) throw new Error('VS_VERSION_INFO not found in fixture');

  // Update VS_FIXEDFILEINFO dwFileVersionLS (offset +12 from 0xFEEF04BD)
  let off = idx + marker.length;
  while (off % 4 !== 0) off += 1;
  const sig = buf.readUInt32LE(off);
  if (sig !== 0xfeef04bd) throw new Error('VS_FIXEDFILEINFO signature not found');
  buf.writeUInt32LE(newBuildLs, off + 12);

  // Update UTF-16LE FileVersion string value inside VS_VERSION_INFO block
  const blockStart = idx - 6;
  const blockLen = buf.readUInt16LE(blockStart);
  const keyBuf = Buffer.from('FileVersion\0', 'utf16le');
  const keyIdx = buf.subarray(blockStart, blockStart + blockLen).indexOf(keyBuf);
  if (keyIdx < 0) throw new Error('FileVersion string not found');
  let valOff = blockStart + keyIdx + keyBuf.length;
  while (valOff % 4 !== 0) valOff += 1;
  const replacement = Buffer.from(newVersion, 'utf16le');
  replacement.copy(buf, valOff);
  fs.writeFileSync(filePath, buf);
  return buf;
}

function runVerifyCli(args: string[]) {
  return spawnSync(process.execPath, [verifyScript, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

describe('P2 ConPTY PE FileVersion & SHA-256 Integrity Gate (scripts/verify-conpty.mjs)', () => {
  it('passes workspace verification on ConPTY 1.25.261221001 and parses exact PE FileVersion', () => {
    const dllPe = readPeVersionInfo(path.join(repoConptyDir, 'conpty.dll'));
    const exePe = readPeVersionInfo(path.join(repoConptyDir, 'OpenConsole.exe'));
    expect(dllPe).toEqual({
      fixedVersion: '1.25.2612.21001',
      fileVersion: '1.25.2612.21001',
      productVersion: '1.25.261221001',
    });
    expect(exePe).toEqual({
      fixedVersion: '1.25.2612.21001',
      fileVersion: '1.25.2612.21001',
      productVersion: '1.25.261221001',
    });

    if (process.platform === 'win32') {
      const res = verifyWorkspaceConpty({ repoRoot });
      expect(res.ok).toBe(true);
      expect(res.packageVersion).toBe('1.25.261221001');
      expect(res.errors).toEqual([]);
      expect(res.checkedFiles.length).toBeGreaterThanOrEqual(4);

      const cli = runVerifyCli(['--mode', 'workspace']);
      expect(cli.status).toBe(0);
    }
  });

  it('passes positive packaged layout check across resources and all app.asar.unpacked copies', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-conpty-ok-'));
    try {
      const appOutDir = createFakePackagedAppOut(tmp);
      const cli = runVerifyCli(['--mode', 'packaged', '--dir', appOutDir]);
      expect(cli.status).toBe(0);
      const parsed = JSON.parse(cli.stdout) as { ok: boolean; checkedFiles: unknown[] };
      expect(parsed.ok).toBe(true);
      expect(parsed.checkedFiles).toHaveLength(6);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails (EXIT != 0) on SHA-256 mismatch even when PE FileVersion is unchanged', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-conpty-neg-sha-'));
    try {
      const appOutDir = createFakePackagedAppOut(tmp);
      const target = path.join(
        appOutDir,
        'resources',
        'app.asar.unpacked',
        'node_modules',
        'node-pty',
        'build',
        'Release',
        'conpty',
        'conpty.dll'
      );
      const bytes = Buffer.from(fs.readFileSync(target));
      bytes[bytes.length - 1] ^= 0xff;
      fs.writeFileSync(target, bytes);

      const cli = runVerifyCli(['--mode', 'packaged', '--dir', appOutDir]);
      expect(cli.status).not.toBe(0);
      expect(cli.stdout).toContain('sha256-mismatch');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails (EXIT != 0) on PE FileVersion mismatch in app.asar.unpacked (independent check)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-conpty-neg-fv-'));
    try {
      const appOutDir = createFakePackagedAppOut(tmp);
      const target = path.join(
        appOutDir,
        'resources',
        'app.asar.unpacked',
        'node_modules',
        'node-pty',
        'prebuilds',
        'win32-x64',
        'conpty',
        'OpenConsole.exe'
      );
      // Same length string "1.25.2612.21001" -> "1.25.2612.19999" (ls = 2612 << 16 | 19999)
      const mutated = patchPeFileVersion(target, '1.25.2612.19999', (2612 << 16) | 19999);
      expect(readPeVersionInfo(target)?.fileVersion).toBe('1.25.2612.19999');
      expect(sha256(mutated)).not.toBe(
        JSON.parse(fs.readFileSync(path.join(repoConptyDir, 'VERSION.json'), 'utf8')).files['OpenConsole.exe'].sha256
      );

      const cli = runVerifyCli(['--mode', 'packaged', '--dir', appOutDir]);
      expect(cli.status).not.toBe(0);
      expect(cli.stdout).toContain('file-version-mismatch');

      // Also verify PE FileVersion check fails even if SHA-256 in VERSION.json matches the mutated bytes
      // (patch every OpenConsole.exe copy so no copy triggers sha256-mismatch).
      for (const rel of [
        ['resources', 'conpty', 'OpenConsole.exe'],
        ['resources', 'app.asar.unpacked', 'node_modules', 'node-pty', 'build', 'Release', 'conpty', 'OpenConsole.exe'],
      ]) {
        patchPeFileVersion(path.join(appOutDir, ...rel), '1.25.2612.19999', (2612 << 16) | 19999);
      }
      const pkgMetaPath = path.join(appOutDir, 'resources', 'conpty', 'VERSION.json');
      const pkgMeta = JSON.parse(fs.readFileSync(pkgMetaPath, 'utf8'));
      pkgMeta.files['OpenConsole.exe'].sha256 = sha256(mutated);
      fs.writeFileSync(pkgMetaPath, JSON.stringify(pkgMeta, null, 2));
      const indep = verifyPackagedConpty({ appOutDir });
      expect(indep.ok).toBe(false);
      expect(indep.errors.some((e: string) => e.includes('file-version-mismatch'))).toBe(true);
      expect(indep.errors.some((e: string) => e.includes('sha256-mismatch'))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails (EXIT != 0) when any leftover withdrawn 1.25.261218001 binary exists in app.asar.unpacked', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-conpty-neg-withdrawn-'));
    try {
      const appOutDir = createFakePackagedAppOut(tmp);
      const rogueDir = path.join(
        appOutDir,
        'resources',
        'app.asar.unpacked',
        'node_modules',
        'node-pty',
        'third_party',
        'conpty',
        '1.25.261218001'
      );
      fs.mkdirSync(rogueDir, { recursive: true });
      const rogueDll = path.join(rogueDir, 'conpty.dll');
      fs.copyFileSync(path.join(repoConptyDir, 'conpty.dll'), rogueDll);
      fs.copyFileSync(path.join(repoConptyDir, 'OpenConsole.exe'), path.join(rogueDir, 'OpenConsole.exe'));
      patchPeFileVersion(rogueDll, '1.25.2612.18001', (2612 << 16) | 18001);

      const cli = runVerifyCli(['--mode', 'packaged', '--dir', appOutDir]);
      expect(cli.status).not.toBe(0);
      expect(cli.stdout).toContain('withdrawn-conpty-detected');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails (EXIT != 0) when companion OpenConsole.exe is missing in build/Release/conpty', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-conpty-neg-missing-'));
    try {
      const appOutDir = createFakePackagedAppOut(tmp);
      fs.unlinkSync(
        path.join(
          appOutDir,
          'resources',
          'app.asar.unpacked',
          'node_modules',
          'node-pty',
          'build',
          'Release',
          'conpty',
          'OpenConsole.exe'
        )
      );

      const cli = runVerifyCli(['--mode', 'packaged', '--dir', appOutDir]);
      expect(cli.status).not.toBe(0);
      expect(cli.stdout).toContain('missing-binary');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('detects and fixes stale build/Release/conpty (1.23.2510.08001) on clean prebuild-only runner without conpty.node', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-conpty-clean-runner-'));
    try {
      const fakeNodePty = path.join(tmp, 'node-pty');
      const prebuildConpty = path.join(fakeNodePty, 'prebuilds', 'win32-x64', 'conpty');
      const staleReleaseConpty = path.join(fakeNodePty, 'build', 'Release', 'conpty');
      const thirdPartyConpty = path.join(fakeNodePty, 'third_party', 'conpty', '1.23.251008001', 'win10-x64');

      for (const dir of [prebuildConpty, staleReleaseConpty, thirdPartyConpty]) {
        fs.mkdirSync(dir, { recursive: true });
        fs.copyFileSync(path.join(repoConptyDir, 'conpty.dll'), path.join(dir, 'conpty.dll'));
        fs.copyFileSync(path.join(repoConptyDir, 'OpenConsole.exe'), path.join(dir, 'OpenConsole.exe'));
      }
      // Simulate node-pty@1.1.0 post-install.js copying 1.23.2510.08001 into build/Release/conpty WITHOUT conpty.node
      patchPeFileVersion(path.join(staleReleaseConpty, 'conpty.dll'), '1.23.2510.08001', (2510 << 16) | 8001);
      patchPeFileVersion(path.join(staleReleaseConpty, 'OpenConsole.exe'), '1.23.2510.08001', (2510 << 16) | 8001);
      // third_party copy remains stale to prove exclusion matches electron-builder.yml
      patchPeFileVersion(path.join(thirdPartyConpty, 'conpty.dll'), '1.23.2510.08001', (2510 << 16) | 8001);

      expect(fs.existsSync(path.join(fakeNodePty, 'build', 'Release', 'conpty.node'))).toBe(false);

      const before = verifyWorkspaceConpty({ repoRoot, nodePtyRoot: fakeNodePty });
      expect(before.ok).toBe(false);
      expect(before.errors.some((e: string) => e.includes('build/Release/conpty') && e.includes('file-version-mismatch'))).toBe(true);

      const syncRes = syncConptyToNodePty(repoRoot, { nodePtyRoot: fakeNodePty });
      expect(syncRes.ok).toBe(true);
      expect(syncRes.synced).toContain('build/Release/conpty/conpty.dll');
      expect(syncRes.synced).toContain('build/Release/conpty/OpenConsole.exe');

      const after = verifyWorkspaceConpty({ repoRoot, nodePtyRoot: fakeNodePty });
      expect(after.ok).toBe(true);
      expect(after.errors).toEqual([]);
      // third_party copy was intentionally untouched
      expect(readPeVersionInfo(path.join(thirdPartyConpty, 'conpty.dll'))?.fileVersion).toBe('1.23.2510.08001');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('verifies --mode appx (PASS on valid 1.25.261221001 .appx and FAIL on tampered/missing app dir without makeappx.exe)', () => {
    if (process.platform !== 'win32') return;
    const zipDirToAppx = (sourceDir: string, appxPath: string) => {
      const zipRes = spawnSync(
        'powershell.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:TERMI_ZIP_SRC, $env:TERMI_ZIP_DST)",
        ],
        {
          env: { ...process.env, TERMI_ZIP_SRC: sourceDir, TERMI_ZIP_DST: appxPath },
          encoding: 'utf8',
          windowsHide: true,
        }
      );
      expect(zipRes.status, `${zipRes.stdout}\n${zipRes.stderr}`).toBe(0);
    };

    const minimalPathEnv = {
      ...process.env,
      PATH: `${path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')};${path.join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0'
      )}`,
    };

    const runAppxVerifyMinimalPath = (appxFile: string) =>
      spawnSync(process.execPath, [verifyScript, '--mode', 'appx', '--file', appxFile], {
        cwd: repoRoot,
        env: minimalPathEnv,
        encoding: 'utf8',
      });

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-conpty-appx-test-'));
    try {
      // 1. PASS case
      const okStage = path.join(tmp, 'ok-stage');
      const okAppOut = createFakePackagedAppOut(okStage);
      fs.renameSync(okAppOut, path.join(okStage, 'app'));
      fs.writeFileSync(path.join(okStage, '[Content_Types].xml'), '<Types/>', 'utf8');
      fs.writeFileSync(path.join(okStage, 'AppxManifest.xml'), '<Package/>', 'utf8');
      const okAppx = path.join(tmp, 'ok.appx');
      zipDirToAppx(okStage, okAppx);

      const okRes = runAppxVerifyMinimalPath(okAppx);
      expect(okRes.status, `${okRes.stdout}\n${okRes.stderr}`).toBe(0);
      const okJson = JSON.parse(okRes.stdout) as { ok: boolean; checkedFiles: unknown[] };
      expect(okJson.ok).toBe(true);
      expect(okJson.checkedFiles).toHaveLength(6);

      // 2. FAIL case: tampered ConPTY inside .appx
      const badStage = path.join(tmp, 'bad-stage');
      const badAppOut = createFakePackagedAppOut(badStage);
      const badDll = path.join(
        badAppOut,
        'resources',
        'app.asar.unpacked',
        'node_modules',
        'node-pty',
        'build',
        'Release',
        'conpty',
        'conpty.dll'
      );
      const mutated = Buffer.from(fs.readFileSync(badDll));
      mutated[mutated.length - 1] ^= 0xff;
      fs.writeFileSync(badDll, mutated);
      fs.renameSync(badAppOut, path.join(badStage, 'app'));
      fs.writeFileSync(path.join(badStage, '[Content_Types].xml'), '<Types/>', 'utf8');
      const badAppx = path.join(tmp, 'bad.appx');
      zipDirToAppx(badStage, badAppx);

      const badRes = runAppxVerifyMinimalPath(badAppx);
      expect(badRes.status).not.toBe(0);
      expect(badRes.stdout).toContain('sha256-mismatch');

      // 3. FAIL case: missing app/ directory reports actual top-level entries
      const noAppStage = path.join(tmp, 'no-app-stage');
      fs.mkdirSync(noAppStage, { recursive: true });
      fs.writeFileSync(path.join(noAppStage, '[Content_Types].xml'), '<Types/>', 'utf8');
      fs.writeFileSync(path.join(noAppStage, 'AppxManifest.xml'), '<Package/>', 'utf8');
      const noAppAppx = path.join(tmp, 'no-app.appx');
      zipDirToAppx(noAppStage, noAppAppx);

      const noAppRes = runAppxVerifyMinimalPath(noAppAppx);
      expect(noAppRes.status).not.toBe(0);
      expect(noAppRes.stdout).toContain('missing-app-out-dir');
      expect(noAppRes.stdout).toContain('[Content_Types].xml');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
