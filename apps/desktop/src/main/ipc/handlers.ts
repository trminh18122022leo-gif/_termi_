import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, ipcMain, nativeTheme, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import {
  evaluateUpdateIntegrityPolicy,
  IPC_CHANNELS,
  IntelliSenseQueryRequestSchema,
  OpenExternalUrlSchema,
  PartialUserSettingsSchema,
  PersistedWorkspaceLayoutSchema,
  PtyAckRequestSchema,
  PtyCreateRequestSchema,
  PtyKillRequestSchema,
  PtyResizeRequestSchema,
  PtyWriteRequestSchema,
  ThemeIdRequestSchema,
  ThemeImportRequestSchema,
  validateSafeExternalUrl,
  type PersistedWorkspaceLayout,
  type ShellInputContext,
  type ShellProfile,
  type UpdateDistributionChannel,
} from '@termi/shared';
import type { DefaultIntelliSenseBundle } from '@termi/intellisense';
import type { PlatformAdapter } from '@termi/platform';
import type { PtyService } from '../pty/pty-service.js';
import type { SettingsStore } from '../storage/settings-store.js';
import type { CredentialVaultService } from '../security/credentials.js';
import { applyWindowThemeChrome, resolveActiveTheme } from '../window.js';

declare const __TERMI_SIGNED_BUILD__: boolean | undefined;
declare const __TERMI_RELEASE_CHANNEL__: UpdateDistributionChannel | undefined;

export interface StartupTimings {
  processStartMs: number;
  appReadyMs: number;
  windowCreatedMs: number;
  windowReadyToShowMs: number;
}

export function registerIpcHandlers(deps: {
  getMainWindow: () => BrowserWindow | null;
  platform: PlatformAdapter;
  ptyService: PtyService;
  intellisense: DefaultIntelliSenseBundle;
  settingsStore: SettingsStore;
  credentialVault: CredentialVaultService;
  getDiscoveredShells: () => Promise<ShellProfile[]>;
  startupTimings: StartupTimings;
  devServerUrl?: string;
  rendererHtmlPath?: string;
}): void {
  const expectedFileOriginPrefix = deps.rendererHtmlPath
    ? pathToFileURL(path.dirname(deps.rendererHtmlPath)).href
    : 'file://';

  const validateSender = (event: IpcMainInvokeEvent): void => {
    const win = deps.getMainWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) {
      throw new Error('Unauthorized IPC sender: unknown webContents');
    }
    const frameUrl = event.senderFrame?.url ?? '';
    if (deps.devServerUrl) {
      if (!frameUrl.startsWith(deps.devServerUrl)) {
        throw new Error(`Unauthorized IPC origin: ${frameUrl}`);
      }
    } else if (!frameUrl.startsWith(expectedFileOriginPrefix)) {
      throw new Error(`Unauthorized IPC origin: ${frameUrl}`);
    }
  };

  const handle = <T>(
    channel: string,
    fn: (event: IpcMainInvokeEvent, rawArg: unknown) => Promise<T> | T
  ) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, rawArg) => {
      validateSender(event);
      return fn(event, rawArg);
    });
  };

  handle(IPC_CHANNELS.APP_GET_INFO, () => ({
    name: 'Termi',
    tagline: 'Your command universe',
    version: app.getVersion(),
    platform: deps.platform.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    chromeVersion: process.versions.chrome,
    systemAppearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    windowBehavior: deps.platform.getWindowBehavior(),
    keyboardConventions: deps.platform.getKeyboardConventions(),
    defaultCwd: deps.platform.getDefaultCwd(),
  }));

  handle(IPC_CHANNELS.APP_OPEN_EXTERNAL, async (_event, rawArg) => {
    const { url } = OpenExternalUrlSchema.parse(rawArg);
    const check = validateSafeExternalUrl(url);
    if (!check.ok) {
      return { ok: false, reason: check.reason };
    }
    await shell.openExternal(check.url);
    return { ok: true };
  });

  handle(IPC_CHANNELS.WINDOW_MINIMIZE, () => {
    deps.getMainWindow()?.minimize();
    return { ok: true };
  });

  handle(IPC_CHANNELS.WINDOW_MAXIMIZE_TOGGLE, () => {
    const win = deps.getMainWindow();
    if (!win) return { isMaximized: false };
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
    return { isMaximized: win.isMaximized() };
  });

  handle(IPC_CHANNELS.WINDOW_CLOSE, () => {
    deps.getMainWindow()?.close();
    return { ok: true };
  });

  handle(IPC_CHANNELS.WINDOW_IS_MAXIMIZED, () => ({
    isMaximized: deps.getMainWindow()?.isMaximized() ?? false,
  }));

  handle(IPC_CHANNELS.SHELLS_DISCOVER, async () => {
    const profiles = await deps.getDiscoveredShells();
    return { profiles };
  });

  handle(IPC_CHANNELS.PTY_CREATE, async (_event, rawArg) => {
    const req = PtyCreateRequestSchema.parse(rawArg ?? {});
    const profiles = await deps.getDiscoveredShells();
    if (profiles.length === 0) {
      throw new Error('No supported shells discovered on this machine.');
    }

    const settings = deps.settingsStore.getSettings();
    const chosenId = req.profileId ?? settings.terminal.defaultProfileId;
    const profile =
      (chosenId ? profiles.find((p) => p.id === chosenId) : undefined) ??
      profiles.find((p) => p.isDefault) ??
      profiles[0];

    const session = deps.ptyService.createSession({
      profile,
      cwd: req.cwd || settings.terminal.defaultCwd || undefined,
      cols: req.cols,
      rows: req.rows,
      shellIntegration: req.shellIntegration ?? settings.terminal.shellIntegrationEnabled,
    });
    return { session };
  });

  handle(IPC_CHANNELS.PTY_WRITE, (_event, rawArg) => {
    const { sessionId, data } = PtyWriteRequestSchema.parse(rawArg);
    return { ok: deps.ptyService.write(sessionId, data) };
  });

  handle(IPC_CHANNELS.PTY_RESIZE, (_event, rawArg) => {
    const { sessionId, cols, rows } = PtyResizeRequestSchema.parse(rawArg);
    return { ok: deps.ptyService.resize(sessionId, cols, rows) };
  });

  handle(IPC_CHANNELS.PTY_KILL, (_event, rawArg) => {
    const { sessionId } = PtyKillRequestSchema.parse(rawArg);
    return { ok: deps.ptyService.killSession(sessionId) };
  });

  handle(IPC_CHANNELS.PTY_ACK, (_event, rawArg) => {
    const { sessionId, bytes } = PtyAckRequestSchema.parse(rawArg);
    deps.ptyService.acknowledgeData(sessionId, bytes);
    return { ok: true };
  });

  handle(IPC_CHANNELS.PTY_LIST, () => ({
    sessions: deps.ptyService.listSessions(),
  }));

  handle(IPC_CHANNELS.SETTINGS_GET, () => ({
    settings: deps.settingsStore.getSettings(),
  }));

  handle(IPC_CHANNELS.SETTINGS_UPDATE, (_event, rawArg) => {
    const patch = PartialUserSettingsSchema.parse(rawArg);
    const settings = deps.settingsStore.updateSettings(patch);
    const win = deps.getMainWindow();
    if (win) {
      const theme = resolveActiveTheme(deps.settingsStore.listThemes(), settings);
      applyWindowThemeChrome(win, theme);
    }
    return { settings };
  });

  handle(IPC_CHANNELS.SETTINGS_RESET, () => {
    const settings = deps.settingsStore.resetSettings();
    const win = deps.getMainWindow();
    if (win) {
      const theme = resolveActiveTheme(deps.settingsStore.listThemes(), settings);
      applyWindowThemeChrome(win, theme);
    }
    return { settings };
  });

  handle(IPC_CHANNELS.THEMES_LIST, () => ({
    themes: deps.settingsStore.listThemes(),
  }));

  handle(IPC_CHANNELS.THEMES_IMPORT, (_event, rawArg) => {
    const { rawJson } = ThemeImportRequestSchema.parse(rawArg);
    return deps.settingsStore.importTheme(rawJson);
  });

  handle(IPC_CHANNELS.THEMES_EXPORT, (_event, rawArg) => {
    const { themeId } = ThemeIdRequestSchema.parse(rawArg);
    const json = deps.settingsStore.exportTheme(themeId);
    return { ok: Boolean(json), json };
  });

  handle(IPC_CHANNELS.THEMES_DELETE, (_event, rawArg) => {
    const { themeId } = ThemeIdRequestSchema.parse(rawArg);
    return { ok: deps.settingsStore.deleteCustomTheme(themeId) };
  });

  handle(IPC_CHANNELS.WORKSPACE_GET_LAYOUT, () => ({
    layout: deps.settingsStore.getWorkspaceLayout(),
  }));

  handle(IPC_CHANNELS.WORKSPACE_SAVE_LAYOUT, (_event, rawArg) => {
    const layout = PersistedWorkspaceLayoutSchema.parse(rawArg) as PersistedWorkspaceLayout;
    deps.settingsStore.saveWorkspaceLayout(layout);
    return { ok: true };
  });

  handle(IPC_CHANNELS.SECURITY_GET_STATUS, () => {
    const isSignedBuild =
      typeof __TERMI_SIGNED_BUILD__ !== 'undefined' ? Boolean(__TERMI_SIGNED_BUILD__) : false;
    const releaseChannel =
      typeof __TERMI_RELEASE_CHANNEL__ !== 'undefined' ? __TERMI_RELEASE_CHANNEL__ : undefined;

    return {
      credentialProtection: deps.credentialVault.getStatus(),
      defaultTerminalPolicy: deps.platform.getDefaultTerminalPolicy(),
      updateIntegrity: evaluateUpdateIntegrityPolicy({
        isPackaged: app.isPackaged,
        isSignedBuild,
        isWindowsStore: Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore),
        releaseChannel,
      }),
      sandboxEnabled: true,
      contextIsolationEnabled: true,
      nodeIntegrationDisabled: true,
      telemetryEnabled: false,
    };
  });

  handle(IPC_CHANNELS.DIAGNOSTICS_GET_METRICS, () => {
    const appMetrics = app.getAppMetrics();
    let totalWorkingSetKb = 0;
    let totalPrivateKb = 0;
    let totalCpuPercent = 0;

    const processes = appMetrics.map((m) => {
      const ws = m.memory?.workingSetSize ?? 0;
      const priv = m.memory?.privateBytes ?? 0;
      const cpu = m.cpu?.percentCPUUsage ?? 0;
      totalWorkingSetKb += ws;
      totalPrivateKb += priv;
      totalCpuPercent += cpu;
      return {
        pid: m.pid,
        type: m.type,
        workingSetMb: Number((ws / 1024).toFixed(1)),
        cpuPercent: Number(cpu.toFixed(2)),
      };
    });

    return {
      uptimeMs: Math.round(process.uptime() * 1000),
      startupTimings: deps.startupTimings,
      totalWorkingSetMb: Number((totalWorkingSetKb / 1024).toFixed(1)),
      totalPrivateMb: Number((totalPrivateKb / 1024).toFixed(1)),
      totalCpuPercent: Number(totalCpuPercent.toFixed(2)),
      processes,
      pty: deps.ptyService.getDiagnostics(),
    };
  });

  handle(IPC_CHANNELS.INTELLISENSE_QUERY, async (_event, rawArg) => {
    const req = IntelliSenseQueryRequestSchema.parse(rawArg);
    const settings = deps.settingsStore.getSettings().intellisense;
    const sessionState = deps.ptyService.getSessionIntelliSenseState(req.sessionId);

    if (!sessionState) {
      return {
        requestId: req.requestId,
        sequenceId: req.sequenceId,
        items: [],
        ghostText: null,
        isIncomplete: false,
        cacheHit: false,
        elapsedMs: 0,
        suppressedReason: 'integration-unavailable' as const,
      };
    }

    const context: ShellInputContext = {
      sessionId: req.sessionId,
      shellKind: sessionState.info.shellKind,
      cwd: sessionState.info.cwd,
      promptState: sessionState.info.promptState,
      commandLine: req.commandLine,
      cursorIndex: req.cursorIndex,
      isAlternateScreen: sessionState.info.isAlternateScreen,
      isSecretInput: sessionState.info.isSecretInput,
      capability: sessionState.capability,
      sequenceId: req.sequenceId,
      timestamp: Date.now(),
    };

    return deps.intellisense.engine.query({
      requestId: req.requestId,
      context,
      mode: settings.mode,
      includeContextual: settings.contextualSuggestions,
      includeHistory: settings.historySuggestions,
      triggerKind: req.triggerKind,
      triggerCharacter: req.triggerCharacter,
      maxResults: settings.maxSuggestions,
    });
  });

  handle(IPC_CHANNELS.INTELLISENSE_CLEAR_HISTORY, () => {
    deps.intellisense.historyProvider.clearHistory();
    deps.intellisense.engine.invalidateCache();
    return { ok: true, entryCount: 0 };
  });

  handle(IPC_CHANNELS.INTELLISENSE_GET_METRICS, () => ({
    ...deps.intellisense.engine.getMetrics(),
    historyEntryCount: deps.intellisense.historyProvider.getEntryCount(),
    providerCount: deps.intellisense.engine.getProviders().length,
  }));
}
