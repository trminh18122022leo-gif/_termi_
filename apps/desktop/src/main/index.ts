import path from 'node:path';
import { app, BrowserWindow, nativeTheme } from 'electron';
import {
  extractUserCliArgs,
  IPC_CHANNELS,
  parseTermiCliArgs,
  type ShellProfile,
} from '@termi/shared';
import { createPlatformAdapter } from '@termi/platform';
import { createDefaultIntelliSenseEngine, type DefaultIntelliSenseBundle } from '@termi/intellisense';
import { createTermiEcosystemServices, type TermiEcosystemServices } from '@termi/ecosystem';
import { PtyService } from './pty/pty-service.js';
import { SettingsStore } from './storage/settings-store.js';
import { CredentialVaultService } from './security/credentials.js';
import { applyWindowThemeChrome, resolveActiveTheme } from './window.js';
import { WindowManager } from './window-manager.js';
import { registerIpcHandlers, type StartupTimings } from './ipc/handlers.js';
import { registerEcosystemIpcHandlers } from './ipc/ecosystem-handlers.js';
import {
  detectProcessElevatedSync,
  updateWindowsJumpList,
} from './windows-shell/integration.js';

const processStartMs = Date.now();
const startupTimings: StartupTimings = {
  processStartMs,
  appReadyMs: 0,
  windowCreatedMs: 0,
  windowReadyToShowMs: 0,
};

const isLowMemoryMode =
  process.argv.includes('--termi-low-memory') || process.env.TERMI_LOW_MEMORY === '1';
const isWasmEngineMode =
  process.argv.includes('--termi-wasm-engine') || process.env.TERMI_WASM_ENGINE === '1';

// Allow isolated userData directory during automated E2E tests without touching real user state
if (process.env.TERMI_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.TERMI_USER_DATA_DIR));
}

const isElevatedInstance = detectProcessElevatedSync();
const initialCli = parseTermiCliArgs(extractUserCliArgs(process.argv, app.isPackaged));

// Single-instance lock (skip for isolated E2E test harness OR elevated admin windows so
// an elevated Termi instance cleanly coexists with unelevated windows per Windows security model)
const skipSingleInstance =
  Boolean(process.env.TERMI_USER_DATA_DIR) || isElevatedInstance || initialCli.elevated;
const gotLock = skipSingleInstance ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

const platform = createPlatformAdapter();
const credentialVault = new CredentialVaultService();

let windowManager: WindowManager | null = null;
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
    updateWindowsJumpList(cachedShells);
  }
  return cachedShells;
}

async function bootstrap(): Promise<void> {
  startupTimings.appReadyMs = Date.now() - processStartMs;

  settingsStore = new SettingsStore(app.getPath('userData'));
  if (isLowMemoryMode) {
    settingsStore.updateSettings({
      performanceMode: true,
      backdropMaterial: 'none',
      retroEffect: false,
      terminal: { rendererPreference: 'dom', scrollback: 1000 },
    });
  } else if (isWasmEngineMode) {
    settingsStore.updateSettings({
      performanceMode: false,
      terminal: { rendererPreference: 'wasm' },
    });
  }
  const settings = settingsStore.getSettings();

  // Start shell discovery eagerly in parallel with window creation
  void getDiscoveredShells();

  intellisense = createDefaultIntelliSenseEngine({
    historyStoragePath: path.join(app.getPath('userData'), 'command-history.json'),
    dynamicSpecsCachePath: path.join(app.getPath('userData'), 'dynamic-cli-specs.json'),
  });
  ecosystem = createTermiEcosystemServices(app.getPath('userData'), {
    isAvailable: () => credentialVault.getStatus().osEncryptionAvailable,
    encrypt: (plaintext) => credentialVault.encryptSecret(plaintext),
    decrypt: (ciphertext) => credentialVault.decryptSecret(ciphertext),
    getBackendName: () => credentialVault.getStatus().backend,
  });
  ecosystem.commands.mergeDynamicSpecs(intellisense.dynamicSpecProvider.getDynamicSpecs());

  ptyService = new PtyService(platform, getShellScriptsDir(), {
    onData: (evt) => windowManager?.sendToSessionOwner(evt.sessionId, IPC_CHANNELS.EVT_PTY_DATA, evt),
    onExit: (evt) => {
      intellisense?.engine.cancelSession(evt.sessionId);
      windowManager?.sendToSessionOwner(evt.sessionId, IPC_CHANNELS.EVT_PTY_EXIT, evt);
      windowManager?.removeSessionOwner(evt.sessionId);
    },
    onMeta: (evt) => {
      if (evt.progress) {
        windowManager?.applyProgressForSession(evt.sessionId, evt.progress);
      }
      windowManager?.sendToSessionOwner(evt.sessionId, IPC_CHANNELS.EVT_PTY_META, evt);
    },
    onCommandExecuted: ({ commandLine, cwd }) => {
      intellisense?.historyProvider.recordCommand(commandLine, cwd);
      ecosystem?.workflows.onTerminalCommandExecuted(commandLine, cwd);
    },
    onCommandCompleted: ({ commandLine, cwd, exitCode, durationMs }) => {
      intellisense?.historyProvider.recordCommand(commandLine, cwd, { exitCode, durationMs });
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

  windowManager = new WindowManager({
    platform,
    preloadPath,
    rendererUrl: devServerUrl,
    rendererHtmlPath,
    settingsStore,
    ptyService,
    isElevated: isElevatedInstance,
    lowMemoryMode: isLowMemoryMode,
    onFirstWindowReadyToShow: () => {
      startupTimings.windowReadyToShowMs = Date.now() - processStartMs;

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
    },
  });

  registerIpcHandlers({
    windowManager,
    platform,
    ptyService,
    intellisense,
    ecosystem,
    settingsStore,
    credentialVault,
    getDiscoveredShells,
    startupTimings,
    isElevated: isElevatedInstance,
    devServerUrl,
    rendererHtmlPath,
  });

  registerEcosystemIpcHandlers({
    isManagedWebContents: (wc) => Boolean(windowManager?.isManagedWebContents(wc)),
    ecosystem,
    defaultCwd: platform.getDefaultCwd(),
    devServerUrl,
    rendererHtmlPath,
  });

  if (initialCli.isQuake) {
    windowManager.createWindow({
      isQuake: true,
      name: '_quake',
      initialCliActions: initialCli.actions.filter((a) => a.type !== 'quake'),
      skipInitialRestore: true,
    });
  } else {
    windowManager.createWindow({
      name:
        initialCli.targetWindow !== 'current' && initialCli.targetWindow !== 'new'
          ? initialCli.targetWindow
          : undefined,
      initialCliActions: initialCli.actions,
      skipInitialRestore: initialCli.actions.length > 0,
    });
  }

  startupTimings.windowCreatedMs = Date.now() - processStartMs;
  windowManager.syncQuakeGlobalShortcut(settings);
  windowManager.syncSystemTray(settings);

  nativeTheme.on('updated', () => {
    const appearance = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    windowManager?.broadcast(IPC_CHANNELS.EVT_SYSTEM_THEME, { appearance });
    if (windowManager && settingsStore) {
      const currentSettings = settingsStore.getSettings();
      if (currentSettings.appearanceMode === 'system') {
        const theme = resolveActiveTheme(settingsStore.listThemes(), currentSettings);
        for (const win of windowManager.getAllWindows()) {
          const entry = windowManager.getEntryByWebContents(win.webContents);
          applyWindowThemeChrome(win, theme, {
            backdropMaterial: currentSettings.backdropMaterial,
            performanceMode: currentSettings.performanceMode,
            isQuake: entry?.isQuake,
          });
        }
      }
    }
  });
}

app.on('second-instance', (_event, commandLine, workingDirectory) => {
  if (!windowManager) return;
  const userArgs = extractUserCliArgs(commandLine, app.isPackaged);
  const parsed = parseTermiCliArgs(userArgs);
  // Resolve relative `.` or relative paths against caller working directory
  const resolvedActions = parsed.actions.map((action) => {
    if ((action.type === 'new-tab' || action.type === 'split-pane') && action.cwd) {
      const resolvedCwd = path.isAbsolute(action.cwd)
        ? action.cwd
        : path.resolve(workingDirectory || process.cwd(), action.cwd);
      return { ...action, cwd: resolvedCwd };
    }
    return action;
  });
  windowManager.dispatchCliInvocation(parsed.targetWindow, resolvedActions);
});

app.on('before-quit', () => {
  windowManager?.markQuitting();
  windowManager?.disposeAll();
  ptyService?.disposeAll();
});

app.on('window-all-closed', () => {
  windowManager?.disposeAll();
  ptyService?.disposeAll();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    if (windowManager) {
      windowManager.createWindow();
    } else {
      void bootstrap();
    }
  }
});

// Clean up Termi-owned PTYs on process signals
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    windowManager?.disposeAll();
    ptyService?.disposeAll();
    app.quit();
  });
}

if (gotLock) {
  app.whenReady().then(() => {
    void bootstrap();
  });
}
