export type ShellKind =
  | 'pwsh'
  | 'powershell'
  | 'cmd'
  | 'git-bash'
  | 'wsl'
  | 'zsh'
  | 'bash'
  | 'fish'
  | 'sh'
  | 'custom';

export type PlatformKind = 'win32' | 'darwin' | 'linux';

export type RendererEngine = 'webgl' | 'dom';

export type TerminalCursorStyle = 'bar' | 'block' | 'underline';

export type SplitDirection = 'horizontal' | 'vertical';

export type SessionStatus = 'starting' | 'running' | 'exited' | 'error';

export type PromptState = 'unknown' | 'prompt' | 'command' | 'executing';

export interface ShellProfile {
  id: string;
  name: string;
  shellKind: ShellKind;
  executable: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  isDefault: boolean;
  isDiscovered: boolean;
  wslDistro?: string;
  shellIntegrationSupported: boolean;
}

export interface TerminalSessionInfo {
  sessionId: string;
  profileId: string;
  shellName: string;
  shellKind: ShellKind;
  pid: number;
  cwd: string;
  title: string;
  cols: number;
  rows: number;
  createdAt: number;
  exitCode: number | null;
  status: SessionStatus;
  promptState: PromptState;
  isAlternateScreen: boolean;
  isSecretInput: boolean;
  shellIntegrationActive: boolean;
}

export type PaneNode =
  | {
      type: 'leaf';
      id: string;
      sessionId: string;
      profileId: string;
    }
  | {
      type: 'split';
      id: string;
      direction: SplitDirection;
      ratio: number;
      first: PaneNode;
      second: PaneNode;
    };

export interface WorkspaceTab {
  id: string;
  title: string;
  root: PaneNode;
  activePaneId: string;
  createdAt: number;
}

export type PersistedPaneNode =
  | {
      type: 'leaf';
      id: string;
      profileId: string;
      cwd: string;
    }
  | {
      type: 'split';
      id: string;
      direction: SplitDirection;
      ratio: number;
      first: PersistedPaneNode;
      second: PersistedPaneNode;
    };

export interface PersistedWorkspaceTab {
  id: string;
  title: string;
  root: PersistedPaneNode;
  activePaneId: string;
}

/**
 * Restores workspace geometry, selected shell profiles, and last known working directories.
 * Never claims to restore a terminated process's live execution state.
 */
export interface PersistedWorkspaceLayout {
  schemaVersion: 1;
  savedAt: number;
  activeTabId: string | null;
  tabs: PersistedWorkspaceTab[];
}
