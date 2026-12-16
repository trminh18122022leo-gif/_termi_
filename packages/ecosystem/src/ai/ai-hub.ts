import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isSensitiveCommandLine } from '@termi/intellisense';
import type { SafeProcessRunner } from '../execution/safe-runner.js';
import type { WorkflowDefinition } from '../workflows/workflow-engine.js';

export type LocalAgentId = 'claude' | 'codex' | 'gemini' | 'opencode' | 'autotask' | 'ollama';

export interface LocalAgentStatus {
  id: LocalAgentId;
  name: string;
  vendor: string;
  integrationMode: 'cli-launch' | 'local-runtime';
  installed: boolean;
  executable: string | null;
  launchCommand: string;
  version: string | null;
  note: string;
}

export interface PromptTemplate {
  id: string;
  title: string;
  category: 'debugging' | 'review' | 'git' | 'architecture' | 'custom';
  prompt: string;
  builtIn: boolean;
}

export interface AiHubSettings {
  remoteAiEnabled: false | true;
  localProviderEndpoint: string;
  aiCompletionOptIn: boolean;
  privacyStatement: string;
}

const BUILTIN_PROMPTS: readonly PromptTemplate[] = [
  {
    id: 'pr-review',
    title: 'Review Uncommitted Changes',
    category: 'review',
    prompt: 'Review my current git diff for bugs, security issues, and edge cases. Do not modify files without asking.',
    builtIn: true,
  },
  {
    id: 'debug-failure',
    title: 'Root-Cause Test Failure',
    category: 'debugging',
    prompt: 'Analyze the failing test output I share next, identify the root cause, and propose a minimal verified fix.',
    builtIn: true,
  },
  {
    id: 'explain-arch',
    title: 'Map Module Architecture',
    category: 'architecture',
    prompt: 'Inspect the repository structure and explain the main runtime boundaries, IPC contracts, and test entrypoints.',
    builtIn: true,
  },
  {
    id: 'commit-summary',
    title: 'Draft Conventional Commit Message',
    category: 'git',
    prompt: 'Inspect staged changes (`git diff --staged`) and draft a concise conventional commit message without running git commit.',
    builtIn: true,
  },
];

function findOnPath(bins: string[]): string | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const b of bins) {
      const full = path.join(dir, b);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch {
        try {
          const ls = fs.lstatSync(full);
          if (ls.isFile() || ls.isSymbolicLink() || !ls.isDirectory()) return full;
        } catch {}
      }
    }
  }
  return null;
}

/**
 * Local-first AI Agent Hub.
 * - Discovers real installed local CLI agents honestly (CLI launching only where no programmatic API exists).
 * - Never auto-sends terminal history, files, environment variables, or credentials.
 * - Never fabricates token usage or quota metrics; never runs artificial API probes.
 * - All drafted commands & workflows remain unexecuted drafts until explicitly approved.
 */
export class AiHubService {
  private customPrompts: PromptTemplate[] = [];
  private readonly promptsPath: string | null;
  private cachedAgents: LocalAgentStatus[] | null = null;
  private cacheExpiresAt = 0;

  constructor(
    private readonly runner: SafeProcessRunner,
    promptsPath?: string
  ) {
    this.promptsPath = promptsPath ?? null;
    if (this.promptsPath && fs.existsSync(this.promptsPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.promptsPath, 'utf8'));
        if (Array.isArray(raw)) {
          this.customPrompts = raw.filter(
            (p) => p && typeof p.prompt === 'string' && !isSensitiveCommandLine(p.prompt)
          );
        }
      } catch {}
    }
  }

  private savePrompts(): void {
    if (!this.promptsPath) return;
    try {
      fs.mkdirSync(path.dirname(this.promptsPath), { recursive: true });
      const tmp = `${this.promptsPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.customPrompts, null, 2), 'utf8');
      fs.renameSync(tmp, this.promptsPath);
    } catch {}
  }

  public async discoverAgents(forceRefresh = false): Promise<LocalAgentStatus[]> {
    if (!forceRefresh && this.cachedAgents && Date.now() < this.cacheExpiresAt) {
      return this.cachedAgents;
    }

    const defs: Array<{
      id: LocalAgentId;
      name: string;
      vendor: string;
      integrationMode: LocalAgentStatus['integrationMode'];
      bins: string[];
      launchCommand: string;
      versionArgs: string[];
    }> = [
      { id: 'claude', name: 'Claude Code', vendor: 'Anthropic', integrationMode: 'cli-launch', bins: ['claude.cmd', 'claude.exe', 'claude'], launchCommand: 'claude', versionArgs: ['--version'] },
      { id: 'codex', name: 'Codex CLI', vendor: 'OpenAI', integrationMode: 'cli-launch', bins: ['codex.cmd', 'codex.exe', 'codex'], launchCommand: 'codex', versionArgs: ['--version'] },
      { id: 'gemini', name: 'Gemini CLI', vendor: 'Google', integrationMode: 'cli-launch', bins: ['gemini.cmd', 'gemini.exe', 'gemini'], launchCommand: 'gemini', versionArgs: ['--version'] },
      { id: 'opencode', name: 'OpenCode', vendor: 'OpenCode', integrationMode: 'cli-launch', bins: ['opencode.cmd', 'opencode.exe', 'opencode'], launchCommand: 'opencode', versionArgs: ['--version'] },
      { id: 'autotask', name: 'AutoTask', vendor: 'Local CLI Tool', integrationMode: 'cli-launch', bins: ['autotask.cmd', 'autotask.exe', 'autotask'], launchCommand: 'autotask', versionArgs: ['--version'] },
      { id: 'ollama', name: 'Ollama', vendor: 'Local LLM Runtime', integrationMode: 'local-runtime', bins: ['ollama.exe', 'ollama'], launchCommand: 'ollama list', versionArgs: ['--version'] },
    ];

    const results = await Promise.all(
      defs.map(async (def): Promise<LocalAgentStatus> => {
        const exe = findOnPath(def.bins);
        if (!exe) {
          return {
            id: def.id,
            name: def.name,
            vendor: def.vendor,
            integrationMode: def.integrationMode,
            installed: false,
            executable: null,
            launchCommand: def.launchCommand,
            version: null,
            note: 'Not installed on PATH. Termi never installs third-party AI tools silently.',
          };
        }

        let version: string | null = null;
        // On Windows .cmd shims need cmd.exe /c or direct exe; skip heavy spawn for .cmd if needed
        if (!exe.endsWith('.cmd') && !exe.endsWith('.ps1')) {
          const res = await this.runner.run({
            id: `ai_ver_${def.id}`,
            source: 'app-generated',
            action: `probe-${def.id}`,
            executable: exe,
            args: def.versionArgs,
            cwd: process.cwd(),
            timeoutMs: 3000,
            readOnly: true,
          });
          if (res.ok) {
            version = res.stdout.trim().split(/\r?\n/)[0]?.slice(0, 64) ?? null;
          }
        } else {
          version = 'Installed (CLI shim)';
        }

        return {
          id: def.id,
          name: def.name,
          vendor: def.vendor,
          integrationMode: def.integrationMode,
          installed: true,
          executable: exe,
          launchCommand: def.launchCommand,
          version,
          note:
            def.integrationMode === 'cli-launch'
              ? 'Launches in an interactive Termi PTY tab with your selected working directory.'
              : 'Local model runtime detected. Zero data leaves this machine.',
        };
      })
    );

    this.cachedAgents = results;
    this.cacheExpiresAt = Date.now() + 60_000;
    return results;
  }

  public listPrompts(): PromptTemplate[] {
    return [...BUILTIN_PROMPTS, ...this.customPrompts];
  }

  public addPrompt(title: string, prompt: string, category: PromptTemplate['category'] = 'custom'): {
    ok: boolean;
    template?: PromptTemplate;
    error?: string;
  } {
    const clean = prompt.trim();
    if (!clean) return { ok: false, error: 'Prompt cannot be empty.' };
    if (isSensitiveCommandLine(clean)) {
      return { ok: false, error: 'Prompt appears to include secret/credential material; refused to persist.' };
    }
    const tpl: PromptTemplate = {
      id: `prm_${crypto.randomBytes(4).toString('hex')}`,
      title: title.trim() || clean.slice(0, 40),
      category,
      prompt: clean,
      builtIn: false,
    };
    this.customPrompts.unshift(tpl);
    this.savePrompts();
    return { ok: true, template: tpl };
  }

  public removePrompt(id: string): boolean {
    const before = this.customPrompts.length;
    this.customPrompts = this.customPrompts.filter((p) => p.id !== id);
    if (this.customPrompts.length !== before) {
      this.savePrompts();
      return true;
    }
    return false;
  }

  /**
   * Generates a deterministic offline workflow DRAFT from a goal description.
   * Always marked as an unexecuted draft requiring explicit user review & approval.
   */
  public draftWorkflowFromGoal(goal: string, cwd: string): {
    sourceLabel: 'Offline Deterministic Draft (Zero Remote AI)';
    draft: WorkflowDefinition;
    reviewNote: string;
  } {
    const lower = goal.toLowerCase();
    const id = `draft_${crypto.randomBytes(4).toString('hex')}`;
    const steps: WorkflowDefinition['steps'] = [];

    if (lower.includes('git') || lower.includes('status') || lower.includes('branch')) {
      steps.push({
        id: 'git_status',
        name: 'Inspect Git Status',
        mode: 'structured',
        executable: 'git',
        args: ['status', '-sb'],
        dependsOn: [],
        condition: 'on-success',
        timeoutMs: 10_000,
        retries: 0,
      });
    }
    if (lower.includes('test') || lower.includes('verify') || lower.includes('build')) {
      steps.push({
        id: 'project_verify',
        name: 'Run Project Tests',
        mode: 'shell',
        command: 'corepack pnpm test',
        dependsOn: steps.length > 0 ? [steps[steps.length - 1].id] : [],
        condition: 'on-success',
        timeoutMs: 60_000,
        retries: 0,
      });
    }
    if (steps.length === 0) {
      steps.push({
        id: 'inspect_env',
        name: 'Inspect Working Directory',
        mode: 'structured',
        executable: 'git',
        args: ['status', '-sb'],
        dependsOn: [],
        condition: 'on-success',
        timeoutMs: 10_000,
        retries: 0,
      });
    }

    return {
      sourceLabel: 'Offline Deterministic Draft (Zero Remote AI)',
      draft: {
        schemaVersion: 1,
        id,
        name: `Draft: ${goal.trim().slice(0, 50) || 'Custom Workflow'}`,
        description: `Drafted offline for "${goal.trim()}". Review every step before saving or approving execution.`,
        cwd,
        maxConcurrency: 1,
        parameters: [],
        steps,
        builtIn: false,
      },
      reviewNote: 'Draft only — never automatically saved or executed. Approve explicitly in Automation Studio.',
    };
  }
}
