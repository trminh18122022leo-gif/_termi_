import React, { Suspense, lazy, useEffect } from 'react';
import { Minimize2 } from 'lucide-react';
import { useTermiStore } from './store/useTermiStore.js';
import { TitleBar } from './components/TitleBar.js';
import { Sidebar } from './components/Sidebar.js';
import { SplitPaneContainer } from './components/SplitPaneContainer.js';
import { StatusBar } from './components/StatusBar.js';

const CommandPalette = lazy(() =>
  import('./components/CommandPalette.js').then((m) => ({ default: m.CommandPalette }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal.js').then((m) => ({ default: m.SettingsModal }))
);
const CommandsView = lazy(() => import('./views/CommandsView.js'));
const WorkflowsView = lazy(() => import('./views/WorkflowsView.js'));
const DevToolsView = lazy(() => import('./views/DevToolsView.js'));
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
  const settingsOpen = useTermiStore((s) => s.settingsOpen);

  const createTab = useTermiStore((s) => s.createTab);
  const splitActivePane = useTermiStore((s) => s.splitActivePane);
  const closePane = useTermiStore((s) => s.closePane);
  const focusAdjacentPane = useTermiStore((s) => s.focusAdjacentPane);
  const updateSettings = useTermiStore((s) => s.updateSettings);
  const setCommandPaletteOpen = useTermiStore((s) => s.setCommandPaletteOpen);
  const setSettingsOpen = useTermiStore((s) => s.setSettingsOpen);
  const openSearchForActivePane = useTermiStore((s) => s.openSearchForActivePane);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    document.documentElement.lang = settings.locale ?? 'en';
  }, [settings.locale]);

  // Global keyboard shortcuts (never intercept IME composition)
  useEffect(() => {
    const isMac = appInfo?.platform === 'darwin';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;

      const mod = isMac ? e.metaKey : e.ctrlKey;
      const key = e.key.toLowerCase();

      if ((mod && e.shiftKey && key === 'p') || (mod && !e.shiftKey && !e.altKey && key === 'k')) {
        e.preventDefault();
        setCommandPaletteOpen(!useTermiStore.getState().commandPaletteOpen);
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && key === ',') {
        e.preventDefault();
        setSettingsOpen(!useTermiStore.getState().settingsOpen);
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && key === 'b') {
        e.preventDefault();
        const cur = useTermiStore.getState().settings.sidebarCollapsed;
        void updateSettings({ sidebarCollapsed: !cur });
        return;
      }

      if ((isMac && e.metaKey && !e.shiftKey && key === 't') || (!isMac && e.ctrlKey && e.shiftKey && key === 't')) {
        e.preventDefault();
        void createTab();
        return;
      }

      if ((isMac && e.metaKey && !e.shiftKey && key === 'w') || (!isMac && e.ctrlKey && e.shiftKey && key === 'w')) {
        e.preventDefault();
        const activeTab = useTermiStore.getState().getActiveTab();
        if (activeTab) {
          void closePane(activeTab.id, activeTab.activePaneId);
        }
        return;
      }

      if ((isMac && e.metaKey && !e.shiftKey && key === 'd') || (!isMac && e.ctrlKey && e.shiftKey && key === 'd')) {
        e.preventDefault();
        void splitActivePane('vertical');
        return;
      }

      if ((isMac && e.metaKey && e.shiftKey && key === 'd') || (!isMac && e.ctrlKey && e.shiftKey && key === 'e')) {
        e.preventDefault();
        void splitActivePane('horizontal');
        return;
      }

      if ((isMac && e.metaKey && !e.shiftKey && key === 'f') || (!isMac && e.ctrlKey && e.shiftKey && key === 'f')) {
        e.preventDefault();
        openSearchForActivePane();
        return;
      }

      if (mod && e.shiftKey && key === 'z') {
        e.preventDefault();
        const cur = useTermiStore.getState().settings.focusMode;
        void updateSettings({ focusMode: !cur });
        return;
      }

      if (mod && e.shiftKey && key === 'l') {
        e.preventDefault();
        const cur = useTermiStore.getState().settings.cleanMode;
        void updateSettings({ cleanMode: !cur });
        return;
      }

      if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) {
        e.preventDefault();
        focusAdjacentPane(1);
        return;
      }

      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowUp')) {
        e.preventDefault();
        focusAdjacentPane(-1);
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    appInfo?.platform,
    createTab,
    splitActivePane,
    closePane,
    focusAdjacentPane,
    updateSettings,
    setCommandPaletteOpen,
    setSettingsOpen,
    openSearchForActivePane,
  ]);

  return (
    <div className="termi-shell" data-testid="termi-app" data-initialized={String(initialized)}>
      {!settings.focusMode && <TitleBar />}

      {settings.focusMode && (
        <button
          type="button"
          className="termi-focus-exit-pill"
          data-testid="btn-exit-focus-mode"
          onClick={() => void updateSettings({ focusMode: false })}
        >
          <Minimize2 size={12} />
          <span>Exit Focus Mode</span>
          <span className="termi-kbd">Ctrl+Shift+Z</span>
        </button>
      )}

      <div className="termi-body">
        <Sidebar />
        <main className="termi-viewport" aria-label="Terminal Workspace">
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
                  isRootSplit={tab.root.type === 'split'}
                  isVisibleTab={isVisible}
                />
              </div>
            );
          })}

          {activeView !== 'terminal' && (
            <Suspense fallback={<div className="termi-module-loading">Loading view...</div>}>
              {activeView === 'commands' && <CommandsView />}
              {activeView === 'workflows' && <WorkflowsView />}
              {activeView === 'devtools' && <DevToolsView />}
              {activeView === 'ai-hub' && <AiHubView />}
            </Suspense>
          )}
        </main>
      </div>

      <StatusBar />
      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
      )}
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal />
        </Suspense>
      )}
    </div>
  );
};
