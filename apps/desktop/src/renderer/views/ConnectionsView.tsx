import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  CheckSquare,
  FileText,
  FolderPlus,
  FolderTree,
  GitBranch,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  Network,
  Play,
  Plus,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  formatForwardSpecLabel,
  isExposedBindAddress,
  resolveEffectiveHostConfig,
  type ConnectionGroup,
  type ConnectionHost,
  type Fido2Algorithm,
  type HostImportPreview,
  type ImportFormatKind,
  type KeychainAuthType,
  type KeychainIdentity,
  type PortForwardMode,
  type SecretStorageMode,
  type SessionLogBookmark,
  type SessionLogMetadata,
  type SshCertificateInfo,
  type SshEnvTag,
  type SshProxyType,
  type WindowsFido2Capability,
  type ZeroSecretProviderId,
  type ZeroSecretProviderStatus,
  type ZeroSecretResolveSummary,
} from '@termi/shared';
import type {
  ConnectionVaultState,
  PortForwardStateSnapshot,
  SessionLogSearchMatch,
  SessionLogStateSnapshot,
} from '@termi/ecosystem';
import { useI18n } from '../i18n/messages.js';
import { useTermiStore } from '../store/useTermiStore.js';
const DualPaneSftpPanel = lazy(() =>
  import('../components/DualPaneSftpPanel.js').then((m) => ({ default: m.DualPaneSftpPanel }))
);
const GitSyncPanel = lazy(() =>
  import('../components/GitSyncPanel.js').then((m) => ({ default: m.GitSyncPanel }))
);
const InfraHubPanel = lazy(() =>
  import('../components/InfraHubPanel.js').then((m) => ({ default: m.InfraHubPanel }))
);

type SubTab = 'hosts' | 'identities' | 'tunnels' | 'sftp' | 'logs' | 'sync' | 'infra';

function buildGroupTreeOrder(groups: ConnectionGroup[]): Array<{ group: ConnectionGroup; depth: number }> {
  const byParent = new Map<string | null, ConnectionGroup[]>();
  for (const g of groups) {
    const key = g.parentId && groups.some((p) => p.id === g.parentId) ? g.parentId : null;
    const arr = byParent.get(key) ?? [];
    arr.push(g);
    byParent.set(key, arr);
  }
  const out: Array<{ group: ConnectionGroup; depth: number }> = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    const children = (byParent.get(parentId) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    for (const c of children) {
      if (visited.has(c.id)) continue;
      visited.add(c.id);
      out.push({ group: c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

function collectDescendantGroupIds(rootId: string, groups: ConnectionGroup[]): Set<string> {
  const set = new Set<string>([rootId]);
  let added = true;
  while (added) {
    added = false;
    for (const g of groups) {
      if (g.parentId && set.has(g.parentId) && !set.has(g.id)) {
        set.add(g.id);
        added = true;
      }
    }
  }
  return set;
}

export const ConnectionsView: React.FC = () => {
  const t = useI18n();
  const launchConnectionHost = useTermiStore((s) => s.launchConnectionHost);
  const getActiveSession = useTermiStore((s) => s.getActiveSession);

  const [subTab, setSubTab] = useState<SubTab>('hosts');
  const [vault, setVault] = useState<ConnectionVaultState | null>(null);
  const [logState, setLogState] = useState<SessionLogStateSnapshot | null>(null);
  const [fido2Cap, setFido2Cap] = useState<WindowsFido2Capability | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Filters & selection
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTag, setFilterTag] = useState<string>('all');
  const [filterAuth, setFilterAuth] = useState<string>('all');
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedHostIds, setSelectedHostIds] = useState<Set<string>>(new Set());
  const [bulkTargetGroup, setBulkTargetGroup] = useState<string>('');
  const [bulkTargetIdentity, setBulkTargetIdentity] = useState<string>('');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  // Group form
  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [grpName, setGrpName] = useState('');
  const [grpParentId, setGrpParentId] = useState<string>('');
  const [grpTag, setGrpTag] = useState<SshEnvTag | ''>('');
  const [grpIdentityId, setGrpIdentityId] = useState<string>('');
  const [grpProxyJump, setGrpProxyJump] = useState('');
  const [grpSnippet, setGrpSnippet] = useState('');

  // Host form
  const [hostFormOpen, setHostFormOpen] = useState(false);
  const [editingHostId, setEditingHostId] = useState<string | null>(null);
  const [hAlias, setHAlias] = useState('');
  const [hHostName, setHHostName] = useState('');
  const [hPort, setHPort] = useState('22');
  const [hGroupId, setHGroupId] = useState('');
  const [hIdentityId, setHIdentityId] = useState('');
  const [hUser, setHUser] = useState('');
  const [hKeyPath, setHKeyPath] = useState('');
  const [hCertPath, setHCertPath] = useState('');
  const [hProxyJump, setHProxyJump] = useState('');
  const [hJumpHostIds, setHJumpHostIds] = useState<string[]>([]);
  const [hJumpPickId, setHJumpPickId] = useState('');
  const [hForwardAgent, setHForwardAgent] = useState(false);
  const [hProxyType, setHProxyType] = useState<SshProxyType>('none');
  const [hProxyHost, setHProxyHost] = useState('');
  const [hProxyPort, setHProxyPort] = useState('1080');
  const [hProxyUser, setHProxyUser] = useState('');
  const [hProxyPass, setHProxyPass] = useState('');
  const [hTag, setHTag] = useState<SshEnvTag | ''>('');
  const [hLogging, setHLogging] = useState(false);

  // Port Forwarding state
  const [pfState, setPfState] = useState<PortForwardStateSnapshot | null>(null);
  const [pfName, setPfName] = useState('');
  const [pfHostId, setPfHostId] = useState('');
  const [pfMode, setPfMode] = useState<PortForwardMode>('local');
  const [pfBind, setPfBind] = useState('127.0.0.1');
  const [pfLocalPort, setPfLocalPort] = useState('8080');
  const [pfRemoteHost, setPfRemoteHost] = useState('127.0.0.1');
  const [pfRemotePort, setPfRemotePort] = useState('8080');
  const [pfAutoReconnect, setPfAutoReconnect] = useState(true);

  // Import panel
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<ImportFormatKind>('ssh-config');
  const [importContent, setImportContent] = useState('');
  const [importFilePath, setImportFilePath] = useState<string | undefined>(undefined);
  const [importOverwrite, setImportOverwrite] = useState(false);
  const [importPreview, setImportPreview] = useState<HostImportPreview | null>(null);

  // Identity form
  const [idFormOpen, setIdFormOpen] = useState(false);
  const [editingIdId, setEditingIdId] = useState<string | null>(null);
  const [idName, setIdName] = useState('');
  const [idUsername, setIdUsername] = useState('');
  const [idAuthType, setIdAuthType] = useState<KeychainAuthType>('private-key');
  const [idKeyPath, setIdKeyPath] = useState('');
  const [idCertPath, setIdCertPath] = useState('');
  const [idPassword, setIdPassword] = useState('');
  const [idPassphrase, setIdPassphrase] = useState('');
  const [idFido2Algo, setIdFido2Algo] = useState<Fido2Algorithm>('ed25519-sk');
  const [idResident, setIdResident] = useState(false);
  const [idVerify, setIdVerify] = useState(true);
  const [idStorageMode, setIdStorageMode] = useState<SecretStorageMode>('safe-storage');
  const [idSecretProvider, setIdSecretProvider] = useState<ZeroSecretProviderId>('onepassword');
  const [idSecretRef, setIdSecretRef] = useState('');
  const [idKeepassDb, setIdKeepassDb] = useState('');

  // Zero-Secret provider status & reference tester
  const [zsProviders, setZsProviders] = useState<ZeroSecretProviderStatus[]>([]);
  const [zsTestRef, setZsTestRef] = useState('');
  const [zsTestDb, setZsTestDb] = useState('');
  const [zsTestResult, setZsTestResult] = useState<ZeroSecretResolveSummary | null>(null);

  // Certificate inspector
  const [certInspectPath, setCertInspectPath] = useState('');
  const [certInfo, setCertInfo] = useState<SshCertificateInfo | null>(null);

  // Session logs state
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);
  const [activeLogLines, setActiveLogLines] = useState<Array<{ lineNumber: number; text: string }>>([]);
  const [activeLogMeta, setActiveLogMeta] = useState<SessionLogMetadata | null>(null);
  const [activeLogBookmarks, setActiveLogBookmarks] = useState<SessionLogBookmark[]>([]);
  const [logSearchQuery, setLogSearchQuery] = useState('');
  const [logSearchMatches, setLogSearchMatches] = useState<SessionLogSearchMatch[]>([]);
  const [bookmarkLine, setBookmarkLine] = useState<number>(1);
  const [bookmarkLabel, setBookmarkLabel] = useState('');
  const [retentionDaysInput, setRetentionDaysInput] = useState('30');
  const [maxSizeMbInput, setMaxSizeMbInput] = useState('100');
  const [confirmPurge, setConfirmPurge] = useState(false);

  const loadAll = useCallback(async () => {
    const [v, l, pf] = await Promise.all([
      window.termi.connections.getState(),
      window.termi.sessionLogs.getState(),
      window.termi.portForwards.getState(),
    ]);
    setVault(v);
    setLogState(l);
    setPfState(pf);
    setRetentionDaysInput(String(l.config.retentionDays));
    setMaxSizeMbInput(String(l.config.maxTotalMb));
  }, []);

  useEffect(() => {
    void loadAll();
    void window.termi.connections.probeFido2().then(setFido2Cap).catch(() => {});
    void window.termi.zeroSecret.probeProviders().then(setZsProviders).catch(() => {});
    const unsubPf = window.termi.portForwards.onStateChanged((snap) => setPfState(snap));
    return () => unsubPf();
  }, [loadAll]);

  const orderedGroups = useMemo(
    () => (vault ? buildGroupTreeOrder(vault.groups) : []),
    [vault]
  );

  const effectiveHosts = useMemo(() => {
    if (!vault) return [];
    return vault.hosts.map((host) => ({
      host,
      effective: resolveEffectiveHostConfig(host, vault.groups, vault.identities),
    }));
  }, [vault]);

  const filteredHosts = useMemo(() => {
    if (!vault) return [];
    const allowedGroups = selectedGroupId
      ? collectDescendantGroupIds(selectedGroupId, vault.groups)
      : null;
    const q = searchQuery.trim().toLowerCase();
    return effectiveHosts.filter(({ host, effective }) => {
      if (allowedGroups && (!host.groupId || !allowedGroups.has(host.groupId))) return false;
      if (filterTag !== 'all' && effective.tag !== filterTag) return false;
      if (filterAuth !== 'all' && effective.authType !== filterAuth) return false;
      if (q) {
        const hay = `${host.name} ${host.hostName} ${effective.user ?? ''} ${effective.inheritedGroupNames.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [vault, effectiveHosts, selectedGroupId, filterTag, filterAuth, searchQuery]);

  const openLogFile = useCallback(async (logId: string) => {
    setSelectedLogId(logId);
    const res = await window.termi.sessionLogs.read({ logId, offsetLine: 0, limitLines: 1000 });
    if (res.ok) {
      setActiveLogMeta(res.data.metadata);
      setActiveLogLines(res.data.lines);
      setActiveLogBookmarks(res.data.bookmarks);
      if (res.data.lines.length > 0) {
        setBookmarkLine(res.data.lines[res.data.lines.length - 1].lineNumber);
      }
    } else {
      setFeedback({ kind: 'error', text: res.error });
    }
  }, []);

  const resetHostForm = () => {
    setEditingHostId(null);
    setHAlias('');
    setHHostName('');
    setHPort('22');
    setHGroupId(selectedGroupId ?? '');
    setHIdentityId('');
    setHUser('');
    setHKeyPath('');
    setHCertPath('');
    setHProxyJump('');
    setHJumpHostIds([]);
    setHJumpPickId('');
    setHForwardAgent(false);
    setHProxyType('none');
    setHProxyHost('');
    setHProxyPort('1080');
    setHProxyUser('');
    setHProxyPass('');
    setHTag('');
    setHLogging(false);
  };

  const editHost = (h: ConnectionHost) => {
    setEditingHostId(h.id);
    setHAlias(h.name);
    setHHostName(h.hostName);
    setHPort(String(h.port));
    setHGroupId(h.groupId ?? '');
    setHIdentityId(h.identityId ?? '');
    setHUser(h.user ?? '');
    setHKeyPath(h.privateKeyPath ?? '');
    setHCertPath(h.certificatePath ?? '');
    setHProxyJump(h.proxyJump ?? '');
    setHJumpHostIds(h.jumpHostIds ? [...h.jumpHostIds] : []);
    setHJumpPickId('');
    setHForwardAgent(Boolean(h.forwardAgent));
    setHProxyType(h.proxy?.type ?? 'none');
    setHProxyHost(h.proxy?.host ?? '');
    setHProxyPort(String(h.proxy?.port ?? 1080));
    setHProxyUser(h.proxy?.username ?? '');
    setHProxyPass('');
    setHTag(h.tag ?? '');
    setHLogging(Boolean(h.sessionLoggingEnabled));
    setHostFormOpen(true);
  };

  const resetIdentityForm = () => {
    setEditingIdId(null);
    setIdName('');
    setIdUsername('');
    setIdAuthType('private-key');
    setIdKeyPath('');
    setIdCertPath('');
    setIdPassword('');
    setIdPassphrase('');
    setIdFido2Algo('ed25519-sk');
    setIdResident(false);
    setIdVerify(true);
    setIdStorageMode(vault?.zeroSecretGlobalMode ? 'zero-secret' : 'safe-storage');
    setIdSecretProvider('onepassword');
    setIdSecretRef('');
    setIdKeepassDb('');
  };

  const editIdentity = (idn: KeychainIdentity) => {
    setEditingIdId(idn.id);
    setIdName(idn.name);
    setIdUsername(idn.username ?? '');
    setIdAuthType(idn.authType);
    setIdKeyPath(idn.privateKeyPath ?? '');
    setIdCertPath(idn.certificatePath ?? '');
    setIdPassword('');
    setIdPassphrase('');
    setIdFido2Algo(idn.fido2Algorithm ?? 'ed25519-sk');
    setIdResident(Boolean(idn.fido2Resident));
    setIdVerify(Boolean(idn.fido2VerifyRequired ?? true));
    setIdStorageMode(idn.secretStorageMode ?? 'safe-storage');
    setIdSecretProvider(idn.secretProvider ?? 'onepassword');
    setIdSecretRef(idn.secretReference ?? '');
    setIdKeepassDb(idn.keepassDbPath ?? '');
    setIdFormOpen(true);
  };

  const activeSession = getActiveSession();
  const isRecordingActive = Boolean(
    activeSession && logState?.activeSessionIds.includes(activeSession.sessionId)
  );

  return (
    <div
      className="termi-module-page"
      data-testid="connections-view"
      style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 16, height: '100%', overflow: 'auto' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, fontSize: 18 }}>
            <Server size={18} />
            {t.connections.title}
          </h2>
          <div className="termi-muted-sm">{t.connections.subtitle}</div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            data-testid="connections-tab-hosts"
            className={subTab === 'hosts' ? 'termi-btn-primary' : 'termi-btn-secondary'}
            onClick={() => setSubTab('hosts')}
          >
            <FolderTree size={13} /> {t.connections.tabHosts}
          </button>
          <button
            type="button"
            data-testid="connections-tab-identities"
            className={subTab === 'identities' ? 'termi-btn-primary' : 'termi-btn-secondary'}
            onClick={() => setSubTab('identities')}
          >
            <KeyRound size={13} /> {t.connections.tabIdentities}
          </button>
          <button
            type="button"
            data-testid="connections-tab-tunnels"
            className={subTab === 'tunnels' ? 'termi-btn-primary' : 'termi-btn-secondary'}
            onClick={() => {
              setSubTab('tunnels');
              void loadAll();
            }}
          >
            <Network size={13} /> {t.portForwarding.tabTunnels}
          </button>
          <button
            type="button"
            data-testid="connections-tab-sftp"
            className={subTab === 'sftp' ? 'termi-btn-primary' : 'termi-btn-secondary'}
            onClick={() => {
              setSubTab('sftp');
              void loadAll();
            }}
          >
            <HardDrive size={13} /> {t.dualSftp.tabSftp}
          </button>
          <button
            type="button"
            data-testid="connections-tab-logs"
            className={subTab === 'logs' ? 'termi-btn-primary' : 'termi-btn-secondary'}
            onClick={() => {
              setSubTab('logs');
              void loadAll();
            }}
          >
            <FileText size={13} /> {t.connections.tabLogs}
          </button>
          <button
            type="button"
            data-testid="connections-tab-sync"
            className={subTab === 'sync' ? 'termi-btn-primary' : 'termi-btn-secondary'}
            onClick={() => {
              setSubTab('sync');
              void loadAll();
            }}
          >
            <GitBranch size={13} /> {t.gitSync.tabSync}
          </button>
          <button
            type="button"
            data-testid="connections-tab-infra"
            className={subTab === 'infra' ? 'termi-btn-primary' : 'termi-btn-secondary'}
            onClick={() => {
              setSubTab('infra');
              void loadAll();
            }}
          >
            <Layers size={13} /> {t.infraHub.tabInfra}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className="termi-info-card"
          data-testid="conn-feedback-banner"
          style={{
            borderColor: feedback.kind === 'error' ? '#f28b9a' : 'var(--termi-accent)',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ fontSize: 12.5 }}>{feedback.text}</span>
          <button type="button" className="termi-btn-secondary" onClick={() => setFeedback(null)}>
            {t.connections.cancelBtn}
          </button>
        </div>
      )}

      {/* ==================== SUB-TAB 1: HOSTS & GROUPS ==================== */}
      {subTab === 'hosts' && vault && (
        <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr', gap: 12, flex: 1, minHeight: 0 }}>
          {/* Group Tree Sidebar */}
          <div className="termi-info-card" style={{ gap: 8, alignSelf: 'start' }} data-testid="conn-group-tree">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 12.5 }}>{t.connections.groupsHeading}</strong>
              <button
                type="button"
                className="termi-btn-secondary"
                style={{ height: 24, padding: '0 8px' }}
                data-testid="conn-new-group-btn"
                onClick={() => setGroupFormOpen((v) => !v)}
              >
                <FolderPlus size={12} /> {t.connections.newGroupBtn}
              </button>
            </div>

            {groupFormOpen && (
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px solid var(--termi-border)', borderRadius: 6 }}
                data-testid="conn-group-form"
              >
                <input
                  type="text"
                  className="termi-input"
                  data-testid="conn-group-name-input"
                  placeholder={t.connections.groupNamePlaceholder}
                  value={grpName}
                  onChange={(e) => setGrpName(e.target.value)}
                />
                <select
                  className="termi-select"
                  data-testid="conn-group-parent-select"
                  value={grpParentId}
                  onChange={(e) => setGrpParentId(e.target.value)}
                >
                  <option value="">{t.connections.parentGroupRoot}</option>
                  {orderedGroups.map(({ group, depth }) => (
                    <option key={group.id} value={group.id}>
                      {'— '.repeat(depth)}
                      {group.name}
                    </option>
                  ))}
                </select>
                <select
                  className="termi-select"
                  data-testid="conn-group-tag-select"
                  value={grpTag}
                  onChange={(e) => setGrpTag(e.target.value as SshEnvTag | '')}
                >
                  <option value="">{t.connections.defaultTagLabel}</option>
                  <option value="dev">DEV</option>
                  <option value="staging">STAGING</option>
                  <option value="prod">PROD</option>
                </select>
                <select
                  className="termi-select"
                  data-testid="conn-group-identity-select"
                  value={grpIdentityId}
                  onChange={(e) => setGrpIdentityId(e.target.value)}
                >
                  <option value="">{t.connections.defaultIdentityLabel}</option>
                  {vault.identities.map((idn) => (
                    <option key={idn.id} value={idn.id}>
                      {idn.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  className="termi-input"
                  placeholder={t.connections.defaultProxyPlaceholder}
                  value={grpProxyJump}
                  onChange={(e) => setGrpProxyJump(e.target.value)}
                />
                <input
                  type="text"
                  className="termi-input"
                  placeholder={t.connections.defaultSnippetPlaceholder}
                  value={grpSnippet}
                  onChange={(e) => setGrpSnippet(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="termi-btn-primary"
                    data-testid="conn-group-save-btn"
                    disabled={!grpName.trim()}
                    onClick={async () => {
                      const res = await window.termi.connections.upsertGroup({
                        name: grpName.trim(),
                        parentId: grpParentId || null,
                        defaults: {
                          tag: grpTag || undefined,
                          identityId: grpIdentityId || undefined,
                          proxyJump: grpProxyJump.trim() || undefined,
                          startupSnippet: grpSnippet.trim() || undefined,
                        },
                      });
                      setVault(res.state);
                      if (res.ok) {
                        setGrpName('');
                        setGrpParentId('');
                        setGrpTag('');
                        setGrpIdentityId('');
                        setGrpProxyJump('');
                        setGrpSnippet('');
                        setGroupFormOpen(false);
                      } else {
                        setFeedback({ kind: 'error', text: res.error });
                      }
                    }}
                  >
                    {t.connections.saveGroupBtn}
                  </button>
                  <button type="button" className="termi-btn-secondary" onClick={() => setGroupFormOpen(false)}>
                    {t.connections.cancelBtn}
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              className={`termi-sidebar-item ${selectedGroupId === null ? 'is-active' : ''}`}
              onClick={() => setSelectedGroupId(null)}
            >
              <span>{t.connections.allHosts}</span>
              <span className="termi-badge">{vault.hosts.length}</span>
            </button>

            {orderedGroups.map(({ group, depth }) => {
              const count = vault.hosts.filter((h) => h.groupId === group.id).length;
              return (
                <div
                  key={group.id}
                  style={{ display: 'flex', alignItems: 'center', gap: 4, paddingLeft: depth * 12 }}
                >
                  <button
                    type="button"
                    className={`termi-sidebar-item ${selectedGroupId === group.id ? 'is-active' : ''}`}
                    style={{ flex: 1, justifyContent: 'space-between' }}
                    onClick={() => setSelectedGroupId(group.id)}
                  >
                    <span>{group.name}</span>
                    <span className="termi-badge">{count}</span>
                  </button>
                  <button
                    type="button"
                    className="termi-icon-btn"
                    title={t.connections.deleteGroupBtn}
                    onClick={async () => {
                      const res = await window.termi.connections.deleteGroup({
                        groupId: group.id,
                        mode: 'reparent-to-parent',
                      });
                      setVault(res.state);
                      if (selectedGroupId === group.id) setSelectedGroupId(null);
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Right Host Pane */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
            {/* Toolbar */}
            <div className="termi-info-card" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <input
                type="text"
                className="termi-input"
                style={{ flex: 1, minWidth: 160 }}
                data-testid="conn-search-input"
                placeholder={t.connections.searchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <select
                className="termi-select"
                data-testid="conn-filter-tag"
                value={filterTag}
                onChange={(e) => setFilterTag(e.target.value)}
              >
                <option value="all">{t.connections.filterAllTags}</option>
                <option value="prod">PROD</option>
                <option value="staging">STAGING</option>
                <option value="dev">DEV</option>
                <option value="default">DEFAULT</option>
              </select>
              <select
                className="termi-select"
                data-testid="conn-filter-auth"
                value={filterAuth}
                onChange={(e) => setFilterAuth(e.target.value)}
              >
                <option value="all">{t.connections.filterAllAuth}</option>
                <option value="password">{t.connections.authTypes.password}</option>
                <option value="private-key">{t.connections.authTypes['private-key']}</option>
                <option value="fido2-sk">{t.connections.authTypes['fido2-sk']}</option>
                <option value="ssh-certificate">{t.connections.authTypes['ssh-certificate']}</option>
                <option value="agent">{t.connections.authTypes.agent}</option>
              </select>
              <button
                type="button"
                className="termi-btn-secondary"
                data-testid="conn-bulk-toggle"
                onClick={() => {
                  setBulkMode((v) => !v);
                  setSelectedHostIds(new Set());
                  setConfirmBulkDelete(false);
                }}
              >
                <CheckSquare size={12} /> {bulkMode ? t.connections.bulkExit : t.connections.bulkToggle}
              </button>
              <button
                type="button"
                className="termi-btn-secondary"
                data-testid="conn-import-btn"
                onClick={() => {
                  setImportOpen((v) => !v);
                  setImportPreview(null);
                }}
              >
                <Upload size={12} /> {t.connections.importBtn}
              </button>
              <button
                type="button"
                className="termi-btn-primary"
                data-testid="conn-add-host-btn"
                onClick={() => {
                  resetHostForm();
                  setHostFormOpen(true);
                }}
              >
                <Plus size={12} /> {t.connections.addHostBtn}
              </button>
            </div>

            {/* Bulk Action Bar */}
            {bulkMode && selectedHostIds.size > 0 && (
              <div
                className="termi-info-card"
                data-testid="conn-bulk-bar"
                style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', borderColor: 'var(--termi-accent)' }}
              >
                <span className="termi-badge is-success">
                  {t.connections.bulkSelectedCount.replace('{count}', String(selectedHostIds.size))}
                </span>
                <select
                  className="termi-select"
                  data-testid="conn-bulk-group-select"
                  value={bulkTargetGroup}
                  onChange={(e) => setBulkTargetGroup(e.target.value)}
                >
                  <option value="">{t.connections.parentGroupRoot}</option>
                  {orderedGroups.map(({ group, depth }) => (
                    <option key={group.id} value={group.id}>
                      {'— '.repeat(depth)}
                      {group.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  data-testid="conn-bulk-move-btn"
                  onClick={async () => {
                    const res = await window.termi.connections.bulkAction({
                      hostIds: [...selectedHostIds],
                      action: 'move-group',
                      targetGroupId: bulkTargetGroup || null,
                    });
                    setVault(res.state);
                    setSelectedHostIds(new Set());
                  }}
                >
                  {t.connections.bulkMoveGroup}
                </button>
                <select
                  className="termi-select"
                  data-testid="conn-bulk-identity-select"
                  value={bulkTargetIdentity}
                  onChange={(e) => setBulkTargetIdentity(e.target.value)}
                >
                  <option value="">{t.connections.defaultIdentityLabel}</option>
                  {vault.identities.map((idn) => (
                    <option key={idn.id} value={idn.id}>
                      {idn.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  data-testid="conn-bulk-assign-btn"
                  onClick={async () => {
                    const res = await window.termi.connections.bulkAction({
                      hostIds: [...selectedHostIds],
                      action: 'assign-identity',
                      targetIdentityId: bulkTargetIdentity || null,
                    });
                    setVault(res.state);
                    setSelectedHostIds(new Set());
                  }}
                >
                  {t.connections.bulkAssignIdentity}
                </button>
                {!confirmBulkDelete ? (
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    data-testid="conn-bulk-delete-btn"
                    onClick={() => setConfirmBulkDelete(true)}
                  >
                    <Trash2 size={12} /> {t.connections.bulkDeleteBtn}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="termi-btn-primary"
                    data-testid="conn-bulk-confirm-delete-btn"
                    onClick={async () => {
                      const res = await window.termi.connections.bulkAction({
                        hostIds: [...selectedHostIds],
                        action: 'delete',
                      });
                      setVault(res.state);
                      setSelectedHostIds(new Set());
                      setConfirmBulkDelete(false);
                    }}
                  >
                    {t.connections.bulkConfirmDelete}
                  </button>
                )}
              </div>
            )}

            {/* Import Panel */}
            {importOpen && (
              <div className="termi-info-card" style={{ gap: 8 }} data-testid="conn-import-panel">
                <strong style={{ fontSize: 13 }}>{t.connections.importTitle}</strong>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <select
                    className="termi-select"
                    data-testid="conn-import-format-select"
                    value={importFormat}
                    onChange={(e) => {
                      setImportFormat(e.target.value as ImportFormatKind);
                      setImportPreview(null);
                    }}
                  >
                    {(Object.keys(t.connections.importFormats) as ImportFormatKind[]).map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {t.connections.importFormats[fmt]}
                      </option>
                    ))}
                  </select>
                  {importFormat !== 'putty-registry' && (
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      onClick={async () => {
                        const fmt = importFormat as 'ssh-config' | 'known-hosts' | 'putty-reg' | 'mobaxterm' | 'csv';
                        const res = await window.termi.connections.pickImportFile(fmt);
                        if (!res.canceled && res.filePath) {
                          setImportFilePath(res.filePath);
                          setImportContent('');
                        }
                      }}
                    >
                      {t.connections.importPickFileBtn}
                    </button>
                  )}
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                    <input
                      type="checkbox"
                      checked={importOverwrite}
                      onChange={(e) => setImportOverwrite(e.target.checked)}
                    />
                    {t.connections.importOverwriteLabel}
                  </label>
                </div>
                {importFormat !== 'putty-registry' && (
                  <textarea
                    className="termi-input"
                    rows={5}
                    data-testid="conn-import-textarea"
                    style={{ fontFamily: 'var(--termi-font-mono)', fontSize: 11.5 }}
                    placeholder={importFilePath ?? t.connections.importContentPlaceholder}
                    value={importContent}
                    onChange={(e) => {
                      setImportContent(e.target.value);
                      if (e.target.value) setImportFilePath(undefined);
                    }}
                  />
                )}
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    data-testid="conn-import-preview-btn"
                    onClick={async () => {
                      const res = await window.termi.connections.previewImport({
                        format: importFormat,
                        content: importContent || undefined,
                        filePath: importFilePath,
                      });
                      if (res.ok) setImportPreview(res.data);
                      else setFeedback({ kind: 'error', text: res.error });
                    }}
                  >
                    {t.connections.importPreviewBtn}
                  </button>
                  <button
                    type="button"
                    className="termi-btn-primary"
                    data-testid="conn-import-apply-btn"
                    disabled={!importPreview || (importPreview.valid.length === 0 && (!importOverwrite || importPreview.duplicates.length === 0))}
                    onClick={async () => {
                      const res = await window.termi.connections.applyImport({
                        format: importFormat,
                        content: importContent || undefined,
                        filePath: importFilePath,
                        overwriteDuplicates: importOverwrite,
                        defaultGroupId: selectedGroupId,
                      });
                      setVault(res.state);
                      if (res.ok) {
                        setFeedback({
                          kind: 'ok',
                          text: t.connections.importAppliedNotice
                            .replace('{imported}', String(res.data.importedCount))
                            .replace('{updated}', String(res.data.updatedCount))
                            .replace('{groups}', String(res.data.createdGroups)),
                        });
                        setImportPreview(null);
                        setImportContent('');
                        setImportOpen(false);
                      } else {
                        setFeedback({ kind: 'error', text: res.error });
                      }
                    }}
                  >
                    {t.connections.importApplyBtn}
                  </button>
                  <button type="button" className="termi-btn-secondary" onClick={() => setImportOpen(false)}>
                    {t.connections.cancelBtn}
                  </button>
                </div>

                {importPreview && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }} data-testid="conn-import-preview-result">
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <span className="termi-badge is-success">
                        {t.connections.importValidHeading}: {importPreview.valid.length}
                      </span>
                      <span className="termi-badge is-warning">
                        {t.connections.importDuplicatesHeading}: {importPreview.duplicates.length}
                      </span>
                      <span className="termi-badge">
                        {t.connections.importSkippedHeading}: {importPreview.skipped.length}
                      </span>
                      {importPreview.knownHosts.length > 0 && (
                        <span className="termi-badge">
                          {t.connections.importKnownHostsHeading}: {importPreview.knownHosts.length}
                        </span>
                      )}
                    </div>
                    {importPreview.skipped.map((sk, idx) => (
                      <div key={idx} className="termi-muted-sm">
                        • {sk.raw} — {sk.reason}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Add / Edit Host Form */}
            {hostFormOpen && (
              <div className="termi-info-card" style={{ gap: 6 }} data-testid="conn-host-form">
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    className="termi-input"
                    data-testid="conn-host-alias-input"
                    placeholder={t.connections.hostAliasPlaceholder}
                    value={hAlias}
                    onChange={(e) => setHAlias(e.target.value)}
                  />
                  <input
                    type="text"
                    className="termi-input"
                    data-testid="conn-host-hostname-input"
                    placeholder={t.connections.hostNamePlaceholder}
                    value={hHostName}
                    onChange={(e) => setHHostName(e.target.value)}
                  />
                  <input
                    type="number"
                    className="termi-input"
                    style={{ width: 80 }}
                    placeholder={t.connections.portPlaceholder}
                    value={hPort}
                    onChange={(e) => setHPort(e.target.value)}
                  />
                  <select
                    className="termi-select"
                    data-testid="conn-host-group-select"
                    value={hGroupId}
                    onChange={(e) => setHGroupId(e.target.value)}
                  >
                    <option value="">{t.connections.parentGroupRoot}</option>
                    {orderedGroups.map(({ group, depth }) => (
                      <option key={group.id} value={group.id}>
                        {'— '.repeat(depth)}
                        {group.name}
                      </option>
                    ))}
                  </select>
                  <select
                    className="termi-select"
                    data-testid="conn-host-identity-select"
                    value={hIdentityId}
                    onChange={(e) => setHIdentityId(e.target.value)}
                  >
                    <option value="">{t.connections.defaultIdentityLabel}</option>
                    {vault.identities.map((idn) => (
                      <option key={idn.id} value={idn.id}>
                        {idn.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    className="termi-input"
                    placeholder={t.connections.userPlaceholder}
                    value={hUser}
                    onChange={(e) => setHUser(e.target.value)}
                  />
                  <input
                    type="text"
                    className="termi-input"
                    placeholder={t.connections.keyPathPlaceholder}
                    value={hKeyPath}
                    onChange={(e) => setHKeyPath(e.target.value)}
                  />
                  <input
                    type="text"
                    className="termi-input"
                    placeholder={t.connections.certPathPlaceholder}
                    value={hCertPath}
                    onChange={(e) => setHCertPath(e.target.value)}
                  />
                  <input
                    type="text"
                    className="termi-input"
                    placeholder={t.connections.proxyJumpPlaceholder}
                    value={hProxyJump}
                    onChange={(e) => setHProxyJump(e.target.value)}
                  />
                  <select
                    className="termi-select"
                    value={hTag}
                    onChange={(e) => setHTag(e.target.value as SshEnvTag | '')}
                  >
                    <option value="">{t.connections.defaultTagLabel}</option>
                    <option value="dev">DEV</option>
                    <option value="staging">STAGING</option>
                    <option value="prod">PROD</option>
                  </select>
                </div>
                {/* Jump Host Chain Wizard */}
                <div
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px solid var(--termi-border)', borderRadius: 6 }}
                  data-testid="conn-jump-wizard"
                >
                  <strong style={{ fontSize: 12 }}>{t.portForwarding.jumpWizardLabel}</strong>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <select
                      className="termi-select"
                      data-testid="conn-jump-add-select"
                      value={hJumpPickId}
                      onChange={(e) => setHJumpPickId(e.target.value)}
                    >
                      <option value="">{t.portForwarding.jumpAddPlaceholder}</option>
                      {vault.hosts
                        .filter((xh) => xh.id !== editingHostId && !hJumpHostIds.includes(xh.id))
                        .map((xh) => (
                          <option key={xh.id} value={xh.id}>
                            {xh.name} ({xh.hostName}:{xh.port})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      data-testid="conn-jump-add-btn"
                      disabled={!hJumpPickId}
                      onClick={() => {
                        if (!hJumpPickId) return;
                        setHJumpHostIds((prev) => [...prev, hJumpPickId]);
                        setHJumpPickId('');
                      }}
                    >
                      {t.portForwarding.jumpAddBtn}
                    </button>
                  </div>
                  {hJumpHostIds.length > 0 && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', fontSize: 11.5 }} data-testid="conn-jump-chain">
                      <span className="termi-muted-sm">{t.portForwarding.jumpChainPrefix}:</span>
                      {hJumpHostIds.map((jid, idx) => {
                        const found = vault.hosts.find((x) => x.id === jid);
                        return (
                          <React.Fragment key={jid}>
                            <span className="termi-badge is-success">
                              {found?.name ?? jid}
                              <button
                                type="button"
                                style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', paddingLeft: 4 }}
                                onClick={() => setHJumpHostIds((prev) => prev.filter((x) => x !== jid))}
                              >
                                ×
                              </button>
                            </span>
                            {idx < hJumpHostIds.length - 1 && <span>→</span>}
                          </React.Fragment>
                        );
                      })}
                      <span>→ {hAlias || hHostName || 'target'}</span>
                    </div>
                  )}
                </div>

                {/* ForwardAgent (OFF by default) + Security Warning */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input
                      type="checkbox"
                      data-testid="conn-forward-agent-checkbox"
                      checked={hForwardAgent}
                      onChange={(e) => setHForwardAgent(e.target.checked)}
                    />
                    {t.portForwarding.forwardAgentLabel}
                  </label>
                  {hForwardAgent && (
                    <div
                      data-testid="conn-forward-agent-warning"
                      style={{ fontSize: 11.5, color: '#f28b9a', display: 'flex', alignItems: 'center', gap: 6 }}
                    >
                      <ShieldAlert size={13} />
                      <span>{t.portForwarding.forwardAgentWarning}</span>
                    </div>
                  )}
                </div>

                {/* HTTP / SOCKS5 Proxy (Loopback Bridge) */}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <select
                    className="termi-select"
                    value={hProxyType}
                    onChange={(e) => setHProxyType(e.target.value as SshProxyType)}
                  >
                    <option value="none">{t.portForwarding.proxyTypes.none}</option>
                    <option value="http">{t.portForwarding.proxyTypes.http}</option>
                    <option value="socks5">{t.portForwarding.proxyTypes.socks5}</option>
                  </select>
                  {hProxyType !== 'none' && (
                    <>
                      <input
                        type="text"
                        className="termi-input"
                        placeholder={t.portForwarding.proxyHostPlaceholder}
                        value={hProxyHost}
                        onChange={(e) => setHProxyHost(e.target.value)}
                      />
                      <input
                        type="number"
                        className="termi-input"
                        style={{ width: 80 }}
                        placeholder={t.portForwarding.proxyPortPlaceholder}
                        value={hProxyPort}
                        onChange={(e) => setHProxyPort(e.target.value)}
                      />
                      <input
                        type="text"
                        className="termi-input"
                        placeholder={t.portForwarding.proxyUserPlaceholder}
                        value={hProxyUser}
                        onChange={(e) => setHProxyUser(e.target.value)}
                      />
                      <input
                        type="password"
                        className="termi-input"
                        placeholder={t.portForwarding.proxyPassPlaceholder}
                        value={hProxyPass}
                        onChange={(e) => setHProxyPass(e.target.value)}
                      />
                    </>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input
                      type="checkbox"
                      checked={hLogging}
                      onChange={(e) => setHLogging(e.target.checked)}
                    />
                    {t.connections.recordLoggingToggle}
                  </label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="termi-btn-primary"
                      data-testid="conn-host-save-btn"
                      disabled={!hAlias.trim() || !hHostName.trim()}
                      onClick={async () => {
                        const res = await window.termi.connections.upsertHost({
                          id: editingHostId ?? undefined,
                          name: hAlias.trim(),
                          hostName: hHostName.trim(),
                          port: Number.parseInt(hPort, 10) || 22,
                          groupId: hGroupId || null,
                          identityId: hIdentityId || null,
                          user: hUser.trim() || undefined,
                          privateKeyPath: hKeyPath.trim() || undefined,
                          certificatePath: hCertPath.trim() || undefined,
                          proxyJump: hProxyJump.trim() || undefined,
                          jumpHostIds: hJumpHostIds,
                          forwardAgent: hForwardAgent,
                          proxy:
                            hProxyType === 'none'
                              ? null
                              : {
                                  type: hProxyType,
                                  host: hProxyHost.trim(),
                                  port: Number.parseInt(hProxyPort, 10) || 1080,
                                  username: hProxyUser.trim() || undefined,
                                },
                          proxyPassword: hProxyPass || undefined,
                          tag: hTag || undefined,
                          sessionLoggingEnabled: hLogging,
                        });
                        setVault(res.state);
                        if (res.ok) {
                          setHostFormOpen(false);
                          resetHostForm();
                        } else {
                          setFeedback({ kind: 'error', text: res.error });
                        }
                      }}
                    >
                      {t.connections.saveHostBtn}
                    </button>
                    <button type="button" className="termi-btn-secondary" onClick={() => setHostFormOpen(false)}>
                      {t.connections.cancelBtn}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Host List */}
            {filteredHosts.length === 0 ? (
              <div className="termi-info-card">
                <span className="termi-muted-sm">{t.connections.noHostsYet}</span>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="conn-host-list">
                {filteredHosts.map(({ host, effective }) => {
                  const checked = selectedHostIds.has(host.id);
                  return (
                    <div
                      key={host.id}
                      className="termi-info-card"
                      data-testid={`conn-host-row-${host.name}`}
                      style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        {bulkMode && (
                          <button
                            type="button"
                            className="termi-icon-btn"
                            data-testid={`conn-bulk-check-${host.name}`}
                            onClick={() => {
                              setSelectedHostIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(host.id)) next.delete(host.id);
                                else next.add(host.id);
                                return next;
                              });
                            }}
                          >
                            {checked ? <CheckSquare size={14} /> : <Square size={14} />}
                          </button>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong>{host.name}</strong>
                            <span className={`termi-badge ${effective.tag === 'prod' ? 'is-error' : effective.tag === 'staging' ? 'is-warning' : ''}`}>
                              {effective.tag.toUpperCase()}
                            </span>
                            <span className="termi-badge">
                              {t.connections.authTypes[effective.authType]}
                            </span>
                            {effective.fieldSources.identityId === 'group' && (
                              <span className="termi-badge is-success">{t.connections.inheritedBadge}</span>
                            )}
                            {effective.identityName && (
                              <span className="termi-badge">{effective.identityName}</span>
                            )}
                          </div>
                          <div className="termi-muted-sm">
                            {effective.user ? `${effective.user}@` : ''}
                            {effective.hostName}:{effective.port}
                            {effective.inheritedGroupNames.length > 0
                              ? ` · ${effective.inheritedGroupNames.join(' / ')}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="termi-btn-primary"
                          onClick={() => void launchConnectionHost(host.id)}
                        >
                          <Play size={11} /> {t.connections.connectBtn}
                        </button>
                        <button type="button" className="termi-btn-secondary" onClick={() => editHost(host)}>
                          {t.connections.editBtn}
                        </button>
                        <button
                          type="button"
                          className="termi-icon-btn"
                          title={t.connections.deleteBtn}
                          onClick={async () => {
                            const res = await window.termi.connections.deleteHost(host.id);
                            setVault(res.state);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== SUB-TAB 2: KEYCHAIN IDENTITIES & AUTH ==================== */}
      {subTab === 'identities' && vault && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="conn-identities-panel">
          <div
            className="termi-info-card"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              borderColor: vault.osEncryptionAvailable ? '#92d5ac' : '#f28b9a',
            }}
          >
            {vault.osEncryptionAvailable ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}
            <div style={{ fontSize: 12.5 }}>
              <strong>{vault.osEncryptionAvailable ? t.connections.safeStorageOk : t.connections.safeStorageUnavailable}</strong>
              <div className="termi-muted-sm">
                {t.connections.safeStorageFailClosedHint} ({vault.encryptionBackend})
              </div>
            </div>
          </div>

          {/* Zero-Secret Mode Control Card */}
          <div className="termi-info-card" style={{ gap: 8 }} data-testid="zero-secret-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Lock size={15} />
                <strong>{t.zeroSecret.cardTitle}</strong>
                {vault.zeroSecretGlobalMode && (
                  <span className="termi-badge is-success" data-testid="zero-secret-active-badge">
                    {t.zeroSecret.globalActiveBadge}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="termi-btn-secondary"
                data-testid="zero-secret-refresh-btn"
                onClick={async () => {
                  const list = await window.termi.zeroSecret.probeProviders();
                  setZsProviders(list);
                }}
              >
                {t.zeroSecret.refreshProvidersBtn}
              </button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <input
                type="checkbox"
                data-testid="zero-secret-global-toggle"
                checked={vault.zeroSecretGlobalMode}
                onChange={async (e) => {
                  const next = e.target.checked;
                  setVault((prev) => (prev ? { ...prev, zeroSecretGlobalMode: next } : prev));
                  const res = await window.termi.zeroSecret.setGlobalMode(next);
                  setVault(res.state);
                }}
              />
              {t.zeroSecret.globalToggleLabel}
            </label>
            <div
              data-testid="zero-secret-providers-list"
              style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}
            >
              {zsProviders.map((p) => (
                <span
                  key={p.id}
                  className={`termi-badge ${p.available ? 'is-success' : 'is-warning'}`}
                  title={p.detail ?? p.version ?? ''}
                >
                  {t.zeroSecret.providerNames[p.id]}: {t.zeroSecret.vaultStatuses[p.vaultStatus]}
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="termi-muted-sm">{t.zeroSecret.testRefHeading}</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="termi-input"
                  style={{ flex: 1, minWidth: 240 }}
                  data-testid="zero-secret-test-ref-input"
                  placeholder={t.zeroSecret.testRefPlaceholder}
                  value={zsTestRef}
                  onChange={(e) => setZsTestRef(e.target.value)}
                />
                {zsTestRef.trim().startsWith('keepassxc://') && (
                  <input
                    type="text"
                    className="termi-input"
                    style={{ minWidth: 200 }}
                    placeholder={t.zeroSecret.keepassDbPlaceholder}
                    value={zsTestDb}
                    onChange={(e) => setZsTestDb(e.target.value)}
                  />
                )}
                <button
                  type="button"
                  className="termi-btn-secondary"
                  data-testid="zero-secret-test-ref-btn"
                  disabled={!zsTestRef.trim()}
                  onClick={async () => {
                    const res = await window.termi.zeroSecret.testReference({
                      reference: zsTestRef.trim(),
                      keepassDbPath: zsTestDb.trim() || undefined,
                    });
                    setZsTestResult(res);
                  }}
                >
                  {t.zeroSecret.testRefBtn}
                </button>
              </div>
              {zsTestResult && (
                <div
                  data-testid="zero-secret-test-result"
                  className="termi-muted-sm"
                  style={{ color: zsTestResult.ok ? '#92d5ac' : '#f28b9a' }}
                >
                  {zsTestResult.ok
                    ? t.zeroSecret.testOkMsg
                        .replace('{provider}', zsTestResult.provider ?? '')
                        .replace('{bytes}', String(zsTestResult.byteLength ?? 0))
                    : `${zsTestResult.code ?? 'ERROR'}: ${zsTestResult.error ?? ''}`}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="termi-btn-primary"
              data-testid="conn-new-identity-btn"
              onClick={() => {
                resetIdentityForm();
                setIdFormOpen(true);
              }}
            >
              <Plus size={12} /> {t.connections.newIdentityBtn}
            </button>
          </div>

          {idFormOpen && (
            <div className="termi-info-card" style={{ gap: 6 }} data-testid="conn-identity-form">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="termi-input"
                  data-testid="conn-id-name-input"
                  placeholder={t.connections.identityNamePlaceholder}
                  value={idName}
                  onChange={(e) => setIdName(e.target.value)}
                />
                <input
                  type="text"
                  className="termi-input"
                  data-testid="conn-id-user-input"
                  placeholder={t.connections.identityUserPlaceholder}
                  value={idUsername}
                  onChange={(e) => setIdUsername(e.target.value)}
                />
                <select
                  className="termi-select"
                  data-testid="conn-id-auth-select"
                  value={idAuthType}
                  onChange={(e) => setIdAuthType(e.target.value as KeychainAuthType)}
                >
                  {(Object.keys(t.connections.authTypes) as KeychainAuthType[]).map((a) => (
                    <option key={a} value={a}>
                      {t.connections.authTypes[a]}
                    </option>
                  ))}
                </select>
                <select
                  className="termi-select"
                  data-testid="conn-id-storage-mode-select"
                  value={idStorageMode}
                  onChange={(e) => setIdStorageMode(e.target.value as SecretStorageMode)}
                >
                  <option value="safe-storage">{t.zeroSecret.storageModes['safe-storage']}</option>
                  <option value="zero-secret">{t.zeroSecret.storageModes['zero-secret']}</option>
                </select>
              </div>
              {idStorageMode === 'zero-secret' && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <select
                    className="termi-select"
                    data-testid="conn-id-provider-select"
                    value={idSecretProvider}
                    onChange={(e) => setIdSecretProvider(e.target.value as ZeroSecretProviderId)}
                  >
                    <option value="onepassword">{t.zeroSecret.providerNames.onepassword}</option>
                    <option value="bitwarden">{t.zeroSecret.providerNames.bitwarden}</option>
                    <option value="keepassxc">{t.zeroSecret.providerNames.keepassxc}</option>
                    <option value="wincred">{t.zeroSecret.providerNames.wincred}</option>
                  </select>
                  <input
                    type="text"
                    className="termi-input"
                    style={{ flex: 1, minWidth: 240 }}
                    data-testid="conn-id-secret-ref-input"
                    placeholder={t.zeroSecret.secretRefPlaceholder}
                    value={idSecretRef}
                    onChange={(e) => setIdSecretRef(e.target.value)}
                  />
                  {idSecretProvider === 'keepassxc' && (
                    <input
                      type="text"
                      className="termi-input"
                      style={{ minWidth: 220 }}
                      placeholder={t.zeroSecret.keepassDbPlaceholder}
                      value={idKeepassDb}
                      onChange={(e) => setIdKeepassDb(e.target.value)}
                    />
                  )}
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="termi-input"
                  placeholder={t.connections.keyPathPlaceholder}
                  value={idKeyPath}
                  onChange={(e) => setIdKeyPath(e.target.value)}
                />
                <input
                  type="text"
                  className="termi-input"
                  placeholder={t.connections.certPathPlaceholder}
                  value={idCertPath}
                  onChange={(e) => setIdCertPath(e.target.value)}
                />
                <input
                  type="password"
                  className="termi-input"
                  placeholder={t.connections.identityPasswordPlaceholder}
                  value={idPassword}
                  onChange={(e) => setIdPassword(e.target.value)}
                />
                <input
                  type="password"
                  className="termi-input"
                  placeholder={t.connections.identityPassphrasePlaceholder}
                  value={idPassphrase}
                  onChange={(e) => setIdPassphrase(e.target.value)}
                />
              </div>
              {idAuthType === 'fido2-sk' && (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
                  <select
                    className="termi-select"
                    value={idFido2Algo}
                    onChange={(e) => setIdFido2Algo(e.target.value as Fido2Algorithm)}
                  >
                    <option value="ed25519-sk">ed25519-sk</option>
                    <option value="ecdsa-sk">ecdsa-sk</option>
                  </select>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <input type="checkbox" checked={idResident} onChange={(e) => setIdResident(e.target.checked)} />
                    {t.connections.identityResidentLabel}
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <input type="checkbox" checked={idVerify} onChange={(e) => setIdVerify(e.target.checked)} />
                    {t.connections.identityVerifyLabel}
                  </label>
                </div>
              )}
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="termi-btn-primary"
                  data-testid="conn-id-save-btn"
                  disabled={!idName.trim()}
                  onClick={async () => {
                    const res = await window.termi.connections.upsertIdentity({
                      id: editingIdId ?? undefined,
                      name: idName.trim(),
                      username: idUsername.trim() || undefined,
                      authType: idAuthType,
                      privateKeyPath: idKeyPath.trim() || undefined,
                      certificatePath: idCertPath.trim() || undefined,
                      fido2Algorithm: idAuthType === 'fido2-sk' ? idFido2Algo : undefined,
                      fido2Resident: idAuthType === 'fido2-sk' ? idResident : undefined,
                      fido2VerifyRequired: idAuthType === 'fido2-sk' ? idVerify : undefined,
                      secretStorageMode: idStorageMode,
                      secretProvider: idStorageMode === 'zero-secret' ? idSecretProvider : undefined,
                      secretReference: idStorageMode === 'zero-secret' ? idSecretRef.trim() || undefined : undefined,
                      keepassDbPath:
                        idStorageMode === 'zero-secret' && idSecretProvider === 'keepassxc'
                          ? idKeepassDb.trim() || undefined
                          : undefined,
                      password: idStorageMode === 'safe-storage' ? idPassword || undefined : undefined,
                      passphrase: idStorageMode === 'safe-storage' ? idPassphrase || undefined : undefined,
                    });
                    setVault(res.state);
                    if (res.ok) {
                      setIdFormOpen(false);
                      resetIdentityForm();
                    } else {
                      setFeedback({ kind: 'error', text: res.error });
                    }
                  }}
                >
                  {t.connections.saveIdentityBtn}
                </button>
                <button type="button" className="termi-btn-secondary" onClick={() => setIdFormOpen(false)}>
                  {t.connections.cancelBtn}
                </button>
              </div>
            </div>
          )}

          {vault.identities.length === 0 ? (
            <div className="termi-info-card">
              <span className="termi-muted-sm">{t.connections.noIdentitiesYet}</span>
            </div>
          ) : (
            vault.identities.map((idn) => (
              <div
                key={idn.id}
                className="termi-info-card"
                data-testid={`conn-id-row-${idn.name}`}
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong>{idn.name}</strong>
                    <span className="termi-badge">{t.connections.authTypes[idn.authType]}</span>
                    {idn.secretStorageMode === 'zero-secret' && (
                      <span className="termi-badge is-success" data-testid={`conn-id-zs-badge-${idn.name}`}>
                        <Lock size={10} /> {t.zeroSecret.zeroSecretBadge}
                      </span>
                    )}
                    {(idn.hasPasswordSecret || idn.hasPassphraseSecret || idn.hasPrivateKeySecret) && (
                      <span className="termi-badge is-success">
                        <Lock size={10} /> {t.connections.hasSecretBadge}
                      </span>
                    )}
                  </div>
                  <div className="termi-muted-sm">
                    {idn.username ?? '—'} {idn.privateKeyPath ? `· ${idn.privateKeyPath}` : ''}{' '}
                    {idn.certificatePath ? `· ${idn.certificatePath}` : ''}{' '}
                    {idn.secretStorageMode === 'zero-secret' && idn.secretReference
                      ? `· ${idn.secretReference}`
                      : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="termi-btn-secondary" onClick={() => editIdentity(idn)}>
                    {t.connections.editBtn}
                  </button>
                  <button
                    type="button"
                    className="termi-icon-btn"
                    onClick={async () => {
                      const res = await window.termi.connections.deleteIdentity(idn.id);
                      setVault(res.state);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))
          )}

          {/* SSH Certificate Inspector */}
          <div className="termi-info-card" style={{ gap: 6 }} data-testid="conn-cert-inspector">
            <strong>{t.connections.certInspectorTitle}</strong>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                className="termi-input"
                style={{ flex: 1 }}
                placeholder={t.connections.certPathInputPlaceholder}
                value={certInspectPath}
                onChange={(e) => setCertInspectPath(e.target.value)}
              />
              <button
                type="button"
                className="termi-btn-secondary"
                disabled={!certInspectPath.trim()}
                onClick={async () => {
                  const res = await window.termi.connections.inspectCert(certInspectPath.trim());
                  setCertInfo(res);
                }}
              >
                {t.connections.inspectCertBtn}
              </button>
            </div>
            {certInfo && (
              <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span
                    className={`termi-badge ${
                      certInfo.status === 'valid' || certInfo.status === 'forever'
                        ? 'is-success'
                        : certInfo.status === 'expiring-soon'
                          ? 'is-warning'
                          : 'is-error'
                    }`}
                  >
                    {t.connections.certStatusLabels[certInfo.status]}
                  </span>
                  {certInfo.keyType && <span>{certInfo.keyType}</span>}
                </div>
                {certInfo.keyId && (
                  <div className="termi-muted-sm">
                    {t.connections.certKeyIdLabel}: {certInfo.keyId}
                  </div>
                )}
                {certInfo.principals.length > 0 && (
                  <div className="termi-muted-sm">
                    {t.connections.certPrincipalsLabel}: {certInfo.principals.join(', ')}
                  </div>
                )}
                {certInfo.validBefore && (
                  <div className="termi-muted-sm">
                    {t.connections.certValidUntilLabel}: {certInfo.validBefore}
                  </div>
                )}
                {certInfo.error && <div style={{ color: '#f28b9a' }}>{certInfo.error}</div>}
              </div>
            )}
          </div>

          {/* Windows OpenSSH & FIDO2 Capability */}
          {fido2Cap && (
            <div className="termi-info-card" style={{ gap: 4 }} data-testid="conn-fido2-card">
              <strong>{t.connections.fido2CardTitle}</strong>
              <div className="termi-muted-sm">
                {t.connections.fido2VersionLabel}: {fido2Cap.sshVersion ?? '—'}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className={`termi-badge ${fido2Cap.supportsSkEd25519 ? 'is-success' : ''}`}>
                  {fido2Cap.supportsSkEd25519
                    ? t.connections.fido2SkSupported
                    : t.connections.fido2SkUnsupported}
                </span>
                {fido2Cap.webAuthnDllPresent && (
                  <span className="termi-badge is-success">{t.connections.fido2WebAuthnPresent}</span>
                )}
              </div>
              <div className="termi-muted-sm">{t.connections.fido2HardwareNote}</div>
            </div>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 3: PORT FORWARDING ==================== */}
      {subTab === 'tunnels' && vault && pfState && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="conn-tunnels-panel">
          <div className="termi-info-card" style={{ gap: 8 }} data-testid="pf-wizard-form">
            <div>
              <strong style={{ fontSize: 13 }}>{t.portForwarding.title}</strong>
              <div className="termi-muted-sm">{t.portForwarding.subtitle}</div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="text"
                className="termi-input"
                data-testid="pf-name-input"
                placeholder={t.portForwarding.namePlaceholder}
                value={pfName}
                onChange={(e) => setPfName(e.target.value)}
              />
              <select
                className="termi-select"
                data-testid="pf-host-select"
                value={pfHostId}
                onChange={(e) => setPfHostId(e.target.value)}
              >
                <option value="">{t.portForwarding.selectHostPlaceholder}</option>
                {vault.hosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} ({h.hostName}:{h.port})
                  </option>
                ))}
              </select>
              <select
                className="termi-select"
                data-testid="pf-mode-select"
                value={pfMode}
                onChange={(e) => setPfMode(e.target.value as PortForwardMode)}
              >
                <option value="local">{t.portForwarding.modes.local}</option>
                <option value="remote">{t.portForwarding.modes.remote}</option>
                <option value="dynamic">{t.portForwarding.modes.dynamic}</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                {t.portForwarding.bindAddressLabel}
                <input
                  type="text"
                  className="termi-input"
                  style={{ width: 120 }}
                  data-testid="pf-bind-input"
                  value={pfBind}
                  onChange={(e) => setPfBind(e.target.value)}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                {t.portForwarding.localPortLabel}
                <input
                  type="number"
                  className="termi-input"
                  style={{ width: 80 }}
                  data-testid="pf-local-port-input"
                  value={pfLocalPort}
                  onChange={(e) => setPfLocalPort(e.target.value)}
                />
              </label>
              {pfMode !== 'dynamic' && (
                <>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                    {t.portForwarding.remoteHostLabel}
                    <input
                      type="text"
                      className="termi-input"
                      style={{ width: 130 }}
                      data-testid="pf-remote-host-input"
                      value={pfRemoteHost}
                      onChange={(e) => setPfRemoteHost(e.target.value)}
                    />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                    {t.portForwarding.remotePortLabel}
                    <input
                      type="number"
                      className="termi-input"
                      style={{ width: 80 }}
                      data-testid="pf-remote-port-input"
                      value={pfRemotePort}
                      onChange={(e) => setPfRemotePort(e.target.value)}
                    />
                  </label>
                </>
              )}
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={pfAutoReconnect}
                  onChange={(e) => setPfAutoReconnect(e.target.checked)}
                />
                {t.portForwarding.autoReconnectLabel}
              </label>
              <button
                type="button"
                className="termi-btn-primary"
                data-testid="pf-save-btn"
                disabled={!pfName.trim() || !pfHostId}
                onClick={async () => {
                  const res = await window.termi.portForwards.upsertRule({
                    name: pfName.trim(),
                    hostId: pfHostId,
                    mode: pfMode,
                    bindAddress: pfBind.trim() || '127.0.0.1',
                    localPort: Number.parseInt(pfLocalPort, 10) || 8080,
                    remoteHost: pfMode !== 'dynamic' ? pfRemoteHost.trim() || '127.0.0.1' : undefined,
                    remotePort: pfMode !== 'dynamic' ? Number.parseInt(pfRemotePort, 10) || 8080 : undefined,
                    autoReconnect: pfAutoReconnect,
                  });
                  setPfState(res.state);
                  if (res.ok) {
                    setPfName('');
                  } else {
                    setFeedback({ kind: 'error', text: res.error });
                  }
                }}
              >
                <Plus size={12} /> {t.portForwarding.saveTunnelBtn}
              </button>
            </div>
            {isExposedBindAddress(pfBind) && (
              <div
                data-testid="pf-bind-warning"
                style={{ fontSize: 12, color: '#f28b9a', display: 'flex', alignItems: 'center', gap: 6 }}
              >
                <ShieldAlert size={14} />
                <span>{t.portForwarding.bindWarning}</span>
              </div>
            )}
          </div>

          {pfState.rules.length === 0 ? (
            <div className="termi-info-card">
              <span className="termi-muted-sm">{t.portForwarding.noTunnelsYet}</span>
            </div>
          ) : (
            pfState.rules.map((rule) => {
              const rt = pfState.runtimes[rule.id];
              const status = rt?.status ?? 'stopped';
              const running = status === 'active' || status === 'starting' || status === 'reconnecting';
              const hostObj = vault.hosts.find((h) => h.id === rule.hostId);
              return (
                <div
                  key={rule.id}
                  className="termi-info-card"
                  data-testid={`pf-rule-row-${rule.name}`}
                  style={{ gap: 6 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong>{rule.name}</strong>
                      <span className="termi-badge">{t.portForwarding.modes[rule.mode]}</span>
                      <span
                        className={`termi-badge ${
                          status === 'active'
                            ? 'is-success'
                            : status === 'error'
                              ? 'is-error'
                              : status === 'reconnecting' || status === 'starting'
                                ? 'is-warning'
                                : ''
                        }`}
                        data-testid={`pf-status-${rule.name}`}
                      >
                        {t.portForwarding.statuses[status]}
                      </span>
                      {rt?.reconnectAttempts ? (
                        <span className="termi-badge is-warning">
                          {t.portForwarding.retryCounterLabel
                            .replace('{attempts}', String(rt.reconnectAttempts))
                            .replace('{max}', String(rt.maxReconnectAttempts))}
                        </span>
                      ) : null}
                      {isExposedBindAddress(rule.bindAddress) && (
                        <span className="termi-badge is-error">LAN</span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className={running ? 'termi-btn-secondary' : 'termi-btn-primary'}
                        data-testid={`pf-toggle-${rule.name}`}
                        onClick={async () => {
                          if (running) {
                            const res = await window.termi.portForwards.stop(rule.id);
                            setPfState(res.state);
                          } else {
                            const res = await window.termi.portForwards.start({ ruleId: rule.id });
                            setPfState(res.snapshot);
                          }
                        }}
                      >
                        {running ? t.portForwarding.stopBtn : t.portForwarding.startBtn}
                      </button>
                      <button
                        type="button"
                        className="termi-icon-btn"
                        title={t.portForwarding.deleteBtn}
                        onClick={async () => {
                          const res = await window.termi.portForwards.deleteRule(rule.id);
                          setPfState(res.state);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  <div className="termi-muted-sm">
                    {formatForwardSpecLabel(rule)} · {hostObj?.name ?? rule.hostId}
                    {rt?.pid ? ` · PID ${rt.pid}` : ''}
                  </div>
                  {rt?.errorKind && (
                    <div
                      data-testid={`pf-error-${rule.name}`}
                      style={{ fontSize: 12, color: '#f28b9a' }}
                    >
                      {t.portForwarding.errors[rt.errorKind]}
                      {rt.errorMessage ? ` — ${rt.errorMessage}` : ''}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 4: DUAL-PANE SFTP ==================== */}
      {subTab === 'sftp' && vault && (
        <Suspense fallback={<div className="termi-module-loading">Loading SFTP...</div>}>
          <DualPaneSftpPanel hosts={vault.hosts} initialLocalDir={activeSession?.cwd || undefined} />
        </Suspense>
      )}

      {/* ==================== SUB-TAB 5: SESSION LOGS ==================== */}
      {subTab === 'logs' && logState && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }} data-testid="conn-logs-panel">
          <div className="termi-info-card" style={{ gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong>{t.sessionLogs.title}</strong>
                <span className="termi-badge is-success">{t.sessionLogs.localOnlyBadge}</span>
              </div>
              <button
                type="button"
                className={isRecordingActive ? 'termi-btn-secondary' : 'termi-btn-primary'}
                data-testid="log-toggle-active-session"
                disabled={!activeSession}
                onClick={async () => {
                  if (!activeSession) {
                    setFeedback({ kind: 'error', text: t.sessionLogs.noActiveSession });
                    return;
                  }
                  const res = await window.termi.sessionLogs.setSessionLogging({
                    sessionId: activeSession.sessionId,
                    enabled: !isRecordingActive,
                    hostId: activeSession.sshContext?.connectionHostId ?? 'local',
                    hostName: activeSession.title || 'Local Session',
                  });
                  setLogState(res.state);
                  if (res.ok && res.data) {
                    void openLogFile(res.data.id);
                  } else if (!res.ok) {
                    setFeedback({ kind: 'error', text: res.error });
                  }
                }}
              >
                {isRecordingActive ? t.sessionLogs.stopActiveBtn : t.sessionLogs.recordActiveBtn}
              </button>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <input
                  type="checkbox"
                  data-testid="log-toggle-encryption"
                  checked={logState.config.encryptAtRest}
                  onChange={async (e) => {
                    const res = await window.termi.sessionLogs.updateConfig({
                      encryptAtRest: e.target.checked,
                    });
                    setLogState(res.state);
                    if (!res.ok) {
                      setFeedback({
                        kind: 'error',
                        text: res.error || t.sessionLogs.encryptFailClosedError,
                      });
                    }
                  }}
                />
                {t.sessionLogs.encryptLabel}
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                {t.sessionLogs.retentionDaysLabel}
                <input
                  type="number"
                  className="termi-input"
                  style={{ width: 64 }}
                  value={retentionDaysInput}
                  onChange={(e) => setRetentionDaysInput(e.target.value)}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                {t.sessionLogs.maxSizeMbLabel}
                <input
                  type="number"
                  className="termi-input"
                  style={{ width: 72 }}
                  value={maxSizeMbInput}
                  onChange={(e) => setMaxSizeMbInput(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="termi-btn-secondary"
                onClick={async () => {
                  const res = await window.termi.sessionLogs.updateConfig({
                    retentionDays: Number.parseInt(retentionDaysInput, 10) || 30,
                    maxTotalMb: Number.parseInt(maxSizeMbInput, 10) || 100,
                  });
                  setLogState(res.state);
                }}
              >
                {t.sessionLogs.saveConfigBtn}
              </button>
              <button
                type="button"
                className="termi-btn-secondary"
                onClick={async () => {
                  const res = await window.termi.sessionLogs.enforceRetention();
                  setLogState(res.state);
                }}
              >
                {t.sessionLogs.enforceRetentionBtn}
              </button>
              {!confirmPurge ? (
                <button
                  type="button"
                  className="termi-btn-secondary"
                  data-testid="log-purge-all-btn"
                  onClick={() => setConfirmPurge(true)}
                >
                  <Trash2 size={12} /> {t.sessionLogs.purgeAllBtn}
                </button>
              ) : (
                <button
                  type="button"
                  className="termi-btn-primary"
                  data-testid="log-confirm-purge-btn"
                  onClick={async () => {
                    const res = await window.termi.sessionLogs.clear();
                    setLogState(res.state);
                    setSelectedLogId(null);
                    setActiveLogMeta(null);
                    setActiveLogLines([]);
                    setActiveLogBookmarks([]);
                    setConfirmPurge(false);
                  }}
                >
                  {t.sessionLogs.confirmPurgeLabel}
                </button>
              )}
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                className="termi-input"
                style={{ flex: 1 }}
                data-testid="log-search-input"
                placeholder={t.sessionLogs.searchPlaceholder}
                value={logSearchQuery}
                onChange={(e) => setLogSearchQuery(e.target.value)}
              />
              <button
                type="button"
                className="termi-btn-secondary"
                data-testid="log-search-btn"
                onClick={async () => {
                  if (!logSearchQuery.trim()) {
                    setLogSearchMatches([]);
                    return;
                  }
                  const res = await window.termi.sessionLogs.search({ query: logSearchQuery.trim() });
                  setLogSearchMatches(res.matches);
                }}
              >
                <Search size={12} /> {t.sessionLogs.searchBtn}
              </button>
            </div>

            {logSearchMatches.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }} data-testid="log-search-results">
                <strong>{t.sessionLogs.searchMatchesHeading} ({logSearchMatches.length})</strong>
                {logSearchMatches.slice(0, 20).map((m, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="termi-sidebar-item"
                    style={{ textAlign: 'left', fontFamily: 'var(--termi-font-mono)', fontSize: 11.5 }}
                    onClick={() => {
                      setBookmarkLine(m.lineNumber);
                      void openLogFile(m.logId);
                    }}
                  >
                    {m.hostName} · {t.sessionLogs.linePrefix} {m.lineNumber}: {m.lineText}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: 10, flex: 1, minHeight: 220 }}>
            <div className="termi-info-card" style={{ gap: 6, overflow: 'auto' }} data-testid="log-list">
              {logState.logs.length === 0 ? (
                <span className="termi-muted-sm">{t.sessionLogs.noLogsYet}</span>
              ) : (
                logState.logs.map((meta) => (
                  <button
                    key={meta.id}
                    type="button"
                    className={`termi-sidebar-item ${selectedLogId === meta.id ? 'is-active' : ''}`}
                    style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2, padding: 8 }}
                    onClick={() => void openLogFile(meta.id)}
                  >
                    <strong style={{ fontSize: 12 }}>{meta.hostName}</strong>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {meta.encrypted && (
                        <span className="termi-badge is-success">{t.sessionLogs.encryptedBadge}</span>
                      )}
                      {meta.redactedCount > 0 && (
                        <span className="termi-badge is-warning">
                          {t.sessionLogs.redactedBadge.replace('{count}', String(meta.redactedCount))}
                        </span>
                      )}
                      <span className="termi-badge">{meta.byteSize} B</span>
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className="termi-info-card" style={{ gap: 8, overflow: 'auto' }}>
              {!activeLogMeta ? (
                <span className="termi-muted-sm">{t.sessionLogs.selectLogPrompt}</span>
              ) : (
                <>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <input
                      type="number"
                      className="termi-input"
                      style={{ width: 72 }}
                      min={1}
                      value={bookmarkLine}
                      onChange={(e) => setBookmarkLine(Number.parseInt(e.target.value, 10) || 1)}
                    />
                    <input
                      type="text"
                      className="termi-input"
                      style={{ flex: 1 }}
                      data-testid="log-bookmark-label-input"
                      placeholder={t.sessionLogs.bookmarkLabelPlaceholder}
                      value={bookmarkLabel}
                      onChange={(e) => setBookmarkLabel(e.target.value)}
                    />
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      data-testid="log-bookmark-line-btn"
                      disabled={!bookmarkLabel.trim()}
                      onClick={async () => {
                        const res = await window.termi.sessionLogs.addBookmark({
                          logId: activeLogMeta.id,
                          lineNumber: bookmarkLine,
                          label: bookmarkLabel.trim(),
                        });
                        setLogState(res.state);
                        if (res.ok) {
                          setActiveLogBookmarks((prev) => [...prev, res.data]);
                          setBookmarkLabel('');
                        }
                      }}
                    >
                      <Bookmark size={12} /> {t.sessionLogs.bookmarkLineBtn}
                    </button>
                  </div>

                  <div data-testid="log-bookmarks-list" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
                    <strong>{t.sessionLogs.bookmarksHeading}:</strong>
                    {activeLogBookmarks.length === 0 ? (
                      <span className="termi-muted-sm">{t.sessionLogs.noBookmarksYet}</span>
                    ) : (
                      activeLogBookmarks.map((b) => (
                        <span key={b.id} className="termi-badge is-success" style={{ gap: 4 }}>
                          {b.label} ({t.sessionLogs.linePrefix} {b.lineNumber})
                          <button
                            type="button"
                            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
                            onClick={async () => {
                              const res = await window.termi.sessionLogs.removeBookmark(b.id);
                              setLogState(res.state);
                              setActiveLogBookmarks((prev) => prev.filter((x) => x.id !== b.id));
                            }}
                          >
                            ×
                          </button>
                        </span>
                      ))
                    )}
                  </div>

                  <pre
                    data-testid="log-viewer-content"
                    style={{
                      margin: 0,
                      padding: 8,
                      borderRadius: 6,
                      background: 'rgba(0,0,0,0.22)',
                      fontFamily: 'var(--termi-font-mono)',
                      fontSize: 11.5,
                      overflow: 'auto',
                      maxHeight: 340,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {activeLogLines.map((l) => `${String(l.lineNumber).padStart(4, ' ')} | ${l.text}`).join('\n')}
                  </pre>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {/* ==================== SUB-TAB 6: ENCRYPTED GIT SYNC ==================== */}
      {subTab === 'sync' && (
        <Suspense fallback={<div className="termi-module-loading">Loading Git Sync...</div>}>
          <GitSyncPanel onVaultUpdated={loadAll} />
        </Suspense>
      )}

      {/* ==================== SUB-TAB 7: INFRASTRUCTURE CONNECTION HUB ==================== */}
      {subTab === 'infra' && (
        <Suspense fallback={<div className="termi-module-loading">Loading Infra Hub...</div>}>
          <InfraHubPanel />
        </Suspense>
      )}
    </div>
  );
};

export default ConnectionsView;
