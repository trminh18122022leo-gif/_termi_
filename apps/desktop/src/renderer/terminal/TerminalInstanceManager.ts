import { Terminal, type IBufferRange, type ILink, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import {
  CommandBlockTracker,
  describeExternalLinkTarget,
  encodeKittyKeyEvent,
  encodeUtf8ToBase64,
  evaluateOsc52Policy,
  isBlockedXtwinopsParam,
  KITTY_KEYBOARD_FLAGS,
  KittyApcStreamExtractor,
  KittyKeyboardState,
  parseKittyGraphicsApc,
  parseOsc52Payload,
  redactSensitiveBufferLines,
  sanitizeBracketedPasteText,
  validateSafeExternalUrl,
  type CommandBlockMark,
  type CommandBlockRecord,
  type KittyCursorContext,
  type KittyGraphicsCommand,
  type Osc52ReadPolicy,
  type Osc52WritePolicy,
  type ProfileOverride,
  type RendererEngine,
  type TermiTheme,
  type UserSettings,
} from '@termi/shared';
import type { CursorPixelCoords } from '../intellisense/useIntelliSenseStore.js';
import { ensureGhosttyWasmLoaded, GhosttyWasmEngineAdapter } from './engine-adapter.js';
import type { KittyGraphicsOverlay } from './KittyGraphicsOverlay.js';

let unicode11LoadedPromise: Promise<typeof import('@xterm/addon-unicode11').Unicode11Addon | null> | null = null;
let searchAddonCtorPromise: Promise<typeof import('@xterm/addon-search').SearchAddon | null> | null = null;
let kittyOverlayCtorPromise: Promise<typeof import('./KittyGraphicsOverlay.js').KittyGraphicsOverlay | null> | null = null;

export interface SearchMatchStats {
  resultIndex: number;
  resultCount: number;
}

export interface LinkHoverInfo {
  url: string;
  summary: string;
  ok: boolean;
  reason?: string;
}

interface ManagedTerminal {
  sessionId: string;
  profileId?: string;
  terminal: Terminal;
  fitAddon: FitAddon;
  searchAddon: SearchAddon | null;
  searchAddonListener: { dispose(): void } | null;
  unicode11Loaded: boolean;
  webglAddon: WebglAddon | null;
  wasmAdapter: GhosttyWasmEngineAdapter | null;
  wasmRequested: boolean;
  lastTheme: TermiTheme | null;
  lastSettings: UserSettings | null;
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
  blockTracker: CommandBlockTracker;
  kittyKeyboard: KittyKeyboardState;
  kittyExtractor: KittyApcStreamExtractor;
  kittyOverlay: KittyGraphicsOverlay | null;
  kittyRenderRaf: number | null;
  isVisible: boolean;
  renderSuspended: boolean;
  syncOutputTimer: ReturnType<typeof setTimeout> | null;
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
  private engineFallbackListener: ((sessionId: string, reason: 'wasm-load-failed') => void) | null = null;
  private resizeListener: ((sessionId: string, cols: number, rows: number) => void) | null = null;
  private searchStatsListener: ((sessionId: string, stats: SearchMatchStats) => void) | null = null;
  private userInputListener: ((sessionId: string, data: string) => void) | null = null;
  private inputRouter: ((sessionId: string, data: string) => void) | null = null;
  private keyInterceptListener: ((sessionId: string, ev: KeyboardEvent) => boolean) | null = null;
  private scrollAwayListener: ((sessionId: string) => void) | null = null;
  private pasteInterceptor: ((sessionId: string, text: string, meta?: { strippedMarkers: number; hadSpoofedPasteEnd: boolean }) => boolean) | null = null;
  private bellListener: ((sessionId: string) => void) | null = null;
  private marksChangeListener: ((sessionId: string, marks: CommandBlockMark[]) => void) | null = null;
  private blocksChangeListener: ((sessionId: string, blocks: CommandBlockRecord[]) => void) | null = null;
  private sessionCwdGetter: ((sessionId: string) => string | undefined) | null = null;
  private osc52ReadRequestListener: ((sessionId: string, selection: string) => void) | null = null;
  private kittyGraphicsListener: ((sessionId: string, cmd: KittyGraphicsCommand) => void) | null = null;
  private securityEventListener: ((sessionId: string, message: string) => void) | null = null;
  private readonly linkHoverListeners = new Map<string, Set<(info: LinkHoverInfo | null) => void>>();
  private readonly cursorMoveListeners = new Map<string, Set<(coords: CursorPixelCoords | null) => void>>();

  private currentCopyOnSelect = false;
  private currentTrimTrailing = true;
  private currentCopyHtml = false;
  private currentBellStyle: UserSettings['terminal']['bellStyle'] = 'visual';
  private currentReducedMotion = false;
  private currentFontSize = 13.5;
  private currentKittyKeyboard = true;
  private currentOsc52ReadPolicy: Osc52ReadPolicy = 'deny';
  private currentOsc52WritePolicy: Osc52WritePolicy = 'focused-only';
  private currentBlockDangerousQueries = true;
  private currentSuspendHiddenTabs = true;
  private hibernated = false;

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
    onEngineFallback?: (sessionId: string, reason: 'wasm-load-failed') => void;
    onResize?: (sessionId: string, cols: number, rows: number) => void;
    onSearchStats?: (sessionId: string, stats: SearchMatchStats) => void;
    onUserInput?: (sessionId: string, data: string) => void;
    onRouteInput?: (sessionId: string, data: string) => void;
    onKeyIntercept?: (sessionId: string, ev: KeyboardEvent) => boolean;
    onScrollAway?: (sessionId: string) => void;
    onPasteIntercept?: (sessionId: string, text: string, meta?: { strippedMarkers: number; hadSpoofedPasteEnd: boolean }) => boolean;
    onBell?: (sessionId: string) => void;
    onMarksChange?: (sessionId: string, marks: CommandBlockMark[]) => void;
    onBlocksChange?: (sessionId: string, blocks: CommandBlockRecord[]) => void;
    getSessionCwd?: (sessionId: string) => string | undefined;
    onOsc52ReadRequest?: (sessionId: string, selection: string) => void;
    onKittyGraphicsCommand?: (sessionId: string, cmd: KittyGraphicsCommand) => void;
    onSecurityEvent?: (sessionId: string, message: string) => void;
  }): void {
    this.engineChangeListener = listeners.onEngineChange ?? null;
    this.engineFallbackListener = listeners.onEngineFallback ?? null;
    this.resizeListener = listeners.onResize ?? null;
    this.searchStatsListener = listeners.onSearchStats ?? null;
    this.userInputListener = listeners.onUserInput ?? null;
    this.inputRouter = listeners.onRouteInput ?? null;
    this.keyInterceptListener = listeners.onKeyIntercept ?? null;
    this.scrollAwayListener = listeners.onScrollAway ?? null;
    this.pasteInterceptor = listeners.onPasteIntercept ?? null;
    this.bellListener = listeners.onBell ?? null;
    this.marksChangeListener = listeners.onMarksChange ?? null;
    this.blocksChangeListener = listeners.onBlocksChange ?? null;
    this.sessionCwdGetter = listeners.getSessionCwd ?? null;
    this.osc52ReadRequestListener = listeners.onOsc52ReadRequest ?? null;
    this.kittyGraphicsListener = listeners.onKittyGraphicsCommand ?? null;
    this.securityEventListener = listeners.onSecurityEvent ?? null;
  }

  public subscribeLinkHover(sessionId: string, cb: (info: LinkHoverInfo | null) => void): () => void {
    let set = this.linkHoverListeners.get(sessionId);
    if (!set) {
      set = new Set();
      this.linkHoverListeners.set(sessionId, set);
    }
    set.add(cb);
    return () => {
      set?.delete(cb);
      if (set && set.size === 0) {
        this.linkHoverListeners.delete(sessionId);
      }
    };
  }

  private emitLinkHover(sessionId: string, info: LinkHoverInfo | null): void {
    const listeners = this.linkHoverListeners.get(sessionId);
    if (!listeners) return;
    for (const cb of listeners) cb(info);
  }

  public subscribeCursorMove(sessionId: string, cb: (coords: CursorPixelCoords | null) => void): () => void {
    let set = this.cursorMoveListeners.get(sessionId);
    if (!set) {
      set = new Set();
      this.cursorMoveListeners.set(sessionId, set);
    }
    set.add(cb);
    return () => {
      set?.delete(cb);
      if (set && set.size === 0) {
        this.cursorMoveListeners.delete(sessionId);
      }
    };
  }

  private emitCursorMove(sessionId: string): void {
    const listeners = this.cursorMoveListeners.get(sessionId);
    if (!listeners || listeners.size === 0) return;
    const coords = this.getCursorPixelPosition(sessionId);
    for (const cb of listeners) cb(coords);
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
      cursorBlink:
        settings.reducedMotion || this.hibernated
          ? false
          : (ov?.cursorBlink ?? settings.terminal.cursorBlink),
      scrollback: settings.terminal.scrollback,
      theme: toXtermTheme(effectiveTheme, ov?.cursorColor),
      macOptionIsMeta: isMac,
      macOptionClickForcesSelection: isMac,
      rightClickSelectsWord: false,
      smoothScrollDuration:
        settings.reducedMotion || settings.performanceMode || this.hibernated ? 0 : 90,
      rescaleOverlappingGlyphs: true,
      // CWE-150: explicitly lock down dangerous XTWINOPS window title/icon readback & resize ops
      windowOptions: {
        getWinTitle: false,
        getIconTitle: false,
        setWinLines: false,
        pushTitle: false,
        popTitle: false,
      },
      linkHandler: {
        activate: (event, text) => {
          // OSC 8 explicit hyperlink — enforce scheme allowlist before opening externally
          if (event.ctrlKey || event.metaKey || event.button === 0) {
            const check = validateSafeExternalUrl(text);
            if (!check.ok) {
              this.securityEventListener?.(sessionId, check.reason);
              return;
            }
            void window.termi.app.openExternal(check.url);
          }
        },
        hover: (_event, text) => {
          const desc = describeExternalLinkTarget(text);
          this.emitLinkHover(sessionId, {
            url: text,
            summary: desc.summary,
            ok: desc.ok,
            reason: desc.reason,
          });
        },
        leave: () => {
          this.emitLinkHover(sessionId, null);
        },
      },
      ...(platform === 'win32' ? { windowsPty: { backend: 'conpty' as const } } : {}),
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon((event, uri) => {
      if (event.ctrlKey || event.metaKey) {
        void window.termi.app.openExternal(uri);
      }
    });

    terminal.loadAddon(fitAddon);
    terminal.loadAddon(webLinksAddon);

    const disposables: Array<{ dispose(): void }> = [];

    const kittyKeyboard = new KittyKeyboardState();

    // 2026 Terminal Security Shield: OSC 52 split read/write policy
    disposables.push(
      terminal.parser.registerOscHandler(52, (data) => {
        const parsed = parseOsc52Payload(data);
        if (!parsed.ok) return true;
        const decision = evaluateOsc52Policy(parsed.value, {
          readPolicy: this.currentOsc52ReadPolicy,
          writePolicy: this.currentOsc52WritePolicy,
          windowFocused: document.hasFocus(),
        });
        if (decision.decision === 'allow' && parsed.value.operation === 'write') {
          void window.termi.app
            .writeClipboard(parsed.value.decodedText ?? '', {
              requireFocused: true,
              source: 'osc52',
            })
            .then((res) => {
              if (!res.ok) {
                this.securityEventListener?.(
                  sessionId,
                  `Blocked OSC 52 clipboard write (${res.reason ?? 'denied'}).`
                );
              }
            })
            .catch(() => {
              this.securityEventListener?.(sessionId, 'Blocked OSC 52 clipboard write (error).');
            });
        } else if (decision.decision === 'ask' && parsed.value.operation === 'read') {
          this.osc52ReadRequestListener?.(sessionId, parsed.value.selection);
        } else if (decision.reason === 'osc52-read-denied') {
          this.securityEventListener?.(sessionId, 'Blocked OSC 52 clipboard read request.');
        } else if (decision.reason === 'osc52-write-requires-focus') {
          this.securityEventListener?.(sessionId, 'Blocked unfocused OSC 52 clipboard write.');
        }
        return true;
      })
    );

    // 2026 Terminal Security Shield: block dangerous XTWINOPS CSI 20/21/22/23 t queries
    disposables.push(
      terminal.parser.registerCsiHandler({ final: 't' }, (params) => {
        if (!this.currentBlockDangerousQueries) return false;
        const first = typeof params[0] === 'number' ? params[0] : 0;
        if (isBlockedXtwinopsParam(first)) {
          return true;
        }
        return false;
      })
    );

    // 2026 Terminal Security Shield: block DECRQSS (`DCS $ q ... ST`) echo/query loops
    disposables.push(
      terminal.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, () => {
        if (this.currentBlockDangerousQueries) return true;
        return false;
      })
    );

    // Kitty Keyboard Protocol (`CSI > flags u`, `CSI < count u`, `CSI = flags ; mode u`, `CSI ? u`)
    disposables.push(
      terminal.parser.registerCsiHandler({ prefix: '>', final: 'u' }, (params) => {
        if (!this.currentKittyKeyboard) return true;
        const flags = typeof params[0] === 'number' ? params[0] : 0;
        kittyKeyboard.push(flags);
        return true;
      })
    );
    disposables.push(
      terminal.parser.registerCsiHandler({ prefix: '<', final: 'u' }, (params) => {
        const count = typeof params[0] === 'number' ? params[0] : 1;
        kittyKeyboard.pop(count);
        return true;
      })
    );
    disposables.push(
      terminal.parser.registerCsiHandler({ prefix: '=', final: 'u' }, (params) => {
        if (!this.currentKittyKeyboard) return true;
        const flags = typeof params[0] === 'number' ? params[0] : 0;
        const mode = typeof params[1] === 'number' ? params[1] : 1;
        kittyKeyboard.set(flags, mode);
        return true;
      })
    );
    disposables.push(
      terminal.parser.registerCsiHandler({ prefix: '?', final: 'u' }, () => {
        if (!this.currentKittyKeyboard) return true;
        const reply = `\x1b[?${kittyKeyboard.getFlags()}u`;
        if (this.inputRouter) {
          this.inputRouter(sessionId, reply);
        } else {
          void window.termi.pty.write(sessionId, reply);
        }
        return true;
      })
    );

    // Kitty crash-safety resets: RIS (`ESC c`) and fresh shell prompt start (`OSC 133;A` / `OSC 633;A`)
    disposables.push(
      terminal.parser.registerEscHandler({ final: 'c' }, () => {
        kittyKeyboard.onRis();
        const m = this.instances.get(sessionId);
        if (m) {
          m.kittyOverlay?.clear();
          m.kittyExtractor.reset();
        }
        return false; // Non-consuming: let xterm.js perform RIS
      })
    );
    disposables.push(
      terminal.parser.registerOscHandler(133, (data) => {
        kittyKeyboard.onOsc133Marker(data);
        return false;
      })
    );
    disposables.push(
      terminal.parser.registerOscHandler(633, (data) => {
        kittyKeyboard.onOsc133Marker(data);
        return false;
      })
    );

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
        const m = this.instances.get(sessionId);
        if (m && m.kittyOverlay?.hasPlacements()) {
          this.scheduleKittyOverlayRender(m);
        }
      })
    );

    disposables.push(
      terminal.onRender(() => {
        const m = this.instances.get(sessionId);
        if (m && !m.renderSuspended && m.kittyOverlay?.hasPlacements()) {
          this.scheduleKittyOverlayRender(m);
        }
      })
    );

    disposables.push(
      terminal.onCursorMove(() => {
        this.emitCursorMove(sessionId);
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

      // Kitty Keyboard Protocol progressive enhancement encoding (CSI u)
      if (this.currentKittyKeyboard && (ev.type === 'keydown' || ev.type === 'keyup')) {
        const activeFlags = kittyKeyboard.getFlags();
        if (activeFlags > 0 && (ev.type === 'keydown' || (activeFlags & KITTY_KEYBOARD_FLAGS.REPORT_EVENTS))) {
          const encoded = encodeKittyKeyEvent(
            {
              key: ev.key,
              code: ev.code,
              shiftKey: ev.shiftKey,
              altKey: ev.altKey,
              ctrlKey: ev.ctrlKey,
              metaKey: ev.metaKey,
              repeat: ev.repeat,
              type: ev.type,
            },
            activeFlags
          );
          if (encoded !== null) {
            if (this.inputRouter) {
              this.inputRouter(sessionId, encoded);
            } else {
              void window.termi.pty.write(sessionId, encoded);
            }
            ev.preventDefault();
            return false;
          }
        }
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

    const managed: ManagedTerminal = {
      sessionId,
      profileId,
      terminal,
      fitAddon,
      searchAddon: null,
      searchAddonListener: null,
      unicode11Loaded: false,
      webglAddon: null,
      wasmAdapter: null,
      wasmRequested: false,
      lastTheme: theme,
      lastSettings: settings,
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
      blockTracker: new CommandBlockTracker(sessionId),
      kittyKeyboard,
      kittyExtractor: new KittyApcStreamExtractor(),
      kittyOverlay: null,
      kittyRenderRaf: null,
      isVisible: true,
      renderSuspended: false,
      syncOutputTimer: null,
      disposables,
    };
    hostRoot.dataset.renderSuspended = 'false';

    // DECSET 2026 (Synchronized Output) failsafe flush watchdog: if a TUI exits/crashes
    // mid-frame without sending CSI ? 2026 l, unfreeze rendering after 1000ms.
    disposables.push(
      terminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => {
        if (params.some((p) => p === 2026)) {
          if (managed.syncOutputTimer) clearTimeout(managed.syncOutputTimer);
          managed.syncOutputTimer = setTimeout(() => {
            managed.syncOutputTimer = null;
            if (this.instances.has(sessionId)) {
              managed.terminal.refresh(0, Math.max(0, managed.terminal.rows - 1));
            }
          }, 1000);
        }
        if (params.some((p) => p === 1049 || p === 1047 || p === 47)) {
          this.scheduleKittyOverlayRender(managed);
        }
        return false; // Let xterm.js handle DECSET 2026 natively
      })
    );
    disposables.push(
      terminal.parser.registerCsiHandler({ prefix: '?', final: 'l' }, (params) => {
        if (params.some((p) => p === 2026) && managed.syncOutputTimer) {
          clearTimeout(managed.syncOutputTimer);
          managed.syncOutputTimer = null;
        }
        // Reset Kitty keyboard stack cleanly when leaving alt-screen (CSI ? 1049/1047/47 l)
        managed.kittyKeyboard.onAltScreenExit(params);
        if (params.some((p) => p === 1049 || p === 1047 || p === 47)) {
          this.scheduleKittyOverlayRender(managed);
        }
        return false;
      })
    );

    this.instances.set(sessionId, managed);
    this.syncGlobalFlags(settings);

    const buffered = this.pendingOutput.get(sessionId);
    if (buffered && buffered.length > 0) {
      for (const chunk of buffered) {
        this.writeDataToManaged(managed, chunk);
      }
      this.pendingOutput.delete(sessionId);
    }

    return managed;
  }

  public setHibernated(hibernated: boolean): void {
    this.hibernated = hibernated;
    for (const managed of this.instances.values()) {
      managed.wasmAdapter?.setHibernated(hibernated);
      const settings = managed.lastSettings;
      if (settings) {
        const ov = managed.profileId ? settings.profileOverrides?.[managed.profileId] : undefined;
        managed.terminal.options.cursorBlink =
          hibernated || settings.reducedMotion
            ? false
            : (ov?.cursorBlink ?? settings.terminal.cursorBlink);
        managed.terminal.options.smoothScrollDuration =
          hibernated || settings.reducedMotion || settings.performanceMode ? 0 : 90;
      } else {
        managed.terminal.options.cursorBlink = hibernated ? false : managed.terminal.options.cursorBlink;
        managed.terminal.options.smoothScrollDuration = hibernated
          ? 0
          : managed.terminal.options.smoothScrollDuration;
      }
    }
  }

  private syncGlobalFlags(settings: UserSettings): void {
    this.currentCopyOnSelect = settings.terminal.copyOnSelect;
    this.currentTrimTrailing = settings.terminal.trimTrailingWhitespaceOnCopy;
    this.currentCopyHtml = settings.terminal.copyHtml;
    this.currentBellStyle = settings.terminal.bellStyle;
    this.currentReducedMotion = settings.reducedMotion;
    this.currentFontSize = settings.terminal.fontSize;
    this.currentKittyKeyboard = settings.terminal.kittyKeyboardProtocol ?? true;
    this.currentOsc52ReadPolicy = settings.terminal.osc52ReadPolicy ?? 'deny';
    this.currentOsc52WritePolicy = settings.terminal.osc52WritePolicy ?? 'focused-only';
    this.currentBlockDangerousQueries = settings.terminal.blockDangerousQueries ?? true;
    this.currentSuspendHiddenTabs = settings.terminal.suspendHiddenTabRendering ?? true;
  }

  public getKittyKeyboardFlags(sessionId: string): number {
    return this.instances.get(sessionId)?.kittyKeyboard.getFlags() ?? 0;
  }

  public sendOsc52ReadResponse(sessionId: string, selection: string, text: string): void {
    const safeSel = /^[cps0-7]{1,4}$/.test(selection) ? selection : 'c';
    const b64 = encodeUtf8ToBase64(text);
    const payload = `\x1b]52;${safeSel};${b64}\x07`;
    if (this.inputRouter) {
      this.inputRouter(sessionId, payload);
    } else {
      void window.termi.pty.write(sessionId, payload);
    }
  }

  public inspectKittyGraphicsApc(sessionId: string, rawApcBody: string): KittyGraphicsCommand | null {
    const cmd = parseKittyGraphicsApc(rawApcBody);
    if (cmd) {
      this.kittyGraphicsListener?.(sessionId, cmd);
    }
    return cmd;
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
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      await window.termi.app.writeClipboard(text, { source: 'user' });
    }
  }

  public attach(
    sessionId: string,
    container: HTMLElement,
    theme: TermiTheme,
    settings: UserSettings,
    platform: 'win32' | 'darwin' | 'linux',
    initialGrid?: { cols: number; rows: number },
    profileId?: string,
    allThemes?: TermiTheme[],
    isVisible = true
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
    managed.isVisible = isVisible;

    if (managed.hostRoot.parentElement !== container) {
      container.replaceChildren(managed.hostRoot);
    }

    if (!alreadyOpened) {
      managed.terminal.open(managed.hostRoot);
      const ov = managed.profileId ? settings.profileOverrides?.[managed.profileId] : undefined;
      const wantSixel = settings.terminal.sixelImages !== false && !settings.performanceMode;
      const wantLigatures = (ov?.fontLigatures ?? settings.terminal.fontLigatures) && !settings.performanceMode;
      managed.lastTheme = theme;
      managed.lastSettings = settings;
      if (!isVisible && this.currentSuspendHiddenTabs) {
        managed.renderSuspended = true;
        managed.hostRoot.dataset.renderSuspended = 'true';
        managed.terminal.options.cursorBlink = false;
        managed.terminal.options.smoothScrollDuration = 0;
        managed.imageAddonRequested = false;
        managed.ligaturesAddonRequested = false;
      } else {
        this.ensureUnicode11Addon(managed);
        this.syncOptionalAddons(managed, wantSixel, wantLigatures);
      }
      const effectivePref = settings.performanceMode ? 'dom' : settings.terminal.rendererPreference;
      this.configureRendererEngine(managed, effectivePref);
    } else {
      managed.kittyOverlay?.mountInto(managed.hostRoot);
      this.setSessionVisibility(sessionId, isVisible);
    }

    if (!managed.renderSuspended) {
      this.fit(sessionId);
    }
    return managed.engine;
  }

  public setSessionVisibility(sessionId: string, visible: boolean): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    managed.isVisible = visible;
    const shouldSuspend = !visible && this.currentSuspendHiddenTabs;
    if (shouldSuspend) {
      if (!managed.renderSuspended) {
        this.suspendManagedRendering(managed);
      }
    } else if (managed.renderSuspended) {
      this.resumeManagedRendering(managed);
    }
  }

  private ensureUnicode11Addon(managed: ManagedTerminal): void {
    if (managed.unicode11Loaded || !this.instances.has(managed.sessionId)) return;
    if (!unicode11LoadedPromise) {
      unicode11LoadedPromise = import('@xterm/addon-unicode11')
        .then((m) => m.Unicode11Addon)
        .catch(() => null);
    }
    void unicode11LoadedPromise.then((Ctor) => {
      if (!Ctor || managed.unicode11Loaded || managed.renderSuspended || !this.instances.has(managed.sessionId)) {
        return;
      }
      try {
        const addon = new Ctor();
        managed.terminal.loadAddon(addon);
        managed.terminal.unicode.activeVersion = '11';
        managed.unicode11Loaded = true;
      } catch {
        // Ignore if already disposed
      }
    });
  }

  private async ensureSearchAddon(managed: ManagedTerminal): Promise<SearchAddon | null> {
    if (managed.searchAddon) return managed.searchAddon;
    if (!searchAddonCtorPromise) {
      searchAddonCtorPromise = import('@xterm/addon-search')
        .then((m) => m.SearchAddon)
        .catch(() => null);
    }
    const Ctor = await searchAddonCtorPromise;
    if (!Ctor || !this.instances.has(managed.sessionId)) return null;
    if (managed.searchAddon) return managed.searchAddon;
    try {
      const addon = new Ctor();
      managed.terminal.loadAddon(addon);
      managed.searchAddonListener = addon.onDidChangeResults((results) => {
        this.searchStatsListener?.(managed.sessionId, {
          resultIndex: results.resultIndex,
          resultCount: results.resultCount,
        });
      });
      managed.searchAddon = addon;
      return addon;
    } catch {
      return null;
    }
  }

  private async ensureKittyOverlay(managed: ManagedTerminal): Promise<KittyGraphicsOverlay | null> {
    if (managed.kittyOverlay) {
      managed.kittyOverlay.mountInto(managed.hostRoot);
      return managed.kittyOverlay;
    }
    if (!kittyOverlayCtorPromise) {
      kittyOverlayCtorPromise = import('./KittyGraphicsOverlay.js')
        .then((m) => m.KittyGraphicsOverlay)
        .catch(() => null);
    }
    const Ctor = await kittyOverlayCtorPromise;
    if (!Ctor || !this.instances.has(managed.sessionId)) return null;
    if (managed.kittyOverlay) return managed.kittyOverlay;
    const overlay = new Ctor(managed.sessionId);
    overlay.mountInto(managed.hostRoot);
    if (managed.renderSuspended) {
      overlay.suspend();
    }
    managed.kittyOverlay = overlay;
    return overlay;
  }

  private disposeSearchAddon(managed: ManagedTerminal): void {
    if (managed.searchAddonListener) {
      try {
        managed.searchAddonListener.dispose();
      } catch {}
      managed.searchAddonListener = null;
    }
    if (managed.searchAddon) {
      try {
        managed.searchAddon.clearDecorations();
        managed.searchAddon.dispose();
      } catch {}
      managed.searchAddon = null;
    }
  }

  private suspendManagedRendering(managed: ManagedTerminal): void {
    managed.renderSuspended = true;
    managed.hostRoot.dataset.renderSuspended = 'true';
    if (managed.kittyRenderRaf !== null) {
      cancelAnimationFrame(managed.kittyRenderRaf);
      managed.kittyRenderRaf = null;
    }
    if (managed.webglAddon) {
      const webglCanvases = this.collectWebglCanvases(managed.hostRoot);
      try {
        managed.webglAddon.dispose();
      } catch {
        // Ignore
      }
      managed.webglAddon = null;
      this.releaseDetachedWebglCanvases(webglCanvases);
      if (!managed.wasmAdapter) {
        managed.engine = 'dom';
        this.engineChangeListener?.(managed.sessionId, 'dom');
      }
    }
    // Prompt 19: reclaim non-essential per-tab addons & glyph texture atlas while hidden
    // (scrollback text, OSC 133 marks & Kitty placement metadata remain 100% intact!)
    managed.imageAddonRequested = false;
    if (managed.imageAddon) {
      try {
        managed.imageAddon.dispose();
      } catch {}
      managed.imageAddon = null;
    }
    managed.ligaturesAddonRequested = false;
    if (managed.ligaturesAddon) {
      try {
        managed.ligaturesAddon.dispose();
      } catch {}
      managed.ligaturesAddon = null;
    }
    this.disposeSearchAddon(managed);
    try {
      managed.terminal.clearTextureAtlas?.();
    } catch {}
    managed.terminal.options.cursorBlink = false;
    managed.terminal.options.smoothScrollDuration = 0;
    managed.wasmAdapter?.setSuspended(true);
    managed.kittyOverlay?.suspend();
  }

  private resumeManagedRendering(managed: ManagedTerminal): void {
    managed.renderSuspended = false;
    managed.hostRoot.dataset.renderSuspended = 'false';
    const settings = managed.lastSettings;
    if (settings) {
      const ov = managed.profileId ? settings.profileOverrides?.[managed.profileId] : undefined;
      managed.terminal.options.cursorBlink =
        this.hibernated || settings.reducedMotion
          ? false
          : (ov?.cursorBlink ?? settings.terminal.cursorBlink);
      managed.terminal.options.smoothScrollDuration =
        this.hibernated || settings.reducedMotion || settings.performanceMode ? 0 : 90;
    }
    managed.wasmAdapter?.setSuspended(false);
    if (settings && managed.terminal.element) {
      const ov = managed.profileId ? settings.profileOverrides?.[managed.profileId] : undefined;
      const wantSixel = settings.terminal.sixelImages !== false && !settings.performanceMode;
      const wantLigatures = (ov?.fontLigatures ?? settings.terminal.fontLigatures) && !settings.performanceMode;
      this.ensureUnicode11Addon(managed);
      this.syncOptionalAddons(managed, wantSixel, wantLigatures);
      const effectivePref = settings.performanceMode ? 'dom' : settings.terminal.rendererPreference;
      this.configureRendererEngine(managed, effectivePref);
      this.fit(managed.sessionId);
      try {
        managed.terminal.refresh(0, Math.max(0, managed.terminal.rows - 1));
      } catch {
        // Ignore
      }
    }
    if (managed.kittyOverlay) {
      void managed.kittyOverlay.resume().then(() => {
        if (!managed.renderSuspended && this.instances.has(managed.sessionId)) {
          this.scheduleKittyOverlayRender(managed);
        }
      });
    }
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
    // Clean up WASM adapter if switching away from 'wasm'
    if (preference !== 'wasm') {
      managed.wasmRequested = false;
      if (managed.wasmAdapter) {
        managed.wasmAdapter.dispose();
        managed.wasmAdapter = null;
        if (managed.terminal.element) {
          managed.terminal.element.style.display = '';
        }
      }
    }

    if (preference === 'wasm') {
      managed.wasmRequested = true;
      if (managed.wasmAdapter) {
        managed.engine = 'wasm';
        this.engineChangeListener?.(managed.sessionId, 'wasm');
        return;
      }
      if (!managed.lastTheme || !managed.lastSettings) return;
      // Ensure xterm stays hidden while Ghostty WASM renders cleanly on top
      void ensureGhosttyWasmLoaded().then((ok) => {
        if (!managed.wasmRequested || !this.instances.has(managed.sessionId)) return;
        if (managed.wasmAdapter) return;
        if (!ok || !managed.lastTheme || !managed.lastSettings) {
          this.engineFallbackListener?.(managed.sessionId, 'wasm-load-failed');
          this.configureRendererEngine(managed, 'webgl');
          return;
        }
        try {
          const adapter = new GhosttyWasmEngineAdapter({
            theme: managed.lastTheme,
            settings: managed.lastSettings,
            cols: managed.lastCols || 80,
            rows: managed.lastRows || 24,
            onData: (d) => this.inputRouter?.(managed.sessionId, d),
            onResize: (cols, rows) => {
              if (cols >= 10 && rows >= 4 && (cols !== managed.lastCols || rows !== managed.lastRows)) {
                managed.lastCols = cols;
                managed.lastRows = rows;
                void window.termi.pty.resize(managed.sessionId, cols, rows);
                this.resizeListener?.(managed.sessionId, cols, rows);
              }
            },
          });
          if (managed.webglAddon) {
            const webglCanvases = this.collectWebglCanvases(managed.hostRoot);
            try {
              managed.webglAddon.dispose();
            } catch {}
            managed.webglAddon = null;
            this.releaseDetachedWebglCanvases(webglCanvases);
          }
          if (managed.terminal.element) {
            managed.terminal.element.style.display = 'none';
          }
          adapter.open(managed.hostRoot);
          if (managed.renderSuspended) {
            adapter.setSuspended(true);
          }
          // Replay current scrollback lines into newly attached Ghostty WASM engine
          const existingText = this.getBufferText(managed.sessionId, 120);
          if (existingText.trim()) {
            adapter.write(existingText.replace(/\n/g, '\r\n'));
          }
          managed.wasmAdapter = adapter;
          managed.engine = 'wasm';
          this.engineChangeListener?.(managed.sessionId, 'wasm');
          if (!managed.renderSuspended) {
            adapter.fit();
            adapter.focus();
          }
        } catch (err) {
          console.warn('[Termi WASM VT] adapter mount failed; falling back to WebGL2:', err);
          if (managed.terminal.element) {
            managed.terminal.element.style.display = '';
          }
          this.engineFallbackListener?.(managed.sessionId, 'wasm-load-failed');
          this.configureRendererEngine(managed, 'webgl');
        }
      });
      return;
    }

    const wantWebgl = preference !== 'dom';

    if (!wantWebgl) {
      if (managed.webglAddon) {
        const webglCanvases = this.collectWebglCanvases(managed.hostRoot);
        try {
          managed.webglAddon.dispose();
        } catch {
          // Ignore
        }
        managed.webglAddon = null;
        this.releaseDetachedWebglCanvases(webglCanvases);
      }
      managed.engine = 'dom';
      this.engineChangeListener?.(managed.sessionId, 'dom');
      return;
    }

    if (managed.renderSuspended) {
      managed.engine = 'dom';
      this.engineChangeListener?.(managed.sessionId, 'dom');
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

  public writeData(sessionId: string, data: Uint8Array | string): void {
    const managed = this.instances.get(sessionId);
    if (!managed) {
      const queue = this.pendingOutput.get(sessionId) ?? [];
      queue.push(data);
      if (queue.length > 256) queue.shift();
      this.pendingOutput.set(sessionId, queue);
      return;
    }
    this.writeDataToManaged(managed, data);
  }

  private writeDataToManaged(managed: ManagedTerminal, data: Uint8Array | string): void {
    const segments = managed.kittyExtractor.feed(data);
    if (segments.length === 0) {
      const byteLength =
        data instanceof Uint8Array ? data.byteLength : textEncoder.encode(data).byteLength;
      void window.termi.pty.ack(managed.sessionId, byteLength);
      return;
    }
    if (segments.length === 1 && segments[0].kind === 'text') {
      const textData = segments[0].data;
      if (managed.wasmAdapter) {
        managed.wasmAdapter.write(textData);
        const byteLength =
          textData instanceof Uint8Array ? textData.byteLength : textEncoder.encode(textData).byteLength;
        void window.termi.pty.ack(managed.sessionId, byteLength);
        return;
      }
      this.writeToManaged(managed, textData);
      return;
    }

    const totalOriginalBytes =
      data instanceof Uint8Array ? data.byteLength : textEncoder.encode(data).byteLength;
    let acked = false;
    const ackOnce = () => {
      if (acked) return;
      acked = true;
      void window.termi.pty.ack(managed.sessionId, totalOriginalBytes);
    };

    let lastTextIdx = -1;
    for (let idx = 0; idx < segments.length; idx++) {
      if (segments[idx].kind === 'text') lastTextIdx = idx;
    }

    for (let idx = 0; idx < segments.length; idx++) {
      const seg = segments[idx];
      if (seg.kind === 'text') {
        if (managed.wasmAdapter) {
          managed.wasmAdapter.write(seg.data);
          if (idx === lastTextIdx) ackOnce();
        } else {
          managed.terminal.write(seg.data, idx === lastTextIdx ? ackOnce : undefined);
        }
      } else {
        const body = seg.body;
        if (managed.wasmAdapter) {
          const cur = managed.wasmAdapter.getCursorPosition() ?? { x: 0, y: 0 };
          this.dispatchKittyCommand(managed, body, {
            absRow: cur.y,
            col: cur.x,
            isAlternateScreen: managed.wasmAdapter.isAlternateScreen(),
          });
        } else {
          // Queue empty write callback so cursor coordinates reflect preceding text output
          managed.terminal.write('', () => {
            if (!this.instances.has(managed.sessionId)) return;
            const buf = managed.terminal.buffer.active;
            this.dispatchKittyCommand(managed, body, {
              absRow: buf.baseY + buf.cursorY,
              col: buf.cursorX,
              isAlternateScreen: buf.type === 'alternate',
            });
          });
        }
      }
    }

    if (lastTextIdx < 0) {
      ackOnce();
    }
  }

  private dispatchKittyCommand(
    managed: ManagedTerminal,
    body: string,
    cursor: KittyCursorContext
  ): void {
    void this.ensureKittyOverlay(managed).then((overlay) => {
      if (!overlay || !this.instances.has(managed.sessionId)) return;
      void overlay.handleCommand(body, cursor).then((res) => {
        if (!this.instances.has(managed.sessionId)) return;
        if (!res.ok && res.rejectedReason) {
          this.securityEventListener?.(managed.sessionId, res.rejectedReason);
        }
        if (res.response) {
          if (this.inputRouter) {
            this.inputRouter(managed.sessionId, res.response);
          } else {
            void window.termi.pty.write(managed.sessionId, res.response);
          }
        }
        if (res.changed) {
          this.scheduleKittyOverlayRender(managed);
        }
      });
    });
  }

  private scheduleKittyOverlayRender(managed: ManagedTerminal): void {
    if (
      !managed.kittyOverlay ||
      managed.renderSuspended ||
      managed.kittyRenderRaf !== null ||
      !this.instances.has(managed.sessionId)
    ) {
      return;
    }
    managed.kittyRenderRaf = requestAnimationFrame(() => {
      managed.kittyRenderRaf = null;
      if (!managed.kittyOverlay || !this.instances.has(managed.sessionId)) return;
      this.renderKittyOverlay(managed);
    });
  }

  private renderKittyOverlay(managed: ManagedTerminal): void {
    if (!managed.kittyOverlay) return;
    if (managed.wasmAdapter && managed.engine === 'wasm') {
      const dims = managed.wasmAdapter.getDimensions();
      const canvas = managed.wasmAdapter.getElement().querySelector('canvas') as HTMLElement | null;
      managed.kittyOverlay.render({
        hostRoot: managed.hostRoot,
        screenEl: canvas,
        cols: dims.cols,
        rows: dims.rows,
        viewportY: 0,
        isAlternateScreen: managed.wasmAdapter.isAlternateScreen(),
      });
      return;
    }
    const buf = managed.terminal.buffer.active;
    const screenEl = managed.hostRoot.querySelector('.xterm-screen') as HTMLElement | null;
    managed.kittyOverlay.render({
      hostRoot: managed.hostRoot,
      screenEl,
      cols: managed.terminal.cols,
      rows: managed.terminal.rows,
      viewportY: buf.viewportY,
      isAlternateScreen: buf.type === 'alternate',
    });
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

  public recordCommandLine(sessionId: string, commandLine: string, cwd?: string): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    managed.blockTracker.onCommandLine(commandLine, { cwd });
    this.blocksChangeListener?.(sessionId, managed.blockTracker.getBlocks());
  }

  public recordCommandMark(
    sessionId: string,
    marker: 'A' | 'B' | 'C' | 'D',
    exitCode?: number | null,
    cwd?: string
  ): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    const buf = managed.terminal.buffer.active;
    const absLine = buf.baseY + buf.cursorY;

    if (marker === 'A') {
      // Belt-and-suspenders crash-safety reset on fresh shell prompt return
      managed.kittyKeyboard.onOsc133Marker('A');
      const last = managed.commandMarks[managed.commandMarks.length - 1];
      if (!last || last.line !== absLine) {
        managed.commandMarks.push({
          id: `mk_${Date.now().toString(36)}_${managed.commandMarks.length}`,
          line: absLine,
          exitCode: null,
          timestamp: Date.now(),
        });
        if (managed.commandMarks.length > 120) {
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

    const updatedBlock = managed.blockTracker.onOsc133Marker(marker, {
      absLine,
      exitCode,
      cwd: cwd ?? this.sessionCwdGetter?.(sessionId),
    });
    if (marker === 'D' && updatedBlock && updatedBlock.commandStartLine !== undefined) {
      const startRow = updatedBlock.commandStartLine + 1;
      const endRow = updatedBlock.endLine ?? absLine;
      const lines: string[] = [];
      for (let i = startRow; i < endRow; i++) {
        const l = buf.getLine(i);
        if (l) lines.push(l.translateToString(true));
      }
      if (lines.length > 0) {
        managed.blockTracker.attachOutput(updatedBlock.id, lines.join('\n'));
      }
    }

    this.marksChangeListener?.(sessionId, [...managed.commandMarks]);
    this.blocksChangeListener?.(sessionId, managed.blockTracker.getBlocks());
  }

  public getCommandBlocks(sessionId: string): CommandBlockRecord[] {
    return this.instances.get(sessionId)?.blockTracker.getBlocks() ?? [];
  }

  public toggleCommandBlockPin(sessionId: string, blockId: string): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    managed.blockTracker.togglePin(blockId);
    this.blocksChangeListener?.(sessionId, managed.blockTracker.getBlocks());
  }

  public toggleCommandBlockCollapse(sessionId: string, blockId: string): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    managed.blockTracker.toggleCollapse(blockId);
    this.blocksChangeListener?.(sessionId, managed.blockTracker.getBlocks());
  }

  public scrollToCommandBlock(sessionId: string, blockId: string): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    const block = managed.blockTracker.getBlocks().find((b) => b.id === blockId);
    if (!block) return;
    managed.terminal.scrollToLine(Math.max(0, block.startLine));
  }

  public getRecentPlainTail(sessionId: string, maxChars = 600): string {
    const managed = this.instances.get(sessionId);
    if (!managed) return '';
    const buf = managed.terminal.buffer.active;
    const endRow = Math.min(buf.length - 1, buf.baseY + buf.cursorY + 2);
    const startRow = Math.max(0, endRow - 18);
    const lines: string[] = [];
    for (let i = startRow; i <= endRow; i++) {
      const l = buf.getLine(i);
      if (l) lines.push(l.translateToString(true));
    }
    return lines.join('\n').slice(-maxChars);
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
      if (managed.wasmAdapter && managed.engine === 'wasm') {
        const res = managed.wasmAdapter.fit();
        if (res && res.cols >= 10 && res.rows >= 4 && (res.cols !== managed.lastCols || res.rows !== managed.lastRows)) {
          managed.lastCols = res.cols;
          managed.lastRows = res.rows;
          void window.termi.pty.resize(sessionId, res.cols, res.rows);
          this.resizeListener?.(sessionId, res.cols, res.rows);
        }
        return res;
      }
      if (managed.webglAddon && managed.engine === 'webgl' && !managed.wasmRequested) {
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
          const webglCanvases = this.collectWebglCanvases(managed.hostRoot);
          try {
            managed.webglAddon.dispose();
          } catch {
            // Ignore
          }
          managed.webglAddon = null;
          this.releaseDetachedWebglCanvases(webglCanvases);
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
      if (managed.kittyOverlay?.hasPlacements()) {
        this.scheduleKittyOverlayRender(managed);
      }
      return { cols, rows };
    } catch {
      return null;
    }
  }

  public focus(sessionId: string): void {
    const managed = this.instances.get(sessionId);
    if (managed?.wasmAdapter && managed.engine === 'wasm') {
      managed.wasmAdapter.focus();
      return;
    }
    if (managed && managed.terminal.element) {
      managed.terminal.focus();
    }
  }

  public clear(sessionId: string): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    managed.wasmAdapter?.clear();
    managed.terminal.clear();
    managed.kittyOverlay?.clear();
    managed.kittyExtractor.reset();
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
      const res = await window.termi.app.readClipboard({ source: 'user' });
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
    // Always strip spoofed Bracketed Paste end markers & unsafe C0/C1 control chars first (CWE-150)
    const { sanitized, strippedMarkers, hadSpoofedPasteEnd } = sanitizeBracketedPasteText(text);
    if (!sanitized) return;
    if (
      !bypassGuard &&
      this.pasteInterceptor &&
      this.pasteInterceptor(sessionId, sanitized, { strippedMarkers, hadSpoofedPasteEnd })
    ) {
      return;
    }
    if (strippedMarkers > 0 && !bypassGuard) {
      this.securityEventListener?.(
        sessionId,
        `Stripped ${strippedMarkers} spoofed bracketed-paste escape marker(s).`
      );
    }
    managed.terminal.paste(sanitized);
  }

  public prepareSearch(sessionId: string): void {
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    void this.ensureSearchAddon(managed);
  }

  public findNext(
    sessionId: string,
    query: string,
    options: { caseSensitive: boolean; regex: boolean }
  ): boolean {
    const managed = this.instances.get(sessionId);
    if (!managed) return false;
    const searchOpts = {
      caseSensitive: options.caseSensitive,
      regex: options.regex,
      decorations: {
        matchOverviewRuler: '#AEC3F0',
        activeMatchColorOverviewRuler: '#E4BD83',
        matchBackground: '#AEC3F044',
        activeMatchBackground: '#E4BD8388',
      },
    };
    if (!query) {
      managed.searchAddon?.clearDecorations();
      return false;
    }
    if (!managed.searchAddon) {
      void this.ensureSearchAddon(managed).then((addon) => {
        if (addon && this.instances.has(sessionId)) {
          addon.findNext(query, searchOpts);
        }
      });
      return false;
    }
    return managed.searchAddon.findNext(query, searchOpts);
  }

  public findPrevious(
    sessionId: string,
    query: string,
    options: { caseSensitive: boolean; regex: boolean }
  ): boolean {
    const managed = this.instances.get(sessionId);
    if (!managed) return false;
    const searchOpts = {
      caseSensitive: options.caseSensitive,
      regex: options.regex,
      decorations: {
        matchOverviewRuler: '#AEC3F0',
        activeMatchColorOverviewRuler: '#E4BD83',
        matchBackground: '#AEC3F044',
        activeMatchBackground: '#E4BD8388',
      },
    };
    if (!query) {
      managed.searchAddon?.clearDecorations();
      return false;
    }
    if (!managed.searchAddon) {
      void this.ensureSearchAddon(managed).then((addon) => {
        if (addon && this.instances.has(sessionId)) {
          addon.findPrevious(query, searchOpts);
        }
      });
      return false;
    }
    return managed.searchAddon.findPrevious(query, searchOpts);
  }

  public clearSearch(sessionId: string): void {
    this.instances.get(sessionId)?.searchAddon?.clearDecorations();
  }

  public getMemoryOptimizationStats(): {
    totalInstances: number;
    suspendedInstances: number;
    activeWebglCount: number;
    kittyOverlayCount: number;
    searchAddonCount: number;
    imageAddonCount: number;
  } {
    let suspendedInstances = 0;
    let activeWebglCount = 0;
    let kittyOverlayCount = 0;
    let searchAddonCount = 0;
    let imageAddonCount = 0;
    for (const m of this.instances.values()) {
      if (m.renderSuspended) suspendedInstances += 1;
      if (m.webglAddon) activeWebglCount += 1;
      if (m.kittyOverlay) kittyOverlayCount += 1;
      if (m.searchAddon) searchAddonCount += 1;
      if (m.imageAddon) imageAddonCount += 1;
    }
    return {
      totalInstances: this.instances.size,
      suspendedInstances,
      activeWebglCount,
      kittyOverlayCount,
      searchAddonCount,
      imageAddonCount,
    };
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
      t.options.cursorBlink =
        settings.reducedMotion || this.hibernated
          ? false
          : (ov?.cursorBlink ?? settings.terminal.cursorBlink);
      t.options.scrollback = settings.terminal.scrollback;
      t.options.smoothScrollDuration =
        settings.reducedMotion || settings.performanceMode || this.hibernated ? 0 : 90;

      if (t.element) {
        managed.lastTheme = effTheme;
        managed.lastSettings = settings;
        managed.wasmAdapter?.applyTheme(effTheme, settings);
        const effectivePref = settings.performanceMode ? 'dom' : settings.terminal.rendererPreference;
        this.setSessionVisibility(managed.sessionId, managed.isVisible);
        if (!managed.renderSuspended) {
          const wantSixel = settings.terminal.sixelImages !== false && !settings.performanceMode;
          const wantLigatures = (ov?.fontLigatures ?? settings.terminal.fontLigatures) && !settings.performanceMode;
          this.syncOptionalAddons(managed, wantSixel, wantLigatures);
        }
        this.configureRendererEngine(managed, effectivePref);
        if (!managed.renderSuspended) {
          this.fit(managed.sessionId);
        }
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

  private collectWebglCanvases(hostRoot: HTMLElement): HTMLCanvasElement[] {
    return Array.from(hostRoot.querySelectorAll('canvas')).filter((c) => c.className === '');
  }

  private releaseDetachedWebglCanvases(canvases: HTMLCanvasElement[]): void {
    for (const canvas of canvases) {
      try {
        const gl =
          (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ??
          (canvas.getContext('webgl') as WebGLRenderingContext | null);
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Ignore if context is already lost or unavailable
      }
      try {
        canvas.width = 0;
        canvas.height = 0;
      } catch {
        // Ignore
      }
    }
  }

  public dispose(sessionId: string): void {
    this.pendingOutput.delete(sessionId);
    const managed = this.instances.get(sessionId);
    if (!managed) return;
    if (managed.syncOutputTimer) {
      clearTimeout(managed.syncOutputTimer);
      managed.syncOutputTimer = null;
    }
    if (managed.kittyRenderRaf !== null) {
      cancelAnimationFrame(managed.kittyRenderRaf);
      managed.kittyRenderRaf = null;
    }
    this.disposeSearchAddon(managed);
    managed.kittyExtractor.reset();
    managed.kittyOverlay?.dispose();
    managed.kittyOverlay = null;
    this.linkHoverListeners.delete(sessionId);
    this.cursorMoveListeners.delete(sessionId);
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
    managed.wasmRequested = false;
    if (managed.wasmAdapter) {
      try {
        managed.wasmAdapter.dispose();
      } catch {
        // Ignore
      }
      managed.wasmAdapter = null;
    }
    const webglCanvases = this.collectWebglCanvases(managed.hostRoot);
    const allCanvases = Array.from(managed.hostRoot.querySelectorAll('canvas'));
    const webglAddon = managed.webglAddon;
    managed.webglAddon = null;
    try {
      managed.terminal.dispose();
    } catch {
      // Ignore
    }
    if (webglAddon) {
      try {
        webglAddon.dispose();
      } catch {
        // Ignore
      }
    }
    this.releaseDetachedWebglCanvases(webglCanvases);
    for (const c of allCanvases) {
      try {
        c.width = 0;
        c.height = 0;
      } catch {
        // Ignore
      }
    }
    managed.disposables.length = 0;
    managed.commandMarks = [];
    managed.lastTheme = null;
    managed.lastSettings = null;
    managed.hostRoot.remove();
    this.instances.delete(sessionId);
  }
}

export const terminalManager = new TerminalInstanceManager();
