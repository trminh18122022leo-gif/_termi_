import React from 'react';
import { CheckCircle2, Cpu, Download, Folder, Layers, Leaf, Loader2, Lock, ShieldAlert, ShieldCheck, Terminal, XCircle } from 'lucide-react';
import { classifySessionContext } from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

export const StatusBar: React.FC = () => {
  const settings = useTermiStore((s) => s.settings);
  const isElevated = useTermiStore((s) => s.isElevated);
  const hibernated = useTermiStore((s) => s.hibernation.hibernated);
  const activeSession = useTermiStore((s) => s.getActiveSession());
  const activeActivity = useTermiStore((s) =>
    activeSession ? s.sessionActivity[activeSession.sessionId] : undefined
  );
  const activeTheme = useTermiStore((s) => s.getActiveTheme());
  const rendererEngines = useTermiStore((s) => s.rendererEngines);
  const setSettingsOpen = useTermiStore((s) => s.setSettingsOpen);
  const paneBlockMode = useTermiStore((s) =>
    activeSession ? s.paneBlockMode[activeSession.sessionId] : undefined
  );
  const togglePaneBlockMode = useTermiStore((s) => s.togglePaneBlockMode);
  const t = useI18n();

  if (settings.focusMode || settings.ambient?.zenMode) return null;

  const sessionContext =
    settings.ambient?.contextTinting !== false && activeSession
      ? classifySessionContext({
          isElevated,
          sshHostTag: activeSession.sshContext?.tag,
          shellKind: activeSession.shellKind,
          title: activeSession.title,
          cwd: activeSession.cwd,
          activeCommand: activeActivity?.commandPreview,
        })
      : { kind: 'default' as const, label: '' };
  const tier3Configured =
    (settings.ambient?.cursorTrail ?? 'off') !== 'off' ||
    (settings.ambient?.backdrop?.type ?? 'none') !== 'none' ||
    Boolean(settings.retroEffect);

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
        {sessionContext.kind !== 'default' && sessionContext.label && (
          <span
            className={`termi-badge ${sessionContext.kind === 'prod' || sessionContext.kind === 'admin' ? 'is-error' : sessionContext.kind === 'staging' ? 'is-warning' : ''}`}
            data-testid="status-context-tint"
          >
            <ShieldAlert size={10} /> [{sessionContext.label}]
          </span>
        )}

        {hibernated && tier3Configured && (
          <span className="termi-badge" data-testid="status-hibernated" title="Tier 3 motion/ambient effects paused to save battery & GPU">
            <Leaf size={10} /> Eco · Paused
          </span>
        )}

        {!settings.cleanMode && activeSession && (
          <>
            <span className="termi-status-item" data-testid="status-dimensions">
              {activeSession.cols}×{activeSession.rows}
            </span>

            <button
              type="button"
              className={`termi-badge ${(paneBlockMode ?? settings.terminal.defaultTerminalMode === 'blocks') ? 'is-success' : ''}`}
              title="Toggle Command Blocks / Classic Stream"
              data-testid="btn-toggle-block-mode"
              onClick={() => togglePaneBlockMode(activeSession.sessionId)}
            >
              <Layers size={10} />
              {(paneBlockMode ?? settings.terminal.defaultTerminalMode === 'blocks') ? 'Blocks' : 'Stream'}
            </button>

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
              {engine === 'wasm' ? 'WASM (Ghostty)' : engine === 'webgl' ? 'WebGL2' : 'DOM'}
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
