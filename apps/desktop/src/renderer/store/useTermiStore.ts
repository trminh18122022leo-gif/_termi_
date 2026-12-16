import { create } from 'zustand';
import {
  BUILTIN_THEMES,
  DEFAULT_USER_SETTINGS,
  GRAPHITE_GLASS_THEME,
  type PartialUserSettings,
  type PersistedPaneNode,
  type PersistedWorkspaceLayout,
  type RendererEngine,
  type ShellProfile,
  type SplitDirection,
  type TerminalSessionInfo,
  type TermiTheme,
  type UserSettings,
  type WorkspaceTab,
  type PaneNode,
} from '@termi/shared';
import type { AppInfoResponse, SecurityStatusResponse } from '../../preload/index.js';
import {
  collectLeafPanes,
  createLeafPane,
  findLeafById,
  findLeafBySessionId,
  getAdjacentLeafId,
  nextClientId,
  removePaneNode,
  serializePaneNode,
  splitPaneNode,
  updateSplitRatio,
} from '../terminal/paneTree.js';
import { terminalManager, type SearchMatchStats } from '../terminal/TerminalInstanceManager.js';
import { commandBufferTracker } from '../intellisense/CommandBufferTracker.js';
import { useIntelliSenseStore } from '../intellisense/useIntelliSenseStore.js';

export interface TermiStoreState {
  initialized: boolean;
  appInfo: AppInfoResponse | null;
  securityStatus: SecurityStatusResponse | null;
  systemAppearance: 'dark' | 'light';
  isMaximized: boolean;
  profiles: ShellProfile[];
  themes: TermiTheme[];
  settings: UserSettings;
  previewThemeId: string | null;

  tabs: WorkspaceTab[];
  activeTabId: string | null;
  sessions: Record<string, TerminalSessionInfo>;
  rendererEngines: Record<string, RendererEngine>;
  searchOpenSessionId: string | null;
  searchStats: Record<string, SearchMatchStats>;

  commandPaletteOpen: boolean;
  settingsOpen: boolean;
  settingsTab: 'appearance' | 'terminal' | 'intellisense' | 'security' | 'diagnostics';
  activeView: 'terminal' | 'commands' | 'workflows' | 'devtools' | 'ai-hub';
  statusBanner: string | null;

  initialize: () => Promise<void>;
  getActiveTheme: () => TermiTheme;
  getActiveTab: () => WorkspaceTab | null;
  getActiveSession: () => TerminalSessionInfo | null;

  createTab: (options?: { profileId?: string; cwd?: string }) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  setActiveTab: (tabId: string) => void;
  focusPane: (tabId: string, paneId: string) => void;
  focusAdjacentPane: (delta: 1 | -1) => void;
  splitActivePane: (direction: SplitDirection, profileId?: string) => Promise<void>;
  closePane: (tabId: string, paneId: string) => Promise<void>;
  setSplitRatio: (tabId: string, splitId: string, ratio: number) => void;

  updateSettings: (patch: PartialUserSettings) => Promise<void>;
  resetSettings: () => Promise<void>;
  setPreviewThemeId: (themeId: string | null) => void;
  importThemeJson: (rawJson: string) => Promise<{ ok: boolean; errors: string[]; warnings: string[] }>;
  deleteCustomTheme: (themeId: string) => Promise<void>;

  setCommandPaletteOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean, tab?: TermiStoreState['settingsTab']) => void;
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
  root.style.setProperty(
    '--termi-glass-blur',
    settings.performanceMode
      ? '0px'
      : `${theme.surfacePreferences?.blurRadiusPx ?? 16}px`
  );
  root.style.setProperty('--termi-font-mono', settings.terminal.fontFamily);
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

let saveLayoutTimer: ReturnType<typeof setTimeout> | null = null;
let intelliSenseDebounceTimer: ReturnType<typeof setTimeout> | null = null;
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
    if (isCfg.mode === 'off') {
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

    // Measure cursor after current frame paints the just-typed character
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
    if (!state.initialized || state.tabs.length === 0) return;
    const fallbackCwd = state.appInfo?.defaultCwd || '';
    const layout: PersistedWorkspaceLayout = {
      schemaVersion: 1,
      savedAt: Date.now(),
      activeTabId: state.activeTabId,
      tabs: state.tabs.map((tab) => ({
        id: tab.id,
        title: tab.title,
        activePaneId: tab.activePaneId,
        root: serializePaneNode(tab.root, state.sessions, fallbackCwd),
      })),
    };
    void window.termi.workspace.saveLayout(layout);
  }, 500);
}

async function hydratePersistedPaneNode(
  node: PersistedPaneNode,
  validProfileIds: Set<string>,
  sessionsOut: Record<string, TerminalSessionInfo>,
  shellIntegration: boolean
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
    return {
      type: 'leaf',
      id: node.id,
      sessionId: session.sessionId,
      profileId: session.profileId,
    };
  }
  const [first, second] = await Promise.all([
    hydratePersistedPaneNode(node.first, validProfileIds, sessionsOut, shellIntegration),
    hydratePersistedPaneNode(node.second, validProfileIds, sessionsOut, shellIntegration),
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
  profiles: [],
  themes: [...BUILTIN_THEMES],
  settings: DEFAULT_USER_SETTINGS,
  previewThemeId: null,

  tabs: [],
  activeTabId: null,
  sessions: {},
  rendererEngines: {},
  searchOpenSessionId: null,
  searchStats: {},

  commandPaletteOpen: false,
  settingsOpen: false,
  settingsTab: 'appearance',
  activeView: 'terminal',
  statusBanner: null,

  getActiveTheme: () => resolveThemeFromState(get()),

  getActiveTab: () => {
    const { tabs, activeTabId } = get();
    return tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null;
  },

  getActiveSession: () => {
    const state = get();
    const tab = state.getActiveTab();
    if (!tab) return null;
    const leaf = findLeafById(tab.root, tab.activePaneId) ?? collectLeafPanes(tab.root)[0];
    if (!leaf) return null;
    return state.sessions[leaf.sessionId] ?? null;
  },

  initialize: async () => {
    if (get().initialized) return;

    const [appInfo, shellsRes, settingsRes, themesRes, securityStatus, maxRes, layoutRes] =
      await Promise.all([
        window.termi.app.getInfo(),
        window.termi.shells.discover(),
        window.termi.settings.get(),
        window.termi.themes.list(),
        window.termi.security.getStatus(),
        window.termi.window.isMaximized(),
        window.termi.workspace.getLayout(),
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
      profiles: shellsRes.profiles,
      themes,
      settings,
    });

    // Wire PTY + window IPC listeners once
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
        onUserInput: (sessionId, data) => {
          const state = get();
          const session = state.sessions[sessionId];
          const eligible = Boolean(
            session &&
              session.promptState === 'command' &&
              !session.isAlternateScreen &&
              !session.isSecretInput &&
              session.shellIntegrationActive &&
              state.settings.intellisense.mode !== 'off'
          );
          const { state: nextBuf, shouldQuery, triggerChar } = commandBufferTracker.applyUserInput(
            sessionId,
            data,
            eligible
          );
          if (!shouldQuery || nextBuf.confidence !== 'authoritative' || nextBuf.line.trim().length === 0) {
            useIntelliSenseStore.getState().dismiss(sessionId);
            return;
          }
          scheduleIntelliSenseQuery(sessionId, 'character', triggerChar);
        },
        onKeyIntercept: (sessionId, ev) => {
          if (ev.type !== 'keydown') return false;

          const state = get();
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
          const popupActiveForSession = isState.open && isState.sessionId === sessionId && isState.items.length > 0;

          // Manual Ctrl+Space trigger when cursor is at an authoritative prompt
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
                // Re-query immediately if inserted a directory or subcommand with trailing space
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
              // Dismiss popup and let Enter reach the shell cleanly (never hijacks Enter)
              isState.dismiss(sessionId);
              return false;
            }
          }

          // Ghost text acceptance via Tab or Right Arrow at end of line (even when popup is hidden)
          if (
            isCfg.showGhostText &&
            isState.sessionId === sessionId &&
            isState.ghostText &&
            isState.items.length > 0
          ) {
            const tracked = commandBufferTracker.getState(sessionId);
            const atEnd = tracked.confidence === 'authoritative' && tracked.cursor === tracked.line.length;
            if (atEnd && ((ev.key === 'Tab' && !ev.shiftKey) || (ev.key === 'ArrowRight' && !ev.ctrlKey && !ev.altKey && !ev.shiftKey))) {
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
        // Synchronize authoritative shell prompt boundaries with CommandBufferTracker
        if (meta.isAlternateScreen === true || meta.isSecretInput === true || meta.promptState === 'executing') {
          commandBufferTracker.onExecutionStarted(meta.sessionId);
          useIntelliSenseStore.getState().dismiss(meta.sessionId);
        } else if (meta.promptState === 'command') {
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
            ...(meta.isAlternateScreen !== undefined
              ? { isAlternateScreen: meta.isAlternateScreen }
              : {}),
            ...(meta.isSecretInput !== undefined ? { isSecretInput: meta.isSecretInput } : {}),
            ...(meta.shellIntegrationActive !== undefined
              ? { shellIntegrationActive: meta.shellIntegrationActive }
              : {}),
          };

          // Keep single-pane tab title subtly synced to directory basename or shell name
          const tabs = state.tabs.map((tab) => {
            const leaf = findLeafBySessionId(tab.root, meta.sessionId);
            if (!leaf || collectLeafPanes(tab.root).length > 1) return tab;
            if (meta.cwd) {
              const segs = meta.cwd.replace(/[\\/]+$/, '').split(/[\\/]/);
              const folder = segs[segs.length - 1] || updated.shellName;
              return { ...tab, title: `${updated.shellName} — ${folder}` };
            }
            return tab;
          });

          return {
            sessions: { ...state.sessions, [meta.sessionId]: updated },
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
        const nextTheme = resolveThemeFromState(get());
        const currentSettings = get().settings;
        applyThemeCssVariables(nextTheme, currentSettings);
        terminalManager.applyThemeAndSettings(nextTheme, currentSettings);
      });

      window.termi.window.onMaximizedChanged(({ isMaximized }) => {
        set({ isMaximized });
      });
    }

    // Restore workspace layout (profiles + split structure + cwds) if enabled, else open 1 fresh tab
    const persisted = layoutRes.layout;
    if (
      settings.terminal.restoreLayoutOnLaunch &&
      persisted &&
      persisted.tabs.length > 0 &&
      shellsRes.profiles.length > 0
    ) {
      const validIds = new Set(shellsRes.profiles.map((p) => p.id));
      const restoredSessions: Record<string, TerminalSessionInfo> = {};
      const restoredTabs: WorkspaceTab[] = [];

      for (const savedTab of persisted.tabs.slice(0, 8)) {
        try {
          const root = await hydratePersistedPaneNode(
            savedTab.root,
            validIds,
            restoredSessions,
            settings.terminal.shellIntegrationEnabled
          );
          const leaves = collectLeafPanes(root);
          const activePaneId = leaves.some((l) => l.id === savedTab.activePaneId)
            ? savedTab.activePaneId
            : leaves[0].id;
          restoredTabs.push({
            id: savedTab.id,
            title: savedTab.title,
            root,
            activePaneId,
            createdAt: Date.now(),
          });
        } catch {
          // Skip broken tab restoration entry cleanly
        }
      }

      if (restoredTabs.length > 0) {
        const activeTabId = restoredTabs.some((t) => t.id === persisted.activeTabId)
          ? persisted.activeTabId
          : restoredTabs[0].id;
        set({
          tabs: restoredTabs,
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
    const grid = terminalManager.estimateGridForContainer(state.settings);
    const { session } = await window.termi.pty.create({
      profileId: options?.profileId,
      cwd: options?.cwd,
      cols: grid.cols,
      rows: grid.rows,
      shellIntegration: state.settings.terminal.shellIntegrationEnabled,
    });

    const leaf = createLeafPane(session.sessionId, session.profileId);
    const tabId = nextClientId('tab');
    const newTab: WorkspaceTab = {
      id: tabId,
      title: session.shellName,
      root: leaf,
      activePaneId: leaf.id,
      createdAt: Date.now(),
    };

    set((s) => ({
      tabs: [...s.tabs, newTab],
      activeTabId: tabId,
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
        activeTabId: null,
        sessions: nextSessions,
        searchOpenSessionId: null,
      });
      await get().createTab();
      return;
    }

    const nextActiveTabId =
      state.activeTabId === tabId ? remainingTabs[remainingTabs.length - 1].id : state.activeTabId;

    set({
      tabs: remainingTabs,
      activeTabId: nextActiveTabId,
      sessions: nextSessions,
      searchOpenSessionId: null,
    });
    scheduleWorkspaceSave(get);
  },

  setActiveTab: (tabId) => {
    useIntelliSenseStore.getState().dismiss();
    set({ activeTabId: tabId, searchOpenSessionId: null });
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

  focusPane: (tabId, paneId) => {
    set((s) => ({
      activeTabId: tabId,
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

  splitActivePane: async (direction, profileId) => {
    const state = get();
    const tab = state.getActiveTab();
    if (!tab) {
      await get().createTab({ profileId });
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
      cwd: activeSession?.cwd,
      cols: splitCols,
      rows: splitRows,
      shellIntegration: state.settings.terminal.shellIntegrationEnabled,
    });

    const newLeaf = createLeafPane(session.sessionId, session.profileId) as Extract<
      PaneNode,
      { type: 'leaf' }
    >;

    set((s) => ({
      sessions: { ...s.sessions, [session.sessionId]: session },
      tabs: s.tabs.map((t) => {
        if (t.id !== tab.id) return t;
        const nextRoot = splitPaneNode(t.root, activeLeaf.id, direction, newLeaf);
        return {
          ...t,
          root: nextRoot,
          activePaneId: newLeaf.id,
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
        t.id === tabId ? { ...t, root: nextRoot, activePaneId: nextActivePaneId } : t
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

  updateSettings: async (patch) => {
    const { settings } = await window.termi.settings.update(patch);
    set({ settings, previewThemeId: null });
    const nextTheme = resolveThemeFromState(get());
    applyThemeCssVariables(nextTheme, settings);
    terminalManager.applyThemeAndSettings(nextTheme, settings);
  },

  resetSettings: async () => {
    const { settings } = await window.termi.settings.reset();
    set({ settings, previewThemeId: null });
    const nextTheme = resolveThemeFromState(get());
    applyThemeCssVariables(nextTheme, settings);
    terminalManager.applyThemeAndSettings(nextTheme, settings);
  },

  setPreviewThemeId: (themeId) => {
    set({ previewThemeId: themeId });
    const nextTheme = resolveThemeFromState(get());
    const settings = get().settings;
    applyThemeCssVariables(nextTheme, settings);
    terminalManager.applyThemeAndSettings(nextTheme, settings);
  },

  importThemeJson: async (rawJson) => {
    const result = await window.termi.themes.importTheme(rawJson);
    if (result.ok && result.theme) {
      const { themes } = await window.termi.themes.list();
      set({ themes });
      await get().updateSettings({
        appearanceMode: result.theme.appearance,
        themeId: result.theme.meta.id,
      });
    }
    return { ok: result.ok, errors: result.errors, warnings: result.warnings };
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
    terminalManager.applyThemeAndSettings(nextTheme, settings);
  },

  setCommandPaletteOpen: (open) => {
    set({ commandPaletteOpen: open });
    if (!open) {
      const sess = get().getActiveSession();
      if (sess) requestAnimationFrame(() => terminalManager.focus(sess.sessionId));
    }
  },

  setSettingsOpen: (open, tab) => {
    set((s) => ({
      settingsOpen: open,
      settingsTab: tab ?? s.settingsTab,
      previewThemeId: open ? s.previewThemeId : null,
    }));
    if (!open) {
      const nextTheme = resolveThemeFromState(get());
      applyThemeCssVariables(nextTheme, get().settings);
      terminalManager.applyThemeAndSettings(nextTheme, get().settings);
      const sess = get().getActiveSession();
      if (sess && get().activeView === 'terminal') {
        requestAnimationFrame(() => terminalManager.focus(sess.sessionId));
      }
    }
  },

  setActiveView: (view) => {
    set({ activeView: view });
    if (view === 'terminal') {
      const sess = get().getActiveSession();
      if (sess) {
        requestAnimationFrame(() => {
          terminalManager.fit(sess.sessionId);
          terminalManager.focus(sess.sessionId);
        });
      }
    } else {
      useIntelliSenseStore.getState().dismiss();
    }
  },

  insertCommandIntoTerminal: (command) => {
    const clean = command.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return;
    set({ activeView: 'terminal' });
    const sess = get().getActiveSession();
    if (!sess) return;
    // Insert text into prompt WITHOUT trailing CR/LF (never auto-executes)
    void window.termi.pty.write(sess.sessionId, clean);
    requestAnimationFrame(() => {
      terminalManager.fit(sess.sessionId);
      terminalManager.focus(sess.sessionId);
    });
  },

  launchCommandInNewTab: async (command, cwd) => {
    const clean = command.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return;
    set({ activeView: 'terminal' });
    await get().createTab({ cwd });
    const sess = get().getActiveSession();
    if (!sess) return;
    setTimeout(() => {
      void window.termi.pty.write(sess.sessionId, `${clean}\r`);
      terminalManager.focus(sess.sessionId);
    }, 650);
  },

  openSearchForActivePane: () => {
    const sess = get().getActiveSession();
    if (!sess) return;
    set({ searchOpenSessionId: sess.sessionId });
  },

  closeSearch: () => {
    const current = get().searchOpenSessionId;
    if (current) {
      terminalManager.clearSearch(current);
      requestAnimationFrame(() => terminalManager.focus(current));
    }
    set({ searchOpenSessionId: null });
  },

  setStatusBanner: (msg) => set({ statusBanner: msg }),
}));
