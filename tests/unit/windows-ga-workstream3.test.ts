import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseWslListVerbose,
  quoteForWslBash,
  toWslPath,
} from '../../packages/platform/src/index.js';
import {
  ExecutionPolicyEngine,
  McpManagerService,
  RemoteAiProviderService,
  SafeProcessRunner,
  buildPackageOperationArgs,
  parseChocoList,
  parseScoopList,
  validateRemoteAiEndpoint,
} from '../../packages/ecosystem/src/index.js';

describe('Workstream 3 — Windows GA Feature Closure (WSL, Scoop/Choco, MCP Stdio Probe, Opt-In Remote AI)', () => {
  it('parses UTF-16LE wsl.exe -l -v output with default markers, spaces, states, and quotes WSL paths', () => {
    const sample = [
      '  NAME                   STATE           VERSION',
      '* Ubuntu 24.04           Running         2',
      '  Debian                 Stopped         2',
      '  docker-desktop         Stopped         2',
      '  docker-desktop-data    Stopped         2',
    ].join('\r\n');
    const utf16Buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sample, 'utf16le')]);

    const parsed = parseWslListVerbose(utf16Buf);
    expect(parsed).toEqual([
      { name: 'Ubuntu 24.04', state: 'Running', version: 2, isDefault: true },
      { name: 'Debian', state: 'Stopped', version: 2, isDefault: false },
    ]);

    expect(parseWslListVerbose(Buffer.from('Usage: wsl.exe [Argument]', 'utf16le'))).toEqual([]);
    expect(toWslPath('C:\\Users\\Admin\\My Repo\\app.ts')).toBe('/mnt/c/Users/Admin/My Repo/app.ts');
    expect(quoteForWslBash('/mnt/c/My Repo/file name.txt')).toBe("'/mnt/c/My Repo/file name.txt'");
    expect(quoteForWslBash("it's")).toBe("'it'\\''s'");
  });

  it('supports Scoop and Chocolatey list parsing, safe arg building, and rejects traversal/metacharacters', () => {
    const scoopOut = [
      'Installed apps:',
      '',
      'Name     Version   Source Updated',
      '----     -------   ------ -------',
      'ripgrep  14.1.1    main   2026-01-01',
      'fd       10.2.0    main   2026-01-01',
    ].join('\r\n');
    expect(parseScoopList(scoopOut)).toEqual([
      { id: 'ripgrep', name: 'ripgrep', version: '14.1.1', source: 'scoop', installed: true },
      { id: 'fd', name: 'fd', version: '10.2.0', source: 'scoop', installed: true },
    ]);

    const chocoOut = [
      'Chocolatey v2.4.0',
      'git|2.55.0',
      'cmake|4.4.4',
      '2 packages installed.',
    ].join('\r\n');
    expect(parseChocoList(chocoOut)).toEqual([
      { id: 'git', name: 'git', version: '2.55.0', source: 'choco', installed: true },
      { id: 'cmake', name: 'cmake', version: '4.4.4', source: 'choco', installed: true },
    ]);

    expect(buildPackageOperationArgs('scoop', 'upgrade', 'ripgrep')).toEqual(['update', 'ripgrep']);
    expect(buildPackageOperationArgs('choco', 'install', 'git')).toEqual(['install', 'git']);
    expect(buildPackageOperationArgs('scoop', 'install', '../evil')).toBeNull();
    expect(buildPackageOperationArgs('choco', 'install', 'git;whoami')).toBeNull();
    expect(buildPackageOperationArgs('winget', 'install', '--flag')).toBeNull();
  });

  it('executes opt-in user-approved MCP stdio initialize + tools/list probe against local fixture server', async () => {
    const policy = new ExecutionPolicyEngine();
    const mcp = new McpManagerService(policy);
    const fixtureScript = path.resolve(process.cwd(), 'tests/fixtures/mock-mcp-server.mjs');

    // Unapproved token must be rejected
    const denied = await mcp.executeApprovedMcpStdioProbe({
      serverName: 'mock-mcp',
      command: process.execPath,
      args: [fixtureScript],
      cwd: process.cwd(),
      approvalToken: 'invalid-token-0000',
    });
    expect(denied.ok).toBe(false);

    // Approved probe discovers real tools from local Node MCP fixture
    const preview = mcp.createMcpProbeApproval({
      serverName: 'mock-mcp',
      command: process.execPath,
      args: [fixtureScript],
      cwd: process.cwd(),
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const probed = await mcp.executeApprovedMcpStdioProbe({
      serverName: 'mock-mcp',
      command: process.execPath,
      args: [fixtureScript],
      cwd: process.cwd(),
      approvalToken: preview.challenge.token,
      timeoutMs: 5000,
    });
    expect(probed.ok).toBe(true);
    expect(probed.serverInfo?.name).toBe('termi-mock-mcp');
    expect(probed.tools.map((t) => t.name)).toEqual(['echo_tool', 'status_check']);

    // Replaying same token must fail (single-use)
    const replay = await mcp.executeApprovedMcpStdioProbe({
      serverName: 'mock-mcp',
      command: process.execPath,
      args: [fixtureScript],
      cwd: process.cwd(),
      approvalToken: preview.challenge.token,
    });
    expect(replay.ok).toBe(false);
  });

  it('enforces safeStorage fail-closed policy and HTTPS/loopback rules on opt-in RemoteAiProviderService', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-remote-ai-'));
    const storePath = path.join(tmpDir, 'remote-ai.json');

    // 1. Fail-closed when OS safeStorage is unavailable
    const unavailableSvc = new RemoteAiProviderService(
      {
        isAvailable: () => false,
        encrypt: () => {
          throw new Error('unavailable');
        },
        decrypt: () => {
          throw new Error('unavailable');
        },
        getBackendName: () => 'unavailable',
      },
      storePath
    );
    expect(unavailableSvc.getStatus().enabled).toBe(false);
    const saveFail = unavailableSvc.configure({
      enabled: true,
      endpointUrl: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-secret-1234',
    });
    expect(saveFail.ok).toBe(false);
    expect(fs.existsSync(storePath)).toBe(false);

    // 2. Endpoint validation rejects plain remote HTTP
    expect(validateRemoteAiEndpoint('http://api.example.com/v1').ok).toBe(false);
    expect(validateRemoteAiEndpoint('https://api.example.com/v1').ok).toBe(true);
    expect(validateRemoteAiEndpoint('http://127.0.0.1:11434/v1').ok).toBe(true);

    // 3. Verified encrypted key + local loopback mock server round-trip (zero external calls)
    let seenAuthHeader = '';
    const server = http.createServer((req, res) => {
      seenAuthHeader = String(req.headers.authorization ?? '');
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: 'Lists files in current working directory safely.' } }],
          })
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const mockVault = new RemoteAiProviderService(
        {
          isAvailable: () => true,
          encrypt: (plain) => Buffer.from(`ENC::${plain}`, 'utf8'),
          decrypt: (buf) => buf.toString('utf8').replace(/^ENC::/, ''),
          getBackendName: () => 'Mock DPAPI',
        },
        storePath
      );

      // Disabled by default -> refuses to make network request
      const disabledRes = await mockVault.requestCommandExplanation('git status');
      expect(disabledRes.ok).toBe(false);

      const cfg = mockVault.configure({
        enabled: true,
        endpointUrl: `http://127.0.0.1:${port}/v1/chat/completions`,
        model: 'local-test-model',
        apiKey: 'sk-loopback-only-key',
      });
      expect(cfg.ok).toBe(true);
      expect(cfg.status.hasStoredApiKey).toBe(true);

      // Confirm disk file does not contain plaintext API key
      const rawFile = fs.readFileSync(storePath, 'utf8');
      expect(rawFile).not.toContain('sk-loopback-only-key');

      const explained = await mockVault.requestCommandExplanation('Get-ChildItem');
      expect(explained.ok).toBe(true);
      expect(explained.explanation).toContain('Lists files');
      expect(seenAuthHeader).toBe('Bearer sk-loopback-only-key');
    } finally {
      server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
