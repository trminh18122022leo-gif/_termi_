import { TermiThemeSchema, type TermiTheme } from './schema.js';

/**
 * Pure browser + Node OKLCH Color Engine, APCA-W3 (0.0.98G-4g) Perceptual Contrast Auditor,
 * Machado (2009) Color Vision Deficiency (CVD) Simulator, and Wallpaper Palette Extractor.
 * Zero `node:*` imports; zero external code execution.
 */

export interface OklchColor {
  l: number; // 0..1
  c: number; // 0..0.4
  h: number; // 0..360 degrees
}

export type CvdSimulationMode = 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia' | 'grayscale';

export interface DualContrastAudit {
  wcagRatio: number;
  wcagAA: boolean;
  wcagAAA: boolean;
  apcaLc: number;
  apcaAbsLc: number;
  apcaPassTerminal: boolean; // |Lc| >= 75
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function parseRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').slice(0, 6);
  const num = parseInt(clean, 16);
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function rgb01ToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(clamp01(v) * 255)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  if (c <= 0.0031308) return 12.92 * Math.max(0, c);
  return 1.055 * Math.pow(Math.min(1, c), 1 / 2.4) - 0.055;
}

function linearRgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return [
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  ];
}

function oklabToLinearRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

function isInGamut(rgb: [number, number, number]): boolean {
  const eps = 0.0005;
  return (
    rgb[0] >= -eps &&
    rgb[0] <= 1 + eps &&
    rgb[1] >= -eps &&
    rgb[1] <= 1 + eps &&
    rgb[2] >= -eps &&
    rgb[2] <= 1 + eps
  );
}

export function hexToOklch(hex: string): OklchColor {
  const [r, g, b] = parseRgb01(hex);
  const [L, a, ob] = linearRgbToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
  const c = Math.sqrt(a * a + ob * ob);
  let h = (Math.atan2(ob, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return {
    l: Number(clamp01(L).toFixed(4)),
    c: Number(Math.max(0, c).toFixed(4)),
    h: Number((c < 0.0001 ? 0 : h).toFixed(2)),
  };
}

/**
 * Converts OKLCH to gamut-clamped sRGB hex via binary search on chroma (preserving L & hue).
 */
export function oklchToHex(color: OklchColor): string {
  const L = clamp01(color.l);
  const hRad = (((color.h % 360) + 360) % 360) * (Math.PI / 180);
  const cosH = Math.cos(hRad);
  const sinH = Math.sin(hRad);

  const tryChroma = (c: number) => oklabToLinearRgb(L, c * cosH, c * sinH);
  let lin = tryChroma(Math.max(0, color.c));
  if (!isInGamut(lin)) {
    let lo = 0;
    let hi = Math.max(0, color.c);
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) * 0.5;
      const cand = tryChroma(mid);
      if (isInGamut(cand)) {
        lo = mid;
        lin = cand;
      } else {
        hi = mid;
      }
    }
    lin = tryChroma(lo);
  }
  return rgb01ToHex(linearToSrgb(lin[0]), linearToSrgb(lin[1]), linearToSrgb(lin[2]));
}

/**
 * Prevents pure #000000 / #FFFFFF halation on dark/light backgrounds while preserving tint.
 */
export function antiHalationClampHex(hex: string, appearance: 'dark' | 'light'): string {
  const oklch = hexToOklch(hex);
  if (appearance === 'dark') {
    return oklchToHex({ ...oklch, l: Math.max(0.14, Math.min(0.28, oklch.l)) });
  }
  return oklchToHex({ ...oklch, l: Math.max(0.92, Math.min(0.978, oklch.l)) });
}

function wcagLuminance(hex: string): number {
  const [r, g, b] = parseRgb01(hex);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function wcagContrastRatio(hexA: string, hexB: string): number {
  const l1 = wcagLuminance(hexA);
  const l2 = wcagLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

/**
 * APCA-W3 (0.0.98G-4g) perceptual lightness contrast `Lc`.
 * Positive values indicate dark text on light background; negative values indicate
 * light text on dark background. Terminal body target: |Lc| >= 75.
 */
export function apcaContrastLc(textHex: string, bgHex: string): number {
  const toY = (hex: string) => {
    const [r, g, b] = parseRgb01(hex);
    const y =
      0.2126729 * Math.pow(r, 2.4) +
      0.7151522 * Math.pow(g, 2.4) +
      0.0721750 * Math.pow(b, 2.4);
    return y < 0.022 ? y + Math.pow(0.022 - y, 1.414) : y;
  };

  const txtY = toY(textHex);
  const bgY = toY(bgHex);
  if (Math.abs(bgY - txtY) < 0.0005) return 0;

  let lc = 0;
  if (bgY > txtY) {
    // Dark text on light background (normal polarity)
    const sapc = (Math.pow(bgY, 0.56) - Math.pow(txtY, 0.57)) * 1.14;
    lc = sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  } else {
    // Light text on dark background (reverse polarity)
    const sapc = (Math.pow(bgY, 0.65) - Math.pow(txtY, 0.62)) * 1.14;
    lc = sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
  }
  return Number(lc.toFixed(1));
}

export function auditContrast(textHex: string, bgHex: string): DualContrastAudit {
  const wcagRatio = wcagContrastRatio(textHex, bgHex);
  const apcaLc = apcaContrastLc(textHex, bgHex);
  const apcaAbsLc = Number(Math.abs(apcaLc).toFixed(1));
  return {
    wcagRatio,
    wcagAA: wcagRatio >= 4.5,
    wcagAAA: wcagRatio >= 7.0,
    apcaLc,
    apcaAbsLc,
    apcaPassTerminal: apcaAbsLc >= 75,
  };
}

/**
 * Adjusts text lightness in OKLCH until |APCA Lc| >= minAbsLc against `bgHex`.
 */
export function clampTextForApca(textHex: string, bgHex: string, minAbsLc = 75): string {
  const current = apcaContrastLc(textHex, bgHex);
  if (Math.abs(current) >= minAbsLc) return textHex.toUpperCase();

  const bgOklch = hexToOklch(bgHex);
  const textOklch = hexToOklch(textHex);
  const preferLight = bgOklch.l < 0.55;
  const maxC = Math.min(textOklch.c, 0.04);

  if (preferLight) {
    for (let step = 0; step <= 40; step++) {
      const l = Math.min(0.96, textOklch.l + step * 0.02);
      const cand = oklchToHex({ l, c: maxC, h: textOklch.h });
      if (Math.abs(apcaContrastLc(cand, bgHex)) >= minAbsLc) return cand;
    }
    return oklchToHex({ l: 0.94, c: 0.015, h: bgOklch.h });
  }

  for (let step = 0; step <= 40; step++) {
    const l = Math.max(0.16, textOklch.l - step * 0.02);
    const cand = oklchToHex({ l, c: maxC, h: textOklch.h });
    if (Math.abs(apcaContrastLc(cand, bgHex)) >= minAbsLc) return cand;
  }
  return oklchToHex({ l: 0.22, c: 0.02, h: bgOklch.h });
}

/**
 * Computes a mandatory minimum contrast scrim opacity (0.55..0.95) for animated backdrops
 * so terminal text remains readable regardless of bright regions in the media behind it.
 */
export function computeMinimumScrimOpacity(
  baseBgHex: string,
  textHex: string,
  minAbsLc = 75
): number {
  const bgL = hexToOklch(baseBgHex).l;
  const worstCaseBackdrop = bgL < 0.5 ? '#E8E8E8' : '#181818';
  const [br, bg, bb] = parseRgb01(baseBgHex);
  const [wr, wg, wb] = parseRgb01(worstCaseBackdrop);

  for (let pct = 55; pct <= 95; pct += 5) {
    const alpha = pct / 100;
    const blended = rgb01ToHex(
      br * alpha + wr * (1 - alpha),
      bg * alpha + wg * (1 - alpha),
      bb * alpha + wb * (1 - alpha)
    );
    if (Math.abs(apcaContrastLc(textHex, blended)) >= minAbsLc) {
      return Number(alpha.toFixed(2));
    }
  }
  return 0.95;
}

// Machado (2009) severity=1.0 linear-RGB matrices for Color Vision Deficiency simulation
const CVD_MATRICES: Record<Exclude<CvdSimulationMode, 'none' | 'grayscale'>, number[]> = {
  protanopia: [
    0.152286, 1.052583, -0.204868,
    0.114503, 0.786281, 0.099216,
    -0.003882, -0.048116, 1.051998,
  ],
  deuteranopia: [
    0.367322, 0.860646, -0.227968,
    0.280085, 0.672501, 0.047413,
    -0.011820, 0.042940, 0.968881,
  ],
  tritanopia: [
    1.255528, -0.076749, -0.178779,
    -0.078411, 0.930809, 0.147602,
    0.004733, 0.691367, 0.303900,
  ],
};

export function simulateCvdHex(hex: string, mode: CvdSimulationMode): string {
  if (mode === 'none') return hex.slice(0, 7).toUpperCase();
  const [r, g, b] = parseRgb01(hex);
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  if (mode === 'grayscale') {
    const y = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    const s = linearToSrgb(y);
    return rgb01ToHex(s, s, s);
  }

  const m = CVD_MATRICES[mode];
  const nr = clamp01(m[0] * lr + m[1] * lg + m[2] * lb);
  const ng = clamp01(m[3] * lr + m[4] * lg + m[5] * lb);
  const nb = clamp01(m[6] * lr + m[7] * lg + m[8] * lb);
  return rgb01ToHex(linearToSrgb(nr), linearToSrgb(ng), linearToSrgb(nb));
}

function alphaHex(hex: string, alpha: number): string {
  const byte = Math.max(0, Math.min(255, Math.round(alpha * 255)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `${hex.slice(0, 7).toUpperCase()}${byte}`;
}

export interface OklchThemeParams {
  id: string;
  name: string;
  author?: string;
  description?: string;
  appearance: 'dark' | 'light';
  baseBgHex: string;
  accentHex: string;
  textHex?: string;
  builtIn?: boolean;
}

/**
 * Generates a perceptually uniform 16-color ANSI + semantic UI TermiTheme in OKLCH
 * with anti-halation surface clamping and APCA |Lc| >= 75 text enforcement.
 */
export function generateOklchTheme(params: OklchThemeParams): TermiTheme {
  const isDark = params.appearance === 'dark';
  const bg = antiHalationClampHex(params.baseBgHex, params.appearance);
  const bgO = hexToOklch(bg);
  const accentO = hexToOklch(params.accentHex);

  const surface = oklchToHex({
    l: isDark ? Math.min(0.95, bgO.l + 0.045) : Math.max(0.05, bgO.l - 0.025),
    c: Math.min(0.025, bgO.c + 0.004),
    h: bgO.h,
  });
  const elevatedSurface = oklchToHex({
    l: isDark ? Math.min(0.95, bgO.l + 0.085) : Math.max(0.05, bgO.l - 0.055),
    c: Math.min(0.03, bgO.c + 0.006),
    h: bgO.h,
  });
  const glassSurface = oklchToHex({
    l: isDark ? Math.min(0.95, bgO.l + 0.13) : Math.max(0.05, bgO.l - 0.09),
    c: Math.min(0.032, bgO.c + 0.006),
    h: bgO.h,
  });
  const border = oklchToHex({
    l: isDark ? Math.min(0.95, bgO.l + 0.19) : Math.max(0.05, bgO.l - 0.15),
    c: Math.min(0.032, bgO.c + 0.006),
    h: bgO.h,
  });
  const subtleBorder = oklchToHex({
    l: isDark ? Math.min(0.95, bgO.l + 0.125) : Math.max(0.05, bgO.l - 0.085),
    c: Math.min(0.026, bgO.c + 0.004),
    h: bgO.h,
  });

  const rawText =
    params.textHex ??
    oklchToHex({
      l: isDark ? 0.92 : 0.24,
      c: 0.015,
      h: bgO.h,
    });
  const textPrimary = clampTextForApca(rawText, bg, 78);
  const textSecondary = oklchToHex({
    l: isDark ? 0.80 : 0.40,
    c: 0.02,
    h: bgO.h,
  });
  const textMuted = oklchToHex({
    l: isDark ? 0.66 : 0.52,
    c: 0.022,
    h: bgO.h,
  });

  const ansiL = isDark ? 0.77 : 0.50;
  const brightL = isDark ? 0.85 : 0.43;
  const chroma = isDark ? 0.115 : 0.13;
  const makeAnsi = (h: number, bright = false) =>
    oklchToHex({ l: bright ? brightL : ansiL, c: chroma, h });

  const accent = oklchToHex({
    l: isDark ? Math.max(0.74, Math.min(0.84, accentO.l)) : Math.max(0.42, Math.min(0.54, accentO.l)),
    c: Math.max(0.08, Math.min(0.16, accentO.c || 0.12)),
    h: accentO.h || 255,
  });

  const red = makeAnsi(18);
  const green = makeAnsi(150);
  const yellow = makeAnsi(78);
  const blue = accent;
  const magenta = makeAnsi(302);
  const cyan = makeAnsi(202);

  return TermiThemeSchema.parse({
    schemaVersion: 1,
    meta: {
      id: params.id,
      name: params.name,
      author: params.author ?? 'Termi OKLCH Studio',
      version: '2.0.0',
      description:
        params.description ??
        'Perceptually uniform OKLCH theme with anti-halation bounds and APCA contrast.',
      builtIn: Boolean(params.builtIn),
      source: params.builtIn ? 'builtin' : 'custom',
    },
    appearance: params.appearance,
    app: {
      background: bg,
      surface,
      elevatedSurface,
      glassSurface,
      border,
      subtleBorder,
      textPrimary,
      textSecondary,
      textMuted,
      accent,
      accentMuted: alphaHex(accent, isDark ? 0.2 : 0.16),
      success: green,
      warning: yellow,
      error: red,
      focusRing: alphaHex(accent, 0.65),
    },
    terminal: {
      background: bg,
      foreground: textPrimary,
      cursor: accent,
      cursorAccent: bg,
      selectionBackground: alphaHex(accent, isDark ? 0.28 : 0.22),
      selectionForeground: textPrimary,
      ansi: {
        black: isDark ? surface : textPrimary,
        red,
        green,
        yellow,
        blue,
        magenta,
        cyan,
        white: isDark ? textSecondary : elevatedSurface,
        brightBlack: textMuted,
        brightRed: makeAnsi(18, true),
        brightGreen: makeAnsi(150, true),
        brightYellow: makeAnsi(78, true),
        brightBlue: oklchToHex({
          l: isDark ? Math.min(0.90, hexToOklch(accent).l + 0.08) : Math.max(0.35, hexToOklch(accent).l - 0.07),
          c: Math.min(0.16, hexToOklch(accent).c),
          h: hexToOklch(accent).h,
        }),
        brightMagenta: makeAnsi(302, true),
        brightCyan: makeAnsi(202, true),
        brightWhite: isDark ? textPrimary : bg,
      },
    },
    surfacePreferences: {
      opacity: 0.96,
      material: 'glass',
      blurRadiusPx: 18,
    },
  });
}

/**
 * Extracts a harmonious OKLCH base + accent palette from sampled RGBA pixel data
 * (used by Auto-Theme from Wallpaper without shipping any external library).
 */
export function extractOklchPaletteFromRgbaSamples(
  rgba: ArrayLike<number>,
  options: { id?: string; name: string; appearance?: 'dark' | 'light' }
): TermiTheme {
  const buckets = new Array<{ count: number; lSum: number; cSum: number; sinSum: number; cosSum: number }>(
    12
  );
  for (let i = 0; i < 12; i++) {
    buckets[i] = { count: 0, lSum: 0, cSum: 0, sinSum: 0, cosSum: 0 };
  }

  let lTotal = 0;
  let pixelCount = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const hex = rgb01ToHex(rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255);
    const ok = hexToOklch(hex);
    lTotal += ok.l;
    pixelCount += 1;
    if (ok.c > 0.04) {
      const idx = Math.floor(((ok.h % 360) + 360) % 360 / 30) % 12;
      const rad = (ok.h * Math.PI) / 180;
      buckets[idx].count += 1;
      buckets[idx].lSum += ok.l;
      buckets[idx].cSum += ok.c;
      buckets[idx].sinSum += Math.sin(rad);
      buckets[idx].cosSum += Math.cos(rad);
    }
  }

  const avgL = pixelCount > 0 ? lTotal / pixelCount : 0.25;
  const appearance: 'dark' | 'light' = options.appearance ?? (avgL > 0.62 ? 'light' : 'dark');

  let bestIdx = 8; // calm blue default
  let bestScore = -1;
  for (let i = 0; i < 12; i++) {
    const b = buckets[i];
    if (b.count === 0) continue;
    const avgC = b.cSum / b.count;
    const score = b.count * (0.5 + avgC * 3);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  const best = buckets[bestIdx];
  const dominantHue =
    best.count > 0
      ? ((Math.atan2(best.sinSum / best.count, best.cosSum / best.count) * 180) / Math.PI + 360) %
        360
      : 255;

  const baseBgHex = oklchToHex({
    l: appearance === 'dark' ? 0.19 : 0.96,
    c: appearance === 'dark' ? 0.018 : 0.01,
    h: dominantHue,
  });
  const accentHex = oklchToHex({
    l: appearance === 'dark' ? 0.78 : 0.48,
    c: 0.13,
    h: dominantHue,
  });

  const slug =
    options.id ??
    `wallpaper-${options.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'theme'}`;

  return generateOklchTheme({
    id: slug.slice(0, 64),
    name: options.name.slice(0, 64),
    author: 'Termi Wallpaper Extractor',
    description: 'Extracted locally in OKLCH with clamped APCA |Lc| >= 75 contrast.',
    appearance,
    baseBgHex,
    accentHex,
  });
}
