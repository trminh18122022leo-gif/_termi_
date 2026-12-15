import React from 'react';
import {
  Eye,
  Moon,
  Plus,
  Settings,
  SlidersHorizontal,
  Sun,
  Terminal,
} from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import { collectLeafPanes } from '../terminal/paneTree.js';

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
  const activeTheme = useTermiStore((s) => s.getActiveTheme());

  const focusPane = useTermiStore((s) => s.focusPane);
  const createTab = useTermiStore((s) => s.createTab);
  const updateSettings = useTermiStore((s) => s.updateSettings);
  const setSettingsOpen = useTermiStore((s) => s.setSettingsOpen);

  const collapsed = settings.sidebarCollapsed || settings.focusMode;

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
            <span>Sessions</span>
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
                    onClick={() => focusPane(tab.id, leaf.id)}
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
                    {session?.exitCode !== null && session?.exitCode !== undefined && session.exitCode !== 0 && (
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
            <span>Shell Profiles</span>
            <span>{profiles.length}</span>
          </div>
          <div className="termi-sidebar-list">
            {profiles.map((profile) => (
              <button
                key={profile.id}
                type="button"
                className="termi-sidebar-item"
                data-testid={`profile-launch-${profile.id}`}
                onClick={() => void createTab({ profileId: profile.id })}
              >
                <Plus size={13} style={{ flexShrink: 0, color: 'var(--termi-text-muted)' }} />
                <div className="termi-sidebar-item-main">
                  <span className="termi-sidebar-item-title">{profile.name}</span>
                  <span className="termi-sidebar-item-sub">
                    {profile.shellIntegrationSupported ? 'OSC ready' : 'Native PTY'}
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
          title="Appearance & Themes"
          aria-label="Appearance Settings"
          onClick={() => setSettingsOpen(true, 'appearance')}
        >
          <SlidersHorizontal size={14} />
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
