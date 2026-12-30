import React, { useEffect, useState } from 'react';
import * as Switch from '@radix-ui/react-switch';
import {
  Check,
  Copy,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { McpAgentRole } from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

const ALL_ROLES: McpAgentRole[] = [
  'read-only',
  'create-session',
  'write-with-approval',
  'write-trusted',
];

export const McpGatewayPanel: React.FC = () => {
  const t = useI18n();
  const state = useTermiStore((s) => s.mcpGatewayState);
  const audit = useTermiStore((s) => s.mcpGatewayAudit);
  const refresh = useTermiStore((s) => s.refreshMcpGateway);
  const setEnabled = useTermiStore((s) => s.setMcpGatewayEnabled);
  const upsertAgent = useTermiStore((s) => s.upsertMcpAgent);
  const deleteAgent = useTermiStore((s) => s.deleteMcpAgent);
  const rotateToken = useTermiStore((s) => s.rotateMcpToken);
  const resolveApproval = useTermiStore((s) => s.resolveMcpApproval);
  const clearAudit = useTermiStore((s) => s.clearMcpAudit);

  const [portInput, setPortInput] = useState('0');
  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentRole, setNewAgentRole] = useState<McpAgentRole>('read-only');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (state) {
      setPortInput(String(state.configuredPort ?? 0));
    }
  }, [state?.configuredPort]);

  const handleToggle = async (checked: boolean) => {
    setBusy(true);
    try {
      const parsedPort = Math.max(0, Math.min(65535, Number.parseInt(portInput, 10) || 0));
      await setEnabled({
        enabled: checked,
        port: parsedPort,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyPort = async () => {
    if (!state) return;
    setBusy(true);
    try {
      const parsedPort = Math.max(0, Math.min(65535, Number.parseInt(portInput, 10) || 0));
      await setEnabled({
        enabled: state.enabled,
        port: parsedPort,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCopyToken = async (agentId: string, token: string) => {
    try {
      await navigator.clipboard.writeText(token);
      setCopiedId(agentId);
      setTimeout(() => setCopiedId((prev) => (prev === agentId ? null : prev)), 1500);
    } catch {
      // Ignore clipboard denial
    }
  };

  const handleAddAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newAgentName.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await upsertAgent({ name: trimmed, role: newAgentRole });
      setNewAgentName('');
      setNewAgentRole('read-only');
    } finally {
      setBusy(false);
    }
  };

  const running = Boolean(state?.running);

  return (
    <div
      className="termi-detail-stack"
      data-testid="mcp-gateway-panel"
      style={{ maxWidth: '100%', overflowX: 'hidden' }}
    >
      <div className="termi-setting-group">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h4
              className="termi-setting-group-title"
              style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}
            >
              <Shield size={14} /> {t.mcpGateway.title}
            </h4>
            <div className="termi-muted-sm" style={{ marginTop: 2 }}>
              {t.mcpGateway.subtitle}
            </div>
          </div>
          <span
            className={`termi-badge ${running ? 'is-success' : ''}`}
            data-testid="mcp-gateway-status-badge"
          >
            {running ? t.mcpGateway.statusRunning : t.mcpGateway.statusStopped}
          </span>
        </div>

        <div className="termi-setting-row">
          <div className="termi-setting-row-text">
            <span className="termi-setting-label">{t.mcpGateway.enableLabel}</span>
            <span className="termi-setting-desc">{t.mcpGateway.enableDesc}</span>
          </div>
          <Switch.Root
            className="termi-switch"
            data-testid="toggle-mcp-gateway"
            disabled={busy}
            checked={Boolean(state?.enabled)}
            onCheckedChange={(checked) => void handleToggle(checked)}
          >
            <Switch.Thumb className="termi-switch-thumb" />
          </Switch.Root>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 10,
            alignItems: 'center',
            flexWrap: 'wrap',
            fontSize: 12,
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="termi-muted-sm">{t.mcpGateway.portLabel}</span>
            <input
              type="number"
              min={0}
              max={65535}
              className="termi-input"
              data-testid="input-mcp-port"
              style={{ width: 92 }}
              value={portInput}
              placeholder="0"
              onChange={(e) => setPortInput(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="termi-btn-secondary"
            disabled={busy}
            onClick={() => void handleApplyPort()}
          >
            {t.mcpGateway.applyPortBtn}
          </button>
          {state?.endpointUrl && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="termi-muted-sm">{t.mcpGateway.endpointLabel}</span>
              <code
                className="termi-mono-strong"
                data-testid="mcp-gateway-endpoint"
                style={{ fontSize: 11.5 }}
              >
                {state.endpointUrl}
              </code>
            </span>
          )}
        </div>

        <div className="termi-setting-row">
          <div className="termi-setting-row-text">
            <span className="termi-setting-label">{t.mcpGateway.persistTokenLabel}</span>
            <span className="termi-setting-desc">
              {state && !state.safeStorageAvailable
                ? t.mcpGateway.safeStorageUnavailableNote
                : t.mcpGateway.persistTokenDesc}
            </span>
          </div>
          <Switch.Root
            className="termi-switch"
            data-testid="toggle-mcp-persist-token"
            disabled={busy || !state?.safeStorageAvailable}
            checked={Boolean(state?.persistTokenWithSafeStorage && state?.safeStorageAvailable)}
            onCheckedChange={(checked) =>
              void setEnabled({
                enabled: Boolean(state?.enabled),
                persistTokenWithSafeStorage: checked,
              })
            }
          >
            <Switch.Thumb className="termi-switch-thumb" />
          </Switch.Root>
        </div>

        <div className="termi-info-card" style={{ fontSize: 11.5 }}>
          {t.mcpGateway.securityNote}
        </div>
        {state?.lastError && (
          <div style={{ color: 'var(--termi-error)', fontSize: 12 }}>{state.lastError}</div>
        )}
      </div>

      {/* Registered Local Agents & RBAC */}
      <div className="termi-setting-group" data-testid="mcp-agents-list">
        <h4 className="termi-setting-group-title">
          {t.mcpGateway.agentsTitle} ({state?.agents.length ?? 0})
        </h4>

        <form
          onSubmit={(e) => void handleAddAgent(e)}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
        >
          <input
            type="text"
            className="termi-input"
            data-testid="input-new-agent-name"
            style={{ flex: 1, minWidth: 200 }}
            placeholder={t.mcpGateway.addAgentPlaceholder}
            value={newAgentName}
            onChange={(e) => setNewAgentName(e.target.value)}
          />
          <select
            className="termi-select"
            data-testid="select-new-agent-role"
            value={newAgentRole}
            onChange={(e) => setNewAgentRole(e.target.value as McpAgentRole)}
          >
            {ALL_ROLES.map((r) => (
              <option key={r} value={r}>
                {t.mcpGateway.roles[r]}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="termi-btn-primary"
            data-testid="btn-add-mcp-agent"
            disabled={busy || !newAgentName.trim()}
          >
            <Plus size={12} /> {t.mcpGateway.addAgentBtn}
          </button>
        </form>

        {(state?.agents ?? []).map((agent) => (
          <div
            key={agent.id}
            className="termi-setting-row"
            data-testid={`mcp-agent-row-${agent.id}`}
            style={{ flexWrap: 'wrap', gap: 8 }}
          >
            <div className="termi-setting-row-text" style={{ minWidth: 180 }}>
              <span className="termi-setting-label">
                {agent.name}{' '}
                {agent.builtIn && (
                  <span className="termi-badge">{t.mcpGateway.defaultBadge}</span>
                )}
              </span>
              <span className="termi-muted-sm" style={{ fontFamily: 'var(--termi-font-mono)' }}>
                {agent.id} · {agent.tokenPreview}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="termi-select"
                aria-label={t.mcpGateway.roleLabel}
                data-testid={`select-agent-role-${agent.id}`}
                value={agent.role}
                onChange={(e) =>
                  void upsertAgent({
                    id: agent.id,
                    name: agent.name,
                    role: e.target.value as McpAgentRole,
                  })
                }
              >
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {t.mcpGateway.roles[r]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="termi-btn-secondary"
                data-testid={`btn-copy-token-${agent.id}`}
                onClick={() => void handleCopyToken(agent.id, agent.token)}
              >
                {copiedId === agent.id ? <Check size={12} /> : <Copy size={12} />}{' '}
                {copiedId === agent.id
                  ? t.mcpGateway.copiedTokenLabel
                  : t.mcpGateway.copyTokenBtn}
              </button>
              <button
                type="button"
                className="termi-btn-secondary"
                onClick={() => void rotateToken(agent.id)}
              >
                <RotateCcw size={12} /> {t.mcpGateway.rotateTokenBtn}
              </button>
              {!agent.builtIn && (
                <button
                  type="button"
                  className="termi-btn-secondary"
                  onClick={() => void deleteAgent(agent.id)}
                >
                  <Trash2 size={12} /> {t.mcpGateway.deleteAgentBtn}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Pending Approval Queue */}
      <div className="termi-setting-group" data-testid="mcp-pending-approvals">
        <h4 className="termi-setting-group-title">
          {t.mcpGateway.pendingTitle} ({state?.pendingApprovals.length ?? 0})
        </h4>
        {(state?.pendingApprovals.length ?? 0) === 0 ? (
          <div className="termi-muted-sm">{t.mcpGateway.pendingEmpty}</div>
        ) : (
          (state?.pendingApprovals ?? []).map((p) => (
            <div key={p.approvalId} className="termi-info-card" style={{ gap: 6 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 6,
                }}
              >
                <strong>
                  {p.agentName} → <code>{p.sessionId}</code>
                </strong>
                <span className="termi-badge">{t.mcpGateway.riskLevels[p.riskLevel]}</span>
              </div>
              <code className="termi-mono-strong" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                {p.command}
              </code>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="termi-btn-primary"
                  onClick={() =>
                    void resolveApproval({
                      approvalId: p.approvalId,
                      decision: 'approve',
                      approvalToken: p.approvalToken,
                      expectedCommand: p.command,
                      expectedSessionId: p.sessionId,
                    })
                  }
                >
                  <ShieldCheck size={12} /> {t.mcpGateway.approveBtn}
                </button>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  onClick={() =>
                    void resolveApproval({ approvalId: p.approvalId, decision: 'reject' })
                  }
                >
                  <XCircle size={12} /> {t.mcpGateway.rejectBtn}
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Audit Log */}
      <div className="termi-setting-group" data-testid="mcp-gateway-audit-list">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <h4 className="termi-setting-group-title" style={{ margin: 0 }}>
            {t.mcpGateway.auditTitle} ({audit.length})
          </h4>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="termi-btn-secondary"
              onClick={() => void refresh()}
            >
              <RefreshCw size={12} /> {t.mcpGateway.refreshBtn}
            </button>
            <button
              type="button"
              className="termi-btn-secondary"
              data-testid="btn-clear-mcp-audit"
              disabled={audit.length === 0}
              onClick={() => void clearAudit()}
            >
              <Trash2 size={12} /> {t.mcpGateway.clearAuditBtn}
            </button>
          </div>
        </div>

        {audit.length === 0 ? (
          <div className="termi-muted-sm">{t.mcpGateway.auditEmpty}</div>
        ) : (
          <div style={{ width: '100%', overflowX: 'auto' }}>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 11.5,
                textAlign: 'left',
              }}
            >
              <thead>
                <tr style={{ borderBottom: '1px solid var(--termi-border)' }}>
                  <th style={{ padding: '6px 8px' }}>{t.mcpGateway.auditColTime}</th>
                  <th style={{ padding: '6px 8px' }}>{t.mcpGateway.auditColAgent}</th>
                  <th style={{ padding: '6px 8px' }}>{t.mcpGateway.auditColTool}</th>
                  <th style={{ padding: '6px 8px' }}>{t.mcpGateway.auditColSession}</th>
                  <th style={{ padding: '6px 8px' }}>{t.mcpGateway.auditColCommand}</th>
                  <th style={{ padding: '6px 8px' }}>{t.mcpGateway.auditColDecision}</th>
                  <th style={{ padding: '6px 8px' }}>{t.mcpGateway.auditColApprovedBy}</th>
                  <th style={{ padding: '6px 8px' }}>{t.mcpGateway.auditColHash}</th>
                </tr>
              </thead>
              <tbody>
                {audit.slice(0, 50).map((rec) => {
                  const decisionCls =
                    rec.permissionDecision === 'allowed' ||
                    rec.permissionDecision === 'approved'
                      ? 'is-success'
                      : 'is-error';
                  return (
                    <tr
                      key={rec.id}
                      style={{ borderBottom: '1px solid var(--termi-border-subtle)' }}
                    >
                      <td style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>
                        {rec.timestamp.slice(11, 19)}
                      </td>
                      <td style={{ padding: '5px 8px' }}>{rec.agentName}</td>
                      <td style={{ padding: '5px 8px' }}>
                        <code>{rec.tool}</code>
                      </td>
                      <td style={{ padding: '5px 8px' }}>
                        <code>{rec.sessionId ?? '—'}</code>
                      </td>
                      <td
                        style={{
                          padding: '5px 8px',
                          maxWidth: 220,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={rec.command ?? ''}
                      >
                        <code>{rec.command ?? '—'}</code>
                      </td>
                      <td style={{ padding: '5px 8px' }}>
                        <span className={`termi-badge ${decisionCls}`}>
                          {t.mcpGateway.decisions[rec.permissionDecision]}
                        </span>
                      </td>
                      <td style={{ padding: '5px 8px' }}>{rec.approvedBy ?? '—'}</td>
                      <td style={{ padding: '5px 8px' }}>
                        <code>{rec.approvalHash ? `${rec.approvalHash.slice(0, 10)}…` : '—'}</code>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
