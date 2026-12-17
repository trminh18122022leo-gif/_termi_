import React, { useEffect, useState } from 'react';
import { Check, Code2, Copy, Wand2, X } from 'lucide-react';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

export const SettingsJsonModal: React.FC = () => {
  const open = useTermiStore((s) => s.settingsJsonOpen);
  const setOpen = useTermiStore((s) => s.setSettingsJsonOpen);
  const t = useI18n();

  const [rawJson, setRawJson] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrors([]);
    setStatusMsg(null);
    void window.termi.settings.getRawJson().then((res) => setRawJson(res.rawJson));
  }, [open]);

  if (!open) return null;

  const handleFormat = () => {
    try {
      const parsed = JSON.parse(rawJson);
      setRawJson(JSON.stringify(parsed, null, 2));
      setErrors([]);
    } catch (err) {
      setErrors([err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON']);
    }
  };

  const handleSave = async () => {
    setErrors([]);
    setStatusMsg(null);
    const res = await window.termi.settings.saveRawJson(rawJson);
    if (res.ok) {
      setStatusMsg(t.modals.savedJson);
    } else {
      setErrors(res.errors);
    }
  };

  return (
    <div
      className="termi-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t.modals.settingsJsonTitle}
      data-testid="settings-json-modal"
      onClick={() => setOpen(false)}
    >
      <div
        className="termi-settings-modal"
        style={{ maxWidth: 780, height: '78vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '14px 18px',
            borderBottom: '1px solid var(--termi-border-subtle)',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <Code2 size={15} />
              <span>{t.modals.settingsJsonTitle}</span>
            </div>
            <div className="termi-muted-sm" style={{ marginTop: 2 }}>
              {t.modals.settingsJsonDesc}
            </div>
          </div>
          <button
            type="button"
            className="termi-icon-btn"
            aria-label="Close"
            onClick={() => setOpen(false)}
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ flex: 1, padding: 14, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
          <textarea
            className="termi-textarea"
            data-testid="settings-json-textarea"
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
            spellCheck={false}
            style={{
              flex: 1,
              fontFamily: 'var(--termi-font-mono)',
              fontSize: 12,
              lineHeight: 1.45,
              resize: 'none',
            }}
          />

          {errors.length > 0 && (
            <div
              className="termi-info-card"
              data-testid="settings-json-errors"
              style={{ borderColor: 'var(--termi-error)', color: 'var(--termi-error)' }}
            >
              {errors.map((err, i) => (
                <div key={i}>{err}</div>
              ))}
            </div>
          )}

          {statusMsg && (
            <div className="termi-muted-sm" style={{ color: 'var(--termi-success)' }} data-testid="settings-json-saved">
              {statusMsg}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="termi-btn-secondary" onClick={handleFormat}>
                <Wand2 size={12} /> {t.modals.formatJson}
              </button>
              <button
                type="button"
                className="termi-btn-secondary"
                onClick={() => void navigator.clipboard.writeText(rawJson)}
              >
                <Copy size={12} /> Copy
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="termi-btn-secondary" onClick={() => setOpen(false)}>
                {t.modals.cancel}
              </button>
              <button
                type="button"
                className="termi-btn-primary"
                data-testid="btn-save-settings-json"
                onClick={() => void handleSave()}
              >
                <Check size={13} /> {t.modals.saveJson}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
