/**
 * Ephemeral Session PATH Scripts Service (Prompt 17).
 *
 * Allows users to define small helper scripts injected into a terminal session's
 * temporary `PATH` directory (disabled by default).
 *
 * Security invariants:
 * - Default OFF (`enabled: false`).
 * - Strict script name validation (no traversal, no shell chars).
 * - Writes scripts into an isolated user-only temp directory (`0o700` + Windows `icacls.exe`).
 * - Unconditionally deletes session temp directories on session close, exit, or app shutdown.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  validateEphemeralScriptName,
  type EphemeralPathScriptItem,
  type EphemeralPathScriptsConfig,
} from '@termi/shared';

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

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(5).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function toWslPath(winPath: string): string | null {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(winPath);
  if (!m) return null;
  const drive = m[1].toLowerCase();
  const rest = m[2].replace(/\\/g, '/');
  return `/mnt/${drive}/${rest}`;
}

export class SessionPathScriptsService {
  private readonly configPath: string | null;
  private readonly tempRootDir: string;
  private config: EphemeralPathScriptsConfig = {
    enabled: false,
    position: 'prepend',
    scripts: [],
  };
  private readonly activeSessionDirs = new Map<string, string>();

  constructor(storageDir?: string, tempRootDir?: string) {
    this.configPath = storageDir ? path.join(storageDir, 'session-path-scripts.json') : null;
    this.tempRootDir = tempRootDir ?? path.join(os.tmpdir(), 'termi-session-path-scripts');
    this.loadConfig();
  }

  private loadConfig(): void {
    if (!this.configPath || !fs.existsSync(this.configPath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<EphemeralPathScriptsConfig>;
      if (parsed && typeof parsed === 'object') {
        this.config = {
          enabled: Boolean(parsed.enabled),
          position: parsed.position === 'append' ? 'append' : 'prepend',
          scripts: Array.isArray(parsed.scripts) ? parsed.scripts : [],
        };
      }
    } catch {
      this.config = { enabled: false, position: 'prepend', scripts: [] };
    }
  }

  private saveConfig(): void {
    if (!this.configPath) return;
    atomicWriteJson(this.configPath, this.config);
  }

  public getConfig(): EphemeralPathScriptsConfig {
    return {
      enabled: this.config.enabled,
      position: this.config.position,
      scripts: this.config.scripts.map((s) => ({ ...s })),
    };
  }

  public isEnabled(): boolean {
    return this.config.enabled && this.config.scripts.some((s) => s.enabled);
  }

  public updateConfig(patch: { enabled?: boolean; position?: 'prepend' | 'append' }): EphemeralPathScriptsConfig {
    if (patch.enabled !== undefined) this.config.enabled = Boolean(patch.enabled);
    if (patch.position === 'prepend' || patch.position === 'append') {
      this.config.position = patch.position;
    }
    this.saveConfig();
    return this.getConfig();
  }

  public upsertScript(input: {
    id?: string;
    name: string;
    content: string;
    enabled?: boolean;
    description?: string;
  }): { ok: true; script: EphemeralPathScriptItem; config: EphemeralPathScriptsConfig } | { ok: false; error: string } {
    const nameChk = validateEphemeralScriptName(input.name);
    if (!nameChk.ok) return nameChk;
    if (!input.content || input.content.includes('\0') || input.content.length > 32_768) {
      return { ok: false, error: 'Script content must be 1–32768 bytes without NUL bytes.' };
    }
    const id = input.id?.trim() || `ps-${crypto.randomUUID().slice(0, 10)}`;
    const idx = this.config.scripts.findIndex((s) => s.id === id);
    const record: EphemeralPathScriptItem = {
      id,
      name: nameChk.value,
      content: input.content,
      enabled: input.enabled ?? true,
      description: input.description?.trim().slice(0, 160) || undefined,
    };
    if (idx >= 0) this.config.scripts[idx] = record;
    else this.config.scripts.push(record);
    this.saveConfig();
    return { ok: true, script: record, config: this.getConfig() };
  }

  public deleteScript(scriptId: string): EphemeralPathScriptsConfig {
    this.config.scripts = this.config.scripts.filter((s) => s.id !== scriptId);
    this.saveConfig();
    return this.getConfig();
  }

  public getActiveDirCount(): number {
    return this.activeSessionDirs.size;
  }

  /**
   * Creates an ephemeral user-only directory populated with enabled helper scripts.
   * Returns `null` when the feature is disabled or has zero enabled scripts.
   */
  public prepareSessionDir(sessionId: string, mode: 'windows' | 'posix' = process.platform === 'win32' ? 'windows' : 'posix'): string | null {
    if (!this.isEnabled()) return null;
    const enabledScripts = this.config.scripts.filter((s) => s.enabled);
    if (enabledScripts.length === 0) return null;

    this.cleanupSession(sessionId);

    const safeSession = sessionId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'sess';
    const dir = path.join(this.tempRootDir, `${safeSession}-${crypto.randomUUID().slice(0, 8)}`);
    lockDirToCurrentUser(dir);

    for (const s of enabledScripts) {
      const nameChk = validateEphemeralScriptName(s.name);
      if (!nameChk.ok) continue;
      const scriptPath = path.join(dir, nameChk.value);
      const normalizedContent = mode === 'posix' ? s.content.replace(/\r\n/g, '\n') : s.content;
      fs.writeFileSync(scriptPath, normalizedContent, 'utf8');
      try {
        fs.chmodSync(scriptPath, 0o700);
      } catch {}
    }

    this.activeSessionDirs.set(sessionId, dir);
    return dir;
  }

  public buildEnvWithPath(
    baseEnv: Record<string, string>,
    binDir: string,
    sep = path.delimiter
  ): Record<string, string> {
    const existing = baseEnv.PATH ?? process.env.PATH ?? '';
    const nextPath =
      this.config.position === 'append'
        ? existing
          ? `${existing}${sep}${binDir}`
          : binDir
        : existing
          ? `${binDir}${sep}${existing}`
          : binDir;
    return { ...baseEnv, PATH: nextPath };
  }

  public cleanupSession(sessionId: string): boolean {
    const dir = this.activeSessionDirs.get(sessionId);
    if (!dir) return false;
    this.activeSessionDirs.delete(sessionId);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  }

  public disposeAll(): void {
    for (const sid of [...this.activeSessionDirs.keys()]) {
      this.cleanupSession(sid);
    }
  }
}
