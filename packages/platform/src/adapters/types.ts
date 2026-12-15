import type {
  PlatformKind,
  ShellIntegrationInjectionPlan,
  ShellProfile,
} from '@termi/shared';

export interface PlatformDirectories {
  homeDir: string;
  configDir: string;
  dataDir: string;
  cacheDir: string;
  logsDir: string;
}

export interface KeyboardConventions {
  primaryModifierLabel: 'Cmd' | 'Ctrl';
  newTab: string;
  closePane: string;
  splitVertical: string;
  splitHorizontal: string;
  commandPalette: string;
  find: string;
  settings: string;
  toggleSidebar: string;
  toggleFocusMode: string;
  toggleCleanMode: string;
}

export interface WindowBehaviorConfig {
  useCustomTitleBarOverlay: boolean;
  useMacTrafficLights: boolean;
  useNativeFrameFallback: boolean;
  supportsVibrancy: boolean;
  supportsWindowsMica: boolean;
  titleBarHeightPx: number;
}

export interface DefaultTerminalPolicyInfo {
  autoRegistrationEnabled: false;
  phase1RegistrationImplemented: false;
  platformMechanism: string;
  policyStatement: string;
}

export interface PlatformAdapter {
  readonly platform: PlatformKind;
  discoverShells(): Promise<ShellProfile[]>;
  getDirectories(appName?: string): PlatformDirectories;
  getDefaultCwd(): string;
  resolveCwd(requestedCwd?: string): string;
  getKeyboardConventions(): KeyboardConventions;
  getWindowBehavior(): WindowBehaviorConfig;
  getDefaultTerminalPolicy(): DefaultTerminalPolicyInfo;
  getShellIntegrationPlan(
    profile: ShellProfile,
    scriptsDir: string,
    enabled: boolean
  ): ShellIntegrationInjectionPlan;
  buildTerminalEnv(
    baseEnv: NodeJS.ProcessEnv,
    overlay?: Record<string, string>
  ): Record<string, string>;
}
