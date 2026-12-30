/**
 * Zero-Secret External Password Manager Service (Prompt 15).
 *
 * Supported providers:
 * - 1Password CLI (`op`): `op read --no-newline <ref>`
 * - Bitwarden CLI (`bw`): `bw get <field> -- <item>` + `bw status`
 * - KeePassXC CLI (`keepassxc-cli`): `keepassxc-cli show -s -a <attr> -- <db> <entry>` (master password via stdin)
 * - Windows Credential Manager: Win32 `advapi32.dll` `CredReadW` via isolated Windows PowerShell 5.1 `-EncodedCommand`
 *
 * Security invariants:
 * - Strictly `spawn(bin, args, { shell: false, windowsHide: true })` — zero shell interpolation.
 * - Never writes retrieved secrets to disk, settings, logs, stderr, or child process env (except target name).
 * - Returns an `EphemeralSecretLease` whose `dispose()` zeroes the underlying `Buffer` (`fill(0)`).
 * - Auto-disposes leases on short TTL (`.unref()` timer so it never keeps Node alive).
 * - Redacts all error messages with `redactMcpSecrets`.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseZeroSecretReference,
  redactMcpSecrets,
  validateKeepassDbPath,
  type ParsedZeroSecretRef,
  type ZeroSecretErrorCode,
  type ZeroSecretProviderId,
  type ZeroSecretProviderStatus,
  type ZeroSecretResolveSummary,
} from '@termi/shared';

export interface EphemeralSecretLease {
  readonly provider: ZeroSecretProviderId;
  readonly byteLength: number;
  readonly disposed: boolean;
  /** Runs a callback with the temporary secret Buffer; throws if already disposed. */
  use<T>(fn: (secretBuf: Buffer) => T | Promise<T>): Promise<T>;
  /** Overwrites the secret Buffer with 0x00 and clears the TTL timer. Idempotent. */
  dispose(): void;
}

class EphemeralSecretLeaseImpl implements EphemeralSecretLease {
  public readonly provider: ZeroSecretProviderId;
  public readonly byteLength: number;
  private buf: Buffer | null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private isDisposed = false;

  constructor(provider: ZeroSecretProviderId, rawBuffer: Buffer, ttlMs: number) {
    this.provider = provider;
    // Own an isolated copy so callers cannot retain or alias another Buffer
    this.buf = Buffer.from(rawBuffer);
    rawBuffer.fill(0);
    this.byteLength = this.buf.byteLength;
    if (ttlMs > 0) {
      this.timer = setTimeout(() => this.dispose(), ttlMs);
      if (typeof this.timer.unref === 'function') this.timer.unref();
    }
  }

  public get disposed(): boolean {
    return this.isDisposed;
  }

  public async use<T>(fn: (secretBuf: Buffer) => T | Promise<T>): Promise<T> {
    if (this.isDisposed || !this.buf) {
      throw new Error('Ephemeral secret lease has already been disposed.');
    }
    return await fn(this.buf);
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.buf) {
      this.buf.fill(0);
      this.buf = null;
    }
  }
}

export interface ZeroSecretResolveOptions {
  keepassDbPath?: string;
  keepassMasterPassword?: string;
  keepassKeyFilePath?: string;
  bwSessionKey?: string;
  timeoutMs?: number;
  leaseTtlMs?: number;
}

export type ZeroSecretResolveResult =
  | { ok: true; lease: EphemeralSecretLease }
  | { ok: false; code: ZeroSecretErrorCode; error: string };

export interface ZeroSecretBinarySpec {
  command: string;
  prefixArgs?: string[];
}

export interface ZeroSecretServiceOptions {
  binaryOverrides?: Partial<Record<ZeroSecretProviderId, string | ZeroSecretBinarySpec>>;
  timeoutMs?: number;
  leaseTtlMs?: number;
  platform?: NodeJS.Platform;
  winCredRunner?: (
    targetName: string,
    field: 'password' | 'username',
    timeoutMs: number
  ) => Promise<{ ok: true; value: Buffer } | { ok: false; code: ZeroSecretErrorCode; error: string }>;
}

const MAX_STDOUT_BYTES = 128 * 1024;
const MAX_STDERR_BYTES = 32 * 1024;

interface SpawnCaptureResult {
  code: number | null;
  stdout: Buffer;
  stderr: string;
  timedOut: boolean;
  enoent: boolean;
  errorMessage?: string;
}

function runSpawnCapture(
  command: string,
  args: string[],
  opts: {
    timeoutMs: number;
    stdinBuffer?: Buffer;
    extraEnv?: Record<string, string | undefined>;
    isolatePsModules?: boolean;
  }
): Promise<SpawnCaptureResult> {
  return new Promise((resolve) => {
    const childEnv: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (opts.isolatePsModules && k.toLowerCase() === 'psmodulepath') continue;
      childEnv[k] = v;
    }
    if (opts.isolatePsModules && process.platform === 'win32') {
      const systemRoot = process.env.SystemRoot || 'C:\\Windows';
      childEnv.PSModulePath = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules');
    }
    if (opts.extraEnv) {
      for (const [k, v] of Object.entries(opts.extraEnv)) {
        if (v !== undefined) childEnv[k] = v;
      }
    }

    let settled = false;
    let timedOut = false;
    const stdoutChunks: Buffer[] = [];
    let stdoutLen = 0;
    const stderrChunks: Buffer[] = [];
    let stderrLen = 0;

    const finish = (result: SpawnCaptureResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Zero any leftover buffers in stderr/env references
      if (opts.stdinBuffer) opts.stdinBuffer.fill(0);
      resolve(result);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        shell: false,
        windowsHide: true,
        env: childEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      const enoent = (err as NodeJS.ErrnoException)?.code === 'ENOENT';
      finish({
        code: null,
        stdout: Buffer.alloc(0),
        stderr: '',
        timedOut: false,
        enoent,
        errorMessage: err instanceof Error ? err.message : String(err),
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
        stdout: Buffer.concat(stdoutChunks).subarray(0, stdoutLen),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        timedOut: true,
        enoent: false,
      });
      for (const c of stdoutChunks) c.fill(0);
    }, Math.max(100, opts.timeoutMs));

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutLen >= MAX_STDOUT_BYTES) return;
      const slice = chunk.subarray(0, MAX_STDOUT_BYTES - stdoutLen);
      stdoutChunks.push(Buffer.from(slice));
      stdoutLen += slice.byteLength;
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrLen >= MAX_STDERR_BYTES) return;
      const slice = chunk.subarray(0, MAX_STDERR_BYTES - stderrLen);
      stderrChunks.push(Buffer.from(slice));
      stderrLen += slice.byteLength;
    });

    child.once('error', (err) => {
      const enoent = (err as NodeJS.ErrnoException)?.code === 'ENOENT';
      finish({
        code: null,
        stdout: Buffer.alloc(0),
        stderr: '',
        timedOut,
        enoent,
        errorMessage: err.message,
      });
    });

    child.once('close', (code) => {
      const out = Buffer.concat(stdoutChunks);
      for (const c of stdoutChunks) c.fill(0);
      const errStr = Buffer.concat(stderrChunks).toString('utf8');
      finish({
        code,
        stdout: out,
        stderr: errStr,
        timedOut,
        enoent: false,
      });
    });

    if (opts.stdinBuffer && child.stdin) {
      try {
        child.stdin.write(opts.stdinBuffer);
        if (!opts.stdinBuffer.subarray(Math.max(0, opts.stdinBuffer.length - 1)).equals(Buffer.from('\n'))) {
          child.stdin.write(Buffer.from('\n'));
        }
        child.stdin.end();
      } catch {
        // Ignore broken pipe if child exited early
      }
    } else if (child.stdin) {
      child.stdin.end();
    }
  });
}

function classifyProviderStderr(stderr: string): ZeroSecretErrorCode {
  const lower = stderr.toLowerCase();
  if (
    lower.includes('locked') ||
    lower.includes('not signed in') ||
    lower.includes('sign in') ||
    lower.includes('authorization') ||
    lower.includes('unauthenticated') ||
    lower.includes('invalid password') ||
    lower.includes('failed to unlock') ||
    lower.includes('wrong password')
  ) {
    return 'VAULT_LOCKED';
  }
  if (lower.includes('not found') || lower.includes('no entry') || lower.includes('could not find')) {
    return 'SECRET_NOT_FOUND';
  }
  return 'PROVIDER_ERROR';
}

function trimTrailingNewlineBuffer(buf: Buffer): Buffer {
  let end = buf.byteLength;
  while (end > 0 && (buf[end - 1] === 0x0a || buf[end - 1] === 0x0d)) {
    end -= 1;
  }
  if (end === buf.byteLength) return buf;
  const trimmed = Buffer.from(buf.subarray(0, end));
  buf.fill(0);
  return trimmed;
}

function defaultWindowsCredRead(
  targetName: string,
  field: 'password' | 'username',
  timeoutMs: number
): Promise<{ ok: true; value: Buffer } | { ok: false; code: ZeroSecretErrorCode; error: string }> {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const psExeCandidate = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const psExe = fs.existsSync(psExeCandidate) ? psExeCandidate : 'powershell.exe';

  const marker = 'TERMI_WINCRED_JSON:';
  // Target name is passed strictly through env:TERMI_WINCRED_TARGET — NEVER interpolated into script code.
  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'using System.Text;',
    'public static class TermiCredRead {',
    '  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]',
    '  public struct CREDENTIAL {',
    '    public uint Flags;',
    '    public uint Type;',
    '    public string TargetName;',
    '    public string Comment;',
    '    public long LastWritten;',
    '    public uint CredentialBlobSize;',
    '    public IntPtr CredentialBlob;',
    '    public uint Persist;',
    '    public uint AttributeCount;',
    '    public IntPtr Attributes;',
    '    public string TargetAlias;',
    '    public string UserName;',
    '  }',
    '  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]',
    '  private static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credPtr);',
    '  [DllImport("advapi32.dll")]',
    '  private static extern void CredFree(IntPtr credPtr);',
    '  public static string ReadJson(string target, string field) {',
    '    IntPtr ptr;',
    '    if (!CredReadW(target, 1, 0, out ptr)) {',
    '      int err = Marshal.GetLastWin32Error();',
    '      return "ERR:" + err;',
    '    }',
    '    try {',
    '      var cred = Marshal.PtrToStructure<CREDENTIAL>(ptr);',
    '      if (field == "username") {',
    '        return "OK:" + (cred.UserName ?? "");',
    '      }',
    '      if (cred.CredentialBlob == IntPtr.Zero || cred.CredentialBlobSize == 0) {',
    '        return "OK:";',
    '      }',
    '      byte[] raw = new byte[cred.CredentialBlobSize];',
    '      Marshal.Copy(cred.CredentialBlob, raw, 0, raw.Length);',
    '      try {',
    '        string s = Encoding.Unicode.GetString(raw);',
    '        return "OK:" + s;',
    '      } finally {',
    '        Array.Clear(raw, 0, raw.Length);',
    '      }',
    '    } finally {',
    '      CredFree(ptr);',
    '    }',
    '  }',
    '}',
    '"@',
    '$res = [TermiCredRead]::ReadJson($env:TERMI_WINCRED_TARGET, $env:TERMI_WINCRED_FIELD)',
    `Write-Output ("${marker}" + $res)`,
  ].join('\n');

  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');

  return runSpawnCapture(
    psExe,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    {
      timeoutMs,
      isolatePsModules: true,
      extraEnv: {
        TERMI_WINCRED_TARGET: targetName,
        TERMI_WINCRED_FIELD: field,
      },
    }
  ).then((res) => {
    if (res.timedOut) {
      res.stdout.fill(0);
      return { ok: false, code: 'TIMEOUT', error: 'Windows Credential Manager lookup timed out.' };
    }
    if (res.enoent) {
      res.stdout.fill(0);
      return { ok: false, code: 'PROVIDER_NOT_INSTALLED', error: 'PowerShell 5.1 not found.' };
    }
    const text = res.stdout.toString('utf8');
    res.stdout.fill(0);
    const idx = text.indexOf(marker);
    if (idx < 0) {
      return {
        ok: false,
        code: 'PROVIDER_ERROR',
        error: redactMcpSecrets(res.stderr.trim() || 'Windows Credential Manager read failed.'),
      };
    }
    const payload = text.slice(idx + marker.length).replace(/\r?\n$/, '');
    if (payload.startsWith('ERR:')) {
      const winErr = Number.parseInt(payload.slice(4), 10);
      if (winErr === 1168) {
        return {
          ok: false,
          code: 'SECRET_NOT_FOUND',
          error: 'Credential target was not found in Windows Credential Manager.',
        };
      }
      return {
        ok: false,
        code: 'PROVIDER_ERROR',
        error: `Windows Credential Manager returned Win32 error ${Number.isFinite(winErr) ? winErr : 'unknown'}.`,
      };
    }
    if (!payload.startsWith('OK:')) {
      return { ok: false, code: 'PROVIDER_ERROR', error: 'Unexpected response from Windows Credential Manager.' };
    }
    return { ok: true, value: Buffer.from(payload.slice(3), 'utf8') };
  });
}

export class ZeroSecretService {
  private readonly defaultTimeoutMs: number;
  private readonly defaultLeaseTtlMs: number;
  private readonly platform: NodeJS.Platform;
  private readonly binaryOverrides: Partial<Record<ZeroSecretProviderId, string | ZeroSecretBinarySpec>>;
  private readonly winCredRunner: (
    targetName: string,
    field: 'password' | 'username',
    timeoutMs: number
  ) => Promise<{ ok: true; value: Buffer } | { ok: false; code: ZeroSecretErrorCode; error: string }>;

  constructor(opts?: ZeroSecretServiceOptions) {
    this.defaultTimeoutMs = opts?.timeoutMs ?? 10_000;
    this.defaultLeaseTtlMs = opts?.leaseTtlMs ?? 30_000;
    this.platform = opts?.platform ?? process.platform;
    this.binaryOverrides = opts?.binaryOverrides ?? {};
    this.winCredRunner = opts?.winCredRunner ?? defaultWindowsCredRead;
  }

  private getBinarySpec(provider: ZeroSecretProviderId): ZeroSecretBinarySpec {
    const override = this.binaryOverrides[provider];
    if (typeof override === 'string') return { command: override, prefixArgs: [] };
    if (override) return { command: override.command, prefixArgs: override.prefixArgs ?? [] };
    switch (provider) {
      case 'onepassword':
        return { command: 'op', prefixArgs: [] };
      case 'bitwarden':
        return { command: 'bw', prefixArgs: [] };
      case 'keepassxc':
        return { command: 'keepassxc-cli', prefixArgs: [] };
      case 'wincred':
        return { command: 'powershell.exe', prefixArgs: [] };
    }
  }

  public async probeProviders(): Promise<ZeroSecretProviderStatus[]> {
    const results: ZeroSecretProviderStatus[] = [];

    // 1. 1Password CLI (`op`)
    {
      const spec = this.getBinarySpec('onepassword');
      const res = await runSpawnCapture(spec.command, [...(spec.prefixArgs ?? []), '--version'], {
        timeoutMs: 4000,
      });
      if (res.enoent || res.timedOut) {
        results.push({
          id: 'onepassword',
          available: false,
          version: null,
          vaultStatus: 'not-installed',
          detail: res.timedOut ? 'Timeout' : 'CLI "op" not found on PATH',
        });
      } else {
        const ver = res.stdout.toString('utf8').trim() || null;
        res.stdout.fill(0);
        results.push({
          id: 'onepassword',
          available: res.code === 0,
          version: ver,
          vaultStatus: res.code === 0 ? 'unknown' : 'locked',
        });
      }
    }

    // 2. Bitwarden CLI (`bw`)
    {
      const spec = this.getBinarySpec('bitwarden');
      const res = await runSpawnCapture(spec.command, [...(spec.prefixArgs ?? []), '--version'], {
        timeoutMs: 4000,
      });
      if (res.enoent || res.timedOut) {
        results.push({
          id: 'bitwarden',
          available: false,
          version: null,
          vaultStatus: 'not-installed',
          detail: res.timedOut ? 'Timeout' : 'CLI "bw" not found on PATH',
        });
      } else {
        const ver = res.stdout.toString('utf8').trim() || null;
        res.stdout.fill(0);
        let vaultStatus: ZeroSecretProviderStatus['vaultStatus'] = 'unknown';
        const st = await runSpawnCapture(spec.command, [...(spec.prefixArgs ?? []), 'status'], {
          timeoutMs: 4000,
        });
        if (st.code === 0) {
          try {
            const parsed = JSON.parse(st.stdout.toString('utf8')) as { status?: string };
            if (parsed.status === 'unlocked') vaultStatus = 'ready';
            else if (parsed.status === 'locked' || parsed.status === 'unauthenticated') {
              vaultStatus = 'locked';
            }
          } catch {}
        }
        st.stdout.fill(0);
        results.push({
          id: 'bitwarden',
          available: res.code === 0,
          version: ver,
          vaultStatus,
        });
      }
    }

    // 3. KeePassXC CLI (`keepassxc-cli`)
    {
      const spec = this.getBinarySpec('keepassxc');
      const res = await runSpawnCapture(spec.command, [...(spec.prefixArgs ?? []), '--version'], {
        timeoutMs: 4000,
      });
      if (res.enoent || res.timedOut) {
        results.push({
          id: 'keepassxc',
          available: false,
          version: null,
          vaultStatus: 'not-installed',
          detail: res.timedOut ? 'Timeout' : 'CLI "keepassxc-cli" not found on PATH',
        });
      } else {
        const ver = res.stdout.toString('utf8').trim() || null;
        res.stdout.fill(0);
        results.push({
          id: 'keepassxc',
          available: res.code === 0,
          version: ver,
          vaultStatus: res.code === 0 ? 'ready' : 'unknown',
        });
      }
    }

    // 4. Windows Credential Manager
    if (this.platform !== 'win32') {
      results.push({
        id: 'wincred',
        available: false,
        version: null,
        vaultStatus: 'unsupported',
        detail: 'Windows Credential Manager requires Windows.',
      });
    } else {
      results.push({
        id: 'wincred',
        available: true,
        version: 'advapi32 CredReadW',
        vaultStatus: 'ready',
      });
    }

    return results;
  }

  public async resolveReference(
    rawRef: string,
    opts?: ZeroSecretResolveOptions
  ): Promise<ZeroSecretResolveResult> {
    const parsedRes = parseZeroSecretReference(rawRef);
    if (!parsedRes.ok) {
      return { ok: false, code: parsedRes.code, error: parsedRes.error };
    }
    const ref: ParsedZeroSecretRef = parsedRes.ref;
    const timeoutMs = opts?.timeoutMs ?? this.defaultTimeoutMs;
    const leaseTtlMs = opts?.leaseTtlMs ?? this.defaultLeaseTtlMs;

    if (ref.provider === 'onepassword') {
      const spec = this.getBinarySpec('onepassword');
      const args = [...(spec.prefixArgs ?? []), 'read', '--no-newline', ref.raw];
      const res = await runSpawnCapture(spec.command, args, { timeoutMs });
      if (res.timedOut) {
        res.stdout.fill(0);
        return { ok: false, code: 'TIMEOUT', error: '1Password CLI timed out.' };
      }
      if (res.enoent) {
        res.stdout.fill(0);
        return {
          ok: false,
          code: 'PROVIDER_NOT_INSTALLED',
          error: '1Password CLI ("op") is not installed or not on PATH.',
        };
      }
      if (res.code !== 0) {
        res.stdout.fill(0);
        const code = classifyProviderStderr(res.stderr);
        return {
          ok: false,
          code,
          error: redactMcpSecrets(res.stderr.trim() || '1Password CLI failed to read secret.'),
        };
      }
      const cleanBuf = trimTrailingNewlineBuffer(res.stdout);
      return { ok: true, lease: new EphemeralSecretLeaseImpl('onepassword', cleanBuf, leaseTtlMs) };
    }

    if (ref.provider === 'bitwarden') {
      const spec = this.getBinarySpec('bitwarden');
      const args = [...(spec.prefixArgs ?? []), 'get', ref.field, '--', ref.item];
      const extraEnv: Record<string, string | undefined> = {};
      if (opts?.bwSessionKey) {
        extraEnv.BW_SESSION = opts.bwSessionKey;
      }
      const res = await runSpawnCapture(spec.command, args, { timeoutMs, extraEnv });
      if (res.timedOut) {
        res.stdout.fill(0);
        return { ok: false, code: 'TIMEOUT', error: 'Bitwarden CLI timed out.' };
      }
      if (res.enoent) {
        res.stdout.fill(0);
        return {
          ok: false,
          code: 'PROVIDER_NOT_INSTALLED',
          error: 'Bitwarden CLI ("bw") is not installed or not on PATH.',
        };
      }
      if (res.code !== 0) {
        res.stdout.fill(0);
        const code = classifyProviderStderr(res.stderr);
        return {
          ok: false,
          code,
          error: redactMcpSecrets(res.stderr.trim() || 'Bitwarden CLI failed to read secret.', opts?.bwSessionKey ? [opts.bwSessionKey] : undefined),
        };
      }
      const cleanBuf = trimTrailingNewlineBuffer(res.stdout);
      return { ok: true, lease: new EphemeralSecretLeaseImpl('bitwarden', cleanBuf, leaseTtlMs) };
    }

    if (ref.provider === 'keepassxc') {
      const dbRes = validateKeepassDbPath(opts?.keepassDbPath ?? '');
      if (!dbRes.ok) {
        return { ok: false, code: dbRes.code, error: dbRes.error };
      }
      const spec = this.getBinarySpec('keepassxc');
      const args = [...(spec.prefixArgs ?? []), 'show', '-s', '-a', ref.attribute];
      if (opts?.keepassKeyFilePath) {
        const kf = opts.keepassKeyFilePath.trim();
        if (!kf || kf.startsWith('-') || /[\x00-\x1f;|&`<>]|\$\(/.test(kf)) {
          return {
            ok: false,
            code: 'INJECTION_BLOCKED',
            error: 'Unsafe KeePassXC keyfile path rejected.',
          };
        }
        args.push('-k', kf);
      }
      args.push('--', dbRes.value, ref.entryPath);
      const stdinBuf =
        opts?.keepassMasterPassword !== undefined
          ? Buffer.from(opts.keepassMasterPassword, 'utf8')
          : undefined;
      const res = await runSpawnCapture(spec.command, args, { timeoutMs, stdinBuffer: stdinBuf });
      if (res.timedOut) {
        res.stdout.fill(0);
        return { ok: false, code: 'TIMEOUT', error: 'KeePassXC CLI timed out.' };
      }
      if (res.enoent) {
        res.stdout.fill(0);
        return {
          ok: false,
          code: 'PROVIDER_NOT_INSTALLED',
          error: 'KeePassXC CLI ("keepassxc-cli") is not installed or not on PATH.',
        };
      }
      if (res.code !== 0) {
        res.stdout.fill(0);
        const code = classifyProviderStderr(res.stderr);
        return {
          ok: false,
          code,
          error: redactMcpSecrets(
            res.stderr.trim() || 'KeePassXC CLI failed to read entry.',
            opts?.keepassMasterPassword ? [opts.keepassMasterPassword] : undefined
          ),
        };
      }
      const cleanBuf = trimTrailingNewlineBuffer(res.stdout);
      return { ok: true, lease: new EphemeralSecretLeaseImpl('keepassxc', cleanBuf, leaseTtlMs) };
    }

    // wincred
    if (this.platform !== 'win32') {
      return {
        ok: false,
        code: 'UNSUPPORTED_PLATFORM',
        error: 'Windows Credential Manager is only available on Windows.',
      };
    }
    const winRes = await this.winCredRunner(ref.targetName, ref.field, timeoutMs);
    if (!winRes.ok) {
      return winRes;
    }
    return { ok: true, lease: new EphemeralSecretLeaseImpl('wincred', winRes.value, leaseTtlMs) };
  }

  /**
   * Resolves a reference strictly to verify connectivity and IMMEDIATELY zeroes the lease.
   * Never returns the secret value over IPC or to callers.
   */
  public async testReference(
    rawRef: string,
    opts?: ZeroSecretResolveOptions
  ): Promise<ZeroSecretResolveSummary> {
    const res = await this.resolveReference(rawRef, opts);
    if (!res.ok) {
      return { ok: false, code: res.code, error: res.error };
    }
    try {
      return {
        ok: true,
        provider: res.lease.provider,
        byteLength: res.lease.byteLength,
      };
    } finally {
      res.lease.dispose();
    }
  }
}
