import { Terminal, type IBufferRange, type ILink, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import {
  redactSensitiveBufferLines,
  type CommandBlockMark,
  type ProfileOverride,
  type RendererEngine,
  type TermiTheme,
  type UserSettings,
} from '@termi/shared';
import type { CursorPixelCoords } from '../intellisense/useIntelliSenseStore.js';

export interface SearchMatchStats {
  resultIndex: number;
  resultCount: number;
}

interface ManagedTerminal {
  sessionId: string;
  profileId?: string;
  terminal: Terminal;
  fitAddon: FitAddon;
  searchAddon: SearchAddon;
  webglAddon: WebglAddon | null;
  imageAddon: { dispose(): void } | null;
  imageAddonRequested: boolean;
  ligaturesAddon: { dispose(): void } | null;
  ligaturesAddonRequested: boolean;
  hostRoot: HTMLDivElement;
  engine: RendererEngine;
  lastDpr: number;
  lastCols: number;
  lastRows: number;
  fontSizeDelta: number;
  commandMarks: CommandBlockMark[];
  disposables: Array<{ dispose(): void }>;
}

const textEncoder = new TextEncoder();

export function toXtermTheme(theme: TermiTheme, cursorColorOverride?: string): ITheme {
  const { terminal } = theme;
  return {
    background: terminal.background,
    foreground: terminal.foreground,
    cursor: cursorColorOverride || terminal.cursor,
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

function playSubtleBellTone(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.1);
    setTimeout(() => void ctx.close(), 150);
  } catch {
    // Ignore audio context blocks
  }
}

const LOCAL_FILE_LINK_RE =
  /(?:[A-Za-z]:\\[^\s"'<>|]+|\.{1,2}[\\/][^\s"'<>|]+|(?:apps|packages|src|tests|scripts|docs|reports)[\\/][^\s"'<>|]+)(?::\d+(?::\d+)?)?/g;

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
  private readonly pendingOutput = new Map<string, Array<Uint8Array | string>>();
  private engineChangeListener: ((sessionId: string, engine: RendererEngine) => void) | null = null;
  private resizeListener: ((sessionId: string, cols: number, rows: number) => void) | null = null;
  private searchStatsListener: ((sessionId: string, stats: SearchMatchStats) => void) | null = null;
  private userInputListener: ((sessionId: string, data: string) => void) | null = null;
  private inputRouter: ((sessionId: string, data: string) => void) | null = null;
  private keyInterceptListener: ((sessionId: string, ev: KeyboardEvent) => boolean) | null = null;
  private scrollAwayListener: ((sessionId: string) => void) | null = null;
  private pasteInterceptor: ((sessionId: string, text: string) => boolean) | null = null;
  private bellListener: ((sessionId: string) => void) | null = null;
  private marksChangeListener: ((sessionId: string, marks: CommandBlockMark[]) => void) | null = null;
  private sessionCwdGetter: ((sessionId: string) => string | undefined) | null = null;

  private currentCopyOnSelect = false;
  private currentTrimTrailing = true;
  private currentCopyHtml = false;
  private currentBellStyle: UserSettings['terminal']['bellStyle'] = 'visual';
  private currentReducedMotion = false;
  private currentFontSize = 13.5;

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
    onRouteInput?: (sessionId: string, data: string) => void;
    onKeyIntercept?: (sessionId: string, ev: KeyboardEvent) => boolean;
    onScrollAway?: (sessionId: string) => void;
    onPasteIntercept?: (sessionId: string, text: string) => boolean;
    onBell?: (sessionId: string) => void;
    onMarksChange?: (sessionId: string, marks: CommandBlockMark[]) => void;
    getSessionCwd?: (sessionId: string) => string | undefined;
  }): void {
    this.engineChangeListener = listeners.onEngineChange ?? null;
    this.resizeListener = listeners.onResize ?? null;
    this.searchStatsListener = listeners.onSearchStats ?? null;
    this.userInputListener = listeners.onUserInput ?? null;
    this.inputRouter = listeners.onRouteInput ?? null;
    this.keyInterceptListener = listeners.onKeyIntercept ?? null;
    this.scrollAwayListener = listeners.onScrollAway ?? null;
    this.pasteInterceptor = listeners.onPasteIntercept ?? null;
    this.bellListener = listeners.onBell ?? null;
    this.marksChangeListener = listeners.onMarksChange ?? null;
    this.sessionCwdGetter = listeners.getSessionCwd ?? null;
  }

  public estimateGridForContainer(
    settings: UserSettings,
    targetWidthPx?: number,
    targetHeightPx?: number
  ): { cols: number; rows: number } {
    const viewport = document.querySelector('.termi-viewport') as HTMLElement | null;
    const width = Math.max(240, (targetWidthPx ?? viewport?.clientWidth ?? 1040) - 26);
    const height = Math.max(160, (targetHeightPx ?? viewport?.clientHeight ?? 720) - 18);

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
    initialGrid?: { cols: number; rows: number },
    profileId?: string,
    allThemes?: TermiTheme[]
  ): ManagedTerminal {
    const existing = this.instances.get(sessionId);
    if (existing) {
      if (profileId && !existing.profileId) existing.profileId = profileId;
      return existing;
    }

    const isMac = platform === 'darwin';
    const hostRoot = document.createElement('div');
    hostRoot.className = 'termi-xterm-host';
    hostRoot.dataset.sessionId = sessionId;

    const ov: ProfileOverride | undefined = profileId ? settings.profileOverrides?.[profileId] : undefined;
    const effectiveTheme =
      (ov?.themeId && allThemes?.find((t) => t.meta.id === ov.themeId)) || theme;

    const terminal = new Terminal({
      allowProposedApi: true,
      allowTransparency: false,
      cols: initialGrid?.cols ?? 100,
      rows: initialGrid?.rows ?? 30,
      fontFamily: ov?.fontFamily ?? settings.terminal.fontFamily,
      fontSize: ov?.fontSize ?? settings.terminal.fontSize,
      fontWeight: (ov?.fontWeight ?? settings.terminal.fontWeight) as 'normal' | '500' | '600' | 'bold',
      lineHeight: ov?.lineHeight ?? settings.terminal.lineHeight,
      cursorStyle: ov?.cursorStyle ?? settings.terminal.cursorStyle,
      cursorBlink: settings.reducedMotion ? false : (ov?.cursorBlink ?? settings.terminal.cursorBlink),
      scrollback: settings.terminal.scrollback,
      theme: toXtermTheme(effectiveTheme, ov?.cursorColor),
      macOptionIsMeta: isMac,
      macOptionClickForcesSelection: isMac,
      rightClickSelectsWord: false,
      smoothScrollDuration: settings.reducedMotion || settings.performanceMode ? 0 : 90,
      rescaleOverlappingGlyphs: true,
      linkHandler: {
        activate: (event, text) => {
          // OSC 8 explicit hyperlink — require Ctrl/Cmd click or direct click validated by safe allowlist
          if (event.ctrlKey || event.metaKey || event.button === 0) {
            void window.termi.app.openExternal(text);
          }
        },
      },
      ...(platform === 'win32' ? { windowsPty: { backend: 'conpty' as const } } : {}),
    });

    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    const unicode11Addon = new Unicode11Addon();
    const webLinksAddon = new WebLinksAddon((event, uri) => {
      if (event.ctrlKey || event.metaKey) {
        void window.termi.app.openExternal(uri);
      }
    });

    terminal.loadAddon(fitAddon);
    terminal.loadAddon(searchAddon);
    terminal.loadAddon(unicode11Addon);
    terminal.loadAddon(webLinksAddon);
    terminal.unicode.activeVersion = '11';

    const disposables: Array<{ dispose(): void }> = [];

    // Local file path Ctrl+Click link provider (e.g. src/app.ts:42:10 or C:\termi\README.md)
    disposables.push(
      terminal.registerLinkProvider({
        provideLinks: (bufferLineNumber, callback) => {
          const line = terminal.buffer.active.getLine(bufferLineNumber - 1);
          if (!line) {
            callback(undefined);
            return;
          }
          const lineText = line.translateToString(true);
          const links: ILink[] = [];
          LOCAL_FILE_LINK_RE.lastIndex = 0;
          let match: RegExpExecArray | null;
          while ((match = LOCAL_FILE_LINK_RE.exec(lineText)) !== null) {
            const matchedText = match[0];
            if (matchedText.startsWith('http://') || matchedText.startsWith('https://')) continue;
            const startX = match.index + 1;
            const endX = match.index + matchedText.length;
            const range: IBufferRange = {
              start: { x: startX, y: bufferLineNumber },
              end: { x: endX, y: bufferLineNumber },
            };
            links.push({
              range,
              text: matchedText,
              activate: (ev, text) => {
                if (ev.ctrlKey || ev.metaKey) {
                  void window.termi.app.openLocalPath({
                    targetPath: text,
                    cwd: this.sessionCwdGetter?.(sessionId),
                  });
                }
              },
            });
          }
          callback(links.length > 0 ? links : undefined);
        },
      })
    );

    // Route user input through store (supports Read-Only lock & Broadcast Input)
    disposables.push(
      terminal.onData((data) => {
        if (this.inputRouter) {
          this.inputRouter(sessionId, data);
        } else {
          void window.termi.pty.write(sessionId, data);
        }
        this.userInputListener?.(sessionId, data);
      })
    );

    // Bell notification (visual flash or audible tone)
    disposables.push(
      terminal.onBell(() => {
        const bellStyle = ov?.bellStyle ?? this.currentBellStyle;
        if (bellStyle === 'visual' && !this.currentReducedMotion) {
          this.bellListener?.(sessionId);
        } else if (bellStyle === 'audible') {
          playSubtleBellTone();
        }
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
        if (this.inputRouter) {
          this.inputRouter(sessionId, data);
        } else {
          void window.termi.pty.write(sessionId, data);
        }
      })
    );

    // Smart copy/paste + IntelliSense ownership + Mark Mode + app shortcuts
    terminal.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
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
        if (this.copySelection(sessionId)) {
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
        void this.pasteClipboard(sessionId);
        return false;
      }

      // Let application-level shortcuts bubble to window handler
      if (
        ev.type === 'keydown' &&
        ((mod &&
          ev.shiftKey &&
          ['t', 'w', 'd', 'e', 'p', 'f', 'z', 'l', 'n', 'm', 'r', 'b', ',', 'enter', 'arrowup', 'arrowdown', 'tab'].includes(
            key
          )) ||
          (mod && !ev.shiftKey && !ev.altKey && [',', 'b', 'k', '=', '+', '-', '0', 'tab'].includes(key)) ||
          (ev.altKey && ev.shiftKey && ['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'd'].includes(key)) ||
          (mod && ev.altKey && ['s', 'w', '`', '~', 'tab'].includes(key)) ||
          (isMac && ev.metaKey && ['t', 'w', 'd', 'f', 'k', 'n'].includes(key)))
      ) {
        return false;
      }

      return true;
    });

    // Optional copy-on-select
    disposables.push(
      terminal.onSelectionChange(() => {
        if (this.currentCopyOnSelect && terminal.hasSelection()) {
          const sel = this.formatSelectionText(terminal.getSelection());
          if (sel) void this.writeClipboardText(sel);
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
      profileId,
      terminal,
      fitAddon,
      searchAddon,
      webglAddon: null,
      imageAddon: null,
      imageAddonRequested: false,
      ligaturesAddon: null,
      ligaturesAddonRequested: false,
      hostRoot,
      engine: 'dom',
      lastDpr: window.devicePixelRatio || 1,
      lastCols: initialGrid?.cols ?? 100,
      lastRows: initialGrid?.rows ?? 30,
      fontSizeDelta: 0,
      commandMarks: [],
      disposables,
    };

    this.instances.set(sessionId, managed);
    this.syncGlobalFlags(settings);

    const buffered = this.pendingOutput.get(sessionId);
    if (buffered && buffered.length > 0) {
      for (const chunk of buffered) {
        this.writeToManaged(managed, chunk);
      }
      this.pendingOutput.delete(sessionId);
    }

    return managed;
  }

  private syncGlobalFlags(settings: UserSettings): void {
    this.currentCopyOnSelect = settings.terminal.copyOnSelect;
    this.currentTrimTrailing = settings.terminal.trimTrailingWhitespaceOnCopy;
    this.currentCopyHtml = settings.terminal.copyHtml;
    this.currentBellStyle = settings.terminal.bellStyle;
    this.currentReducedMotion = settings.reducedMotion;
    this.currentFontSize = settings.terminal.fontSize;
  }

  private formatSelectionText(raw: string): string {
    if (!this.currentTrimTrailing) return raw;
    return raw
      .split('\n')
      .map((l) => l.trimEnd())
      .join('\n');
  }

  private async writeClipboardText(text: string): Promise<void> {
    if (this.currentCopyHtml && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      try {
        const escaped = text
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        const html = `<pre style="font-family:monospace;white-space:pre;">${escaped}</pre>`;
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([text], { type: 'text/plain' }),
            'text/html': new Blob([html], { type: 'text/html' }),
          }),
        ]);
        return;
      } catch {
        // Fallback to writeText
      }
    }
    await navigator.clipboard.writeText(text);
  }

  public attach(
    sessionId: string,
    container: HTMLElement,
    theme: TermiTheme,
    settings: UserSettings,
    platform: 'win32' | 'darwin' | 'linux',
    initialGrid?: { cols: number; rows: number },
    profileId?: string,
    allThemes?: TermiTheme[]
  ): RendererEngine {
    const managed = this.ensureInstance(
      sessionId,
      theme,
      settings,
      platform,
      initialGrid,
      profileId,
      allThemes
    );
    const alreadyOpened = Boolean(managed.terminal.element);

    if (managed.hostRoot.parentElement !== container) {
      container.replaceChildren(managed.hostRoot);
    }

    if (!alreadyOpened) {
      managed.terminal.open(managed.hostRoot);
      const ov = managed.profileId ? settings.profileOverrides?.[managed.profileId] : undefined;
      const wantSixel = settings.terminal.sixelImages !== false && !settings.performanceMode;
      const wantLigatures = (ov?.fontLigatures ?? settings.terminal.fontLigatures) && !settings.performanceMode;
      this.syncOptionalAddons(managed, wantSixel, wantLigatures);
      const effectivePref = settings.performanceMode ? 'dom' : settings.terminal.rendererPreference;
      this.configureRendererEngine(managed, effectivePref);
    }

    this.fit(sessionId);
    return managed.engine;
  }

  private syncOptionalAddons(
    managed: ManagedTerminal,
    wantSixel: boolean,
    wantLigatures: boolean
  ): void {
    managed.imageAddonRequested = wantSixel;
    if (!wantSixel) {
      if (managed.imageAddon) {
        try {
          managed.imageAddon.dispose();
        } catch {
          // Ignore
        }
        managed.imageAddon = null;
      }
    } else if (!managed.imageAddon) {
      void import('@xterm/addon-image')
        .then(({ ImageAddon }) => {
          if (!managed.imageAddonRequested || managed.imageAddon || !this.instances.has(managed.sessionId)) {
            return;
          }
          try {
            const addon = new ImageAddon({
              enableSizeReports: true,
              pixelLimit: 4_194_304, // Max 4 MP per image (prevents image-bomb DoS)
              sixelSupport: true,
              sixelScrolling: true,
              sixelPaletteLimit: 256,
              storageLimit: 32, // Max 32 MB total image buffer per terminal
              showPlaceholder: true,
              iipSupport: true,
            });
            managed.terminal.loadAddon(addon);
            managed.imageAddon = addon;
          } catch {
            // Non-fatal in headless mode
          }
        })
        .catch(() => {});
    }

    managed.ligaturesAddonRequested = wantLigatures;
    if (!wantLigatures) {
      if (managed.ligaturesAddon) {
        try {
          managed.ligaturesAddon.dispose();
        } catch {
          // Ignore
        }
        managed.ligaturesAddon = null;
      }
    } else if (!managed.ligaturesAddon && managed.terminal.element) {
      void import('@xterm/addon-ligatures')
        .then(({ LigaturesAddon }) => {
          if (
            !managed.ligaturesAddonRequested ||
            managed.ligaturesAddon ||
            !this.instances.has(managed.sessionId) ||
            !managed.terminal.element
          ) {
            return;
          }
          try {
            const addon = new LigaturesAddon();
            managed.terminal.loadAddon(addon);
            managed.ligaturesAddon = addon;
          } catch {
            // Graceful fallback if font lacks ligature tables
          }
        })
        .catch(() => {});
    }
  }

  private configureRendererEngine(
    managed: ManagedTerminal,
    preference: UserSettings['terminal']['rendererPreference']
  ): void {
    const wantWebgl = preference !== 'dom';

    if (!wantWebgl) {
      managed.imageAddonRequested = false;
    managed.ligaturesAddonRequested = false;
    if (managed.imageAddon) {
      try {
        managed.imageAddon.dispose();
      } catch {
        // Ignore
      }
      managed.imageAddon = null;
    }
    if (managed.ligaturesAddon) {
      try {
        managed.ligaturesAddon.dispose();
      } catch {
        // Ignore
      }
      managed.ligaturesAddon = null;
    }
    if (managed.webglAddon) {
        try {
          managed.webglAddon.dispose();
        } catch {
          // Ignore
        }
        managed.webglAddon = null;
      }
      managed.engine = 'dom';
      this.engineChangeListener?.(managed.sessionId, 'dom');
      return;
    }

    managed.imageAddonRequested = false;
    managed.ligaturesAddonRequested = false;
    if (managed.imageAddon) {
      try {
        managed.imageAddon.dispose();
      } catch {
        // Ignore
      }
      managed.imageAddon = null;
    }
    if (managed.ligaturesAddon) {
      try {
        managed.ligaturesAddon.dispose();
      } catch {
        // Ignore
      }
      managed.ligaturesAddon = null;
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

  public writeData(sessionId: string, data: Uint8Array | string): void {
    const managed = this.instances.get(sessionId);
    if (!managed) {
      const queue = this.pendingOutput.get(sessionId) ?? [];
      queue.push(data);
      if (queue.length > 256) queue.shift();
      this.pendingOutput.set(sessionId, queue);
      return;
    }
    this.writeToManaged(managed, data);
  }

  /**
   * Replays optional secret-redacted scrollback snapshot lines into a freshly hydrated
   * terminal without triggering PTY ack accounting.
   */
  public replayRestoredSnapshot(sessionId: string, lines: string[]): void {
    if (!lines || lines.length === 0) return;
    const header = `\x1b[2m--- Restored scrollback snapshot (${lines.length} lines · redacted) ---\x1b[0m\r\n`;
    const body = lines.join('\r\n') + '\r\n\x1b[2m--- Live shell session ---\x1b[0m\r\n';
    const managed = this.instances.get(sessionId);
    if (managed) {
      managed.terminal.write(header + body);
    } else {
      const queue = this.pendingOutput.get(sessionId) ?? [];
      queue.unshift(header + body);
      this.pendingOutput.set(sessionId, queue);
    }
  }

  private writeToManaged(managed: ManagedTerminal, data: Uint8Array | string): void {
    const byteLength =
      data instanceof Uint8Array ? data.byteLength : textEncoder.encode(data).byteLength;
    managed.terminal.write(data, () => {
      void window.termi.pty.ack(managed.sessionId, byteLength);
    });
  }

  public recordCommandMark(
    sessionId: string,
    marker: 'A' | 'B' | 'C' | 'D',
    exitCode?: number | null
  ): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    const buf = managed.terminal.buffer.active;
    const absLine = buf.baseY + buf.cursorY;

    if (marker === 'A') {
      const last = managed.commandMarks[managed.commandMarks.length - 1];
      if (!last || last.line !== absLine) {
        managed.commandMarks.push({
          id: `mk_${Date.now().toString(36)}_${managed.commandMarks.length}`,
          line: absLine,
          exitCode: null,
          timestamp: Date.now(),
        });
        if (managed.commandMarks.length > 250) {
          managed.commandMarks.shift();
        }
      }
    } else if (marker === 'C') {
      const last = managed.commandMarks[managed.commandMarks.length - 1];
      if (last) {
        last.commandStartLine = absLine;
      }
    } else if (marker === 'D') {
      const last = managed.commandMarks[managed.commandMarks.length - 1];
      if (last) {
        last.endLine = absLine;
        if (exitCode !== undefined) last.exitCode = exitCode;
      }
    }

    this.marksChangeListener?.(sessionId, [...managed.commandMarks]);
  }

  public getCommandMarks(sessionId: string): CommandBlockMark[] {
    return [...(this.instances.get(sessionId)?.commandMarks ?? [])];
  }

  public jumpToCommandMark(sessionId: string, direction: 'prev' | 'next'): boolean {
    const managed = this.instances.get(sessionId);
    if (!managed || managed.commandMarks.length === 0) return false;
    const currentTop = managed.terminal.buffer.active.viewportY;
    const sorted = managed.commandMarks.map((m) => m.line).sort((a, b) => a - b);

    let target: number | null = null;
    if (direction === 'prev') {
      for (let i = sorted.length - 1; i >= 0; i--) {
        if (sorted[i] < currentTop) {
          target = sorted[i];
          break;
        }
      }
      if (target === null) target = sorted[0];
    } else {
      for (let i = 0; i < sorted.length; i++) {
        if (sorted[i] > currentTop) {
          target = sorted[i];
          break;
        }
      }
      if (target === null) target = managed.terminal.buffer.active.baseY;
    }

    if (target !== null) {
      managed.terminal.scrollToLine(Math.max(0, target));
      return true;
    }
    return false;
  }

  public getLastCommandOutput(sessionId: string): string {
    const managed = this.instances.get(sessionId);
    if (!managed) return '';
    const buf = managed.terminal.buffer.active;
    const completed = [...managed.commandMarks]
      .reverse()
      .find((m) => m.commandStartLine !== undefined && m.endLine !== undefined && m.endLine >= m.commandStartLine);

    if (completed && completed.commandStartLine !== undefined && completed.endLine !== undefined) {
      const lines: string[] = [];
      for (let i = completed.commandStartLine + 1; i < completed.endLine; i++) {
        const line = buf.getLine(i);
        if (line) lines.push(line.translateToString(true));
      }
      return lines.join('\n').trim();
    }
    // Fallback: last 40 lines before prompt
    return this.getBufferText(sessionId, 40);
  }

  public zoomPaneFont(sessionId: string, action: 'in' | 'out' | 'reset'): number | null {
    const managed = this.instances.get(sessionId);
    if (!managed) return null;
    if (action === 'reset') {
      managed.fontSizeDelta = 0;
    } else {
      managed.fontSizeDelta = Math.max(-6, Math.min(14, managed.fontSizeDelta + (action === 'in' ? 1 : -1)));
    }
    const nextSize = Math.max(9, Math.min(32, this.currentFontSize + managed.fontSizeDelta));
    managed.terminal.options.fontSize = nextSize;
    this.fit(sessionId);
    return nextSize;
  }

  public fit(sessionId: string): { cols: number; rows: number } | null {
    const managed = this.instances.get(sessionId);
    if (!managed || !managed.terminal.element) return null;
    if (managed.hostRoot.clientWidth < 32 || managed.hostRoot.clientHeight < 24) {
      return null;
    }
    try {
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
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    managed.terminal.clear();
    managed.commandMarks = [];
    this.marksChangeListener?.(sessionId, []);
  }

  public copySelection(sessionId: string): boolean {
    const managed = this.instances.get(sessionId);
    if (!managed || !managed.terminal.hasSelection()) return false;
    const raw = managed.terminal.getSelection();
    if (!raw) return false;
    const text = this.formatSelectionText(raw);
    void this.writeClipboardText(text);
    managed.terminal.clearSelection();
    return true;
  }

  public async pasteClipboard(sessionId: string): Promise<void> {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    let text = '';
    try {
      const res = await window.termi.app.readClipboard();
      text = res.text;
    } catch {
      try {
        text = await navigator.clipboard.readText();
      } catch {
        text = '';
      }
    }
    if (text) {
      this.pasteText(sessionId, text);
    }
  }

  public pasteText(sessionId: string, text: string, bypassGuard = false): void {
    const managed = this.instances.get(sessionId);
    if (!managed || !text) return;
    if (!bypassGuard && this.pasteInterceptor && this.pasteInterceptor(sessionId, text)) {
      return;
    }
    managed.terminal.paste(text);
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
  public applyThemeAndSettings(
    theme: TermiTheme,
    settings: UserSettings,
    allThemes?: TermiTheme[]
  ): void {
    this.syncGlobalFlags(settings);

    for (const managed of this.instances.values()) {
      const t = managed.terminal;
      const ov = managed.profileId ? settings.profileOverrides?.[managed.profileId] : undefined;
      const effTheme = (ov?.themeId && allThemes?.find((th) => th.meta.id === ov.themeId)) || theme;
      const baseFontSize = ov?.fontSize ?? settings.terminal.fontSize;

      t.options.theme = toXtermTheme(effTheme, ov?.cursorColor);
      t.options.fontFamily = ov?.fontFamily ?? settings.terminal.fontFamily;
      t.options.fontSize = Math.max(9, Math.min(32, baseFontSize + managed.fontSizeDelta));
      t.options.fontWeight = (ov?.fontWeight ?? settings.terminal.fontWeight) as 'normal' | '500' | '600' | 'bold';
      t.options.lineHeight = ov?.lineHeight ?? settings.terminal.lineHeight;
      t.options.cursorStyle = ov?.cursorStyle ?? settings.terminal.cursorStyle;
      t.options.cursorBlink = settings.reducedMotion ? false : (ov?.cursorBlink ?? settings.terminal.cursorBlink);
      t.options.scrollback = settings.terminal.scrollback;
      t.options.smoothScrollDuration = settings.reducedMotion || settings.performanceMode ? 0 : 90;

      if (t.element) {
        const wantSixel = settings.terminal.sixelImages !== false && !settings.performanceMode;
        const wantLigatures = (ov?.fontLigatures ?? settings.terminal.fontLigatures) && !settings.performanceMode;
        this.syncOptionalAddons(managed, wantSixel, wantLigatures);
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

  public getFullBufferText(sessionId: string): string {
    const managed = this.instances.get(sessionId);
    if (!managed) return '';
    const buf = managed.terminal.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buf.length; i++) {
      const line = buf.getLine(i);
      if (line) lines.push(line.translateToString(true));
    }
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  }

  public getRedactedBufferSnapshot(sessionId: string, maxLines = 200): string[] {
    const raw = this.getBufferText(sessionId, maxLines);
    if (!raw.trim()) return [];
    const lines = raw.split('\n');
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
    return redactSensitiveBufferLines(lines, maxLines).lines;
  }

  public getLineText(sessionId: string, lineIndex: number): string {
    const managed = this.instances.get(sessionId);
    if (!managed) return '';
    return managed.terminal.buffer.active.getLine(lineIndex)?.translateToString(true) ?? '';
  }

  public getBufferMetrics(sessionId: string): {
    cols: number;
    rows: number;
    totalLines: number;
    viewportY: number;
    baseY: number;
    cursorX: number;
    cursorY: number;
  } | null {
    const managed = this.instances.get(sessionId);
    if (!managed) return null;
    const buf = managed.terminal.buffer.active;
    return {
      cols: managed.terminal.cols,
      rows: managed.terminal.rows,
      totalLines: buf.length,
      viewportY: buf.viewportY,
      baseY: buf.baseY,
      cursorX: buf.cursorX,
      cursorY: buf.cursorY,
    };
  }

  public scrollToLine(sessionId: string, line: number): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    managed.terminal.scrollToLine(Math.max(0, line));
  }

  public getCellPixelPosition(
    sessionId: string,
    absLine: number,
    col: number
  ): { x: number; y: number; cellWidth: number; cellHeight: number; visible: boolean } | null {
    const managed = this.instances.get(sessionId);
    if (!managed || !managed.terminal.element) return null;
    const wrap = managed.hostRoot.parentElement;
    const screen = managed.hostRoot.querySelector('.xterm-screen') as HTMLElement | null;
    if (!wrap || !screen) return null;

    const buf = managed.terminal.buffer.active;
    const relRow = absLine - buf.viewportY;
    const cols = Math.max(1, managed.terminal.cols);
    const rows = Math.max(1, managed.terminal.rows);
    const wrapRect = wrap.getBoundingClientRect();
    const screenRect = screen.getBoundingClientRect();
    const cellWidth = screenRect.width / cols;
    const cellHeight = screenRect.height / rows;
    const offsetX = screenRect.left - wrapRect.left;
    const offsetY = screenRect.top - wrapRect.top;

    return {
      x: Math.round(offsetX + Math.max(0, Math.min(cols - 1, col)) * cellWidth),
      y: Math.round(offsetY + relRow * cellHeight),
      cellWidth,
      cellHeight,
      visible: relRow >= 0 && relRow < rows,
    };
  }

  public getCursorPixelPosition(sessionId: string): CursorPixelCoords | null {
    const managed = this.instances.get(sessionId);
    if (!managed || !managed.terminal.element) return null;

    const wrap = managed.hostRoot.parentElement;
    const screen = managed.hostRoot.querySelector('.xterm-screen') as HTMLElement | null;
    if (!wrap || !screen) return null;

    const buf = managed.terminal.buffer.active;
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
    managed.imageAddonRequested = false;
    managed.ligaturesAddonRequested = false;
    if (managed.imageAddon) {
      try {
        managed.imageAddon.dispose();
      } catch {
        // Ignore
      }
      managed.imageAddon = null;
    }
    if (managed.ligaturesAddon) {
      try {
        managed.ligaturesAddon.dispose();
      } catch {
        // Ignore
      }
      managed.ligaturesAddon = null;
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
