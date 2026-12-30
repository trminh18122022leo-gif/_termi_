import React, { Suspense, lazy, useEffect } from 'react';
import { Minimize2 } from 'lucide-react';
import {
  eventToKeyChord,
  matchKeybindingAction,
  resolveEffectiveKeybindings,
} from '@termi/shared';
import { useTermiStore } from './store/useTermiStore.js';
import { terminalManager } from './terminal/TerminalInstanceManager.js';
import { TitleBar } from './components/TitleBar.js';
import { Sidebar } from './components/Sidebar.js';
import { SplitPaneContainer } from './components/SplitPaneContainer.js';
import { StatusBar } from './components/StatusBar.js';
import { AmbientBackdrop } from './components/AmbientBackdrop.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';

const MultiLinePasteModal = lazy(() =>
  import('./components/MultiLinePasteModal.js').then((m) => ({ default: m.MultiLinePasteModal }))
);
const Osc52ReadModal = lazy(() =>
  import('./components/MultiLinePasteModal.js').then((m) => ({ default: m.Osc52ReadModal }))
);
const QuitConfirmModal = lazy(() =>
  import('./components/QuitConfirmModal.js').then((m) => ({ default: m.QuitConfirmModal }))
);
const McpApprovalModal = lazy(() =>
  import('./components/McpApprovalModal.js').then((m) => ({ default: m.McpApprovalModal }))
);

const CommandPalette = lazy(() =>
  import('./components/CommandPalette.js').then((m) => ({ default: m.CommandPalette }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal.js').then((m) => ({ default: m.SettingsModal }))
);
const SettingsJsonModal = lazy(() =>
  import('./components/SettingsJsonModal.js').then((m) => ({ default: m.SettingsJsonModal }))
);
const TabSwitcherModal = lazy(() =>
  import('./components/TabSwitcherModal.js').then((m) => ({ default: m.TabSwitcherModal }))
);
const CommandsView = lazy(() => import('./views/CommandsView.js'));
const WorkflowsView = lazy(() => import('./views/WorkflowsView.js'));
const DevToolsView = lazy(() => import('./views/DevToolsView.js'));
const ConnectionsView = lazy(() => import('./views/ConnectionsView.js'));
const AiHubView = lazy(() => import('./views/AiHubView.js'));

export const App: React.FC = () => {
  const initialize = useTermiStore((s) => s.initialize);
  const initialized = useTermiStore((s) => s.initialized);
  const appInfo = useTermiStore((s) => s.appInfo);
  const tabs = useTermiStore((s) => s.tabs);
  const activeTabId = useTermiStore((s) => s.activeTabId);
  const settings = useTermiStore((s) => s.settings);
  const activeView = useTermiStore((s) => s.activeView);
  const commandPaletteOpen = useTermiStore((s) => s.commandPaletteOpen);
  const tabSwitcherOpen = useTermiStore((s) => s.tabSwitcherOpen);
  const settingsOpen = useTermiStore((s) => s.settingsOpen);
  const settingsJsonOpen = useTermiStore((s) => s.settingsJsonOpen);
  const hasPendingPaste = useTermiStore((s) => Boolean(s.pendingMultiLinePaste));
  const hasPendingOsc52 = useTermiStore((s) => Boolean(s.pendingOsc52Read));
  const hasPendingQuit = useTermiStore((s) => Boolean(s.pendingQuitPrompt));
  const hasPendingMcpApproval = useTermiStore(
    (s) => Boolean(s.mcpGatewayState?.pendingApprovals?.length)
  );
  const statusBanner = useTermiStore((s) => s.statusBanner);
  const updateSettings = useTermiStore((s) => s.updateSettings);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    document.documentElement.lang = settings.locale ?? 'en';
  }, [settings.locale]);

  // Unified Zod-validated Keybinding Dispatcher (never intercepts IME composition)
  useEffect(() => {
    const platform = appInfo?.platform ?? 'win32';
    const isMac = platform === 'darwin';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;

      const state = useTermiStore.getState();

      // When user is actively typing inside an input/textarea (e.g. Settings, Search, JSON editor),
      // avoid stealing simple navigation keys unless it's Command Palette / Settings JSON / Settings.
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      const inFormField =
        targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT';
      const isXtermTextarea = (e.target as HTMLElement | null)?.classList?.contains(
        'xterm-helper-textarea'
      );
      if (inFormField && !isXtermTextarea) return;

      // Fallback paste shortcut when terminal is active but xterm textarea lost focus
      const isFallbackPaste =
        (isMac && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'v') ||
        (!isMac && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'v');
      if (
        !e.defaultPrevented &&
        isFallbackPaste &&
        !isXtermTextarea &&
        state.activeView === 'terminal' &&
        !state.settingsOpen &&
        !state.settingsJsonOpen &&
        !state.commandPaletteOpen &&
        !state.tabSwitcherOpen &&
        !state.pendingMultiLinePaste &&
        !state.pendingOsc52Read
      ) {
        const activeSess = state.getActiveSession();
        if (activeSess) {
          e.preventDefault();
          void terminalManager.pasteClipboard(activeSess.sessionId);
          return;
        }
      }

      // Also support legacy Ctrl+K / Cmd+K alias for Command Palette
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        state.setCommandPaletteOpen(!state.commandPaletteOpen);
        return;
      }

      // Support Alt+ArrowDown / Alt+ArrowUp as focus adjacent pane aliases
      if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          state.focusAdjacentPane(1);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          state.focusAdjacentPane(-1);
          return;
        }
      }

      const chord = eventToKeyChord(e);
      if (!chord) return;

      const effectiveBindings = resolveEffectiveKeybindings(state.settings.keybindings, platform);
      const action = matchKeybindingAction(chord, effectiveBindings);
      if (!action) return;

      e.preventDefault();
      switch (action) {
        case 'commandPalette':
          state.setCommandPaletteOpen(!state.commandPaletteOpen);
          break;
        case 'openSettings':
          state.setSettingsOpen(!state.settingsOpen);
          break;
        case 'openSettingsJson':
          state.setSettingsJsonOpen(!state.settingsJsonOpen);
          break;
        case 'toggleSidebar':
          void state.updateSettings({ sidebarCollapsed: !state.settings.sidebarCollapsed });
          break;
        case 'newTab':
          void state.createTab();
          break;
        case 'closePane': {
          const activeTab = state.getActiveTab();
          if (activeTab) void state.closePane(activeTab.id, activeTab.activePaneId);
          break;
        }
        case 'closeTab': {
          const activeTab = state.getActiveTab();
          if (activeTab) void state.closeTab(activeTab.id);
          break;
        }
        case 'newWindow':
          void state.createNewWindow();
          break;
        case 'toggleQuake':
          void state.toggleQuakeMode();
          break;
        case 'splitVertical':
          void state.splitActivePane('vertical');
          break;
        case 'splitHorizontal':
          void state.splitActivePane('horizontal');
          break;
        case 'togglePaneZoom':
          state.togglePaneZoom();
          break;
        case 'resizePaneLeft':
          state.resizeActivePane('left');
          break;
        case 'resizePaneRight':
          state.resizeActivePane('right');
          break;
        case 'resizePaneUp':
          state.resizeActivePane('up');
          break;
        case 'resizePaneDown':
          state.resizeActivePane('down');
          break;
        case 'swapPane':
          state.swapActivePane();
          break;
        case 'duplicatePane':
          void state.duplicateActivePane();
          break;
        case 'toggleReadOnly':
          state.toggleReadOnlyPane();
          break;
        case 'toggleBroadcast':
          state.toggleBroadcastInput();
          break;
        case 'toggleMarkMode':
          state.toggleMarkMode();
          break;
        case 'jumpPrevPrompt':
          state.jumpToPromptMark('prev');
          break;
        case 'jumpNextPrompt':
          state.jumpToPromptMark('next');
          break;
        case 'findInTerminal':
          state.openSearchForActivePane();
          break;
        case 'toggleFocusMode':
          void state.updateSettings({ focusMode: !state.settings.focusMode });
          break;
        case 'toggleCleanMode':
          void state.updateSettings({ cleanMode: !state.settings.cleanMode });
          break;
        case 'zoomIn':
          state.zoomActiveFont('in');
          break;
        case 'zoomOut':
          state.zoomActiveFont('out');
          break;
        case 'zoomReset':
          state.zoomActiveFont('reset');
          break;
        case 'nextTab':
          state.cycleTab(1);
          break;
        case 'prevTab':
          state.cycleTab(-1);
          break;
        case 'tabSwitcher':
          state.setTabSwitcherOpen(!state.tabSwitcherOpen);
          break;
        case 'focusNextPane':
          state.focusAdjacentPane(1);
          break;
        case 'focusPrevPane':
          state.focusAdjacentPane(-1);
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [appInfo?.platform]);

  const zenMode = Boolean(settings.ambient?.zenMode);
  const hideChrome = settings.focusMode || zenMode;

  return (
    <div className="termi-shell" data-testid="termi-app" data-initialized={String(initialized)}>
      {!hideChrome && <TitleBar />}

      {hideChrome && (
        <button
          type="button"
          className="termi-focus-exit-pill"
          data-testid="btn-exit-focus-mode"
          onClick={() =>
            void updateSettings({
              ...(settings.focusMode ? { focusMode: false } : {}),
              ...(zenMode ? { ambient: { zenMode: false } } : {}),
            })
          }
        >
          <Minimize2 size={12} />
          <span>{zenMode ? 'Exit Zen Mode' : 'Exit Focus Mode'}</span>
          <span className="termi-kbd">Ctrl+Shift+Z</span>
        </button>
      )}

      {statusBanner && (
        <div className="termi-status-toast" data-testid="status-toast" role="status">
          {statusBanner}
        </div>
      )}

      <div className="termi-body">
        <Sidebar />
        <main className="termi-viewport" aria-label="Terminal Workspace" style={{ position: 'relative' }}>
          <AmbientBackdrop />
          {tabs.map((tab) => {
            const isVisible = activeView === 'terminal' && tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                style={{
                  display: isVisible ? 'flex' : 'none',
                  width: '100%',
                  height: '100%',
                }}
              >
                <SplitPaneContainer
                  tabId={tab.id}
                  node={tab.root}
                  activePaneId={tab.activePaneId}
                  zoomedPaneId={tab.zoomedPaneId}
                  broadcastInput={tab.broadcastInput}
                  isRootSplit={tab.root.type === 'split'}
                  isVisibleTab={isVisible}
                />
              </div>
            );
          })}

          {activeView !== 'terminal' && (
            <ErrorBoundary
              key={activeView}
              scopeLabel="Workspace Panel"
              onReset={() => useTermiStore.getState().setActiveView('terminal')}
            >
              <Suspense fallback={<div className="termi-module-loading">Loading view...</div>}>
                {activeView === 'commands' && <CommandsView />}
                {activeView === 'workflows' && <WorkflowsView />}
                {activeView === 'devtools' && <DevToolsView />}
                {activeView === 'connections' && <ConnectionsView />}
                {activeView === 'ai-hub' && <AiHubView />}
              </Suspense>
            </ErrorBoundary>
          )}
        </main>
      </div>

      <StatusBar />
      {hasPendingPaste && (
        <Suspense fallback={null}>
          <MultiLinePasteModal />
        </Suspense>
      )}
      {hasPendingOsc52 && (
        <Suspense fallback={null}>
          <Osc52ReadModal />
        </Suspense>
      )}
      {hasPendingQuit && (
        <Suspense fallback={null}>
          <QuitConfirmModal />
        </Suspense>
      )}
      {hasPendingMcpApproval && (
        <Suspense fallback={null}>
          <McpApprovalModal />
        </Suspense>
      )}
      {commandPaletteOpen && (
        <ErrorBoundary
          scopeLabel="Command Palette"
          onReset={() => useTermiStore.getState().setCommandPaletteOpen(false)}
        >
          <Suspense fallback={null}>
            <CommandPalette />
          </Suspense>
        </ErrorBoundary>
      )}
      {tabSwitcherOpen && (
        <ErrorBoundary
          scopeLabel="Tab Switcher"
          onReset={() => useTermiStore.getState().setTabSwitcherOpen(false)}
        >
          <Suspense fallback={null}>
            <TabSwitcherModal />
          </Suspense>
        </ErrorBoundary>
      )}
      {settingsOpen && (
        <ErrorBoundary
          scopeLabel="Settings"
          onReset={() => useTermiStore.getState().setSettingsOpen(false)}
        >
          <Suspense fallback={null}>
            <SettingsModal />
          </Suspense>
        </ErrorBoundary>
      )}
      {settingsJsonOpen && (
        <ErrorBoundary
          scopeLabel="Settings JSON Editor"
          onReset={() => useTermiStore.getState().setSettingsJsonOpen(false)}
        >
          <Suspense fallback={null}>
            <SettingsJsonModal />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
};
