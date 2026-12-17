import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FlaskConical,
  GitBranch,
  Hammer,
  Loader2,
  Package,
  PauseCircle,
  XCircle,
} from 'lucide-react';
import {
  formatActivityDuration,
  type CommandActivityKind,
  type TerminalProgressState,
} from '@termi/shared';
import type { SessionExecutionActivity } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

interface CommandActivityOverlayProps {
  activity?: SessionExecutionActivity;
  progress?: TerminalProgressState;
  isAlternateScreen?: boolean;
  isSecretInput?: boolean;
  cleanMode: boolean;
}

function renderKindIcon(kind: CommandActivityKind, isRunning: boolean): React.ReactNode {
  switch (kind) {
    case 'download':
      return <Download size={12} className={isRunning ? 'termi-act-icon-download' : undefined} />;
    case 'install':
      return <Package size={12} className={isRunning ? 'termi-act-icon-pulse' : undefined} />;
    case 'build':
      return <Hammer size={12} className={isRunning ? 'termi-act-icon-pulse' : undefined} />;
    case 'test':
      return <FlaskConical size={12} className={isRunning ? 'termi-act-icon-pulse' : undefined} />;
    case 'git':
      return <GitBranch size={12} className={isRunning ? 'termi-act-icon-pulse' : undefined} />;
    default:
      return <Loader2 size={12} className={isRunning ? 'termi-act-icon-spin' : undefined} />;
  }
}

/**
 * Restrained Apple-inspired command execution & download progress feedback.
 * - Zero idle timers / zero continuous animation while idle.
 * - Fast commands (<650ms without OSC 9;4 progress) stay completely quiet.
 * - Long-running commands, downloads, builds, and OSC 9;4 tasks show a subtle
 *   2px top hairline beam + floating frosted-glass status pill, transitioning
 *   cleanly into a brief completion badge before fading out.
 */
export const CommandActivityOverlay: React.FC<CommandActivityOverlayProps> = ({
  activity,
  progress,
  isAlternateScreen,
  isSecretInput,
  cleanMode,
}) => {
  const t = useI18n();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasProgress = Boolean(progress && progress.state !== 'none');
  const isRunning = activity?.phase === 'running';
  const isCompleted = activity?.phase === 'completed';

  // Mount timer ONLY while actively running — zero idle CPU when prompt is idle
  useEffect(() => {
    if (!isRunning) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 200);
    return () => clearInterval(id);
  }, [isRunning, activity?.startedAt]);

  if (isAlternateScreen || isSecretInput) return null;
  if (!hasProgress && !activity) return null;

  const elapsedMs = isRunning
    ? Math.max(0, nowMs - activity.startedAt)
    : (activity?.durationMs ?? 0);

  const isDeterminate = Boolean(
    hasProgress &&
      progress &&
      (progress.state === 'normal' || progress.state === 'error' || progress.state === 'paused')
  );
  const progressPct = isDeterminate && progress ? Math.max(0, Math.min(100, progress.value)) : null;

  const showBeam =
    hasProgress ||
    isCompleted ||
    (isRunning && elapsedMs >= 250);

  const showPill =
    hasProgress ||
    isCompleted ||
    (!cleanMode && isRunning && elapsedMs >= 650);

  if (!showBeam && !showPill) return null;

  const isErrorState =
    progress?.state === 'error' ||
    (isCompleted && activity?.exitCode !== null && activity?.exitCode !== undefined && activity.exitCode !== 0);
  const isPausedState = progress?.state === 'paused';

  const kind: CommandActivityKind = activity?.kind ?? (hasProgress ? 'download' : 'running');
  const kindLabel = t.activity[kind] ?? t.activity.running;

  const beamTone = isErrorState
    ? 'is-error'
    : isPausedState
      ? 'is-paused'
      : isCompleted
        ? 'is-success'
        : 'is-accent';

  return (
    <>
      {showBeam && (
        <div
          className={`termi-exec-beam-track ${isCompleted ? 'is-completing' : ''}`}
          data-testid="pane-execution-beam"
          aria-hidden="true"
        >
          <div
            className={`termi-exec-beam-fill ${beamTone} ${
              !isDeterminate && !isCompleted ? 'is-indeterminate' : ''
            }`}
            style={
              isDeterminate && progressPct !== null
                ? { width: `${Math.max(3, progressPct)}%` }
                : isCompleted
                  ? { width: '100%' }
                  : undefined
            }
          />
        </div>
      )}

      {showPill && (
        <div
          className={`termi-exec-pill ${beamTone} ${isCompleted ? 'is-completed' : ''}`}
          data-testid="pane-execution-pill"
          role="status"
          aria-live="polite"
        >
          <span className="termi-exec-pill-icon">
            {isCompleted ? (
              isErrorState ? (
                <XCircle size={12} />
              ) : (
                <CheckCircle2 size={12} />
              )
            ) : isPausedState ? (
              <PauseCircle size={12} />
            ) : (
              renderKindIcon(kind, isRunning || hasProgress)
            )}
          </span>

          <span className="termi-exec-pill-label">
            {isCompleted
              ? isErrorState
                ? `${t.activity.failed} ${activity?.exitCode ?? 1}`
                : t.activity.completed
              : isPausedState
                ? t.activity.paused
                : kindLabel}
          </span>

          {progressPct !== null && !isCompleted && (
            <span className="termi-exec-pill-pct" data-testid="pane-execution-pct">
              {Math.round(progressPct)}%
            </span>
          )}

          {elapsedMs > 0 && (
            <span className="termi-exec-pill-time">{formatActivityDuration(elapsedMs)}</span>
          )}

          {progressPct !== null && !isCompleted && (
            <span className="termi-exec-pill-minibar" aria-hidden="true">
              <span
                className={`termi-exec-pill-minibar-fill ${beamTone}`}
                style={{ width: `${Math.max(4, progressPct)}%` }}
              />
            </span>
          )}
        </div>
      )}
    </>
  );
};
