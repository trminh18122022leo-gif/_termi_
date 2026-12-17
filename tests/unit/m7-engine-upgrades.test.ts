import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OscIntegrationParser,
  UserSettingsSchema,
} from '../../packages/shared/src/index.js';
import {
  DynamicLocalSpecProvider,
  parseCliHelpOutput,
  parsePowerShellCmdletJson,
  validateSpecSyncUrl,
  verifyAndParseSignedSpecBundle,
} from '../../packages/intellisense/src/index.js';
import { CommandIntelligenceService } from '../../packages/ecosystem/src/index.js';
import { CommandBufferTracker } from '../../apps/desktop/src/renderer/intellisense/CommandBufferTracker.js';

describe('Termi Workstream M7 — Dynamic Specs, Binary PTY, Deep PSReadLine & Tray Hygiene', () => {
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-m7-unit-'));
  });

  afterAll(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it('M7.1 parses CLI --help output & PowerShell Get-Command JSON into Zod-validated specs', () => {
    const sampleHelp = `
Usage: mytool [options] <command>
Fast sample developer CLI tool

Commands:
  build      Compile project artifacts
  deploy     Publish build to target environment

Options:
  -v, --verbose        Enable verbose diagnostic logging
  --output <file>      Write output artifact to path
  --dry-run            Preview changes without modifying disk
`;
    const parsed = parseCliHelpOutput('mytool', sampleHelp);
    expect(parsed).not.toBeNull();
    expect(parsed?.subcommands?.map((s) => s.name)).toEqual(['build', 'deploy']);
    expect(parsed?.flags?.some((f) => f.names.includes('--verbose'))).toBe(true);
    expect(parsed?.flags?.find((f) => f.names.includes('--output'))?.valueHint).toBe('file');

    const psJson = JSON.stringify([
      {
        Name: 'Get-CustomWidget',
        ModuleName: 'CustomTools',
        Parameters: ['Name', 'Filter', 'Verbose'],
      },
    ]);
    const psSpecs = parsePowerShellCmdletJson(psJson);
    expect(psSpecs).toHaveLength(1);
    expect(psSpecs[0].command).toBe('Get-CustomWidget');
    expect(psSpecs[0].flags?.map((f) => f.names[0])).toContain('-Filter');
  });

  it('M7.1 indexes local allowlisted CLI (--help) with mtime caching and merges into CommandIntelligence', async () => {
    const cacheFile = path.join(tmpDir, 'dynamic-specs.json');
    const provider = new DynamicLocalSpecProvider(cacheFile);

    // Reject non-allowlisted arbitrary command
    const blocked = await provider.indexLocalCliHelp('evil_untrusted_script');
    expect(blocked.ok).toBe(false);

    // Index real local `git --help`
    const first = await provider.indexLocalCliHelp('git');
    expect(first.ok).toBe(true);
    expect(first.cached).toBe(false);

    // Second call hits mtime cache without re-spawning
    const second = await provider.indexLocalCliHelp('git');
    expect(second.ok).toBe(true);
    expect(second.cached).toBe(true);

    // Merge into CommandIntelligenceService cleanly
    const cmdSvc = new CommandIntelligenceService();
    const merged = cmdSvc.mergeDynamicSpecs(provider.getDynamicSpecs());
    expect(merged).toBeGreaterThanOrEqual(0);
    expect(fs.existsSync(cacheFile)).toBe(true);
  });

  it('M7.1 verifies opt-in community spec bundle sync over loopback HTTP with SHA-256 integrity', async () => {
    // Reject non-HTTPS remote URL
    expect(validateSpecSyncUrl('http://example.com/specs.json').ok).toBe(false);
    expect(validateSpecSyncUrl('https://github.com/termi-dev/specs/bundle.json').ok).toBe(true);

    const bundleObj = {
      schemaVersion: 1,
      name: 'tldr-termi-community',
      version: '2026.12.17',
      license: 'MIT',
      specs: [
        {
          command: 'just',
          description: 'Handy command runner for project recipes',
          flags: [
            { names: ['--list', '-l'], description: 'List available recipes' },
            { names: ['--dry-run', '-n'], description: 'Print commands without executing' },
          ],
        },
      ],
    };
    const bodyBuf = Buffer.from(JSON.stringify(bundleObj), 'utf8');
    const validSha = crypto.createHash('sha256').update(bodyBuf).digest('hex');
    const wrongSha = '0'.repeat(64);

    // Pure checksum rejection check
    expect(verifyAndParseSignedSpecBundle(bodyBuf, wrongSha).ok).toBe(false);
    expect(verifyAndParseSignedSpecBundle(bodyBuf, validSha).ok).toBe(true);

    // Spin up ephemeral local loopback HTTP server (zero external network calls!)
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(bodyBuf);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const provider = new DynamicLocalSpecProvider(path.join(tmpDir, 'sync-cache.json'));
      const badSync = await provider.syncSignedSpecBundle({
        url: `http://127.0.0.1:${port}/bundle.json`,
        expectedSha256: wrongSha,
      });
      expect(badSync.ok).toBe(false);

      const goodSync = await provider.syncSignedSpecBundle({
        url: `http://127.0.0.1:${port}/bundle.json`,
        expectedSha256: validSha,
      });
      expect(goodSync.ok).toBe(true);
      expect(goodSync.importedCount).toBe(1);
      expect(provider.findDynamicSpec('just')?.flags?.[0].names).toContain('--list');

      const cmdSvc = new CommandIntelligenceService();
      cmdSvc.mergeDynamicSpecs(provider.getDynamicSpecs());
      expect(cmdSvc.searchLibrary('just').some((e) => e.command === 'just')).toBe(true);
    } finally {
      server.close();
    }
  });

  it('M7.3 parses OSC 633;P;BufferB64 with Vietnamese UTF-8 and syncs CommandBufferTracker authoritatively', () => {
    const parser = new OscIntegrationParser();
    const tracker = new CommandBufferTracker();

    // Simulate UpArrow history recall dropping tracker to uncertain
    tracker.onPromptReady('sess_ps');
    tracker.applyUserInput('sess_ps', '\x1b[A', true);
    expect(tracker.getState('sess_ps').confidence).toBe('uncertain');

    // Deep PSReadLine sync emits OSC 633;P;BufferB64=<b64>;Cursor=<idx>
    const recalledLine = 'git commit -m "Cập nhật tiếng Việt"';
    const b64 = Buffer.from(recalledLine, 'utf8').toString('base64');
    const evt = parser.feed(`\x1b]633;P;BufferB64=${b64};Cursor=14\x07`);
    expect(evt?.liveBuffer).toBe(recalledLine);
    expect(evt?.liveCursor).toBe(14);

    const synced = tracker.onAuthoritativeSync('sess_ps', evt!.liveBuffer!, evt!.liveCursor!);
    expect(synced.confidence).toBe('authoritative');
    expect(synced.line).toBe(recalledLine);
    expect(synced.cursor).toBe(14);
  });

  it('M7.3 & M7.4 defaults keepPreWarmedInTray=false, deepPsReadLineSync=false, sixelImages=true safely', () => {
    const defaults = UserSettingsSchema.parse({ schemaVersion: 1 });
    expect(defaults.terminal.keepPreWarmedInTray).toBe(false);
    expect(defaults.terminal.deepPsReadLineSync).toBe(false);
    expect(defaults.terminal.sixelImages).toBe(true);
  });
});
