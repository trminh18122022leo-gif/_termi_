import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parsePnpmLockPackages } from '../../scripts/generate-sbom.mjs';

const repoRoot = process.cwd();
const lockfilePath = path.join(repoRoot, 'pnpm-lock.yaml');
const generatorScript = path.join(repoRoot, 'scripts', 'generate-sbom.mjs');
const verifierScript = path.join(repoRoot, 'scripts', 'verify-sbom-and-licenses.mjs');
const realSbomPath = path.join(repoRoot, 'reports', 'sbom.cdx.json');
const realBaselinePath = path.join(repoRoot, 'scripts', 'sbom-baseline.json');
const realNoticesPath = path.join(repoRoot, 'THIRD_PARTY_NOTICES.md');

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-sbom-test-'));
  tempDirs.push(dir);
  return dir;
}

function runVerifier(sbomPath: string, baselinePath: string, noticesPath: string) {
  return spawnSync(
    process.execPath,
    [verifierScript, '--sbom', sbomPath, '--baseline', baselinePath, '--notices', noticesPath],
    { encoding: 'utf8', cwd: repoRoot }
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('SBOM diff & license/notice CI gate', () => {
  beforeAll(() => {
    if (!fs.existsSync(realSbomPath)) {
      const res = spawnSync(process.execPath, [generatorScript, '--sbom-only'], {
        encoding: 'utf8',
        cwd: repoRoot,
      });
      expect(res.status, `generate-sbom.mjs failed: ${res.stdout}\n${res.stderr}`).toBe(0);
    }
  });

  it('passes (EXIT=0) on current repo SBOM, baseline, and THIRD_PARTY_NOTICES.md', () => {
    const res = runVerifier(realSbomPath, realBaselinePath, realNoticesPath);
    expect(res.status, res.stdout + res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.errors).toEqual([]);
  });

  it('fails (EXIT != 0) when an unexplained component is added to the SBOM', () => {
    const dir = makeTempDir();
    const sbom = JSON.parse(fs.readFileSync(realSbomPath, 'utf8'));
    sbom.components.push({
      type: 'library',
      name: 'rogue-untracked-pkg',
      version: '1.0.0',
      purl: 'pkg:npm/rogue-untracked-pkg@1.0.0',
      scope: 'optional',
      licenses: [{ license: { id: 'MIT' } }],
    });
    const fakeSbom = path.join(dir, 'sbom.cdx.json');
    fs.writeFileSync(fakeSbom, JSON.stringify(sbom, null, 2));

    const res = runVerifier(fakeSbom, realBaselinePath, realNoticesPath);
    expect(res.status).not.toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.ok).toBe(false);
    expect(parsed.diff.added.join(' ')).toContain('rogue-untracked-pkg');
  });

  it('fails (EXIT != 0) when a required vendored asset (ghostty-vt.wasm) is missing from SBOM', () => {
    const dir = makeTempDir();
    const sbom = JSON.parse(fs.readFileSync(realSbomPath, 'utf8'));
    sbom.components = sbom.components.filter((c: { name: string }) => c.name !== 'ghostty-vt.wasm');
    const fakeSbom = path.join(dir, 'sbom.cdx.json');
    fs.writeFileSync(fakeSbom, JSON.stringify(sbom, null, 2));

    const res = runVerifier(fakeSbom, realBaselinePath, realNoticesPath);
    expect(res.status).not.toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.errors.join('\n')).toContain('ghostty-vt.wasm');
  });

  it('fails (EXIT != 0) on strong copyleft license (GPL-3.0-only)', () => {
    const dir = makeTempDir();
    const sbom = JSON.parse(fs.readFileSync(realSbomPath, 'utf8'));
    const target = sbom.components.find((c: { name: string }) => c.name === 'zod');
    target.licenses = [{ license: { id: 'GPL-3.0-only' } }];
    const fakeSbom = path.join(dir, 'sbom.cdx.json');
    fs.writeFileSync(fakeSbom, JSON.stringify(sbom, null, 2));

    const res = runVerifier(fakeSbom, realBaselinePath, realNoticesPath);
    expect(res.status).not.toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.licenses.errors.join('\n')).toContain('GPL-3.0-only');
  });

  it('fails (EXIT != 0) on missing / UNKNOWN license', () => {
    const dir = makeTempDir();
    const sbom = JSON.parse(fs.readFileSync(realSbomPath, 'utf8'));
    const target = sbom.components.find((c: { name: string }) => c.name === 'zustand');
    target.licenses = [];
    const fakeSbom = path.join(dir, 'sbom.cdx.json');
    fs.writeFileSync(fakeSbom, JSON.stringify(sbom, null, 2));

    const res = runVerifier(fakeSbom, realBaselinePath, realNoticesPath);
    expect(res.status).not.toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.licenses.errors.join('\n')).toContain('Unknown/missing license');
  });

  it('fails (EXIT != 0) when THIRD_PARTY_NOTICES.md omits mandatory attribution (node-sixel)', () => {
    const dir = makeTempDir();
    const notices = fs.readFileSync(realNoticesPath, 'utf8').replaceAll('node-sixel', 'redacted');
    const fakeNotices = path.join(dir, 'THIRD_PARTY_NOTICES.md');
    fs.writeFileSync(fakeNotices, notices, 'utf8');

    const res = runVerifier(realSbomPath, realBaselinePath, fakeNotices);
    expect(res.status).not.toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.notices.errors.join('\n')).toContain('node-sixel');
  });

  it('handles CRLF-formatted pnpm-lock.yaml identically to LF (475 components)', () => {
    const rawLock = fs.readFileSync(lockfilePath, 'utf8');
    const lfText = rawLock.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const crlfText = lfText.replace(/\n/g, '\r\n');

    const lfMap = parsePnpmLockPackages(lfText);
    const crlfMap = parsePnpmLockPackages(crlfText);
    expect(crlfMap.size).toBe(lfMap.size);
    expect([...crlfMap.keys()]).toEqual([...lfMap.keys()]);

    const dir = makeTempDir();
    const crlfLockPath = path.join(dir, 'pnpm-lock-crlf.yaml');
    const crlfSbomPath = path.join(dir, 'sbom-crlf.cdx.json');
    fs.writeFileSync(crlfLockPath, crlfText, 'utf8');

    const genRes = spawnSync(
      process.execPath,
      [generatorScript, '--sbom-only', '--lockfile', crlfLockPath, '--out', crlfSbomPath],
      { encoding: 'utf8', cwd: repoRoot }
    );
    expect(genRes.status, `${genRes.stdout}\n${genRes.stderr}`).toBe(0);

    const crlfSbom = JSON.parse(fs.readFileSync(crlfSbomPath, 'utf8'));
    expect(crlfSbom.components.length).toBe(475);

    const verifyRes = runVerifier(crlfSbomPath, realBaselinePath, realNoticesPath);
    expect(verifyRes.status, `${verifyRes.stdout}\n${verifyRes.stderr}`).toBe(0);
    const parsed = JSON.parse(verifyRes.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.diff.currentCount).toBe(475);
    expect(parsed.diff.added).toEqual([]);
    expect(parsed.diff.removed).toEqual([]);
    expect(parsed.diff.changed).toEqual([]);
  });
});
