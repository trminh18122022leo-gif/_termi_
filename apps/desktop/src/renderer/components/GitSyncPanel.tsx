import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GitBranch, History, Lock, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  GitSyncCommitEntry,
  GitSyncConflictResolution,
  GitSyncRemoteCheckResult,
  GitSyncStatusSnapshot,
} from '@termi/shared';
import { useI18n } from '../i18n/messages.js';

export interface GitSyncPanelProps {
  onVaultUpdated: () => Promise<void> | void;
}

export const GitSyncPanel: React.FC<GitSyncPanelProps> = ({ onVaultUpdated }) => {
  const t = useI18n();
  const [status, setStatus] = useState<GitSyncStatusSnapshot | null>(null);
  const [remoteUrl, setRemoteUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [syncSettings, setSyncSettings] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirmFirstPush, setConfirmFirstPush] = useState(false);
  const [confirmPublicRepo, setConfirmPublicRepo] = useState(false);
  const [remoteCheck, setRemoteCheck] = useState<GitSyncRemoteCheckResult | null>(null);
  const [history, setHistory] = useState<GitSyncCommitEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);
  const [confirmRestoreHash, setConfirmRestoreHash] = useState<string | null>(null);
  const stateSeqRef = useRef(0);
  const formDirtyRef = useRef(false);

  const loadAll = useCallback(async () => {
    const seq = ++stateSeqRef.current;
    const [st, hist] = await Promise.all([
      window.termi.gitSync.getStatus(),
      window.termi.gitSync.listHistory(25),
    ]);
    if (seq !== stateSeqRef.current) return;
    setStatus(st);
    if (!formDirtyRef.current) {
      setRemoteUrl(st.config.remoteUrl);
      setBranch(st.config.branch || 'main');
      setSyncSettings(Boolean(st.config.syncSettings));
    }
    setHistory(hist);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveConfig = async () => {
    const seq = ++stateSeqRef.current;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.termi.gitSync.updateConfig({
        enabled: true,
        remoteUrl: remoteUrl.trim(),
        branch: branch.trim() || 'main',
        syncSettings,
      });
      if (seq !== stateSeqRef.current) return;
      setStatus(res.state);
      if (res.ok) {
        formDirtyRef.current = false;
        setRemoteUrl(res.state.config.remoteUrl);
        setBranch(res.state.config.branch || 'main');
        setSyncSettings(Boolean(res.state.config.syncSettings));
        setFeedback({ kind: 'ok', text: t.gitSync.savedMsg });
      } else {
        setFeedback({ kind: 'error', text: res.error ?? t.gitSync.syncFailedMsg });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCheckRemote = async () => {
    ++stateSeqRef.current;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.termi.gitSync.checkRemote(remoteUrl.trim());
      setRemoteCheck(res);
      const st = await window.termi.gitSync.getStatus();
      setStatus(st);
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async () => {
    if (!passphrase) {
      setFeedback({ kind: 'error', text: t.gitSync.passphraseRequiredMsg });
      return;
    }
    ++stateSeqRef.current;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.termi.gitSync.sync({
        passphrase,
        confirmFirstPush,
        confirmPublicRepo,
      });
      setStatus(res.state);
      if (res.ok) {
        setFeedback({
          kind: 'ok',
          text: t.gitSync.syncOkMsg.replace('{hash}', res.commitHash?.slice(0, 7) ?? '—'),
        });
        const hist = await window.termi.gitSync.listHistory(25);
        setHistory(hist);
        await onVaultUpdated();
      } else if (res.status === 'conflict') {
        setFeedback({ kind: 'warn', text: t.gitSync.conflictDetectedMsg });
      } else if (res.status === 'needs-public-repo-confirm') {
        setRemoteCheck({
          ok: true,
          visibility: 'public',
          hostKind: 'other',
          warning: res.warning ?? t.gitSync.publicRepoWarning,
        });
        setFeedback({ kind: 'error', text: res.error ?? t.gitSync.publicRepoWarning });
      } else if (res.status === 'needs-first-push-confirm') {
        setFeedback({ kind: 'warn', text: t.gitSync.firstPushConfirmHint });
      } else {
        setFeedback({ kind: 'error', text: res.error ?? t.gitSync.syncFailedMsg });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResolveConflict = async (entityPath: string, resolution: GitSyncConflictResolution) => {
    if (!passphrase) {
      setFeedback({ kind: 'error', text: t.gitSync.passphraseRequiredMsg });
      return;
    }
    ++stateSeqRef.current;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.termi.gitSync.resolveConflict({
        entityPath,
        resolution,
        passphrase,
      });
      setStatus(res.state);
      if (res.ok) {
        setFeedback({ kind: 'ok', text: t.gitSync.conflictResolvedMsg });
        const hist = await window.termi.gitSync.listHistory(25);
        setHistory(hist);
        await onVaultUpdated();
      } else {
        setFeedback({ kind: res.status === 'conflict' ? 'warn' : 'error', text: res.error ?? t.gitSync.syncFailedMsg });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreCommit = async (commitHash: string) => {
    if (!passphrase) {
      setFeedback({ kind: 'error', text: t.gitSync.passphraseRequiredMsg });
      return;
    }
    ++stateSeqRef.current;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.termi.gitSync.restoreCommit({ commitHash, passphrase });
      setStatus(res.state);
      setConfirmRestoreHash(null);
      if (res.ok) {
        setFeedback({
          kind: 'ok',
          text: t.gitSync.restoreOkMsg.replace('{hash}', commitHash.slice(0, 7)),
        });
        const hist = await window.termi.gitSync.listHistory(25);
        setHistory(hist);
        await onVaultUpdated();
      } else {
        setFeedback({ kind: 'error', text: res.error ?? t.gitSync.syncFailedMsg });
      }
    } finally {
      setBusy(false);
    }
  };

  const isPublic = remoteCheck?.visibility === 'public' || status?.config.lastVisibility === 'public';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }} data-testid="git-sync-panel">
      {/* Header card */}
      <div className="termi-info-card" style={{ gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <GitBranch size={16} />
            <div>
              <strong>{t.gitSync.title}</strong>
              <div className="termi-muted-sm">{t.gitSync.subtitle}</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className={`termi-badge ${status?.gitAvailable ? 'is-success' : 'is-warning'}`}>
              <Lock size={10} /> {t.gitSync.cryptoBadge}
            </span>
            <span className="termi-badge">
              {status?.gitAvailable ? status.gitVersion ?? 'git' : t.gitSync.gitMissingLabel}
            </span>
          </div>
        </div>

        {/* Config form */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            className="termi-input"
            style={{ flex: 1, minWidth: 260 }}
            data-testid="git-sync-remote-input"
            placeholder={t.gitSync.remotePlaceholder}
            value={remoteUrl}
            onChange={(e) => {
              formDirtyRef.current = true;
              setRemoteUrl(e.target.value);
            }}
          />
          <input
            type="text"
            className="termi-input"
            style={{ width: 110 }}
            data-testid="git-sync-branch-input"
            placeholder={t.gitSync.branchPlaceholder}
            value={branch}
            onChange={(e) => {
              formDirtyRef.current = true;
              setBranch(e.target.value);
            }}
          />
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="git-sync-save-btn"
            disabled={busy}
            onClick={() => void handleSaveConfig()}
          >
            {t.gitSync.saveConfigBtn}
          </button>
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="git-sync-check-remote-btn"
            disabled={busy || !remoteUrl.trim()}
            onClick={() => void handleCheckRemote()}
          >
            {t.gitSync.checkRemoteBtn}
          </button>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
          <input
            type="checkbox"
            checked={syncSettings}
            onChange={(e) => {
              formDirtyRef.current = true;
              setSyncSettings(e.target.checked);
            }}
          />
          {t.gitSync.syncSettingsLabel}
        </label>

        {/* Remote visibility badge & RED public repo warning */}
        {remoteCheck && (
          <div
            data-testid={isPublic ? 'git-sync-public-warning' : 'git-sync-remote-status'}
            className="termi-info-card"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              borderColor: isPublic ? '#f28b9a' : remoteCheck.visibility === 'local' ? '#92d5ac' : 'var(--termi-border)',
              background: isPublic ? 'rgba(242, 139, 154, 0.12)' : undefined,
            }}
          >
            {isPublic ? <ShieldAlert size={16} color="#f28b9a" /> : <ShieldCheck size={16} />}
            <div style={{ fontSize: 12 }}>
              <strong>
                {t.gitSync.visibilityLabels[remoteCheck.visibility]}
              </strong>
              <div className="termi-muted-sm">{remoteCheck.warning}</div>
            </div>
          </div>
        )}

        {/* Confirmations & passphrase bar */}
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="checkbox"
              data-testid="git-sync-confirm-push"
              checked={confirmFirstPush}
              onChange={(e) => setConfirmFirstPush(e.target.checked)}
            />
            {t.gitSync.confirmFirstPushLabel}
          </label>
          {isPublic && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#f28b9a' }}>
              <input
                type="checkbox"
                data-testid="git-sync-confirm-public"
                checked={confirmPublicRepo}
                onChange={(e) => setConfirmPublicRepo(e.target.checked)}
              />
              {t.gitSync.confirmPublicRepoLabel}
            </label>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="password"
            className="termi-input"
            style={{ flex: 1, minWidth: 220 }}
            data-testid="git-sync-passphrase-input"
            placeholder={t.gitSync.passphrasePlaceholder}
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
          />
          <button
            type="button"
            className="termi-btn-primary"
            data-testid="git-sync-sync-btn"
            disabled={busy || !status?.gitAvailable}
            onClick={() => void handleSync()}
          >
            <RefreshCw size={12} /> {t.gitSync.syncNowBtn}
          </button>
        </div>

        {status?.config.lastSyncAt && (
          <div className="termi-muted-sm" data-testid="git-sync-last-meta">
            {t.gitSync.lastSyncPrefix}: {status.config.lastSyncAt} · {status.config.lastCommitHash?.slice(0, 7) ?? '—'}
          </div>
        )}

        {feedback && (
          <div
            data-testid="git-sync-feedback"
            style={{
              fontSize: 12,
              padding: '6px 10px',
              borderRadius: 6,
              border: `1px solid ${feedback.kind === 'error' ? '#f28b9a' : feedback.kind === 'warn' ? '#e5c07b' : '#92d5ac'}`,
            }}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Conflicts card */}
      {status && status.conflicts.length > 0 && (
        <div className="termi-info-card" style={{ gap: 8, borderColor: '#e5c07b' }} data-testid="git-sync-conflicts">
          <strong>{t.gitSync.conflictsHeading} ({status.conflicts.length})</strong>
          {status.conflicts.map((c) => (
            <div
              key={c.entityPath}
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: 6, border: '1px solid var(--termi-border)', borderRadius: 6 }}
            >
              <div style={{ fontSize: 12 }}>
                <strong>{c.entityPath}</strong>
                <div className="termi-muted-sm">
                  {t.gitSync.localVersionLabel}: {c.localSummary} · {t.gitSync.remoteVersionLabel}: {c.remoteSummary}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  disabled={busy}
                  onClick={() => void handleResolveConflict(c.entityPath, 'keep-local')}
                >
                  {t.gitSync.keepLocalBtn}
                </button>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  disabled={busy}
                  onClick={() => void handleResolveConflict(c.entityPath, 'keep-remote')}
                >
                  {t.gitSync.keepRemoteBtn}
                </button>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  disabled={busy}
                  onClick={() => void handleResolveConflict(c.entityPath, 'keep-both')}
                >
                  {t.gitSync.keepBothBtn}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Commit history & restore */}
      <div className="termi-info-card" style={{ gap: 8 }} data-testid="git-sync-history">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <History size={14} /> {t.gitSync.historyHeading}
          </strong>
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="git-sync-refresh-history-btn"
            onClick={() => void loadAll()}
          >
            <RefreshCw size={11} /> {t.gitSync.refreshHistoryBtn}
          </button>
        </div>

        {history.length === 0 ? (
          <span className="termi-muted-sm">{t.gitSync.noHistoryYet}</span>
        ) : (
          history.map((c) => (
            <div
              key={c.hash}
              data-testid={`git-sync-commit-${c.shortHash}`}
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '6px 8px', border: '1px solid var(--termi-border)', borderRadius: 6 }}
            >
              <div style={{ fontSize: 12 }}>
                <code>{c.shortHash}</code> · <strong>{c.message}</strong>
                <div className="termi-muted-sm">{c.date}</div>
              </div>
              {confirmRestoreHash === c.hash ? (
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="termi-btn-primary"
                    data-testid={`git-sync-confirm-restore-${c.shortHash}`}
                    disabled={busy}
                    onClick={() => void handleRestoreCommit(c.hash)}
                  >
                    {t.gitSync.confirmRestoreBtn}
                  </button>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={() => setConfirmRestoreHash(null)}
                  >
                    {t.connections.cancelBtn}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="termi-btn-secondary"
                  data-testid={`git-sync-restore-${c.shortHash}`}
                  disabled={busy}
                  onClick={() => setConfirmRestoreHash(c.hash)}
                >
                  {t.gitSync.restoreBtn}
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
