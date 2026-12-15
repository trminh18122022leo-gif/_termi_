import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CompletionProvider, ShellInputContext, ShellKind } from '../../packages/shared/src/index.js';
import {
  CompletionEngine,
  computeInsertionEdit,
  createDefaultIntelliSenseEngine,
  escapeArgumentForShell,
  fuzzyMatch,
  isSensitiveCommandLine,
  isSensitiveEnvVarName,
  parseShellCommand,
} from '../../packages/intellisense/src/index.js';
import { CommandBufferTracker } from '../../apps/desktop/src/renderer/intellisense/CommandBufferTracker.js';

function makeContext(overrides: Partial<ShellInputContext> = {}): ShellInputContext {
  return {
    sessionId: 'sess_test',
    shellKind: 'pwsh',
    cwd: process.cwd(),
    promptState: 'command',
    commandLine: '',
    cursorIndex: 0,
    isAlternateScreen: false,
    isSecretInput: false,
    capability: {
      protocol: 'hybrid',
      promptDetection: true,
      commandBufferSync: true,
      cursorTracking: true,
      cwdTracking: true,
      exitCodeTracking: true,
      secretInputDetection: true,
    },
    sequenceId: 1,
    timestamp: Date.now(),
    ...overrides,
  };
}

describe('Phase 2 IntelliSense Engine — Parser, Escaping, Providers, Resilience & Security', () => {
  let fixtureDir: string;

  beforeAll(() => {
    fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-is-fixture-'));
    // Create files with spaces and Unicode / Vietnamese names
    fs.mkdirSync(path.join(fixtureDir, 'my folder with spaces'), { recursive: true });
    fs.mkdirSync(path.join(fixtureDir, 'tài liệu tiếng việt'), { recursive: true });
    fs.writeFileSync(path.join(fixtureDir, 'tài liệu tiếng việt', 'báo cáo.md'), '# Báo cáo\n');
    fs.writeFileSync(path.join(fixtureDir, 'README.md'), '# Fixture\n');

    // Create package.json and pyproject.toml fixtures (never executed)
    fs.writeFileSync(
      path.join(fixtureDir, 'package.json'),
      JSON.stringify({
        name: 'fixture-app',
        scripts: {
          'build:demo': 'tsc && vite build',
          'test:demo': 'vitest run',
          'lint:check': 'eslint .',
        },
      })
    );
    fs.writeFileSync(
      path.join(fixtureDir, 'pyproject.toml'),
      '[project.scripts]\ndemo-cli = "demo.main:run"\n'
    );

    // Create minimal .git repository metadata (zero git subprocess needed)
    const gitDir = path.join(fixtureDir, '.git');
    fs.mkdirSync(path.join(gitDir, 'refs', 'heads', 'feature'), { recursive: true });
    fs.mkdirSync(path.join(gitDir, 'refs', 'tags'), { recursive: true });
    fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
    fs.writeFileSync(path.join(gitDir, 'refs', 'heads', 'main'), '0000000000000000000000000000000000000001\n');
    fs.writeFileSync(
      path.join(gitDir, 'refs', 'heads', 'feature', 'intellisense-v2'),
      '0000000000000000000000000000000000000002\n'
    );
    fs.writeFileSync(path.join(gitDir, 'refs', 'tags', 'v0.2.0-beta'), '0000000000000000000000000000000000000003\n');
    fs.writeFileSync(
      path.join(gitDir, 'config'),
      '[remote "origin"]\n\turl = https://example.com/termi.git\n[remote "upstream"]\n\turl = https://example.com/up.git\n'
    );
  });

  afterAll(() => {
    try {
      fs.rmSync(fixtureDir, { recursive: true, force: true });
    } catch {}
  });

  it('parses shell-specific syntax, chained commands, multiline input, and mid-command cursors', () => {
    const mid = parseShellCommand('git ch --dry-run', 6, 'pwsh');
    expect(mid.commandNameLower).toBe('git');
    expect(mid.currentToken).toBe('ch');
    expect(mid.replaceStart).toBe(4);
    expect(mid.replaceEnd).toBe(6);

    const edit = computeInsertionEdit('git ch --dry-run', 6, {
      insertText: 'checkout',
      replaceStart: 4,
      replaceEnd: 6,
      appendSpace: true,
    });
    expect(edit.resultingLine).toBe('git checkout --dry-run');
    expect(edit.writeText).toBe('eckout');

    // Multiline / chained segment isolation
    const chained = parseShellCommand('echo ok &&\ngit st', 17, 'bash');
    expect(chained.commandNameLower).toBe('git');
    expect(chained.currentToken).toBe('st');
    expect(chained.replaceStart).toBe(15);
  });

  it('applies shell-specific escaping for spaces and preserves Unicode/Vietnamese names', () => {
    expect(escapeArgumentForShell('my folder with spaces/', 'pwsh')).toBe("'my folder with spaces/'");
    expect(escapeArgumentForShell('my folder with spaces/', 'bash')).toBe("'my folder with spaces/'");
    expect(escapeArgumentForShell('my folder with spaces\\', 'cmd')).toBe('"my folder with spaces\\"');
    expect(escapeArgumentForShell('tài liệu tiếng việt/', 'pwsh')).toBe("'tài liệu tiếng việt/'");
    expect(escapeArgumentForShell('README.md', 'pwsh')).toBe('README.md');
  });

  it('suggests commands, subcommands, nested subcommands, and flags with fuzzy matching', async () => {
    const { engine } = createDefaultIntelliSenseEngine();

    // Command completion
    const cmdRes = await engine.query({
      requestId: 'r1',
      context: makeContext({ commandLine: 'dock', cursorIndex: 4, cwd: fixtureDir, sequenceId: 1 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(cmdRes.items[0]?.insertText).toBe('docker');
    expect(cmdRes.ghostText).toBe('er');

    // Nested subcommand completion: docker compose u
    const nestedRes = await engine.query({
      requestId: 'r2',
      context: makeContext({ commandLine: 'docker compose u', cursorIndex: 16, cwd: fixtureDir, sequenceId: 2 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(nestedRes.items.some((i) => i.insertText === 'up' && i.kind === 'subcommand')).toBe(true);

    // Flag completion: git status --sh
    const flagRes = await engine.query({
      requestId: 'r3',
      context: makeContext({ commandLine: 'git status --sh', cursorIndex: 15, cwd: fixtureDir, sequenceId: 3 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(flagRes.items[0]?.insertText).toBe('--short');
    expect(flagRes.items[0]?.kind).toBe('flag');

    // PowerShell cmdlet flag completion
    const psFlag = await engine.query({
      requestId: 'r4',
      context: makeContext({ shellKind: 'pwsh', commandLine: 'Get-ChildItem -Rec', cursorIndex: 18, cwd: fixtureDir, sequenceId: 4 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(psFlag.items[0]?.insertText).toBe('-Recurse');
  });

  it('suggests Git branches, tags, remotes, project scripts, and Unicode/spaced paths from local fixtures', async () => {
    const { engine } = createDefaultIntelliSenseEngine();

    // Git branch completion
    const gitBranch = await engine.query({
      requestId: 'g1',
      context: makeContext({ commandLine: 'git checkout feat', cursorIndex: 17, cwd: fixtureDir, sequenceId: 10 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(gitBranch.items.some((i) => i.insertText === 'feature/intellisense-v2' && i.kind === 'git-ref')).toBe(true);

    // Git remote completion
    const gitRemote = await engine.query({
      requestId: 'g2',
      context: makeContext({ commandLine: 'git push up', cursorIndex: 11, cwd: fixtureDir, sequenceId: 11 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(gitRemote.items.some((i) => i.insertText === 'upstream' && i.source === 'git')).toBe(true);

    // Project scripts from package.json & pyproject.toml
    const npmScripts = await engine.query({
      requestId: 'p1',
      context: makeContext({ commandLine: 'pnpm run build', cursorIndex: 14, cwd: fixtureDir, sequenceId: 12 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(npmScripts.items[0]?.insertText).toBe('build:demo');
    expect(npmScripts.items[0]?.kind).toBe('script');

    const uvScripts = await engine.query({
      requestId: 'p2',
      context: makeContext({ commandLine: 'uv run demo', cursorIndex: 11, cwd: fixtureDir, sequenceId: 13 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(uvScripts.items.some((i) => i.insertText === 'demo-cli')).toBe(true);

    // Paths with spaces & Vietnamese names
    const viPath = await engine.query({
      requestId: 'f1',
      context: makeContext({ commandLine: 'cd tài', cursorIndex: 6, cwd: fixtureDir, sequenceId: 14 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(viPath.items.some((i) => i.label.includes('tài liệu tiếng việt') && i.insertText.startsWith("'tài liệu tiếng việt"))).toBe(true);

    const spacePath = await engine.query({
      requestId: 'f2',
      context: makeContext({ commandLine: 'cd my', cursorIndex: 5, cwd: fixtureDir, sequenceId: 15 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(spacePath.items.some((i) => i.insertText.includes("'my folder with spaces"))).toBe(true);
  });

  it('enforces secret protection across command lines, history, and env variable names', async () => {
    expect(isSensitiveCommandLine('curl -H "Authorization: Bearer sk-1234567890abcdef123456"')).toBe(true);
    expect(isSensitiveCommandLine('mysql --password=secret')).toBe(true);
    expect(isSensitiveCommandLine('git status -sb')).toBe(false);

    expect(isSensitiveEnvVarName('OPENAI_API_KEY')).toBe(true);
    expect(isSensitiveEnvVarName('GITHUB_TOKEN')).toBe(true);
    expect(isSensitiveEnvVarName('PATH')).toBe(false);

    const { engine, historyProvider } = createDefaultIntelliSenseEngine();
    expect(historyProvider.recordCommand('export OPENAI_API_KEY=sk-secret12345678901234')).toBe(false);
    expect(historyProvider.recordCommand('git log --oneline -n 5', fixtureDir)).toBe(true);

    // Engine must suppress suggestions when command line has secret pattern
    const secRes = await engine.query({
      requestId: 's1',
      context: makeContext({ commandLine: 'curl --token=abc123', cursorIndex: 19, cwd: fixtureDir, sequenceId: 20 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(secRes.items).toEqual([]);
    expect(secRes.suppressedReason).toBe('secret-input');

    // Env provider suggests safe names per shell and omits secret names
    process.env.TERMI_TEST_PUBLIC_VAR = 'hello';
    process.env.TERMI_TEST_SECRET_TOKEN = 'never-leak';
    try {
      for (const [shell, prefix] of [
        ['pwsh', '$env:TERMI_TEST_'],
        ['bash', '$TERMI_TEST_'],
        ['cmd', '%TERMI_TEST_'],
      ] as Array<[ShellKind, string]>) {
        const res = await engine.query({
          requestId: `env-${shell}`,
          context: makeContext({ shellKind: shell, commandLine: `echo ${prefix}`, cursorIndex: 5 + prefix.length, sequenceId: 30 }),
          mode: 'basic',
          includeContextual: false,
          includeHistory: false,
          triggerKind: 'character',
        });
        expect(res.items.some((i) => i.insertText.includes('TERMI_TEST_PUBLIC_VAR'))).toBe(true);
        expect(res.items.some((i) => i.insertText.includes('SECRET_TOKEN'))).toBe(false);
      }
    } finally {
      delete process.env.TERMI_TEST_PUBLIC_VAR;
      delete process.env.TERMI_TEST_SECRET_TOKEN;
    }
  });

  it('isolates slow/failing/invalid providers, cancels superseded queries, and respects OFF/BASIC/SMART modes', async () => {
    const engine = new CompletionEngine();

    const failingProvider: CompletionProvider = {
      id: 'bad.throws',
      name: 'Throws',
      source: 'spec',
      supportedShells: '*',
      modes: ['smart'],
      priority: 100,
      async provideCompletions() {
        throw new Error('Provider crash');
      },
    };

    const invalidOutputProvider: CompletionProvider = {
      id: 'bad.invalid',
      name: 'Invalid',
      source: 'spec',
      supportedShells: '*',
      modes: ['smart'],
      priority: 99,
      async provideCompletions() {
        return [{ broken: true } as never, null as never];
      },
    };

    const slowProvider: CompletionProvider = {
      id: 'bad.slow',
      name: 'Slow',
      source: 'spec',
      supportedShells: '*',
      modes: ['smart'],
      priority: 98,
      timeoutMs: 40,
      async provideCompletions(_req, signal) {
        return new Promise((resolve) => {
          const t = setTimeout(() => resolve([]), 500);
          signal.addEventListener('abort', () => {
            clearTimeout(t);
            resolve([]);
          });
        });
      },
    };

    const goodProvider: CompletionProvider = {
      id: 'good.fast',
      name: 'Fast',
      source: 'spec',
      supportedShells: '*',
      modes: ['basic', 'smart'],
      priority: 90,
      async provideCompletions(req) {
        return [
          {
            id: 'ok:1',
            label: 'status',
            insertText: 'status',
            kind: 'subcommand',
            source: 'spec',
            providerId: 'good.fast',
            score: 90,
            replaceStart: 4,
            replaceEnd: (req.context.commandLine ?? '').length,
          },
        ];
      },
    };

    engine.registerProvider(failingProvider);
    engine.registerProvider(invalidOutputProvider);
    engine.registerProvider(slowProvider);
    engine.registerProvider(goodProvider);

    const res = await engine.query({
      requestId: 'resilience-1',
      context: makeContext({ commandLine: 'git st', cursorIndex: 6, sequenceId: 1 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0].insertText).toBe('status');
    expect(res.isIncomplete).toBe(true);
    expect(engine.getMetrics().providerErrors).toBeGreaterThanOrEqual(1);
    expect(engine.getMetrics().providerTimeouts).toBeGreaterThanOrEqual(1);

    // OFF mode always returns empty
    const offRes = await engine.query({
      requestId: 'off-1',
      context: makeContext({ commandLine: 'git st', cursorIndex: 6, sequenceId: 2 }),
      mode: 'off',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(offRes.items).toEqual([]);
    expect(offRes.suppressedReason).toBe('user-disabled');

    // Stale sequenceId rejected
    const staleRes = await engine.query({
      requestId: 'stale-1',
      context: makeContext({ commandLine: 'git st', cursorIndex: 6, sequenceId: 1 }),
      mode: 'smart',
      includeContextual: true,
      includeHistory: true,
      triggerKind: 'character',
    });
    expect(staleRes.items).toEqual([]);
  });

  it('tracks input ownership accurately and drops to uncertain on Enter, Up/Down, Tab, or non-prompt execution', () => {
    const tracker = new CommandBufferTracker();
    tracker.onPromptReady('s1');

    expect(tracker.applyUserInput('s1', 'git ', true).state.line).toBe('git ');
    expect(tracker.applyUserInput('s1', 'ch', true).state.line).toBe('git ch');
    expect(tracker.getState('s1').confidence).toBe('authoritative');

    // Accepting suggestion inserts without executing and updates tracked buffer
    const applied = tracker.applyAcceptedSuggestion('s1', {
      id: 'sub:git:checkout',
      label: 'checkout',
      insertText: 'checkout',
      kind: 'subcommand',
      source: 'spec',
      providerId: 'termi.specs',
      score: 100,
      replaceStart: 4,
      replaceEnd: 6,
      appendSpace: true,
    });
    expect(applied?.ptyPayload).toBe('eckout ');
    expect(applied?.ptyPayload).not.toContain('\r');
    expect(applied?.nextState.line).toBe('git checkout ');

    // Up arrow drops to uncertain so shell history recall is never corrupted
    expect(tracker.applyUserInput('s1', '\x1b[A', true).state.confidence).toBe('uncertain');

    // Next OSC 133;B restores authoritative state
    expect(tracker.onPromptReady('s1').confidence).toBe('authoritative');

    // Enter transitions to uncertain/executing immediately
    expect(tracker.applyUserInput('s1', '\r', true).state.confidence).toBe('uncertain');
  });

  it('scores fuzzy matches with exact match indices', () => {
    const m = fuzzyMatch('gco', 'git-checkout');
    expect(m).not.toBeNull();
    expect(m!.indices).toEqual([0, 4, 9]);
    expect(fuzzyMatch('xyz', 'status')).toBeNull();
  });
});
