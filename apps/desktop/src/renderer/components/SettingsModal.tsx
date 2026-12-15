import React, { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Switch from '@radix-ui/react-switch';
import {
  Activity,
  Check,
  Download,
  Palette,
  RotateCcw,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import type { DiagnosticsMetricsResponse, IntelliSenseMetricsResponse } from '../../preload/index.js';

const FONT_PRESETS = [
  'Cascadia Code, JetBrains Mono, Consolas, monospace',
  'JetBrains Mono, Cascadia Code, Consolas, monospace',
  'Cascadia Mono, Consolas, monospace',
  'Consolas, Menlo, monospace',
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
  const activeTheme = useTermiStore((s) => s.getActiveTheme());

  const updateSettings = useTermiStore((s) => s.updateSettings);
  const resetSettings = useTermiStore((s) => s.resetSettings);
  const setPreviewThemeId = useTermiStore((s) => s.setPreviewThemeId);
  const importThemeJson = useTermiStore((s) => s.importThemeJson);
  const deleteCustomTheme = useTermiStore((s) => s.deleteCustomTheme);

  const [importText, setImportText] = useState('');
  const [importFeedback, setImportFeedback] = useState<{
    type: 'ok' | 'error';
    messages: string[];
  } | null>(null);
  const [exportCopied, setExportCopied] = useState(false);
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
    }
  }, [open, settingsTab]);

  const handleImport = async () => {
    const res = await importThemeJson(importText);
    if (res.ok) {
      setImportFeedback({
        type: 'ok',
        messages:
          res.warnings.length > 0
            ? ['Theme imported and applied.', ...res.warnings]
            : ['Theme validated, imported, and applied without interrupting active sessions.'],
      });
      setImportText('');
    } else {
      setImportFeedback({
        type: 'error',
        messages: res.errors.length > 0 ? res.errors : ['Failed to import theme JSON.'],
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
            <Dialog.Title className="termi-settings-title">Preferences</Dialog.Title>
            <button
              type="button"
              className="termi-icon-btn"
              aria-label="Close Settings"
              onClick={() => setSettingsOpen(false)}
            >
              <X size={16} />
            </button>
          </div>

          <div className="termi-settings-body">
            <nav className="termi-settings-nav" aria-label="Settings sections">
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'appearance' ? 'is-active' : ''}`}
                onClick={() => setSettingsOpen(true, 'appearance')}
              >
                <Palette size={15} />
                Appearance & Themes
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'terminal' ? 'is-active' : ''}`}
                onClick={() => setSettingsOpen(true, 'terminal')}
              >
                <Terminal size={15} />
                Terminal & Profiles
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'intellisense' ? 'is-active' : ''}`}
                onClick={() => setSettingsOpen(true, 'intellisense')}
              >
                <Sparkles size={15} />
                IntelliSense
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'security' ? 'is-active' : ''}`}
                onClick={() => setSettingsOpen(true, 'security')}
              >
                <Shield size={15} />
                Shell & Security
              </button>
              <button
                type="button"
                className={`termi-settings-nav-btn ${settingsTab === 'diagnostics' ? 'is-active' : ''}`}
                onClick={() => setSettingsOpen(true, 'diagnostics')}
              >
                <Activity size={15} />
                Shortcuts & Diagnostics
              </button>
            </nav>

            <div className="termi-settings-panel">
              {settingsTab === 'appearance' && (
                <>
                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">Themes (Live Preview · Zero PTY Reset)</h3>
                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">Follow System Appearance</span>
                        <span className="termi-setting-desc">
                          Automatically switch between your chosen dark and light themes with OS settings.
                        </span>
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

                    <div
                      className="termi-theme-grid"
                      onPointerLeave={() => {
                        lastPointerPos.current = null;
                        setPreviewThemeId(null);
                      }}
                    >
                      {themes.map((theme) => {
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
                                  title="Delete Custom Theme"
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
                    <h3 className="termi-setting-group-title">Interface Modes & Motion</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">Clean Mode</span>
                        <span className="termi-setting-desc">
                          Hides secondary toolbar chrome and pane headers for a quieter workspace.
                        </span>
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
                        <span className="termi-setting-label">Focus Mode</span>
                        <span className="termi-setting-desc">
                          Devotes the entire window exclusively to the terminal viewport.
                        </span>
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
                        <span className="termi-setting-label">Reduced Motion</span>
                        <span className="termi-setting-desc">
                          Disables UI transitions, smooth scrolling, and cursor blinking.
                        </span>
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
                        <span className="termi-setting-label">Performance Mode</span>
                        <span className="termi-setting-desc">
                          Uses opaque surfaces with zero blur and minimal transition overhead.
                        </span>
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
                          Surface Opacity ({Math.round(settings.terminal.opacity * 100)}%)
                        </span>
                        <span className="termi-setting-desc">
                          Adjust overlay surface translucency (72% – 100%).
                        </span>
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
                    <h3 className="termi-setting-group-title">
                      Theme Import / Export (JSON-Only · Themer ColorSet Compatible)
                    </h3>
                    <textarea
                      className="termi-textarea"
                      placeholder='Paste a TermiTheme v1 JSON or Themer-style ColorSet JSON (shade0, shade7, accent0..accent7)...'
                      value={importText}
                      onChange={(e) => setImportText(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="termi-btn-primary"
                        onClick={() => void handleImport()}
                      >
                        <Upload size={13} />
                        Validate & Import JSON
                      </button>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        onClick={() => void handleExport()}
                      >
                        {exportCopied ? <Check size={13} /> : <Download size={13} />}
                        {exportCopied ? 'Copied Active Theme JSON' : 'Export Active Theme JSON'}
                      </button>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        onClick={() => void resetSettings()}
                      >
                        <RotateCcw size={13} />
                        Reset Preferences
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
                    <h3 className="termi-setting-group-title">Typography & Cursor</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">Terminal Font Family</span>
                        <span className="termi-setting-desc">
                          Uses installed monospace fonts; never bundles proprietary fonts.
                        </span>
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
                          Font Size ({settings.terminal.fontSize}px)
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
                          Line Height ({settings.terminal.lineHeight.toFixed(2)})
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
                        <span className="termi-setting-label">Cursor Style</span>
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
                        <option value="bar">Bar</option>
                        <option value="block">Block</option>
                        <option value="underline">Underline</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">Rendering Engine</span>
                        <span className="termi-setting-desc">
                          WebGL2 GPU glyph atlas with automatic DOM fallback on context loss.
                        </span>
                      </div>
                      <select
                        className="termi-select"
                        data-testid="select-renderer"
                        value={settings.terminal.rendererPreference}
                        onChange={(e) =>
                          void updateSettings({
                            terminal: {
                              rendererPreference: e.target.value as 'auto' | 'webgl' | 'dom',
                            },
                          })
                        }
                      >
                        <option value="auto">Auto (WebGL2 → DOM Fallback)</option>
                        <option value="webgl">WebGL2 GPU</option>
                        <option value="dom">DOM Fallback</option>
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">Copy on Select</span>
                        <span className="termi-setting-desc">
                          Automatically copy highlighted terminal text to the clipboard.
                        </span>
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
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">Default Profile & Working Directory</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">Default Shell Profile</span>
                        <span className="termi-setting-desc">
                          Discovered automatically from installed shells on this system.
                        </span>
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
                        <option value="">System Default</option>
                        {profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">Default Working Directory</span>
                        <span className="termi-setting-desc">
                          Leave blank to start in {appInfo?.defaultCwd ?? 'your home directory'}.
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
                        <span className="termi-setting-label">Restore Workspace Layout</span>
                        <span className="termi-setting-desc">
                          Reopens saved tabs, split panes, profiles, and directories on launch (does not restore terminated processes).
                        </span>
                      </div>
                      <Switch.Root
                        className="termi-switch"
                        checked={settings.terminal.restoreLayoutOnLaunch}
                        onCheckedChange={(checked) =>
                          void updateSettings({ terminal: { restoreLayoutOnLaunch: checked } })
                        }
                      >
                        <Switch.Thumb className="termi-switch-thumb" />
                      </Switch.Root>
                    </div>
                  </section>
                </>
              )}

              {settingsTab === 'intellisense' && (
                <>
                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">IntelliSense Mode</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">Completion Engine Mode</span>
                        <span className="termi-setting-desc">
                          OFF uses native shell behavior only; BASIC provides local commands, flags, paths & env names; SMART adds Git refs, project scripts, and sanitized local history.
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
                        <option value="smart">Smart (Recommended)</option>
                        <option value="basic">Basic (Local Static & Paths)</option>
                        <option value="off">Off (Native Terminal Only)</option>
                      </select>
                    </div>

                    <div className="termi-info-card">
                      <div>
                        <strong>AI Enhanced Mode (Phase 4 Interface):</strong> Not active in Phase 2. Normal local completion never makes network or AI requests.
                      </div>
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">UI & Suggestion Controls</h3>

                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">Completion Popup</span>
                        <span className="termi-setting-desc">
                          Show compact cursor-anchored suggestion list (Tab to insert, Esc to dismiss, Ctrl+Space to invoke).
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
                        <span className="termi-setting-label">Inline Ghost Text</span>
                        <span className="termi-setting-desc">
                          Preview the top suffix inline at the cursor without executing commands.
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
                        <span className="termi-setting-label">Parameter Documentation</span>
                        <span className="termi-setting-desc">
                          Display concise inline usage and flag documentation beside the popup.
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
                        <span className="termi-setting-label">Project & Git Context</span>
                        <span className="termi-setting-desc">
                          Read-only local inspection of .git refs and package.json / pyproject.toml scripts (zero code execution).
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
                        <span className="termi-setting-label">Local Command History</span>
                        <span className="termi-setting-desc">
                          Sanitized local-only history (secrets, tokens, passwords, and private key commands are never stored).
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
                          Local History Storage ({isMetrics?.historyEntryCount ?? 0} sanitized entries)
                        </span>
                        <span className="termi-setting-desc">
                          {historyClearedNote
                            ? 'Local IntelliSense history cleared.'
                            : 'Stored locally on disk only; never uploaded.'}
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
                        Clear History
                      </button>
                    </div>
                  </section>

                  {isMetrics && (
                    <section className="termi-setting-group">
                      <h3 className="termi-setting-group-title">Engine Telemetry (Measured)</h3>
                      <div className="termi-metrics-grid">
                        <div className="termi-metric-tile">
                          <span className="termi-metric-label">Queries (Cached)</span>
                          <span className="termi-metric-value">
                            {isMetrics.totalQueries} ({isMetrics.cacheHits})
                          </span>
                        </div>
                        <div className="termi-metric-tile">
                          <span className="termi-metric-label">p50 Latency</span>
                          <span className="termi-metric-value">{isMetrics.p50LatencyMs} ms</span>
                        </div>
                        <div className="termi-metric-tile">
                          <span className="termi-metric-label">p95 Latency</span>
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
                      Shell Integration (IntelliSense Foundation)
                    </h3>
                    <div className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          Session-Scoped Shell Integration (OSC 133 / 633)
                        </span>
                        <span className="termi-setting-desc">
                          Enables prompt, CWD, and exit-code tracking strictly for the current session without modifying persistent shell profiles ($PROFILE, .bashrc, .zshrc).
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
                    <h3 className="termi-setting-group-title">Security & Privacy Posture</h3>
                    <div className="termi-info-card">
                      <div>
                        <strong>Renderer Isolation:</strong>{' '}
                        {securityStatus?.contextIsolationEnabled &&
                        securityStatus?.sandboxEnabled &&
                        securityStatus?.nodeIntegrationDisabled
                          ? 'Active (contextIsolation=true, sandbox=true, nodeIntegration=false)'
                          : 'Unknown'}
                      </div>
                      <div>
                        <strong>OS Credential Protection:</strong>{' '}
                        {securityStatus?.credentialProtection.backend ?? 'Checking...'}{' '}
                        ({securityStatus?.credentialProtection.persistentSecretStorageEnabled
                          ? 'Available'
                          : 'Disabled'})
                      </div>
                      <div>
                        <strong>Telemetry & History Upload:</strong> Disabled (Strictly Local-First)
                      </div>
                    </div>
                  </section>

                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">
                      Optional Default Terminal Policy (Read-Only in Phase 1)
                    </h3>
                    <div className="termi-info-card">
                      <div>{securityStatus?.defaultTerminalPolicy.policyStatement}</div>
                      <div style={{ color: 'var(--termi-text-muted)', fontSize: 11.5 }}>
                        Future OS mechanism: {securityStatus?.defaultTerminalPolicy.platformMechanism}
                      </div>
                    </div>
                  </section>
                </>
              )}

              {settingsTab === 'diagnostics' && (
                <>
                  <section className="termi-setting-group">
                    <h3 className="termi-setting-group-title">Keyboard Shortcuts</h3>
                    <div className="termi-info-card" style={{ gap: 8 }}>
                      {appInfo &&
                        [
                          ['New Terminal Tab', appInfo.keyboardConventions.newTab],
                          ['Close Active Pane', appInfo.keyboardConventions.closePane],
                          ['Split Right (Vertical)', appInfo.keyboardConventions.splitVertical],
                          ['Split Down (Horizontal)', appInfo.keyboardConventions.splitHorizontal],
                          ['Command Palette', appInfo.keyboardConventions.commandPalette],
                          ['Find in Terminal', appInfo.keyboardConventions.find],
                          ['Toggle Sidebar', appInfo.keyboardConventions.toggleSidebar],
                          ['Toggle Focus Mode', appInfo.keyboardConventions.toggleFocusMode],
                          ['Toggle Clean Mode', appInfo.keyboardConventions.toggleCleanMode],
                          ['Preferences', appInfo.keyboardConventions.settings],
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
                        Runtime Telemetry (Real Measured Process Metrics)
                      </h3>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        style={{ height: 26, padding: '0 8px' }}
                        onClick={() => void refreshMetrics()}
                      >
                        Refresh
                      </button>
                    </div>

                    {metrics && (
                      <>
                        <div className="termi-metrics-grid">
                          <div className="termi-metric-tile">
                            <span className="termi-metric-label">Window Ready</span>
                            <span className="termi-metric-value">
                              {metrics.startupTimings.windowReadyToShowMs} ms
                            </span>
                          </div>
                          <div className="termi-metric-tile">
                            <span className="termi-metric-label">Process Tree RAM</span>
                            <span className="termi-metric-value">
                              {metrics.totalWorkingSetMb} MB
                            </span>
                          </div>
                          <div className="termi-metric-tile">
                            <span className="termi-metric-label">Active PTYs</span>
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
                            Bytes streamed: {metrics.pty.totalBytesStreamed.toLocaleString()} · Backpressure pauses: {metrics.pty.backpressurePauseEvents} · Owned PIDs: [{metrics.pty.ownedPids.join(', ')}]
                          </div>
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
