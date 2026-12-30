import React, { useState } from 'react';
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
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import { TAB_COLOR_PRESETS, useTermiStore } from '../store/useTermiStore.js';
import { collectLeafPanes } from '../terminal/paneTree.js';
import { useI18n } from '../i18n/messages.js';

interface TabContextMenuState {
  tabId: string;
  x: number;
  y: number;
}

export const TitleBar: React.FC = () => {
  const appInfo = useTermiStore((s) => s.appInfo);
  const windowId = useTermiStore((s) => s.windowId);
  const isElevated = useTermiStore((s) => s.isElevated);
  const isQuake = useTermiStore((s) => s.isQuake);
  const openWindows = useTermiStore((s) => s.openWindows);
  const tabs = useTermiStore((s) => s.tabs);
  const activeTabId = useTermiStore((s) => s.activeTabId);
  const sessions = useTermiStore((s) => s.sessions);
  const profiles = useTermiStore((s) => s.profiles);
  const settings = useTermiStore((s) => s.settings);
  const tabAttention = useTermiStore((s) => s.tabAttention);
  const agentSessions = useTermiStore((s) => s.agentSessions);
  const sessionAgentStatuses = useTermiStore((s) => s.sessionAgentStatuses);
  const isVerticalTabs = settings.ambient?.tabLayout === 'vertical';

  const createTab = useTermiStore((s) => s.createTab);
  const closeTab = useTermiStore((s) => s.closeTab);
  const closeOtherTabs = useTermiStore((s) => s.closeOtherTabs);
  const closeTabsToRight = useTermiStore((s) => s.closeTabsToRight);
  const duplicateTab = useTermiStore((s) => s.duplicateTab);
  const reorderTabs = useTermiStore((s) => s.reorderTabs);
  const renameTab = useTermiStore((s) => s.renameTab);
  const setTabColor = useTermiStore((s) => s.setTabColor);
  const transferTabToWindow = useTermiStore((s) => s.transferTabToWindow);
  const setActiveTab = useTermiStore((s) => s.setActiveTab);
  const splitActivePane = useTermiStore((s) => s.splitActivePane);
  const createNewWindow = useTermiStore((s) => s.createNewWindow);
  const toggleQuakeMode = useTermiStore((s) => s.toggleQuakeMode);
  const launchElevated = useTermiStore((s) => s.launchElevated);
  const updateSettings = useTermiStore((s) => s.updateSettings);
  const setCommandPaletteOpen = useTermiStore((s) => s.setCommandPaletteOpen);
  const setSettingsOpen = useTermiStore((s) => s.setSettingsOpen);
  const t = useI18n();

  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [tabCtxMenu, setTabCtxMenu] = useState<TabContextMenuState | null>(null);

  const isWin = appInfo?.platform === 'win32';
  const isMac = appInfo?.platform === 'darwin';
  const otherWindows = openWindows.filter((w) => w.id !== windowId && !w.isQuake);

  const commitRename = () => {
    if (renamingTabId) {
      renameTab(renamingTabId, renameDraft);
    }
    setRenamingTabId(null);
  };

  return (
    <>
      <header
        className={`termi-titlebar ${isWin ? 'is-windows' : ''} ${isMac ? 'is-mac' : ''} ${isElevated ? 'is-elevated' : ''}`}
        data-testid="titlebar"
        data-elevated={String(isElevated)}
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

          {isElevated && (
            <span
              className="termi-badge is-error"
              data-testid="badge-admin-elevated"
              title="Running with Windows Administrator privileges"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700 }}
            >
              <ShieldAlert size={11} />
              {t.badges.admin}
            </span>
          )}

          {isQuake && (
            <span className="termi-badge is-warning" data-testid="badge-quake-mode">
              {t.badges.quake}
            </span>
          )}
        </div>

        <div
          className="termi-tabstrip"
          role="tablist"
          aria-label="Terminal Tabs"
          style={isVerticalTabs ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
        >
          {tabs.map((tab, tabIdx) => {
            const isActive = tab.id === activeTabId;
            const leaves = collectLeafPanes(tab.root);
            const firstSession = leaves[0] ? sessions[leaves[0].sessionId] : undefined;
            const hasError = leaves.some((l) => {
              const code = sessions[l.sessionId]?.exitCode;
              return code !== null && code !== undefined && code !== 0;
            });
            const isTabRunning = leaves.some((l) => {
              const sess = sessions[l.sessionId];
              return Boolean(sess && sess.promptState === 'executing' && !sess.isAlternateScreen);
            });
            const activeProgress = leaves
              .map((l) => sessions[l.sessionId]?.progress)
              .find((p) => p && p.state !== 'none');

            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                draggable={renamingTabId !== tab.id}
                data-testid={`tab-${tab.id}`}
                data-tab-color={tab.tabColor ?? ''}
                className={`termi-tab ${isActive ? 'is-active' : ''}`}
                style={
                  tab.tabColor
                    ? {
                        borderTop: `2px solid ${tab.tabColor}`,
                      }
                    : undefined
                }
                onDragStart={(e) => {
                  setDragIndex(tabIdx);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null && dragIndex !== tabIdx) {
                    reorderTabs(dragIndex, tabIdx);
                  }
                  setDragIndex(null);
                }}
                onDragEnd={() => setDragIndex(null)}
                onClick={() => {
                  if (!isActive) setActiveTab(tab.id);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setRenamingTabId(tab.id);
                  setRenameDraft(tab.title);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTabCtxMenu({
                    tabId: tab.id,
                    x: Math.min(e.clientX, window.innerWidth - 220),
                    y: Math.min(e.clientY, window.innerHeight - 280),
                  });
                }}
                onKeyDown={(e) => {
                  if (renamingTabId === tab.id) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveTab(tab.id);
                  }
                }}
              >
                <span
                  className={`termi-tab-dot ${isTabRunning ? 'is-running' : tabAttention[tab.id] ? 'is-attention' : hasError ? 'is-error' : ''}`}
                  data-testid={tabAttention[tab.id] ? 'tab-attention-dot' : undefined}
                  style={tab.tabColor && !hasError && !isTabRunning && !tabAttention[tab.id] ? { background: tab.tabColor } : undefined}
                />
                {renamingTabId === tab.id ? (
                  <input
                    className="termi-tab-rename-input"
                    data-testid="tab-rename-input"
                    value={renameDraft}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRename();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setRenamingTabId(null);
                      }
                    }}
                  />
                ) : (
                  <span className="termi-tab-title">
                    {tab.title}
                    {leaves.length > 1 ? ` (${leaves.length})` : ''}
                  </span>
                )}
                {(() => {
                  const statusEntry = leaves
                    .map((l) => sessionAgentStatuses[l.sessionId])
                    .find(Boolean);
                  if (statusEntry) {
                    const cls =
                      statusEntry.status === 'waiting_input'
                        ? 'is-warning'
                        : statusEntry.status === 'error'
                          ? 'is-error'
                          : statusEntry.status === 'done'
                            ? 'is-success'
                            : '';
                    return (
                      <span
                        className={`termi-badge ${cls}`}
                        data-testid="tab-agent-status"
                        data-status={statusEntry.status}
                        data-source={statusEntry.source}
                        title={`${t.cockpit.statuses[statusEntry.status]} (${t.cockpit.sources[statusEntry.source]})`}
                        style={{ fontSize: 9, padding: '1px 4px' }}
                      >
                        {t.cockpit.statuses[statusEntry.status]}
                        {statusEntry.source === 'heuristic' ? ' ~' : ''}
                      </span>
                    );
                  }
                  if (leaves.some((l) => agentSessions[l.sessionId]?.state === 'waiting-approval')) {
                    return (
                      <span className="termi-badge is-warning" style={{ fontSize: 9, padding: '1px 4px' }}>
                        {t.cockpit.statuses.waiting_input}
                      </span>
                    );
                  }
                  return null;
                })()}
                {leaves.some((l) => sessions[l.sessionId]?.sshContext?.connectionState === 'reconnecting') && (
                  <span className="termi-badge is-warning" style={{ fontSize: 9, padding: '1px 4px' }}>
                    SSH…
                  </span>
                )}
                {tab.broadcastInput && (
                  <span className="termi-tab-mini-badge is-warning" title="Broadcast Input Active">
                    BC
                  </span>
                )}
                {firstSession?.status === 'exited' && (
                  <span style={{ fontSize: 10, color: 'var(--termi-text-muted)' }}>
                    {t.titlebar.exited}
                  </span>
                )}
                <button
                  type="button"
                  className="termi-tab-close"
                  aria-label={`Close ${tab.title}`}
                  title={t.titlebar.closeTab}
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeTab(tab.id);
                  }}
                >
                  <X size={12} />
                </button>
                {activeProgress && (
                  <span
                    className={`termi-tab-progress is-${activeProgress.state}`}
                    style={{
                      width:
                        activeProgress.state === 'indeterminate'
                          ? '45%'
                          : `${Math.max(8, activeProgress.value)}%`,
                    }}
                  />
                )}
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
                      onClick={(e) => {
                        if (e.ctrlKey && e.shiftKey && isWin) {
                          e.preventDefault();
                          void launchElevated({ profileId: profile.id });
                        }
                      }}
                      onSelect={() => void createTab({ profileId: profile.id })}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {profile.elevate && <ShieldAlert size={11} style={{ color: 'var(--termi-warning)' }} />}
                        {profile.name}
                      </span>
                      {profile.isDefault && (
                        <span className="termi-kbd">{t.titlebar.defaultBadge}</span>
                      )}
                    </DropdownMenu.Item>
                  ))}
                  <DropdownMenu.Separator className="termi-dropdown-sep" />
                  <DropdownMenu.Item
                    className="termi-dropdown-item"
                    data-testid="menu-new-window"
                    onSelect={() => void createNewWindow()}
                  >
                    <span>{t.titlebar.newWindow}</span>
                    <span className="termi-kbd">Ctrl+Shift+N</span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className="termi-dropdown-item"
                    data-testid="menu-toggle-quake"
                    onSelect={() => void toggleQuakeMode()}
                  >
                    <span>{t.titlebar.quakeMode}</span>
                    <span className="termi-kbd">Ctrl+Alt+`</span>
                  </DropdownMenu.Item>
                  {isWin && (
                    <DropdownMenu.Item
                      className="termi-dropdown-item"
                      data-testid="menu-open-as-admin"
                      onSelect={() => void launchElevated()}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <ShieldAlert size={12} style={{ color: 'var(--termi-warning)' }} />
                        {t.titlebar.openAsAdmin}
                      </span>
                    </DropdownMenu.Item>
                  )}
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

      {tabCtxMenu && (
        <div
          className="termi-ctx-backdrop"
          onClick={() => setTabCtxMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setTabCtxMenu(null);
          }}
        >
          <div
            className="termi-ctx-menu"
            data-testid="tab-context-menu"
            style={{ left: tabCtxMenu.x, top: tabCtxMenu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="termi-ctx-item"
              data-testid="tab-ctx-rename"
              onClick={() => {
                const target = tabs.find((tb) => tb.id === tabCtxMenu.tabId);
                if (target) {
                  setRenamingTabId(target.id);
                  setRenameDraft(target.title);
                }
                setTabCtxMenu(null);
              }}
            >
              {t.titlebar.renameTab}
            </button>
            <div className="termi-ctx-swatches">
              <span className="termi-muted-sm" style={{ fontSize: 11 }}>
                {t.titlebar.tabColor}
              </span>
              <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                {TAB_COLOR_PRESETS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className="termi-color-swatch"
                    data-testid={`tab-color-${hex.slice(1)}`}
                    style={{ background: hex }}
                    title={hex}
                    onClick={() => {
                      setTabColor(tabCtxMenu.tabId, hex);
                      setTabCtxMenu(null);
                    }}
                  />
                ))}
                <button
                  type="button"
                  className="termi-btn-secondary"
                  style={{ height: 20, padding: '0 6px', fontSize: 10 }}
                  onClick={() => {
                    setTabColor(tabCtxMenu.tabId, null);
                    setTabCtxMenu(null);
                  }}
                >
                  ×
                </button>
              </div>
            </div>
            <div className="termi-ctx-sep" />
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                void duplicateTab(tabCtxMenu.tabId);
                setTabCtxMenu(null);
              }}
            >
              {t.titlebar.duplicateTab}
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              data-testid="tab-ctx-tear-out"
              onClick={() => {
                void transferTabToWindow(tabCtxMenu.tabId, 'new');
                setTabCtxMenu(null);
              }}
            >
              {t.titlebar.moveTabNewWindow}
            </button>
            {otherWindows.map((win) => (
              <button
                key={win.id}
                type="button"
                className="termi-ctx-item"
                onClick={() => {
                  void transferTabToWindow(tabCtxMenu.tabId, win.id);
                  setTabCtxMenu(null);
                }}
              >
                {t.titlebar.moveTabToWindow} {win.name}
              </button>
            ))}
            <div className="termi-ctx-sep" />
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                void closeOtherTabs(tabCtxMenu.tabId);
                setTabCtxMenu(null);
              }}
            >
              {t.titlebar.closeOtherTabs}
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                void closeTabsToRight(tabCtxMenu.tabId);
                setTabCtxMenu(null);
              }}
            >
              {t.titlebar.closeTabsRight}
            </button>
            {isWin && (
              <>
                <div className="termi-ctx-sep" />
                <button
                  type="button"
                  className="termi-ctx-item"
                  onClick={() => {
                    void launchElevated();
                    setTabCtxMenu(null);
                  }}
                >
                  {t.titlebar.openAsAdmin}
                </button>
              </>
            )}
            <div className="termi-ctx-sep" />
            <button
              type="button"
              className="termi-ctx-item is-danger"
              onClick={() => {
                void closeTab(tabCtxMenu.tabId);
                setTabCtxMenu(null);
              }}
            >
              {t.titlebar.closeTab}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
