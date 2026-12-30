import type { RendererEngine, TermiTheme, UserSettings } from '@termi/shared';

/**
 * Clean terminal viewport engine adapter interface (`ITerminalEngineAdapter`).
 * Allows Termi to pair its rock-solid xterm.js WebGL2 / DOM fallback with the
 * optional MIT-licensed `ghostty-web` (`libghostty-vt`) WebAssembly VT engine.
 */
export interface ITerminalEngineAdapter {
  readonly engine: RendererEngine;
  open(container: HTMLElement): void;
  write(data: Uint8Array | string): void;
  resize(cols: number, rows: number): void;
  fit(): { cols: number; rows: number } | null;
  focus(): void;
  clear(): void;
  applyTheme(theme: TermiTheme, settings: UserSettings): void;
  dispose(): void;
}

interface GhosttyInternalHandle {
  animationFrameId?: number;
  renderer?: {
    render: (
      wasmTerm: unknown,
      force: boolean,
      viewportY: number,
      scrollbackProvider: unknown,
      scrollbarOpacity: number
    ) => void;
    cursorVisible?: boolean;
  };
  wasmTerm?: {
    getCursor?: () => { y: number };
  };
  viewportY?: number;
  scrollbarOpacity?: number;
  lastCursorY?: number;
  cursorMoveEmitter?: { fire: () => void };
  isDisposed?: boolean;
  isOpen?: boolean;
}

let ghosttyWasmInitPromise: Promise<boolean> | null = null;
let ghosttyWebModule: typeof import('ghostty-web') | null = null;

/**
 * Lazily loads & initializes `ghostty-web` (`libghostty-vt` WASM core).
 * Returns `false` gracefully if WASM fails to load so Termi falls back to WebGL2/DOM.
 */
export async function ensureGhosttyWasmLoaded(): Promise<boolean> {
  if (ghosttyWebModule) return true;
  if (!ghosttyWasmInitPromise) {
    ghosttyWasmInitPromise = (async () => {
      try {
        const mod = await import('ghostty-web');
        await mod.init();
        ghosttyWebModule = mod;
        return true;
      } catch (err) {
        console.warn('[Termi WASM VT] ghostty-web init failed; falling back to xterm.js:', err);
        ghosttyWasmInitPromise = null;
        return false;
      }
    })();
  }
  return ghosttyWasmInitPromise;
}

/**
 * Experimental High-Throughput WebAssembly VT Engine Adapter backed by `ghostty-web` (`libghostty-vt`).
 *
 * Wave 4.1 idle CPU fix:
 * `ghostty-web@0.4.0` starts an unconditional 60–144 FPS `requestAnimationFrame` loop inside
 * `open()` and forces cursor-row redraws every frame when `cursorBlink` is enabled.
 * This adapter cancels that continuous loop immediately after `open()` and replaces it with
 * an event-driven single-frame dirty scheduler (`scheduleRender()`) plus a focus/hibernation-aware
 * gentle cursor blink interval — dropping settled idle CPU to ~0%.
 */
export class GhosttyWasmEngineAdapter implements ITerminalEngineAdapter {
  public readonly engine: RendererEngine = 'wasm';
  private term: import('ghostty-web').Terminal | null = null;
  private fitAddon: import('ghostty-web').FitAddon | null = null;
  private isWritingOutput = false;
  private pendingRafId: number | null = null;
  private blinkTimer: ReturnType<typeof setInterval> | null = null;
  private abortController: AbortController | null = null;
  private disposed = false;
  private focused = true;
  private hibernated = false;
  private suspended = false;
  private wantsBlink = false;
  private readonly hostEl: HTMLDivElement;

  constructor(
    private readonly options: {
      theme: TermiTheme;
      settings: UserSettings;
      cols: number;
      rows: number;
      onData: (data: string) => void;
      onResize: (cols: number, rows: number) => void;
    }
  ) {
    this.hostEl = document.createElement('div');
    this.hostEl.className = 'termi-wasm-vt-host';
    this.hostEl.style.width = '100%';
    this.hostEl.style.height = '100%';
    this.wantsBlink =
      !options.settings.reducedMotion &&
      !options.settings.performanceMode &&
      options.settings.terminal.cursorBlink;
    this.hibernated =
      typeof document !== 'undefined' &&
      document.documentElement.dataset.effectsHibernated === 'true';
  }

  public getElement(): HTMLDivElement {
    return this.hostEl;
  }

  private getInternal(): GhosttyInternalHandle | null {
    return this.term as unknown as GhosttyInternalHandle | null;
  }

  private stopNativeLoop(): void {
    const internal = this.getInternal();
    if (!internal) return;
    if (internal.animationFrameId !== undefined) {
      cancelAnimationFrame(internal.animationFrameId);
      internal.animationFrameId = undefined;
    }
  }

  private scheduleRender(): void {
    if (this.disposed || this.suspended || this.pendingRafId !== null || !this.term) return;
    this.pendingRafId = requestAnimationFrame(() => {
      this.pendingRafId = null;
      if (this.disposed) return;
      const internal = this.getInternal();
      if (!internal || internal.isDisposed || !internal.isOpen || !internal.renderer || !internal.wasmTerm) {
        return;
      }
      try {
        internal.renderer.render(
          internal.wasmTerm,
          false,
          internal.viewportY ?? 0,
          internal,
          internal.scrollbarOpacity ?? 0
        );
        const cur = internal.wasmTerm.getCursor?.();
        if (cur && cur.y !== internal.lastCursorY) {
          internal.lastCursorY = cur.y;
          internal.cursorMoveEmitter?.fire();
        }
      } catch {
        // Guard against teardown races inside ghostty-web renderer
      }
    });
  }

  private syncBlinkTimer(): void {
    const shouldBlink =
      !this.disposed && !this.suspended && this.wantsBlink && this.focused && !this.hibernated;
    if (!shouldBlink) {
      if (this.blinkTimer !== null) {
        clearInterval(this.blinkTimer);
        this.blinkTimer = null;
      }
      const internal = this.getInternal();
      if (internal?.renderer && internal.renderer.cursorVisible === false) {
        internal.renderer.cursorVisible = true;
        this.scheduleRender();
      }
      return;
    }
    if (this.blinkTimer !== null) return;
    this.blinkTimer = setInterval(() => {
      if (this.disposed || !this.focused || this.hibernated) {
        this.syncBlinkTimer();
        return;
      }
      const internal = this.getInternal();
      if (internal?.renderer) {
        internal.renderer.cursorVisible = !(internal.renderer.cursorVisible ?? true);
        this.scheduleRender();
      }
    }, 530);
  }

  public setHibernated(hibernated: boolean): void {
    if (this.hibernated === hibernated) return;
    this.hibernated = hibernated;
    this.syncBlinkTimer();
  }

  public setSuspended(suspended: boolean): void {
    if (this.suspended === suspended) return;
    this.suspended = suspended;
    if (suspended) {
      if (this.pendingRafId !== null) {
        cancelAnimationFrame(this.pendingRafId);
        this.pendingRafId = null;
      }
      this.syncBlinkTimer();
      this.stopNativeLoop();
      const canvas = this.hostEl.querySelector('canvas');
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return;
    }
    this.fit();
    const internal = this.getInternal();
    if (internal && !internal.isDisposed && internal.isOpen && internal.renderer && internal.wasmTerm) {
      try {
        internal.renderer.render(
          internal.wasmTerm,
          true,
          internal.viewportY ?? 0,
          internal,
          internal.scrollbarOpacity ?? 0
        );
      } catch {}
    }
    this.syncBlinkTimer();
  }

  public getCursorPosition(): { x: number; y: number } | null {
    const internal = this.getInternal();
    const cur = internal?.wasmTerm?.getCursor?.() as { x?: number; y?: number } | undefined;
    if (!cur) return null;
    return { x: cur.x ?? 0, y: cur.y ?? 0 };
  }

  public getDimensions(): { cols: number; rows: number } {
    return {
      cols: this.term?.cols ?? this.options.cols,
      rows: this.term?.rows ?? this.options.rows,
    };
  }

  public isAlternateScreen(): boolean {
    const wt = this.getInternal()?.wasmTerm as { isAlternateScreen?: () => boolean } | undefined;
    return Boolean(wt?.isAlternateScreen?.());
  }

  public open(container: HTMLElement): void {
    if (!ghosttyWebModule) {
      throw new Error('ghostty-web WASM module is not initialized.');
    }
    this.disposed = false;
    container.appendChild(this.hostEl);
    const term = new ghosttyWebModule.Terminal({
      cols: this.options.cols,
      rows: this.options.rows,
      fontSize: this.options.settings.terminal.fontSize,
      fontFamily: this.options.settings.terminal.fontFamily,
      cursorStyle: this.options.settings.terminal.cursorStyle,
      // Managed by Termi's focus/hibernation-aware blink timer to prevent idle rAF/CPU burn
      cursorBlink: false,
      scrollback: this.options.settings.terminal.scrollback,
      theme: {
        background: this.options.theme.terminal.background,
        foreground: this.options.theme.terminal.foreground,
        cursor: this.options.theme.terminal.cursor,
        black: this.options.theme.terminal.ansi.black,
        red: this.options.theme.terminal.ansi.red,
        green: this.options.theme.terminal.ansi.green,
        yellow: this.options.theme.terminal.ansi.yellow,
        blue: this.options.theme.terminal.ansi.blue,
        magenta: this.options.theme.terminal.ansi.magenta,
        cyan: this.options.theme.terminal.ansi.cyan,
        white: this.options.theme.terminal.ansi.white,
        brightBlack: this.options.theme.terminal.ansi.brightBlack,
        brightRed: this.options.theme.terminal.ansi.brightRed,
        brightGreen: this.options.theme.terminal.ansi.brightGreen,
        brightYellow: this.options.theme.terminal.ansi.brightYellow,
        brightBlue: this.options.theme.terminal.ansi.brightBlue,
        brightMagenta: this.options.theme.terminal.ansi.brightMagenta,
        brightCyan: this.options.theme.terminal.ansi.brightCyan,
        brightWhite: this.options.theme.terminal.ansi.brightWhite,
      },
    });
    const fitAddon = new ghosttyWebModule.FitAddon();
    term.loadAddon(fitAddon);
    term.onData((d) => {
      // CWE-150 shield: during PTY output processing, permit ONLY safe ConPTY cursor/DA replies
      // and drop output-triggered escape echo loops (e.g., CSI ... t, DECRQSS, OSC queries).
      if (this.isWritingOutput) {
        if (!/^\x1b\[\d+;\d+R$/.test(d) && !/^\x1b\[[?>=]?[0-9;]*c$/.test(d)) {
          return;
        }
      }
      this.options.onData(d);
    });
    term.onResize(({ cols, rows }) => {
      this.options.onResize(cols, rows);
      this.scheduleRender();
    });
    term.open(this.hostEl);
    this.term = term;
    this.fitAddon = fitAddon;

    // Immediately stop ghostty-web's unconditional continuous rAF loop
    this.stopNativeLoop();

    // Attach passive AbortController-managed DOM triggers for event-driven rendering
    const ac = new AbortController();
    this.abortController = ac;
    const opts: AddEventListenerOptions = { capture: true, passive: true, signal: ac.signal };
    let pointerDown = false;
    this.hostEl.addEventListener('keydown', () => this.scheduleRender(), opts);
    this.hostEl.addEventListener('wheel', () => this.scheduleRender(), opts);
    this.hostEl.addEventListener(
      'mousedown',
      () => {
        pointerDown = true;
        this.scheduleRender();
      },
      opts
    );
    window.addEventListener(
      'mouseup',
      () => {
        if (pointerDown) {
          pointerDown = false;
          this.scheduleRender();
        }
      },
      { passive: true, signal: ac.signal }
    );
    this.hostEl.addEventListener(
      'mousemove',
      () => {
        if (pointerDown) this.scheduleRender();
      },
      opts
    );
    this.hostEl.addEventListener(
      'focusin',
      () => {
        this.focused = true;
        this.syncBlinkTimer();
        this.scheduleRender();
      },
      opts
    );
    this.hostEl.addEventListener(
      'focusout',
      () => {
        this.focused = false;
        this.syncBlinkTimer();
        this.scheduleRender();
      },
      opts
    );

    this.focused = document.hasFocus();
    this.scheduleRender();
    this.syncBlinkTimer();
  }

  public write(data: Uint8Array | string): void {
    if (!this.term) return;
    this.isWritingOutput = true;
    try {
      this.term.write(data);
    } finally {
      this.isWritingOutput = false;
    }
    this.scheduleRender();
  }

  public resize(cols: number, rows: number): void {
    this.term?.resize(cols, rows);
    this.scheduleRender();
  }

  public fit(): { cols: number; rows: number } | null {
    if (!this.term || !this.fitAddon) return null;
    try {
      this.fitAddon.fit();
      this.scheduleRender();
      return { cols: this.term.cols, rows: this.term.rows };
    } catch {
      return null;
    }
  }

  public focus(): void {
    this.term?.focus();
    this.focused = true;
    this.syncBlinkTimer();
    this.scheduleRender();
  }

  public clear(): void {
    this.term?.clear();
    this.scheduleRender();
  }

  public applyTheme(theme: TermiTheme, settings: UserSettings): void {
    if (!this.term) return;
    this.wantsBlink =
      !settings.reducedMotion && !settings.performanceMode && settings.terminal.cursorBlink;
    this.hibernated =
      typeof document !== 'undefined' &&
      document.documentElement.dataset.effectsHibernated === 'true';
    this.term.options.fontSize = settings.terminal.fontSize;
    this.term.options.fontFamily = settings.terminal.fontFamily;
    this.term.options.theme = {
      background: theme.terminal.background,
      foreground: theme.terminal.foreground,
      cursor: theme.terminal.cursor,
    };
    this.syncBlinkTimer();
    this.scheduleRender();
  }

  public dispose(): void {
    this.disposed = true;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.pendingRafId !== null) {
      cancelAnimationFrame(this.pendingRafId);
      this.pendingRafId = null;
    }
    if (this.blinkTimer !== null) {
      clearInterval(this.blinkTimer);
      this.blinkTimer = null;
    }
    this.stopNativeLoop();
    try {
      this.fitAddon?.dispose();
    } catch {}
    try {
      this.term?.dispose();
    } catch {}
    this.hostEl.remove();
    this.term = null;
    this.fitAddon = null;
  }
}
