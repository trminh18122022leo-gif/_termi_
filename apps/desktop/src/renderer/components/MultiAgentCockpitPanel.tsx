import React, { useMemo, useState } from 'react';
import { Bell, Bot, FolderGit2, GitCompare, Shield } from 'lucide-react';
import {
  groupSessionsByProject,
  type AgentCockpitStatus,
  type AgentStatusSnapshot,
  type Osc7501TrustMode,
} from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

interface CockpitRowItem {
  sessionId: string;
  label: string;
  cwd: string;
  status: AgentCockpitStatus;
  source: 'osc7501' | 'heuristic';
  kind?: AgentStatusSnapshot['kind'];
  progress?: number;
  message?: string;
}

function badgeClassForStatus(status: AgentCockpitStatus): string {
  if (status === 'waiting_input') return 'is-warning';
  if (status === 'error') return 'is-error';
  if (status === 'done') return 'is-success';
  return '';
}

export const MultiAgentCockpitPanel: React.FC<{
  diffOpen: boolean;
  onToggleDiff: () => void;
}> = ({ diffOpen, onToggleDiff }) => {
  const t = useI18n();
  const sessions = useTermiStore((s) => s.sessions);
  const agentSessions = useTermiStore((s) => s.agentSessions);
  const sessionAgentStatuses = useTermiStore((s) => s.sessionAgentStatuses);
  const settings = useTermiStore((s) => s.settings);
  const updateSettings = useTermiStore((s) => s.updateSettings);
  const focusSessionPane = useTermiStore((s) => s.focusSessionPane);

  const [groupByProject, setGroupByProject] = useState(true);

  const items = useMemo<CockpitRowItem[]>(() => {
    const ids = new Set<string>([
      ...Object.keys(sessionAgentStatuses),
      ...Object.keys(agentSessions),
    ]);
    const list: CockpitRowItem[] = [];
    for (const sid of ids) {
      const snap = sessionAgentStatuses[sid];
      const ag = agentSessions[sid];
      const sess = sessions[sid];
      if (!snap && !ag) continue;
      const status: AgentCockpitStatus =
        snap?.status ??
        (ag?.cockpitStatus ??
          (ag?.state === 'waiting-approval'
            ? 'waiting_input'
            : ag?.state === 'completed'
              ? 'done'
              : ag?.state === 'error'
                ? 'error'
                : ag?.state === 'running'
                  ? 'running'
                  : 'idle'));
      const source: 'osc7501' | 'heuristic' = snap?.source ?? ag?.source ?? 'heuristic';
      list.push({
        sessionId: sid,
        label: snap?.app || ag?.agentName || sess?.shellName || sid,
        cwd: sess?.cwd || ag?.cwd || '',
        status,
        source,
        kind: snap?.kind ?? ag?.kind,
        progress: snap?.progress ?? ag?.progress,
        message: snap?.message ?? snap?.title ?? ag?.lastMessage,
      });
    }
    return list;
  }, [sessions, agentSessions, sessionAgentStatuses]);

  const counts = useMemo(() => {
    const c = { running: 0, waiting_input: 0, done: 0, error: 0, idle: 0 };
    for (const it of items) c[it.status] += 1;
    return c;
  }, [items]);

  const groups = useMemo(() => {
    if (!groupByProject) {
      return [
        {
          projectKey: '__all__',
          projectName: t.cockpit.ungroupedLabel,
          projectRoot: '',
          items,
        },
      ];
    }
    return groupSessionsByProject(items);
  }, [items, groupByProject, t.cockpit.ungroupedLabel]);

  const privacyEnabled = settings.terminal.aiAgentNotificationPrivacy !== false;

  return (
    <div className="termi-info-card" data-testid="ai-cockpit-strip" style={{ gap: 10 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Bot size={14} /> {t.cockpit.title} ({items.length})
          </strong>
          <span className="termi-muted-sm">{t.cockpit.subtitle}</span>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="termi-badge">{t.cockpit.statuses.running}: {counts.running}</span>
          <span className="termi-badge is-warning">{t.cockpit.statuses.waiting_input}: {counts.waiting_input}</span>
          <span className="termi-badge is-success">{t.cockpit.statuses.done}: {counts.done}</span>
          <span className="termi-badge is-error">{t.cockpit.statuses.error}: {counts.error}</span>
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="btn-toggle-ai-git-diff"
            onClick={onToggleDiff}
          >
            <GitCompare size={12} />{' '}
            {diffOpen ? t.cockpit.hideDiffDrawer : t.cockpit.reviewGitDiff}
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          gap: 12,
          flexWrap: 'wrap',
          alignItems: 'center',
          fontSize: 11.5,
          paddingTop: 2,
          borderTop: '1px solid var(--termi-border-subtle)',
        }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <input
            type="checkbox"
            data-testid="toggle-agent-notifications"
            checked={Boolean(settings.terminal.aiAgentNotifications)}
            onChange={(e) =>
              void updateSettings({ terminal: { aiAgentNotifications: e.target.checked } })
            }
          />
          <Bell size={11} /> {t.cockpit.notifyLabel}
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 5 }} title={t.cockpit.privacyDesc}>
          <input
            type="checkbox"
            data-testid="toggle-agent-notif-privacy"
            checked={privacyEnabled}
            onChange={(e) =>
              void updateSettings({ terminal: { aiAgentNotificationPrivacy: e.target.checked } })
            }
          />
          <Shield size={11} /> {t.cockpit.privacyLabel}
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <input
            type="checkbox"
            data-testid="toggle-agent-notify-error"
            checked={settings.terminal.aiAgentNotifyOnError !== false}
            onChange={(e) =>
              void updateSettings({ terminal: { aiAgentNotifyOnError: e.target.checked } })
            }
          />
          {t.cockpit.notifyOnErrorLabel}
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <input
            type="checkbox"
            data-testid="toggle-cockpit-group-project"
            checked={groupByProject}
            onChange={(e) => setGroupByProject(e.target.checked)}
          />
          <FolderGit2 size={11} /> {t.cockpit.groupByProject}
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <span className="termi-muted-sm">{t.cockpit.trustModeLabel}:</span>
          <select
            className="termi-select"
            data-testid="select-osc7501-trust"
            value={settings.terminal.osc7501TrustMode ?? 'local-only'}
            onChange={(e) =>
              void updateSettings({
                terminal: { osc7501TrustMode: e.target.value as Osc7501TrustMode },
              })
            }
          >
            <option value="local-only">{t.cockpit.trustModes['local-only']}</option>
            <option value="allow-remote">{t.cockpit.trustModes['allow-remote']}</option>
            <option value="off">{t.cockpit.trustModes.off}</option>
          </select>
        </label>
      </div>

      {items.length === 0 ? (
        <div className="termi-muted-sm">{t.cockpit.emptyState}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {groups.map((grp) => (
            <div
              key={grp.projectKey}
              data-testid="cockpit-project-group"
              data-project-name={grp.projectName}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                padding: '8px 10px',
                borderRadius: 6,
                border: '1px solid var(--termi-border-subtle)',
                background: 'var(--termi-bg-base)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11.5,
                }}
              >
                <strong style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <FolderGit2 size={12} /> {t.cockpit.projectLabel}: {grp.projectName}
                </strong>
                {grp.projectRoot && (
                  <code className="termi-muted-sm" style={{ fontSize: 10.5 }}>
                    {grp.projectRoot}
                  </code>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {grp.items.map((row) => (
                  <div
                    key={row.sessionId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600, fontSize: 12 }}>{row.label}</span>
                      <span
                        className={`termi-badge ${badgeClassForStatus(row.status)}`}
                        data-testid={`cockpit-status-badge-${row.sessionId}`}
                        data-status={row.status}
                        data-source={row.source}
                      >
                        {t.cockpit.statuses[row.status]}
                        {row.kind ? ` · ${t.cockpit.blockKinds[row.kind]}` : ''}
                      </span>
                      <span
                        className="termi-badge"
                        data-testid={`cockpit-source-badge-${row.sessionId}`}
                        data-source={row.source}
                        style={{ opacity: row.source === 'heuristic' ? 0.85 : 1 }}
                      >
                        {t.cockpit.sources[row.source]}
                      </span>
                      {row.progress !== undefined && (
                        <span className="termi-muted-sm" style={{ fontSize: 11 }}>
                          {row.progress}%
                        </span>
                      )}
                      {row.message && (
                        <span
                          className="termi-muted-sm"
                          style={{
                            fontSize: 11,
                            maxWidth: 280,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={row.message}
                        >
                          {row.message}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                      onClick={() => focusSessionPane(row.sessionId)}
                    >
                      {t.cockpit.focusSession}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
