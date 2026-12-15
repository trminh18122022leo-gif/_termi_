import React, { useRef, useState } from 'react';
import type { PaneNode } from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';
import { TerminalPane } from './TerminalPane.js';

interface SplitPaneContainerProps {
  tabId: string;
  node: PaneNode;
  activePaneId: string;
  isRootSplit: boolean;
  isVisibleTab: boolean;
}

export const SplitPaneContainer: React.FC<SplitPaneContainerProps> = ({
  tabId,
  node,
  activePaneId,
  isRootSplit,
  isVisibleTab,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const setSplitRatio = useTermiStore((s) => s.setSplitRatio);

  if (node.type === 'leaf') {
    return (
      <TerminalPane
        tabId={tabId}
        paneId={node.id}
        sessionId={node.sessionId}
        isActive={node.id === activePaneId}
        isSplit={isRootSplit}
        isVisibleTab={isVisibleTab}
      />
    );
  }

  const isVertical = node.direction === 'vertical';

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    setDragging(true);

    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const ratio = isVertical
        ? (ev.clientX - rect.left) / rect.width
        : (ev.clientY - rect.top) / rect.height;
      setSplitRatio(tabId, node.id, ratio);
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div
      ref={containerRef}
      className={`termi-split ${isVertical ? 'is-vertical' : 'is-horizontal'}`}
      data-testid={`split-${node.direction}`}
    >
      <div className="termi-split-branch" style={{ flexGrow: node.ratio, flexBasis: 0 }}>
        <SplitPaneContainer
          tabId={tabId}
          node={node.first}
          activePaneId={activePaneId}
          isRootSplit={true}
          isVisibleTab={isVisibleTab}
        />
      </div>

      <div
        role="separator"
        aria-orientation={isVertical ? 'vertical' : 'horizontal'}
        className={`termi-split-divider ${dragging ? 'is-dragging' : ''}`}
        onMouseDown={handleMouseDown}
      />

      <div className="termi-split-branch" style={{ flexGrow: 1 - node.ratio, flexBasis: 0 }}>
        <SplitPaneContainer
          tabId={tabId}
          node={node.second}
          activePaneId={activePaneId}
          isRootSplit={true}
          isVisibleTab={isVisibleTab}
        />
      </div>
    </div>
  );
};
