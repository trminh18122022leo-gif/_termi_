import { create } from 'zustand';
import type { CompletionItem } from '@termi/shared';
import { commandBufferTracker } from './CommandBufferTracker.js';

export interface CursorPixelCoords {
  x: number;
  y: number;
  cellWidth: number;
  cellHeight: number;
  containerWidth: number;
  containerHeight: number;
}

export interface IntelliSenseUiState {
  sessionId: string | null;
  open: boolean;
  items: CompletionItem[];
  selectedIndex: number;
  ghostText: string | null;
  cursorCoords: CursorPixelCoords | null;
  sequenceId: number;
  lastElapsedMs: number;
  lastCacheHit: boolean;
  suppressedReason: string | null;

  requestCompletions: (params: {
    sessionId: string;
    commandLine: string;
    cursorIndex: number;
    sequenceId: number;
    triggerKind: 'invoked' | 'character';
    triggerCharacter?: string;
    cursorCoords: CursorPixelCoords | null;
    showPopup: boolean;
    showGhostText: boolean;
  }) => Promise<void>;

  updateCursorCoords: (sessionId: string, coords: CursorPixelCoords | null) => void;
  moveSelection: (delta: 1 | -1) => void;
  setSelectedIndex: (index: number) => void;
  acceptSelected: (sessionId: string) => CompletionItem | null;
  acceptItem: (sessionId: string, item: CompletionItem) => boolean;
  dismiss: (sessionId?: string) => void;
}

let reqCounter = 0;

export const useIntelliSenseStore = create<IntelliSenseUiState>((set, get) => ({
  sessionId: null,
  open: false,
  items: [],
  selectedIndex: 0,
  ghostText: null,
  cursorCoords: null,
  sequenceId: 0,
  lastElapsedMs: 0,
  lastCacheHit: false,
  suppressedReason: null,

  requestCompletions: async ({
    sessionId,
    commandLine,
    cursorIndex,
    sequenceId,
    triggerKind,
    triggerCharacter,
    cursorCoords,
    showPopup,
    showGhostText,
  }) => {
    reqCounter += 1;
    const requestId = `is_${reqCounter}`;

    try {
      const response = await window.termi.intellisense.query({
        sessionId,
        requestId,
        sequenceId,
        commandLine,
        cursorIndex,
        triggerKind,
        triggerCharacter,
      });

      // Stale-result rejection: ignore if newer keystroke/prompt happened while awaiting IPC
      const latestTracked = commandBufferTracker.getState(sessionId);
      if (
        latestTracked.confidence !== 'authoritative' ||
        response.sequenceId < latestTracked.sequenceId
      ) {
        return;
      }

      const hasItems = response.items.length > 0;
      set({
        sessionId,
        open: showPopup && hasItems,
        items: response.items,
        selectedIndex: 0,
        ghostText: showGhostText ? response.ghostText : null,
        cursorCoords,
        sequenceId: response.sequenceId,
        lastElapsedMs: response.elapsedMs,
        lastCacheHit: response.cacheHit,
        suppressedReason: response.suppressedReason ?? null,
      });
    } catch {
      // Never disturb terminal input on transient IPC errors
      set({ open: false, items: [], ghostText: null });
    }
  },

  updateCursorCoords: (sessionId, coords) => {
    if (get().sessionId === sessionId) {
      set({ cursorCoords: coords });
    }
  },

  moveSelection: (delta) => {
    const { items, selectedIndex } = get();
    if (items.length === 0) return;
    const next = (selectedIndex + delta + items.length) % items.length;
    set({ selectedIndex: next });
  },

  setSelectedIndex: (index) => {
    const { items } = get();
    if (index >= 0 && index < items.length) {
      set({ selectedIndex: index });
    }
  },

  acceptSelected: (sessionId) => {
    const state = get();
    if (state.sessionId !== sessionId || state.items.length === 0) return null;
    const item = state.items[state.selectedIndex] ?? state.items[0];
    if (!item) return null;
    const ok = get().acceptItem(sessionId, item);
    return ok ? item : null;
  },

  acceptItem: (sessionId, item) => {
    const applied = commandBufferTracker.applyAcceptedSuggestion(sessionId, item);
    if (!applied) {
      set({ open: false, items: [], ghostText: null });
      return false;
    }

    if (applied.ptyPayload) {
      void window.termi.pty.write(sessionId, applied.ptyPayload);
    }

    set({
      open: false,
      items: [],
      selectedIndex: 0,
      ghostText: null,
      sequenceId: applied.nextState.sequenceId,
    });
    return true;
  },

  dismiss: (sessionId) => {
    const cur = get();
    if (sessionId && cur.sessionId && cur.sessionId !== sessionId) return;
    set({
      open: false,
      items: [],
      selectedIndex: 0,
      ghostText: null,
    });
  },
}));
