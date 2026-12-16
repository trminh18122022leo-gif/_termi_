import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import type { RendererEngine, TermiTheme, UserSettings } from '@termi/shared';
import type { CursorPixelCoords } from '../intellisense/useIntelliSenseStore.js';

export interface SearchMatchStats {
  resultIndex: number;
  resultCount: number;
}

interface ManagedTerminal {
  sessionId: string;
  terminal: Terminal;
  fitAddon: FitAddon;
  searchAddon: SearchAddon;
  webglAddon: WebglAddon | null;
  hostRoot: HTMLDivElement;
  engine: RendererEngine;
  lastDpr: number;
  lastCols: number;
  lastRows: number;
  disposables: Array<{ dispose(): void }>;
}

const textEncoder = new TextEncoder();

export function toXtermTheme(theme: TermiTheme): ITheme {
  const { terminal } = theme;
  return {
    background: terminal.background,
    foreground: terminal.foreground,
    cursor: terminal.cursor,
    cursorAccent: terminal.cursorAccent,
    selectionBackground: terminal.selectionBackground,
    selectionForeground: terminal.selectionForeground,
    black: terminal.ansi.black,
    red: terminal.ansi.red,
    green: terminal.ansi.green,
    yellow: terminal.ansi.yellow,
    blue: terminal.ansi.blue,
    magenta: terminal.ansi.magenta,
    cyan: terminal.ansi.cyan,
    white: terminal.ansi.white,
    brightBlack: terminal.ansi.brightBlack,
    brightRed: terminal.ansi.brightRed,
    brightGreen: terminal.ansi.brightGreen,
    brightYellow: terminal.ansi.brightYellow,
    brightBlue: terminal.ansi.brightBlue,
    brightMagenta: terminal.ansi.brightMagenta,
    brightCyan: terminal.ansi.brightCyan,
    brightWhite: terminal.ansi.brightWhite,
  };
}

/**
 * Owns live xterm.js Terminal instances outside React component lifecycles.
 * Guarantees:
 * - Reparenting across split-pane layout changes NEVER destroys or recreates PTYs.
 * - Switching themes, fonts, cursor styles, or renderer engines updates live terminals
 *   in-place without losing scrollback or interrupting running processes.
 * - Automatic + explicit DOM fallback when WebGL2 is unavailable or loses context.
 */
export class TerminalInstanceManager {
  private readonly instances = new Map<string, ManagedTerminal>();
  private readonly pendingOutput = new Map<string, string[]>();
  private engineChangeListener: ((sessionId: string, engine: RendererEngine) => void) | null = null;
  private resizeListener: ((sessionId: string, cols: number, rows: number) => void) | null = null;
  private searchStatsListener: ((sessionId: string, stats: SearchMatchStats) => void) | null = null;
  private userInputListener: ((sessionId: string, data: string) => void) | null = null;
  private keyInterceptListener: ((sessionId: string, ev: KeyboardEvent) => boolean) | null = null;
  private scrollAwayListener: ((sessionId: string) => void) | null = null;

  constructor() {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.watchDevicePixelRatio();
    }
  }

  private watchDevicePixelRatio(): void {
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const onChange = () => {
      for (const sessionId of this.instances.keys()) {
        this.fit(sessionId);
      }
      this.watchDevicePixelRatio();
    };
    mq.addEventListener('change', onChange, { once: true });
  }

  public setListeners(listeners: {
    onEngineChange?: (sessionId: string, engine: RendererEngine) => void;
    onResize?: (sessionId: string, cols: number, rows: number) => void;
    onSearchStats?: (sessionId: string, stats: SearchMatchStats) => void;
    onUserInput?: (sessionId: string, data: string) => void;
    onKeyIntercept?: (sessionId: string, ev: KeyboardEvent) => boolean;
    onScrollAway?: (sessionId: string) => void;
  }): void {
    this.engineChangeListener = listeners.onEngineChange ?? null;
    this.resizeListener = listeners.onResize ?? null;
    this.searchStatsListener = listeners.onSearchStats ?? null;
    this.userInputListener = listeners.onUserInput ?? null;
    this.keyInterceptListener = listeners.onKeyIntercept ?? null;
    this.scrollAwayListener = listeners.onScrollAway ?? null;
  }

  public estimateGridForContainer(
    settings: UserSettings,
    targetWidthPx?: number,
    targetHeightPx?: number
  ): { cols: number; rows: number } {
    const viewport = document.querySelector('.termi-viewport') as HTMLElement | null;
    const width = Math.max(240, (targetWidthPx ?? viewport?.clientWidth ?? 1040) - 26);
    const height = Math.max(160, (targetHeightPx ?? viewport?.clientHeight ?? 720) - 18);

    // Measure actual monospace glyph advance width using offscreen canvas
    let charWidth = settings.terminal.fontSize * 0.6;
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.font = `${settings.terminal.fontSize}px ${settings.terminal.fontFamily}`;
        const measured = ctx.measureText('MMMMMMMMMM').width / 10;
        if (measured > 3 && measured < 40) charWidth = measured;
      }
    } catch {
      // Fallback to 0.6 ratio
    }

    const rowHeight = Math.max(10, Math.ceil(settings.terminal.fontSize * settings.terminal.lineHeight));
    const cols = Math.max(20, Math.min(300, Math.floor(width / charWidth)));
    const rows = Math.max(6, Math.min(120, Math.floor(height / rowHeight)));
    return { cols, rows };
  }

  public ensureInstance(
    sessionId: string,
    theme: TermiTheme,
    settings: UserSettings,
    platform: 'win32' | 'darwin' | 'linux',
    initialGrid?: { cols: number; rows: number }
  ): ManagedTerminal {
    const existing = this.instances.get(sessionId);
    if (existing) return existing;

    const isMac = platform === 'darwin';
    const hostRoot = document.createElement('div');
    hostRoot.className = 'termi-xterm-host';
    hostRoot.dataset.sessionId = sessionId;

    const terminal = new Terminal({
      allowProposedApi: true,
      allowTransparency: false,
      cols: initialGrid?.cols ?? 100,
      rows: initialGrid?.rows ?? 30,
      fontFamily: settings.terminal.fontFamily,
      fontSize: settings.terminal.fontSize,
      lineHeight: settings.terminal.lineHeight,
      cursorStyle: settings.terminal.cursorStyle,
      cursorBlink: settings.reducedMotion ? false : settings.terminal.cursorBlink,
      scrollback: settings.terminal.scrollback,
      theme: toXtermTheme(theme),
      macOptionIsMeta: isMac,
      macOptionClickForcesSelection: isMac,
      rightClickSelectsWord: false,
      smoothScrollDuration: settings.reducedMotion || settings.performanceMode ? 0 : 90,
      rescaleOverlappingGlyphs: true,
      ...(platform === 'win32' ? { windowsPty: { backend: 'conpty' as const } } : {}),
    });

    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    const unicode11Addon = new Unicode11Addon();
    const webLinksAddon = new WebLinksAddon((_event, uri) => {
      void window.termi.app.openExternal(uri);
    });

    terminal.loadAddon(fitAddon);
    terminal.loadAddon(searchAddon);
    terminal.loadAddon(unicode11Addon);
    terminal.loadAddon(webLinksAddon);
    terminal.unicode.activeVersion = '11';

    const disposables: Array<{ dispose(): void }> = [];

    // Forward user input directly to real PTY (never blocked by UI animations or IntelliSense)
    disposables.push(
      terminal.onData((data) => {
        void window.termi.pty.write(sessionId, data);
        this.userInputListener?.(sessionId, data);
      })
    );

    disposables.push(
      terminal.onScroll(() => {
        const buf = terminal.buffer.active;
        if (buf.viewportY < buf.baseY) {
          this.scrollAwayListener?.(sessionId);
        }
      })
    );

    disposables.push(
      terminal.onBinary((data) => {
        void window.termi.pty.write(sessionId, data);
      })
    );

    // Smart copy/paste + IntelliSense ownership + keep app shortcuts working
    terminal.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      // Never intercept active IME composition (Vietnamese Telex/VNI, CJK, etc.)
      if (ev.isComposing || ev.keyCode === 229) {
        return true;
      }

      if (this.keyInterceptListener?.(sessionId, ev)) {
        ev.preventDefault();
        return false;
      }

      const mod = isMac ? ev.metaKey : ev.ctrlKey;
      const key = ev.key.toLowerCase();

      // Copy: Ctrl+Shift+C (or Cmd+C on macOS, or Ctrl+C when selection exists)
      if (
        ev.type === 'keydown' &&
        ((isMac && ev.metaKey && !ev.shiftKey && key === 'c') ||
          (!isMac && ev.ctrlKey && ev.shiftKey && key === 'c') ||
          (!isMac && ev.ctrlKey && !ev.shiftKey && !ev.altKey && key === 'c' && terminal.hasSelection()))
      ) {
        const selected = terminal.getSelection();
        if (selected) {
          void navigator.clipboard.writeText(selected);
          terminal.clearSelection();
          ev.preventDefault();
          return false;
        }
      }

      // Paste: Ctrl+Shift+V (or Cmd+V on macOS, or Ctrl+V on Windows/Linux)
      if (
        ev.type === 'keydown' &&
        ((isMac && ev.metaKey && !ev.shiftKey && key === 'v') ||
          (!isMac && ev.ctrlKey && (ev.shiftKey || !ev.altKey) && key === 'v'))
      ) {
        ev.preventDefault();
        void navigator.clipboard.readText().then((text) => {
          if (text) terminal.paste(text);
        });
        return false;
      }

      // Let application-level shortcuts bubble to window handler
      if (
        ev.type === 'keydown' &&
        ((mod && ev.shiftKey && ['t', 'w', 'd', 'e', 'p', 'f', 'z', 'l'].includes(key)) ||
          (mod && !ev.shiftKey && !ev.altKey && [',', 'b', 'k'].includes(key)) ||
          (isMac && ev.metaKey && ['t', 'w', 'd', 'f', 'k'].includes(key)))
      ) {
        return false;
      }

      return true;
    });

    // Optional copy-on-select
    disposables.push(
      terminal.onSelectionChange(() => {
        if (this.currentCopyOnSelect && terminal.hasSelection()) {
          const sel = terminal.getSelection();
          if (sel) void navigator.clipboard.writeText(sel);
        }
      })
    );

    disposables.push(
      searchAddon.onDidChangeResults((results) => {
        this.searchStatsListener?.(sessionId, {
          resultIndex: results.resultIndex,
          resultCount: results.resultCount,
        });
      })
    );

    const managed: ManagedTerminal = {
      sessionId,
      terminal,
      fitAddon,
      searchAddon,
      webglAddon: null,
      hostRoot,
      engine: 'dom',
      lastDpr: window.devicePixelRatio || 1,
      lastCols: initialGrid?.cols ?? 100,
      lastRows: initialGrid?.rows ?? 30,
      disposables,
    };

    this.instances.set(sessionId, managed);
    this.currentCopyOnSelect = settings.terminal.copyOnSelect;

    // Drain any PTY output that arrived before mount
    const buffered = this.pendingOutput.get(sessionId);
    if (buffered && buffered.length > 0) {
      for (const chunk of buffered) {
        this.writeToManaged(managed, chunk);
      }
      this.pendingOutput.delete(sessionId);
    }

    return managed;
  }

  private currentCopyOnSelect = false;

  public attach(
    sessionId: string,
    container: HTMLElement,
    theme: TermiTheme,
    settings: UserSettings,
    platform: 'win32' | 'darwin' | 'linux',
    initialGrid?: { cols: number; rows: number }
  ): RendererEngine {
    const managed = this.ensureInstance(sessionId, theme, settings, platform, initialGrid);
    const alreadyOpened = Boolean(managed.terminal.element);

    if (managed.hostRoot.parentElement !== container) {
      container.replaceChildren(managed.hostRoot);
    }

    if (!alreadyOpened) {
      managed.terminal.open(managed.hostRoot);
      const effectivePref = settings.performanceMode ? 'dom' : settings.terminal.rendererPreference;
      this.configureRendererEngine(managed, effectivePref);
    }

    this.fit(sessionId);
    return managed.engine;
  }

  private configureRendererEngine(
    managed: ManagedTerminal,
    preference: UserSettings['terminal']['rendererPreference']
  ): void {
    const wantWebgl = preference !== 'dom';

    if (!wantWebgl) {
      if (managed.webglAddon) {
        try {
          managed.webglAddon.dispose();
        } catch {
          // Ignore already disposed addon
        }
        managed.webglAddon = null;
      }
      if (managed.engine !== 'dom') {
        managed.engine = 'dom';
        this.engineChangeListener?.(managed.sessionId, 'dom');
      } else {
        this.engineChangeListener?.(managed.sessionId, 'dom');
      }
      return;
    }

    if (managed.webglAddon) {
      this.engineChangeListener?.(managed.sessionId, 'webgl');
      return;
    }

    try {
      const addon = new WebglAddon();
      addon.onContextLoss(() => {
        try {
          addon.dispose();
        } catch {
          // Ignore
        }
        managed.webglAddon = null;
        managed.engine = 'dom';
        this.engineChangeListener?.(managed.sessionId, 'dom');
      });
      managed.terminal.loadAddon(addon);
      managed.webglAddon = addon;
      managed.engine = 'webgl';
      managed.lastDpr = window.devicePixelRatio || 1;
      this.engineChangeListener?.(managed.sessionId, 'webgl');
    } catch {
      managed.webglAddon = null;
      managed.engine = 'dom';
      this.engineChangeListener?.(managed.sessionId, 'dom');
    }
  }

  public writeData(sessionId: string, data: string): void {
    const managed = this.instances.get(sessionId);
    if (!managed) {
      const queue = this.pendingOutput.get(sessionId) ?? [];
      queue.push(data);
      // Keep bounded pre-mount buffer
      if (queue.length > 256) queue.shift();
      this.pendingOutput.set(sessionId, queue);
      return;
    }
    this.writeToManaged(managed, data);
  }

  private writeToManaged(managed: ManagedTerminal, data: string): void {
    const byteLength = textEncoder.encode(data).byteLength;
    managed.terminal.write(data, () => {
      void window.termi.pty.ack(managed.sessionId, byteLength);
    });
  }

  public fit(sessionId: string): { cols: number; rows: number } | null {
    const managed = this.instances.get(sessionId);
    if (!managed || !managed.terminal.element) return null;
    if (managed.hostRoot.clientWidth < 32 || managed.hostRoot.clientHeight < 24) {
      return null;
    }
    try {
      // Detect WebGL2 canvas backing-store DPR drift (e.g. moving across monitors or DPI change)
      // which otherwise shifts WebGL rendering into the bottom-left sub-quadrant.
      if (managed.webglAddon && managed.engine === 'webgl') {
        const curDpr = window.devicePixelRatio || 1;
        const canvases = managed.hostRoot.querySelectorAll('canvas');
        let dprMismatch = Math.abs(curDpr - managed.lastDpr) > 0.05;
        if (!dprMismatch) {
          for (const c of canvases) {
            if (c.className === '' && c.clientWidth > 64 && c.clientHeight > 64) {
              const expectedW = Math.round(c.clientWidth * curDpr);
              const expectedH = Math.round(c.clientHeight * curDpr);
              if (Math.abs(c.width - expectedW) > 8 || Math.abs(c.height - expectedH) > 8) {
                dprMismatch = true;
                break;
              }
            }
          }
        }
        if (dprMismatch) {
          try {
            managed.webglAddon.dispose();
          } catch {
            // Ignore
          }
          managed.webglAddon = null;
          this.configureRendererEngine(managed, 'webgl');
        }
      }

      managed.fitAddon.fit();
      const { cols, rows } = managed.terminal;
      if (cols >= 10 && rows >= 4 && (cols !== managed.lastCols || rows !== managed.lastRows)) {
        managed.lastCols = cols;
        managed.lastRows = rows;
        void window.termi.pty.resize(sessionId, cols, rows);
        this.resizeListener?.(sessionId, cols, rows);
      }
      return { cols, rows };
    } catch {
      return null;
    }
  }

  public focus(sessionId: string): void {
    const managed = this.instances.get(sessionId);
    if (managed && managed.terminal.element) {
      managed.terminal.focus();
    }
  }

  public clear(sessionId: string): void {
    this.instances.get(sessionId)?.terminal.clear();
  }

  public copySelection(sessionId: string): boolean {
    const managed = this.instances.get(sessionId);
    if (!managed || !managed.terminal.hasSelection()) return false;
    const text = managed.terminal.getSelection();
    if (!text) return false;
    void navigator.clipboard.writeText(text);
    managed.terminal.clearSelection();
    return true;
  }

  public async pasteClipboard(sessionId: string): Promise<void> {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    const text = await navigator.clipboard.readText();
    if (text) {
      managed.terminal.paste(text);
    }
  }

  public findNext(
    sessionId: string,
    query: string,
    options: { caseSensitive: boolean; regex: boolean }
  ): boolean {
    const managed = this.instances.get(sessionId);
    if (!managed) return false;
    if (!query) {
      managed.searchAddon.clearDecorations();
      return false;
    }
    return managed.searchAddon.findNext(query, {
      caseSensitive: options.caseSensitive,
      regex: options.regex,
      decorations: {
        matchOverviewRuler: '#AEC3F0',
        activeMatchColorOverviewRuler: '#E4BD83',
        matchBackground: '#AEC3F044',
        activeMatchBackground: '#E4BD8388',
      },
    });
  }

  public findPrevious(
    sessionId: string,
    query: string,
    options: { caseSensitive: boolean; regex: boolean }
  ): boolean {
    const managed = this.instances.get(sessionId);
    if (!managed) return false;
    if (!query) {
      managed.searchAddon.clearDecorations();
      return false;
    }
    return managed.searchAddon.findPrevious(query, {
      caseSensitive: options.caseSensitive,
      regex: options.regex,
      decorations: {
        matchOverviewRuler: '#AEC3F0',
        activeMatchColorOverviewRuler: '#E4BD83',
        matchBackground: '#AEC3F044',
        activeMatchBackground: '#E4BD8388',
      },
    });
  }

  public clearSearch(sessionId: string): void {
    this.instances.get(sessionId)?.searchAddon.clearDecorations();
  }

  /**
   * Updates every active terminal in-place without recreating PTY processes or losing output.
   */
  public applyThemeAndSettings(theme: TermiTheme, settings: UserSettings): void {
    this.currentCopyOnSelect = settings.terminal.copyOnSelect;
    const xtermTheme = toXtermTheme(theme);

    for (const managed of this.instances.values()) {
      const t = managed.terminal;
      t.options.theme = xtermTheme;
      t.options.fontFamily = settings.terminal.fontFamily;
      t.options.fontSize = settings.terminal.fontSize;
      t.options.lineHeight = settings.terminal.lineHeight;
      t.options.cursorStyle = settings.terminal.cursorStyle;
      t.options.cursorBlink = settings.reducedMotion ? false : settings.terminal.cursorBlink;
      t.options.scrollback = settings.terminal.scrollback;
      t.options.smoothScrollDuration = settings.reducedMotion || settings.performanceMode ? 0 : 90;

      if (t.element) {
        const effectivePref = settings.performanceMode ? 'dom' : settings.terminal.rendererPreference;
        this.configureRendererEngine(managed, effectivePref);
        this.fit(managed.sessionId);
      }
    }
  }

  public getBufferText(sessionId: string, maxLines = 120): string {
    const managed = this.instances.get(sessionId);
    if (!managed) return '';
    const buf = managed.terminal.buffer.active;
    const start = Math.max(0, buf.length - maxLines);
    const lines: string[] = [];
    for (let i = start; i < buf.length; i++) {
      const line = buf.getLine(i);
      if (line) lines.push(line.translateToString(true));
    }
    return lines.join('\n');
  }

  public getCursorPixelPosition(sessionId: string): CursorPixelCoords | null {
    const managed = this.instances.get(sessionId);
    if (!managed || !managed.terminal.element) return null;

    const wrap = managed.hostRoot.parentElement;
    const screen = managed.hostRoot.querySelector('.xterm-screen') as HTMLElement | null;
    if (!wrap || !screen) return null;

    const buf = managed.terminal.buffer.active;
    // Hide cursor overlay if user scrolled up into history
    if (buf.viewportY < buf.baseY) return null;

    const wrapRect = wrap.getBoundingClientRect();
    const screenRect = screen.getBoundingClientRect();
    const cols = Math.max(1, managed.terminal.cols);
    const rows = Math.max(1, managed.terminal.rows);

    const cellWidth = screenRect.width / cols;
    const cellHeight = screenRect.height / rows;

    const offsetX = screenRect.left - wrapRect.left;
    const offsetY = screenRect.top - wrapRect.top;

    return {
      x: Math.round(offsetX + buf.cursorX * cellWidth),
      y: Math.round(offsetY + buf.cursorY * cellHeight),
      cellWidth,
      cellHeight,
      containerWidth: wrapRect.width,
      containerHeight: wrapRect.height,
    };
  }

  public getEngine(sessionId: string): RendererEngine {
    return this.instances.get(sessionId)?.engine ?? 'dom';
  }

  public dispose(sessionId: string): void {
    this.pendingOutput.delete(sessionId);
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    for (const d of managed.disposables) {
      try {
        d.dispose();
      } catch {
        // Ignore
      }
    }
    if (managed.webglAddon) {
      try {
        managed.webglAddon.dispose();
      } catch {
        // Ignore
      }
    }
    try {
      managed.terminal.dispose();
    } catch {
      // Ignore
    }
    managed.hostRoot.remove();
    this.instances.delete(sessionId);
  }
}

export const terminalManager = new TerminalInstanceManager();
