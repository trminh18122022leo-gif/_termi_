import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code2,
  FolderOpen,
  Layers,
  Play,
  RefreshCw,
  Square,
  Terminal,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import {
  buildInfraShellCommand,
  type EphemeralPathScriptsConfig,
  type InfraDiscoverySnapshot,
  type InfraNodeItem,
  type InfraProviderId,
  type RawShellTarget,
  type SftpEntryItem,
} from '@termi/shared';
import { useI18n } from '../i18n/messages.js';
import { useTermiStore } from '../store/useTermiStore.js';

function toRawShellTarget(node: InfraNodeItem): RawShellTarget | null {
  if (node.provider === 'docker' && node.containerId) {
    return { kind: 'docker', containerId: node.containerId };
  }
  if (node.provider === 'podman' && node.containerId) {
    return { kind: 'podman', containerId: node.containerId };
  }
  if (node.provider === 'wsl') {
    return { kind: 'wsl', distro: node.name };
  }
  return null;
}

export const InfraHubPanel: React.FC = () => {
  const t = useI18n();
  const createTab = useTermiStore((s) => s.createTab);
  const setActiveView = useTermiStore((s) => s.setActiveView);

  const [snapshot, setSnapshot] = useState<InfraDiscoverySnapshot | null>(null);
  const [scanning, setScanning] = useState(false);
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState<'all' | InfraProviderId>('all');
  const [runningOnly, setRunningOnly] = useState(false);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBulkStop, setConfirmBulkStop] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Raw-shell file browser state
  const [filesNode, setFilesNode] = useState<InfraNodeItem | null>(null);
  const [filesPath, setFilesPath] = useState('/tmp');
  const [filesEntries, setFilesEntries] = useState<SftpEntryItem[]>([]);
  const [newFolderName, setNewFolderName] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [pendingSudoUpload, setPendingSudoUpload] = useState<{ localPath: string; remotePath: string } | null>(null);
  const [sudoPassword, setSudoPassword] = useState('');
  const [filesBusy, setFilesBusy] = useState(false);

  // Ephemeral session PATH scripts state
  const [pathConfig, setPathConfig] = useState<EphemeralPathScriptsConfig | null>(null);
  const [scriptName, setScriptName] = useState('');
  const [scriptContent, setScriptContent] = useState('');

  const runDiscover = useCallback(async () => {
    setScanning(true);
    try {
      const snap = await window.termi.infra.discover();
      setSnapshot(snap);
    } finally {
      setScanning(false);
    }
  }, []);

  const loadPathConfig = useCallback(async () => {
    const cfg = await window.termi.pathScripts.getConfig();
    setPathConfig(cfg);
  }, []);

  useEffect(() => {
    void runDiscover();
    void loadPathConfig();
  }, [runDiscover, loadPathConfig]);

  const platform = useTermiStore((s) => s.appInfo?.platform ?? 'win32');
  const availableProviderIds = useMemo<InfraProviderId[]>(
    () =>
      platform === 'win32'
        ? ['wsl', 'docker', 'podman', 'kubernetes', 'tailscale', 'hyperv']
        : ['docker', 'podman', 'kubernetes', 'tailscale'],
    [platform]
  );

  const unavailableProviders = useMemo(
    () =>
      (snapshot?.providers ?? []).filter(
        (p) =>
          (platform === 'win32' || (p.provider !== 'wsl' && p.provider !== 'hyperv')) &&
          (!p.available || p.status !== 'ready')
      ),
    [snapshot, platform]
  );

  const visibleProviders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (snapshot?.providers ?? [])
      .filter((p) => p.available && p.status === 'ready')
      .filter((p) => providerFilter === 'all' || p.provider === providerFilter)
      .map((p) => {
        const filteredNodes = p.nodes.filter((n) => {
          if (runningOnly && n.status !== 'running') return false;
          if (q) {
            const hay = `${n.name} ${n.groupName} ${n.subtitle ?? ''} ${n.image ?? ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        const grouped = new Map<string, InfraNodeItem[]>();
        for (const n of filteredNodes) {
          const arr = grouped.get(n.groupName) ?? [];
          arr.push(n);
          grouped.set(n.groupName, arr);
        }
        return { ...p, filteredNodes, grouped: [...grouped.entries()] };
      })
      .filter((p) => p.filteredNodes.length > 0);
  }, [snapshot, providerFilter, runningOnly, search]);

  const allNodesMap = useMemo(() => {
    const m = new Map<string, InfraNodeItem>();
    for (const p of snapshot?.providers ?? []) {
      for (const n of p.nodes) m.set(n.id, n);
    }
    return m;
  }, [snapshot]);

  const openShellForNode = async (node: InfraNodeItem) => {
    const built = buildInfraShellCommand(node);
    if (!built.ok) {
      setFeedback({ kind: 'error', text: built.error });
      return;
    }
    setActiveView('terminal');
    await createTab({ title: node.name, command: built.command });
  };

  const openVsCodeForNode = async (node: InfraNodeItem) => {
    const res = await window.termi.infra.openInVsCode(node, '/');
    if (res.ok) {
      setFeedback({ kind: 'ok', text: t.infraHub.vsCodeOpenedMsg.replace('{uri}', res.uri) });
    } else {
      setFeedback({
        kind: 'error',
        text: res.code === 'CODE_NOT_FOUND' ? t.infraHub.vsCodeMissingMsg : res.error,
      });
    }
  };

  const loadRawDir = useCallback(async (node: InfraNodeItem, dir: string) => {
    const target = toRawShellTarget(node);
    if (!target) return;
    setFilesBusy(true);
    try {
      const res = await window.termi.rawShellFiles.listDir(target, dir);
      if (res.ok) {
        setFilesPath(res.path);
        setFilesEntries(res.entries);
      } else {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      setFilesBusy(false);
    }
  }, []);

  const handleBulkAction = async (action: 'start' | 'stop') => {
    const nodes = [...selectedIds]
      .map((id) => allNodesMap.get(id))
      .filter((n): n is InfraNodeItem => Boolean(n && n.supportsStartStop && n.containerId));
    for (const provider of ['docker', 'podman'] as const) {
      const ids = nodes.filter((n) => n.provider === provider).map((n) => n.containerId!);
      if (ids.length === 0) continue;
      await window.termi.infra.bulkContainerAction({ provider, action, containerIds: ids });
    }
    setConfirmBulkStop(false);
    await runDiscover();
  };

  const handleBulkOpenShells = async () => {
    const nodes = [...selectedIds]
      .map((id) => allNodesMap.get(id))
      .filter((n): n is InfraNodeItem => Boolean(n));
    for (const n of nodes.slice(0, 8)) {
      await openShellForNode(n);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }} data-testid="infra-hub-panel">
      {/* Toolbar card */}
      <div className="termi-info-card" style={{ gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Layers size={16} />
            <div>
              <strong>{t.infraHub.title}</strong>
              <div className="termi-muted-sm">{t.infraHub.subtitle}</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            {unavailableProviders.length > 0 && (
              <button
                type="button"
                className="termi-btn-secondary"
                data-testid="infra-unavailable-toggle"
                onClick={() => setShowUnavailable((v) => !v)}
              >
                {showUnavailable ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                {t.infraHub.unavailableToggleLabel} ({unavailableProviders.length})
              </button>
            )}
            <button
              type="button"
              className="termi-btn-secondary"
              data-testid="infra-refresh-btn"
              disabled={scanning}
              onClick={() => void runDiscover()}
            >
              <RefreshCw size={12} /> {scanning ? t.infraHub.scanningLabel : t.infraHub.refreshBtn}
            </button>
          </div>
        </div>

        {/* Filters */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            className="termi-input"
            style={{ flex: 1, minWidth: 180 }}
            data-testid="infra-search-input"
            placeholder={t.infraHub.searchPlaceholder}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="termi-select"
            data-testid="infra-provider-filter"
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value as 'all' | InfraProviderId)}
          >
            <option value="all">{t.infraHub.allProvidersOption}</option>
            {availableProviderIds.map((pid) => (
              <option key={pid} value={pid}>
                {t.infraHub.providerNames[pid]}
              </option>
            ))}
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
            <input
              type="checkbox"
              data-testid="infra-running-only-checkbox"
              checked={runningOnly}
              onChange={(e) => setRunningOnly(e.target.checked)}
            />
            {t.infraHub.runningOnlyLabel}
          </label>
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="infra-bulk-toggle"
            onClick={() => {
              setBulkMode((v) => !v);
              setSelectedIds(new Set());
              setConfirmBulkStop(false);
            }}
          >
            <CheckSquare size={12} /> {bulkMode ? t.infraHub.bulkExitBtn : t.infraHub.bulkToggleBtn}
          </button>
        </div>

        {/* Bulk action bar */}
        {bulkMode && selectedIds.size > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }} data-testid="infra-bulk-bar">
            <span className="termi-badge is-success">{selectedIds.size}</span>
            <button type="button" className="termi-btn-primary" onClick={() => void handleBulkOpenShells()}>
              <Terminal size={12} /> {t.infraHub.bulkOpenShellsBtn}
            </button>
            <button type="button" className="termi-btn-secondary" onClick={() => void handleBulkAction('start')}>
              <Play size={12} /> {t.infraHub.bulkStartBtn}
            </button>
            {confirmBulkStop ? (
              <button
                type="button"
                className="termi-btn-primary"
                onClick={() => void handleBulkAction('stop')}
              >
                {t.infraHub.bulkConfirmStopBtn}
              </button>
            ) : (
              <button
                type="button"
                className="termi-btn-secondary"
                onClick={() => setConfirmBulkStop(true)}
              >
                {t.infraHub.bulkStopBtn}
              </button>
            )}
          </div>
        )}

        {/* Collapsible unavailable providers list (NO red toast errors!) */}
        {showUnavailable && unavailableProviders.length > 0 && (
          <div
            data-testid="infra-unavailable-list"
            style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}
          >
            {unavailableProviders.map((p) => (
              <span key={p.provider} className="termi-badge" title={p.error ?? ''}>
                {t.infraHub.providerNames[p.provider]}: {t.infraHub.providerStates[p.status]}
              </span>
            ))}
          </div>
        )}

        {feedback && (
          <div
            data-testid="infra-feedback"
            style={{
              fontSize: 12,
              padding: '6px 10px',
              borderRadius: 6,
              border: `1px solid ${feedback.kind === 'error' ? '#f28b9a' : '#92d5ac'}`,
            }}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Hierarchical Discovery Tree */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="infra-tree">
        {visibleProviders.length === 0 ? (
          <div className="termi-info-card">
            <span className="termi-muted-sm">{t.infraHub.noNodesFound}</span>
          </div>
        ) : (
          visibleProviders.map((prov) => (
            <div key={prov.provider} className="termi-info-card" style={{ gap: 8 }} data-testid={`infra-provider-${prov.provider}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>{t.infraHub.providerNames[prov.provider]}</strong>
                <span className="termi-badge">{prov.filteredNodes.length}</span>
              </div>
              {prov.grouped.map(([groupName, items]) => (
                <div key={groupName} style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingLeft: 10 }}>
                  <div className="termi-muted-sm" style={{ fontWeight: 600 }}>{groupName}</div>
                  {items.map((node) => {
                    const checked = selectedIds.has(node.id);
                    return (
                      <div
                        key={node.id}
                        data-testid={`infra-node-${node.name}`}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 8px',
                          border: '1px solid var(--termi-border)',
                          borderRadius: 6,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {bulkMode && (
                            <button
                              type="button"
                              className="termi-icon-btn"
                              onClick={() => {
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(node.id)) next.delete(node.id);
                                  else next.add(node.id);
                                  return next;
                                });
                              }}
                            >
                              {checked ? <CheckSquare size={13} /> : <Square size={13} />}
                            </button>
                          )}
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <strong>{node.name}</strong>
                              <span
                                className={`termi-badge ${node.status === 'running' ? 'is-success' : ''}`}
                              >
                                {node.status}
                              </span>
                            </div>
                            {node.subtitle && <div className="termi-muted-sm">{node.subtitle}</div>}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="termi-btn-primary"
                            onClick={() => void openShellForNode(node)}
                          >
                            <Terminal size={11} /> {t.infraHub.openShellBtn}
                          </button>
                          {node.supportsRawFiles && (
                            <button
                              type="button"
                              className="termi-btn-secondary"
                              onClick={() => {
                                setFilesNode(node);
                                setPendingSudoUpload(null);
                                void loadRawDir(node, '/tmp');
                              }}
                            >
                              <FolderOpen size={11} /> {t.infraHub.rawFilesBtn}
                            </button>
                          )}
                          {node.supportsVsCode && (
                            <button
                              type="button"
                              className="termi-btn-secondary"
                              onClick={() => void openVsCodeForNode(node)}
                            >
                              <Code2 size={11} /> {t.infraHub.openVsCodeBtn}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ))
        )}
      </div>

      {/* Raw-Shell File Browser Drawer */}
      {filesNode && (
        <div className="termi-info-card" style={{ gap: 8 }} data-testid="infra-raw-files-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>{t.infraHub.rawFilesTitle} — {filesNode.name}</strong>
            <button
              type="button"
              className="termi-btn-secondary"
              onClick={() => {
                setFilesNode(null);
                setPendingSudoUpload(null);
                setSudoPassword('');
              }}
            >
              {t.infraHub.rawFilesCloseBtn}
            </button>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="termi-input"
              style={{ flex: 1, minWidth: 200 }}
              placeholder={t.infraHub.rawFilesPathPlaceholder}
              value={filesPath}
              onChange={(e) => setFilesPath(e.target.value)}
            />
            <button
              type="button"
              className="termi-btn-secondary"
              disabled={filesBusy}
              onClick={() => void loadRawDir(filesNode, filesPath)}
            >
              {t.infraHub.rawFilesGoBtn}
            </button>
            <input
              type="text"
              className="termi-input"
              style={{ width: 160 }}
              placeholder={t.infraHub.rawFilesMkdirPlaceholder}
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
            />
            <button
              type="button"
              className="termi-btn-secondary"
              disabled={filesBusy || !newFolderName.trim()}
              onClick={async () => {
                const target = toRawShellTarget(filesNode);
                if (!target) return;
                const res = await window.termi.rawShellFiles.mkdir(target, filesPath, newFolderName.trim());
                if (res.ok) {
                  setNewFolderName('');
                  await loadRawDir(filesNode, filesPath);
                } else {
                  setFeedback({ kind: 'error', text: res.error });
                }
              }}
            >
              {t.infraHub.rawFilesMkdirBtn}
            </button>
            <button
              type="button"
              className="termi-btn-primary"
              disabled={filesBusy}
              onClick={async () => {
                const target = toRawShellTarget(filesNode);
                if (!target) return;
                const picked = await window.termi.rawShellFiles.pickUploadFile();
                if (picked.canceled || !picked.filePath) return;
                const baseName = picked.filePath.replace(/\\/g, '/').split('/').pop() || 'upload.bin';
                const destPath = `${filesPath === '/' ? '' : filesPath.replace(/\/+$/, '')}/${baseName}`;
                const res = await window.termi.rawShellFiles.upload({
                  target,
                  localPath: picked.filePath,
                  remotePath: destPath,
                });
                if (res.ok) {
                  await loadRawDir(filesNode, filesPath);
                } else if (res.needsSudo) {
                  setPendingSudoUpload({ localPath: picked.filePath, remotePath: destPath });
                } else {
                  setFeedback({ kind: 'error', text: res.error });
                }
              }}
            >
              <Upload size={11} /> {t.infraHub.rawFilesUploadBtn}
            </button>
          </div>

          {pendingSudoUpload && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', padding: 8, border: '1px solid #e5c07b', borderRadius: 6 }}>
              <span style={{ fontSize: 12 }}>{t.infraHub.rawFilesSudoPromptTitle}</span>
              <input
                type="password"
                className="termi-input"
                placeholder={t.infraHub.rawFilesSudoPasswordPlaceholder}
                value={sudoPassword}
                onChange={(e) => setSudoPassword(e.target.value)}
              />
              <button
                type="button"
                className="termi-btn-primary"
                disabled={!sudoPassword}
                onClick={async () => {
                  const target = toRawShellTarget(filesNode);
                  if (!target) return;
                  const pw = sudoPassword;
                  setSudoPassword('');
                  const res = await window.termi.rawShellFiles.upload({
                    target,
                    localPath: pendingSudoUpload.localPath,
                    remotePath: pendingSudoUpload.remotePath,
                    sudoPassword: pw,
                  });
                  setPendingSudoUpload(null);
                  if (res.ok) await loadRawDir(filesNode, filesPath);
                  else setFeedback({ kind: 'error', text: res.error });
                }}
              >
                {t.infraHub.rawFilesSudoRetryBtn}
              </button>
            </div>
          )}

          {filesEntries.length === 0 ? (
            <span className="termi-muted-sm">{t.infraHub.rawFilesEmptyDir}</span>
          ) : (
            filesEntries.map((ent) => (
              <div
                key={ent.path}
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12, padding: '4px 6px', borderBottom: '1px solid var(--termi-border)' }}
              >
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span style={{ fontFamily: 'monospace', fontSize: 11 }}>{ent.permissions}</span>
                  {ent.isDir ? (
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      style={{ height: 22, padding: '0 6px' }}
                      onClick={() => void loadRawDir(filesNode, ent.path)}
                    >
                      {ent.name}/
                    </button>
                  ) : (
                    <span>
                      {ent.name}
                      {ent.symlinkTarget ? ` -> ${ent.symlinkTarget}` : ''}
                    </span>
                  )}
                  <span className="termi-muted-sm">{ent.size} B</span>
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  {!ent.isDir && (
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      style={{ height: 22, padding: '0 6px' }}
                      onClick={async () => {
                        const target = toRawShellTarget(filesNode);
                        if (!target) return;
                        const dest = await window.termi.rawShellFiles.pickDownloadDest(ent.name);
                        if (dest.canceled || !dest.filePath) return;
                        const res = await window.termi.rawShellFiles.download({
                          target,
                          remotePath: ent.path,
                          localPath: dest.filePath,
                        });
                        if (!res.ok) setFeedback({ kind: 'error', text: res.error });
                      }}
                    >
                      {t.infraHub.rawFilesDownloadBtn}
                    </button>
                  )}
                  {confirmDeletePath === ent.path ? (
                    <button
                      type="button"
                      className="termi-btn-primary"
                      style={{ height: 22, padding: '0 6px' }}
                      onClick={async () => {
                        const target = toRawShellTarget(filesNode);
                        if (!target) return;
                        const res = await window.termi.rawShellFiles.deleteEntry(target, ent.path, ent.isDir);
                        setConfirmDeletePath(null);
                        if (res.ok) await loadRawDir(filesNode, filesPath);
                        else setFeedback({ kind: 'error', text: res.error });
                      }}
                    >
                      {t.infraHub.rawFilesConfirmDeleteBtn}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="termi-icon-btn"
                      title={t.infraHub.rawFilesDeleteBtn}
                      onClick={() => setConfirmDeletePath(ent.path)}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Ephemeral Session PATH Scripts Card (default OFF) */}
      <div className="termi-info-card" style={{ gap: 8 }} data-testid="infra-path-scripts-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Wrench size={14} /> {t.infraHub.pathScriptsTitle}
          </strong>
          {pathConfig && (
            <select
              className="termi-select"
              value={pathConfig.position}
              onChange={async (e) => {
                const next = await window.termi.pathScripts.updateConfig({
                  position: e.target.value as 'prepend' | 'append',
                });
                setPathConfig(next);
              }}
            >
              <option value="prepend">{t.infraHub.pathScriptsPositionPrepend}</option>
              <option value="append">{t.infraHub.pathScriptsPositionAppend}</option>
            </select>
          )}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
          <input
            type="checkbox"
            data-testid="infra-path-scripts-toggle"
            checked={Boolean(pathConfig?.enabled)}
            onChange={async (e) => {
              const enabled = e.target.checked;
              setPathConfig((prev) => (prev ? { ...prev, enabled } : prev));
              const next = await window.termi.pathScripts.updateConfig({ enabled });
              setPathConfig(next);
            }}
          />
          {t.infraHub.pathScriptsEnableLabel}
        </label>
        <div className="termi-muted-sm">{t.infraHub.pathScriptsHint}</div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <input
            type="text"
            className="termi-input"
            style={{ width: 200 }}
            data-testid="infra-path-script-name-input"
            placeholder={t.infraHub.pathScriptsNamePlaceholder}
            value={scriptName}
            onChange={(e) => setScriptName(e.target.value)}
          />
          <input
            type="text"
            className="termi-input"
            style={{ flex: 1, minWidth: 220 }}
            data-testid="infra-path-script-content-input"
            placeholder={t.infraHub.pathScriptsContentPlaceholder}
            value={scriptContent}
            onChange={(e) => setScriptContent(e.target.value)}
          />
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="infra-path-script-add-btn"
            disabled={!scriptName.trim() || !scriptContent.trim()}
            onClick={async () => {
              const res = await window.termi.pathScripts.upsertScript({
                name: scriptName.trim(),
                content: scriptContent,
                enabled: true,
              });
              if (res.ok) {
                setPathConfig(res.config);
                setScriptName('');
                setScriptContent('');
              } else {
                setFeedback({ kind: 'error', text: res.error });
              }
            }}
          >
            {t.infraHub.pathScriptsSaveBtn}
          </button>
        </div>

        {pathConfig && pathConfig.scripts.length === 0 ? (
          <span className="termi-muted-sm">{t.infraHub.pathScriptsEmpty}</span>
        ) : (
          pathConfig?.scripts.map((s) => (
            <div
              key={s.id}
              data-testid={`infra-path-script-row-${s.name}`}
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}
            >
              <code>{s.name}</code>
              <button
                type="button"
                className="termi-btn-secondary"
                data-testid={`infra-path-script-del-${s.name}`}
                onClick={async () => {
                  const next = await window.termi.pathScripts.deleteScript(s.id);
                  setPathConfig(next);
                }}
              >
                {t.infraHub.pathScriptsDeleteBtn}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
