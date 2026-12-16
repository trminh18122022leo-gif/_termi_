import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { ShellIntegrationInjectionPlan, ShellProfile } from '@termi/shared';
import type {
  DefaultTerminalPolicyInfo,
  KeyboardConventions,
  PlatformAdapter,
  PlatformDirectories,
  WindowBehaviorConfig,
} from './types.js';

function fileExists(filePath: string): boolean {
  try {
    if (fs.statSync(filePath).isFile()) return true;
  } catch {
    // Fall through to lstatSync for NTFS App Execution Aliases (e.g. WindowsApps\pwsh.exe)
  }
  try {
    const lstat = fs.lstatSync(filePath);
    return lstat.isFile() || lstat.isSymbolicLink() || !lstat.isDirectory();
  } catch {
    return false;
  }
}

function findInPath(executableName: string, envPath = process.env.PATH ?? ''): string | null {
  const dirs = envPath.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, executableName);
    if (fileExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

function discoverWslDistributions(): Promise<string[]> {
  return new Promise((resolve) => {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const wslExe = path.join(systemRoot, 'System32', 'wsl.exe');
    if (!fileExists(wslExe)) {
      resolve([]);
      return;
    }

    execFile(
      wslExe,
      ['--list', '--quiet'],
      { timeout: 2500, encoding: 'buffer', windowsHide: true },
      (err, stdout) => {
        if (err || !stdout || stdout.length === 0) {
          resolve([]);
          return;
        }
        // wsl.exe outputs UTF-16LE on Windows
        const decoded = stdout.includes(0)
          ? stdout.toString('utf16le')
          : stdout.toString('utf8');

        // Guard against unconfigured WSL outputting usage/help text
        if (
          /usage:\s*wsl\.exe/i.test(decoded) ||
          /--install/i.test(decoded) ||
          /no installed distributions/i.test(decoded)
        ) {
          resolve([]);
          return;
        }

        const distros = decoded
          .replace(/\uFEFF/g, '')
          .split(/\r?\n/)
          .map((line) => line.replace(/\0/g, '').trim())
          .filter(
            (line) =>
              line.length > 0 &&
              line.length < 64 &&
              /^[A-Za-z0-9._-]+$/.test(line) &&
              !/^docker-desktop(-data)?$/i.test(line)
          );
        resolve(distros);
      }
    );
  });
}

export class WindowsPlatformAdapter implements PlatformAdapter {
  public readonly platform = 'win32' as const;

  public async discoverShells(): Promise<ShellProfile[]> {
    const profiles: ShellProfile[] = [];
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

    // 1. PowerShell 7 (pwsh)
    const pwshCandidates = [
      findInPath('pwsh.exe'),
      path.join(programFiles, 'PowerShell', '7', 'pwsh.exe'),
      path.join(localAppData, 'Microsoft', 'WindowsApps', 'pwsh.exe'),
    ].filter((p): p is string => Boolean(p));

    const pwshExe = pwshCandidates.find(fileExists);
    if (pwshExe) {
      profiles.push({
        id: 'win-pwsh',
        name: 'PowerShell 7',
        shellKind: 'pwsh',
        executable: pwshExe,
        args: ['-NoLogo'],
        isDefault: true,
        isDiscovered: true,
        shellIntegrationSupported: true,
      });
    }

    // 2. Windows PowerShell 5.1
    const winPsExe = path.join(
      systemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    );
    if (fileExists(winPsExe)) {
      profiles.push({
        id: 'win-powershell',
        name: 'Windows PowerShell',
        shellKind: 'powershell',
        executable: winPsExe,
        args: ['-NoLogo'],
        isDefault: profiles.length === 0,
        isDiscovered: true,
        shellIntegrationSupported: true,
      });
    }

    // 3. Command Prompt (CMD)
    const cmdExe = path.join(systemRoot, 'System32', 'cmd.exe');
    if (fileExists(cmdExe)) {
      profiles.push({
        id: 'win-cmd',
        name: 'Command Prompt',
        shellKind: 'cmd',
        executable: cmdExe,
        args: [],
        isDefault: profiles.length === 0,
        isDiscovered: true,
        shellIntegrationSupported: false,
      });
    }

    // 4. Git Bash
    const gitBashCandidates = [
      path.join(programFiles, 'Git', 'bin', 'bash.exe'),
      path.join(programFiles, 'Git', 'usr', 'bin', 'bash.exe'),
      path.join(localAppData, 'Programs', 'Git', 'bin', 'bash.exe'),
    ];
    const gitBashExe = gitBashCandidates.find(fileExists);
    if (gitBashExe) {
      profiles.push({
        id: 'win-git-bash',
        name: 'Git Bash',
        shellKind: 'git-bash',
        executable: gitBashExe,
        args: ['--login', '-i'],
        isDefault: false,
        isDiscovered: true,
        shellIntegrationSupported: true,
      });
    }

    // 5. WSL distributions (only when actually installed)
    const wslExe = path.join(systemRoot, 'System32', 'wsl.exe');
    const distros = await discoverWslDistributions();
    for (const distro of distros) {
      profiles.push({
        id: `win-wsl-${distro.toLowerCase()}`,
        name: `WSL: ${distro}`,
        shellKind: 'wsl',
        executable: wslExe,
        args: ['-d', distro],
        isDefault: false,
        isDiscovered: true,
        wslDistro: distro,
        shellIntegrationSupported: false,
      });
    }

    return profiles;
  }

  public getDirectories(appName = 'Termi'): PlatformDirectories {
    const homeDir = os.homedir();
    const appData = process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    return {
      homeDir,
      configDir: path.join(appData, appName),
      dataDir: path.join(localAppData, appName, 'Data'),
      cacheDir: path.join(localAppData, appName, 'Cache'),
      logsDir: path.join(localAppData, appName, 'Logs'),
    };
  }

  public getDefaultCwd(): string {
    return os.homedir();
  }

  public resolveCwd(requestedCwd?: string): string {
    if (requestedCwd && requestedCwd.trim().length > 0) {
      const normalized = path.resolve(requestedCwd.trim());
      try {
        if (fs.existsSync(normalized) && fs.statSync(normalized).isDirectory()) {
          return normalized;
        }
      } catch {
        // Fallback to home directory
      }
    }
    return this.getDefaultCwd();
  }

  public getKeyboardConventions(): KeyboardConventions {
    return {
      primaryModifierLabel: 'Ctrl',
      newTab: 'Ctrl+Shift+T',
      closePane: 'Ctrl+Shift+W',
      splitVertical: 'Ctrl+Shift+D',
      splitHorizontal: 'Ctrl+Shift+E',
      commandPalette: 'Ctrl+Shift+P',
      find: 'Ctrl+Shift+F',
      settings: 'Ctrl+,',
      toggleSidebar: 'Ctrl+B',
      toggleFocusMode: 'Ctrl+Shift+Z',
      toggleCleanMode: 'Ctrl+Shift+L',
    };
  }

  public getWindowBehavior(): WindowBehaviorConfig {
    return {
      useCustomTitleBarOverlay: true,
      useMacTrafficLights: false,
      useNativeFrameFallback: false,
      supportsVibrancy: false,
      supportsWindowsMica: true,
      titleBarHeightPx: 40,
    };
  }

  public getDefaultTerminalPolicy(): DefaultTerminalPolicyInfo {
    return {
      autoRegistrationEnabled: false,
      phase1RegistrationImplemented: false,
      platformMechanism:
        'Windows Delegation Console (HKCU\\Console\\%%Startup + MSIX/COM ITerminalHandoff) — requires packaged identity and explicit user choice in Windows Settings; ConPTY alone does not make an app eligible.',
      policyStatement:
        'Termi never modifies Windows Terminal, PowerShell, CMD, or HKCU\\Console\\%%Startup. Default-terminal integration is intentionally disabled in this release candidate.',
    };
  }

  public getShellIntegrationPlan(
    profile: ShellProfile,
    scriptsDir: string,
    enabled: boolean
  ): ShellIntegrationInjectionPlan {
    if (!enabled || !profile.shellIntegrationSupported) {
      return {
        supported: profile.shellIntegrationSupported,
        mode: 'none',
        argsPrefix: [],
        envOverlay: {},
        reversible: true,
        modifiesPersistentUserProfile: false,
      };
    }

    if (profile.shellKind === 'pwsh' || profile.shellKind === 'powershell') {
      const scriptPath = path.join(scriptsDir, 'termi-pwsh-integration.ps1');
      if (fileExists(scriptPath)) {
        const escaped = scriptPath.replace(/'/g, "''");
        return {
          supported: true,
          mode: 'session-env-and-args',
          argsPrefix: ['-NoExit', '-Command', `. '${escaped}'`],
          envOverlay: {
            TERMI_SHELL_INTEGRATION: '1',
          },
          reversible: true,
          modifiesPersistentUserProfile: false,
        };
      }
    }

    if (profile.shellKind === 'git-bash') {
      return {
        supported: true,
        mode: 'session-env-and-args',
        argsPrefix: [],
        envOverlay: {
          TERMI_SHELL_INTEGRATION: '1',
          PROMPT_COMMAND:
            '__termi_ec=$?; printf "\\033]133;D;%s\\007\\033]633;P;Cwd=%s\\007\\033]133;A\\007" "$__termi_ec" "$(pwd -W 2>/dev/null || pwd)"',
        },
        reversible: true,
        modifiesPersistentUserProfile: false,
      };
    }

    return {
      supported: false,
      mode: 'none',
      argsPrefix: [],
      envOverlay: {},
      reversible: true,
      modifiesPersistentUserProfile: false,
    };
  }

  public buildTerminalEnv(
    baseEnv: NodeJS.ProcessEnv,
    overlay?: Record<string, string>
  ): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(baseEnv)) {
      if (value === undefined) continue;
      if (key.startsWith('ELECTRON_') || key === 'NODE_OPTIONS') continue;
      result[key] = value;
    }
    result.TERM = 'xterm-256color';
    result.COLORTERM = 'truecolor';
    result.TERM_PROGRAM = 'Termi';
    result.TERM_PROGRAM_VERSION = '0.1.0';
    result.PYTHONIOENCODING = 'utf-8';
    if (overlay) {
      Object.assign(result, overlay);
    }
    return result;
  }
}
