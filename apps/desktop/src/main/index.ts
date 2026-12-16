import path from 'node:path';
import { app, BrowserWindow, nativeTheme } from 'electron';
import { IPC_CHANNELS, type ShellProfile } from '@termi/shared';
import { createPlatformAdapter } from '@termi/platform';
import { createDefaultIntelliSenseEngine, type DefaultIntelliSenseBundle } from '@termi/intellisense';
import { createTermiEcosystemServices, type TermiEcosystemServices } from '@termi/ecosystem';
import { PtyService } from './pty/pty-service.js';
import { SettingsStore } from './storage/settings-store.js';
import { CredentialVaultService } from './security/credentials.js';
import { applyWindowThemeChrome, createMainWindow, resolveActiveTheme } from './window.js';
import { registerIpcHandlers, type StartupTimings } from './ipc/handlers.js';
import { registerEcosystemIpcHandlers } from './ipc/ecosystem-handlers.js';

const processStartMs = Date.now();
const startupTimings: StartupTimings = {
  processStartMs,
  appReadyMs: 0,
  windowCreatedMs: 0,
  windowReadyToShowMs: 0,
};

const isLowMemoryMode =
  process.argv.includes('--termi-low-memory') || process.env.TERMI_LOW_MEMORY === '1';

// Allow isolated userData directory during automated E2E tests without touching real user state
if (process.env.TERMI_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.TERMI_USER_DATA_DIR));
}

// Single-instance lock (skip when running isolated test harness with custom userData dir)
const skipSingleInstance = Boolean(process.env.TERMI_USER_DATA_DIR);
const gotLock = skipSingleInstance ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

const platform = createPlatformAdapter();
const credentialVault = new CredentialVaultService();

let mainWindow: BrowserWindow | null = null;
let ptyService: PtyService | null = null;
let intellisense: DefaultIntelliSenseBundle | null = null;
let ecosystem: TermiEcosystemServices | null = null;
let settingsStore: SettingsStore | null = null;
let cachedShells: ShellProfile[] | null = null;

function getShellScriptsDir(): string {
  // Packaged apps unpack dist/resources outside ASAR
  const unpacked = path.join(
    process.resourcesPath || '',
    'app.asar.unpacked',
    'dist',
    'resources',
    'shell-integration'
  );
  if (app.isPackaged) {
    return unpacked;
  }
  return path.resolve(__dirname, '..', 'resources', 'shell-integration');
}

async function getDiscoveredShells(): Promise<ShellProfile[]> {
  if (!cachedShells) {
    cachedShells = await platform.discoverShells();
  }
  return cachedShells;
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

async function bootstrap(): Promise<void> {
  startupTimings.appReadyMs = Date.now() - processStartMs;

  settingsStore = new SettingsStore(app.getPath('userData'));
  if (isLowMemoryMode) {
    settingsStore.updateSettings({
      performanceMode: true,
      terminal: { rendererPreference: 'dom', scrollback: 1000 },
    });
  }
  const settings = settingsStore.getSettings();
  const themes = settingsStore.listThemes();
  const initialTheme = resolveActiveTheme(themes, settings);

  // Start shell discovery eagerly in parallel with window creation
  void getDiscoveredShells();

  intellisense = createDefaultIntelliSenseEngine({
    historyStoragePath: path.join(app.getPath('userData'), 'command-history.json'),
  });
  ecosystem = createTermiEcosystemServices(app.getPath('userData'), {
    isAvailable: () => credentialVault.getStatus().osEncryptionAvailable,
    encrypt: (plaintext) => credentialVault.encryptSecret(plaintext),
    decrypt: (ciphertext) => credentialVault.decryptSecret(ciphertext),
    getBackendName: () => credentialVault.getStatus().backend,
  });

  ptyService = new PtyService(platform, getShellScriptsDir(), {
    onData: (evt) => sendToRenderer(IPC_CHANNELS.EVT_PTY_DATA, evt),
    onExit: (evt) => {
      intellisense?.engine.cancelSession(evt.sessionId);
      sendToRenderer(IPC_CHANNELS.EVT_PTY_EXIT, evt);
    },
    onMeta: (evt) => sendToRenderer(IPC_CHANNELS.EVT_PTY_META, evt),
    onCommandExecuted: ({ commandLine, cwd }) => {
      intellisense?.historyProvider.recordCommand(commandLine, cwd);
      ecosystem?.workflows.onTerminalCommandExecuted(commandLine, cwd);
    },
    onContextInvalidated: (cwd) => {
      intellisense?.gitProvider.invalidateCache(cwd);
      intellisense?.projectProvider.invalidateCache(cwd);
      intellisense?.engine.invalidateCache(cwd);
    },
  });

  const devServerUrl = process.env.TERMI_DEV_SERVER_URL;
  const preloadPath = path.resolve(__dirname, '..', 'preload', 'index.cjs');
  const rendererHtmlPath = path.resolve(__dirname, '..', 'renderer', 'index.html');

  registerIpcHandlers({
    getMainWindow: () => mainWindow,
    platform,
    ptyService,
    intellisense,
    settingsStore,
    credentialVault,
    getDiscoveredShells,
    startupTimings,
    devServerUrl,
    rendererHtmlPath,
  });

  registerEcosystemIpcHandlers({
    getMainWindow: () => mainWindow,
    ecosystem,
    defaultCwd: platform.getDefaultCwd(),
    devServerUrl,
    rendererHtmlPath,
  });

  mainWindow = createMainWindow({
    platform,
    preloadPath,
    rendererUrl: devServerUrl,
    rendererHtmlPath,
    initialTheme,
    performanceMode: settings.performanceMode,
  });

  startupTimings.windowCreatedMs = Date.now() - processStartMs;

  mainWindow.once('ready-to-show', () => {
    startupTimings.windowReadyToShowMs = Date.now() - processStartMs;
    if (process.env.TERMI_HEADLESS !== '1') {
      mainWindow?.show();
    }

    // Optional packaged binary self-smoke check (writes strictly inside isolated userData dir)
    if (process.env.TERMI_SELF_SMOKE === '1' && process.env.TERMI_USER_DATA_DIR && ptyService) {
      void (async () => {
        try {
          const fsMod = await import('node:fs');
          const profiles = await getDiscoveredShells();
          const defProfile = profiles.find((p) => p.isDefault) ?? profiles[0];
          const session = ptyService!.createSession({
            profile: defProfile,
            cols: 80,
            rows: 24,
            shellIntegration: true,
          });
          await new Promise((r) => setTimeout(r, 900));
          const { evaluateUpdateIntegrityPolicy } = await import('@termi/shared');
          const updateIntegrity = evaluateUpdateIntegrityPolicy({
            isPackaged: app.isPackaged,
            isSignedBuild: false,
            isWindowsStore: Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore),
          });
          const report = {
            status: 'PASS',
            version: app.getVersion(),
            electron: process.versions.electron,
            isPackaged: app.isPackaged,
            shellName: session.shellName,
            ptyPid: session.pid,
            discoveredShellCount: profiles.length,
            updateIntegrity,
          };
          fsMod.writeFileSync(
            path.join(app.getPath('userData'), 'smoke-result.json'),
            JSON.stringify(report, null, 2),
            'utf8'
          );
          ptyService!.disposeAll();
          app.exit(0);
        } catch {
          ptyService?.disposeAll();
          app.exit(1);
        }
      })();
    }
  });

  mainWindow.on('maximize', () => {
    sendToRenderer(IPC_CHANNELS.EVT_WINDOW_MAXIMIZED, { isMaximized: true });
  });

  mainWindow.on('unmaximize', () => {
    sendToRenderer(IPC_CHANNELS.EVT_WINDOW_MAXIMIZED, { isMaximized: false });
  });

  mainWindow.on('closed', () => {
    ptyService?.disposeAll();
    mainWindow = null;
  });

  nativeTheme.on('updated', () => {
    const appearance = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    sendToRenderer(IPC_CHANNELS.EVT_SYSTEM_THEME, { appearance });
    if (mainWindow && settingsStore) {
      const currentSettings = settingsStore.getSettings();
      if (currentSettings.appearanceMode === 'system') {
        const theme = resolveActiveTheme(settingsStore.listThemes(), currentSettings);
        applyWindowThemeChrome(mainWindow, theme);
      }
    }
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('before-quit', () => {
  ptyService?.disposeAll();
});

app.on('window-all-closed', () => {
  ptyService?.disposeAll();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void bootstrap();
  }
});

// Clean up Termi-owned PTYs on process signals
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    ptyService?.disposeAll();
    app.quit();
  });
}

if (gotLock) {
  app.whenReady().then(() => {
    void bootstrap();
  });
}
