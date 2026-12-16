import fs from 'node:fs/promises';
import path from 'node:path';
import type { SafeProcessRunner } from '../execution/safe-runner.js';

export interface WorkspaceFileEntry {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  size: number;
  ext: string;
}

export interface SafeFilePreview {
  ok: boolean;
  relativePath: string;
  kind: 'markdown' | 'json' | 'text' | 'image' | 'unsupported';
  content?: string;
  dataUri?: string;
  truncated?: boolean;
  size?: number;
  error?: string;
}

export interface ListeningPortEntry {
  protocol: string;
  localAddress: string;
  port: number;
  pid: number;
  state: string;
}

export interface LocalProcessEntry {
  pid: number;
  name: string;
  memoryMb?: number;
}

const IMAGE_EXTS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const TEXT_EXTS = new Set([
  '.md', '.markdown', '.json', '.yml', '.yaml', '.toml', '.txt', '.ts', '.tsx',
  '.js', '.jsx', '.mjs', '.cjs', '.css', '.html', '.xml', '.ini', '.ps1', '.sh',
  '.py', '.rs', '.go', '.java', '.cs', '.c', '.cpp', '.h', '.gitignore', '.editorconfig',
]);

async function resolveContainedRealPath(rootDir: string, relPath = ''): Promise<string | null> {
  const root = path.resolve(rootDir);
  const target = path.resolve(root, relPath);
  const rel = path.relative(root, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  try {
    const [realRoot, realTarget] = await Promise.all([fs.realpath(root), fs.realpath(target)]);
    const realRel = path.relative(realRoot, realTarget);
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
      return null;
    }
    return realTarget;
  } catch {
    return null;
  }
}

export function parseUnixLsofPorts(stdout: string): ListeningPortEntry[] {
  const ports: ListeningPortEntry[] = [];
  for (const line of stdout.split(/\r?\n/).slice(1)) {
    const m = /^\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(TCP)\s+(\S+):(\d+)\s+\(LISTEN\)/i.exec(line.trim());
    if (m) {
      ports.push({
        pid: Number.parseInt(m[1], 10),
        protocol: m[2].toUpperCase(),
        localAddress: m[3],
        port: Number.parseInt(m[4], 10),
        state: 'LISTENING',
      });
    }
  }
  return ports.sort((a, b) => a.port - b.port).slice(0, 80);
}

export function parseLinuxSsPorts(stdout: string): ListeningPortEntry[] {
  const ports: ListeningPortEntry[] = [];
  for (const line of stdout.split(/\r?\n/).slice(1)) {
    const m = /^LISTEN\s+\d+\s+\d+\s+(\S+):(\d+)\s+\S+(?:\s+.*pid=(\d+))?/i.exec(line.trim());
    if (m) {
      ports.push({
        protocol: 'TCP',
        localAddress: m[1],
        port: Number.parseInt(m[2], 10),
        state: 'LISTENING',
        pid: m[3] ? Number.parseInt(m[3], 10) : 0,
      });
    }
  }
  return ports.sort((a, b) => a.port - b.port).slice(0, 80);
}

/**
 * Read-only workspace file explorer, safe previewer, process inspector, and port inspector.
 * Strictly blocks path traversal outside the active project root and never exposes private keys.
 */
export class WorkspaceInspectorService {
  constructor(private readonly runner: SafeProcessRunner) {}

  public async listDirectory(rootDir: string, relPath = ''): Promise<{
    ok: boolean;
    cwd: string;
    entries: WorkspaceFileEntry[];
    error?: string;
  }> {
    const target = await resolveContainedRealPath(rootDir, relPath);
    if (!target) {
      return { ok: false, cwd: rootDir, entries: [], error: 'Blocked path or symlink traversal outside workspace root.' };
    }

    try {
      const dirents = await fs.readdir(target, { withFileTypes: true });
      const entries: WorkspaceFileEntry[] = [];
      for (const d of dirents.slice(0, 200)) {
        if (d.name === 'node_modules' || d.name === '.git') {
          entries.push({
            name: d.name,
            relativePath: path.join(relPath, d.name),
            isDirectory: true,
            size: 0,
            ext: '',
          });
          continue;
        }
        const full = path.join(target, d.name);
        let size = 0;
        if (!d.isDirectory()) {
          try {
            size = (await fs.stat(full)).size;
          } catch {}
        }
        entries.push({
          name: d.name,
          relativePath: path.join(relPath, d.name),
          isDirectory: d.isDirectory(),
          size,
          ext: path.extname(d.name).toLowerCase(),
        });
      }

      entries.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      return { ok: true, cwd: target, entries };
    } catch (err) {
      return {
        ok: false,
        cwd: rootDir,
        entries: [],
        error: err instanceof Error ? err.message : 'Unable to read directory',
      };
    }
  }

  public async previewFile(rootDir: string, relPath: string): Promise<SafeFilePreview> {
    const target = await resolveContainedRealPath(rootDir, relPath);
    if (!target) {
      return { ok: false, relativePath: relPath, kind: 'unsupported', error: 'Blocked path or symlink outside workspace.' };
    }

    const base = path.basename(target).toLowerCase();
    // Never preview private keys, .env secrets, or credential files
    if (
      base.startsWith('.env') ||
      base === '.npmrc' ||
      base === '.netrc' ||
      base === '.pypirc' ||
      base === 'credentials.json' ||
      base.startsWith('service-account') ||
      base.endsWith('.pem') ||
      base.endsWith('.key') ||
      base.endsWith('.ppk') ||
      base.endsWith('.kdbx') ||
      base.endsWith('.p12') ||
      base.endsWith('.pfx') ||
      base.startsWith('id_rsa') ||
      base.startsWith('id_ed25519') ||
      base.startsWith('id_ecdsa') ||
      base.startsWith('id_dsa')
    ) {
      return {
        ok: false,
        relativePath: relPath,
        kind: 'unsupported',
        error: 'Preview blocked by security policy for potential secret/key files.',
      };
    }

    try {
      const stat = await fs.stat(target);
      if (!stat.isFile()) {
        return { ok: false, relativePath: relPath, kind: 'unsupported', error: 'Not a regular file.' };
      }

      const ext = path.extname(target).toLowerCase();
      if (ext in IMAGE_EXTS) {
        if (stat.size > 1024 * 1024) {
          return { ok: false, relativePath: relPath, kind: 'unsupported', error: 'Image exceeds 1 MB preview limit.' };
        }
        const buf = await fs.readFile(target);
        return {
          ok: true,
          relativePath: relPath,
          kind: 'image',
          dataUri: `data:${IMAGE_EXTS[ext]};base64,${buf.toString('base64')}`,
          size: stat.size,
        };
      }

      if (!TEXT_EXTS.has(ext) && stat.size > 64 * 1024) {
        return { ok: false, relativePath: relPath, kind: 'unsupported', error: 'Binary or unsupported file format.' };
      }

      const maxRead = 128 * 1024;
      const buf = await fs.readFile(target);
      const truncated = buf.byteLength > maxRead;
      const content = buf.subarray(0, maxRead).toString('utf8');
      const kind = ext === '.md' || ext === '.markdown' ? 'markdown' : ext === '.json' ? 'json' : 'text';

      return { ok: true, relativePath: relPath, kind, content, truncated, size: stat.size };
    } catch (err) {
      return {
        ok: false,
        relativePath: relPath,
        kind: 'unsupported',
        error: err instanceof Error ? err.message : 'Unable to preview file',
      };
    }
  }

  public async listListeningPorts(): Promise<{ ok: boolean; ports: ListeningPortEntry[]; error?: string }> {
    if (process.platform === 'win32') {
      const res = await this.runner.run({
        id: `ports_${Date.now()}`,
        source: 'app-generated',
        action: 'inspect-ports',
        executable: 'netstat.exe',
        args: ['-ano', '-p', 'TCP'],
        cwd: process.cwd(),
        timeoutMs: 4000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, ports: [], error: res.stderr || res.error };

      const ports: ListeningPortEntry[] = [];
      for (const line of res.stdout.split(/\r?\n/)) {
        const m = /^\s*(TCP)\s+(\S+):(\d+)\s+\S+\s+(LISTENING)\s+(\d+)/i.exec(line);
        if (m) {
          ports.push({
            protocol: m[1].toUpperCase(),
            localAddress: m[2],
            port: Number.parseInt(m[3], 10),
            state: m[4].toUpperCase(),
            pid: Number.parseInt(m[5], 10),
          });
        }
      }
      return { ok: true, ports: ports.sort((a, b) => a.port - b.port).slice(0, 80) };
    }

    const res = await this.runner.run({
      id: `ports_${Date.now()}`,
      source: 'app-generated',
      action: 'inspect-ports',
      executable: process.platform === 'darwin' ? 'lsof' : 'ss',
      args: process.platform === 'darwin' ? ['-iTCP', '-sTCP:LISTEN', '-n', '-P'] : ['-tlnp'],
      cwd: process.cwd(),
      timeoutMs: 4000,
      readOnly: true,
    });
    if (!res.ok) return { ok: false, ports: [], error: res.stderr || res.error };
    const ports =
      process.platform === 'darwin'
        ? parseUnixLsofPorts(res.stdout)
        : parseLinuxSsPorts(res.stdout);
    return { ok: true, ports };
  }

  public async listLocalProcesses(): Promise<{ ok: boolean; processes: LocalProcessEntry[]; error?: string }> {
    if (process.platform === 'win32') {
      const res = await this.runner.run({
        id: `procs_${Date.now()}`,
        source: 'app-generated',
        action: 'inspect-processes',
        executable: 'tasklist.exe',
        args: ['/FO', 'CSV', '/NH'],
        cwd: process.cwd(),
        timeoutMs: 4000,
        readOnly: true,
      });
      if (!res.ok) return { ok: false, processes: [], error: res.stderr || res.error };

      const procs: LocalProcessEntry[] = [];
      for (const line of res.stdout.split(/\r?\n/)) {
        const m = /^"([^"]+)","(\d+)","[^"]*","[^"]*","([^"]+)"/.exec(line.trim());
        if (!m) continue;
        const memKb = Number.parseInt(m[3].replace(/[^\d]/g, ''), 10);
        procs.push({
          name: m[1],
          pid: Number.parseInt(m[2], 10),
          memoryMb: Number.isFinite(memKb) ? Number((memKb / 1024).toFixed(1)) : undefined,
        });
      }
      procs.sort((a, b) => (b.memoryMb ?? 0) - (a.memoryMb ?? 0));
      return { ok: true, processes: procs.slice(0, 60) };
    }

    const res = await this.runner.run({
      id: `procs_${Date.now()}`,
      source: 'app-generated',
      action: 'inspect-processes',
      executable: 'ps',
      args: ['-eo', 'pid,comm'],
      cwd: process.cwd(),
      timeoutMs: 4000,
      readOnly: true,
    });
    if (!res.ok) return { ok: false, processes: [], error: res.stderr || res.error };
    const procs = res.stdout
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.trim().match(/^(\d+)\s+(.+)$/))
      .filter((m): m is RegExpMatchArray => Boolean(m))
      .map((m) => ({ pid: Number.parseInt(m[1], 10), name: m[2] }))
      .slice(0, 60);
    return { ok: true, processes: procs };
  }
}
