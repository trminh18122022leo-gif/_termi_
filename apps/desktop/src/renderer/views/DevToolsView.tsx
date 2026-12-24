import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  CornerDownLeft,
  Cpu,
  Download,
  FileCode2,
  Folder,
  FolderSync,
  GitBranch,
  KeyRound,
  Package,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { SshEnvTag } from '@termi/shared';
import type {
  ApprovalChallenge,
  GitRepositoryOverview,
  GpgOverview,
  ListeningPortEntry,
  LocalProcessEntry,
  PackageEntry,
  PackageManagerId,
  PackageManagerStatus,
  PathDiagnosticEntry,
  ProjectDnaReport,
  RuntimeInfo,
  SafeFilePreview,
  SshOverview,
  WorkspaceFileEntry,
} from '@termi/ecosystem';
import { useTermiStore } from '../store/useTermiStore.js';

export const DevToolsView: React.FC = () => {
  const activeSession = useTermiStore((s) => s.getActiveSession());
  const insertCommandIntoTerminal = useTermiStore((s) => s.insertCommandIntoTerminal);
  const workspacePresets = useTermiStore((s) => s.workspacePresets);
  const loadWorkspacePresets = useTermiStore((s) => s.loadWorkspacePresets);
  const saveCurrentWorkspacePreset = useTermiStore((s) => s.saveCurrentWorkspacePreset);
  const deleteWorkspacePreset = useTermiStore((s) => s.deleteWorkspacePreset);
  const launchWorkspacePreset = useTermiStore((s) => s.launchWorkspacePreset);
  const launchSshHost = useTermiStore((s) => s.launchSshHost);
  const setSftpDrawerSessionId = useTermiStore((s) => s.setSftpDrawerSessionId);
  const setActiveView = useTermiStore((s) => s.setActiveView);
  const cwd = activeSession?.cwd || '';

  const [subTab, setSubTab] = useState<'env' | 'store' | 'workspace' | 'git' | 'identity'>('env');

  // Environments & Project DNA
  const [runtimes, setRuntimes] = useState<RuntimeInfo[]>([]);
  const [projectDna, setProjectDna] = useState<ProjectDnaReport | null>(null);
  const [manifestCopied, setManifestCopied] = useState(false);

  // Tool Store
  const [managers, setManagers] = useState<PackageManagerStatus[]>([]);
  const [selectedMgr, setSelectedMgr] = useState<PackageManagerId>('winget');
  const [pkgQuery, setPkgQuery] = useState('');
  const [packages, setPackages] = useState<PackageEntry[]>([]);
  const [pkgLoading, setPkgLoading] = useState(false);
  const [pathDiag, setPathDiag] = useState<{ entries: PathDiagnosticEntry[]; missingCount: number; duplicateCount: number } | null>(null);
  const [pendingPkgApproval, setPendingPkgApproval] = useState<{
    challenge: ApprovalChallenge;
    managerId: PackageManagerId;
    operation: 'install' | 'upgrade' | 'uninstall';
    packageId: string;
  } | null>(null);
  const [pkgOpLog, setPkgOpLog] = useState<string | null>(null);

  // Workspace Explorer / Ports / Processes
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [relPath, setRelPath] = useState('');
  const [filePreview, setFilePreview] = useState<SafeFilePreview | null>(null);
  const [ports, setPorts] = useState<ListeningPortEntry[]>([]);
  const [processes, setProcesses] = useState<LocalProcessEntry[]>([]);

  // Git & Identity
  const [gitInfo, setGitInfo] = useState<GitRepositoryOverview | null>(null);
  const [sshInfo, setSshInfo] = useState<SshOverview | null>(null);
  const [gpgInfo, setGpgInfo] = useState<GpgOverview | null>(null);

  // Wave 3: Workspace Presets & SSH Host Manager
  const [presetName, setPresetName] = useState('');
  const [presetCmd, setPresetCmd] = useState('');
  const [sshFormOpen, setSshFormOpen] = useState(false);
  const [sshAlias, setSshAlias] = useState('');
  const [sshHostName, setSshHostName] = useState('');
  const [sshUser, setSshUser] = useState('');
  const [sshPort, setSshPort] = useState('22');
  const [sshTag, setSshTag] = useState<SshEnvTag>('dev');
  const [sshFolder, setSshFolder] = useState('');
  const [sshTmux, setSshTmux] = useState(false);
  const [sshSaveChallenge, setSshSaveChallenge] = useState<ApprovalChallenge | null>(null);
  const [sshHostFeedback, setSshHostFeedback] = useState<string | null>(null);

  const loadEnv = async (force = false) => {
    const res = await window.termi.ecosystem.devtools.getEnvironments(cwd, force);
    setRuntimes(res.runtimes);
    setProjectDna(res.projectDna);
  };

  const loadToolStore = async () => {
    const res = await window.termi.ecosystem.devtools.getManagers();
    setManagers(res.managers);
    setPathDiag(res.pathDiagnostics);
    const firstInstalled = res.managers.find((m) => m.installed);
    if (firstInstalled) setSelectedMgr(firstInstalled.id);
  };

  const loadWorkspace = async (nextRel = '') => {
    if (!cwd) return;
    const [dirRes, portRes, procRes] = await Promise.all([
      window.termi.ecosystem.devtools.listDir(cwd, nextRel),
      window.termi.ecosystem.devtools.listPorts(),
      window.termi.ecosystem.devtools.listProcesses(),
    ]);
    if (dirRes.ok) {
      setFiles(dirRes.entries);
      setRelPath(nextRel);
    }
    if (portRes.ok) setPorts(portRes.ports);
    if (procRes.ok) setProcesses(procRes.processes);
    void loadWorkspacePresets();
  };

  const loadGit = async () => {
    const res = await window.termi.ecosystem.identity.gitInspect(cwd);
    setGitInfo(res);
  };

  const loadIdentity = async () => {
    const [ssh, gpg] = await Promise.all([
      window.termi.ecosystem.identity.sshOverview(),
      window.termi.ecosystem.identity.gpgOverview(),
    ]);
    setSshInfo(ssh);
    setGpgInfo(gpg);
  };

  useEffect(() => {
    if (subTab === 'env') void loadEnv();
    else if (subTab === 'store') void loadToolStore();
    else if (subTab === 'workspace') void loadWorkspace('');
    else if (subTab === 'git') void loadGit();
    else if (subTab === 'identity') void loadIdentity();
  }, [subTab, cwd]);

  return (
    <div className="termi-module-view" data-testid="view-devtools">
      <div className="termi-module-header">
        <div>
          <h2 className="termi-module-title">Developer Tools & Identity</h2>
          <p className="termi-module-sub">
            Static Project DNA, local runtimes, package-manager adapters, safe workspace inspection, Git Center, and OpenSSH/GnuPG identity metadata.
          </p>
        </div>
        <div className="termi-segmented">
          <button type="button" className={`termi-seg-btn ${subTab === 'env' ? 'is-active' : ''}`} onClick={() => setSubTab('env')}>
            <Cpu size={13} /> Project DNA & Env
          </button>
          <button type="button" className={`termi-seg-btn ${subTab === 'store' ? 'is-active' : ''}`} onClick={() => setSubTab('store')}>
            <Package size={13} /> Tool Store
          </button>
          <button type="button" className={`termi-seg-btn ${subTab === 'workspace' ? 'is-active' : ''}`} onClick={() => setSubTab('workspace')}>
            <Folder size={13} /> Workspace
          </button>
          <button type="button" className={`termi-seg-btn ${subTab === 'git' ? 'is-active' : ''}`} onClick={() => setSubTab('git')}>
            <GitBranch size={13} /> Git Center
          </button>
          <button type="button" className={`termi-seg-btn ${subTab === 'identity' ? 'is-active' : ''}`} onClick={() => setSubTab('identity')}>
            <KeyRound size={13} /> SSH & GPG
          </button>
        </div>
      </div>

      {subTab === 'env' && (
        <div className="termi-detail-stack" data-testid="devtools-env-panel">
          {projectDna && (
            <div className="termi-info-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <strong style={{ fontSize: 14 }}>Project DNA: {projectDna.projectName}</strong>
                  <div className="termi-muted-sm">{projectDna.cwd}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={async () => {
                      const res = await window.termi.ecosystem.devtools.exportManifest(cwd);
                      await navigator.clipboard.writeText(res.json);
                      setManifestCopied(true);
                      setTimeout(() => setManifestCopied(false), 1800);
                    }}
                  >
                    <Download size={12} /> {manifestCopied ? 'Manifest Copied' : 'Export Manifest'}
                  </button>
                  <button type="button" className="termi-icon-btn" onClick={() => void loadEnv(true)}>
                    <RefreshCw size={13} />
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                {projectDna.detectedTypes.length > 0 ? (
                  projectDna.detectedTypes.map((t) => (
                    <span key={t} className="termi-badge is-success">{t}</span>
                  ))
                ) : (
                  <span className="termi-badge">No project manifest in current directory</span>
                )}
                {projectDna.lockfiles.map((l) => (
                  <span key={l} className="termi-badge">{l}</span>
                ))}
              </div>

              {projectDna.diagnostics.map((d, i) => (
                <div key={i} className="termi-muted-sm">
                  [{d.severity.toUpperCase()}] {d.message}
                </div>
              ))}

              {projectDna.recommendedSetupPlan.map((plan, i) => (
                <div key={i} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">{plan.step}</span>
                    <span className="termi-setting-desc">{plan.note}</span>
                  </div>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={() => insertCommandIntoTerminal(plan.command)}
                  >
                    <CornerDownLeft size={12} /> Insert `{plan.command}`
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="termi-setting-group">
            <h4 className="termi-setting-group-title">
              Discovered Local Runtimes ({runtimes.filter((r) => r.installed).length}/{runtimes.length})
            </h4>
            <div className="termi-runtime-grid">
              {runtimes.map((rt) => (
                <div key={rt.id} className="termi-metric-tile">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>{rt.name}</span>
                    <span className={`termi-badge ${rt.installed ? 'is-success' : ''}`}>
                      {rt.installed ? 'Installed' : 'Not found'}
                    </span>
                  </div>
                  <span
                    className="termi-muted-sm"
                    title={rt.version ?? undefined}
                    style={{
                      fontFamily: 'var(--termi-font-mono)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {rt.version ?? '—'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'store' && (
        <div className="termi-detail-stack" data-testid="devtools-store-panel">
          <div className="termi-runtime-grid">
            {managers.map((m) => (
              <div key={m.id} className="termi-metric-tile">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600 }}>{m.name}</span>
                  <span className={`termi-badge ${m.installed ? 'is-success' : ''}`}>
                    {m.installed ? 'Active' : m.supportedOnPlatform ? 'Not installed' : 'Other OS'}
                  </span>
                </div>
                <span className="termi-muted-sm">{m.version ?? m.note}</span>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <select
              className="termi-select"
              value={selectedMgr}
              onChange={(e) => setSelectedMgr(e.target.value as PackageManagerId)}
            >
              {managers
                .filter((m) => m.installed)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
            <input
              type="text"
              className="termi-input"
              style={{ flex: 1 }}
              placeholder="Search packages via native adapter..."
              value={pkgQuery}
              onChange={(e) => setPkgQuery(e.target.value)}
            />
            <button
              type="button"
              className="termi-btn-primary"
              disabled={pkgLoading || !pkgQuery.trim()}
              onClick={async () => {
                setPkgLoading(true);
                const res = await window.termi.ecosystem.devtools.searchPackages(selectedMgr, pkgQuery);
                setPackages(res.packages);
                setPkgLoading(false);
              }}
            >
              <Search size={12} /> Search
            </button>
            <button
              type="button"
              className="termi-btn-secondary"
              disabled={pkgLoading}
              onClick={async () => {
                setPkgLoading(true);
                const res = await window.termi.ecosystem.devtools.listInstalled(selectedMgr, 40);
                setPackages(res.packages);
                setPkgLoading(false);
              }}
            >
              List Installed
            </button>
          </div>

          {pendingPkgApproval && (
            <div className="termi-info-card" style={{ borderColor: 'var(--termi-accent)' }}>
              <strong>Approve Package Operation</strong>
              <code className="termi-code-block">
                {pendingPkgApproval.challenge.preview.executable}{' '}
                {pendingPkgApproval.challenge.preview.args.join(' ')}
              </code>
              <div className="termi-muted-sm">{pendingPkgApproval.challenge.preview.expectedChanges}</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="termi-btn-primary"
                  onClick={async () => {
                    const res = await window.termi.ecosystem.devtools.executePackageOp({
                      managerId: pendingPkgApproval.managerId,
                      operation: pendingPkgApproval.operation,
                      packageId: pendingPkgApproval.packageId,
                      cwd,
                      approvalToken: pendingPkgApproval.challenge.token,
                    });
                    setPendingPkgApproval(null);
                    setPkgOpLog(res.stdout || res.stderr || res.error || `Exit ${res.exitCode}`);
                  }}
                >
                  Approve & Execute
                </button>
                <button type="button" className="termi-btn-secondary" onClick={() => setPendingPkgApproval(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {pkgOpLog && <pre className="termi-code-block">{pkgOpLog.slice(0, 1200)}</pre>}

          {packages.length > 0 && (
            <div className="termi-card-list">
              {packages.map((p) => (
                <div key={`${p.source}:${p.id}`} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">{p.name}</span>
                    <span className="termi-mono-strong" style={{ fontSize: 11 }}>
                      {p.id} · v{p.version}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={async () => {
                      const op = p.installed ? 'upgrade' : 'install';
                      const prev = await window.termi.ecosystem.devtools.previewPackageOp({
                        managerId: p.source,
                        operation: op,
                        packageId: p.id,
                        cwd,
                      });
                      if (prev.ok) {
                        setPendingPkgApproval({
                          challenge: prev.challenge,
                          managerId: p.source,
                          operation: op,
                          packageId: p.id,
                        });
                      }
                    }}
                  >
                    {p.installed ? 'Preview Upgrade' : 'Preview Install'}
                  </button>
                </div>
              ))}
            </div>
          )}

          {pathDiag && (
            <div className="termi-info-card">
              <strong>PATH Diagnostics</strong>
              <span className="termi-muted-sm">
                {pathDiag.entries.length} entries · {pathDiag.missingCount} missing directories · {pathDiag.duplicateCount} duplicates
              </span>
            </div>
          )}
        </div>
      )}

      {subTab === 'workspace' && (
        <div className="termi-module-split" data-testid="devtools-workspace-panel">
          <div className="termi-module-list-col">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="termi-setting-group-title">Files ({relPath || '.'})</span>
              {relPath && (
                <button
                  type="button"
                  className="termi-btn-secondary"
                  style={{ height: 22, padding: '0 8px' }}
                  onClick={() => {
                    const parent = relPath.split(/[\\/]/).slice(0, -1).join('/');
                    void loadWorkspace(parent);
                  }}
                >
                  Up
                </button>
              )}
            </div>
            <div className="termi-card-list">
              {files.map((f) => (
                <button
                  key={f.relativePath}
                  type="button"
                  className="termi-list-card"
                  onClick={async () => {
                    if (f.isDirectory) {
                      void loadWorkspace(f.relativePath);
                    } else {
                      const prev = await window.termi.ecosystem.devtools.previewFile(cwd, f.relativePath);
                      setFilePreview(prev);
                    }
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {f.isDirectory ? <Folder size={13} /> : <FileCode2 size={13} />}
                    <span className="termi-mono-strong" style={{ fontSize: 12 }}>{f.name}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="termi-module-detail-col">
            <div className="termi-detail-stack">
              {filePreview && (
                <div className="termi-info-card">
                  <strong>Preview: {filePreview.relativePath}</strong>
                  {filePreview.ok && filePreview.kind === 'image' && filePreview.dataUri && (
                    <img src={filePreview.dataUri} alt={filePreview.relativePath} style={{ maxWidth: '100%', maxHeight: 260, borderRadius: 6 }} />
                  )}
                  {filePreview.ok && filePreview.content && (
                    <pre className="termi-code-block" style={{ maxHeight: 260, overflow: 'auto' }}>
                      {filePreview.content}
                    </pre>
                  )}
                  {!filePreview.ok && <div className="termi-muted-sm">{filePreview.error}</div>}
                </div>
              )}

              <div className="termi-info-card" data-testid="workspace-presets-panel">
                <strong>Project Workspace Presets ({workspacePresets.length})</strong>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    className="termi-input"
                    style={{ flex: 1, minWidth: 140 }}
                    placeholder="Preset name (e.g. API Stack)"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                  />
                  <input
                    type="text"
                    className="termi-input"
                    style={{ flex: 1, minWidth: 160, fontFamily: 'var(--termi-font-mono)' }}
                    placeholder="Optional startup cmd (approval gated)"
                    value={presetCmd}
                    onChange={(e) => setPresetCmd(e.target.value)}
                  />
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    disabled={!presetName.trim()}
                    onClick={async () => {
                      await saveCurrentWorkspacePreset(presetName, presetCmd || undefined);
                      setPresetName('');
                      setPresetCmd('');
                    }}
                  >
                    Save Layout
                  </button>
                </div>
                {workspacePresets.map((preset) => (
                  <div key={preset.id} className="termi-setting-row">
                    <div className="termi-setting-row-text">
                      <span className="termi-setting-label">{preset.name}</span>
                      <span className="termi-muted-sm">
                        {preset.tabs.length} tab(s) · {preset.projectDir}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        onClick={() => void launchWorkspacePreset(preset.id, false)}
                      >
                        <Play size={11} /> Launch
                      </button>
                      <button
                        type="button"
                        className="termi-icon-btn"
                        aria-label="Delete preset"
                        onClick={() => void deleteWorkspacePreset(preset.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="termi-info-card">
                <strong>Listening TCP Ports ({ports.length})</strong>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {ports.slice(0, 18).map((p, i) => (
                    <span key={i} className="termi-kbd">
                      :{p.port} (PID {p.pid})
                    </span>
                  ))}
                </div>
              </div>

              <div className="termi-info-card">
                <strong>Top Local Processes by Memory ({processes.length})</strong>
                {processes.slice(0, 8).map((proc) => (
                  <div key={proc.pid} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                    <span className="termi-mono-strong">{proc.name}</span>
                    <span className="termi-muted-sm">
                      PID {proc.pid} {proc.memoryMb !== undefined ? `· ${proc.memoryMb} MB` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'git' && (
        <div className="termi-detail-stack" data-testid="devtools-git-panel">
          {gitInfo && (
            <>
              <div className="termi-info-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>{gitInfo.isRepo ? `Repository: ${gitInfo.repoRoot}` : 'Not a Git Repository'}</strong>
                  {gitInfo.branch && <span className="termi-badge is-success">{gitInfo.branch}</span>}
                </div>
                <div className="termi-muted-sm">{gitInfo.verificationNote}</div>
                {gitInfo.isRepo && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 6 }}>
                    <div>
                      <div className="termi-setting-group-title">Repo-Local Identity & Signing</div>
                      <div className="termi-muted-sm">
                        user: {gitInfo.localConfig.userName ?? '(inherits global)'} &lt;{gitInfo.localConfig.userEmail ?? '—'}&gt;
                      </div>
                      <div className="termi-muted-sm">
                        gpgsign: {gitInfo.localConfig.gpgSign ?? 'unset'} · format: {gitInfo.localConfig.gpgFormat ?? 'openpgp'}
                      </div>
                    </div>
                    <div>
                      <div className="termi-setting-group-title">Global Config (Read-Only)</div>
                      <div className="termi-muted-sm">
                        user: {gitInfo.globalConfig.userName ?? 'unset'} &lt;{gitInfo.globalConfig.userEmail ?? '—'}&gt;
                      </div>
                      <div className="termi-muted-sm">
                        gpgsign: {gitInfo.globalConfig.gpgSign ?? 'unset'}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {gitInfo.recentCommits.length > 0 && (
                <div className="termi-setting-group">
                  <h4 className="termi-setting-group-title">Recent Commits & Local Signatures</h4>
                  {gitInfo.recentCommits.slice(0, 8).map((c) => (
                    <div key={c.hash} className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-setting-label">
                          <span className="termi-kbd" style={{ marginRight: 6 }}>{c.shortHash}</span>
                          {c.subject}
                        </span>
                        <span className="termi-setting-desc">
                          {c.author} · {c.date}
                        </span>
                      </div>
                      <span className={`termi-badge ${c.localSignatureStatus === 'valid' ? 'is-success' : ''}`}>
                        {c.localSignatureStatus}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {subTab === 'identity' && (
        <div className="termi-detail-stack" data-testid="devtools-identity-panel">
          {sshInfo && (
            <div className="termi-info-card" data-testid="ssh-host-manager">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Shield size={14} /> SSH Host Manager & OpenSSH ({sshInfo.environmentScope})
                </strong>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    style={{ height: 24, padding: '0 8px' }}
                    data-testid="btn-ssh-add-host"
                    onClick={() => {
                      setSshFormOpen((v) => !v);
                      setSshSaveChallenge(null);
                      setSshHostFeedback(null);
                    }}
                  >
                    <Plus size={11} /> Add Host
                  </button>
                  <span className={`termi-badge ${sshInfo.sshInstalled ? 'is-success' : ''}`}>
                    {sshInfo.sshVersion ?? 'Not found'}
                  </span>
                </div>
              </div>
              <div className="termi-muted-sm">
                ssh-agent: {sshInfo.agentAvailable ? `Active (${sshInfo.agentLoadedFingerprints.length} loaded)` : 'Unavailable'} · known_hosts: {sshInfo.knownHostsCount} · Private key contents are never read or exposed.
              </div>

              {sshFormOpen && (
                <div className="termi-info-card" style={{ gap: 6 }} data-testid="ssh-host-form">
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      className="termi-input"
                      placeholder="Alias (e.g. prod-api)"
                      value={sshAlias}
                      onChange={(e) => setSshAlias(e.target.value)}
                    />
                    <input
                      type="text"
                      className="termi-input"
                      placeholder="HostName / IP"
                      value={sshHostName}
                      onChange={(e) => setSshHostName(e.target.value)}
                    />
                    <input
                      type="text"
                      className="termi-input"
                      style={{ width: 110 }}
                      placeholder="User"
                      value={sshUser}
                      onChange={(e) => setSshUser(e.target.value)}
                    />
                    <input
                      type="text"
                      className="termi-input"
                      style={{ width: 70 }}
                      placeholder="Port"
                      value={sshPort}
                      onChange={(e) => setSshPort(e.target.value)}
                    />
                    <select
                      className="termi-select"
                      value={sshTag}
                      onChange={(e) => setSshTag(e.target.value as SshEnvTag)}
                    >
                      <option value="dev">DEV</option>
                      <option value="staging">STAGING</option>
                      <option value="prod">PROD (Crimson Rim)</option>
                      <option value="default">Default</option>
                    </select>
                    <input
                      type="text"
                      className="termi-input"
                      style={{ width: 120 }}
                      placeholder="Folder (optional)"
                      value={sshFolder}
                      onChange={(e) => setSshFolder(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                      <input
                        type="checkbox"
                        checked={sshTmux}
                        onChange={(e) => setSshTmux(e.target.checked)}
                      />
                      Auto-attach remote tmux session if installed
                    </label>
                    <button
                      type="button"
                      className="termi-btn-primary"
                      disabled={!sshAlias.trim() || !sshHostName.trim()}
                      onClick={async () => {
                        const res = await window.termi.ecosystem.identity.sshSavePreview({
                          host: sshAlias.trim(),
                          hostName: sshHostName.trim(),
                          user: sshUser.trim() || undefined,
                          port: sshPort.trim() || undefined,
                          tag: sshTag,
                          folder: sshFolder.trim() || undefined,
                          tmuxAttach: sshTmux,
                        });
                        if (res.ok) {
                          setSshSaveChallenge(res.challenge);
                          setSshHostFeedback(null);
                        } else {
                          setSshHostFeedback(res.error);
                        }
                      }}
                    >
                      Preview Save
                    </button>
                  </div>
                  {sshSaveChallenge && (
                    <div className="termi-info-card" style={{ borderColor: 'var(--termi-accent)' }}>
                      <span className="termi-muted-sm">{sshSaveChallenge.preview.expectedChanges}</span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="termi-btn-primary"
                          onClick={async () => {
                            const applied = await window.termi.ecosystem.identity.sshSaveApply({
                              host: sshAlias.trim(),
                              hostName: sshHostName.trim(),
                              user: sshUser.trim() || undefined,
                              port: sshPort.trim() || undefined,
                              tag: sshTag,
                              folder: sshFolder.trim() || undefined,
                              tmuxAttach: sshTmux,
                              approvalToken: sshSaveChallenge.token,
                            });
                            setSshSaveChallenge(null);
                            if (applied.ok) {
                              setSshFormOpen(false);
                              setSshAlias('');
                              setSshHostName('');
                              setSshHostFeedback('Host saved safely to ~/.ssh/config.');
                              void loadIdentity();
                            } else {
                              setSshHostFeedback(applied.error ?? 'Save failed.');
                            }
                          }}
                        >
                          Approve & Write Config
                        </button>
                        <button
                          type="button"
                          className="termi-btn-secondary"
                          onClick={() => setSshSaveChallenge(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                  {sshHostFeedback && <div className="termi-muted-sm">{sshHostFeedback}</div>}
                </div>
              )}

              {sshInfo.hostProfiles.length > 0 && (
                <div className="termi-setting-group">
                  <h4 className="termi-setting-group-title">
                    Configured Hosts ({sshInfo.hostProfiles.length})
                  </h4>
                  {sshInfo.hostProfiles
                    .filter((h) => h.host !== '*')
                    .map((h) => (
                      <div key={h.host} className="termi-setting-row">
                        <div className="termi-setting-row-text">
                          <span className="termi-setting-label">
                            {h.host}{' '}
                            <span
                              className={`termi-badge ${
                                h.tag === 'prod'
                                  ? 'is-error'
                                  : h.tag === 'staging'
                                    ? 'is-warning'
                                    : h.tag === 'dev'
                                      ? 'is-success'
                                      : ''
                              }`}
                            >
                              {h.tag.toUpperCase()}
                            </span>{' '}
                            {h.folder && <span className="termi-badge">{h.folder}</span>}
                          </span>
                          <span className="termi-muted-sm">
                            {h.user ? `${h.user}@` : ''}
                            {h.hostName ?? h.host}
                            {h.port ? `:${h.port}` : ''}
                            {h.tmuxAttach ? ' · tmux' : ''}
                          </span>
                          {h.securityWarnings.map((w, wi) => (
                            <span key={wi} style={{ fontSize: 11, color: 'var(--termi-warning)' }}>
                              {w}
                            </span>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="termi-btn-secondary"
                            onClick={() => void launchSshHost(h)}
                          >
                            <Terminal size={11} /> Connect
                          </button>
                          <button
                            type="button"
                            className="termi-btn-secondary"
                            title="Connect and open SFTP drawer"
                            onClick={async () => {
                              await launchSshHost(h);
                              const active = useTermiStore.getState().getActiveSession();
                              if (active) setSftpDrawerSessionId(active.sessionId);
                              setActiveView('terminal');
                            }}
                          >
                            <FolderSync size={11} /> SFTP
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              )}

              {sshInfo.publicKeys.map((k) => (
                <div key={k.publicKeyPath} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">
                      {k.name}.pub ({k.algorithm}{k.bits ? ` ${k.bits}b` : ''})
                    </span>
                    <span className="termi-mono-strong" style={{ fontSize: 11 }}>{k.fingerprint}</span>
                  </div>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={() => void navigator.clipboard.writeText(k.publicKeyLine)}
                  >
                    <Copy size={12} /> Copy Public Key
                  </button>
                </div>
              ))}
            </div>
          )}

          {gpgInfo && (
            <div className="termi-info-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={14} /> GnuPG
                </strong>
                <span className={`termi-badge ${gpgInfo.gpgInstalled ? 'is-success' : ''}`}>
                  {gpgInfo.gpgVersion ?? 'Not found'}
                </span>
              </div>
              <div className="termi-muted-sm">
                Pinentry: {gpgInfo.pinentryConfigured ?? 'Unknown'} · {gpgInfo.policyNote}
              </div>
              {gpgInfo.keys.map((k) => (
                <div key={k.fingerprint} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">{k.uids[0] ?? k.keyId}</span>
                    <span className="termi-mono-strong" style={{ fontSize: 11 }}>{k.fingerprint}</span>
                  </div>
                  <span className="termi-badge">{k.capabilities.join(', ') || 'pub'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default DevToolsView;
