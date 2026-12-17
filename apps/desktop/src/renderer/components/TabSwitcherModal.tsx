import React, { useEffect, useRef, useState } from 'react';
import { Search, Terminal } from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import { collectLeafPanes } from '../terminal/paneTree.js';
import { useI18n } from '../i18n/messages.js';

export const TabSwitcherModal: React.FC = () => {
  const open = useTermiStore((s) => s.tabSwitcherOpen);
  const setOpen = useTermiStore((s) => s.setTabSwitcherOpen);
  const tabs = useTermiStore((s) => s.tabs);
  const tabMruOrder = useTermiStore((s) => s.tabMruOrder);
  const activeTabId = useTermiStore((s) => s.activeTabId);
  const sessions = useTermiStore((s) => s.sessions);
  const setActiveTab = useTermiStore((s) => s.setActiveTab);
  const t = useI18n();

  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  if (!open) return null;

  const orderedTabs = [...tabs].sort((a, b) => {
    const ia = tabMruOrder.indexOf(a.id);
    const ib = tabMruOrder.indexOf(b.id);
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
  });

  const q = query.trim().toLowerCase();
  const filtered = orderedTabs.filter((tab) => {
    if (!q) return true;
    const leaves = collectLeafPanes(tab.root);
    const cwd = leaves[0] ? sessions[leaves[0].sessionId]?.cwd ?? '' : '';
    return tab.title.toLowerCase().includes(q) || cwd.toLowerCase().includes(q);
  });

  const handleSelect = (tabId: string) => {
    setActiveTab(tabId);
    setOpen(false);
  };

  return (
    <div
      className="termi-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t.modals.tabSwitcherTitle}
      data-testid="tab-switcher-modal"
      onClick={() => setOpen(false)}
    >
      <div className="termi-palette" onClick={(e) => e.stopPropagation()}>
        <div className="termi-palette-input-wrap">
          <Search size={14} style={{ color: 'var(--termi-text-muted)' }} />
          <input
            ref={inputRef}
            className="termi-palette-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            placeholder={t.modals.tabSwitcherPlaceholder}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setOpen(false);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && filtered[selectedIdx]) {
                e.preventDefault();
                handleSelect(filtered[selectedIdx].id);
              }
            }}
          />
        </div>
        <div className="termi-palette-list">
          {filtered.map((tab, i) => {
            const leaves = collectLeafPanes(tab.root);
            const firstSess = leaves[0] ? sessions[leaves[0].sessionId] : undefined;
            return (
              <button
                key={tab.id}
                type="button"
                className={`termi-palette-item ${i === selectedIdx ? 'is-selected' : ''}`}
                onClick={() => handleSelect(tab.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    className="termi-tab-dot"
                    style={tab.tabColor ? { background: tab.tabColor } : undefined}
                  />
                  <Terminal size={13} />
                  <span>{tab.title}</span>
                  {tab.id === activeTabId && <span className="termi-badge is-success">active</span>}
                </div>
                <span className="termi-muted-sm">{firstSess?.cwd ?? ''}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
