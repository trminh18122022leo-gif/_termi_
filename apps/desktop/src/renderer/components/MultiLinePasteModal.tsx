import React from 'react';
import { AlertTriangle } from 'lucide-react';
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
