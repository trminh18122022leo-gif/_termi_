import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownLeft,
  Pin,
  Search,
  Stethoscope,
  Terminal,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { filterBlockOutputLines } from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';
import { terminalManager } from '../terminal/TerminalInstanceManager.js';

interface CommandBlocksPanelProps {
  sessionId: string;
}

function formatDuration(ms?: number): string {
  if (ms === undefined) return '';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`;
}

export const CommandBlocksPanel: React.FC<CommandBlocksPanelProps> = ({ sessionId }) => {
  const blocks = useTermiStore((s) => s.commandBlocks[sessionId] ?? []);
  const insertCommandIntoTerminal = useTermiStore((s) => s.insertCommandIntoTerminal);
  const diagnoseBlockInErrorDoctor = useTermiStore((s) => s.diagnoseBlockInErrorDoctor);
  const setStatusBanner = useTermiStore((s) => s.setStatusBanner);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [blockFilters, setBlockFilters] = useState<Record<string, string>>({});
  const [showPinnedOnly, setShowPinnedOnly] = useState(false);

  const visibleBlocks = useMemo(() => {
    const base = showPinnedOnly ? blocks.filter((b) => b.pinned) : blocks;
    return [...base].reverse();
  }, [blocks, showPinnedOnly]);

  const jumpBlock = (dir: 'prev' | 'next') => {
    if (visibleBlocks.length === 0) return;
    const idx = selectedId ? visibleBlocks.findIndex((b) => b.id === selectedId) : -1;
    const nextIdx =
      idx < 0
        ? 0
        : dir === 'prev'
          ? Math.max(0, idx - 1)
          : Math.min(visibleBlocks.length - 1, idx + 1);
    const target = visibleBlocks[nextIdx];
    setSelectedId(target.id);
    terminalManager.scrollToCommandBlock(sessionId, target.id);
  };

  return (
    <div className="termi-blocks-panel" data-testid="command-blocks-panel">
      <div className="termi-blocks-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Terminal size={12} />
          <span style={{ fontSize: 11.5, fontWeight: 600 }}>
            Command Blocks ({visibleBlocks.length})
          </span>
          {showPinnedOnly && (
            <span className="termi-badge is-accent">Pinned</span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className={`termi-pane-action-btn ${showPinnedOnly ? 'is-active' : ''}`}
            title="Show pinned blocks only"
            data-testid="btn-blocks-pinned-filter"
            onClick={() => setShowPinnedOnly((v) => !v)}
          >
            <Pin size={11} />
          </button>
          <button
            type="button"
            className="termi-pane-action-btn"
            title="Previous block"
            data-testid="btn-blocks-prev"
            onClick={() => jumpBlock('prev')}
          >
            <ArrowUp size={11} />
          </button>
          <button
            type="button"
            className="termi-pane-action-btn"
            title="Next block"
            data-testid="btn-blocks-next"
            onClick={() => jumpBlock('next')}
          >
            <ArrowDown size={11} />
          </button>
        </div>
      </div>

      {visibleBlocks.length === 0 ? (
        <div className="termi-blocks-empty">
          {showPinnedOnly
            ? 'No pinned command blocks yet. Click the pin icon on any block.'
            : 'Run a command in this OSC 133/633 shell to capture structured Command Blocks.'}
        </div>
      ) : (
        <div className="termi-blocks-list">
          {visibleBlocks.map((block) => {
            const filterText = blockFilters[block.id] ?? '';
            const filteredLines = filterBlockOutputLines(block.outputPreview, filterText);
            const isFailed = block.exitCode !== null && block.exitCode !== 0;
            const isSelected = selectedId === block.id;

            return (
              <div
                key={block.id}
                className={`termi-cmd-block ${isFailed ? 'is-failed' : ''} ${block.pinned ? 'is-pinned' : ''} ${isSelected ? 'is-selected' : ''}`}
                data-testid={`cmd-block-${block.id}`}
                onClick={() => setSelectedId(block.id)}
              >
                <div className="termi-cmd-block-head">
                  <button
                    type="button"
                    className="termi-pane-action-btn"
                    aria-label={block.collapsed ? 'Expand block' : 'Collapse block'}
                    onClick={(e) => {
                      e.stopPropagation();
                      terminalManager.toggleCommandBlockCollapse(sessionId, block.id);
                    }}
                  >
                    {block.collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  </button>
                  <code className="termi-cmd-block-cmd">{block.command || '(shell command)'}</code>
                  <div className="termi-cmd-block-meta">
                    {block.status === 'running' ? (
                      <span className="termi-badge">Running</span>
                    ) : (
                      <span className={`termi-badge ${isFailed ? 'is-error' : 'is-success'}`}>
                        exit {block.exitCode ?? 0}
                      </span>
                    )}
                    {block.durationMs !== undefined && (
                      <span className="termi-muted-xs">{formatDuration(block.durationMs)}</span>
                    )}
                  </div>
                </div>

                <div className="termi-cmd-block-actions">
                  {block.cwd && (
                    <span className="termi-muted-xs termi-truncate" style={{ maxWidth: 220 }}>
                      {block.cwd}
                    </span>
                  )}
                  <div style={{ display: 'flex', gap: 3, marginLeft: 'auto', alignItems: 'center' }}>
                    <button
                      type="button"
                      className="termi-block-btn"
                      title="Copy command"
                      onClick={(e) => {
                        e.stopPropagation();
                        void window.termi.app.writeClipboard(block.command || '', { source: 'user' });
                        setStatusBanner('Command copied.');
                      }}
                    >
                      <Copy size={11} /> Cmd
                    </button>
                    <button
                      type="button"
                      className="termi-block-btn"
                      title="Copy clean output only"
                      onClick={(e) => {
                        e.stopPropagation();
                        void window.termi.app.writeClipboard(block.outputPreview || '', { source: 'user' });
                        setStatusBanner('Clean output copied.');
                      }}
                    >
                      <Copy size={11} /> Out
                    </button>
                    <button
                      type="button"
                      className={`termi-block-btn ${block.pinned ? 'is-active' : ''}`}
                      title={block.pinned ? 'Unpin block' : 'Pin block'}
                      onClick={(e) => {
                        e.stopPropagation();
                        terminalManager.toggleCommandBlockPin(sessionId, block.id);
                      }}
                    >
                      <Pin size={11} />
                    </button>
                    <button
                      type="button"
                      className="termi-block-btn"
                      title="Re-run (insert into prompt without executing)"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (block.command) insertCommandIntoTerminal(block.command);
                      }}
                    >
                      <CornerDownLeft size={11} /> Insert
                    </button>
                    {isFailed && (
                      <button
                        type="button"
                        className="termi-block-btn is-danger"
                        data-testid={`btn-diagnose-block-${block.id}`}
                        title="Diagnose failure in Error Doctor"
                        onClick={(e) => {
                          e.stopPropagation();
                          diagnoseBlockInErrorDoctor(
                            block.command,
                            block.outputPreview,
                            block.exitCode
                          );
                        }}
                      >
                        <Stethoscope size={11} /> Diagnose
                      </button>
                    )}
                  </div>
                </div>

                {!block.collapsed && (
                  <div className="termi-cmd-block-body">
                    {block.outputLineCount > 4 && (
                      <div className="termi-block-filter">
                        <Search size={11} />
                        <input
                          type="text"
                          value={filterText}
                          placeholder="Filter output lines..."
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setBlockFilters((prev) => ({ ...prev, [block.id]: e.target.value }))
                          }
                        />
                      </div>
                    )}
                    <pre className="termi-cmd-block-output">
                      {filteredLines.length > 0
                        ? filteredLines.join('\n')
                        : block.outputPreview
                          ? '(no lines match filter)'
                          : '(no captured output)'}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
