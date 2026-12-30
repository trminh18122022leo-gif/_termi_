import React, { useEffect, useState } from 'react';
import { ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

export const McpApprovalModal: React.FC = () => {
  const pending = useTermiStore((s) => s.mcpGatewayState?.pendingApprovals[0] ?? null);
  const resolveApproval = useTermiStore((s) => s.resolveMcpApproval);
  const t = useI18n();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pending) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(id);
  }, [pending?.approvalId]);

  if (!pending) return null;

  const expiresMs = Date.parse(pending.expiresAt);
  const remainingSec = Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
  const riskColor =
    pending.riskLevel === 'destructive'
      ? 'var(--termi-error)'
      : pending.riskLevel === 'caution'
        ? 'var(--termi-warning)'
        : 'var(--termi-accent)';

  const handleDecision = async (decision: 'approve' | 'reject') => {
    if (busy) return;
    setBusy(true);
    try {
      await resolveApproval({
        approvalId: pending.approvalId,
        decision,
        ...(decision === 'approve'
          ? {
              approvalToken: pending.approvalToken,
              expectedCommand: pending.command,
              expectedSessionId: pending.sessionId,
            }
          : {}),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="termi-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t.mcpGateway.modalTitle}
      data-testid="mcp-approval-modal"
    >
      <div
        className="termi-palette"
        style={{ maxWidth: 580, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
            <ShieldAlert size={18} style={{ color: riskColor }} />
            <span>{t.mcpGateway.modalTitle}</span>
          </div>
          <span
            className="termi-badge"
            data-testid="mcp-approval-risk"
            style={{ borderColor: riskColor, color: riskColor }}
          >
            {t.mcpGateway.riskLevels[pending.riskLevel]}
          </span>
        </div>

        <div className="termi-muted-sm">{t.mcpGateway.modalSubtitle}</div>

        <div
          className="termi-info-card"
          style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: '6px 10px', fontSize: 12 }}
        >
          <strong>{t.mcpGateway.modalAgentLabel}</strong>
          <span>
            {pending.agentName}{' '}
            <span className="termi-badge">{t.mcpGateway.roles[pending.agentRole]}</span>
          </span>
          <strong>{t.mcpGateway.modalSessionLabel}</strong>
          <code className="termi-mono-strong">{pending.sessionId}</code>
          <strong>{t.mcpGateway.modalCwdLabel}</strong>
          <code style={{ wordBreak: 'break-all' }}>{pending.cwd}</code>
          <strong>{t.mcpGateway.modalHashLabel}</strong>
          <code data-testid="mcp-approval-hash" style={{ fontSize: 11, wordBreak: 'break-all' }}>
            {pending.approvalHash}
          </code>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>{t.mcpGateway.modalCommandLabel}</span>
          <pre
            data-testid="mcp-approval-command"
            style={{
              margin: 0,
              padding: '10px 12px',
              borderRadius: 6,
              background: 'var(--termi-bg-base)',
              border: `1px solid ${riskColor}`,
              fontFamily: 'var(--termi-font-mono)',
              fontSize: 12.5,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
              maxHeight: 160,
              overflowY: 'auto',
            }}
          >
            {pending.command}
          </pre>
          {pending.riskReasons.length > 0 && (
            <div style={{ color: riskColor, fontSize: 11.5 }}>
              {pending.riskReasons.join(' · ')}
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
            marginTop: 4,
          }}
        >
          <span className="termi-muted-sm" data-testid="mcp-approval-countdown">
            {t.mcpGateway.modalExpiresIn.replace('{sec}', String(remainingSec))}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="termi-btn-secondary"
              data-testid="btn-mcp-reject-cmd"
              disabled={busy}
              onClick={() => void handleDecision('reject')}
            >
              <XCircle size={13} /> {t.mcpGateway.rejectBtn}
            </button>
            <button
              type="button"
              className="termi-btn-primary"
              data-testid="btn-mcp-approve-cmd"
              disabled={busy}
              onClick={() => void handleDecision('approve')}
            >
              <ShieldCheck size={13} /> {t.mcpGateway.approveBtn}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
