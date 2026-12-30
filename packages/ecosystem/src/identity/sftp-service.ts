import fs from 'node:fs';
import path from 'node:path';
import { redactSensitiveText } from '@termi/shared';
import type { ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type { SafeProcessRunner } from '../execution/safe-runner.js';

export interface SftpConnectionTarget {
  host: string;
  user?: string;
  port?: string;
  identityFile?: string;
  knownHostsFile?: string;
  configFile?: string;
  targetAlias?: string;
  proxyJump?: string;
}

export interface SftpRemoteEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  symlinkTarget?: string;
  size: number;
  permissions: string;
  mtime?: string;
}

const MAX_PREVIEW_BYTES = 64 * 1024;
const UNSAFE_REMOTE_CHAR_RE = /[\x00-\x1f\x7f'"`;|$&<>\\]/;
const SENSITIVE_KEY_NAME_RE =
  /^(?:id_rsa|id_ed25519|id_ecdsa|id_dsa|.*\.pem|.*\.key|.*\.pfx|.*\.p12|\.env(?:\..*)?|authorized_keys)$/i;

/**
 * Strictly validates & normalizes a remote POSIX SFTP path.
 * Blocks null bytes, control chars, shell metacharacters, `..` traversal segments,
 * and escapes outside an optional `baseRoot`.
 */
export function validateRemoteSftpPath(
  remotePath: string,
  baseRoot?: string
): { ok: true; path: string } | { ok: false; error: string } {
  const raw = remotePath.trim();
  if (!raw || raw.length > 1024) {
    return { ok: false, error: 'Remote path must be 1–1024 characters.' };
  }
  if (UNSAFE_REMOTE_CHAR_RE.test(raw)) {
    return { ok: false, error: 'Remote path contains forbidden control or shell characters.' };
  }
  const segments = raw.split('/');
  if (segments.some((seg) => seg === '..')) {
    return { ok: false, error: 'Path traversal segment ("..") is strictly blocked.' };
  }

  let normalized = path.posix.normalize(raw);
  if (!normalized || normalized.startsWith('..') || normalized.includes('/../')) {
    return { ok: false, error: 'Normalized remote path escapes allowed root.' };
  }

  if (baseRoot && baseRoot.trim()) {
    const cleanRoot = path.posix.normalize(baseRoot.trim());
    if (cleanRoot !== '/' && !cleanRoot.startsWith('/')) {
      return { ok: false, error: 'Remote baseRoot must be an absolute POSIX path.' };
    }
    const candidate = normalized.startsWith('/')
      ? normalized
      : path.posix.join(cleanRoot, normalized);
    if (candidate !== cleanRoot && !candidate.startsWith(`${cleanRoot.replace(/\/+$/, '')}/`)) {
      return { ok: false, error: `Path "${candidate}" escapes allowed root "${cleanRoot}".` };
    }
    normalized = candidate;
  }

  return { ok: true, path: normalized };
}

/**
 * Validates a local file transfer target against path traversal and symlink escape (CVE-2026-16099 class).
 */
export function validateLocalTransferTarget(
  localRoot: string,
  relOrFileName: string,
  options?: { allowOverwrite?: boolean }
): { ok: true; targetPath: string } | { ok: false; error: string } {
  if (!relOrFileName || /[\x00-\x1f\x7f]/.test(relOrFileName)) {
    return { ok: false, error: 'Invalid local target filename.' };
  }
  if (relOrFileName.includes('..')) {
    return { ok: false, error: 'Local path traversal ("..") is blocked.' };
  }
  const resolvedRoot = path.resolve(localRoot);
  const realRoot = fs.existsSync(resolvedRoot) ? fs.realpathSync(resolvedRoot) : resolvedRoot;
  const resolvedTarget = path.resolve(resolvedRoot, relOrFileName);

  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    return { ok: false, error: 'Local target escapes allowed root directory.' };
  }

  // Symlink escape defense: verify realpath of existing target or its parent directory
  const checkPath = fs.existsSync(resolvedTarget)
    ? resolvedTarget
    : path.dirname(resolvedTarget);
  if (fs.existsSync(checkPath)) {
    try {
      const realCheck = fs.realpathSync(checkPath);
      if (realCheck !== realRoot && !realCheck.startsWith(`${realRoot}${path.sep}`)) {
        return { ok: false, error: 'Symlink escape outside allowed directory is blocked.' };
      }
    } catch {
      return { ok: false, error: 'Could not verify canonical realpath of transfer destination.' };
    }
  }

  if (fs.existsSync(resolvedTarget)) {
    try {
      const lst = fs.lstatSync(resolvedTarget);
      if (lst.isSymbolicLink()) {
        return { ok: false, error: 'Refusing to overwrite symlink transfer target.' };
      }
    } catch {
      // Ignore
    }
    if (!options?.allowOverwrite) {
      return { ok: false, error: `Refusing to overwrite existing file "${path.basename(resolvedTarget)}".` };
    }
  }

  return { ok: true, targetPath: resolvedTarget };
}

function buildSshBaseArgs(target: SftpConnectionTarget, portFlag: '-P' | '-p'): { ok: true; args: string[]; dest: string } | { ok: false; error: string } {
  const host = target.host.trim();
  if (!host || host.startsWith('-') || !/^[A-Za-z0-9._:-]+$/.test(host)) {
    return { ok: false, error: 'Invalid SSH/SFTP host identifier.' };
  }
  const args: string[] = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=8'];
  if (target.port?.trim()) {
    const portNum = Number.parseInt(target.port.trim(), 10);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return { ok: false, error: 'Invalid SSH/SFTP port.' };
    }
    args.push(portFlag, String(portNum));
  }
  if (target.identityFile?.trim()) {
    const idf = target.identityFile.trim();
    if (/[\x00-\x1f\x7f]/.test(idf) || idf.startsWith('-')) {
      return { ok: false, error: 'Invalid IdentityFile path.' };
    }
    args.push('-i', idf);
  }
  if (target.knownHostsFile?.trim()) {
    const kh = target.knownHostsFile.trim();
    if (
      /[\x00-\x1f\x7f]/.test(kh) ||
      kh.startsWith('-') ||
      kh.includes('..') ||
      /^(?:nul|\/dev\/null)$/i.test(kh)
    ) {
      return { ok: false, error: 'Invalid UserKnownHostsFile path.' };
    }
    args.push('-o', `UserKnownHostsFile=${kh}`);
  }
  const user = target.user?.trim();
  if (user && !/^[A-Za-z0-9._-]+$/.test(user)) {
    return { ok: false, error: 'Invalid SSH/SFTP username.' };
  }
  const dest = user ? `${user}@${host}` : host;
  return { ok: true, args, dest };
}

export function parseSftpLsOutput(output: string, parentDir: string): SftpRemoteEntry[] {
  const entries: SftpRemoteEntry[] = [];
  const baseDir = parentDir.endsWith('/') ? parentDir : `${parentDir}/`;

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('sftp>') || line.startsWith('total ')) continue;
    const match =
      /^([dlcbsp-][rwxstST*-]{9})\s+(?:\d+|\?)\s+\S+\s+\S+\s+(\d+)\s+([A-Za-z]{3}\s+\d+\s+[\d:]+)\s+(.+)$/.exec(
        line
      );
    if (!match) continue;
    const permissions = match[1];
    const size = Number.parseInt(match[2], 10) || 0;
    const rawName = match[4].trim();
    const isSymlink = permissions.startsWith('l');
    const isDir = permissions.startsWith('d');
    const arrowIdx = isSymlink ? rawName.indexOf(' -> ') : -1;
    const rawTarget = arrowIdx >= 0 ? rawName.slice(0, arrowIdx).trim() : rawName;
    const name = rawTarget.includes('/') ? path.posix.basename(rawTarget) : rawTarget;
    if (!name || name === '.' || name === '..') continue;
    entries.push({
      name,
      path: `${baseDir}${name}`.replace(/\/+/g, '/'),
      isDir,
      isSymlink,
      size,
      permissions,
    });
  }

  return entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Security-first SFTP Quick Panel service built over native OpenSSH (`sftp` / `scp`, `shell: false`).
 * - Never exposes private keys to renderer.
 * - Strictly validates remote & local canonical paths against traversal and symlink escapes.
 * - Refuses silent overwrites and never auto-executes transferred files.
 */
export class SftpService {
  private activeHandles = 0;
  private totalOperations = 0;

  constructor(
    private readonly policy: ExecutionPolicyEngine,
    private readonly runner: SafeProcessRunner
  ) {}

  public getDiagnostics(): {
    activeHandles: number;
    activeProcesses: number;
    totalOperations: number;
  } {
    return {
      activeHandles: this.activeHandles,
      activeProcesses: this.runner.getActiveProcessCount('sftp:'),
      totalOperations: this.totalOperations,
    };
  }

  /**
   * Shared handle tracker used by `DualSftpManagerService` so diagnostics always
   * reflect every open SFTP/SSH transfer or edit handle accurately.
   */
  public trackExternalHandle(): () => void {
    this.activeHandles++;
    this.totalOperations++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeHandles = Math.max(0, this.activeHandles - 1);
    };
  }

  public async listRemoteDir(params: {
    target: SftpConnectionTarget;
    remotePath: string;
    baseRoot?: string;
  }): Promise<{ ok: boolean; path: string; entries: SftpRemoteEntry[]; error?: string }> {
    const pCheck = validateRemoteSftpPath(params.remotePath || '.', params.baseRoot);
    if (!pCheck.ok) return { ok: false, path: params.remotePath, entries: [], error: pCheck.error };
    const conn = buildSshBaseArgs(params.target, '-P');
    if (!conn.ok) return { ok: false, path: pCheck.path, entries: [], error: conn.error };

    this.activeHandles++;
    this.totalOperations++;
    let res;
    try {
      res = await this.runner.run({
        id: `sftp_ls_${Date.now()}`,
        source: 'credential-op',
        action: 'sftp:list',
        executable: 'sftp',
        args: [...conn.args, '-b', '-', conn.dest],
        cwd: process.cwd(),
        timeoutMs: 12_000,
        readOnly: true,
        stdin: `ls -la "${pCheck.path}"\n`,
      });
    } finally {
      this.activeHandles = Math.max(0, this.activeHandles - 1);
    }

    if (!res.ok) {
      return {
        ok: false,
        path: pCheck.path,
        entries: [],
        error: redactSensitiveText(res.stderr || res.error || 'SFTP listing failed (check SSH agent / host auth).'),
      };
    }

    return {
      ok: true,
      path: pCheck.path,
      entries: parseSftpLsOutput(res.stdout, pCheck.path),
    };
  }

  public async previewRemoteTextFile(params: {
    target: SftpConnectionTarget;
    remotePath: string;
    baseRoot?: string;
  }): Promise<{ ok: boolean; path: string; content?: string; truncated?: boolean; error?: string }> {
    const pCheck = validateRemoteSftpPath(params.remotePath, params.baseRoot);
    if (!pCheck.ok) return { ok: false, path: params.remotePath, error: pCheck.error };

    const baseName = path.posix.basename(pCheck.path);
    if (SENSITIVE_KEY_NAME_RE.test(baseName)) {
      return {
        ok: false,
        path: pCheck.path,
        error: `Preview blocked for sensitive key/secret file "${baseName}".`,
      };
    }

    const conn = buildSshBaseArgs(params.target, '-p');
    if (!conn.ok) return { ok: false, path: pCheck.path, error: conn.error };

    // Read strictly up to 64 KB without modifying remote files
    const remoteCmd = `head -c ${MAX_PREVIEW_BYTES} -- '${pCheck.path}'`;
    this.activeHandles++;
    this.totalOperations++;
    let res;
    try {
      res = await this.runner.run({
        id: `sftp_prev_${Date.now()}`,
        source: 'credential-op',
        action: 'sftp:preview',
        executable: 'ssh',
        args: [...conn.args, conn.dest, remoteCmd],
        cwd: process.cwd(),
        timeoutMs: 10_000,
        readOnly: true,
      });
    } finally {
      this.activeHandles = Math.max(0, this.activeHandles - 1);
    }

    if (!res.ok) {
      return {
        ok: false,
        path: pCheck.path,
        error: redactSensitiveText(res.stderr || res.error || 'Could not read remote file preview.'),
      };
    }

    const content = redactSensitiveText(res.stdout);
    return {
      ok: true,
      path: pCheck.path,
      content,
      truncated: res.stdout.length >= MAX_PREVIEW_BYTES,
    };
  }

  public async uploadFile(params: {
    target: SftpConnectionTarget;
    localPath: string;
    remoteDir: string;
    baseRoot?: string;
  }): Promise<{ ok: boolean; remotePath?: string; bytesTransferred?: number; error?: string }> {
    const pCheck = validateRemoteSftpPath(params.remoteDir, params.baseRoot);
    if (!pCheck.ok) return { ok: false, error: pCheck.error };

    const resolvedLocal = path.resolve(params.localPath);
    if (!fs.existsSync(resolvedLocal)) {
      return { ok: false, error: 'Local file does not exist.' };
    }
    const lst = fs.lstatSync(resolvedLocal);
    if (!lst.isFile() || lst.isSymbolicLink()) {
      return { ok: false, error: 'Only regular local files (non-symlinks) may be uploaded via SFTP Quick Panel.' };
    }
    const baseName = path.basename(resolvedLocal);
    if (SENSITIVE_KEY_NAME_RE.test(baseName)) {
      return { ok: false, error: `Refusing to upload sensitive key/secret file "${baseName}".` };
    }

    const conn = buildSshBaseArgs(params.target, '-P');
    if (!conn.ok) return { ok: false, error: conn.error };

    const remoteFile = path.posix.join(pCheck.path, baseName);
    this.activeHandles++;
    this.totalOperations++;
    let res;
    try {
      res = await this.runner.run({
        id: `sftp_up_${Date.now()}`,
        source: 'credential-op',
        action: 'sftp:upload',
        executable: 'scp',
        args: [...conn.args, '--', resolvedLocal, `${conn.dest}:${remoteFile}`],
        cwd: path.dirname(resolvedLocal),
        timeoutMs: 60_000,
        readOnly: true,
      });
    } finally {
      this.activeHandles = Math.max(0, this.activeHandles - 1);
    }

    this.policy.recordAudit({
      source: 'credential-op',
      action: 'sftp:upload',
      executable: 'scp',
      args: [baseName, `${conn.dest}:${remoteFile}`],
      cwd: path.dirname(resolvedLocal),
      riskLevel: 'caution',
      approved: true,
      ok: res.ok,
      exitCode: res.exitCode,
      elapsedMs: res.elapsedMs,
    });

    if (!res.ok) {
      return { ok: false, error: redactSensitiveText(res.stderr || res.error || 'SFTP upload failed.') };
    }
    return { ok: true, remotePath: remoteFile, bytesTransferred: lst.size };
  }

  public async downloadFile(params: {
    target: SftpConnectionTarget;
    remotePath: string;
    localDir: string;
    baseRoot?: string;
    allowOverwrite?: boolean;
  }): Promise<{ ok: boolean; localPath?: string; bytesTransferred?: number; error?: string }> {
    const pCheck = validateRemoteSftpPath(params.remotePath, params.baseRoot);
    if (!pCheck.ok) return { ok: false, error: pCheck.error };

    const fileName = path.posix.basename(pCheck.path);
    if (!fileName || fileName === '/' || fileName === '.') {
      return { ok: false, error: 'Remote path must point to a file.' };
    }

    const lCheck = validateLocalTransferTarget(params.localDir, fileName, {
      allowOverwrite: params.allowOverwrite,
    });
    if (!lCheck.ok) return { ok: false, error: lCheck.error };

    const conn = buildSshBaseArgs(params.target, '-P');
    if (!conn.ok) return { ok: false, error: conn.error };

    this.activeHandles++;
    this.totalOperations++;
    let res;
    try {
      res = await this.runner.run({
        id: `sftp_dl_${Date.now()}`,
        source: 'credential-op',
        action: 'sftp:download',
        executable: 'scp',
        args: [...conn.args, '--', `${conn.dest}:${pCheck.path}`, lCheck.targetPath],
        cwd: path.resolve(params.localDir),
        timeoutMs: 60_000,
        readOnly: true,
      });
    } finally {
      this.activeHandles = Math.max(0, this.activeHandles - 1);
    }

    let bytes = 0;
    if (res.ok && fs.existsSync(lCheck.targetPath)) {
      bytes = fs.statSync(lCheck.targetPath).size;
    }

    this.policy.recordAudit({
      source: 'credential-op',
      action: 'sftp:download',
      executable: 'scp',
      args: [`${conn.dest}:${pCheck.path}`, path.basename(lCheck.targetPath)],
      cwd: path.resolve(params.localDir),
      riskLevel: 'caution',
      approved: true,
      ok: res.ok,
      exitCode: res.exitCode,
      elapsedMs: res.elapsedMs,
    });

    if (!res.ok) {
      return { ok: false, error: redactSensitiveText(res.stderr || res.error || 'SFTP download failed.') };
    }
    return { ok: true, localPath: lCheck.targetPath, bytesTransferred: bytes };
  }
}
