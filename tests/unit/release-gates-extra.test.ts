import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluateNodeSecurityWgAdvisories,
  evaluateOsvVulnerabilities,
  satisfiesSemverRange,
} from '../../scripts/verify-electron-lifecycle.mjs';

const rootDir = path.resolve(import.meta.dirname, '..', '..');
const cleanVmScript = path.join(rootDir, 'scripts', 'verify-clean-vm-and-wack.mjs');
const docsTruthScript = path.join(rootDir, 'scripts', 'verify-docs-truth.mjs');
const lifecycleScript = path.join(rootDir, 'scripts', 'verify-electron-lifecycle.mjs');

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeValidWackXml(options?: { mandatoryFail?: boolean; optionalFail?: boolean }): string {
  const mandResult = options?.mandatoryFail ? 'FAIL' : 'PASS';
  const optResult = options?.optionalFail ? 'FAIL' : 'PASS';
  return `<?xml version="1.0" encoding="utf-8"?>
<REPORT OVERALL_RESULT="PASS" PARTIAL_RUN="FALSE" APP_NAME="Katarinabluu.Termi" APP_VERSION="0.2.0.0" PUBLISHER_DISPLAY_NAME="CN=E1D47F77-4A83-491A-988E-77E0D945C830" APP_TYPE="Centennial" VERSION="10.0.26100.9457" ID="test-wack-id" ReportGenerationTime="12/30/2026 10:32:44 AM">
  <REQUIREMENTS>
    <REQUIREMENT NUMBER="12" TITLE="Compliance">
      <TEST INDEX="31" NAME="App manifest" OPTIONAL="FALSE">
        <RESULT><![CDATA[${mandResult}]]></RESULT>
      </TEST>
      <TEST INDEX="88" NAME="Blocked executables" OPTIONAL="TRUE">
        <RESULT><![CDATA[${optResult}]]></RESULT>
      </TEST>
    </REQUIREMENT>
  </REQUIREMENTS>
</REPORT>`;
}

function makeValidCleanVmJson(sha256: string, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify(
    {
      mode: 'clean-vm-full',
      timestamp: '2026-12-30T00:50:54.8611013+07:00',
      installer: 'Termi-0.2.0-win-x64-setup-unsigned-rc.exe',
      sha256,
      overallStatus: 'PASS',
      fatalError: null,
      steps: [
        { step: 'sha256-verify', status: 'PASS', detail: 'matched' },
        { step: 'silent-nsis-install', status: 'PASS', detail: 'ok' },
      ],
      ...overrides,
    },
    null,
    2
  );
}

function makeValidChecksums(rcHash: string, appxHash = 'b'.repeat(64)): string {
  return [
    `${rcHash}  Termi-0.2.0-win-x64-setup-unsigned-rc.exe`,
    `${'c'.repeat(64)}  Termi-0.2.0-win-x64-portable-unsigned-rc.exe`,
    `${appxHash}  Termi-0.2.0-win-x64-store.appx`,
    '',
  ].join('\n');
}

function makeValidDocsFixture(options?: {
  featureMatrixExtra?: string;
  securityElectron?: string;
  securityP7?: string;
  handoffManualQa?: string;
}) {
  const secElectron = options?.securityElectron ?? '45.8.2';
  const secP7 = options?.securityP7 ?? 'DEFERRED / BLOCKED';
  const hoManual = options?.handoffManualQa ?? 'UNVERIFIED / PENDING';

  const featureMatrix = [
    '# FEATURE_MATRIX.md',
    'Chú giải: `VERIFIED` | `FULL` | `PARTIAL`',
    '## 1. Gates',
    '> Electron **`45.8.2`**, ConPTY **`1.25.261221001`**, SBOM **`474`**',
    '| ID | Name | Status | Evidence |',
    '| --- | --- | --- | --- |',
    '| `G-TEST` | Sample | **`VERIFIED`** | `tests/unit/ci-gates.test.ts` (2026-12-30) |',
    options?.featureMatrixExtra ?? '',
    '| **Ký số production `.exe` GitHub** | **`DEFERRED / BLOCKED`** | note |',
    '| **UAC thật / GPG Pinentry / FIDO2 / Pin / Nhiệt laptop** | **`UNVERIFIED / PENDING`** | note |',
  ]
    .filter(Boolean)
    .join('\n');

  const changelog = [
    '# CHANGELOG.md',
    '## v0.2.1-rc (`2026-12-30`)',
    '- Electron `45.8.2`, ConPTY `1.25.261221001`, SBOM `474` components',
    '- Lớp 2 (`DEFERRED / BLOCKED`)',
    '- 5 mục thủ công (`UNVERIFIED / PENDING`)',
    '## v0.2.0 (2026-12-24)',
    '- Old Electron `42.11.18`, ConPTY `1.25.261218001`, SBOM `422`',
  ].join('\n');

  const handoff = [
    '# HANDOFF.md',
    '- Runtime: Electron **`45.8.2`**, ConPTY **`1.25.261221001`**, SBOM **`474`**',
    '- P7 Lớp 2 (`.exe` GitHub prod): **`DEFERRED / BLOCKED`**',
    `- 5 mục thủ công (\`MANUAL_QA_CHECKLIST.md\`): **\`${hoManual}\`**`,
  ].join('\n');

  const security = [
    '# SECURITY.md',
    `- Runtime: Electron **\`${secElectron}\`**, ConPTY **\`1.25.261221001\`**`,
    '- SBOM & Giấy phép: **`474`** components',
    `- Lớp 2 (ký số production \`.exe\` GitHub): **\`${secP7}\`**`,
    '- 5 hạng mục kiểm thử thủ công: **`UNVERIFIED / PENDING`**',
  ].join('\n');

  return { featureMatrix, changelog, handoff, security };
}

function runNodeAsync(args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: rootDir, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => resolve({ status: code, stdout, stderr }));
  });
}

function startMockHttpServer(
  handler: (req: http.IncomingMessage, body: string) => { status?: number; json: unknown }
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        const out = handler(req, body);
        res.statusCode = out.status ?? 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(out.json));
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((res) => server.close(() => res())),
      });
    });
  });
}

describe('Release Gates Extra (Cổng 3 Clean-VM/WACK, Cổng 7 Docs Truth, Cổng 1 Runtime CVE)', () => {
  it('Cổng 3: passes valid Clean-VM + WACK (with optional S-Mode FAIL) and fails on missing, DryRun, SHA mismatch, or mandatory FAIL', () => {
    const tmp = makeTempDir('termi-gate3-');
    try {
      const rcHash = 'a'.repeat(64);
      const checksumsPath = path.join(tmp, 'SHA256SUMS.txt');
      const cleanVmPath = path.join(tmp, 'clean-vm.json');
      const wackPath = path.join(tmp, 'wack.xml');
      fs.writeFileSync(checksumsPath, makeValidChecksums(rcHash), 'utf8');
      fs.writeFileSync(cleanVmPath, makeValidCleanVmJson(rcHash), 'utf8');
      fs.writeFileSync(wackPath, makeValidWackXml({ optionalFail: true }), 'utf8');

      // PASS case (optional INDEX=88 FAIL recorded as warning, non-blocking)
      const okRes = spawnSync(
        process.execPath,
        [cleanVmScript, '--clean-vm', cleanVmPath, '--wack', wackPath, '--checksums', checksumsPath],
        { cwd: rootDir, encoding: 'utf8' }
      );
      expect(okRes.status).toBe(0);
      const okJson = JSON.parse(okRes.stdout);
      expect(okJson.ok).toBe(true);
      expect(okJson.warnings.length).toBeGreaterThan(0);

      // Missing Clean-VM file -> EXIT=1
      const missingRes = spawnSync(
        process.execPath,
        [cleanVmScript, '--clean-vm', path.join(tmp, 'missing.json'), '--wack', wackPath, '--checksums', checksumsPath],
        { cwd: rootDir, encoding: 'utf8' }
      );
      expect(missingRes.status).toBe(1);
      expect(missingRes.stdout).toContain('clean-vm-missing');

      // DryRun report -> EXIT=1
      const dryRunPath = path.join(tmp, 'dry-run.json');
      fs.writeFileSync(dryRunPath, makeValidCleanVmJson(rcHash, { mode: 'dry-run', dryRun: true }), 'utf8');
      const dryRes = spawnSync(
        process.execPath,
        [cleanVmScript, '--clean-vm', dryRunPath, '--wack', wackPath, '--checksums', checksumsPath],
        { cwd: rootDir, encoding: 'utf8' }
      );
      expect(dryRes.status).toBe(1);
      expect(dryRes.stdout).toContain('clean-vm-dry-run');

      // SHA-256 mismatch -> EXIT=1
      const badShaPath = path.join(tmp, 'bad-sha.json');
      fs.writeFileSync(badShaPath, makeValidCleanVmJson('d'.repeat(64)), 'utf8');
      const shaRes = spawnSync(
        process.execPath,
        [cleanVmScript, '--clean-vm', badShaPath, '--wack', wackPath, '--checksums', checksumsPath],
        { cwd: rootDir, encoding: 'utf8' }
      );
      expect(shaRes.status).toBe(1);
      expect(shaRes.stdout).toContain('clean-vm-sha256-mismatch');

      // Mandatory WACK test FAIL (OPTIONAL="FALSE") -> EXIT=1
      const badWackPath = path.join(tmp, 'bad-wack.xml');
      fs.writeFileSync(badWackPath, makeValidWackXml({ mandatoryFail: true }), 'utf8');
      const wackRes = spawnSync(
        process.execPath,
        [cleanVmScript, '--clean-vm', cleanVmPath, '--wack', badWackPath, '--checksums', checksumsPath],
        { cwd: rootDir, encoding: 'utf8' }
      );
      expect(wackRes.status).toBe(1);
      expect(wackRes.stdout).toContain('wack-mandatory-fail');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Cổng 7: enforces existing test file + date on FULL rows, consistent Electron/ConPTY/SBOM, and consistent statuses', () => {
    const tmp = makeTempDir('termi-gate7-');
    try {
      const writeDocs = (docs: { featureMatrix: string; changelog: string; handoff: string; security: string }) => {
        const fm = path.join(tmp, 'FEATURE_MATRIX.md');
        const cl = path.join(tmp, 'CHANGELOG.md');
        const ho = path.join(tmp, 'HANDOFF.md');
        const sec = path.join(tmp, 'SECURITY.md');
        fs.writeFileSync(fm, docs.featureMatrix, 'utf8');
        fs.writeFileSync(cl, docs.changelog, 'utf8');
        fs.writeFileSync(ho, docs.handoff, 'utf8');
        fs.writeFileSync(sec, docs.security, 'utf8');
        return [
          docsTruthScript,
          '--root',
          rootDir,
          '--feature-matrix',
          fm,
          '--changelog',
          cl,
          '--handoff',
          ho,
          '--security',
          sec,
        ];
      };

      // Valid fixture (with a FULL row referencing real test file + YYYY-MM-DD date) -> EXIT=0
      const okArgs = writeDocs(
        makeValidDocsFixture({
          featureMatrixExtra: '| `G-FULL-OK` | Real Feature | **`FULL`** | `tests/unit/ci-gates.test.ts` (`2026-12-30`) |',
        })
      );
      const okRes = spawnSync(process.execPath, okArgs, { cwd: rootDir, encoding: 'utf8' });
      expect(okRes.status).toBe(0);
      expect(JSON.parse(okRes.stdout).fullAudit.checkedFullCount).toBe(1);

      // FULL row pointing to non-existent test file -> EXIT=1
      const badRefArgs = writeDocs(
        makeValidDocsFixture({
          featureMatrixExtra: '| `G-BAD-REF` | Fake | **`FULL`** | `tests/unit/does-not-exist.test.ts` (`2026-12-30`) |',
        })
      );
      const badRefRes = spawnSync(process.execPath, badRefArgs, { cwd: rootDir, encoding: 'utf8' });
      expect(badRefRes.status).toBe(1);
      expect(badRefRes.stdout).toContain('full-broken-test-ref');

      // FULL row missing verification date -> EXIT=1
      const noDateArgs = writeDocs(
        makeValidDocsFixture({
          featureMatrixExtra: '| `G-NO-DATE` | Undated | **`FULL`** | `tests/unit/ci-gates.test.ts` |',
        })
      );
      const noDateRes = spawnSync(process.execPath, noDateArgs, { cwd: rootDir, encoding: 'utf8' });
      expect(noDateRes.status).toBe(1);
      expect(noDateRes.stdout).toContain('full-missing-date');

      // Electron version mismatch across docs -> EXIT=1
      const mismatchArgs = writeDocs(makeValidDocsFixture({ securityElectron: '42.11.18' }));
      const mismatchRes = spawnSync(process.execPath, mismatchArgs, { cwd: rootDir, encoding: 'utf8' });
      expect(mismatchRes.status).toBe(1);
      expect(mismatchRes.stdout).toContain('doc-mismatch-electronVersion');

      // Status conflict between FEATURE_MATRIX.md and SECURITY.md -> EXIT=1
      const conflictArgs = writeDocs(makeValidDocsFixture({ securityP7: 'VERIFIED' }));
      const conflictRes = spawnSync(process.execPath, conflictArgs, { cwd: rootDir, encoding: 'utf8' });
      expect(conflictRes.status).toBe(1);
      expect(conflictRes.stdout).toContain('doc-status-conflict-p7');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Cổng 1 (pure): evaluates semver ranges, nodejs/security-wg advisories, and OSV severity accurately', () => {
    expect(satisfiesSemverRange('24.24.0', '^24.22.1 || ^26.12.1')).toBe(true);
    expect(satisfiesSemverRange('24.19.0', '^24.22.1 || ^26.12.1')).toBe(false);
    expect(satisfiesSemverRange('24.19.0', '22.x || 24.x')).toBe(true);

    const mockWg = {
      '204': {
        cve: ['CVE-2026-111497'],
        severity: 'high',
        vulnerable: '22.x || 24.x || 26.x',
        patched: '^22.23.4 || ^24.22.1 || ^26.12.1',
        description: 'Brotli decoder OOB write',
      },
    };
    expect(evaluateNodeSecurityWgAdvisories('24.24.0', mockWg).blockingCves).toHaveLength(0);
    expect(evaluateNodeSecurityWgAdvisories('24.19.0', mockWg).blockingCves).toHaveLength(1);

    expect(evaluateOsvVulnerabilities('chromium@156.0.8078.159', []).blockingCves).toHaveLength(0);
    const osvHit = evaluateOsvVulnerabilities('chromium@156.0.8078.159', [
      { id: 'CVE-2026-99999', database_specific: { severity: 'HIGH' }, summary: 'Test UAF' },
    ]);
    expect(osvHit.blockingCves).toHaveLength(1);
    expect(osvHit.blockingCves[0].ids).toContain('CVE-2026-99999');
  });

  it('Cổng 1 (CLI with local mock feeds): exits 1 on High/Critical CVE and exits 0 when feeds are clean', async () => {
    let returnDirty = true;
    const server = await startMockHttpServer((req, body) => {
      if (req.url === '/electron.json') {
        return {
          json: [
            {
              cycle: '45',
              releaseDate: '2026-10-20',
              eol: '2027-04-27',
              latest: '45.8.2',
              latestReleaseDate: '2026-12-18',
              chromeVersion: 'M156',
              nodeVersion: '24',
            },
          ],
        };
      }
      if (req.url === '/releases.json') {
        return {
          json: [
            {
              version: '45.8.2',
              date: '2026-12-18',
              chrome: '156.0.8078.159',
              node: '24.24.0',
              v8: '15.6.75.113',
              modules: '150',
            },
          ],
        };
      }
      if (req.url === '/node-wg.json') {
        return {
          json: returnDirty
            ? {
                '999': {
                  cve: ['CVE-2026-TEST-HIGH'],
                  severity: 'high',
                  vulnerable: '24.x',
                  patched: '^24.25.0',
                  description: 'Simulated unpatched high CVE',
                },
              }
            : {},
        };
      }
      if (req.url === '/osv') {
        const parsed = body ? JSON.parse(body) : {};
        if (returnDirty && parsed?.package?.name === 'chromium') {
          return {
            json: {
              vulns: [
                {
                  id: 'OSV-CRIT-TEST',
                  aliases: ['CVE-2026-TEST-CRIT'],
                  database_specific: { severity: 'CRITICAL' },
                  summary: 'Simulated unpatched critical Chromium CVE',
                },
              ],
            },
          };
        }
        return { json: {} };
      }
      return { status: 404, json: {} };
    });

    try {
      const commonArgs = [
        lifecycleScript,
        '--offline-policy',
        'fail',
        '--as-of',
        '2026-12-30',
        '--lifecycle-url',
        `${server.baseUrl}/electron.json`,
        '--releases-url',
        `${server.baseUrl}/releases.json`,
        '--node-advisories-url',
        `${server.baseUrl}/node-wg.json`,
        '--osv-url',
        `${server.baseUrl}/osv`,
      ];

      // Dirty feed -> EXIT=1 with both CVEs reported (use async spawn so mock server event loop is not blocked)
      returnDirty = true;
      const dirtyRes = await runNodeAsync(commonArgs);
      expect(dirtyRes.status).toBe(1);
      const dirtyJson = JSON.parse(dirtyRes.stdout);
      expect(dirtyJson.ok).toBe(false);
      expect(dirtyJson.cveAudit.counts.blocking).toBe(2);
      expect(dirtyRes.stdout).toContain('CVE-2026-TEST-HIGH');
      expect(dirtyRes.stdout).toContain('CVE-2026-TEST-CRIT');

      // Clean feed -> EXIT=0 with 0 blocking CVEs
      returnDirty = false;
      const cleanRes = await runNodeAsync(commonArgs);
      expect(cleanRes.status).toBe(0);
      const cleanJson = JSON.parse(cleanRes.stdout);
      expect(cleanJson.ok).toBe(true);
      expect(cleanJson.runtimeVersions.chrome).toBe('156.0.8078.159');
      expect(cleanJson.runtimeVersions.node).toBe('24.24.0');
      expect(cleanJson.cveAudit.counts.blocking).toBe(0);
    } finally {
      await server.close();
    }
  });
});
