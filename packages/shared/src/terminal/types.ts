import type { SshSessionContext } from './resilient-session.js';
import type { AgentStatusSnapshot } from './osc7501-parser.js';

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

export type RendererEngine = 'webgl' | 'wasm' | 'dom';

export type TerminalCursorStyle = 'bar' | 'block' | 'underline';

export type SplitDirection = 'horizontal' | 'vertical';

export type SessionStatus = 'starting' | 'running' | 'exited' | 'error';

export type PromptState = 'unknown' | 'prompt' | 'command' | 'executing';

export type BellStyle = 'none' | 'visual' | 'audible';

export type BackdropMaterial = 'none' | 'mica' | 'acrylic' | 'tabbed';

export interface TerminalProgressState {
  state: 'none' | 'normal' | 'error' | 'indeterminate' | 'paused';
  value: number; // 0..100
}

export interface ProfileBackgroundImage {
  path: string;
  stretchMode: 'none' | 'fill' | 'uniform' | 'uniformToFill';
  alignment: 'center' | 'top' | 'bottom' | 'left' | 'right';
  opacity: number;
}

export interface ProfileOverride {
  name?: string;
  icon?: string;
  executable?: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  elevate?: boolean;
  themeId?: string;
  tabColor?: string | null;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: 'normal' | '500' | '600' | 'bold';
  fontLigatures?: boolean;
  lineHeight?: number;
  padding?: number;
  cursorStyle?: TerminalCursorStyle;
  cursorColor?: string;
  cursorBlink?: boolean;
  opacity?: number;
  bellStyle?: BellStyle;
  retroEffect?: boolean;
  terminalMode?: 'stream' | 'blocks';
  backgroundImage?: ProfileBackgroundImage | null;
}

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
  icon?: string;
  elevate?: boolean;
  tabColor?: string | null;
}

export type PtyHostMode = 'external-host' | 'in-process-fallback';

export interface PtyHostStatus {
  mode: PtyHostMode;
  hostPid: number | null;
  pipeConnected: boolean;
  breakawaySupported: boolean;
  persistentRestartEnabled: boolean;
  recoveredSessionCount: number;
  fallbackReason: string | null;
  state: 'ready' | 'reconnecting' | 'crashed' | 'fallback';
}

export interface QuitPolicyChoice {
  action: 'quit-all' | 'keep-background' | 'cancel';
  rememberChoice: boolean;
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
  progress?: TerminalProgressState;
  sshContext?: SshSessionContext;
  agentStatus?: AgentStatusSnapshot;
}

export type PaneNode =
  | {
      type: 'leaf';
      id: string;
      sessionId: string;
      profileId: string;
      readOnly?: boolean;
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
  customTitle?: boolean;
  tabColor?: string | null;
  root: PaneNode;
  activePaneId: string;
  zoomedPaneId?: string | null;
  broadcastInput?: boolean;
  createdAt: number;
}

export type PersistedPaneNode =
  | {
      type: 'leaf';
      id: string;
      profileId: string;
      cwd: string;
      readOnly?: boolean;
      bufferSnapshot?: string[];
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
  customTitle?: boolean;
  tabColor?: string | null;
  root: PersistedPaneNode;
  activePaneId: string;
}

/**
 * Restores workspace geometry, selected shell profiles, last known working directories,
 * and optional secret-redacted scrollback buffer snapshots.
 * Never claims to restore a terminated process's live execution state.
 */
export interface PersistedWorkspaceLayout {
  schemaVersion: 1;
  savedAt: number;
  activeTabId: string | null;
  tabs: PersistedWorkspaceTab[];
}

export interface CommandBlockMark {
  id: string;
  line: number;
  exitCode: number | null;
  commandStartLine?: number;
  endLine?: number;
  timestamp: number;
}

export interface TransferredTabPayload {
  tab: WorkspaceTab;
  sessions: Record<string, TerminalSessionInfo>;
  bufferSnapshots?: Record<string, string>;
}
