import React, { useEffect, useRef } from 'react';
import {
  ChevronRight,
  FileText,
  Flag,
  Folder,
  GitBranch,
  History,
  Play,
  Sparkles,
  Terminal,
  Variable,
} from 'lucide-react';
import type { CompletionItem, CompletionItemKind } from '@termi/shared';
import { useIntelliSenseStore } from '../intellisense/useIntelliSenseStore.js';
import { useTermiStore } from '../store/useTermiStore.js';
import { terminalManager } from '../terminal/TerminalInstanceManager.js';

interface IntelliSensePopupProps {
  sessionId: string;
}

const POPUP_WIDTH = 368;
const DOC_PANEL_WIDTH = 236;
const MAX_LIST_HEIGHT = 232;
const FOOTER_HEIGHT = 24;

function KindIcon({ kind }: { kind: CompletionItemKind }) {
  const size = 13;
  switch (kind) {
    case 'command':
      return <Terminal size={size} />;
    case 'subcommand':
      return <ChevronRight size={size} />;
    case 'flag':
      return <Flag size={size} />;
    case 'directory':
      return <Folder size={size} />;
    case 'path':
      return <FileText size={size} />;
    case 'git-ref':
      return <GitBranch size={size} />;
    case 'script':
      return <Play size={size} />;
    case 'env-var':
      return <Variable size={size} />;
    case 'history':
      return <History size={size} />;
    case 'snippet':
      return <Sparkles size={size} />;
    default:
      return <ChevronRight size={size} />;
  }
}

function renderHighlightedLabel(label: string, indices?: number[]) {
  if (!indices || indices.length === 0) return label;
  const set = new Set(indices);
  return label.split('').map((ch, i) =>
    set.has(i) ? (
      <span key={i} className="termi-is-match">
        {ch}
      </span>
    ) : (
      <React.Fragment key={i}>{ch}</React.Fragment>
    )
  );
}

function sourceTagLabel(source: CompletionItem['source']): string {
  switch (source) {
    case 'git':
      return 'git';
    case 'project':
      return 'script';
    case 'path':
      return 'path';
    case 'env':
      return 'env';
    case 'history':
      return 'hist';
    case 'snippet':
      return 'snip';
    case 'alias':
      return 'alias';
    case 'spec':
      return 'cli';
    default:
      return 'bin';
  }
}

export const IntelliSensePopup: React.FC<IntelliSensePopupProps> = ({ sessionId }) => {
  const activeSessionId = useIntelliSenseStore((s) => s.sessionId);
  const open = useIntelliSenseStore((s) => s.open);
  const items = useIntelliSenseStore((s) => s.items);
  const selectedIndex = useIntelliSenseStore((s) => s.selectedIndex);
  const cursorCoords = useIntelliSenseStore((s) => s.cursorCoords);
  const setSelectedIndex = useIntelliSenseStore((s) => s.setSelectedIndex);
  const acceptItem = useIntelliSenseStore((s) => s.acceptItem);
  const showDocumentation = useTermiStore((s) => s.settings.intellisense.showDocumentation);

  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const row = list.children[selectedIndex] as HTMLElement | undefined;
    if (row) {
      row.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex, open]);

  if (!open || activeSessionId !== sessionId || items.length === 0 || !cursorCoords) {
    return null;
  }

  const activeItem = items[selectedIndex] ?? items[0];
  const hasDoc = Boolean(showDocumentation && activeItem?.documentation);

  const estimatedPopupHeight = Math.min(items.length * 29 + 12, MAX_LIST_HEIGHT) + FOOTER_HEIGHT;
  const totalWidth =
    hasDoc && cursorCoords.containerWidth >= POPUP_WIDTH + DOC_PANEL_WIDTH + 32
      ? POPUP_WIDTH + DOC_PANEL_WIDTH + 6
      : POPUP_WIDTH;
  const canShowSideDoc = totalWidth > POPUP_WIDTH;

  // Smart boundary clamping: never clip right or bottom edge of pane/window
  const spaceBelow = cursorCoords.containerHeight - (cursorCoords.y + cursorCoords.cellHeight);
  const flipAbove = spaceBelow < estimatedPopupHeight + 10 && cursorCoords.y > estimatedPopupHeight + 10;

  const top = flipAbove
    ? Math.max(8, cursorCoords.y - estimatedPopupHeight - 4)
    : Math.max(8, Math.min(cursorCoords.containerHeight - estimatedPopupHeight - 8, cursorCoords.y + cursorCoords.cellHeight + 4));

  const left = Math.max(
    8,
    Math.min(cursorCoords.containerWidth - totalWidth - 8, cursorCoords.x)
  );

  return (
    <div
      className="termi-is-anchor"
      style={{ top, left }}
      data-testid="intellisense-popup"
      role="listbox"
      aria-label="Command IntelliSense Suggestions"
      onMouseDown={(e) => {
        // Keep focus inside xterm textarea when clicking popup items
        e.preventDefault();
      }}
    >
      <div className="termi-is-popup" style={{ width: POPUP_WIDTH }}>
        <div ref={listRef} className="termi-is-list">
          {items.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <div
                key={item.id}
                role="option"
                aria-selected={isSelected}
                data-testid={`intellisense-item-${idx}`}
                className={`termi-is-row ${isSelected ? 'is-selected' : ''}`}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => {
                  acceptItem(sessionId, item);
                  terminalManager.focus(sessionId);
                }}
              >
                <span className={`termi-is-icon kind-${item.kind}`}>
                  <KindIcon kind={item.kind} />
                </span>
                <span className="termi-is-label">
                  {renderHighlightedLabel(item.label, item.matchIndices)}
                </span>
                {item.detail && (
                  <span className="termi-is-detail">{item.detail}</span>
                )}
                <span className="termi-is-source">{sourceTagLabel(item.source)}</span>
              </div>
            );
          })}
        </div>

        <div className="termi-is-footer">
          <span>↑↓ Navigate</span>
          <span>Tab Insert</span>
          <span>Esc Dismiss</span>
        </div>
      </div>

      {canShowSideDoc && activeItem?.documentation && (
        <div className="termi-is-doc" style={{ width: DOC_PANEL_WIDTH }} data-testid="intellisense-doc">
          <div className="termi-is-doc-title">{activeItem.label}</div>
          <div className="termi-is-doc-body">{activeItem.documentation}</div>
        </div>
      )}
    </div>
  );
};
