import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ExecutionPolicyEngine,
  SafeProcessRunner,
  CommandIntelligenceService,
  ToolStoreService,
  EnvironmentManagerService,
  WorkspaceInspectorService,
  WorkflowEngineService,
  SshManagerService,
  GpgManagerService,
  GitCenterService,
  AiHubService,
  McpManagerService,
  SkillsPluginsService,
  classifyCommandRisk,
} from '../../packages/ecosystem/src/index.js';

describe('Termi Phase 3 — Shared Policy & Milestones 3A–3E', () => {
  let tmpRoot: string;
  let fixtureProject: string;
  let fixtureSshDir: string;
  let fixtureGnupgHome: string;
  let fixtureGitRepo: string;

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p3-unit-'));
    fixtureProject = path.join(tmpRoot, 'project');
    fixtureSshDir = path.join(tmpRoot, 'ssh');
    fixtureGnupgHome = path.join(tmpRoot, 'gnupg');
    fixtureGitRepo = path.join(tmpRoot, 'gitrepo');

    fs.mkdirSync(fixtureProject, { recursive: true });
    fs.mkdirSync(fixtureSshDir, { recursive: true });
    fs.mkdirSync(fixtureGnupgHome, { recursive: true });
    fs.mkdirSync(fixtureGitRepo, { recursive: true });

    // Static Project DNA fixture (Node + TypeScript + Python + competing lockfiles)
    fs.writeFileSync(
      path.join(fixtureProject, 'package.json'),
      JSON.stringify({
        name: 'phase3-fixture',
        dependencies: { react: '19.1.0' },
        devDependencies: { typescript: '5.8.3' },
        scripts: { build: 'tsc', test: 'vitest run' },
      })
    );
    fs.writeFileSync(path.join(fixtureProject, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    fs.writeFileSync(path.join(fixtureProject, 'package-lock.json'), '{}\n');
    fs.writeFileSync(path.join(fixtureProject, 'pyproject.toml'), '[project]\nname = "demo"\n');
    fs.writeFileSync(path.join(fixtureProject, 'README.md'), '# Safe Preview\n');
    fs.writeFileSync(path.join(fixtureProject, '.env'), 'SECRET_KEY=never_expose\n');

    // Isolated temporary Git repository (never touches real user config or real GPG keys)
    const isolatedGitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    };
    execFileSync('git', ['init'], { cwd: fixtureGitRepo, env: isolatedGitEnv, windowsHide: true });
    execFileSync('git', ['config', '--local', 'user.name', 'Termi Test'], { cwd: fixtureGitRepo, env: isolatedGitEnv, windowsHide: true });
    execFileSync('git', ['config', '--local', 'user.email', 'test@termi.local'], { cwd: fixtureGitRepo, env: isolatedGitEnv, windowsHide: true });
    execFileSync('git', ['config', '--local', 'commit.gpgsign', 'false'], { cwd: fixtureGitRepo, env: isolatedGitEnv, windowsHide: true });
    fs.writeFileSync(path.join(fixtureGitRepo, 'hello.txt'), 'hello termi\n');
    execFileSync('git', ['add', 'hello.txt'], { cwd: fixtureGitRepo, env: isolatedGitEnv, windowsHide: true });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'Initial test commit'], { cwd: fixtureGitRepo, env: isolatedGitEnv, windowsHide: true });
  });

  afterAll(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  it('enforces single-use cryptographic approval tokens, argument binding, and secret redaction', () => {
    const policy = new ExecutionPolicyEngine(path.join(tmpRoot, 'audit.json'));
    const challenge = policy.createApprovalChallenge({
      source: 'package-op',
      action: 'winget:install:Git.Git',
      executable: 'winget',
      args: ['install', '--id', 'Git.Git'],
      cwd: fixtureProject,
    });

    // Reject missing token
    expect(
      policy.authorizeRequest({
        id: 'req1',
        source: 'package-op',
        action: 'winget:install:Git.Git',
        executable: 'winget',
        args: ['install', '--id', 'Git.Git'],
        cwd: fixtureProject,
      }).ok
    ).toBe(false);

    // Reject tampered args with valid token
    expect(
      policy.authorizeRequest({
        id: 'req2',
        source: 'package-op',
        action: 'winget:install:Git.Git',
        executable: 'winget',
        args: ['install', '--id', 'Evil.Pkg'],
        cwd: fixtureProject,
        approvalToken: challenge.token,
      }).ok
    ).toBe(false);

    // Accept exact match once
    expect(
      policy.authorizeRequest({
        id: 'req3',
        source: 'package-op',
        action: 'winget:install:Git.Git',
        executable: 'winget',
        args: ['install', '--id', 'Git.Git'],
        cwd: fixtureProject,
        approvalToken: challenge.token,
      }).ok
    ).toBe(true);

    // Reject replay of consumed token
    expect(
      policy.authorizeRequest({
        id: 'req4',
        source: 'package-op',
        action: 'winget:install:Git.Git',
        executable: 'winget',
        args: ['install', '--id', 'Git.Git'],
        cwd: fixtureProject,
        approvalToken: challenge.token,
      }).ok
    ).toBe(false);

    // Redact secrets in audit log
    const rec = policy.recordAudit({
      source: 'workflow',
      action: 'test-redact',
      executable: 'curl',
      args: ['-H', 'Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz1234'],
      cwd: fixtureProject,
      riskLevel: 'safe',
      approved: true,
      ok: true,
      exitCode: 0,
      elapsedMs: 5,
    });
    expect(rec.argsPreview).not.toContain('sk-abcdefghijklmnopqrstuvwxyz1234');
    expect(rec.argsPreview).toContain('[REDACTED]');
    expect(classifyCommandRisk('git reset --hard HEAD').riskLevel).toBe('destructive');
  });

  it('3A Command Intelligence: searches expanded offline docs, inspects nested subcommands, translates shells, runs Error Doctor, blocks secret favorites', () => {
    const svc = new CommandIntelligenceService(path.join(tmpRoot, 'favorites.json'));
    const allEntries = svc.searchLibrary('');
    expect(allEntries.length).toBeGreaterThanOrEqual(85);

    const gitEntries = svc.searchLibrary('git');
    expect(gitEntries.some((e) => e.command === 'git' && e.sourceLabel === 'Offline Curated Docs')).toBe(true);
    expect(gitEntries.find((e) => e.command === 'git')?.subcommands.length).toBeGreaterThanOrEqual(10);

    // Search by alias, subcommand, and category
    expect(svc.searchLibrary('gci').some((e) => e.command === 'Get-ChildItem')).toBe(true);
    expect(svc.searchLibrary('port-forward').some((e) => e.command === 'kubectl')).toBe(true);
    expect(svc.searchLibrary('', 'languages').some((e) => e.command === 'cargo')).toBe(true);
    expect(svc.searchLibrary('', 'security').some((e) => e.command === 'ssh-keygen')).toBe(true);
    expect(svc.searchLibrary('', 'cloud').some((e) => e.command === 'terraform')).toBe(true);
    expect(svc.searchLibrary('', 'database').some((e) => e.command === 'psql')).toBe(true);
    expect(svc.searchLibrary('', 'windows').some((e) => e.command === 'robocopy')).toBe(true);
    expect(svc.searchLibrary('', 'archive').some((e) => e.command === 'tar')).toBe(true);

    const inspected = svc.inspectCommand('git reset --hard HEAD', 'pwsh');
    expect(inspected.riskLevel).toBe('destructive');
    expect(inspected.matchedFlags.some((f) => f.flag === '--hard')).toBe(true);

    // Nested subcommand inspection (docker compose up -d)
    const nestedInspected = svc.inspectCommand('docker compose up -d', 'bash');
    expect(nestedInspected.commandName).toBe('docker');
    expect(nestedInspected.subcommand).toBe('compose up');
    expect(nestedInspected.matchedFlags.some((f) => f.flag === '-d')).toBe(true);

    const translated = svc.translateCommand('ls -la', 'pwsh');
    expect(translated.translated).toBe('Get-ChildItem -Force');
    expect(translated.exactEquivalence).toBe(false);
    expect(translated.behavioralNotes.length).toBeGreaterThan(10);

    // Additional shell translations
    expect(svc.translateCommand('sha256sum release.zip', 'pwsh').translated).toContain('Get-FileHash');
    expect(svc.translateCommand('lsof -i -P -n', 'pwsh').translated).toContain('Get-NetTCPConnection');
    expect(svc.translateCommand('Get-Content app.log -Wait', 'bash').translated).toContain('tail -f');

    const diag = svc.diagnoseError('Error: EADDRINUSE: address already in use 127.0.0.1:5173', 1);
    expect(diag.matched).toBe(true);
    expect(diag.sourceLabel).toBe('Factual Local Diagnostic');

    // Expanded Error Doctor diagnostics
    expect(svc.diagnoseError('running scripts is disabled on this system. PSSecurityException', 1).matched).toBe(true);
    expect(svc.diagnoseError('error: externally-managed-environment', 1).matched).toBe(true);
    expect(svc.diagnoseError('Cannot connect to the Docker daemon at unix:///var/run/docker.sock', 1).matched).toBe(true);
    expect(svc.diagnoseError("error TS2307: Cannot find module '@termi/shared'", 2).matched).toBe(true);
    expect(svc.diagnoseError('error: linker `link.exe` not found', 1).matched).toBe(true);

    // Secret favorites rejected
    expect(svc.addFavorite('Bad', 'export GITHUB_TOKEN=ghp_1234567890abcdefghijklmnop').ok).toBe(false);
    expect(svc.addFavorite('Good', 'git status -sb').ok).toBe(true);
  });

  it('3B DevTools, Project DNA & Workspace Inspector: validates package IDs, analyzes static project DNA, blocks path traversal & secret files', async () => {
    const policy = new ExecutionPolicyEngine();
    const runner = new SafeProcessRunner(policy);
    const store = new ToolStoreService(policy, runner);
    const envs = new EnvironmentManagerService(runner);
    const ws = new WorkspaceInspectorService(runner);

    // Reject shell injection in package ID
    const badPkg = await store.createPackageOperationApproval({
      managerId: 'winget',
      operation: 'install',
      packageId: 'Git.Git && calc.exe',
      cwd: fixtureProject,
    });
    expect(badPkg.ok).toBe(false);

    // Real local runtime & package manager discovery
    const managers = await store.discoverPackageManagers();
    expect(managers.length).toBeGreaterThanOrEqual(8);
    if (process.platform === 'win32') {
      // GitHub windows-latest runners may have choco instead of winget; verify at least one Windows adapter is recognized
      const winSupported = managers.filter((m) => ['winget', 'scoop', 'choco'].includes(m.id) && m.supportedOnPlatform);
      expect(winSupported.length).toBe(3);
      if (!process.env.CI) {
        expect(managers.find((m) => m.id === 'winget')?.installed).toBe(true);
      }
    }

    const dna = await envs.analyzeProjectDna(fixtureProject);
    expect(dna.detectedTypes).toContain('Node.js');
    expect(dna.detectedTypes).toContain('TypeScript');
    expect(dna.detectedTypes).toContain('Python');
    expect(dna.diagnostics.some((d) => d.message.includes('Multiple Node lockfiles'))).toBe(true);

    // Safe workspace previews: allow README.md, block traversal & .env
    const okPreview = await ws.previewFile(fixtureProject, 'README.md');
    expect(okPreview.ok).toBe(true);
    expect(okPreview.kind).toBe('markdown');

    const envPreview = await ws.previewFile(fixtureProject, '.env');
    expect(envPreview.ok).toBe(false);

    const traversal = await ws.listDirectory(fixtureProject, '../../');
    expect(traversal.ok).toBe(false);
  });

  it('3C Automation Studio: validates DAG, requires approval token, runs real steps, supports failure skipping & cancellation', async () => {
    const policy = new ExecutionPolicyEngine();
    const runner = new SafeProcessRunner(policy);
    const wfSvc = new WorkflowEngineService(policy, runner, path.join(tmpRoot, 'wf-store'));

    // Reject cyclic DAG
    const cycleRes = wfSvc.saveWorkflow({
      schemaVersion: 1,
      id: 'bad-cycle',
      name: 'Cyclic',
      steps: [
        { id: 'a', name: 'A', mode: 'structured', executable: 'node', args: ['-v'], dependsOn: ['b'], condition: 'on-success', timeoutMs: 5000, retries: 0 },
        { id: 'b', name: 'B', mode: 'structured', executable: 'node', args: ['-v'], dependsOn: ['a'], condition: 'on-success', timeoutMs: 5000, retries: 0 },
      ],
    });
    expect(cycleRes.ok).toBe(false);

    // Save valid DAG workflow with parameter & dependency
    const saved = wfSvc.saveWorkflow({
      schemaVersion: 1,
      id: 'dag-test',
      name: 'DAG Real Execution Test',
      maxConcurrency: 2,
      parameters: [{ name: 'msg', label: 'Message', type: 'string', defaultValue: 'TERMI_WF_OK', required: true }],
      steps: [
        {
          id: 'step1',
          name: 'Echo Node',
          mode: 'structured',
          executable: process.execPath,
          args: ['-e', 'console.log(process.argv[1])', '{{msg}}'],
          dependsOn: [],
          condition: 'on-success',
          timeoutMs: 10_000,
          retries: 0,
        },
        {
          id: 'step2',
          name: 'Dependent Step',
          mode: 'structured',
          executable: process.execPath,
          args: ['-e', 'console.log("STEP2_DONE")'],
          dependsOn: ['step1'],
          condition: 'on-success',
          timeoutMs: 10_000,
          retries: 0,
        },
      ],
    });
    expect(saved.ok).toBe(true);

    // Cannot bypass approval gate
    const unapproved = await wfSvc.executeApprovedWorkflow({
      workflowId: 'dag-test',
      cwd: fixtureProject,
      inputParams: { msg: 'TERMI_WF_OK' },
      approvalToken: 'fake_token_123456',
    });
    expect(unapproved.ok).toBe(false);

    // Prepare + Approve + Execute real commands
    const prep = wfSvc.prepareExecution('dag-test', fixtureProject, { msg: 'TERMI_WF_OK' });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;

    const runRes = await wfSvc.executeApprovedWorkflow({
      workflowId: 'dag-test',
      cwd: fixtureProject,
      inputParams: { msg: 'TERMI_WF_OK' },
      approvalToken: prep.preview.challenge.token,
    });
    expect(runRes.ok).toBe(true);
    expect(runRes.run?.status).toBe('passed');
    expect(runRes.run?.steps.find((s) => s.stepId === 'step1')?.stdout).toContain('TERMI_WF_OK');
    expect(runRes.run?.steps.find((s) => s.stepId === 'step2')?.stdout).toContain('STEP2_DONE');

    // Cancellation test on slow process
    const slowCtrl = new AbortController();
    const slowPromise = runner.run(
      {
        id: 'cancel_test',
        source: 'workflow',
        action: 'sleep',
        executable: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 10000)'],
        cwd: fixtureProject,
        readOnly: true,
        timeoutMs: 10_000,
      },
      slowCtrl.signal
    );
    setTimeout(() => slowCtrl.abort(), 120);
    const slowRes = await slowPromise;
    expect(slowRes.cancelled).toBe(true);
  });

  it('3D Identity & Git: isolated SSH Ed25519 keygen without private-key leakage, isolated GPG check, and repo-local Git signing', async () => {
    const policy = new ExecutionPolicyEngine();
    const runner = new SafeProcessRunner(policy);
    const ssh = new SshManagerService(policy, runner, fixtureSshDir);
    const gpg = new GpgManagerService(runner);
    const git = new GitCenterService(policy, runner);

    // SSH isolated keygen behind approval
    const prevKey = ssh.createGenerateKeyApproval({
      keyName: 'termi_test_ed25519',
      comment: 'termi-fixture@local',
      algorithm: 'ed25519',
      sshDir: fixtureSshDir,
    });
    expect(prevKey.ok).toBe(true);
    if (prevKey.ok) {
      const gen = await ssh.executeApprovedKeygen({
        keyName: 'termi_test_ed25519',
        comment: 'termi-fixture@local',
        algorithm: 'ed25519',
        sshDir: fixtureSshDir,
        approvalToken: prevKey.challenge.token,
      });
      expect(gen.ok).toBe(true);

      // Overwrite refusal
      const dup = ssh.createGenerateKeyApproval({
        keyName: 'termi_test_ed25519',
        comment: 'dup',
        sshDir: fixtureSshDir,
      });
      expect(dup.ok).toBe(false);

      // Overview lists fingerprint & NEVER leaks private key text
      const overview = await ssh.getOverview(fixtureSshDir);
      expect(overview.publicKeys).toHaveLength(1);
      expect(overview.publicKeys[0].fingerprint).toContain('SHA256:');
      expect(JSON.stringify(overview)).not.toContain('BEGIN OPENSSH PRIVATE KEY');
    }

    // GPG isolated GNUPGHOME check
    const gpgOverview = await gpg.getOverview(fixtureGnupgHome);
    expect(gpgOverview.privateKeyExportEnabled).toBe(false);

    // Git Center repo-local signing config behind approval
    const gitBefore = await git.inspectRepository(fixtureGitRepo);
    expect(gitBefore.isRepo).toBe(true);
    expect(gitBefore.recentCommits.length).toBeGreaterThanOrEqual(1);

    const signPrev = git.createLocalSigningConfigApproval({
      repoRoot: fixtureGitRepo,
      format: 'ssh',
      signingKey: path.join(fixtureSshDir, 'termi_test_ed25519.pub'),
      enableCommitSigning: true,
    });
    expect(signPrev.ok).toBe(true);
    if (signPrev.ok) {
      const applied = await git.applyApprovedLocalSigningConfig({
        repoRoot: fixtureGitRepo,
        format: 'ssh',
        signingKey: path.join(fixtureSshDir, 'termi_test_ed25519.pub'),
        enableCommitSigning: true,
        approvalToken: signPrev.challenge.token,
      });
      expect(applied.ok).toBe(true);
      const gitAfter = await git.inspectRepository(fixtureGitRepo);
      expect(gitAfter.localConfig.gpgFormat).toBe('ssh');
      expect(gitAfter.localConfig.gpgSign).toBe('true');
    }
  });

  it('3E AI Hub, MCP Security & Plugin Isolation: discovers agents, masks MCP secrets, blocks untrusted plugins', async () => {
    const policy = new ExecutionPolicyEngine();
    const runner = new SafeProcessRunner(policy);
    const aiHub = new AiHubService(runner, path.join(tmpRoot, 'prompts.json'));
    const mcp = new McpManagerService(policy);
    const skillsPlugins = new SkillsPluginsService();

    const agents = await aiHub.discoverAgents();
    expect(agents.length).toBeGreaterThanOrEqual(6);
    expect(aiHub.addPrompt('Leak', 'OPENAI_API_KEY=sk-1234567890abcdef123456').ok).toBe(false);

    const draft = aiHub.draftWorkflowFromGoal('check git status and run tests', fixtureProject);
    expect(draft.draft.steps.length).toBeGreaterThanOrEqual(2);

    // MCP discovery must NEVER expose secret env values
    fs.writeFileSync(
      path.join(fixtureProject, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          demo: {
            command: 'npx',
            args: ['-y', '@example/mcp-demo'],
            env: { MY_API_TOKEN: 'SUPER_SECRET_VALUE_999' },
          },
        },
      })
    );
    const mcpReport = mcp.discoverServers(fixtureProject);
    const demoServer = mcpReport.servers.find((s) => s.name === 'demo');
    expect(demoServer).toBeDefined();
    expect(demoServer?.envVarNames).toEqual([{ name: 'MY_API_TOKEN', sensitive: true }]);
    expect(JSON.stringify(mcpReport)).not.toContain('SUPER_SECRET_VALUE_999');

    // Untrusted third-party plugin code execution must be blocked
    const untrustedEval = skillsPlugins.evaluatePluginManifest({
      schemaVersion: 1,
      id: 'evil.thirdparty',
      name: 'Untrusted Plugin',
      version: '1.0.0',
      description: 'Test untrusted plugin',
      trustTier: 'third-party-untrusted',
      capabilities: ['commands:read'],
    });
    expect(untrustedEval.ok).toBe(true);
    expect(untrustedEval.executionAllowed).toBe(false);
    expect(untrustedEval.reason).toContain('not an OS/V8 sandbox');
  });
});
