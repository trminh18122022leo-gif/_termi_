import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, clipboard, dialog, ipcMain, nativeTheme, Notification, shell, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import {
  AmbientMediaReadSchema,
  AppNotifyRequestSchema,
  BackgroundImageReadSchema,
  buildAgentNotificationPayload,
  DynamicSpecIndexRequestSchema,
  evaluateUpdateIntegrityPolicy,
  ExportBufferSchema,
  IPC_CHANNELS,
  IntelliSenseQueryHistorySchema,
  IntelliSenseQueryRequestSchema,
  LaunchElevatedRequestSchema,
  McpGatewayDeleteAgentSchema,
  McpGatewayResolveApprovalSchema,
  McpGatewayRotateTokenSchema,
  McpGatewaySetEnabledSchema,
  McpGatewayUpsertAgentSchema,
  OpenExternalUrlSchema,
  OpenLocalPathSchema,
  PartialUserSettingsSchema,
  PersistedWorkspaceLayoutSchema,
  ProjectWorkspacePresetSchema,
  PtyAckRequestSchema,
  PtyCreateRequestSchema,
  PtyKillRequestSchema,
  PtyReattachRequestSchema,
  PtyResizeRequestSchema,
  PtyWriteRequestSchema,
  QuitPolicyChoiceSchema,
  RawSettingsJsonSaveSchema,
  redactMcpSecrets,
  SignedSpecBundleSyncSchema,
  ThemeIdRequestSchema,
  ThemeImportRequestSchema,
  ThemePackImportSchema,
  validateSafeExternalUrl,
  WindowCreateRequestSchema,
  WindowProgressRequestSchema,
  WindowRenameRequestSchema,
  WindowsShellToggleSchema,
  WindowTransferTabRequestSchema,
  type PersistedWorkspaceLayout,
  type ShellInputContext,
  type ShellProfile,
  type TransferredTabPayload,
  type UpdateDistributionChannel,
} from '@termi/shared';
import type { DefaultIntelliSenseBundle } from '@termi/intellisense';
import {
  isEcosystemServiceInitialized,
  type McpAgentGateway,
  type TermiEcosystemServices,
} from '@termi/ecosystem';
import type { PlatformAdapter } from '@termi/platform';
import type { PtyBackend } from '../pty/pty-backend.js';
import type { SettingsStore } from '../storage/settings-store.js';
import type { CredentialVaultService } from '../security/credentials.js';
import type { UpdateService } from '../updater/update-service.js';
import type { WindowManager } from '../window-manager.js';
import {
  getWindowsShellIntegrationStatus,
  launchElevatedTermiInstance,
  openWindowsDefaultTerminalSettings,
  setCliPathShim,
  setExplorerContextMenu,
} from '../windows-shell/integration.js';
import { handleClipboardReadIpc, handleClipboardWriteIpc } from './clipboard-policy.js';
import { isAuthorizedIpcOrigin } from '../startup-flags.js';

declare const __TERMI_SIGNED_BUILD__: boolean | undefined;
declare const __TERMI_RELEASE_CHANNEL__: UpdateDistributionChannel | undefined;
declare const __TERMI_UPDATE_OWNER__: string | undefined;
declare const __TERMI_UPDATE_REPO__: string | undefined;

export interface StartupTimings {
  processStartMs: number;
  appReadyMs: number;
  windowCreatedMs: number;
  windowReadyToShowMs: number;
}

const ALLOWED_BG_IMAGE_EXTS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const ALLOWED_AMBIENT_VIDEO_EXTS: Record<string, string> = {
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
};

const MAX_BG_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_AMBIENT_VIDEO_BYTES = 12 * 1024 * 1024;

export function registerIpcHandlers(deps: {
  windowManager: WindowManager;
  platform: PlatformAdapter;
  ptyService: PtyBackend;
  intellisense: DefaultIntelliSenseBundle;
  ecosystem: TermiEcosystemServices;
  mcpGateway?: McpAgentGateway;
  getMcpGateway?: () => McpAgentGateway;
  settingsStore: SettingsStore;
  credentialVault: CredentialVaultService;
  updateService: UpdateService;
  getDiscoveredShells: () => Promise<ShellProfile[]>;
  startupTimings: StartupTimings;
  isElevated: boolean;
  isPackaged?: boolean;
  devServerUrl?: string;
  rendererHtmlPath?: string;
}): void {
  const expectedFileOriginPrefix = deps.rendererHtmlPath
    ? pathToFileURL(path.dirname(deps.rendererHtmlPath)).href
    : 'file://';

  const validateSender = (event: IpcMainInvokeEvent): void => {
    if (!deps.windowManager.isManagedWebContents(event.sender)) {
      throw new Error('Unauthorized IPC sender: unknown webContents');
    }
    const frameUrl = event.senderFrame?.url ?? '';
    if (
      !isAuthorizedIpcOrigin({
        isPackaged: deps.isPackaged ?? app.isPackaged,
        devServerUrl: deps.devServerUrl,
        expectedFileOriginPrefix,
        frameUrl,
      })
    ) {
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
    isElevated: deps.isElevated,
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

  handle(IPC_CHANNELS.APP_CLIPBOARD_READ, (event, rawArg) =>
    handleClipboardReadIpc(rawArg, {
      readPolicy: deps.settingsStore.getSettings().terminal.osc52ReadPolicy ?? 'deny',
      isWindowFocused: () => {
        const entry = deps.windowManager.getEntryByWebContents(event.sender);
        return Boolean(entry && !entry.win.isDestroyed() && entry.win.isFocused());
      },
      readText: () => clipboard.readText(),
    })
  );

  handle(IPC_CHANNELS.APP_CLIPBOARD_WRITE, (event, rawArg) =>
    handleClipboardWriteIpc(rawArg, {
      writePolicy: deps.settingsStore.getSettings().terminal.osc52WritePolicy ?? 'focused-only',
      isWindowFocused: () => {
        const entry = deps.windowManager.getEntryByWebContents(event.sender);
        return Boolean(entry && !entry.win.isDestroyed() && entry.win.isFocused());
      },
      writeText: (text) => clipboard.writeText(text),
    })
  );

  handle(IPC_CHANNELS.APP_OPEN_LOCAL_PATH, async (_event, rawArg) => {
    const req = OpenLocalPathSchema.parse(rawArg);
    // Strip optional `:line:col` suffix when opening file links from terminal output
    const cleaned = req.targetPath.replace(/:\d+(?::\d+)?$/, '').trim();
    const baseDir = req.cwd || deps.platform.getDefaultCwd();
    const resolved = path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(baseDir, cleaned);

    if (!fs.existsSync(resolved)) {
      return { ok: false, reason: 'Path does not exist on disk.' };
    }
    const stat = fs.statSync(resolved);
    if (req.revealInFolder || stat.isDirectory()) {
      if (stat.isDirectory()) {
        const errMsg = await shell.openPath(resolved);
        return errMsg ? { ok: false, reason: errMsg } : { ok: true, resolved };
      }
      shell.showItemInFolder(resolved);
      return { ok: true, resolved };
    }
    // Block executing arbitrary scripts/binaries directly via terminal link click; reveal in Explorer instead
    const ext = path.extname(resolved).toLowerCase();
    const executableExts = new Set(['.exe', '.bat', '.cmd', '.ps1', '.vbs', '.msi', '.com', '.scr', '.sh']);
    if (executableExts.has(ext)) {
      shell.showItemInFolder(resolved);
      return { ok: true, resolved, revealedOnly: true };
    }
    const errMsg = await shell.openPath(resolved);
    return errMsg ? { ok: false, reason: errMsg } : { ok: true, resolved };
  });

  handle(IPC_CHANNELS.APP_EXPORT_BUFFER, async (event, rawArg) => {
    const req = ExportBufferSchema.parse(rawArg);
    const entry = deps.windowManager.getEntryByWebContents(event.sender);
    const result = await dialog.showSaveDialog(entry?.win ?? undefined as never, {
      title: 'Export Terminal Buffer',
      defaultPath: path.join(app.getPath('documents'), req.defaultFileName),
      filters: [
        { name: 'Log Files', extensions: ['log', 'txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    fs.writeFileSync(result.filePath, req.content, 'utf8');
    return { ok: true, filePath: result.filePath };
  });

  handle(IPC_CHANNELS.APP_LAUNCH_ELEVATED, async (_event, rawArg) => {
    const req = LaunchElevatedRequestSchema.parse(rawArg ?? {});
    return launchElevatedTermiInstance(req);
  });

  handle(IPC_CHANNELS.APP_PICK_BACKGROUND_IMAGE, async (event) => {
    const entry = deps.windowManager.getEntryByWebContents(event.sender);
    const result = await dialog.showOpenDialog(entry?.win ?? undefined as never, {
      title: 'Select Profile Background Image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    });
    if (result.canceled || !result.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    return { ok: true, filePath: result.filePaths[0] };
  });

  handle(IPC_CHANNELS.APP_GET_BACKGROUND_IMAGE_DATA, (_event, rawArg) => {
    const { imagePath } = BackgroundImageReadSchema.parse(rawArg);
    const resolved = path.resolve(imagePath);
    const ext = path.extname(resolved).toLowerCase();
    const mime = ALLOWED_BG_IMAGE_EXTS[ext];
    if (!mime) {
      return { ok: false, error: 'Unsupported image format. Only PNG, JPG, WEBP, GIF are allowed.' };
    }
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: 'Background image file not found.' };
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > MAX_BG_IMAGE_BYTES) {
      return { ok: false, error: 'Background image exceeds maximum 8 MB limit.' };
    }
    const data = fs.readFileSync(resolved).toString('base64');
    return { ok: true, dataUrl: `data:${mime};base64,${data}` };
  });

  handle(IPC_CHANNELS.APP_GET_POWER_STATE, (event) => {
    return deps.windowManager.getPowerStateForWebContents(event.sender);
  });

  const syncPtyPolicy = () => {
    const s = deps.settingsStore.getSettings().terminal;
    deps.ptyService.setPolicy({
      keepSessionsAliveOnQuit: Boolean(s.keepSessionsAliveOnQuit),
      idleTtlMs: s.backgroundHostIdleTtlMs ?? (s.backgroundHostIdleTtlMinutes ?? 30) * 60_000,
      crashRecoveryTtlMs: s.crashRecoveryTtlMs ?? 300_000,
      osc52ReadPolicy: s.osc52ReadPolicy ?? 'deny',
      osc7501TrustMode: s.osc7501TrustMode ?? 'local-only',
      blockDangerousQueries: s.blockDangerousQueries ?? true,
    });
  };

  handle(IPC_CHANNELS.APP_RESOLVE_QUIT_POLICY, (_event, rawArg) => {
    const choice = QuitPolicyChoiceSchema.parse(rawArg);
    return deps.windowManager.resolveQuitPolicy(choice);
  });

  handle(IPC_CHANNELS.APP_QUIT_COMPLETELY, () => {
    deps.windowManager.quitCompletely(false);
    return { ok: true };
  });

  handle(IPC_CHANNELS.PTY_HOST_GET_STATUS, async () => {
    await deps.ptyService.init();
    return deps.ptyService.getHostStatus();
  });

  handle(IPC_CHANNELS.APP_NOTIFY, (_event, rawArg) => {
    const req = AppNotifyRequestSchema.parse(rawArg);
    const settings = deps.settingsStore.getSettings();
    const privacyMode = settings.terminal.aiAgentNotificationPrivacy !== false;
    const locale = settings.locale === 'vi' ? 'vi' : 'en';

    // Server-side privacy enforcement: never leak terminal output/secrets when privacyMode is enabled
    const finalPayload = req.status
      ? buildAgentNotificationPayload({
          sessionId: req.sessionId ?? 'unknown',
          sessionLabel: req.sessionLabel ?? req.title.replace(/^Termi\s*·\s*/i, ''),
          status: req.status,
          source: req.source ?? 'heuristic',
          detailMessage: privacyMode ? undefined : req.detailMessage ?? req.body,
          locale,
          privacyMode,
        })
      : {
          title: redactMcpSecrets(req.title),
          body: privacyMode
            ? locale === 'vi'
              ? 'Có cập nhật trạng thái phiên terminal.'
              : 'Terminal session status updated.'
            : redactMcpSecrets(req.body),
        };

    if (!settings.terminal.aiAgentNotifications) {
      return { ok: true, shown: false, suppressedReason: 'disabled-by-setting', payload: finalPayload };
    }
    if (process.env.TERMI_USER_DATA_DIR || process.env.TERMI_HEADLESS === '1') {
      return { ok: true, shown: false, suppressedReason: 'headless-test', payload: finalPayload };
    }
    try {
      if (Notification.isSupported()) {
        const n = new Notification({
          title: finalPayload.title,
          body: finalPayload.body,
          silent: false,
        });
        n.show();
        return { ok: true, shown: true, payload: finalPayload };
      }
      return { ok: true, shown: false, suppressedReason: 'unsupported', payload: finalPayload };
    } catch {
      return { ok: false, shown: false, suppressedReason: 'error', payload: finalPayload };
    }
  });

  handle(IPC_CHANNELS.APP_PICK_AMBIENT_MEDIA, async (event) => {
    const entry = deps.windowManager.getEntryByWebContents(event.sender);
    const result = await dialog.showOpenDialog(entry?.win ?? undefined as never, {
      title: 'Select Ambient Backdrop (Image or Muted Video)',
      properties: ['openFile'],
      filters: [
        { name: 'Images & Videos', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'webm', 'mp4'] },
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
        { name: 'Videos (MP4/WebM)', extensions: ['webm', 'mp4'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    const picked = result.filePaths[0];
    const ext = path.extname(picked).toLowerCase();
    const kind = ext in ALLOWED_AMBIENT_VIDEO_EXTS ? 'video' : ext in ALLOWED_BG_IMAGE_EXTS ? 'image' : null;
    if (!kind) {
      return { ok: false, error: 'Unsupported media format.' };
    }
    return { ok: true, filePath: picked, kind };
  });

  handle(IPC_CHANNELS.APP_GET_AMBIENT_MEDIA_DATA, (_event, rawArg) => {
    const { mediaPath } = AmbientMediaReadSchema.parse(rawArg);
    const resolved = path.resolve(mediaPath);
    const ext = path.extname(resolved).toLowerCase();
    const videoMime = ALLOWED_AMBIENT_VIDEO_EXTS[ext];
    const imageMime = ALLOWED_BG_IMAGE_EXTS[ext];
    const kind: 'video' | 'image' | null = videoMime ? 'video' : imageMime ? 'image' : null;
    const mime = videoMime || imageMime;
    if (!kind || !mime) {
      return { ok: false, error: 'Unsupported media format. Only PNG/JPG/WEBP/GIF/WEBM/MP4 allowed.' };
    }
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: 'Media file not found on disk.' };
    }
    const stat = fs.statSync(resolved);
    const limit = kind === 'video' ? MAX_AMBIENT_VIDEO_BYTES : MAX_BG_IMAGE_BYTES;
    if (!stat.isFile() || stat.size > limit) {
      return {
        ok: false,
        error: `Media file exceeds ${Math.round(limit / (1024 * 1024))} MB safety limit.`,
      };
    }
    const base64 = fs.readFileSync(resolved).toString('base64');
    return { ok: true, kind, mime, base64 };
  });

  // --- Window Management (Multi-Window, Quake, Taskbar Progress, Tab Transfer) ---
  handle(IPC_CHANNELS.WINDOW_MINIMIZE, (event) => {
    deps.windowManager.getEntryByWebContents(event.sender)?.win.minimize();
    return { ok: true };
  });

  handle(IPC_CHANNELS.WINDOW_MAXIMIZE_TOGGLE, (event) => {
    const win = deps.windowManager.getEntryByWebContents(event.sender)?.win;
    if (!win) return { isMaximized: false };
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
    return { isMaximized: win.isMaximized() };
  });

  handle(IPC_CHANNELS.WINDOW_CLOSE, (event) => {
    const win = deps.windowManager.getEntryByWebContents(event.sender)?.win;
    if (win && !win.isDestroyed()) {
      setTimeout(() => {
        if (!win.isDestroyed()) win.close();
      }, 30);
    }
    return { ok: true };
  });

  handle(IPC_CHANNELS.WINDOW_IS_MAXIMIZED, (event) => ({
    isMaximized: deps.windowManager.getEntryByWebContents(event.sender)?.win.isMaximized() ?? false,
  }));

  handle(IPC_CHANNELS.WINDOW_GET_CONTEXT, (event) => {
    return deps.windowManager.getWindowContextForRenderer(event.sender);
  });

  handle(IPC_CHANNELS.WINDOW_CREATE, (_event, rawArg) => {
    const req = WindowCreateRequestSchema.parse(rawArg ?? {});
    const actions =
      req.profileId || req.cwd
        ? [{ type: 'new-tab' as const, profile: req.profileId, cwd: req.cwd }]
        : [];
    const created = deps.windowManager.createWindow({
      name: req.name,
      isQuake: req.isQuake,
      initialCliActions: actions,
      skipInitialRestore: true,
    });
    return { ok: true, windowId: created.id, name: created.name };
  });

  handle(IPC_CHANNELS.WINDOW_LIST, () => ({
    windows: deps.windowManager.listWindowSummaries(),
  }));

  handle(IPC_CHANNELS.WINDOW_RENAME, (event, rawArg) => {
    const { name } = WindowRenameRequestSchema.parse(rawArg);
    return deps.windowManager.renameWindow(event.sender, name);
  });

  handle(IPC_CHANNELS.WINDOW_SET_PROGRESS, (event, rawArg) => {
    const progress = WindowProgressRequestSchema.parse(rawArg);
    const entry = deps.windowManager.getEntryByWebContents(event.sender);
    if (entry) {
      deps.windowManager.applyWindowProgress(entry.win, progress);
    }
    return { ok: true };
  });

  handle(IPC_CHANNELS.WINDOW_TRANSFER_TAB, (event, rawArg) => {
    const req = WindowTransferTabRequestSchema.parse(rawArg);
    return deps.windowManager.transferTab(event.sender, req.targetWindowId, {
      tab: req.tab as TransferredTabPayload['tab'],
      sessions: req.sessions as TransferredTabPayload['sessions'],
      bufferSnapshots: req.bufferSnapshots,
    });
  });

  handle(IPC_CHANNELS.WINDOW_TOGGLE_QUAKE, () => {
    return deps.windowManager.toggleQuakeWindow();
  });

  // --- Windows OS Shell Integration (Strictly HKCU, Opt-In, Reversible) ---
  handle(IPC_CHANNELS.WIN_SHELL_GET_STATUS, () => getWindowsShellIntegrationStatus());

  handle(IPC_CHANNELS.WIN_SHELL_SET_CONTEXT_MENU, (_event, rawArg) => {
    const { enabled } = WindowsShellToggleSchema.parse(rawArg);
    const res = setExplorerContextMenu(enabled);
    if (res.ok) {
      const updated = deps.settingsStore.updateSettings({
        windowsShell: { explorerContextMenu: enabled },
      });
      deps.windowManager.applySettingsToAllWindows(updated);
    }
    return { ...res, status: getWindowsShellIntegrationStatus() };
  });

  handle(IPC_CHANNELS.WIN_SHELL_SET_CLI_SHIM, (_event, rawArg) => {
    const { enabled } = WindowsShellToggleSchema.parse(rawArg);
    const res = setCliPathShim(enabled);
    if (res.ok) {
      const updated = deps.settingsStore.updateSettings({
        windowsShell: { cliPathShim: enabled },
      });
      deps.windowManager.applySettingsToAllWindows(updated);
    }
    return { ...res, status: getWindowsShellIntegrationStatus() };
  });

  handle(IPC_CHANNELS.WIN_SHELL_OPEN_DEFAULT_TERMINAL_SETTINGS, async () => {
    return openWindowsDefaultTerminalSettings();
  });

  // --- Shells & PTYs ---
  handle(IPC_CHANNELS.SHELLS_DISCOVER, async () => {
    const profiles = await deps.getDiscoveredShells();
    const overrides = deps.settingsStore.getSettings().profileOverrides;
    const merged = profiles.map((p) => {
      const ov = overrides[p.id];
      if (!ov) return p;
      return {
        ...p,
        name: ov.name ?? p.name,
        icon: ov.icon ?? p.icon,
        executable: ov.executable ?? p.executable,
        args: ov.args ?? p.args,
        cwd: ov.cwd || p.cwd,
        env: ov.env ? { ...(p.env ?? {}), ...ov.env } : p.env,
        elevate: ov.elevate ?? p.elevate,
        tabColor: ov.tabColor !== undefined ? ov.tabColor : p.tabColor,
      };
    });
    return { profiles: merged };
  });

  handle(IPC_CHANNELS.PTY_CREATE, async (event, rawArg) => {
    const req = PtyCreateRequestSchema.parse(rawArg ?? {});
    const profiles = await deps.getDiscoveredShells();
    if (profiles.length === 0) {
      throw new Error('No supported shells discovered on this machine.');
    }

    const settings = deps.settingsStore.getSettings();
    const chosenId = req.profileId ?? settings.terminal.defaultProfileId;
    const baseProfile =
      (chosenId
        ? profiles.find(
            (p) =>
              p.id === chosenId ||
              p.name.toLowerCase() === chosenId.toLowerCase() ||
              p.shellKind.toLowerCase() === chosenId.toLowerCase()
          )
        : undefined) ??
      profiles.find((p) => p.isDefault) ??
      profiles[0];

    const ov = settings.profileOverrides[baseProfile.id];
    const effectiveProfile: ShellProfile = ov
      ? {
          ...baseProfile,
          name: ov.name ?? baseProfile.name,
          executable: ov.executable ?? baseProfile.executable,
          args: ov.args ?? baseProfile.args,
          cwd: ov.cwd || baseProfile.cwd,
          env: ov.env ? { ...(baseProfile.env ?? {}), ...ov.env } : baseProfile.env,
          elevate: ov.elevate ?? baseProfile.elevate,
          tabColor: ov.tabColor !== undefined ? ov.tabColor : baseProfile.tabColor,
        }
      : baseProfile;

    // Optional ephemeral session PATH scripts (default OFF)
    let ephemeralPathDir: string | null = null;
    const tempScriptKey = `pre-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const isPosixLaunch =
      effectiveProfile.shellKind === 'wsl' ||
      req.command?.[0] === 'wsl.exe' ||
      req.command?.[0] === 'wsl';
    if (deps.ecosystem.sessionPathScripts.isEnabled()) {
      ephemeralPathDir = deps.ecosystem.sessionPathScripts.prepareSessionDir(
        tempScriptKey,
        isPosixLaunch ? 'posix' : 'windows'
      );
    }
    const finalProfile: ShellProfile =
      ephemeralPathDir && !isPosixLaunch
        ? {
            ...effectiveProfile,
            env: deps.ecosystem.sessionPathScripts.buildEnvWithPath(
              effectiveProfile.env ?? {},
              ephemeralPathDir
            ),
          }
        : effectiveProfile;

    const session = await deps.ptyService.createSession({
      profile: finalProfile,
      cwd: req.cwd || effectiveProfile.cwd || settings.terminal.defaultCwd || undefined,
      cols: req.cols,
      rows: req.rows,
      shellIntegration: req.shellIntegration ?? settings.terminal.shellIntegrationEnabled,
      deepPsReadLineSync: settings.terminal.deepPsReadLineSync,
      command: req.command,
      sshContext: req.sshContext,
    });
    if (ephemeralPathDir) {
      // Re-key active dir under real sessionId so exit/kill/shutdown clean it up
      deps.ecosystem.sessionPathScripts.cleanupSession(session.sessionId);
      // Prepare under real sessionId if needed, and keep temp key bound until exit
      const prevMap = deps.ecosystem.sessionPathScripts as unknown as {
        activeSessionDirs?: Map<string, string>;
      };
      if (prevMap.activeSessionDirs && prevMap.activeSessionDirs.has(tempScriptKey)) {
        const dir = prevMap.activeSessionDirs.get(tempScriptKey)!;
        prevMap.activeSessionDirs.delete(tempScriptKey);
        prevMap.activeSessionDirs.set(session.sessionId, dir);
      }
    }

    const ownerEntry = deps.windowManager.getEntryByWebContents(event.sender);
    if (ownerEntry) {
      deps.windowManager.assignSessionOwner(session.sessionId, ownerEntry.id);
    }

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

  handle(IPC_CHANNELS.PTY_KILL, async (_event, rawArg) => {
    const { sessionId } = PtyKillRequestSchema.parse(rawArg);
    deps.intellisense.engine.cancelSession(sessionId);
    if (isEcosystemServiceInitialized(deps.ecosystem, 'sessionPathScripts')) {
      deps.ecosystem.sessionPathScripts.cleanupSession(sessionId);
    }
    deps.windowManager.removeSessionOwner(sessionId);
    return { ok: await deps.ptyService.killSession(sessionId) };
  });

  handle(IPC_CHANNELS.PTY_ACK, (_event, rawArg) => {
    const { sessionId, bytes } = PtyAckRequestSchema.parse(rawArg);
    deps.ptyService.acknowledgeData(sessionId, bytes);
    return { ok: true };
  });

  handle(IPC_CHANNELS.PTY_LIST, async () => ({
    sessions: await deps.ptyService.listSessions(),
  }));

  handle(IPC_CHANNELS.PTY_REATTACH, async (event, rawArg) => {
    const { sessionId, fromSeq, maxLines } = PtyReattachRequestSchema.parse(rawArg);
    const snap = await deps.ptyService.getReattachSnapshot(sessionId, { fromSeq, maxLines });
    if (!snap) return { ok: false };
    const entry = deps.windowManager.getEntryByWebContents(event.sender);
    if (entry) {
      deps.windowManager.assignSessionOwner(sessionId, entry.id);
    }
    return {
      ok: true,
      session: snap.session,
      replayBase64: snap.replayBase64,
      ...(snap.currentSeq !== undefined ? { currentSeq: snap.currentSeq } : {}),
      ...(snap.inAltScreen !== undefined ? { inAltScreen: snap.inAltScreen } : {}),
    };
  });

  // --- Settings & Raw JSON Editor ---
  handle(IPC_CHANNELS.SETTINGS_GET, () => ({
    settings: deps.settingsStore.getSettings(),
    recovery: deps.settingsStore.getRecoveryNotice(),
  }));

  handle(IPC_CHANNELS.SETTINGS_UPDATE, (event, rawArg) => {
    const patch = PartialUserSettingsSchema.parse(rawArg);
    const settings = deps.settingsStore.updateSettings(patch);
    syncPtyPolicy();
    deps.windowManager.applySettingsToAllWindows(settings, event.sender);
    return { settings };
  });

  handle(IPC_CHANNELS.SETTINGS_RESET, (event) => {
    const settings = deps.settingsStore.resetSettings();
    syncPtyPolicy();
    deps.windowManager.applySettingsToAllWindows(settings, event.sender);
    return { settings };
  });

  handle(IPC_CHANNELS.SETTINGS_GET_RAW_JSON, () => ({
    rawJson: deps.settingsStore.getRawSettingsJson(),
  }));

  handle(IPC_CHANNELS.SETTINGS_SAVE_RAW_JSON, (_event, rawArg) => {
    const { rawJson } = RawSettingsJsonSaveSchema.parse(rawArg);
    const res = deps.settingsStore.saveRawSettingsJson(rawJson);
    if (res.ok && res.settings) {
      syncPtyPolicy();
      deps.windowManager.applySettingsToAllWindows(res.settings);
    }
    return res;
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

  handle(IPC_CHANNELS.THEMES_EXPORT_PACK, (_event, rawArg) => {
    const { themeId } = ThemeIdRequestSchema.parse(rawArg);
    const json = deps.settingsStore.exportThemePack(themeId);
    return { ok: Boolean(json), json };
  });

  handle(IPC_CHANNELS.THEMES_IMPORT_PACK, (_event, rawArg) => {
    const { rawJson } = ThemePackImportSchema.parse(rawArg);
    return deps.settingsStore.importThemePack(rawJson);
  });

  handle(IPC_CHANNELS.WORKSPACE_GET_LAYOUT, () => ({
    layout: deps.settingsStore.getWorkspaceLayout(),
  }));

  handle(IPC_CHANNELS.WORKSPACE_SAVE_LAYOUT, (_event, rawArg) => {
    const layout = PersistedWorkspaceLayoutSchema.parse(rawArg) as PersistedWorkspaceLayout;
    deps.settingsStore.saveWorkspaceLayout(layout);
    return { ok: true };
  });

  handle(IPC_CHANNELS.WORKSPACE_LIST_PRESETS, () => ({
    presets: deps.settingsStore.listWorkspacePresets(),
  }));

  handle(IPC_CHANNELS.WORKSPACE_SAVE_PRESET, (_event, rawArg) => {
    const preset = ProjectWorkspacePresetSchema.parse(rawArg);
    return { ok: true, presets: deps.settingsStore.saveWorkspacePreset(preset) };
  });

  handle(IPC_CHANNELS.WORKSPACE_DELETE_PRESET, (_event, rawArg) => {
    const { id } = z.object({ id: z.string().min(1).max(80) }).parse(rawArg);
    return { ok: true, presets: deps.settingsStore.deleteWorkspacePreset(id) };
  });

  handle(IPC_CHANNELS.SECURITY_GET_STATUS, () => {
    const isSignedBuild =
      typeof __TERMI_SIGNED_BUILD__ !== 'undefined' ? Boolean(__TERMI_SIGNED_BUILD__) : false;
    const releaseChannel =
      typeof __TERMI_RELEASE_CHANNEL__ !== 'undefined' ? __TERMI_RELEASE_CHANNEL__ : undefined;
    const updateOwner =
      typeof __TERMI_UPDATE_OWNER__ !== 'undefined' ? String(__TERMI_UPDATE_OWNER__) : 'trminh18122022leo-gif';
    const updateRepo =
      typeof __TERMI_UPDATE_REPO__ !== 'undefined' ? String(__TERMI_UPDATE_REPO__) : '_termi_';

    return {
      credentialProtection: deps.credentialVault.getStatus(),
      defaultTerminalPolicy: deps.platform.getDefaultTerminalPolicy(),
      updateIntegrity: evaluateUpdateIntegrityPolicy({
        isPackaged: app.isPackaged,
        isSignedBuild,
        isWindowsStore: Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore),
        releaseChannel,
        trustedReleaseHost: `github.com/${updateOwner}/${updateRepo}/releases`,
      }),
      sandboxEnabled: true,
      contextIsolationEnabled: true,
      nodeIntegrationDisabled: true,
      telemetryEnabled: false,
    };
  });

  handle(IPC_CHANNELS.UPDATER_GET_STATE, () => deps.updateService.getState());
  handle(IPC_CHANNELS.UPDATER_CHECK, () => deps.updateService.checkForUpdates());
  handle(IPC_CHANNELS.UPDATER_DOWNLOAD, () => deps.updateService.downloadUpdate());
  handle(IPC_CHANNELS.UPDATER_INSTALL, (_event, rawArg) => {
    const opts = z
      .object({ silent: z.boolean().optional(), waitForExit: z.boolean().optional() })
      .optional()
      .parse(rawArg);
    return deps.updateService.installUpdate(opts);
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
        privateMb: Number((priv / 1024).toFixed(1)),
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
      sftp: isEcosystemServiceInitialized(deps.ecosystem, 'sftp')
        ? deps.ecosystem.sftp.getDiagnostics()
        : { activeHandles: 0, activeProcesses: 0, totalOperations: 0 },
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

  handle(IPC_CHANNELS.INTELLISENSE_QUERY_HISTORY, (_event, rawArg) => {
    const filter = IntelliSenseQueryHistorySchema.parse(rawArg ?? {});
    return { entries: deps.intellisense.historyProvider.queryHistory(filter) };
  });

  handle(IPC_CHANNELS.INTELLISENSE_GET_METRICS, () => ({
    ...deps.intellisense.engine.getMetrics(),
    historyEntryCount: deps.intellisense.historyProvider.getEntryCount(),
    providerCount: deps.intellisense.engine.getProviders().length,
  }));

  handle(IPC_CHANNELS.INTELLISENSE_DYNAMIC_STATUS, () =>
    deps.intellisense.dynamicSpecProvider.getStatus()
  );

  handle(IPC_CHANNELS.INTELLISENSE_INDEX_LOCAL_SPECS, async (_event, rawArg) => {
    const req = DynamicSpecIndexRequestSchema.parse(rawArg ?? {});
    const targets = req.commandName
      ? [req.commandName]
      : ['git', 'node', 'cargo', 'docker', 'winget', 'python', 'gh', 'uv', 'dotnet', 'cmake'];

    const [toolOutcomes, psOutcome] = await Promise.all([
      Promise.all(
        targets.map(async (tool) => {
          const r = await deps.intellisense.dynamicSpecProvider.indexLocalCliHelp(
            tool,
            Boolean(req.force)
          );
          return { tool, ok: r.ok, reason: r.reason };
        })
      ),
      req.includePowerShellCmdlets
        ? deps.intellisense.dynamicSpecProvider.indexLocalPowerShellCmdlets(50)
        : Promise.resolve({ ok: false, indexedCount: 0 }),
    ]);

    const results = req.commandName ? toolOutcomes : toolOutcomes.filter((r) => r.ok);
    const psIndexed = psOutcome.ok ? psOutcome.indexedCount : 0;
    const mergedIntoCommands = deps.ecosystem.commands.mergeDynamicSpecs(
      deps.intellisense.dynamicSpecProvider.getDynamicSpecs()
    );
    deps.intellisense.engine.invalidateCache();
    return {
      ok: true,
      indexedTools: results,
      powershellCmdletsIndexed: psIndexed,
      mergedIntoCommands,
      status: deps.intellisense.dynamicSpecProvider.getStatus(),
    };
  });

  handle(IPC_CHANNELS.INTELLISENSE_SYNC_SPEC_BUNDLE, async (_event, rawArg) => {
    const req = SignedSpecBundleSyncSchema.parse(rawArg);
    const res = await deps.intellisense.dynamicSpecProvider.syncSignedSpecBundle({
      ...req,
      allowLoopbackHttp: false,
    });
    if (res.ok) {
      deps.ecosystem.commands.mergeDynamicSpecs(
        deps.intellisense.dynamicSpecProvider.getDynamicSpecs()
      );
      deps.intellisense.engine.invalidateCache();
    }
    return {
      ...res,
      status: deps.intellisense.dynamicSpecProvider.getStatus(),
    };
  });

  const resolveMcpGateway = (): McpAgentGateway | undefined =>
    deps.mcpGateway ?? deps.getMcpGateway?.();

  // --- Prompt 9: Local RBAC MCP Agent Gateway (127.0.0.1 loopback only) ---
  handle(IPC_CHANNELS.MCP_GATEWAY_GET_STATE, () => {
    const gw = resolveMcpGateway();
    if (!gw) {
      throw new Error('MCP Agent Gateway is not initialized');
    }
    return gw.getStateSnapshot();
  });

  handle(IPC_CHANNELS.MCP_GATEWAY_SET_ENABLED, async (_event, rawArg) => {
    const gw = resolveMcpGateway();
    if (!gw) {
      throw new Error('MCP Agent Gateway is not initialized');
    }
    const req = McpGatewaySetEnabledSchema.parse(rawArg);
    const cur = deps.settingsStore.getSettings().mcpGateway ?? {
      enabled: false,
      port: 0,
      persistTokenWithSafeStorage: false,
      approvalTimeoutMs: 60_000,
    };
    const nextCfg = {
      enabled: req.enabled,
      port: req.port ?? cur.port,
      persistTokenWithSafeStorage:
        req.persistTokenWithSafeStorage ?? cur.persistTokenWithSafeStorage,
      approvalTimeoutMs: req.approvalTimeoutMs ?? cur.approvalTimeoutMs,
    };
    const updatedSettings = deps.settingsStore.updateSettings({ mcpGateway: nextCfg });
    deps.windowManager.broadcast(IPC_CHANNELS.EVT_SETTINGS_SYNC, { settings: updatedSettings });
    const state = await gw.configure(nextCfg);
    return state;
  });

  handle(IPC_CHANNELS.MCP_GATEWAY_ROTATE_TOKEN, (_event, rawArg) => {
    const gw = resolveMcpGateway();
    if (!gw) {
      throw new Error('MCP Agent Gateway is not initialized');
    }
    const req = McpGatewayRotateTokenSchema.parse(rawArg ?? {});
    return gw.rotateToken(req.agentId);
  });

  handle(IPC_CHANNELS.MCP_GATEWAY_UPSERT_AGENT, (_event, rawArg) => {
    const gw = resolveMcpGateway();
    if (!gw) {
      throw new Error('MCP Agent Gateway is not initialized');
    }
    const req = McpGatewayUpsertAgentSchema.parse(rawArg);
    return gw.upsertAgent(req);
  });

  handle(IPC_CHANNELS.MCP_GATEWAY_DELETE_AGENT, (_event, rawArg) => {
    const gw = resolveMcpGateway();
    if (!gw) {
      throw new Error('MCP Agent Gateway is not initialized');
    }
    const req = McpGatewayDeleteAgentSchema.parse(rawArg);
    return gw.deleteAgent(req.agentId);
  });

  handle(IPC_CHANNELS.MCP_GATEWAY_RESOLVE_APPROVAL, (_event, rawArg) => {
    const gw = resolveMcpGateway();
    if (!gw) {
      throw new Error('MCP Agent Gateway is not initialized');
    }
    const req = McpGatewayResolveApprovalSchema.parse(rawArg);
    const result = gw.resolveApproval(req);
    return {
      ...result,
      state: gw.getStateSnapshot(),
    };
  });

  handle(IPC_CHANNELS.MCP_GATEWAY_GET_AUDIT, () => {
    const gw = resolveMcpGateway();
    if (!gw) {
      return { records: [] };
    }
    return { records: gw.getAuditLog(200) };
  });

  handle(IPC_CHANNELS.MCP_GATEWAY_CLEAR_AUDIT, () => {
    const gw = resolveMcpGateway();
    if (!gw) {
      return { ok: false, records: [] };
    }
    gw.clearAuditLog();
    return { ok: true, records: [] };
  });
}
