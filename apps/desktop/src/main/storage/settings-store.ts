import fs from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_THEMES,
  DEFAULT_USER_SETTINGS,
  PartialUserSettingsSchema,
  PersistedWorkspaceLayoutSchema,
  TermiThemeSchema,
  UserSettingsSchema,
  parseAndValidateThemeJson,
  type PartialUserSettings,
  type PersistedWorkspaceLayout,
  type TermiTheme,
  type UserSettings,
} from '@termi/shared';

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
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

export class SettingsStore {
  private readonly settingsPath: string;
  private readonly customThemesPath: string;
  private readonly layoutPath: string;
  private settings: UserSettings;
  private customThemes: TermiTheme[];

  constructor(baseDir: string) {
    this.settingsPath = path.join(baseDir, 'settings.json');
    this.customThemesPath = path.join(baseDir, 'custom-themes.json');
    this.layoutPath = path.join(baseDir, 'workspace-layout.json');
    this.settings = this.loadSettings();
    this.customThemes = this.loadCustomThemes();
  }

  private loadSettings(): UserSettings {
    const raw = readJsonSafe(this.settingsPath);
    if (!raw) return { ...DEFAULT_USER_SETTINGS, terminal: { ...DEFAULT_USER_SETTINGS.terminal } };
    const parsed = UserSettingsSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    return { ...DEFAULT_USER_SETTINGS, terminal: { ...DEFAULT_USER_SETTINGS.terminal } };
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
}
