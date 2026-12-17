import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type CompletionResponse,
  type PartialUserSettings,
  type PersistedWorkspaceLayout,
  type ShellProfile,
  type TermiCliAction,
  type TerminalProgressState,
  type TerminalSessionInfo,
  type TermiTheme,
  type TransferredTabPayload,
  type UpdateIntegrityStatus,
  type UserSettings,
} from '@termi/shared';
import type { KeyboardConventions, WindowBehaviorConfig, DefaultTerminalPolicyInfo } from '@termi/platform';
import type {
  ApprovalChallenge,
  AuditRecord,
  CommandInspectionResult,
  CommandLibraryEntry,
  CommandTranslationResult,
  ErrorDoctorDiagnosis,
  ExecutionResult,
  FavoriteCommand,
  GitRepositoryOverview,
  GpgOverview,
  ListeningPortEntry,
  LocalAgentStatus,
  LocalProcessEntry,
  McpDiscoveryReport,
  McpStdioProbeResult,
  PackageEntry,
  PackageManagerId,
  PackageManagerStatus,
  PathDiagnosticEntry,
  ProjectDnaReport,
  PromptTemplate,
  RemoteAiProviderConfig,
  RuntimeInfo,
  SafeFilePreview,
  SkillsAndPluginsReport,
  SshOverview,
  ToolCollection,
  WorkflowDefinition,
  WorkflowExecutionPreview,
  WorkflowRunRecord,
  WorkspaceFileEntry,
} from '@termi/ecosystem';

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
  isElevated: boolean;
}

export interface WindowSummaryItem {
  id: number;
  name: string;
  isQuake: boolean;
  isElevated: boolean;
  isFocused: boolean;
  sessionCount: number;
}

export interface WindowContextResponse {
  windowId: number;
  name: string;
  isQuake: boolean;
  isElevated: boolean;
  skipInitialRestore: boolean;
  pendingTransferredTabs: TransferredTabPayload[];
  pendingCliActions: TermiCliAction[];
  windows: WindowSummaryItem[];
}

export interface WindowsShellStatusResponse {
  supported: boolean;
  explorerContextMenuEnabled: boolean;
  cliShimEnabled: boolean;
  cliShimDir: string;
  isMsixPackaged: boolean;
  isElevated: boolean;
  defaultTerminalNote: string;
}

export interface PtyDataPayload {
  sessionId: string;
  data: Uint8Array | string;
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
  osc133Marker?: 'A' | 'B' | 'C' | 'D';
  activeCommand?: string;
  liveBuffer?: string;
  liveCursor?: number;
  progress?: TerminalProgressState;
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
  updateIntegrity: UpdateIntegrityStatus;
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
    readClipboard(): Promise<{ text: string }>;
    writeClipboard(text: string): Promise<{ ok: boolean }>;
    openLocalPath(req: {
      targetPath: string;
      cwd?: string;
      revealInFolder?: boolean;
    }): Promise<{ ok: boolean; resolved?: string; revealedOnly?: boolean; reason?: string }>;
    exportBuffer(req: {
      defaultFileName?: string;
      content: string;
    }): Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
    launchElevated(req?: {
      profileId?: string;
      cwd?: string;
    }): Promise<{ ok: boolean; error?: string }>;
    pickBackgroundImage(): Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
    getBackgroundImageData(imagePath: string): Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
    onSystemThemeChanged(cb: (payload: { appearance: 'dark' | 'light' }) => void): () => void;
    onCliAction(cb: (payload: { actions: TermiCliAction[] }) => void): () => void;
  };
  window: {
    minimize(): Promise<{ ok: boolean }>;
    maximizeToggle(): Promise<{ isMaximized: boolean }>;
    close(): Promise<{ ok: boolean }>;
    isMaximized(): Promise<{ isMaximized: boolean }>;
    getContext(): Promise<WindowContextResponse | null>;
    create(opts?: {
      name?: string;
      profileId?: string;
      cwd?: string;
      isQuake?: boolean;
    }): Promise<{ ok: boolean; windowId: number; name: string }>;
    list(): Promise<{ windows: WindowSummaryItem[] }>;
    rename(name: string): Promise<{ ok: boolean; name: string }>;
    setProgress(progress: TerminalProgressState): Promise<{ ok: boolean }>;
    transferTab(
      targetWindowId: 'new' | number,
      payload: TransferredTabPayload
    ): Promise<{ ok: boolean; targetWindowId?: number; error?: string }>;
    toggleQuake(): Promise<{ visible: boolean; windowId: number | null }>;
    onMaximizedChanged(cb: (payload: { isMaximized: boolean }) => void): () => void;
    onTabTransferredIn(cb: (payload: TransferredTabPayload) => void): () => void;
    onWindowListChanged(cb: (payload: { windows: WindowSummaryItem[] }) => void): () => void;
  };
  windowsShell: {
    getStatus(): Promise<WindowsShellStatusResponse>;
    setContextMenu(enabled: boolean): Promise<{ ok: boolean; error?: string; status: WindowsShellStatusResponse }>;
    setCliShim(enabled: boolean): Promise<{ ok: boolean; shimDir: string; error?: string; status: WindowsShellStatusResponse }>;
    openDefaultTerminalSettings(): Promise<{ ok: boolean; error?: string }>;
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
      command?: string[];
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
    getRawJson(): Promise<{ rawJson: string }>;
    saveRawJson(rawJson: string): Promise<{ ok: boolean; settings?: UserSettings; errors: string[] }>;
    onSettingsSynced(cb: (payload: { settings: UserSettings }) => void): () => void;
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
    getDynamicStatus(): Promise<{
      totalDynamicSpecs: number;
      localHelpCount: number;
      powershellCmdletCount: number;
      communityBundleCount: number;
    }>;
    indexLocalSpecs(req?: {
      commandName?: string;
      includePowerShellCmdlets?: boolean;
      force?: boolean;
    }): Promise<{
      ok: boolean;
      indexedTools: Array<{ tool: string; ok: boolean; reason?: string }>;
      powershellCmdletsIndexed: number;
      mergedIntoCommands: number;
      status: {
        totalDynamicSpecs: number;
        localHelpCount: number;
        powershellCmdletCount: number;
        communityBundleCount: number;
      };
    }>;
    syncSpecBundle(req: { url: string; expectedSha256: string }): Promise<{
      ok: boolean;
      bundleName?: string;
      version?: string;
      importedCount?: number;
      sha256?: string;
      error?: string;
      status: {
        totalDynamicSpecs: number;
        localHelpCount: number;
        powershellCmdletCount: number;
        communityBundleCount: number;
      };
    }>;
  };
  ecosystem: {
    commands: {
      search(query?: string, category?: string): Promise<{ entries: CommandLibraryEntry[] }>;
      inspect(commandLine: string, shellKind?: string): Promise<CommandInspectionResult>;
      translate(commandLine: string, targetShell: 'pwsh' | 'bash' | 'cmd'): Promise<CommandTranslationResult>;
      diagnoseError(errorText: string, exitCode?: number | null): Promise<ErrorDoctorDiagnosis>;
      listFavorites(): Promise<{ favorites: FavoriteCommand[] }>;
      addFavorite(title: string, command: string, tags?: string[]): Promise<{ ok: boolean; favorite?: FavoriteCommand; error?: string }>;
      removeFavorite(id: string): Promise<{ ok: boolean }>;
    };
    devtools: {
      getManagers(forceRefresh?: boolean): Promise<{
        managers: PackageManagerStatus[];
        collections: ToolCollection[];
        pathDiagnostics: { entries: PathDiagnosticEntry[]; missingCount: number; duplicateCount: number };
      }>;
      listInstalled(managerId: PackageManagerId, limit?: number): Promise<{ ok: boolean; packages: PackageEntry[]; error?: string }>;
      searchPackages(managerId: PackageManagerId, query: string): Promise<{ ok: boolean; packages: PackageEntry[]; error?: string }>;
      previewPackageOp(req: {
        managerId: PackageManagerId;
        operation: 'install' | 'upgrade' | 'uninstall';
        packageId: string;
        cwd?: string;
      }): Promise<{ ok: true; challenge: ApprovalChallenge } | { ok: false; error: string }>;
      executePackageOp(req: {
        managerId: PackageManagerId;
        operation: 'install' | 'upgrade' | 'uninstall';
        packageId: string;
        cwd?: string;
        approvalToken: string;
      }): Promise<ExecutionResult>;
      getEnvironments(cwd?: string, forceRefresh?: boolean): Promise<{ runtimes: RuntimeInfo[]; projectDna: ProjectDnaReport }>;
      exportManifest(cwd?: string): Promise<{ json: string }>;
      listDir(rootDir: string, relPath?: string): Promise<{ ok: boolean; cwd: string; entries: WorkspaceFileEntry[]; error?: string }>;
      previewFile(rootDir: string, relPath: string): Promise<SafeFilePreview>;
      listPorts(): Promise<{ ok: boolean; ports: ListeningPortEntry[]; error?: string }>;
      listProcesses(): Promise<{ ok: boolean; processes: LocalProcessEntry[]; error?: string }>;
    };
    workflows: {
      list(): Promise<{
        workflows: WorkflowDefinition[];
        history: WorkflowRunRecord[];
        recording: { recording: boolean; commands: Array<{ command: string; cwd: string; timestamp: number }> };
      }>;
      save(wf: WorkflowDefinition): Promise<{ ok: boolean; workflow?: WorkflowDefinition; errors: string[] }>;
      delete(id: string): Promise<{ ok: boolean }>;
      importJson(rawJson: string): Promise<{ ok: boolean; workflow?: WorkflowDefinition; errors: string[] }>;
      exportJson(id: string): Promise<{ json: string | null }>;
      prepare(workflowId: string, cwd?: string, inputParams?: Record<string, string>): Promise<
        { ok: true; preview: WorkflowExecutionPreview } | { ok: false; error: string }
      >;
      execute(req: {
        workflowId: string;
        cwd?: string;
        inputParams?: Record<string, string>;
        approvalToken: string;
      }): Promise<{ ok: boolean; run?: WorkflowRunRecord; error?: string }>;
      cancel(runId: string): Promise<{ ok: boolean }>;
      setRecording(enabled: boolean): Promise<{ recording: boolean; count: number }>;
      saveRecorded(name: string): Promise<{ ok: boolean; workflow?: WorkflowDefinition; errors: string[] }>;
    };
    identity: {
      sshOverview(): Promise<SshOverview>;
      sshPreviewKeygen(req: { keyName: string; comment: string; algorithm?: 'ed25519' | 'rsa' }): Promise<
        { ok: true; challenge: ApprovalChallenge; targetPath: string } | { ok: false; error: string }
      >;
      sshExecuteKeygen(req: {
        keyName: string;
        comment: string;
        algorithm?: 'ed25519' | 'rsa';
        passphrase?: string;
        approvalToken: string;
      }): Promise<{ ok: boolean; publicKeyPath?: string; error?: string }>;
      gpgOverview(): Promise<GpgOverview>;
      gpgExportPublic(fingerprint: string): Promise<{ ok: boolean; armoredPublicKey?: string; error?: string }>;
      gitInspect(cwd?: string): Promise<GitRepositoryOverview>;
      gitPreviewSigning(req: {
        repoRoot: string;
        format: 'openpgp' | 'ssh';
        signingKey: string;
        enableCommitSigning: boolean;
      }): Promise<{ ok: true; challenge: ApprovalChallenge; commands: string[][] } | { ok: false; error: string }>;
      gitApplySigning(req: {
        repoRoot: string;
        format: 'openpgp' | 'ssh';
        signingKey: string;
        enableCommitSigning: boolean;
        approvalToken: string;
      }): Promise<{ ok: boolean; error?: string }>;
    };
    ai: {
      overview(cwd?: string, forceRefresh?: boolean): Promise<{
        agents: LocalAgentStatus[];
        prompts: PromptTemplate[];
        mcp: McpDiscoveryReport;
        remoteAi: RemoteAiProviderConfig;
        skillsAndPlugins: SkillsAndPluginsReport;
        auditRecords: AuditRecord[];
      }>;
      addPrompt(title: string, prompt: string, category?: PromptTemplate['category']): Promise<{ ok: boolean; template?: PromptTemplate; error?: string }>;
      removePrompt(id: string): Promise<{ ok: boolean }>;
      draftWorkflow(goal: string, cwd?: string): Promise<{
        sourceLabel: string;
        draft: WorkflowDefinition;
        reviewNote: string;
      }>;
      mcpPreviewRegister(req: { projectCwd: string; serverName: string; command: string; args: string[] }): Promise<
        { ok: true; challenge: ApprovalChallenge } | { ok: false; error: string }
      >;
      mcpApplyRegister(req: {
        projectCwd: string;
        serverName: string;
        command: string;
        args: string[];
        approvalToken: string;
      }): Promise<{ ok: boolean; filePath?: string; error?: string }>;
      mcpPreviewProbe(req: {
        serverName: string;
        command: string;
        args: string[];
        cwd?: string;
      }): Promise<{ ok: true; challenge: ApprovalChallenge } | { ok: false; error: string }>;
      mcpExecuteProbe(req: {
        serverName: string;
        command: string;
        args: string[];
        cwd?: string;
        approvalToken: string;
        timeoutMs?: number;
      }): Promise<McpStdioProbeResult>;
      remoteStatus(): Promise<RemoteAiProviderConfig>;
      remoteConfigure(req: {
        enabled: boolean;
        endpointUrl: string;
        model: string;
        apiKey?: string;
      }): Promise<{ ok: boolean; status: RemoteAiProviderConfig; error?: string }>;
      remoteClearKey(): Promise<RemoteAiProviderConfig>;
      remoteExplain(commandLine: string): Promise<{ ok: boolean; explanation?: string; model?: string; error?: string }>;
    };
    audit: {
      list(): Promise<{ records: AuditRecord[] }>;
    };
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
    readClipboard: () => ipcRenderer.invoke(IPC_CHANNELS.APP_CLIPBOARD_READ),
    writeClipboard: (text) => ipcRenderer.invoke(IPC_CHANNELS.APP_CLIPBOARD_WRITE, { text }),
    openLocalPath: (req) => ipcRenderer.invoke(IPC_CHANNELS.APP_OPEN_LOCAL_PATH, req),
    exportBuffer: (req) => ipcRenderer.invoke(IPC_CHANNELS.APP_EXPORT_BUFFER, req),
    launchElevated: (req) => ipcRenderer.invoke(IPC_CHANNELS.APP_LAUNCH_ELEVATED, req ?? {}),
    pickBackgroundImage: () => ipcRenderer.invoke(IPC_CHANNELS.APP_PICK_BACKGROUND_IMAGE),
    getBackgroundImageData: (imagePath) =>
      ipcRenderer.invoke(IPC_CHANNELS.APP_GET_BACKGROUND_IMAGE_DATA, { imagePath }),
    onSystemThemeChanged: (cb) => subscribe(IPC_CHANNELS.EVT_SYSTEM_THEME, cb),
    onCliAction: (cb) => subscribe(IPC_CHANNELS.EVT_CLI_ACTION, cb),
  },
  window: {
    minimize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
    maximizeToggle: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MAXIMIZE_TOGGLE),
    close: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),
    isMaximized: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_IS_MAXIMIZED),
    getContext: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_GET_CONTEXT),
    create: (opts) => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CREATE, opts ?? {}),
    list: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_LIST),
    rename: (name) => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_RENAME, { name }),
    setProgress: (progress) => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_PROGRESS, progress),
    transferTab: (targetWindowId, payload) =>
      ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TRANSFER_TAB, { targetWindowId, ...payload }),
    toggleQuake: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TOGGLE_QUAKE),
    onMaximizedChanged: (cb) => subscribe(IPC_CHANNELS.EVT_WINDOW_MAXIMIZED, cb),
    onTabTransferredIn: (cb) => subscribe(IPC_CHANNELS.EVT_TAB_TRANSFERRED_IN, cb),
    onWindowListChanged: (cb) => subscribe(IPC_CHANNELS.EVT_WINDOW_LIST_CHANGED, cb),
  },
  windowsShell: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.WIN_SHELL_GET_STATUS),
    setContextMenu: (enabled) =>
      ipcRenderer.invoke(IPC_CHANNELS.WIN_SHELL_SET_CONTEXT_MENU, { enabled }),
    setCliShim: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.WIN_SHELL_SET_CLI_SHIM, { enabled }),
    openDefaultTerminalSettings: () =>
      ipcRenderer.invoke(IPC_CHANNELS.WIN_SHELL_OPEN_DEFAULT_TERMINAL_SETTINGS),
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
    getRawJson: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_RAW_JSON),
    saveRawJson: (rawJson) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SAVE_RAW_JSON, { rawJson }),
    onSettingsSynced: (cb) => subscribe(IPC_CHANNELS.EVT_SETTINGS_SYNC, cb),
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
    getDynamicStatus: () => ipcRenderer.invoke(IPC_CHANNELS.INTELLISENSE_DYNAMIC_STATUS),
    indexLocalSpecs: (req) => ipcRenderer.invoke(IPC_CHANNELS.INTELLISENSE_INDEX_LOCAL_SPECS, req ?? {}),
    syncSpecBundle: (req) => ipcRenderer.invoke(IPC_CHANNELS.INTELLISENSE_SYNC_SPEC_BUNDLE, req),
  },
  ecosystem: {
    commands: {
      search: (query = '', category) => ipcRenderer.invoke('termi:eco:commands:search', { query, category }),
      inspect: (commandLine, shellKind = 'pwsh') => ipcRenderer.invoke('termi:eco:commands:inspect', { commandLine, shellKind }),
      translate: (commandLine, targetShell) => ipcRenderer.invoke('termi:eco:commands:translate', { commandLine, targetShell }),
      diagnoseError: (errorText, exitCode) => ipcRenderer.invoke('termi:eco:commands:diagnoseError', { errorText, exitCode }),
      listFavorites: () => ipcRenderer.invoke('termi:eco:commands:listFavorites'),
      addFavorite: (title, command, tags) => ipcRenderer.invoke('termi:eco:commands:addFavorite', { title, command, tags }),
      removeFavorite: (id) => ipcRenderer.invoke('termi:eco:commands:removeFavorite', { id }),
    },
    devtools: {
      getManagers: (forceRefresh) => ipcRenderer.invoke('termi:eco:devtools:managers', { forceRefresh }),
      listInstalled: (managerId, limit) => ipcRenderer.invoke('termi:eco:devtools:listInstalled', { managerId, limit }),
      searchPackages: (managerId, query) => ipcRenderer.invoke('termi:eco:devtools:searchPackages', { managerId, query }),
      previewPackageOp: (req) => ipcRenderer.invoke('termi:eco:devtools:previewPackageOp', req),
      executePackageOp: (req) => ipcRenderer.invoke('termi:eco:devtools:executePackageOp', req),
      getEnvironments: (cwd, forceRefresh) => ipcRenderer.invoke('termi:eco:devtools:environments', { cwd, forceRefresh }),
      exportManifest: (cwd) => ipcRenderer.invoke('termi:eco:devtools:exportManifest', { cwd }),
      listDir: (rootDir, relPath = '') => ipcRenderer.invoke('termi:eco:workspace:listDir', { rootDir, relPath }),
      previewFile: (rootDir, relPath) => ipcRenderer.invoke('termi:eco:workspace:previewFile', { rootDir, relPath }),
      listPorts: () => ipcRenderer.invoke('termi:eco:workspace:ports'),
      listProcesses: () => ipcRenderer.invoke('termi:eco:workspace:processes'),
    },
    workflows: {
      list: () => ipcRenderer.invoke('termi:eco:workflows:list'),
      save: (wf) => ipcRenderer.invoke('termi:eco:workflows:save', wf),
      delete: (id) => ipcRenderer.invoke('termi:eco:workflows:delete', { id }),
      importJson: (rawJson) => ipcRenderer.invoke('termi:eco:workflows:importJson', { rawJson }),
      exportJson: (id) => ipcRenderer.invoke('termi:eco:workflows:exportJson', { id }),
      prepare: (workflowId, cwd, inputParams) => ipcRenderer.invoke('termi:eco:workflows:prepare', { workflowId, cwd, inputParams }),
      execute: (req) => ipcRenderer.invoke('termi:eco:workflows:execute', req),
      cancel: (runId) => ipcRenderer.invoke('termi:eco:workflows:cancel', { runId }),
      setRecording: (enabled) => ipcRenderer.invoke('termi:eco:workflows:setRecording', { enabled }),
      saveRecorded: (name) => ipcRenderer.invoke('termi:eco:workflows:saveRecorded', { name }),
    },
    identity: {
      sshOverview: () => ipcRenderer.invoke('termi:eco:identity:sshOverview'),
      sshPreviewKeygen: (req) => ipcRenderer.invoke('termi:eco:identity:sshPreviewKeygen', req),
      sshExecuteKeygen: (req) => ipcRenderer.invoke('termi:eco:identity:sshExecuteKeygen', req),
      gpgOverview: () => ipcRenderer.invoke('termi:eco:identity:gpgOverview'),
      gpgExportPublic: (fingerprint) => ipcRenderer.invoke('termi:eco:identity:gpgExportPublic', { fingerprint }),
      gitInspect: (cwd) => ipcRenderer.invoke('termi:eco:identity:gitInspect', { cwd }),
      gitPreviewSigning: (req) => ipcRenderer.invoke('termi:eco:identity:gitPreviewSigning', req),
      gitApplySigning: (req) => ipcRenderer.invoke('termi:eco:identity:gitApplySigning', req),
    },
    ai: {
      overview: (cwd, forceRefresh) => ipcRenderer.invoke('termi:eco:ai:overview', { cwd, forceRefresh }),
      addPrompt: (title, prompt, category) => ipcRenderer.invoke('termi:eco:ai:addPrompt', { title, prompt, category }),
      removePrompt: (id) => ipcRenderer.invoke('termi:eco:ai:removePrompt', { id }),
      draftWorkflow: (goal, cwd) => ipcRenderer.invoke('termi:eco:ai:draftWorkflow', { goal, cwd }),
      mcpPreviewRegister: (req) => ipcRenderer.invoke('termi:eco:ai:mcpPreviewRegister', req),
      mcpApplyRegister: (req) => ipcRenderer.invoke('termi:eco:ai:mcpApplyRegister', req),
      mcpPreviewProbe: (req) => ipcRenderer.invoke('termi:eco:ai:mcpPreviewProbe', req),
      mcpExecuteProbe: (req) => ipcRenderer.invoke('termi:eco:ai:mcpExecuteProbe', req),
      remoteStatus: () => ipcRenderer.invoke('termi:eco:ai:remoteStatus'),
      remoteConfigure: (req) => ipcRenderer.invoke('termi:eco:ai:remoteConfigure', req),
      remoteClearKey: () => ipcRenderer.invoke('termi:eco:ai:remoteClearKey'),
      remoteExplain: (commandLine) => ipcRenderer.invoke('termi:eco:ai:remoteExplain', { commandLine }),
    },
    audit: {
      list: () => ipcRenderer.invoke('termi:eco:audit:list'),
    },
  },
};

contextBridge.exposeInMainWorld('termi', api);
