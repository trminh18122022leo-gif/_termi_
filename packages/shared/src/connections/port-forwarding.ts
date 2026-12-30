/**
 * Pure OpenSSH Port Forwarding (-L / -R / -D), Multi-Hop Jump Host (-J / -F),
 * HTTP/SOCKS5 proxy validators, failure classifier, and bounded reconnect state machine.
 *
 * Zero `node:*` imports — safe in Electron Main, ecosystem packages, renderer, and unit tests.
 */
import type {
  JumpHopSpec,
  PortForwardErrorKind,
  PortForwardMode,
  PortForwardStatus,
  SshProxyConfig,
} from './models.js';

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const SHELL_META_RE = /[;|&$`<>\r\n\0'"\\]/;
const SAFE_HOST_RE = /^[A-Za-z0-9._:[\]-]+$/;
const SAFE_BIND_RE = /^[A-Za-z0-9._:[\]*-]+$/;
const SAFE_USER_RE = /^[A-Za-z0-9._@-]+$/;

export function validatePortNumber(port: number): { ok: true; value: number } | { ok: false; error: string } {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: `Invalid port number: ${String(port)} (expected 1..65535)` };
  }
  return { ok: true, value: port };
}

export function validateBindAddress(
  raw: string
): { ok: true; value: string } | { ok: false; error: string } {
  const val = raw.trim();
  if (!val) return { ok: true, value: '127.0.0.1' };
  if (val.length > 128) return { ok: false, error: 'Bind address is too long.' };
  if (val.startsWith('-')) return { ok: false, error: 'Bind address cannot start with "-".' };
  if (CONTROL_CHAR_RE.test(val) || SHELL_META_RE.test(val) || /\s/.test(val) || val.includes('..')) {
    return { ok: false, error: 'Bind address contains unsafe characters.' };
  }
  if (!SAFE_BIND_RE.test(val)) {
    return { ok: false, error: 'Invalid bind address format.' };
  }
  return { ok: true, value: val };
}

export function isExposedBindAddress(bindAddress: string): boolean {
  const norm = bindAddress.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!norm) return false;
  return norm !== '127.0.0.1' && norm !== 'localhost' && norm !== '::1';
}

export function validateForwardHost(
  raw: string
): { ok: true; value: string } | { ok: false; error: string } {
  const val = raw.trim();
  if (!val) return { ok: false, error: 'Target host is required.' };
  if (val.length > 260) return { ok: false, error: 'Target host is too long.' };
  if (val.startsWith('-')) return { ok: false, error: 'Target host cannot start with "-".' };
  if (CONTROL_CHAR_RE.test(val) || SHELL_META_RE.test(val) || /\s/.test(val) || val.includes('..')) {
    return { ok: false, error: 'Target host contains unsafe characters.' };
  }
  if (!SAFE_HOST_RE.test(val)) {
    return { ok: false, error: 'Invalid target host format.' };
  }
  return { ok: true, value: val };
}

function validateSafePathValue(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const val = raw.trim();
  if (!val) return { ok: false, error: 'Path cannot be empty.' };
  if (val.length > 512) return { ok: false, error: 'Path is too long.' };
  if (CONTROL_CHAR_RE.test(val) || val.startsWith('-')) {
    return { ok: false, error: 'Path contains unsafe characters.' };
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(val)) {
    return { ok: false, error: 'Path traversal (..) is not allowed.' };
  }
  return { ok: true, value: val };
}

function validateUserValue(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const val = raw.trim();
  if (!val) return { ok: true, value: '' };
  if (val.length > 128) return { ok: false, error: 'Username is too long.' };
  if (val.startsWith('-') || CONTROL_CHAR_RE.test(val) || SHELL_META_RE.test(val) || !SAFE_USER_RE.test(val)) {
    return { ok: false, error: 'Username contains unsafe characters.' };
  }
  return { ok: true, value: val };
}

export function validateProxyJumpChain(
  raw: string
): { ok: true; value: string } | { ok: false; error: string } {
  const val = raw.trim();
  if (!val) return { ok: true, value: '' };
  if (val.length > 260) return { ok: false, error: 'ProxyJump chain is too long.' };
  if (val.startsWith('-') || CONTROL_CHAR_RE.test(val) || SHELL_META_RE.test(val)) {
    return { ok: false, error: 'ProxyJump chain contains unsafe characters.' };
  }
  const hops = val.split(',').map((h) => h.trim());
  for (const hop of hops) {
    if (!hop || hop.startsWith('-') || hop.includes('..') || !/^[A-Za-z0-9._:@[\]-]+$/.test(hop)) {
      return { ok: false, error: `Unsafe ProxyJump hop: "${hop}"` };
    }
  }
  return { ok: true, value: hops.join(',') };
}

export function validateSshProxyConfig(
  proxy: SshProxyConfig
): { ok: true } | { ok: false; error: string } {
  if (proxy.type === 'none') return { ok: true };
  const hostRes = validateForwardHost(proxy.host);
  if (!hostRes.ok) return hostRes;
  const portRes = validatePortNumber(proxy.port);
  if (!portRes.ok) return portRes;
  if (proxy.username) {
    const userRes = validateUserValue(proxy.username);
    if (!userRes.ok) return userRes;
  }
  return { ok: true };
}

export function validateJumpHopSpec(
  hop: JumpHopSpec
): { ok: true } | { ok: false; error: string } {
  const hostRes = validateForwardHost(hop.hostName);
  if (!hostRes.ok) return hostRes;
  const portRes = validatePortNumber(hop.port);
  if (!portRes.ok) return portRes;
  if (hop.user) {
    const userRes = validateUserValue(hop.user);
    if (!userRes.ok) return userRes;
  }
  if (hop.identityFile) {
    const idRes = validateSafePathValue(hop.identityFile);
    if (!idRes.ok) return idRes;
  }
  if (hop.certificateFile) {
    const certRes = validateSafePathValue(hop.certificateFile);
    if (!certRes.ok) return certRes;
  }
  return { ok: true };
}

function formatConfigQuotedPath(filePath: string): string {
  const clean = filePath.replace(/[\x00-\x1f\x7f"]/g, '');
  return `"${clean}"`;
}

function formatBracketedBind(bindAddress: string): string {
  const trimmed = bindAddress.trim();
  if (trimmed.includes(':') && !trimmed.startsWith('[')) {
    return `[${trimmed}]`;
  }
  return trimmed;
}

export function formatForwardSpecLabel(spec: {
  mode: PortForwardMode;
  bindAddress?: string;
  localPort: number;
  remoteHost?: string;
  remotePort?: number;
}): string {
  const bind = formatBracketedBind(spec.bindAddress?.trim() || '127.0.0.1');
  if (spec.mode === 'dynamic') {
    return `SOCKS5 ${bind}:${spec.localPort}`;
  }
  if (spec.mode === 'remote') {
    return `R ${bind}:${spec.remotePort ?? spec.localPort} -> ${spec.remoteHost || '127.0.0.1'}:${spec.localPort}`;
  }
  return `L ${bind}:${spec.localPort} -> ${spec.remoteHost || '127.0.0.1'}:${spec.remotePort ?? spec.localPort}`;
}

/**
 * Generates a hardened, user-only temporary OpenSSH `-F` configuration file for
 * multi-hop ProxyJump chains where each hop may use a distinct user/port/key/cert,
 * and/or when routing the first hop through Termi's local loopback HTTP/SOCKS5 bridge.
 *
 * ZERO secrets or passwords are ever written into this config file.
 * ZERO `ProxyCommand` shell strings are emitted.
 */
export function generateJumpHostSshConfig(params: {
  hops: JumpHopSpec[];
  target: JumpHopSpec;
  forwardAgent?: boolean;
  knownHostsFile?: string;
  strictHostKeyChecking?: 'accept-new' | 'yes';
  firstHopBridgePort?: number;
}): { ok: true; configText: string; targetAlias: string } | { ok: false; error: string } {
  for (const hop of params.hops) {
    const chk = validateJumpHopSpec(hop);
    if (!chk.ok) return { ok: false, error: `Invalid jump hop: ${chk.error}` };
  }
  const targetChk = validateJumpHopSpec(params.target);
  if (!targetChk.ok) return { ok: false, error: `Invalid target host: ${targetChk.error}` };

  const strictMode = params.strictHostKeyChecking ?? 'accept-new';
  const fwdAgentValue = params.forwardAgent === true ? 'yes' : 'no';
  const lines: string[] = [
    '# Auto-generated ephemeral Termi SSH config (no secrets, cleaned up on exit)',
  ];

  let knownHostsLine: string | null = null;
  if (params.knownHostsFile && params.knownHostsFile.trim()) {
    const kh = validateSafePathValue(params.knownHostsFile);
    if (!kh.ok) return { ok: false, error: `Invalid knownHostsFile: ${kh.error}` };
    knownHostsLine = `  UserKnownHostsFile ${formatConfigQuotedPath(kh.value)}`;
  }

  const writeHopBlock = (
    alias: string,
    hop: JumpHopSpec,
    proxyJumpAlias?: string,
    bridgePort?: number
  ) => {
    lines.push(`Host ${alias}`);
    if (bridgePort !== undefined) {
      lines.push('  HostName 127.0.0.1');
      lines.push(`  Port ${bridgePort}`);
      lines.push(`  HostKeyAlias ${hop.hostName}`);
    } else {
      lines.push(`  HostName ${hop.hostName}`);
      lines.push(`  Port ${hop.port}`);
    }
    if (hop.user && hop.user.trim()) {
      lines.push(`  User ${hop.user.trim()}`);
    }
    if (hop.identityFile && hop.identityFile.trim()) {
      lines.push(`  IdentityFile ${formatConfigQuotedPath(hop.identityFile.trim())}`);
      lines.push('  IdentitiesOnly yes');
    }
    if (hop.certificateFile && hop.certificateFile.trim()) {
      lines.push(`  CertificateFile ${formatConfigQuotedPath(hop.certificateFile.trim())}`);
    }
    if (proxyJumpAlias) {
      lines.push(`  ProxyJump ${proxyJumpAlias}`);
    }
    lines.push(`  ForwardAgent ${fwdAgentValue}`);
    lines.push(`  StrictHostKeyChecking ${strictMode}`);
    lines.push('  ServerAliveInterval 15');
    lines.push('  ServerAliveCountMax 3');
    if (knownHostsLine) {
      lines.push(knownHostsLine);
    }
    lines.push('');
  };

  let prevAlias: string | undefined;
  for (let i = 0; i < params.hops.length; i += 1) {
    const alias = `termi-hop-${i}`;
    writeHopBlock(alias, params.hops[i], prevAlias, i === 0 ? params.firstHopBridgePort : undefined);
    prevAlias = alias;
  }

  const targetAlias = 'termi-target';
  writeHopBlock(
    targetAlias,
    params.target,
    prevAlias,
    params.hops.length === 0 ? params.firstHopBridgePort : undefined
  );

  return { ok: true, configText: lines.join('\n'), targetAlias };
}

export interface SshTunnelArgsSpec {
  hostName: string;
  port?: number;
  user?: string;
  identityFile?: string;
  certificateFile?: string;
  knownHostsFile?: string;
  mode: PortForwardMode;
  bindAddress?: string;
  localPort: number;
  remoteHost?: string;
  remotePort?: number;
  proxyJump?: string;
  forwardAgent?: boolean;
  configFile?: string;
  targetAlias?: string;
  connectHostOverride?: string;
  connectPortOverride?: number;
  hostKeyAlias?: string;
  batchMode?: boolean;
  verbose?: boolean;
}

/**
 * Builds hardened array arguments for native Windows OpenSSH (`ssh.exe`) port forwarding.
 * ALWAYS returns an array suitable for `spawn(sshBin, args, { shell: false })`.
 * NEVER enables ForwardAgent unless explicitly requested (`forwardAgent === true`).
 */
export function buildSshTunnelArgs(spec: SshTunnelArgsSpec): string[] {
  const bindRes = validateBindAddress(spec.bindAddress ?? '127.0.0.1');
  if (!bindRes.ok) throw new Error(bindRes.error);
  const localPortRes = validatePortNumber(spec.localPort);
  if (!localPortRes.ok) throw new Error(localPortRes.error);

  const args: string[] = [];

  if (spec.configFile && spec.configFile.trim()) {
    const cf = validateSafePathValue(spec.configFile);
    if (!cf.ok) throw new Error(`Invalid SSH config file: ${cf.error}`);
    args.push('-F', cf.value);
  }

  args.push('-N');
  if (spec.verbose !== false) {
    args.push('-v');
  }
  args.push(
    '-o',
    'ExitOnForwardFailure=yes',
    '-o',
    'ServerAliveInterval=15',
    '-o',
    'ServerAliveCountMax=3',
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    spec.forwardAgent === true ? 'ForwardAgent=yes' : 'ForwardAgent=no'
  );

  if (spec.batchMode !== false) {
    args.push('-o', 'BatchMode=yes');
  }

  if (spec.knownHostsFile && spec.knownHostsFile.trim() && !spec.configFile) {
    const kh = validateSafePathValue(spec.knownHostsFile);
    if (!kh.ok) throw new Error(`Invalid UserKnownHostsFile: ${kh.error}`);
    args.push('-o', `UserKnownHostsFile=${kh.value}`);
  }

  if (spec.hostKeyAlias && spec.hostKeyAlias.trim() && !spec.configFile) {
    const hka = validateForwardHost(spec.hostKeyAlias);
    if (!hka.ok) throw new Error(`Invalid HostKeyAlias: ${hka.error}`);
    args.push('-o', `HostKeyAlias=${hka.value}`);
  }

  const bindFmt = formatBracketedBind(bindRes.value);
  if (spec.mode === 'dynamic') {
    args.push('-D', `${bindFmt}:${localPortRes.value}`);
  } else if (spec.mode === 'local') {
    const remoteHostRes = validateForwardHost(spec.remoteHost ?? '127.0.0.1');
    if (!remoteHostRes.ok) throw new Error(`Invalid forward target host: ${remoteHostRes.error}`);
    const remotePortRes = validatePortNumber(spec.remotePort ?? localPortRes.value);
    if (!remotePortRes.ok) throw new Error(`Invalid forward target port: ${remotePortRes.error}`);
    args.push('-L', `${bindFmt}:${localPortRes.value}:${remoteHostRes.value}:${remotePortRes.value}`);
  } else {
    const remoteHostRes = validateForwardHost(spec.remoteHost ?? '127.0.0.1');
    if (!remoteHostRes.ok) throw new Error(`Invalid reverse forward target host: ${remoteHostRes.error}`);
    const remotePortRes = validatePortNumber(spec.remotePort ?? localPortRes.value);
    if (!remotePortRes.ok) throw new Error(`Invalid reverse forward remote port: ${remotePortRes.error}`);
    args.push('-R', `${bindFmt}:${remotePortRes.value}:${remoteHostRes.value}:${localPortRes.value}`);
  }

  if (spec.configFile && spec.configFile.trim()) {
    const alias = spec.targetAlias?.trim() || 'termi-target';
    const aliasChk = validateForwardHost(alias);
    if (!aliasChk.ok) throw new Error(`Invalid SSH target alias: ${aliasChk.error}`);
    args.push(aliasChk.value);
    return args;
  }

  const destHostRes = validateForwardHost(spec.connectHostOverride ?? spec.hostName);
  if (!destHostRes.ok) throw new Error(destHostRes.error);

  const portValue = spec.connectPortOverride ?? spec.port ?? 22;
  const portRes = validatePortNumber(portValue);
  if (!portRes.ok) throw new Error(portRes.error);
  args.push('-p', String(portRes.value));

  if (spec.identityFile && spec.identityFile.trim()) {
    const idRes = validateSafePathValue(spec.identityFile);
    if (!idRes.ok) throw new Error(`Invalid IdentityFile: ${idRes.error}`);
    args.push('-i', idRes.value, '-o', 'IdentitiesOnly=yes');
  }

  if (spec.certificateFile && spec.certificateFile.trim()) {
    const certRes = validateSafePathValue(spec.certificateFile);
    if (!certRes.ok) throw new Error(`Invalid CertificateFile: ${certRes.error}`);
    args.push('-o', `CertificateFile=${certRes.value}`);
  }

  if (spec.proxyJump && spec.proxyJump.trim()) {
    const pjRes = validateProxyJumpChain(spec.proxyJump);
    if (!pjRes.ok) throw new Error(pjRes.error);
    args.push('-J', pjRes.value);
  }

  let destination = destHostRes.value;
  if (spec.user && spec.user.trim()) {
    const userRes = validateUserValue(spec.user);
    if (!userRes.ok) throw new Error(userRes.error);
    destination = `${userRes.value}@${destHostRes.value}`;
  }
  args.push(destination);
  return args;
}

export function classifySshTunnelFailure(stderr: string, exitCode: number | null): PortForwardErrorKind {
  const s = stderr.toLowerCase();
  if (
    s.includes('address already in use') ||
    s.includes('eaddrinuse') ||
    s.includes('cannot listen to port') ||
    s.includes('could not request local forwarding') ||
    s.includes('remote port forwarding failed') ||
    s.includes('forwarding failed')
  ) {
    return 'port-in-use';
  }
  if (
    s.includes('remote host identification has changed') ||
    s.includes('host key verification failed')
  ) {
    return 'host-key-failed';
  }
  if (
    s.includes('permission denied (') ||
    s.includes('too many authentication failures') ||
    s.includes('no more authentication methods') ||
    s.includes('load key') ||
    s.includes('publickey') && s.includes('denied')
  ) {
    return 'auth-failed';
  }
  if (s.includes('socks5') || s.includes('http connect') || s.includes('proxy auth')) {
    return 'proxy-failed';
  }
  if (
    s.includes('connection refused') ||
    s.includes('connection timed out') ||
    s.includes('no route to host') ||
    s.includes('could not resolve hostname')
  ) {
    return 'connection-refused';
  }
  if (
    s.includes('connection reset') ||
    s.includes('broken pipe') ||
    s.includes('client_loop: send disconnect') ||
    s.includes('connection closed by') ||
    exitCode === 255
  ) {
    return 'network-dropped';
  }
  return 'unknown';
}

const NON_RETRYABLE_ERROR_KINDS = new Set<PortForwardErrorKind>([
  'auth-failed',
  'port-in-use',
  'host-key-failed',
  'config-invalid',
]);

export class TunnelReconnectStateMachine {
  private status: PortForwardStatus = 'stopped';
  private attempts = 0;
  private lastErrorKind: PortForwardErrorKind | null = null;
  private nextRetryDelayMs: number | null = null;

  constructor(
    private readonly maxAttempts = 5,
    private readonly baseDelayMs = 1000,
    private readonly maxDelayMs = 16_000
  ) {}

  public getState(): {
    status: PortForwardStatus;
    attempts: number;
    maxAttempts: number;
    nextRetryDelayMs: number | null;
    lastErrorKind: PortForwardErrorKind | null;
  } {
    return {
      status: this.status,
      attempts: this.attempts,
      maxAttempts: this.maxAttempts,
      nextRetryDelayMs: this.nextRetryDelayMs,
      lastErrorKind: this.lastErrorKind,
    };
  }

  public onStarting(): void {
    this.status = 'starting';
    this.nextRetryDelayMs = null;
  }

  public onActive(): void {
    this.status = 'active';
    this.attempts = 0;
    this.lastErrorKind = null;
    this.nextRetryDelayMs = null;
  }

  public onStopped(): void {
    this.status = 'stopped';
    this.attempts = 0;
    this.lastErrorKind = null;
    this.nextRetryDelayMs = null;
  }

  public onFailure(
    errorKind: PortForwardErrorKind,
    autoReconnect: boolean
  ): { shouldRetry: boolean; nextStatus: PortForwardStatus; delayMs: number | null } {
    this.lastErrorKind = errorKind;

    if (!autoReconnect || NON_RETRYABLE_ERROR_KINDS.has(errorKind)) {
      this.status = 'error';
      this.nextRetryDelayMs = null;
      return { shouldRetry: false, nextStatus: 'error', delayMs: null };
    }

    if (this.attempts >= this.maxAttempts) {
      this.status = 'error';
      this.nextRetryDelayMs = null;
      return { shouldRetry: false, nextStatus: 'error', delayMs: null };
    }

    const delayMs = Math.min(this.maxDelayMs, this.baseDelayMs * Math.pow(2, this.attempts));
    this.attempts += 1;
    this.status = 'reconnecting';
    this.nextRetryDelayMs = delayMs;
    return { shouldRetry: true, nextStatus: 'reconnecting', delayMs };
  }
}
