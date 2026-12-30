/**
 * Raw-Shell File Browser Service for Docker, Podman & WSL2 (no SFTP / sshd required).
 *
 * Security invariants:
 * - Strictly `spawn(bin, args, { shell: false, windowsHide: true })`.
 * - Reuses `validateSafeRemotePathStrict`, `posixSingleQuote`, and
 *   `buildSafeSudoPromoteRemoteCommand` from `@termi/shared`.
 * - Binary uploads/downloads stream raw bytes over stdin/stdout (never shell `echo` strings).
 * - Safe `sudo -S -p ""` escalation sends password once via stdin, zeroes Buffer immediately,
 *   uses `HISTFILE=/dev/null` + `trap` cleanup, and redacts stderr with `redactMcpSecrets`.
 */
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildSafeSudoPromoteRemoteCommand,
  parseRawShellLsOutput,
  posixSingleQuote,
  redactMcpSecrets,
  validateInfraIdentifier,
  validateSafeRemotePathStrict,
  type RawShellTarget,
  type SftpEntryItem,
} from '@termi/shared';

export interface RawShellFileServiceOptions {
  binaryOverrides?: Partial<Record<'docker' | 'podman' | 'wsl', string>>;
  timeoutMs?: number;
}

export interface RawShellExecSpec {
  command: string;
  args: string[];
}

export function buildRawShellExecArgs(
  target: RawShellTarget,
  posixCmd: string,
  binaryOverrides?: Partial<Record<'docker' | 'podman' | 'wsl', string>>
): { ok: true; spec: RawShellExecSpec } | { ok: false; error: string } {
  if (target.kind === 'docker' || target.kind === 'podman') {
    const idCheck = validateInfraIdentifier(target.containerId, 'container-id');
    if (!idCheck.ok) return idCheck;
    const bin = binaryOverrides?.[target.kind] ?? target.kind;
    return {
      ok: true,
      spec: {
        command: bin,
        args: ['exec', '-i', idCheck.value, '/bin/sh', '-c', posixCmd],
      },
    };
  }
  const dCheck = validateInfraIdentifier(target.distro, 'wsl-distro');
  if (!dCheck.ok) return dCheck;
  const bin = binaryOverrides?.wsl ?? (process.platform === 'win32' ? 'wsl.exe' : 'wsl');
  return {
    ok: true,
    spec: {
      command: bin,
      args: ['-d', dCheck.value, '--', '/bin/sh', '-c', posixCmd],
    },
  };
}

function runRawExec(
  spec: RawShellExecSpec,
  opts: {
    timeoutMs: number;
    stdinStreamFile?: string;
    stdinBuffer?: Buffer;
    stdoutStreamFile?: string;
  }
): Promise<{ code: number | null; stdout: Buffer; stderr: string; timedOut: boolean; enoent: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let fileOut: fs.WriteStream | null = null;

    const finish = (code: number | null, enoent = false, fallbackErr = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (opts.stdinBuffer) opts.stdinBuffer.fill(0);
      const finalize = () =>
        resolve({
          code,
          stdout: opts.stdoutStreamFile ? Buffer.alloc(0) : Buffer.concat(outChunks),
          stderr: Buffer.concat(errChunks).toString('utf8') || fallbackErr,
          timedOut,
          enoent,
        });
      if (fileOut) {
        fileOut.end(finalize);
      } else {
        finalize();
      }
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(spec.command, spec.args, {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish(
        null,
        (err as NodeJS.ErrnoException)?.code === 'ENOENT',
        err instanceof Error ? err.message : String(err)
      );
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {}
      finish(null, false, 'Raw shell command timed out.');
    }, Math.max(500, opts.timeoutMs));

    if (opts.stdoutStreamFile) {
      fs.mkdirSync(path.dirname(opts.stdoutStreamFile), { recursive: true });
      fileOut = fs.createWriteStream(opts.stdoutStreamFile);
      child.stdout?.pipe(fileOut);
    } else {
      child.stdout?.on('data', (c: Buffer) => outChunks.push(Buffer.from(c)));
    }
    child.stderr?.on('data', (c: Buffer) => errChunks.push(Buffer.from(c)));

    child.once('error', (err) => {
      finish(null, (err as NodeJS.ErrnoException)?.code === 'ENOENT', err.message);
    });
    child.once('close', (code) => finish(code));

    if (opts.stdinStreamFile && child.stdin) {
      const rs = fs.createReadStream(opts.stdinStreamFile);
      rs.on('error', () => {
        try {
          child.stdin?.end();
        } catch {}
      });
      rs.pipe(child.stdin);
    } else if (opts.stdinBuffer && child.stdin) {
      try {
        child.stdin.write(opts.stdinBuffer);
        child.stdin.end();
      } catch {}
    } else if (child.stdin) {
      child.stdin.end();
    }
  });
}

function isPermissionDeniedStderr(stderr: string): boolean {
  const lower = stderr.toLowerCase();
  return (
    lower.includes('permission denied') ||
    lower.includes('read-only file system') ||
    lower.includes('operation not permitted')
  );
}

export class RawShellFileService {
  private readonly binaryOverrides: Partial<Record<'docker' | 'podman' | 'wsl', string>>;
  private readonly timeoutMs: number;

  constructor(opts?: RawShellFileServiceOptions) {
    this.binaryOverrides = opts?.binaryOverrides ?? {};
    this.timeoutMs = opts?.timeoutMs ?? 20_000;
  }

  public async listDir(
    target: RawShellTarget,
    dirPath: string
  ): Promise<{ ok: true; path: string; entries: SftpEntryItem[] } | { ok: false; error: string }> {
    const pChk = validateSafeRemotePathStrict(dirPath || '/');
    if (!pChk.ok) return pChk;
    const qPath = posixSingleQuote(pChk.path);
    if (!qPath.ok) return qPath;

    // Prefer GNU --full-time; fall back to BusyBox `ls -la` cleanly
    const cmd = `ls -la --full-time -- ${qPath.quoted} 2>/dev/null || ls -la -- ${qPath.quoted}`;
    const built = buildRawShellExecArgs(target, cmd, this.binaryOverrides);
    if (!built.ok) return built;

    const res = await runRawExec(built.spec, { timeoutMs: this.timeoutMs });
    if (res.enoent) return { ok: false, error: `Executable "${built.spec.command}" not found.` };
    if (res.timedOut) return { ok: false, error: 'Raw shell directory listing timed out.' };
    if (res.code !== 0) {
      return { ok: false, error: redactMcpSecrets(res.stderr.trim() || `Failed to list ${pChk.path}.`) };
    }
    return {
      ok: true,
      path: pChk.path,
      entries: parseRawShellLsOutput(res.stdout.toString('utf8'), pChk.path),
    };
  }

  public async mkdir(
    target: RawShellTarget,
    parentPath: string,
    name: string
  ): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
    const safeName = name.trim();
    if (!safeName || safeName.includes('/') || safeName === '.' || safeName === '..') {
      return { ok: false, error: 'Invalid folder name.' };
    }
    const full = `${parentPath === '/' ? '' : parentPath.replace(/\/+$/, '')}/${safeName}`;
    const pChk = validateSafeRemotePathStrict(full);
    if (!pChk.ok) return pChk;
    const qPath = posixSingleQuote(pChk.path);
    if (!qPath.ok) return qPath;

    const built = buildRawShellExecArgs(target, `mkdir -p -- ${qPath.quoted}`, this.binaryOverrides);
    if (!built.ok) return built;
    const res = await runRawExec(built.spec, { timeoutMs: this.timeoutMs });
    if (res.code !== 0) {
      return { ok: false, error: redactMcpSecrets(res.stderr.trim() || 'mkdir failed.') };
    }
    return { ok: true, path: pChk.path };
  }

  public async rename(
    target: RawShellTarget,
    oldPath: string,
    newName: string
  ): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
    const safeName = newName.trim();
    if (!safeName || safeName.includes('/') || safeName === '.' || safeName === '..') {
      return { ok: false, error: 'Invalid new name.' };
    }
    const oldChk = validateSafeRemotePathStrict(oldPath);
    if (!oldChk.ok) return oldChk;
    const dir = path.posix.dirname(oldChk.path);
    const nextPath = `${dir === '/' ? '' : dir}/${safeName}`;
    const newChk = validateSafeRemotePathStrict(nextPath);
    if (!newChk.ok) return newChk;

    const qOld = posixSingleQuote(oldChk.path);
    const qNew = posixSingleQuote(newChk.path);
    if (!qOld.ok) return qOld;
    if (!qNew.ok) return qNew;

    const built = buildRawShellExecArgs(target, `mv -- ${qOld.quoted} ${qNew.quoted}`, this.binaryOverrides);
    if (!built.ok) return built;
    const res = await runRawExec(built.spec, { timeoutMs: this.timeoutMs });
    if (res.code !== 0) {
      return { ok: false, error: redactMcpSecrets(res.stderr.trim() || 'rename failed.') };
    }
    return { ok: true, path: newChk.path };
  }

  public async deleteEntry(
    target: RawShellTarget,
    targetPath: string,
    isDir = false
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const pChk = validateSafeRemotePathStrict(targetPath);
    if (!pChk.ok) return pChk;
    if (pChk.path === '/' || pChk.path === '/etc' || pChk.path === '/bin' || pChk.path === '/usr') {
      return { ok: false, error: 'Refusing to delete critical system path.' };
    }
    const qPath = posixSingleQuote(pChk.path);
    if (!qPath.ok) return qPath;

    const cmd = isDir ? `rm -rf -- ${qPath.quoted}` : `rm -f -- ${qPath.quoted}`;
    const built = buildRawShellExecArgs(target, cmd, this.binaryOverrides);
    if (!built.ok) return built;
    const res = await runRawExec(built.spec, { timeoutMs: this.timeoutMs });
    if (res.code !== 0) {
      return { ok: false, error: redactMcpSecrets(res.stderr.trim() || 'delete failed.') };
    }
    return { ok: true };
  }

  public async downloadFile(
    target: RawShellTarget,
    remotePath: string,
    localPath: string
  ): Promise<{ ok: true; bytes: number } | { ok: false; error: string }> {
    const pChk = validateSafeRemotePathStrict(remotePath);
    if (!pChk.ok) return pChk;
    const qPath = posixSingleQuote(pChk.path);
    if (!qPath.ok) return qPath;

    const built = buildRawShellExecArgs(target, `cat -- ${qPath.quoted}`, this.binaryOverrides);
    if (!built.ok) return built;

    const res = await runRawExec(built.spec, {
      timeoutMs: Math.max(this.timeoutMs, 60_000),
      stdoutStreamFile: localPath,
    });
    if (res.code !== 0) {
      try {
        if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
      } catch {}
      return { ok: false, error: redactMcpSecrets(res.stderr.trim() || 'download failed.') };
    }
    const bytes = fs.existsSync(localPath) ? fs.statSync(localPath).size : 0;
    return { ok: true, bytes };
  }

  public async uploadFile(
    target: RawShellTarget,
    localPath: string,
    remotePath: string,
    sudoPassword?: string
  ): Promise<{ ok: true; remotePath: string } | { ok: false; needsSudo?: boolean; error: string }> {
    if (!fs.existsSync(localPath)) {
      return { ok: false, error: 'Local file not found.' };
    }
    const pChk = validateSafeRemotePathStrict(remotePath);
    if (!pChk.ok) return pChk;
    const qPath = posixSingleQuote(pChk.path);
    if (!qPath.ok) return qPath;

    // Direct binary stream upload when no sudo password is provided
    if (!sudoPassword) {
      const built = buildRawShellExecArgs(target, `cat > ${qPath.quoted}`, this.binaryOverrides);
      if (!built.ok) return built;
      const res = await runRawExec(built.spec, {
        timeoutMs: Math.max(this.timeoutMs, 60_000),
        stdinStreamFile: localPath,
      });
      if (res.code === 0) return { ok: true, remotePath: pChk.path };
      if (isPermissionDeniedStderr(res.stderr)) {
        return {
          ok: false,
          needsSudo: true,
          error: 'Permission denied. Retry with safe sudo escalation.',
        };
      }
      return { ok: false, error: redactMcpSecrets(res.stderr.trim() || 'upload failed.') };
    }

    // Safe sudo escalation:
    // 1. Stream raw bytes to isolated `/tmp/.termi-raw-sudo-<uuid>`
    // 2. Promote via `buildSafeSudoPromoteRemoteCommand` (`HISTFILE=/dev/null`, `trap` cleanup, positional args)
    // 3. Pipe sudo password once on stdin as a Buffer that is zeroed immediately.
    const tmpRemote = `/tmp/.termi-raw-sudo-${crypto.randomUUID().slice(0, 12)}`;
    const qTmp = posixSingleQuote(tmpRemote);
    if (!qTmp.ok) return qTmp;

    const stageBuilt = buildRawShellExecArgs(target, `cat > ${qTmp.quoted}`, this.binaryOverrides);
    if (!stageBuilt.ok) return stageBuilt;
    const stageRes = await runRawExec(stageBuilt.spec, {
      timeoutMs: Math.max(this.timeoutMs, 60_000),
      stdinStreamFile: localPath,
    });
    if (stageRes.code !== 0) {
      return {
        ok: false,
        error: redactMcpSecrets(stageRes.stderr.trim() || 'Failed to stage temp file for sudo.', [sudoPassword]),
      };
    }

    const promo = buildSafeSudoPromoteRemoteCommand(tmpRemote, pChk.path);
    if (!promo.ok) {
      // Best-effort cleanup of temp file
      const rmBuilt = buildRawShellExecArgs(target, `rm -f -- ${qTmp.quoted}`, this.binaryOverrides);
      if (rmBuilt.ok) await runRawExec(rmBuilt.spec, { timeoutMs: 5000 });
      return promo;
    }

    const promoBuilt = buildRawShellExecArgs(target, promo.command, this.binaryOverrides);
    if (!promoBuilt.ok) return promoBuilt;
    const pwBuf = Buffer.from(`${sudoPassword}\n`, 'utf8');
    const promoRes = await runRawExec(promoBuilt.spec, {
      timeoutMs: this.timeoutMs,
      stdinBuffer: pwBuf,
    });
    if (promoRes.code !== 0) {
      return {
        ok: false,
        error: redactMcpSecrets(promoRes.stderr.trim() || 'sudo file promotion failed.', [sudoPassword]),
      };
    }
    return { ok: true, remotePath: pChk.path };
  }
}
