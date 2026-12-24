import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BookOpen,
  CornerDownLeft,
  History,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import { extractSnippetParameters, renderParameterizedSnippet } from '@termi/shared';
import type {
  CommandInspectionResult,
  CommandLibraryEntry,
  CommandTranslationResult,
  ErrorDoctorDiagnosis,
  FavoriteCommand,
  ParameterizedSnippet,
} from '@termi/ecosystem';
import { useTermiStore } from '../store/useTermiStore.js';

export const CommandsView: React.FC = () => {
  const insertCommandIntoTerminal = useTermiStore((s) => s.insertCommandIntoTerminal);
  const activeSession = useTermiStore((s) => s.getActiveSession());
  const pendingErrorDoctor = useTermiStore((s) => s.pendingErrorDoctor);
  const clearPendingErrorDoctor = useTermiStore((s) => s.clearPendingErrorDoctor);

  const [subTab, setSubTab] = useState<'library' | 'history' | 'inspector' | 'doctor' | 'favorites'>('library');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [entries, setEntries] = useState<CommandLibraryEntry[]>([]);
  const [selected, setSelected] = useState<CommandLibraryEntry | null>(null);

  const [historyQuery, setHistoryQuery] = useState('');
  const [historyStatus, setHistoryStatus] = useState<'all' | 'success' | 'failed'>('all');
  const [historyCwdOnly, setHistoryCwdOnly] = useState(false);
  const [historyMinMs, setHistoryMinMs] = useState(0);
  const [historyEntries, setHistoryEntries] = useState<
    Array<{
      command: string;
      cwd?: string;
      lastUsedAt: number;
      count: number;
      exitCode?: number | null;
      durationMs?: number;
    }>
  >([]);

  const [snippets, setSnippets] = useState<ParameterizedSnippet[]>([]);
  const [snippetParams, setSnippetParams] = useState<Record<string, Record<string, string>>>({});
  const [docsUpdateUrl, setDocsUpdateUrl] = useState('');
  const [docsUpdateSha, setDocsUpdateSha] = useState('');
  const [docsUpdateMsg, setDocsUpdateMsg] = useState<string | null>(null);

  const [inspectInput, setInspectInput] = useState('git reset --hard HEAD');
  const [inspectResult, setInspectResult] = useState<CommandInspectionResult | null>(null);
  const [translateTarget, setTranslateTarget] = useState<'pwsh' | 'bash' | 'cmd'>('pwsh');
  const [translateResult, setTranslateResult] = useState<CommandTranslationResult | null>(null);

  const [errorInput, setErrorInput] = useState('Error: EADDRINUSE: address already in use 127.0.0.1:5173');
  const [diagnosis, setDiagnosis] = useState<ErrorDoctorDiagnosis | null>(null);

  const [favorites, setFavorites] = useState<FavoriteCommand[]>([]);
  const [favTitle, setFavTitle] = useState('');
  const [favCmd, setFavCmd] = useState('');
  const [favFeedback, setFavFeedback] = useState<string | null>(null);

  useEffect(() => {
    void window.termi.ecosystem.commands.search(query, category).then((res) => {
      setEntries(res.entries);
      if (res.entries.length > 0 && (!selected || !res.entries.some((e) => e.id === selected.id))) {
        setSelected(res.entries[0]);
      }
    });
  }, [query, category]);

  useEffect(() => {
    void window.termi.ecosystem.commands.listFavorites().then((res) => setFavorites(res.favorites));
    void window.termi.ecosystem.commands.listSnippets().then((res) => setSnippets(res.snippets));
  }, []);

  useEffect(() => {
    if (!pendingErrorDoctor) return;
    setErrorInput(pendingErrorDoctor.text);
    setSubTab('doctor');
    void window.termi.ecosystem.commands
      .diagnoseError(pendingErrorDoctor.text, pendingErrorDoctor.exitCode)
      .then(setDiagnosis);
    clearPendingErrorDoctor();
  }, [pendingErrorDoctor, clearPendingErrorDoctor]);

  useEffect(() => {
    if (subTab !== 'history') return;
    void window.termi.intellisense
      .queryHistory({
        query: historyQuery,
        cwd: historyCwdOnly ? activeSession?.cwd : undefined,
        status: historyStatus,
        minDurationMs: historyMinMs,
        limit: 80,
      })
      .then((res) => setHistoryEntries(res.entries));
  }, [subTab, historyQuery, historyStatus, historyCwdOnly, historyMinMs, activeSession?.cwd]);

  const runInspectAndTranslate = async (cmdText: string, target: 'pwsh' | 'bash' | 'cmd') => {
    const [ins, tr] = await Promise.all([
      window.termi.ecosystem.commands.inspect(cmdText, activeSession?.shellKind ?? 'pwsh'),
      window.termi.ecosystem.commands.translate(cmdText, target),
    ]);
    setInspectResult(ins);
    setTranslateResult(tr);
  };

  useEffect(() => {
    if (subTab === 'inspector') {
      void runInspectAndTranslate(inspectInput, translateTarget);
    }
  }, [subTab, translateTarget]);

  const handleInspectCommand = (cmdText: string) => {
    setInspectInput(cmdText);
    setSubTab('inspector');
    void runInspectAndTranslate(cmdText, translateTarget);
  };

  const runErrorDoctor = async () => {
    const res = await window.termi.ecosystem.commands.diagnoseError(errorInput, activeSession?.exitCode);
    setDiagnosis(res);
  };

  const handleSaveFavorite = async () => {
    const res = await window.termi.ecosystem.commands.addFavorite(favTitle, favCmd);
    if (res.ok) {
      setFavTitle('');
      setFavCmd('');
      setFavFeedback('Saved to local favorites.');
      const list = await window.termi.ecosystem.commands.listFavorites();
      setFavorites(list.favorites);
    } else {
      setFavFeedback(res.error ?? 'Could not save command.');
    }
  };

  return (
    <div className="termi-module-view" data-testid="view-commands">
      <div className="termi-module-header">
        <div>
          <h2 className="termi-module-title">Command Intelligence</h2>
          <p className="termi-module-sub">
            Offline curated command reference, shell translation, risk inspection, and Error Doctor. Commands insert into the prompt and never auto-execute.
          </p>
        </div>
        <div className="termi-segmented">
          <button
            type="button"
            className={`termi-seg-btn ${subTab === 'library' ? 'is-active' : ''}`}
            onClick={() => setSubTab('library')}
          >
            <BookOpen size={13} /> Library ({entries.length})
          </button>
          <button
            type="button"
            className={`termi-seg-btn ${subTab === 'history' ? 'is-active' : ''}`}
            data-testid="commands-tab-history"
            onClick={() => setSubTab('history')}
          >
            <History size={13} /> Smart History
          </button>
          <button
            type="button"
            className={`termi-seg-btn ${subTab === 'inspector' ? 'is-active' : ''}`}
            onClick={() => setSubTab('inspector')}
          >
            <ArrowRightLeft size={13} /> Inspector & Translate
          </button>
          <button
            type="button"
            className={`termi-seg-btn ${subTab === 'doctor' ? 'is-active' : ''}`}
            onClick={() => setSubTab('doctor')}
          >
            <Stethoscope size={13} /> Error Doctor
          </button>
          <button
            type="button"
            className={`termi-seg-btn ${subTab === 'favorites' ? 'is-active' : ''}`}
            onClick={() => setSubTab('favorites')}
          >
            <Star size={13} /> Favorites ({favorites.length})
          </button>
        </div>
      </div>

      {subTab === 'library' && (
        <div className="termi-module-split">
          <div className="termi-module-list-col">
            <div style={{ display: 'flex', gap: 6 }}>
              <div className="termi-search-field" style={{ flex: 1 }}>
                <Search size={13} style={{ color: 'var(--termi-text-muted)' }} />
                <input
                  type="text"
                  placeholder="Search commands, aliases, subcommands, flags..."
                  value={query}
                  data-testid="commands-search-input"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <select
                className="termi-select"
                value={category}
                data-testid="commands-category-select"
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="all">All</option>
                <option value="git">Git</option>
                <option value="packages">Packages</option>
                <option value="languages">Languages</option>
                <option value="python">Python</option>
                <option value="containers">Containers</option>
                <option value="cloud">Cloud</option>
                <option value="database">Database</option>
                <option value="powershell">PowerShell</option>
                <option value="windows">Windows</option>
                <option value="filesystem">Filesystem</option>
                <option value="archive">Archive</option>
                <option value="network">Network</option>
                <option value="security">Security</option>
                <option value="system">System</option>
              </select>
            </div>

            <div className="termi-card-list">
              {entries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={`termi-list-card ${selected?.id === entry.id ? 'is-active' : ''}`}
                  onClick={() => setSelected(entry)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="termi-mono-strong">{entry.command}</span>
                    <span className="termi-badge">{entry.category}</span>
                  </div>
                  <span className="termi-muted-sm">{entry.summary}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="termi-module-detail-col">
            {selected ? (
              <div className="termi-detail-stack">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <h3 style={{ margin: 0, fontSize: 16 }} className="termi-mono-strong">
                        {selected.command}
                      </h3>
                      {selected.aliases.length > 0 && (
                        <span className="termi-muted-sm">
                          aliases: <span className="termi-mono-strong">{selected.aliases.join(', ')}</span>
                        </span>
                      )}
                    </div>
                    <div className="termi-muted-sm" style={{ marginTop: 2 }}>
                      {selected.summary}
                    </div>
                    {selected.compatibleShells && selected.compatibleShells.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                        {selected.compatibleShells.map((sh) => (
                          <span key={sh} className="termi-badge">
                            {sh}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="termi-badge is-success" style={{ flexShrink: 0 }}>
                    {selected.sourceLabel}
                  </span>
                </div>

                <div className="termi-info-card" style={{ whiteSpace: 'pre-wrap' }}>
                  {selected.documentation}
                </div>

                <div className="termi-setting-group">
                  <h4 className="termi-setting-group-title">
                    Curated Examples ({selected.examples.length} · Insert Only)
                  </h4>
                  {selected.examples.map((ex, idx) => (
                    <div key={idx} className="termi-setting-row">
                      <div className="termi-setting-row-text">
                        <span className="termi-mono-strong" style={{ fontSize: 12 }}>
                          {ex.command}
                        </span>
                        <span className="termi-setting-desc">{ex.description}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {ex.shells.length > 0 && ex.shells[0] !== 'any' && (
                          <span className="termi-badge">{ex.shells.join('/')}</span>
                        )}
                        {ex.riskLevel !== 'safe' && (
                          <span className={`termi-badge ${ex.riskLevel === 'destructive' ? 'is-error' : 'is-warning'}`}>
                            {ex.riskLevel}
                          </span>
                        )}
                        <button
                          type="button"
                          className="termi-btn-secondary"
                          title="Inspect flags & shell translation"
                          onClick={() => handleInspectCommand(ex.command)}
                        >
                          <ArrowRightLeft size={12} />
                        </button>
                        <button
                          type="button"
                          className="termi-btn-secondary"
                          data-testid={`btn-insert-example-${idx}`}
                          onClick={() => insertCommandIntoTerminal(ex.command)}
                        >
                          <CornerDownLeft size={12} /> Insert
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {selected.subcommands.length > 0 && (
                  <div className="termi-setting-group">
                    <h4 className="termi-setting-group-title">
                      Subcommands ({selected.subcommands.length})
                    </h4>
                    {selected.subcommands.map((sub, i) => (
                      <div key={i} className="termi-setting-row">
                        <div className="termi-setting-row-text">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span className="termi-mono-strong" style={{ fontSize: 12 }}>
                              {selected.command} {sub.name}
                            </span>
                            {sub.aliases && sub.aliases.length > 0 && (
                              <span className="termi-badge">{sub.aliases.join(', ')}</span>
                            )}
                          </div>
                          <span className="termi-setting-desc">{sub.description}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="termi-btn-secondary"
                            title="Inspect subcommand"
                            onClick={() => handleInspectCommand(`${selected.command} ${sub.name}`)}
                          >
                            <ArrowRightLeft size={12} />
                          </button>
                          <button
                            type="button"
                            className="termi-btn-secondary"
                            onClick={() => insertCommandIntoTerminal(`${selected.command} ${sub.name} `)}
                          >
                            <CornerDownLeft size={12} /> Insert
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {selected.flags.length > 0 && (
                  <div className="termi-setting-group">
                    <h4 className="termi-setting-group-title">
                      Common Flags ({selected.flags.length})
                    </h4>
                    <div className="termi-info-card">
                      {selected.flags.map((f, i) => (
                        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                          <span className="termi-mono-strong">{f.names.join(', ')}</span>
                          <span className="termi-muted-sm">{f.description}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="termi-muted-sm">Select a command to inspect its documentation.</div>
            )}
          </div>
        </div>
      )}

      {subTab === 'inspector' && (
        <div className="termi-detail-stack">
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              className="termi-input"
              style={{ flex: 1, fontFamily: 'var(--termi-font-mono)' }}
              value={inspectInput}
              onChange={(e) => setInspectInput(e.target.value)}
              placeholder="Paste any command to inspect flags, risk level, and shell translation..."
            />
            <select
              className="termi-select"
              value={translateTarget}
              onChange={(e) => setTranslateTarget(e.target.value as 'pwsh' | 'bash' | 'cmd')}
            >
              <option value="pwsh">Translate → PowerShell</option>
              <option value="bash">Translate → Bash / Zsh</option>
              <option value="cmd">Translate → CMD</option>
            </select>
            <button
              type="button"
              className="termi-btn-primary"
              onClick={() => void runInspectAndTranslate(inspectInput, translateTarget)}
            >
              Inspect
            </button>
          </div>

          {inspectResult && (
            <div className="termi-info-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="termi-mono-strong">
                  {inspectResult.commandName} {inspectResult.subcommand ?? ''}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <span className="termi-badge">{inspectResult.sourceLabel}</span>
                  <span
                    className={`termi-badge ${
                      inspectResult.riskLevel === 'destructive'
                        ? 'is-error'
                        : inspectResult.riskLevel === 'caution'
                          ? 'is-warning'
                          : 'is-success'
                    }`}
                  >
                    {inspectResult.riskLevel === 'destructive' && <ShieldAlert size={11} />}
                    Risk: {inspectResult.riskLevel}
                  </span>
                </div>
              </div>
              <div>{inspectResult.summary}</div>
              {inspectResult.riskReasons.length > 0 && (
                <div style={{ color: 'var(--termi-error)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <AlertTriangle size={13} /> {inspectResult.riskReasons.join(' · ')}
                </div>
              )}
              {inspectResult.matchedFlags.length > 0 && (
                <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {inspectResult.matchedFlags.map((f, i) => (
                    <div key={i} style={{ display: 'flex', gap: 10 }}>
                      <span className="termi-kbd">{f.flag}</span>
                      <span className="termi-muted-sm">{f.description}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {translateResult && (
            <div className="termi-info-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>Shell Translation ({translateResult.targetShell})</strong>
                {translateResult.translated && (
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={() => insertCommandIntoTerminal(translateResult.translated!)}
                  >
                    <CornerDownLeft size={12} /> Insert Translated
                  </button>
                )}
              </div>
              {translateResult.translated ? (
                <code className="termi-code-block">{translateResult.translated}</code>
              ) : (
                <div className="termi-muted-sm">No static translation available.</div>
              )}
              <div className="termi-muted-sm">{translateResult.behavioralNotes}</div>
            </div>
          )}
        </div>
      )}

      {subTab === 'doctor' && (
        <div className="termi-detail-stack">
          <textarea
            className="termi-textarea"
            value={errorInput}
            onChange={(e) => setErrorInput(e.target.value)}
            placeholder="Paste terminal error output to run offline factual diagnostics..."
          />
          <div>
            <button type="button" className="termi-btn-primary" onClick={() => void runErrorDoctor()}>
              <Stethoscope size={13} /> Diagnose Error (Offline)
            </button>
          </div>

          {diagnosis && (
            <div className="termi-info-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>{diagnosis.title}</strong>
                <span className="termi-badge is-success">{diagnosis.sourceLabel}</span>
              </div>
              <div>{diagnosis.explanation}</div>
              {diagnosis.likelyCauses.length > 0 && (
                <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
                  {diagnosis.likelyCauses.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              )}
              {diagnosis.suggestedCommands.map((s, i) => (
                <div key={i} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">{s.label}</span>
                    <span className="termi-mono-strong" style={{ fontSize: 11.5 }}>{s.command}</span>
                  </div>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={() => insertCommandIntoTerminal(s.command)}
                  >
                    <CornerDownLeft size={12} /> Insert
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'history' && (
        <div className="termi-detail-stack" data-testid="commands-history-panel">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              className="termi-input"
              style={{ flex: 1, minWidth: 200 }}
              placeholder="Search local history..."
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
            />
            <select
              className="termi-select"
              data-testid="history-status-filter"
              value={historyStatus}
              onChange={(e) => setHistoryStatus(e.target.value as 'all' | 'success' | 'failed')}
            >
              <option value="all">All Exit Status</option>
              <option value="success">Exit 0 (Success)</option>
              <option value="failed">Failed (Non-Zero)</option>
            </select>
            <select
              className="termi-select"
              value={String(historyMinMs)}
              onChange={(e) => setHistoryMinMs(Number(e.target.value) || 0)}
            >
              <option value="0">Any Duration</option>
              <option value="500">&ge; 500ms</option>
              <option value="2000">&ge; 2s</option>
              <option value="10000">&ge; 10s</option>
            </select>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={historyCwdOnly}
                onChange={(e) => setHistoryCwdOnly(e.target.checked)}
              />
              Current workspace only
            </label>
          </div>
          <div className="termi-card-list">
            {historyEntries.length === 0 ? (
              <div className="termi-info-card">
                No matching local history entries yet. Sensitive commands are never recorded.
              </div>
            ) : (
              historyEntries.map((item, idx) => (
                <div key={`${item.command}-${idx}`} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-mono-strong" style={{ fontSize: 12 }}>
                      {item.command}
                    </span>
                    <span className="termi-muted-sm">
                      {item.count}× · {item.cwd || '(any dir)'}
                      {item.durationMs !== undefined ? ` · ${item.durationMs}ms` : ''}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {item.exitCode !== undefined && item.exitCode !== null && (
                      <span className={`termi-badge ${item.exitCode === 0 ? 'is-success' : 'is-error'}`}>
                        exit {item.exitCode}
                      </span>
                    )}
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      onClick={() => insertCommandIntoTerminal(item.command)}
                    >
                      <CornerDownLeft size={12} /> Insert
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'favorites' && (
        <div className="termi-detail-stack">
          <div className="termi-info-card" data-testid="docs-update-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <RefreshCw size={13} /> Check for Command Docs Updates (Opt-In)
              </strong>
              <span className="termi-badge">HTTPS + SHA-256</span>
            </div>
            <div className="termi-muted-sm">
              Zero automatic network calls. Provide a trusted HTTPS tldr/spec bundle URL and expected SHA-256 digest to update offline docs manually.
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input
                type="text"
                className="termi-input"
                style={{ flex: 2, minWidth: 200 }}
                placeholder="https://.../tldr-termi-bundle.json"
                value={docsUpdateUrl}
                onChange={(e) => setDocsUpdateUrl(e.target.value)}
              />
              <input
                type="text"
                className="termi-input"
                style={{ width: 200, fontFamily: 'var(--termi-font-mono)' }}
                placeholder="SHA-256 (64 hex)"
                value={docsUpdateSha}
                onChange={(e) => setDocsUpdateSha(e.target.value)}
              />
              <button
                type="button"
                className="termi-btn-secondary"
                disabled={!docsUpdateUrl.trim() || !docsUpdateSha.trim()}
                onClick={async () => {
                  setDocsUpdateMsg('Verifying SHA-256 signature...');
                  const res = await window.termi.intellisense.syncSpecBundle({
                    url: docsUpdateUrl.trim(),
                    expectedSha256: docsUpdateSha.trim(),
                  });
                  setDocsUpdateMsg(
                    res.ok
                      ? `Updated ${res.bundleName} v${res.version} (${res.importedCount} specs verified).`
                      : `Rejected: ${res.error}`
                  );
                }}
              >
                Verify & Sync
              </button>
            </div>
            {docsUpdateMsg && <div className="termi-muted-sm">{docsUpdateMsg}</div>}
          </div>

          <div className="termi-setting-group" data-testid="parameterized-snippets-panel">
            <h4 className="termi-setting-group-title">
              Parameterized Command Notebook ({snippets.length})
            </h4>
            {snippets.map((snip) => {
              const params = extractSnippetParameters(snip.template);
              const values = snippetParams[snip.id] ?? {};
              const { rendered, missingParams } = renderParameterizedSnippet(snip.template, values);
              return (
                <div key={snip.id} className="termi-info-card" style={{ gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{snip.title}</strong>
                    <span className={`termi-badge ${snip.riskLevel === 'caution' ? 'is-warning' : 'is-success'}`}>
                      {snip.riskLevel}
                    </span>
                  </div>
                  <span className="termi-muted-sm">{snip.description}</span>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {params.map((p) => (
                      <input
                        key={p}
                        type="text"
                        className="termi-input"
                        style={{ width: 140, height: 26, fontSize: 11.5 }}
                        placeholder={`{{${p}}}`}
                        data-testid={`snippet-param-${snip.id}-${p}`}
                        value={values[p] ?? ''}
                        onChange={(e) =>
                          setSnippetParams((prev) => ({
                            ...prev,
                            [snip.id]: { ...(prev[snip.id] ?? {}), [p]: e.target.value },
                          }))
                        }
                      />
                    ))}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <code className="termi-mono-strong" style={{ fontSize: 11.5 }}>
                      {rendered}
                    </code>
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      data-testid={`btn-insert-snippet-${snip.id}`}
                      disabled={missingParams.length > 0}
                      onClick={() => insertCommandIntoTerminal(rendered)}
                    >
                      <CornerDownLeft size={12} /> Insert Only
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              className="termi-input"
              placeholder="Title (e.g. Short Git Status)"
              value={favTitle}
              onChange={(e) => setFavTitle(e.target.value)}
            />
            <input
              type="text"
              className="termi-input"
              style={{ flex: 1, fontFamily: 'var(--termi-font-mono)' }}
              placeholder="Command (secrets are rejected)"
              value={favCmd}
              onChange={(e) => setFavCmd(e.target.value)}
            />
            <button type="button" className="termi-btn-primary" onClick={() => void handleSaveFavorite()}>
              Save Favorite
            </button>
          </div>
          {favFeedback && <div className="termi-muted-sm">{favFeedback}</div>}

          <div className="termi-card-list">
            {favorites.length === 0 ? (
              <div className="termi-info-card">No saved favorites yet.</div>
            ) : (
              favorites.map((fav) => (
                <div key={fav.id} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">{fav.title}</span>
                    <span className="termi-mono-strong" style={{ fontSize: 11.5 }}>{fav.command}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      onClick={() => insertCommandIntoTerminal(fav.command)}
                    >
                      <CornerDownLeft size={12} /> Insert
                    </button>
                    <button
                      type="button"
                      className="termi-icon-btn"
                      aria-label="Remove Favorite"
                      onClick={async () => {
                        await window.termi.ecosystem.commands.removeFavorite(fav.id);
                        const list = await window.termi.ecosystem.commands.listFavorites();
                        setFavorites(list.favorites);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default CommandsView;
