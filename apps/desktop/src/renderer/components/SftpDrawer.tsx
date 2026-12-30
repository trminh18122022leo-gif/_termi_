import React, { useEffect, useState } from 'react';
import {
  ArrowUp,
  Download,
  FileText,
  Folder,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { SftpRemoteEntry } from '@termi/ecosystem';
import type { SshSessionContext } from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

interface SftpDrawerProps {
  sessionId: string;
  sshContext: SshSessionContext;
  localCwd: string;
  onClose: () => void;
}

export const SftpDrawer: React.FC<SftpDrawerProps> = ({
  sshContext,
  localCwd,
  onClose,
}) => {
  const setStatusBanner = useTermiStore((s) => s.setStatusBanner);
  const setActiveView = useTermiStore((s) => s.setActiveView);
  const t = useI18n();
  const [remotePath, setRemotePath] = useState('.');
  const [entries, setEntries] = useState<SftpRemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [transferPct, setTransferPct] = useState<number | null>(null);
  const [transferLabel, setTransferLabel] = useState('');
  const [preview, setPreview] = useState<{ path: string; content: string; truncated?: boolean } | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const target = {
    host: sshContext.host,
    user: sshContext.user,
    port: sshContext.port,
    identityFile: sshContext.identityFile,
  };

  const refresh = async (nextPath = remotePath) => {
    setLoading(true);
    setError(null);
    try {
      const res = await window.termi.ecosystem.identity.sftpList({
        target,
        remotePath: nextPath,
      });
      if (res.ok) {
        setRemotePath(res.path);
        setEntries(res.entries);
      } else {
        setError(res.error ?? 'Could not list remote directory.');
        setEntries([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SFTP listing error.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh('.');
  }, [sshContext.host]);

  const handleGoUp = () => {
    if (remotePath === '/' || remotePath === '.') {
      void refresh('/');
      return;
    }
    const parts = remotePath.replace(/\/+$/, '').split('/').filter(Boolean);
    parts.pop();
    const parent = parts.length === 0 ? '/' : `/${parts.join('/')}`;
    void refresh(parent);
  };

  const handlePreview = async (entry: SftpRemoteEntry) => {
    setError(null);
    const res = await window.termi.ecosystem.identity.sftpPreview({
      target,
      remotePath: entry.path,
    });
    if (res.ok && res.content !== undefined) {
      setPreview({ path: res.path, content: res.content, truncated: res.truncated });
    } else {
      setError(res.error ?? 'Preview blocked or failed.');
    }
  };

  const handleDownload = async (entry: SftpRemoteEntry) => {
    if (!localCwd) return;
    setTransferLabel(`Downloading ${entry.name}...`);
    setTransferPct(35);
    const res = await window.termi.ecosystem.identity.sftpDownload({
      target,
      remotePath: entry.path,
      localDir: localCwd,
      allowOverwrite: false,
    });
    setTransferPct(res.ok ? 100 : null);
    setTimeout(() => setTransferPct(null), 900);
    if (res.ok) {
      setStatusBanner(`Downloaded "${entry.name}" (${res.bytesTransferred ?? 0} bytes).`);
    } else {
      setError(res.error ?? 'Download failed.');
    }
  };

  const handleUploadFiles = async (files: File[]) => {
    for (const file of files) {
      const localPath = window.termi.app.getDroppedFilePath(file);
      if (!localPath) continue;
      setTransferLabel(`Uploading ${file.name}...`);
      setTransferPct(40);
      const res = await window.termi.ecosystem.identity.sftpUpload({
        target,
        localPath,
        remoteDir: remotePath,
      });
      setTransferPct(res.ok ? 100 : null);
      if (!res.ok) {
        setError(res.error ?? `Upload failed for ${file.name}.`);
      } else {
        setStatusBanner(`Uploaded "${file.name}" (${res.bytesTransferred ?? 0} bytes).`);
      }
    }
    setTimeout(() => setTransferPct(null), 900);
    void refresh(remotePath);
  };

  return (
    <div
      className={`termi-sftp-drawer ${isDragOver ? 'is-drag-over' : ''}`}
      data-testid="sftp-drawer"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length > 0) void handleUploadFiles(files);
      }}
    >
      <div className="termi-sftp-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <ShieldCheck size={13} />
          <strong style={{ fontSize: 11.5 }}>SFTP · {sshContext.host}</strong>
          <span className={`termi-badge ${sshContext.tag === 'prod' ? 'is-error' : 'is-success'}`}>
            {sshContext.tag.toUpperCase()}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className="termi-pane-action-btn"
            title={t.dualSftp.openDualSftpBtn}
            onClick={() => setActiveView('connections')}
          >
            <Upload size={12} />
          </button>
          <button
            type="button"
            className="termi-pane-action-btn"
            title="Parent directory"
            onClick={handleGoUp}
          >
            <ArrowUp size={12} />
          </button>
          <button
            type="button"
            className="termi-pane-action-btn"
            title="Refresh directory"
            onClick={() => void refresh(remotePath)}
          >
            <RefreshCw size={12} />
          </button>
          <button
            type="button"
            className="termi-pane-action-btn"
            title="Close SFTP Drawer"
            onClick={onClose}
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <div className="termi-sftp-pathbar">
        <input
          type="text"
          className="termi-input"
          style={{ flex: 1, height: 24, fontSize: 11 }}
          value={remotePath}
          onChange={(e) => setRemotePath(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void refresh(remotePath);
          }}
        />
        <span className="termi-muted-xs" title="Path traversal and symlink escapes are blocked">
          <Upload size={11} /> Drop to upload
        </span>
      </div>

      {transferPct !== null && (
        <div className="termi-sftp-progress">
          <div className="termi-muted-xs">{transferLabel}</div>
          <div className="termi-progress-track">
            <div className="termi-progress-fill" style={{ width: `${transferPct}%` }} />
          </div>
        </div>
      )}

      {error && (
        <div className="termi-sftp-error" data-testid="sftp-error">
          {error}
        </div>
      )}

      <div className="termi-sftp-list">
        {loading ? (
          <div className="termi-muted-xs" style={{ padding: 10 }}>
            Listing remote files via OpenSSH BatchMode...
          </div>
        ) : entries.length === 0 ? (
          <div className="termi-muted-xs" style={{ padding: 10 }}>
            {error ? 'Connect via ssh-agent or valid key to browse files.' : 'Directory is empty.'}
          </div>
        ) : (
          entries.map((entry) => (
            <div key={entry.path} className="termi-sftp-row">
              <button
                type="button"
                className="termi-sftp-name-btn"
                onClick={() => {
                  if (entry.isDir) void refresh(entry.path);
                  else void handlePreview(entry);
                }}
              >
                {entry.isDir ? <Folder size={12} /> : <FileText size={12} />}
                <span className="termi-truncate">{entry.name}</span>
                {entry.isSymlink && <span className="termi-badge">symlink</span>}
              </button>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {!entry.isDir && (
                  <button
                    type="button"
                    className="termi-pane-action-btn"
                    title="Download to local working directory (no overwrite)"
                    onClick={() => void handleDownload(entry)}
                  >
                    <Download size={11} />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {preview && (
        <div className="termi-sftp-preview">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="termi-muted-xs termi-truncate">{preview.path}</span>
            <button
              type="button"
              className="termi-pane-action-btn"
              onClick={() => setPreview(null)}
            >
              <X size={11} />
            </button>
          </div>
          <pre className="termi-cmd-block-output" style={{ maxHeight: 150 }}>
            {preview.content}
          </pre>
          {preview.truncated && (
            <div className="termi-muted-xs">Truncated to 64 KB read-only preview.</div>
          )}
        </div>
      )}
    </div>
  );
};
