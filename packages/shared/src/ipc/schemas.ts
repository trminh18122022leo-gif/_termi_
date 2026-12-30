import { z } from 'zod';
import { TermiThemeSchema } from '../themes/schema.js';
import { KeybindingsMapSchema } from '../keybindings/registry.js';

export const AppearanceModeSchema = z.enum(['system', 'dark', 'light']);
export const LocaleSchema = z.enum(['en', 'vi']);
export type AppLocale = z.infer<typeof LocaleSchema>;

export const UiDensitySchema = z.enum(['compact', 'comfortable', 'spacious']);
export const MotionLevelSchema = z.enum(['full', 'subtle', 'off']);
export const TabLayoutSchema = z.enum(['horizontal', 'vertical']);
export const CursorTrailPresetSchema = z.enum(['off', 'warp', 'sweep', 'tail', 'ripple']);

export const ScheduledAppearanceSchema = z.object({
  enabled: z.boolean().default(false),
  lightStartHour: z.number().int().min(0).max(23).default(7),
  darkStartHour: z.number().int().min(0).max(23).default(19),
});

export const AmbientBackdropSchema = z.object({
  type: z.enum(['none', 'image', 'video']).default('none'),
  path: z.string().max(1024).nullable().default(null),
  scrimOpacity: z.number().min(0.55).max(0.96).default(0.78),
  blurPx: z.number().min(0).max(24).default(0),
});

export const AmbientSettingsSchema = z.object({
  uiDensity: UiDensitySchema.default('comfortable'),
  motionLevel: MotionLevelSchema.default('subtle'),
  tabLayout: TabLayoutSchema.default('horizontal'),
  zenMode: z.boolean().default(false),
  contextTinting: z.boolean().default(true),
  unfocusedPaneDim: z.number().min(0).max(0.55).default(0.22),
  cursorTrail: CursorTrailPresetSchema.default('off'),
  pauseOnBattery: z.boolean().default(true),
  pauseWhenUnfocused: z.boolean().default(true),
  scheduledAppearance: ScheduledAppearanceSchema.default({
    enabled: false,
    lightStartHour: 7,
    darkStartHour: 19,
  }),
  backdrop: AmbientBackdropSchema.default({
    type: 'none',
    path: null,
    scrimOpacity: 0.78,
    blurPx: 0,
  }),
});

export type AmbientSettings = z.infer<typeof AmbientSettingsSchema>;

const DEFAULT_AMBIENT_SETTINGS: AmbientSettings = AmbientSettingsSchema.parse({});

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
  terminalMode: z.enum(['stream', 'blocks']).optional(),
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

export const UpdateSettingsSchema = z.object({
  autoCheck: z.boolean().default(false),
});

export const TerminalSettingsSchema = z.object({
  fontFamily: z.string().min(1).max(160).default('Cascadia Code, JetBrains Mono, Consolas, monospace'),
  fontSize: z.number().min(10).max(28).default(13.5),
  fontWeight: z.enum(['normal', '500', '600', 'bold']).default('normal'),
  fontLigatures: z.boolean().default(true),
  sixelImages: z.boolean().default(true),
  suspendHiddenTabRendering: z.boolean().default(true),
  kittyKeyboardProtocol: z.boolean().default(true),
  osc52ReadPolicy: z.enum(['deny', 'ask']).default('deny'),
  osc52WritePolicy: z.enum(['focused-only', 'deny']).default('focused-only'),
  osc7501TrustMode: z.enum(['local-only', 'allow-remote', 'off']).default('local-only'),
  blockDangerousQueries: z.boolean().default(true),
  deepPsReadLineSync: z.boolean().default(false),
  keepPreWarmedInTray: z.boolean().default(false),
  keepSessionsAliveOnQuit: z.boolean().default(false),
  keepSessionsPrompted: z.boolean().default(false),
  backgroundHostIdleTtlMinutes: z.number().int().min(1).max(1440).default(30),
  backgroundHostIdleTtlMs: z.number().int().min(1000).max(86_400_000).optional(),
  crashRecoveryTtlMs: z.number().int().min(1000).max(3_600_000).default(300_000),
  defaultTerminalMode: z.enum(['stream', 'blocks']).default('stream'),
  durableSessions: z.boolean().default(true),
  aiAgentNotifications: z.boolean().default(false),
  aiAgentNotificationPrivacy: z.boolean().default(true),
  aiAgentNotifyOnError: z.boolean().default(true),
  lineHeight: z.number().min(1.0).max(1.8).default(1.32),
  padding: z.number().int().min(0).max(32).default(8),
  cursorStyle: z.enum(['bar', 'block', 'underline']).default('bar'),
  cursorBlink: z.boolean().default(true),
  scrollback: z.number().int().min(500).max(50000).default(5000),
  opacity: z.number().min(0.72).max(1.0).default(0.96),
  rendererPreference: z.enum(['auto', 'webgl', 'wasm', 'dom']).default('auto'),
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
  // Accept v0.1.0 (schemaVersion: 1) seamlessly and normalize to v2
  schemaVersion: z.union([z.literal(1), z.literal(2)]).default(2).transform(() => 2 as const),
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
  ambient: AmbientSettingsSchema.default(DEFAULT_AMBIENT_SETTINGS),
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
  updates: UpdateSettingsSchema.default({
    autoCheck: false,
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
    suspendHiddenTabRendering: true,
    kittyKeyboardProtocol: true,
    osc52ReadPolicy: 'deny',
    osc52WritePolicy: 'focused-only',
    osc7501TrustMode: 'local-only',
    blockDangerousQueries: true,
    deepPsReadLineSync: false,
    keepPreWarmedInTray: false,
    keepSessionsAliveOnQuit: false,
    keepSessionsPrompted: false,
    backgroundHostIdleTtlMinutes: 30,
    crashRecoveryTtlMs: 300_000,
    defaultTerminalMode: 'stream',
    durableSessions: true,
    aiAgentNotifications: false,
    aiAgentNotificationPrivacy: true,
    aiAgentNotifyOnError: true,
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
  mcpGateway: z
    .object({
      enabled: z.boolean().default(false),
      port: z.number().int().min(0).max(65535).default(0),
      persistTokenWithSafeStorage: z.boolean().default(false),
      approvalTimeoutMs: z.number().int().min(5_000).max(300_000).default(60_000),
    })
    .default({
      enabled: false,
      port: 0,
      persistTokenWithSafeStorage: false,
      approvalTimeoutMs: 60_000,
    }),
});

export type UserSettings = z.infer<typeof UserSettingsSchema>;

export const DEFAULT_USER_SETTINGS: UserSettings = UserSettingsSchema.parse({
  schemaVersion: 2,
});

/**
 * Seamlessly migrates persisted v0.1.0 (`schemaVersion: 1`) user settings to v0.2.0 (`schemaVersion: 2`)
 * while preserving every existing theme, font, IntelliSense, and profile preference.
 */
export function migrateUserSettings(raw: unknown): UserSettings {
  if (!raw || typeof raw !== 'object') {
    return UserSettingsSchema.parse({ schemaVersion: 2 });
  }
  const obj = { ...(raw as Record<string, unknown>) };
  if (obj.schemaVersion === 1 || obj.schemaVersion === undefined) {
    obj.schemaVersion = 2;
    if (obj.ambient === undefined) {
      obj.ambient = {
        ...DEFAULT_AMBIENT_SETTINGS,
        motionLevel: obj.reducedMotion ? 'off' : 'subtle',
      };
    }
  }
  const parsed = UserSettingsSchema.safeParse(obj);
  if (parsed.success) return parsed.data;
  return UserSettingsSchema.parse({ schemaVersion: 2 });
}

export const PartialAmbientSettingsSchema = z.object({
  uiDensity: UiDensitySchema.optional(),
  motionLevel: MotionLevelSchema.optional(),
  tabLayout: TabLayoutSchema.optional(),
  zenMode: z.boolean().optional(),
  contextTinting: z.boolean().optional(),
  unfocusedPaneDim: z.number().min(0).max(0.55).optional(),
  cursorTrail: CursorTrailPresetSchema.optional(),
  pauseOnBattery: z.boolean().optional(),
  pauseWhenUnfocused: z.boolean().optional(),
  scheduledAppearance: ScheduledAppearanceSchema.partial().optional(),
  backdrop: AmbientBackdropSchema.partial().optional(),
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
  ambient: PartialAmbientSettingsSchema.optional(),
  quake: QuakeSettingsSchema.partial().optional(),
  windowsShell: WindowsShellSettingsSchema.partial().optional(),
  updates: UpdateSettingsSchema.partial().optional(),
  intellisense: IntelliSenseSettingsSchema.partial().optional(),
  terminal: TerminalSettingsSchema.partial().optional(),
  mcpGateway: z
    .object({
      enabled: z.boolean().optional(),
      port: z.number().int().min(0).max(65535).optional(),
      persistTokenWithSafeStorage: z.boolean().optional(),
      approvalTimeoutMs: z.number().int().min(5_000).max(300_000).optional(),
    })
    .optional(),
});

export type PartialUserSettings = z.infer<typeof PartialUserSettingsSchema>;

export const SshEnvTagSchema = z.enum(['prod', 'staging', 'dev', 'default']);
export const SshConnectionStateSchema = z.enum(['connected', 'degraded', 'reconnecting', 'offline']);

export const SshSessionContextSchema = z.object({
  host: z.string().min(1).max(260),
  hostName: z.string().max(260).optional(),
  user: z.string().max(128).optional(),
  port: z.string().max(16).optional(),
  identityFile: z.string().max(512).optional(),
  knownHostsFile: z.string().max(512).optional(),
  tag: SshEnvTagSchema.default('default'),
  folder: z.string().max(64).optional(),
  tmuxAttach: z.boolean().optional(),
  connectionState: SshConnectionStateSchema.default('connected'),
  reconnectAttempts: z.number().int().min(0).default(0),
});

export const PtyCreateRequestSchema = z.object({
  profileId: z.string().min(1).max(128).optional(),
  cwd: z.string().max(1024).optional(),
  cols: z.number().int().min(10).max(500).default(100),
  rows: z.number().int().min(4).max(200).default(30),
  shellIntegration: z.boolean().optional(),
  command: z.array(z.string().max(512)).max(64).optional(),
  sshContext: SshSessionContextSchema.optional(),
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

export const ClipboardReadSchema = z.object({
  source: z.enum(['user', 'osc52']),
});

export const ClipboardWriteSchema = z.object({
  text: z.string().max(1_000_000),
  requireFocused: z.boolean().optional(),
  source: z.enum(['user', 'osc52']),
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

export const ThemePackImportSchema = z.object({
  rawJson: z.string().min(2).max(150_000),
});

export const AmbientMediaReadSchema = z.object({
  mediaPath: z.string().min(1).max(1024),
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

export const ProjectWorkspacePresetSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(100),
  projectDir: z.string().max(1024),
  createdAt: z.number(),
  tabs: PersistedWorkspaceLayoutSchema.shape.tabs,
  startupCommands: z
    .array(
      z.object({
        tabIndex: z.number().int().min(0).max(31),
        paneIndex: z.number().int().min(0).max(15),
        command: z.string().min(1).max(1024),
      })
    )
    .max(16)
    .optional(),
});

export type ProjectWorkspacePreset = z.infer<typeof ProjectWorkspacePresetSchema>;

export const AppNotifyRequestSchema = z.object({
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(360),
  sessionId: z.string().min(1).max(128).optional(),
  sessionLabel: z.string().max(80).optional(),
  status: z.enum(['idle', 'running', 'waiting_input', 'done', 'error']).optional(),
  source: z.enum(['osc7501', 'heuristic']).optional(),
  detailMessage: z.string().max(240).optional(),
});

export const PtyReattachRequestSchema = z.object({
  sessionId: z.string().min(1).max(128),
  fromSeq: z.number().int().min(0).optional(),
  maxLines: z.number().int().min(10).max(5000).optional(),
});

export const QuitPolicyChoiceSchema = z.object({
  action: z.enum(['quit-all', 'keep-background', 'cancel']),
  rememberChoice: z.boolean().default(false),
});

export const McpAgentRoleSchema = z.enum([
  'read-only',
  'create-session',
  'write-with-approval',
  'write-trusted',
]);
export type McpAgentRole = z.infer<typeof McpAgentRoleSchema>;

export const McpGatewaySettingsSchema = z.object({
  enabled: z.boolean().default(false),
  port: z.number().int().min(0).max(65535).default(0),
  persistTokenWithSafeStorage: z.boolean().default(false),
  approvalTimeoutMs: z.number().int().min(5_000).max(300_000).default(60_000),
});
export type McpGatewaySettings = z.infer<typeof McpGatewaySettingsSchema>;

export const McpGatewaySetEnabledSchema = z.object({
  enabled: z.boolean(),
  port: z.number().int().min(0).max(65535).optional(),
  persistTokenWithSafeStorage: z.boolean().optional(),
  approvalTimeoutMs: z.number().int().min(5_000).max(300_000).optional(),
});

export const McpGatewayUpsertAgentSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  name: z.string().min(1).max(80),
  role: McpAgentRoleSchema,
});

export const McpGatewayDeleteAgentSchema = z.object({
  agentId: z.string().min(1).max(64),
});

export const McpGatewayRotateTokenSchema = z.object({
  agentId: z.string().min(1).max(64).optional(),
});

export const McpGatewayResolveApprovalSchema = z.object({
  approvalId: z.string().min(1).max(128),
  decision: z.enum(['approve', 'reject']),
  approvalToken: z.string().min(8).max(128).optional(),
  expectedCommand: z.string().max(8192).optional(),
  expectedSessionId: z.string().min(1).max(128).optional(),
});

export const IntelliSenseQueryHistorySchema = z.object({
  query: z.string().max(200).optional(),
  cwd: z.string().max(1024).optional(),
  status: z.enum(['all', 'success', 'failed']).optional(),
  minDurationMs: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional(),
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
  APP_GET_POWER_STATE: 'termi:app:getPowerState',
  APP_PICK_AMBIENT_MEDIA: 'termi:app:pickAmbientMedia',
  APP_GET_AMBIENT_MEDIA_DATA: 'termi:app:getAmbientMediaData',
  APP_NOTIFY: 'termi:app:notify',
  APP_RESOLVE_QUIT_POLICY: 'termi:app:resolveQuitPolicy',
  APP_QUIT_COMPLETELY: 'termi:app:quitCompletely',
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
  PTY_REATTACH: 'termi:pty:reattach',
  PTY_HOST_GET_STATUS: 'termi:pty:hostGetStatus',
  MCP_GATEWAY_GET_STATE: 'termi:mcpGateway:getState',
  MCP_GATEWAY_SET_ENABLED: 'termi:mcpGateway:setEnabled',
  MCP_GATEWAY_ROTATE_TOKEN: 'termi:mcpGateway:rotateToken',
  MCP_GATEWAY_UPSERT_AGENT: 'termi:mcpGateway:upsertAgent',
  MCP_GATEWAY_DELETE_AGENT: 'termi:mcpGateway:deleteAgent',
  MCP_GATEWAY_RESOLVE_APPROVAL: 'termi:mcpGateway:resolveApproval',
  MCP_GATEWAY_GET_AUDIT: 'termi:mcpGateway:getAudit',
  MCP_GATEWAY_CLEAR_AUDIT: 'termi:mcpGateway:clearAudit',
  CONN_GET_STATE: 'termi:conn:getState',
  CONN_UPSERT_GROUP: 'termi:conn:upsertGroup',
  CONN_DELETE_GROUP: 'termi:conn:deleteGroup',
  CONN_UPSERT_IDENTITY: 'termi:conn:upsertIdentity',
  CONN_DELETE_IDENTITY: 'termi:conn:deleteIdentity',
  CONN_UPSERT_HOST: 'termi:conn:upsertHost',
  CONN_DELETE_HOST: 'termi:conn:deleteHost',
  CONN_BULK_ACTION: 'termi:conn:bulkAction',
  CONN_RESOLVE_HOST: 'termi:conn:resolveHost',
  CONN_IMPORT_PICK_FILE: 'termi:conn:importPickFile',
  CONN_IMPORT_PREVIEW: 'termi:conn:importPreview',
  CONN_IMPORT_APPLY: 'termi:conn:importApply',
  CONN_PROBE_FIDO2: 'termi:conn:probeFido2',
  CONN_INSPECT_CERT: 'termi:conn:inspectCert',
  CONN_FIDO2_KEYGEN_PREVIEW: 'termi:conn:fido2KeygenPreview',
  CONN_FIDO2_KEYGEN_EXECUTE: 'termi:conn:fido2KeygenExecute',
  CONN_PREPARE_SSH_LAUNCH: 'termi:conn:prepareSshLaunch',
  CONN_RELEASE_SSH_RUNTIME: 'termi:conn:releaseSshRuntime',
  PF_GET_STATE: 'termi:pf:getState',
  PF_UPSERT_RULE: 'termi:pf:upsertRule',
  PF_DELETE_RULE: 'termi:pf:deleteRule',
  PF_START: 'termi:pf:start',
  PF_STOP: 'termi:pf:stop',
  SFTP_DUAL_GET_STATE: 'termi:sftpDual:getState',
  SFTP_DUAL_LIST_LOCAL: 'termi:sftpDual:listLocal',
  SFTP_DUAL_LIST_REMOTE: 'termi:sftpDual:listRemote',
  SFTP_DUAL_MKDIR: 'termi:sftpDual:mkdir',
  SFTP_DUAL_RENAME: 'termi:sftpDual:rename',
  SFTP_DUAL_DELETE: 'termi:sftpDual:delete',
  SFTP_DUAL_ENQUEUE_TRANSFER: 'termi:sftpDual:enqueueTransfer',
  SFTP_DUAL_TRANSFER_ACTION: 'termi:sftpDual:transferAction',
  SFTP_DUAL_EDIT_OPEN: 'termi:sftpDual:editOpen',
  SFTP_DUAL_EDIT_UPLOAD: 'termi:sftpDual:editUpload',
  SFTP_DUAL_EDIT_RELOAD: 'termi:sftpDual:editReload',
  SFTP_DUAL_EDIT_CLOSE: 'termi:sftpDual:editClose',
  LOG_GET_STATE: 'termi:log:getState',
  LOG_UPDATE_CONFIG: 'termi:log:updateConfig',
  LOG_SET_SESSION_LOGGING: 'termi:log:setSessionLogging',
  LOG_READ: 'termi:log:read',
  LOG_SEARCH: 'termi:log:search',
  LOG_ADD_BOOKMARK: 'termi:log:addBookmark',
  LOG_REMOVE_BOOKMARK: 'termi:log:removeBookmark',
  LOG_CLEAR: 'termi:log:clear',
  LOG_ENFORCE_RETENTION: 'termi:log:enforceRetention',
  ZERO_SECRET_GET_STATUS: 'termi:zeroSecret:getStatus',
  ZERO_SECRET_SET_GLOBAL_MODE: 'termi:zeroSecret:setGlobalMode',
  ZERO_SECRET_PROBE_PROVIDERS: 'termi:zeroSecret:probeProviders',
  ZERO_SECRET_TEST_REFERENCE: 'termi:zeroSecret:testReference',
  GIT_SYNC_GET_STATUS: 'termi:gitSync:getStatus',
  GIT_SYNC_UPDATE_CONFIG: 'termi:gitSync:updateConfig',
  GIT_SYNC_CHECK_REMOTE: 'termi:gitSync:checkRemote',
  GIT_SYNC_RUN: 'termi:gitSync:run',
  GIT_SYNC_RESOLVE_CONFLICT: 'termi:gitSync:resolveConflict',
  GIT_SYNC_LIST_HISTORY: 'termi:gitSync:listHistory',
  GIT_SYNC_RESTORE_COMMIT: 'termi:gitSync:restoreCommit',
  INFRA_DISCOVER: 'termi:infra:discover',
  INFRA_CONTAINER_BULK_ACTION: 'termi:infra:containerBulkAction',
  INFRA_OPEN_VSCODE: 'termi:infra:openVsCode',
  RAW_SHELL_LIST_DIR: 'termi:rawShell:listDir',
  RAW_SHELL_MKDIR: 'termi:rawShell:mkdir',
  RAW_SHELL_RENAME: 'termi:rawShell:rename',
  RAW_SHELL_DELETE: 'termi:rawShell:delete',
  RAW_SHELL_UPLOAD: 'termi:rawShell:upload',
  RAW_SHELL_DOWNLOAD: 'termi:rawShell:download',
  RAW_SHELL_PICK_UPLOAD_FILE: 'termi:rawShell:pickUploadFile',
  RAW_SHELL_PICK_DOWNLOAD_DEST: 'termi:rawShell:pickDownloadDest',
  PATH_SCRIPTS_GET_CONFIG: 'termi:pathScripts:getConfig',
  PATH_SCRIPTS_UPDATE_CONFIG: 'termi:pathScripts:updateConfig',
  PATH_SCRIPTS_UPSERT: 'termi:pathScripts:upsert',
  PATH_SCRIPTS_DELETE: 'termi:pathScripts:delete',
  SETTINGS_GET: 'termi:settings:get',
  SETTINGS_UPDATE: 'termi:settings:update',
  SETTINGS_RESET: 'termi:settings:reset',
  SETTINGS_GET_RAW_JSON: 'termi:settings:getRawJson',
  SETTINGS_SAVE_RAW_JSON: 'termi:settings:saveRawJson',
  THEMES_LIST: 'termi:themes:list',
  THEMES_IMPORT: 'termi:themes:import',
  THEMES_EXPORT: 'termi:themes:export',
  THEMES_DELETE: 'termi:themes:delete',
  THEMES_EXPORT_PACK: 'termi:themes:exportPack',
  THEMES_IMPORT_PACK: 'termi:themes:importPack',
  WORKSPACE_GET_LAYOUT: 'termi:workspace:getLayout',
  WORKSPACE_SAVE_LAYOUT: 'termi:workspace:saveLayout',
  WORKSPACE_LIST_PRESETS: 'termi:workspace:listPresets',
  WORKSPACE_SAVE_PRESET: 'termi:workspace:savePreset',
  WORKSPACE_DELETE_PRESET: 'termi:workspace:deletePreset',
  SECURITY_GET_STATUS: 'termi:security:getStatus',
  UPDATER_GET_STATE: 'termi:updater:getState',
  UPDATER_CHECK: 'termi:updater:check',
  UPDATER_DOWNLOAD: 'termi:updater:download',
  UPDATER_INSTALL: 'termi:updater:install',
  DIAGNOSTICS_GET_METRICS: 'termi:diagnostics:getMetrics',
  INTELLISENSE_QUERY: 'termi:intellisense:query',
  INTELLISENSE_CLEAR_HISTORY: 'termi:intellisense:clearHistory',
  INTELLISENSE_QUERY_HISTORY: 'termi:intellisense:queryHistory',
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
  EVT_POWER_STATE: 'termi:evt:app:powerState',
  EVT_SYSTEM_RESUME: 'termi:evt:app:systemResume',
  EVT_UPDATER_STATE: 'termi:evt:updater:state',
  EVT_QUIT_PROMPT: 'termi:evt:app:quitPrompt',
  EVT_PTY_HOST_STATE: 'termi:evt:pty:hostState',
  EVT_MCP_GATEWAY_STATE: 'termi:evt:mcpGateway:state',
  EVT_PF_STATE: 'termi:evt:pf:state',
  EVT_SFTP_DUAL_STATE: 'termi:evt:sftpDual:state',
} as const;

export const ImportedThemeOutputSchema = TermiThemeSchema;

// --- Connections Vault, Keychain Identities, FIDO2/Cert & Session Logs IPC schemas ---
export const ConnProxyInputSchema = z.object({
  type: z.enum(['none', 'http', 'socks5']),
  host: z.string().max(260).default(''),
  port: z.number().int().min(1).max(65535).default(1080),
  username: z.string().max(128).optional(),
  hasPasswordSecret: z.boolean().optional(),
});

export const ConnUpsertGroupSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(80),
  parentId: z.string().max(128).nullable().optional(),
  description: z.string().max(240).optional(),
  defaults: z
    .object({
      protocol: z.enum(['ssh', 'local', 'sftp', 'wsl']).optional(),
      identityId: z.string().max(128).nullable().optional(),
      proxyJump: z.string().max(260).optional(),
      jumpHostIds: z.array(z.string().min(1).max(128)).max(8).optional(),
      forwardAgent: z.boolean().optional(),
      proxy: ConnProxyInputSchema.nullable().optional(),
      startupSnippet: z.string().max(2048).optional(),
      env: z.record(z.string().min(1).max(128), z.string().max(1024)).optional(),
      themeId: z.string().max(64).optional(),
      tag: z.enum(['prod', 'staging', 'dev', 'default']).optional(),
    })
    .optional(),
  proxyPassword: z.string().max(1024).optional(),
  clearProxyPassword: z.boolean().optional(),
});

export const ConnDeleteGroupSchema = z.object({
  groupId: z.string().min(1).max(128),
  mode: z.enum(['reparent-to-parent', 'cascade']).default('reparent-to-parent'),
});

export const ConnUpsertIdentitySchema = z.object({
  id: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(80),
  username: z.string().max(128).optional(),
  authType: z.enum(['password', 'private-key', 'fido2-sk', 'ssh-certificate', 'agent']),
  privateKeyPath: z.string().max(512).optional(),
  certificatePath: z.string().max(512).optional(),
  fido2Algorithm: z.enum(['ed25519-sk', 'ecdsa-sk']).optional(),
  fido2Resident: z.boolean().optional(),
  fido2VerifyRequired: z.boolean().optional(),
  secretStorageMode: z.enum(['safe-storage', 'zero-secret']).optional(),
  secretProvider: z.enum(['onepassword', 'bitwarden', 'keepassxc', 'wincred']).optional(),
  secretReference: z.string().max(512).optional(),
  keepassDbPath: z.string().max(512).optional(),
  notes: z.string().max(300).optional(),
  // Optional write-only secrets (encrypted via safeStorage fail-closed; never returned)
  password: z.string().max(2048).optional(),
  passphrase: z.string().max(2048).optional(),
  privateKeyContent: z.string().max(32_768).optional(),
  clearSecrets: z.boolean().optional(),
});

export const ConnDeleteIdentitySchema = z.object({
  identityId: z.string().min(1).max(128),
});

export const ConnUpsertHostSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(128),
  hostName: z.string().min(1).max(260),
  port: z.number().int().min(1).max(65535).default(22),
  groupId: z.string().max(128).nullable().optional(),
  identityId: z.string().max(128).nullable().optional(),
  protocol: z.enum(['ssh', 'local', 'sftp', 'wsl']).optional(),
  user: z.string().max(128).optional(),
  privateKeyPath: z.string().max(512).optional(),
  certificatePath: z.string().max(512).optional(),
  proxyJump: z.string().max(260).optional(),
  jumpHostIds: z.array(z.string().min(1).max(128)).max(8).optional(),
  forwardAgent: z.boolean().optional(),
  proxy: ConnProxyInputSchema.nullable().optional(),
  proxyPassword: z.string().max(1024).optional(),
  clearProxyPassword: z.boolean().optional(),
  startupSnippet: z.string().max(2048).optional(),
  env: z.record(z.string().min(1).max(128), z.string().max(1024)).optional(),
  themeId: z.string().max(64).optional(),
  tag: z.enum(['prod', 'staging', 'dev', 'default']).optional(),
  tmuxAttach: z.boolean().optional(),
  knownHostsFile: z.string().max(512).optional(),
  sessionLoggingEnabled: z.boolean().optional(),
});

export const ConnDeleteHostSchema = z.object({
  hostId: z.string().min(1).max(128),
});

export const ConnResolveHostSchema = z.object({
  hostId: z.string().min(1).max(128),
});

export const ConnBulkActionSchema = z.object({
  hostIds: z.array(z.string().min(1).max(128)).min(1).max(500),
  action: z.enum(['move-group', 'assign-identity', 'delete']),
  targetGroupId: z.string().max(128).nullable().optional(),
  targetIdentityId: z.string().max(128).nullable().optional(),
});

export const ConnImportPreviewSchema = z.object({
  format: z.enum(['ssh-config', 'known-hosts', 'putty-reg', 'putty-registry', 'mobaxterm', 'csv']),
  content: z.string().max(2_000_000).optional(),
  filePath: z.string().max(1024).optional(),
});

export const ConnImportApplySchema = z.object({
  format: z.enum(['ssh-config', 'known-hosts', 'putty-reg', 'putty-registry', 'mobaxterm', 'csv']),
  content: z.string().max(2_000_000).optional(),
  filePath: z.string().max(1024).optional(),
  overwriteDuplicates: z.boolean().optional(),
  defaultGroupId: z.string().max(128).nullable().optional(),
});

export const ConnInspectCertSchema = z.object({
  certPath: z.string().min(1).max(1024),
});

export const ConnFido2KeygenPreviewSchema = z.object({
  algorithm: z.enum(['ed25519-sk', 'ecdsa-sk']).default('ed25519-sk'),
  outputPath: z.string().min(1).max(512),
  comment: z.string().max(128).optional(),
  resident: z.boolean().optional(),
  verifyRequired: z.boolean().optional(),
});

export const ConnFido2KeygenExecuteSchema = ConnFido2KeygenPreviewSchema.extend({
  approvalToken: z.string().min(8).max(128),
});

export const LogUpdateConfigSchema = z.object({
  enabledByDefault: z.boolean().optional(),
  encryptAtRest: z.boolean().optional(),
  retentionDays: z.number().int().min(1).max(365).optional(),
  maxTotalMb: z.number().int().min(1).max(2048).optional(),
});

export const LogSetSessionLoggingSchema = z.object({
  sessionId: z.string().min(1).max(128),
  enabled: z.boolean(),
  hostId: z.string().max(128).optional(),
  hostName: z.string().max(128).optional(),
});

export const LogReadSchema = z.object({
  logId: z.string().min(1).max(128),
  offsetLine: z.number().int().min(0).optional(),
  limitLines: z.number().int().min(1).max(5000).optional(),
});

export const LogSearchSchema = z.object({
  query: z.string().min(1).max(200),
  hostId: z.string().max(128).optional(),
  maxMatches: z.number().int().min(1).max(500).optional(),
});

export const LogAddBookmarkSchema = z.object({
  logId: z.string().min(1).max(128),
  lineNumber: z.number().int().min(1),
  label: z.string().min(1).max(120),
});

export const LogRemoveBookmarkSchema = z.object({
  bookmarkId: z.string().min(1).max(128),
});

export const LogClearSchema = z.object({
  hostId: z.string().max(128).optional(),
});

// --- Port Forwarding & Interactive SSH Runtime IPC schemas ---
export const ConnPrepareSshLaunchSchema = z.object({
  hostId: z.string().min(1).max(128),
});

export const ConnReleaseSshRuntimeSchema = z.object({
  runtimeId: z.string().min(1).max(128),
});

export const PfUpsertRuleSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(80),
  hostId: z.string().min(1).max(128),
  mode: z.enum(['local', 'remote', 'dynamic']),
  bindAddress: z.string().min(1).max(128).default('127.0.0.1'),
  localPort: z.number().int().min(1).max(65535),
  remoteHost: z.string().max(260).optional(),
  remotePort: z.number().int().min(1).max(65535).optional(),
  autoReconnect: z.boolean().default(true),
  maxReconnectAttempts: z.number().int().min(1).max(10).default(5),
  linkedSessionId: z.string().max(128).nullable().optional(),
});

export const PfDeleteRuleSchema = z.object({
  ruleId: z.string().min(1).max(128),
});

export const PfStartRuleSchema = z.object({
  ruleId: z.string().min(1).max(128),
  linkedSessionId: z.string().max(128).optional(),
});

export const PfStopRuleSchema = z.object({
  ruleId: z.string().min(1).max(128),
});

// --- Dual-Pane SFTP, Resumable Queue & Remote Edit IPC schemas ---
export const SftpDualListLocalSchema = z.object({
  dirPath: z.string().max(1024).optional(),
});

export const SftpDualListRemoteSchema = z.object({
  hostId: z.string().min(1).max(128),
  remotePath: z.string().max(1024).default('.'),
});

export const SftpDualMkdirSchema = z.object({
  side: z.enum(['local', 'remote']),
  hostId: z.string().max(128).optional(),
  parentPath: z.string().min(1).max(1024),
  name: z.string().min(1).max(200),
});

export const SftpDualRenameSchema = z.object({
  side: z.enum(['local', 'remote']),
  hostId: z.string().max(128).optional(),
  oldPath: z.string().min(1).max(1024),
  newName: z.string().min(1).max(200),
});

export const SftpDualDeleteSchema = z.object({
  side: z.enum(['local', 'remote']),
  hostId: z.string().max(128).optional(),
  targetPath: z.string().min(1).max(1024),
  isDir: z.boolean().optional(),
});

export const SftpDualEnqueueTransferSchema = z.object({
  kind: z.enum(['upload', 'download', 'remote-to-remote']),
  sourceHostId: z.string().max(128).optional(),
  destHostId: z.string().max(128).optional(),
  sourcePath: z.string().min(1).max(1024),
  destDir: z.string().min(1).max(1024),
  fileName: z.string().max(240).optional(),
});

export const SftpDualTransferActionSchema = z.object({
  transferId: z.string().max(128).optional(),
  action: z.enum(['pause', 'resume', 'retry', 'cancel', 'clear-finished']),
});

export const SftpDualEditOpenSchema = z.object({
  hostId: z.string().min(1).max(128),
  remotePath: z.string().min(1).max(1024),
  editor: z.enum(['default', 'vscode', 'notepadpp']).default('default'),
  launchEditor: z.boolean().optional(),
});

export const SftpDualEditUploadSchema = z.object({
  editId: z.string().min(1).max(128),
  resolution: z.enum(['check', 'overwrite', 'save-as']).default('check'),
  saveAsPath: z.string().max(1024).optional(),
  // Strictly ephemeral write-only sudo password — never persisted or logged
  sudoPassword: z.string().max(1024).optional(),
});

export const SftpDualEditIdSchema = z.object({
  editId: z.string().min(1).max(128),
});

// --- Zero-Secret External Providers IPC schemas ---
export const ZeroSecretSetGlobalModeSchema = z.object({
  enabled: z.boolean(),
});

export const ZeroSecretTestReferenceSchema = z.object({
  reference: z.string().min(1).max(512),
  keepassDbPath: z.string().max(512).optional(),
  keepassMasterPassword: z.string().max(1024).optional(),
  keepassKeyFilePath: z.string().max(512).optional(),
  bwSessionKey: z.string().max(1024).optional(),
});

// --- Encrypted Private Git Sync IPC schemas ---
export const GitSyncUpdateConfigSchema = z.object({
  enabled: z.boolean().optional(),
  remoteUrl: z.string().max(512).optional(),
  branch: z.string().max(64).optional(),
  syncSettings: z.boolean().optional(),
});

export const GitSyncCheckRemoteSchema = z.object({
  remoteUrl: z.string().max(512).optional(),
});

export const GitSyncRunSchema = z.object({
  passphrase: z.string().min(1).max(1024),
  confirmFirstPush: z.boolean().optional(),
  confirmPublicRepo: z.boolean().optional(),
});

export const GitSyncResolveConflictSchema = z.object({
  entityPath: z.string().min(1).max(260),
  resolution: z.enum(['keep-local', 'keep-remote', 'keep-both']),
  passphrase: z.string().min(1).max(1024),
});

export const GitSyncListHistorySchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
});

export const GitSyncRestoreCommitSchema = z.object({
  commitHash: z.string().min(7).max(40),
  passphrase: z.string().min(1).max(1024),
});

// --- Infrastructure Connection Hub, Raw-Shell Files & Ephemeral PATH Scripts ---
export const InfraContainerBulkActionSchema = z.object({
  provider: z.enum(['docker', 'podman']),
  action: z.enum(['start', 'stop']),
  containerIds: z.array(z.string().min(1).max(128)).min(1).max(32),
});

export const InfraOpenVsCodeSchema = z.object({
  node: z.object({
    id: z.string().min(1).max(256),
    provider: z.enum(['wsl', 'docker', 'podman', 'kubernetes', 'tailscale', 'hyperv']),
    groupName: z.string().max(128),
    name: z.string().min(1).max(160),
    status: z.enum(['running', 'stopped', 'unknown']),
    containerId: z.string().max(128).optional(),
    kubeContext: z.string().max(128).optional(),
    kubeNamespace: z.string().max(128).optional(),
    kubePod: z.string().max(128).optional(),
    kubeContainer: z.string().max(128).optional(),
    tailscaleHost: z.string().max(260).optional(),
    tailscaleIp: z.string().max(64).optional(),
    tailscaleSsh: z.boolean().optional(),
    vmName: z.string().max(160).optional(),
    supportsRawFiles: z.boolean(),
    supportsVsCode: z.boolean(),
    supportsStartStop: z.boolean(),
  }),
  remotePath: z.string().max(512).optional(),
});

const RawShellTargetInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('docker'), containerId: z.string().min(1).max(128) }),
  z.object({ kind: z.literal('podman'), containerId: z.string().min(1).max(128) }),
  z.object({ kind: z.literal('wsl'), distro: z.string().min(1).max(128) }),
]);

export const RawShellListDirSchema = z.object({
  target: RawShellTargetInputSchema,
  dirPath: z.string().min(1).max(1024).default('/'),
});

export const RawShellMkdirSchema = z.object({
  target: RawShellTargetInputSchema,
  parentPath: z.string().min(1).max(1024),
  name: z.string().min(1).max(200),
});

export const RawShellRenameSchema = z.object({
  target: RawShellTargetInputSchema,
  oldPath: z.string().min(1).max(1024),
  newName: z.string().min(1).max(200),
});

export const RawShellDeleteSchema = z.object({
  target: RawShellTargetInputSchema,
  targetPath: z.string().min(1).max(1024),
  isDir: z.boolean().optional(),
});

export const RawShellUploadSchema = z.object({
  target: RawShellTargetInputSchema,
  localPath: z.string().min(1).max(1024),
  remotePath: z.string().min(1).max(1024),
  // Strictly ephemeral write-only sudo password — never persisted or logged
  sudoPassword: z.string().max(1024).optional(),
});

export const RawShellDownloadSchema = z.object({
  target: RawShellTargetInputSchema,
  remotePath: z.string().min(1).max(1024),
  localPath: z.string().min(1).max(1024),
});

export const PathScriptsUpdateConfigSchema = z.object({
  enabled: z.boolean().optional(),
  position: z.enum(['prepend', 'append']).optional(),
});

export const PathScriptsUpsertSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().min(1).max(48),
  content: z.string().min(1).max(32_768),
  enabled: z.boolean().optional(),
  description: z.string().max(160).optional(),
});

export const PathScriptsDeleteSchema = z.object({
  scriptId: z.string().min(1).max(64),
});
