import {
  TermiTheme,
  TermiThemePack,
  TermiThemePackAmbient,
  TermiThemePackSchema,
  TermiThemeSchema,
  ThemerColorSet,
  ThemerColorSetSchema,
} from './schema.js';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '').slice(0, 6);
  const num = parseInt(clean, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function interpolateHex(hexA: string, hexB: string, t: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

export function withAlphaHex(hex: string, alpha: number): string {
  const base = hex.slice(0, 7).toUpperCase();
  const a = Math.max(0, Math.min(255, Math.round(alpha * 255)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `${base}${a}`;
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

/**
 * Themer-inspired template generator:
 * Interpolates missing intermediate shades (shade1..shade6) between shade0 and shade7,
 * then maps semantic application tokens distinctly from terminal ANSI tokens.
 */
export function generateThemeFromColorSet(input: ThemerColorSet): TermiTheme {
  const parsed = ThemerColorSetSchema.parse(input);
  const c = parsed.colors;

  const s0 = c.shade0;
  const s7 = c.shade7;
  const s1 = c.shade1 ?? interpolateHex(s0, s7, 0.08);
  const s2 = c.shade2 ?? interpolateHex(s0, s7, 0.16);
  const s3 = c.shade3 ?? interpolateHex(s0, s7, 0.28);
  const s4 = c.shade4 ?? interpolateHex(s0, s7, 0.45);
  const s5 = c.shade5 ?? interpolateHex(s0, s7, 0.65);
  const s6 = c.shade6 ?? interpolateHex(s0, s7, 0.84);

  const isDark = parsed.appearance === 'dark';

  return TermiThemeSchema.parse({
    schemaVersion: 1,
    meta: {
      id: parsed.id,
      name: parsed.name,
      author: parsed.author,
      version: '1.0.0',
      description: parsed.description,
      builtIn: false,
      source: 'imported',
    },
    appearance: parsed.appearance,
    app: {
      background: s0,
      surface: s1,
      elevatedSurface: s2,
      glassSurface: s3,
      border: s3,
      subtleBorder: s2,
      textPrimary: s7,
      textSecondary: s6,
      textMuted: s5,
      accent: c.accent5,
      accentMuted: withAlphaHex(c.accent5, isDark ? 0.2 : 0.16),
      success: c.accent3,
      warning: c.accent2,
      error: c.accent0,
      focusRing: withAlphaHex(c.accent5, 0.65),
    },
    terminal: {
      background: s0,
      foreground: s7,
      cursor: c.accent5,
      cursorAccent: s0,
      selectionBackground: withAlphaHex(c.accent5, isDark ? 0.28 : 0.22),
      selectionForeground: s7,
      ansi: {
        black: isDark ? s1 : s7,
        red: c.accent0,
        green: c.accent3,
        yellow: c.accent2,
        blue: c.accent5,
        magenta: c.accent6,
        cyan: c.accent4,
        white: isDark ? s6 : s2,
        brightBlack: s4,
        brightRed: interpolateHex(c.accent0, s7, isDark ? 0.2 : 0.1),
        brightGreen: interpolateHex(c.accent3, s7, isDark ? 0.2 : 0.1),
        brightYellow: interpolateHex(c.accent2, s7, isDark ? 0.2 : 0.1),
        brightBlue: interpolateHex(c.accent5, s7, isDark ? 0.2 : 0.1),
        brightMagenta: interpolateHex(c.accent6, s7, isDark ? 0.2 : 0.1),
        brightCyan: interpolateHex(c.accent4, s7, isDark ? 0.2 : 0.1),
        brightWhite: isDark ? s7 : s0,
      },
    },
    surfacePreferences: {
      opacity: 0.96,
      material: 'glass',
      blurRadiusPx: 16,
    },
  });
}

export interface ThemeValidationResult {
  ok: boolean;
  theme?: TermiTheme;
  errors: string[];
  warnings: string[];
}

/**
 * Safely parses and validates a JSON theme string (either full TermiTheme or ThemerColorSet).
 * Strictly JSON-only; never evaluates code.
 */
export function parseAndValidateThemeJson(rawJson: string): ThemeValidationResult {
  if (rawJson.length > 100_000) {
    return { ok: false, errors: ['Theme payload exceeds 100KB safety limit'], warnings: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      errors: [`Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`],
      warnings: [],
    };
  }

  const warnings: string[] = [];

  // Try direct TermiThemeSchema first
  const direct = TermiThemeSchema.safeParse(parsed);
  if (direct.success) {
    const theme = direct.data;
    const textContrast = contrastRatio(theme.app.textPrimary, theme.app.background);
    if (textContrast < 4.5) {
      warnings.push(`Primary text contrast ratio (${textContrast}:1) is below WCAG AA 4.5:1.`);
    }
    const termContrast = contrastRatio(theme.terminal.foreground, theme.terminal.background);
    if (termContrast < 4.5) {
      warnings.push(`Terminal foreground contrast ratio (${termContrast}:1) is below WCAG AA 4.5:1.`);
    }
    return { ok: true, theme, errors: [], warnings };
  }

  // Fallback to Themer-inspired ColorSet schema
  const colorSet = ThemerColorSetSchema.safeParse(parsed);
  if (colorSet.success) {
    const theme = generateThemeFromColorSet(colorSet.data);
    const textContrast = contrastRatio(theme.app.textPrimary, theme.app.background);
    if (textContrast < 4.5) {
      warnings.push(`Generated primary text contrast (${textContrast}:1) is below WCAG AA 4.5:1.`);
    }
    return { ok: true, theme, errors: [], warnings };
  }

  return {
    ok: false,
    errors: direct.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
    warnings: [],
  };
}

export interface ThemePackValidationResult {
  ok: boolean;
  pack?: TermiThemePack;
  errors: string[];
  warnings: string[];
}

/**
 * Validates shareable `.termi-theme.json` packs strictly via Zod v4 `.strict()`.
 * Rejects any unknown/unsafe keys (`customCss`, `shader`, `script`, `js`, `html`, etc.).
 */
export function parseAndValidateThemePackJson(rawJson: string): ThemePackValidationResult {
  if (rawJson.length > 150_000) {
    return { ok: false, errors: ['Theme pack exceeds 150KB safety limit'], warnings: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      errors: [`Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`],
      warnings: [],
    };
  }

  const res = TermiThemePackSchema.safeParse(parsed);
  if (!res.success) {
    return {
      ok: false,
      errors: res.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
      warnings: [],
    };
  }

  const warnings: string[] = [];
  const ratio = contrastRatio(res.data.theme.terminal.foreground, res.data.theme.terminal.background);
  if (ratio < 4.5) {
    warnings.push(`Terminal contrast ratio (${ratio}:1) is below WCAG AA 4.5:1.`);
  }
  return { ok: true, pack: res.data, errors: [], warnings };
}

export function serializeThemePack(
  theme: TermiTheme,
  ambient?: TermiThemePackAmbient
): string {
  const pack = TermiThemePackSchema.parse({
    schemaVersion: 2,
    format: 'termi-theme-pack',
    theme,
    ...(ambient ? { ambient } : {}),
  });
  return JSON.stringify(pack, null, 2);
}

/**
 * Generates a read-only Windows Terminal color scheme JSON snippet for manual export.
 * Termi NEVER writes to or modifies external Windows Terminal configuration files.
 */
export function exportThemeToWindowsTerminalScheme(theme: TermiTheme): string {
  const scheme = {
    name: `Termi — ${theme.meta.name}`,
    background: theme.terminal.background,
    foreground: theme.terminal.foreground,
    cursorColor: theme.terminal.cursor,
    selectionBackground: theme.terminal.selectionBackground.slice(0, 7),
    black: theme.terminal.ansi.black,
    red: theme.terminal.ansi.red,
    green: theme.terminal.ansi.green,
    yellow: theme.terminal.ansi.yellow,
    blue: theme.terminal.ansi.blue,
    purple: theme.terminal.ansi.magenta,
    cyan: theme.terminal.ansi.cyan,
    white: theme.terminal.ansi.white,
    brightBlack: theme.terminal.ansi.brightBlack,
    brightRed: theme.terminal.ansi.brightRed,
    brightGreen: theme.terminal.ansi.brightGreen,
    brightYellow: theme.terminal.ansi.brightYellow,
    brightBlue: theme.terminal.ansi.brightBlue,
    brightPurple: theme.terminal.ansi.brightMagenta,
    brightCyan: theme.terminal.ansi.brightCyan,
    brightWhite: theme.terminal.ansi.brightWhite,
  };
  return JSON.stringify(scheme, null, 2);
}
