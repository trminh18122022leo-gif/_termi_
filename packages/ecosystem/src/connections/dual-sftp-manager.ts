/**
 * Dual-Pane SFTP Manager (Local ↔ Remote & Remote ↔ Remote),
 * Resumable Transfer Queue (byte-offset resume + SHA-256 verification),
 * Remote File Editing with Conflict Detection & Safe Memory-Only `sudo` Escalation.
 *
 * Security invariants:
 * - Built strictly on native Windows OpenSSH (`ssh.exe` / `sftp.exe`) with `shell: false`.
 * - Multi-hop Jump Hosts & LoopbackProxyBridge reused via `PortForwardManagerService`.
 * - Staging (`sftp-staging/`) and remote-edit (`sftp-edit/`) directories locked to current user
 *   (`0o700` + Windows `icacls.exe`) and wiped unconditionally on completion, close, or shutdown.
 * - `sudo` password is NEVER placed in CLI args, env, shell history, audit log, or disk files.
 * - All active handles are tracked through `SftpService.trackExternalHandle()`.
 */
import crypto from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildSafeSudoPromoteRemoteCommand,
  canTransitionTransferStatus,
  computeResumePlan,
  detectRemoteEditConflict,
  posixSingleQuote,
  redactSessionLogText,
  sanitizeLocalTempFileName,
  validateSafeRemotePathStrict,
  type DualSftpStateSnapshot,
  type RemoteConflictReason,
  type RemoteEditSessionView,
  type RemoteFileStatSnapshot,
  type SftpEditorPreset,
  type SftpEntryItem,
  type SftpTransferItem,
  type SftpTransferKind,
} from '@termi/shared';
import type { ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type { SftpConnectionTarget, SftpService } from '../identity/sftp-service.js';
import type { ConnectionVaultService } from './connection-vault.js';
import type { PortForwardManagerService } from './port-forward-manager.js';

export type SftpHostRef = { hostId: string } | { target: SftpConnectionTarget; label?: string };

interface ResolvedRemoteConn {
  sshArgsPrefix: string[];
  dest: string;
  label: string;
  release: () => Promise<void>;
}

interface InternalTransfer {
  item: SftpTransferItem;
  sourceRef?: SftpHostRef;
  destRef?: SftpHostRef;
  activeChild: ChildProcess | null;
  pausedByUser: boolean;
  cancelledByUser: boolean;
  stagingDir: string | null;
}

interface InternalEditSession {
  view: RemoteEditSessionView;
  ref: SftpHostRef;
  editDir: string;
  watcher: fs.FSWatcher | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  suppressNextWatch: boolean;
}

function resolveOpenSshBinary(): string {
  if (process.platform === 'win32') {
    const p = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
    if (fs.existsSync(p)) return p;
    return 'ssh.exe';
  }
  return 'ssh';
}

function lockDirToCurrentUser(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dirPath, 0o700);
  } catch {}
  if (process.platform === 'win32') {
    try {
      const user = os.userInfo().username;
      execFileSync(
        'icacls.exe',
        [dirPath, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`],
        { windowsHide: true, stdio: 'ignore' }
      );
    } catch {}
  }
}

function lockFileToCurrentUser(filePath: string): void {
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {}
  if (process.platform === 'win32') {
    try {
      const user = os.userInfo().username;
      execFileSync('icacls.exe', [filePath, '/inheritance:r', '/grant:r', `${user}:F`], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {}
  }
}

function killProcessTree(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null || child.killed) return Promise.resolve();
  const pid = child.pid;
  return new Promise((resolve) => {
    let settled = false;
    let escalateTimer: ReturnType<typeof setTimeout> | null = null;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (escalateTimer) clearTimeout(escalateTimer);
      resolve();
    };
    child.once('close', done);
    child.once('exit', done);
    const timer = setTimeout(done, 2500);
    try {
      if (process.platform === 'win32' && pid && pid > 0) {
        execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
      } else if (pid && pid > 0) {
        try {
          process.kill(-pid, 'SIGTERM');
        } catch {
          child.kill('SIGTERM');
        }
        escalateTimer = setTimeout(() => {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            try {
              child.kill('SIGKILL');
            } catch {}
          }
        }, 400);
        escalateTimer.unref?.();
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      try {
        child.kill();
      } catch {}
    }
  });
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function formatModeBits(mode: number): string {
  const isDir = (mode & 0o170000) === 0o040000;
  const isLink = (mode & 0o170000) === 0o120000;
  const prefix = isLink ? 'l' : isDir ? 'd' : '-';
  const bit = (m: number, c: string) => ((mode & m) ? c : '-');
  return (
    prefix +
    bit(0o400, 'r') + bit(0o200, 'w') + bit(0o100, 'x') +
    bit(0o040, 'r') + bit(0o020, 'w') + bit(0o010, 'x') +
    bit(0o004, 'r') + bit(0o002, 'w') + bit(0o001, 'x')
  );
}

function parsePosixLsEntries(stdout: string, parentDir: string): SftpEntryItem[] {
  const entries: SftpEntryItem[] = [];
  const base = parentDir === '/' ? '/' : parentDir.replace(/\/+$/, '') + '/';

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith('total ')) continue;
    const m =
      /^([dlcbsp-][rwxstST*-]{9})\s+\d+\s+\S+\s+\S+\s+(\d+)\s+([A-Za-z]{3}\s+\d+\s+[\d:]+)\s+(.+)$/.exec(
        line.trim()
      );
    if (!m) continue;
    const permissions = m[1];
    const size = Number.parseInt(m[2], 10) || 0;
    const mtime = m[3].trim();
    const rest = m[4];
    const isSymlink = permissions.startsWith('l');
    const isDir = permissions.startsWith('d');

    let name = rest;
    let symlinkTarget: string | undefined;
    if (isSymlink) {
      const arrow = rest.indexOf(' -> ');
      if (arrow >= 0) {
        name = rest.slice(0, arrow);
        symlinkTarget = rest.slice(arrow + 4);
      }
    }
    if (!name || name === '.' || name === '..') continue;
    const fullPath = base === '/' ? `/${name}` : `${base}${name}`;
    entries.push({
      name,
      path: fullPath.replace(/\/{2,}/g, '/'),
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

function resolveEditorExecutable(preset: SftpEditorPreset): string | null {
  if (preset === 'vscode') {
    if (process.platform === 'win32') {
      const localApp = process.env.LOCALAPPDATA ?? '';
      const candidate = path.join(localApp, 'Programs', 'Microsoft VS Code', 'Code.exe');
      if (fs.existsSync(candidate)) return candidate;
      return 'code.cmd';
    }
    return 'code';
  }
  if (preset === 'notepadpp') {
    if (process.platform === 'win32') {
      for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
        if (!base) continue;
        const p = path.join(base, 'Notepad++', 'notepad++.exe');
        if (fs.existsSync(p)) return p;
      }
      return 'notepad++.exe';
    }
    return null;
  }
  return null;
}

export class DualSftpManagerService {
  private readonly stagingRoot: string;
  private readonly editRoot: string;
  private readonly sshBin: string;
  private readonly knownHostsOverride?: string;
  private openDefaultEditor?: (filePath: string) => Promise<void> | void;
  private onStateChanged?: (snapshot: DualSftpStateSnapshot) => void;

  private readonly transfers = new Map<string, InternalTransfer>();
  private readonly editSessions = new Map<string, InternalEditSession>();
  private readonly activeChildren = new Set<ChildProcess>();

  constructor(
    storageDir: string | undefined,
    private readonly vault: ConnectionVaultService,
    private readonly portForwards: PortForwardManagerService,
    private readonly sftpService: SftpService,
    private readonly policy: ExecutionPolicyEngine,
    opts?: {
      sshBin?: string;
      knownHostsOverride?: string;
      openDefaultEditor?: (filePath: string) => Promise<void> | void;
      onStateChanged?: (snapshot: DualSftpStateSnapshot) => void;
    }
  ) {
    const base = storageDir ?? path.join(os.tmpdir(), 'termi-dual-sftp');
    this.stagingRoot = path.join(base, 'sftp-staging');
    this.editRoot = path.join(base, 'sftp-edit');
    this.sshBin = opts?.sshBin ?? resolveOpenSshBinary();
    this.knownHostsOverride = opts?.knownHostsOverride;
    this.openDefaultEditor = opts?.openDefaultEditor;
    this.onStateChanged = opts?.onStateChanged;
  }

  public setOnStateChanged(cb: (snapshot: DualSftpStateSnapshot) => void): void {
    this.onStateChanged = cb;
  }

  public setOpenDefaultEditor(cb: (filePath: string) => Promise<void> | void): void {
    this.openDefaultEditor = cb;
  }

  public getStagingRoot(): string {
    return this.stagingRoot;
  }

  public getEditRoot(): string {
    return this.editRoot;
  }

  public getTrackedProcessCount(): number {
    return this.activeChildren.size;
  }

  public getState(): DualSftpStateSnapshot {
    return {
      transfers: [...this.transfers.values()]
        .map((t) => ({ ...t.item }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      editSessions: [...this.editSessions.values()].map((e) => ({
        ...e.view,
        baseline: { ...e.view.baseline },
        currentRemote: e.view.currentRemote ? { ...e.view.currentRemote } : undefined,
      })),
    };
  }

  private emit(): void {
    this.onStateChanged?.(this.getState());
  }

  private async resolveRemoteConn(ref: SftpHostRef): Promise<{ ok: true; conn: ResolvedRemoteConn } | { ok: false; error: string }> {
    const releaseHandle = this.sftpService.trackExternalHandle();
    if ('hostId' in ref) {
      const prep = await this.portForwards.prepareInteractiveSshLaunch(ref.hostId, {
        knownHostsFile: this.knownHostsOverride,
      });
      if (!prep.ok) {
        releaseHandle();
        return { ok: false, error: prep.error };
      }
      const rt = prep.data;
      const hostObj = this.vault.getHostById(ref.hostId);
      const args: string[] = [];
      if (rt.configFile) {
        args.push('-F', rt.configFile);
      }
      args.push('-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=10');
      if (rt.configFile) {
        return {
          ok: true,
          conn: {
            sshArgsPrefix: args,
            dest: rt.targetAlias || 'termi-target',
            label: hostObj?.name ?? rt.hostName,
            release: async () => {
              await this.portForwards.releaseInteractiveSshRuntime(rt.runtimeId);
              releaseHandle();
            },
          },
        };
      }
      args.push('-p', String(rt.port));
      if (rt.identityFile) {
        args.push('-i', rt.identityFile, '-o', 'IdentitiesOnly=yes');
      }
      if (rt.certificateFile) {
        args.push('-o', `CertificateFile=${rt.certificateFile}`);
      }
      if (this.knownHostsOverride ?? hostObj?.knownHostsFile) {
        args.push('-o', `UserKnownHostsFile=${this.knownHostsOverride ?? hostObj!.knownHostsFile!}`);
      }
      if (rt.proxyJump) {
        args.push('-J', rt.proxyJump);
      }
      const dest = rt.user ? `${rt.user}@${rt.hostName}` : rt.hostName;
      return {
        ok: true,
        conn: {
          sshArgsPrefix: args,
          dest,
          label: hostObj?.name ?? rt.hostName,
          release: async () => {
            await this.portForwards.releaseInteractiveSshRuntime(rt.runtimeId);
            releaseHandle();
          },
        },
      };
    }

    const t = ref.target;
    const args: string[] = [];
    if (t.configFile) args.push('-F', t.configFile);
    args.push('-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=10');
    if (t.configFile) {
      return {
        ok: true,
        conn: {
          sshArgsPrefix: args,
          dest: t.targetAlias || 'termi-target',
          label: ref.label ?? t.host,
          release: async () => releaseHandle(),
        },
      };
    }
    if (t.port) args.push('-p', String(t.port));
    if (t.identityFile) args.push('-i', t.identityFile, '-o', 'IdentitiesOnly=yes');
    if (t.knownHostsFile ?? this.knownHostsOverride) {
      args.push('-o', `UserKnownHostsFile=${t.knownHostsFile ?? this.knownHostsOverride!}`);
    }
    if (t.proxyJump) args.push('-J', t.proxyJump);
    const dest = t.user ? `${t.user}@${t.host}` : t.host;
    return {
      ok: true,
      conn: {
        sshArgsPrefix: args,
        dest,
        label: ref.label ?? t.host,
        release: async () => releaseHandle(),
      },
    };
  }

  private runSshCommand(
    conn: ResolvedRemoteConn,
    remoteCmd: string,
    opts?: { stdinData?: string; timeoutMs?: number; redactValues?: string[] }
  ): Promise<{ ok: boolean; code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      const child = spawn(this.sshBin, [...conn.sshArgsPrefix, conn.dest, remoteCmd], {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.activeChildren.add(child);
      let stdout = '';
      let stderr = '';
      let settled = false;
      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.activeChildren.delete(child);
        const safeErr = redactSessionLogText(stderr, opts?.redactValues).text;
        resolve({ ok: code === 0, code, stdout, stderr: safeErr });
      };
      const timer = setTimeout(() => {
        void killProcessTree(child).then(() => finish(null));
      }, opts?.timeoutMs ?? 20_000);

      child.stdout?.on('data', (d: Buffer) => {
        stdout += d.toString('utf8');
      });
      child.stderr?.on('data', (d: Buffer) => {
        stderr += d.toString('utf8');
      });
      child.once('error', (err) => {
        stderr += err.message;
        finish(null);
      });
      child.once('close', (code) => finish(code));

      if (opts?.stdinData !== undefined) {
        child.stdin?.write(opts.stdinData);
      }
      child.stdin?.end();
    });
  }

  public listLocalDir(dirPath?: string): { ok: boolean; path: string; entries: SftpEntryItem[]; error?: string } {
    const resolved = path.resolve(dirPath?.trim() || os.homedir());
    try {
      const names = fs.readdirSync(resolved);
      const entries: SftpEntryItem[] = [];
      for (const name of names) {
        const full = path.join(resolved, name);
        try {
          const lst = fs.lstatSync(full);
          const isSymlink = lst.isSymbolicLink();
          let symlinkTarget: string | undefined;
          let isDir = lst.isDirectory();
          if (isSymlink) {
            try {
              symlinkTarget = fs.readlinkSync(full);
              isDir = fs.statSync(full).isDirectory();
            } catch {}
          }
          entries.push({
            name,
            path: full,
            isDir,
            isSymlink,
            symlinkTarget,
            size: lst.size,
            permissions: formatModeBits(lst.mode),
            mtime: lst.mtime.toISOString().slice(0, 19).replace('T', ' '),
            mtimeMs: lst.mtimeMs,
          });
        } catch {
          // Skip unreadable entry
        }
      }
      entries.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      return { ok: true, path: resolved, entries };
    } catch (err) {
      return { ok: false, path: resolved, entries: [], error: err instanceof Error ? err.message : String(err) };
    }
  }

  public async listRemoteDir(
    ref: SftpHostRef,
    remotePath = '.'
  ): Promise<{ ok: boolean; path: string; entries: SftpEntryItem[]; error?: string }> {
    const pChk = validateSafeRemotePathStrict(remotePath || '.');
    if (!pChk.ok) return { ok: false, path: remotePath, entries: [], error: pChk.error };
    const qPath = posixSingleQuote(pChk.path);
    if (!qPath.ok) return { ok: false, path: remotePath, entries: [], error: qPath.error };

    const cRes = await this.resolveRemoteConn(ref);
    if (!cRes.ok) return { ok: false, path: pChk.path, entries: [], error: cRes.error };

    try {
      const cmd = `LC_ALL=C.UTF-8 sh -c 'cd -- "$1" && pwd && LC_ALL=C.UTF-8 ls -la' _ ${qPath.quoted}`;
      const res = await this.runSshCommand(cRes.conn, cmd);
      if (!res.ok) {
        return { ok: false, path: pChk.path, entries: [], error: res.stderr.trim() || 'Remote listing failed.' };
      }
      const lines = res.stdout.split(/\r?\n/);
      const resolvedDir = (lines.shift() ?? pChk.path).trim() || pChk.path;
      const entries = parsePosixLsEntries(lines.join('\n'), resolvedDir);
      return { ok: true, path: resolvedDir, entries };
    } finally {
      await cRes.conn.release();
    }
  }

  public async statRemoteFile(
    ref: SftpHostRef,
    remotePath: string
  ): Promise<{ ok: true; stat: RemoteFileStatSnapshot } | { ok: false; error: string }> {
    const pChk = validateSafeRemotePathStrict(remotePath);
    if (!pChk.ok) return { ok: false, error: pChk.error };
    const qPath = posixSingleQuote(pChk.path);
    if (!qPath.ok) return { ok: false, error: qPath.error };

    const cRes = await this.resolveRemoteConn(ref);
    if (!cRes.ok) return { ok: false, error: cRes.error };

    try {
      const cmd = `sh -c 'if [ -e "$1" ]; then stat -c "%s %Y" -- "$1"; sha256sum -- "$1" 2>/dev/null | cut -d" " -f1; else echo "__TERMI_MISSING__"; fi' _ ${qPath.quoted}`;
      const res = await this.runSshCommand(cRes.conn, cmd);
      if (!res.ok) return { ok: false, error: res.stderr.trim() || 'Remote stat failed.' };
      const lines = res.stdout.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines[0] === '__TERMI_MISSING__' || lines.length === 0) {
        return { ok: true, stat: { exists: false, size: 0, mtimeEpochSec: 0 } };
      }
      const [sizeStr, mtimeStr] = lines[0].split(/\s+/);
      const size = Number.parseInt(sizeStr ?? '0', 10) || 0;
      const mtimeEpochSec = Number.parseInt(mtimeStr ?? '0', 10) || 0;
      const sha256 = lines[1] && /^[0-9a-f]{64}$/i.test(lines[1]) ? lines[1].toLowerCase() : undefined;
      return { ok: true, stat: { exists: true, size, mtimeEpochSec, sha256 } };
    } finally {
      await cRes.conn.release();
    }
  }

  public async mkdir(params: {
    side: 'local' | 'remote';
    ref?: SftpHostRef;
    parentPath: string;
    name: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const cleanName = params.name.trim();
    if (!cleanName || cleanName.includes('/') || cleanName.includes('\\') || cleanName.includes('..') || /[\x00-\x1f\x7f]/.test(cleanName)) {
      return { ok: false, error: 'Invalid folder name.' };
    }
    if (params.side === 'local') {
      try {
        fs.mkdirSync(path.join(path.resolve(params.parentPath), cleanName), { recursive: true });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    if (!params.ref) return { ok: false, error: 'Remote host is required.' };
    const full = path.posix.join(params.parentPath, cleanName);
    const pChk = validateSafeRemotePathStrict(full);
    if (!pChk.ok) return { ok: false, error: pChk.error };
    const q = posixSingleQuote(pChk.path);
    if (!q.ok) return { ok: false, error: q.error };
    const cRes = await this.resolveRemoteConn(params.ref);
    if (!cRes.ok) return { ok: false, error: cRes.error };
    try {
      const res = await this.runSshCommand(cRes.conn, `sh -c 'mkdir -p -- "$1"' _ ${q.quoted}`);
      return res.ok ? { ok: true } : { ok: false, error: res.stderr.trim() || 'mkdir failed.' };
    } finally {
      await cRes.conn.release();
    }
  }

  public async rename(params: {
    side: 'local' | 'remote';
    ref?: SftpHostRef;
    oldPath: string;
    newName: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const cleanName = params.newName.trim();
    if (!cleanName || cleanName.includes('/') || cleanName.includes('\\') || cleanName.includes('..') || /[\x00-\x1f\x7f]/.test(cleanName)) {
      return { ok: false, error: 'Invalid new name.' };
    }
    if (params.side === 'local') {
      try {
        const oldFull = path.resolve(params.oldPath);
        const newFull = path.join(path.dirname(oldFull), cleanName);
        fs.renameSync(oldFull, newFull);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    if (!params.ref) return { ok: false, error: 'Remote host is required.' };
    const oldChk = validateSafeRemotePathStrict(params.oldPath);
    if (!oldChk.ok) return { ok: false, error: oldChk.error };
    const newFull = path.posix.join(path.posix.dirname(oldChk.path), cleanName);
    const newChk = validateSafeRemotePathStrict(newFull);
    if (!newChk.ok) return { ok: false, error: newChk.error };
    const qOld = posixSingleQuote(oldChk.path);
    const qNew = posixSingleQuote(newChk.path);
    if (!qOld.ok || !qNew.ok) return { ok: false, error: 'Invalid path quoting.' };
    const cRes = await this.resolveRemoteConn(params.ref);
    if (!cRes.ok) return { ok: false, error: cRes.error };
    try {
      const res = await this.runSshCommand(cRes.conn, `sh -c 'mv -n -- "$1" "$2"' _ ${qOld.quoted} ${qNew.quoted}`);
      return res.ok ? { ok: true } : { ok: false, error: res.stderr.trim() || 'rename failed.' };
    } finally {
      await cRes.conn.release();
    }
  }

  public async deleteEntry(params: {
    side: 'local' | 'remote';
    ref?: SftpHostRef;
    targetPath: string;
    isDir?: boolean;
  }): Promise<{ ok: boolean; error?: string }> {
    if (params.side === 'local') {
      try {
        fs.rmSync(path.resolve(params.targetPath), { recursive: Boolean(params.isDir), force: false });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    if (!params.ref) return { ok: false, error: 'Remote host is required.' };
    const pChk = validateSafeRemotePathStrict(params.targetPath);
    if (!pChk.ok) return { ok: false, error: pChk.error };
    if (pChk.path === '/' || pChk.path === '.') {
      return { ok: false, error: 'Refusing to delete root or current directory.' };
    }
    const q = posixSingleQuote(pChk.path);
    if (!q.ok) return { ok: false, error: q.error };
    const cRes = await this.resolveRemoteConn(params.ref);
    if (!cRes.ok) return { ok: false, error: cRes.error };
    try {
      const cmd = params.isDir
        ? `sh -c 'rm -rf -- "$1"' _ ${q.quoted}`
        : `sh -c 'rm -f -- "$1"' _ ${q.quoted}`;
      const res = await this.runSshCommand(cRes.conn, cmd);
      return res.ok ? { ok: true } : { ok: false, error: res.stderr.trim() || 'delete failed.' };
    } finally {
      await cRes.conn.release();
    }
  }

  // ==================== RESUMABLE TRANSFER QUEUE ====================

  public enqueueTransfer(params: {
    kind: SftpTransferKind;
    sourceRef?: SftpHostRef;
    destRef?: SftpHostRef;
    sourcePath: string;
    destDir: string;
    fileName?: string;
    autoStart?: boolean;
  }): { ok: true; item: SftpTransferItem; completion: Promise<SftpTransferItem> } | { ok: false; error: string } {
    const safeNameRes = sanitizeLocalTempFileName(params.fileName || params.sourcePath);
    if (!safeNameRes.ok) return { ok: false, error: safeNameRes.error };
    const fileName = safeNameRes.fileName;

    const destPath =
      params.kind === 'download'
        ? path.join(path.resolve(params.destDir), fileName)
        : path.posix.join(params.destDir, fileName);

    const id = `xfer-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const item: SftpTransferItem = {
      id,
      kind: params.kind,
      fileName,
      sourceLabel: params.sourceRef ? ('hostId' in params.sourceRef ? this.vault.getHostById(params.sourceRef.hostId)?.name ?? 'remote' : params.sourceRef.label ?? params.sourceRef.target.host) : 'Local',
      destLabel: params.destRef ? ('hostId' in params.destRef ? this.vault.getHostById(params.destRef.hostId)?.name ?? 'remote' : params.destRef.label ?? params.destRef.target.host) : 'Local',
      sourcePath: params.sourcePath,
      destPath,
      sourceHostId: params.sourceRef && 'hostId' in params.sourceRef ? params.sourceRef.hostId : undefined,
      destHostId: params.destRef && 'hostId' in params.destRef ? params.destRef.hostId : undefined,
      totalBytes: 0,
      transferredBytes: 0,
      percent: 0,
      speedBytesPerSec: 0,
      status: 'queued',
      resumable: true,
      resumeOffsetBytes: 0,
      createdAt: now,
      updatedAt: now,
    };

    const internal: InternalTransfer = {
      item,
      sourceRef: params.sourceRef,
      destRef: params.destRef,
      activeChild: null,
      pausedByUser: false,
      cancelledByUser: false,
      stagingDir: null,
    };
    this.transfers.set(id, internal);
    this.emit();

    const completion = params.autoStart === false ? Promise.resolve({ ...item }) : this.executeTransfer(internal);
    return { ok: true, item: { ...item }, completion };
  }

  public async transferAction(
    action: 'pause' | 'resume' | 'retry' | 'cancel' | 'clear-finished',
    transferId?: string
  ): Promise<{ ok: boolean; error?: string }> {
    if (action === 'clear-finished') {
      for (const [id, t] of this.transfers.entries()) {
        if (t.item.status === 'completed' || t.item.status === 'cancelled' || t.item.status === 'failed') {
          this.transfers.delete(id);
        }
      }
      this.emit();
      return { ok: true };
    }
    if (!transferId) return { ok: false, error: 'transferId is required.' };
    const t = this.transfers.get(transferId);
    if (!t) return { ok: false, error: 'Transfer not found.' };

    if (action === 'pause') {
      if (!canTransitionTransferStatus(t.item.status, 'paused')) return { ok: false, error: 'Cannot pause in current state.' };
      t.pausedByUser = true;
      await killProcessTree(t.activeChild);
      t.item.status = 'paused';
      t.item.speedBytesPerSec = 0;
      t.item.updatedAt = new Date().toISOString();
      this.emit();
      return { ok: true };
    }

    if (action === 'cancel') {
      t.cancelledByUser = true;
      await killProcessTree(t.activeChild);
      // Clean partial local file or staging directory
      if (t.item.kind === 'download') {
        try {
          const part = `${t.item.destPath}.termi-part`;
          if (fs.existsSync(part)) fs.unlinkSync(part);
        } catch {}
      }
      if (t.stagingDir) {
        try {
          fs.rmSync(t.stagingDir, { recursive: true, force: true });
        } catch {}
        t.stagingDir = null;
      }
      t.item.status = 'cancelled';
      t.item.speedBytesPerSec = 0;
      t.item.updatedAt = new Date().toISOString();
      this.emit();
      return { ok: true };
    }

    // resume / retry
    if (action === 'resume' && !canTransitionTransferStatus(t.item.status, 'resuming')) {
      return { ok: false, error: 'Cannot resume in current state.' };
    }
    t.pausedByUser = false;
    t.cancelledByUser = false;
    t.item.status = action === 'resume' ? 'resuming' : 'queued';
    t.item.error = undefined;
    t.item.updatedAt = new Date().toISOString();
    this.emit();
    const done = await this.executeTransfer(t);
    return { ok: done.status === 'completed', error: done.error };
  }

  private async executeTransfer(t: InternalTransfer): Promise<SftpTransferItem> {
    if (t.item.kind === 'download') {
      return this.runDownload(t);
    }
    if (t.item.kind === 'upload') {
      return this.runUpload(t);
    }
    return this.runRemoteToRemote(t);
  }

  private async runDownload(t: InternalTransfer): Promise<SftpTransferItem> {
    if (!t.sourceRef) {
      t.item.status = 'failed';
      t.item.error = 'Missing source remote host.';
      this.emit();
      return { ...t.item };
    }
    const remoteChk = validateSafeRemotePathStrict(t.item.sourcePath);
    if (!remoteChk.ok) {
      t.item.status = 'failed';
      t.item.error = remoteChk.error;
      this.emit();
      return { ...t.item };
    }

    const statRes = await this.statRemoteFile(t.sourceRef, remoteChk.path);
    if (!statRes.ok || !statRes.stat.exists) {
      t.item.status = 'failed';
      t.item.error = statRes.ok ? 'Remote file does not exist.' : statRes.error;
      this.emit();
      return { ...t.item };
    }

    t.item.totalBytes = statRes.stat.size;
    fs.mkdirSync(path.dirname(t.item.destPath), { recursive: true });
    const partPath = `${t.item.destPath}.termi-part`;
    const existingBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    const plan = computeResumePlan(t.item.totalBytes, existingBytes);
    const offset = plan.offsetBytes;
    t.item.resumeOffsetBytes = offset;
    t.item.transferredBytes = offset;
    t.item.percent = t.item.totalBytes > 0 ? Math.min(100, Math.round((offset / t.item.totalBytes) * 100)) : 0;
    t.item.status = offset > 0 ? 'resuming' : 'running';
    t.item.updatedAt = new Date().toISOString();
    this.emit();

    if (plan.mode === 'already-complete') {
      fs.renameSync(partPath, t.item.destPath);
      if (statRes.stat.sha256) {
        const localHash = await sha256File(t.item.destPath);
        t.item.verifiedSha256 = localHash === statRes.stat.sha256;
      }
      t.item.status = 'completed';
      t.item.percent = 100;
      t.item.updatedAt = new Date().toISOString();
      this.emit();
      return { ...t.item };
    }

    const qRemote = posixSingleQuote(remoteChk.path);
    if (!qRemote.ok) {
      t.item.status = 'failed';
      t.item.error = qRemote.error;
      this.emit();
      return { ...t.item };
    }

    const cRes = await this.resolveRemoteConn(t.sourceRef);
    if (!cRes.ok) {
      t.item.status = 'failed';
      t.item.error = cRes.error;
      this.emit();
      return { ...t.item };
    }

    const startedAt = Date.now();
    let bytesSinceStart = 0;
    let lastEmit = 0;
    let stderr = '';
    const cmd = `sh -c 'tail -c +$1 -- "$2"' _ ${offset + 1} ${qRemote.quoted}`;
    const flags = offset > 0 && plan.mode === 'resume' ? 'a' : 'w';

    try {
      const exitCode = await new Promise<number | null>((resolve) => {
        const ws = fs.createWriteStream(partPath, { flags });
        const child = spawn(this.sshBin, [...cRes.conn.sshArgsPrefix, cRes.conn.dest, cmd], {
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        t.activeChild = child;
        this.activeChildren.add(child);
        t.item.status = 'running';
        this.emit();

        child.stdout?.on('data', (chunk: Buffer) => {
          ws.write(chunk);
          t.item.transferredBytes += chunk.byteLength;
          bytesSinceStart += chunk.byteLength;
          if (t.item.totalBytes > 0) {
            t.item.percent = Math.min(99, Math.round((t.item.transferredBytes / t.item.totalBytes) * 100));
          }
          const now = Date.now();
          if (now - lastEmit >= 120) {
            lastEmit = now;
            const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
            t.item.speedBytesPerSec = Math.round(bytesSinceStart / elapsedSec);
            t.item.updatedAt = new Date().toISOString();
            this.emit();
          }
        });
        child.stderr?.on('data', (d: Buffer) => {
          stderr += d.toString('utf8');
        });
        child.once('error', (err) => {
          stderr += err.message;
          ws.end(() => resolve(null));
        });
        child.once('close', (code) => {
          this.activeChildren.delete(child);
          t.activeChild = null;
          ws.end(() => resolve(code));
        });
      });

      if (t.pausedByUser) {
        t.item.status = 'paused';
        t.item.speedBytesPerSec = 0;
        this.emit();
        return { ...t.item };
      }
      if (t.cancelledByUser) {
        try {
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
        } catch {}
        t.item.status = 'cancelled';
        this.emit();
        return { ...t.item };
      }

      if (exitCode !== 0) {
        t.item.status = 'failed';
        t.item.permissionDenied = /permission denied/i.test(stderr);
        t.item.error = redactSessionLogText(stderr).text.trim() || `Download exited with code ${String(exitCode)}`;
        this.emit();
        return { ...t.item };
      }

      fs.renameSync(partPath, t.item.destPath);
      if (statRes.stat.sha256) {
        const localHash = await sha256File(t.item.destPath);
        t.item.verifiedSha256 = localHash === statRes.stat.sha256;
        if (!t.item.verifiedSha256) {
          t.item.status = 'failed';
          t.item.error = 'SHA-256 verification mismatch after download.';
          this.emit();
          return { ...t.item };
        }
      }
      t.item.status = 'completed';
      t.item.percent = 100;
      t.item.speedBytesPerSec = 0;
      t.item.updatedAt = new Date().toISOString();
      this.emit();
      return { ...t.item };
    } finally {
      await cRes.conn.release();
    }
  }

  private async runUpload(t: InternalTransfer): Promise<SftpTransferItem> {
    if (!t.destRef) {
      t.item.status = 'failed';
      t.item.error = 'Missing destination remote host.';
      this.emit();
      return { ...t.item };
    }
    const localPath = path.resolve(t.item.sourcePath);
    if (!fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) {
      t.item.status = 'failed';
      t.item.error = 'Local source file does not exist.';
      this.emit();
      return { ...t.item };
    }
    const remoteChk = validateSafeRemotePathStrict(t.item.destPath);
    if (!remoteChk.ok) {
      t.item.status = 'failed';
      t.item.error = remoteChk.error;
      this.emit();
      return { ...t.item };
    }

    const totalBytes = fs.statSync(localPath).size;
    const localHash = await sha256File(localPath);
    t.item.totalBytes = totalBytes;

    const partRemote = `${remoteChk.path}.termi-part`;
    const partStat = await this.statRemoteFile(t.destRef, partRemote);
    const existingBytes = partStat.ok && partStat.stat.exists ? partStat.stat.size : 0;
    const plan = computeResumePlan(totalBytes, existingBytes);
    const offset = plan.offsetBytes;
    t.item.resumeOffsetBytes = offset;
    t.item.transferredBytes = offset;
    t.item.status = offset > 0 ? 'resuming' : 'running';
    this.emit();

    const qPart = posixSingleQuote(partRemote);
    const qDest = posixSingleQuote(remoteChk.path);
    if (!qPart.ok || !qDest.ok) {
      t.item.status = 'failed';
      t.item.error = 'Invalid remote path quoting.';
      this.emit();
      return { ...t.item };
    }

    const cRes = await this.resolveRemoteConn(t.destRef);
    if (!cRes.ok) {
      t.item.status = 'failed';
      t.item.error = cRes.error;
      this.emit();
      return { ...t.item };
    }

    const startedAt = Date.now();
    let bytesSinceStart = 0;
    let lastEmit = 0;
    let stderr = '';
    const op = offset > 0 && plan.mode === 'resume' ? '>>' : '>';
    const cmd = `sh -c 'cat ${op} "$1"' _ ${qPart.quoted}`;

    try {
      const exitCode = await new Promise<number | null>((resolve) => {
        const child = spawn(this.sshBin, [...cRes.conn.sshArgsPrefix, cRes.conn.dest, cmd], {
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'ignore', 'pipe'],
        });
        t.activeChild = child;
        this.activeChildren.add(child);
        t.item.status = 'running';
        this.emit();

        const rs = fs.createReadStream(localPath, { start: offset, highWaterMark: 64 * 1024 });
        rs.on('data', (chunk: string | Buffer) => {
          const byteLen = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength;
          t.item.transferredBytes += byteLen;
          bytesSinceStart += byteLen;
          if (totalBytes > 0) {
            t.item.percent = Math.min(99, Math.round((t.item.transferredBytes / totalBytes) * 100));
          }
          const now = Date.now();
          if (now - lastEmit >= 120) {
            lastEmit = now;
            const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
            t.item.speedBytesPerSec = Math.round(bytesSinceStart / elapsedSec);
            t.item.updatedAt = new Date().toISOString();
            this.emit();
          }
        });
        rs.pipe(child.stdin!);
        child.stdin?.on('error', () => {
          rs.destroy();
        });
        child.stderr?.on('data', (d: Buffer) => {
          stderr += d.toString('utf8');
        });
        child.once('error', (err) => {
          stderr += err.message;
          rs.destroy();
          resolve(null);
        });
        child.once('close', (code) => {
          this.activeChildren.delete(child);
          t.activeChild = null;
          resolve(code);
        });
      });

      if (t.pausedByUser) {
        t.item.status = 'paused';
        t.item.speedBytesPerSec = 0;
        this.emit();
        return { ...t.item };
      }
      if (t.cancelledByUser) {
        await this.runSshCommand(cRes.conn, `sh -c 'rm -f -- "$1"' _ ${qPart.quoted}`);
        t.item.status = 'cancelled';
        this.emit();
        return { ...t.item };
      }
      if (exitCode !== 0) {
        t.item.status = 'failed';
        t.item.permissionDenied = /permission denied/i.test(stderr);
        t.item.error = redactSessionLogText(stderr).text.trim() || `Upload exited with code ${String(exitCode)}`;
        this.emit();
        return { ...t.item };
      }

      // Atomically verify & move remote .termi-part into place
      const finalizeCmd = `sh -c 'mv -f -- "$1" "$2" && sha256sum -- "$2" | cut -d" " -f1' _ ${qPart.quoted} ${qDest.quoted}`;
      const fin = await this.runSshCommand(cRes.conn, finalizeCmd);
      if (!fin.ok) {
        t.item.status = 'failed';
        t.item.permissionDenied = /permission denied/i.test(fin.stderr);
        t.item.error = fin.stderr.trim() || 'Failed to finalize uploaded file.';
        this.emit();
        return { ...t.item };
      }

      const remoteHash = fin.stdout.trim().toLowerCase();
      t.item.verifiedSha256 = remoteHash === localHash;
      if (remoteHash && !t.item.verifiedSha256) {
        t.item.status = 'failed';
        t.item.error = 'SHA-256 verification mismatch after upload.';
        this.emit();
        return { ...t.item };
      }

      t.item.status = 'completed';
      t.item.percent = 100;
      t.item.speedBytesPerSec = 0;
      t.item.updatedAt = new Date().toISOString();
      this.emit();
      return { ...t.item };
    } finally {
      await cRes.conn.release();
    }
  }

  private async runRemoteToRemote(t: InternalTransfer): Promise<SftpTransferItem> {
    if (!t.sourceRef || !t.destRef) {
      t.item.status = 'failed';
      t.item.error = 'Remote-to-remote transfer requires both source and destination hosts.';
      this.emit();
      return { ...t.item };
    }

    const stagingDir = path.join(this.stagingRoot, t.item.id);
    t.stagingDir = stagingDir;
    lockDirToCurrentUser(stagingDir);
    const stagingFile = path.join(stagingDir, t.item.fileName);

    try {
      // Phase 1: Source -> locked user-only staging
      const dlProxy: InternalTransfer = {
        ...t,
        item: { ...t.item, kind: 'download', destPath: stagingFile },
      };
      const dlRes = await this.runDownload(dlProxy);
      t.item.totalBytes = dlRes.totalBytes;
      t.item.transferredBytes = Math.round(dlRes.transferredBytes / 2);
      t.item.percent = Math.round(dlRes.percent / 2);
      if (dlRes.status !== 'completed') {
        t.item.status = dlRes.status;
        t.item.error = dlRes.error;
        this.emit();
        return { ...t.item };
      }

      // Phase 2: Staging -> Destination
      const ulProxy: InternalTransfer = {
        ...t,
        item: { ...t.item, kind: 'upload', sourcePath: stagingFile },
      };
      const ulRes = await this.runUpload(ulProxy);
      t.item.transferredBytes = ulRes.transferredBytes;
      t.item.percent = ulRes.status === 'completed' ? 100 : Math.min(99, 50 + Math.round(ulRes.percent / 2));
      t.item.verifiedSha256 = ulRes.verifiedSha256;
      t.item.status = ulRes.status;
      t.item.error = ulRes.error;
      t.item.permissionDenied = ulRes.permissionDenied;
      t.item.updatedAt = new Date().toISOString();
      this.emit();
      return { ...t.item };
    } finally {
      // Unconditionally remove local staging dir so zero temp bytes survive
      try {
        if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {}
      t.stagingDir = null;
    }
  }

  // ==================== REMOTE EDIT, CONFLICT DETECTION & SAFE SUDO ====================

  public async openRemoteEdit(params: {
    ref: SftpHostRef;
    hostId: string;
    remotePath: string;
    editor: SftpEditorPreset;
    launchEditor?: boolean;
  }): Promise<{ ok: true; session: RemoteEditSessionView } | { ok: false; error: string }> {
    const pChk = validateSafeRemotePathStrict(params.remotePath);
    if (!pChk.ok) return { ok: false, error: pChk.error };
    const nameChk = sanitizeLocalTempFileName(pChk.path);
    if (!nameChk.ok) return { ok: false, error: nameChk.error };

    const statRes = await this.statRemoteFile(params.ref, pChk.path);
    if (!statRes.ok) return { ok: false, error: statRes.error };
    if (!statRes.stat.exists) return { ok: false, error: 'Remote file does not exist.' };

    const editId = `edit-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const editDir = path.join(this.editRoot, editId);
    lockDirToCurrentUser(editDir);
    const localTempPath = path.join(editDir, nameChk.fileName);

    const dl = this.enqueueTransfer({
      kind: 'download',
      sourceRef: params.ref,
      sourcePath: pChk.path,
      destDir: editDir,
      fileName: nameChk.fileName,
    });
    if (!dl.ok) {
      fs.rmSync(editDir, { recursive: true, force: true });
      return { ok: false, error: dl.error };
    }
    const dlDone = await dl.completion;
    if (dlDone.status !== 'completed') {
      fs.rmSync(editDir, { recursive: true, force: true });
      return { ok: false, error: dlDone.error || 'Failed to download remote file for editing.' };
    }
    lockFileToCurrentUser(localTempPath);
    const localHash = await sha256File(localTempPath);

    const now = new Date().toISOString();
    const view: RemoteEditSessionView = {
      editId,
      hostId: params.hostId,
      hostLabel: dlDone.sourceLabel,
      remotePath: pChk.path,
      fileName: nameChk.fileName,
      localTempPath,
      editor: params.editor,
      status: 'watching',
      baseline: statRes.stat,
      localHash,
      createdAt: now,
      updatedAt: now,
    };

    const internal: InternalEditSession = {
      view,
      ref: params.ref,
      editDir,
      watcher: null,
      debounceTimer: null,
      suppressNextWatch: false,
    };

    try {
      internal.watcher = fs.watch(localTempPath, () => {
        if (internal.debounceTimer) clearTimeout(internal.debounceTimer);
        internal.debounceTimer = setTimeout(() => {
          void this.handleLocalEditChange(internal);
        }, 200);
      });
    } catch {
      // Non-fatal; user can still trigger upload manually
    }

    this.editSessions.set(editId, internal);
    this.emit();

    if (params.launchEditor !== false) {
      if (params.editor === 'default') {
        await this.openDefaultEditor?.(localTempPath);
      } else {
        const exe = resolveEditorExecutable(params.editor);
        if (exe) {
          try {
            const ed = spawn(exe, [localTempPath], {
              detached: true,
              stdio: 'ignore',
              shell: false,
              windowsHide: false,
            });
            ed.unref();
          } catch {
            await this.openDefaultEditor?.(localTempPath);
          }
        } else {
          await this.openDefaultEditor?.(localTempPath);
        }
      }
    }

    return { ok: true, session: { ...view } };
  }

  private async handleLocalEditChange(internal: InternalEditSession): Promise<void> {
    if (internal.view.status === 'closed') return;
    if (internal.suppressNextWatch) {
      internal.suppressNextWatch = false;
      return;
    }
    if (!fs.existsSync(internal.view.localTempPath)) return;
    try {
      const nextHash = await sha256File(internal.view.localTempPath);
      if (nextHash !== internal.view.localHash) {
        internal.view.status = 'dirty-prompt';
        internal.view.updatedAt = new Date().toISOString();
        this.emit();
      }
    } catch {}
  }

  public async uploadRemoteEdit(params: {
    editId: string;
    resolution: 'check' | 'overwrite' | 'save-as';
    saveAsPath?: string;
    sudoPassword?: string;
  }): Promise<{
    ok: boolean;
    conflict?: boolean;
    conflictReasons?: RemoteConflictReason[];
    needsSudo?: boolean;
    session?: RemoteEditSessionView;
    error?: string;
  }> {
    const internal = this.editSessions.get(params.editId);
    if (!internal) return { ok: false, error: 'Remote edit session not found.' };

    const targetPathRaw = params.resolution === 'save-as' ? params.saveAsPath ?? '' : internal.view.remotePath;
    const pChk = validateSafeRemotePathStrict(targetPathRaw);
    if (!pChk.ok) return { ok: false, error: pChk.error, session: { ...internal.view } };

    // Conflict check against live remote stat before overwriting!
    if (params.resolution === 'check') {
      const curStatRes = await this.statRemoteFile(internal.ref, pChk.path);
      if (!curStatRes.ok) {
        internal.view.status = 'error';
        internal.view.lastError = curStatRes.error;
        this.emit();
        return { ok: false, error: curStatRes.error, session: { ...internal.view } };
      }
      const conflict = detectRemoteEditConflict(internal.view.baseline, curStatRes.stat);
      if (conflict.hasConflict) {
        internal.view.status = 'conflict';
        internal.view.currentRemote = curStatRes.stat;
        internal.view.updatedAt = new Date().toISOString();
        this.emit();
        return {
          ok: false,
          conflict: true,
          conflictReasons: conflict.reasons,
          session: { ...internal.view },
        };
      }
    }

    internal.view.status = 'uploading';
    internal.view.lastError = undefined;
    this.emit();

    const localBytes = fs.readFileSync(internal.view.localTempPath);
    const qTarget = posixSingleQuote(pChk.path);
    if (!qTarget.ok) return { ok: false, error: qTarget.error };

    // Safe `sudo` promotion flow (password strictly via stdin once, NEVER in args/env/logs/disk!)
    if (params.sudoPassword !== undefined && params.sudoPassword.length > 0) {
      const remoteTemp = `/tmp/.termi-sudo-${crypto.randomBytes(8).toString('hex')}`;
      const qTemp = posixSingleQuote(remoteTemp);
      if (!qTemp.ok) return { ok: false, error: qTemp.error };
      const promoteRes = buildSafeSudoPromoteRemoteCommand(remoteTemp, pChk.path);
      if (!promoteRes.ok) return { ok: false, error: promoteRes.error };

      const cRes = await this.resolveRemoteConn(internal.ref);
      if (!cRes.ok) return { ok: false, error: cRes.error };

      try {
        // 1. Write user-owned remote temp file (`umask 077`)
        const stageCode = await new Promise<number | null>((resolve) => {
          const child = spawn(
            this.sshBin,
            [...cRes.conn.sshArgsPrefix, cRes.conn.dest, `umask 077 && cat > ${qTemp.quoted}`],
            { shell: false, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }
          );
          this.activeChildren.add(child);
          child.stdin?.write(localBytes);
          child.stdin?.end();
          child.once('close', (code) => {
            this.activeChildren.delete(child);
            resolve(code);
          });
          child.once('error', () => {
            this.activeChildren.delete(child);
            resolve(null);
          });
        });

        if (stageCode !== 0) {
          internal.view.status = 'error';
          internal.view.lastError = 'Failed to upload temporary file for sudo promotion.';
          this.emit();
          return { ok: false, error: internal.view.lastError, session: { ...internal.view } };
        }

        // 2. Promote temp file via `sudo -S -p ""` piping password strictly via stdin once
        const sudoOut = await this.runSshCommand(cRes.conn, promoteRes.command, {
          stdinData: `${params.sudoPassword}\n`,
          timeoutMs: 15_000,
          redactValues: [params.sudoPassword],
        });

        this.policy.recordAudit({
          source: 'credential-op',
          action: 'sftp:edit-sudo-save',
          executable: 'ssh',
          args: [cRes.conn.dest, 'sudo -S cp <temp> ' + pChk.path],
          cwd: internal.editDir,
          riskLevel: 'caution',
          approved: true,
          ok: sudoOut.ok,
          exitCode: sudoOut.code,
          elapsedMs: 0,
        });

        if (!sudoOut.ok) {
          const cleanMsg = redactSessionLogText(sudoOut.stderr, [params.sudoPassword]).text.trim();
          internal.view.status = 'sudo-required';
          internal.view.needsSudo = true;
          internal.view.lastError = cleanMsg || 'sudo promotion failed.';
          this.emit();
          return { ok: false, needsSudo: true, error: internal.view.lastError, session: { ...internal.view } };
        }
      } finally {
        await cRes.conn.release();
      }
    } else {
      // Standard unprivileged upload
      const cRes = await this.resolveRemoteConn(internal.ref);
      if (!cRes.ok) return { ok: false, error: cRes.error };
      try {
        const res = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
          const child = spawn(
            this.sshBin,
            [...cRes.conn.sshArgsPrefix, cRes.conn.dest, `sh -c 'cat > "$1"' _ ${qTarget.quoted}`],
            { shell: false, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }
          );
          this.activeChildren.add(child);
          let errBuf = '';
          child.stderr?.on('data', (d: Buffer) => {
            errBuf += d.toString('utf8');
          });
          child.stdin?.write(localBytes);
          child.stdin?.end();
          child.once('close', (code) => {
            this.activeChildren.delete(child);
            resolve({ code, stderr: errBuf });
          });
          child.once('error', (err) => {
            this.activeChildren.delete(child);
            resolve({ code: null, stderr: err.message });
          });
        });

        if (res.code !== 0) {
          const isPerm = /permission denied|read-only file system/i.test(res.stderr);
          internal.view.status = isPerm ? 'sudo-required' : 'error';
          internal.view.needsSudo = isPerm;
          internal.view.lastError = redactSessionLogText(res.stderr).text.trim() || 'Upload failed.';
          this.emit();
          return {
            ok: false,
            needsSudo: isPerm,
            error: internal.view.lastError,
            session: { ...internal.view },
          };
        }
      } finally {
        await cRes.conn.release();
      }
    }

    // Refresh baseline snapshot after successful save
    const newStat = await this.statRemoteFile(internal.ref, pChk.path);
    if (newStat.ok) internal.view.baseline = newStat.stat;
    internal.view.remotePath = pChk.path;
    internal.view.localHash = await sha256File(internal.view.localTempPath);
    internal.view.needsSudo = false;
    internal.view.status = 'synced';
    internal.view.currentRemote = undefined;
    internal.view.updatedAt = new Date().toISOString();
    this.emit();
    return { ok: true, session: { ...internal.view } };
  }

  public async reloadRemoteEdit(editId: string): Promise<{ ok: boolean; error?: string; session?: RemoteEditSessionView }> {
    const internal = this.editSessions.get(editId);
    if (!internal) return { ok: false, error: 'Remote edit session not found.' };

    const statRes = await this.statRemoteFile(internal.ref, internal.view.remotePath);
    if (!statRes.ok || !statRes.stat.exists) {
      return { ok: false, error: statRes.ok ? 'Remote file no longer exists.' : statRes.error };
    }

    internal.suppressNextWatch = true;
    const dl = this.enqueueTransfer({
      kind: 'download',
      sourceRef: internal.ref,
      sourcePath: internal.view.remotePath,
      destDir: internal.editDir,
      fileName: internal.view.fileName,
    });
    if (!dl.ok) return { ok: false, error: dl.error };
    const done = await dl.completion;
    if (done.status !== 'completed') return { ok: false, error: done.error || 'Reload failed.' };

    internal.view.baseline = statRes.stat;
    internal.view.localHash = await sha256File(internal.view.localTempPath);
    internal.view.status = 'watching';
    internal.view.currentRemote = undefined;
    internal.view.lastError = undefined;
    internal.view.updatedAt = new Date().toISOString();
    this.emit();
    return { ok: true, session: { ...internal.view } };
  }

  public async closeRemoteEdit(editId: string): Promise<void> {
    const internal = this.editSessions.get(editId);
    if (!internal) return;
    internal.view.status = 'closed';
    if (internal.debounceTimer) {
      clearTimeout(internal.debounceTimer);
      internal.debounceTimer = null;
    }
    try {
      internal.watcher?.close();
    } catch {}
    internal.watcher = null;
    this.editSessions.delete(editId);
    try {
      if (fs.existsSync(internal.editDir)) {
        fs.rmSync(internal.editDir, { recursive: true, force: true });
      }
    } catch {}
    this.emit();
  }

  public async disposeAll(): Promise<void> {
    const children = [...this.activeChildren];
    await Promise.all(children.map((c) => killProcessTree(c)));
    this.activeChildren.clear();

    const editIds = [...this.editSessions.keys()];
    await Promise.all(editIds.map((id) => this.closeRemoteEdit(id)));

    for (const root of [this.stagingRoot, this.editRoot]) {
      try {
        if (fs.existsSync(root)) {
          fs.rmSync(root, { recursive: true, force: true });
        }
      } catch {}
    }
  }
}
