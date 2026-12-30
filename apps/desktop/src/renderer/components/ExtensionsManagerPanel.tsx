import React, { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Package, Play, Shield, ShieldCheck, Trash2, X } from 'lucide-react';
import { TERMI_PACK_PERMISSION_CATALOG } from '@termi/shared';
import type {
  CommunityPackPreview,
  InstalledCommunityPack,
  InstalledSignedPackSummary,
  SignedPackPreviewResult,
  TrustedPublisherRecord,
  WasmExecutionResult,
  WasmPluginStatus,
} from '@termi/ecosystem';
import { useTermiStore } from '../store/useTermiStore.js';
import { useI18n } from '../i18n/messages.js';

const SAMPLE_DECLARATIVE_PACK = JSON.stringify(
  {
    schemaVersion: 1,
    format: 'termi-pack',
    id: 'community.starter-pack',
    name: 'Dev Starter Pack (Zero-Code)',
    version: '1.0.0',
    author: 'Termi Community',
    license: 'MIT',
    description: 'Declarative zero-code pack with a parameterized snippet and CLI spec.',
    snippets: [
      {
        id: 'git-tidy',
        title: 'Git Status & Recent Log',
        description: 'Quickly inspect status and last N commits.',
        template: 'git status -sb && git log -n {{count}} --oneline',
        category: 'git',
      },
    ],
    cliSpecs: [
      {
        command: 'starter-cli',
        description: 'Sample declarative CLI completion spec',
        subcommands: [{ name: 'check', description: 'Validate local config' }],
      },
    ],
  },
  null,
  2
);

export const ExtensionsManagerPanel: React.FC = () => {
  const t = useI18n();
  const tabs = useTermiStore((s) => s.tabs);
  const activeSession = useTermiStore((s) => s.getActiveSession());
  const commandBlocks = useTermiStore((s) =>
    activeSession ? s.commandBlocks[activeSession.sessionId] ?? [] : []
  );

  const [packs, setPacks] = useState<InstalledCommunityPack[]>([]);
  const [packInput, setPackInput] = useState(SAMPLE_DECLARATIVE_PACK);
  const [preview, setPreview] = useState<CommunityPackPreview | null>(null);
  const [packMsg, setPackMsg] = useState<string | null>(null);

  const [wasmPlugins, setWasmPlugins] = useState<WasmPluginStatus[]>([]);
  const [wasmResult, setWasmResult] = useState<WasmExecutionResult | null>(null);

  // Prompt 20: Signed Plugin Packs (SDK v2 · Ed25519 Fail-Closed) & Local Trusted Publishers
  const [trustedPublishers, setTrustedPublishers] = useState<TrustedPublisherRecord[]>([]);
  const [pubLabel, setPubLabel] = useState('');
  const [pubPem, setPubPem] = useState('');
  const [pubFeedback, setPubFeedback] = useState<string | null>(null);

  const [signedPackInput, setSignedPackInput] = useState('');
  const [signedPackFeedback, setSignedPackFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [pendingApproval, setPendingApproval] = useState<SignedPackPreviewResult | null>(null);
  const [installedSignedPacks, setInstalledSignedPacks] = useState<InstalledSignedPackSummary[]>([]);
  const [signedWasmResult, setSignedWasmResult] = useState<WasmExecutionResult | null>(null);

  const refresh = async () => {
    const [pRes, wRes, pubRes, spRes] = await Promise.all([
      window.termi.ecosystem.extensions.listPacks(),
      window.termi.ecosystem.extensions.listWasmPlugins(),
      window.termi.ecosystem.extensions.listTrustedPublishers(),
      window.termi.ecosystem.extensions.listSignedPacks(),
    ]);
    setPacks(pRes.packs);
    setWasmPlugins(wRes.plugins);
    setTrustedPublishers(pubRes.publishers);
    setInstalledSignedPacks(spRes.packs);
  };

  useEffect(() => {
    void refresh();
  }, []);

  return (
    <div className="termi-detail-stack" data-testid="settings-extensions-panel">
      <div className="termi-info-card">
        <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Shield size={14} /> {t.extensions.securityTitle}
        </strong>
        <div className="termi-muted-sm">
          {t.extensions.securityDescPrefix} <code>.termi-pack.json</code> {t.extensions.securityDescMid}
          {t.extensions.securityDescSuffix ? ` ${t.extensions.securityDescSuffix}` : ''}
        </div>
      </div>

      {/* Tier 1: Declarative Community Packs */}
      <div className="termi-setting-group" data-testid="tier1-packs-section">
        <h4 className="termi-setting-group-title">
          <Package size={13} style={{ marginRight: 5 }} />
          {t.extensions.tier1Title} ({packs.length} {t.extensions.installedSuffix})
        </h4>
        <textarea
          className="termi-input"
          rows={7}
          style={{ width: '100%', fontFamily: 'var(--termi-font-mono)', fontSize: 11, resize: 'vertical' }}
          data-testid="input-community-pack-json"
          value={packInput}
          onChange={(e) => {
            setPackInput(e.target.value);
            setPreview(null);
            setPackMsg(null);
          }}
        />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="termi-btn-secondary"
            data-testid="btn-preview-community-pack"
            onClick={async () => {
              const res = await window.termi.ecosystem.extensions.previewPack(packInput);
              setPreview(res);
              setPackMsg(res.ok ? null : `${t.extensions.validationRejected} ${res.errors.join('; ')}`);
            }}
          >
            {t.extensions.validateAndHash}
          </button>
          <button
            type="button"
            className="termi-btn-primary"
            data-testid="btn-install-community-pack"
            disabled={!preview?.ok}
            onClick={async () => {
              const res = await window.termi.ecosystem.extensions.installPack(packInput);
              if (res.ok && res.installed) {
                setPackMsg(`${t.extensions.installedMsgPrefix} "${res.installed.pack.name}" (SHA-256: ${res.installed.sha256.slice(0, 16)}…).`);
                setPreview(null);
                void refresh();
              } else {
                setPackMsg(`${t.extensions.installFailed} ${res.errors.join('; ')}`);
              }
            }}
          >
            {t.extensions.installValidatedPack}
          </button>
        </div>

        {preview?.ok && preview.pack && preview.sha256 && (
          <div className="termi-info-card" data-testid="community-pack-preview">
            <strong>
              {preview.pack.name} v{preview.pack.version} ({preview.pack.license})
            </strong>
            <div className="termi-muted-sm">
              SHA-256: <code>{preview.sha256}</code> · {preview.byteLength} {t.extensions.bytesUnit}
            </div>
            <div className="termi-muted-sm">
              {t.extensions.countThemes}: {preview.counts?.themes ?? 0} · {t.extensions.countWorkflows}: {preview.counts?.workflows ?? 0} · {t.extensions.countCliSpecs}: {preview.counts?.cliSpecs ?? 0} · {t.extensions.countSnippets}: {preview.counts?.snippets ?? 0} · {t.extensions.countSkills}: {preview.counts?.skills ?? 0}
            </div>
          </div>
        )}
        {packMsg && <div className="termi-muted-sm" data-testid="community-pack-msg">{packMsg}</div>}

        {packs.map((item) => (
          <div key={item.pack.id} className="termi-setting-row">
            <div className="termi-setting-row-text">
              <span className="termi-setting-label">
                {item.pack.name} v{item.pack.version}{' '}
                <span className="termi-badge is-success">{item.pack.license}</span>
              </span>
              <span className="termi-muted-sm">
                {item.pack.description} · SHA-256 {item.sha256.slice(0, 12)}…
              </span>
            </div>
            <button
              type="button"
              className="termi-icon-btn"
              aria-label={`${t.extensions.uninstallAriaPrefix} ${item.pack.name}`}
              onClick={async () => {
                const res = await window.termi.ecosystem.extensions.uninstallPack(item.pack.id);
                setPacks(res.packs);
              }}
            >
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>

      {/* Tier 2: Sandboxed WASM Plugins */}
      <div className="termi-setting-group" data-testid="tier2-wasm-section">
        <h4 className="termi-setting-group-title">
          {t.extensions.tier2Title} ({wasmPlugins.length})
        </h4>
        {wasmPlugins.map((pl) => {
          const localized =
            t.extensions.builtinPlugins[
              pl.manifest.id as keyof typeof t.extensions.builtinPlugins
            ];
          const pluginName = localized?.name ?? pl.manifest.name;
          const pluginDesc = localized?.description ?? pl.manifest.description;
          return (
          <div key={pl.manifest.id} className="termi-info-card" style={{ gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <strong>{pluginName} v{pl.manifest.version}</strong>
              <span className={`termi-badge ${pl.approved ? 'is-success' : 'is-warning'}`}>
                {pl.approved ? t.extensions.statusApproved : t.extensions.statusApprovalRequired}
              </span>
            </div>
            <div className="termi-muted-sm">{pluginDesc}</div>
            <div className="termi-muted-sm" style={{ fontFamily: 'var(--termi-font-mono)', fontSize: 10.5 }}>
              {t.extensions.capabilitiesLabel}: [{pl.manifest.capabilities.join(', ')}] · {t.extensions.maxMemLabel}: {pl.manifest.maxMemoryPages * 64} KB · {t.extensions.timeoutLabel}: {pl.manifest.timeoutMs} ms · {t.extensions.validWasmLabel}: {pl.verifiedValidWasm ? t.extensions.yes : t.extensions.no}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {!pl.approved ? (
                <button
                  type="button"
                  className="termi-btn-primary"
                  data-testid={`btn-approve-wasm-${pl.manifest.id}`}
                  onClick={async () => {
                    const res = await window.termi.ecosystem.extensions.approveWasmPlugin(pl.manifest.id);
                    setWasmPlugins(res.plugins);
                  }}
                >
                  {t.extensions.approvePermissions}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    data-testid={`btn-run-wasm-${pl.manifest.id}`}
                    onClick={async () => {
                      const failedBlocks = commandBlocks.filter((b) => b.exitCode !== null && b.exitCode !== 0).length;
                      const res = await window.termi.ecosystem.extensions.runBuiltinWasmPlugin({
                        pluginId: pl.manifest.id,
                        activeTabs: tabs.length,
                        lastExitCode: activeSession?.exitCode ?? 0,
                        failedBlocks,
                      });
                      setWasmResult(res);
                    }}
                  >
                    <Play size={11} /> {t.extensions.testInSandbox}
                  </button>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={async () => {
                      const res = await window.termi.ecosystem.extensions.revokeWasmPlugin(pl.manifest.id);
                      setWasmPlugins(res.plugins);
                    }}
                  >
                    {t.extensions.revoke}
                  </button>
                </>
              )}
            </div>
          </div>
          );
        })}
        {wasmResult && (
          <div className="termi-info-card" data-testid="wasm-sandbox-result">
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={13} />
              {wasmResult.ok ? wasmResult.summary : `${t.extensions.blockedPrefix} ${wasmResult.error}`}
            </strong>
          </div>
        )}
      </div>

      {/* Prompt 20: Signed Plugin Packs (SDK v2 · Ed25519 Fail-Closed) */}
      <div className="termi-setting-group" data-testid="signed-packs-section">
        <h4 className="termi-setting-group-title">
          <ShieldCheck size={13} style={{ marginRight: 5 }} />
          {t.extensions.signedSdk.sectionTitle}
        </h4>
        <div className="termi-muted-sm">{t.extensions.signedSdk.sectionDesc}</div>

        {/* Local Trusted Publishers */}
        <div className="termi-info-card" style={{ gap: 6 }} data-testid="trusted-publishers-card">
          <strong style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
            <KeyRound size={12} /> {t.extensions.signedSdk.publishersTitle} ({trustedPublishers.length})
          </strong>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="termi-input"
              style={{ flex: '1 1 200px' }}
              data-testid="input-trusted-publisher-label"
              placeholder={t.extensions.signedSdk.publisherLabelPlaceholder}
              value={pubLabel}
              onChange={(e) => setPubLabel(e.target.value)}
            />
          </div>
          <textarea
            className="termi-input"
            rows={3}
            style={{ width: '100%', fontFamily: 'var(--termi-font-mono)', fontSize: 10.5, resize: 'vertical' }}
            data-testid="input-trusted-publisher-pem"
            placeholder={t.extensions.signedSdk.publisherPemPlaceholder}
            value={pubPem}
            onChange={(e) => setPubPem(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="termi-btn-secondary"
              data-testid="btn-add-trusted-publisher"
              onClick={async () => {
                const res = await window.termi.ecosystem.extensions.addTrustedPublisher({
                  label: pubLabel,
                  publicKeyPem: pubPem,
                });
                setTrustedPublishers(res.publishers);
                if (res.ok) {
                  setPubLabel('');
                  setPubPem('');
                  setPubFeedback(t.extensions.signedSdk.publisherAddedMsg);
                } else {
                  setPubFeedback(`${t.extensions.signedSdk.publisherAddFailedPrefix} ${res.error}`);
                }
              }}
            >
              {t.extensions.signedSdk.addPublisherBtn}
            </button>
            {pubFeedback && (
              <span className="termi-muted-sm" data-testid="trusted-publisher-feedback">
                {pubFeedback}
              </span>
            )}
          </div>
          <div data-testid="trusted-publishers-list" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {trustedPublishers.length === 0 ? (
              <span className="termi-muted-sm">{t.extensions.signedSdk.publishersEmpty}</span>
            ) : (
              trustedPublishers.map((pub) => (
                <div key={pub.fingerprint} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">{pub.label}</span>
                    <span className="termi-muted-sm" style={{ fontFamily: 'var(--termi-font-mono)', fontSize: 10 }}>
                      {pub.fingerprint}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="termi-icon-btn"
                    data-testid={`btn-remove-trusted-publisher-${pub.fingerprint}`}
                    aria-label={`${t.extensions.signedSdk.removePublisherAriaPrefix} ${pub.label}`}
                    onClick={async () => {
                      const res = await window.termi.ecosystem.extensions.removeTrustedPublisher(pub.fingerprint);
                      setTrustedPublishers(res.publishers);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Signed Pack Verifier & Installer */}
        <textarea
          className="termi-input"
          rows={5}
          style={{ width: '100%', fontFamily: 'var(--termi-font-mono)', fontSize: 11, resize: 'vertical' }}
          data-testid="input-signed-pack-json"
          placeholder={t.extensions.signedSdk.packInputPlaceholder}
          value={signedPackInput}
          onChange={(e) => {
            setSignedPackInput(e.target.value);
            setSignedPackFeedback(null);
            setPendingApproval(null);
          }}
        />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="termi-btn-primary"
            data-testid="btn-verify-signed-pack"
            onClick={async () => {
              const res = await window.termi.ecosystem.extensions.verifySignedPack(signedPackInput);
              if (res.ok && res.approvalToken && res.pack) {
                setPendingApproval(res);
                setSignedPackFeedback(null);
              } else {
                setPendingApproval(null);
                const localized = res.code
                  ? t.extensions.signedSdk.errors[res.code]
                  : res.error;
                setSignedPackFeedback({
                  ok: false,
                  text: `${t.extensions.signedSdk.verifyRejectedPrefix} [${res.code ?? 'ERROR'}]: ${localized ?? res.error ?? ''}`,
                });
              }
            }}
          >
            {t.extensions.signedSdk.verifySignedPackBtn}
          </button>
        </div>

        {signedPackFeedback && (
          <div
            className="termi-info-card"
            data-testid="signed-pack-feedback"
            style={{ borderColor: signedPackFeedback.ok ? 'var(--termi-success)' : 'var(--termi-error)' }}
          >
            <span className="termi-muted-sm" style={{ color: signedPackFeedback.ok ? 'var(--termi-success)' : 'var(--termi-error)' }}>
              {signedPackFeedback.text}
            </span>
          </div>
        )}

        {/* Installed Signed Packs */}
        <div className="termi-info-card" style={{ gap: 6 }} data-testid="installed-signed-packs">
          <strong style={{ fontSize: 12 }}>
            {t.extensions.signedSdk.installedPacksTitle} ({installedSignedPacks.length})
          </strong>
          {installedSignedPacks.length === 0 ? (
            <span className="termi-muted-sm">{t.extensions.signedSdk.installedPacksEmpty}</span>
          ) : (
            installedSignedPacks.map((item) => (
              <div key={item.id} className="termi-setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">
                      {item.name} v{item.version}{' '}
                      <span className="termi-badge is-success">{item.trustedPublisherLabel}</span>
                    </span>
                    <span className="termi-muted-sm" style={{ fontFamily: 'var(--termi-font-mono)', fontSize: 10 }}>
                      {item.id} · {item.publisherFingerprint.slice(0, 16)}… · [{item.approvedPermissions.join(', ')}]
                    </span>
                  </div>
                  <button
                    type="button"
                    className="termi-icon-btn"
                    data-testid={`btn-uninstall-signed-pack-${item.id}`}
                    aria-label={`${t.extensions.signedSdk.uninstallSignedAriaPrefix} ${item.name}`}
                    onClick={async () => {
                      const res = await window.termi.ecosystem.extensions.uninstallSignedPack(item.id);
                      setInstalledSignedPacks(res.packs);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                {item.wasmModules.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {item.wasmModules.map((mod) => (
                      <button
                        key={mod.id}
                        type="button"
                        className="termi-btn-secondary"
                        data-testid={`btn-run-signed-wasm-${item.id}-${mod.id}`}
                        onClick={async () => {
                          const res = await window.termi.ecosystem.extensions.runSignedPackWasm({
                            packId: item.id,
                            moduleId: mod.id,
                            inputText: 'hello termi signed wasm plugin',
                            terminalOutput: 'hello termi signed wasm plugin',
                            workspaceName: activeSession?.cwd ?? 'termi',
                          });
                          setSignedWasmResult(res);
                        }}
                      >
                        <Play size={11} /> {t.extensions.signedSdk.runWasmBtn}: {mod.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
          {signedWasmResult && (
            <div className="termi-info-card" data-testid="signed-wasm-result">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <CheckCircle2 size={13} />
                {signedWasmResult.ok
                  ? signedWasmResult.summary
                  : `${t.extensions.blockedPrefix} [${signedWasmResult.errorCode ?? 'ERROR'}] ${signedWasmResult.error}`}
              </strong>
            </div>
          )}
        </div>
      </div>

      {/* Permission Approval Modal */}
      {pendingApproval?.ok && pendingApproval.pack && pendingApproval.approvalToken && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="signed-pack-permission-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.58)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            className="termi-info-card"
            style={{
              width: '100%',
              maxWidth: 540,
              maxHeight: '85vh',
              overflowY: 'auto',
              background: 'var(--termi-surface-elevated, var(--termi-surface))',
              borderColor: 'var(--termi-accent)',
              padding: 18,
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14 }}>
                <ShieldCheck size={16} /> {t.extensions.signedSdk.modalTitle}
              </strong>
              <button
                type="button"
                className="termi-icon-btn"
                aria-label={t.extensions.signedSdk.modalCancelBtn}
                onClick={() => setPendingApproval(null)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="termi-muted-sm">{t.extensions.signedSdk.modalSubtitle}</div>
            <div className="termi-info-card" style={{ gap: 4 }}>
              <strong>
                {pendingApproval.pack.name} v{pendingApproval.pack.version} ({pendingApproval.pack.license})
              </strong>
              <div className="termi-muted-sm">
                {t.extensions.signedSdk.modalPublisherLabel}:{' '}
                <strong>{pendingApproval.trustedPublisherLabel ?? pendingApproval.pack.publisher.name}</strong>
              </div>
              <div className="termi-muted-sm" style={{ fontFamily: 'var(--termi-font-mono)', fontSize: 10 }}>
                {t.extensions.signedSdk.modalFingerprintLabel}: {pendingApproval.publisherFingerprint}
              </div>
              <div className="termi-muted-sm" style={{ fontFamily: 'var(--termi-font-mono)', fontSize: 10 }}>
                {t.extensions.signedSdk.modalPackHashLabel}: {pendingApproval.packSha256}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <strong style={{ fontSize: 12 }}>{t.extensions.signedSdk.modalPermissionsHeading}</strong>
              {pendingApproval.pack.permissions.map((perm) => {
                const meta = TERMI_PACK_PERMISSION_CATALOG[perm];
                const localized = t.extensions.signedSdk.permissions[perm];
                return (
                  <div key={perm} className="termi-setting-row">
                    <div className="termi-setting-row-text">
                      <span className="termi-setting-label">
                        {localized.label} <code>{perm}</code>
                      </span>
                      <span className="termi-muted-sm">{localized.desc}</span>
                    </div>
                    <span className={`termi-badge ${meta.risk === 'sensitive' ? 'is-warning' : 'is-success'}`}>
                      {meta.risk === 'sensitive'
                        ? t.extensions.signedSdk.riskSensitive
                        : t.extensions.signedSdk.riskLow}
                    </span>
                  </div>
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
              <button
                type="button"
                className="termi-btn-secondary"
                data-testid="btn-cancel-signed-pack-approval"
                onClick={() => setPendingApproval(null)}
              >
                {t.extensions.signedSdk.modalCancelBtn}
              </button>
              <button
                type="button"
                className="termi-btn-primary"
                data-testid="btn-approve-signed-pack-install"
                onClick={async () => {
                  const res = await window.termi.ecosystem.extensions.installSignedPack({
                    rawJson: signedPackInput,
                    approvalToken: pendingApproval.approvalToken!,
                    approvedPermissions: pendingApproval.pack!.permissions,
                  });
                  setInstalledSignedPacks(res.packs);
                  setPendingApproval(null);
                  if (res.ok) {
                    setSignedPackFeedback({
                      ok: true,
                      text: `${t.extensions.signedSdk.installedSuccessPrefix} "${res.installed.name}" (${res.installed.publisherFingerprint.slice(0, 12)}…).`,
                    });
                  } else {
                    const localized = t.extensions.signedSdk.errors[res.code];
                    setSignedPackFeedback({
                      ok: false,
                      text: `${t.extensions.signedSdk.installRejectedPrefix} [${res.code}]: ${localized ?? res.error}`,
                    });
                  }
                }}
              >
                {t.extensions.signedSdk.modalApproveBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
