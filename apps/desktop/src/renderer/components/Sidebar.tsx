import React from 'react';
import {
  BookOpen,
  Bot,
  Eye,
  Loader2,
  Moon,
  Plus,
  Server,
  Settings,
  Sun,
  Terminal,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { useTermiStore, type TermiStoreState } from '../store/useTermiStore.js';
import { collectLeafPanes } from '../terminal/paneTree.js';
import { useI18n } from '../i18n/messages.js';

function shortPath(fullPath: string): string {
  if (!fullPath) return '~';
  const parts = fullPath.replace(/[\\/]+$/, '').split(/[\\/]/);
  if (parts.length <= 2) return fullPath;
  return `…/${parts.slice(-2).join('/')}`;
}

export const Sidebar: React.FC = () => {
  const tabs = useTermiStore((s) => s.tabs);
  const activeTabId = useTermiStore((s) => s.activeTabId);
  const sessions = useTermiStore((s) => s.sessions);
  const profiles = useTermiStore((s) => s.profiles);
  const settings = useTermiStore((s) => s.settings);
  const tabAttention = useTermiStore((s) => s.tabAttention);
  const agentSessions = useTermiStore((s) => s.agentSessions);
  const sessionAgentStatuses = useTermiStore((s) => s.sessionAgentStatuses);
  const activeView = useTermiStore((s) => s.activeView);
  const activeTheme = useTermiStore((s) => s.getActiveTheme());

  const focusPane = useTermiStore((s) => s.focusPane);
  const setActiveTab = useTermiStore((s) => s.setActiveTab);
  const closeTab = useTermiStore((s) => s.closeTab);
  const createTab = useTermiStore((s) => s.createTab);
  const updateSettings = useTermiStore((s) => s.updateSettings);
  const setSettingsOpen = useTermiStore((s) => s.setSettingsOpen);
  const setActiveView = useTermiStore((s) => s.setActiveView);
  const t = useI18n();

  const navItems: Array<{ id: TermiStoreState['activeView']; label: string; icon: React.ReactNode }> = [
    { id: 'terminal', label: t.nav.terminal, icon: <Terminal size={14} /> },
    { id: 'commands', label: t.nav.commands, icon: <BookOpen size={14} /> },
    { id: 'workflows', label: t.nav.workflows, icon: <Workflow size={14} /> },
    { id: 'devtools', label: t.nav.devtools, icon: <Wrench size={14} /> },
    { id: 'connections', label: t.nav.connections, icon: <Server size={14} /> },
    { id: 'ai-hub', label: t.nav.aiHub, icon: <Bot size={14} /> },
  ];

  const collapsed = settings.sidebarCollapsed || settings.focusMode || Boolean(settings.ambient?.zenMode);
  const isVerticalTabs = settings.ambient?.tabLayout === 'vertical';

  const toggleLightDark = () => {
    if (activeTheme.appearance === 'dark') {
      void updateSettings({
        appearanceMode: 'light',
        themeId: settings.lightThemeId || 'porcelain-light',
      });
    } else {
      void updateSettings({
        appearanceMode: 'dark',
        themeId: settings.darkThemeId || 'graphite-glass',
      });
    }
  };

  return (
    <aside
      className={`termi-sidebar ${collapsed ? 'is-collapsed' : ''}`}
      aria-hidden={collapsed}
      data-testid="sidebar"
    >
      <div className="termi-sidebar-scroll">
        <div>
          <div className="termi-sidebar-section-label">
            <span>{t.nav.workspace}</span>
          </div>
          <nav className="termi-sidebar-list" aria-label="Main Workspace Navigation">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`nav-${item.id}`}
                className={`termi-sidebar-item ${activeView === item.id ? 'is-active' : ''}`}
                onClick={() => setActiveView(item.id)}
              >
                <span style={{ display: 'inline-flex', color: activeView === item.id ? 'var(--termi-accent)' : 'var(--termi-text-muted)' }}>
                  {item.icon}
                </span>
                <span className="termi-sidebar-item-title">{item.label}</span>
              </button>
            ))}
          </nav>
        </div>

        {isVerticalTabs && (
          <div data-testid="vertical-tab-list">
            <div className="termi-sidebar-section-label">
              <span>Tabs ({tabs.length})</span>
              <button
                type="button"
                className="termi-icon-btn"
                style={{ width: 18, height: 18 }}
                title="New Tab"
                onClick={() => void createTab()}
              >
                <Plus size={12} />
              </button>
            </div>
            <div className="termi-sidebar-list">
              {tabs.map((tab) => {
                const isSelected = tab.id === activeTabId;
                const leaves = collectLeafPanes(tab.root);
                const isRunning = leaves.some((l) => sessions[l.sessionId]?.promptState === 'executing');
                const hasError = leaves.some((l) => {
                  const code = sessions[l.sessionId]?.exitCode;
                  return code !== null && code !== undefined && code !== 0;
                });
                const needsAttention = Boolean(tabAttention[tab.id]);
                return (
                  <div
                    key={tab.id}
                    className={`termi-sidebar-item termi-vtab-row ${isSelected ? 'is-active' : ''}`}
                    data-testid={`vtab-${tab.id}`}
                    style={tab.tabColor ? { borderLeft: `3px solid ${tab.tabColor}` } : undefined}
                    onClick={() => setActiveTab(tab.id)}
                    role="tab"
                    aria-selected={isSelected}
                  >
                    {isRunning ? (
                      <Loader2 size={12} className="termi-act-icon-spin" style={{ color: 'var(--termi-accent)', flexShrink: 0 }} />
                    ) : (
                      <span
                        className={`termi-tab-dot ${needsAttention ? 'is-attention' : hasError ? 'is-error' : ''}`}
                        data-testid={needsAttention ? 'tab-attention-dot' : undefined}
                      />
                    )}
                    <span className="termi-sidebar-item-title" style={{ flex: 1 }}>
                      {tab.title}
                    </span>
                    {leaves.some((l) => agentSessions[l.sessionId]) && (
                      <span
                        className={`termi-badge ${
                          leaves.some((l) => agentSessions[l.sessionId]?.state === 'waiting-approval')
                            ? 'is-warning'
                            : leaves.some((l) => agentSessions[l.sessionId]?.state === 'error')
                              ? 'is-error'
                              : leaves.some((l) => agentSessions[l.sessionId]?.state === 'completed')
                                ? 'is-success'
                                : ''
                        }`}
                        style={{ fontSize: 9, padding: '1px 4px' }}
                      >
                        AI
                      </span>
                    )}
                    <button
                      type="button"
                      className="termi-icon-btn"
                      style={{ width: 18, height: 18 }}
                      aria-label={`Close ${tab.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void closeTab(tab.id);
                      }}
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <div className="termi-sidebar-section-label">
            <span>{t.nav.sessions}</span>
            <span>{Object.keys(sessions).length}</span>
          </div>
          <div className="termi-sidebar-list">
            {tabs.map((tab, idx) => {
              const leaves = collectLeafPanes(tab.root);
              return leaves.map((leaf, leafIdx) => {
                const session = sessions[leaf.sessionId];
                const isSelected = tab.id === activeTabId && tab.activePaneId === leaf.id;
                return (
                  <button
                    key={leaf.id}
                    type="button"
                    className={`termi-sidebar-item ${isSelected ? 'is-active' : ''}`}
                    onClick={() => {
                      setActiveView('terminal');
                      focusPane(tab.id, leaf.id);
                    }}
                  >
                    <Terminal size={14} style={{ flexShrink: 0, color: isSelected ? 'var(--termi-accent)' : 'var(--termi-text-muted)' }} />
                    <div className="termi-sidebar-item-main">
                      <span className="termi-sidebar-item-title">
                        {session?.shellName ?? tab.title}
                        {leaves.length > 1 ? ` · ${idx + 1}.${leafIdx + 1}` : ''}
                      </span>
                      <span className="termi-sidebar-item-sub">
                        {shortPath(session?.cwd ?? '')}
                      </span>
                    </div>
                    {sessionAgentStatuses[leaf.sessionId] && (
                      <span
                        className={`termi-badge ${
                          sessionAgentStatuses[leaf.sessionId].status === 'waiting_input'
                            ? 'is-warning'
                            : sessionAgentStatuses[leaf.sessionId].status === 'error'
                              ? 'is-error'
                              : sessionAgentStatuses[leaf.sessionId].status === 'done'
                                ? 'is-success'
                                : ''
                        }`}
                        data-testid={`sidebar-agent-status-${leaf.sessionId}`}
                        data-status={sessionAgentStatuses[leaf.sessionId].status}
                        data-source={sessionAgentStatuses[leaf.sessionId].source}
                        title={t.cockpit.sources[sessionAgentStatuses[leaf.sessionId].source]}
                        style={{ fontSize: 9, padding: '1px 4px' }}
                      >
                        {t.cockpit.statuses[sessionAgentStatuses[leaf.sessionId].status]}
                      </span>
                    )}
                    {!sessionAgentStatuses[leaf.sessionId] &&
                      session?.exitCode !== null &&
                      session?.exitCode !== undefined &&
                      session.exitCode !== 0 && (
                        <span className="termi-badge is-error">{session.exitCode}</span>
                      )}
                  </button>
                );
              });
            })}
          </div>
        </div>

        <div>
          <div className="termi-sidebar-section-label">
            <span>{t.nav.shellProfiles}</span>
            <span>{profiles.length}</span>
          </div>
          <div className="termi-sidebar-list">
            {profiles.map((profile) => (
              <button
                key={profile.id}
                type="button"
                className="termi-sidebar-item"
                data-testid={`profile-launch-${profile.id}`}
                onClick={() => {
                  setActiveView('terminal');
                  void createTab({ profileId: profile.id });
                }}
              >
                <Plus size={13} style={{ flexShrink: 0, color: 'var(--termi-text-muted)' }} />
                <div className="termi-sidebar-item-main">
                  <span className="termi-sidebar-item-title">{profile.name}</span>
                  <span className="termi-sidebar-item-sub">
                    {profile.shellIntegrationSupported ? t.nav.oscReady : t.nav.nativePty}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="termi-sidebar-footer">
        <button
          type="button"
          className={`termi-icon-btn ${settings.cleanMode ? 'is-active' : ''}`}
          title="Toggle Clean Mode (Ctrl+Shift+L)"
          aria-label="Toggle Clean Mode"
          onClick={() => void updateSettings({ cleanMode: !settings.cleanMode })}
        >
          <Eye size={14} />
        </button>

        <button
          type="button"
          className="termi-icon-btn"
          title={`Switch to ${activeTheme.appearance === 'dark' ? 'Porcelain Light' : 'Graphite Glass'}`}
          aria-label="Toggle Light/Dark Theme"
          onClick={toggleLightDark}
        >
          {activeTheme.appearance === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </button>

        <button
          type="button"
          className="termi-icon-btn"
          title="Settings"
          aria-label="Settings"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings size={14} />
        </button>
      </div>
    </aside>
  );
};
