import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUp,
  Edit3,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Link2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ConnectionHost,
  DualSftpStateSnapshot,
  RemoteEditSessionView,
  SftpDualMode,
  SftpEditorPreset,
  SftpEntryItem,
} from '@termi/shared';
import { useI18n } from '../i18n/messages.js';

interface DualPaneSftpPanelProps {
  hosts: ConnectionHost[];
  initialLocalDir?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parentPath(p: string, isPosix: boolean): string {
  if (isPosix) {
    if (!p || p === '/' || p === '.') return '/';
    const clean = p.replace(/\/+$/, '');
    const idx = clean.lastIndexOf('/');
    return idx <= 0 ? '/' : clean.slice(0, idx);
  }
  const clean = p.replace(/[\\/]+$/, '');
  const idx = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
  if (idx <= 2) return clean.slice(0, 3) || clean;
  return clean.slice(0, idx);
}

export const DualPaneSftpPanel: React.FC<DualPaneSftpPanelProps> = ({ hosts, initialLocalDir }) => {
  const t = useI18n();
  const [mode, setMode] = useState<SftpDualMode>('local-remote');
  const [editor, setEditor] = useState<SftpEditorPreset>('default');
  const [state, setState] = useState<DualSftpStateSnapshot>({ transfers: [], editSessions: [] });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Left pane (local OR remote A)
  const [leftHostId, setLeftHostId] = useState('');
  const [leftPath, setLeftPath] = useState(initialLocalDir ?? '');
  const [leftEntries, setLeftEntries] = useState<SftpEntryItem[]>([]);
  const [leftNewFolder, setLeftNewFolder] = useState('');
  const [leftRenaming, setLeftRenaming] = useState<{ oldPath: string; name: string } | null>(null);
  const [leftConfirmDelete, setLeftConfirmDelete] = useState<string | null>(null);

  // Right pane (always remote B)
  const [rightHostId, setRightHostId] = useState('');
  const [rightPath, setRightPath] = useState('.');
  const [rightEntries, setRightEntries] = useState<SftpEntryItem[]>([]);
  const [rightNewFolder, setRightNewFolder] = useState('');
  const [rightRenaming, setRightRenaming] = useState<{ oldPath: string; name: string } | null>(null);
  const [rightConfirmDelete, setRightConfirmDelete] = useState<string | null>(null);

  // Conflict & sudo modals
  const [conflictSession, setConflictSession] = useState<RemoteEditSessionView | null>(null);
  const [saveAsPath, setSaveAsPath] = useState('');
  const [sudoSession, setSudoSession] = useState<RemoteEditSessionView | null>(null);
  const [sudoPassword, setSudoPassword] = useState('');

  const loadLeft = useCallback(
    async (nextMode = mode, nextHostId = leftHostId, nextPath = leftPath) => {
      if (nextMode === 'local-remote') {
        const res = await window.termi.dualSftp.listLocal(nextPath || undefined);
        if (res.ok) {
          setLeftPath(res.path);
          setLeftEntries(res.entries);
        } else {
          setFeedback({ kind: 'error', text: res.error ?? 'Failed to list local folder.' });
        }
      } else if (nextHostId) {
        const res = await window.termi.dualSftp.listRemote(nextHostId, nextPath || '.');
        if (res.ok) {
          setLeftPath(res.path);
          setLeftEntries(res.entries);
        } else {
          setFeedback({ kind: 'error', text: res.error ?? 'Failed to list remote folder.' });
          setLeftEntries([]);
        }
      } else {
        setLeftEntries([]);
      }
    },
    [mode, leftHostId, leftPath]
  );

  const loadRight = useCallback(
    async (nextHostId = rightHostId, nextPath = rightPath) => {
      if (!nextHostId) {
        setRightEntries([]);
        return;
      }
      const res = await window.termi.dualSftp.listRemote(nextHostId, nextPath || '.');
      if (res.ok) {
        setRightPath(res.path);
        setRightEntries(res.entries);
      } else {
        setFeedback({ kind: 'error', text: res.error ?? 'Failed to list remote folder.' });
        setRightEntries([]);
      }
    },
    [rightHostId, rightPath]
  );

  useEffect(() => {
    void window.termi.dualSftp.getState().then(setState).catch(() => {});
    const unsub = window.termi.dualSftp.onStateChanged((snap) => setState(snap));
    void loadLeft('local-remote', '', initialLocalDir ?? '');
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTransfer = async (fromSide: 'left' | 'right', entry: SftpEntryItem) => {
    if (entry.isDir) return;
    if (mode === 'local-remote') {
      if (!rightHostId) {
        setFeedback({ kind: 'error', text: t.dualSftp.selectHostPlaceholder });
        return;
      }
      if (fromSide === 'left') {
        const res = await window.termi.dualSftp.enqueueTransfer({
          kind: 'upload',
          destHostId: rightHostId,
          sourcePath: entry.path,
          destDir: rightPath,
          fileName: entry.name,
        });
        setState(res.state);
        if (!res.ok) setFeedback({ kind: 'error', text: res.error ?? 'Upload failed.' });
      } else {
        const res = await window.termi.dualSftp.enqueueTransfer({
          kind: 'download',
          sourceHostId: rightHostId,
          sourcePath: entry.path,
          destDir: leftPath,
          fileName: entry.name,
        });
        setState(res.state);
        if (!res.ok) setFeedback({ kind: 'error', text: res.error ?? 'Download failed.' });
      }
    } else {
      if (!leftHostId || !rightHostId) {
        setFeedback({ kind: 'error', text: t.dualSftp.selectHostPlaceholder });
        return;
      }
      const res = await window.termi.dualSftp.enqueueTransfer({
        kind: 'remote-to-remote',
        sourceHostId: fromSide === 'left' ? leftHostId : rightHostId,
        destHostId: fromSide === 'left' ? rightHostId : leftHostId,
        sourcePath: entry.path,
        destDir: fromSide === 'left' ? rightPath : leftPath,
        fileName: entry.name,
      });
      setState(res.state);
      if (!res.ok) setFeedback({ kind: 'error', text: res.error ?? 'Transfer failed.' });
    }
  };

  const handleOpenEdit = async (hostId: string, entry: SftpEntryItem) => {
    if (!hostId || entry.isDir) return;
    const res = await window.termi.dualSftp.editOpen({
      hostId,
      remotePath: entry.path,
      editor,
    });
    setState(res.state);
    if (!res.ok) setFeedback({ kind: 'error', text: res.error ?? 'Failed to open remote edit.' });
  };

  const handleEditUpload = async (
    editId: string,
    resolution: 'check' | 'overwrite' | 'save-as',
    overrideSaveAs?: string,
    overrideSudo?: string
  ) => {
    const res = await window.termi.dualSftp.editUpload({
      editId,
      resolution,
      saveAsPath: overrideSaveAs,
      sudoPassword: overrideSudo,
    });
    setState(res.state);
    if (res.conflict && res.session) {
      setConflictSession(res.session);
      setSaveAsPath(`${res.session.remotePath}.local`);
      return;
    }
    if (res.needsSudo && res.session) {
      setSudoSession(res.session);
      return;
    }
    if (res.ok) {
      setConflictSession(null);
      setSudoSession(null);
      setSudoPassword('');
      void loadRight();
    } else if (res.error) {
      setFeedback({ kind: 'error', text: res.error });
    }
  };

  const renderPane = (side: 'left' | 'right') => {
    const isRemote = side === 'right' || mode === 'remote-remote';
    const hostId = side === 'left' ? leftHostId : rightHostId;
    const curPath = side === 'left' ? leftPath : rightPath;
    const entries = side === 'left' ? leftEntries : rightEntries;
    const newFolderVal = side === 'left' ? leftNewFolder : rightNewFolder;
    const setNewFolderVal = side === 'left' ? setLeftNewFolder : setRightNewFolder;
    const renaming = side === 'left' ? leftRenaming : rightRenaming;
    const setRenaming = side === 'left' ? setLeftRenaming : setRightRenaming;
    const confirmDelete = side === 'left' ? leftConfirmDelete : rightConfirmDelete;
    const setConfirmDelete = side === 'left' ? setLeftConfirmDelete : setRightConfirmDelete;

    const refreshPane = (p = curPath) =>
      side === 'left' ? void loadLeft(mode, leftHostId, p) : void loadRight(rightHostId, p);

    return (
      <div
        className="termi-info-card"
        data-testid={`sftp-pane-${side}`}
        style={{ gap: 8, minWidth: 0, display: 'flex', flexDirection: 'column' }}
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          const rawPayload = e.dataTransfer.getData('application/x-termi-sftp');
          if (rawPayload) {
            try {
              const parsed = JSON.parse(rawPayload) as { side: 'left' | 'right'; entry: SftpEntryItem };
              if (parsed.side !== side) {
                void handleTransfer(parsed.side, parsed.entry);
              }
            } catch {}
            return;
          }
          // External OS file drop onto remote pane
          if (isRemote && hostId && e.dataTransfer.files?.length) {
            for (const f of Array.from(e.dataTransfer.files)) {
              const localFp = window.termi.app.getDroppedFilePath(f);
              if (!localFp) continue;
              void window.termi.dualSftp
                .enqueueTransfer({
                  kind: 'upload',
                  destHostId: hostId,
                  sourcePath: localFp,
                  destDir: curPath,
                  fileName: f.name,
                })
                .then((r) => setState(r.state));
            }
          }
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
            <HardDrive size={13} />
            {isRemote ? t.dualSftp.remotePaneTitle : t.dualSftp.localPaneTitle}
          </strong>
          {isRemote && (
            <select
              className="termi-select"
              data-testid={`sftp-${side}-host-select`}
              value={hostId}
              onChange={(e) => {
                const next = e.target.value;
                if (side === 'left') {
                  setLeftHostId(next);
                  setLeftPath('.');
                  void loadLeft(mode, next, '.');
                } else {
                  setRightHostId(next);
                  setRightPath('.');
                  void loadRight(next, '.');
                }
              }}
            >
              <option value="">{t.dualSftp.selectHostPlaceholder}</option>
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.hostName}:{h.port})
                </option>
              ))}
            </select>
          )}
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          <input
            type="text"
            className="termi-input"
            style={{ flex: 1, fontSize: 11.5 }}
            data-testid={`sftp-${side}-path-input`}
            value={curPath}
            onChange={(e) => (side === 'left' ? setLeftPath(e.target.value) : setRightPath(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') refreshPane(curPath);
            }}
          />
          <button
            type="button"
            className="termi-btn-secondary"
            title={t.dualSftp.goUpBtn}
            onClick={() => refreshPane(parentPath(curPath, isRemote))}
          >
            <ArrowUp size={12} />
          </button>
          <button
            type="button"
            className="termi-btn-secondary"
            title={t.dualSftp.refreshBtn}
            onClick={() => refreshPane(curPath)}
          >
            <RefreshCw size={12} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          <input
            type="text"
            className="termi-input"
            style={{ flex: 1, fontSize: 11.5 }}
            data-testid={`sftp-${side}-mkdir-input`}
            placeholder={t.dualSftp.newFolderPlaceholder}
            value={newFolderVal}
            onChange={(e) => setNewFolderVal(e.target.value)}
          />
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid={`sftp-${side}-mkdir-btn`}
            disabled={!newFolderVal.trim() || (isRemote && !hostId)}
            onClick={async () => {
              const res = await window.termi.dualSftp.mkdir({
                side: isRemote ? 'remote' : 'local',
                hostId: isRemote ? hostId : undefined,
                parentPath: curPath,
                name: newFolderVal.trim(),
              });
              if (res.ok) {
                setNewFolderVal('');
                refreshPane(curPath);
              } else {
                setFeedback({ kind: 'error', text: res.error ?? 'mkdir failed.' });
              }
            }}
          >
            <FolderPlus size={12} /> {t.dualSftp.newFolderBtn}
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 260, overflow: 'auto' }} data-testid={`sftp-${side}-list`}>
          {entries.length === 0 ? (
            <div className="termi-muted-sm" style={{ padding: 8 }}>
              {isRemote && !hostId ? t.dualSftp.selectHostPlaceholder : t.dualSftp.emptyDirLabel}
            </div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.path}
                draggable={!entry.isDir}
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-termi-sftp', JSON.stringify({ side, entry }));
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  padding: '4px 6px',
                  borderRadius: 5,
                  border: '1px solid var(--termi-border)',
                  fontSize: 11.5,
                }}
                onDoubleClick={() => {
                  if (entry.isDir) {
                    refreshPane(entry.path);
                  } else if (isRemote && hostId) {
                    void handleOpenEdit(hostId, entry);
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                  {entry.isDir ? <Folder size={13} /> : entry.isSymlink ? <Link2 size={13} /> : <FileText size={13} />}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</span>
                  {entry.isSymlink && (
                    <span className="termi-badge">
                      {t.dualSftp.symlinkBadge}
                      {entry.symlinkTarget ? ` → ${entry.symlinkTarget}` : ''}
                    </span>
                  )}
                </div>

                {renaming?.oldPath === entry.path ? (
                  <div style={{ display: 'flex', gap: 4 }}>
                    <input
                      type="text"
                      className="termi-input"
                      style={{ width: 110, height: 22, fontSize: 11 }}
                      data-testid={`sftp-${side}-rename-input`}
                      value={renaming.name}
                      onChange={(e) => setRenaming({ oldPath: entry.path, name: e.target.value })}
                    />
                    <button
                      type="button"
                      className="termi-btn-primary"
                      style={{ height: 22, padding: '0 6px' }}
                      data-testid={`sftp-${side}-rename-save-btn`}
                      onClick={async () => {
                        const r = await window.termi.dualSftp.rename({
                          side: isRemote ? 'remote' : 'local',
                          hostId: isRemote ? hostId : undefined,
                          oldPath: entry.path,
                          newName: renaming.name.trim(),
                        });
                        setRenaming(null);
                        if (r.ok) refreshPane(curPath);
                        else setFeedback({ kind: 'error', text: r.error ?? 'rename failed.' });
                      }}
                    >
                      {t.dualSftp.renameBtn}
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <span className="termi-muted-sm">{entry.permissions}</span>
                    {!entry.isDir && <span className="termi-muted-sm">{formatBytes(entry.size)}</span>}
                    {!entry.isDir && (
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        style={{ height: 22, padding: '0 6px' }}
                        onClick={() => void handleTransfer(side, entry)}
                      >
                        {t.dualSftp.transferBtn}
                      </button>
                    )}
                    {!entry.isDir && isRemote && (
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        style={{ height: 22, padding: '0 6px' }}
                        onClick={() => void handleOpenEdit(hostId, entry)}
                      >
                        <Edit3 size={10} /> {t.dualSftp.editRemoteBtn}
                      </button>
                    )}
                    <button
                      type="button"
                      className="termi-icon-btn"
                      title={t.dualSftp.renameBtn}
                      data-testid={`sftp-${side}-rename-btn-${entry.name}`}
                      onClick={() => setRenaming({ oldPath: entry.path, name: entry.name })}
                    >
                      <Edit3 size={11} />
                    </button>
                    {confirmDelete === entry.path ? (
                      <button
                        type="button"
                        className="termi-btn-primary"
                        style={{ height: 22, padding: '0 6px' }}
                        data-testid={`sftp-${side}-confirm-delete-btn`}
                        onClick={async () => {
                          const r = await window.termi.dualSftp.deleteEntry({
                            side: isRemote ? 'remote' : 'local',
                            hostId: isRemote ? hostId : undefined,
                            targetPath: entry.path,
                            isDir: entry.isDir,
                          });
                          setConfirmDelete(null);
                          if (r.ok) refreshPane(curPath);
                          else setFeedback({ kind: 'error', text: r.error ?? 'delete failed.' });
                        }}
                      >
                        {t.dualSftp.confirmDeleteBtn}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="termi-icon-btn"
                        title={t.dualSftp.deleteBtn}
                        data-testid={`sftp-${side}-delete-btn-${entry.name}`}
                        onClick={() => setConfirmDelete(entry.path)}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="dual-sftp-panel">
      {/* Header & Mode Switch */}
      <div className="termi-info-card" style={{ gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <strong style={{ fontSize: 13 }}>{t.dualSftp.title}</strong>
            <div className="termi-muted-sm">{t.dualSftp.subtitle}</div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              data-testid="sftp-mode-local-remote"
              className={mode === 'local-remote' ? 'termi-btn-primary' : 'termi-btn-secondary'}
              onClick={() => {
                setMode('local-remote');
                setLeftHostId('');
                void loadLeft('local-remote', '', initialLocalDir ?? '');
              }}
            >
              <ArrowLeftRight size={12} /> {t.dualSftp.modeLocalRemote}
            </button>
            <button
              type="button"
              data-testid="sftp-mode-remote-remote"
              className={mode === 'remote-remote' ? 'termi-btn-primary' : 'termi-btn-secondary'}
              onClick={() => {
                setMode('remote-remote');
                setLeftEntries([]);
              }}
            >
              <ArrowLeftRight size={12} /> {t.dualSftp.modeRemoteRemote}
            </button>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
              {t.dualSftp.editorLabel}
              <select
                className="termi-select"
                data-testid="sftp-editor-select"
                value={editor}
                onChange={(e) => setEditor(e.target.value as SftpEditorPreset)}
              >
                <option value="default">{t.dualSftp.editors.default}</option>
                <option value="vscode">{t.dualSftp.editors.vscode}</option>
                <option value="notepadpp">{t.dualSftp.editors.notepadpp}</option>
              </select>
            </label>
          </div>
        </div>
        <div className="termi-muted-sm">{t.dualSftp.dropHint}</div>
      </div>

      {feedback && (
        <div className="termi-info-card" style={{ borderColor: feedback.kind === 'error' ? '#f28b9a' : 'var(--termi-accent)', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 12 }}>{feedback.text}</span>
          <button type="button" className="termi-btn-secondary" onClick={() => setFeedback(null)}>
            {t.dualSftp.cancelBtn}
          </button>
        </div>
      )}

      {/* Dual Panes */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        {renderPane('left')}
        {renderPane('right')}
      </div>

      {/* Remote Edit Watchers */}
      {state.editSessions.length > 0 && (
        <div className="termi-info-card" style={{ gap: 6 }} data-testid="sftp-edit-sessions">
          <strong style={{ fontSize: 12.5 }}>{t.dualSftp.editSessionsHeading}</strong>
          {state.editSessions.map((es) => (
            <div key={es.editId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }} data-testid={`sftp-edit-row-${es.fileName}`}>
              <span>
                <strong>{es.fileName}</strong> · {es.hostLabel}:{es.remotePath}
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {es.status === 'dirty-prompt' && (
                  <span className="termi-badge is-warning" data-testid="sftp-dirty-prompt">
                    {t.dualSftp.dirtyPromptTitle}
                  </span>
                )}
                <button
                  type="button"
                  className="termi-btn-primary"
                  onClick={() => void handleEditUpload(es.editId, 'check')}
                >
                  {t.dualSftp.uploadNowBtn}
                </button>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  onClick={async () => {
                    const r = await window.termi.dualSftp.editReload(es.editId);
                    setState(r.state);
                  }}
                >
                  {t.dualSftp.reloadRemoteBtn}
                </button>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  onClick={async () => {
                    const r = await window.termi.dualSftp.editClose(es.editId);
                    setState(r.state);
                  }}
                >
                  {t.dualSftp.closeEditBtn}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Conflict Resolution Panel */}
      {conflictSession && (
        <div className="termi-info-card" style={{ gap: 8, borderColor: '#f28b9a' }} data-testid="sftp-conflict-modal">
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldAlert size={15} /> {t.dualSftp.conflictModalTitle}
          </strong>
          <div className="termi-muted-sm">{t.dualSftp.conflictModalDesc}</div>
          <div style={{ fontSize: 12 }}>
            {t.dualSftp.conflictBaselineLabel}: {conflictSession.baseline.size} B · mtime {conflictSession.baseline.mtimeEpochSec}
            {' | '}
            {t.dualSftp.conflictCurrentLabel}: {conflictSession.currentRemote?.size ?? 0} B · mtime {conflictSession.currentRemote?.mtimeEpochSec ?? 0}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="termi-input"
              style={{ flex: 1 }}
              placeholder={t.dualSftp.saveAsPlaceholder}
              value={saveAsPath}
              onChange={(e) => setSaveAsPath(e.target.value)}
            />
            <button type="button" className="termi-btn-primary" onClick={() => void handleEditUpload(conflictSession.editId, 'overwrite')}>
              {t.dualSftp.overwriteBtn}
            </button>
            <button type="button" className="termi-btn-secondary" onClick={() => void handleEditUpload(conflictSession.editId, 'save-as', saveAsPath)}>
              {t.dualSftp.saveAsBtn}
            </button>
            <button
              type="button"
              className="termi-btn-secondary"
              onClick={async () => {
                const r = await window.termi.dualSftp.editReload(conflictSession.editId);
                setState(r.state);
                setConflictSession(null);
              }}
            >
              {t.dualSftp.reloadRemoteBtn}
            </button>
          </div>
        </div>
      )}

      {/* Safe Memory-Only Sudo Modal */}
      {sudoSession && (
        <div className="termi-info-card" style={{ gap: 8, borderColor: '#e4bd83' }} data-testid="sftp-sudo-modal">
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldAlert size={15} /> {t.dualSftp.sudoModalTitle}
          </strong>
          <div className="termi-muted-sm">{t.dualSftp.sudoModalDesc}</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="password"
              className="termi-input"
              style={{ flex: 1 }}
              data-testid="sftp-sudo-password-input"
              placeholder={t.dualSftp.sudoPasswordPlaceholder}
              value={sudoPassword}
              onChange={(e) => setSudoPassword(e.target.value)}
            />
            <button
              type="button"
              className="termi-btn-primary"
              disabled={!sudoPassword}
              onClick={() => void handleEditUpload(sudoSession.editId, 'overwrite', undefined, sudoPassword)}
            >
              {t.dualSftp.sudoSaveBtn}
            </button>
            <button
              type="button"
              className="termi-btn-secondary"
              onClick={() => {
                setSudoPassword('');
                setSudoSession(null);
              }}
            >
              {t.dualSftp.cancelBtn}
            </button>
          </div>
        </div>
      )}

      {/* Transfer Queue */}
      <div className="termi-info-card" style={{ gap: 6 }} data-testid="sftp-transfer-queue">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 12.5 }}>{t.dualSftp.queueHeading}</strong>
          <button
            type="button"
            className="termi-btn-secondary"
            onClick={async () => {
              const r = await window.termi.dualSftp.transferAction({ action: 'clear-finished' });
              setState(r.state);
            }}
          >
            {t.dualSftp.clearFinishedBtn}
          </button>
        </div>
        {state.transfers.length === 0 ? (
          <div className="termi-muted-sm">{t.dualSftp.noTransfersYet}</div>
        ) : (
          state.transfers.map((tr) => (
            <div key={tr.id} style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--termi-border)', paddingTop: 6, fontSize: 11.5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <strong>{tr.fileName}</strong>
                  <span className={`termi-badge ${tr.status === 'completed' ? 'is-success' : tr.status === 'failed' ? 'is-error' : tr.status === 'paused' ? 'is-warning' : ''}`}>
                    {t.dualSftp.transferStatuses[tr.status]}
                  </span>
                  {tr.verifiedSha256 && <span className="termi-badge is-success">{t.dualSftp.verifiedBadge}</span>}
                </div>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <span>{formatBytes(tr.transferredBytes)} / {formatBytes(tr.totalBytes)} ({tr.percent}%)</span>
                  {(tr.status === 'running' || tr.status === 'resuming') && (
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      style={{ height: 22, padding: '0 6px' }}
                      onClick={async () => {
                        const r = await window.termi.dualSftp.transferAction({ action: 'pause', transferId: tr.id });
                        setState(r.state);
                      }}
                    >
                      <Pause size={10} /> {t.dualSftp.pauseBtn}
                    </button>
                  )}
                  {tr.status === 'paused' && (
                    <button
                      type="button"
                      className="termi-btn-primary"
                      style={{ height: 22, padding: '0 6px' }}
                      onClick={async () => {
                        const r = await window.termi.dualSftp.transferAction({ action: 'resume', transferId: tr.id });
                        setState(r.state);
                      }}
                    >
                      <Play size={10} /> {t.dualSftp.resumeBtn}
                    </button>
                  )}
                  {tr.status === 'failed' && (
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      style={{ height: 22, padding: '0 6px' }}
                      onClick={async () => {
                        const r = await window.termi.dualSftp.transferAction({ action: 'retry', transferId: tr.id });
                        setState(r.state);
                      }}
                    >
                      <RotateCcw size={10} /> {t.dualSftp.retryBtn}
                    </button>
                  )}
                  {(tr.status === 'queued' || tr.status === 'running' || tr.status === 'paused' || tr.status === 'resuming') && (
                    <button
                      type="button"
                      className="termi-icon-btn"
                      onClick={async () => {
                        const r = await window.termi.dualSftp.transferAction({ action: 'cancel', transferId: tr.id });
                        setState(r.state);
                      }}
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              </div>
              <div className="termi-progress-track">
                <div className="termi-progress-fill" style={{ width: `${tr.percent}%` }} />
              </div>
              {tr.error && <div style={{ color: '#f28b9a' }}>{tr.error}</div>}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
