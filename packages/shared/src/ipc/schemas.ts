import { z } from 'zod';
import { TermiThemeSchema } from '../themes/schema.js';

export const AppearanceModeSchema = z.enum(['system', 'dark', 'light']);

export const LocaleSchema = z.enum(['en', 'vi']);
export type AppLocale = z.infer<typeof LocaleSchema>;

export const IntelliSenseModeSchema = z.enum(['off', 'basic', 'smart']);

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

export const UserSettingsSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  locale: LocaleSchema.default('en'),
  appearanceMode: AppearanceModeSchema.default('dark'),
  themeId: z.string().min(1).max(64).default('graphite-glass'),
  darkThemeId: z.string().min(1).max(64).default('graphite-glass'),
  lightThemeId: z.string().min(1).max(64).default('porcelain-light'),
  cleanMode: z.boolean().default(false),
  focusMode: z.boolean().default(false),
  reducedMotion: z.boolean().default(false),
  performanceMode: z.boolean().default(false),
  sidebarCollapsed: z.boolean().default(false),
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
  terminal: z.object({
    fontFamily: z.string().min(1).max(160).default('Cascadia Code, JetBrains Mono, Consolas, monospace'),
    fontSize: z.number().min(10).max(28).default(13.5),
    lineHeight: z.number().min(1.0).max(1.8).default(1.32),
    cursorStyle: z.enum(['bar', 'block', 'underline']).default('bar'),
    cursorBlink: z.boolean().default(true),
    scrollback: z.number().int().min(500).max(50000).default(5000),
    opacity: z.number().min(0.72).max(1.0).default(0.96),
    rendererPreference: z.enum(['auto', 'webgl', 'dom']).default('auto'),
    copyOnSelect: z.boolean().default(false),
    defaultProfileId: z.string().max(128).nullable().default(null),
    defaultCwd: z.string().max(512).default(''),
    shellIntegrationEnabled: z.boolean().default(true),
    restoreLayoutOnLaunch: z.boolean().default(true),
  }),
});

export type UserSettings = z.infer<typeof UserSettingsSchema>;

export const DEFAULT_USER_SETTINGS: UserSettings = UserSettingsSchema.parse({
  schemaVersion: 1,
  locale: 'en',
  appearanceMode: 'dark',
  themeId: 'graphite-glass',
  darkThemeId: 'graphite-glass',
  lightThemeId: 'porcelain-light',
  cleanMode: false,
  focusMode: false,
  reducedMotion: false,
  performanceMode: false,
  sidebarCollapsed: false,
  intellisense: {
    mode: 'smart',
    showPopup: true,
    showGhostText: true,
    showDocumentation: true,
    contextualSuggestions: true,
    historySuggestions: true,
    triggerOnTyping: true,
    maxSuggestions: 12,
  },
  terminal: {
    fontFamily: 'Cascadia Code, JetBrains Mono, Consolas, monospace',
    fontSize: 13.5,
    lineHeight: 1.32,
    cursorStyle: 'bar',
    cursorBlink: true,
    scrollback: 5000,
    opacity: 0.96,
    rendererPreference: 'auto',
    copyOnSelect: false,
    defaultProfileId: null,
    defaultCwd: '',
    shellIntegrationEnabled: true,
    restoreLayoutOnLaunch: true,
  },
});

export const PartialUserSettingsSchema = z.object({
  locale: LocaleSchema.optional(),
  appearanceMode: AppearanceModeSchema.optional(),
  themeId: z.string().min(1).max(64).optional(),
  darkThemeId: z.string().min(1).max(64).optional(),
  lightThemeId: z.string().min(1).max(64).optional(),
  cleanMode: z.boolean().optional(),
  focusMode: z.boolean().optional(),
  reducedMotion: z.boolean().optional(),
  performanceMode: z.boolean().optional(),
  sidebarCollapsed: z.boolean().optional(),
  intellisense: z
    .object({
      mode: IntelliSenseModeSchema.optional(),
      showPopup: z.boolean().optional(),
      showGhostText: z.boolean().optional(),
      showDocumentation: z.boolean().optional(),
      contextualSuggestions: z.boolean().optional(),
      historySuggestions: z.boolean().optional(),
      triggerOnTyping: z.boolean().optional(),
      maxSuggestions: z.number().int().min(5).max(30).optional(),
    })
    .optional(),
  terminal: z
    .object({
      fontFamily: z.string().min(1).max(160).optional(),
      fontSize: z.number().min(10).max(28).optional(),
      lineHeight: z.number().min(1.0).max(1.8).optional(),
      cursorStyle: z.enum(['bar', 'block', 'underline']).optional(),
      cursorBlink: z.boolean().optional(),
      scrollback: z.number().int().min(500).max(50000).optional(),
      opacity: z.number().min(0.72).max(1.0).optional(),
      rendererPreference: z.enum(['auto', 'webgl', 'dom']).optional(),
      copyOnSelect: z.boolean().optional(),
      defaultProfileId: z.string().max(128).nullable().optional(),
      defaultCwd: z.string().max(512).optional(),
      shellIntegrationEnabled: z.boolean().optional(),
      restoreLayoutOnLaunch: z.boolean().optional(),
    })
    .optional(),
});

export type PartialUserSettings = z.infer<typeof PartialUserSettingsSchema>;

export const PtyCreateRequestSchema = z.object({
  profileId: z.string().min(1).max(128).optional(),
  cwd: z.string().max(1024).optional(),
  cols: z.number().int().min(10).max(500).default(100),
  rows: z.number().int().min(4).max(200).default(30),
  shellIntegration: z.boolean().optional(),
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
        root: PersistedPaneNodeSchema,
        activePaneId: z.string().min(1).max(128),
      })
    )
    .max(32),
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
  WINDOW_MINIMIZE: 'termi:window:minimize',
  WINDOW_MAXIMIZE_TOGGLE: 'termi:window:maximizeToggle',
  WINDOW_CLOSE: 'termi:window:close',
  WINDOW_IS_MAXIMIZED: 'termi:window:isMaximized',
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
  // Main -> Renderer push events
  EVT_PTY_DATA: 'termi:evt:pty:data',
  EVT_PTY_EXIT: 'termi:evt:pty:exit',
  EVT_PTY_META: 'termi:evt:pty:meta',
  EVT_SYSTEM_THEME: 'termi:evt:app:systemTheme',
  EVT_WINDOW_MAXIMIZED: 'termi:evt:window:maximized',
} as const;

export const ImportedThemeOutputSchema = TermiThemeSchema;
