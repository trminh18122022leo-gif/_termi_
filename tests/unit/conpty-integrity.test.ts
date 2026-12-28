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
    const res = verifyWorkspaceConpty({ repoRoot });
    expect(res.ok).toBe(true);
    expect(res.packageVersion).toBe('1.25.261221001');
    expect(res.errors).toEqual([]);
    expect(res.checkedFiles.length).toBeGreaterThanOrEqual(4);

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

    const cli = runVerifyCli(['--mode', 'workspace']);
    expect(cli.status).toBe(0);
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
});
