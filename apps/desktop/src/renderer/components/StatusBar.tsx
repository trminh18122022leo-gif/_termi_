import React from 'react';
import { CheckCircle2, Cpu, Download, Folder, Loader2, Lock, ShieldCheck, Terminal, XCircle } from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

export const StatusBar: React.FC = () => {
  const settings = useTermiStore((s) => s.settings);
  const activeSession = useTermiStore((s) => s.getActiveSession());
  const activeActivity = useTermiStore((s) =>
    activeSession ? s.sessionActivity[activeSession.sessionId] : undefined
  );
  const activeTheme = useTermiStore((s) => s.getActiveTheme());
  const rendererEngines = useTermiStore((s) => s.rendererEngines);
  const setSettingsOpen = useTermiStore((s) => s.setSettingsOpen);
  const t = useI18n();

  if (settings.focusMode) return null;

  const engine = activeSession ? rendererEngines[activeSession.sessionId] ?? 'dom' : 'dom';

  const isMode = settings.intellisense.mode;
  const integrationLabel = !activeSession
    ? t.statusbar.idle
    : activeSession.isSecretInput
      ? t.statusbar.secretSafe
      : activeSession.isAlternateScreen
        ? t.statusbar.alternateScreen
        : isMode === 'off'
          ? t.statusbar.intellisenseOff
          : activeSession.shellIntegrationActive
            ? `IntelliSense · ${isMode === 'smart' ? 'Smart' : 'Basic'}`
            : t.statusbar.nativePty;

  return (
    <footer className="termi-statusbar" data-testid="statusbar">
      <div className="termi-statusbar-group">
        <span className="termi-status-item" style={{ color: 'var(--termi-text-primary)', fontWeight: 500 }}>
          <Terminal size={12} style={{ color: 'var(--termi-accent)' }} />
          {activeSession?.shellName ?? 'No session'}
        </span>

        {activeSession?.cwd && (
          <span className="termi-status-item" title={activeSession.cwd}>
            <Folder size={12} />
            <span className="termi-status-cwd">{activeSession.cwd}</span>
          </span>
        )}

        {activeSession &&
          !activeSession.isAlternateScreen &&
          !activeSession.isSecretInput &&
          (activeActivity?.phase === 'running' ||
            (activeSession.progress && activeSession.progress.state !== 'none')) ? (
          <span
            className={`termi-badge ${
              activeSession.progress?.state === 'error'
                ? 'is-error'
                : activeSession.progress?.state === 'paused'
                  ? 'is-warning'
                  : 'is-running'
            }`}
            data-testid="status-activity"
          >
            {activeActivity?.kind === 'download' ? (
              <Download size={10} className="termi-act-icon-download" />
            ) : (
              <Loader2 size={10} className="termi-act-icon-spin" />
            )}
            {t.activity[activeActivity?.kind ?? 'running']}
            {activeSession.progress &&
            (activeSession.progress.state === 'normal' ||
              activeSession.progress.state === 'error' ||
              activeSession.progress.state === 'paused')
              ? ` · ${Math.round(activeSession.progress.value)}%`
              : ''}
          </span>
        ) : (
          activeSession &&
          activeSession.exitCode !== null && (
            <span
              className={`termi-badge ${activeSession.exitCode === 0 ? 'is-success' : 'is-error'}`}
              data-testid="status-exit-code"
            >
              {activeSession.exitCode === 0 ? <CheckCircle2 size={10} /> : <XCircle size={10} />}
              exit {activeSession.exitCode}
            </span>
          )
        )}
      </div>

      <div className="termi-statusbar-group">
        {!settings.cleanMode && activeSession && (
          <>
            <span className="termi-status-item" data-testid="status-dimensions">
              {activeSession.cols}×{activeSession.rows}
            </span>

            <button
              type="button"
              className={`termi-badge ${activeSession.isSecretInput ? 'is-warning' : ''}`}
              title="IntelliSense Engine Status (Click to configure)"
              data-testid="status-integration"
              onClick={() => setSettingsOpen(true, 'intellisense')}
            >
              {activeSession.isSecretInput ? <Lock size={10} /> : <ShieldCheck size={10} />}
              {integrationLabel}
            </button>

            <button
              type="button"
              className="termi-badge"
              title="Active Terminal Renderer Engine (Click to configure)"
              data-testid="status-renderer"
              onClick={() => setSettingsOpen(true, 'terminal')}
            >
              <Cpu size={10} />
              {engine === 'webgl' ? 'WebGL2' : 'DOM'}
            </button>
          </>
        )}

        <button
          type="button"
          className="termi-status-item"
          style={{ color: 'var(--termi-text-secondary)' }}
          title="Change Theme"
          data-testid="status-theme"
          onClick={() => setSettingsOpen(true, 'appearance')}
        >
          {activeTheme.meta.name}
        </button>
      </div>
    </footer>
  );
};
