import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  globalShortcut,
  Menu,
  nativeImage,
  powerMonitor,
  screen,
  Tray,
  type WebContents,
} from 'electron';
import {
  IPC_CHANNELS,
  type PaneNode,
  type TermiCliAction,
  type TerminalProgressState,
  type TransferredTabPayload,
  type UserSettings,
} from '@termi/shared';
import type { PlatformAdapter } from '@termi/platform';
import type { PtyBackend } from './pty/pty-backend.js';
import type { SettingsStore } from './storage/settings-store.js';
import { applyWindowThemeChrome, createMainWindow, resolveActiveTheme } from './window.js';

export interface WindowSummary {
  id: number;
  name: string;
  isQuake: boolean;
  isElevated: boolean;
  isFocused: boolean;
  sessionCount: number;
}

export interface ManagedWindowEntry {
  id: number;
  win: BrowserWindow;
  name: string;
  isQuake: boolean;
  isElevated: boolean;
  ownedSessions: Set<string>;
  ready: boolean;
  pendingTransferredTabs: TransferredTabPayload[];
  pendingCliActions: TermiCliAction[];
  skipInitialRestore: boolean;
}

function collectSessionIdsFromPaneNode(node: unknown): string[] {
  if (!node || typeof node !== 'object') return [];
  const rec = node as Record<string, unknown>;
  if (rec.type === 'leaf' && typeof rec.sessionId === 'string') {
    return [rec.sessionId];
  }
  if (rec.type === 'split') {
    return [
      ...collectSessionIdsFromPaneNode(rec.first),
      ...collectSessionIdsFromPaneNode(rec.second),
    ];
  }
  return [];
}

export interface PowerStateSnapshot {
  onBattery: boolean;
  systemSuspended: boolean;
  screenLocked: boolean;
  windowFocused: boolean;
  windowMinimized: boolean;
  lowMemoryMode: boolean;
}

export class WindowManager {
  private readonly windows = new Map<number, ManagedWindowEntry>();
  private readonly sessionOwners = new Map<string, number>();
  private quakeWindowId: number | null = null;
  private quakeSlideTimer: ReturnType<typeof setTimeout> | null = null;
  private registeredQuakeHotkey: string | null = null;
  private lastFocusedWindowId: number | null = null;
  private tray: Tray | null = null;
  private isQuitting = false;
  private keepBackgroundOnQuit: boolean | null = null;
  private onBattery = false;
  private systemSuspended = false;
  private screenLocked = false;
  private powerListenersBound = false;
  private powerCleanupFns: Array<() => void> = [];

  constructor(
    private readonly deps: {
      platform: PlatformAdapter;
      preloadPath: string;
      rendererUrl?: string;
      rendererHtmlPath: string;
      settingsStore: SettingsStore;
      ptyService: PtyBackend;
      isElevated: boolean;
      isPackaged?: boolean;
      enableDevTools?: boolean;
      lowMemoryMode?: boolean;
      onFirstWindowReadyToShow?: (win: BrowserWindow) => void;
      onRequestQuit?: (keepSessionsInBackground: boolean) => void;
    }
  ) {
    this.initPowerMonitor();
  }

  private initPowerMonitor(): void {
    if (this.powerListenersBound) return;
    this.powerListenersBound = true;
    try {
      this.onBattery =
        typeof powerMonitor.isOnBatteryPower === 'function'
          ? powerMonitor.isOnBatteryPower()
          : false;
      const onBat = () => {
        this.onBattery = true;
        this.emitPowerStateToAll();
      };
      const onAc = () => {
        this.onBattery = false;
        this.emitPowerStateToAll();
      };
      const onSusp = () => {
        this.systemSuspended = true;
        this.emitPowerStateToAll();
      };
      const onRes = () => {
        this.systemSuspended = false;
        this.emitPowerStateToAll();
        for (const entry of this.windows.values()) {
          if (!entry.win.isDestroyed() && !entry.win.webContents.isDestroyed()) {
            entry.win.webContents.send(IPC_CHANNELS.EVT_SYSTEM_RESUME, { timestamp: Date.now() });
          }
        }
      };
      const onLock = () => {
        this.screenLocked = true;
        this.emitPowerStateToAll();
      };
      const onUnlock = () => {
        this.screenLocked = false;
        this.emitPowerStateToAll();
      };
      powerMonitor.on('on-battery', onBat);
      powerMonitor.on('on-ac', onAc);
      powerMonitor.on('suspend', onSusp);
      powerMonitor.on('resume', onRes);
      powerMonitor.on('lock-screen', onLock);
      powerMonitor.on('unlock-screen', onUnlock);
      this.powerCleanupFns.push(
        () => powerMonitor.removeListener('on-battery', onBat),
        () => powerMonitor.removeListener('on-ac', onAc),
        () => powerMonitor.removeListener('suspend', onSusp),
        () => powerMonitor.removeListener('resume', onRes),
        () => powerMonitor.removeListener('lock-screen', onLock),
        () => powerMonitor.removeListener('unlock-screen', onUnlock)
      );
    } catch {
      // Headless fallback where powerMonitor is unavailable
    }
  }

  public getPowerStateForWebContents(wc: WebContents): PowerStateSnapshot {
    const entry = this.getEntryByWebContents(wc);
    const win = entry && !entry.win.isDestroyed() ? entry.win : null;
    return {
      onBattery: this.onBattery,
      systemSuspended: this.systemSuspended,
      screenLocked: this.screenLocked,
      windowFocused: win ? win.isFocused() : true,
      windowMinimized: win ? win.isMinimized() : false,
      lowMemoryMode: Boolean(this.deps.lowMemoryMode),
    };
  }

  private emitPowerStateToEntry(entry: ManagedWindowEntry): void {
    if (entry.win.isDestroyed() || entry.win.webContents.isDestroyed()) return;
    entry.win.webContents.send(
      IPC_CHANNELS.EVT_POWER_STATE,
      this.getPowerStateForWebContents(entry.win.webContents)
    );
    this.syncEcoPausedToPtyBackend();
  }

  private syncEcoPausedToPtyBackend(): void {
    const settings = this.deps.settingsStore.getSettings();
    const anyFocused = Array.from(this.windows.values()).some(
      (e) => !e.win.isDestroyed() && e.win.isFocused() && !e.win.isMinimized()
    );
    const shouldPause =
      Boolean(this.deps.lowMemoryMode) ||
      settings.performanceMode ||
      this.systemSuspended ||
      this.screenLocked ||
      (this.onBattery && settings.ambient.pauseOnBattery) ||
      (!anyFocused && settings.ambient.pauseWhenUnfocused);
    this.deps.ptyService.setEcoPaused(shouldPause);
  }

  private emitPowerStateToAll(): void {
    for (const entry of this.windows.values()) {
      this.emitPowerStateToEntry(entry);
    }
  }

  public isManagedWebContents(wc: WebContents): boolean {
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && entry.win.webContents === wc) {
        return true;
      }
    }
    return false;
  }

  public getEntryByWebContents(wc: WebContents): ManagedWindowEntry | null {
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && entry.win.webContents === wc) {
        return entry;
      }
    }
    return null;
  }

  public getPrimaryWindow(): BrowserWindow | null {
    if (this.lastFocusedWindowId !== null) {
      const focused = this.windows.get(this.lastFocusedWindowId);
      if (focused && !focused.win.isDestroyed() && !focused.isQuake) {
        return focused.win;
      }
    }
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && !entry.isQuake) {
        return entry.win;
      }
    }
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed()) return entry.win;
    }
    return null;
  }

  public getAllWindows(): BrowserWindow[] {
    return Array.from(this.windows.values())
      .map((e) => e.win)
      .filter((w) => !w.isDestroyed());
  }

  public listWindowSummaries(): WindowSummary[] {
    return Array.from(this.windows.values())
      .filter((e) => !e.win.isDestroyed())
      .map((e) => ({
        id: e.id,
        name: e.name,
        isQuake: e.isQuake,
        isElevated: e.isElevated,
        isFocused: e.win.isFocused(),
        sessionCount: e.ownedSessions.size,
      }));
  }

  public createWindow(options?: {
    name?: string;
    isQuake?: boolean;
    initialCliActions?: TermiCliAction[];
    initialTransferredTab?: TransferredTabPayload;
    skipInitialRestore?: boolean;
  }): ManagedWindowEntry {
    const isQuake = Boolean(options?.isQuake);
    if (isQuake && this.quakeWindowId !== null) {
      const existingQuake = this.windows.get(this.quakeWindowId);
      if (existingQuake && !existingQuake.win.isDestroyed()) {
        this.showQuakeWindow(existingQuake);
        return existingQuake;
      }
    }

    const settings = this.deps.settingsStore.getSettings();
    const theme = resolveActiveTheme(this.deps.settingsStore.listThemes(), settings);
    const windowName = options?.name?.trim() || (isQuake ? '_quake' : '');
    const isFirstWindow = this.windows.size === 0;

    const win = createMainWindow({
      platform: this.deps.platform,
      preloadPath: this.deps.preloadPath,
      rendererUrl: this.deps.rendererUrl,
      rendererHtmlPath: this.deps.rendererHtmlPath,
      initialTheme: theme,
      performanceMode: settings.performanceMode,
      backdropMaterial: settings.backdropMaterial,
      isQuake,
      quakeHeightPercent: settings.quake.heightPercent,
      quakeAlwaysOnTop: settings.quake.alwaysOnTop,
      quakeMonitor: settings.quake.monitor,
      windowName,
      isElevated: this.deps.isElevated,
      isPackaged: this.deps.isPackaged,
      enableDevTools: this.deps.enableDevTools,
    });

    const entry: ManagedWindowEntry = {
      id: win.id,
      win,
      name: windowName || `Window ${win.id}`,
      isQuake,
      isElevated: this.deps.isElevated,
      ownedSessions: new Set<string>(),
      ready: false,
      pendingTransferredTabs: options?.initialTransferredTab ? [options.initialTransferredTab] : [],
      pendingCliActions: options?.initialCliActions ? [...options.initialCliActions] : [],
      skipInitialRestore:
        options?.skipInitialRestore ??
        Boolean(options?.initialTransferredTab || isQuake || !isFirstWindow),
    };

    if (options?.initialTransferredTab) {
      for (const sid of collectSessionIdsFromPaneNode(options.initialTransferredTab.tab.root as PaneNode)) {
        this.assignSessionOwner(sid, entry.id);
      }
    }

    this.windows.set(win.id, entry);
    if (isQuake) {
      this.quakeWindowId = win.id;
    }

    win.once('ready-to-show', () => {
      if (isFirstWindow) {
        this.deps.onFirstWindowReadyToShow?.(win);
      }
      if (process.env.TERMI_HEADLESS !== '1') {
        if (isQuake) {
          this.showQuakeWindow(entry);
        } else {
          win.show();
        }
      }
    });

    win.on('focus', () => {
      if (!entry.isQuake) {
        this.lastFocusedWindowId = entry.id;
      }
      this.emitPowerStateToEntry(entry);
    });

    win.on('blur', () => {
      this.emitPowerStateToEntry(entry);
    });

    win.on('minimize', () => {
      this.emitPowerStateToEntry(entry);
    });

    win.on('restore', () => {
      this.emitPowerStateToEntry(entry);
    });

    win.on('show', () => {
      this.emitPowerStateToEntry(entry);
    });

    win.on('hide', () => {
      this.emitPowerStateToEntry(entry);
    });

    if (isQuake) {
      win.on('blur', () => {
        const curSettings = this.deps.settingsStore.getSettings();
        if (curSettings.quake.autoHideOnBlur && !win.isDestroyed() && win.isVisible()) {
          win.hide();
        }
      });
    }

    win.on('maximize', () => {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.EVT_WINDOW_MAXIMIZED, { isMaximized: true });
      }
    });

    win.on('unmaximize', () => {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.EVT_WINDOW_MAXIMIZED, { isMaximized: false });
      }
    });

    win.on('close', (e) => {
      const curSettings = this.deps.settingsStore.getSettings();
      const regularCount = Array.from(this.windows.values()).filter(
        (w) => !w.win.isDestroyed() && !w.isQuake
      ).length;

      // M7.4 Opt-in System Tray pre-warming: when closing the last regular window and tray mode
      // is active (and not quitting completely), hide it so subsequent launches open in <200ms.
      if (
        !this.isQuitting &&
        !entry.isQuake &&
        curSettings.terminal.keepPreWarmedInTray &&
        regularCount <= 1
      ) {
        e.preventDefault();
        win.hide();
        return;
      }

      // Prompt 8: First-time close confirmation when live sessions exist and user hasn't decided yet
      if (
        !this.isQuitting &&
        !entry.isQuake &&
        regularCount <= 1 &&
        !curSettings.terminal.keepSessionsPrompted &&
        this.sessionOwners.size > 0
      ) {
        e.preventDefault();
        if (!win.webContents.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.EVT_QUIT_PROMPT, {
            activeSessionCount: this.sessionOwners.size,
          });
        }
      }
    });

    win.on('closed', () => {
      // Kill ONLY PTY sessions owned by this window when NOT shutting down the app
      // or preserving sessions in background mode on last window close;
      // during app quit, index.ts orchestrates `shutdownHost('kill-all' | 'detach-idle')`.
      const remainingRegular = Array.from(this.windows.values()).filter(
        (w) => w.id !== entry.id && !w.win.isDestroyed() && !w.isQuake
      ).length;
      const preservingForQuit =
        this.isQuitting ||
        (!entry.isQuake && remainingRegular === 0 && this.shouldKeepSessionsInBackgroundOnQuit());
      if (!preservingForQuit) {
        for (const sid of Array.from(entry.ownedSessions)) {
          if (this.sessionOwners.get(sid) === entry.id) {
            this.sessionOwners.delete(sid);
            void this.deps.ptyService.killSession(sid);
          }
        }
      }
      entry.ownedSessions.clear();
      this.windows.delete(entry.id);
      if (this.quakeWindowId === entry.id) {
        this.quakeWindowId = null;
      }
      if (this.lastFocusedWindowId === entry.id) {
        this.lastFocusedWindowId = null;
      }
      this.broadcast(IPC_CHANNELS.EVT_WINDOW_LIST_CHANGED, {
        windows: this.listWindowSummaries(),
      });
    });

    this.broadcast(IPC_CHANNELS.EVT_WINDOW_LIST_CHANGED, {
      windows: this.listWindowSummaries(),
    });
    return entry;
  }

  public getWindowContextForRenderer(wc: WebContents): {
    windowId: number;
    name: string;
    isQuake: boolean;
    isElevated: boolean;
    skipInitialRestore: boolean;
    pendingTransferredTabs: TransferredTabPayload[];
    pendingCliActions: TermiCliAction[];
    windows: WindowSummary[];
  } | null {
    const entry = this.getEntryByWebContents(wc);
    if (!entry) return null;
    entry.ready = true;
    const transferred = entry.pendingTransferredTabs.splice(0);
    const cliActions = entry.pendingCliActions.splice(0);
    return {
      windowId: entry.id,
      name: entry.name,
      isQuake: entry.isQuake,
      isElevated: entry.isElevated,
      skipInitialRestore: entry.skipInitialRestore,
      pendingTransferredTabs: transferred,
      pendingCliActions: cliActions,
      windows: this.listWindowSummaries(),
    };
  }

  public renameWindow(wc: WebContents, name: string): { ok: boolean; name: string } {
    const entry = this.getEntryByWebContents(wc);
    if (!entry || entry.win.isDestroyed()) return { ok: false, name: '' };
    const clean = name.trim().slice(0, 64) || `Window ${entry.id}`;
    entry.name = clean;
    entry.win.setTitle(
      entry.isElevated ? `Administrator: Termi — ${clean}` : `Termi — ${clean}`
    );
    this.broadcast(IPC_CHANNELS.EVT_WINDOW_LIST_CHANGED, {
      windows: this.listWindowSummaries(),
    });
    return { ok: true, name: clean };
  }

  public assignSessionOwner(sessionId: string, windowId: number): void {
    const prevOwner = this.sessionOwners.get(sessionId);
    if (prevOwner !== undefined && prevOwner !== windowId) {
      this.windows.get(prevOwner)?.ownedSessions.delete(sessionId);
    }
    this.sessionOwners.set(sessionId, windowId);
    this.windows.get(windowId)?.ownedSessions.add(sessionId);
  }

  public removeSessionOwner(sessionId: string): void {
    const owner = this.sessionOwners.get(sessionId);
    if (owner !== undefined) {
      this.windows.get(owner)?.ownedSessions.delete(sessionId);
      this.sessionOwners.delete(sessionId);
    }
  }

  public sendToSessionOwner(sessionId: string, channel: string, payload: unknown): void {
    const ownerId = this.sessionOwners.get(sessionId);
    const target =
      (ownerId !== undefined ? this.windows.get(ownerId) : undefined) ??
      Array.from(this.windows.values())[0];
    if (target && !target.win.isDestroyed() && !target.win.webContents.isDestroyed()) {
      target.win.webContents.send(channel, payload);
    }
  }

  public applyProgressForSession(sessionId: string, progress: TerminalProgressState): void {
    const ownerId = this.sessionOwners.get(sessionId);
    if (ownerId === undefined) return;
    const entry = this.windows.get(ownerId);
    if (!entry || entry.win.isDestroyed()) return;
    this.applyWindowProgress(entry.win, progress);
  }

  public applyWindowProgress(win: BrowserWindow, progress: TerminalProgressState): void {
    if (win.isDestroyed()) return;
    try {
      if (progress.state === 'none') {
        win.setProgressBar(-1);
      } else if (progress.state === 'indeterminate') {
        win.setProgressBar(2, { mode: 'indeterminate' });
      } else if (progress.state === 'error') {
        win.setProgressBar(Math.max(0.05, progress.value / 100), { mode: 'error' });
      } else if (progress.state === 'paused') {
        win.setProgressBar(Math.max(0.05, progress.value / 100), { mode: 'paused' });
      } else {
        win.setProgressBar(Math.max(0.01, Math.min(1, progress.value / 100)), { mode: 'normal' });
      }
    } catch {
      // Ignore on unsupported desktop environments
    }
  }

  /**
   * Transfers a live tab (and ALL its running PTY sessionIds) to another open Termi window
   * or a brand-new Termi window WITHOUT restarting or interrupting any PTY process!
   */
  public transferTab(
    sourceWc: WebContents,
    targetWindowId: 'new' | number,
    payload: TransferredTabPayload
  ): { ok: boolean; targetWindowId?: number; error?: string } {
    const sourceEntry = this.getEntryByWebContents(sourceWc);
    if (!sourceEntry) {
      return { ok: false, error: 'Source window not found' };
    }

    const sessionIds = collectSessionIdsFromPaneNode(payload.tab.root);
    if (targetWindowId === 'new') {
      const created = this.createWindow({
        initialTransferredTab: payload,
        skipInitialRestore: true,
      });
      for (const sid of sessionIds) {
        this.assignSessionOwner(sid, created.id);
      }
      return { ok: true, targetWindowId: created.id };
    }

    const targetEntry = this.windows.get(targetWindowId);
    if (!targetEntry || targetEntry.win.isDestroyed() || targetEntry.id === sourceEntry.id) {
      return { ok: false, error: 'Target window unavailable' };
    }

    for (const sid of sessionIds) {
      this.assignSessionOwner(sid, targetEntry.id);
    }

    if (targetEntry.ready) {
      targetEntry.win.webContents.send(IPC_CHANNELS.EVT_TAB_TRANSFERRED_IN, payload);
    } else {
      targetEntry.pendingTransferredTabs.push(payload);
    }

    if (targetEntry.win.isMinimized()) targetEntry.win.restore();
    targetEntry.win.focus();
    return { ok: true, targetWindowId: targetEntry.id };
  }

  public toggleQuakeWindow(): { visible: boolean; windowId: number | null } {
    if (this.quakeWindowId !== null) {
      const existing = this.windows.get(this.quakeWindowId);
      if (existing && !existing.win.isDestroyed()) {
        if (existing.win.isVisible()) {
          existing.win.hide();
          return { visible: false, windowId: existing.id };
        }
        this.showQuakeWindow(existing);
        return { visible: true, windowId: existing.id };
      }
    }
    const created = this.createWindow({ isQuake: true, name: '_quake', skipInitialRestore: true });
    return { visible: true, windowId: created.id };
  }

  private cancelQuakeSlide(): void {
    if (this.quakeSlideTimer) {
      clearTimeout(this.quakeSlideTimer);
      this.quakeSlideTimer = null;
    }
  }

  private showQuakeWindow(entry: ManagedWindowEntry): void {
    this.cancelQuakeSlide();
    const settings = this.deps.settingsStore.getSettings();
    const display =
      settings.quake.monitor === 'primary'
        ? screen.getPrimaryDisplay()
        : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const workArea = display.workArea;
    const height = Math.max(
      260,
      Math.round((workArea.height * settings.quake.heightPercent) / 100)
    );
    entry.win.setAlwaysOnTop(settings.quake.alwaysOnTop, 'floating');

    const skipAnim =
      settings.reducedMotion ||
      settings.performanceMode ||
      Boolean(process.env.TERMI_USER_DATA_DIR);

    if (skipAnim) {
      entry.win.setBounds({ x: workArea.x, y: workArea.y, width: workArea.width, height }, false);
      entry.win.show();
      entry.win.focus();
      return;
    }

    // Interruptible ~110ms slide-down transition (no idle timers)
    const steps = 6;
    const stepMs = 18;
    const startY = workArea.y - Math.min(height, 140);
    let step = 0;
    entry.win.setBounds({ x: workArea.x, y: startY, width: workArea.width, height }, false);
    entry.win.show();
    entry.win.focus();

    const tick = () => {
      if (entry.win.isDestroyed() || !entry.win.isVisible()) {
        this.quakeSlideTimer = null;
        return;
      }
      step += 1;
      const t = step / steps;
      const eased = 1 - Math.pow(1 - t, 3);
      const y = Math.round(startY + (workArea.y - startY) * eased);
      entry.win.setBounds({ x: workArea.x, y, width: workArea.width, height }, false);
      if (step < steps) {
        this.quakeSlideTimer = setTimeout(tick, stepMs);
      } else {
        this.quakeSlideTimer = null;
      }
    };
    this.quakeSlideTimer = setTimeout(tick, stepMs);
  }

  public syncQuakeGlobalShortcut(settings: UserSettings): void {
    if (this.registeredQuakeHotkey) {
      try {
        globalShortcut.unregister(this.registeredQuakeHotkey);
      } catch {
        // Ignore
      }
      this.registeredQuakeHotkey = null;
    }

    if (!settings.quake.enabled || !settings.quake.hotkey.trim()) return;
    // Skip global shortcut registration during automated headless/isolated E2E to avoid colliding with host
    if (process.env.TERMI_USER_DATA_DIR || process.env.TERMI_HEADLESS === '1') return;

    const preferred = settings.quake.hotkey.trim();
    const fallback = 'CommandOrControl+Alt+`';
    const candidates = preferred === fallback ? [preferred] : [preferred, fallback];

    for (const accelerator of candidates) {
      try {
        const ok = globalShortcut.register(accelerator, () => {
          this.toggleQuakeWindow();
        });
        if (ok) {
          this.registeredQuakeHotkey = accelerator;
          break;
        }
      } catch {
        // Try fallback accelerator if OS reserves or rejects preferred hotkey
      }
    }
  }

  public dispatchCliInvocation(
    targetWindow: 'current' | 'new' | '_quake' | string,
    actions: TermiCliAction[]
  ): void {
    if (targetWindow === '_quake' || actions.some((a) => a.type === 'quake')) {
      const res = this.toggleQuakeWindow();
      const nonQuake = actions.filter((a) => a.type !== 'quake');
      if (nonQuake.length > 0 && res.windowId !== null) {
        const quakeEntry = this.windows.get(res.windowId);
        if (quakeEntry) this.deliverCliActions(quakeEntry, nonQuake);
      }
      return;
    }

    let target: ManagedWindowEntry | undefined;
    if (targetWindow === 'new') {
      target = this.createWindow({ initialCliActions: actions, skipInitialRestore: true });
      return;
    }

    if (targetWindow !== 'current') {
      target = Array.from(this.windows.values()).find(
        (w) => !w.win.isDestroyed() && w.name.toLowerCase() === targetWindow.toLowerCase()
      );
      if (!target) {
        target = this.createWindow({
          name: targetWindow,
          initialCliActions: actions,
          skipInitialRestore: true,
        });
        return;
      }
    } else {
      const primary = this.getPrimaryWindow();
      if (primary) {
        target = this.windows.get(primary.id);
      }
    }

    if (!target) {
      target = this.createWindow({ initialCliActions: actions, skipInitialRestore: actions.length > 0 });
      return;
    }

    if (target.win.isMinimized()) target.win.restore();
    target.win.show();
    target.win.focus();

    if (actions.length > 0) {
      this.deliverCliActions(target, actions);
    }
  }

  private deliverCliActions(entry: ManagedWindowEntry, actions: TermiCliAction[]): void {
    if (entry.ready && !entry.win.isDestroyed()) {
      entry.win.webContents.send(IPC_CHANNELS.EVT_CLI_ACTION, { actions });
    } else {
      entry.pendingCliActions.push(...actions);
    }
  }

  public broadcast(channel: string, payload: unknown): void {
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed() && !entry.win.webContents.isDestroyed()) {
        entry.win.webContents.send(channel, payload);
      }
    }
  }

  public markQuitting(): void {
    this.isQuitting = true;
  }

  public syncSystemTray(settings: UserSettings): void {
    const enabled = Boolean(settings.terminal.keepPreWarmedInTray);
    if (!enabled) {
      if (this.tray) {
        try {
          this.tray.destroy();
        } catch {
          // Ignore
        }
        this.tray = null;
      }
      return;
    }

    if (this.tray) return;
    try {
      const candidates =
        process.platform === 'win32'
          ? [
              path.join(process.resourcesPath || '', 'icon.ico'),
              path.join(process.resourcesPath || '', 'icon.png'),
              path.resolve(__dirname, '..', '..', 'build-resources', 'icon.ico'),
              path.resolve(__dirname, '..', '..', 'build-resources', 'icon.png'),
            ]
          : [
              path.join(process.resourcesPath || '', 'icon.png'),
              path.resolve(__dirname, '..', '..', 'build-resources', 'icon.png'),
            ];
      const iconPath = candidates.find((p) => fs.existsSync(p));
      const icon = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
      const tray = new Tray(icon);
      if (icon.isEmpty()) {
        void app
          .getFileIcon(process.execPath, { size: 'small' })
          .then((fallbackIcon) => {
            if (!fallbackIcon.isEmpty() && this.tray === tray) {
              tray.setImage(fallbackIcon);
            }
          })
          .catch(() => {});
      }
      tray.setToolTip('Termi — Instant Launch Ready');
      tray.setContextMenu(
        Menu.buildFromTemplate([
          {
            label: 'Show Termi Window',
            click: () => {
              const primary = this.getPrimaryWindow();
              if (primary && !primary.isDestroyed()) {
                if (primary.isMinimized()) primary.restore();
                primary.show();
                primary.focus();
              } else {
                this.createWindow();
              }
            },
          },
          {
            label: 'New Window',
            click: () => {
              this.createWindow({ skipInitialRestore: true });
            },
          },
          {
            label: 'Toggle Quake Mode',
            click: () => {
              this.toggleQuakeWindow();
            },
          },
          { type: 'separator' },
          {
            label: 'Quit Termi Completely',
            click: () => {
              this.quitCompletely();
            },
          },
        ])
      );
      tray.on('click', () => {
        const primary = this.getPrimaryWindow();
        if (primary && !primary.isDestroyed()) {
          if (primary.isMinimized()) primary.restore();
          primary.show();
          primary.focus();
        } else {
          this.createWindow();
        }
      });
      this.tray = tray;
    } catch {
      // Non-fatal in headless environments without tray support
    }
  }

  public shouldKeepSessionsInBackgroundOnQuit(): boolean {
    if (this.keepBackgroundOnQuit !== null) return this.keepBackgroundOnQuit;
    return Boolean(this.deps.settingsStore.getSettings().terminal.keepSessionsAliveOnQuit);
  }

  public resolveQuitPolicy(choice: {
    action: 'quit-all' | 'keep-background' | 'cancel';
    rememberChoice: boolean;
  }): { ok: boolean } {
    if (choice.action === 'cancel') {
      return { ok: true };
    }
    const keepBg = choice.action === 'keep-background';
    if (choice.rememberChoice) {
      const updated = this.deps.settingsStore.updateSettings({
        terminal: {
          keepSessionsPrompted: true,
          keepSessionsAliveOnQuit: keepBg,
        },
      });
      this.applySettingsToAllWindows(updated);
    }
    this.quitCompletely(keepBg);
    return { ok: true };
  }

  public quitCompletely(keepSessionsInBackground = false): void {
    this.isQuitting = true;
    this.keepBackgroundOnQuit = keepSessionsInBackground;
    if (this.deps.onRequestQuit) {
      this.deps.onRequestQuit(keepSessionsInBackground);
      return;
    }
    this.disposeAll();
    void this.deps.ptyService.shutdownHost(keepSessionsInBackground ? 'detach-idle' : 'kill-all');
    for (const entry of Array.from(this.windows.values())) {
      if (!entry.win.isDestroyed()) {
        entry.win.destroy();
      }
    }
    app.quit();
  }

  public applySettingsToAllWindows(settings: UserSettings, excludeWc?: WebContents): void {
    const theme = resolveActiveTheme(this.deps.settingsStore.listThemes(), settings);
    for (const entry of this.windows.values()) {
      if (!entry.win.isDestroyed()) {
        applyWindowThemeChrome(entry.win, theme, {
          backdropMaterial: settings.backdropMaterial,
          performanceMode: settings.performanceMode,
          isQuake: entry.isQuake,
        });
        if (!excludeWc || entry.win.webContents !== excludeWc) {
          entry.win.webContents.send(IPC_CHANNELS.EVT_SETTINGS_SYNC, { settings });
        }
      }
    }
    this.syncQuakeGlobalShortcut(settings);
    this.syncSystemTray(settings);
  }

  public disposeAll(): void {
    this.isQuitting = true;
    this.cancelQuakeSlide();
    for (const cleanup of this.powerCleanupFns.splice(0)) {
      try {
        cleanup();
      } catch {
        // Ignore
      }
    }
    this.powerListenersBound = false;
    if (this.tray) {
      try {
        this.tray.destroy();
      } catch {
        // Ignore
      }
      this.tray = null;
    }
    if (this.registeredQuakeHotkey) {
      try {
        globalShortcut.unregister(this.registeredQuakeHotkey);
      } catch {
        // Ignore
      }
      this.registeredQuakeHotkey = null;
    }
  }
}
