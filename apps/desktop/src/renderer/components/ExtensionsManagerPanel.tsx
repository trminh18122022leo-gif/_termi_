import React, { useEffect, useState } from 'react';
import { CheckCircle2, Package, Play, Shield, Trash2 } from 'lucide-react';
import type {
  CommunityPackPreview,
  InstalledCommunityPack,
  WasmExecutionResult,
  WasmPluginStatus,
} from '@termi/ecosystem';
import { useTermiStore } from '../store/useTermiStore.js';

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

  const refresh = async () => {
    const [pRes, wRes] = await Promise.all([
      window.termi.ecosystem.extensions.listPacks(),
      window.termi.ecosystem.extensions.listWasmPlugins(),
    ]);
    setPacks(pRes.packs);
    setWasmPlugins(wRes.plugins);
  };

  useEffect(() => {
    void refresh();
  }, []);

  return (
    <div className="termi-detail-stack" data-testid="settings-extensions-panel">
      <div className="termi-info-card">
        <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Shield size={14} /> Two-Tier Secure Extensibility (Zero JS Eval)
        </strong>
        <div className="termi-muted-sm">
          Termi NEVER executes third-party JavaScript in Node/Main or Renderer contexts.
          Tier 1 accepts declarative Zod v4 <code>.termi-pack.json</code> bundles only.
          Tier 2 executes capability-gated WebAssembly (WASM) plugins inside isolated Worker threads with strict memory &amp; timeout caps.
        </div>
      </div>

      {/* Tier 1: Declarative Community Packs */}
      <div className="termi-setting-group" data-testid="tier1-packs-section">
        <h4 className="termi-setting-group-title">
          <Package size={13} style={{ marginRight: 5 }} />
          Tier 1 — Declarative Community Packs ({packs.length} installed)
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
              setPackMsg(res.ok ? null : `Validation rejected: ${res.errors.join('; ')}`);
            }}
          >
            Validate &amp; Compute SHA-256
          </button>
          <button
            type="button"
            className="termi-btn-primary"
            data-testid="btn-install-community-pack"
            disabled={!preview?.ok}
            onClick={async () => {
              const res = await window.termi.ecosystem.extensions.installPack(packInput);
              if (res.ok && res.installed) {
                setPackMsg(`Installed "${res.installed.pack.name}" (SHA-256: ${res.installed.sha256.slice(0, 16)}…).`);
                setPreview(null);
                void refresh();
              } else {
                setPackMsg(`Install failed: ${res.errors.join('; ')}`);
              }
            }}
          >
            Install Validated Pack
          </button>
        </div>

        {preview?.ok && preview.pack && preview.sha256 && (
          <div className="termi-info-card" data-testid="community-pack-preview">
            <strong>
              {preview.pack.name} v{preview.pack.version} ({preview.pack.license})
            </strong>
            <div className="termi-muted-sm">
              SHA-256: <code>{preview.sha256}</code> · {preview.byteLength} bytes
            </div>
            <div className="termi-muted-sm">
              Themes: {preview.counts?.themes ?? 0} · Workflows: {preview.counts?.workflows ?? 0} · CLI Specs: {preview.counts?.cliSpecs ?? 0} · Snippets: {preview.counts?.snippets ?? 0} · Skills: {preview.counts?.skills ?? 0}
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
              aria-label={`Uninstall ${item.pack.name}`}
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
          Tier 2 — Capability-Gated WASM Sandbox Plugins ({wasmPlugins.length})
        </h4>
        {wasmPlugins.map((pl) => (
          <div key={pl.manifest.id} className="termi-info-card" style={{ gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <strong>{pl.manifest.name} v{pl.manifest.version}</strong>
              <span className={`termi-badge ${pl.approved ? 'is-success' : 'is-warning'}`}>
                {pl.approved ? 'Approved' : 'Approval Required'}
              </span>
            </div>
            <div className="termi-muted-sm">{pl.manifest.description}</div>
            <div className="termi-muted-sm" style={{ fontFamily: 'var(--termi-font-mono)', fontSize: 10.5 }}>
              Capabilities: [{pl.manifest.capabilities.join(', ')}] · MaxMem: {pl.manifest.maxMemoryPages * 64} KB · Timeout: {pl.manifest.timeoutMs} ms · Valid WASM: {pl.verifiedValidWasm ? 'YES' : 'NO'}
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
                  Approve Permissions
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
                    <Play size={11} /> Test in Sandbox
                  </button>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={async () => {
                      const res = await window.termi.ecosystem.extensions.revokeWasmPlugin(pl.manifest.id);
                      setWasmPlugins(res.plugins);
                    }}
                  >
                    Revoke
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
        {wasmResult && (
          <div className="termi-info-card" data-testid="wasm-sandbox-result">
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={13} />
              {wasmResult.ok ? wasmResult.summary : `Blocked: ${wasmResult.error}`}
            </strong>
          </div>
        )}
      </div>
    </div>
  );
};
