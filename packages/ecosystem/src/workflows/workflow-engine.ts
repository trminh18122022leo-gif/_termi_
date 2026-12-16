import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ShellKind } from '@termi/shared';
import { escapeArgumentForShell, isSensitiveCommandLine } from '@termi/intellisense';
import { classifyCommandRisk, type ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type { SafeProcessRunner } from '../execution/safe-runner.js';
import type { ApprovalChallenge, RiskLevel } from '../execution/types.js';

export const WorkflowParameterSchema = z.object({
  name: z.string().min(1).max(48).regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  label: z.string().min(1).max(80),
  type: z.enum(['string', 'number', 'boolean', 'choice']).default('string'),
  defaultValue: z.string().max(256).default(''),
  choices: z.array(z.string().max(120)).optional(),
  required: z.boolean().default(false),
});

export const WorkflowStepSchema = z.object({
  id: z.string().min(1).max(48).regex(/^[a-z0-9_-]+$/i),
  name: z.string().min(1).max(96),
  /** Structured executable + args (preferred, avoids shell injection) OR shell command string */
  mode: z.enum(['structured', 'shell']).default('structured'),
  executable: z.string().min(1).max(260).optional(),
  args: z.array(z.string().max(512)).optional(),
  command: z.string().max(2048).optional(),
  shell: z.enum(['pwsh', 'powershell', 'bash', 'cmd']).optional(),
  cwd: z.string().max(512).optional(),
  dependsOn: z.array(z.string().min(1).max(48)).default([]),
  condition: z.enum(['on-success', 'on-failure', 'always']).default('on-success'),
  timeoutMs: z.number().int().min(1000).max(300_000).default(30_000),
  retries: z.number().int().min(0).max(3).default(0),
});

export const WorkflowDefinitionSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: z.string().min(1).max(64).regex(/^[a-z0-9_-]+$/i),
  name: z.string().min(1).max(96),
  description: z.string().max(300).default(''),
  cwd: z.string().max(512).optional(),
  maxConcurrency: z.number().int().min(1).max(4).default(2),
  parameters: z.array(WorkflowParameterSchema).default([]),
  steps: z.array(WorkflowStepSchema).min(1).max(24),
  schedule: z
    .object({
      enabled: z.boolean().default(false),
      intervalMinutes: z.number().int().min(1).max(1440).default(60),
      inAppOnlyNote: z
        .string()
        .default('Scheduled triggers run ONLY while Termi is open. Termi never registers OS background tasks automatically.'),
    })
    .optional(),
  builtIn: z.boolean().default(false),
});

export type WorkflowParameter = z.infer<typeof WorkflowParameterSchema>;
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;
export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>;

export interface ResolvedWorkflowStep {
  stepId: string;
  name: string;
  mode: 'structured' | 'shell';
  executable: string;
  args: string[];
  cwd: string;
  displayCommand: string;
  riskLevel: RiskLevel;
  riskReasons: string[];
}

export interface WorkflowExecutionPreview {
  workflowId: string;
  workflowName: string;
  cwd: string;
  resolvedSteps: ResolvedWorkflowStep[];
  overallRisk: RiskLevel;
  containsShellScripts: boolean;
  safetyNotice: string;
  challenge: ApprovalChallenge;
}

export interface WorkflowStepRunResult {
  stepId: string;
  name: string;
  status: 'passed' | 'failed' | 'skipped' | 'cancelled';
  attempts: number;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  elapsedMs: number;
}

export interface WorkflowRunRecord {
  runId: string;
  workflowId: string;
  workflowName: string;
  cwd: string;
  status: 'running' | 'passed' | 'failed' | 'cancelled';
  startedAt: number;
  finishedAt: number | null;
  parameters: Record<string, string>;
  steps: WorkflowStepRunResult[];
}

export const BUILTIN_WORKFLOW_TEMPLATES: readonly WorkflowDefinition[] = [
  WorkflowDefinitionSchema.parse({
    schemaVersion: 1,
    id: 'tpl-repo-health',
    name: 'Repository & Environment Check',
    description: 'Read-only parallel check of Git status, Node.js version, and workspace files.',
    maxConcurrency: 2,
    parameters: [
      { name: 'branchLimit', label: 'Recent commits count', type: 'number', defaultValue: '5', required: true },
    ],
    steps: [
      {
        id: 'git-status',
        name: 'Git Working Tree Status',
        mode: 'structured',
        executable: 'git',
        args: ['status', '-sb'],
        dependsOn: [],
        condition: 'on-success',
        timeoutMs: 10_000,
        retries: 0,
      },
      {
        id: 'node-version',
        name: 'Check Node.js Runtime',
        mode: 'structured',
        executable: 'node',
        args: ['--version'],
        dependsOn: [],
        condition: 'on-success',
        timeoutMs: 10_000,
        retries: 0,
      },
      {
        id: 'git-log',
        name: 'Recent Commit Log',
        mode: 'structured',
        executable: 'git',
        args: ['log', '--oneline', '-n', '{{branchLimit}}'],
        dependsOn: ['git-status'],
        condition: 'on-success',
        timeoutMs: 10_000,
        retries: 0,
      },
    ],
    builtIn: true,
  }),
  WorkflowDefinitionSchema.parse({
    schemaVersion: 1,
    id: 'tpl-node-verify',
    name: 'TypeScript & Test Verification',
    description: 'Sequential typecheck and unit test run using pnpm.',
    maxConcurrency: 1,
    parameters: [],
    steps: [
      {
        id: 'typecheck',
        name: 'Workspace Typecheck',
        mode: 'shell',
        command: 'corepack pnpm typecheck',
        dependsOn: [],
        condition: 'on-success',
        timeoutMs: 90_000,
        retries: 0,
      },
      {
        id: 'unit-tests',
        name: 'Unit Tests',
        mode: 'shell',
        command: 'corepack pnpm test',
        dependsOn: ['typecheck'],
        condition: 'on-success',
        timeoutMs: 90_000,
        retries: 0,
      },
    ],
    builtIn: true,
  }),
];

function validateDag(steps: WorkflowStep[]): string | null {
  const idSet = new Set(steps.map((s) => s.id));
  for (const s of steps) {
    for (const dep of s.dependsOn) {
      if (!idSet.has(dep)) return `Step "${s.id}" depends on unknown step "${dep}".`;
      if (dep === s.id) return `Step "${s.id}" cannot depend on itself.`;
    }
  }
  // Kahn cycle check
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const s of steps) {
    inDegree.set(s.id, s.dependsOn.length);
    for (const d of s.dependsOn) {
      const list = adj.get(d) ?? [];
      list.push(s.id);
      adj.set(d, list);
    }
  }
  const queue = steps.filter((s) => s.dependsOn.length === 0).map((s) => s.id);
  let visited = 0;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    visited += 1;
    for (const next of adj.get(cur) ?? []) {
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }
  if (visited !== steps.length) {
    return 'Workflow dependency graph contains a cycle.';
  }
  return null;
}

function resolveShellInvocation(
  command: string,
  shellPref?: 'pwsh' | 'powershell' | 'bash' | 'cmd'
): { executable: string; args: string[]; shellKind: ShellKind } {
  const isWin = process.platform === 'win32';
  const chosen = shellPref ?? (isWin ? 'powershell' : 'bash');
  if (chosen === 'pwsh') {
    return { executable: 'pwsh', args: ['-NoLogo', '-NoProfile', '-Command', command], shellKind: 'pwsh' };
  }
  if (chosen === 'powershell') {
    return {
      executable: isWin ? 'powershell.exe' : 'pwsh',
      args: ['-NoLogo', '-NoProfile', '-Command', command],
      shellKind: 'powershell',
    };
  }
  if (chosen === 'cmd') {
    return { executable: 'cmd.exe', args: ['/d', '/s', '/c', command], shellKind: 'cmd' };
  }
  return { executable: 'bash', args: ['-lc', command], shellKind: 'bash' };
}

function substituteParams(
  template: string,
  params: Record<string, string>,
  escapeForShell?: ShellKind
): string {
  return template.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (_full, key: string) => {
    const raw = params[key] ?? '';
    return escapeForShell ? escapeArgumentForShell(raw, escapeForShell) : raw;
  });
}

export class WorkflowEngineService {
  private customWorkflows: WorkflowDefinition[] = [];
  private runHistory: WorkflowRunRecord[] = [];
  private readonly activeRunControllers = new Map<string, AbortController>();
  private readonly workflowsPath: string | null;
  private readonly runsPath: string | null;
  private recordedCommands: Array<{ command: string; cwd: string; timestamp: number }> = [];
  private recording = false;

  constructor(
    private readonly policy: ExecutionPolicyEngine,
    private readonly runner: SafeProcessRunner,
    storageDir?: string
  ) {
    this.workflowsPath = storageDir ? path.join(storageDir, 'workflows.json') : null;
    this.runsPath = storageDir ? path.join(storageDir, 'workflow-runs.json') : null;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (this.workflowsPath && fs.existsSync(this.workflowsPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.workflowsPath, 'utf8'));
        if (Array.isArray(raw)) {
          for (const item of raw) {
            const parsed = WorkflowDefinitionSchema.safeParse(item);
            if (parsed.success && !parsed.data.builtIn) {
              this.customWorkflows.push(parsed.data);
            }
          }
        }
      } catch {}
    }
    if (this.runsPath && fs.existsSync(this.runsPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.runsPath, 'utf8'));
        if (Array.isArray(raw)) this.runHistory = raw.slice(0, 60) as WorkflowRunRecord[];
      } catch {}
    }
  }

  private saveWorkflows(): void {
    if (!this.workflowsPath) return;
    try {
      fs.mkdirSync(path.dirname(this.workflowsPath), { recursive: true });
      const tmp = `${this.workflowsPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.customWorkflows, null, 2), 'utf8');
      fs.renameSync(tmp, this.workflowsPath);
    } catch {}
  }

  private saveRuns(): void {
    if (!this.runsPath) return;
    try {
      fs.mkdirSync(path.dirname(this.runsPath), { recursive: true });
      const tmp = `${this.runsPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.runHistory.slice(0, 60), null, 2), 'utf8');
      fs.renameSync(tmp, this.runsPath);
    } catch {}
  }

  public listWorkflows(): WorkflowDefinition[] {
    return [...BUILTIN_WORKFLOW_TEMPLATES, ...this.customWorkflows];
  }

  public getWorkflow(id: string): WorkflowDefinition | undefined {
    return this.listWorkflows().find((w) => w.id === id);
  }

  public saveWorkflow(raw: unknown): { ok: boolean; workflow?: WorkflowDefinition; errors: string[] } {
    const parsed = WorkflowDefinitionSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
      };
    }
    const dagErr = validateDag(parsed.data.steps);
    if (dagErr) return { ok: false, errors: [dagErr] };

    const wf: WorkflowDefinition = { ...parsed.data, builtIn: false };
    this.customWorkflows = [...this.customWorkflows.filter((w) => w.id !== wf.id), wf];
    this.saveWorkflows();
    return { ok: true, workflow: wf, errors: [] };
  }

  public deleteWorkflow(id: string): boolean {
    const before = this.customWorkflows.length;
    this.customWorkflows = this.customWorkflows.filter((w) => w.id !== id);
    if (this.customWorkflows.length !== before) {
      this.saveWorkflows();
      return true;
    }
    return false;
  }

  /**
   * Validates and imports a JSON workflow definition without executing it.
   */
  public importWorkflowJson(rawJson: string): { ok: boolean; workflow?: WorkflowDefinition; errors: string[] } {
    if (rawJson.length > 200_000) {
      return { ok: false, errors: ['Workflow JSON exceeds 200 KB safety limit.'] };
    }
    try {
      const parsed = JSON.parse(rawJson);
      return this.saveWorkflow(parsed);
    } catch (err) {
      return {
        ok: false,
        errors: [`Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`],
      };
    }
  }

  public exportWorkflowJson(id: string): string | null {
    const wf = this.getWorkflow(id);
    return wf ? JSON.stringify(wf, null, 2) : null;
  }

  // Command Recorder (captures real executed terminal commands into a draft workflow; skips secrets)
  public setRecording(enabled: boolean): { recording: boolean; count: number } {
    this.recording = enabled;
    if (enabled) this.recordedCommands = [];
    return { recording: this.recording, count: this.recordedCommands.length };
  }

  public onTerminalCommandExecuted(commandLine: string, cwd: string): void {
    if (!this.recording) return;
    const trimmed = commandLine.trim();
    if (!trimmed || isSensitiveCommandLine(trimmed)) return;
    this.recordedCommands.push({ command: trimmed, cwd, timestamp: Date.now() });
    if (this.recordedCommands.length > 24) this.recordedCommands.shift();
  }

  public getRecordingStatus(): {
    recording: boolean;
    commands: Array<{ command: string; cwd: string; timestamp: number }>;
  } {
    return { recording: this.recording, commands: [...this.recordedCommands] };
  }

  public saveRecordedWorkflow(name: string): { ok: boolean; workflow?: WorkflowDefinition; errors: string[] } {
    if (this.recordedCommands.length === 0) {
      return { ok: false, errors: ['No recorded commands yet.'] };
    }
    const id = `rec_${crypto.randomBytes(4).toString('hex')}`;
    const steps: WorkflowStep[] = this.recordedCommands.map((rec, idx) => ({
      id: `step_${idx + 1}`,
      name: `Recorded Command ${idx + 1}`,
      mode: 'shell',
      command: rec.command,
      cwd: rec.cwd,
      dependsOn: idx > 0 ? [`step_${idx}`] : [],
      condition: 'on-success',
      timeoutMs: 30_000,
      retries: 0,
    }));
    this.recording = false;
    const res = this.saveWorkflow({
      schemaVersion: 1,
      id,
      name: name.trim() || `Recorded Workflow (${steps.length} steps)`,
      description: 'Captured via Termi Command Recorder. Review before approving execution.',
      maxConcurrency: 1,
      parameters: [],
      steps,
      builtIn: false,
    });
    if (res.ok) this.recordedCommands = [];
    return res;
  }

  /**
   * Resolves all steps & parameters and generates a mandatory single-use ApprovalChallenge.
   */
  public prepareExecution(
    workflowId: string,
    cwd: string,
    inputParams: Record<string, string> = {}
  ): { ok: true; preview: WorkflowExecutionPreview } | { ok: false; error: string } {
    const wf = this.getWorkflow(workflowId);
    if (!wf) return { ok: false, error: `Workflow "${workflowId}" not found.` };

    const dagErr = validateDag(wf.steps);
    if (dagErr) return { ok: false, error: dagErr };

    const resolvedParams: Record<string, string> = {};
    for (const p of wf.parameters) {
      const val = inputParams[p.name] ?? p.defaultValue ?? '';
      if (p.required && !val.trim()) {
        return { ok: false, error: `Required parameter "${p.label}" is empty.` };
      }
      if (p.type === 'number' && val && Number.isNaN(Number(val))) {
        return { ok: false, error: `Parameter "${p.label}" must be a valid number.` };
      }
      if (p.type === 'choice' && p.choices && val && !p.choices.includes(val)) {
        return { ok: false, error: `Parameter "${p.label}" must be one of: ${p.choices.join(', ')}.` };
      }
      resolvedParams[p.name] = val;
    }

    const baseCwd = path.resolve(wf.cwd || cwd);
    const resolvedSteps: ResolvedWorkflowStep[] = [];
    let overallRisk: RiskLevel = 'safe';
    let containsShellScripts = false;

    for (const step of wf.steps) {
      const stepCwd = path.resolve(step.cwd || baseCwd);
      let executable: string;
      let args: string[];
      let displayCommand: string;

      if (step.mode === 'structured' && step.executable) {
        executable = step.executable;
        args = (step.args ?? []).map((a) => substituteParams(a, resolvedParams));
        displayCommand = `${executable} ${args.join(' ')}`.trim();
      } else {
        containsShellScripts = true;
        const shellInfo = resolveShellInvocation('', step.shell);
        const substituted = substituteParams(step.command ?? '', resolvedParams, shellInfo.shellKind);
        const resolved = resolveShellInvocation(substituted, step.shell);
        executable = resolved.executable;
        args = resolved.args;
        displayCommand = substituted;
      }

      const risk = classifyCommandRisk(displayCommand);
      if (risk.riskLevel === 'destructive') overallRisk = 'destructive';
      else if (risk.riskLevel === 'caution' && overallRisk === 'safe') overallRisk = 'caution';

      resolvedSteps.push({
        stepId: step.id,
        name: step.name,
        mode: step.mode,
        executable,
        args,
        cwd: stepCwd,
        displayCommand,
        riskLevel: risk.riskLevel,
        riskReasons: risk.reasons,
      });
    }

    const challenge = this.policy.createApprovalChallenge({
      source: 'workflow',
      action: `workflow:${wf.id}`,
      executable: `workflow:${wf.id}`,
      args: resolvedSteps.map((s) => `${s.stepId}:${s.displayCommand}`),
      cwd: baseCwd,
      riskLevel: overallRisk,
      riskReasons: resolvedSteps.flatMap((s) => s.riskReasons),
      expectedChanges: `Executes ${resolvedSteps.length} step(s) in ${baseCwd}.`,
      limitationsNote: containsShellScripts
        ? 'Contains arbitrary shell commands: static analysis cannot guarantee complete safety or automatic rollback.'
        : 'Structured steps run without a shell wrapper; automatic rollback is not guaranteed.',
    });

    return {
      ok: true,
      preview: {
        workflowId: wf.id,
        workflowName: wf.name,
        cwd: baseCwd,
        resolvedSteps,
        overallRisk,
        containsShellScripts,
        safetyNotice: challenge.preview.limitationsNote ?? '',
        challenge,
      },
    };
  }

  public cancelRun(runId: string): boolean {
    const ctrl = this.activeRunControllers.get(runId);
    if (!ctrl) return false;
    ctrl.abort();
    return true;
  }

  /**
   * Executes a DAG workflow ONLY after verifying a valid single-use ApprovalChallenge token.
   */
  public async executeApprovedWorkflow(params: {
    workflowId: string;
    cwd: string;
    inputParams?: Record<string, string>;
    approvalToken: string;
  }): Promise<{ ok: boolean; run?: WorkflowRunRecord; error?: string }> {
    const prep = this.prepareExecution(params.workflowId, params.cwd, params.inputParams ?? {});
    if (!prep.ok) return { ok: false, error: prep.error };

    const { preview } = prep;
    const wf = this.getWorkflow(params.workflowId)!;

    // Authorize the exact resolved workflow fingerprint against the user's approval token
    const auth = this.policy.authorizeRequest({
      id: `wf_auth_${Date.now()}`,
      source: 'workflow',
      action: `workflow:${wf.id}`,
      executable: `workflow:${wf.id}`,
      args: preview.resolvedSteps.map((s) => `${s.stepId}:${s.displayCommand}`),
      cwd: preview.cwd,
      approvalToken: params.approvalToken,
    });

    if (!auth.ok) {
      return { ok: false, error: auth.reason };
    }

    const runId = `run_${crypto.randomBytes(5).toString('hex')}`;
    const controller = new AbortController();
    this.activeRunControllers.set(runId, controller);

    const runRecord: WorkflowRunRecord = {
      runId,
      workflowId: wf.id,
      workflowName: wf.name,
      cwd: preview.cwd,
      status: 'running',
      startedAt: Date.now(),
      finishedAt: null,
      parameters: params.inputParams ?? {},
      steps: [],
    };

    const stepMap = new Map(wf.steps.map((s) => [s.id, s]));
    const resolvedMap = new Map(preview.resolvedSteps.map((s) => [s.stepId, s]));
    const completed = new Map<string, WorkflowStepRunResult>();
    const pendingIds = new Set(wf.steps.map((s) => s.id));
    const runningPromises = new Set<Promise<void>>();

    const runSingleStep = async (stepId: string) => {
      const def = stepMap.get(stepId)!;
      const resStep = resolvedMap.get(stepId)!;

      // Evaluate step condition against dependencies
      const depResults = def.dependsOn.map((d) => completed.get(d)!);
      const anyDepFailed = depResults.some((d) => d.status === 'failed' || d.status === 'cancelled');
      const shouldSkip =
        controller.signal.aborted ||
        (def.condition === 'on-success' && anyDepFailed) ||
        (def.condition === 'on-failure' && !anyDepFailed);

      if (shouldSkip) {
        const skipped: WorkflowStepRunResult = {
          stepId,
          name: def.name,
          status: controller.signal.aborted ? 'cancelled' : 'skipped',
          attempts: 0,
          exitCode: null,
          stdout: '',
          stderr: '',
          elapsedMs: 0,
        };
        completed.set(stepId, skipped);
        runRecord.steps.push(skipped);
        return;
      }

      let attempts = 0;
      let lastRes: WorkflowStepRunResult | null = null;
      const maxAttempts = 1 + def.retries;

      while (attempts < maxAttempts && !controller.signal.aborted) {
        attempts += 1;
        const execRes = await this.runner.run(
          {
            id: `${runId}_${stepId}_${attempts}`,
            source: 'workflow',
            action: `workflow:${wf.id}:${stepId}`,
            executable: resStep.executable,
            args: resStep.args,
            cwd: resStep.cwd,
            timeoutMs: def.timeoutMs,
            readOnly: true, // Workflow-level approval token already consumed and audited above
          },
          controller.signal
        );

        lastRes = {
          stepId,
          name: def.name,
          status: execRes.cancelled ? 'cancelled' : execRes.ok ? 'passed' : 'failed',
          attempts,
          exitCode: execRes.exitCode,
          stdout: execRes.stdout,
          stderr: execRes.stderr || execRes.error || '',
          elapsedMs: execRes.elapsedMs,
        };

        if (execRes.ok || execRes.cancelled) break;
      }

      const finalStep = lastRes ?? {
        stepId,
        name: def.name,
        status: 'cancelled' as const,
        attempts,
        exitCode: null,
        stdout: '',
        stderr: 'Cancelled',
        elapsedMs: 0,
      };

      completed.set(stepId, finalStep);
      runRecord.steps.push(finalStep);
    };

    try {
      while (pendingIds.size > 0 || runningPromises.size > 0) {
        // Launch ready steps up to maxConcurrency
        for (const id of Array.from(pendingIds)) {
          if (runningPromises.size >= wf.maxConcurrency) break;
          const def = stepMap.get(id)!;
          if (def.dependsOn.every((dep) => completed.has(dep))) {
            pendingIds.delete(id);
            const p = runSingleStep(id).finally(() => {
              runningPromises.delete(p);
            });
            runningPromises.add(p);
          }
        }
        if (runningPromises.size > 0) {
          await Promise.race(runningPromises);
        } else {
          break;
        }
      }
    } finally {
      this.activeRunControllers.delete(runId);
    }

    runRecord.finishedAt = Date.now();
    if (controller.signal.aborted || runRecord.steps.some((s) => s.status === 'cancelled')) {
      runRecord.status = 'cancelled';
    } else if (runRecord.steps.some((s) => s.status === 'failed')) {
      runRecord.status = 'failed';
    } else {
      runRecord.status = 'passed';
    }

    this.policy.recordAudit({
      source: 'workflow',
      action: `workflow:${wf.id}`,
      executable: `workflow:${wf.id}`,
      args: preview.resolvedSteps.map((s) => s.displayCommand),
      cwd: preview.cwd,
      riskLevel: preview.overallRisk,
      approved: true,
      ok: runRecord.status === 'passed',
      exitCode: runRecord.status === 'passed' ? 0 : 1,
      elapsedMs: runRecord.finishedAt - runRecord.startedAt,
      note: `${runRecord.steps.length} step(s) finished with status=${runRecord.status}`,
    });

    this.runHistory.unshift(runRecord);
    if (this.runHistory.length > 60) this.runHistory.length = 60;
    this.saveRuns();

    return { ok: runRecord.status === 'passed', run: runRecord };
  }

  public getRunHistory(): WorkflowRunRecord[] {
    return [...this.runHistory];
  }
}
