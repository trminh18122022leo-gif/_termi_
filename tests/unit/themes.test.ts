import { describe, expect, it } from 'vitest';
import {
  BUILTIN_THEMES,
  GRAPHITE_GLASS_THEME,
  contrastRatio,
  generateThemeFromColorSet,
  parseAndValidateThemeJson,
} from '../../packages/shared/src/index.js';

describe('Theme Engine & Design System Tokens', () => {
  it('enforces exact Graphite Glass palette tokens', () => {
    expect(GRAPHITE_GLASS_THEME.app.background).toBe('#101216');
    expect(GRAPHITE_GLASS_THEME.app.surface).toBe('#1A202B');
    expect(GRAPHITE_GLASS_THEME.app.elevatedSurface).toBe('#232B38');
    expect(GRAPHITE_GLASS_THEME.app.glassSurface).toBe('#303744');
    expect(GRAPHITE_GLASS_THEME.app.border).toBe('#414A59');
    expect(GRAPHITE_GLASS_THEME.app.subtleBorder).toBe('#303846');
    expect(GRAPHITE_GLASS_THEME.app.textPrimary).toBe('#E5E8F1');
    expect(GRAPHITE_GLASS_THEME.app.textSecondary).toBe('#B8C3D6');
    expect(GRAPHITE_GLASS_THEME.app.textMuted).toBe('#8998AE');
    expect(GRAPHITE_GLASS_THEME.app.accent).toBe('#AEC3F0');
    expect(GRAPHITE_GLASS_THEME.app.success).toBe('#92D5AC');
    expect(GRAPHITE_GLASS_THEME.app.warning).toBe('#E4BD83');
    expect(GRAPHITE_GLASS_THEME.app.error).toBe('#F28B9A');
  });

  it('preserves all 7 v0.1.0 core themes first and ships 19 contrast-verified built-in themes', () => {
    const ids = BUILTIN_THEMES.map((t) => t.meta.id);
    expect(ids.slice(0, 7)).toEqual([
      'graphite-glass',
      'porcelain-light',
      'midnight-glass',
      'tokyo-night',
      'nord',
      'pure-oled',
      'high-contrast',
    ]);
    expect(BUILTIN_THEMES).toHaveLength(19);
    for (const expected of [
      'catppuccin-mocha',
      'catppuccin-latte',
      'tokyo-night-day',
      'rose-pine',
      'rose-pine-dawn',
      'kanagawa-wave',
      'kanagawa-lotus',
      'flexoki-ink',
      'flexoki-paper',
      'ottosson-oklab',
      'vscode-modern-dark',
      'vscode-modern-light',
    ]) {
      expect(ids).toContain(expected);
    }

    for (const theme of BUILTIN_THEMES) {
      const uiContrast = contrastRatio(theme.app.textPrimary, theme.app.background);
      const termContrast = contrastRatio(theme.terminal.foreground, theme.terminal.background);
      expect(uiContrast, `${theme.meta.id} UI contrast`).toBeGreaterThanOrEqual(4.5);
      expect(termContrast, `${theme.meta.id} terminal contrast`).toBeGreaterThanOrEqual(4.5);
    }

    const hc = BUILTIN_THEMES.find((t) => t.meta.id === 'high-contrast')!;
    expect(contrastRatio(hc.app.textPrimary, hc.app.background)).toBeGreaterThanOrEqual(15);
  });

  it('generates a complete theme from a Themer-inspired ColorSet with interpolated shades', () => {
    const generated = generateThemeFromColorSet({
      schemaVersion: 1,
      id: 'slate-custom',
      name: 'Slate Custom',
      author: 'Test',
      appearance: 'dark',
      colors: {
        shade0: '#12151C',
        shade7: '#ECEFF6',
        accent0: '#F07178',
        accent1: '#F78C6C',
        accent2: '#FFCB6B',
        accent3: '#C3E88D',
        accent4: '#89DDFF',
        accent5: '#82AAFF',
        accent6: '#C792EA',
        accent7: '#FF5370',
      },
    });

    expect(generated.meta.id).toBe('slate-custom');
    expect(generated.app.background).toBe('#12151C');
    expect(generated.app.textPrimary).toBe('#ECEFF6');
    expect(generated.terminal.ansi.blue).toBe('#82AAFF');
    expect(generated.app.surface).not.toBe('#12151C');
  });

  it('rejects non-JSON / JS code payloads safely without evaluation', () => {
    const res = parseAndValidateThemeJson('module.exports = { colors: {} }');
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toContain('Invalid JSON');
  });

  it('parses valid ThemerColorSet JSON via import validator', () => {
    const payload = JSON.stringify({
      schemaVersion: 1,
      id: 'import-test',
      name: 'Import Test',
      appearance: 'dark',
      colors: {
        shade0: '#111318',
        shade7: '#F0F3FA',
        accent0: '#F28B9A',
        accent1: '#E8A87C',
        accent2: '#E4BD83',
        accent3: '#92D5AC',
        accent4: '#84D2DC',
        accent5: '#AEC3F0',
        accent6: '#C8A8F0',
        accent7: '#F7A8B4',
      },
    });

    const res = parseAndValidateThemeJson(payload);
    expect(res.ok).toBe(true);
    expect(res.theme?.meta.id).toBe('import-test');
  });
});
