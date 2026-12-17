import type { PaneNode, PersistedPaneNode, SplitDirection, TerminalSessionInfo } from '@termi/shared';

let idCounter = 0;

export function nextClientId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

export function createLeafPane(sessionId: string, profileId: string, readOnly = false): PaneNode {
  return {
    type: 'leaf',
    id: nextClientId('pane'),
    sessionId,
    profileId,
    readOnly,
  };
}

export function splitPaneNode(
  root: PaneNode,
  targetPaneId: string,
  direction: SplitDirection,
  newLeaf: Extract<PaneNode, { type: 'leaf' }>,
  initialRatio = 0.5
): PaneNode {
  const safeRatio = Math.max(0.18, Math.min(0.82, Number(initialRatio.toFixed(4))));
  if (root.type === 'leaf') {
    if (root.id !== targetPaneId) return root;
    return {
      type: 'split',
      id: nextClientId('split'),
      direction,
      ratio: safeRatio,
      first: root,
      second: newLeaf,
    };
  }

  const nextFirst = splitPaneNode(root.first, targetPaneId, direction, newLeaf, safeRatio);
  if (nextFirst !== root.first) {
    return { ...root, first: nextFirst };
  }
  const nextSecond = splitPaneNode(root.second, targetPaneId, direction, newLeaf, safeRatio);
  if (nextSecond !== root.second) {
    return { ...root, second: nextSecond };
  }
  return root;
}

export function removePaneNode(root: PaneNode, targetPaneId: string): PaneNode | null {
  if (root.type === 'leaf') {
    return root.id === targetPaneId ? null : root;
  }

  const nextFirst = removePaneNode(root.first, targetPaneId);
  const nextSecond = removePaneNode(root.second, targetPaneId);

  if (nextFirst === null && nextSecond === null) return null;
  if (nextFirst === null) return nextSecond;
  if (nextSecond === null) return nextFirst;
  if (nextFirst === root.first && nextSecond === root.second) return root;

  return {
    ...root,
    first: nextFirst,
    second: nextSecond,
  };
}

export function updateSplitRatio(root: PaneNode, splitId: string, ratio: number): PaneNode {
  const clamped = Math.max(0.18, Math.min(0.82, Number(ratio.toFixed(4))));
  if (root.type === 'leaf') return root;
  if (root.id === splitId) {
    return { ...root, ratio: clamped };
  }
  const nextFirst = updateSplitRatio(root.first, splitId, clamped);
  if (nextFirst !== root.first) return { ...root, first: nextFirst };
  const nextSecond = updateSplitRatio(root.second, splitId, clamped);
  if (nextSecond !== root.second) return { ...root, second: nextSecond };
  return root;
}

/**
 * Keyboard pane resizing: finds the closest ancestor split matching the requested
 * axis (`vertical` for left/right, `horizontal` for up/down) and adjusts its ratio.
 */
export function resizePaneInDirection(
  root: PaneNode,
  targetPaneId: string,
  dir: 'left' | 'right' | 'up' | 'down',
  step = 0.06
): PaneNode {
  const wantedAxis: SplitDirection = dir === 'left' || dir === 'right' ? 'vertical' : 'horizontal';
  const delta = dir === 'right' || dir === 'down' ? step : -step;

  const findTargetSplit = (node: PaneNode): string | null => {
    if (node.type === 'leaf') return null;
    const inFirst = Boolean(findLeafById(node.first, targetPaneId));
    const inSecond = !inFirst && Boolean(findLeafById(node.second, targetPaneId));
    if (!inFirst && !inSecond) return null;

    const deeper = findTargetSplit(inFirst ? node.first : node.second);
    if (deeper) return deeper;
    if (node.direction === wantedAxis) return node.id;
    return null;
  };

  const splitId = findTargetSplit(root);
  if (!splitId) return root;

  const findRatio = (node: PaneNode): number | null => {
    if (node.type === 'leaf') return null;
    if (node.id === splitId) return node.ratio;
    return findRatio(node.first) ?? findRatio(node.second);
  };

  const currentRatio = findRatio(root);
  if (currentRatio === null) return root;
  return updateSplitRatio(root, splitId, currentRatio + delta);
}

/**
 * Swaps the active pane leaf with its next leaf in traversal order while keeping
 * the split geometry intact (zero PTY recreation).
 */
export function swapPaneWithNeighbor(root: PaneNode, targetPaneId: string): PaneNode {
  const leaves = collectLeafPanes(root);
  if (leaves.length < 2) return root;
  const idx = leaves.findIndex((l) => l.id === targetPaneId);
  if (idx === -1) return root;
  const neighbor = leaves[(idx + 1) % leaves.length];
  const current = leaves[idx];

  const replaceLeaves = (node: PaneNode): PaneNode => {
    if (node.type === 'leaf') {
      if (node.id === current.id) return { ...neighbor };
      if (node.id === neighbor.id) return { ...current };
      return node;
    }
    return {
      ...node,
      first: replaceLeaves(node.first),
      second: replaceLeaves(node.second),
    };
  };

  return replaceLeaves(root);
}

export function setPaneReadOnly(root: PaneNode, targetPaneId: string, readOnly: boolean): PaneNode {
  if (root.type === 'leaf') {
    return root.id === targetPaneId ? { ...root, readOnly } : root;
  }
  const nextFirst = setPaneReadOnly(root.first, targetPaneId, readOnly);
  const nextSecond = setPaneReadOnly(root.second, targetPaneId, readOnly);
  if (nextFirst === root.first && nextSecond === root.second) return root;
  return { ...root, first: nextFirst, second: nextSecond };
}

export function collectLeafPanes(root: PaneNode): Array<Extract<PaneNode, { type: 'leaf' }>> {
  if (root.type === 'leaf') return [root];
  return [...collectLeafPanes(root.first), ...collectLeafPanes(root.second)];
}

export function findLeafById(
  root: PaneNode,
  paneId: string
): Extract<PaneNode, { type: 'leaf' }> | null {
  if (root.type === 'leaf') {
    return root.id === paneId ? root : null;
  }
  return findLeafById(root.first, paneId) ?? findLeafById(root.second, paneId);
}

export function findLeafBySessionId(
  root: PaneNode,
  sessionId: string
): Extract<PaneNode, { type: 'leaf' }> | null {
  if (root.type === 'leaf') {
    return root.sessionId === sessionId ? root : null;
  }
  return findLeafBySessionId(root.first, sessionId) ?? findLeafBySessionId(root.second, sessionId);
}

export function getAdjacentLeafId(
  root: PaneNode,
  currentPaneId: string,
  delta: 1 | -1
): string | null {
  const leaves = collectLeafPanes(root);
  if (leaves.length <= 1) return leaves[0]?.id ?? null;
  const idx = leaves.findIndex((l) => l.id === currentPaneId);
  if (idx === -1) return leaves[0].id;
  const nextIdx = (idx + delta + leaves.length) % leaves.length;
  return leaves[nextIdx].id;
}

export function serializePaneNode(
  node: PaneNode,
  sessions: Record<string, TerminalSessionInfo>,
  fallbackCwd: string,
  bufferSnapshots?: Record<string, string[]>
): PersistedPaneNode {
  if (node.type === 'leaf') {
    const sess = sessions[node.sessionId];
    const snap = bufferSnapshots?.[node.sessionId];
    return {
      type: 'leaf',
      id: node.id,
      profileId: node.profileId,
      cwd: sess?.cwd || fallbackCwd,
      ...(node.readOnly ? { readOnly: true } : {}),
      ...(snap && snap.length > 0 ? { bufferSnapshot: snap } : {}),
    };
  }
  return {
    type: 'split',
    id: node.id,
    direction: node.direction,
    ratio: node.ratio,
    first: serializePaneNode(node.first, sessions, fallbackCwd, bufferSnapshots),
    second: serializePaneNode(node.second, sessions, fallbackCwd, bufferSnapshots),
  };
}
