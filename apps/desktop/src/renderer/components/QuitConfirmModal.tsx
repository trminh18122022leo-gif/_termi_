import React, { useState } from 'react';
import { Power, ShieldCheck } from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

export const QuitConfirmModal: React.FC = () => {
  const pending = useTermiStore((s) => s.pendingQuitPrompt);
  const resolveQuit = useTermiStore((s) => s.resolveQuitPrompt);
  const t = useI18n();
  const [remember, setRemember] = useState(false);

  if (!pending) return null;

  return (
    <div
      className="termi-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t.modals.quitPromptTitle}
      data-testid="quit-confirm-modal"
      onClick={() => void resolveQuit('cancel', false)}
    >
      <div
        className="termi-palette"
        style={{ maxWidth: 500, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
          <Power size={16} style={{ color: 'var(--termi-accent)' }} />
          <span>{t.modals.quitPromptTitle}</span>
        </div>

        <div className="termi-muted-sm">
          {t.modals.quitPromptDesc.replace('{count}', String(pending.activeSessionCount))}
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12.5,
            cursor: 'pointer',
            userSelect: 'none',
          }}
        >
          <input
            type="checkbox"
            data-testid="checkbox-quit-remember"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          <ShieldCheck size={13} style={{ opacity: 0.7 }} />
          <span>{t.modals.quitPromptRemember}</span>
        </label>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="btn-quit-cancel"
            onClick={() => void resolveQuit('cancel', false)}
          >
            {t.modals.cancel}
          </button>
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="btn-quit-keep-bg"
            onClick={() => void resolveQuit('keep-background', remember)}
          >
            {t.modals.quitKeepBackground}
          </button>
          <button
            type="button"
            className="termi-btn-primary"
            data-testid="btn-quit-close-all"
            autoFocus
            onClick={() => void resolveQuit('quit-all', remember)}
          >
            {t.modals.quitCloseAll}
          </button>
        </div>
      </div>
    </div>
  );
};
