/**
 * Infrastructure Connection Hub Contracts, Strict Validators, Kubeconfig Redactor,
 * Pure Parsers (WSL UTF-16LE, Docker/Compose, Podman, Kubernetes, Tailscale, Hyper-V),
 * Shell Command & VS Code Remote URI Builders, and Raw-Shell File Listing Parser.
 *
 * Zero `node:*` imports — safe in Electron Main, ecosystem packages, renderer, and unit tests.
 */
import { z } from 'zod';
import { redactMcpSecrets } from '../security/mcp-output-sanitizer.js';
import type { SftpEntryItem } from './sftp-models.js';

export const InfraProviderIdSchema = z.enum([
  'wsl',
  'docker',
  'podman',
  'kubernetes',
  'tailscale',
  'hyperv',
]);
export type InfraProviderId = z.infer<typeof InfraProviderIdSchema>;

export const InfraTargetStatusSchema = z.enum(['running', 'stopped', 'unknown']);
export type InfraTargetStatus = z.infer<typeof InfraTargetStatusSchema>;

export const InfraProviderStateSchema = z.enum([
  'ready',
  'not-installed',
  'permission-required',
  'timeout',
  'error',
]);
export type InfraProviderState = z.infer<typeof InfraProviderStateSchema>;

export interface InfraNodeItem {
  id: string;
  provider: InfraProviderId;
  groupName: string; // e.g., Compose project, Pod name, K8s context/namespace, 'Standalone', 'Distros', 'Peers', 'VMs'
  name: string;
  subtitle?: string;
  status: InfraTargetStatus;
  rawState?: string;
  isDefault?: boolean;
  wslVersion?: number;
  containerId?: string;
  image?: string;
  kubeContext?: string;
  kubeNamespace?: string;
  kubePod?: string;
  kubeContainer?: string;
  tailscaleHost?: string;
  tailscaleIp?: string;
  tailscaleSsh?: boolean;
  osName?: string;
  vmName?: string;
  vmId?: string;
  supportsRawFiles: boolean;
  supportsVsCode: boolean;
  supportsStartStop: boolean;
}

export interface InfraProviderDiscoveryResult {
  provider: InfraProviderId;
  available: boolean;
  status: InfraProviderState;
  nodes: InfraNodeItem[];
  elapsedMs: number;
  error?: string;
}

export interface InfraDiscoverySnapshot {
  scannedAt: string;
  providers: InfraProviderDiscoveryResult[];
}

export const RawShellTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('docker'),
    containerId: z.string().min(1).max(128),
  }),
  z.object({
    kind: z.literal('podman'),
    containerId: z.string().min(1).max(128),
  }),
  z.object({
    kind: z.literal('wsl'),
    distro: z.string().min(1).max(128),
  }),
]);
export type RawShellTarget = z.infer<typeof RawShellTargetSchema>;

export const EphemeralPathScriptItemSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(48),
  content: z.string().min(1).max(32_768),
  enabled: z.boolean().default(true),
  description: z.string().max(160).optional(),
});
export type EphemeralPathScriptItem = z.infer<typeof EphemeralPathScriptItemSchema>;

export const EphemeralPathScriptsConfigSchema = z.object({
  enabled: z.boolean().default(false),
  position: z.enum(['prepend', 'append']).default('prepend'),
  scripts: z.array(EphemeralPathScriptItemSchema).max(32).default([]),
});
export type EphemeralPathScriptsConfig = z.infer<typeof EphemeralPathScriptsConfigSchema>;

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f-\x9f]/;
const INFRA_UNSAFE_CHARS_RE = /[;|&$`<>'"\\]/;
const SCRIPT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

/**
 * Validates identifiers passed to `wsl`, `docker`, `podman`, `kubectl`, `tailscale`, `Hyper-V`.
 * Strictly rejects leading `-`, control chars, shell metacharacters, and `..` traversal.
 */
export function validateInfraIdentifier(
  rawValue: string,
  kind: string
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    return { ok: false, error: `Invalid ${kind}: value is required.` };
  }
  if (rawValue.length > 160) {
    return { ok: false, error: `Invalid ${kind}: value is too long.` };
  }
  if (CONTROL_CHAR_RE.test(rawValue)) {
    return { ok: false, error: `Invalid ${kind}: control characters are forbidden.` };
  }
  const value = rawValue.trim();
  if (value.startsWith('-')) {
    return { ok: false, error: `Invalid ${kind}: leading "-" is forbidden (argument injection guard).` };
  }
  if (INFRA_UNSAFE_CHARS_RE.test(value) || value.includes('..') || /\s/.test(value)) {
    // Allow spaces only in Hyper-V VM names
    if (kind === 'vm-name' && !INFRA_UNSAFE_CHARS_RE.test(value) && !value.includes('..')) {
      return { ok: true, value };
    }
    return { ok: false, error: `Invalid ${kind}: forbidden character detected.` };
  }
  return { ok: true, value };
}

export function validateEphemeralScriptName(
  rawName: string
): { ok: true; value: string } | { ok: false; error: string } {
  const name = (rawName ?? '').trim();
  if (!SCRIPT_NAME_RE.test(name) || name.includes('..')) {
    return {
      ok: false,
      error: 'Script name must match /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/ without "..".',
    };
  }
  return { ok: true, value: name };
}

/**
 * Scrubs Kubernetes kubeconfig credentials & tokens before returning any text to IPC, UI, or logs.
 */
export function redactKubeconfigSecrets(input: string): string {
  if (!input) return input;
  let out = input;
  const k8sFields = [
    'client-key-data',
    'client-certificate-data',
    'certificate-authority-data',
    'client-key',
    'client-certificate',
    'id-token',
    'refresh-token',
    'token',
    'password',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
  ];
  for (const field of k8sFields) {
    const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // YAML/text style: `field: <value>` or `"field": "<value>"`
    const reYaml = new RegExp(`(["']?${escaped}["']?\\s*[:=]\\s*)(["']?)([^\\s"',}\\r\\n]+)\\2`, 'gi');
    out = out.replace(reYaml, '$1[REDACTED_KUBE_SECRET]');
  }
  return redactMcpSecrets(out);
}

// --- 1. WSL2 Parser (handles Windows UTF-16LE + BOM + NUL-spaced output) ---
export function decodeWslOutput(input: Uint8Array | string): string {
  if (typeof input === 'string') {
    return input.replace(/^\uFEFF/, '').replace(/\0/g, '');
  }
  if (input.byteLength === 0) return '';
  // Detect UTF-16LE BOM or alternating NUL bytes emitted by wsl.exe on Windows
  let looksUtf16Le = false;
  if (input.byteLength >= 2 && input[0] === 0xff && input[1] === 0xfe) {
    looksUtf16Le = true;
  } else if (input.byteLength >= 4) {
    let oddNulls = 0;
    const sample = Math.min(input.byteLength, 64);
    for (let i = 1; i < sample; i += 2) {
      if (input[i] === 0) oddNulls += 1;
    }
    looksUtf16Le = oddNulls >= Math.floor(sample / 4);
  }
  if (looksUtf16Le) {
    const slice = input.byteLength >= 2 && input[0] === 0xff && input[1] === 0xfe ? input.subarray(2) : input;
    return new TextDecoder('utf-16le', { fatal: false }).decode(slice).replace(/\0/g, '');
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(input).replace(/^\uFEFF/, '').replace(/\0/g, '');
}

export function parseWslListVerbose(input: Uint8Array | string): InfraNodeItem[] {
  const text = decodeWslOutput(input);
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
  const nodes: InfraNodeItem[] = [];

  for (const raw of lines) {
    // Skip header line (`NAME  STATE  VERSION`)
    if (/^\s*\*?\s*NAME\s+STATE\s+VERSION\s*$/i.test(raw)) continue;
    const m = /^\s*(\*)?\s*(\S+)\s+(\S+)\s+(\d+)\s*$/.exec(raw);
    if (!m) continue;
    const isDefault = Boolean(m[1]);
    const name = m[2];
    const rawState = m[3];
    const version = Number.parseInt(m[4], 10);
    const vChk = validateInfraIdentifier(name, 'wsl-distro');
    if (!vChk.ok) continue;

    const lowerState = rawState.toLowerCase();
    const status: InfraTargetStatus =
      lowerState === 'running' ? 'running' : lowerState === 'stopped' ? 'stopped' : 'unknown';

    nodes.push({
      id: `wsl:${name}`,
      provider: 'wsl',
      groupName: 'Distros',
      name,
      subtitle: `WSL ${version}${isDefault ? ' · default' : ''}`,
      status,
      rawState,
      isDefault,
      wslVersion: version,
      supportsRawFiles: status === 'running' && name.toLowerCase() !== 'docker-desktop',
      supportsVsCode: name.toLowerCase() !== 'docker-desktop',
      supportsStartStop: false,
    });
  }
  return nodes;
}

// --- 2. Docker & Docker Compose Parser ---
function parseDockerLabels(labelsRaw: unknown): Record<string, string> {
  const map: Record<string, string> = {};
  if (!labelsRaw) return map;
  if (typeof labelsRaw === 'object' && !Array.isArray(labelsRaw)) {
    for (const [k, v] of Object.entries(labelsRaw as Record<string, unknown>)) {
      map[k] = String(v ?? '');
    }
    return map;
  }
  if (typeof labelsRaw === 'string') {
    for (const pair of labelsRaw.split(',')) {
      const idx = pair.indexOf('=');
      if (idx > 0) {
        map[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
      }
    }
  }
  return map;
}

function parseJsonObjectsOrArray(stdout: string): Array<Record<string, unknown>> {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed);
      return Array.isArray(arr) ? arr.filter((x) => x && typeof x === 'object') : [];
    } catch {
      return [];
    }
  }
  const out: Array<Record<string, unknown>> = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || !l.startsWith('{')) continue;
    try {
      const obj = JSON.parse(l);
      if (obj && typeof obj === 'object') out.push(obj as Record<string, unknown>);
    } catch {}
  }
  return out;
}

export function parseDockerPsJsonLines(stdout: string): InfraNodeItem[] {
  const rows = parseJsonObjectsOrArray(stdout);
  const nodes: InfraNodeItem[] = [];
  for (const r of rows) {
    const id = String(r.ID ?? r.Id ?? '').trim();
    const namesRaw = String(r.Names ?? r.Name ?? id).trim().replace(/^\/+/, '');
    const name = namesRaw.split(',')[0].trim() || id.slice(0, 12);
    if (!id || !validateInfraIdentifier(id, 'container-id').ok) continue;

    const image = String(r.Image ?? '').trim();
    const rawState = String(r.State ?? r.Status ?? '').trim();
    const lowerState = rawState.toLowerCase();
    const status: InfraTargetStatus =
      lowerState === 'running' || lowerState.startsWith('up ')
        ? 'running'
        : lowerState === 'exited' || lowerState === 'created' || lowerState === 'stopped' || lowerState.startsWith('exited')
          ? 'stopped'
          : 'unknown';

    const labels = parseDockerLabels(r.Labels);
    const composeProject = labels['com.docker.compose.project']?.trim();
    const groupName = composeProject ? `Compose: ${composeProject}` : 'Standalone';

    nodes.push({
      id: `docker:${id}`,
      provider: 'docker',
      groupName,
      name,
      subtitle: image || id.slice(0, 12),
      status,
      rawState,
      containerId: id,
      image,
      supportsRawFiles: status === 'running',
      supportsVsCode: status === 'running',
      supportsStartStop: true,
    });
  }
  return nodes;
}

// --- 3. Podman Parser ---
export function parsePodmanPsJson(stdout: string): InfraNodeItem[] {
  const rows = parseJsonObjectsOrArray(stdout);
  const nodes: InfraNodeItem[] = [];
  for (const r of rows) {
    const id = String(r.Id ?? r.ID ?? '').trim();
    const namesField = r.Names;
    const name = Array.isArray(namesField)
      ? String(namesField[0] ?? id.slice(0, 12))
      : String(namesField ?? r.Name ?? id.slice(0, 12)).trim();
    if (!id || !validateInfraIdentifier(id, 'container-id').ok) continue;

    const image = String(r.Image ?? '').trim();
    const rawState = String(r.State ?? r.Status ?? '').trim();
    const lowerState = rawState.toLowerCase();
    const status: InfraTargetStatus =
      lowerState === 'running' || lowerState.startsWith('up ')
        ? 'running'
        : lowerState === 'exited' || lowerState === 'created' || lowerState === 'stopped'
          ? 'stopped'
          : 'unknown';

    const labels = parseDockerLabels(r.Labels);
    const podName = String(r.PodName ?? '').trim() || labels['com.docker.compose.project']?.trim();
    const groupName = podName ? `Pod: ${podName}` : 'Standalone';

    nodes.push({
      id: `podman:${id}`,
      provider: 'podman',
      groupName,
      name,
      subtitle: image || id.slice(0, 12),
      status,
      rawState,
      containerId: id,
      image,
      supportsRawFiles: status === 'running',
      supportsVsCode: status === 'running',
      supportsStartStop: true,
    });
  }
  return nodes;
}

// --- 4. Kubernetes Parser (strict safe metadata allowlist ONLY — zero secrets) ---
export function parseKubernetesDiscovery(
  currentContextRaw: string,
  contextsStdout: string,
  podsJsonStdout: string
): InfraNodeItem[] {
  const currentContext = currentContextRaw.trim();
  const safeCurrent = currentContext && validateInfraIdentifier(currentContext, 'k8s-context').ok
    ? currentContext
    : 'default';

  const nodes: InfraNodeItem[] = [];
  const contextNames = contextsStdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && validateInfraIdentifier(s, 'k8s-context').ok);

  // Try parsing pods JSON; strictly extract metadata fields ONLY (never env, annotations, secrets)
  if (podsJsonStdout.trim()) {
    try {
      const parsed = JSON.parse(podsJsonStdout) as {
        items?: Array<{
          metadata?: { name?: string; namespace?: string };
          spec?: { containers?: Array<{ name?: string }> };
          status?: { phase?: string };
        }>;
      };
      for (const pod of parsed.items ?? []) {
        const podName = String(pod.metadata?.name ?? '').trim();
        const ns = String(pod.metadata?.namespace ?? 'default').trim();
        const phase = String(pod.status?.phase ?? 'Unknown').trim();
        if (!podName || !validateInfraIdentifier(podName, 'k8s-pod').ok) continue;
        if (!validateInfraIdentifier(ns, 'k8s-namespace').ok) continue;
        const lower = phase.toLowerCase();
        const status: InfraTargetStatus =
          lower === 'running' ? 'running' : lower === 'failed' || lower === 'succeeded' ? 'stopped' : 'unknown';
        const containers = (pod.spec?.containers ?? [])
          .map((c) => String(c.name ?? '').trim())
          .filter((c) => c && validateInfraIdentifier(c, 'k8s-container').ok);
        const list = containers.length > 0 ? containers : ['main'];

        for (const container of list) {
          nodes.push({
            id: `k8s:${safeCurrent}:${ns}:${podName}:${container}`,
            provider: 'kubernetes',
            groupName: `${safeCurrent} / ${ns}`,
            name: `${podName} (${container})`,
            subtitle: `phase: ${phase}`,
            status,
            rawState: phase,
            kubeContext: safeCurrent,
            kubeNamespace: ns,
            kubePod: podName,
            kubeContainer: container,
            supportsRawFiles: false,
            supportsVsCode: status === 'running',
            supportsStartStop: false,
          });
        }
      }
    } catch {
      // Ignore malformed pods JSON safely
    }
  }

  // If no pods were returned, still expose discovered context names as safe metadata nodes
  if (nodes.length === 0) {
    for (const ctx of contextNames) {
      nodes.push({
        id: `k8s-ctx:${ctx}`,
        provider: 'kubernetes',
        groupName: 'Contexts',
        name: ctx,
        subtitle: ctx === safeCurrent ? 'current context' : 'context',
        status: 'unknown',
        kubeContext: ctx,
        isDefault: ctx === safeCurrent,
        supportsRawFiles: false,
        supportsVsCode: false,
        supportsStartStop: false,
      });
    }
  }
  return nodes;
}

// --- 5. Tailscale Parser ---
export function parseTailscaleStatusJson(stdout: string): InfraNodeItem[] {
  if (!stdout.trim()) return [];
  try {
    const data = JSON.parse(stdout) as {
      Peer?: Record<
        string,
        {
          HostName?: string;
          DNSName?: string;
          TailscaleIPs?: string[];
          Online?: boolean;
          OS?: string;
          CapMap?: Record<string, unknown>;
          SSH_HostKeys?: unknown[];
        }
      >;
    };
    const nodes: InfraNodeItem[] = [];
    for (const [peerKey, peer] of Object.entries(data.Peer ?? {})) {
      const dns = String(peer.DNSName ?? '').replace(/\.$/, '').trim();
      const host = String(peer.HostName ?? dns ?? peerKey.slice(0, 12)).trim();
      const ip = Array.isArray(peer.TailscaleIPs) && peer.TailscaleIPs.length > 0 ? String(peer.TailscaleIPs[0]) : '';
      const target = dns || ip || host;
      if (!target || !validateInfraIdentifier(target, 'tailscale-host').ok) continue;

      const online = Boolean(peer.Online);
      const hasSsh = Boolean(
        (peer.SSH_HostKeys && peer.SSH_HostKeys.length > 0) ||
          (peer.CapMap && 'ssh' in peer.CapMap)
      );
      nodes.push({
        id: `tailscale:${peerKey.slice(0, 16)}`,
        provider: 'tailscale',
        groupName: 'Peers',
        name: host,
        subtitle: [ip, peer.OS, hasSsh ? 'Tailscale SSH' : ''].filter(Boolean).join(' · '),
        status: online ? 'running' : 'stopped',
        rawState: online ? 'online' : 'offline',
        tailscaleHost: target,
        tailscaleIp: ip || undefined,
        tailscaleSsh: hasSsh,
        osName: peer.OS,
        supportsRawFiles: false,
        supportsVsCode: online,
        supportsStartStop: false,
      });
    }
    return nodes;
  } catch {
    return [];
  }
}

// --- 6. Hyper-V Parser ---
export function parseHyperVVmJson(stdout: string): InfraNodeItem[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const nodes: InfraNodeItem[] = [];
    for (const raw of arr) {
      if (!raw || typeof raw !== 'object') continue;
      const vm = raw as { Name?: string; Id?: string; State?: string | number; Version?: string };
      const vmName = String(vm.Name ?? '').trim();
      if (!vmName || !validateInfraIdentifier(vmName, 'vm-name').ok) continue;
      const rawState = String(vm.State ?? 'Unknown');
      const lower = rawState.toLowerCase();
      // Hyper-V VMState enum: 2 = Running, 3 = Off
      const status: InfraTargetStatus =
        lower === 'running' || lower === '2'
          ? 'running'
          : lower === 'off' || lower === 'saved' || lower === 'paused' || lower === '3'
            ? 'stopped'
            : 'unknown';

      nodes.push({
        id: `hyperv:${vm.Id ?? vmName}`,
        provider: 'hyperv',
        groupName: 'Virtual Machines',
        name: vmName,
        subtitle: `Hyper-V ${vm.Version ?? ''}`.trim(),
        status,
        rawState,
        vmName,
        vmId: vm.Id ? String(vm.Id) : undefined,
        supportsRawFiles: false,
        supportsVsCode: false,
        supportsStartStop: false,
      });
    }
    return nodes;
  } catch {
    return [];
  }
}

// --- Shell Command & VS Code Remote URI Builders ---
export function buildInfraShellCommand(
  node: InfraNodeItem
): { ok: true; command: string[] } | { ok: false; error: string } {
  if (node.provider === 'wsl') {
    const v = validateInfraIdentifier(node.name, 'wsl-distro');
    if (!v.ok) return v;
    return { ok: true, command: ['wsl.exe', '-d', v.value] };
  }
  if (node.provider === 'docker' || node.provider === 'podman') {
    const bin = node.provider === 'docker' ? 'docker' : 'podman';
    const v = validateInfraIdentifier(node.containerId ?? '', 'container-id');
    if (!v.ok) return v;
    return {
      ok: true,
      command: [bin, 'exec', '-it', v.value, '/bin/sh', '-c', 'command -v bash >/dev/null 2>&1 && exec bash || exec sh'],
    };
  }
  if (node.provider === 'kubernetes') {
    if (!node.kubePod || !node.kubeNamespace || !node.kubeContext) {
      return { ok: false, error: 'Kubernetes pod metadata is incomplete.' };
    }
    const c = validateInfraIdentifier(node.kubeContext, 'k8s-context');
    const n = validateInfraIdentifier(node.kubeNamespace, 'k8s-namespace');
    const p = validateInfraIdentifier(node.kubePod, 'k8s-pod');
    const ctr = validateInfraIdentifier(node.kubeContainer ?? 'main', 'k8s-container');
    if (!c.ok) return c;
    if (!n.ok) return n;
    if (!p.ok) return p;
    if (!ctr.ok) return ctr;
    return {
      ok: true,
      command: ['kubectl', '--context', c.value, '-n', n.value, 'exec', '-it', p.value, '-c', ctr.value, '--', '/bin/sh'],
    };
  }
  if (node.provider === 'tailscale') {
    const h = validateInfraIdentifier(node.tailscaleHost ?? node.tailscaleIp ?? node.name, 'tailscale-host');
    if (!h.ok) return h;
    if (node.tailscaleSsh) {
      return { ok: true, command: ['tailscale', 'ssh', h.value] };
    }
    return { ok: true, command: ['ssh', h.value] };
  }
  // Hyper-V PowerShell Direct (no silent UAC elevation)
  const vm = validateInfraIdentifier(node.vmName ?? node.name, 'vm-name');
  if (!vm.ok) return vm;
  const escapedVm = vm.value.replace(/'/g, "''");
  return {
    ok: true,
    command: ['powershell.exe', '-NoExit', '-Command', `Enter-PSSession -VMName '${escapedVm}'`],
  };
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function buildVsCodeRemoteUri(
  node: InfraNodeItem,
  remotePath = '/'
): { ok: true; uri: string } | { ok: false; error: string } {
  const cleanPath = remotePath.startsWith('/') ? remotePath : `/${remotePath}`;
  if (CONTROL_CHAR_RE.test(cleanPath) || cleanPath.includes('..')) {
    return { ok: false, error: 'Invalid remote folder path for VS Code URI.' };
  }
  const encodedPath = cleanPath
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');

  if (node.provider === 'wsl') {
    const v = validateInfraIdentifier(node.name, 'wsl-distro');
    if (!v.ok) return v;
    return { ok: true, uri: `vscode-remote://wsl+${encodeURIComponent(v.value)}${encodedPath}` };
  }
  if (node.provider === 'docker' || node.provider === 'podman') {
    const v = validateInfraIdentifier(node.containerId ?? '', 'container-id');
    if (!v.ok) return v;
    const jsonBytes = new TextEncoder().encode(JSON.stringify({ containerName: v.value }));
    return { ok: true, uri: `vscode-remote://attached-container+${bytesToHex(jsonBytes)}${encodedPath}` };
  }
  if (node.provider === 'kubernetes') {
    if (!node.kubePod || !node.kubeNamespace || !node.kubeContext) {
      return { ok: false, error: 'Kubernetes pod metadata is incomplete.' };
    }
    const payload = JSON.stringify({
      context: node.kubeContext,
      namespace: node.kubeNamespace,
      pod: node.kubePod,
      container: node.kubeContainer ?? '',
    });
    const jsonBytes = new TextEncoder().encode(payload);
    return { ok: true, uri: `vscode-remote://k8s-container+${bytesToHex(jsonBytes)}${encodedPath}` };
  }
  if (node.provider === 'tailscale') {
    const h = validateInfraIdentifier(node.tailscaleHost ?? node.tailscaleIp ?? node.name, 'tailscale-host');
    if (!h.ok) return h;
    return { ok: true, uri: `vscode-remote://ssh-remote+${encodeURIComponent(h.value)}${encodedPath}` };
  }
  return { ok: false, error: `VS Code Remote URI is not supported for provider "${node.provider}".` };
}

/**
 * Parses `ls -la --full-time` / GNU/BusyBox `ls -la` output from raw shell exec
 * while preserving Unicode Vietnamese filenames, spaces, and symlink targets.
 */
export function parseRawShellLsOutput(stdout: string, baseDir: string): SftpEntryItem[] {
  const normBase = baseDir === '/' ? '' : baseDir.replace(/\/+$/, '');
  const entries: SftpEntryItem[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith('total ')) continue;
    // Match GNU `--full-time`: perms links owner group size YYYY-MM-DD HH:MM:SS(.frac) tz name
    const fullMatch = /^([dlcbps-][rwxstST-]{9}[+@.]?)\s+\d+\s+\S+\s+\S+\s+(\d+)\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s+[+-]\d{4})?)\s+(.+)$/.exec(line);
    // Fallback BusyBox / classic `ls -la`: perms links owner group size Mon DD HH:MM/YYYY name
    const stdMatch = !fullMatch
      ? /^([dlcbps-][rwxstST-]{9}[+@.]?)\s+\d+\s+\S+\s+\S+\s+(\d+)\s+([A-Z][a-z]{2}\s+\d{1,2}\s+[\d:]{4,5})\s+(.+)$/.exec(line)
      : null;
    const match = fullMatch ?? stdMatch;
    if (!match) continue;

    const permissions = match[1];
    const size = Number.parseInt(match[2], 10) || 0;
    const mtime = match[3];
    const nameField = match[4];
    const isSymlink = permissions.startsWith('l');
    const isDir = permissions.startsWith('d');

    let name = nameField;
    let symlinkTarget: string | undefined;
    if (isSymlink) {
      const arrow = nameField.indexOf(' -> ');
      if (arrow > 0) {
        name = nameField.slice(0, arrow);
        symlinkTarget = nameField.slice(arrow + 4);
      }
    }
    if (!name || name === '.' || name === '..') continue;
    entries.push({
      name,
      path: `${normBase}/${name}` || `/${name}`,
      isDir,
      isSymlink,
      symlinkTarget,
      size,
      permissions,
      mtime,
    });
  }
  return entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}
