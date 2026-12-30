/**
 * Infrastructure Discovery Engine (Prompt 17).
 * Discovers 6 sources in parallel with strict fault isolation & short timeouts:
 * 1. WSL2 (`wsl.exe -l -v`, UTF-16LE safe)
 * 2. Docker & Docker Compose (`docker ps -a --format json`)
 * 3. Podman (`podman ps -a --format json`)
 * 4. Kubernetes (`kubectl` safe metadata allowlist + kubeconfig secret redaction)
 * 5. Tailscale (`tailscale status --json`)
 * 6. Hyper-V (isolated Windows PowerShell 5.1 `-EncodedCommand` read-only `Get-VM`)
 *
 * Also handles bulk start/stop on Docker/Podman containers and VS Code Remote launching.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildVsCodeRemoteUri,
  parseDockerPsJsonLines,
  parseHyperVVmJson,
  parseKubernetesDiscovery,
  parsePodmanPsJson,
  parseTailscaleStatusJson,
  parseWslListVerbose,
  redactKubeconfigSecrets,
  validateInfraIdentifier,
  type InfraDiscoverySnapshot,
  type InfraNodeItem,
  type InfraProviderDiscoveryResult,
  type InfraProviderId,
} from '@termi/shared';

export interface InfraBinarySpec {
  command: string;
  prefixArgs?: string[];
}

export interface InfraDiscoveryServiceOptions {
  binaryOverrides?: Partial<Record<InfraProviderId, string | InfraBinarySpec>>;
  codeBinaryOverride?: string | InfraBinarySpec;
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  hyperVRunner?: (timeoutMs: number) => Promise<{
    ok: boolean;
    permissionRequired?: boolean;
    unavailable?: boolean;
    stdout: string;
    stderr: string;
  }>;
}

interface ExecResult {
  code: number | null;
  stdout: Buffer;
  stderr: string;
  timedOut: boolean;
  enoent: boolean;
}

function runProcess(
  command: string,
  args: string[],
  timeoutMs: number,
  opts?: { isolatePsModules?: boolean }
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (opts?.isolatePsModules && k.toLowerCase() === 'psmodulepath') continue;
      env[k] = v;
    }
    if (opts?.isolatePsModules && process.platform === 'win32') {
      const systemRoot = process.env.SystemRoot || 'C:\\Windows';
      env.PSModulePath = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules');
    }

    let settled = false;
    let timedOut = false;
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];

    const finish = (r: ExecResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        shell: false,
        windowsHide: true,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish({
        code: null,
        stdout: Buffer.alloc(0),
        stderr: err instanceof Error ? err.message : String(err),
        timedOut: false,
        enoent: (err as NodeJS.ErrnoException)?.code === 'ENOENT',
      });
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {}
      finish({
        code: null,
        stdout: Buffer.alloc(0),
        stderr: 'Command timed out.',
        timedOut: true,
        enoent: false,
      });
    }, Math.max(100, timeoutMs));

    child.stdout?.on('data', (c: Buffer) => {
      outChunks.push(Buffer.from(c));
    });
    child.stderr?.on('data', (c: Buffer) => {
      errChunks.push(Buffer.from(c));
    });
    child.once('error', (err) => {
      finish({
        code: null,
        stdout: Buffer.alloc(0),
        stderr: err.message,
        timedOut,
        enoent: (err as NodeJS.ErrnoException)?.code === 'ENOENT',
      });
    });
    child.once('close', (code) => {
      finish({
        code,
        stdout: Buffer.concat(outChunks),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        timedOut,
        enoent: false,
      });
    });
  });
}

async function defaultHyperVRunner(timeoutMs: number) {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const psExeCandidate = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const psExe = fs.existsSync(psExeCandidate) ? psExeCandidate : 'powershell.exe';
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'if (-not (Get-Command Get-VM -ErrorAction SilentlyContinue)) { Write-Output "TERMI_HV_MISSING"; exit 3 }',
    '$vms = @(Get-VM | Select-Object Name,@{Name="Id";Expression={[string]$_.Id}},@{Name="State";Expression={[string]$_.State}},Version)',
    'if ($vms.Count -eq 0) { Write-Output "[]"; exit 0 }',
    '$vms | ConvertTo-Json -Compress -Depth 2',
  ].join('\n');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const res = await runProcess(
    psExe,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    timeoutMs,
    { isolatePsModules: true }
  );
  if (res.enoent || res.timedOut) {
    return {
      ok: false,
      unavailable: res.enoent,
      stdout: '',
      stderr: res.timedOut ? 'Hyper-V query timed out.' : res.stderr,
    };
  }
  const stdout = res.stdout.toString('utf8').trim();
  if (stdout.includes('TERMI_HV_MISSING')) {
    return { ok: false, unavailable: true, stdout: '', stderr: 'Hyper-V module not installed.' };
  }
  if (res.code !== 0) {
    const lower = res.stderr.toLowerCase();
    const permissionRequired =
      lower.includes('permission') ||
      lower.includes('access is denied') ||
      lower.includes('hyper-v administrators') ||
      lower.includes('unauthorized');
    return {
      ok: false,
      permissionRequired,
      stdout: '',
      stderr: res.stderr.trim() || 'Get-VM failed.',
    };
  }
  return { ok: true, stdout, stderr: '' };
}

function resolveWindowsCodeExecutable(): string | null {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA ?? '';
    const candidates = [
      path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe'),
      'C:\\Program Files\\Microsoft VS Code\\Code.exe',
      'C:\\Program Files (x86)\\Microsoft VS Code\\Code.exe',
    ];
    for (const c of candidates) {
      if (c && fs.existsSync(c)) return c;
    }
    return null;
  }
  return 'code';
}

export class InfraDiscoveryService {
  private readonly binaryOverrides: Partial<Record<InfraProviderId, string | InfraBinarySpec>>;
  private readonly codeBinaryOverride?: string | InfraBinarySpec;
  private readonly timeoutMs: number;
  private readonly platform: NodeJS.Platform;
  private readonly hyperVRunner: NonNullable<InfraDiscoveryServiceOptions['hyperVRunner']>;

  constructor(opts?: InfraDiscoveryServiceOptions) {
    this.binaryOverrides = opts?.binaryOverrides ?? {};
    this.codeBinaryOverride = opts?.codeBinaryOverride;
    this.timeoutMs = opts?.timeoutMs ?? 4500;
    this.platform = opts?.platform ?? process.platform;
    this.hyperVRunner = opts?.hyperVRunner ?? defaultHyperVRunner;
  }

  private getSpec(provider: InfraProviderId): InfraBinarySpec {
    const ov = this.binaryOverrides[provider];
    if (typeof ov === 'string') return { command: ov, prefixArgs: [] };
    if (ov) return { command: ov.command, prefixArgs: ov.prefixArgs ?? [] };
    switch (provider) {
      case 'wsl':
        return { command: this.platform === 'win32' ? 'wsl.exe' : 'wsl', prefixArgs: [] };
      case 'docker':
        return { command: 'docker', prefixArgs: [] };
      case 'podman':
        return { command: 'podman', prefixArgs: [] };
      case 'kubernetes':
        return { command: 'kubectl', prefixArgs: [] };
      case 'tailscale':
        return { command: 'tailscale', prefixArgs: [] };
      case 'hyperv':
        return { command: 'powershell.exe', prefixArgs: [] };
    }
  }

  private async discoverWsl(): Promise<InfraProviderDiscoveryResult> {
    const t0 = Date.now();
    if (this.platform !== 'win32' && !this.binaryOverrides.wsl) {
      return {
        provider: 'wsl',
        available: false,
        status: 'not-installed',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: 'WSL is only available on Windows.',
      };
    }
    const spec = this.getSpec('wsl');
    const res = await runProcess(spec.command, [...(spec.prefixArgs ?? []), '-l', '-v'], this.timeoutMs);
    if (res.enoent) {
      return { provider: 'wsl', available: false, status: 'not-installed', nodes: [], elapsedMs: Date.now() - t0 };
    }
    if (res.timedOut) {
      return { provider: 'wsl', available: true, status: 'timeout', nodes: [], elapsedMs: Date.now() - t0, error: 'WSL discovery timed out.' };
    }
    if (res.code !== 0) {
      return {
        provider: 'wsl',
        available: true,
        status: 'error',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: res.stderr.trim() || 'wsl -l -v failed.',
      };
    }
    return {
      provider: 'wsl',
      available: true,
      status: 'ready',
      nodes: parseWslListVerbose(res.stdout),
      elapsedMs: Date.now() - t0,
    };
  }

  private async discoverDocker(): Promise<InfraProviderDiscoveryResult> {
    const t0 = Date.now();
    const spec = this.getSpec('docker');
    const res = await runProcess(
      spec.command,
      [...(spec.prefixArgs ?? []), 'ps', '-a', '--format', 'json'],
      this.timeoutMs
    );
    if (res.enoent) {
      return { provider: 'docker', available: false, status: 'not-installed', nodes: [], elapsedMs: Date.now() - t0 };
    }
    if (res.timedOut) {
      return { provider: 'docker', available: true, status: 'timeout', nodes: [], elapsedMs: Date.now() - t0, error: 'Docker discovery timed out.' };
    }
    if (res.code !== 0) {
      return {
        provider: 'docker',
        available: true,
        status: 'error',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: redactKubeconfigSecrets(res.stderr.trim() || 'Docker daemon unreachable.'),
      };
    }
    return {
      provider: 'docker',
      available: true,
      status: 'ready',
      nodes: parseDockerPsJsonLines(res.stdout.toString('utf8')),
      elapsedMs: Date.now() - t0,
    };
  }

  private async discoverPodman(): Promise<InfraProviderDiscoveryResult> {
    const t0 = Date.now();
    const spec = this.getSpec('podman');
    const res = await runProcess(
      spec.command,
      [...(spec.prefixArgs ?? []), 'ps', '-a', '--format', 'json'],
      this.timeoutMs
    );
    if (res.enoent) {
      return { provider: 'podman', available: false, status: 'not-installed', nodes: [], elapsedMs: Date.now() - t0 };
    }
    if (res.timedOut) {
      return { provider: 'podman', available: true, status: 'timeout', nodes: [], elapsedMs: Date.now() - t0, error: 'Podman discovery timed out.' };
    }
    if (res.code !== 0) {
      return {
        provider: 'podman',
        available: true,
        status: 'error',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: redactKubeconfigSecrets(res.stderr.trim() || 'Podman query failed.'),
      };
    }
    return {
      provider: 'podman',
      available: true,
      status: 'ready',
      nodes: parsePodmanPsJson(res.stdout.toString('utf8')),
      elapsedMs: Date.now() - t0,
    };
  }

  private async discoverKubernetes(): Promise<InfraProviderDiscoveryResult> {
    const t0 = Date.now();
    const spec = this.getSpec('kubernetes');
    const prefix = spec.prefixArgs ?? [];

    const ctxRes = await runProcess(spec.command, [...prefix, 'config', 'get-contexts', '-o', 'name'], this.timeoutMs);
    if (ctxRes.enoent) {
      return { provider: 'kubernetes', available: false, status: 'not-installed', nodes: [], elapsedMs: Date.now() - t0 };
    }
    if (ctxRes.timedOut) {
      return {
        provider: 'kubernetes',
        available: true,
        status: 'timeout',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: 'kubectl discovery timed out.',
      };
    }
    if (ctxRes.code !== 0) {
      return {
        provider: 'kubernetes',
        available: true,
        status: 'error',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: redactKubeconfigSecrets(ctxRes.stderr.trim() || 'No accessible kubeconfig context.'),
      };
    }

    const curRes = await runProcess(spec.command, [...prefix, 'config', 'current-context'], Math.min(2500, this.timeoutMs));
    const currentCtx = curRes.code === 0 ? redactKubeconfigSecrets(curRes.stdout.toString('utf8')) : '';
    const contextsOut = redactKubeconfigSecrets(ctxRes.stdout.toString('utf8'));

    // Fetch pod metadata (never secrets, never configmaps, never full kubeconfig)
    const podsRes = await runProcess(
      spec.command,
      [...(prefix), 'get', 'pods', '--all-namespaces', '-o', 'json', '--request-timeout=3s'],
      this.timeoutMs
    );
    const podsStdout = podsRes.code === 0 ? podsRes.stdout.toString('utf8') : '';
    const nodes = parseKubernetesDiscovery(currentCtx, contextsOut, podsStdout);
    return {
      provider: 'kubernetes',
      available: true,
      status: 'ready',
      nodes,
      elapsedMs: Date.now() - t0,
      error: podsRes.code !== 0 && podsRes.stderr.trim()
        ? redactKubeconfigSecrets(podsRes.stderr.trim()).slice(0, 240)
        : undefined,
    };
  }

  private async discoverTailscale(): Promise<InfraProviderDiscoveryResult> {
    const t0 = Date.now();
    const spec = this.getSpec('tailscale');
    const res = await runProcess(
      spec.command,
      [...(spec.prefixArgs ?? []), 'status', '--json'],
      this.timeoutMs
    );
    if (res.enoent) {
      return { provider: 'tailscale', available: false, status: 'not-installed', nodes: [], elapsedMs: Date.now() - t0 };
    }
    if (res.timedOut) {
      return { provider: 'tailscale', available: true, status: 'timeout', nodes: [], elapsedMs: Date.now() - t0, error: 'Tailscale status timed out.' };
    }
    if (res.code !== 0) {
      return {
        provider: 'tailscale',
        available: true,
        status: 'error',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: redactKubeconfigSecrets(res.stderr.trim() || 'Tailscale not connected.'),
      };
    }
    return {
      provider: 'tailscale',
      available: true,
      status: 'ready',
      nodes: parseTailscaleStatusJson(res.stdout.toString('utf8')),
      elapsedMs: Date.now() - t0,
    };
  }

  private async discoverHyperV(): Promise<InfraProviderDiscoveryResult> {
    const t0 = Date.now();
    if (this.platform !== 'win32') {
      return { provider: 'hyperv', available: false, status: 'not-installed', nodes: [], elapsedMs: Date.now() - t0 };
    }
    const res = await this.hyperVRunner(this.timeoutMs);
    if (res.unavailable) {
      return {
        provider: 'hyperv',
        available: false,
        status: 'not-installed',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: res.stderr || 'Hyper-V not installed.',
      };
    }
    if (res.permissionRequired) {
      return {
        provider: 'hyperv',
        available: true,
        status: 'permission-required',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: 'Hyper-V requires Hyper-V Administrators group or elevated session.',
      };
    }
    if (!res.ok) {
      return {
        provider: 'hyperv',
        available: true,
        status: 'error',
        nodes: [],
        elapsedMs: Date.now() - t0,
        error: redactKubeconfigSecrets(res.stderr || 'Hyper-V query failed.'),
      };
    }
    return {
      provider: 'hyperv',
      available: true,
      status: 'ready',
      nodes: parseHyperVVmJson(res.stdout),
      elapsedMs: Date.now() - t0,
    };
  }

  public async discover(): Promise<InfraDiscoverySnapshot> {
    const settled = await Promise.allSettled([
      this.discoverWsl(),
      this.discoverDocker(),
      this.discoverPodman(),
      this.discoverKubernetes(),
      this.discoverTailscale(),
      this.discoverHyperV(),
    ]);
    const ids: InfraProviderId[] = ['wsl', 'docker', 'podman', 'kubernetes', 'tailscale', 'hyperv'];
    const providers: InfraProviderDiscoveryResult[] = settled.map((s, idx) => {
      if (s.status === 'fulfilled') return s.value;
      return {
        provider: ids[idx],
        available: false,
        status: 'error',
        nodes: [],
        elapsedMs: 0,
        error: redactKubeconfigSecrets(s.reason instanceof Error ? s.reason.message : String(s.reason)),
      };
    });
    return {
      scannedAt: new Date().toISOString(),
      providers,
    };
  }

  public async runContainerBulkAction(req: {
    provider: 'docker' | 'podman';
    action: 'start' | 'stop';
    containerIds: string[];
  }): Promise<{ ok: boolean; results: Array<{ containerId: string; ok: boolean; error?: string }> }> {
    const spec = this.getSpec(req.provider);
    const results: Array<{ containerId: string; ok: boolean; error?: string }> = [];
    let allOk = true;
    for (const rawId of req.containerIds) {
      const idCheck = validateInfraIdentifier(rawId, 'container-id');
      if (!idCheck.ok) {
        results.push({ containerId: rawId, ok: false, error: idCheck.error });
        allOk = false;
        continue;
      }
      const res = await runProcess(
        spec.command,
        [...(spec.prefixArgs ?? []), req.action, idCheck.value],
        15_000
      );
      if (res.code === 0) {
        results.push({ containerId: idCheck.value, ok: true });
      } else {
        allOk = false;
        results.push({
          containerId: idCheck.value,
          ok: false,
          error: redactKubeconfigSecrets(res.stderr.trim() || `${req.provider} ${req.action} failed.`),
        });
      }
    }
    return { ok: allOk, results };
  }

  public openInVsCode(
    node: InfraNodeItem,
    remotePath = '/'
  ): { ok: true; uri: string } | { ok: false; code: 'INVALID_NODE' | 'CODE_NOT_FOUND'; error: string } {
    const uriRes = buildVsCodeRemoteUri(node, remotePath);
    if (!uriRes.ok) {
      return { ok: false, code: 'INVALID_NODE', error: uriRes.error };
    }

    let command: string | null = null;
    let prefixArgs: string[] = [];
    if (this.codeBinaryOverride) {
      if (typeof this.codeBinaryOverride === 'string') {
        command = this.codeBinaryOverride;
      } else {
        command = this.codeBinaryOverride.command;
        prefixArgs = this.codeBinaryOverride.prefixArgs ?? [];
      }
    } else {
      command = resolveWindowsCodeExecutable();
    }
    if (!command) {
      return {
        ok: false,
        code: 'CODE_NOT_FOUND',
        error: 'VS Code executable (Code.exe / code) was not found.',
      };
    }

    try {
      const child = spawn(command, [...prefixArgs, '--folder-uri', uriRes.uri], {
        shell: false,
        detached: true,
        windowsHide: false,
        stdio: 'ignore',
      });
      child.unref();
      return { ok: true, uri: uriRes.uri };
    } catch (err) {
      return {
        ok: false,
        code: 'CODE_NOT_FOUND',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
