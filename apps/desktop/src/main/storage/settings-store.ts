import fs from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_THEMES,
  DEFAULT_USER_SETTINGS,
  PartialUserSettingsSchema,
  PersistedWorkspaceLayoutSchema,
  ProjectWorkspacePresetSchema,
  TermiThemeSchema,
  UserSettingsSchema,
  migrateUserSettings,
  parseAndValidateThemeJson,
  parseAndValidateThemePackJson,
  serializeThemePack,
  type PartialUserSettings,
  type PersistedWorkspaceLayout,
  type ProjectWorkspacePreset,
  type TermiTheme,
  type TermiThemePackAmbient,
  type UserSettings,
} from '@termi/shared';

let atomicWriteSeq = 0;

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${++atomicWriteSeq}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'EPERM' || code === 'EBUSY') {
      fs.copyFileSync(tmpPath, filePath);
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Best-effort cleanup of temp file
      }
      return;
    }
    throw err;
  }
}

function readJsonSafe(filePath: string): unknown | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export interface SettingsRecoveryNotice {
  reason: 'invalid-json' | 'invalid-schema';
  backupPath: string | null;
  detectedAt: number;
  detail: string;
}

export class SettingsStore {
  private readonly settingsPath: string;
  private readonly customThemesPath: string;
  private readonly layoutPath: string;
  private readonly presetsPath: string;
  private settings: UserSettings;
  private customThemes: TermiTheme[];
  private recoveryNotice: SettingsRecoveryNotice | null = null;

  constructor(baseDir: string) {
    this.settingsPath = path.join(baseDir, 'settings.json');
    this.customThemesPath = path.join(baseDir, 'custom-themes.json');
    this.layoutPath = path.join(baseDir, 'workspace-layout.json');
    this.presetsPath = path.join(baseDir, 'workspace-presets.json');
    this.settings = this.loadSettings();
    this.customThemes = this.loadCustomThemes();
  }

  private backupCorruptSettingsFile(): string | null {
    const backupPath = `${this.settingsPath}.corrupt-${Date.now()}.bak`;
    try {
      fs.copyFileSync(this.settingsPath, backupPath);
      return backupPath;
    } catch {
      return null;
    }
  }

  private loadSettings(): UserSettings {
    if (!fs.existsSync(this.settingsPath)) {
      this.recoveryNotice = null;
      return UserSettingsSchema.parse({ schemaVersion: 2 });
    }

    let rawText: string;
    try {
      rawText = fs.readFileSync(this.settingsPath, 'utf8');
    } catch (err) {
      const backupPath = this.backupCorruptSettingsFile();
      const defaults = UserSettingsSchema.parse({ schemaVersion: 2 });
      atomicWriteJson(this.settingsPath, defaults);
      this.recoveryNotice = {
        reason: 'invalid-json',
        backupPath,
        detectedAt: Date.now(),
        detail: err instanceof Error ? err.message : 'Unable to read settings.json',
      };
      return defaults;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch (err) {
      const backupPath = this.backupCorruptSettingsFile();
      const defaults = UserSettingsSchema.parse({ schemaVersion: 2 });
      atomicWriteJson(this.settingsPath, defaults);
      this.recoveryNotice = {
        reason: 'invalid-json',
        backupPath,
        detectedAt: Date.now(),
        detail: err instanceof Error ? err.message : 'Invalid JSON syntax',
      };
      return defaults;
    }

    if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
      const backupPath = this.backupCorruptSettingsFile();
      const defaults = UserSettingsSchema.parse({ schemaVersion: 2 });
      atomicWriteJson(this.settingsPath, defaults);
      this.recoveryNotice = {
        reason: 'invalid-schema',
        backupPath,
        detectedAt: Date.now(),
        detail: 'Root settings value must be a JSON object.',
      };
      return defaults;
    }

    const obj = { ...(parsedJson as Record<string, unknown>) };
    const preservedLocale =
      obj.locale === 'vi' || obj.locale === 'en' ? obj.locale : undefined;
    if (obj.schemaVersion === 1 || obj.schemaVersion === undefined) {
      obj.schemaVersion = 2;
      if (obj.ambient === undefined) {
        obj.ambient = {
          uiDensity: 'comfortable',
          motionLevel: obj.reducedMotion ? 'off' : 'subtle',
          tabLayout: 'horizontal',
          zenMode: false,
          contextTinting: true,
          unfocusedPaneDim: 0.22,
          cursorTrail: 'off',
          pauseOnBattery: true,
          pauseWhenUnfocused: true,
          scheduledAppearance: { enabled: false, lightStartHour: 7, darkStartHour: 19 },
          backdrop: { type: 'none', path: null, scrimOpacity: 0.78, blurPx: 0 },
        };
      }
    }

    const validated = UserSettingsSchema.safeParse(obj);
    if (!validated.success) {
      const backupPath = this.backupCorruptSettingsFile();
      const defaults = UserSettingsSchema.parse({
        schemaVersion: 2,
        ...(preservedLocale ? { locale: preservedLocale } : {}),
      });
      atomicWriteJson(this.settingsPath, defaults);
      this.recoveryNotice = {
        reason: 'invalid-schema',
        backupPath,
        detectedAt: Date.now(),
        detail: validated.error.issues
          .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
          .slice(0, 3)
          .join('; '),
      };
      return defaults;
    }

    this.recoveryNotice = null;
    return validated.data;
  }

  public getRecoveryNotice(): SettingsRecoveryNotice | null {
    return this.recoveryNotice;
  }

  private loadCustomThemes(): TermiTheme[] {
    const raw = readJsonSafe(this.customThemesPath);
    if (!Array.isArray(raw)) return [];
    const valid: TermiTheme[] = [];
    for (const item of raw) {
      const parsed = TermiThemeSchema.safeParse(item);
      if (parsed.success && !parsed.data.meta.builtIn) {
        valid.push(parsed.data);
      }
    }
    return valid;
  }

  public getSettings(): UserSettings {
    return this.settings;
  }

  public updateSettings(patch: PartialUserSettings): UserSettings {
    const validated = PartialUserSettingsSchema.parse(patch);
    const merged: UserSettings = UserSettingsSchema.parse({
      ...this.settings,
      ...validated,
      keybindings:
        validated.keybindings !== undefined
          ? validated.keybindings
          : this.settings.keybindings,
      profileOverrides:
        validated.profileOverrides !== undefined
          ? validated.profileOverrides
          : this.settings.profileOverrides,
      ambient: {
        ...this.settings.ambient,
        ...(validated.ambient ?? {}),
        scheduledAppearance: {
          ...this.settings.ambient.scheduledAppearance,
          ...(validated.ambient?.scheduledAppearance ?? {}),
        },
        backdrop: {
          ...this.settings.ambient.backdrop,
          ...(validated.ambient?.backdrop ?? {}),
        },
      },
      quake: {
        ...this.settings.quake,
        ...(validated.quake ?? {}),
      },
      windowsShell: {
        ...this.settings.windowsShell,
        ...(validated.windowsShell ?? {}),
      },
      intellisense: {
        ...this.settings.intellisense,
        ...(validated.intellisense ?? {}),
      },
      terminal: {
        ...this.settings.terminal,
        ...(validated.terminal ?? {}),
      },
    });
    this.settings = merged;
    atomicWriteJson(this.settingsPath, this.settings);
    return this.settings;
  }

  public getRawSettingsJson(): string {
    return JSON.stringify(this.settings, null, 2);
  }

  public saveRawSettingsJson(rawJson: string): {
    ok: boolean;
    settings?: UserSettings;
    errors: string[];
  } {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawJson);
    } catch (err) {
      return {
        ok: false,
        errors: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON syntax'],
      };
    }
    const migrated = migrateUserSettings(parsedJson);
    const isDirectV2 =
      parsedJson &&
      typeof parsedJson === 'object' &&
      (parsedJson as Record<string, unknown>).schemaVersion === 2;
    if (isDirectV2) {
      const validated = UserSettingsSchema.safeParse(parsedJson);
      if (!validated.success) {
        return {
          ok: false,
          errors: validated.error.issues.map(
            (i) => `${i.path.join('.') || 'root'}: ${i.message}`
          ),
        };
      }
      this.settings = validated.data;
    } else {
      this.settings = migrated;
    }
    atomicWriteJson(this.settingsPath, this.settings);
    return { ok: true, settings: this.settings, errors: [] };
  }

  public resetSettings(): UserSettings {
    this.settings = UserSettingsSchema.parse(DEFAULT_USER_SETTINGS);
    atomicWriteJson(this.settingsPath, this.settings);
    return this.settings;
  }

  public listThemes(): TermiTheme[] {
    return [...BUILTIN_THEMES, ...this.customThemes];
  }

  public importTheme(rawJson: string): {
    ok: boolean;
    theme?: TermiTheme;
    errors: string[];
    warnings: string[];
  } {
    const result = parseAndValidateThemeJson(rawJson);
    if (!result.ok || !result.theme) {
      return result;
    }

    const builtInConflict = BUILTIN_THEMES.some((t) => t.meta.id === result.theme!.meta.id);
    const sanitizedTheme: TermiTheme = {
      ...result.theme,
      meta: {
        ...result.theme.meta,
        id: builtInConflict ? `${result.theme.meta.id}-custom` : result.theme.meta.id,
        builtIn: false,
        source: 'imported',
      },
    };

    this.customThemes = [
      ...this.customThemes.filter((t) => t.meta.id !== sanitizedTheme.meta.id),
      sanitizedTheme,
    ];
    atomicWriteJson(this.customThemesPath, this.customThemes);

    return {
      ok: true,
      theme: sanitizedTheme,
      errors: [],
      warnings: result.warnings,
    };
  }

  public exportTheme(themeId: string): string | null {
    const found = this.listThemes().find((t) => t.meta.id === themeId);
    if (!found) return null;
    return JSON.stringify(found, null, 2);
  }

  public exportThemePack(themeId: string): string | null {
    const found = this.listThemes().find((t) => t.meta.id === themeId);
    if (!found) return null;
    const amb = this.settings.ambient;
    const ambientSubset: TermiThemePackAmbient = {
      uiDensity: amb.uiDensity,
      motionLevel: amb.motionLevel,
      contextTinting: amb.contextTinting,
      unfocusedPaneDim: amb.unfocusedPaneDim,
      cursorTrail: amb.cursorTrail,
      scrimOpacity: amb.backdrop.scrimOpacity,
      pauseOnBattery: amb.pauseOnBattery,
      pauseWhenUnfocused: amb.pauseWhenUnfocused,
    };
    return serializeThemePack(found, ambientSubset);
  }

  public importThemePack(rawJson: string): {
    ok: boolean;
    theme?: TermiTheme;
    ambient?: TermiThemePackAmbient;
    errors: string[];
    warnings: string[];
  } {
    const res = parseAndValidateThemePackJson(rawJson);
    if (!res.ok || !res.pack) {
      return { ok: false, errors: res.errors, warnings: res.warnings };
    }
    const builtInConflict = BUILTIN_THEMES.some((t) => t.meta.id === res.pack!.theme.meta.id);
    const sanitizedTheme: TermiTheme = {
      ...res.pack.theme,
      meta: {
        ...res.pack.theme.meta,
        id: builtInConflict ? `${res.pack.theme.meta.id}-pack` : res.pack.theme.meta.id,
        builtIn: false,
        source: 'imported',
      },
    };
    this.customThemes = [
      ...this.customThemes.filter((t) => t.meta.id !== sanitizedTheme.meta.id),
      sanitizedTheme,
    ];
    atomicWriteJson(this.customThemesPath, this.customThemes);
    return {
      ok: true,
      theme: sanitizedTheme,
      ambient: res.pack.ambient,
      errors: [],
      warnings: res.warnings,
    };
  }

  public deleteCustomTheme(themeId: string): boolean {
    const before = this.customThemes.length;
    this.customThemes = this.customThemes.filter((t) => t.meta.id !== themeId);
    if (this.customThemes.length !== before) {
      atomicWriteJson(this.customThemesPath, this.customThemes);
      if (this.settings.themeId === themeId) {
        this.updateSettings({ themeId: 'graphite-glass' });
      }
      return true;
    }
    return false;
  }

  public getWorkspaceLayout(): PersistedWorkspaceLayout | null {
    const raw = readJsonSafe(this.layoutPath);
    if (!raw) return null;
    const parsed = PersistedWorkspaceLayoutSchema.safeParse(raw);
    return parsed.success ? (parsed.data as PersistedWorkspaceLayout) : null;
  }

  public saveWorkspaceLayout(layout: PersistedWorkspaceLayout): void {
    const parsed = PersistedWorkspaceLayoutSchema.parse(layout);
    atomicWriteJson(this.layoutPath, parsed);
  }

  public listWorkspacePresets(): ProjectWorkspacePreset[] {
    const raw = readJsonSafe(this.presetsPath);
    if (!Array.isArray(raw)) return [];
    const valid: ProjectWorkspacePreset[] = [];
    for (const item of raw) {
      const parsed = ProjectWorkspacePresetSchema.safeParse(item);
      if (parsed.success) valid.push(parsed.data);
    }
    return valid;
  }

  public saveWorkspacePreset(preset: ProjectWorkspacePreset): ProjectWorkspacePreset[] {
    const validated = ProjectWorkspacePresetSchema.parse(preset);
    const existing = this.listWorkspacePresets().filter((p) => p.id !== validated.id);
    const next = [validated, ...existing].slice(0, 24);
    atomicWriteJson(this.presetsPath, next);
    return next;
  }

  public deleteWorkspacePreset(id: string): ProjectWorkspacePreset[] {
    const next = this.listWorkspacePresets().filter((p) => p.id !== id);
    atomicWriteJson(this.presetsPath, next);
    return next;
  }
}
