import { describe, expect, it } from 'vitest';
import {
  BUILTIN_THEMES,
  GRAPHITE_GLASS_THEME,
  UserSettingsSchema,
  apcaContrastLc,
  auditContrast,
  clampTextForApca,
  classifySessionContext,
  computeMinimumScrimOpacity,
  evaluateEffectsHibernation,
  extractOklchPaletteFromRgbaSamples,
  generateOklchTheme,
  hexToOklch,
  migrateUserSettings,
  oklchToHex,
  parseAndValidateThemePackJson,
  resolveScheduledAppearance,
  serializeThemePack,
  simulateCvdHex,
} from '../../packages/shared/src/index.js';

describe('Termi Wave 2 (v0.2.0) — 3-Tier Adaptive UI/UX, OKLCH/APCA/CVD & Auto-Hibernation', () => {
  it('computes accurate OKLCH roundtrips, APCA Lc polarity/thresholds, and anti-halation clamping', () => {
    const graphiteOklch = hexToOklch('#101216');
    expect(graphiteOklch.l).toBeGreaterThan(0.1);
    expect(graphiteOklch.l).toBeLessThan(0.25);
    const roundtrip = oklchToHex(graphiteOklch);
    expect(roundtrip).toMatch(/^#[0-9A-F]{6}$/);

    // Polarity checks
    expect(apcaContrastLc('#000000', '#FFFFFF')).toBeGreaterThan(100);
    expect(apcaContrastLc('#FFFFFF', '#000000')).toBeLessThan(-100);

    // Every built-in theme must pass APCA terminal readability (|Lc| >= 75)
    for (const theme of BUILTIN_THEMES) {
      const audit = auditContrast(theme.terminal.foreground, theme.terminal.background);
      expect(audit.wcagAA, `${theme.meta.id} WCAG AA`).toBe(true);
      expect(audit.apcaAbsLc, `${theme.meta.id} APCA Lc`).toBeGreaterThanOrEqual(75);
    }

    // clampTextForApca elevates low-contrast text to |Lc| >= 75
    const fixedDark = clampTextForApca('#3A3F4B', '#12151B', 75);
    expect(Math.abs(apcaContrastLc(fixedDark, '#12151B'))).toBeGreaterThanOrEqual(75);

    const fixedLight = clampTextForApca('#B8BEC8', '#F6F7F9', 75);
    expect(Math.abs(apcaContrastLc(fixedLight, '#F6F7F9'))).toBeGreaterThanOrEqual(75);

    // OKLCH generated theme prevents pure #000000 / #FFFFFF background halation
    const gen = generateOklchTheme({
      id: 'oklch-test',
      name: 'OKLCH Test',
      appearance: 'dark',
      baseBgHex: '#000000',
      accentHex: '#4F8CFF',
    });
    expect(gen.terminal.background).not.toBe('#000000');
    expect(auditContrast(gen.terminal.foreground, gen.terminal.background).apcaPassTerminal).toBe(true);

    // Wallpaper extractor builds APCA-compliant OKLCH theme from RGBA samples
    const samples = new Uint8ClampedArray(64 * 4);
    for (let i = 0; i < 64; i++) {
      samples[i * 4] = 28;
      samples[i * 4 + 1] = 110;
      samples[i * 4 + 2] = 220;
      samples[i * 4 + 3] = 255;
    }
    const wallTheme = extractOklchPaletteFromRgbaSamples(samples, { name: 'Ocean' });
    expect(auditContrast(wallTheme.terminal.foreground, wallTheme.terminal.background).apcaPassTerminal).toBe(true);

    const minScrim = computeMinimumScrimOpacity('#101216', '#E5E8F1', 75);
    expect(minScrim).toBeGreaterThanOrEqual(0.55);
    expect(minScrim).toBeLessThanOrEqual(0.95);
  });

  it('simulates CVD modes distinctly (Protanopia, Deuteranopia, Tritanopia, Grayscale)', () => {
    const red = '#E53935';
    expect(simulateCvdHex(red, 'none')).toBe(red);
    expect(simulateCvdHex(red, 'protanopia')).not.toBe(red);
    expect(simulateCvdHex(red, 'deuteranopia')).not.toBe(red);
    expect(simulateCvdHex(red, 'tritanopia')).not.toBe(red);
    const gray = simulateCvdHex(red, 'grayscale');
    expect(gray.slice(1, 3)).toBe(gray.slice(3, 5));
    expect(gray.slice(3, 5)).toBe(gray.slice(5, 7));
  });

  it('migrates v0.1.0 (schemaVersion: 1) settings to v2 cleanly and enforces strict Theme Pack validation', () => {
    const v1Config = {
      schemaVersion: 1,
      locale: 'vi',
      themeId: 'nord',
      reducedMotion: false,
      terminal: {
        fontSize: 15,
        scrollback: 8000,
      },
    };
    const migrated = migrateUserSettings(v1Config);
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.locale).toBe('vi');
    expect(migrated.themeId).toBe('nord');
    expect(migrated.terminal.fontSize).toBe(15);
    expect(migrated.ambient.cursorTrail).toBe('off');
    expect(migrated.ambient.backdrop.type).toBe('none');
    expect(migrated.ambient.contextTinting).toBe(true);
    expect(migrated.ambient.tabLayout).toBe('horizontal');

    // Valid .termi-theme.json pack roundtrip
    const packJson = serializeThemePack(GRAPHITE_GLASS_THEME, {
      uiDensity: 'compact',
      motionLevel: 'subtle',
      cursorTrail: 'sweep',
      scrimOpacity: 0.78,
    });
    const okRes = parseAndValidateThemePackJson(packJson);
    expect(okRes.ok).toBe(true);
    expect(okRes.pack?.ambient?.cursorTrail).toBe('sweep');

    // Reject unknown/unsafe keys (customCss, shader, script) & unsafe scrimOpacity
    const evilPack = JSON.stringify({
      schemaVersion: 2,
      format: 'termi-theme-pack',
      theme: GRAPHITE_GLASS_THEME,
      customCss: 'body { display: none }',
    });
    expect(parseAndValidateThemePackJson(evilPack).ok).toBe(false);

    const evilShader = JSON.stringify({
      schemaVersion: 2,
      format: 'termi-theme-pack',
      theme: GRAPHITE_GLASS_THEME,
      shader: 'void main() {}',
    });
    expect(parseAndValidateThemePackJson(evilShader).ok).toBe(false);

    const weakScrim = JSON.stringify({
      schemaVersion: 2,
      format: 'termi-theme-pack',
      theme: GRAPHITE_GLASS_THEME,
      ambient: { scrimOpacity: 0.2 },
    });
    expect(parseAndValidateThemePackJson(weakScrim).ok).toBe(false);

    // Reject invalid unfocusedPaneDim out of bounds
    expect(() =>
      UserSettingsSchema.parse({
        schemaVersion: 2,
        ambient: { unfocusedPaneDim: 0.95 },
      })
    ).toThrow();
  });

  it('hibernates Tier 3 effects immediately on battery, blur, minimize, suspend, lock, or low-memory mode', () => {
    const base = {
      onBattery: false,
      systemSuspended: false,
      screenLocked: false,
      windowFocused: true,
      windowMinimized: false,
      lowMemoryMode: false,
      performanceMode: false,
      reducedMotion: false,
      pauseOnBattery: true,
      pauseWhenUnfocused: true,
    };

    expect(evaluateEffectsHibernation(base)).toEqual({
      hibernated: false,
      reasons: [],
      tier3Allowed: true,
      blurAllowed: true,
    });

    expect(evaluateEffectsHibernation({ ...base, onBattery: true }).hibernated).toBe(true);
    expect(evaluateEffectsHibernation({ ...base, windowFocused: false }).hibernated).toBe(true);
    expect(evaluateEffectsHibernation({ ...base, windowMinimized: true }).hibernated).toBe(true);
    expect(evaluateEffectsHibernation({ ...base, systemSuspended: true }).blurAllowed).toBe(false);
    expect(evaluateEffectsHibernation({ ...base, screenLocked: true }).hibernated).toBe(true);
    expect(evaluateEffectsHibernation({ ...base, lowMemoryMode: true }).blurAllowed).toBe(false);
    expect(evaluateEffectsHibernation({ ...base, performanceMode: true }).tier3Allowed).toBe(false);
    expect(evaluateEffectsHibernation({ ...base, reducedMotion: true }).hibernated).toBe(true);

    // Scheduled appearance switch
    expect(
      resolveScheduledAppearance({ lightStartHour: 7, darkStartHour: 19 }, new Date(2026, 11, 24, 10, 0))
    ).toBe('light');
    expect(
      resolveScheduledAppearance({ lightStartHour: 7, darkStartHour: 19 }, new Date(2026, 11, 24, 22, 0))
    ).toBe('dark');
  });

  it('classifies context tinting accurately with CVD-safe labels', () => {
    expect(classifySessionContext({ isElevated: true })).toEqual({ kind: 'admin', label: 'ADMIN' });
    expect(classifySessionContext({ activeCommand: 'ssh ubuntu@prod-web-01' })).toEqual({
      kind: 'prod',
      label: 'PROD',
    });
    expect(classifySessionContext({ activeCommand: 'kubectl get pods --context staging' })).toEqual({
      kind: 'staging',
      label: 'STAGING',
    });
    expect(classifySessionContext({ shellKind: 'wsl' })).toEqual({ kind: 'wsl', label: 'WSL' });
    expect(classifySessionContext({ activeCommand: 'ssh dev-box' })).toEqual({
      kind: 'dev',
      label: 'DEV',
    });
    expect(classifySessionContext({ shellKind: 'pwsh', title: 'PowerShell 7' })).toEqual({
      kind: 'default',
      label: '',
    });
  });
});
