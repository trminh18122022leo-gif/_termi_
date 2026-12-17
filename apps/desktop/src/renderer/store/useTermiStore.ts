import { create } from 'zustand';
import {
  BUILTIN_THEMES,
  classifyCommandActivity,
  DEFAULT_USER_SETTINGS,
  GRAPHITE_GLASS_THEME,
  type CommandActivityKind,
  type CommandBlockMark,
  type PaneNode,
  type PartialUserSettings,
  type PersistedPaneNode,
  type PersistedWorkspaceLayout,
  type RendererEngine,
  type ShellProfile,
  type SplitDirection,
  type TermiCliAction,
  type TerminalSessionInfo,
  type TermiTheme,
  type TransferredTabPayload,
  type UserSettings,
  type WorkspaceTab,
} from '@termi/shared';
import type {
  AppInfoResponse,
  SecurityStatusResponse,
  WindowSummaryItem,
} from '../../preload/index.js';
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

  tabs: WorkspaceTab[];
  tabMruOrder: string[];
  activeTabId: string | null;
  sessions: Record<string, TerminalSessionInfo>;
  rendererEngines: Record<string, RendererEngine>;
  commandMarks: Record<string, CommandBlockMark[]>;
  sessionActivity: Record<string, SessionExecutionActivity>;
  bellFlashSessionId: string | null;
  searchOpenSessionId: string | null;
  searchStats: Record<string, SearchMatchStats>;

  markMode: MarkModeState;
  pendingMultiLinePaste: { sessionId: string; text: string } | null;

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
    | 'diagnostics';
  activeView: 'terminal' | 'commands' | 'workflows' | 'devtools' | 'ai-hub';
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

  updateSettings: (patch: PartialUserSettings) => Promise<void>;
  resetSettings: () => Promise<void>;
  refreshProfiles: () => Promise<void>;
  setPreviewThemeId: (themeId: string | null) => void;
  importThemeJson: (rawJson: string) => Promise<{ ok: boolean; errors: string[]; warnings: string[] }>;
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
}

function applyThemeCssVariables(theme: TermiTheme, settings: UserSettings): void {
  const root = document.documentElement;
  root.dataset.appearance = theme.appearance;
  root.dataset.cleanMode = String(settings.cleanMode);
  root.dataset.focusMode = String(settings.focusMode);
  root.dataset.reducedMotion = String(settings.reducedMotion);
  root.dataset.performanceMode = String(settings.performanceMode);
  root.dataset.backdropMaterial = settings.performanceMode ? 'none' : settings.backdropMaterial;
  root.dataset.retroEffect = String(
    settings.retroEffect && !settings.performanceMode && !settings.reducedMotion
  );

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
    settings.performanceMode ? '0px' : `${theme.surfacePreferences?.blurRadiusPx ?? 16}px`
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

  const targetId =
    state.settings.appearanceMode === 'system'
      ? state.systemAppearance === 'dark'
        ? state.settings.darkThemeId
        : state.settings.lightThemeId
      : state.settings.themeId;

  return state.themes.find((t) => t.meta.id === targetId) ?? state.themes[0] ?? GRAPHITE_GLASS_THEME;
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

function scheduleWorkspaceSave(get: () => TermiStoreState): void {
  if (saveLayoutTimer) clearTimeout(saveLayoutTimer);
  saveLayoutTimer = setTimeout(() => {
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
  }, 500);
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

  tabs: [],
  tabMruOrder: [],
  activeTabId: null,
  sessions: {},
  rendererEngines: {},
  commandMarks: {},
  sessionActivity: {},
  bellFlashSessionId: null,
  searchOpenSessionId: null,
  searchStats: {},

  markMode: INITIAL_MARK_MODE,
  pendingMultiLinePaste: null,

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

    const [appInfo, shellsRes, settingsRes, themesRes, securityStatus, maxRes, layoutRes, winCtx] =
      await Promise.all([
        window.termi.app.getInfo(),
        window.termi.shells.discover(),
        window.termi.settings.get(),
        window.termi.themes.list(),
        window.termi.security.getStatus(),
        window.termi.window.isMaximized(),
        window.termi.workspace.getLayout(),
        window.termi.window.getContext(),
      ]);

    const themes = themesRes.themes.length > 0 ? themesRes.themes : [...BUILTIN_THEMES];
    const settings = settingsRes.settings;
    const systemAppearance = appInfo.systemAppearance;

    const activeTheme = resolveThemeFromState({
      themes,
      settings,
      systemAppearance,
      previewThemeId: null,
    });
    applyThemeCssVariables(activeTheme, settings);

    set({
      appInfo,
      securityStatus,
      systemAppearance,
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

    if (!ipcWired) {
      ipcWired = true;

      terminalManager.setListeners({
        onEngineChange: (sessionId, engine) => {
          set((s) => ({
            rendererEngines: { ...s.rendererEngines, [sessionId]: engine },
          }));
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
        onPasteIntercept: (sessionId, text) => {
          const state = get();
          const ownerTab = state.tabs.find((t) => Boolean(findLeafBySessionId(t.root, sessionId)));
          const leaf = ownerTab ? findLeafBySessionId(ownerTab.root, sessionId) : null;
          if (leaf?.readOnly) {
            state.setStatusBanner('Paste blocked: pane is in Read-Only mode.');
            return true;
          }
          if (state.settings.terminal.warnOnMultiLinePaste && /[\r\n]/.test(text)) {
            set({ pendingMultiLinePaste: { sessionId, text } });
            return true;
          }
          return false;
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

      window.termi.pty.onData(({ sessionId, data }) => {
        terminalManager.writeData(sessionId, data);
      });

      window.termi.pty.onMeta((meta) => {
        if (meta.osc133Marker) {
          terminalManager.recordCommandMark(meta.sessionId, meta.osc133Marker, meta.exitCode);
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

          return {
            sessions: { ...state.sessions, [meta.sessionId]: updated },
            sessionActivity: nextActivity,
            tabs,
          };
        });
        if (meta.cwd) scheduleWorkspaceSave(get);
      });

      window.termi.pty.onExit(({ sessionId, exitCode }) => {
        set((state) => {
          const existing = state.sessions[sessionId];
          if (!existing) return state;
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: { ...existing, status: 'exited', exitCode },
            },
          };
        });
      });

      window.termi.app.onSystemThemeChanged(({ appearance }) => {
        set({ systemAppearance: appearance });
        const st = get();
        const nextTheme = resolveThemeFromState(st);
        applyThemeCssVariables(nextTheme, st.settings);
        terminalManager.applyThemeAndSettings(nextTheme, st.settings, st.themes);
      });

      window.termi.app.onCliAction(({ actions }) => {
        void get().executeCliActions(actions);
      });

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
        set({ settings: synced });
        const st = get();
        const nextTheme = resolveThemeFromState(st);
        applyThemeCssVariables(nextTheme, synced);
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
    });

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
    const nextSessions = { ...state.sessions };
    for (const leaf of leaves) {
      delete nextSessions[leaf.sessionId];
    }

    if (remainingTabs.length === 0) {
      set({
        tabs: [],
        tabMruOrder: [],
        activeTabId: null,
        sessions: nextSessions,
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
      sessions: nextSessions,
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
    scheduleWorkspaceSave(get);
  },

  setTabColor: (tabId, color) => {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, tabColor: color } : t)),
    }));
    scheduleWorkspaceSave(get);
  },

  setActiveTab: (tabId) => {
    useIntelliSenseStore.getState().dismiss();
    set((s) => ({
      activeTabId: tabId,
      activeView: 'terminal',
      searchOpenSessionId: null,
      markMode: INITIAL_MARK_MODE,
      tabMruOrder: [tabId, ...s.tabMruOrder.filter((id) => id !== tabId)],
    }));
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

    const nextSessions = { ...state.sessions };
    delete nextSessions[leaf.sessionId];

    set((s) => ({
      sessions: nextSessions,
      searchOpenSessionId:
        s.searchOpenSessionId === leaf.sessionId ? null : s.searchOpenSessionId,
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
    scheduleWorkspaceSave(get);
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

  updateSettings: async (patch) => {
    const { settings } = await window.termi.settings.update(patch);
    set({ settings });
    const nextTheme = resolveThemeFromState(get());
    applyThemeCssVariables(nextTheme, settings);
    terminalManager.applyThemeAndSettings(nextTheme, settings, get().themes);
    if (patch.profileOverrides !== undefined) {
      await get().refreshProfiles();
    }
  },

  resetSettings: async () => {
    const { settings } = await window.termi.settings.reset();
    set({ settings, previewThemeId: null });
    const nextTheme = resolveThemeFromState(get());
    applyThemeCssVariables(nextTheme, settings);
    terminalManager.applyThemeAndSettings(nextTheme, settings, get().themes);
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

  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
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
}));
