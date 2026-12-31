import path from 'node:path';
import { app, BrowserWindow, nativeTheme, shell } from 'electron';
import {
  extractUserCliArgs,
  IPC_CHANNELS,
  parseTermiCliArgs,
  type ShellProfile,
} from '@termi/shared';
import { createPlatformAdapter } from '@termi/platform';
import { createDefaultIntelliSenseEngine, type DefaultIntelliSenseBundle } from '@termi/intellisense';
import {
  createTermiEcosystemServices,
  isEcosystemServiceInitialized,
  McpAgentGateway,
  type TermiEcosystemServices,
} from '@termi/ecosystem';
import { resolveStartupRuntimeFlags } from './startup-flags.js';
import { PtyService } from './pty/pty-service.js';
import { PtyHostClient } from './pty/pty-host-client.js';
import type { PtyBackend } from './pty/pty-backend.js';
import { SettingsStore } from './storage/settings-store.js';
import { CredentialVaultService } from './security/credentials.js';
import { applyWindowThemeChrome, resolveActiveTheme } from './window.js';
import { WindowManager } from './window-manager.js';
import { registerIpcHandlers, type StartupTimings } from './ipc/handlers.js';
import { registerEcosystemIpcHandlers } from './ipc/ecosystem-handlers.js';
import { registerConnectionsIpcHandlers } from './ipc/connections-handlers.js';
import { UpdateService } from './updater/update-service.js';
import type { PartialUserSettings, UpdateDistributionChannel } from '@termi/shared';
import {
  detectProcessElevatedSync,
  updateWindowsJumpList,
} from './windows-shell/integration.js';
import { installMacApplicationMenu } from './mac-menu.js';

declare const __TERMI_SIGNED_BUILD__: boolean | undefined;
declare const __TERMI_RELEASE_CHANNEL__: UpdateDistributionChannel | undefined;
declare const __TERMI_SIGNER_PUBLISHER__: string | undefined;
declare const __TERMI_SIGNER_THUMBPRINT__: string | undefined;
declare const __TERMI_UPDATE_OWNER__: string | undefined;
declare const __TERMI_UPDATE_REPO__: string | undefined;

const processStartMs = Date.now();
const startupTimings: StartupTimings = {
  processStartMs,
  appReadyMs: 0,
  windowCreatedMs: 0,
  windowReadyToShowMs: 0,
};

const startupFlags = resolveStartupRuntimeFlags({
  isPackaged: app.isPackaged,
  argv: process.argv,
  env: process.env,
});
const isLowMemoryMode = startupFlags.lowMemoryMode;
const isWasmEngineMode = startupFlags.wasmEngineMode;
const isNoHiddenSuspendMode = startupFlags.noHiddenSuspendMode;

// Safe Chromium switches disabling unused desktop subsystems (zero security/sandbox impact)
for (const sw of [
  'disable-speech-api',
  'disable-background-networking',
  'disable-component-update',
  'disable-domain-reliability',
  'disable-sync',
  'no-default-browser-check',
] as const) {
  app.commandLine.appendSwitch(sw);
}

// Allow isolated userData directory during automated E2E tests without touching real user state
if (process.env.TERMI_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.TERMI_USER_DATA_DIR));
}

const isElevatedInstance = detectProcessElevatedSync(app.isPackaged);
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
let ptyService: PtyBackend | null = null;
let shutdownStarted = false;
let shutdownComplete = false;
let intellisense: DefaultIntelliSenseBundle | null = null;
let ecosystem: TermiEcosystemServices | null = null;
let mcpGateway: McpAgentGateway | null = null;
let settingsStore: SettingsStore | null = null;
let updateService: UpdateService | null = null;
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
  if (isNoHiddenSuspendMode) {
    settingsStore.updateSettings({
      terminal: { suspendHiddenTabRendering: false },
    });
  }
  const settings = settingsStore.getSettings();

  const isSignedBuild =
    typeof __TERMI_SIGNED_BUILD__ !== 'undefined' ? Boolean(__TERMI_SIGNED_BUILD__) : false;
  const releaseChannel =
    typeof __TERMI_RELEASE_CHANNEL__ !== 'undefined' ? __TERMI_RELEASE_CHANNEL__ : undefined;
  const expectedPublisher =
    typeof __TERMI_SIGNER_PUBLISHER__ !== 'undefined' ? String(__TERMI_SIGNER_PUBLISHER__) : '';
  const expectedThumbprint =
    typeof __TERMI_SIGNER_THUMBPRINT__ !== 'undefined' ? String(__TERMI_SIGNER_THUMBPRINT__) : '';
  const updateOwner =
    typeof __TERMI_UPDATE_OWNER__ !== 'undefined' ? String(__TERMI_UPDATE_OWNER__) : 'trminh18122022leo-gif';
  const updateRepo =
    typeof __TERMI_UPDATE_REPO__ !== 'undefined' ? String(__TERMI_UPDATE_REPO__) : '_termi_';
  const isWindowsStore = Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore);
  const allowLoopbackFeed = startupFlags.allowLoopbackUpdateFeed;

  updateService = new UpdateService({
    userDataDir: app.getPath('userData'),
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    isSignedBuild,
    isWindowsStore,
    releaseChannel,
    expectedPublisher,
    expectedThumbprint,
    updateOwner,
    updateRepo,
    feedUrlOverride: startupFlags.updateFeedUrlOverride,
    allowLoopbackFeed,
  });
  updateService.reconcileStartupRecovery();
  updateService.subscribe((snapshot) => {
    windowManager?.broadcast(IPC_CHANNELS.EVT_UPDATER_STATE, snapshot);
  });

  // Start shell discovery eagerly in parallel with window creation
  void getDiscoveredShells();

  intellisense = createDefaultIntelliSenseEngine({
    historyStoragePath: path.join(app.getPath('userData'), 'command-history.json'),
    dynamicSpecsCachePath: path.join(app.getPath('userData'), 'dynamic-cli-specs.json'),
  });
  ecosystem = createTermiEcosystemServices(
    app.getPath('userData'),
    {
      isAvailable: () => credentialVault.getStatus().osEncryptionAvailable,
      encrypt: (plaintext) => credentialVault.encryptSecret(plaintext),
      decrypt: (ciphertext) => credentialVault.decryptSecret(ciphertext),
      getBackendName: () => credentialVault.getStatus().backend,
    },
    {
      onServiceCreated: (key, instance) => {
        if (key === 'commands' && intellisense) {
          (instance as TermiEcosystemServices['commands']).mergeDynamicSpecs(
            intellisense.dynamicSpecProvider.getDynamicSpecs()
          );
        } else if (key === 'portForwards') {
          (instance as TermiEcosystemServices['portForwards']).setOnStateChanged((snapshot) => {
            windowManager?.broadcast(IPC_CHANNELS.EVT_PF_STATE, snapshot);
          });
        } else if (key === 'dualSftp') {
          const ds = instance as TermiEcosystemServices['dualSftp'];
          ds.setOpenDefaultEditor((fp) => {
            void shell.openPath(fp);
          });
          ds.setOnStateChanged((snapshot) => {
            windowManager?.broadcast(IPC_CHANNELS.EVT_SFTP_DUAL_STATE, snapshot);
          });
        } else if (key === 'gitSync') {
          (instance as TermiEcosystemServices['gitSync']).setSettingsAdapter({
            getSyncableSettings: () => {
              const s = settingsStore!.getSettings();
              return {
                locale: s.locale,
                themeId: s.themeId,
                appearanceMode: s.appearanceMode,
                terminal: s.terminal,
                ambient: s.ambient,
                intellisense: s.intellisense,
                keybindings: s.keybindings,
              };
            },
            applySyncableSettings: (patch) => {
              settingsStore!.updateSettings(patch as PartialUserSettings);
            },
          });
        }
      },
    }
  );

  const ptyCallbacks = {
    onData: (evt: Parameters<ConstructorParameters<typeof PtyService>[2]['onData']>[0]) => {
      ecosystem?.sessionLogs.appendSessionOutput(evt.sessionId, evt.data);
      windowManager?.sendToSessionOwner(evt.sessionId, IPC_CHANNELS.EVT_PTY_DATA, evt);
    },
    onExit: (evt: Parameters<ConstructorParameters<typeof PtyService>[2]['onExit']>[0]) => {
      ecosystem?.sessionLogs.stopSessionLog(evt.sessionId);
      if (ecosystem && isEcosystemServiceInitialized(ecosystem, 'sessionPathScripts')) {
        ecosystem.sessionPathScripts.cleanupSession(evt.sessionId);
      }
      if (ecosystem && isEcosystemServiceInitialized(ecosystem, 'portForwards')) {
        void ecosystem.portForwards.stopTunnelsForSession(evt.sessionId);
      }
      intellisense?.engine.cancelSession(evt.sessionId);
      windowManager?.sendToSessionOwner(evt.sessionId, IPC_CHANNELS.EVT_PTY_EXIT, evt);
      windowManager?.removeSessionOwner(evt.sessionId);
    },
    onMeta: (evt: Parameters<ConstructorParameters<typeof PtyService>[2]['onMeta']>[0]) => {
      if (evt.progress) {
        windowManager?.applyProgressForSession(evt.sessionId, evt.progress);
      }
      windowManager?.sendToSessionOwner(evt.sessionId, IPC_CHANNELS.EVT_PTY_META, evt);
    },
    onCommandExecuted: ({ commandLine, cwd }: { sessionId: string; commandLine: string; cwd: string }) => {
      intellisense?.historyProvider.recordCommand(commandLine, cwd);
      if (ecosystem && isEcosystemServiceInitialized(ecosystem, 'workflows')) {
        ecosystem.workflows.onTerminalCommandExecuted(commandLine, cwd);
      }
    },
    onCommandCompleted: ({
      commandLine,
      cwd,
      exitCode,
      durationMs,
    }: {
      sessionId: string;
      commandLine: string;
      cwd: string;
      exitCode: number | null;
      durationMs: number;
    }) => {
      intellisense?.historyProvider.recordCommand(commandLine, cwd, { exitCode, durationMs });
    },
    onContextInvalidated: (cwd: string) => {
      intellisense?.gitProvider.invalidateCache(cwd);
      intellisense?.projectProvider.invalidateCache(cwd);
      intellisense?.engine.invalidateCache(cwd);
    },
  };

  const fallbackPtyService = new PtyService(platform, getShellScriptsDir(), ptyCallbacks);
  const initialPolicy = {
    keepSessionsAliveOnQuit: Boolean(settings.terminal.keepSessionsAliveOnQuit),
    idleTtlMs:
      settings.terminal.backgroundHostIdleTtlMs ??
      (settings.terminal.backgroundHostIdleTtlMinutes ?? 30) * 60_000,
    crashRecoveryTtlMs: settings.terminal.crashRecoveryTtlMs ?? 300_000,
    osc52ReadPolicy: settings.terminal.osc52ReadPolicy ?? 'deny',
    osc7501TrustMode: settings.terminal.osc7501TrustMode ?? 'local-only',
    blockDangerousQueries: settings.terminal.blockDangerousQueries ?? true,
  };
  fallbackPtyService.setPolicy(initialPolicy);

  if (process.platform === 'win32') {
    ptyService = new PtyHostClient(
      platform,
      getShellScriptsDir(),
      app.getPath('userData'),
      isElevatedInstance,
      credentialVault,
      ptyCallbacks,
      fallbackPtyService,
      (status) => {
        windowManager?.broadcast(IPC_CHANNELS.EVT_PTY_HOST_STATE, status);
      }
    );
  } else {
    ptyService = fallbackPtyService;
  }
  ptyService.setPolicy(initialPolicy);
  // Start reconnection attempt in parallel with window creation (never blocks ready-to-show)
  void ptyService.init();

  const secretProtectorAdapter = {
    isAvailable: () => credentialVault.getStatus().osEncryptionAvailable,
    encrypt: (plaintext: string) => credentialVault.encryptSecret(plaintext),
    decrypt: (ciphertext: string | Buffer) =>
      credentialVault.decryptSecret(
        typeof ciphertext === 'string' ? Buffer.from(ciphertext, 'base64') : ciphertext
      ),
    getBackendName: () => credentialVault.getStatus().backend,
  };

  const ensureMcpGateway = (): McpAgentGateway => {
    if (!mcpGateway) {
      const curSettings = settingsStore!.getSettings();
      mcpGateway = new McpAgentGateway({
        ptyBridge: {
          listSessions: async () => {
            if (!ptyService) return [];
            const list = await ptyService.listSessions();
            return list.map((s) => ({
              sessionId: s.sessionId,
              profileId: s.profileId,
              shellName: s.shellName,
              cwd: s.cwd,
              cols: s.cols,
              rows: s.rows,
              status: s.status,
              exitCode: s.exitCode,
              title: s.title,
              createdAt: s.createdAt,
              isAlternateScreen: s.isAlternateScreen,
            }));
          },
          readSessionOutput: async (sessionId, opts) => {
            if (!ptyService) return { found: false, output: '' };
            const snap = await ptyService.getReattachSnapshot(sessionId, {
              fromSeq: opts.fromSeq ?? 0,
              maxLines: opts.maxLines,
            });
            if (!snap) return { found: false, output: '' };
            const output = snap.replayBase64
              ? Buffer.from(snap.replayBase64, 'base64').toString('utf8')
              : '';
            return {
              found: true,
              output,
              lastSeq: snap.currentSeq,
            };
          },
          writeSession: (sessionId, data) => {
            if (!ptyService) return false;
            return ptyService.write(sessionId, data);
          },
          createSession: async (opts) => {
            if (!ptyService) throw new Error('PTY service unavailable');
            const profiles = await getDiscoveredShells();
            const profile =
              (opts.profileId ? profiles.find((p) => p.id === opts.profileId) : undefined) ??
              profiles.find((p) => p.isDefault) ??
              profiles[0];
            if (!profile) throw new Error('No shell profiles available');
            const created = await ptyService.createSession({
              profile: opts.title ? { ...profile, name: opts.title } : profile,
              cwd: opts.cwd,
              cols: 100,
              rows: 30,
              shellIntegration: true,
            });
            return {
              sessionId: created.sessionId,
              profileId: created.profileId,
              shellName: created.shellName,
              cwd: created.cwd,
              cols: created.cols,
              rows: created.rows,
            };
          },
        },
        policy: ecosystem!.policy,
        secretProtector: secretProtectorAdapter,
        storageDir: app.getPath('userData'),
        defaultApprovalTimeoutMs: curSettings.mcpGateway?.approvalTimeoutMs ?? 60_000,
        onStateChanged: (snapshot) => {
          windowManager?.broadcast(IPC_CHANNELS.EVT_MCP_GATEWAY_STATE, snapshot);
        },
      });
    }
    return mcpGateway;
  };

  // Strictly opt-in: lazily constructed unless user explicitly enabled MCP Gateway
  if (settings.mcpGateway?.enabled) {
    void ensureMcpGateway()
      .configure({
        enabled: true,
        port: settings.mcpGateway.port ?? 0,
        persistTokenWithSafeStorage: Boolean(settings.mcpGateway.persistTokenWithSafeStorage),
        approvalTimeoutMs: settings.mcpGateway.approvalTimeoutMs ?? 60_000,
      })
      .catch((err) => {
        console.warn('[mcp-gateway] auto-start failed:', err instanceof Error ? err.message : String(err));
      });
  }

  const devServerUrl = startupFlags.devServerUrl;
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
    isPackaged: app.isPackaged,
    enableDevTools: startupFlags.enableDevTools,
    lowMemoryMode: isLowMemoryMode,
    onRequestQuit: (keepBg) => {
      void performOrderedShutdown(keepBg);
    },
    onFirstWindowReadyToShow: () => {
      startupTimings.windowReadyToShowMs = Date.now() - processStartMs;

      // Optional isolated updater verification smoke (strictly disabled in packaged builds)
      if (startupFlags.updaterSmokeMode && updateService) {
        void (async () => {
          const fsMod = await import('node:fs');
          const mode = startupFlags.updaterSmokeMode!;
          const outPath = path.join(app.getPath('userData'), 'updater-smoke-result.json');
          try {
            let finalState = updateService!.getState();
            let checkState = null;
            let downloadState = null;
            let installState = null;

            if (mode === 'status') {
              finalState = updateService!.getState();
            } else if (mode === 'check-and-download') {
              checkState = await updateService!.checkForUpdates();
              if (checkState.phase === 'available') {
                downloadState = await updateService!.downloadUpdate();
                finalState = downloadState;
              } else {
                finalState = checkState;
              }
            } else if (mode === 'upgrade') {
              checkState = await updateService!.checkForUpdates();
              if (checkState.phase === 'available') {
                downloadState = await updateService!.downloadUpdate();
                finalState = downloadState;
                if (downloadState.phase === 'ready') {
                  installState = await updateService!.installUpdate({
                    silent: true,
                    waitForExit: true,
                  });
                  finalState = installState;
                }
              } else {
                finalState = checkState;
              }
            } else if (mode === 'rollback-install') {
              // Simulate interrupted install journal reconciliation on next boot (cleans staging & reports rolled-back)
              const stagingDir = path.join(app.getPath('userData'), 'updates', 'staging');
              const journalPath = path.join(app.getPath('userData'), 'updates', 'update-state.json');
              fsMod.mkdirSync(stagingDir, { recursive: true });
              const stalePart = path.join(stagingDir, 'Termi-0.2.0-test.9-win-x64-setup.exe.part');
              fsMod.writeFileSync(stalePart, 'stale-partial-bytes', 'utf8');
              fsMod.writeFileSync(
                journalPath,
                JSON.stringify(
                  {
                    stage: 'installing',
                    previousVersion: app.getVersion(),
                    targetVersion: '0.2.0-test.9',
                    stagedFilePath: stalePart,
                    sha512: 'A'.repeat(88),
                    updatedAt: new Date().toISOString(),
                  },
                  null,
                  2
                ),
                'utf8'
              );
              finalState = updateService!.reconcileStartupRecovery();
              const staleCleaned = !fsMod.existsSync(stalePart) && !fsMod.existsSync(journalPath);
              fsMod.writeFileSync(
                outPath,
                JSON.stringify({ mode, policy: updateService!.getPolicy(), staleCleaned, finalState }, null, 2),
                'utf8'
              );
              await ptyService?.shutdownHost('kill-all');
              app.exit(0);
              return;
            }

            const stagingDir = path.join(app.getPath('userData'), 'updates', 'staging');
            const remainingFiles = fsMod.existsSync(stagingDir) ? fsMod.readdirSync(stagingDir) : [];
            fsMod.writeFileSync(
              outPath,
              JSON.stringify(
                {
                  mode,
                  policy: updateService!.getPolicy(),
                  checkState,
                  downloadState,
                  installState,
                  finalState,
                  remainingStagingFiles: remainingFiles,
                },
                null,
                2
              ),
              'utf8'
            );
            await ptyService?.shutdownHost('kill-all');
            app.exit(0);
          } catch (err) {
            fsMod.writeFileSync(
              outPath,
              JSON.stringify({ mode, error: (err as Error).message }, null, 2),
              'utf8'
            );
            await ptyService?.shutdownHost('kill-all');
            app.exit(1);
          }
        })();
        return;
      }

      // Optional packaged binary self-smoke check (writes strictly inside isolated userData dir)
      if (process.env.TERMI_SELF_SMOKE === '1' && process.env.TERMI_USER_DATA_DIR && ptyService) {
        void (async () => {
          try {
            const fsMod = await import('node:fs');
            const profiles = await getDiscoveredShells();
            const defProfile = profiles.find((p) => p.isDefault) ?? profiles[0];
            const session = await ptyService!.createSession({
              profile: defProfile,
              cols: 80,
              rows: 24,
              shellIntegration: true,
            });
            await new Promise((r) => setTimeout(r, 900));
            const updateIntegrity = updateService!.getPolicy();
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
            await ptyService!.shutdownHost('kill-all');
            app.exit(0);
          } catch {
            await ptyService?.shutdownHost('kill-all');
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
    getMcpGateway: ensureMcpGateway,
    settingsStore,
    credentialVault,
    updateService,
    getDiscoveredShells,
    startupTimings,
    isElevated: isElevatedInstance,
    isPackaged: app.isPackaged,
    devServerUrl,
    rendererHtmlPath,
  });

  // Defer session log retention scan off the critical cold-start path
  const retentionTimer = setTimeout(() => {
    try {
      ecosystem?.sessionLogs.enforceRetention();
    } catch {
      // Non-fatal
    }
  }, 4000);
  retentionTimer.unref?.();

  registerEcosystemIpcHandlers({
    isManagedWebContents: (wc) => Boolean(windowManager?.isManagedWebContents(wc)),
    ecosystem,
    defaultCwd: platform.getDefaultCwd(),
    isPackaged: app.isPackaged,
    devServerUrl,
    rendererHtmlPath,
  });

  registerConnectionsIpcHandlers({
    isManagedWebContents: (wc) => Boolean(windowManager?.isManagedWebContents(wc)),
    ecosystem,
    isPackaged: app.isPackaged,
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
  if (process.platform === 'darwin') {
    installMacApplicationMenu({
      onNewTab: () => windowManager?.dispatchCliInvocation('current', [{ type: 'new-tab' }]),
      onOpenSettings: () => {
        const win = windowManager?.getAllWindows()[0];
        win?.show();
        win?.focus();
      },
      onQuit: () => {
        void performOrderedShutdown();
      },
    });
  }

  // Respect strictly opt-in update check preference only on signed standalone releases
  if (settings.updates?.autoCheck && updateService.getPolicy().autoUpdateEnabled) {
    setTimeout(() => {
      void updateService?.checkForUpdates();
    }, 3000);
  }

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

async function performOrderedShutdown(keepSessionsInBackground?: boolean): Promise<void> {
  if (shutdownComplete) return;
  if (shutdownStarted) return;
  shutdownStarted = true;

  const keepBg =
    keepSessionsInBackground ?? windowManager?.shouldKeepSessionsInBackgroundOnQuit() ?? false;
  windowManager?.markQuitting();
  windowManager?.disposeAll();

  if (ecosystem && isEcosystemServiceInitialized(ecosystem, 'sessionPathScripts')) {
    try {
      ecosystem.sessionPathScripts.disposeAll();
    } catch {
      // Ignore shutdown error
    }
  }

  if (ecosystem && isEcosystemServiceInitialized(ecosystem, 'dualSftp')) {
    try {
      await Promise.race([
        ecosystem.dualSftp.disposeAll(),
        new Promise<void>((r) => setTimeout(r, 3000)),
      ]);
    } catch {
      // Ignore shutdown error
    }
  }

  if (ecosystem && isEcosystemServiceInitialized(ecosystem, 'portForwards')) {
    try {
      await Promise.race([
        ecosystem.portForwards.disposeAll(),
        new Promise<void>((r) => setTimeout(r, 3000)),
      ]);
    } catch {
      // Ignore shutdown error
    }
  }

  if (mcpGateway) {
    try {
      await Promise.race([
        mcpGateway.stop(),
        new Promise<void>((r) => setTimeout(r, 1500)),
      ]);
    } catch {
      // Ignore shutdown error
    }
  }

  if (ptyService) {
    try {
      await Promise.race([
        ptyService.shutdownHost(keepBg ? 'detach-idle' : 'kill-all'),
        new Promise<void>((r) => setTimeout(r, 3200)),
      ]);
    } catch {
      if (!keepBg) {
        ptyService.disposeAll();
      }
    }
  }
  shutdownComplete = true;
  app.exit(0);
}

app.on('before-quit', (event) => {
  if (shutdownComplete) return;
  event.preventDefault();
  void performOrderedShutdown();
});

app.on('will-quit', () => {
  void mcpGateway?.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    void performOrderedShutdown();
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
    void performOrderedShutdown(false);
  });
}

if (gotLock) {
  app.whenReady().then(() => {
    void bootstrap();
  });
}
