import React from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ChevronDown,
  Columns2,
  Maximize2,
  PanelLeft,
  Plus,
  Rows2,
  Search,
  Settings,
  Terminal,
  X,
} from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import { collectLeafPanes } from '../terminal/paneTree.js';
import { useI18n } from '../i18n/messages.js';

export const TitleBar: React.FC = () => {
  const appInfo = useTermiStore((s) => s.appInfo);
  const tabs = useTermiStore((s) => s.tabs);
  const activeTabId = useTermiStore((s) => s.activeTabId);
  const sessions = useTermiStore((s) => s.sessions);
  const profiles = useTermiStore((s) => s.profiles);
  const settings = useTermiStore((s) => s.settings);

  const createTab = useTermiStore((s) => s.createTab);
  const closeTab = useTermiStore((s) => s.closeTab);
  const setActiveTab = useTermiStore((s) => s.setActiveTab);
  const splitActivePane = useTermiStore((s) => s.splitActivePane);
  const updateSettings = useTermiStore((s) => s.updateSettings);
  const setCommandPaletteOpen = useTermiStore((s) => s.setCommandPaletteOpen);
  const setSettingsOpen = useTermiStore((s) => s.setSettingsOpen);
  const t = useI18n();

  const isWin = appInfo?.platform === 'win32';
  const isMac = appInfo?.platform === 'darwin';

  return (
    <header
      className={`termi-titlebar ${isWin ? 'is-windows' : ''} ${isMac ? 'is-mac' : ''}`}
      data-testid="titlebar"
    >
      <div className="termi-titlebar-group">
        <button
          type="button"
          className={`termi-icon-btn ${!settings.sidebarCollapsed ? 'is-active' : ''}`}
          title="Toggle Sidebar (Ctrl+B)"
          aria-label="Toggle Sidebar"
          data-testid="btn-toggle-sidebar"
          onClick={() => void updateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })}
        >
          <PanelLeft size={15} />
        </button>

        {!settings.cleanMode && (
          <div className="termi-brand-mark" aria-label="Termi">
            <span className="termi-brand-glyph">
              <Terminal size={11} />
            </span>
            <span>Termi</span>
          </div>
        )}
      </div>

      <div className="termi-tabstrip" role="tablist" aria-label="Terminal Tabs">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const leaves = collectLeafPanes(tab.root);
          const firstSession = leaves[0] ? sessions[leaves[0].sessionId] : undefined;
          const hasError = leaves.some((l) => {
            const code = sessions[l.sessionId]?.exitCode;
            return code !== null && code !== undefined && code !== 0;
          });

          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              data-testid={`tab-${tab.id}`}
              className={`termi-tab ${isActive ? 'is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab(tab.id);
                }
              }}
            >
              <span className={`termi-tab-dot ${hasError ? 'is-error' : ''}`} />
              <span className="termi-tab-title">
                {tab.title}
                {leaves.length > 1 ? ` (${leaves.length})` : ''}
              </span>
              {firstSession?.status === 'exited' && (
                <span style={{ fontSize: 10, color: 'var(--termi-text-muted)' }}>exited</span>
              )}
              <button
                type="button"
                className="termi-tab-close"
                aria-label={`Close ${tab.title}`}
                title="Close Tab"
                onClick={(e) => {
                  e.stopPropagation();
                  void closeTab(tab.id);
                }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}

        <div className="termi-titlebar-group" style={{ marginLeft: 2 }}>
          <button
            type="button"
            className="termi-icon-btn"
            title={`New Tab (${appInfo?.keyboardConventions.newTab ?? 'Ctrl+Shift+T'})`}
            aria-label="New Tab"
            data-testid="btn-new-tab"
            onClick={() => void createTab()}
          >
            <Plus size={15} />
          </button>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="termi-icon-btn"
                style={{ width: 20 }}
                title="New Tab with Shell Profile"
                aria-label="Select Shell Profile"
                data-testid="btn-profile-dropdown"
              >
                <ChevronDown size={13} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="termi-dropdown-content" sideOffset={6} align="start">
                <DropdownMenu.Label className="termi-dropdown-label">
                  {t.titlebar.installedShells}
                </DropdownMenu.Label>
                {profiles.map((profile) => (
                  <DropdownMenu.Item
                    key={profile.id}
                    className="termi-dropdown-item"
                    onSelect={() => void createTab({ profileId: profile.id })}
                  >
                    <span>{profile.name}</span>
                    {profile.isDefault && (
                      <span className="termi-kbd">{t.titlebar.defaultBadge}</span>
                    )}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      <div className="termi-titlebar-group">
        {!settings.cleanMode && (
          <>
            <button
              type="button"
              className="termi-icon-btn"
              title={`Split Right (${appInfo?.keyboardConventions.splitVertical ?? 'Ctrl+Shift+D'})`}
              aria-label="Split Vertical"
              data-testid="btn-split-vertical"
              onClick={() => void splitActivePane('vertical')}
            >
              <Columns2 size={15} />
            </button>

            <button
              type="button"
              className="termi-icon-btn"
              title={`Split Down (${appInfo?.keyboardConventions.splitHorizontal ?? 'Ctrl+Shift+E'})`}
              aria-label="Split Horizontal"
              data-testid="btn-split-horizontal"
              onClick={() => void splitActivePane('horizontal')}
            >
              <Rows2 size={15} />
            </button>

            <button
              type="button"
              className="termi-pill-btn"
              title="Open Command Palette"
              aria-label="Command Palette"
              data-testid="btn-command-palette"
              onClick={() => setCommandPaletteOpen(true)}
            >
              <Search size={12} />
              <span>{t.titlebar.commandsBtn}</span>
              <span className="termi-kbd">{isMac ? '⌘K' : 'Ctrl+K'}</span>
            </button>
          </>
        )}

        <button
          type="button"
          className={`termi-icon-btn ${settings.focusMode ? 'is-active' : ''}`}
          title={`Focus Mode (${appInfo?.keyboardConventions.toggleFocusMode ?? 'Ctrl+Shift+Z'})`}
          aria-label="Toggle Focus Mode"
          data-testid="btn-focus-mode"
          onClick={() => void updateSettings({ focusMode: !settings.focusMode })}
        >
          <Maximize2 size={14} />
        </button>

        <button
          type="button"
          className="termi-icon-btn"
          title={`Settings (${appInfo?.keyboardConventions.settings ?? 'Ctrl+,'})`}
          aria-label="Open Settings"
          data-testid="btn-settings"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings size={15} />
        </button>
      </div>
    </header>
  );
};
