import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  IPC_CHANNELS,
  type AgentStatusSnapshot,
  type CompletionResponse,
  type ConnectionGroup,
  type ConnectionGroupDefaults,
  type ConnectionHost,
  type ConnectionProtocol,
  type DualSftpStateSnapshot,
  type EffectiveHostConfig,
  type EphemeralPathScriptItem,
  type EphemeralPathScriptsConfig,
  type Fido2Algorithm,
  type GitSyncCommitEntry,
  type GitSyncConflictResolution,
  type GitSyncRemoteCheckResult,
  type GitSyncStatusSnapshot,
  type HostImportPreview,
  type ImportFormatKind,
  type InfraDiscoverySnapshot,
  type InfraNodeItem,
  type KeychainAuthType,
  type KeychainIdentity,
  type McpAgentRole,
  type PartialUserSettings,
  type PersistedWorkspaceLayout,
  type PortForwardMode,
  type PortForwardRule,
  type PortForwardRuntimeState,
  type ProjectWorkspacePreset,
  type PtyHostStatus,
  type QuitPolicyChoice,
  type RawShellTarget,
  type RemoteConflictReason,
  type RemoteEditSessionView,
  type SecretStorageMode,
  type SessionLogBookmark,
  type SessionLogMetadata,
  type SessionLogRetentionConfig,
  type SftpEditorPreset,
  type SftpEntryItem,
  type SftpTransferItem,
  type SftpTransferKind,
  type ShellProfile,
  type SignedPackErrorCode,
  type SshCertificateInfo,
  type SshEnvTag,
  type SshProxyConfig,
  type SshSessionContext,
  type TermiCliAction,
  type TerminalProgressState,
  type TerminalSessionInfo,
  type TermiPackPermission,
  type TermiTheme,
  type TermiThemePackAmbient,
  type TransferredTabPayload,
  type UpdateIntegrityStatus,
  type UpdaterStateSnapshot,
  type UserSettings,
  type WindowsFido2Capability,
  type ZeroSecretProviderId,
  type ZeroSecretProviderStatus,
  type ZeroSecretResolveSummary,
} from '@termi/shared';
import type { KeyboardConventions, WindowBehaviorConfig, DefaultTerminalPolicyInfo } from '@termi/platform';
import type {
  ApprovalChallenge,
  AuditRecord,
  CommandInspectionResult,
  CommandLibraryEntry,
  CommandTranslationResult,
  CommunityPackPreview,
  ConnectionVaultState,
  CuratedMcpTemplate,
  ErrorDoctorDiagnosis,
  ExecutionResult,
  FavoriteCommand,
  GitRepositoryOverview,
  GitSyncRunResult,
  GpgOverview,
  InstalledCommunityPack,
  InstalledSignedPackSummary,
  ListeningPortEntry,
  LocalAgentStatus,
  LocalProcessEntry,
  McpAgentView,
  McpAuditRecord,
  McpDiscoveryReport,
  McpGatewayStateSnapshot,
  McpStdioProbeResult,
  PackageEntry,
  PackageManagerId,
  PackageManagerStatus,
  ParameterizedSnippet,
  PathDiagnosticEntry,
  PortForwardStateSnapshot,
  PreparedSshLaunch,
  ProjectDnaReport,
  PromptTemplate,
  RemoteAiProviderConfig,
  RuntimeInfo,
  SafeFilePreview,
  SessionLogSearchMatch,
  SessionLogStateSnapshot,
  SftpConnectionTarget,
  SftpRemoteEntry,
  SignedPackPreviewResult,
  SkillsAndPluginsReport,
  SshOverview,
  ToolCollection,
  TrustedPublisherRecord,
  VaultErrorCode,
  WasmExecutionResult,
  WasmPluginStatus,
  WasmSecurityAuditEvent,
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
  agentStatus?: AgentStatusSnapshot | null;
}

export interface SecurityStatusResponse {
  credentialProtection: {
    osEncryptionAvailable: boolean;
    persistentSecretStorageEnabled: boolean;
    backend: string;
    policyNote: string;
    insecureFallbackBlocked?: boolean;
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
    conptyRuntime?: string;
    conptyBinaryPath?: string | null;
    conptyVersion?: string | null;
    conptyFallbackReason?: string | null;
    ptyHostMode?: 'external-host' | 'in-process-fallback';
    hostPid?: number | null;
    pipeConnected?: boolean;
    breakawaySupported?: boolean;
    ptyHostFallbackReason?: string | null;
    recoveredSessionCount?: number;
  };
  sftp: {
    activeHandles: number;
    activeProcesses: number;
    totalOperations: number;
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
    readClipboard(opts: { source: 'user' | 'osc52' }): Promise<{ text: string; ok?: boolean; reason?: string }>;
    writeClipboard(
      text: string,
      opts: { requireFocused?: boolean; source: 'user' | 'osc52' }
    ): Promise<{ ok: boolean; reason?: string }>;
    getDroppedFilePath(file: File): string;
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
    getPowerState(): Promise<{
      onBattery: boolean;
      systemSuspended: boolean;
      screenLocked: boolean;
      windowFocused: boolean;
      windowMinimized: boolean;
      lowMemoryMode: boolean;
    }>;
    pickAmbientMedia(): Promise<{
      ok: boolean;
      filePath?: string;
      kind?: 'image' | 'video';
      canceled?: boolean;
      error?: string;
    }>;
    getAmbientMediaData(mediaPath: string): Promise<{
      ok: boolean;
      kind?: 'image' | 'video';
      mime?: string;
      base64?: string;
      error?: string;
    }>;
    onPowerStateChanged(
      cb: (payload: {
        onBattery: boolean;
        systemSuspended: boolean;
        screenLocked: boolean;
        windowFocused: boolean;
        windowMinimized: boolean;
        lowMemoryMode: boolean;
      }) => void
    ): () => void;
    notify(req: {
      title: string;
      body: string;
      sessionId?: string;
      sessionLabel?: string;
      status?: AgentStatusSnapshot['status'];
      source?: AgentStatusSnapshot['source'];
      detailMessage?: string;
    }): Promise<{
      ok: boolean;
      shown: boolean;
      suppressedReason?: string;
      payload?: { title: string; body: string };
    }>;
    resolveQuitPolicy(choice: QuitPolicyChoice): Promise<{ ok: boolean }>;
    quitCompletely(): Promise<{ ok: boolean }>;
    onQuitPrompt(cb: (payload: { activeSessionCount: number }) => void): () => void;
    onSystemResume(cb: (payload: { timestamp: number }) => void): () => void;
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
      sshContext?: SshSessionContext;
    }): Promise<{ session: TerminalSessionInfo }>;
    write(sessionId: string, data: string): Promise<{ ok: boolean }>;
    resize(sessionId: string, cols: number, rows: number): Promise<{ ok: boolean }>;
    kill(sessionId: string): Promise<{ ok: boolean }>;
    ack(sessionId: string, bytes: number): Promise<{ ok: boolean }>;
    list(): Promise<{ sessions: TerminalSessionInfo[] }>;
    reattach(
      sessionId: string,
      opts?: { fromSeq?: number; maxLines?: number }
    ): Promise<{
      ok: boolean;
      session?: TerminalSessionInfo;
      replayBase64?: string;
      currentSeq?: number;
      inAltScreen?: boolean;
    }>;
    getHostStatus(): Promise<PtyHostStatus>;
    onHostState(cb: (status: PtyHostStatus) => void): () => void;
    onData(cb: (payload: PtyDataPayload) => void): () => void;
    onExit(cb: (payload: PtyExitPayload) => void): () => void;
    onMeta(cb: (payload: PtyMetaPayload) => void): () => void;
  };
  settings: {
    get(): Promise<{
      settings: UserSettings;
      recovery?: {
        reason: 'invalid-json' | 'invalid-schema';
        backupPath: string | null;
        detectedAt: number;
        detail: string;
      } | null;
    }>;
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
    exportThemePack(themeId: string): Promise<{ ok: boolean; json: string | null }>;
    importThemePack(rawJson: string): Promise<{
      ok: boolean;
      theme?: TermiTheme;
      ambient?: TermiThemePackAmbient;
      errors: string[];
      warnings: string[];
    }>;
  };
  workspace: {
    getLayout(): Promise<{ layout: PersistedWorkspaceLayout | null }>;
    saveLayout(layout: PersistedWorkspaceLayout): Promise<{ ok: boolean }>;
    listPresets(): Promise<{ presets: ProjectWorkspacePreset[] }>;
    savePreset(preset: ProjectWorkspacePreset): Promise<{ ok: boolean; presets: ProjectWorkspacePreset[] }>;
    deletePreset(id: string): Promise<{ ok: boolean; presets: ProjectWorkspacePreset[] }>;
  };
  security: {
    getStatus(): Promise<SecurityStatusResponse>;
  };
  updater: {
    getState(): Promise<UpdaterStateSnapshot>;
    check(): Promise<UpdaterStateSnapshot>;
    download(): Promise<UpdaterStateSnapshot>;
    install(opts?: { silent?: boolean; waitForExit?: boolean }): Promise<UpdaterStateSnapshot>;
    onStateChanged(cb: (snapshot: UpdaterStateSnapshot) => void): () => void;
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
    queryHistory(filter?: {
      query?: string;
      cwd?: string;
      status?: 'all' | 'success' | 'failed';
      minDurationMs?: number;
      limit?: number;
    }): Promise<{
      entries: Array<{
        command: string;
        cwd?: string;
        lastUsedAt: number;
        count: number;
        exitCode?: number | null;
        durationMs?: number;
        shellKind?: string;
      }>;
    }>;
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
      listSnippets(): Promise<{ snippets: ParameterizedSnippet[] }>;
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
      sshSavePreview(req: {
        host: string;
        hostName: string;
        user?: string;
        port?: string;
        identityFile?: string;
        tag?: SshEnvTag;
        folder?: string;
        tmuxAttach?: boolean;
      }): Promise<{ ok: true; challenge: ApprovalChallenge; configPath: string } | { ok: false; error: string }>;
      sshSaveApply(req: {
        host: string;
        hostName: string;
        user?: string;
        port?: string;
        identityFile?: string;
        tag?: SshEnvTag;
        folder?: string;
        tmuxAttach?: boolean;
        approvalToken: string;
      }): Promise<{ ok: boolean; configPath?: string; error?: string }>;
      sftpList(req: { target: SftpConnectionTarget; remotePath?: string; baseRoot?: string }): Promise<{
        ok: boolean;
        path: string;
        entries: SftpRemoteEntry[];
        error?: string;
      }>;
      sftpPreview(req: { target: SftpConnectionTarget; remotePath: string; baseRoot?: string }): Promise<{
        ok: boolean;
        path: string;
        content?: string;
        truncated?: boolean;
        error?: string;
      }>;
      sftpUpload(req: { target: SftpConnectionTarget; localPath: string; remoteDir: string; baseRoot?: string }): Promise<{
        ok: boolean;
        remotePath?: string;
        bytesTransferred?: number;
        error?: string;
      }>;
      sftpDownload(req: {
        target: SftpConnectionTarget;
        remotePath: string;
        localDir: string;
        baseRoot?: string;
        allowOverwrite?: boolean;
      }): Promise<{ ok: boolean; localPath?: string; bytesTransferred?: number; error?: string }>;
      gpgOverview(): Promise<GpgOverview>;
      gpgExportPublic(fingerprint: string): Promise<{ ok: boolean; armoredPublicKey?: string; error?: string }>;
      gitInspect(cwd?: string): Promise<GitRepositoryOverview>;
      gitDiff(cwd?: string, filePath?: string): Promise<{
        ok: boolean;
        repoRoot: string | null;
        diffText: string;
        truncated: boolean;
        files: Array<{ code: string; filePath: string }>;
      }>;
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
      mcpListTemplates(): Promise<{ templates: CuratedMcpTemplate[] }>;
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
    extensions: {
      listPacks(): Promise<{ packs: InstalledCommunityPack[] }>;
      previewPack(rawJson: string): Promise<CommunityPackPreview>;
      installPack(rawJson: string): Promise<{
        ok: boolean;
        installed?: InstalledCommunityPack;
        errors: string[];
        warnings: string[];
      }>;
      uninstallPack(id: string): Promise<{ ok: boolean; packs: InstalledCommunityPack[] }>;
      exportPack(id: string): Promise<{ ok: boolean; json?: string; sha256?: string }>;
      listWasmPlugins(): Promise<{ plugins: WasmPluginStatus[] }>;
      approveWasmPlugin(pluginId: string): Promise<{ ok: boolean; plugins: WasmPluginStatus[] }>;
      revokeWasmPlugin(pluginId: string): Promise<{ ok: boolean; plugins: WasmPluginStatus[] }>;
      runBuiltinWasmPlugin(req: {
        pluginId: string;
        inputText?: string;
        activeTabs?: number;
        lastExitCode?: number;
        failedBlocks?: number;
      }): Promise<WasmExecutionResult>;
      listTrustedPublishers(): Promise<{ publishers: TrustedPublisherRecord[] }>;
      addTrustedPublisher(req: { label: string; publicKeyPem: string }): Promise<
        | { ok: true; publisher: TrustedPublisherRecord; publishers: TrustedPublisherRecord[] }
        | { ok: false; error: string; publishers: TrustedPublisherRecord[] }
      >;
      removeTrustedPublisher(fingerprint: string): Promise<{ ok: boolean; publishers: TrustedPublisherRecord[] }>;
      listSignedPacks(): Promise<{ packs: InstalledSignedPackSummary[] }>;
      verifySignedPack(rawJson: string): Promise<SignedPackPreviewResult>;
      installSignedPack(req: {
        rawJson: string;
        approvalToken: string;
        approvedPermissions: TermiPackPermission[];
      }): Promise<
        | { ok: true; installed: InstalledSignedPackSummary; packs: InstalledSignedPackSummary[] }
        | { ok: false; code: SignedPackErrorCode; error: string; packs: InstalledSignedPackSummary[] }
      >;
      uninstallSignedPack(packId: string): Promise<{ ok: boolean; packs: InstalledSignedPackSummary[] }>;
      runSignedPackWasm(req: {
        packId: string;
        moduleId: string;
        inputText?: string;
        args?: number[];
        terminalOutput?: string;
        workspaceName?: string;
      }): Promise<WasmExecutionResult>;
      listWasmSecurityEvents(limit?: number): Promise<{ events: WasmSecurityAuditEvent[] }>;
    };
  };
  mcpGateway: {
    getState(): Promise<McpGatewayStateSnapshot>;
    setEnabled(req: {
      enabled: boolean;
      port?: number;
      persistTokenWithSafeStorage?: boolean;
      approvalTimeoutMs?: number;
    }): Promise<McpGatewayStateSnapshot>;
    rotateToken(req?: {
      agentId?: string;
    }): Promise<{ ok: boolean; token?: string; state: McpGatewayStateSnapshot }>;
    upsertAgent(req: {
      id?: string;
      name: string;
      role: McpAgentRole;
    }): Promise<{ agent: McpAgentView; state: McpGatewayStateSnapshot }>;
    deleteAgent(
      agentId: string
    ): Promise<{ ok: boolean; error?: string; state: McpGatewayStateSnapshot }>;
    resolveApproval(req: {
      approvalId: string;
      decision: 'approve' | 'reject';
      approvalToken?: string;
      expectedCommand?: string;
      expectedSessionId?: string;
    }): Promise<{
      ok: boolean;
      decision?: 'approved' | 'rejected';
      approvalHash?: string;
      error?: string;
      state: McpGatewayStateSnapshot;
    }>;
    getAudit(): Promise<{ records: McpAuditRecord[] }>;
    clearAudit(): Promise<{ ok: boolean; records: McpAuditRecord[] }>;
    onStateChanged(cb: (state: McpGatewayStateSnapshot) => void): () => void;
  };
  connections: {
    getState(): Promise<ConnectionVaultState>;
    upsertGroup(req: {
      id?: string;
      name: string;
      parentId?: string | null;
      description?: string;
      defaults?: ConnectionGroupDefaults;
      proxyPassword?: string;
      clearProxyPassword?: boolean;
    }): Promise<
      ({ ok: true; data: ConnectionGroup } | { ok: false; code: VaultErrorCode; error: string }) & {
        state: ConnectionVaultState;
      }
    >;
    deleteGroup(req: {
      groupId: string;
      mode?: 'reparent-to-parent' | 'cascade';
    }): Promise<
      (
        | { ok: true; data: { deletedGroupIds: string[]; affectedHosts: number } }
        | { ok: false; code: VaultErrorCode; error: string }
      ) & { state: ConnectionVaultState }
    >;
    upsertIdentity(req: {
      id?: string;
      name: string;
      username?: string;
      authType: KeychainAuthType;
      privateKeyPath?: string;
      certificatePath?: string;
      fido2Algorithm?: Fido2Algorithm;
      fido2Resident?: boolean;
      fido2VerifyRequired?: boolean;
      secretStorageMode?: SecretStorageMode;
      secretProvider?: ZeroSecretProviderId;
      secretReference?: string;
      keepassDbPath?: string;
      notes?: string;
      password?: string;
      passphrase?: string;
      privateKeyContent?: string;
      clearSecrets?: boolean;
    }): Promise<
      ({ ok: true; data: KeychainIdentity } | { ok: false; code: VaultErrorCode; error: string }) & {
        state: ConnectionVaultState;
      }
    >;
    deleteIdentity(identityId: string): Promise<
      (
        | { ok: true; data: { affectedHosts: number } }
        | { ok: false; code: VaultErrorCode; error: string }
      ) & { state: ConnectionVaultState }
    >;
    upsertHost(req: {
      id?: string;
      name: string;
      hostName: string;
      port?: number;
      groupId?: string | null;
      identityId?: string | null;
      protocol?: ConnectionProtocol;
      user?: string;
      privateKeyPath?: string;
      certificatePath?: string;
      proxyJump?: string;
      jumpHostIds?: string[];
      forwardAgent?: boolean;
      proxy?: SshProxyConfig | null;
      proxyPassword?: string;
      clearProxyPassword?: boolean;
      startupSnippet?: string;
      env?: Record<string, string>;
      themeId?: string;
      tag?: SshEnvTag;
      tmuxAttach?: boolean;
      knownHostsFile?: string;
      sessionLoggingEnabled?: boolean;
    }): Promise<
      ({ ok: true; data: ConnectionHost } | { ok: false; code: VaultErrorCode; error: string }) & {
        state: ConnectionVaultState;
      }
    >;
    deleteHost(hostId: string): Promise<
      ({ ok: true; data: undefined } | { ok: false; code: VaultErrorCode; error: string }) & {
        state: ConnectionVaultState;
      }
    >;
    bulkAction(req: {
      hostIds: string[];
      action: 'move-group' | 'assign-identity' | 'delete';
      targetGroupId?: string | null;
      targetIdentityId?: string | null;
    }): Promise<
      (
        | { ok: true; data: { affectedCount: number } }
        | { ok: false; code: VaultErrorCode; error: string }
      ) & { state: ConnectionVaultState }
    >;
    resolveHost(
      hostId: string
    ): Promise<{ ok: true; data: EffectiveHostConfig } | { ok: false; code: VaultErrorCode; error: string }>;
    pickImportFile(
      format: 'ssh-config' | 'known-hosts' | 'putty-reg' | 'mobaxterm' | 'csv'
    ): Promise<{ canceled: boolean; filePath: string | null }>;
    previewImport(req: {
      format: ImportFormatKind;
      content?: string;
      filePath?: string;
    }): Promise<{ ok: true; data: HostImportPreview } | { ok: false; code: VaultErrorCode; error: string }>;
    applyImport(req: {
      format: ImportFormatKind;
      content?: string;
      filePath?: string;
      overwriteDuplicates?: boolean;
      defaultGroupId?: string | null;
    }): Promise<
      (
        | {
            ok: true;
            data: {
              importedCount: number;
              updatedCount: number;
              createdGroups: number;
              preview: HostImportPreview;
            };
          }
        | { ok: false; code: VaultErrorCode; error: string }
      ) & { state: ConnectionVaultState }
    >;
    probeFido2(): Promise<WindowsFido2Capability>;
    inspectCert(certPath: string): Promise<SshCertificateInfo>;
    fido2KeygenPreview(req: {
      algorithm: Fido2Algorithm;
      outputPath: string;
      comment?: string;
      resident?: boolean;
      verifyRequired?: boolean;
    }): Promise<{ ok: true; challenge: ApprovalChallenge; args: string[] } | { ok: false; error: string }>;
    fido2KeygenExecute(req: {
      algorithm: Fido2Algorithm;
      outputPath: string;
      comment?: string;
      resident?: boolean;
      verifyRequired?: boolean;
      approvalToken: string;
    }): Promise<{ ok: true; outputPath: string; message: string } | { ok: false; error: string }>;
    prepareSshLaunch(hostId: string): Promise<{ ok: true; data: PreparedSshLaunch } | { ok: false; error: string }>;
    releaseSshRuntime(runtimeId: string): Promise<{ ok: boolean }>;
  };
  portForwards: {
    getState(): Promise<PortForwardStateSnapshot>;
    upsertRule(req: {
      id?: string;
      name: string;
      hostId: string;
      mode: PortForwardMode;
      bindAddress?: string;
      localPort: number;
      remoteHost?: string;
      remotePort?: number;
      autoReconnect?: boolean;
      maxReconnectAttempts?: number;
      linkedSessionId?: string | null;
    }): Promise<({ ok: true; data: PortForwardRule } | { ok: false; error: string }) & { state: PortForwardStateSnapshot }>;
    deleteRule(ruleId: string): Promise<{ ok: boolean; error?: string; state: PortForwardStateSnapshot }>;
    start(req: { ruleId: string; linkedSessionId?: string }): Promise<{ ok: boolean; state: PortForwardRuntimeState; snapshot: PortForwardStateSnapshot }>;
    stop(ruleId: string): Promise<{ ok: boolean; state: PortForwardStateSnapshot }>;
    onStateChanged(cb: (snapshot: PortForwardStateSnapshot) => void): () => void;
  };
  dualSftp: {
    getState(): Promise<DualSftpStateSnapshot>;
    listLocal(dirPath?: string): Promise<{ ok: boolean; path: string; entries: SftpEntryItem[]; error?: string }>;
    listRemote(hostId: string, remotePath?: string): Promise<{ ok: boolean; path: string; entries: SftpEntryItem[]; error?: string }>;
    mkdir(req: { side: 'local' | 'remote'; hostId?: string; parentPath: string; name: string }): Promise<{ ok: boolean; error?: string }>;
    rename(req: { side: 'local' | 'remote'; hostId?: string; oldPath: string; newName: string }): Promise<{ ok: boolean; error?: string }>;
    deleteEntry(req: { side: 'local' | 'remote'; hostId?: string; targetPath: string; isDir?: boolean }): Promise<{ ok: boolean; error?: string }>;
    enqueueTransfer(req: {
      kind: SftpTransferKind;
      sourceHostId?: string;
      destHostId?: string;
      sourcePath: string;
      destDir: string;
      fileName?: string;
    }): Promise<{ ok: boolean; item?: SftpTransferItem; error?: string; state: DualSftpStateSnapshot }>;
    transferAction(req: {
      action: 'pause' | 'resume' | 'retry' | 'cancel' | 'clear-finished';
      transferId?: string;
    }): Promise<{ ok: boolean; error?: string; state: DualSftpStateSnapshot }>;
    editOpen(req: {
      hostId: string;
      remotePath: string;
      editor: SftpEditorPreset;
      launchEditor?: boolean;
    }): Promise<{ ok: boolean; session?: RemoteEditSessionView; error?: string; state: DualSftpStateSnapshot }>;
    editUpload(req: {
      editId: string;
      resolution: 'check' | 'overwrite' | 'save-as';
      saveAsPath?: string;
      sudoPassword?: string;
    }): Promise<{
      ok: boolean;
      conflict?: boolean;
      conflictReasons?: RemoteConflictReason[];
      needsSudo?: boolean;
      session?: RemoteEditSessionView;
      error?: string;
      state: DualSftpStateSnapshot;
    }>;
    editReload(editId: string): Promise<{ ok: boolean; error?: string; session?: RemoteEditSessionView; state: DualSftpStateSnapshot }>;
    editClose(editId: string): Promise<{ ok: boolean; state: DualSftpStateSnapshot }>;
    onStateChanged(cb: (snapshot: DualSftpStateSnapshot) => void): () => void;
  };
  sessionLogs: {
    getState(): Promise<SessionLogStateSnapshot>;
    updateConfig(
      patch: Partial<SessionLogRetentionConfig>
    ): Promise<
      (
        | { ok: true; data: SessionLogRetentionConfig }
        | { ok: false; code: string; error: string }
      ) & { state: SessionLogStateSnapshot }
    >;
    setSessionLogging(req: {
      sessionId: string;
      enabled: boolean;
      hostId?: string;
      hostName?: string;
    }): Promise<
      (
        | { ok: true; data: SessionLogMetadata | null }
        | { ok: false; code: string; error: string }
      ) & { state: SessionLogStateSnapshot }
    >;
    read(req: {
      logId: string;
      offsetLine?: number;
      limitLines?: number;
    }): Promise<
      | {
          ok: true;
          data: {
            metadata: SessionLogMetadata;
            lines: Array<{ lineNumber: number; text: string }>;
            totalLines: number;
            bookmarks: SessionLogBookmark[];
          };
        }
      | { ok: false; code: string; error: string }
    >;
    search(req: {
      query: string;
      hostId?: string;
      maxMatches?: number;
    }): Promise<{ matches: SessionLogSearchMatch[]; skippedEncryptedCount: number }>;
    addBookmark(req: {
      logId: string;
      lineNumber: number;
      label: string;
    }): Promise<
      ({ ok: true; data: SessionLogBookmark } | { ok: false; code: string; error: string }) & {
        state: SessionLogStateSnapshot;
      }
    >;
    removeBookmark(bookmarkId: string): Promise<{ ok: boolean; state: SessionLogStateSnapshot }>;
    clear(hostId?: string): Promise<{ deletedLogCount: number; freedBytes: number; state: SessionLogStateSnapshot }>;
    enforceRetention(): Promise<{ deletedLogCount: number; freedBytes: number; state: SessionLogStateSnapshot }>;
  };
  zeroSecret: {
    getStatus(): Promise<{ globalMode: boolean; providers: ZeroSecretProviderStatus[] }>;
    setGlobalMode(enabled: boolean): Promise<{ ok: boolean; globalMode: boolean; state: ConnectionVaultState }>;
    probeProviders(): Promise<ZeroSecretProviderStatus[]>;
    testReference(req: {
      reference: string;
      keepassDbPath?: string;
      keepassMasterPassword?: string;
      keepassKeyFilePath?: string;
      bwSessionKey?: string;
    }): Promise<ZeroSecretResolveSummary>;
  };
  gitSync: {
    getStatus(): Promise<GitSyncStatusSnapshot>;
    updateConfig(patch: {
      enabled?: boolean;
      remoteUrl?: string;
      branch?: string;
      syncSettings?: boolean;
    }): Promise<{ ok: boolean; error?: string; state: GitSyncStatusSnapshot }>;
    checkRemote(remoteUrl?: string): Promise<GitSyncRemoteCheckResult>;
    sync(req: {
      passphrase: string;
      confirmFirstPush?: boolean;
      confirmPublicRepo?: boolean;
    }): Promise<GitSyncRunResult & { vaultState: ConnectionVaultState; pfState: PortForwardStateSnapshot }>;
    resolveConflict(req: {
      entityPath: string;
      resolution: GitSyncConflictResolution;
      passphrase: string;
    }): Promise<GitSyncRunResult & { vaultState: ConnectionVaultState; pfState: PortForwardStateSnapshot }>;
    listHistory(limit?: number): Promise<GitSyncCommitEntry[]>;
    restoreCommit(req: {
      commitHash: string;
      passphrase: string;
    }): Promise<GitSyncRunResult & { vaultState: ConnectionVaultState; pfState: PortForwardStateSnapshot }>;
  };
  infra: {
    discover(): Promise<InfraDiscoverySnapshot>;
    bulkContainerAction(req: {
      provider: 'docker' | 'podman';
      action: 'start' | 'stop';
      containerIds: string[];
    }): Promise<{ ok: boolean; results: Array<{ containerId: string; ok: boolean; error?: string }> }>;
    openInVsCode(
      node: InfraNodeItem,
      remotePath?: string
    ): Promise<{ ok: true; uri: string } | { ok: false; code: 'INVALID_NODE' | 'CODE_NOT_FOUND'; error: string }>;
  };
  rawShellFiles: {
    listDir(
      target: RawShellTarget,
      dirPath?: string
    ): Promise<{ ok: true; path: string; entries: SftpEntryItem[] } | { ok: false; error: string }>;
    mkdir(
      target: RawShellTarget,
      parentPath: string,
      name: string
    ): Promise<{ ok: true; path: string } | { ok: false; error: string }>;
    rename(
      target: RawShellTarget,
      oldPath: string,
      newName: string
    ): Promise<{ ok: true; path: string } | { ok: false; error: string }>;
    deleteEntry(
      target: RawShellTarget,
      targetPath: string,
      isDir?: boolean
    ): Promise<{ ok: true } | { ok: false; error: string }>;
    upload(req: {
      target: RawShellTarget;
      localPath: string;
      remotePath: string;
      sudoPassword?: string;
    }): Promise<{ ok: true; remotePath: string } | { ok: false; needsSudo?: boolean; error: string }>;
    download(req: {
      target: RawShellTarget;
      remotePath: string;
      localPath: string;
    }): Promise<{ ok: true; bytes: number } | { ok: false; error: string }>;
    pickUploadFile(): Promise<{ canceled: boolean; filePath: string | null }>;
    pickDownloadDest(defaultName?: string): Promise<{ canceled: boolean; filePath: string | null }>;
  };
  pathScripts: {
    getConfig(): Promise<EphemeralPathScriptsConfig>;
    updateConfig(patch: {
      enabled?: boolean;
      position?: 'prepend' | 'append';
    }): Promise<EphemeralPathScriptsConfig>;
    upsertScript(req: {
      id?: string;
      name: string;
      content: string;
      enabled?: boolean;
      description?: string;
    }): Promise<{ ok: true; script: EphemeralPathScriptItem; config: EphemeralPathScriptsConfig } | { ok: false; error: string }>;
    deleteScript(scriptId: string): Promise<EphemeralPathScriptsConfig>;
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
    readClipboard: (opts) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.APP_CLIPBOARD_READ,
        opts && typeof opts === 'object' ? { source: opts.source } : undefined
      ),
    writeClipboard: (text, opts) =>
      ipcRenderer.invoke(IPC_CHANNELS.APP_CLIPBOARD_WRITE, {
        text,
        ...(opts?.requireFocused !== undefined ? { requireFocused: opts.requireFocused } : {}),
        ...(opts?.source !== undefined ? { source: opts.source } : {}),
      }),
    getDroppedFilePath: (file) => {
      try {
        return webUtils.getPathForFile(file) || '';
      } catch {
        return '';
      }
    },
    openLocalPath: (req) => ipcRenderer.invoke(IPC_CHANNELS.APP_OPEN_LOCAL_PATH, req),
    exportBuffer: (req) => ipcRenderer.invoke(IPC_CHANNELS.APP_EXPORT_BUFFER, req),
    launchElevated: (req) => ipcRenderer.invoke(IPC_CHANNELS.APP_LAUNCH_ELEVATED, req ?? {}),
    pickBackgroundImage: () => ipcRenderer.invoke(IPC_CHANNELS.APP_PICK_BACKGROUND_IMAGE),
    getBackgroundImageData: (imagePath) =>
      ipcRenderer.invoke(IPC_CHANNELS.APP_GET_BACKGROUND_IMAGE_DATA, { imagePath }),
    getPowerState: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_POWER_STATE),
    pickAmbientMedia: () => ipcRenderer.invoke(IPC_CHANNELS.APP_PICK_AMBIENT_MEDIA),
    getAmbientMediaData: (mediaPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.APP_GET_AMBIENT_MEDIA_DATA, { mediaPath }),
    onPowerStateChanged: (cb) => subscribe(IPC_CHANNELS.EVT_POWER_STATE, cb),
    notify: (req) => ipcRenderer.invoke(IPC_CHANNELS.APP_NOTIFY, req),
    resolveQuitPolicy: (choice) => ipcRenderer.invoke(IPC_CHANNELS.APP_RESOLVE_QUIT_POLICY, choice),
    quitCompletely: () => ipcRenderer.invoke(IPC_CHANNELS.APP_QUIT_COMPLETELY),
    onQuitPrompt: (cb) => subscribe(IPC_CHANNELS.EVT_QUIT_PROMPT, cb),
    onSystemResume: (cb) => subscribe(IPC_CHANNELS.EVT_SYSTEM_RESUME, cb),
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
    reattach: (sessionId, opts) =>
      ipcRenderer.invoke(IPC_CHANNELS.PTY_REATTACH, {
        sessionId,
        ...(opts?.fromSeq !== undefined ? { fromSeq: opts.fromSeq } : {}),
        ...(opts?.maxLines !== undefined ? { maxLines: opts.maxLines } : {}),
      }),
    getHostStatus: () => ipcRenderer.invoke(IPC_CHANNELS.PTY_HOST_GET_STATUS),
    onHostState: (cb) => subscribe(IPC_CHANNELS.EVT_PTY_HOST_STATE, cb),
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
    exportThemePack: (themeId) => ipcRenderer.invoke(IPC_CHANNELS.THEMES_EXPORT_PACK, { themeId }),
    importThemePack: (rawJson) => ipcRenderer.invoke(IPC_CHANNELS.THEMES_IMPORT_PACK, { rawJson }),
  },
  workspace: {
    getLayout: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GET_LAYOUT),
    saveLayout: (layout) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_SAVE_LAYOUT, layout),
    listPresets: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_LIST_PRESETS),
    savePreset: (preset) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_SAVE_PRESET, preset),
    deletePreset: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_DELETE_PRESET, { id }),
  },
  security: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.SECURITY_GET_STATUS),
  },
  updater: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_GET_STATE),
    check: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_CHECK),
    download: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_DOWNLOAD),
    install: (opts) => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_INSTALL, opts ?? {}),
    onStateChanged: (cb) => subscribe(IPC_CHANNELS.EVT_UPDATER_STATE, cb),
  },
  diagnostics: {
    getMetrics: () => ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS_GET_METRICS),
  },
  intellisense: {
    query: (req) => ipcRenderer.invoke(IPC_CHANNELS.INTELLISENSE_QUERY, req),
    clearHistory: () => ipcRenderer.invoke(IPC_CHANNELS.INTELLISENSE_CLEAR_HISTORY),
    queryHistory: (filter) => ipcRenderer.invoke(IPC_CHANNELS.INTELLISENSE_QUERY_HISTORY, filter ?? {}),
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
      listSnippets: () => ipcRenderer.invoke('termi:eco:commands:snippets'),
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
      sshSavePreview: (req) => ipcRenderer.invoke('termi:eco:identity:sshSavePreview', req),
      sshSaveApply: (req) => ipcRenderer.invoke('termi:eco:identity:sshSaveApply', req),
      sftpList: (req) => ipcRenderer.invoke('termi:eco:sftp:list', req),
      sftpPreview: (req) => ipcRenderer.invoke('termi:eco:sftp:preview', req),
      sftpUpload: (req) => ipcRenderer.invoke('termi:eco:sftp:upload', req),
      sftpDownload: (req) => ipcRenderer.invoke('termi:eco:sftp:download', req),
      gpgOverview: () => ipcRenderer.invoke('termi:eco:identity:gpgOverview'),
      gpgExportPublic: (fingerprint) => ipcRenderer.invoke('termi:eco:identity:gpgExportPublic', { fingerprint }),
      gitInspect: (cwd) => ipcRenderer.invoke('termi:eco:identity:gitInspect', { cwd }),
      gitDiff: (cwd, filePath) => ipcRenderer.invoke('termi:eco:identity:gitDiff', { cwd, filePath }),
      gitPreviewSigning: (req) => ipcRenderer.invoke('termi:eco:identity:gitPreviewSigning', req),
      gitApplySigning: (req) => ipcRenderer.invoke('termi:eco:identity:gitApplySigning', req),
    },
    ai: {
      overview: (cwd, forceRefresh) => ipcRenderer.invoke('termi:eco:ai:overview', { cwd, forceRefresh }),
      addPrompt: (title, prompt, category) => ipcRenderer.invoke('termi:eco:ai:addPrompt', { title, prompt, category }),
      removePrompt: (id) => ipcRenderer.invoke('termi:eco:ai:removePrompt', { id }),
      draftWorkflow: (goal, cwd) => ipcRenderer.invoke('termi:eco:ai:draftWorkflow', { goal, cwd }),
      mcpPreviewRegister: (req) => ipcRenderer.invoke('termi:eco:ai:mcpPreviewRegister', req),
      mcpListTemplates: () => ipcRenderer.invoke('termi:eco:ai:mcpTemplates'),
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
    extensions: {
      listPacks: () => ipcRenderer.invoke('termi:eco:packs:list'),
      previewPack: (rawJson) => ipcRenderer.invoke('termi:eco:packs:preview', { rawJson }),
      installPack: (rawJson) => ipcRenderer.invoke('termi:eco:packs:install', { rawJson }),
      uninstallPack: (id) => ipcRenderer.invoke('termi:eco:packs:uninstall', { id }),
      exportPack: (id) => ipcRenderer.invoke('termi:eco:packs:export', { id }),
      listWasmPlugins: () => ipcRenderer.invoke('termi:eco:wasm:list'),
      approveWasmPlugin: (pluginId) => ipcRenderer.invoke('termi:eco:wasm:approve', { pluginId }),
      revokeWasmPlugin: (pluginId) => ipcRenderer.invoke('termi:eco:wasm:revoke', { pluginId }),
      runBuiltinWasmPlugin: (req) => ipcRenderer.invoke('termi:eco:wasm:runBuiltin', req),
      listTrustedPublishers: () => ipcRenderer.invoke('termi:eco:signedPacks:listPublishers'),
      addTrustedPublisher: (req) => ipcRenderer.invoke('termi:eco:signedPacks:addPublisher', req),
      removeTrustedPublisher: (fingerprint) =>
        ipcRenderer.invoke('termi:eco:signedPacks:removePublisher', { fingerprint }),
      listSignedPacks: () => ipcRenderer.invoke('termi:eco:signedPacks:list'),
      verifySignedPack: (rawJson) => ipcRenderer.invoke('termi:eco:signedPacks:verify', { rawJson }),
      installSignedPack: (req) => ipcRenderer.invoke('termi:eco:signedPacks:install', req),
      uninstallSignedPack: (packId) =>
        ipcRenderer.invoke('termi:eco:signedPacks:uninstall', { packId }),
      runSignedPackWasm: (req) => ipcRenderer.invoke('termi:eco:signedPacks:runWasm', req),
      listWasmSecurityEvents: (limit) =>
        ipcRenderer.invoke('termi:eco:signedPacks:securityEvents', limit ? { limit } : {}),
    },
  },
  mcpGateway: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.MCP_GATEWAY_GET_STATE),
    setEnabled: (req) => ipcRenderer.invoke(IPC_CHANNELS.MCP_GATEWAY_SET_ENABLED, req),
    rotateToken: (req) => ipcRenderer.invoke(IPC_CHANNELS.MCP_GATEWAY_ROTATE_TOKEN, req ?? {}),
    upsertAgent: (req) => ipcRenderer.invoke(IPC_CHANNELS.MCP_GATEWAY_UPSERT_AGENT, req),
    deleteAgent: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.MCP_GATEWAY_DELETE_AGENT, { agentId }),
    resolveApproval: (req) => ipcRenderer.invoke(IPC_CHANNELS.MCP_GATEWAY_RESOLVE_APPROVAL, req),
    getAudit: () => ipcRenderer.invoke(IPC_CHANNELS.MCP_GATEWAY_GET_AUDIT),
    clearAudit: () => ipcRenderer.invoke(IPC_CHANNELS.MCP_GATEWAY_CLEAR_AUDIT),
    onStateChanged: (cb) => subscribe(IPC_CHANNELS.EVT_MCP_GATEWAY_STATE, cb),
  },
  connections: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.CONN_GET_STATE),
    upsertGroup: (req) => ipcRenderer.invoke(IPC_CHANNELS.CONN_UPSERT_GROUP, req),
    deleteGroup: (req) => ipcRenderer.invoke(IPC_CHANNELS.CONN_DELETE_GROUP, req),
    upsertIdentity: (req) => ipcRenderer.invoke(IPC_CHANNELS.CONN_UPSERT_IDENTITY, req),
    deleteIdentity: (identityId) => ipcRenderer.invoke(IPC_CHANNELS.CONN_DELETE_IDENTITY, { identityId }),
    upsertHost: (req) => ipcRenderer.invoke(IPC_CHANNELS.CONN_UPSERT_HOST, req),
    deleteHost: (hostId) => ipcRenderer.invoke(IPC_CHANNELS.CONN_DELETE_HOST, { hostId }),
    bulkAction: (req) => ipcRenderer.invoke(IPC_CHANNELS.CONN_BULK_ACTION, req),
    resolveHost: (hostId) => ipcRenderer.invoke(IPC_CHANNELS.CONN_RESOLVE_HOST, { hostId }),
    pickImportFile: (format) => ipcRenderer.invoke(IPC_CHANNELS.CONN_IMPORT_PICK_FILE, { format }),
    previewImport: (req) => ipcRenderer.invoke(IPC_CHANNELS.CONN_IMPORT_PREVIEW, req),
    applyImport: (req) => ipcRenderer.invoke(IPC_CHANNELS.CONN_IMPORT_APPLY, req),
    probeFido2: () => ipcRenderer.invoke(IPC_CHANNELS.CONN_PROBE_FIDO2),
    inspectCert: (certPath) => ipcRenderer.invoke(IPC_CHANNELS.CONN_INSPECT_CERT, { certPath }),
    fido2KeygenPreview: (req) => ipcRenderer.invoke(IPC_CHANNELS.CONN_FIDO2_KEYGEN_PREVIEW, req),
    fido2KeygenExecute: (req) => ipcRenderer.invoke(IPC_CHANNELS.CONN_FIDO2_KEYGEN_EXECUTE, req),
    prepareSshLaunch: (hostId) => ipcRenderer.invoke(IPC_CHANNELS.CONN_PREPARE_SSH_LAUNCH, { hostId }),
    releaseSshRuntime: (runtimeId) => ipcRenderer.invoke(IPC_CHANNELS.CONN_RELEASE_SSH_RUNTIME, { runtimeId }),
  },
  portForwards: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.PF_GET_STATE),
    upsertRule: (req) => ipcRenderer.invoke(IPC_CHANNELS.PF_UPSERT_RULE, req),
    deleteRule: (ruleId) => ipcRenderer.invoke(IPC_CHANNELS.PF_DELETE_RULE, { ruleId }),
    start: (req) => ipcRenderer.invoke(IPC_CHANNELS.PF_START, req),
    stop: (ruleId) => ipcRenderer.invoke(IPC_CHANNELS.PF_STOP, { ruleId }),
    onStateChanged: (cb) => subscribe(IPC_CHANNELS.EVT_PF_STATE, cb),
  },
  dualSftp: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_GET_STATE),
    listLocal: (dirPath) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_LIST_LOCAL, { dirPath }),
    listRemote: (hostId, remotePath = '.') => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_LIST_REMOTE, { hostId, remotePath }),
    mkdir: (req) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_MKDIR, req),
    rename: (req) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_RENAME, req),
    deleteEntry: (req) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_DELETE, req),
    enqueueTransfer: (req) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_ENQUEUE_TRANSFER, req),
    transferAction: (req) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_TRANSFER_ACTION, req),
    editOpen: (req) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_EDIT_OPEN, req),
    editUpload: (req) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_EDIT_UPLOAD, req),
    editReload: (editId) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_EDIT_RELOAD, { editId }),
    editClose: (editId) => ipcRenderer.invoke(IPC_CHANNELS.SFTP_DUAL_EDIT_CLOSE, { editId }),
    onStateChanged: (cb) => subscribe(IPC_CHANNELS.EVT_SFTP_DUAL_STATE, cb),
  },
  sessionLogs: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.LOG_GET_STATE),
    updateConfig: (patch) => ipcRenderer.invoke(IPC_CHANNELS.LOG_UPDATE_CONFIG, patch),
    setSessionLogging: (req) => ipcRenderer.invoke(IPC_CHANNELS.LOG_SET_SESSION_LOGGING, req),
    read: (req) => ipcRenderer.invoke(IPC_CHANNELS.LOG_READ, req),
    search: (req) => ipcRenderer.invoke(IPC_CHANNELS.LOG_SEARCH, req),
    addBookmark: (req) => ipcRenderer.invoke(IPC_CHANNELS.LOG_ADD_BOOKMARK, req),
    removeBookmark: (bookmarkId) => ipcRenderer.invoke(IPC_CHANNELS.LOG_REMOVE_BOOKMARK, { bookmarkId }),
    clear: (hostId) => ipcRenderer.invoke(IPC_CHANNELS.LOG_CLEAR, { hostId }),
    enforceRetention: () => ipcRenderer.invoke(IPC_CHANNELS.LOG_ENFORCE_RETENTION),
  },
  zeroSecret: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.ZERO_SECRET_GET_STATUS),
    setGlobalMode: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.ZERO_SECRET_SET_GLOBAL_MODE, { enabled }),
    probeProviders: () => ipcRenderer.invoke(IPC_CHANNELS.ZERO_SECRET_PROBE_PROVIDERS),
    testReference: (req) => ipcRenderer.invoke(IPC_CHANNELS.ZERO_SECRET_TEST_REFERENCE, req),
  },
  gitSync: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_GET_STATUS),
    updateConfig: (patch) => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_UPDATE_CONFIG, patch),
    checkRemote: (remoteUrl) => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_CHECK_REMOTE, { remoteUrl }),
    sync: (req) => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_RUN, req),
    resolveConflict: (req) => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_RESOLVE_CONFLICT, req),
    listHistory: (limit) => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_LIST_HISTORY, { limit }),
    restoreCommit: (req) => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_RESTORE_COMMIT, req),
  },
  infra: {
    discover: () => ipcRenderer.invoke(IPC_CHANNELS.INFRA_DISCOVER),
    bulkContainerAction: (req) => ipcRenderer.invoke(IPC_CHANNELS.INFRA_CONTAINER_BULK_ACTION, req),
    openInVsCode: (node, remotePath) => ipcRenderer.invoke(IPC_CHANNELS.INFRA_OPEN_VSCODE, { node, remotePath }),
  },
  rawShellFiles: {
    listDir: (target, dirPath = '/') => ipcRenderer.invoke(IPC_CHANNELS.RAW_SHELL_LIST_DIR, { target, dirPath }),
    mkdir: (target, parentPath, name) => ipcRenderer.invoke(IPC_CHANNELS.RAW_SHELL_MKDIR, { target, parentPath, name }),
    rename: (target, oldPath, newName) => ipcRenderer.invoke(IPC_CHANNELS.RAW_SHELL_RENAME, { target, oldPath, newName }),
    deleteEntry: (target, targetPath, isDir) => ipcRenderer.invoke(IPC_CHANNELS.RAW_SHELL_DELETE, { target, targetPath, isDir }),
    upload: (req) => ipcRenderer.invoke(IPC_CHANNELS.RAW_SHELL_UPLOAD, req),
    download: (req) => ipcRenderer.invoke(IPC_CHANNELS.RAW_SHELL_DOWNLOAD, req),
    pickUploadFile: () => ipcRenderer.invoke(IPC_CHANNELS.RAW_SHELL_PICK_UPLOAD_FILE),
    pickDownloadDest: (defaultName) => ipcRenderer.invoke(IPC_CHANNELS.RAW_SHELL_PICK_DOWNLOAD_DEST, defaultName),
  },
  pathScripts: {
    getConfig: () => ipcRenderer.invoke(IPC_CHANNELS.PATH_SCRIPTS_GET_CONFIG),
    updateConfig: (patch) => ipcRenderer.invoke(IPC_CHANNELS.PATH_SCRIPTS_UPDATE_CONFIG, patch),
    upsertScript: (req) => ipcRenderer.invoke(IPC_CHANNELS.PATH_SCRIPTS_UPSERT, req),
    deleteScript: (scriptId) => ipcRenderer.invoke(IPC_CHANNELS.PATH_SCRIPTS_DELETE, { scriptId }),
  },
};

contextBridge.exposeInMainWorld('termi', api);
