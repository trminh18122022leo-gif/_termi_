import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type CompletionResponse,
  type PartialUserSettings,
  type PersistedWorkspaceLayout,
  type ShellProfile,
  type TerminalSessionInfo,
  type TermiTheme,
  type UserSettings,
} from '@termi/shared';
import type { KeyboardConventions, WindowBehaviorConfig, DefaultTerminalPolicyInfo } from '@termi/platform';

export interface AppInfoResponse {
  name: string;
  tagline: string;
  version: string;
  platform: 'win32' | 'darwin' | 'linux';
  arch: string;
  electronVersion: string;
  nodeVersion: string;
  chromeVersion: string;
  systemAppearance: 'dark' | 'light';
  windowBehavior: WindowBehaviorConfig;
  keyboardConventions: KeyboardConventions;
  defaultCwd: string;
}

export interface PtyDataPayload {
  sessionId: string;
  data: string;
  seq: number;
}

export interface PtyExitPayload {
  sessionId: string;
  exitCode: number;
  signal?: number;
}

export interface PtyMetaPayload {
  sessionId: string;
  cwd?: string;
  title?: string;
  exitCode?: number | null;
  promptState?: TerminalSessionInfo['promptState'];
  isAlternateScreen?: boolean;
  isSecretInput?: boolean;
  shellIntegrationActive?: boolean;
}

export interface SecurityStatusResponse {
  credentialProtection: {
    osEncryptionAvailable: boolean;
    persistentSecretStorageEnabled: boolean;
    backend: string;
    policyNote: string;
  };
  defaultTerminalPolicy: DefaultTerminalPolicyInfo;
  sandboxEnabled: boolean;
  contextIsolationEnabled: boolean;
  nodeIntegrationDisabled: boolean;
  telemetryEnabled: boolean;
}

export interface DiagnosticsMetricsResponse {
  uptimeMs: number;
  startupTimings: {
    processStartMs: number;
    appReadyMs: number;
    windowCreatedMs: number;
    windowReadyToShowMs: number;
  };
  totalWorkingSetMb: number;
  totalPrivateMb: number;
  totalCpuPercent: number;
  processes: Array<{
    pid: number;
    type: string;
    workingSetMb: number;
    cpuPercent: number;
  }>;
  pty: {
    activeSessionCount: number;
    totalSessionsSpawned: number;
    totalBytesStreamed: number;
    backpressurePauseEvents: number;
    droppedOverflowBytes: number;
    queuedBytesTotal: number;
    ownedPids: number[];
  };
}

export interface IntelliSenseMetricsResponse {
  totalQueries: number;
  cacheHits: number;
  cancelledQueries: number;
  providerErrors: number;
  providerTimeouts: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  cachedP50LatencyMs: number;
  uncachedP50LatencyMs: number;
  historyEntryCount: number;
  providerCount: number;
}

export interface TermiPreloadApi {
  app: {
    getInfo(): Promise<AppInfoResponse>;
    openExternal(url: string): Promise<{ ok: boolean; reason?: string }>;
    onSystemThemeChanged(cb: (payload: { appearance: 'dark' | 'light' }) => void): () => void;
  };
  window: {
    minimize(): Promise<{ ok: boolean }>;
    maximizeToggle(): Promise<{ isMaximized: boolean }>;
    close(): Promise<{ ok: boolean }>;
    isMaximized(): Promise<{ isMaximized: boolean }>;
    onMaximizedChanged(cb: (payload: { isMaximized: boolean }) => void): () => void;
  };
  shells: {
    discover(): Promise<{ profiles: ShellProfile[] }>;
  };
  pty: {
    create(opts?: {
      profileId?: string;
      cwd?: string;
      cols?: number;
      rows?: number;
      shellIntegration?: boolean;
    }): Promise<{ session: TerminalSessionInfo }>;
    write(sessionId: string, data: string): Promise<{ ok: boolean }>;
    resize(sessionId: string, cols: number, rows: number): Promise<{ ok: boolean }>;
    kill(sessionId: string): Promise<{ ok: boolean }>;
    ack(sessionId: string, bytes: number): Promise<{ ok: boolean }>;
    list(): Promise<{ sessions: TerminalSessionInfo[] }>;
    onData(cb: (payload: PtyDataPayload) => void): () => void;
    onExit(cb: (payload: PtyExitPayload) => void): () => void;
    onMeta(cb: (payload: PtyMetaPayload) => void): () => void;
  };
  settings: {
    get(): Promise<{ settings: UserSettings }>;
    update(patch: PartialUserSettings): Promise<{ settings: UserSettings }>;
    reset(): Promise<{ settings: UserSettings }>;
  };
  themes: {
    list(): Promise<{ themes: TermiTheme[] }>;
    importTheme(rawJson: string): Promise<{
      ok: boolean;
      theme?: TermiTheme;
      errors: string[];
      warnings: string[];
    }>;
    exportTheme(themeId: string): Promise<{ ok: boolean; json: string | null }>;
    deleteCustomTheme(themeId: string): Promise<{ ok: boolean }>;
  };
  workspace: {
    getLayout(): Promise<{ layout: PersistedWorkspaceLayout | null }>;
    saveLayout(layout: PersistedWorkspaceLayout): Promise<{ ok: boolean }>;
  };
  security: {
    getStatus(): Promise<SecurityStatusResponse>;
  };
  diagnostics: {
    getMetrics(): Promise<DiagnosticsMetricsResponse>;
  };
  intellisense: {
    query(req: {
      sessionId: string;
      requestId: string;
      sequenceId: number;
      commandLine: string;
      cursorIndex: number;
      triggerKind?: 'invoked' | 'character';
      triggerCharacter?: string;
    }): Promise<CompletionResponse>;
    clearHistory(): Promise<{ ok: boolean; entryCount: number }>;
    getMetrics(): Promise<IntelliSenseMetricsResponse>;
  };
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: TermiPreloadApi = {
  app: {
    getInfo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO),
    openExternal: (url) => ipcRenderer.invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL, { url }),
    onSystemThemeChanged: (cb) => subscribe(IPC_CHANNELS.EVT_SYSTEM_THEME, cb),
  },
  window: {
    minimize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
    maximizeToggle: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MAXIMIZE_TOGGLE),
    close: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),
    isMaximized: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_IS_MAXIMIZED),
    onMaximizedChanged: (cb) => subscribe(IPC_CHANNELS.EVT_WINDOW_MAXIMIZED, cb),
  },
  shells: {
    discover: () => ipcRenderer.invoke(IPC_CHANNELS.SHELLS_DISCOVER),
  },
  pty: {
    create: (opts) => ipcRenderer.invoke(IPC_CHANNELS.PTY_CREATE, opts ?? {}),
    write: (sessionId, data) => ipcRenderer.invoke(IPC_CHANNELS.PTY_WRITE, { sessionId, data }),
    resize: (sessionId, cols, rows) =>
      ipcRenderer.invoke(IPC_CHANNELS.PTY_RESIZE, { sessionId, cols, rows }),
    kill: (sessionId) => ipcRenderer.invoke(IPC_CHANNELS.PTY_KILL, { sessionId }),
    ack: (sessionId, bytes) => ipcRenderer.invoke(IPC_CHANNELS.PTY_ACK, { sessionId, bytes }),
    list: () => ipcRenderer.invoke(IPC_CHANNELS.PTY_LIST),
    onData: (cb) => subscribe(IPC_CHANNELS.EVT_PTY_DATA, cb),
    onExit: (cb) => subscribe(IPC_CHANNELS.EVT_PTY_EXIT, cb),
    onMeta: (cb) => subscribe(IPC_CHANNELS.EVT_PTY_META, cb),
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
    update: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch),
    reset: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_RESET),
  },
  themes: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.THEMES_LIST),
    importTheme: (rawJson) => ipcRenderer.invoke(IPC_CHANNELS.THEMES_IMPORT, { rawJson }),
    exportTheme: (themeId) => ipcRenderer.invoke(IPC_CHANNELS.THEMES_EXPORT, { themeId }),
    deleteCustomTheme: (themeId) => ipcRenderer.invoke(IPC_CHANNELS.THEMES_DELETE, { themeId }),
  },
  workspace: {
    getLayout: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GET_LAYOUT),
    saveLayout: (layout) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_SAVE_LAYOUT, layout),
  },
  security: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.SECURITY_GET_STATUS),
  },
  diagnostics: {
    getMetrics: () => ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS_GET_METRICS),
  },
  intellisense: {
    query: (req) => ipcRenderer.invoke(IPC_CHANNELS.INTELLISENSE_QUERY, req),
    clearHistory: () => ipcRenderer.invoke(IPC_CHANNELS.INTELLISENSE_CLEAR_HISTORY),
    getMetrics: () => ipcRenderer.invoke(IPC_CHANNELS.INTELLISENSE_GET_METRICS),
  },
};

contextBridge.exposeInMainWorld('termi', api);
