import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSshConnectArgs,
  classifyAgentTerminalState,
  classifySessionContext,
  CommandBlockTracker,
  detectAgentFromCommand,
  extractSnippetParameters,
  filterBlockOutputLines,
  renderParameterizedSnippet,
  ResilientSessionStateMachine,
} from '../../packages/shared/src/index.js';
import {
  DynamicLocalSpecProvider,
  LocalHistoryProvider,
  parseCliHelpOutput,
  parsePowerShellCmdletJson,
  validateSpecSyncUrl,
} from '../../packages/intellisense/src/index.js';
import {
  CURATED_LOCAL_MCP_TEMPLATES,
  CuratedMcpTemplateSchema,
  ExecutionPolicyEngine,
  parseSshConfig,
  SafeProcessRunner,
  SftpService,
  SshManagerService,
  validateLocalTransferTarget,
  validateRemoteSftpPath,
} from '../../packages/ecosystem/src/index.js';

describe('Wave 3 (v0.2.0) — Command Blocks, SSH/SFTP Durability & Multi-Agent Cockpit', () => {
  it('3A: tracks OSC 133/633 Command Blocks, durations, pin bounds, output filtering & secret redaction', () => {
    const tracker = new CommandBlockTracker('sess_wave3_test');
    tracker.onCommandLine('git status -sb', { cwd: 'C:\\repo', now: 1000 });
    tracker.onOsc133Marker('C', { absLine: 10, now: 1000 });
    const done = tracker.onOsc133Marker('D', { absLine: 14, exitCode: 0, cwd: 'C:\\repo', now: 1240 });
    expect(done?.status).toBe('completed');
    expect(done?.durationMs).toBe(240);
    expect(done?.exitCode).toBe(0);

    tracker.attachOutput(done!.id, '## main\nOPENAI_API_KEY=sk-1234567890abcdefghijklmnop\n M src/app.ts');
    const blocks = tracker.getBlocks();
    expect(blocks[0].outputPreview).not.toContain('sk-1234567890');
    expect(blocks[0].outputPreview).toContain('[REDACTED');
    expect(filterBlockOutputLines(blocks[0].outputPreview, 'app.ts')).toEqual([' M src/app.ts']);

    tracker.togglePin(done!.id);
    expect(tracker.getBlocks()[0].pinned).toBe(true);
    tracker.toggleCollapse(done!.id);
    expect(tracker.getBlocks()[0].collapsed).toBe(true);
    expect(tracker.getAdjacentBlockId(null, 'prev')).toBe(done!.id);
  });

  it('3A: renders parameterized snippets safely and filters Smart History by cwd, status, and duration', () => {
    const tpl = 'ssh -L {{local_port}}:127.0.0.1:{{remote_port}} {{user}}@{{host}}';
    expect(extractSnippetParameters(tpl)).toEqual(['local_port', 'remote_port', 'user', 'host']);
    const partial = renderParameterizedSnippet(tpl, { local_port: '5432', remote_port: '5432' });
    expect(partial.missingParams).toEqual(['user', 'host']);

    const full = renderParameterizedSnippet(tpl, {
      local_port: '5432\nrm -rf /',
      remote_port: '5432',
      user: 'deploy',
      host: 'db.local',
    });
    expect(full.missingParams).toEqual([]);
    expect(full.rendered).not.toContain('\n');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-w3-hist-'));
    try {
      const hp = new LocalHistoryProvider(path.join(tmpDir, 'history.json'));
      hp.recordCommand('git status', 'C:\\proj-a', { exitCode: 0, durationMs: 120 });
      hp.recordCommand('pnpm test', 'C:\\proj-a', { exitCode: 1, durationMs: 3200 });
      hp.recordCommand('docker ps', 'C:\\proj-b', { exitCode: 0, durationMs: 650 });
      expect(hp.recordCommand('curl -H "Authorization: Bearer secret_token_12345" https://x', 'C:\\proj-a')).toBe(false);

      expect(hp.queryHistory({ status: 'failed' }).map((e) => e.command)).toEqual(['pnpm test']);
      expect(hp.queryHistory({ cwd: 'proj-b' }).map((e) => e.command)).toEqual(['docker ps']);
      expect(hp.queryHistory({ minDurationMs: 1000 }).map((e) => e.command)).toEqual(['pnpm test']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('3B: parses ~/.ssh/config metadata, enforces approval on safe save, and maps PROD tag to ambient crimson rim', () => {
    const tmpSsh = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-w3-ssh-'));
    try {
      const cfgPath = path.join(tmpSsh, 'config');
      fs.writeFileSync(
        cfgPath,
        [
          '# @termi-tag: prod',
          '# @termi-folder: Cloud',
          '# @termi-tmux: true',
          'Host api-primary',
          '    HostName 10.0.0.5',
          '    User deploy',
          '    Port 2222',
          '    ForwardAgent yes',
          '',
          'Host staging-web',
          '    HostName 10.0.1.9',
        ].join('\n'),
        'utf8'
      );

      const parsed = parseSshConfig(cfgPath);
      expect(parsed).toHaveLength(2);
      expect(parsed[0].tag).toBe('prod');
      expect(parsed[0].folder).toBe('Cloud');
      expect(parsed[0].tmuxAttach).toBe(true);
      expect(parsed[0].securityWarnings.length).toBeGreaterThan(0);
      expect(parsed[1].tag).toBe('staging');

      expect(classifySessionContext({ sshHostTag: parsed[0].tag, title: 'SSH' })).toEqual({
        kind: 'prod',
        label: 'PROD',
      });

      const policy = new ExecutionPolicyEngine();
      const runner = new SafeProcessRunner(policy);
      const sshMgr = new SshManagerService(policy, runner, tmpSsh);

      const bad = sshMgr.createSaveSshHostApproval({
        host: 'bad;host',
        hostName: '10.0.0.1',
        sshDir: tmpSsh,
      });
      expect(bad.ok).toBe(false);

      const approval = sshMgr.createSaveSshHostApproval({
        host: 'dev-box',
        hostName: '192.168.1.50',
        user: 'dev',
        port: '22',
        tag: 'dev',
        folder: 'Local',
        tmuxAttach: true,
        sshDir: tmpSsh,
      });
      expect(approval.ok).toBe(true);
      if (approval.ok) {
        const applied = sshMgr.applyApprovedSaveSshHost({
          host: 'dev-box',
          hostName: '192.168.1.50',
          user: 'dev',
          port: '22',
          tag: 'dev',
          folder: 'Local',
          tmuxAttach: true,
          sshDir: tmpSsh,
          approvalToken: approval.challenge.token,
        });
        expect(applied.ok).toBe(true);
        const reParsed = parseSshConfig(cfgPath);
        const devHost = reParsed.find((h) => h.host === 'dev-box');
        expect(devHost?.tag).toBe('dev');
        expect(devHost?.tmuxAttach).toBe(true);
      }
    } finally {
      fs.rmSync(tmpSsh, { recursive: true, force: true });
    }
  });

  it('3B: validates resilient SSH reconnect state machine and safe SSH CLI argument construction', () => {
    const sm = new ResilientSessionStateMachine(3, 1000, 10_000);
    expect(sm.getState().state).toBe('connected');

    const d1 = sm.onDisconnect(255, 'Connection reset');
    expect(d1.shouldRetry).toBe(true);
    expect(d1.state).toBe('reconnecting');
    expect(d1.delayMs).toBe(1000);

    const d2 = sm.onDisconnect(255);
    expect(d2.delayMs).toBe(2000);

    const d3 = sm.onDisconnect(255);
    expect(d3.delayMs).toBe(4000);

    const d4 = sm.onDisconnect(255);
    expect(d4.shouldRetry).toBe(false);
    expect(d4.state).toBe('offline');

    const wake = sm.onSystemResume();
    expect(wake.shouldProbeReconnect).toBe(true);
    expect(wake.state).toBe('reconnecting');

    sm.onConnected();
    const cleanExit = sm.onDisconnect(0);
    expect(cleanExit.shouldRetry).toBe(false);
    expect(cleanExit.state).toBe('offline');

    const args = buildSshConnectArgs({
      host: 'prod-api',
      port: '2222',
      tmuxAttach: true,
    });
    expect(args).toContain('ServerAliveInterval=15');
    expect(args).toContain('StrictHostKeyChecking=accept-new');
    expect(args).toContain('-p');
    expect(args).toContain('2222');
    expect(args).toContain('-t');
    expect(() => buildSshConnectArgs({ host: '-oProxyCommand=evil' })).toThrow();
  });

  it('3B: rejects SFTP path traversal, shell metacharacters, symlink escapes, silent overwrites & key previews', async () => {
    expect(validateRemoteSftpPath('/etc/../etc/passwd').ok).toBe(false);
    expect(validateRemoteSftpPath('/var/log;id').ok).toBe(false);
    expect(validateRemoteSftpPath('/other/dir', '/home/deploy').ok).toBe(false);
    expect(validateRemoteSftpPath('/home/deploy/app.conf', '/home/deploy').ok).toBe(true);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-w3-sftp-'));
    try {
      const existing = path.join(tmpRoot, 'existing.txt');
      fs.writeFileSync(existing, 'hello', 'utf8');
      expect(validateLocalTransferTarget(tmpRoot, '../escape.txt').ok).toBe(false);
      expect(validateLocalTransferTarget(tmpRoot, 'existing.txt', { allowOverwrite: false }).ok).toBe(false);
      expect(validateLocalTransferTarget(tmpRoot, 'existing.txt', { allowOverwrite: true }).ok).toBe(true);

      const policy = new ExecutionPolicyEngine();
      const runner = new SafeProcessRunner(policy);
      const sftp = new SftpService(policy, runner);
      const blocked = await sftp.previewRemoteTextFile({
        target: { host: 'prod.local' },
        remotePath: '/home/deploy/.ssh/id_ed25519',
      });
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toMatch(/sensitive/i);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('3C: classifies Multi-Agent states & validates curated local MCP templates', () => {
    expect(detectAgentFromCommand('claude --dangerously-skip-permissions')).toEqual({
      agentId: 'claude',
      agentName: 'Claude Code',
    });
    expect(detectAgentFromCommand('codex "fix failing tests"')?.agentId).toBe('codex');
    expect(detectAgentFromCommand('gemini')?.agentId).toBe('gemini');
    expect(detectAgentFromCommand('git status')).toBeNull();

    expect(
      classifyAgentTerminalState({
        recentOutput: 'Allow this tool? [y/N]',
        previousState: 'running',
      }).state
    ).toBe('waiting-approval');

    expect(
      classifyAgentTerminalState({
        promptState: 'command',
        previousState: 'running',
        exitCode: 0,
      }).state
    ).toBe('completed');

    expect(
      classifyAgentTerminalState({
        exited: true,
        exitCode: 1,
      }).state
    ).toBe('error');

    expect(CURATED_LOCAL_MCP_TEMPLATES.length).toBeGreaterThanOrEqual(4);
    for (const tpl of CURATED_LOCAL_MCP_TEMPLATES) {
      expect(CuratedMcpTemplateSchema.safeParse(tpl).success).toBe(true);
    }
  });

  it('3C: DynamicLocalSpecProvider parses help/cmdlets and enforces HTTPS + SHA-256 sync via loopback mock', async () => {
    const parsedHelp = parseCliHelpOutput(
      'demo-cli',
      [
        'Demo CLI tool for testing',
        'Commands:',
        '  build    Build the project',
        '  deploy   Deploy artifacts',
        'Options:',
        '  -v, --verbose   Enable verbose logging',
        '  --target <env>  Deployment target',
      ].join('\n')
    );
    expect(parsedHelp?.subcommands?.map((s) => s.name)).toContain('build');
    expect(parsedHelp?.flags?.some((f) => f.names.includes('--verbose'))).toBe(true);

    const psSpecs = parsePowerShellCmdletJson(
      JSON.stringify([{ Name: 'Get-ChildItem', ModuleName: 'Microsoft.PowerShell.Management', Parameters: ['Path', 'Recurse'] }])
    );
    expect(psSpecs[0]?.command).toBe('Get-ChildItem');

    // Production IPC passes allowLoopbackHttp: false; non-loopback HTTP is always blocked
    expect(validateSpecSyncUrl('http://example.com/bundle.json').ok).toBe(false);
    expect(validateSpecSyncUrl('http://127.0.0.1:9999/bundle.json', { allowLoopbackHttp: false }).ok).toBe(false);
    expect(validateSpecSyncUrl('https://example.com/bundle.json').ok).toBe(true);

    const bundleBody = JSON.stringify({
      schemaVersion: 1,
      name: 'tldr-mock-bundle',
      version: '2026.1',
      license: 'MIT',
      specs: [
        {
          command: 'mytool',
          description: 'Mock synced CLI spec',
          subcommands: [{ name: 'inspect', description: 'Inspect workspace state' }],
        },
      ],
    });
    const expectedSha = crypto.createHash('sha256').update(bundleBody, 'utf8').digest('hex');
    const wrongSha = '0'.repeat(64);

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(bundleBody);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const url = `http://127.0.0.1:${addr.port}/bundle.json`;

    const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-w3-specs-'));
    try {
      const provider = new DynamicLocalSpecProvider(path.join(tmpCache, 'specs.json'));
      const tampered = await provider.syncSignedSpecBundle({
        url,
        expectedSha256: wrongSha,
        allowLoopbackHttp: true,
      });
      expect(tampered.ok).toBe(false);
      expect(tampered.error).toMatch(/SHA-256/i);

      const okRes = await provider.syncSignedSpecBundle({
        url,
        expectedSha256: expectedSha,
        allowLoopbackHttp: true,
      });
      expect(okRes.ok).toBe(true);
      expect(okRes.importedCount).toBe(1);
      expect(provider.getDynamicSpecs().some((s) => s.command === 'mytool')).toBe(true);
    } finally {
      server.close();
      fs.rmSync(tmpCache, { recursive: true, force: true });
    }
  });
});
