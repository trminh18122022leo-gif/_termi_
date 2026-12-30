import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Columns2,
  FolderSync,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  Radio,
  RotateCw,
  Rows2,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  classifySessionContext,
  formatDroppedPathsForShell,
  type CommandBlockMark,
} from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';

const EMPTY_COMMAND_MARKS: CommandBlockMark[] = [];
import { useIntelliSenseStore } from '../intellisense/useIntelliSenseStore.js';
import { terminalManager, type LinkHoverInfo } from '../terminal/TerminalInstanceManager.js';
import { IntelliSensePopup } from './IntelliSensePopup.js';
import { CommandActivityOverlay } from './CommandActivityOverlay.js';
import { CursorTrailOverlay } from './CursorTrailOverlay.js';
const CommandBlocksPanel = lazy(() =>
  import('./CommandBlocksPanel.js').then((m) => ({ default: m.CommandBlocksPanel }))
);
const SftpDrawer = lazy(() =>
  import('./SftpDrawer.js').then((m) => ({ default: m.SftpDrawer }))
);
import { useI18n } from '../i18n/messages.js';

interface TerminalPaneProps {
  tabId: string;
  paneId: string;
  sessionId: string;
  profileId: string;
  readOnly: boolean;
  isZoomed: boolean;
  broadcastInput: boolean;
  isActive: boolean;
  isSplit: boolean;
  isVisibleTab: boolean;
}

export const TerminalPane: React.FC<TerminalPaneProps> = ({
  tabId,
  paneId,
  sessionId,
  profileId,
  readOnly,
  isZoomed,
  broadcastInput,
  isActive,
  isSplit,
  isVisibleTab,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const session = useTermiStore((s) => s.sessions[sessionId]);
  const settings = useTermiStore((s) => s.settings);
  const themes = useTermiStore((s) => s.themes);
  const appInfo = useTermiStore((s) => s.appInfo);
  const activeTheme = useTermiStore((s) => s.getActiveTheme());
  const searchOpenSessionId = useTermiStore((s) => s.searchOpenSessionId);
  const searchStats = useTermiStore((s) => s.searchStats[sessionId]);
  const commandMarks = useTermiStore((s) => s.commandMarks[sessionId] ?? EMPTY_COMMAND_MARKS);
  const paneBlockMode = useTermiStore((s) => s.paneBlockMode[sessionId]);
  const sftpDrawerSessionId = useTermiStore((s) => s.sftpDrawerSessionId);
  const sessionActivity = useTermiStore((s) => s.sessionActivity[sessionId]);
  const markMode = useTermiStore((s) => s.markMode);
  const bellFlashSessionId = useTermiStore((s) => s.bellFlashSessionId);
  const isElevated = useTermiStore((s) => s.isElevated);
  const hibernated = useTermiStore((s) => s.hibernation.hibernated);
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
  const togglePaneZoom = useTermiStore((s) => s.togglePaneZoom);
  const duplicateActivePane = useTermiStore((s) => s.duplicateActivePane);
  const swapActivePane = useTermiStore((s) => s.swapActivePane);
  const moveActivePaneToNewTab = useTermiStore((s) => s.moveActivePaneToNewTab);
  const toggleReadOnlyPane = useTermiStore((s) => s.toggleReadOnlyPane);
  const toggleBroadcastInput = useTermiStore((s) => s.toggleBroadcastInput);
  const toggleMarkMode = useTermiStore((s) => s.toggleMarkMode);
  const exitMarkMode = useTermiStore((s) => s.exitMarkMode);
  const copyLastCommandOutput = useTermiStore((s) => s.copyLastCommandOutput);
  const exportActiveBuffer = useTermiStore((s) => s.exportActiveBuffer);
  const openSearchForActivePane = useTermiStore((s) => s.openSearchForActivePane);
  const zoomActiveFont = useTermiStore((s) => s.zoomActiveFont);
  const togglePaneBlockMode = useTermiStore((s) => s.togglePaneBlockMode);
  const setSftpDrawerSessionId = useTermiStore((s) => s.setSftpDrawerSessionId);
  const reconnectSshSession = useTermiStore((s) => s.reconnectSshSession);
  const t = useI18n();

  const [searchQuery, setSearchQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [bgDataUrl, setBgDataUrl] = useState<string | null>(null);
  const [hoveredLink, setHoveredLink] = useState<LinkHoverInfo | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const isSearchOpen = searchOpenSessionId === sessionId;
  const isMarkModeHere = markMode.active && markMode.sessionId === sessionId;
  const profileOv = settings.profileOverrides?.[profileId];
  const bgConfig = profileOv?.backgroundImage ?? null;
  const showRetroOverlay =
    (profileOv?.retroEffect ?? settings.retroEffect) &&
    !settings.performanceMode &&
    !settings.reducedMotion &&
    !hibernated;
  const contextTintEnabled = settings.ambient?.contextTinting ?? true;
  const sessionContext = contextTintEnabled
    ? classifySessionContext({
        isElevated,
        sshHostTag: session?.sshContext?.tag,
        shellKind: session?.shellKind,
        title: session?.title,
        cwd: session?.cwd,
        activeCommand: sessionActivity?.commandPreview,
      })
    : { kind: 'default' as const, label: '' };
  const isBlockMode =
    paneBlockMode ??
    (profileOv?.terminalMode === 'blocks' || settings.terminal.defaultTerminalMode === 'blocks');
  const sshCtx = session?.sshContext;
  const isSftpOpen = Boolean(sshCtx && sftpDrawerSessionId === sessionId);
  const unfocusedDimActive = isSplit && !isActive && (settings.ambient?.unfocusedPaneDim ?? 0) > 0;
  const cursorTrailPreset = settings.ambient?.cursorTrail ?? 'off';

  // Load CSP-safe validated local profile background image as base64 data URL
  useEffect(() => {
    let cancelled = false;
    if (!bgConfig?.path || settings.performanceMode) {
      setBgDataUrl(null);
      return;
    }
    void window.termi.app.getBackgroundImageData(bgConfig.path).then((res) => {
      if (!cancelled) {
        setBgDataUrl(res.ok && res.dataUrl ? res.dataUrl : null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [bgConfig?.path, settings.performanceMode]);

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
      session ? { cols: session.cols, rows: session.rows } : undefined,
      profileId,
      themes,
      isVisibleTab
    );

    const observer = new ResizeObserver(() => {
      if (isVisibleTab) {
        terminalManager.fit(sessionId);
        const coords = terminalManager.getCursorPixelPosition(sessionId);
        useIntelliSenseStore.getState().updateCursorCoords(sessionId, coords);
      }
    });
    observer.observe(el);
    const unsubHover = terminalManager.subscribeLinkHover(sessionId, setHoveredLink);

    return () => {
      observer.disconnect();
      unsubHover();
    };
  }, [sessionId]);

  useEffect(() => {
    terminalManager.setSessionVisibility(sessionId, isVisibleTab);
    if (!isVisibleTab) return;
    const frame = requestAnimationFrame(() => {
      terminalManager.fit(sessionId);
      if (isActive && !isSearchOpen) {
        terminalManager.focus(sessionId);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [isVisibleTab, isActive, isSearchOpen, isZoomed, sessionId]);

  useEffect(() => {
    if (isSearchOpen) {
      terminalManager.prepareSearch(sessionId);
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

  const metrics = terminalManager.getBufferMetrics(sessionId);
  const totalLines = Math.max(1, metrics?.totalLines ?? 1);
  const markCursorPixel = isMarkModeHere
    ? terminalManager.getCellPixelPosition(sessionId, markMode.cursor.line, markMode.cursor.col)
    : null;

  const bgSize =
    bgConfig?.stretchMode === 'none'
      ? 'auto'
      : bgConfig?.stretchMode === 'fill'
        ? '100% 100%'
        : bgConfig?.stretchMode === 'uniform'
          ? 'contain'
          : 'cover';

  return (
    <div
      className={`termi-pane ${isActive ? 'is-active' : ''} ${isSplit ? 'is-split' : ''} ${unfocusedDimActive ? 'is-unfocused-dim' : ''} ${broadcastInput && !readOnly ? 'is-broadcast' : ''} ${readOnly ? 'is-readonly' : ''} ${bellFlashSessionId === sessionId ? 'is-bell-flash' : ''} ${isDragOver ? 'is-drag-over' : ''}`}
      data-testid={`terminal-pane-${sessionId}`}
      data-active={String(isActive)}
      data-readonly={String(readOnly)}
      data-broadcast={String(broadcastInput)}
      data-zoomed={String(isZoomed)}
      data-context-tint={sessionContext.kind}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = readOnly ? 'none' : 'copy';
          if (!isDragOver) setIsDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length === 0) return;
        e.preventDefault();
        setIsDragOver(false);
        if (readOnly) {
          useTermiStore.getState().setStatusBanner('Drop blocked: pane is in Read-Only mode.');
          return;
        }
        const rawPaths = files
          .map((f) => window.termi.app.getDroppedFilePath(f))
          .filter((p) => p.length > 0);
        if (rawPaths.length === 0) return;
        const formatted = formatDroppedPathsForShell(rawPaths, session?.shellKind ?? 'pwsh');
        if (formatted) {
          void window.termi.pty.write(sessionId, `${formatted} `);
          terminalManager.focus(sessionId);
        }
      }}
      onMouseDown={(e) => {
        if (!isActive) {
          focusPane(tabId, paneId);
        } else if (!isMarkModeHere) {
          const target = e.target as HTMLElement | null;
          const isInteractiveControl = Boolean(
            target?.closest('button, input, select, textarea, a') &&
              !target.classList.contains('xterm-helper-textarea')
          );
          if (!isInteractiveControl) {
            terminalManager.focus(sessionId);
          }
        }
      }}
      onWheel={(e) => {
        if (e.ctrlKey) {
          e.preventDefault();
          zoomActiveFont(e.deltaY < 0 ? 'in' : 'out');
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        focusPane(tabId, paneId);
        if (settings.terminal.rightClickAction === 'paste') {
          if (!terminalManager.copySelection(sessionId)) {
            void terminalManager.pasteClipboard(sessionId);
          }
          return;
        }
        setCtxMenu({
          x: Math.min(e.clientX, window.innerWidth - 230),
          y: Math.min(e.clientY, window.innerHeight - 360),
        });
      }}
    >
      {broadcastInput && isActive && (
        <div className="termi-broadcast-banner" data-testid="broadcast-warning-banner">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Radio size={12} />
            <strong>{t.badges.broadcast}:</strong> Typing sends input to all unlocked panes in this tab.
          </span>
          <button
            type="button"
            className="termi-btn-secondary"
            style={{ height: 22, padding: '0 8px', fontSize: 11 }}
            onClick={() => toggleBroadcastInput(tabId)}
          >
            Disable
          </button>
        </div>
      )}

      {(isSplit || readOnly || isZoomed || isBlockMode || Boolean(sshCtx)) && !settings.cleanMode && (
        <div className="termi-pane-header">
          <div className="termi-pane-header-left">
            <span style={{ fontWeight: 500, color: 'var(--termi-text-primary)' }}>
              {session?.shellName ?? 'Terminal'}
            </span>
            <span className="termi-pane-header-cwd">{session?.cwd ?? ''}</span>
            {readOnly && (
              <span className="termi-badge is-warning" data-testid="badge-readonly-pane">
                <Lock size={10} /> {t.badges.readOnly}
              </span>
            )}
            {isZoomed && (
              <span className="termi-badge is-success" data-testid="badge-zoomed-pane">
                {t.badges.zoomed}
              </span>
            )}
            {sshCtx && (
              <span
                className={`termi-badge ${
                  sshCtx.connectionState === 'connected'
                    ? 'is-success'
                    : sshCtx.connectionState === 'offline'
                      ? 'is-error'
                      : 'is-warning'
                }`}
                data-testid="ssh-connection-shield"
                title={`SSH Host: ${sshCtx.host} (${sshCtx.connectionState})`}
              >
                {sshCtx.connectionState === 'connected' ? (
                  <ShieldCheck size={10} />
                ) : (
                  <ShieldAlert size={10} />
                )}{' '}
                {sshCtx.connectionState === 'connected'
                  ? 'SSH Connected'
                  : sshCtx.connectionState === 'reconnecting'
                    ? `Reconnecting (${sshCtx.reconnectAttempts})`
                    : sshCtx.connectionState === 'degraded'
                      ? 'SSH Wake Check'
                      : 'SSH Offline'}
              </span>
            )}
            {session?.exitCode !== null && session?.exitCode !== undefined && session.exitCode !== 0 && (
              <span className="termi-badge is-error">exit {session.exitCode}</span>
            )}
          </div>
          <div className="termi-pane-header-actions">
            {sshCtx && (
              <button
                type="button"
                className={`termi-icon-btn ${isSftpOpen ? 'is-active' : ''}`}
                style={{ width: 22, height: 22 }}
                title="Toggle SFTP Quick Drawer"
                aria-label="Toggle SFTP Drawer"
                data-testid="btn-toggle-sftp-drawer"
                onClick={(e) => {
                  e.stopPropagation();
                  setSftpDrawerSessionId(isSftpOpen ? null : sessionId);
                }}
              >
                <FolderSync size={11} />
              </button>
            )}
            <button
              type="button"
              className={`termi-icon-btn ${isBlockMode ? 'is-active' : ''}`}
              style={{ width: 22, height: 22 }}
              title="Toggle Command Blocks / Classic Stream"
              aria-label="Toggle Command Blocks"
              data-testid="btn-pane-toggle-block-mode"
              onClick={(e) => {
                e.stopPropagation();
                togglePaneBlockMode(sessionId);
              }}
            >
              <Layers size={11} />
            </button>
            <button
              type="button"
              className={`termi-icon-btn ${readOnly ? 'is-active' : ''}`}
              style={{ width: 22, height: 22 }}
              title={t.contextMenu.readOnly}
              aria-label="Toggle Read-Only"
              onClick={(e) => {
                e.stopPropagation();
                toggleReadOnlyPane(tabId, paneId);
              }}
            >
              <Lock size={11} />
            </button>
            <button
              type="button"
              className={`termi-icon-btn ${isZoomed ? 'is-active' : ''}`}
              style={{ width: 22, height: 22 }}
              title={t.contextMenu.paneZoom}
              aria-label="Toggle Pane Zoom"
              onClick={(e) => {
                e.stopPropagation();
                focusPane(tabId, paneId);
                togglePaneZoom(tabId);
              }}
            >
              {isZoomed ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
            </button>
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
        {bgDataUrl && (
          <div
            className="termi-pane-bg-image"
            style={{
              backgroundImage: `url(${bgDataUrl})`,
              backgroundSize: bgSize,
              backgroundPosition: bgConfig?.alignment ?? 'center',
              opacity: bgConfig?.opacity ?? 0.25,
            }}
          />
        )}

        <div ref={containerRef} className="termi-pane-terminal-wrap" />

        <CommandActivityOverlay
          activity={sessionActivity}
          progress={session?.progress}
          isAlternateScreen={session?.isAlternateScreen}
          isSecretInput={session?.isSecretInput}
          cleanMode={settings.cleanMode}
        />

        <CursorTrailOverlay
          sessionId={sessionId}
          preset={cursorTrailPreset}
          active={isActive && isVisibleTab && !isMarkModeHere}
          hibernated={hibernated}
          accentColor={activeTheme.app.accent}
        />

        {sessionContext.kind !== 'default' && sessionContext.label && !settings.cleanMode && (
          <div
            className={`termi-context-pill tint-${sessionContext.kind}`}
            data-testid="pane-context-badge"
          >
            [{sessionContext.label}]
          </div>
        )}

        {showRetroOverlay && <div className="termi-retro-crt-overlay" aria-hidden="true" />}

        {/* OSC 133 Color-Coded Scrollbar Marks */}
        {commandMarks.length > 0 && (
          <div className="termi-scrollbar-marks" data-testid="scrollbar-marks" aria-hidden="true">
            {commandMarks.map((mark) => {
              const pct = Math.max(0, Math.min(99, (mark.line / totalLines) * 100));
              const cls =
                mark.exitCode === null
                  ? 'is-neutral'
                  : mark.exitCode === 0
                    ? 'is-success'
                    : 'is-error';
              return (
                <span
                  key={mark.id}
                  className={`termi-scrollbar-mark ${cls}`}
                  style={{ top: `${pct}%` }}
                />
              );
            })}
          </div>
        )}

        {/* Mark Mode Keyboard Cursor & Indicator */}
        {isMarkModeHere && (
          <>
            <div className="termi-mark-mode-pill" data-testid="mark-mode-indicator">
              <span>
                <strong>{t.badges.markMode}</strong> · Ln {markMode.cursor.line + 1}, Col{' '}
                {markMode.cursor.col + 1} · Shift+Arrows select · Enter copy · Esc exit
              </span>
              <button
                type="button"
                className="termi-icon-btn"
                style={{ width: 18, height: 18 }}
                onClick={exitMarkMode}
              >
                <X size={11} />
              </button>
            </div>
            {markCursorPixel?.visible && (
              <div
                className="termi-mark-cursor"
                data-testid="mark-mode-cursor"
                style={{
                  left: markCursorPixel.x,
                  top: markCursorPixel.y,
                  width: Math.max(6, Math.round(markCursorPixel.cellWidth)),
                  height: Math.max(12, Math.round(markCursorPixel.cellHeight)),
                }}
              />
            )}
          </>
        )}

        {isActive &&
          !isMarkModeHere &&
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

        {isActive && !isMarkModeHere && <IntelliSensePopup sessionId={sessionId} />}

        {hoveredLink && (
          <div
            className={`termi-link-preview-pill ${hoveredLink.ok ? '' : 'is-blocked'}`}
            data-testid="osc8-link-preview"
            title={hoveredLink.url}
          >
            {hoveredLink.ok
              ? `Open: ${hoveredLink.summary} (Ctrl+Click)`
              : `${hoveredLink.summary}${hoveredLink.reason ? ` — ${hoveredLink.reason}` : ''}`}
          </div>
        )}
      </div>

      {isBlockMode && (
        <Suspense fallback={null}>
          <CommandBlocksPanel sessionId={sessionId} />
        </Suspense>
      )}

      {isSftpOpen && sshCtx && (
        <Suspense fallback={null}>
          <SftpDrawer
            sessionId={sessionId}
            sshContext={sshCtx}
            localCwd={session?.cwd || appInfo?.defaultCwd || ''}
            onClose={() => setSftpDrawerSessionId(null)}
          />
        </Suspense>
      )}

      {session?.status === 'exited' && (
        <div className="termi-pane-exited-banner" data-testid="pane-exited-banner">
          <span>
            Process exited with code <strong>{session.exitCode ?? 0}</strong>
          </span>
          {sshCtx && (
            <button
              type="button"
              className="termi-btn-secondary"
              style={{ height: 24, padding: '0 8px' }}
              data-testid="btn-ssh-reconnect"
              onClick={() => void reconnectSshSession(sessionId)}
            >
              <RotateCw size={11} />
              Reconnect SSH
            </button>
          )}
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

      {ctxMenu && (
        <div
          className="termi-ctx-backdrop"
          onClick={() => setCtxMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setCtxMenu(null);
          }}
        >
          <div
            className="termi-ctx-menu"
            data-testid="pane-context-menu"
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                terminalManager.copySelection(sessionId);
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.copy}</span>
              <span className="termi-kbd">Ctrl+Shift+C</span>
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                void terminalManager.pasteClipboard(sessionId);
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.paste}</span>
              <span className="termi-kbd">Ctrl+Shift+V</span>
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                openSearchForActivePane();
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.search}</span>
              <span className="termi-kbd">Ctrl+Shift+F</span>
            </button>
            <div className="termi-ctx-sep" />
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                void splitActivePane('vertical');
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.splitRight}</span>
              <span className="termi-kbd">Ctrl+Shift+D</span>
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                void splitActivePane('horizontal');
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.splitDown}</span>
              <span className="termi-kbd">Ctrl+Shift+E</span>
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                void duplicateActivePane();
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.duplicatePane}</span>
              <span className="termi-kbd">Alt+Shift+D</span>
            </button>
            {isSplit && (
              <>
                <button
                  type="button"
                  className="termi-ctx-item"
                  onClick={() => {
                    togglePaneZoom(tabId);
                    setCtxMenu(null);
                  }}
                >
                  <span>{t.contextMenu.paneZoom}</span>
                  <span className="termi-kbd">Ctrl+Shift+Enter</span>
                </button>
                <button
                  type="button"
                  className="termi-ctx-item"
                  onClick={() => {
                    swapActivePane();
                    setCtxMenu(null);
                  }}
                >
                  <span>{t.contextMenu.swapPane}</span>
                </button>
                <button
                  type="button"
                  className="termi-ctx-item"
                  onClick={() => {
                    moveActivePaneToNewTab();
                    setCtxMenu(null);
                  }}
                >
                  <span>{t.contextMenu.movePaneNewTab}</span>
                </button>
              </>
            )}
            <div className="termi-ctx-sep" />
            <button
              type="button"
              className="termi-ctx-item"
              data-testid="pane-ctx-readonly"
              onClick={() => {
                toggleReadOnlyPane(tabId, paneId);
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.readOnly}</span>
              <span className="termi-kbd">{readOnly ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              data-testid="pane-ctx-broadcast"
              onClick={() => {
                toggleBroadcastInput(tabId);
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.broadcastInput}</span>
              <span className="termi-kbd">{broadcastInput ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              data-testid="pane-ctx-markmode"
              onClick={() => {
                toggleMarkMode();
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.markMode}</span>
              <span className="termi-kbd">Ctrl+Shift+M</span>
            </button>
            <div className="termi-ctx-sep" />
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                void copyLastCommandOutput();
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.copyLastOutput}</span>
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                void exportActiveBuffer();
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.exportBuffer}</span>
            </button>
            <button
              type="button"
              className="termi-ctx-item"
              onClick={() => {
                terminalManager.clear(sessionId);
                setCtxMenu(null);
              }}
            >
              <span>{t.contextMenu.clearBuffer}</span>
            </button>
            {session?.cwd && (
              <button
                type="button"
                className="termi-ctx-item"
                onClick={() => {
                  void window.termi.app.openLocalPath({
                    targetPath: session.cwd,
                    revealInFolder: true,
                  });
                  setCtxMenu(null);
                }}
              >
                <span>{t.contextMenu.openInExplorer}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
