import React from 'react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

export const MultiLinePasteModal: React.FC = () => {
  const pending = useTermiStore((s) => s.pendingMultiLinePaste);
  const confirm = useTermiStore((s) => s.confirmMultiLinePaste);
  const cancel = useTermiStore((s) => s.cancelMultiLinePaste);
  const t = useI18n();

  if (!pending) return null;

  const lines = pending.text.split(/\r?\n/);

  return (
    <div
      className="termi-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t.modals.multiLinePasteTitle}
      data-testid="multiline-paste-modal"
      onClick={cancel}
    >
      <div
        className="termi-palette"
        style={{ maxWidth: 560, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
          <AlertTriangle size={16} style={{ color: 'var(--termi-warning)' }} />
          <span>
            {t.modals.multiLinePasteTitle} ({lines.length} lines)
          </span>
        </div>
        {(pending.strippedMarkers ?? 0) > 0 && (
          <div className="termi-badge is-warning" data-testid="badge-stripped-paste-markers">
            <ShieldAlert size={12} /> Stripped {pending.strippedMarkers} spoofed bracketed-paste escape marker(s)
          </div>
        )}
        <div className="termi-muted-sm">{t.modals.multiLinePasteDesc}</div>
        <pre
          className="termi-code-block"
          style={{
            maxHeight: 200,
            overflow: 'auto',
            margin: 0,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all',
          }}
        >
          {pending.text.slice(0, 2000)}
          {pending.text.length > 2000 ? '\n… (truncated preview)' : ''}
        </pre>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="btn-multiline-paste-cancel"
            onClick={cancel}
          >
            {t.modals.cancel}
          </button>
          <button
            type="button"
            className="termi-btn-primary"
            data-testid="btn-multiline-paste-confirm"
            onClick={confirm}
          >
            {t.modals.pasteAnyway}
          </button>
        </div>
      </div>
    </div>
  );
};

export const Osc52ReadModal: React.FC = () => {
  const pending = useTermiStore((s) => s.pendingOsc52Read);
  const approve = useTermiStore((s) => s.approveOsc52Read);
  const deny = useTermiStore((s) => s.denyOsc52Read);
  const t = useI18n();

  if (!pending) return null;

  return (
    <div
      className="termi-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t.modals.osc52ReadTitle}
      data-testid="osc52-read-modal"
      onClick={deny}
    >
      <div
        className="termi-palette"
        style={{ maxWidth: 460, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
          <ShieldAlert size={16} style={{ color: 'var(--termi-warning)' }} />
          <span>{t.modals.osc52ReadTitle}</span>
        </div>
        <div className="termi-muted-sm">{t.modals.osc52ReadDesc}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="btn-osc52-deny"
            autoFocus
            onClick={deny}
          >
            {t.modals.deny}
          </button>
          <button
            type="button"
            className="termi-btn-primary"
            data-testid="btn-osc52-allow"
            onClick={() => void approve()}
          >
            {t.modals.allowOnce}
          </button>
        </div>
      </div>
    </div>
  );
};
