import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Code2,
  Columns2,
  Download,
  Eye,
  Keyboard,
  Lock,
  Maximize2,
  Palette,
  PanelLeft,
  Plus,
  Radio,
  Rows2,
  Search,
  Settings,
  ShieldAlert,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import { fuzzyMatchScore } from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';
import { terminalManager } from '../terminal/TerminalInstanceManager.js';
import { useI18n } from '../i18n/messages.js';

interface PaletteAction {
  id: string;
  label: string;
  category: string;
  keywords?: string;
  shortcut?: string;
  previewThemeId?: string;
  icon: React.ReactNode;
  run: () => void | Promise<void>;
}

export const CommandPalette: React.FC = () => {
  const open = useTermiStore((s) => s.commandPaletteOpen);
  const setOpen = useTermiStore((s) => s.setCommandPaletteOpen);
  const appInfo = useTermiStore((s) => s.appInfo);
  const profiles = useTermiStore((s) => s.profiles);
  const themes = useTermiStore((s) => s.themes);
  const settings = useTermiStore((s) => s.settings);
  const activeTab = useTermiStore((s) => s.getActiveTab());
  const activeSession = useTermiStore((s) => s.getActiveSession());

  const createTab = useTermiStore((s) => s.createTab);
  const splitActivePane = useTermiStore((s) => s.splitActivePane);
  const closePane = useTermiStore((s) => s.closePane);
  const createNewWindow = useTermiStore((s) => s.createNewWindow);
  const toggleQuakeMode = useTermiStore((s) => s.toggleQuakeMode);
  const launchElevated = useTermiStore((s) => s.launchElevated);
  const togglePaneZoom = useTermiStore((s) => s.togglePaneZoom);
  const swapActivePane = useTermiStore((s) => s.swapActivePane);
  const duplicateActivePane = useTermiStore((s) => s.duplicateActivePane);
  const moveActivePaneToNewTab = useTermiStore((s) => s.moveActivePaneToNewTab);
  const toggleReadOnlyPane = useTermiStore((s) => s.toggleReadOnlyPane);
  const toggleBroadcastInput = useTermiStore((s) => s.toggleBroadcastInput);
  const toggleMarkMode = useTermiStore((s) => s.toggleMarkMode);
  const jumpToPromptMark = useTermiStore((s) => s.jumpToPromptMark);
  const copyLastCommandOutput = useTermiStore((s) => s.copyLastCommandOutput);
  const exportActiveBuffer = useTermiStore((s) => s.exportActiveBuffer);
  const setTabSwitcherOpen = useTermiStore((s) => s.setTabSwitcherOpen);
  const setSettingsJsonOpen = useTermiStore((s) => s.setSettingsJsonOpen);
  const updateSettings = useTermiStore((s) => s.updateSettings);
  const setSettingsOpen = useTermiStore((s) => s.setSettingsOpen);
  const setPreviewThemeId = useTermiStore((s) => s.setPreviewThemeId);
  const setActiveView = useTermiStore((s) => s.setActiveView);
  const openSearchForActivePane = useTermiStore((s) => s.openSearchForActivePane);
  const t = useI18n();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const kb = appInfo?.keyboardConventions;

  const actions = useMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      {
        id: 'new-tab',
        label: 'New Terminal Tab',
        category: 'Session',
        shortcut: kb?.newTab,
        icon: <Plus size={14} />,
        run: () => createTab(),
      },
      {
        id: 'split-vertical',
        label: 'Split Pane Right (Vertical)',
        category: 'Layout',
        shortcut: kb?.splitVertical,
        icon: <Columns2 size={14} />,
        run: () => splitActivePane('vertical'),
      },
      {
        id: 'split-horizontal',
        label: 'Split Pane Down (Horizontal)',
        category: 'Layout',
        shortcut: kb?.splitHorizontal,
        icon: <Rows2 size={14} />,
        run: () => splitActivePane('horizontal'),
      },
      {
        id: 'find-terminal',
        label: 'Find in Terminal Output',
        category: 'Terminal',
        shortcut: kb?.find,
        icon: <Search size={14} />,
        run: () => openSearchForActivePane(),
      },
      {
        id: 'clear-terminal',
        label: 'Clear Active Terminal Buffer',
        category: 'Terminal',
        icon: <Trash2 size={14} />,
        run: () => {
          if (activeSession) terminalManager.clear(activeSession.sessionId);
        },
      },
      {
        id: 'toggle-sidebar',
        label: settings.sidebarCollapsed ? 'Show Sidebar' : 'Hide Sidebar',
        category: 'View',
        shortcut: kb?.toggleSidebar,
        icon: <PanelLeft size={14} />,
        run: () => updateSettings({ sidebarCollapsed: !settings.sidebarCollapsed }),
      },
      {
        id: 'toggle-focus',
        label: settings.focusMode ? 'Exit Focus Mode' : 'Enter Focus Mode',
        category: 'View',
        shortcut: kb?.toggleFocusMode,
        icon: <Maximize2 size={14} />,
        run: () => updateSettings({ focusMode: !settings.focusMode }),
      },
      {
        id: 'toggle-clean',
        label: settings.cleanMode ? 'Disable Clean Mode' : 'Enable Clean Mode',
        category: 'View',
        shortcut: kb?.toggleCleanMode,
        icon: <Eye size={14} />,
        run: () => updateSettings({ cleanMode: !settings.cleanMode }),
      },
      {
        id: 'toggle-reduced-motion',
        label: settings.reducedMotion ? 'Disable Reduced Motion' : 'Enable Reduced Motion',
        category: 'Accessibility',
        icon: <Zap size={14} />,
        run: () => updateSettings({ reducedMotion: !settings.reducedMotion }),
      },
      {
        id: 'toggle-perf-mode',
        label: settings.performanceMode ? 'Disable Performance Mode' : 'Enable Performance Mode',
        category: 'Performance',
        icon: <Zap size={14} />,
        run: () => updateSettings({ performanceMode: !settings.performanceMode }),
      },
      {
        id: 'new-window',
        label: 'New Termi Window',
        category: 'Window',
        shortcut: 'Ctrl+Shift+N',
        icon: <Plus size={14} />,
        run: () => createNewWindow(),
      },
      {
        id: 'toggle-quake',
        label: 'Toggle Quake Dropdown Window',
        category: 'Window',
        shortcut: 'Ctrl+Alt+`',
        icon: <Zap size={14} />,
        run: () => toggleQuakeMode(),
      },
      {
        id: 'open-as-admin',
        label: 'Open Elevated Administrator Window',
        category: 'Window',
        icon: <ShieldAlert size={14} />,
        run: () => launchElevated(),
      },
      {
        id: 'tab-switcher',
        label: 'Open Visual Tab Switcher',
        category: 'Session',
        shortcut: 'Ctrl+Alt+Tab',
        icon: <Terminal size={14} />,
        run: () => setTabSwitcherOpen(true),
      },
      {
        id: 'pane-zoom',
        label: 'Toggle Pane Zoom (Maximize Active Pane)',
        category: 'Layout',
        shortcut: 'Ctrl+Shift+Enter',
        icon: <Maximize2 size={14} />,
        run: () => togglePaneZoom(),
      },
      {
        id: 'duplicate-pane',
        label: 'Duplicate Active Pane',
        category: 'Layout',
        shortcut: 'Alt+Shift+D',
        icon: <Columns2 size={14} />,
        run: () => duplicateActivePane(),
      },
      {
        id: 'swap-pane',
        label: 'Swap Active Pane with Neighbor',
        category: 'Layout',
        shortcut: 'Ctrl+Alt+S',
        icon: <Columns2 size={14} />,
        run: () => swapActivePane(),
      },
      {
        id: 'move-pane-new-tab',
        label: 'Move Active Pane to New Tab',
        category: 'Layout',
        icon: <Terminal size={14} />,
        run: () => moveActivePaneToNewTab(),
      },
      {
        id: 'toggle-readonly',
        label: 'Toggle Read-Only Lock on Active Pane',
        category: 'Terminal',
        shortcut: 'Ctrl+Shift+R',
        icon: <Lock size={14} />,
        run: () => toggleReadOnlyPane(),
      },
      {
        id: 'toggle-broadcast',
        label: 'Toggle Broadcast Input to Active Tab',
        category: 'Terminal',
        shortcut: 'Ctrl+Shift+B',
        icon: <Radio size={14} />,
        run: () => toggleBroadcastInput(),
      },
      {
        id: 'toggle-mark-mode',
        label: 'Toggle Mark Mode (Keyboard Text Selection)',
        category: 'Terminal',
        shortcut: 'Ctrl+Shift+M',
        icon: <Keyboard size={14} />,
        run: () => toggleMarkMode(),
      },
      {
        id: 'jump-prev-prompt',
        label: 'Jump to Previous Command Mark (OSC 133)',
        category: 'Navigation',
        shortcut: 'Ctrl+Shift+Up',
        icon: <Search size={14} />,
        run: () => jumpToPromptMark('prev'),
      },
      {
        id: 'jump-next-prompt',
        label: 'Jump to Next Command Mark (OSC 133)',
        category: 'Navigation',
        shortcut: 'Ctrl+Shift+Down',
        icon: <Search size={14} />,
        run: () => jumpToPromptMark('next'),
      },
      {
        id: 'copy-last-output',
        label: 'Copy Last Command Output',
        category: 'Terminal',
        icon: <Terminal size={14} />,
        run: async () => {
          await copyLastCommandOutput();
        },
      },
      {
        id: 'export-buffer',
        label: 'Export Terminal Buffer to File...',
        category: 'Terminal',
        icon: <Download size={14} />,
        run: () => exportActiveBuffer(),
      },
      {
        id: 'open-settings',
        label: 'Open Preferences & Settings',
        category: 'App',
        shortcut: kb?.settings,
        icon: <Settings size={14} />,
        run: () => setSettingsOpen(true),
      },
      {
        id: 'open-settings-json',
        label: 'Open Settings JSON Editor',
        category: 'App',
        shortcut: 'Ctrl+Shift+,',
        icon: <Code2 size={14} />,
        run: () => setSettingsJsonOpen(true),
      },
      {
        id: 'open-keybindings',
        label: 'Open Keyboard Shortcuts Editor',
        category: 'App',
        icon: <Keyboard size={14} />,
        run: () => setSettingsOpen(true, 'keybindings'),
      },
      {
        id: 'open-profiles',
        label: 'Open Shell Profiles Customization',
        category: 'App',
        icon: <Terminal size={14} />,
        run: () => setSettingsOpen(true, 'profiles'),
      },
      {
        id: 'is-smart',
        label: 'IntelliSense: Smart Mode',
        category: 'IntelliSense',
        icon: <Terminal size={14} />,
        run: () => updateSettings({ intellisense: { mode: 'smart' } }),
      },
      {
        id: 'is-basic',
        label: 'IntelliSense: Basic Mode',
        category: 'IntelliSense',
        icon: <Terminal size={14} />,
        run: () => updateSettings({ intellisense: { mode: 'basic' } }),
      },
      {
        id: 'is-off',
        label: 'IntelliSense: Off (Native Shell)',
        category: 'IntelliSense',
        icon: <Terminal size={14} />,
        run: () => updateSettings({ intellisense: { mode: 'off' } }),
      },
      {
        id: 'nav-terminal',
        label: 'Go to Terminal Workspace',
        category: 'Navigation',
        icon: <Terminal size={14} />,
        run: () => setActiveView('terminal'),
      },
      {
        id: 'nav-commands',
        label: 'Open Command Intelligence & Error Doctor',
        category: 'Navigation',
        icon: <Search size={14} />,
        run: () => setActiveView('commands'),
      },
      {
        id: 'nav-workflows',
        label: 'Open Automation Studio (Workflows)',
        category: 'Navigation',
        icon: <Zap size={14} />,
        run: () => setActiveView('workflows'),
      },
      {
        id: 'nav-devtools',
        label: 'Open Developer Tools, Environments & Git/SSH/GPG',
        category: 'Navigation',
        icon: <Settings size={14} />,
        run: () => setActiveView('devtools'),
      },
      {
        id: 'nav-ai-hub',
        label: 'Open AI Hub, MCP & Skills/Plugins',
        category: 'Navigation',
        icon: <Terminal size={14} />,
        run: () => setActiveView('ai-hub'),
      },
    ];

    if (activeTab) {
      base.push({
        id: 'close-pane',
        label: 'Close Active Pane',
        category: 'Layout',
        shortcut: kb?.closePane,
        icon: <Trash2 size={14} />,
        run: () => closePane(activeTab.id, activeTab.activePaneId),
      });
    }

    for (const profile of profiles) {
      base.push({
        id: `profile-${profile.id}`,
        label: `New Tab: ${profile.name}`,
        category: 'Shell Profile',
        icon: <Terminal size={14} />,
        run: () => createTab({ profileId: profile.id }),
      });
    }

    for (const theme of themes) {
      base.push({
        id: `theme-${theme.meta.id}`,
        label: `Theme: ${theme.meta.name}`,
        category: 'Theme',
        keywords: `appearance color palette ${theme.appearance} ${theme.meta.id}`,
        previewThemeId: theme.meta.id,
        icon: <Palette size={14} />,
        run: () =>
          updateSettings({
            appearanceMode: theme.appearance,
            themeId: theme.meta.id,
          }),
      });
    }

    return base;
  }, [
    kb,
    profiles,
    themes,
    settings.sidebarCollapsed,
    settings.focusMode,
    settings.cleanMode,
    settings.reducedMotion,
    settings.performanceMode,
    activeTab,
    activeSession,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return actions;
    return actions
      .map((a) => ({
        action: a,
        score: fuzzyMatchScore(q, `${a.label} ${a.category} ${a.keywords ?? ''}`),
      }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.action);
  }, [actions, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      setPreviewThemeId(null);
    }
  }, [open, setPreviewThemeId]);

  useEffect(() => {
    return () => {
      if (useTermiStore.getState().previewThemeId !== null) {
        useTermiStore.getState().setPreviewThemeId(null);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const item = filtered[selectedIndex];
    if (item?.previewThemeId) {
      setPreviewThemeId(item.previewThemeId);
    } else if (useTermiStore.getState().previewThemeId !== null) {
      setPreviewThemeId(null);
    }
  }, [open, filtered, selectedIndex, setPreviewThemeId]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const execute = (action: PaletteAction | undefined) => {
    if (!action) return;
    setPreviewThemeId(null);
    setOpen(false);
    void action.run();
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="termi-dialog-overlay" />
        <Dialog.Content
          className="termi-palette-content"
          aria-describedby={undefined}
          data-testid="command-palette"
        >
          <Dialog.Title style={{ display: 'none' }}>{t.palette.title}</Dialog.Title>
          <div className="termi-palette-input-row">
            <Search size={15} style={{ color: 'var(--termi-text-muted)' }} />
            <input
              ref={inputRef}
              className="termi-palette-input"
              placeholder={t.palette.placeholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSelectedIndex((i) => Math.min(filtered.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSelectedIndex((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  execute(filtered[selectedIndex]);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setOpen(false);
                }
              }}
            />
            <span className="termi-kbd">Esc</span>
          </div>

          <div className="termi-palette-list" role="listbox">
            {filtered.length === 0 ? (
              <div style={{ padding: '20px 12px', textAlign: 'center', color: 'var(--termi-text-muted)' }}>
                {t.palette.noMatches}
              </div>
            ) : (
              filtered.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={idx === selectedIndex}
                  className={`termi-palette-item ${idx === selectedIndex ? 'is-selected' : ''}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => execute(item)}
                >
                  <span className="termi-palette-item-left">
                    <span style={{ color: 'var(--termi-accent)', display: 'inline-flex' }}>
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                    <span className="termi-palette-category">{item.category}</span>
                  </span>
                  {item.shortcut && <span className="termi-kbd">{item.shortcut}</span>}
                </button>
              ))
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
