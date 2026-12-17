import { z } from 'zod';
import { TermiThemeSchema } from '../themes/schema.js';
import { KeybindingsMapSchema } from '../keybindings/registry.js';

export const AppearanceModeSchema = z.enum(['system', 'dark', 'light']);
export const LocaleSchema = z.enum(['en', 'vi']);
export type AppLocale = z.infer<typeof LocaleSchema>;

export const IntelliSenseModeSchema = z.enum(['off', 'basic', 'smart']);
export const BackdropMaterialSchema = z.enum(['none', 'mica', 'acrylic', 'tabbed']);
export const BellStyleSchema = z.enum(['none', 'visual', 'audible']);
export const StartupBehaviorSchema = z.enum([
  'fresh',
  'restore-layout',
  'restore-layout-and-buffer',
]);
export const RightClickActionSchema = z.enum(['context-menu', 'paste']);

export const ProfileBackgroundImageSchema = z.object({
  path: z.string().min(1).max(1024),
  stretchMode: z.enum(['none', 'fill', 'uniform', 'uniformToFill']).default('uniformToFill'),
  alignment: z.enum(['center', 'top', 'bottom', 'left', 'right']).default('center'),
  opacity: z.number().min(0.05).max(1.0).default(0.25),
});

export const ProfileOverrideSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  icon: z.string().max(32).optional(),
  executable: z.string().min(1).max(512).optional(),
  args: z.array(z.string().max(256)).max(32).optional(),
  cwd: z.string().max(1024).optional(),
  env: z.record(z.string().min(1).max(128), z.string().max(1024)).optional(),
  elevate: z.boolean().optional(),
  themeId: z.string().min(1).max(64).optional(),
  tabColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  fontFamily: z.string().min(1).max(160).optional(),
  fontSize: z.number().min(10).max(28).optional(),
  fontWeight: z.enum(['normal', '500', '600', 'bold']).optional(),
  fontLigatures: z.boolean().optional(),
  lineHeight: z.number().min(1.0).max(1.8).optional(),
  padding: z.number().int().min(0).max(32).optional(),
  cursorStyle: z.enum(['bar', 'block', 'underline']).optional(),
  cursorColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  cursorBlink: z.boolean().optional(),
  opacity: z.number().min(0.72).max(1.0).optional(),
  bellStyle: BellStyleSchema.optional(),
  retroEffect: z.boolean().optional(),
  backgroundImage: ProfileBackgroundImageSchema.nullable().optional(),
});

export const IntelliSenseSettingsSchema = z.object({
  mode: IntelliSenseModeSchema.default('smart'),
  showPopup: z.boolean().default(true),
  showGhostText: z.boolean().default(true),
  showDocumentation: z.boolean().default(true),
  contextualSuggestions: z.boolean().default(true),
  historySuggestions: z.boolean().default(true),
  triggerOnTyping: z.boolean().default(true),
  maxSuggestions: z.number().int().min(5).max(30).default(12),
});

export type IntelliSenseSettings = z.infer<typeof IntelliSenseSettingsSchema>;

export const QuakeSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  hotkey: z.string().max(48).default('CommandOrControl+Alt+`'),
  heightPercent: z.number().int().min(25).max(85).default(48),
  alwaysOnTop: z.boolean().default(true),
  autoHideOnBlur: z.boolean().default(true),
  monitor: z.enum(['active', 'primary']).default('active'),
});

export const WindowsShellSettingsSchema = z.object({
  explorerContextMenu: z.boolean().default(false),
  cliPathShim: z.boolean().default(false),
});

export const TerminalSettingsSchema = z.object({
  fontFamily: z.string().min(1).max(160).default('Cascadia Code, JetBrains Mono, Consolas, monospace'),
  fontSize: z.number().min(10).max(28).default(13.5),
  fontWeight: z.enum(['normal', '500', '600', 'bold']).default('normal'),
  fontLigatures: z.boolean().default(true),
  sixelImages: z.boolean().default(true),
  deepPsReadLineSync: z.boolean().default(false),
  keepPreWarmedInTray: z.boolean().default(false),
  lineHeight: z.number().min(1.0).max(1.8).default(1.32),
  padding: z.number().int().min(0).max(32).default(8),
  cursorStyle: z.enum(['bar', 'block', 'underline']).default('bar'),
  cursorBlink: z.boolean().default(true),
  scrollback: z.number().int().min(500).max(50000).default(5000),
  opacity: z.number().min(0.72).max(1.0).default(0.96),
  rendererPreference: z.enum(['auto', 'webgl', 'dom']).default('auto'),
  copyOnSelect: z.boolean().default(false),
  trimTrailingWhitespaceOnCopy: z.boolean().default(true),
  copyHtml: z.boolean().default(false),
  rightClickAction: RightClickActionSchema.default('context-menu'),
  warnOnMultiLinePaste: z.boolean().default(true),
  bellStyle: BellStyleSchema.default('visual'),
  defaultProfileId: z.string().max(128).nullable().default(null),
  defaultCwd: z.string().max(512).default(''),
  shellIntegrationEnabled: z.boolean().default(true),
  restoreLayoutOnLaunch: z.boolean().default(true),
  startupBehavior: StartupBehaviorSchema.default('restore-layout'),
  maxPersistedBufferLines: z.number().int().min(50).max(500).default(200),
});

export const UserSettingsSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  locale: LocaleSchema.default('en'),
  appearanceMode: AppearanceModeSchema.default('dark'),
  themeId: z.string().min(1).max(64).default('graphite-glass'),
  darkThemeId: z.string().min(1).max(64).default('graphite-glass'),
  lightThemeId: z.string().min(1).max(64).default('porcelain-light'),
  backdropMaterial: BackdropMaterialSchema.default('none'),
  retroEffect: z.boolean().default(false),
  cleanMode: z.boolean().default(false),
  focusMode: z.boolean().default(false),
  reducedMotion: z.boolean().default(false),
  performanceMode: z.boolean().default(false),
  sidebarCollapsed: z.boolean().default(false),
  keybindings: KeybindingsMapSchema.default({}),
  profileOverrides: z.record(z.string().min(1).max(128), ProfileOverrideSchema).default({}),
  quake: QuakeSettingsSchema.default({
    enabled: true,
    hotkey: 'CommandOrControl+Alt+`',
    heightPercent: 48,
    alwaysOnTop: true,
    autoHideOnBlur: true,
    monitor: 'active',
  }),
  windowsShell: WindowsShellSettingsSchema.default({
    explorerContextMenu: false,
    cliPathShim: false,
  }),
  intellisense: IntelliSenseSettingsSchema.default({
    mode: 'smart',
    showPopup: true,
    showGhostText: true,
    showDocumentation: true,
    contextualSuggestions: true,
    historySuggestions: true,
    triggerOnTyping: true,
    maxSuggestions: 12,
  }),
  terminal: TerminalSettingsSchema.default({
    fontFamily: 'Cascadia Code, JetBrains Mono, Consolas, monospace',
    fontSize: 13.5,
    fontWeight: 'normal',
    fontLigatures: true,
    sixelImages: true,
    deepPsReadLineSync: false,
    keepPreWarmedInTray: false,
    lineHeight: 1.32,
    padding: 8,
    cursorStyle: 'bar',
    cursorBlink: true,
    scrollback: 5000,
    opacity: 0.96,
    rendererPreference: 'auto',
    copyOnSelect: false,
    trimTrailingWhitespaceOnCopy: true,
    copyHtml: false,
    rightClickAction: 'context-menu',
    warnOnMultiLinePaste: true,
    bellStyle: 'visual',
    defaultProfileId: null,
    defaultCwd: '',
    shellIntegrationEnabled: true,
    restoreLayoutOnLaunch: true,
    startupBehavior: 'restore-layout',
    maxPersistedBufferLines: 200,
  }),
});

export type UserSettings = z.infer<typeof UserSettingsSchema>;

export const DEFAULT_USER_SETTINGS: UserSettings = UserSettingsSchema.parse({
  schemaVersion: 1,
});

export const PartialUserSettingsSchema = z.object({
  locale: LocaleSchema.optional(),
  appearanceMode: AppearanceModeSchema.optional(),
  themeId: z.string().min(1).max(64).optional(),
  darkThemeId: z.string().min(1).max(64).optional(),
  lightThemeId: z.string().min(1).max(64).optional(),
  backdropMaterial: BackdropMaterialSchema.optional(),
  retroEffect: z.boolean().optional(),
  cleanMode: z.boolean().optional(),
  focusMode: z.boolean().optional(),
  reducedMotion: z.boolean().optional(),
  performanceMode: z.boolean().optional(),
  sidebarCollapsed: z.boolean().optional(),
  keybindings: KeybindingsMapSchema.optional(),
  profileOverrides: z.record(z.string().min(1).max(128), ProfileOverrideSchema).optional(),
  quake: QuakeSettingsSchema.partial().optional(),
  windowsShell: WindowsShellSettingsSchema.partial().optional(),
  intellisense: IntelliSenseSettingsSchema.partial().optional(),
  terminal: TerminalSettingsSchema.partial().optional(),
});

export type PartialUserSettings = z.infer<typeof PartialUserSettingsSchema>;

export const PtyCreateRequestSchema = z.object({
  profileId: z.string().min(1).max(128).optional(),
  cwd: z.string().max(1024).optional(),
  cols: z.number().int().min(10).max(500).default(100),
  rows: z.number().int().min(4).max(200).default(30),
  shellIntegration: z.boolean().optional(),
  command: z.array(z.string().max(512)).max(64).optional(),
});

export const PtyWriteRequestSchema = z.object({
  sessionId: z.string().min(1).max(128),
  data: z.string().max(65536),
});

export const PtyResizeRequestSchema = z.object({
  sessionId: z.string().min(1).max(128),
  cols: z.number().int().min(10).max(500),
  rows: z.number().int().min(4).max(200),
});

export const PtyKillRequestSchema = z.object({
  sessionId: z.string().min(1).max(128),
});

export const PtyAckRequestSchema = z.object({
  sessionId: z.string().min(1).max(128),
  bytes: z.number().int().min(0).max(10_000_000),
});

export const OpenExternalUrlSchema = z.object({
  url: z.string().min(1).max(2048),
});

export const ClipboardWriteSchema = z.object({
  text: z.string().max(1_000_000),
});

export const OpenLocalPathSchema = z.object({
  targetPath: z.string().min(1).max(1024),
  cwd: z.string().max(1024).optional(),
  revealInFolder: z.boolean().optional(),
});

export const ExportBufferSchema = z.object({
  defaultFileName: z.string().min(1).max(128).default('termi-buffer.log'),
  content: z.string().max(10_000_000),
});

export const WindowCreateRequestSchema = z.object({
  name: z.string().max(64).optional(),
  profileId: z.string().max(128).optional(),
  cwd: z.string().max(1024).optional(),
  isQuake: z.boolean().optional(),
});

export const WindowRenameRequestSchema = z.object({
  name: z.string().max(64),
});

export const WindowProgressRequestSchema = z.object({
  state: z.enum(['none', 'normal', 'error', 'indeterminate', 'paused']),
  value: z.number().min(0).max(100).default(0),
});

export const WindowTransferTabRequestSchema = z.object({
  targetWindowId: z.union([z.literal('new'), z.number().int().positive()]),
  tab: z.object({
    id: z.string().min(1).max(128),
    title: z.string().min(1).max(128),
    customTitle: z.boolean().optional(),
    tabColor: z.string().nullable().optional(),
    root: z.unknown(),
    activePaneId: z.string().min(1).max(128),
    zoomedPaneId: z.string().nullable().optional(),
    broadcastInput: z.boolean().optional(),
    createdAt: z.number(),
  }),
  sessions: z.record(z.string(), z.unknown()),
  bufferSnapshots: z.record(z.string(), z.string().max(200_000)).optional(),
});

export const LaunchElevatedRequestSchema = z.object({
  profileId: z.string().min(1).max(128).optional(),
  cwd: z.string().max(1024).optional(),
});

export const WindowsShellToggleSchema = z.object({
  enabled: z.boolean(),
});

export const RawSettingsJsonSaveSchema = z.object({
  rawJson: z.string().min(2).max(200_000),
});

export const BackgroundImageReadSchema = z.object({
  imagePath: z.string().min(1).max(1024),
});

export const ThemeImportRequestSchema = z.object({
  rawJson: z.string().min(2).max(100_000),
});

export const ThemeIdRequestSchema = z.object({
  themeId: z.string().min(1).max(64),
});

const PersistedPaneNodeSchema: z.ZodType<unknown> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('leaf'),
      id: z.string().min(1).max(128),
      profileId: z.string().min(1).max(128),
      cwd: z.string().max(1024),
      readOnly: z.boolean().optional(),
      bufferSnapshot: z.array(z.string().max(1024)).max(500).optional(),
    }),
    z.object({
      type: z.literal('split'),
      id: z.string().min(1).max(128),
      direction: z.enum(['horizontal', 'vertical']),
      ratio: z.number().min(0.15).max(0.85),
      first: PersistedPaneNodeSchema,
      second: PersistedPaneNodeSchema,
    }),
  ])
);

export const PersistedWorkspaceLayoutSchema = z.object({
  schemaVersion: z.literal(1),
  savedAt: z.number(),
  activeTabId: z.string().nullable(),
  tabs: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        title: z.string().min(1).max(128),
        customTitle: z.boolean().optional(),
        tabColor: z.string().nullable().optional(),
        root: PersistedPaneNodeSchema,
        activePaneId: z.string().min(1).max(128),
      })
    )
    .max(32),
});

export const DynamicSpecIndexRequestSchema = z.object({
  commandName: z.string().min(1).max(48).optional(),
  includePowerShellCmdlets: z.boolean().optional(),
  force: z.boolean().optional(),
});

export const SignedSpecBundleSyncSchema = z.object({
  url: z.string().min(8).max(2048),
  expectedSha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
});

export const IntelliSenseQueryRequestSchema = z.object({
  sessionId: z.string().min(1).max(128),
  requestId: z.string().min(1).max(128),
  sequenceId: z.number().int().min(0),
  commandLine: z.string().max(4096),
  cursorIndex: z.number().int().min(0).max(4096),
  triggerKind: z.enum(['invoked', 'character']).default('character'),
  triggerCharacter: z.string().max(8).optional(),
});

export const IntelliSenseRecordHistorySchema = z.object({
  sessionId: z.string().min(1).max(128),
  commandLine: z.string().min(1).max(4096),
  cwd: z.string().max(1024).optional(),
});

export const IPC_CHANNELS = {
  APP_GET_INFO: 'termi:app:getInfo',
  APP_OPEN_EXTERNAL: 'termi:app:openExternal',
  APP_CLIPBOARD_READ: 'termi:app:clipboardRead',
  APP_CLIPBOARD_WRITE: 'termi:app:clipboardWrite',
  APP_OPEN_LOCAL_PATH: 'termi:app:openLocalPath',
  APP_EXPORT_BUFFER: 'termi:app:exportBuffer',
  APP_LAUNCH_ELEVATED: 'termi:app:launchElevated',
  APP_PICK_BACKGROUND_IMAGE: 'termi:app:pickBackgroundImage',
  APP_GET_BACKGROUND_IMAGE_DATA: 'termi:app:getBackgroundImageData',
  WINDOW_MINIMIZE: 'termi:window:minimize',
  WINDOW_MAXIMIZE_TOGGLE: 'termi:window:maximizeToggle',
  WINDOW_CLOSE: 'termi:window:close',
  WINDOW_IS_MAXIMIZED: 'termi:window:isMaximized',
  WINDOW_GET_CONTEXT: 'termi:window:getContext',
  WINDOW_CREATE: 'termi:window:create',
  WINDOW_LIST: 'termi:window:list',
  WINDOW_RENAME: 'termi:window:rename',
  WINDOW_SET_PROGRESS: 'termi:window:setProgress',
  WINDOW_TRANSFER_TAB: 'termi:window:transferTab',
  WINDOW_TOGGLE_QUAKE: 'termi:window:toggleQuake',
  WIN_SHELL_GET_STATUS: 'termi:winShell:getStatus',
  WIN_SHELL_SET_CONTEXT_MENU: 'termi:winShell:setContextMenu',
  WIN_SHELL_SET_CLI_SHIM: 'termi:winShell:setCliShim',
  WIN_SHELL_OPEN_DEFAULT_TERMINAL_SETTINGS: 'termi:winShell:openDefaultTerminalSettings',
  SHELLS_DISCOVER: 'termi:shells:discover',
  PTY_CREATE: 'termi:pty:create',
  PTY_WRITE: 'termi:pty:write',
  PTY_RESIZE: 'termi:pty:resize',
  PTY_KILL: 'termi:pty:kill',
  PTY_ACK: 'termi:pty:ack',
  PTY_LIST: 'termi:pty:list',
  SETTINGS_GET: 'termi:settings:get',
  SETTINGS_UPDATE: 'termi:settings:update',
  SETTINGS_RESET: 'termi:settings:reset',
  SETTINGS_GET_RAW_JSON: 'termi:settings:getRawJson',
  SETTINGS_SAVE_RAW_JSON: 'termi:settings:saveRawJson',
  THEMES_LIST: 'termi:themes:list',
  THEMES_IMPORT: 'termi:themes:import',
  THEMES_EXPORT: 'termi:themes:export',
  THEMES_DELETE: 'termi:themes:delete',
  WORKSPACE_GET_LAYOUT: 'termi:workspace:getLayout',
  WORKSPACE_SAVE_LAYOUT: 'termi:workspace:saveLayout',
  SECURITY_GET_STATUS: 'termi:security:getStatus',
  DIAGNOSTICS_GET_METRICS: 'termi:diagnostics:getMetrics',
  INTELLISENSE_QUERY: 'termi:intellisense:query',
  INTELLISENSE_CLEAR_HISTORY: 'termi:intellisense:clearHistory',
  INTELLISENSE_GET_METRICS: 'termi:intellisense:getMetrics',
  INTELLISENSE_DYNAMIC_STATUS: 'termi:intellisense:dynamicStatus',
  INTELLISENSE_INDEX_LOCAL_SPECS: 'termi:intellisense:indexLocalSpecs',
  INTELLISENSE_SYNC_SPEC_BUNDLE: 'termi:intellisense:syncSpecBundle',
  // Main -> Renderer push events
  EVT_PTY_DATA: 'termi:evt:pty:data',
  EVT_PTY_EXIT: 'termi:evt:pty:exit',
  EVT_PTY_META: 'termi:evt:pty:meta',
  EVT_SYSTEM_THEME: 'termi:evt:app:systemTheme',
  EVT_WINDOW_MAXIMIZED: 'termi:evt:window:maximized',
  EVT_CLI_ACTION: 'termi:evt:cli:action',
  EVT_TAB_TRANSFERRED_IN: 'termi:evt:window:tabTransferredIn',
  EVT_SETTINGS_SYNC: 'termi:evt:settings:sync',
  EVT_WINDOW_LIST_CHANGED: 'termi:evt:window:listChanged',
} as const;

export const ImportedThemeOutputSchema = TermiThemeSchema;
