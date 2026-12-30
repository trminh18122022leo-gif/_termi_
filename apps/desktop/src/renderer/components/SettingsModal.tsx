import React, { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Switch from '@radix-ui/react-switch';
import {
  Activity,
  AlertTriangle,
  Check,
  Code2,
  Download,
  ExternalLink,
  Image,
  Keyboard,
  Layers,
  Palette,
  RotateCcw,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { TAB_COLOR_PRESETS, useTermiStore } from '../store/useTermiStore.js';
import { ExtensionsManagerPanel } from './ExtensionsManagerPanel.js';
import { useI18n } from '../i18n/messages.js';
import {
  auditContrast,
  detectKeybindingConflicts,
  eventToKeyChord,
  exportThemeToWindowsTerminalScheme,
  extractOklchPaletteFromRgbaSamples,
  fuzzyMatchScore,
  generateOklchTheme,
  resolveEffectiveKeybindings,
  simulateCvdHex,
  TERMI_ACTION_DEFINITIONS,
  type AppLocale,
  type BackdropMaterial,
  type BellStyle,
  type CvdSimulationMode,
  type ProfileOverride,
  type TermiActionId,
  type UpdaterStateSnapshot,
} from '@termi/shared';

const SETTINGS_SEARCH_INDEX: Array<{
  id: keyof ReturnType<typeof useI18n>['settings']['searchIndex'];
  tab: 'appearance' | 'terminal' | 'profiles' | 'keybindings' | 'intellisense' | 'security' | 'extensions' | 'diagnostics';
  keywords: string;
}> = [
  { id: 'theme', tab: 'appearance', keywords: 'dark light porcelain graphite tokyo nord oled contrast' },
  { id: 'language', tab: 'appearance', keywords: 'locale i18n vietnamese' },
  { id: 'backdrop', tab: 'appearance', keywords: 'glass blur opacity transparency' },
  { id: 'focus', tab: 'appearance', keywords: 'performance animation' },
  { id: 'font', tab: 'terminal', keywords: 'cascadia jetbrains mono weight cursor' },
  { id: 'renderer', tab: 'terminal', keywords: 'gpu fallback wasm ghostty libghostty' },
  { id: 'scrollback', tab: 'terminal', keywords: 'memory history' },
  { id: 'sixel', tab: 'terminal', keywords: 'graphics image' },
  { id: 'kitty', tab: 'terminal', keywords: 'shift enter protocol claude neovim' },
  { id: 'tray', tab: 'terminal', keywords: 'instant launch startup background' },
  { id: 'paste', tab: 'terminal', keywords: 'clipboard warning bracketed' },
  { id: 'quake', tab: 'terminal', keywords: 'global shortcut monitor height' },
  { id: 'restore', tab: 'terminal', keywords: 'layout restore snapshot' },
  { id: 'profiles', tab: 'profiles', keywords: 'admin background image color' },
  { id: 'keybindings', tab: 'keybindings', keywords: 'hotkey bind conflict' },
  { id: 'intellisense', tab: 'intellisense', keywords: 'completion popup smart basic off psreadline' },
  { id: 'dynamicSpecs', tab: 'intellisense', keywords: 'help cmdlet sha256 bundle' },
  { id: 'osc52', tab: 'security', keywords: 'cwe-150 shield clipboard deny ask focused' },
  { id: 'vtQueries', tab: 'security', keywords: 'cwe-150 xtwinops rce echo loop' },
  { id: 'explorer', tab: 'security', keywords: 'hkcu shell integration' },
  { id: 'cliShim', tab: 'security', keywords: 'cmd shim' },
  { id: 'defaultTerm', tab: 'security', keywords: 'windows settings' },
  { id: 'mcpGateway', tab: 'security', keywords: 'mcp agent gateway loopback rbac approval token' },
  { id: 'osc7501', tab: 'security', keywords: 'osc 7501 agent status notification privacy remote ssh heuristic' },
  { id: 'extensions', tab: 'extensions', keywords: 'plugin wasm pack extension sandbox' },
  { id: 'diagnostics', tab: 'diagnostics', keywords: 'ram cpu telemetry latency' },
];
import type {
  DiagnosticsMetricsResponse,
  IntelliSenseMetricsResponse,
  WindowsShellStatusResponse,
} from '../../preload/index.js';

const FONT_PRESETS = [
  'Cascadia Code, JetBrains Mono, Consolas, Segoe UI Emoji, monospace',
  'Monaspace Neon, Cascadia Code, JetBrains Mono, Consolas, Segoe UI Emoji, monospace',
  'Monaspace Argon, Cascadia Code, JetBrains Mono, Consolas, Segoe UI Emoji, monospace',
  'Maple Mono, Cascadia Code, JetBrains Mono, Consolas, Segoe UI Emoji, monospace',
  'JetBrains Mono, Cascadia Code, Consolas, Segoe UI Emoji, monospace',
  'Cascadia Code NF, Cascadia Mono, Consolas, Segoe UI Emoji, monospace',
  'Consolas, Menlo, Segoe UI Emoji, monospace',
  'Menlo, Monaco, monospace',
];

export const SettingsModal: React.FC = () => {
  const open = useTermiStore((s) => s.settingsOpen);
  const settingsTab = useTermiStore((s) => s.settingsTab);
  const setSettingsOpen = useTermiStore((s) => s.setSettingsOpen);

  const settings = useTermiStore((s) => s.settings);
  const themes = useTermiStore((s) => s.themes);
  const profiles = useTermiStore((s) => s.profiles);
  const appInfo = useTermiStore((s) => s.appInfo);
  const securityStatus = useTermiStore((s) => s.securityStatus);
  const previousThemeId = useTermiStore((s) => s.previousThemeId);
  const mcpGatewayState = useTermiStore((s) => s.mcpGatewayState);
  const setMcpGatewayEnabled = useTermiStore((s) => s.setMcpGatewayEnabled);
  const setActiveView = useTermiStore((s) => s.setActiveView);
  const themePackRollback = useTermiStore((s) => s.themePackRollback);
  const hibernation = useTermiStore((s) => s.hibernation);
  const activeTheme = useTermiStore((s) => s.getActiveTheme());

  const updateSettings = useTermiStore((s) => s.updateSettings);
  const resetSettings = useTermiStore((s) => s.resetSettings);
  const setPreviewThemeId = useTermiStore((s) => s.setPreviewThemeId);
  const importThemeJson = useTermiStore((s) => s.importThemeJson);
  const importThemePackJson = useTermiStore((s) => s.importThemePackJson);
  const rollbackThemePack = useTermiStore((s) => s.rollbackThemePack);
  const deleteCustomTheme = useTermiStore((s) => s.deleteCustomTheme);
  const setSettingsJsonOpen = useTermiStore((s) => s.setSettingsJsonOpen);
  const t = useI18n();

  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [settingsSearch, setSettingsSearch] = useState('');
  const [kbQuery, setKbQuery] = useState('');
  const [recordingAction, setRecordingAction] = useState<TermiActionId | null>(null);
  const [winShellStatus, setWinShellStatus] = useState<WindowsShellStatusResponse | null>(null);
  const [winShellMessage, setWinShellMessage] = useState<string | null>(null);
  const [updaterState, setUpdaterState] = useState<UpdaterStateSnapshot | null>(null);
  const [dynamicSpecStatus, setDynamicSpecStatus] = useState<{
    totalDynamicSpecs: number;
    localHelpCount: number;
    powershellCmdletCount: number;
    communityBundleCount: number;
  } | null>(null);
  const [dynamicSpecFeedback, setDynamicSpecFeedback] = useState<string | null>(null);
  const [syncBundleUrl, setSyncBundleUrl] = useState('');
  const [syncBundleSha, setSyncBundleSha] = useState('');

  const [importText, setImportText] = useState('');
  const [importFeedback, setImportFeedback] = useState<{
    type: 'ok' | 'error';
    messages: string[];
  } | null>(null);
  const [exportCopied, setExportCopied] = useState(false);
  const [wtCopied, setWtCopied] = useState(false);
  const [studioName, setStudioName] = useState('Studio Slate');
  const [studioMode, setStudioMode] = useState<'dark' | 'light'>('dark');
  const [studioBg, setStudioBg] = useState('#11161F');
  const [studioFg, setStudioFg] = useState('#E8EDF7');
  const [studioAccent, setStudioAccent] = useState('#8CB4FF');
  const [themeFilter, setThemeFilter] = useState<'all' | 'dark' | 'light'>('all');
  const [cvdMode, setCvdMode] = useState<CvdSimulationMode>('none');
  const [altComparing, setAltComparing] = useState(false);
  const [packCopied, setPackCopied] = useState(false);
  const [metrics, setMetrics] = useState<DiagnosticsMetricsResponse | null>(null);
  const [isMetrics, setIsMetrics] = useState<IntelliSenseMetricsResponse | null>(null);
  const [historyClearedNote, setHistoryClearedNote] = useState(false);
  const lastPointerPos = React.useRef<{ x: number; y: number } | null>(null);

  const refreshMetrics = async () => {
    const [m, ism] = await Promise.all([
      window.termi.diagnostics.getMetrics(),
      window.termi.intellisense.getMetrics(),
    ]);
    setMetrics(m);
    setIsMetrics(ism);
  };

  useEffect(() => {
    if (open && (settingsTab === 'diagnostics' || settingsTab === 'intellisense')) {
      void refreshMetrics();
      if (settingsTab === 'intellisense') {
        void window.termi.intellisense.getDynamicStatus().then(setDynamicSpecStatus);
      }
    }
    if (open && settingsTab === 'security') {
      void window.termi.windowsShell.getStatus().then(setWinShellStatus);
      void window.termi.updater.getState().then(setUpdaterState);
      return window.termi.updater.onStateChanged(setUpdaterState);
    }
    if (open && settingsTab === 'profiles' && !selectedProfileId && profiles.length > 0) {
      setSelectedProfileId(profiles[0].id);
    }
  }, [open, settingsTab, profiles.length]);

  // Alt-hold Instant Compare inside Appearance & Ambient Studio
  useEffect(() => {
    if (!open || settingsTab !== 'appearance') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && !e.repeat && previousThemeId && previousThemeId !== settings.themeId) {
        setAltComparing(true);
        setPreviewThemeId(previousThemeId);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        setAltComparing(false);
        setPreviewThemeId(null);
      }
    };
    const onBlur = () => {
      setAltComparing(false);
      setPreviewThemeId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      setAltComparing(false);
    };
  }, [open, settingsTab, previousThemeId, settings.themeId, setPreviewThemeId]);

  const effectiveKeybindings = resolveEffectiveKeybindings(
    settings.keybindings,
    appInfo?.platform ?? 'win32'
  );
  const keybindingConflicts = detectKeybindingConflicts(effectiveKeybindings);

  const updateProfileOverride = async (profileId: string, patch: Partial<ProfileOverride>) => {
    const existing = settings.profileOverrides?.[profileId] ?? {};
    const nextOverrides = {
      ...(settings.profileOverrides ?? {}),
      [profileId]: { ...existing, ...patch },
    };
    await updateSettings({ profileOverrides: nextOverrides });
  };

  const resetProfileOverride = async (profileId: string) => {
    const nextOverrides = { ...(settings.profileOverrides ?? {}) };
    delete nextOverrides[profileId];
    await updateSettings({ profileOverrides: nextOverrides });
  };

  const handleImport = async () => {
    const res = await importThemeJson(importText);
    if (res.ok) {
      setImportFeedback({
        type: 'ok',
        messages:
          res.warnings.length > 0
            ? [t.settings.importOkWithWarnings, ...res.warnings]
            : [t.settings.importOkClean],
      });
      setImportText('');
    } else {
      setImportFeedback({
        type: 'error',
        messages: res.errors.length > 0 ? res.errors : [t.settings.importFailed],
      });
    }
  };

  const handleExport = async () => {
    const res = await window.termi.themes.exportTheme(activeTheme.meta.id);
    if (res.ok && res.json) {
      await navigator.clipboard.writeText(res.json);
      setExportCopied(true);
      setTimeout(() => setExportCopied(false), 1800);
    }
  };

  const handleExportWindowsTerminal = async () => {
    const snippet = exportThemeToWindowsTerminalScheme(activeTheme);
    await navigator.clipboard.writeText(snippet);
    setWtCopied(true);
    setTimeout(() => setWtCopied(false), 1800);
  };

  const handleGenerateCustomTheme = async () => {
    const slug =
      studioName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'custom-studio';
    const generated = generateOklchTheme({
      id: `studio-${slug}`,
      name: studioName.trim() || 'Custom Studio',
      author: 'Termi OKLCH Studio',
      appearance: studioMode,
      baseBgHex: studioBg,
      textHex: studioFg,
      accentHex: studioAccent,
    });
    const res = await importThemeJson(JSON.stringify(generated));
    if (res.ok) {
      setImportFeedback({
        type: 'ok',
        messages: [
          t.settings.generatedThemeOk.replace('{name}', generated.meta.name),
          ...res.warnings,
        ],
      });
    } else {
      setImportFeedback({ type: 'error', messages: res.errors });
    }
  };

  const handleExportThemePack = async () => {
    const res = await window.termi.themes.exportThemePack(activeTheme.meta.id);
    if (res.ok && res.json) {
      await navigator.clipboard.writeText(res.json);
      setPackCopied(true);
      setTimeout(() => setPackCopied(false), 1800);
    }
  };

  const handleImportPackOrTheme = async () => {
    if (importText.includes('"termi-theme-pack"')) {
      const res = await importThemePackJson(importText);
      if (res.ok) {
        setImportFeedback({
          type: 'ok',
          messages: [t.settings.packImportedMsg, ...res.warnings],
        });
        setImportText('');
      } else {
        setImportFeedback({ type: 'error', messages: res.errors });
      }
      return;
    }
    await handleImport();
  };

  const handleAutoThemeFromWallpaper = async () => {
    const pick = await window.termi.app.pickBackgroundImage();
    if (!pick.ok || !pick.filePath) return;
    const data = await window.termi.app.getBackgroundImageData(pick.filePath);
    if (!data.ok || !data.dataUrl) {
      setImportFeedback({ type: 'error', messages: [data.error ?? t.settings.failedLoadImage] });
      return;
    }
    const img = new window.Image();
    img.onload = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 48;
      canvas.height = 48;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 48, 48);
      const samples = ctx.getImageData(0, 0, 48, 48).data;
      const theme = extractOklchPaletteFromRgbaSamples(samples, {
        name: studioName.trim() || 'Wallpaper OKLCH',
        appearance: studioMode,
      });
      setStudioBg(theme.terminal.background);
      setStudioFg(theme.terminal.foreground);
      setStudioAccent(theme.app.accent);
      const res = await importThemeJson(JSON.stringify(theme));
      if (res.ok) {
        setImportFeedback({
          type: 'ok',
          messages: [t.settings.extractedPaletteOk.replace('{name}', theme.meta.name)],
        });
      }
    };
    img.src = data.dataUrl;
  };

  const studioAudit = auditContrast(studioFg, studioBg);
  const studioContrast = studioAudit.wcagRatio;
  const visibleThemes = themes.filter((th) =>
    themeFilter === 'all' ? true : th.appearance === themeFilter
  );
  const ambient = settings.ambient;

  return (
    <Dialog.Root open={open} onOpenChange={(next) => setSettingsOpen(next)}>
      <Dialog.Portal>
        <Dialog.Overlay className="termi-dialog-overlay" />
        <Dialog.Content
          className="termi-dialog-content"
          aria-describedby={undefined}
          data-testid="settings-modal"
        >
            <div className="termi-settings-header">
              <Dialog.Title className="termi-settings-title">{t.settings.title}</Dialog.Title>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  style={{ height: 28, padding: '0 10px', fontSize: 11.5 }}
                  data-testid="btn-open-settings-json"
                  onClick={() => {
                    setSettingsOpen(false);
                    setSettingsJsonOpen(true);
                  }}
                >
                  <Code2 size={13} /> {t.settings.openSettingsJson}
                </button>
                <button
                  type="button"
                  className="termi-icon-btn"
                  aria-label={t.settings.close}
                  onClick={() => setSettingsOpen(false)}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

          <div className="termi-settings-body">
            <nav className="termi-settings-nav" aria-label={t.settings.navAriaLabel}>
              <div className="termi-settings-search-wrap">
                <input
                  type="text"
                  className="termi-input termi-settings-search"
                  placeholder={t.settings.globalSearchPlaceholder}
                  data-testid="settings-global-search"
                  value={settingsSearch}
                  onChange={(e) => setSettingsSearch(e.target.value)}
                />
                {settingsSearch.trim().length > 0 && (
                  <div className="termi-settings-search-results" data-testid="settings-search-results">
                    {SETTINGS_SEARCH_INDEX.map((item) => {
                      const label = t.settings.searchIndex[item.id];
                      return {
                        item,
                        label,
                        score: fuzzyMatchScore(settingsSearch, `${label} ${item.tab} ${item.keywords}`),
                      };
                    })
                      .filter((r) => r.score >= 0)
                      .sort((a, b) => b.score - a.score)
                      .slice(0, 6)
                      .map(({ item, label }) => (
                        <button
                          key={item.id}
                          type="button"
                          className="termi-settings-search-item"
                          data-testid={`settings-search-hit-${item.id}`}
                          onClick={() => {
                            setSettingsOpen(true, item.tab);
                            setSettingsSearch('');
                          }}
                        >
                          <span>{label}</span>
                          <span className="termi-kbd">
                            {t.settings.searchTabLabels[item.tab]}
                          </span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'appearance' ? 'is-active' : ''}`}
                onClick={() => setSettingsOpen(true, 'appearance')}
              >
                <Palette size={15} />
                {t.settings.tabAppearance}
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'terminal' ? 'is-active' : ''}`}
                onClick={() => setSettingsOpen(true, 'terminal')}
              >
                <Terminal size={15} />
                {t.settings.tabTerminal}
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'intellisense' ? 'is-active' : ''}`}
                onClick={() => setSettingsOpen(true, 'intellisense')}
              >
                <Sparkles size={15} />
                {t.settings.tabIntellisense}
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'security' ? 'is-active' : ''}`}
                data-testid="settings-nav-security"
                onClick={() => setSettingsOpen(true, 'security')}
              >
                <Shield size={15} />
                {t.settings.tabSecurity}
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'diagnostics' ? 'is-active' : ''}`}
                onClick={() => setSettingsOpen(true, 'diagnostics')}
              >
                <Activity size={15} />
                {t.settings.tabDiagnostics}
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'profiles' ? 'is-active' : ''}`}
                data-testid="settings-nav-profiles"
                onClick={() => setSettingsOpen(true, 'profiles')}
              >
                <Layers size={15} />
                {t.settings.tabProfiles}
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'keybindings' ? 'is-active' : ''}`}
                data-testid="settings-nav-keybindings"
                onClick={() => setSettingsOpen(true, 'keybindings')}
              >
                <Keyboard size={15} />
                {t.settings.tabKeybindings}
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'extensions' ? 'is-active' : ''}`}
                data-testid="settings-nav-extensions"
                onClick={() => setSettingsOpen(true, 'extensions')}
              >
                <Sparkles size={15} />
                {t.settings.tabExtensions}
              </button>
            </nav>

            <div className="termi-settings-panel">
              {settingsTab === 'extensions' && <ExtensionsManagerPanel />}
              {settingsTab === 'appearance' && (
                <>
                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.languageSection}</h3>
                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.languageLabel}</span>
                        <span className="termi-setting-desc">{t.settings.languageDesc}</span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-locale"
                        value={settings.locale ?? 'en'}
                        onChange={(e) =>
                          void updateSettings({ locale: e.target.value as AppLocale })
                        }
                      >
                        <option value="en">English</option>
                        <option value="vi">Tiếng Việt</option>
                      </select>
                    </div>
                  </section>

                  <section className="termi-setting-group" data-testid="wcag-apca-cvd-card">
                    <h3 className="termi-setting-group-title">{t.settings.customStudioTitle}</h3>
                    <div className="termi-info-card" style={{ gap: 10 }}>
                      <div style={{ fontSize: 11.5, color: 'var(--termi-text-muted)' }}>
                        {t.settings.customStudioDesc}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <input
                          type="text"
                          className="termi-input"
                          style={{ width: 150 }}
                          aria-label={t.settings.customThemeNameAria}
                          value={studioName}
                          onChange={(e) => setStudioName(e.target.value)}
                        />
                        <select
                          className="termi-select"
                          aria-label={t.settings.customThemeAppearanceAria}
                          value={studioMode}
                          onChange={(e) => {
                            const nextMode = e.target.value as 'dark' | 'light';
                            setStudioMode(nextMode);
                            if (nextMode === 'light') {
                              setStudioBg('#F5F7FA');
                              setStudioFg('#181E29');
                              setStudioAccent('#3567D6');
                            } else {
                              setStudioBg('#11161F');
                              setStudioFg('#E8EDF7');
                              setStudioAccent('#8CB4FF');
                            }
                          }}
                        >
                          <option value="dark">{t.settings.appearanceDark}</option>
                          <option value="light">{t.settings.appearanceLight}</option>
                        </select>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                          {t.settings.colorBg} <input type="color" value={studioBg} onChange={(e) => setStudioBg(e.target.value)} />
                        </label>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                          {t.settings.colorFg} <input type="color" value={studioFg} onChange={(e) => setStudioFg(e.target.value)} />
                        </label>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                          {t.settings.colorAccent} <input type="color" value={studioAccent} onChange={(e) => setStudioAccent(e.target.value)} />
                        </label>
                        <span
                          className={`termi-badge ${studioContrast >= 4.5 ? 'is-success' : 'is-warning'}`}
                          data-testid="studio-contrast-badge"
                        >
                          WCAG {studioContrast}:1
                        </span>
                        <span
                          className={`termi-badge ${studioAudit.apcaPassTerminal ? 'is-success' : 'is-warning'}`}
                          data-testid="studio-apca-badge"
                        >
                          APCA Lc {studioAudit.apcaLc}
                        </span>
                        <button
                          type="button"
                          className="termi-btn-secondary"
                          data-testid="btn-auto-theme-wallpaper"
                          onClick={() => void handleAutoThemeFromWallpaper()}
                        >
                          <Image size={12} /> {t.settings.autoThemeWallpaper}
                        </button>
                        <button
                          type="button"
                          className="termi-btn-primary"
                          data-testid="btn-generate-theme"
                          onClick={() => void handleGenerateCustomTheme()}
                        >
                          {t.settings.generateApply}
                        </button>
                      </div>

                      <div className="termi-setting-row" style={{ paddingTop: 4 }}>
                        <div className="termi-setting-row-text">
                          <span className="termi-setting-label">{t.settings.cvdSimulator}</span>
                        </div>
                        <select
                          className="termi-select"
                          data-testid="select-cvd-sim"
                          value={cvdMode}
                          onChange={(e) => setCvdMode(e.target.value as CvdSimulationMode)}
                        >
                          <option value="none">{t.settings.cvdNone}</option>
                          <option value="protanopia">{t.settings.cvdProtanopia}</option>
                          <option value="deuteranopia">{t.settings.cvdDeuteranopia}</option>
                          <option value="tritanopia">{t.settings.cvdTritanopia}</option>
                          <option value="grayscale">{t.settings.cvdGrayscale}</option>
                        </select>
                      </div>
                      <div className="termi-cvd-strip" data-testid="cvd-preview-strip">
                        {([
                          ['BG', studioBg],
                          ['FG', studioFg],
                          ['ERR', activeTheme.terminal.ansi.red],
                          ['WARN', activeTheme.terminal.ansi.yellow],
                          ['OK', activeTheme.terminal.ansi.green],
                          ['INFO', studioAccent],
                        ] as const).map(([label, hex]) => {
                          const sim = simulateCvdHex(hex, cvdMode);
                          const simBg = simulateCvdHex(studioBg, cvdMode);
                          const chipTextColor =
                            label === 'BG'
                              ? auditContrast('#F4F7FC', simBg).wcagRatio >=
                                auditContrast('#10141C', simBg).wcagRatio
                                ? '#F4F7FC'
                                : '#10141C'
                              : sim;
                          return (
                            <span
                              key={label}
                              className="termi-cvd-chip"
                              style={{ background: simBg, color: chipTextColor }}
                            >
                              <span
                                style={{
                                  width: 9,
                                  height: 9,
                                  borderRadius: 2,
                                  background: sim,
                                  border: label === 'BG' ? '1px solid currentColor' : 'none',
                                  display: 'inline-block',
                                }}
                              />
                              {label} {sim}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.themesTitle}</h3>
                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.followSystem}</span>
                        <span className="termi-setting-desc">{t.settings.followSystemDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.appearanceMode === 'system'}
                        onCheckedChange={(checked) =>
                          void updateSettings({
                            appearanceMode: checked ? 'system' : activeTheme.appearance,
                          })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-theme-filter-row">
                      {(['all', 'dark', 'light'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          className={`termi-filter-pill ${themeFilter === f ? 'is-active' : ''}`}
                          data-testid={`theme-filter-${f}`}
                          onClick={() => setThemeFilter(f)}
                        >
                          {f === 'all'
                            ? `${t.settings.filterAll} (${themes.length})`
                            : f === 'dark'
                              ? t.settings.filterDark
                              : t.settings.filterLight}
                        </button>
                      ))}
                      {previousThemeId && previousThemeId !== settings.themeId && (
                        <span
                          className={`termi-badge ${altComparing ? 'is-success' : ''}`}
                          data-testid="alt-compare-pill"
                        >
                          {altComparing ? t.settings.comparingPrevTheme : t.settings.holdAltCompare}
                        </span>
                      )}
                    </div>

                    <div
                      className="termi-theme-grid"
                      onPointerLeave={() => {
                        lastPointerPos.current = null;
                        setPreviewThemeId(null);
                      }}
                    >
                      {visibleThemes.map((theme) => {
                        const selected = activeTheme.meta.id === theme.meta.id;
                        return (
                          <div
                            key={theme.meta.id}
                            role="button"
                            tabIndex={0}
                            data-testid={`theme-card-${theme.meta.id}`}
                            className={`termi-theme-card ${selected ? 'is-selected' : ''}`}
                            onPointerMove={(e) => {
                              const prev = lastPointerPos.current;
                              if (!prev) {
                                lastPointerPos.current = { x: e.clientX, y: e.clientY };
                                return;
                              }
                              if (Math.hypot(e.clientX - prev.x, e.clientY - prev.y) > 4) {
                                lastPointerPos.current = { x: e.clientX, y: e.clientY };
                                if (activeTheme.meta.id !== theme.meta.id) {
                                  setPreviewThemeId(theme.meta.id);
                                }
                              }
                            }}
                            onClick={() => {
                              lastPointerPos.current = null;
                              setPreviewThemeId(null);
                              void updateSettings({
                                appearanceMode: theme.appearance,
                                themeId: theme.meta.id,
                                ...(theme.appearance === 'dark'
                                  ? { darkThemeId: theme.meta.id }
                                  : { lightThemeId: theme.meta.id }),
                              });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                void updateSettings({
                                  appearanceMode: theme.appearance,
                                  themeId: theme.meta.id,
                                });
                              }
                            }}
                          >
                            <div
                              className="termi-theme-preview"
                              style={{
                                background: theme.terminal.background,
                                color: theme.terminal.foreground,
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span style={{ color: theme.terminal.ansi.blue }}>~</span>
                                <span style={{ color: theme.terminal.ansi.green }}>git main</span>
                              </div>
                              <div className="termi-theme-swatches">
                                {[
                                  theme.terminal.ansi.red,
                                  theme.terminal.ansi.yellow,
                                  theme.terminal.ansi.green,
                                  theme.terminal.ansi.cyan,
                                  theme.terminal.ansi.blue,
                                  theme.terminal.ansi.magenta,
                                ].map((c, idx) => (
                                  <span
                                    key={idx}
                                    className="termi-theme-swatch"
                                    style={{ background: c }}
                                  />
                                ))}
                              </div>
                            </div>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 6,
                              }}
                            >
                              <span style={{ fontSize: 12, fontWeight: 500 }}>
                                {theme.meta.name}
                              </span>
                              {!theme.meta.builtIn && (
                                <button
                                  type="button"
                                  className="termi-icon-btn"
                                  style={{ width: 20, height: 20 }}
                                  title={t.settings.deleteCustomTheme}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void deleteCustomTheme(theme.meta.id);
                                  }}
                                >
                                  <Trash2 size={11} />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.modesTitle}</h3>

                    {appInfo?.platform === 'win32' && (
                      <div className="termi-setting-row">
                        <div className="termi-setting-row-text">
                          <span className="termi-setting-label">{t.settings.backdropMaterial}</span>
                          <span className="termi-setting-desc">{t.settings.backdropMaterialDesc}</span>
                        </div>
                        <select
                          className="termi-select"
                          data-testid="select-backdrop-material"
                          value={settings.backdropMaterial ?? 'none'}
                          onChange={(e) =>
                            void updateSettings({
                              backdropMaterial: e.target.value as BackdropMaterial,
                            })
                          }
                        >
                          <option value="none">{t.settings.backdropNone}</option>
                          <option value="mica">{t.settings.backdropMica}</option>
                          <option value="acrylic">{t.settings.backdropAcrylic}</option>
                          <option value="tabbed">{t.settings.backdropTabbed}</option>
                        </select>
                      </div>
                    )}

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.retroEffect}</span>
                        <span className="termi-setting-desc">{t.settings.retroEffectDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-retro-effect"
                        checked={Boolean(settings.retroEffect)}
                        onCheckedChange={(checked) => void updateSettings({ retroEffect: checked })}
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.cleanMode}</span>
                        <span className="termi-setting-desc">{t.settings.cleanModeDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.cleanMode}
                        onCheckedChange={(checked) => void updateSettings({ cleanMode: checked })}
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.focusMode}</span>
                        <span className="termi-setting-desc">{t.settings.focusModeDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.focusMode}
                        onCheckedChange={(checked) => void updateSettings({ focusMode: checked })}
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.reducedMotion}</span>
                        <span className="termi-setting-desc">{t.settings.reducedMotionDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-reduced-motion"
                        checked={settings.reducedMotion}
                        onCheckedChange={(checked) => void updateSettings({ reducedMotion: checked })}
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.performanceMode}</span>
                        <span className="termi-setting-desc">{t.settings.performanceModeDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.performanceMode}
                        onCheckedChange={(checked) =>
                          void updateSettings({ performanceMode: checked })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.surfaceOpacity} ({Math.round(settings.terminal.opacity * 100)}%)
                        </span>
                        <span className="termi-setting-desc">{t.settings.surfaceOpacityDesc}</span>
                      </div>
                      <input
                        type="range"
                        min={72}
                        max={100}
                        value={Math.round(settings.terminal.opacity * 100)}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: { opacity: Number(e.target.value) / 100 },
                          })
                        }
                      />
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.adaptiveAmbientTitle}</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.scheduledSwitch}</span>
                        <span className="termi-setting-desc">{t.settings.scheduledSwitchDesc}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <input
                          type="number"
                          className="termi-input"
                          style={{ width: 52 }}
                          min={0}
                          max={23}
                          title={t.settings.lightStartHourTitle}
                          value={ambient?.scheduledAppearance?.lightStartHour ?? 7}
                          onChange={(e) =>
                            void updateSettings({
                              ambient: { scheduledAppearance: { lightStartHour: Number(e.target.value) } },
                            })
                          }
                        />
                        <span className="termi-muted-sm">→</span>
                        <input
                          type="number"
                          className="termi-input"
                          style={{ width: 52 }}
                          min={0}
                          max={23}
                          title={t.settings.darkStartHourTitle}
                          value={ambient?.scheduledAppearance?.darkStartHour ?? 19}
                          onChange={(e) =>
                            void updateSettings({
                              ambient: { scheduledAppearance: { darkStartHour: Number(e.target.value) } },
                            })
                          }
                        />
                        <Switch.Root
                          className="termi-switch"
                          data-testid="switch-scheduled-appearance"
                          checked={Boolean(ambient?.scheduledAppearance?.enabled)}
                          onCheckedChange={(checked) =>
                            void updateSettings({ ambient: { scheduledAppearance: { enabled: checked } } })
                          }
                        >
                          <Switch.Thumb className="termi-switch-thumb" />
                        </Switch.Root>
                      </div>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.uiDensity}</span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-ui-density"
                        value={ambient?.uiDensity ?? 'comfortable'}
                        onChange={(e) =>
                          void updateSettings({
                            ambient: { uiDensity: e.target.value as 'compact' | 'comfortable' | 'spacious' },
                          })
                        }
                      >
                        <option value="compact">{t.settings.densityCompact}</option>
                        <option value="comfortable">{t.settings.densityComfortable}</option>
                        <option value="spacious">{t.settings.densitySpacious}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.tabLayout}</span>
                        <span className="termi-setting-desc">{t.settings.tabLayoutDesc}</span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-tab-layout"
                        value={ambient?.tabLayout ?? 'horizontal'}
                        onChange={(e) =>
                          void updateSettings({
                            ambient: { tabLayout: e.target.value as 'horizontal' | 'vertical' },
                          })
                        }
                      >
                        <option value="horizontal">{t.settings.tabLayoutHorizontal}</option>
                        <option value="vertical">{t.settings.tabLayoutVertical}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.motionLevel}</span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-motion-level"
                        value={ambient?.motionLevel ?? 'subtle'}
                        onChange={(e) =>
                          void updateSettings({
                            ambient: { motionLevel: e.target.value as 'full' | 'subtle' | 'off' },
                          })
                        }
                      >
                        <option value="full">{t.settings.motionFull}</option>
                        <option value="subtle">{t.settings.motionSubtle}</option>
                        <option value="off">{t.settings.motionOff}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.zenMode}</span>
                        <span className="termi-setting-desc">{t.settings.zenModeDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-zen-mode"
                        checked={Boolean(ambient?.zenMode)}
                        onCheckedChange={(checked) => void updateSettings({ ambient: { zenMode: checked } })}
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.contextTinting}</span>
                        <span className="termi-setting-desc">{t.settings.contextTintingDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-context-tinting"
                        checked={ambient?.contextTinting ?? true}
                        onCheckedChange={(checked) =>
                          void updateSettings({ ambient: { contextTinting: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.unfocusedDim} ({Math.round((ambient?.unfocusedPaneDim ?? 0.22) * 100)}%)
                        </span>
                      </div>
                      <input
                        type="range"
                        data-testid="range-unfocused-dim"
                        min={0}
                        max={55}
                        value={Math.round((ambient?.unfocusedPaneDim ?? 0.22) * 100)}
                        onChange={(e) =>
                          void updateSettings({
                            ambient: { unfocusedPaneDim: Number(e.target.value) / 100 },
                          })
                        }
                      />
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <h3 className="termi-setting-group-title">{t.settings.tier3Title}</h3>
                      <span
                        className={`termi-badge ${hibernation.hibernated ? 'is-warning' : 'is-success'}`}
                        data-testid="tier3-hibernation-status"
                      >
                        {hibernation.hibernated
                          ? `${t.settings.tier3PausedPrefix} (${hibernation.reasons.join(', ')})`
                          : t.settings.tier3Ready}
                      </span>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.cursorTrail}</span>
                        <span className="termi-setting-desc">{t.settings.cursorTrailDesc}</span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-cursor-trail"
                        value={ambient?.cursorTrail ?? 'off'}
                        onChange={(e) =>
                          void updateSettings({
                            ambient: {
                              cursorTrail: e.target.value as 'off' | 'warp' | 'sweep' | 'tail' | 'ripple',
                            },
                          })
                        }
                      >
                        <option value="off">{t.settings.trailOff}</option>
                        <option value="warp">{t.settings.trailWarp}</option>
                        <option value="sweep">{t.settings.trailSweep}</option>
                        <option value="tail">{t.settings.trailTail}</option>
                        <option value="ripple">{t.settings.trailRipple}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.ambientBackdrop}</span>
                        <span className="termi-setting-desc">
                          {ambient?.backdrop?.path
                            ? `${ambient.backdrop.type.toUpperCase()}: ${ambient.backdrop.path}`
                            : t.settings.ambientBackdropDesc}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="termi-btn-secondary"
                          onClick={async () => {
                            const res = await window.termi.app.pickAmbientMedia();
                            if (res.ok && res.filePath && res.kind) {
                              await updateSettings({
                                ambient: {
                                  backdrop: {
                                    type: res.kind,
                                    path: res.filePath,
                                    scrimOpacity: Math.max(0.55, ambient?.backdrop?.scrimOpacity ?? 0.78),
                                  },
                                },
                              });
                            }
                          }}
                        >
                          <Image size={12} /> {t.settings.chooseMedia}
                        </button>
                        {ambient?.backdrop?.type !== 'none' && (
                          <button
                            type="button"
                            className="termi-btn-secondary"
                            onClick={() =>
                              void updateSettings({ ambient: { backdrop: { type: 'none', path: null } } })
                            }
                          >
                            {t.settings.clear}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.contrastScrim} ({Math.round((ambient?.backdrop?.scrimOpacity ?? 0.78) * 100)}%)
                        </span>
                        <span className="termi-setting-desc">{t.settings.contrastScrimDesc}</span>
                      </div>
                      <input
                        type="range"
                        data-testid="range-scrim-opacity"
                        min={55}
                        max={96}
                        value={Math.round((ambient?.backdrop?.scrimOpacity ?? 0.78) * 100)}
                        onChange={(e) =>
                          void updateSettings({
                            ambient: { backdrop: { scrimOpacity: Number(e.target.value) / 100 } },
                          })
                        }
                      />
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.pauseOnBattery}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={ambient?.pauseOnBattery ?? true}
                        onCheckedChange={(checked) =>
                          void updateSettings({ ambient: { pauseOnBattery: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.pauseWhenUnfocused}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={ambient?.pauseWhenUnfocused ?? true}
                        onCheckedChange={(checked) =>
                          void updateSettings({ ambient: { pauseWhenUnfocused: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">
                      {t.settings.importExportTitle}
                    </h3>
                    <textarea
                      className="termi-textarea"
                      placeholder={t.settings.importPlaceholder}
                      value={importText}
                      onChange={(e) => setImportText(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="termi-btn-primary"
                        onClick={() => void handleImportPackOrTheme()}
                      >
                        <Upload size={13} />
                        {t.settings.validateImport}
                      </button>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        data-testid="btn-export-theme-pack"
                        onClick={() => void handleExportThemePack()}
                      >
                        {packCopied ? <Check size={13} /> : <Download size={13} />}
                        {packCopied ? t.settings.copiedThemePack : t.settings.exportThemePack}
                      </button>
                      {themePackRollback && (
                        <button
                          type="button"
                          className="termi-btn-secondary"
                          data-testid="btn-rollback-theme-pack"
                          onClick={() => void rollbackThemePack()}
                        >
                          <RotateCcw size={13} /> {t.settings.rollbackPack}
                        </button>
                      )}
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        onClick={() => void handleExport()}
                      >
                        {exportCopied ? <Check size={13} /> : <Download size={13} />}
                        {exportCopied ? t.settings.copiedTermiJson : t.settings.exportTermiJson}
                      </button>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        data-testid="btn-export-wt"
                        onClick={() => void handleExportWindowsTerminal()}
                      >
                        {wtCopied ? <Check size={13} /> : <Download size={13} />}
                        {wtCopied ? t.settings.copiedWtJson : t.settings.exportWtJson}
                      </button>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        onClick={() => void resetSettings()}
                      >
                        <RotateCcw size={13} />
                        {t.settings.resetPrefs}
                      </button>
                    </div>
                    {importFeedback && (
                      <div
                        className="termi-info-card"
                        style={{
                          borderColor:
                            importFeedback.type === 'ok'
                              ? 'var(--termi-success)'
                              : 'var(--termi-error)',
                        }}
                      >
                        {importFeedback.messages.map((m, i) => (
                          <div key={i}>{m}</div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}

              {settingsTab === 'terminal' && (
                <>
                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.typographyTitle}</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.fontFamily}</span>
                        <span className="termi-setting-desc">{t.settings.fontFamilyDesc}</span>
                      </div>
                      <select
                        className="termi-select"
                        value={
                          FONT_PRESETS.includes(settings.terminal.fontFamily)
                            ? settings.terminal.fontFamily
                            : FONT_PRESETS[0]
                        }
                        onChange={(e) =>
                          void updateSettings({ terminal: { fontFamily: e.target.value } })
                        }
                      >
                        {FONT_PRESETS.map((f) => (
                          <option key={f} value={f}>
                            {f.split(',')[0]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.fontSizeLabel} ({settings.terminal.fontSize}px)
                        </span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={24}
                        step={0.5}
                        value={settings.terminal.fontSize}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: { fontSize: Number(e.target.value) },
                          })
                        }
                      />
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.lineHeight} ({settings.terminal.lineHeight.toFixed(2)})
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1.0}
                        max={1.7}
                        step={0.04}
                        value={settings.terminal.lineHeight}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: { lineHeight: Number(e.target.value) },
                          })
                        }
                      />
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.cursorStyle}</span>
                      </div>
                      <select
                        className="termi-select"
                        value={settings.terminal.cursorStyle}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: {
                              cursorStyle: e.target.value as 'bar' | 'block' | 'underline',
                            },
                          })
                        }
                      >
                        <option value="bar">{t.settings.cursorBar}</option>
                        <option value="block">{t.settings.cursorBlock}</option>
                        <option value="underline">{t.settings.cursorUnderline}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.cursorBlink}</span>
                        <span className="termi-setting-desc">{t.settings.cursorBlinkDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.terminal.cursorBlink}
                        onCheckedChange={(checked) =>
                          void updateSettings({ terminal: { cursorBlink: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.renderingEngine}</span>
                        <span className="termi-setting-desc">{t.settings.renderingEngineDesc}</span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-renderer"
                        value={settings.terminal.rendererPreference}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: {
                              rendererPreference: e.target.value as 'auto' | 'webgl' | 'wasm' | 'dom',
                            },
                          })
                        }
                      >
                        <option value="auto">{t.settings.rendererAuto}</option>
                        <option value="webgl">{t.settings.rendererWebgl}</option>
                        <option value="wasm">{t.settings.rendererWasm}</option>
                        <option value="dom">{t.settings.rendererDom}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.scrollbackBuffer} ({settings.terminal.scrollback.toLocaleString()} {t.settings.linesUnit})
                        </span>
                        <span className="termi-setting-desc">
                          {t.settings.scrollbackBufferDesc}
                        </span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-scrollback"
                        value={String(settings.terminal.scrollback)}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: { scrollback: Number(e.target.value) },
                          })
                        }
                      >
                        <option value="1000">{`1,000 ${t.settings.linesUnit} (${t.settings.lowMemoryTag})`}</option>
                        <option value="2500">{`2,500 ${t.settings.linesUnit}`}</option>
                        <option value="5000">{`5,000 ${t.settings.linesUnit} (${t.settings.defaultTag})`}</option>
                        <option value="10000">{`10,000 ${t.settings.linesUnit}`}</option>
                        <option value="25000">{`25,000 ${t.settings.linesUnit}`}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.copyOnSelect}</span>
                        <span className="termi-setting-desc">{t.settings.copyOnSelectDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.terminal.copyOnSelect}
                        onCheckedChange={(checked) =>
                          void updateSettings({ terminal: { copyOnSelect: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.rightClickAction}</span>
                        <span className="termi-setting-desc">
                          {t.settings.rightClickActionDesc}
                        </span>
                      </div>
                      <select
                        className="termi-select"
                        value={settings.terminal.rightClickAction ?? 'context-menu'}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: {
                              rightClickAction: e.target.value as 'context-menu' | 'paste',
                            },
                          })
                        }
                      >
                        <option value="context-menu">{t.settings.rightClickContextMenu}</option>
                        <option value="paste">{t.settings.rightClickQuickPaste}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.warnMultiLinePaste}</span>
                        <span className="termi-setting-desc">
                          {t.settings.warnMultiLinePasteDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.terminal.warnOnMultiLinePaste ?? true}
                        onCheckedChange={(checked) =>
                          void updateSettings({ terminal: { warnOnMultiLinePaste: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.bellStyle}</span>
                        <span className="termi-setting-desc">
                          {t.settings.bellStyleDesc}
                        </span>
                      </div>
                      <select
                        className="termi-select"
                        value={settings.terminal.bellStyle ?? 'visual'}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: { bellStyle: e.target.value as BellStyle },
                          })
                        }
                      >
                        <option value="visual">{t.settings.bellVisual}</option>
                        <option value="audible">{t.settings.bellAudible}</option>
                        <option value="none">{t.settings.bellNone}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.fontWeightLigatures}</span>
                        <span className="termi-setting-desc">
                          {t.settings.fontWeightLigaturesDesc}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <select
                          className="termi-select"
                          value={settings.terminal.fontWeight ?? 'normal'}
                          onChange={(e) =>
                            void updateSettings({
                              terminal: {
                                fontWeight: e.target.value as 'normal' | '500' | '600' | 'bold',
                              },
                            })
                          }
                        >
                          <option value="normal">{t.settings.weightRegular}</option>
                          <option value="500">{t.settings.weightMedium}</option>
                          <option value="600">{t.settings.weightSemiBold}</option>
                          <option value="bold">{t.settings.weightBold}</option>
                        </select>
                        <Switch.Root
                          className="termi-switch"
                          checked={settings.terminal.fontLigatures ?? true}
                          onCheckedChange={(checked) =>
                            void updateSettings({ terminal: { fontLigatures: checked } })
                          }
                        >
                          <Switch.Thumb className="termi-switch-thumb" />
                        </Switch.Root>
                      </div>
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.defaultProfileTitle}</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.defaultShellProfile}</span>
                        <span className="termi-setting-desc">{t.settings.defaultShellDesc}</span>
                      </div>
                      <select
                        className="termi-select"
                        value={settings.terminal.defaultProfileId ?? ''}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: { defaultProfileId: e.target.value || null },
                          })
                        }
                      >
                        <option value="">{t.settings.systemDefault}</option>
                        {profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.defaultWorkingDir}</span>
                        <span className="termi-setting-desc">
                          {t.settings.defaultWorkingDirDescPrefix} {appInfo?.defaultCwd ?? t.settings.yourHomeDir}.
                        </span>
                      </div>
                      <input
                        type="text"
                        className="termi-input"
                        style={{ width: 220 }}
                        placeholder={appInfo?.defaultCwd ?? '~'}
                        value={settings.terminal.defaultCwd}
                        onChange={(e) =>
                          void updateSettings({ terminal: { defaultCwd: e.target.value } })
                        }
                      />
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.startupBehavior}</span>
                        <span className="termi-setting-desc">
                          {t.settings.startupBehaviorDesc}
                        </span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-startup-behavior"
                        value={settings.terminal.startupBehavior ?? 'restore-layout'}
                        onChange={(e) => {
                          const val = e.target.value as
                            | 'fresh'
                            | 'restore-layout'
                            | 'restore-layout-and-buffer';
                          void updateSettings({
                            terminal: {
                              startupBehavior: val,
                              restoreLayoutOnLaunch: val !== 'fresh',
                            },
                          });
                        }}
                      >
                        <option value="fresh">{t.settings.startupFresh}</option>
                        <option value="restore-layout">{t.settings.startupRestoreLayout}</option>
                        <option value="restore-layout-and-buffer">
                          {t.settings.startupRestoreLayoutBuffer}
                        </option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.preWarmTray}
                        </span>
                        <span className="termi-setting-desc">
                          {t.settings.preWarmTrayDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-prewarm-tray"
                        checked={Boolean(settings.terminal.keepPreWarmedInTray)}
                        onCheckedChange={(checked) =>
                          void updateSettings({ terminal: { keepPreWarmedInTray: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.keepSessionsBg}
                        </span>
                        <span className="termi-setting-desc">
                          {t.settings.keepSessionsBgDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-keep-sessions-bg"
                        checked={Boolean(settings.terminal.keepSessionsAliveOnQuit)}
                        onCheckedChange={(checked) =>
                          void updateSettings({
                            terminal: {
                              keepSessionsAliveOnQuit: checked,
                              keepSessionsPrompted: true,
                            },
                          })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.bgIdleTtl} ({settings.terminal.backgroundHostIdleTtlMinutes ?? 30} {t.settings.minutesUnit})
                        </span>
                        <span className="termi-setting-desc">
                          {t.settings.bgIdleTtlDesc}
                        </span>
                      </div>
                      <input
                        type="number"
                        className="termi-input"
                        data-testid="input-bg-idle-ttl"
                        min={1}
                        max={1440}
                        style={{ width: 88 }}
                        value={settings.terminal.backgroundHostIdleTtlMinutes ?? 30}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(1440, Number(e.target.value) || 30));
                          void updateSettings({ terminal: { backgroundHostIdleTtlMinutes: val } });
                        }}
                      />
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.sixelImages}
                        </span>
                        <span className="termi-setting-desc">
                          {t.settings.sixelImagesDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-sixel-images"
                        checked={settings.terminal.sixelImages ?? true}
                        onCheckedChange={(checked) =>
                          void updateSettings({ terminal: { sixelImages: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.suspendHiddenTabs}
                        </span>
                        <span className="termi-setting-desc">
                          {t.settings.suspendHiddenTabsDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-suspend-hidden-tabs"
                        checked={settings.terminal.suspendHiddenTabRendering ?? true}
                        onCheckedChange={(checked) =>
                          void updateSettings({
                            terminal: { suspendHiddenTabRendering: checked },
                          })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.quakeTitle} ({settings.quake?.heightPercent ?? 48}{t.settings.quakeHeightSuffix})
                        </span>
                        <span className="termi-setting-desc">
                          {t.settings.quakeDescPrefix} {settings.quake?.hotkey ?? 'CommandOrControl+Alt+`'}).
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <input
                          type="range"
                          min={25}
                          max={85}
                          value={settings.quake?.heightPercent ?? 48}
                          onChange={(e) =>
                            void updateSettings({
                              quake: { heightPercent: Number(e.target.value) },
                            })
                          }
                        />
                        <Switch.Root
                          className="termi-switch"
                          checked={settings.quake?.autoHideOnBlur ?? true}
                          onCheckedChange={(checked) =>
                            void updateSettings({ quake: { autoHideOnBlur: checked } })
                          }
                        >
                          <Switch.Thumb className="termi-switch-thumb" />
                        </Switch.Root>
                      </div>
                    </div>
                  </section>
                </>
              )}

              {settingsTab === 'profiles' && (
                <section className="termi-setting-group" data-testid="settings-profiles-panel">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <h3 className="termi-setting-group-title">{t.settings.perProfileOverridesTitle}</h3>
                    <select
                      className="termi-select"
                      data-testid="select-profile-override-target"
                      value={selectedProfileId || profiles[0]?.id || ''}
                      onChange={(e) => setSelectedProfileId(e.target.value)}
                    >
                      {profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.shellKind})
                        </option>
                      ))}
                    </select>
                  </div>

                  {(() => {
                    const prof = profiles.find((p) => p.id === (selectedProfileId || profiles[0]?.id));
                    if (!prof) return <div className="termi-muted-sm">{t.settings.noProfilesDiscovered}</div>;
                    const ov = settings.profileOverrides?.[prof.id] ?? {};
                    return (
                      <>
                        <div className="termi-setting-row">
                          <div className="termi-setting-row-text">
                            <span className="termi-setting-label">{t.settings.profileDisplayName}</span>
                            <span className="termi-setting-desc">{t.settings.profileExecutablePrefix} {prof.executable}</span>
                          </div>
                          <input
                            type="text"
                            className="termi-input"
                            style={{ width: 220 }}
                            data-testid="profile-override-name"
                            value={ov.name ?? prof.name}
                            onChange={(e) =>
                              void updateProfileOverride(prof.id, { name: e.target.value || undefined })
                            }
                          />
                        </div>

                        <div className="termi-setting-row">
                          <div className="termi-setting-row-text">
                            <span className="termi-setting-label">{t.settings.profileCwdOverride}</span>
                            <span className="termi-setting-desc">{t.settings.profileCwdOverrideDesc}</span>
                          </div>
                          <input
                            type="text"
                            className="termi-input"
                            style={{ width: 220 }}
                            placeholder={t.settings.profileCwdPlaceholder}
                            value={ov.cwd ?? ''}
                            onChange={(e) =>
                              void updateProfileOverride(prof.id, { cwd: e.target.value || undefined })
                            }
                          />
                        </div>

                        <div className="termi-setting-row">
                          <div className="termi-setting-row-text">
                            <span className="termi-setting-label">{t.settings.profileRunAsAdmin}</span>
                            <span className="termi-setting-desc">
                              {t.settings.profileRunAsAdminDesc}
                            </span>
                          </div>
                          <Switch.Root
                            className="termi-switch"
                            data-testid="profile-override-elevate"
                            checked={Boolean(ov.elevate)}
                            onCheckedChange={(checked) =>
                              void updateProfileOverride(prof.id, { elevate: checked })
                            }
                          >
                            <Switch.Thumb className="termi-switch-thumb" />
                          </Switch.Root>
                        </div>

                        <div className="termi-setting-row">
                          <div className="termi-setting-row-text">
                            <span className="termi-setting-label">{t.settings.profileColorScheme}</span>
                          </div>
                          <select
                            className="termi-select"
                            value={ov.themeId ?? ''}
                            onChange={(e) =>
                              void updateProfileOverride(prof.id, {
                                themeId: e.target.value || undefined,
                              })
                            }
                          >
                            <option value="">{t.settings.profileFollowGlobalTheme}</option>
                            {themes.map((th) => (
                              <option key={th.meta.id} value={th.meta.id}>
                                {th.meta.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="termi-setting-row">
                          <div className="termi-setting-row-text">
                            <span className="termi-setting-label">{t.settings.profileTabAccentColor}</span>
                          </div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            {TAB_COLOR_PRESETS.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                className="termi-color-swatch"
                                style={{
                                  background: hex,
                                  outline: ov.tabColor === hex ? '2px solid var(--termi-text-primary)' : 'none',
                                }}
                                onClick={() => void updateProfileOverride(prof.id, { tabColor: hex })}
                              />
                            ))}
                            <button
                              type="button"
                              className="termi-btn-secondary"
                              style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                              onClick={() => void updateProfileOverride(prof.id, { tabColor: null })}
                            >
                              {t.settings.clear}
                            </button>
                          </div>
                        </div>

                        <div className="termi-setting-row">
                          <div className="termi-setting-row-text">
                            <span className="termi-setting-label">
                              {t.settings.profileFontSizeOverride} ({ov.fontSize ?? settings.terminal.fontSize}px)
                            </span>
                            <span className="termi-setting-desc">{t.settings.profileFontSizeOverrideDesc}</span>
                          </div>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            <input
                              type="number"
                              className="termi-input"
                              style={{ width: 68 }}
                              min={10}
                              max={28}
                              step={0.5}
                              value={ov.fontSize ?? settings.terminal.fontSize}
                              onChange={(e) =>
                                void updateProfileOverride(prof.id, { fontSize: Number(e.target.value) })
                              }
                            />
                            <select
                              className="termi-select"
                              value={ov.cursorStyle ?? settings.terminal.cursorStyle}
                              onChange={(e) =>
                                void updateProfileOverride(prof.id, {
                                  cursorStyle: e.target.value as 'bar' | 'block' | 'underline',
                                })
                              }
                            >
                              <option value="bar">{t.settings.cursorBar}</option>
                              <option value="block">{t.settings.cursorBlock}</option>
                              <option value="underline">{t.settings.cursorUnderline}</option>
                            </select>
                          </div>
                        </div>

                        <div className="termi-setting-row">
                          <div className="termi-setting-row-text">
                            <span className="termi-setting-label">{t.settings.profileBgImage}</span>
                            <span className="termi-setting-desc">
                              {ov.backgroundImage?.path
                                ? ov.backgroundImage.path
                                : t.settings.profileBgImageDefaultDesc}
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <button
                              type="button"
                              className="termi-btn-secondary"
                              onClick={async () => {
                                const res = await window.termi.app.pickBackgroundImage();
                                if (res.ok && res.filePath) {
                                  await updateProfileOverride(prof.id, {
                                    backgroundImage: {
                                      path: res.filePath,
                                      stretchMode: ov.backgroundImage?.stretchMode ?? 'uniformToFill',
                                      alignment: ov.backgroundImage?.alignment ?? 'center',
                                      opacity: ov.backgroundImage?.opacity ?? 0.25,
                                    },
                                  });
                                }
                              }}
                            >
                              <Image size={12} /> {t.settings.profileChooseBtn}
                            </button>
                            {ov.backgroundImage && (
                              <button
                                type="button"
                                className="termi-btn-secondary"
                                onClick={() =>
                                  void updateProfileOverride(prof.id, { backgroundImage: null })
                                }
                              >
                                {t.settings.profileRemoveBtn}
                              </button>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="termi-btn-secondary"
                            onClick={() => void resetProfileOverride(prof.id)}
                          >
                            <RotateCcw size={12} /> {t.settings.profileResetBtn}
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </section>
              )}

              {settingsTab === 'keybindings' && (
                <section className="termi-setting-group" data-testid="settings-keybindings-panel">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <input
                      type="text"
                      className="termi-input"
                      style={{ flex: 1 }}
                      placeholder={t.settings.kbSearchPlaceholder}
                      value={kbQuery}
                      onChange={(e) => setKbQuery(e.target.value)}
                    />
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      onClick={() => void updateSettings({ keybindings: {} })}
                    >
                      <RotateCcw size={12} /> {t.settings.kbResetDefaults}
                    </button>
                  </div>

                  {keybindingConflicts.length > 0 && (
                    <div
                      className="termi-info-card"
                      data-testid="keybinding-conflicts-warning"
                      style={{ borderColor: 'var(--termi-warning)', color: 'var(--termi-warning)' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <AlertTriangle size={13} />
                        <strong>{t.settings.kbConflictDetected}</strong>
                      </div>
                      {keybindingConflicts.map((c) => (
                        <div key={c.chord}>
                          {c.chord}: {c.actions.join(', ')}
                        </div>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {TERMI_ACTION_DEFINITIONS.filter((def) => {
                      const q = kbQuery.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        def.labelEn.toLowerCase().includes(q) ||
                        def.labelVi.toLowerCase().includes(q) ||
                        def.id.toLowerCase().includes(q) ||
                        (effectiveKeybindings[def.id] ?? '').toLowerCase().includes(q)
                      );
                    }).map((def) => {
                      const isRec = recordingAction === def.id;
                      const chord = effectiveKeybindings[def.id];
                      const label = settings.locale === 'vi' ? def.labelVi : def.labelEn;
                      const categoryLabel =
                        t.settings.kbCategories[def.category as keyof typeof t.settings.kbCategories] ??
                        def.category;
                      return (
                        <div key={def.id} className="termi-setting-row">
                          <div className="termi-setting-row-text">
                            <span className="termi-setting-label">{label}</span>
                            <span className="termi-setting-desc">
                              {categoryLabel} · <code>{def.id}</code>
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <button
                              type="button"
                              className={isRec ? 'termi-btn-primary' : 'termi-btn-secondary'}
                              style={{ minWidth: 132, justifyContent: 'center' }}
                              data-testid={`kb-record-${def.id}`}
                              onClick={() => setRecordingAction(isRec ? null : def.id)}
                              onKeyDown={(e) => {
                                if (!isRec) return;
                                e.preventDefault();
                                e.stopPropagation();
                                if (e.key === 'Escape') {
                                  setRecordingAction(null);
                                  return;
                                }
                                const nextChord = eventToKeyChord(e);
                                if (nextChord) {
                                  void updateSettings({
                                    keybindings: {
                                      ...(settings.keybindings ?? {}),
                                      [def.id]: nextChord,
                                    },
                                  });
                                  setRecordingAction(null);
                                }
                              }}
                            >
                              {isRec ? t.settings.kbPressShortcut : chord || t.settings.kbUnbound}
                            </button>
                            {chord && (
                              <button
                                type="button"
                                className="termi-icon-btn"
                                title={t.settings.kbUnbindTitle}
                                onClick={() =>
                                  void updateSettings({
                                    keybindings: {
                                      ...(settings.keybindings ?? {}),
                                      [def.id]: '',
                                    },
                                  })
                                }
                              >
                                <X size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {settingsTab === 'intellisense' && (
                <>
                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.intellisenseModeTitle}</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.completionEngineMode}</span>
                        <span className="termi-setting-desc">
                          {t.settings.completionEngineModeDesc}
                        </span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-intellisense-mode"
                        value={settings.intellisense.mode}
                        onChange={(e) =>
                          void updateSettings({
                            intellisense: {
                              mode: e.target.value as 'off' | 'basic' | 'smart',
                            },
                          })
                        }
                      >
                        <option value="smart">{t.settings.isModeSmart}</option>
                        <option value="basic">{t.settings.isModeBasic}</option>
                        <option value="off">{t.settings.isModeOff}</option>
                      </select>
                    </div>

                    <div className="termi-info-card">
                      <div>
                        <strong>{t.settings.aiEnhancedNoticeLabel}</strong> {t.settings.aiEnhancedNoticeDesc}
                      </div>
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.uiSuggestionControlsTitle}</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.completionPopup}</span>
                        <span className="termi-setting-desc">
                          {t.settings.completionPopupDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.intellisense.showPopup}
                        onCheckedChange={(checked) =>
                          void updateSettings({ intellisense: { showPopup: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.inlineGhostText}</span>
                        <span className="termi-setting-desc">
                          {t.settings.inlineGhostTextDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.intellisense.showGhostText}
                        onCheckedChange={(checked) =>
                          void updateSettings({ intellisense: { showGhostText: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.parameterDocs}</span>
                        <span className="termi-setting-desc">
                          {t.settings.parameterDocsDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.intellisense.showDocumentation}
                        onCheckedChange={(checked) =>
                          void updateSettings({ intellisense: { showDocumentation: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.projectGitContext}</span>
                        <span className="termi-setting-desc">
                          {t.settings.projectGitContextDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.intellisense.contextualSuggestions}
                        onCheckedChange={(checked) =>
                          void updateSettings({ intellisense: { contextualSuggestions: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.localCommandHistory}</span>
                        <span className="termi-setting-desc">
                          {t.settings.localCommandHistoryDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.intellisense.historySuggestions}
                        onCheckedChange={(checked) =>
                          void updateSettings({ intellisense: { historySuggestions: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                      <div className="termi-setting-row">
                        <div className="termi-setting-row-text">
                          <span className="termi-setting-label">
                            {t.settings.deepPsReadLine}
                          </span>
                          <span className="termi-setting-desc">
                            {t.settings.deepPsReadLineDesc}
                          </span>
                        </div>
                        <Switch.Root
                          className="termi-switch"
                          data-testid="switch-deep-psreadline"
                          checked={Boolean(settings.terminal.deepPsReadLineSync)}
                          onCheckedChange={(checked) =>
                            void updateSettings({ terminal: { deepPsReadLineSync: checked } })
                          }
                        >
                          <Switch.Thumb className="termi-switch-thumb" />
                        </Switch.Root>
                      </div>

                      <div className="termi-setting-row">
                        <div className="termi-setting-row-text">
                          <span className="termi-setting-label">
                            {t.settings.dynamicSpecsTitle} ({dynamicSpecStatus?.totalDynamicSpecs ?? 0})
                          </span>
                          <span className="termi-setting-desc">
                            {t.settings.dynamicSpecsDesc}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="termi-btn-secondary"
                          data-testid="btn-index-local-specs"
                          onClick={async () => {
                            setDynamicSpecFeedback(t.settings.indexingLocalTools);
                            const res = await window.termi.intellisense.indexLocalSpecs({
                              includePowerShellCmdlets: false,
                            });
                            setDynamicSpecStatus(res.status);
                            setDynamicSpecFeedback(
                              t.settings.indexedToolsMsg
                                .replace('{count}', String(res.indexedTools.length))
                                .replace('{total}', String(res.status.totalDynamicSpecs))
                            );
                          }}
                        >
                          {t.settings.indexLocalClis}
                        </button>
                      </div>

                      <div className="termi-info-card" style={{ gap: 8 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 600 }}>
                          {t.settings.communitySpecSyncTitle}
                        </div>
                        <div className="termi-muted-sm">{t.settings.communitySpecSyncDesc}</div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <input
                            type="text"
                            className="termi-input"
                            style={{ flex: 1, minWidth: 200 }}
                            placeholder={t.settings.syncUrlPlaceholder}
                            value={syncBundleUrl}
                            onChange={(e) => setSyncBundleUrl(e.target.value)}
                          />
                          <input
                            type="text"
                            className="termi-input"
                            style={{ width: 210, fontFamily: 'var(--termi-font-mono)' }}
                            placeholder={t.settings.syncShaPlaceholder}
                            value={syncBundleSha}
                            onChange={(e) => setSyncBundleSha(e.target.value)}
                          />
                          <button
                            type="button"
                            className="termi-btn-secondary"
                            data-testid="btn-sync-spec-bundle"
                            disabled={!syncBundleUrl.trim() || !syncBundleSha.trim()}
                            onClick={async () => {
                              setDynamicSpecFeedback(t.settings.verifyingBundleMsg);
                              const res = await window.termi.intellisense.syncSpecBundle({
                                url: syncBundleUrl.trim(),
                                expectedSha256: syncBundleSha.trim(),
                              });
                              setDynamicSpecStatus(res.status);
                              setDynamicSpecFeedback(
                                res.ok
                                  ? t.settings.syncedBundleMsg
                                      .replace('{name}', res.bundleName ?? '')
                                      .replace('{version}', res.version ?? '')
                                      .replace('{count}', String(res.importedCount ?? 0))
                                  : t.settings.syncRejectedMsg.replace('{error}', res.error ?? '')
                              );
                            }}
                          >
                            {t.settings.syncSpecBundle}
                          </button>
                        </div>
                        {dynamicSpecFeedback && (
                          <div className="termi-muted-sm" data-testid="dynamic-spec-feedback">
                            {dynamicSpecFeedback}
                          </div>
                        )}
                      </div>

                      <div className="termi-setting-row">
                        <div className="termi-setting-row-text">
                          <span className="termi-setting-label">
                            {t.settings.localHistoryStorageLabel} ({isMetrics?.historyEntryCount ?? 0} {t.settings.localHistoryStorageUnit})
                        </span>
                        <span className="termi-setting-desc">
                          {historyClearedNote
                            ? t.settings.localHistoryCleared
                            : t.settings.localHistoryDesc}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        data-testid="btn-clear-history"
                        onClick={async () => {
                          await window.termi.intellisense.clearHistory();
                          setHistoryClearedNote(true);
                          await refreshMetrics();
                          setTimeout(() => setHistoryClearedNote(false), 2000);
                        }}
                      >
                        <Trash2 size={13} />
                        {t.settings.clearHistory}
                      </button>
                    </div>
                  </section>

                  {isMetrics && (
                    <section className="termi-setting-group">
                      <h3 className="termi-setting-group-title">{t.settings.engineTelemetryTitle}</h3>
                      <div className="termi-metrics-grid">
                        <div className="termi-metric-tile">
                          <span className="termi-metric-label">{t.settings.queriesCached}</span>
                          <span className="termi-metric-value">
                            {isMetrics.totalQueries} ({isMetrics.cacheHits})
                          </span>
                        </div>
                        <div className="termi-metric-tile">
                          <span className="termi-metric-label">{t.settings.p50Latency}</span>
                          <span className="termi-metric-value">{isMetrics.p50LatencyMs} ms</span>
                        </div>
                        <div className="termi-metric-tile">
                          <span className="termi-metric-label">{t.settings.p95Latency}</span>
                          <span className="termi-metric-value">{isMetrics.p95LatencyMs} ms</span>
                        </div>
                      </div>
                    </section>
                  )}
                </>
              )}

              {settingsTab === 'security' && (
                <>
                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">
                      {t.settings.shellIntegrationTitle}
                    </h3>
                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          {t.settings.shellIntegrationLabel}
                        </span>
                        <span className="termi-setting-desc">
                          {t.settings.shellIntegrationDesc}
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.terminal.shellIntegrationEnabled}
                        onCheckedChange={(checked) =>
                          void updateSettings({
                            terminal: { shellIntegrationEnabled: checked },
                          })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">
                      {t.settings.securityShieldTitle}
                    </h3>
                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.osc52ReadPolicy}</span>
                        <span className="termi-setting-desc">{t.settings.osc52ReadPolicyDesc}</span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-osc52-read"
                        value={settings.terminal.osc52ReadPolicy ?? 'deny'}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: { osc52ReadPolicy: e.target.value as 'deny' | 'ask' },
                          })
                        }
                      >
                        <option value="deny">{t.settings.osc52ReadDeny}</option>
                        <option value="ask">{t.settings.osc52ReadAsk}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.osc52WritePolicy}</span>
                        <span className="termi-setting-desc">{t.settings.osc52WritePolicyDesc}</span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-osc52-write"
                        value={settings.terminal.osc52WritePolicy ?? 'focused-only'}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: { osc52WritePolicy: e.target.value as 'focused-only' | 'deny' },
                          })
                        }
                      >
                        <option value="focused-only">{t.settings.osc52WriteFocused}</option>
                        <option value="deny">{t.settings.osc52WriteDeny}</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.blockDangerousQueries}</span>
                        <span className="termi-setting-desc">{t.settings.blockDangerousQueriesDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-block-vt-queries"
                        checked={settings.terminal.blockDangerousQueries ?? true}
                        onCheckedChange={(checked) =>
                          void updateSettings({
                            terminal: { blockDangerousQueries: checked },
                          })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.settings.kittyKeyboard}</span>
                        <span className="termi-setting-desc">{t.settings.kittyKeyboardDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="switch-kitty-keyboard"
                        checked={settings.terminal.kittyKeyboardProtocol ?? true}
                        onCheckedChange={(checked) =>
                          void updateSettings({
                            terminal: { kittyKeyboardProtocol: checked },
                          })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.securityPostureTitle}</h3>
                    <div className="termi-info-card">
                      <div>
                        <strong>{t.settings.securityRendererIsolation}</strong>{' '}
                        {securityStatus?.contextIsolationEnabled &&
                        securityStatus?.sandboxEnabled &&
                        securityStatus?.nodeIntegrationDisabled
                          ? t.settings.securityIsolationActive
                          : t.settings.securityIsolationUnknown}
                      </div>
                      <div>
                        <strong>{t.settings.securityCredentialProtection}</strong>{' '}
                        {securityStatus?.credentialProtection.backend ?? t.settings.securityChecking}{' '}
                        ({securityStatus?.credentialProtection.persistentSecretStorageEnabled
                          ? t.settings.securityAvailable
                          : t.settings.securityDisabled})
                      </div>
                      {securityStatus?.credentialProtection.insecureFallbackBlocked && (
                        <div
                          data-testid="linux-keyring-warning"
                          style={{ color: 'var(--termi-warning)', fontSize: 11.5 }}
                        >
                          {t.settings.linuxKeyringRequiredHint}
                        </div>
                      )}
                      <div>
                        <strong>{t.settings.securityTelemetryLabel}</strong> {t.settings.securityTelemetryValue}
                      </div>
                    </div>
                  </section>

                  <section className="termi-setting-group" data-testid="settings-mcp-gateway-card">
                    <h3 className="termi-setting-group-title">{t.mcpGateway.title}</h3>
                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.mcpGateway.enableLabel}</span>
                        <span className="termi-setting-desc">{t.mcpGateway.enableDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="settings-toggle-mcp-gateway"
                        checked={Boolean(mcpGatewayState?.enabled ?? settings.mcpGateway?.enabled)}
                        onCheckedChange={(checked) =>
                          void setMcpGatewayEnabled({ enabled: checked })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>
                    <div className="termi-info-card" style={{ gap: 6, fontSize: 11.5 }}>
                      <div>
                        <strong>
                          {mcpGatewayState?.running
                            ? t.mcpGateway.statusRunning
                            : t.mcpGateway.statusStopped}
                        </strong>
                        {mcpGatewayState?.endpointUrl ? ` — ${mcpGatewayState.endpointUrl}` : ''}
                      </div>
                      <div>{t.mcpGateway.securityNote}</div>
                      <div>
                        <button
                          type="button"
                          className="termi-btn-secondary"
                          data-testid="btn-open-mcp-ai-hub"
                          onClick={() => {
                            setSettingsOpen(false);
                            setActiveView('ai-hub');
                          }}
                        >
                          {t.mcpGateway.openInAiHubBtn}
                        </button>
                      </div>
                    </div>
                  </section>

                  <section className="termi-setting-group" data-testid="settings-osc7501-card">
                    <h3 className="termi-setting-group-title">{t.cockpit.settingsSectionTitle}</h3>
                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.cockpit.trustModeLabel}</span>
                        <span className="termi-setting-desc">{t.cockpit.trustModeDesc}</span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="settings-select-osc7501-trust"
                        value={settings.terminal.osc7501TrustMode ?? 'local-only'}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: {
                              osc7501TrustMode: e.target.value as 'local-only' | 'allow-remote' | 'off',
                            },
                          })
                        }
                      >
                        <option value="local-only">{t.cockpit.trustModes['local-only']}</option>
                        <option value="allow-remote">{t.cockpit.trustModes['allow-remote']}</option>
                        <option value="off">{t.cockpit.trustModes.off}</option>
                      </select>
                    </div>
                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">{t.cockpit.privacyLabel}</span>
                        <span className="termi-setting-desc">{t.cockpit.privacyDesc}</span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        data-testid="settings-switch-agent-privacy"
                        checked={settings.terminal.aiAgentNotificationPrivacy !== false}
                        onCheckedChange={(checked) =>
                          void updateSettings({
                            terminal: { aiAgentNotificationPrivacy: checked },
                          })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">
                      {t.settings.updateIntegrityTitle}
                    </h3>
                    <div className="termi-info-card" data-testid="update-integrity-card" style={{ gap: 8 }}>
                      <div>
                        <strong>{t.settings.updateChannelLabel}</strong>{' '}
                        {securityStatus?.updateIntegrity?.channel ?? t.settings.updateUnknown} ·{' '}
                        <strong>{t.settings.updateAutoUpdateLabel}</strong>{' '}
                        {securityStatus?.updateIntegrity?.autoUpdateEnabled
                          ? t.settings.updateEnabled
                          : t.settings.updateDisabled}
                      </div>
                      <div>
                        {securityStatus?.updateIntegrity?.channel
                          ? t.settings.updateChannelReasons[securityStatus.updateIntegrity.channel]
                          : securityStatus?.updateIntegrity?.reason}
                      </div>
                      <div style={{ color: 'var(--termi-text-muted)', fontSize: 11.5 }}>
                        {t.settings.updateTrustedSource} {securityStatus?.updateIntegrity?.trustedReleaseHost}
                      </div>
                      {updaterState && (
                        <div style={{ fontSize: 11.5 }} data-testid="updater-status-line">
                          <strong>{t.settings.updateStatusLabel}</strong>{' '}
                          {t.settings.updatePhases[updaterState.phase]}
                          {updaterState.availableVersion ? ` (v${updaterState.availableVersion})` : ''}
                          {updaterState.phase === 'downloading' && updaterState.progressPercent !== null
                            ? ` — ${updaterState.progressPercent}%`
                            : ''}
                        </div>
                      )}
                      {updaterState?.verifiedSigner && (
                        <div style={{ color: 'var(--termi-success)', fontSize: 11.5 }}>
                          {t.settings.updateVerifiedSignerLabel} {updaterState.verifiedSigner}
                        </div>
                      )}
                      {updaterState?.errorCode && updaterState.errorCode !== 'UPDATE_DISABLED_CHANNEL' && (
                        <div
                          style={{ color: 'var(--termi-error)', fontSize: 11.5 }}
                          data-testid="updater-error-line"
                        >
                          {t.settings.updateErrors[updaterState.errorCode]}
                        </div>
                      )}
                      <div className="termi-setting-row" style={{ padding: '4px 0 0 0', border: 'none' }}>
                        <div className="termi-setting-row-text">
                          <span className="termi-setting-label">{t.settings.updateAutoCheckLabel}</span>
                          <span className="termi-setting-desc">{t.settings.updateAutoCheckDesc}</span>
                        </div>
                        <Switch.Root
                          className="termi-switch"
                          data-testid="switch-auto-check-updates"
                          disabled={!securityStatus?.updateIntegrity?.autoUpdateEnabled}
                          checked={Boolean(
                            securityStatus?.updateIntegrity?.autoUpdateEnabled && settings.updates?.autoCheck
                          )}
                          onCheckedChange={(checked) =>
                            void updateSettings({ updates: { autoCheck: checked } })
                          }
                        >
                          <Switch.Thumb className="termi-switch-thumb" />
                        </Switch.Root>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="termi-btn-secondary"
                          data-testid="btn-updater-check"
                          disabled={
                            !securityStatus?.updateIntegrity?.autoUpdateEnabled ||
                            updaterState?.phase === 'checking' ||
                            updaterState?.phase === 'downloading' ||
                            updaterState?.phase === 'verifying'
                          }
                          onClick={() => void window.termi.updater.check().then(setUpdaterState)}
                        >
                          {t.settings.updateCheckBtn}
                        </button>
                        {updaterState?.phase === 'available' && (
                          <button
                            type="button"
                            className="termi-btn-primary"
                            data-testid="btn-updater-download"
                            onClick={() => void window.termi.updater.download().then(setUpdaterState)}
                          >
                            {t.settings.updateDownloadBtn}
                          </button>
                        )}
                        {updaterState?.phase === 'ready' && (
                          <button
                            type="button"
                            className="termi-btn-primary"
                            data-testid="btn-updater-install"
                            onClick={() =>
                              void window.termi.updater
                                .install({ silent: false, waitForExit: false })
                                .then(setUpdaterState)
                            }
                          >
                            {t.settings.updateInstallBtn}
                          </button>
                        )}
                      </div>
                    </div>
                  </section>

                  {appInfo?.platform === 'win32' && (
                    <section className="termi-setting-group">
                      <h3 className="termi-setting-group-title">{t.settings.windowsShellTitle}</h3>

                      <div className="termi-setting-row">
                        <div className="termi-setting-row-text">
                          <span className="termi-setting-label">{t.settings.explorerContextMenu}</span>
                          <span className="termi-setting-desc">{t.settings.explorerContextMenuDesc}</span>
                        </div>
                        <Switch.Root
                          className="termi-switch"
                          data-testid="switch-explorer-context-menu"
                          checked={Boolean(winShellStatus?.explorerContextMenuEnabled)}
                          onCheckedChange={async (checked) => {
                            const res = await window.termi.windowsShell.setContextMenu(checked);
                            setWinShellStatus(res.status);
                            setWinShellMessage(
                              res.ok
                                ? checked
                                  ? t.settings.explorerRegisteredMsg
                                  : t.settings.explorerRemovedMsg
                                : res.error ?? t.settings.explorerFailedMsg
                            );
                          }}
                        >
                          <Switch.Thumb className="termi-switch-thumb" />
                        </Switch.Root>
                      </div>

                      <div className="termi-setting-row">
                        <div className="termi-setting-row-text">
                          <span className="termi-setting-label">{t.settings.cliPathShim}</span>
                          <span className="termi-setting-desc">{t.settings.cliPathShimDesc}</span>
                        </div>
                        <Switch.Root
                          className="termi-switch"
                          data-testid="switch-cli-path-shim"
                          checked={Boolean(winShellStatus?.cliShimEnabled)}
                          onCheckedChange={async (checked) => {
                            const res = await window.termi.windowsShell.setCliShim(checked);
                            setWinShellStatus(res.status);
                            setWinShellMessage(
                              res.ok
                                ? checked
                                  ? `${t.settings.cliShimInstalledPrefix} ${res.shimDir}.`
                                  : t.settings.cliShimRemovedMsg
                                : res.error ?? t.settings.cliShimFailedMsg
                            );
                          }}
                        >
                          <Switch.Thumb className="termi-switch-thumb" />
                        </Switch.Root>
                      </div>

                      {winShellMessage && <div className="termi-muted-sm">{winShellMessage}</div>}
                    </section>
                  )}

                  {appInfo?.platform === 'win32' && (
                    <section className="termi-setting-group">
                      <h3 className="termi-setting-group-title">
                        {t.settings.defaultTerminalPolicyTitle}
                      </h3>
                      <div className="termi-info-card" style={{ gap: 8 }}>
                        <div>
                          <strong>{t.settings.msixIdentityLabel}</strong>{' '}
                          {winShellStatus?.isMsixPackaged
                            ? t.settings.msixPackaged
                            : t.settings.msixUnpackaged}
                        </div>
                        <div>
                          {settings.locale === 'vi' && t.settings.defaultTerminalNoteVi
                            ? t.settings.defaultTerminalNoteVi
                            : winShellStatus?.defaultTerminalNote ??
                              securityStatus?.defaultTerminalPolicy.policyStatement}
                        </div>
                        <div>
                          <button
                            type="button"
                            className="termi-btn-secondary"
                            data-testid="btn-open-win-default-terminal"
                            onClick={() => void window.termi.windowsShell.openDefaultTerminalSettings()}
                          >
                            <ExternalLink size={12} /> {t.settings.openWinDefaultTerminal}
                          </button>
                        </div>
                      </div>
                    </section>
                  )}
                </>
              )}

              {settingsTab === 'diagnostics' && (
                <>
                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">{t.settings.shortcutsTitle}</h3>
                    <div className="termi-info-card" style={{ gap: 8 }}>
                      {appInfo &&
                        [
                          [t.settings.shortcutNewTab, appInfo.keyboardConventions.newTab],
                          [t.settings.shortcutClosePane, appInfo.keyboardConventions.closePane],
                          [t.settings.shortcutSplitVertical, appInfo.keyboardConventions.splitVertical],
                          [t.settings.shortcutSplitHorizontal, appInfo.keyboardConventions.splitHorizontal],
                          [t.settings.shortcutCommandPalette, appInfo.keyboardConventions.commandPalette],
                          [t.settings.shortcutFind, appInfo.keyboardConventions.find],
                          [t.settings.shortcutToggleSidebar, appInfo.keyboardConventions.toggleSidebar],
                          [t.settings.shortcutToggleFocus, appInfo.keyboardConventions.toggleFocusMode],
                          [t.settings.shortcutToggleClean, appInfo.keyboardConventions.toggleCleanMode],
                          [t.settings.shortcutPreferences, appInfo.keyboardConventions.settings],
                        ].map(([label, shortcut]) => (
                          <div
                            key={label}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            }}
                          >
                            <span>{label}</span>
                            <span className="termi-kbd">{shortcut}</span>
                          </div>
                        ))}
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <h3 className="termi-setting-group-title">
                        {t.settings.telemetryTitle}
                      </h3>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        style={{ height: 26, padding: '0 8px' }}
                        onClick={() => void refreshMetrics()}
                      >
                        {t.settings.refresh}
                      </button>
                    </div>

                    {metrics && (
                      <>
                        <div className="termi-metrics-grid">
                          <div className="termi-metric-tile">
                            <span className="termi-metric-label">{t.settings.metricWindowReady}</span>
                            <span className="termi-metric-value">
                              {metrics.startupTimings.windowReadyToShowMs} ms
                            </span>
                          </div>
                          <div className="termi-metric-tile">
                            <span className="termi-metric-label">{t.settings.metricProcessTreeRam}</span>
                            <span className="termi-metric-value">
                              {metrics.totalWorkingSetMb} MB
                            </span>
                          </div>
                          <div className="termi-metric-tile">
                            <span className="termi-metric-label">{t.settings.metricActivePtys}</span>
                            <span className="termi-metric-value">
                              {metrics.pty.activeSessionCount}
                            </span>
                          </div>
                        </div>

                        <div className="termi-info-card" style={{ fontFamily: 'var(--termi-font-mono)', fontSize: 11 }}>
                          <div>
                            Electron {appInfo?.electronVersion} · Chromium {appInfo?.chromeVersion} · Node {appInfo?.nodeVersion}
                          </div>
                          <div>
                            {t.settings.bytesStreamedLabel} {metrics.pty.totalBytesStreamed.toLocaleString()} · {t.settings.backpressurePausesLabel} {metrics.pty.backpressurePauseEvents} · {t.settings.ownedPidsLabel} [{metrics.pty.ownedPids.join(', ')}]
                          </div>
                          <div>
                            {t.settings.conptyRuntimeLabel} {metrics.pty.conptyRuntime ?? t.settings.updateUnknown}
                            {metrics.pty.conptyVersion ? ` v${metrics.pty.conptyVersion}` : ''}
                            {metrics.pty.conptyBinaryPath ? ` (${metrics.pty.conptyBinaryPath})` : ''}
                          </div>
                          <div>
                            {t.settings.ptyHostModeLabel}{' '}
                            {metrics.pty.ptyHostMode === 'external-host'
                              ? t.settings.ptyHostExternal
                              : t.settings.ptyHostFallback}
                            {metrics.pty.hostPid ? ` · ${t.settings.ptyHostPidLabel} ${metrics.pty.hostPid}` : ''}
                            {metrics.pty.ptyHostMode === 'external-host'
                              ? ` · ${t.settings.ptyHostBreakawayLabel} ${metrics.pty.breakawaySupported ? t.extensions.yes : t.extensions.no}`
                              : ''}
                          </div>
                          {metrics.pty.conptyFallbackReason && (
                            <div
                              data-testid="conpty-fallback-warning"
                              style={{ color: 'var(--termi-warning, #eab308)', marginTop: 4 }}
                            >
                              {t.common.conptyFallbackBanner.replace(
                                '{reason}',
                                metrics.pty.conptyFallbackReason
                              )}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </section>
                </>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
