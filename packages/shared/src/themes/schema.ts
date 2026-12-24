import { z } from 'zod';

const hexColorRegex = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const HexColorSchema = z
  .string()
  .regex(hexColorRegex, 'Expected a 6-digit or 8-digit hex color such as #101216');

export const AnsiPaletteSchema = z.object({
  black: HexColorSchema,
  red: HexColorSchema,
  green: HexColorSchema,
  yellow: HexColorSchema,
  blue: HexColorSchema,
  magenta: HexColorSchema,
  cyan: HexColorSchema,
  white: HexColorSchema,
  brightBlack: HexColorSchema,
  brightRed: HexColorSchema,
  brightGreen: HexColorSchema,
  brightYellow: HexColorSchema,
  brightBlue: HexColorSchema,
  brightMagenta: HexColorSchema,
  brightCyan: HexColorSchema,
  brightWhite: HexColorSchema,
});

export const AppColorTokensSchema = z.object({
  background: HexColorSchema,
  surface: HexColorSchema,
  elevatedSurface: HexColorSchema,
  glassSurface: HexColorSchema,
  border: HexColorSchema,
  subtleBorder: HexColorSchema,
  textPrimary: HexColorSchema,
  textSecondary: HexColorSchema,
  textMuted: HexColorSchema,
  accent: HexColorSchema,
  accentMuted: HexColorSchema,
  success: HexColorSchema,
  warning: HexColorSchema,
  error: HexColorSchema,
  focusRing: HexColorSchema,
});

export const TerminalColorTokensSchema = z.object({
  background: HexColorSchema,
  foreground: HexColorSchema,
  cursor: HexColorSchema,
  cursorAccent: HexColorSchema,
  selectionBackground: HexColorSchema,
  selectionForeground: HexColorSchema.optional(),
  ansi: AnsiPaletteSchema,
});

export const SurfacePreferencesSchema = z.object({
  opacity: z.number().min(0.72).max(1).default(0.96),
  material: z.enum(['glass', 'opaque', 'mica', 'vibrancy']).default('glass'),
  blurRadiusPx: z.number().min(0).max(32).default(16),
});

export const TermiThemeSchema = z.object({
  schemaVersion: z.literal(1),
  meta: z.object({
    id: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
    name: z.string().min(1).max(64),
    author: z.string().min(1).max(64).default('Termi'),
    version: z.string().min(1).max(24).default('1.0.0'),
    description: z.string().max(200).optional(),
    builtIn: z.boolean().default(false),
    source: z.enum(['builtin', 'custom', 'imported']).default('custom'),
  }),
  appearance: z.enum(['dark', 'light']),
  app: AppColorTokensSchema,
  terminal: TerminalColorTokensSchema,
  surfacePreferences: SurfacePreferencesSchema.optional(),
});

/**
 * Themer-inspired palette schema (modeled after mjswensen/themer ColorSet):
 * Allows deriving a complete TermiTheme from shade0..shade7 + accent0..accent7.
 * Pure JSON data only — never executes JS from untrusted theme files.
 */
export const ThemerColorSetVariantSchema = z.object({
  shade0: HexColorSchema,
  shade1: HexColorSchema.optional(),
  shade2: HexColorSchema.optional(),
  shade3: HexColorSchema.optional(),
  shade4: HexColorSchema.optional(),
  shade5: HexColorSchema.optional(),
  shade6: HexColorSchema.optional(),
  shade7: HexColorSchema,
  accent0: HexColorSchema, // Red / error
  accent1: HexColorSchema, // Orange / warm
  accent2: HexColorSchema, // Yellow / warning
  accent3: HexColorSchema, // Green / success
  accent4: HexColorSchema, // Cyan
  accent5: HexColorSchema, // Blue / primary accent
  accent6: HexColorSchema, // Magenta / purple
  accent7: HexColorSchema, // Pink / rose
});

export const ThemerColorSetSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(64),
  author: z.string().min(1).max(64).default('Custom'),
  description: z.string().max(200).optional(),
  appearance: z.enum(['dark', 'light']),
  colors: ThemerColorSetVariantSchema,
});

export const TermiThemePackAmbientSchema = z
  .object({
    uiDensity: z.enum(['compact', 'comfortable', 'spacious']).optional(),
    motionLevel: z.enum(['full', 'subtle', 'off']).optional(),
    contextTinting: z.boolean().optional(),
    unfocusedPaneDim: z.number().min(0).max(0.55).optional(),
    cursorTrail: z.enum(['off', 'warp', 'sweep', 'tail', 'ripple']).optional(),
    scrimOpacity: z.number().min(0.55).max(0.96).optional(),
    pauseOnBattery: z.boolean().optional(),
    pauseWhenUnfocused: z.boolean().optional(),
  })
  .strict();

/**
 * Shareable `.termi-theme.json` pack schema (strictly JSON data, zero unknown/executable keys).
 */
export const TermiThemePackSchema = z
  .object({
    schemaVersion: z.literal(2),
    format: z.literal('termi-theme-pack'),
    theme: TermiThemeSchema,
    ambient: TermiThemePackAmbientSchema.optional(),
  })
  .strict();

export type AnsiPalette = z.infer<typeof AnsiPaletteSchema>;
export type AppColorTokens = z.infer<typeof AppColorTokensSchema>;
export type TerminalColorTokens = z.infer<typeof TerminalColorTokensSchema>;
export type SurfacePreferences = z.infer<typeof SurfacePreferencesSchema>;
export type TermiTheme = z.infer<typeof TermiThemeSchema>;
export type ThemerColorSet = z.infer<typeof ThemerColorSetSchema>;
export type TermiThemePack = z.infer<typeof TermiThemePackSchema>;
export type TermiThemePackAmbient = z.infer<typeof TermiThemePackAmbientSchema>;
