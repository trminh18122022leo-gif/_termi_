import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ShellIntegrationInjectionPlan, ShellKind, ShellProfile } from '@termi/shared';
import type {
  DefaultTerminalPolicyInfo,
  KeyboardConventions,
  PlatformAdapter,
  PlatformDirectories,
  WindowBehaviorConfig,
} from './types.js';

function isExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function classifyUnixShell(binPath: string): { kind: ShellKind; name: string; integration: boolean } | null {
  const base = path.basename(binPath).toLowerCase();
  if (base === 'zsh') return { kind: 'zsh', name: 'Zsh', integration: true };
  if (base === 'bash') return { kind: 'bash', name: 'Bash', integration: true };
  if (base === 'fish') return { kind: 'fish', name: 'Fish', integration: true };
  if (base === 'sh') return { kind: 'sh', name: 'POSIX sh', integration: false };
  if (base === 'pwsh') return { kind: 'pwsh', name: 'PowerShell', integration: true };
  return null;
}

function discoverUnixShellPaths(extraCandidates: string[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const add = (p?: string) => {
    if (!p) return;
    const trimmed = p.trim();
    if (!trimmed || trimmed.startsWith('#') || seen.has(trimmed)) return;
    if (isExecutable(trimmed)) {
      seen.add(trimmed);
      ordered.push(trimmed);
    }
  };

  add(process.env.SHELL);

  try {
    if (fs.existsSync('/etc/shells')) {
      const content = fs.readFileSync('/etc/shells', 'utf8');
      for (const line of content.split(/\r?\n/)) {
        add(line);
      }
    }
  } catch {
    // Ignore unreadable /etc/shells
  }

  for (const candidate of extraCandidates) {
    add(candidate);
  }

  return ordered;
}

export class MacOsPlatformAdapter implements PlatformAdapter {
  public readonly platform = 'darwin' as const;

  public async discoverShells(): Promise<ShellProfile[]> {
    const candidates = discoverUnixShellPaths([
      '/bin/zsh',
      '/opt/homebrew/bin/zsh',
      '/bin/bash',
      '/opt/homebrew/bin/bash',
      '/opt/homebrew/bin/fish',
      '/usr/local/bin/fish',
      '/bin/sh',
    ]);

    const userShell = process.env.SHELL;
    const profiles: ShellProfile[] = [];
    const seenKinds = new Set<string>();

    for (const binPath of candidates) {
      const info = classifyUnixShell(binPath);
      if (!info) continue;
      const id = `mac-${info.kind}-${profiles.length}`;
      const isDefault = userShell ? binPath === userShell : profiles.length === 0;
      const label = seenKinds.has(info.kind) ? `${info.name} (${binPath})` : info.name;
      seenKinds.add(info.kind);

      profiles.push({
        id,
        name: label,
        shellKind: info.kind,
        executable: binPath,
        args: info.kind === 'bash' ? [] : ['-l'],
        isDefault,
        isDiscovered: true,
        shellIntegrationSupported: info.integration,
      });
    }

    if (profiles.length > 0 && !profiles.some((p) => p.isDefault)) {
      profiles[0].isDefault = true;
    }

    return profiles;
  }

  public getDirectories(appName = 'Termi'): PlatformDirectories {
    const homeDir = os.homedir();
    return {
      homeDir,
      configDir: path.join(homeDir, 'Library', 'Application Support', appName),
      dataDir: path.join(homeDir, 'Library', 'Application Support', appName, 'Data'),
      cacheDir: path.join(homeDir, 'Library', 'Caches', appName),
      logsDir: path.join(homeDir, 'Library', 'Logs', appName),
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
        // Fallback
      }
    }
    return this.getDefaultCwd();
  }

  public getKeyboardConventions(): KeyboardConventions {
    return {
      primaryModifierLabel: 'Cmd',
      newTab: 'Cmd+T',
      closePane: 'Cmd+W',
      splitVertical: 'Cmd+D',
      splitHorizontal: 'Cmd+Shift+D',
      commandPalette: 'Cmd+K',
      find: 'Cmd+F',
      settings: 'Cmd+,',
      toggleSidebar: 'Cmd+B',
      toggleFocusMode: 'Cmd+Shift+Z',
      toggleCleanMode: 'Cmd+Shift+L',
    };
  }

  public getWindowBehavior(): WindowBehaviorConfig {
    return {
      useCustomTitleBarOverlay: false,
      useMacTrafficLights: true,
      useNativeFrameFallback: false,
      supportsVibrancy: true,
      supportsWindowsMica: false,
      titleBarHeightPx: 40,
    };
  }

  public getDefaultTerminalPolicy(): DefaultTerminalPolicyInfo {
    return {
      autoRegistrationEnabled: false,
      phase1RegistrationImplemented: false,
      platformMechanism:
        'macOS LaunchServices / UTType handler for .command / .tool files — strictly user-initiated via Finder/System Settings.',
      policyStatement:
        'Termi coexists alongside Terminal.app and third-party terminals without altering macOS defaults.',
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

    if (profile.shellKind === 'fish') {
      const scriptPath = path.join(scriptsDir, 'termi-fish-integration.fish');
      if (fs.existsSync(scriptPath)) {
        return {
          supported: true,
          mode: 'session-env-and-args',
          argsPrefix: ['--init-command', `source '${scriptPath.replace(/'/g, "\\'")}'`],
          envOverlay: { TERMI_SHELL_INTEGRATION: '1' },
          reversible: true,
          modifiesPersistentUserProfile: false,
        };
      }
    }

    if (profile.shellKind === 'bash') {
      const scriptPath = path.join(scriptsDir, 'termi-bash-integration.sh');
      if (fs.existsSync(scriptPath)) {
        return {
          supported: true,
          mode: 'session-env-and-args',
          argsPrefix: ['--rcfile', scriptPath],
          envOverlay: { TERMI_SHELL_INTEGRATION: '1' },
          reversible: true,
          modifiesPersistentUserProfile: false,
        };
      }
      return {
        supported: true,
        mode: 'session-env-and-args',
        argsPrefix: [],
        envOverlay: {
          TERMI_SHELL_INTEGRATION: '1',
          PROMPT_COMMAND:
            '__termi_ec=$?; printf "\\033]133;D;%s\\007\\033]633;P;Cwd=%s\\007\\033]133;A\\007" "$__termi_ec" "$PWD"',
          PS1: '\\u@\\h:\\w\\$ \\[\\033]133;B\\007\\]',
        },
        reversible: true,
        modifiesPersistentUserProfile: false,
      };
    }

    if (profile.shellKind === 'zsh') {
      const zshShimDir = path.join(scriptsDir, 'zsh');
      const zshScriptPath = path.join(scriptsDir, 'termi-zsh-integration.zsh');
      if (fs.existsSync(path.join(zshShimDir, '.zshrc')) && fs.existsSync(zshScriptPath)) {
        return {
          supported: true,
          mode: 'session-env-and-args',
          argsPrefix: [],
          envOverlay: {
            TERMI_SHELL_INTEGRATION: '1',
            ZDOTDIR: zshShimDir,
            TERMI_ORIG_ZDOTDIR: process.env.ZDOTDIR ?? '',
            TERMI_ZSH_INTEGRATION_SCRIPT: zshScriptPath,
          },
          reversible: true,
          modifiesPersistentUserProfile: false,
        };
      }
    }

    return {
      supported: profile.shellIntegrationSupported,
      mode: 'none',
      argsPrefix: [],
      envOverlay: { TERMI_SHELL_INTEGRATION: '1' },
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
    result.TERM_PROGRAM_VERSION = '1.0.0';
    if (!result.LANG) result.LANG = 'en_US.UTF-8';
    if (overlay) Object.assign(result, overlay);
    return result;
  }
}

export class LinuxPlatformAdapter implements PlatformAdapter {
  public readonly platform = 'linux' as const;

  public async discoverShells(): Promise<ShellProfile[]> {
    const candidates = discoverUnixShellPaths([
      '/bin/bash',
      '/usr/bin/bash',
      '/bin/zsh',
      '/usr/bin/zsh',
      '/usr/bin/fish',
      '/bin/fish',
      '/bin/sh',
    ]);

    const userShell = process.env.SHELL;
    const profiles: ShellProfile[] = [];
    const seenKinds = new Set<string>();

    for (const binPath of candidates) {
      const info = classifyUnixShell(binPath);
      if (!info) continue;
      const id = `linux-${info.kind}-${profiles.length}`;
      const isDefault = userShell ? binPath === userShell : profiles.length === 0;
      const label = seenKinds.has(info.kind) ? `${info.name} (${binPath})` : info.name;
      seenKinds.add(info.kind);

      profiles.push({
        id,
        name: label,
        shellKind: info.kind,
        executable: binPath,
        args: [],
        isDefault,
        isDiscovered: true,
        shellIntegrationSupported: info.integration,
      });
    }

    if (profiles.length > 0 && !profiles.some((p) => p.isDefault)) {
      profiles[0].isDefault = true;
    }

    return profiles;
  }

  public getDirectories(appName = 'termi'): PlatformDirectories {
    const homeDir = os.homedir();
    const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
    const xdgData = process.env.XDG_DATA_HOME || path.join(homeDir, '.local', 'share');
    const xdgCache = process.env.XDG_CACHE_HOME || path.join(homeDir, '.cache');
    const xdgState = process.env.XDG_STATE_HOME || path.join(homeDir, '.local', 'state');
    const slug = appName.toLowerCase();
    return {
      homeDir,
      configDir: path.join(xdgConfig, slug),
      dataDir: path.join(xdgData, slug),
      cacheDir: path.join(xdgCache, slug),
      logsDir: path.join(xdgState, slug, 'logs'),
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
        // Fallback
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
      useCustomTitleBarOverlay: false,
      useMacTrafficLights: false,
      useNativeFrameFallback: true,
      supportsVibrancy: false,
      supportsWindowsMica: false,
      titleBarHeightPx: 40,
    };
  }

  public getDefaultTerminalPolicy(): DefaultTerminalPolicyInfo {
    return {
      autoRegistrationEnabled: false,
      phase1RegistrationImplemented: false,
      platformMechanism:
        'Desktop environment x-terminal-emulator / update-alternatives / xdg-terminal-exec — strictly opt-in and never altered automatically.',
      policyStatement:
        'Termi does not touch x-terminal-emulator or desktop default terminal settings.',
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

    if (profile.shellKind === 'fish') {
      const scriptPath = path.join(scriptsDir, 'termi-fish-integration.fish');
      if (fs.existsSync(scriptPath)) {
        return {
          supported: true,
          mode: 'session-env-and-args',
          argsPrefix: ['--init-command', `source '${scriptPath.replace(/'/g, "\\'")}'`],
          envOverlay: { TERMI_SHELL_INTEGRATION: '1' },
          reversible: true,
          modifiesPersistentUserProfile: false,
        };
      }
    }

    if (profile.shellKind === 'bash') {
      const scriptPath = path.join(scriptsDir, 'termi-bash-integration.sh');
      if (fs.existsSync(scriptPath)) {
        return {
          supported: true,
          mode: 'session-env-and-args',
          argsPrefix: ['--rcfile', scriptPath],
          envOverlay: { TERMI_SHELL_INTEGRATION: '1' },
          reversible: true,
          modifiesPersistentUserProfile: false,
        };
      }
      return {
        supported: true,
        mode: 'session-env-and-args',
        argsPrefix: [],
        envOverlay: {
          TERMI_SHELL_INTEGRATION: '1',
          PROMPT_COMMAND:
            '__termi_ec=$?; printf "\\033]133;D;%s\\007\\033]633;P;Cwd=%s\\007\\033]133;A\\007" "$__termi_ec" "$PWD"',
          PS1: '\\u@\\h:\\w\\$ \\[\\033]133;B\\007\\]',
        },
        reversible: true,
        modifiesPersistentUserProfile: false,
      };
    }

    if (profile.shellKind === 'zsh') {
      const zshShimDir = path.join(scriptsDir, 'zsh');
      const zshScriptPath = path.join(scriptsDir, 'termi-zsh-integration.zsh');
      if (fs.existsSync(path.join(zshShimDir, '.zshrc')) && fs.existsSync(zshScriptPath)) {
        return {
          supported: true,
          mode: 'session-env-and-args',
          argsPrefix: [],
          envOverlay: {
            TERMI_SHELL_INTEGRATION: '1',
            ZDOTDIR: zshShimDir,
            TERMI_ORIG_ZDOTDIR: process.env.ZDOTDIR ?? '',
            TERMI_ZSH_INTEGRATION_SCRIPT: zshScriptPath,
          },
          reversible: true,
          modifiesPersistentUserProfile: false,
        };
      }
    }

    return {
      supported: profile.shellIntegrationSupported,
      mode: 'none',
      argsPrefix: [],
      envOverlay: { TERMI_SHELL_INTEGRATION: '1' },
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
    result.TERM_PROGRAM_VERSION = '1.0.0';
    if (!result.LANG) result.LANG = 'en_US.UTF-8';
    if (overlay) Object.assign(result, overlay);
    return result;
  }
}
