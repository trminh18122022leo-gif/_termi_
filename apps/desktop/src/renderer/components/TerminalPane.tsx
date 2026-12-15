import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Columns2,
  RotateCw,
  Rows2,
  Search,
  X,
} from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import { useIntelliSenseStore } from '../intellisense/useIntelliSenseStore.js';
import { terminalManager } from '../terminal/TerminalInstanceManager.js';
import { IntelliSensePopup } from './IntelliSensePopup.js';

interface TerminalPaneProps {
  tabId: string;
  paneId: string;
  sessionId: string;
  isActive: boolean;
  isSplit: boolean;
  isVisibleTab: boolean;
}

export const TerminalPane: React.FC<TerminalPaneProps> = ({
  tabId,
  paneId,
  sessionId,
  isActive,
  isSplit,
  isVisibleTab,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const session = useTermiStore((s) => s.sessions[sessionId]);
  const settings = useTermiStore((s) => s.settings);
  const appInfo = useTermiStore((s) => s.appInfo);
  const activeTheme = useTermiStore((s) => s.getActiveTheme());
  const searchOpenSessionId = useTermiStore((s) => s.searchOpenSessionId);
  const searchStats = useTermiStore((s) => s.searchStats[sessionId]);
  const isGhostText = useIntelliSenseStore((s) =>
    s.sessionId === sessionId ? s.ghostText : null
  );
  const isCursorCoords = useIntelliSenseStore((s) =>
    s.sessionId === sessionId ? s.cursorCoords : null
  );

  const focusPane = useTermiStore((s) => s.focusPane);
  const splitActivePane = useTermiStore((s) => s.splitActivePane);
  const closePane = useTermiStore((s) => s.closePane);
  const createTab = useTermiStore((s) => s.createTab);
  const closeSearch = useTermiStore((s) => s.closeSearch);

  const [searchQuery, setSearchQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);

  const isSearchOpen = searchOpenSessionId === sessionId;

  // Mount / reparent persistent xterm instance without recreating PTY
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    terminalManager.attach(
      sessionId,
      el,
      activeTheme,
      settings,
      appInfo?.platform ?? 'win32',
      session ? { cols: session.cols, rows: session.rows } : undefined
    );

    const observer = new ResizeObserver(() => {
      if (isVisibleTab) {
        terminalManager.fit(sessionId);
        const coords = terminalManager.getCursorPixelPosition(sessionId);
        useIntelliSenseStore.getState().updateCursorCoords(sessionId, coords);
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [sessionId]);

  // Refit & focus when tab becomes visible or pane gains focus
  useEffect(() => {
    if (!isVisibleTab) return;
    const frame = requestAnimationFrame(() => {
      terminalManager.fit(sessionId);
      if (isActive && !isSearchOpen) {
        terminalManager.focus(sessionId);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [isVisibleTab, isActive, isSearchOpen, sessionId]);

  useEffect(() => {
    if (isSearchOpen) {
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    }
  }, [isSearchOpen]);

  const runSearch = (query: string, dir: 'next' | 'prev' = 'next') => {
    if (dir === 'next') {
      terminalManager.findNext(sessionId, query, { caseSensitive, regex: useRegex });
    } else {
      terminalManager.findPrevious(sessionId, query, { caseSensitive, regex: useRegex });
    }
  };

  return (
    <div
      className={`termi-pane ${isActive ? 'is-active' : ''} ${isSplit ? 'is-split' : ''}`}
      data-testid={`terminal-pane-${sessionId}`}
      data-active={String(isActive)}
      onMouseDown={() => {
        if (!isActive) focusPane(tabId, paneId);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (!terminalManager.copySelection(sessionId)) {
          void terminalManager.pasteClipboard(sessionId);
        }
      }}
    >
      {isSplit && !settings.cleanMode && (
        <div className="termi-pane-header">
          <div className="termi-pane-header-left">
            <span style={{ fontWeight: 500, color: 'var(--termi-text-primary)' }}>
              {session?.shellName ?? 'Terminal'}
            </span>
            <span className="termi-pane-header-cwd">{session?.cwd ?? ''}</span>
            {session?.exitCode !== null && session?.exitCode !== undefined && session.exitCode !== 0 && (
              <span className="termi-badge is-error">exit {session.exitCode}</span>
            )}
          </div>
          <div className="termi-pane-header-actions">
            <button
              type="button"
              className="termi-icon-btn"
              style={{ width: 22, height: 22 }}
              title="Split Vertical"
              aria-label="Split Pane Vertical"
              onClick={(e) => {
                e.stopPropagation();
                focusPane(tabId, paneId);
                void splitActivePane('vertical');
              }}
            >
              <Columns2 size={12} />
            </button>
            <button
              type="button"
              className="termi-icon-btn"
              style={{ width: 22, height: 22 }}
              title="Split Horizontal"
              aria-label="Split Pane Horizontal"
              onClick={(e) => {
                e.stopPropagation();
                focusPane(tabId, paneId);
                void splitActivePane('horizontal');
              }}
            >
              <Rows2 size={12} />
            </button>
            <button
              type="button"
              className="termi-icon-btn"
              style={{ width: 22, height: 22 }}
              title="Close Pane"
              aria-label="Close Pane"
              onClick={(e) => {
                e.stopPropagation();
                void closePane(tabId, paneId);
              }}
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      {isSearchOpen && (
        <div className="termi-search-bar" data-testid="terminal-search-bar">
          <Search size={13} style={{ color: 'var(--termi-text-muted)' }} />
          <input
            ref={searchInputRef}
            className="termi-search-input"
            type="text"
            placeholder="Find in terminal..."
            value={searchQuery}
            onChange={(e) => {
              const val = e.target.value;
              setSearchQuery(val);
              runSearch(val, 'next');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                runSearch(searchQuery, e.shiftKey ? 'prev' : 'next');
              } else if (e.key === 'Escape') {
                e.preventDefault();
                closeSearch();
              }
            }}
          />
          <span className="termi-search-count">
            {searchQuery && searchStats
              ? searchStats.resultCount > 0
                ? `${searchStats.resultIndex + 1}/${searchStats.resultCount}`
                : '0/0'
              : ''}
          </span>
          <button
            type="button"
            className={`termi-icon-btn ${caseSensitive ? 'is-active' : ''}`}
            style={{ width: 22, height: 22, fontSize: 10.5, fontWeight: 600 }}
            title="Match Case"
            onClick={() => {
              const next = !caseSensitive;
              setCaseSensitive(next);
              if (searchQuery) {
                terminalManager.findNext(sessionId, searchQuery, {
                  caseSensitive: next,
                  regex: useRegex,
                });
              }
            }}
          >
            Aa
          </button>
          <button
            type="button"
            className={`termi-icon-btn ${useRegex ? 'is-active' : ''}`}
            style={{ width: 22, height: 22, fontSize: 10.5, fontFamily: 'var(--termi-font-mono)' }}
            title="Regular Expression"
            onClick={() => {
              const next = !useRegex;
              setUseRegex(next);
              if (searchQuery) {
                terminalManager.findNext(sessionId, searchQuery, {
                  caseSensitive,
                  regex: next,
                });
              }
            }}
          >
            .*
          </button>
          <button
            type="button"
            className="termi-icon-btn"
            style={{ width: 22, height: 22 }}
            title="Previous Match"
            onClick={() => runSearch(searchQuery, 'prev')}
          >
            <ChevronUp size={13} />
          </button>
          <button
            type="button"
            className="termi-icon-btn"
            style={{ width: 22, height: 22 }}
            title="Next Match"
            onClick={() => runSearch(searchQuery, 'next')}
          >
            <ChevronDown size={13} />
          </button>
          <button
            type="button"
            className="termi-icon-btn"
            style={{ width: 22, height: 22 }}
            title="Close Search"
            onClick={() => closeSearch()}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <div className="termi-pane-stage">
        <div ref={containerRef} className="termi-pane-terminal-wrap" />

        {isActive &&
          settings.intellisense.mode !== 'off' &&
          settings.intellisense.showGhostText &&
          isGhostText &&
          isCursorCoords && (
            <div
              className="termi-is-ghost"
              data-testid="intellisense-ghost-text"
              style={{
                left: isCursorCoords.x,
                top: isCursorCoords.y,
                fontFamily: settings.terminal.fontFamily,
                fontSize: `${settings.terminal.fontSize}px`,
                lineHeight: `${Math.round(isCursorCoords.cellHeight)}px`,
                maxWidth: Math.max(40, isCursorCoords.containerWidth - isCursorCoords.x - 16),
              }}
            >
              {isGhostText}
            </div>
          )}

        {isActive && <IntelliSensePopup sessionId={sessionId} />}
      </div>

      {session?.status === 'exited' && (
        <div className="termi-pane-exited-banner" data-testid="pane-exited-banner">
          <span>
            Process exited with code <strong>{session.exitCode ?? 0}</strong>
          </span>
          <button
            type="button"
            className="termi-btn-secondary"
            style={{ height: 24, padding: '0 8px' }}
            onClick={() => void createTab({ profileId: session.profileId, cwd: session.cwd })}
          >
            <RotateCw size={11} />
            New Session
          </button>
          <button
            type="button"
            className="termi-btn-secondary"
            style={{ height: 24, padding: '0 8px' }}
            onClick={() => void closePane(tabId, paneId)}
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
};
