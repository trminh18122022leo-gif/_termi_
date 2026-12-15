import type { PaneNode, PersistedPaneNode, SplitDirection, TerminalSessionInfo } from '@termi/shared';

let idCounter = 0;

export function nextClientId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

export function createLeafPane(sessionId: string, profileId: string): PaneNode {
  return {
    type: 'leaf',
    id: nextClientId('pane'),
    sessionId,
    profileId,
  };
}

export function splitPaneNode(
  root: PaneNode,
  targetPaneId: string,
  direction: SplitDirection,
  newLeaf: Extract<PaneNode, { type: 'leaf' }>
): PaneNode {
  if (root.type === 'leaf') {
    if (root.id !== targetPaneId) return root;
    return {
      type: 'split',
      id: nextClientId('split'),
      direction,
      ratio: 0.5,
      first: root,
      second: newLeaf,
    };
  }

  const nextFirst = splitPaneNode(root.first, targetPaneId, direction, newLeaf);
  if (nextFirst !== root.first) {
    return { ...root, first: nextFirst };
  }
  const nextSecond = splitPaneNode(root.second, targetPaneId, direction, newLeaf);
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
  fallbackCwd: string
): PersistedPaneNode {
  if (node.type === 'leaf') {
    const sess = sessions[node.sessionId];
    return {
      type: 'leaf',
      id: node.id,
      profileId: node.profileId,
      cwd: sess?.cwd || fallbackCwd,
    };
  }
  return {
    type: 'split',
    id: node.id,
    direction: node.direction,
    ratio: node.ratio,
    first: serializePaneNode(node.first, sessions, fallbackCwd),
    second: serializePaneNode(node.second, sessions, fallbackCwd),
  };
}
