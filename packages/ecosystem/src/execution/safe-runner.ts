import { execFile, spawn } from 'node:child_process';
import { redactSensitiveText } from '@termi/shared';
import type { ExecutionPolicyEngine } from './policy-engine.js';
import type { ExecutionRequest, ExecutionResult } from './types.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024;

function killProcessTree(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 3000 }, () => {});
    } catch {}
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  }
}

/**
 * Executes structured process requests through ExecutionPolicyEngine with:
 * - Zero shell concatenation (shell: false by default)
 * - Strict approval verification before spawning
 * - Bounded stdout/stderr buffers + secret redaction
 * - AbortSignal cancellation + timeout process-tree cleanup
 * - Audit record emission
 */
export class SafeProcessRunner {
  private readonly activeProcesses = new Map<
    string,
    { pid: number; action: string; abort: () => void }
  >();

  constructor(private readonly policy: ExecutionPolicyEngine) {}

  public getActiveProcessCount(actionPrefix?: string): number {
    if (!actionPrefix) return this.activeProcesses.size;
    let count = 0;
    for (const entry of this.activeProcesses.values()) {
      if (entry.action.startsWith(actionPrefix)) count++;
    }
    return count;
  }

  public cancel(requestId: string): boolean {
    const entry = this.activeProcesses.get(requestId);
    if (!entry) return false;
    entry.abort();
    return true;
  }

  public async run(
    request: ExecutionRequest,
    externalSignal?: AbortSignal,
    onChunk?: (stream: 'stdout' | 'stderr', text: string) => void
  ): Promise<ExecutionResult> {
    const startedAt = Date.now();
    const auth = this.policy.authorizeRequest(request);
    if (!auth.ok) {
      const finishedAt = Date.now();
      this.policy.recordAudit({
        source: request.source,
        action: request.action,
        executable: request.executable,
        args: request.args,
        cwd: request.cwd,
        riskLevel: 'caution',
        approved: false,
        ok: false,
        exitCode: null,
        elapsedMs: finishedAt - startedAt,
        note: auth.reason,
      });
      return {
        requestId: request.id,
        source: request.source,
        ok: false,
        exitCode: null,
        stdout: '',
        stderr: auth.reason,
        truncated: false,
        cancelled: false,
        timedOut: false,
        elapsedMs: finishedAt - startedAt,
        startedAt,
        finishedAt,
        error: auth.reason,
      };
    }

    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxBytes = request.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

    return new Promise<ExecutionResult>((resolve) => {
      let stdout = '';
      let stderr = '';
      let totalBytes = 0;
      let truncated = false;
      let cancelled = false;
      let timedOut = false;
      let settled = false;

      const env: NodeJS.ProcessEnv = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      if (request.envOverlay) {
        Object.assign(env, request.envOverlay);
      }

      const isWinBatch =
        process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(request.executable);

      let child: ReturnType<typeof spawn>;
      try {
        if (isWinBatch) {
          const quoteBatchArg = (value: string): string => {
            if (/[\r\n\0"&|<>^%!]/.test(value)) {
              throw new Error('Unsafe metacharacter rejected for Windows batch invocation');
            }
            return `"${value}"`;
          };
          const cmdLine = `"${quoteBatchArg(request.executable)}${
            request.args.length > 0 ? ` ${request.args.map(quoteBatchArg).join(' ')}` : ''
          }"`;
          child = spawn('cmd.exe', ['/d', '/s', '/c', cmdLine], {
            cwd: request.cwd,
            env,
            shell: false,
            windowsHide: true,
            windowsVerbatimArguments: true,
          });
        } else {
          child = spawn(request.executable, request.args, {
            cwd: request.cwd,
            env,
            shell: false,
            windowsHide: true,
            detached: process.platform !== 'win32',
          });
        }
      } catch (err) {
        const finishedAt = Date.now();
        const errMsg = err instanceof Error ? err.message : 'spawn failed';
        resolve({
          requestId: request.id,
          source: request.source,
          ok: false,
          exitCode: null,
          stdout: '',
          stderr: errMsg,
          truncated: false,
          cancelled: false,
          timedOut: false,
          elapsedMs: finishedAt - startedAt,
          startedAt,
          finishedAt,
          error: errMsg,
        });
        return;
      }

      const finish = (exitCode: number | null, errorMsg?: string) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
        this.activeProcesses.delete(request.id);

        const finishedAt = Date.now();
        const elapsedMs = finishedAt - startedAt;
        const redactedStdout = redactSensitiveText(stdout);
        const redactedStderr = redactSensitiveText(stderr);
        const ok = !cancelled && !timedOut && !errorMsg && exitCode === 0;

        if (!request.readOnly) {
          this.policy.recordAudit({
            source: request.source,
            action: request.action,
            executable: request.executable,
            args: request.args,
            cwd: request.cwd,
            riskLevel: auth.riskLevel,
            approved: true,
            ok,
            exitCode,
            elapsedMs,
            note: cancelled ? 'Cancelled by user' : timedOut ? 'Timed out' : errorMsg,
          });
        }

        resolve({
          requestId: request.id,
          source: request.source,
          ok,
          exitCode,
          stdout: redactedStdout,
          stderr: redactedStderr,
          truncated,
          cancelled,
          timedOut,
          elapsedMs,
          startedAt,
          finishedAt,
          error: errorMsg,
        });
      };

      const onAbort = () => {
        cancelled = true;
        if (child.pid) killProcessTree(child.pid);
        try {
          child.kill();
        } catch {}
      };

      if (child.pid) {
        this.activeProcesses.set(request.id, {
          pid: child.pid,
          action: request.action,
          abort: onAbort,
        });
      }

      if (externalSignal) {
        if (externalSignal.aborted) {
          onAbort();
        } else {
          externalSignal.addEventListener('abort', onAbort, { once: true });
        }
      }

      const timer = setTimeout(() => {
        timedOut = true;
        if (child.pid) killProcessTree(child.pid);
        try {
          child.kill();
        } catch {}
      }, timeoutMs);

      const appendChunk = (stream: 'stdout' | 'stderr', buf: Buffer) => {
        const text = buf.toString('utf8');
        if (totalBytes + buf.byteLength > maxBytes) {
          truncated = true;
          const remaining = Math.max(0, maxBytes - totalBytes);
          if (remaining > 0) {
            const slice = text.slice(0, remaining);
            if (stream === 'stdout') stdout += slice;
            else stderr += slice;
            totalBytes += remaining;
            onChunk?.(stream, redactSensitiveText(slice));
          }
          return;
        }
        totalBytes += buf.byteLength;
        if (stream === 'stdout') stdout += text;
        else stderr += text;
        onChunk?.(stream, redactSensitiveText(text));
      };

      child.stdout?.on('data', (chunk: Buffer) => appendChunk('stdout', chunk));
      child.stderr?.on('data', (chunk: Buffer) => appendChunk('stderr', chunk));

      if (request.stdin !== undefined && child.stdin) {
        try {
          child.stdin.write(request.stdin, 'utf8');
          child.stdin.end();
        } catch {
          // Ignore broken pipe
        }
      }

      child.on('error', (err) => {
        finish(null, err.message);
      });

      child.on('close', (code) => {
        finish(code);
      });
    });
  }
}
