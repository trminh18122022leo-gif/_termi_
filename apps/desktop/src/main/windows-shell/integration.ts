import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { app, shell } from 'electron';
import {
  buildElevatedLaunchArgs,
  buildExplorerContextMenuCommand,
  type ShellProfile,
} from '@termi/shared';

const HKCU_DIR_KEY = 'HKCU\\Software\\Classes\\Directory\\shell\\Termi';
const HKCU_BG_KEY = 'HKCU\\Software\\Classes\\Directory\\Background\\shell\\Termi';
const HKCU_ENV_KEY = 'HKCU\\Environment';

export interface WindowsShellIntegrationStatus {
  supported: boolean;
  explorerContextMenuEnabled: boolean;
  cliShimEnabled: boolean;
  cliShimDir: string;
  isMsixPackaged: boolean;
  isElevated: boolean;
  defaultTerminalNote: string;
}

let cachedElevated: boolean | null = null;

/**
 * Detects whether the current Electron process is running with Windows Administrator
 * elevation (token elevation check). Cached once per process lifetime.
 */
export function detectProcessElevatedSync(isPackaged = app.isPackaged): boolean {
  if (cachedElevated !== null) return cachedElevated;
  if (process.platform !== 'win32') {
    cachedElevated = typeof process.getuid === 'function' ? process.getuid() === 0 : false;
    return cachedElevated;
  }
  if (!isPackaged && process.env.TERMI_SIMULATE_ELEVATED === '1') {
    cachedElevated = true;
    return true;
  }
  try {
    // `net session` succeeds only when running elevated; fails fast (<40ms) when unelevated
    execFileSync('net.exe', ['session'], { stdio: 'ignore', windowsHide: true, timeout: 1500 });
    cachedElevated = true;
  } catch {
    cachedElevated = false;
  }
  return cachedElevated;
}

export function detectMsixPackaged(): boolean {
  if (process.platform !== 'win32') return false;
  return Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore);
}

export function getCliShimDir(): string {
  const localAppData = process.env.LOCALAPPDATA || app.getPath('appData');
  return path.join(localAppData, 'Termi', 'bin');
}

function getEffectiveTermiExePath(): string {
  return process.execPath;
}

function queryRegKeyExists(regKey: string): boolean {
  if (process.platform !== 'win32') return false;
  try {
    execFileSync('reg.exe', ['query', regKey], { stdio: 'ignore', windowsHide: true, timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

function readUserPathEnv(): string {
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync('reg.exe', ['query', HKCU_ENV_KEY, '/v', 'Path'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 2000,
    });
    const match = out.match(/Path\s+REG_(?:EXPAND_)?SZ\s+(.+)/i);
    return match ? match[1].trim() : '';
  } catch {
    return '';
  }
}

export function getWindowsShellIntegrationStatus(): WindowsShellIntegrationStatus {
  const shimDir = getCliShimDir();
  const supported = process.platform === 'win32';
  const isMsix = detectMsixPackaged();
  const isElevated = detectProcessElevatedSync();

  let explorerEnabled = false;
  let cliShimEnabled = false;

  if (supported) {
    explorerEnabled = queryRegKeyExists(HKCU_DIR_KEY) && queryRegKeyExists(HKCU_BG_KEY);
    const shimFile = path.join(shimDir, 'termi.cmd');
    const userPath = readUserPathEnv();
    const pathHasDir = userPath
      .split(';')
      .some((entry) => entry.trim().toLowerCase() === shimDir.toLowerCase());
    cliShimEnabled = fs.existsSync(shimFile) && pathHasDir;
  }

  return {
    supported,
    explorerContextMenuEnabled: explorerEnabled,
    cliShimEnabled,
    cliShimDir: shimDir,
    isMsixPackaged: isMsix,
    isElevated,
    defaultTerminalNote: isMsix
      ? 'MSIX package identity detected. Use Windows Settings -> System -> For developers -> Terminal to explicitly choose Termi.'
      : 'Default Terminal delegation on Windows 11 requires MSIX package identity (ITerminalHandoff). Termi never mutates HKCU:\\Console\\%%Startup directly; open Windows Settings to review terminal defaults safely.',
  };
}

/**
 * Strictly per-user (HKCU) Explorer Context Menu registration ("Open in Termi").
 * Never touches HKLM, Windows Terminal keys, or HKCU:\Console\%%Startup.
 */
export function setExplorerContextMenu(enabled: boolean): { ok: boolean; error?: string } {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Explorer Context Menu is only supported on Windows.' };
  }
  try {
    if (enabled) {
      const exePath = getEffectiveTermiExePath();
      const command = buildExplorerContextMenuCommand(exePath);
      const keys = [HKCU_DIR_KEY, HKCU_BG_KEY];
      for (const key of keys) {
        execFileSync('reg.exe', ['add', key, '/ve', '/d', 'Open in Termi', '/f'], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 3000,
        });
        execFileSync('reg.exe', ['add', key, '/v', 'Icon', '/d', `${exePath},0`, '/f'], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 3000,
        });
        execFileSync('reg.exe', ['add', `${key}\\command`, '/ve', '/d', command, '/f'], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 3000,
        });
      }
    } else {
      for (const key of [HKCU_DIR_KEY, HKCU_BG_KEY]) {
        try {
          execFileSync('reg.exe', ['delete', key, '/f'], {
            stdio: 'ignore',
            windowsHide: true,
            timeout: 3000,
          });
        } catch {
          // Key already absent
        }
      }
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Registry update failed' };
  }
}

/**
 * Installs or cleanly removes a per-user `termi.cmd` CLI launcher shim in
 * `%LOCALAPPDATA%\Termi\bin` and updates HKCU\Environment\Path reversibly.
 */
export function setCliPathShim(enabled: boolean): { ok: boolean; shimDir: string; error?: string } {
  const shimDir = getCliShimDir();
  if (process.platform !== 'win32') {
    return { ok: false, shimDir, error: 'Windows CLI PATH shim is only supported on Windows.' };
  }
  try {
    const shimFile = path.join(shimDir, 'termi.cmd');
    const existingPath = readUserPathEnv();
    const parts = existingPath
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);

    if (enabled) {
      fs.mkdirSync(shimDir, { recursive: true });
      const exePath = getEffectiveTermiExePath();
      const shimContent = [
        '@echo off',
        'rem Termi CLI Launcher Shim (per-user, reversible, non-conflicting with wt.exe)',
        `start "" "${exePath}" %*`,
        '',
      ].join('\r\n');
      fs.writeFileSync(shimFile, shimContent, 'utf8');

      if (!parts.some((p) => p.toLowerCase() === shimDir.toLowerCase())) {
        parts.push(shimDir);
        execFileSync(
          'reg.exe',
          ['add', HKCU_ENV_KEY, '/v', 'Path', '/t', 'REG_EXPAND_SZ', '/d', parts.join(';'), '/f'],
          { stdio: 'ignore', windowsHide: true, timeout: 3000 }
        );
      }
    } else {
      try {
        if (fs.existsSync(shimFile)) fs.unlinkSync(shimFile);
      } catch {
        // Ignore
      }
      const filtered = parts.filter((p) => p.toLowerCase() !== shimDir.toLowerCase());
      if (filtered.length !== parts.length) {
        execFileSync(
          'reg.exe',
          ['add', HKCU_ENV_KEY, '/v', 'Path', '/t', 'REG_EXPAND_SZ', '/d', filtered.join(';'), '/f'],
          { stdio: 'ignore', windowsHide: true, timeout: 3000 }
        );
      }
    }
    return { ok: true, shimDir };
  } catch (err) {
    return {
      ok: false,
      shimDir,
      error: err instanceof Error ? err.message : 'CLI shim operation failed',
    };
  }
}

/**
 * Registers Windows Taskbar Jump List tasks (installed shell profiles + New Window + Quake Mode).
 */
export function updateWindowsJumpList(profiles: ShellProfile[]): void {
  if (process.platform !== 'win32' || typeof app.setUserTasks !== 'function') return;
  try {
    const exePath = getEffectiveTermiExePath();
    const tasks: Electron.Task[] = [
      {
        program: exePath,
        arguments: '-w new',
        iconPath: exePath,
        iconIndex: 0,
        title: 'New Termi Window',
        description: 'Open a new Termi terminal window',
      },
      {
        program: exePath,
        arguments: '-w _quake',
        iconPath: exePath,
        iconIndex: 0,
        title: 'Toggle Quake Mode',
        description: 'Open or dismiss the Termi Quake dropdown terminal',
      },
    ];

    for (const profile of profiles.slice(0, 6)) {
      const safeName = profile.name.replace(/["\r\n]/g, '');
      tasks.push({
        program: exePath,
        arguments: `-w 0 new-tab -p "${safeName}"`,
        iconPath: exePath,
        iconIndex: 0,
        title: `New ${safeName} Tab`,
        description: `Launch ${safeName} inside Termi`,
      });
    }

    app.setUserTasks(tasks);
  } catch {
    // Non-fatal on headless/sandboxed environments
  }
}

/**
 * Opens Windows' built-in Default Terminal settings page via supported URI scheme
 * for explicit user consent — NEVER modifies HKCU:\Console\%%Startup programmatically.
 */
export async function openWindowsDefaultTerminalSettings(): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Only applicable on Windows 11.' };
  }
  try {
    await shell.openExternal('ms-settings:developers');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to open Windows Settings' };
  }
}

/**
 * Spawns a separate elevated Termi instance via Windows UAC `runas` (matching Windows Terminal's
 * security boundary — unelevated windows NEVER host elevated PTY handles).
 */
export function launchElevatedTermiInstance(options: {
  profileId?: string;
  cwd?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') {
    return Promise.resolve({
      ok: false,
      error: 'Administrator UAC elevation is only supported on Windows.',
    });
  }

  const built = buildElevatedLaunchArgs(options);
  if (!built.ok) {
    return Promise.resolve({ ok: false, error: built.error });
  }

  const exePath = getEffectiveTermiExePath();
  const fullArgs = app.isPackaged ? built.args : [app.getAppPath(), ...built.args];
  // Encode each argument as Base64-safe single-quoted PowerShell array elements (zero injection)
  const psArgsLiteral = fullArgs
    .map((a) => `'${a.replace(/'/g, "''")}'`)
    .join(', ');
  const psExeLiteral = `'${exePath.replace(/'/g, "''")}'`;
  const psScript = `Start-Process -FilePath ${psExeLiteral} -ArgumentList @(${psArgsLiteral}) -Verb RunAs`;

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
      { windowsHide: true, timeout: 60_000 },
      (err) => {
        if (err) {
          resolve({
            ok: false,
            error: 'UAC elevation was cancelled or denied by the user.',
          });
        } else {
          resolve({ ok: true });
        }
      }
    );
  });
}
