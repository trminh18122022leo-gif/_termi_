import type {
  McpAuditRecord,
  McpGatewayStateSnapshot,
} from '@termi/ecosystem';
import { create } from 'zustand';
import {
  AgentNotificationDebouncer,
  buildAgentNotificationPayload,
  BUILTIN_THEMES,
  buildSshConnectArgs,
  classifyAgentOutputHeuristic,
  classifyAgentTerminalState,
  classifyCommandActivity,
  DEFAULT_USER_SETTINGS,
  detectAgentFromCommand,
  evaluateEffectsHibernation,
  GRAPHITE_GLASS_THEME,
  ResilientSessionStateMachine,
  resolveScheduledAppearance,
  type AgentCockpitStatus,
  type AgentNotificationPayload,
  type AgentStatusSnapshot,
  type CommandActivityKind,
  type CommandBlockMark,
  type CommandBlockRecord,
  type PaneNode,
  type McpAgentRole,
  type PartialUserSettings,
  type PersistedPaneNode,
  type PersistedWorkspaceLayout,
  type PowerHibernationInput,
  type PowerHibernationState,
  type ProjectWorkspacePreset,
  type RendererEngine,
  type ShellProfile,
  type SplitDirection,
  type SshEnvTag,
  type SshSessionContext,
  type TermiCliAction,
  type TerminalSessionInfo,
  type TermiTheme,
  type TrackedAgentSession,
  type TransferredTabPayload,
  type UserSettings,
  type WorkspaceTab,
} from '@termi/shared';
import type {
  AppInfoResponse,
  SecurityStatusResponse,
  WindowSummaryItem,
} from '../../preload/index.js';
import { UI_MESSAGES } from '../i18n/messages.js';
import {
  collectLeafPanes,
  createLeafPane,
  findLeafById,
  findLeafBySessionId,
  getAdjacentLeafId,
  nextClientId,
  removePaneNode,
  resizePaneInDirection,
  serializePaneNode,
  setPaneReadOnly,
  splitPaneNode,
  swapPaneWithNeighbor,
  updateSplitRatio,
} from '../terminal/paneTree.js';
import {
  extractMarkedText,
  moveMarkCursor,
  type MarkModeState,
  type MarkMoveKind,
} from '../terminal/markMode.js';
import { terminalManager, type SearchMatchStats } from '../terminal/TerminalInstanceManager.js';
import { commandBufferTracker } from '../intellisense/CommandBufferTracker.js';
import { useIntelliSenseStore } from '../intellisense/useIntelliSenseStore.js';

export const TAB_COLOR_PRESETS = [
  '#AEC3F0',
  '#92D5AC',
  '#E4BD83',
  '#F28B9A',
  '#C4A7E7',
  '#7DCFFF',
  '#FF9E64',
] as const;

export interface SessionExecutionActivity {
  phase: 'running' | 'completed';
  kind: CommandActivityKind;
  commandPreview: string;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  exitCode?: number | null;
  hadProgress?: boolean;
}

const activityClearTimers = new Map<string, ReturnType<typeof setTimeout>>();
const agentNotifyDebouncer = new AgentNotificationDebouncer(4000);
const heuristicCheckTimers = new Map<string, ReturnType<typeof setTimeout>>();
const heuristicTailDecoder = new TextDecoder('utf-8', { fatal: false });
const recentRawChunkTail = new Map<string, string>();

function mapCockpitToLegacyState(status: AgentCockpitStatus): TrackedAgentSession['state'] {
  switch (status) {
    case 'waiting_input':
      return 'waiting-approval';
    case 'done':
      return 'completed';
    case 'error':
      return 'error';
    case 'running':
      return 'running';
    case 'idle':
    default:
      return 'idle';
  }
}

const MAX_HEURISTIC_INPUT_SLICE_BYTES = 2048;

function appendRecentRawTail(sessionId: string, data: Uint8Array | string): string {
  // During 5 MB bursts, decode only the trailing 2 KB slice to avoid multi-MB UTF-16 churn
  let txt: string;
  if (typeof data === 'string') {
    txt =
      data.length > MAX_HEURISTIC_INPUT_SLICE_BYTES
        ? data.slice(-MAX_HEURISTIC_INPUT_SLICE_BYTES)
        : data;
  } else {
    const slice =
      data.byteLength > MAX_HEURISTIC_INPUT_SLICE_BYTES
        ? data.subarray(data.byteLength - MAX_HEURISTIC_INPUT_SLICE_BYTES)
        : data;
    txt = heuristicTailDecoder.decode(slice, { stream: data.byteLength <= MAX_HEURISTIC_INPUT_SLICE_BYTES });
  }
  const prev = recentRawChunkTail.get(sessionId) ?? '';
  const next = (prev + txt).slice(-1600);
  recentRawChunkTail.set(sessionId, next);
  return next;
}

export interface TermiStoreState {
  initialized: boolean;
  appInfo: AppInfoResponse | null;
  securityStatus: SecurityStatusResponse | null;
  systemAppearance: 'dark' | 'light';
  isMaximized: boolean;
  windowId: number | null;
  windowName: string;
  isQuake: boolean;
  isSecondaryWindow: boolean;
  isElevated: boolean;
  openWindows: WindowSummaryItem[];

  profiles: ShellProfile[];
  themes: TermiTheme[];
  settings: UserSettings;
  previewThemeId: string | null;
  previousThemeId: string | null;
  themePackRollback: { settings: PartialUserSettings; previousThemeId: string } | null;

  powerState: {
    onBattery: boolean;
    systemSuspended: boolean;
    screenLocked: boolean;
    windowFocused: boolean;
    windowMinimized: boolean;
    lowMemoryMode: boolean;
  };
  hibernation: PowerHibernationState;
  tabAttention: Record<string, boolean>;

  tabs: WorkspaceTab[];
  tabMruOrder: string[];
  activeTabId: string | null;
  sessions: Record<string, TerminalSessionInfo>;
  rendererEngines: Record<string, RendererEngine>;
  commandMarks: Record<string, CommandBlockMark[]>;
  commandBlocks: Record<string, CommandBlockRecord[]>;
  paneBlockMode: Record<string, boolean>;
  sessionActivity: Record<string, SessionExecutionActivity>;
  agentSessions: Record<string, TrackedAgentSession>;
  sessionAgentStatuses: Record<string, AgentStatusSnapshot>;
  lastAgentNotifications: AgentNotificationPayload[];
  sftpDrawerSessionId: string | null;
  pendingErrorDoctor: { text: string; exitCode: number | null } | null;
  workspacePresets: ProjectWorkspacePreset[];
  bellFlashSessionId: string | null;
  searchOpenSessionId: string | null;
  searchStats: Record<string, SearchMatchStats>;

  markMode: MarkModeState;
  pendingMultiLinePaste: { sessionId: string; text: string; strippedMarkers?: number } | null;
  pendingOsc52Read: { sessionId: string; selection: string; requestedAt: number } | null;
  pendingQuitPrompt: { activeSessionCount: number } | null;
  ptyHostStatus: {
    mode: 'external-host' | 'in-process-fallback';
    hostPid: number | null;
    pipeConnected: boolean;
    breakawaySupported: boolean;
    persistentRestartEnabled: boolean;
    recoveredSessionCount: number;
    fallbackReason: string | null;
    state: 'ready' | 'reconnecting' | 'crashed' | 'fallback';
  } | null;
  resolveQuitPrompt: (action: 'quit-all' | 'keep-background' | 'cancel', rememberChoice: boolean) => Promise<void>;

  mcpGatewayState: McpGatewayStateSnapshot | null;
  mcpGatewayAudit: McpAuditRecord[];
  refreshMcpGateway: () => Promise<void>;
  setMcpGatewayEnabled: (req: {
    enabled: boolean;
    port?: number;
    persistTokenWithSafeStorage?: boolean;
    approvalTimeoutMs?: number;
  }) => Promise<void>;
  upsertMcpAgent: (req: { id?: string; name: string; role: McpAgentRole }) => Promise<void>;
  deleteMcpAgent: (agentId: string) => Promise<void>;
  rotateMcpToken: (agentId?: string) => Promise<void>;
  resolveMcpApproval: (req: {
    approvalId: string;
    decision: 'approve' | 'reject';
    approvalToken?: string;
    expectedCommand?: string;
    expectedSessionId?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  clearMcpAudit: () => Promise<void>;

  commandPaletteOpen: boolean;
  tabSwitcherOpen: boolean;
  settingsOpen: boolean;
  settingsJsonOpen: boolean;
  settingsTab:
    | 'appearance'
    | 'terminal'
    | 'profiles'
    | 'keybindings'
    | 'intellisense'
    | 'security'
    | 'extensions'
    | 'diagnostics';
  activeView: 'terminal' | 'commands' | 'workflows' | 'devtools' | 'ai-hub' | 'connections';
  statusBanner: string | null;

  initialize: () => Promise<void>;
  getActiveTheme: () => TermiTheme;
  getActiveTab: () => WorkspaceTab | null;
  getActiveSession: () => TerminalSessionInfo | null;
  getActiveLeaf: () => Extract<PaneNode, { type: 'leaf' }> | null;

  createTab: (options?: {
    profileId?: string;
    cwd?: string;
    title?: string;
    tabColor?: string | null;
    command?: string[];
    sshContext?: SshSessionContext;
  }) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  closeOtherTabs: (tabId: string) => Promise<void>;
  closeTabsToRight: (tabId: string) => Promise<void>;
  duplicateTab: (tabId: string) => Promise<void>;
  reorderTabs: (fromIndex: number, toIndex: number) => void;
  renameTab: (tabId: string, title: string) => void;
  setTabColor: (tabId: string, color: string | null) => void;
  setActiveTab: (tabId: string) => void;
  cycleTab: (delta: 1 | -1) => void;

  focusPane: (tabId: string, paneId: string) => void;
  focusAdjacentPane: (delta: 1 | -1) => void;
  splitActivePane: (
    direction: SplitDirection,
    profileId?: string,
    opts?: { cwd?: string; ratio?: number; command?: string[] }
  ) => Promise<void>;
  closePane: (tabId: string, paneId: string) => Promise<void>;
  setSplitRatio: (tabId: string, splitId: string, ratio: number) => void;
  togglePaneZoom: (tabId?: string) => void;
  resizeActivePane: (dir: 'left' | 'right' | 'up' | 'down') => void;
  swapActivePane: () => void;
  duplicateActivePane: () => Promise<void>;
  moveActivePaneToNewTab: () => void;
  toggleReadOnlyPane: (tabId?: string, paneId?: string) => void;
  toggleBroadcastInput: (tabId?: string) => void;

  // Multi-window, Quake & Elevation
  createNewWindow: (opts?: { name?: string; profileId?: string; cwd?: string }) => Promise<void>;
  renameCurrentWindow: (name: string) => Promise<void>;
  transferTabToWindow: (tabId: string, targetWindowId: 'new' | number) => Promise<void>;
  receiveTransferredTab: (payload: TransferredTabPayload) => void;
  toggleQuakeMode: () => Promise<void>;
  launchElevated: (opts?: { profileId?: string; cwd?: string }) => Promise<void>;
  executeCliActions: (actions: TermiCliAction[]) => Promise<void>;

  // Mark Mode, Prompt Marks, Multi-Line Paste, Buffer Export & Zoom
  toggleMarkMode: () => void;
  exitMarkMode: () => void;
  handleMarkModeKey: (ev: KeyboardEvent) => boolean;
  jumpToPromptMark: (direction: 'prev' | 'next') => void;
  copyLastCommandOutput: () => Promise<boolean>;
  exportActiveBuffer: () => Promise<void>;
  zoomActiveFont: (action: 'in' | 'out' | 'reset') => void;
  confirmMultiLinePaste: () => void;
  cancelMultiLinePaste: () => void;
  approveOsc52Read: () => Promise<void>;
  denyOsc52Read: () => void;

  updateSettings: (patch: PartialUserSettings) => Promise<void>;
  resetSettings: () => Promise<void>;
  refreshProfiles: () => Promise<void>;
  setPreviewThemeId: (themeId: string | null) => void;
  importThemeJson: (rawJson: string) => Promise<{ ok: boolean; errors: string[]; warnings: string[] }>;
  importThemePackJson: (rawJson: string) => Promise<{ ok: boolean; errors: string[]; warnings: string[] }>;
  rollbackThemePack: () => Promise<void>;
  deleteCustomTheme: (themeId: string) => Promise<void>;

  setCommandPaletteOpen: (open: boolean) => void;
  setTabSwitcherOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean, tab?: TermiStoreState['settingsTab']) => void;
  setSettingsJsonOpen: (open: boolean) => void;
  setActiveView: (view: TermiStoreState['activeView']) => void;
  insertCommandIntoTerminal: (command: string) => void;
  launchCommandInNewTab: (command: string, cwd?: string) => Promise<void>;
  openSearchForActivePane: () => void;
  closeSearch: () => void;
  setStatusBanner: (msg: string | null) => void;

  // Wave 3: Command Blocks, Workspace Presets, SSH/SFTP & Multi-Agent Cockpit
  togglePaneBlockMode: (sessionId: string) => void;
  diagnoseBlockInErrorDoctor: (command: string, output: string, exitCode: number | null) => void;
  clearPendingErrorDoctor: () => void;
  loadWorkspacePresets: () => Promise<void>;
  saveCurrentWorkspacePreset: (name: string, startupCommand?: string) => Promise<void>;
  deleteWorkspacePreset: (id: string) => Promise<void>;
  launchWorkspacePreset: (id: string, executeStartupCommands?: boolean) => Promise<void>;
  launchSshHost: (hostProfile: {
    host: string;
    hostName?: string;
    user?: string;
    port?: string;
    identityFile?: string;
    certificateFile?: string;
    fido2KeyPath?: string;
    proxyJump?: string;
    forwardAgent?: boolean;
    configFile?: string;
    targetAlias?: string;
    hostKeyAlias?: string;
    sshRuntimeId?: string;
    connectionHostId?: string;
    sessionLoggingEnabled?: boolean;
    tag: SshEnvTag;
    folder?: string;
    tmuxAttach?: boolean;
  }) => Promise<void>;
  launchConnectionHost: (hostId: string) => Promise<void>;
  reconnectSshSession: (sessionId: string) => Promise<void>;
  setSftpDrawerSessionId: (sessionId: string | null) => void;
  launchAgentInTab: (agentId: string, agentName: string, launchCommand: string, cwd?: string) => Promise<void>;
  focusSessionPane: (sessionId: string) => void;
}

const sshStateMachines = new Map<string, ResilientSessionStateMachine>();
const sshReconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

function omitSessionKeys<T>(record: Record<string, T>, closedSet: Set<string>): Record<string, T> {
  const next = { ...record };
  for (const sid of closedSet) {
    delete next[sid];
  }
  return next;
}

function pruneClosedSessionState(state: TermiStoreState, closedSessionIds: string[]) {
  const closedSet = new Set(closedSessionIds);
  for (const sid of closedSet) {
    const timer = sshReconnectTimers.get(sid);
    if (timer) {
      clearTimeout(timer);
      sshReconnectTimers.delete(sid);
    }
    const hTimer = heuristicCheckTimers.get(sid);
    if (hTimer) {
      clearTimeout(hTimer);
      heuristicCheckTimers.delete(sid);
    }
    recentRawChunkTail.delete(sid);
    agentNotifyDebouncer.resetSession(sid);
    sshStateMachines.delete(sid);
  }
  return {
    sessions: omitSessionKeys(state.sessions, closedSet),
    rendererEngines: omitSessionKeys(state.rendererEngines, closedSet),
    commandMarks: omitSessionKeys(state.commandMarks, closedSet),
    commandBlocks: omitSessionKeys(state.commandBlocks, closedSet),
    paneBlockMode: omitSessionKeys(state.paneBlockMode, closedSet),
    sessionActivity: omitSessionKeys(state.sessionActivity, closedSet),
    agentSessions: omitSessionKeys(state.agentSessions, closedSet),
    sessionAgentStatuses: omitSessionKeys(state.sessionAgentStatuses, closedSet),
    searchStats: omitSessionKeys(state.searchStats, closedSet),
    sftpDrawerSessionId:
      state.sftpDrawerSessionId && closedSet.has(state.sftpDrawerSessionId)
        ? null
        : state.sftpDrawerSessionId,
    bellFlashSessionId:
      state.bellFlashSessionId && closedSet.has(state.bellFlashSessionId)
        ? null
        : state.bellFlashSessionId,
    searchOpenSessionId:
      state.searchOpenSessionId && closedSet.has(state.searchOpenSessionId)
        ? null
        : state.searchOpenSessionId,
  };
}

function applyThemeCssVariables(
  theme: TermiTheme,
  settings: UserSettings,
  hibernation?: PowerHibernationState
): void {
  const root = document.documentElement;
  const ambient = settings.ambient;
  const effectiveMotion =
    settings.reducedMotion || settings.performanceMode || hibernation?.hibernated
      ? 'off'
      : (ambient?.motionLevel ?? 'subtle');

  root.dataset.appearance = theme.appearance;
  root.dataset.cleanMode = String(settings.cleanMode);
  root.dataset.focusMode = String(settings.focusMode);
  root.dataset.reducedMotion = String(settings.reducedMotion || effectiveMotion === 'off');
  root.dataset.performanceMode = String(settings.performanceMode);
  root.dataset.backdropMaterial = settings.performanceMode ? 'none' : settings.backdropMaterial;
  root.dataset.retroEffect = String(
    settings.retroEffect && !settings.performanceMode && !settings.reducedMotion && !hibernation?.hibernated
  );
  root.dataset.uiDensity = ambient?.uiDensity ?? 'comfortable';
  root.dataset.motionLevel = effectiveMotion;
  root.dataset.zenMode = String(Boolean(ambient?.zenMode));
  root.dataset.tabLayout = ambient?.tabLayout ?? 'horizontal';
  root.dataset.effectsHibernated = String(Boolean(hibernation?.hibernated));
  root.style.setProperty('--termi-unfocused-dim', String(ambient?.unfocusedPaneDim ?? 0.22));

  const app = theme.app;
  root.style.setProperty('--termi-bg', app.background);
  root.style.setProperty('--termi-surface', app.surface);
  root.style.setProperty('--termi-elevated', app.elevatedSurface);
  root.style.setProperty('--termi-glass', app.glassSurface);
  root.style.setProperty('--termi-border', app.border);
  root.style.setProperty('--termi-border-subtle', app.subtleBorder);
  root.style.setProperty('--termi-text-primary', app.textPrimary);
  root.style.setProperty('--termi-text-secondary', app.textSecondary);
  root.style.setProperty('--termi-text-muted', app.textMuted);
  root.style.setProperty('--termi-accent', app.accent);
  root.style.setProperty('--termi-accent-muted', app.accentMuted);
  root.style.setProperty('--termi-success', app.success);
  root.style.setProperty('--termi-warning', app.warning);
  root.style.setProperty('--termi-error', app.error);
  root.style.setProperty('--termi-focus-ring', app.focusRing);
  root.style.setProperty('--termi-terminal-bg', theme.terminal.background);
  root.style.setProperty('--termi-surface-opacity', String(settings.terminal.opacity));
  root.style.setProperty('--termi-pane-padding', `${settings.terminal.padding ?? 8}px`);
  root.style.setProperty(
    '--termi-glass-blur',
    settings.performanceMode || hibernation?.hibernated
      ? '0px'
      : `${theme.surfacePreferences?.blurRadiusPx ?? 16}px`
  );
  root.style.setProperty('--termi-font-mono', settings.terminal.fontFamily);
  root.style.setProperty(
    '--termi-font-ligatures',
    settings.terminal.fontLigatures ? '"liga" 1, "calt" 1' : '"liga" 0, "calt" 0'
  );
}

function resolveThemeFromState(state: {
  themes: TermiTheme[];
  settings: UserSettings;
  systemAppearance: 'dark' | 'light';
  previewThemeId: string | null;
}): TermiTheme {
  if (state.previewThemeId) {
    const preview = state.themes.find((t) => t.meta.id === state.previewThemeId);
    if (preview) return preview;
  }

  let effectiveAppearance: 'dark' | 'light' | null = null;
  if (state.settings.ambient?.scheduledAppearance?.enabled) {
    effectiveAppearance = resolveScheduledAppearance(state.settings.ambient.scheduledAppearance);
  } else if (state.settings.appearanceMode === 'system') {
    effectiveAppearance = state.systemAppearance;
  }

  const targetId = effectiveAppearance
    ? effectiveAppearance === 'dark'
      ? state.settings.darkThemeId
      : state.settings.lightThemeId
    : state.settings.themeId;

  return state.themes.find((t) => t.meta.id === targetId) ?? state.themes[0] ?? GRAPHITE_GLASS_THEME;
}

function computeHibernationFromState(
  power: TermiStoreState['powerState'],
  settings: UserSettings
): PowerHibernationState {
  const input: PowerHibernationInput = {
    ...power,
    performanceMode: settings.performanceMode,
    reducedMotion: settings.reducedMotion || settings.ambient?.motionLevel === 'off',
    pauseOnBattery: settings.ambient?.pauseOnBattery ?? true,
    pauseWhenUnfocused: settings.ambient?.pauseWhenUnfocused ?? true,
  };
  return evaluateEffectsHibernation(input);
}

let scheduledAppearanceTimer: ReturnType<typeof setInterval> | null = null;

function syncScheduledAppearanceTimer(get: () => TermiStoreState): void {
  if (scheduledAppearanceTimer) {
    clearInterval(scheduledAppearanceTimer);
    scheduledAppearanceTimer = null;
  }
  const st = get();
  if (!st.settings.ambient?.scheduledAppearance?.enabled) return;
  scheduledAppearanceTimer = setInterval(() => {
    const cur = get();
    const nextTheme = resolveThemeFromState(cur);
    applyThemeCssVariables(nextTheme, cur.settings, cur.hibernation);
    terminalManager.applyThemeAndSettings(nextTheme, cur.settings, cur.themes);
  }, 60_000);
}

const INITIAL_MARK_MODE: MarkModeState = {
  active: false,
  sessionId: null,
  cursor: { line: 0, col: 0 },
  anchor: null,
};

let saveLayoutTimer: ReturnType<typeof setTimeout> | null = null;
let intelliSenseDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let bellFlashTimer: ReturnType<typeof setTimeout> | null = null;
let statusBannerTimer: ReturnType<typeof setTimeout> | null = null;
let ipcWired = false;

function scheduleIntelliSenseQuery(
  sessionId: string,
  triggerKind: 'invoked' | 'character',
  triggerCharacter?: string
): void {
  if (intelliSenseDebounceTimer) {
    clearTimeout(intelliSenseDebounceTimer);
    intelliSenseDebounceTimer = null;
  }

  const run = () => {
    const storeState = useTermiStore.getState();
    const isCfg = storeState.settings.intellisense;
    if (isCfg.mode === 'off' || storeState.markMode.active) {
      useIntelliSenseStore.getState().dismiss(sessionId);
      return;
    }

    const session = storeState.sessions[sessionId];
    const tracked = commandBufferTracker.getState(sessionId);
    if (
      !session ||
      session.promptState !== 'command' ||
      session.isAlternateScreen ||
      session.isSecretInput ||
      !session.shellIntegrationActive ||
      tracked.confidence !== 'authoritative'
    ) {
      useIntelliSenseStore.getState().dismiss(sessionId);
      return;
    }

    if (triggerKind === 'character' && (!isCfg.triggerOnTyping || tracked.line.trim().length === 0)) {
      useIntelliSenseStore.getState().dismiss(sessionId);
      return;
    }

    requestAnimationFrame(() => {
      const coords = terminalManager.getCursorPixelPosition(sessionId);
      void useIntelliSenseStore.getState().requestCompletions({
        sessionId,
        commandLine: tracked.line,
        cursorIndex: tracked.cursor,
        sequenceId: tracked.sequenceId,
        triggerKind,
        triggerCharacter,
        cursorCoords: coords,
        showPopup: isCfg.showPopup,
        showGhostText: isCfg.showGhostText,
      });
    });
  };

  if (triggerKind === 'invoked') {
    run();
  } else {
    intelliSenseDebounceTimer = setTimeout(run, 18);
  }
}

function persistWorkspaceLayoutNow(get: () => TermiStoreState): void {
  if (saveLayoutTimer) {
    clearTimeout(saveLayoutTimer);
    saveLayoutTimer = null;
  }
  const state = get();
  if (!state.initialized || state.tabs.length === 0 || state.isQuake || state.isSecondaryWindow) return;
  const fallbackCwd = state.appInfo?.defaultCwd || '';
  const includeBuffer = state.settings.terminal.startupBehavior === 'restore-layout-and-buffer';
  const maxLines = state.settings.terminal.maxPersistedBufferLines ?? 200;

  let bufferSnapshots: Record<string, string[]> | undefined;
  if (includeBuffer) {
    bufferSnapshots = {};
    for (const tab of state.tabs) {
      for (const leaf of collectLeafPanes(tab.root)) {
        bufferSnapshots[leaf.sessionId] = terminalManager.getRedactedBufferSnapshot(
          leaf.sessionId,
          maxLines
        );
      }
    }
  }

  const layout: PersistedWorkspaceLayout = {
    schemaVersion: 1,
    savedAt: Date.now(),
    activeTabId: state.activeTabId,
    tabs: state.tabs.map((tab) => ({
      id: tab.id,
      title: tab.title,
      customTitle: tab.customTitle,
      tabColor: tab.tabColor ?? null,
      activePaneId: tab.activePaneId,
      root: serializePaneNode(tab.root, state.sessions, fallbackCwd, bufferSnapshots),
    })),
  };
  void window.termi.workspace.saveLayout(layout);
}

function scheduleWorkspaceSave(get: () => TermiStoreState): void {
  if (saveLayoutTimer) clearTimeout(saveLayoutTimer);
  saveLayoutTimer = setTimeout(() => {
    saveLayoutTimer = null;
    persistWorkspaceLayoutNow(get);
  }, 250);
}

async function hydratePersistedPaneNode(
  node: PersistedPaneNode,
  validProfileIds: Set<string>,
  sessionsOut: Record<string, TerminalSessionInfo>,
  shellIntegration: boolean,
  restoreBuffers: boolean
): Promise<PaneNode> {
  if (node.type === 'leaf') {
    const profileId = validProfileIds.has(node.profileId) ? node.profileId : undefined;
    const { session } = await window.termi.pty.create({
      profileId,
      cwd: node.cwd || undefined,
      cols: 100,
      rows: 30,
      shellIntegration,
    });
    sessionsOut[session.sessionId] = session;
    if (restoreBuffers && node.bufferSnapshot && node.bufferSnapshot.length > 0) {
      terminalManager.replayRestoredSnapshot(session.sessionId, node.bufferSnapshot);
    }
    return {
      type: 'leaf',
      id: node.id,
      sessionId: session.sessionId,
      profileId: session.profileId,
      readOnly: Boolean(node.readOnly),
    };
  }
  const [first, second] = await Promise.all([
    hydratePersistedPaneNode(node.first, validProfileIds, sessionsOut, shellIntegration, restoreBuffers),
    hydratePersistedPaneNode(node.second, validProfileIds, sessionsOut, shellIntegration, restoreBuffers),
  ]);
  return {
    type: 'split',
    id: node.id,
    direction: node.direction,
    ratio: node.ratio,
    first,
    second,
  };
}

export const useTermiStore = create<TermiStoreState>((set, get) => ({
  initialized: false,
  appInfo: null,
  securityStatus: null,
  systemAppearance: 'dark',
  isMaximized: false,
  windowId: null,
  windowName: 'Termi',
  isQuake: false,
  isSecondaryWindow: false,
  isElevated: false,
  openWindows: [],

  profiles: [],
  themes: [...BUILTIN_THEMES],
  settings: DEFAULT_USER_SETTINGS,
  previewThemeId: null,
  previousThemeId: null,
  themePackRollback: null,

  powerState: {
    onBattery: false,
    systemSuspended: false,
    screenLocked: false,
    windowFocused: true,
    windowMinimized: false,
    lowMemoryMode: false,
  },
  hibernation: {
    hibernated: false,
    reasons: [],
    tier3Allowed: true,
    blurAllowed: true,
  },
  tabAttention: {},

  tabs: [],
  tabMruOrder: [],
  activeTabId: null,
  sessions: {},
  rendererEngines: {},
  commandMarks: {},
  commandBlocks: {},
  paneBlockMode: {},
  sessionActivity: {},
  agentSessions: {},
  sessionAgentStatuses: {},
  lastAgentNotifications: [],
  sftpDrawerSessionId: null,
  pendingErrorDoctor: null,
  workspacePresets: [],
  bellFlashSessionId: null,
  searchOpenSessionId: null,
  searchStats: {},

  markMode: INITIAL_MARK_MODE,
  pendingMultiLinePaste: null,
  pendingOsc52Read: null,
  pendingQuitPrompt: null,
  ptyHostStatus: null,
  mcpGatewayState: null,
  mcpGatewayAudit: [],

  commandPaletteOpen: false,
  tabSwitcherOpen: false,
  settingsOpen: false,
  settingsJsonOpen: false,
  settingsTab: 'appearance',
  activeView: 'terminal',
  statusBanner: null,

  getActiveTheme: () => resolveThemeFromState(get()),

  getActiveTab: () => {
    const { tabs, activeTabId } = get();
    return tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null;
  },

  getActiveLeaf: () => {
    const tab = get().getActiveTab();
    if (!tab) return null;
    return findLeafById(tab.root, tab.activePaneId) ?? collectLeafPanes(tab.root)[0] ?? null;
  },

  getActiveSession: () => {
    const state = get();
    const leaf = state.getActiveLeaf();
    if (!leaf) return null;
    return state.sessions[leaf.sessionId] ?? null;
  },

  initialize: async () => {
    if (get().initialized) return;

    const [appInfo, shellsRes, settingsRes, themesRes, securityStatus, maxRes, layoutRes, winCtx, powerStateRes] =
      await Promise.all([
        window.termi.app.getInfo(),
        window.termi.shells.discover(),
        window.termi.settings.get(),
        window.termi.themes.list(),
        window.termi.security.getStatus(),
        window.termi.window.isMaximized(),
        window.termi.workspace.getLayout(),
        window.termi.window.getContext(),
        window.termi.app.getPowerState().catch(() => ({
          onBattery: false,
          systemSuspended: false,
          screenLocked: false,
          windowFocused: true,
          windowMinimized: false,
          lowMemoryMode: false,
        })),
      ]);

    const themes = themesRes.themes.length > 0 ? themesRes.themes : [...BUILTIN_THEMES];
    const settings = settingsRes.settings;
    const systemAppearance = appInfo.systemAppearance;
    const hibernation = computeHibernationFromState(powerStateRes, settings);

    const activeTheme = resolveThemeFromState({
      themes,
      settings,
      systemAppearance,
      previewThemeId: null,
    });
    applyThemeCssVariables(activeTheme, settings, hibernation);
    terminalManager.setHibernated(hibernation.hibernated);

    set({
      appInfo,
      securityStatus,
      systemAppearance,
      powerState: powerStateRes,
      hibernation,
      isMaximized: maxRes.isMaximized,
      windowId: winCtx?.windowId ?? null,
      windowName: winCtx?.name ?? 'Termi',
      isQuake: winCtx?.isQuake ?? false,
      isSecondaryWindow: Boolean(winCtx?.skipInitialRestore),
      isElevated: winCtx?.isElevated ?? appInfo.isElevated ?? false,
      openWindows: winCtx?.windows ?? [],
      profiles: shellsRes.profiles,
      themes,
      settings,
    });

    if (settingsRes.recovery) {
      const msgs = UI_MESSAGES[settings.locale ?? 'en'].common;
      const backupLabel = settingsRes.recovery.backupPath ?? 'backup';
      const template =
        settingsRes.recovery.reason === 'invalid-json'
          ? msgs.settingsRecoveredInvalidJson
          : msgs.settingsRecoveredInvalidSchema;
      get().setStatusBanner(template.replace('{backup}', backupLabel));
    }

    if (!ipcWired) {
      ipcWired = true;

      terminalManager.setListeners({
        onEngineChange: (sessionId, engine) => {
          set((s) => ({
            rendererEngines: { ...s.rendererEngines, [sessionId]: engine },
          }));
        },
        onEngineFallback: (_sessionId, reason) => {
          if (reason === 'wasm-load-failed') {
            const locale = get().settings.locale ?? 'en';
            get().setStatusBanner(UI_MESSAGES[locale].common.wasmFallbackBanner);
          }
        },
        onResize: (sessionId, cols, rows) => {
          set((s) => {
            const existing = s.sessions[sessionId];
            if (!existing) return s;
            return {
              sessions: {
                ...s.sessions,
                [sessionId]: { ...existing, cols, rows },
              },
            };
          });
        },
        onSearchStats: (sessionId, stats) => {
          set((s) => ({
            searchStats: { ...s.searchStats, [sessionId]: stats },
          }));
        },
        onMarksChange: (sessionId, marks) => {
          set((s) => ({
            commandMarks: { ...s.commandMarks, [sessionId]: marks },
          }));
        },
        onBlocksChange: (sessionId, blocks) => {
          set((s) => ({
            commandBlocks: { ...s.commandBlocks, [sessionId]: blocks },
          }));
        },
        getSessionCwd: (sessionId) => get().sessions[sessionId]?.cwd,
        onBell: (sessionId) => {
          set({ bellFlashSessionId: sessionId });
          if (bellFlashTimer) clearTimeout(bellFlashTimer);
          bellFlashTimer = setTimeout(() => set({ bellFlashSessionId: null }), 180);
        },
        onRouteInput: (sessionId, data) => {
          const state = get();
          if (state.markMode.active && state.markMode.sessionId === sessionId) {
            return;
          }
          const ownerTab = state.tabs.find((t) => Boolean(findLeafBySessionId(t.root, sessionId)));
          if (!ownerTab) {
            void window.termi.pty.write(sessionId, data);
            return;
          }
          const sourceLeaf = findLeafBySessionId(ownerTab.root, sessionId);
          if (sourceLeaf?.readOnly) {
            state.setStatusBanner('Pane is in Read-Only mode (Ctrl+Shift+R to unlock).');
            return;
          }
          if (ownerTab.broadcastInput) {
            const leaves = collectLeafPanes(ownerTab.root);
            for (const leaf of leaves) {
              if (!leaf.readOnly) {
                void window.termi.pty.write(leaf.sessionId, data);
              }
            }
          } else {
            void window.termi.pty.write(sessionId, data);
          }
        },
        onPasteIntercept: (sessionId, text, meta) => {
          const state = get();
          const ownerTab = state.tabs.find((t) => Boolean(findLeafBySessionId(t.root, sessionId)));
          const leaf = ownerTab ? findLeafBySessionId(ownerTab.root, sessionId) : null;
          if (leaf?.readOnly) {
            state.setStatusBanner('Paste blocked: pane is in Read-Only mode.');
            return true;
          }
          if (state.settings.terminal.warnOnMultiLinePaste && /[\r\n]/.test(text)) {
            set({
              pendingMultiLinePaste: {
                sessionId,
                text,
                strippedMarkers: meta?.strippedMarkers ?? 0,
              },
            });
            return true;
          }
          return false;
        },
        onOsc52ReadRequest: (sessionId, selection) => {
          set({ pendingOsc52Read: { sessionId, selection, requestedAt: Date.now() } });
        },
        onSecurityEvent: (_sessionId, message) => {
          get().setStatusBanner(message);
        },
        onUserInput: (sessionId, data) => {
          const state = get();
          if (state.markMode.active) return;
          const session = state.sessions[sessionId];
          const eligiblePrompt = Boolean(
            session &&
              session.promptState === 'command' &&
              !session.isAlternateScreen &&
              !session.isSecretInput &&
              session.shellIntegrationActive
          );
          const { state: nextBuf, shouldQuery, triggerChar, ignored } =
            commandBufferTracker.applyUserInput(sessionId, data, eligiblePrompt);
          if (ignored) return;
          if (
            state.settings.intellisense.mode === 'off' ||
            !shouldQuery ||
            nextBuf.confidence !== 'authoritative' ||
            nextBuf.line.trim().length === 0
          ) {
            useIntelliSenseStore.getState().dismiss(sessionId);
            return;
          }
          scheduleIntelliSenseQuery(sessionId, 'character', triggerChar);
        },
        onKeyIntercept: (sessionId, ev) => {
          if (ev.type !== 'keydown') return false;
          const state = get();

          // Mark Mode owns keyboard navigation completely while active
          if (state.markMode.active && state.markMode.sessionId === sessionId) {
            return state.handleMarkModeKey(ev);
          }

          // Block typing into Read-Only panes cleanly while allowing selection/copy/app shortcuts
          const ownerTab = state.tabs.find((t) => Boolean(findLeafBySessionId(t.root, sessionId)));
          const leaf = ownerTab ? findLeafBySessionId(ownerTab.root, sessionId) : null;
          if (leaf?.readOnly) {
            const isCopy =
              (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'c';
            const isModShortcut = ev.ctrlKey || ev.metaKey || ev.altKey;
            if (!isCopy && !isModShortcut) {
              state.setStatusBanner('Pane is locked in Read-Only mode (Ctrl+Shift+R to unlock).');
              return true;
            }
          }

          const isCfg = state.settings.intellisense;
          if (isCfg.mode === 'off') return false;

          const session = state.sessions[sessionId];
          const isEligibleSession = Boolean(
            session &&
              session.promptState === 'command' &&
              !session.isAlternateScreen &&
              !session.isSecretInput &&
              session.shellIntegrationActive
          );
          if (!isEligibleSession) return false;

          const isState = useIntelliSenseStore.getState();
          const popupActiveForSession =
            isState.open && isState.sessionId === sessionId && isState.items.length > 0;

          if (ev.ctrlKey && !ev.altKey && !ev.metaKey && (ev.code === 'Space' || ev.key === ' ')) {
            const tracked = commandBufferTracker.getState(sessionId);
            if (tracked.confidence === 'authoritative') {
              scheduleIntelliSenseQuery(sessionId, 'invoked');
              return true;
            }
            return false;
          }

          if (popupActiveForSession) {
            if (ev.key === 'ArrowDown') {
              isState.moveSelection(1);
              return true;
            }
            if (ev.key === 'ArrowUp') {
              isState.moveSelection(-1);
              return true;
            }
            if (ev.key === 'Tab' && !ev.shiftKey) {
              const accepted = isState.acceptSelected(sessionId);
              if (accepted) {
                if (accepted.kind === 'directory' || accepted.appendSpace) {
                  scheduleIntelliSenseQuery(sessionId, 'character');
                }
                return true;
              }
            }
            if (ev.key === 'Escape') {
              isState.dismiss(sessionId);
              return true;
            }
            if (ev.key === 'Enter') {
              isState.dismiss(sessionId);
              return false;
            }
          }

          if (
            isCfg.showGhostText &&
            isState.sessionId === sessionId &&
            isState.ghostText &&
            isState.items.length > 0
          ) {
            const tracked = commandBufferTracker.getState(sessionId);
            const atEnd =
              tracked.confidence === 'authoritative' && tracked.cursor === tracked.line.length;
            if (
              atEnd &&
              ((ev.key === 'Tab' && !ev.shiftKey) ||
                (ev.key === 'ArrowRight' && !ev.ctrlKey && !ev.altKey && !ev.shiftKey))
            ) {
              const accepted = isState.acceptSelected(sessionId);
              if (accepted) return true;
            }
          }

          return false;
        },
        onScrollAway: (sessionId) => {
          useIntelliSenseStore.getState().dismiss(sessionId);
        },
      });

      const emitAgentNotification = (params: {
        sessionId: string;
        sessionLabel: string;
        status: AgentCockpitStatus;
        source: 'osc7501' | 'heuristic';
        detailMessage?: string;
        allowEvenIfFocused?: boolean;
      }) => {
        const cur = get();
        if (!cur.settings.terminal.aiAgentNotifications) return;
        if (params.status === 'error' && cur.settings.terminal.aiAgentNotifyOnError === false) return;
        if (params.status !== 'waiting_input' && params.status !== 'error' && params.status !== 'done') {
          return;
        }
        const ownerTab = cur.tabs.find((t) => Boolean(findLeafBySessionId(t.root, params.sessionId)));
        const isUserViewing =
          cur.powerState.windowFocused &&
          cur.activeView === 'terminal' &&
          ownerTab?.id === cur.activeTabId;
        if (isUserViewing && !params.allowEvenIfFocused) return;
        if (!agentNotifyDebouncer.shouldSend(params.sessionId, params.status)) return;

        const privacyMode = cur.settings.terminal.aiAgentNotificationPrivacy !== false;
        const locale = cur.settings.locale === 'vi' ? 'vi' : 'en';
        const payload = buildAgentNotificationPayload({
          sessionId: params.sessionId,
          sessionLabel: params.sessionLabel,
          status: params.status,
          source: params.source,
          detailMessage: params.detailMessage,
          locale,
          privacyMode,
        });

        set((s) => ({
          lastAgentNotifications: [payload, ...s.lastAgentNotifications].slice(0, 20),
        }));

        void window.termi.app.notify({
          title: payload.title,
          body: payload.body,
          sessionId: payload.sessionId,
          sessionLabel: params.sessionLabel,
          status: payload.status,
          source: payload.source,
          detailMessage: privacyMode ? undefined : params.detailMessage,
        });
      };

      window.termi.pty.onData(({ sessionId, data }) => {
        terminalManager.writeData(sessionId, data);
        appendRecentRawTail(sessionId, data);

        // Throttled ReDoS-safe fallback heuristic (NEVER overrides live OSC 7501 status)
        if (!heuristicCheckTimers.has(sessionId)) {
          heuristicCheckTimers.set(
            sessionId,
            setTimeout(() => {
              heuristicCheckTimers.delete(sessionId);
              const cur = get();
              const existingStatus = cur.sessionAgentStatuses[sessionId];
              if (existingStatus?.source === 'osc7501') return;
              const sess = cur.sessions[sessionId];
              if (!sess || sess.status !== 'running' || sess.isSecretInput) return;

              const tailText = recentRawChunkTail.get(sessionId) ?? '';
              const hStatus = classifyAgentOutputHeuristic({
                promptState: sess.promptState,
                recentOutput: tailText,
                exitCode: sess.exitCode,
                previousStatus: existingStatus?.status,
              });
              if (!hStatus) return;

              // Only surface heuristic status for tracked agents OR explicit waiting_input/error cues
              const isTracked = Boolean(cur.agentSessions[sessionId]);
              if (!isTracked && hStatus.status !== 'waiting_input' && hStatus.status !== 'error') {
                return;
              }
              if (existingStatus?.status === hStatus.status && existingStatus?.message === hStatus.message) {
                return;
              }

              const changedState = existingStatus?.status !== hStatus.status;
              set((state) => {
                const nextStatuses = { ...state.sessionAgentStatuses, [sessionId]: hStatus };
                const nextAgents = { ...state.agentSessions };
                if (nextAgents[sessionId]) {
                  nextAgents[sessionId] = {
                    ...nextAgents[sessionId],
                    state: mapCockpitToLegacyState(hStatus.status),
                    cockpitStatus: hStatus.status,
                    source: 'heuristic',
                    updatedAt: hStatus.updatedAt,
                    lastMessage: hStatus.message ?? nextAgents[sessionId].lastMessage,
                  };
                }
                return { sessionAgentStatuses: nextStatuses, agentSessions: nextAgents };
              });

              if (changedState && (hStatus.status === 'waiting_input' || hStatus.status === 'error')) {
                emitAgentNotification({
                  sessionId,
                  sessionLabel: cur.agentSessions[sessionId]?.agentName ?? sess.shellName,
                  status: hStatus.status,
                  source: 'heuristic',
                  detailMessage: hStatus.message,
                });
              }
            }, 250)
          );
        }
      });

      window.termi.pty.onMeta((meta) => {
        if (meta.activeCommand && !meta.isSecretInput) {
          terminalManager.recordCommandLine(meta.sessionId, meta.activeCommand, meta.cwd);
        }
        if (meta.osc133Marker) {
          terminalManager.recordCommandMark(
            meta.sessionId,
            meta.osc133Marker,
            meta.exitCode,
            meta.cwd
          );
        }
        if (meta.liveBuffer !== undefined && !meta.isSecretInput && !meta.isAlternateScreen) {
          commandBufferTracker.onAuthoritativeSync(
            meta.sessionId,
            meta.liveBuffer,
            meta.liveCursor ?? meta.liveBuffer.length
          );
        }
        if (
          meta.isAlternateScreen === true ||
          meta.isSecretInput === true ||
          meta.promptState === 'executing'
        ) {
          commandBufferTracker.onExecutionStarted(meta.sessionId);
          useIntelliSenseStore.getState().dismiss(meta.sessionId);
        } else if (meta.promptState === 'command' || meta.osc133Marker === 'B') {
          commandBufferTracker.onPromptReady(meta.sessionId);
          useIntelliSenseStore.getState().dismiss(meta.sessionId);
        }

        set((state) => {
          const existing = state.sessions[meta.sessionId];
          if (!existing) return state;
          const updated: TerminalSessionInfo = {
            ...existing,
            ...(meta.cwd !== undefined ? { cwd: meta.cwd } : {}),
            ...(meta.title !== undefined ? { title: meta.title } : {}),
            ...(meta.exitCode !== undefined ? { exitCode: meta.exitCode } : {}),
            ...(meta.promptState !== undefined ? { promptState: meta.promptState } : {}),
            ...(meta.progress !== undefined ? { progress: meta.progress } : {}),
            ...(meta.isAlternateScreen !== undefined
              ? { isAlternateScreen: meta.isAlternateScreen }
              : {}),
            ...(meta.isSecretInput !== undefined ? { isSecretInput: meta.isSecretInput } : {}),
            ...(meta.shellIntegrationActive !== undefined
              ? { shellIntegrationActive: meta.shellIntegrationActive }
              : {}),
          };

          const tabs = state.tabs.map((tab) => {
            if (tab.customTitle) return tab;
            const leaf = findLeafBySessionId(tab.root, meta.sessionId);
            if (!leaf || collectLeafPanes(tab.root).length > 1) return tab;
            if (meta.cwd) {
              const segs = meta.cwd.replace(/[\\/]+$/, '').split(/[\\/]/);
              const folder = segs[segs.length - 1] || updated.shellName;
              return { ...tab, title: `${updated.shellName} — ${folder}` };
            }
            return tab;
          });

          const nextActivity = { ...state.sessionActivity };
          const prevAct = nextActivity[meta.sessionId];
          const isSuppressed = Boolean(updated.isAlternateScreen || updated.isSecretInput);

          if (isSuppressed) {
            const oldTimer = activityClearTimers.get(meta.sessionId);
            if (oldTimer) {
              clearTimeout(oldTimer);
              activityClearTimers.delete(meta.sessionId);
            }
            delete nextActivity[meta.sessionId];
          } else if (meta.activeCommand || meta.promptState === 'executing') {
            const oldTimer = activityClearTimers.get(meta.sessionId);
            if (oldTimer) {
              clearTimeout(oldTimer);
              activityClearTimers.delete(meta.sessionId);
            }
            const classified = meta.activeCommand
              ? classifyCommandActivity(meta.activeCommand)
              : prevAct && prevAct.phase === 'running'
                ? { kind: prevAct.kind, preview: prevAct.commandPreview }
                : { kind: 'running' as const, preview: '' };
            nextActivity[meta.sessionId] = {
              phase: 'running',
              kind: classified.kind,
              commandPreview: classified.preview,
              startedAt: prevAct?.phase === 'running' ? prevAct.startedAt : Date.now(),
              hadProgress: Boolean(prevAct?.hadProgress || (meta.progress && meta.progress.state !== 'none')),
            };
          } else if (meta.progress && meta.progress.state !== 'none') {
            const oldTimer = activityClearTimers.get(meta.sessionId);
            if (oldTimer) {
              clearTimeout(oldTimer);
              activityClearTimers.delete(meta.sessionId);
            }
            nextActivity[meta.sessionId] = {
              phase: 'running',
              kind: prevAct?.kind ?? 'download',
              commandPreview: prevAct?.commandPreview ?? '',
              startedAt: prevAct?.phase === 'running' ? prevAct.startedAt : Date.now(),
              hadProgress: true,
            };
          } else if (meta.promptState === 'command' || meta.osc133Marker === 'D') {
            if (prevAct?.phase === 'running') {
              const now = Date.now();
              const durationMs = Math.max(0, now - prevAct.startedAt);
              if (durationMs >= 450 || prevAct.hadProgress) {
                nextActivity[meta.sessionId] = {
                  ...prevAct,
                  phase: 'completed',
                  finishedAt: now,
                  durationMs,
                  exitCode: meta.exitCode ?? updated.exitCode ?? 0,
                };
                const oldTimer = activityClearTimers.get(meta.sessionId);
                if (oldTimer) clearTimeout(oldTimer);
                activityClearTimers.set(
                  meta.sessionId,
                  setTimeout(() => {
                    activityClearTimers.delete(meta.sessionId);
                    set((cur) => {
                      const act = cur.sessionActivity[meta.sessionId];
                      if (!act || act.phase !== 'completed') return cur;
                      const rest = { ...cur.sessionActivity };
                      delete rest[meta.sessionId];
                      return { sessionActivity: rest };
                    });
                  }, 2600)
                );
              } else {
                delete nextActivity[meta.sessionId];
              }
            }
          }

          const nextTabAttention = { ...state.tabAttention };
          const ownerTabForAttention = state.tabs.find((t) =>
            Boolean(findLeafBySessionId(t.root, meta.sessionId))
          );
          if (ownerTabForAttention && ownerTabForAttention.id !== state.activeTabId) {
            const finishedCmd =
              (meta.promptState === 'command' || meta.osc133Marker === 'D') &&
              prevAct?.phase === 'running' &&
              Date.now() - prevAct.startedAt >= 2000;
            const failedCmd =
              meta.exitCode !== undefined && meta.exitCode !== null && meta.exitCode !== 0;
            if (finishedCmd || failedCmd) {
              nextTabAttention[ownerTabForAttention.id] = true;
            }
          }

          const nextAgentSessions = { ...state.agentSessions };
          const nextAgentStatuses = { ...state.sessionAgentStatuses };
          let pendingNotif: {
            sessionId: string;
            sessionLabel: string;
            status: AgentCockpitStatus;
            source: 'osc7501' | 'heuristic';
            detailMessage?: string;
            allowEvenIfFocused?: boolean;
          } | null = null;

          // Authoritative OSC 7501 status update (takes precedence over heuristics)
          if (meta.agentStatus !== undefined) {
            const prevStatus = state.sessionAgentStatuses[meta.sessionId];
            if (meta.agentStatus === null) {
              if (nextAgentStatuses[meta.sessionId]?.source === 'osc7501') {
                delete nextAgentStatuses[meta.sessionId];
              }
            } else {
              nextAgentStatuses[meta.sessionId] = meta.agentStatus;
              const prevAgent = nextAgentSessions[meta.sessionId];
              const displayName =
                meta.agentStatus.app || prevAgent?.agentName || updated.shellName;
              nextAgentSessions[meta.sessionId] = {
                sessionId: meta.sessionId,
                agentId: meta.agentStatus.app ?? prevAgent?.agentId ?? 'osc7501-agent',
                agentName: displayName,
                cwd: updated.cwd,
                state: mapCockpitToLegacyState(meta.agentStatus.status),
                cockpitStatus: meta.agentStatus.status,
                source: 'osc7501',
                kind: meta.agentStatus.kind,
                progress: meta.agentStatus.progress,
                app: meta.agentStatus.app,
                startedAt: prevAgent?.startedAt ?? Date.now(),
                updatedAt: meta.agentStatus.updatedAt,
                lastMessage: meta.agentStatus.message ?? meta.agentStatus.title ?? '',
                exitCode: meta.exitCode ?? updated.exitCode ?? null,
              };
              if (
                prevStatus?.status !== meta.agentStatus.status &&
                (meta.agentStatus.status === 'waiting_input' ||
                  meta.agentStatus.status === 'error' ||
                  meta.agentStatus.status === 'done')
              ) {
                pendingNotif = {
                  sessionId: meta.sessionId,
                  sessionLabel: displayName,
                  status: meta.agentStatus.status,
                  source: 'osc7501',
                  detailMessage: meta.agentStatus.message ?? meta.agentStatus.title,
                  allowEvenIfFocused: true,
                };
              }
            }
          }

          const detectedAgent = meta.activeCommand ? detectAgentFromCommand(meta.activeCommand) : null;
          if (detectedAgent) {
            const liveOsc = nextAgentStatuses[meta.sessionId];
            nextAgentSessions[meta.sessionId] = {
              sessionId: meta.sessionId,
              agentId: detectedAgent.agentId,
              agentName: detectedAgent.agentName,
              cwd: updated.cwd,
              state: liveOsc ? mapCockpitToLegacyState(liveOsc.status) : 'running',
              cockpitStatus: liveOsc?.status ?? 'running',
              source: liveOsc?.source ?? 'heuristic',
              startedAt: Date.now(),
              updatedAt: Date.now(),
              lastMessage: meta.activeCommand!.slice(0, 120),
              exitCode: null,
            };
          } else if (nextAgentSessions[meta.sessionId] && meta.agentStatus === undefined) {
            const existingAgent = nextAgentSessions[meta.sessionId];
            if (nextAgentStatuses[meta.sessionId]?.source !== 'osc7501') {
              const tail = terminalManager.getRecentPlainTail(meta.sessionId, 500);
              const classified = classifyAgentTerminalState({
                promptState: updated.promptState,
                recentOutput: tail,
                exitCode: meta.exitCode ?? updated.exitCode,
                exited: false,
                previousState: existingAgent.state,
              });
              const hSnap = classifyAgentOutputHeuristic({
                promptState: updated.promptState,
                recentOutput: tail,
                exitCode: meta.exitCode ?? updated.exitCode,
                exited: false,
                previousStatus: existingAgent.cockpitStatus,
              });
              if (classified.state !== existingAgent.state || classified.summary !== existingAgent.lastMessage) {
                nextAgentSessions[meta.sessionId] = {
                  ...existingAgent,
                  cwd: updated.cwd,
                  state: classified.state,
                  cockpitStatus: hSnap?.status,
                  source: 'heuristic',
                  updatedAt: Date.now(),
                  lastMessage: classified.summary,
                  exitCode: meta.exitCode ?? existingAgent.exitCode,
                };
                if (hSnap) nextAgentStatuses[meta.sessionId] = hSnap;
                if (
                  classified.state !== existingAgent.state &&
                  (classified.state === 'waiting-approval' ||
                    classified.state === 'completed' ||
                    classified.state === 'error')
                ) {
                  pendingNotif = {
                    sessionId: meta.sessionId,
                    sessionLabel: existingAgent.agentName,
                    status:
                      classified.state === 'waiting-approval'
                        ? 'waiting_input'
                        : classified.state === 'error'
                          ? 'error'
                          : 'done',
                    source: 'heuristic',
                    detailMessage: classified.summary,
                  };
                }
              }
            }
          }

          if (pendingNotif) {
            const np = pendingNotif;
            queueMicrotask(() => emitAgentNotification(np));
          }

          return {
            sessions: { ...state.sessions, [meta.sessionId]: updated },
            sessionActivity: nextActivity,
            agentSessions: nextAgentSessions,
            sessionAgentStatuses: nextAgentStatuses,
            tabAttention: nextTabAttention,
            tabs,
          };
        });
        if (meta.cwd) scheduleWorkspaceSave(get);
      });

      window.termi.pty.onExit(({ sessionId, exitCode }) => {
        const curSession = get().sessions[sessionId];
        if (curSession?.sshContext) {
          let sm = sshStateMachines.get(sessionId);
          if (!sm) {
            sm = new ResilientSessionStateMachine();
            sshStateMachines.set(sessionId, sm);
          }
          const outcome = sm.onDisconnect(exitCode);
          set((state) => {
            const existing = state.sessions[sessionId];
            if (!existing) return state;
            return {
              sessions: {
                ...state.sessions,
                [sessionId]: {
                  ...existing,
                  status: 'exited',
                  exitCode,
                  sshContext: existing.sshContext
                    ? {
                        ...existing.sshContext,
                        connectionState: outcome.state,
                        reconnectAttempts: sm!.getState().attempts,
                      }
                    : undefined,
                },
              },
            };
          });
          if (outcome.shouldRetry && outcome.delayMs !== null) {
            const prevTimer = sshReconnectTimers.get(sessionId);
            if (prevTimer) clearTimeout(prevTimer);
            const t = setTimeout(() => {
              sshReconnectTimers.delete(sessionId);
              void get().reconnectSshSession(sessionId);
            }, outcome.delayMs);
            sshReconnectTimers.set(sessionId, t);
          }
          return;
        }

        set((state) => {
          const existing = state.sessions[sessionId];
          if (!existing) return state;
          const nextAgentSessions = { ...state.agentSessions };
          if (nextAgentSessions[sessionId]) {
            const prev = nextAgentSessions[sessionId];
            const classified = classifyAgentTerminalState({
              exited: true,
              exitCode,
              previousState: prev.state,
            });
            nextAgentSessions[sessionId] = {
              ...prev,
              state: classified.state,
              updatedAt: Date.now(),
              exitCode,
              lastMessage: classified.summary,
            };
            if (state.settings.terminal.aiAgentNotifications) {
              void window.termi.app.notify({
                title: `Termi · ${prev.agentName}`,
                body: classified.summary,
              });
            }
          }
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: { ...existing, status: 'exited', exitCode },
            },
            agentSessions: nextAgentSessions,
          };
        });
      });

      window.termi.app.onSystemResume(() => {
        const state = get();
        for (const sess of Object.values(state.sessions)) {
          if (!sess.sshContext) continue;
          let sm = sshStateMachines.get(sess.sessionId);
          if (!sm) {
            sm = new ResilientSessionStateMachine();
            sshStateMachines.set(sess.sessionId, sm);
          }
          const resumeCheck = sm.onSystemResume();
          set((s) => {
            const cur = s.sessions[sess.sessionId];
            if (!cur?.sshContext) return s;
            return {
              sessions: {
                ...s.sessions,
                [sess.sessionId]: {
                  ...cur,
                  sshContext: { ...cur.sshContext, connectionState: resumeCheck.state },
                },
              },
            };
          });
          if (resumeCheck.shouldProbeReconnect && sess.status === 'exited') {
            void get().reconnectSshSession(sess.sessionId);
          }
        }
      });

      window.termi.app.onSystemThemeChanged(({ appearance }) => {
        set({ systemAppearance: appearance });
        const st = get();
        const nextTheme = resolveThemeFromState(st);
        applyThemeCssVariables(nextTheme, st.settings, st.hibernation);
        terminalManager.applyThemeAndSettings(nextTheme, st.settings, st.themes);
      });

      window.termi.app.onPowerStateChanged((powerState) => {
        const st = get();
        const hibernation = computeHibernationFromState(powerState, st.settings);
        set({ powerState, hibernation });
        const nextTheme = resolveThemeFromState(get());
        applyThemeCssVariables(nextTheme, st.settings, hibernation);
        terminalManager.setHibernated(hibernation.hibernated);
      });

      window.termi.app.onCliAction(({ actions }) => {
        void get().executeCliActions(actions);
      });

      window.termi.app.onQuitPrompt(({ activeSessionCount }) => {
        set({ pendingQuitPrompt: { activeSessionCount } });
      });

      window.termi.pty.onHostState((hostStatus) => {
        set({ ptyHostStatus: hostStatus });
        const curLocale = get().settings.locale ?? 'en';
        if (hostStatus.state === 'crashed') {
          set({
            statusBanner:
              curLocale === 'vi'
                ? 'Tiến trình PTY Host đã thoát bất ngờ. Nội dung hiển thị cũ vẫn được giữ nguyên; mở tab mới để khởi chạy lại Host.'
                : 'The PTY Host exited unexpectedly. Existing screen text is preserved; open a new tab to start a fresh host.',
          });
        } else if (hostStatus.state === 'fallback' && hostStatus.fallbackReason && !hostStatus.fallbackReason.includes('not found')) {
          set({
            statusBanner:
              curLocale === 'vi'
                ? `Không thể dùng PTY Host độc lập (${hostStatus.fallbackReason}); đang chạy chế độ dự phòng nội tiến trình.`
                : `PTY Host unavailable (${hostStatus.fallbackReason}); running in-process fallback.`,
          });
        }
      });

      void window.termi.pty
        .getHostStatus()
        .then((s) => set({ ptyHostStatus: s }))
        .catch(() => {});

      window.termi.mcpGateway.onStateChanged((mcpState) => {
        set({ mcpGatewayState: mcpState });
        void window.termi.mcpGateway
          .getAudit()
          .then((res) => set({ mcpGatewayAudit: res.records }))
          .catch(() => {});
      });

      void window.termi.mcpGateway
        .getState()
        .then((mcpState) => set({ mcpGatewayState: mcpState }))
        .catch(() => {});

      void window.termi.mcpGateway
        .getAudit()
        .then((res) => set({ mcpGatewayAudit: res.records }))
        .catch(() => {});

      window.termi.window.onMaximizedChanged(({ isMaximized }) => {
        set({ isMaximized });
      });

      window.termi.window.onTabTransferredIn((payload) => {
        get().receiveTransferredTab(payload);
      });

      window.termi.window.onWindowListChanged(({ windows }) => {
        set({ openWindows: windows });
      });

      window.termi.settings.onSettingsSynced(({ settings: synced }) => {
        const stPrev = get();
        const hibernation = computeHibernationFromState(stPrev.powerState, synced);
        set({ settings: synced, hibernation });
        const st = get();
        const nextTheme = resolveThemeFromState(st);
        applyThemeCssVariables(nextTheme, synced, hibernation);
        terminalManager.setHibernated(hibernation.hibernated);
        terminalManager.applyThemeAndSettings(nextTheme, synced, st.themes);
        void st.refreshProfiles();
      });
    }

    // 1. Handle any pending tab transferred into this newly spawned window
    if (winCtx?.pendingTransferredTabs && winCtx.pendingTransferredTabs.length > 0) {
      set({ initialized: true });
      for (const transferred of winCtx.pendingTransferredTabs) {
        get().receiveTransferredTab(transferred);
      }
      return;
    }

    // 1b. Durable session reattach after renderer reload/crash when enabled
    if (!winCtx?.skipInitialRestore && settings.terminal.durableSessions) {
      try {
        const live = await window.termi.pty.list();
        if (live.sessions.length > 0 && get().tabs.length === 0) {
          const reattachedSessions: Record<string, TerminalSessionInfo> = {};
          const reattachedTabs: WorkspaceTab[] = [];
          for (const s of live.sessions) {
            const res = await window.termi.pty.reattach(s.sessionId);
            if (!res.ok || !res.session) continue;
            reattachedSessions[s.sessionId] = res.session;
            if (res.replayBase64) {
              try {
                const raw = atob(res.replayBase64);
                const bytes = new Uint8Array(raw.length);
                for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
                terminalManager.writeData(s.sessionId, bytes);
              } catch {
                // Ignore corrupt replay chunk
              }
            }
            const leaf = createLeafPane(s.sessionId, res.session.profileId);
            const tabId = nextClientId('tab');
            reattachedTabs.push({
              id: tabId,
              title: res.session.sshContext ? `SSH: ${res.session.sshContext.host}` : res.session.shellName,
              customTitle: Boolean(res.session.sshContext),
              tabColor: null,
              root: leaf,
              activePaneId: leaf.id,
              createdAt: res.session.createdAt,
            });
          }
          if (reattachedTabs.length > 0) {
            const loc = get().settings.locale ?? 'en';
            set({
              tabs: reattachedTabs,
              tabMruOrder: reattachedTabs.map((t) => t.id),
              activeTabId: reattachedTabs[0].id,
              sessions: reattachedSessions,
              initialized: true,
              statusBanner:
                loc === 'vi'
                  ? `Đã nối lại ${reattachedTabs.length} phiên terminal đang chạy từ tiến trình PTY Host độc lập.`
                  : `Reattached ${reattachedTabs.length} live terminal session(s) from the independent PTY Host.`,
            });
            return;
          }
        }
      } catch {
        // Fallback to standard workspace restore
      }
    }

    // 2. Handle any CLI actions passed on launch (e.g. `termi -d C:\Projects`)
    if (winCtx?.pendingCliActions && winCtx.pendingCliActions.length > 0) {
      set({ initialized: true });
      await get().executeCliActions(winCtx.pendingCliActions);
      if (get().tabs.length === 0) {
        await get().createTab();
      }
      return;
    }

    // 3. Restore workspace layout (and optional redacted buffer snapshot) when enabled
    const startupMode = settings.terminal.startupBehavior ?? (settings.terminal.restoreLayoutOnLaunch ? 'restore-layout' : 'fresh');
    const shouldRestore =
      !winCtx?.skipInitialRestore &&
      settings.terminal.restoreLayoutOnLaunch &&
      startupMode !== 'fresh';
    const restoreBuffers = startupMode === 'restore-layout-and-buffer';
    const persisted = layoutRes.layout;

    if (shouldRestore && persisted && persisted.tabs.length > 0 && shellsRes.profiles.length > 0) {
      const validIds = new Set(shellsRes.profiles.map((p) => p.id));
      const restoredSessions: Record<string, TerminalSessionInfo> = {};
      const restoredTabs: WorkspaceTab[] = [];

      for (const savedTab of persisted.tabs.slice(0, 8)) {
        try {
          const root = await hydratePersistedPaneNode(
            savedTab.root,
            validIds,
            restoredSessions,
            settings.terminal.shellIntegrationEnabled,
            restoreBuffers
          );
          const leaves = collectLeafPanes(root);
          const activePaneId = leaves.some((l) => l.id === savedTab.activePaneId)
            ? savedTab.activePaneId
            : leaves[0].id;
          restoredTabs.push({
            id: savedTab.id,
            title: savedTab.title,
            customTitle: savedTab.customTitle,
            tabColor: savedTab.tabColor ?? null,
            root,
            activePaneId,
            createdAt: Date.now(),
          });
        } catch {
          // Skip broken tab entry cleanly
        }
      }

      if (restoredTabs.length > 0) {
        const activeTabId = restoredTabs.some((t) => t.id === persisted.activeTabId)
          ? persisted.activeTabId
          : restoredTabs[0].id;
        set({
          tabs: restoredTabs,
          tabMruOrder: restoredTabs.map((t) => t.id),
          activeTabId,
          sessions: restoredSessions,
          initialized: true,
        });
        return;
      }
    }

    set({ initialized: true });
    await get().createTab();
    try {
      const diag = await window.termi.diagnostics.getMetrics();
      if (diag.pty.conptyFallbackReason) {
        const locale = get().settings.locale ?? 'en';
        get().setStatusBanner(
          UI_MESSAGES[locale].common.conptyFallbackBanner.replace(
            '{reason}',
            diag.pty.conptyFallbackReason
          )
        );
      }
    } catch {
      // Non-fatal diagnostics check
    }
  },

  createTab: async (options) => {
    const state = get();
    const chosenProfile = options?.profileId
      ? state.profiles.find(
          (p) =>
            p.id === options.profileId ||
            p.name.toLowerCase() === options.profileId!.toLowerCase()
        )
      : state.profiles.find((p) => p.id === state.settings.terminal.defaultProfileId) ??
        state.profiles.find((p) => p.isDefault);

    // If profile requests elevation and current window is unelevated, spawn dedicated elevated window
    if (chosenProfile?.elevate && !state.isElevated && state.appInfo?.platform === 'win32') {
      await get().launchElevated({ profileId: chosenProfile.id, cwd: options?.cwd });
      return;
    }

    const grid = terminalManager.estimateGridForContainer(state.settings);
    const { session } = await window.termi.pty.create({
      profileId: options?.profileId,
      cwd: options?.cwd,
      cols: grid.cols,
      rows: grid.rows,
      shellIntegration: state.settings.terminal.shellIntegrationEnabled,
      command: options?.command,
      sshContext: options?.sshContext,
    });
    if (options?.sshContext) {
      sshStateMachines.set(session.sessionId, new ResilientSessionStateMachine());
    }

    const leaf = createLeafPane(session.sessionId, session.profileId);
    const tabId = nextClientId('tab');
    const profileOv = state.settings.profileOverrides?.[session.profileId];
    const newTab: WorkspaceTab = {
      id: tabId,
      title: options?.title || session.shellName,
      customTitle: Boolean(options?.title),
      tabColor: options?.tabColor !== undefined ? options.tabColor : (profileOv?.tabColor ?? null),
      root: leaf,
      activePaneId: leaf.id,
      createdAt: Date.now(),
    };

    set((s) => ({
      tabs: [...s.tabs, newTab],
      tabMruOrder: [tabId, ...s.tabMruOrder.filter((id) => id !== tabId)],
      activeTabId: tabId,
      activeView: 'terminal',
      sessions: { ...s.sessions, [session.sessionId]: session },
    }));
    scheduleWorkspaceSave(get);
  },

  closeTab: async (tabId) => {
    const state = get();
    const target = state.tabs.find((t) => t.id === tabId);
    if (!target) return;

    const leaves = collectLeafPanes(target.root);
    for (const leaf of leaves) {
      await window.termi.pty.kill(leaf.sessionId);
      terminalManager.dispose(leaf.sessionId);
      commandBufferTracker.dispose(leaf.sessionId);
      useIntelliSenseStore.getState().dismiss(leaf.sessionId);
    }

    const remainingTabs = state.tabs.filter((t) => t.id !== tabId);
    const pruned = pruneClosedSessionState(
      state,
      leaves.map((l) => l.sessionId)
    );

    if (remainingTabs.length === 0) {
      set({
        tabs: [],
        tabMruOrder: [],
        activeTabId: null,
        ...pruned,
        searchOpenSessionId: null,
        markMode: INITIAL_MARK_MODE,
      });
      await get().createTab();
      return;
    }

    const nextMru = state.tabMruOrder.filter((id) => id !== tabId);
    const nextActiveTabId =
      state.activeTabId === tabId
        ? nextMru[0] ?? remainingTabs[remainingTabs.length - 1].id
        : state.activeTabId;

    set({
      tabs: remainingTabs,
      tabMruOrder: nextMru,
      activeTabId: nextActiveTabId,
      ...pruned,
      searchOpenSessionId: null,
      markMode: INITIAL_MARK_MODE,
    });
    scheduleWorkspaceSave(get);
  },

  closeOtherTabs: async (tabId) => {
    const others = get().tabs.filter((t) => t.id !== tabId).map((t) => t.id);
    for (const id of others) {
      await get().closeTab(id);
    }
  },

  closeTabsToRight: async (tabId) => {
    const tabs = get().tabs;
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const toRight = tabs.slice(idx + 1).map((t) => t.id);
    for (const id of toRight) {
      await get().closeTab(id);
    }
  },

  duplicateTab: async (tabId) => {
    const state = get();
    const tab = state.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const activeLeaf = findLeafById(tab.root, tab.activePaneId) ?? collectLeafPanes(tab.root)[0];
    const sess = activeLeaf ? state.sessions[activeLeaf.sessionId] : undefined;
    await get().createTab({
      profileId: activeLeaf?.profileId,
      cwd: sess?.cwd,
      tabColor: tab.tabColor,
    });
  },

  reorderTabs: (fromIndex, toIndex) => {
    set((s) => {
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= s.tabs.length ||
        toIndex >= s.tabs.length ||
        fromIndex === toIndex
      ) {
        return s;
      }
      const next = [...s.tabs];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return { tabs: next };
    });
    scheduleWorkspaceSave(get);
  },

  renameTab: (tabId, title) => {
    const clean = title.trim().slice(0, 80);
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId
          ? { ...t, title: clean || t.title, customTitle: Boolean(clean) }
          : t
      ),
    }));
    persistWorkspaceLayoutNow(get);
  },

  setTabColor: (tabId, color) => {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, tabColor: color } : t)),
    }));
    scheduleWorkspaceSave(get);
  },

  setActiveTab: (tabId) => {
    useIntelliSenseStore.getState().dismiss();
    set((s) => {
      const nextAttention = { ...s.tabAttention };
      delete nextAttention[tabId];
      return {
        activeTabId: tabId,
        activeView: 'terminal',
        searchOpenSessionId: null,
        markMode: INITIAL_MARK_MODE,
        tabAttention: nextAttention,
        tabMruOrder: [tabId, ...s.tabMruOrder.filter((id) => id !== tabId)],
      };
    });
    scheduleWorkspaceSave(get);
    const tab = get().tabs.find((t) => t.id === tabId);
    if (tab) {
      const leaf = findLeafById(tab.root, tab.activePaneId);
      if (leaf) {
        requestAnimationFrame(() => {
          terminalManager.fit(leaf.sessionId);
          terminalManager.focus(leaf.sessionId);
        });
      }
    }
  },

  cycleTab: (delta) => {
    const { tabs, activeTabId } = get();
    if (tabs.length <= 1) return;
    const idx = tabs.findIndex((t) => t.id === activeTabId);
    const nextIdx = (idx + delta + tabs.length) % tabs.length;
    get().setActiveTab(tabs[nextIdx].id);
  },

  focusPane: (tabId, paneId) => {
    set((s) => ({
      activeTabId: tabId,
      markMode: INITIAL_MARK_MODE,
      tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, activePaneId: paneId } : t)),
    }));
    const tab = get().tabs.find((t) => t.id === tabId);
    const leaf = tab ? findLeafById(tab.root, paneId) : null;
    if (leaf) {
      requestAnimationFrame(() => terminalManager.focus(leaf.sessionId));
    }
  },

  focusAdjacentPane: (delta) => {
    const tab = get().getActiveTab();
    if (!tab) return;
    const nextId = getAdjacentLeafId(tab.root, tab.activePaneId, delta);
    if (nextId) {
      get().focusPane(tab.id, nextId);
    }
  },

  splitActivePane: async (direction, profileId, opts) => {
    const state = get();
    const tab = state.getActiveTab();
    if (!tab) {
      await get().createTab({ profileId, cwd: opts?.cwd, command: opts?.command });
      return;
    }

    const activeLeaf = findLeafById(tab.root, tab.activePaneId) ?? collectLeafPanes(tab.root)[0];
    const activeSession = activeLeaf ? state.sessions[activeLeaf.sessionId] : undefined;

    const fallbackGrid = terminalManager.estimateGridForContainer(state.settings);
    const curCols = activeSession?.cols ?? fallbackGrid.cols;
    const curRows = activeSession?.rows ?? fallbackGrid.rows;
    const splitCols = direction === 'vertical' ? Math.max(20, Math.floor(curCols / 2)) : curCols;
    const splitRows = direction === 'horizontal' ? Math.max(6, Math.floor((curRows - 2) / 2)) : curRows;

    const { session } = await window.termi.pty.create({
      profileId: profileId ?? activeLeaf?.profileId,
      cwd: opts?.cwd ?? activeSession?.cwd,
      cols: splitCols,
      rows: splitRows,
      shellIntegration: state.settings.terminal.shellIntegrationEnabled,
      command: opts?.command,
    });

    const newLeaf = createLeafPane(session.sessionId, session.profileId) as Extract<
      PaneNode,
      { type: 'leaf' }
    >;

    set((s) => ({
      sessions: { ...s.sessions, [session.sessionId]: session },
      tabs: s.tabs.map((t) => {
        if (t.id !== tab.id) return t;
        const nextRoot = splitPaneNode(t.root, activeLeaf.id, direction, newLeaf, opts?.ratio ?? 0.5);
        return {
          ...t,
          root: nextRoot,
          activePaneId: newLeaf.id,
          zoomedPaneId: null,
        };
      }),
    }));
    scheduleWorkspaceSave(get);
  },

  closePane: async (tabId, paneId) => {
    const state = get();
    const tab = state.tabs.find((t) => t.id === tabId);
    if (!tab) return;

    const leaf = findLeafById(tab.root, paneId);
    if (!leaf) return;

    const leaves = collectLeafPanes(tab.root);
    if (leaves.length <= 1) {
      await get().closeTab(tabId);
      return;
    }

    await window.termi.pty.kill(leaf.sessionId);
    terminalManager.dispose(leaf.sessionId);
    commandBufferTracker.dispose(leaf.sessionId);
    useIntelliSenseStore.getState().dismiss(leaf.sessionId);

    const nextRoot = removePaneNode(tab.root, paneId);
    if (!nextRoot) {
      await get().closeTab(tabId);
      return;
    }

    const remainingLeaves = collectLeafPanes(nextRoot);
    const nextActivePaneId =
      tab.activePaneId === paneId ? remainingLeaves[0].id : tab.activePaneId;

    set((s) => ({
      ...pruneClosedSessionState(s, [leaf.sessionId]),
      tabs: s.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              root: nextRoot,
              activePaneId: nextActivePaneId,
              zoomedPaneId: t.zoomedPaneId === paneId ? null : t.zoomedPaneId,
            }
          : t
      ),
    }));
    scheduleWorkspaceSave(get);
  },

  setSplitRatio: (tabId, splitId, ratio) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tabId ? { ...t, root: updateSplitRatio(t.root, splitId, ratio) } : t
      ),
    }));
    scheduleWorkspaceSave(get);
  },

  togglePaneZoom: (tabId) => {
    set((s) => {
      const targetId = tabId ?? s.activeTabId;
      return {
        tabs: s.tabs.map((t) => {
          if (t.id !== targetId) return t;
          if (collectLeafPanes(t.root).length <= 1) return { ...t, zoomedPaneId: null };
          return {
            ...t,
            zoomedPaneId: t.zoomedPaneId ? null : t.activePaneId,
          };
        }),
      };
    });
    const activeLeaf = get().getActiveLeaf();
    if (activeLeaf) {
      requestAnimationFrame(() => terminalManager.fit(activeLeaf.sessionId));
    }
  },

  resizeActivePane: (dir) => {
    const tab = get().getActiveTab();
    if (!tab) return;
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tab.id ? { ...t, root: resizePaneInDirection(t.root, t.activePaneId, dir) } : t
      ),
    }));
    scheduleWorkspaceSave(get);
  },

  swapActivePane: () => {
    const tab = get().getActiveTab();
    if (!tab) return;
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tab.id ? { ...t, root: swapPaneWithNeighbor(t.root, t.activePaneId) } : t
      ),
    }));
    scheduleWorkspaceSave(get);
  },

  duplicateActivePane: async () => {
    await get().splitActivePane('vertical');
  },

  moveActivePaneToNewTab: () => {
    const state = get();
    const tab = state.getActiveTab();
    if (!tab) return;
    const leaves = collectLeafPanes(tab.root);
    if (leaves.length <= 1) return;
    const leaf = findLeafById(tab.root, tab.activePaneId);
    if (!leaf) return;

    const remainingRoot = removePaneNode(tab.root, leaf.id);
    if (!remainingRoot) return;
    const remainingLeaves = collectLeafPanes(remainingRoot);
    const sess = state.sessions[leaf.sessionId];
    const newTabId = nextClientId('tab');
    const newTab: WorkspaceTab = {
      id: newTabId,
      title: sess?.shellName ?? 'Terminal',
      root: leaf,
      activePaneId: leaf.id,
      createdAt: Date.now(),
    };

    set((s) => ({
      tabs: [
        ...s.tabs.map((t) =>
          t.id === tab.id
            ? {
                ...t,
                root: remainingRoot,
                activePaneId: remainingLeaves[0].id,
                zoomedPaneId: null,
              }
            : t
        ),
        newTab,
      ],
      activeTabId: newTabId,
      tabMruOrder: [newTabId, ...s.tabMruOrder],
    }));
    scheduleWorkspaceSave(get);
  },

  toggleReadOnlyPane: (tabId, paneId) => {
    const state = get();
    const tab = tabId ? state.tabs.find((t) => t.id === tabId) : state.getActiveTab();
    if (!tab) return;
    const targetPaneId = paneId ?? tab.activePaneId;
    const leaf = findLeafById(tab.root, targetPaneId);
    if (!leaf) return;
    const nextReadOnly = !leaf.readOnly;
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === tab.id ? { ...t, root: setPaneReadOnly(t.root, targetPaneId, nextReadOnly) } : t
      ),
    }));
    get().setStatusBanner(
      nextReadOnly ? 'Pane locked in Read-Only mode.' : 'Pane unlocked for keyboard input.'
    );
  },

  toggleBroadcastInput: (tabId) => {
    const state = get();
    const targetId = tabId ?? state.activeTabId;
    if (!targetId) return;
    let enabled = false;
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== targetId) return t;
        enabled = !t.broadcastInput;
        return { ...t, broadcastInput: enabled };
      }),
    }));
    get().setStatusBanner(
      enabled
        ? 'Broadcast Input ACTIVE: typing sends keystrokes to all unlocked panes in this tab.'
        : 'Broadcast Input disabled.'
    );
  },

  createNewWindow: async (opts) => {
    await window.termi.window.create(opts);
  },

  renameCurrentWindow: async (name) => {
    const res = await window.termi.window.rename(name);
    if (res.ok) {
      set({ windowName: res.name });
    }
  },

  transferTabToWindow: async (tabId, targetWindowId) => {
    const state = get();
    const tab = state.tabs.find((t) => t.id === tabId);
    if (!tab) return;

    const leaves = collectLeafPanes(tab.root);
    const tabSessions: Record<string, TerminalSessionInfo> = {};
    const bufferSnapshots: Record<string, string> = {};
    for (const leaf of leaves) {
      const sess = state.sessions[leaf.sessionId];
      if (sess) tabSessions[leaf.sessionId] = sess;
      const snap = terminalManager.getBufferText(leaf.sessionId, 80);
      if (snap) bufferSnapshots[leaf.sessionId] = snap;
    }

    const res = await window.termi.window.transferTab(targetWindowId, {
      tab,
      sessions: tabSessions,
      bufferSnapshots,
    });
    if (!res.ok) {
      state.setStatusBanner(res.error ?? 'Failed to transfer tab.');
      return;
    }

    // Dispose ONLY local xterm UI instances — NEVER kill the live PTYs (they now belong to target window!)
    for (const leaf of leaves) {
      terminalManager.dispose(leaf.sessionId);
      commandBufferTracker.dispose(leaf.sessionId);
      useIntelliSenseStore.getState().dismiss(leaf.sessionId);
    }

    const remainingTabs = state.tabs.filter((t) => t.id !== tabId);
    const nextSessions = { ...state.sessions };
    for (const leaf of leaves) {
      delete nextSessions[leaf.sessionId];
    }

    if (remainingTabs.length === 0) {
      set({ tabs: [], tabMruOrder: [], activeTabId: null, sessions: nextSessions });
      await window.termi.window.close();
      return;
    }

    set({
      tabs: remainingTabs,
      tabMruOrder: state.tabMruOrder.filter((id) => id !== tabId),
      activeTabId: state.activeTabId === tabId ? remainingTabs[0].id : state.activeTabId,
      sessions: nextSessions,
    });
    persistWorkspaceLayoutNow(get);
  },

  receiveTransferredTab: (payload) => {
    const { tab, sessions: incomingSessions, bufferSnapshots } = payload;
    if (bufferSnapshots) {
      for (const [sid, text] of Object.entries(bufferSnapshots)) {
        if (text.trim()) {
          terminalManager.replayRestoredSnapshot(sid, text.split('\n').slice(-60));
        }
      }
    }
    set((s) => ({
      tabs: [...s.tabs.filter((t) => t.id !== tab.id), tab],
      tabMruOrder: [tab.id, ...s.tabMruOrder.filter((id) => id !== tab.id)],
      activeTabId: tab.id,
      activeView: 'terminal',
      sessions: { ...s.sessions, ...incomingSessions },
    }));
    scheduleWorkspaceSave(get);
  },

  toggleQuakeMode: async () => {
    await window.termi.window.toggleQuake();
  },

  launchElevated: async (opts) => {
    const activeSess = get().getActiveSession();
    const res = await window.termi.app.launchElevated({
      profileId: opts?.profileId ?? activeSess?.profileId,
      cwd: opts?.cwd ?? activeSess?.cwd,
    });
    if (!res.ok) {
      get().setStatusBanner(res.error ?? 'Elevated launch cancelled.');
    } else {
      get().setStatusBanner('Launched dedicated Administrator Termi window.');
    }
  },

  executeCliActions: async (actions) => {
    for (const action of actions) {
      if (action.type === 'new-tab') {
        await get().createTab({
          profileId: action.profile,
          cwd: action.cwd,
          title: action.title,
          tabColor: action.tabColor,
          command: action.command,
        });
      } else if (action.type === 'split-pane') {
        await get().splitActivePane(action.direction, action.profile, {
          cwd: action.cwd,
          ratio: action.size,
          command: action.command,
        });
      } else if (action.type === 'focus-tab') {
        const tabs = get().tabs;
        if (action.targetIndex !== undefined && tabs[action.targetIndex]) {
          get().setActiveTab(tabs[action.targetIndex].id);
        } else if (action.next) {
          get().cycleTab(1);
        } else if (action.previous) {
          get().cycleTab(-1);
        }
      } else if (action.type === 'quake') {
        await get().toggleQuakeMode();
      }
    }
  },

  toggleMarkMode: () => {
    const state = get();
    if (state.markMode.active) {
      state.exitMarkMode();
      return;
    }
    const activeLeaf = state.getActiveLeaf();
    if (!activeLeaf) return;
    const metrics = terminalManager.getBufferMetrics(activeLeaf.sessionId);
    if (!metrics) return;
    useIntelliSenseStore.getState().dismiss(activeLeaf.sessionId);
    set({
      markMode: {
        active: true,
        sessionId: activeLeaf.sessionId,
        cursor: {
          line: Math.min(metrics.totalLines - 1, metrics.baseY + metrics.cursorY),
          col: metrics.cursorX,
        },
        anchor: null,
      },
    });
  },

  exitMarkMode: () => {
    const sid = get().markMode.sessionId;
    set({ markMode: INITIAL_MARK_MODE });
    if (sid) {
      requestAnimationFrame(() => terminalManager.focus(sid));
    }
  },

  handleMarkModeKey: (ev) => {
    const state = get();
    const mm = state.markMode;
    if (!mm.active || !mm.sessionId) return false;
    const sid = mm.sessionId;
    const metrics = terminalManager.getBufferMetrics(sid);
    if (!metrics) return false;

    if (ev.key === 'Escape') {
      state.exitMarkMode();
      return true;
    }

    if (
      ev.key === 'Enter' ||
      ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'c')
    ) {
      const selected = extractMarkedText(
        mm,
        (l) => terminalManager.getLineText(sid, l),
        state.settings.terminal.trimTrailingWhitespaceOnCopy
      );
      if (selected) {
        void navigator.clipboard.writeText(selected);
        state.setStatusBanner(`Copied ${selected.length} chars from Mark Mode.`);
      }
      state.exitMarkMode();
      return true;
    }

    let move: MarkMoveKind | null = null;
    if (ev.key === 'ArrowLeft') move = ev.ctrlKey ? 'wordLeft' : 'left';
    else if (ev.key === 'ArrowRight') move = ev.ctrlKey ? 'wordRight' : 'right';
    else if (ev.key === 'ArrowUp') move = 'up';
    else if (ev.key === 'ArrowDown') move = 'down';
    else if (ev.key === 'Home') move = 'home';
    else if (ev.key === 'End') move = 'end';
    else if (ev.key === 'PageUp') move = 'pageUp';
    else if (ev.key === 'PageDown') move = 'pageDown';

    if (!move) return true; // Swallow typing keys while Mark Mode is active

    const next = moveMarkCursor(mm, move, {
      extending: ev.shiftKey,
      cols: metrics.cols,
      rows: metrics.rows,
      totalLines: metrics.totalLines,
      getLineText: (l) => terminalManager.getLineText(sid, l),
    });

    // Keep mark cursor scrolled in view
    if (next.cursor.line < metrics.viewportY) {
      terminalManager.scrollToLine(sid, next.cursor.line);
    } else if (next.cursor.line >= metrics.viewportY + metrics.rows) {
      terminalManager.scrollToLine(sid, next.cursor.line - metrics.rows + 1);
    }

    set({ markMode: next });
    return true;
  },

  jumpToPromptMark: (direction) => {
    const sess = get().getActiveSession();
    if (!sess) return;
    const jumped = terminalManager.jumpToCommandMark(sess.sessionId, direction);
    if (!jumped) {
      get().setStatusBanner('No OSC 133 command marks recorded yet in this session.');
    }
  },

  copyLastCommandOutput: async () => {
    const sess = get().getActiveSession();
    if (!sess) return false;
    const output = terminalManager.getLastCommandOutput(sess.sessionId);
    if (!output) return false;
    await navigator.clipboard.writeText(output);
    get().setStatusBanner('Copied last command output to clipboard.');
    return true;
  },

  exportActiveBuffer: async () => {
    const sess = get().getActiveSession();
    if (!sess) return;
    const content = terminalManager.getFullBufferText(sess.sessionId);
    const res = await window.termi.app.exportBuffer({
      defaultFileName: `termi-${sess.shellKind}-${Date.now()}.log`,
      content,
    });
    if (res.ok && res.filePath) {
      get().setStatusBanner(`Exported buffer to ${res.filePath}`);
    }
  },

  zoomActiveFont: (action) => {
    const sess = get().getActiveSession();
    if (!sess) return;
    const nextSize = terminalManager.zoomPaneFont(sess.sessionId, action);
    if (nextSize !== null) {
      get().setStatusBanner(`Terminal font size: ${nextSize}px`);
    }
  },

  confirmMultiLinePaste: () => {
    const pending = get().pendingMultiLinePaste;
    set({ pendingMultiLinePaste: null });
    if (pending) {
      terminalManager.pasteText(pending.sessionId, pending.text, true);
      terminalManager.focus(pending.sessionId);
    }
  },

  cancelMultiLinePaste: () => {
    const pending = get().pendingMultiLinePaste;
    set({ pendingMultiLinePaste: null });
    if (pending) {
      terminalManager.focus(pending.sessionId);
    }
  },

  resolveQuitPrompt: async (action, rememberChoice) => {
    set({ pendingQuitPrompt: null });
    await window.termi.app.resolveQuitPolicy({ action, rememberChoice });
  },

  refreshMcpGateway: async () => {
    try {
      const [st, aud] = await Promise.all([
        window.termi.mcpGateway.getState(),
        window.termi.mcpGateway.getAudit(),
      ]);
      set({ mcpGatewayState: st, mcpGatewayAudit: aud.records });
    } catch {
      // Non-fatal
    }
  },

  setMcpGatewayEnabled: async (req) => {
    const st = await window.termi.mcpGateway.setEnabled(req);
    set({ mcpGatewayState: st });
  },

  upsertMcpAgent: async (req) => {
    const res = await window.termi.mcpGateway.upsertAgent(req);
    set({ mcpGatewayState: res.state });
  },

  deleteMcpAgent: async (agentId) => {
    const res = await window.termi.mcpGateway.deleteAgent(agentId);
    set({ mcpGatewayState: res.state });
  },

  rotateMcpToken: async (agentId) => {
    const res = await window.termi.mcpGateway.rotateToken({ agentId });
    set({ mcpGatewayState: res.state });
  },

  resolveMcpApproval: async (req) => {
    const res = await window.termi.mcpGateway.resolveApproval(req);
    set({ mcpGatewayState: res.state });
    try {
      const aud = await window.termi.mcpGateway.getAudit();
      set({ mcpGatewayAudit: aud.records });
    } catch {
      // Non-fatal
    }
    return { ok: res.ok, error: res.error };
  },

  clearMcpAudit: async () => {
    const res = await window.termi.mcpGateway.clearAudit();
    set({ mcpGatewayAudit: res.records });
    void window.termi.mcpGateway
      .getState()
      .then((st) => set({ mcpGatewayState: st }))
      .catch(() => {});
  },

  approveOsc52Read: async () => {
    const pending = get().pendingOsc52Read;
    set({ pendingOsc52Read: null });
    if (!pending) return;
    try {
      const res = await window.termi.app.readClipboard({ source: 'osc52' });
      if (res.ok === false) {
        get().setStatusBanner(`Blocked OSC 52 clipboard read (${res.reason ?? 'denied'}).`);
        terminalManager.focus(pending.sessionId);
        return;
      }
      terminalManager.sendOsc52ReadResponse(pending.sessionId, pending.selection, res.text ?? '');
      terminalManager.focus(pending.sessionId);
    } catch {
      get().setStatusBanner('Failed to read clipboard for OSC 52 request.');
    }
  },

  denyOsc52Read: () => {
    const pending = get().pendingOsc52Read;
    set({ pendingOsc52Read: null });
    if (pending) {
      terminalManager.focus(pending.sessionId);
    }
  },

  updateSettings: async (patch) => {
    const prevThemeId = get().settings.themeId;
    const { settings } = await window.termi.settings.update(patch);
    const hibernation = computeHibernationFromState(get().powerState, settings);
    set((s) => ({
      settings,
      hibernation,
      ...(patch.themeId && patch.themeId !== prevThemeId
        ? { previousThemeId: prevThemeId }
        : { previousThemeId: s.previousThemeId }),
    }));
    const nextTheme = resolveThemeFromState(get());
    applyThemeCssVariables(nextTheme, settings, hibernation);
    terminalManager.setHibernated(hibernation.hibernated);
    terminalManager.applyThemeAndSettings(nextTheme, settings, get().themes);
    syncScheduledAppearanceTimer(get);
    if (patch.profileOverrides !== undefined) {
      await get().refreshProfiles();
    }
  },

  resetSettings: async () => {
    const { settings } = await window.termi.settings.reset();
    const hibernation = computeHibernationFromState(get().powerState, settings);
    set({ settings, hibernation, previewThemeId: null });
    const nextTheme = resolveThemeFromState(get());
    applyThemeCssVariables(nextTheme, settings, hibernation);
    terminalManager.setHibernated(hibernation.hibernated);
    terminalManager.applyThemeAndSettings(nextTheme, settings, get().themes);
    syncScheduledAppearanceTimer(get);
    await get().refreshProfiles();
  },

  refreshProfiles: async () => {
    const res = await window.termi.shells.discover();
    set({ profiles: res.profiles });
  },

  setPreviewThemeId: (themeId) => {
    set({ previewThemeId: themeId });
    const state = get();
    const nextTheme = resolveThemeFromState(state);
    applyThemeCssVariables(nextTheme, state.settings);
    terminalManager.applyThemeAndSettings(nextTheme, state.settings, state.themes);
  },

  importThemeJson: async (rawJson) => {
    const res = await window.termi.themes.importTheme(rawJson);
    if (res.ok) {
      const { themes } = await window.termi.themes.list();
      set({ themes });
      if (res.theme) {
        await get().updateSettings({
          appearanceMode: res.theme.appearance,
          themeId: res.theme.meta.id,
        });
      }
    }
    return { ok: res.ok, errors: res.errors, warnings: res.warnings };
  },

  importThemePackJson: async (rawJson) => {
    const prevSettings = get().settings;
    const res = await window.termi.themes.importThemePack(rawJson);
    if (res.ok && res.theme) {
      const { themes } = await window.termi.themes.list();
      set({
        themes,
        themePackRollback: {
          previousThemeId: prevSettings.themeId,
          settings: {
            appearanceMode: prevSettings.appearanceMode,
            themeId: prevSettings.themeId,
            ambient: prevSettings.ambient,
          },
        },
      });
      await get().updateSettings({
        appearanceMode: res.theme.appearance,
        themeId: res.theme.meta.id,
        ...(res.ambient ? { ambient: res.ambient } : {}),
      });
    }
    return { ok: res.ok, errors: res.errors, warnings: res.warnings };
  },

  rollbackThemePack: async () => {
    const rb = get().themePackRollback;
    if (!rb) return;
    set({ themePackRollback: null });
    await get().updateSettings(rb.settings);
  },

  deleteCustomTheme: async (themeId) => {
    await window.termi.themes.deleteCustomTheme(themeId);
    const [{ themes }, { settings }] = await Promise.all([
      window.termi.themes.list(),
      window.termi.settings.get(),
    ]);
    set({ themes, settings, previewThemeId: null });
    const nextTheme = resolveThemeFromState(get());
    applyThemeCssVariables(nextTheme, settings);
    terminalManager.applyThemeAndSettings(nextTheme, settings, themes);
  },

  setCommandPaletteOpen: (open) => {
    set({ commandPaletteOpen: open });
    if (!open && get().previewThemeId !== null) {
      get().setPreviewThemeId(null);
    }
  },
  setTabSwitcherOpen: (open) => set({ tabSwitcherOpen: open }),

  setSettingsOpen: (open, tab) => {
    set((s) => ({
      settingsOpen: open,
      settingsTab: tab ?? s.settingsTab,
      previewThemeId: open ? s.previewThemeId : null,
    }));
    if (!open) {
      const state = get();
      const theme = resolveThemeFromState(state);
      applyThemeCssVariables(theme, state.settings);
      terminalManager.applyThemeAndSettings(theme, state.settings, state.themes);
      const activeSess = state.getActiveSession();
      if (activeSess && state.activeView === 'terminal') {
        requestAnimationFrame(() => terminalManager.focus(activeSess.sessionId));
      }
    }
  },

  setSettingsJsonOpen: (open) => set({ settingsJsonOpen: open }),

  setActiveView: (view) => {
    useIntelliSenseStore.getState().dismiss();
    set({ activeView: view });
    if (view === 'terminal') {
      const activeSess = get().getActiveSession();
      if (activeSess) {
        requestAnimationFrame(() => {
          terminalManager.fit(activeSess.sessionId);
          terminalManager.focus(activeSess.sessionId);
        });
      }
    }
  },

  insertCommandIntoTerminal: (command) => {
    const state = get();
    const activeSess = state.getActiveSession();
    const clean = command.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return;
    set({ activeView: 'terminal' });
    if (activeSess && activeSess.status === 'running') {
      void window.termi.pty.write(activeSess.sessionId, clean);
      requestAnimationFrame(() => {
        terminalManager.fit(activeSess.sessionId);
        terminalManager.focus(activeSess.sessionId);
      });
    }
  },

  launchCommandInNewTab: async (command, cwd) => {
    const clean = command.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return;
    set({ activeView: 'terminal' });
    await get().createTab({ cwd });
    const activeSess = get().getActiveSession();
    if (activeSess) {
      setTimeout(() => {
        void window.termi.pty.write(activeSess.sessionId, clean);
        terminalManager.focus(activeSess.sessionId);
      }, 350);
    }
  },

  openSearchForActivePane: () => {
    const active = get().getActiveSession();
    if (!active) return;
    set({ searchOpenSessionId: active.sessionId });
  },

  closeSearch: () => {
    const sid = get().searchOpenSessionId;
    if (sid) {
      terminalManager.clearSearch(sid);
      terminalManager.focus(sid);
    }
    set({ searchOpenSessionId: null });
  },

  setStatusBanner: (msg) => {
    if (statusBannerTimer) clearTimeout(statusBannerTimer);
    set({ statusBanner: msg });
    if (msg) {
      statusBannerTimer = setTimeout(() => set({ statusBanner: null }), 3500);
    }
  },

  togglePaneBlockMode: (sessionId) => {
    set((s) => {
      const defaultBlocks = s.settings.terminal.defaultTerminalMode === 'blocks';
      const cur = s.paneBlockMode[sessionId] ?? defaultBlocks;
      return { paneBlockMode: { ...s.paneBlockMode, [sessionId]: !cur } };
    });
  },

  diagnoseBlockInErrorDoctor: (command, output, exitCode) => {
    const snippet = [command ? `$ ${command}` : '', output.slice(0, 2000)].filter(Boolean).join('\n');
    set({
      pendingErrorDoctor: { text: snippet || `Command exited with code ${exitCode ?? 1}`, exitCode },
      activeView: 'commands',
    });
  },

  clearPendingErrorDoctor: () => set({ pendingErrorDoctor: null }),

  loadWorkspacePresets: async () => {
    try {
      const res = await window.termi.workspace.listPresets();
      set({ workspacePresets: res.presets });
    } catch {
      // Non-fatal
    }
  },

  saveCurrentWorkspacePreset: async (name, startupCommand) => {
    const state = get();
    const cleanName = name.trim().slice(0, 80);
    if (!cleanName || state.tabs.length === 0) return;
    const fallbackCwd = state.appInfo?.defaultCwd || '';
    const preset: ProjectWorkspacePreset = {
      id: `preset_${Date.now().toString(36)}`,
      name: cleanName,
      projectDir: state.getActiveSession()?.cwd || fallbackCwd,
      createdAt: Date.now(),
      tabs: state.tabs.map((tab) => ({
        id: tab.id,
        title: tab.title,
        customTitle: tab.customTitle,
        tabColor: tab.tabColor ?? null,
        activePaneId: tab.activePaneId,
        root: serializePaneNode(tab.root, state.sessions, fallbackCwd),
      })),
      ...(startupCommand?.trim()
        ? { startupCommands: [{ tabIndex: 0, paneIndex: 0, command: startupCommand.trim() }] }
        : {}),
    };
    const res = await window.termi.workspace.savePreset(preset);
    if (res.ok) {
      set({ workspacePresets: res.presets });
      state.setStatusBanner(`Saved workspace preset "${cleanName}".`);
    }
  },

  deleteWorkspacePreset: async (id) => {
    const res = await window.termi.workspace.deletePreset(id);
    if (res.ok) {
      set({ workspacePresets: res.presets });
    }
  },

  launchWorkspacePreset: async (id, executeStartupCommands = false) => {
    const state = get();
    const preset = state.workspacePresets.find((p) => p.id === id);
    if (!preset || preset.tabs.length === 0) return;
    const validIds = new Set(state.profiles.map((p) => p.id));
    const newSessions: Record<string, TerminalSessionInfo> = {};
    const newTabs: WorkspaceTab[] = [];
    for (const savedTab of preset.tabs.slice(0, 8)) {
      const root = await hydratePersistedPaneNode(
        savedTab.root as PersistedPaneNode,
        validIds,
        newSessions,
        state.settings.terminal.shellIntegrationEnabled,
        false
      );
      const leaves = collectLeafPanes(root);
      const tabId = nextClientId('tab');
      newTabs.push({
        id: tabId,
        title: savedTab.title,
        customTitle: savedTab.customTitle,
        tabColor: savedTab.tabColor ?? null,
        root,
        activePaneId: leaves[0].id,
        createdAt: Date.now(),
      });
    }
    if (newTabs.length === 0) return;
    set((s) => ({
      tabs: [...s.tabs, ...newTabs],
      tabMruOrder: [...newTabs.map((t) => t.id), ...s.tabMruOrder],
      activeTabId: newTabs[0].id,
      activeView: 'terminal',
      sessions: { ...s.sessions, ...newSessions },
    }));
    if (executeStartupCommands && preset.startupCommands && preset.startupCommands.length > 0) {
      for (const sc of preset.startupCommands) {
        const targetTab = newTabs[sc.tabIndex];
        if (!targetTab) continue;
        const targetLeaf = collectLeafPanes(targetTab.root)[sc.paneIndex];
        if (!targetLeaf) continue;
        setTimeout(() => {
          void window.termi.pty.write(targetLeaf.sessionId, `${sc.command.replace(/[\r\n]+/g, ' ')}`);
        }, 450);
      }
    }
  },

  launchSshHost: async (hostProfile) => {
    let args: string[];
    try {
      args = buildSshConnectArgs(hostProfile);
    } catch (err) {
      get().setStatusBanner(err instanceof Error ? err.message : 'Invalid SSH host configuration.');
      return;
    }
    const sshContext: SshSessionContext = {
      host: hostProfile.host,
      hostName: hostProfile.hostName,
      user: hostProfile.user,
      port: hostProfile.port,
      identityFile: hostProfile.identityFile,
      certificateFile: hostProfile.certificateFile,
      fido2KeyPath: hostProfile.fido2KeyPath,
      proxyJump: hostProfile.proxyJump,
      forwardAgent: hostProfile.forwardAgent,
      configFile: hostProfile.configFile,
      targetAlias: hostProfile.targetAlias,
      hostKeyAlias: hostProfile.hostKeyAlias,
      sshRuntimeId: hostProfile.sshRuntimeId,
      connectionHostId: hostProfile.connectionHostId,
      tag: hostProfile.tag,
      folder: hostProfile.folder,
      tmuxAttach: hostProfile.tmuxAttach,
      connectionState: 'connected',
      reconnectAttempts: 0,
    };
    await get().createTab({
      title: `SSH: ${hostProfile.host}`,
      tabColor:
        hostProfile.tag === 'prod'
          ? '#F28B9A'
          : hostProfile.tag === 'staging'
            ? '#E4BD83'
            : hostProfile.tag === 'dev'
              ? '#92D5AC'
              : null,
      command: ['ssh', ...args],
      sshContext,
    });
    if (hostProfile.sessionLoggingEnabled) {
      const createdSess = get().getActiveSession();
      if (createdSess) {
        void window.termi.sessionLogs.setSessionLogging({
          sessionId: createdSess.sessionId,
          enabled: true,
          hostId: hostProfile.connectionHostId ?? hostProfile.host,
          hostName: hostProfile.host,
        });
      }
    }
  },

  launchConnectionHost: async (hostId) => {
    const resolved = await window.termi.connections.resolveHost(hostId);
    if (!resolved.ok) {
      get().setStatusBanner(resolved.error);
      return;
    }
    const eff = resolved.data;
    const prepared = await window.termi.connections.prepareSshLaunch(hostId);
    if (!prepared.ok) {
      get().setStatusBanner(prepared.error);
      return;
    }
    const rt = prepared.data;
    await get().launchSshHost({
      host: eff.name,
      hostName: rt.hostName,
      user: rt.user,
      port: String(rt.port),
      identityFile: rt.identityFile,
      certificateFile: rt.certificateFile,
      fido2KeyPath: eff.authType === 'fido2-sk' ? rt.identityFile : undefined,
      proxyJump: rt.proxyJump,
      forwardAgent: rt.forwardAgent,
      configFile: rt.configFile,
      targetAlias: rt.targetAlias,
      hostKeyAlias: rt.hostKeyAlias,
      sshRuntimeId: rt.runtimeId,
      connectionHostId: eff.hostId,
      sessionLoggingEnabled: eff.sessionLoggingEnabled,
      tag: eff.tag,
      folder: eff.inheritedGroupNames.join('/'),
      tmuxAttach: eff.tmuxAttach,
    });
  },

  reconnectSshSession: async (sessionId) => {
    const state = get();
    const sess = state.sessions[sessionId];
    if (!sess?.sshContext) return;
    const prevTimer = sshReconnectTimers.get(sessionId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      sshReconnectTimers.delete(sessionId);
    }
    let args: string[];
    try {
      args = buildSshConnectArgs(sess.sshContext);
    } catch {
      return;
    }
    const sm = sshStateMachines.get(sessionId) ?? new ResilientSessionStateMachine();
    const attempts = sm.getState().attempts;
    const grid = terminalManager.estimateGridForContainer(state.settings);
    const updatedCtx: SshSessionContext = {
      ...sess.sshContext,
      connectionState: 'connected',
      reconnectAttempts: attempts,
    };
    const { session: newSess } = await window.termi.pty.create({
      cwd: sess.cwd,
      cols: grid.cols,
      rows: grid.rows,
      shellIntegration: false,
      command: ['ssh', ...args],
      sshContext: updatedCtx,
    });
    sshStateMachines.delete(sessionId);
    sm.onConnected();
    sshStateMachines.set(newSess.sessionId, sm);

    set((s) => {
      const tabs = s.tabs.map((tab) => {
        const replaceLeaf = (node: PaneNode): PaneNode =>
          node.type === 'leaf'
            ? node.sessionId === sessionId
              ? { ...node, sessionId: newSess.sessionId }
              : node
            : { ...node, first: replaceLeaf(node.first), second: replaceLeaf(node.second) };
        return { ...tab, root: replaceLeaf(tab.root) };
      });
      const nextSessions = { ...s.sessions };
      delete nextSessions[sessionId];
      nextSessions[newSess.sessionId] = newSess;
      return {
        tabs,
        sessions: nextSessions,
        sftpDrawerSessionId:
          s.sftpDrawerSessionId === sessionId ? newSess.sessionId : s.sftpDrawerSessionId,
      };
    });
  },

  setSftpDrawerSessionId: (sessionId) => set({ sftpDrawerSessionId: sessionId }),

  launchAgentInTab: async (agentId, agentName, launchCommand, cwd) => {
    const clean = launchCommand.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return;
    set({ activeView: 'terminal' });
    await get().createTab({ cwd, title: agentName });
    const activeSess = get().getActiveSession();
    if (activeSess) {
      set((s) => ({
        agentSessions: {
          ...s.agentSessions,
          [activeSess.sessionId]: {
            sessionId: activeSess.sessionId,
            agentId,
            agentName,
            cwd: activeSess.cwd,
            state: 'running',
            startedAt: Date.now(),
            updatedAt: Date.now(),
            lastMessage: clean,
            exitCode: null,
          },
        },
      }));
      setTimeout(() => {
        void window.termi.pty.write(activeSess.sessionId, clean);
        terminalManager.focus(activeSess.sessionId);
      }, 350);
    }
  },

  focusSessionPane: (sessionId) => {
    const state = get();
    const ownerTab = state.tabs.find((t) => Boolean(findLeafBySessionId(t.root, sessionId)));
    if (!ownerTab) return;
    const leaf = findLeafBySessionId(ownerTab.root, sessionId);
    if (!leaf) return;
    set({ activeView: 'terminal', activeTabId: ownerTab.id });
    state.focusPane(ownerTab.id, leaf.id);
  },
}));
