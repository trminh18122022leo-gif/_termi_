/**
 * Resilient SSH Session State Machine & Safe SSH Command Builder.
 * Pure browser + Node ES (zero `node:*` imports).
 */

export type SshEnvTag = 'prod' | 'staging' | 'dev' | 'default';
export type SshConnectionState = 'connected' | 'degraded' | 'reconnecting' | 'offline';

export interface SshSessionContext {
  host: string;
  hostName?: string;
  user?: string;
  port?: string;
  identityFile?: string;
  certificateFile?: string;
  fido2KeyPath?: string;
  knownHostsFile?: string;
  connectionHostId?: string;
  tag: SshEnvTag;
  folder?: string;
  tmuxAttach?: boolean;
  connectionState: SshConnectionState;
  reconnectAttempts: number;
}

export class ResilientSessionStateMachine {
  private state: SshConnectionState = 'connected';
  private attempts = 0;
  private lastExitCode: number | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly maxAttempts = 5,
    private readonly baseDelayMs = 1000,
    private readonly maxDelayMs = 30_000
  ) {}

  public getState(): {
    state: SshConnectionState;
    attempts: number;
    maxAttempts: number;
    nextDelayMs: number | null;
    lastExitCode: number | null;
    lastError: string | null;
  } {
    const canRetry = this.attempts < this.maxAttempts;
    return {
      state: this.state,
      attempts: this.attempts,
      maxAttempts: this.maxAttempts,
      nextDelayMs: canRetry
        ? Math.min(this.maxDelayMs, this.baseDelayMs * Math.pow(2, this.attempts))
        : null,
      lastExitCode: this.lastExitCode,
      lastError: this.lastError,
    };
  }

  public onConnected(): SshConnectionState {
    this.state = 'connected';
    this.attempts = 0;
    this.lastExitCode = null;
    this.lastError = null;
    return this.state;
  }

  public onDisconnect(exitCode: number | null, reason?: string): {
    state: SshConnectionState;
    shouldRetry: boolean;
    delayMs: number | null;
  } {
    this.lastExitCode = exitCode;
    this.lastError = reason ?? null;

    // Exit code 0 means user cleanly ran `exit` / `logout`
    if (exitCode === 0) {
      this.state = 'offline';
      return { state: this.state, shouldRetry: false, delayMs: null };
    }

    if (this.attempts >= this.maxAttempts) {
      this.state = 'offline';
      return { state: this.state, shouldRetry: false, delayMs: null };
    }

    const delayMs = Math.min(this.maxDelayMs, this.baseDelayMs * Math.pow(2, this.attempts));
    this.attempts += 1;
    this.state = 'reconnecting';
    return { state: this.state, shouldRetry: true, delayMs };
  }

  public onSystemResume(): { shouldProbeReconnect: boolean; state: SshConnectionState } {
    if (this.state === 'connected') {
      this.state = 'degraded';
      return { shouldProbeReconnect: true, state: this.state };
    }
    if (this.state === 'offline' && this.lastExitCode === 255) {
      this.attempts = 0;
      this.state = 'reconnecting';
      return { shouldProbeReconnect: true, state: this.state };
    }
    return { shouldProbeReconnect: this.state === 'reconnecting', state: this.state };
  }

  public reset(): void {
    this.state = 'connected';
    this.attempts = 0;
    this.lastExitCode = null;
    this.lastError = null;
  }
}

const SAFE_SSH_VALUE_RE = /^[A-Za-z0-9._:@%/-]+$/;

function isSafeSshArg(value: string): boolean {
  if (!value || value.length > 260) return false;
  if (value.startsWith('-')) return false;
  if (/[\x00-\x1f\x7f\s'"`;|$&<>]/.test(value)) return false;
  return SAFE_SSH_VALUE_RE.test(value);
}

/**
 * Builds hardened OpenSSH CLI arguments for launching an interactive SSH PTY session.
 * Never disables StrictHostKeyChecking, never enables ForwardAgent, rejects unsafe values.
 */
export function buildSshConnectArgs(profile: {
  host: string;
  hostName?: string;
  user?: string;
  port?: string;
  identityFile?: string;
  certificateFile?: string;
  fido2KeyPath?: string;
  knownHostsFile?: string;
  tmuxAttach?: boolean;
}): string[] {
  const hostCandidate = profile.host.trim();
  const hostNameCandidate = profile.hostName?.trim();
  const targetHost = hostCandidate && hostCandidate !== '*' ? hostCandidate : hostNameCandidate ?? '';

  if (!isSafeSshArg(targetHost)) {
    throw new Error(`Unsafe SSH host identifier: "${targetHost}"`);
  }

  const args: string[] = [
    '-o',
    'ServerAliveInterval=15',
    '-o',
    'ServerAliveCountMax=3',
    '-o',
    'StrictHostKeyChecking=accept-new',
  ];

  if (profile.port && profile.port.trim()) {
    const portNum = Number.parseInt(profile.port.trim(), 10);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error(`Invalid SSH port: "${profile.port}"`);
    }
    args.push('-p', String(portNum));
  }

  const keyFileCandidate = profile.identityFile?.trim() || profile.fido2KeyPath?.trim();
  if (keyFileCandidate) {
    if (
      /[\x00-\x1f\x7f]/.test(keyFileCandidate) ||
      keyFileCandidate.startsWith('-') ||
      /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(keyFileCandidate)
    ) {
      throw new Error(`Invalid SSH IdentityFile path.`);
    }
    args.push('-i', keyFileCandidate);
  }

  if (profile.certificateFile && profile.certificateFile.trim()) {
    const certFile = profile.certificateFile.trim();
    if (
      /[\x00-\x1f\x7f]/.test(certFile) ||
      certFile.startsWith('-') ||
      /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(certFile)
    ) {
      throw new Error(`Invalid SSH CertificateFile path.`);
    }
    args.push('-o', `CertificateFile=${certFile}`);
  }

  if (profile.knownHostsFile && profile.knownHostsFile.trim()) {
    const kh = profile.knownHostsFile.trim();
    if (
      /[\x00-\x1f\x7f]/.test(kh) ||
      kh.startsWith('-') ||
      kh.includes('..') ||
      /^(?:nul|\/dev\/null)$/i.test(kh)
    ) {
      throw new Error(`Invalid SSH UserKnownHostsFile path.`);
    }
    args.push('-o', `UserKnownHostsFile=${kh}`);
  }

  let destination = targetHost;
  if (profile.user && profile.user.trim()) {
    const user = profile.user.trim();
    if (!isSafeSshArg(user)) {
      throw new Error(`Unsafe SSH username: "${user}"`);
    }
    // Prepend user@ for direct host/IP targets (omit only when using a separate ~/.ssh/config alias
    // whose HostName differs from Host, since the alias block may already define User).
    if (!hostCandidate || hostCandidate === '*' || !hostNameCandidate || hostNameCandidate === targetHost) {
      destination = `${user}@${targetHost}`;
    }
  }

  if (profile.tmuxAttach) {
    args.push(
      '-t',
      destination,
      'command -v tmux >/dev/null 2>&1 && tmux new-session -A -s termi || exec "${SHELL:-/bin/sh}" -l'
    );
  } else {
    args.push(destination);
  }

  return args;
}
