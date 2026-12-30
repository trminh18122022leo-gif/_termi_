import React, { useEffect, useState } from 'react';
import {
  Bell,
  Bot,
  Copy,
  CornerDownLeft,
  GitCompare,
  Plug,
  Puzzle,
  RefreshCw,
  ScrollText,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type {
  ApprovalChallenge,
  AuditRecord,
  CuratedMcpTemplate,
  LocalAgentStatus,
  McpDiscoveryReport,
  McpStdioProbeResult,
  PromptTemplate,
  RemoteAiProviderConfig,
  SkillsAndPluginsReport,
  WorkflowDefinition,
} from '@termi/ecosystem';
import { useTermiStore } from '../store/useTermiStore.js';
import { ExtensionsManagerPanel } from '../components/ExtensionsManagerPanel.js';
import { McpGatewayPanel } from '../components/McpGatewayPanel.js';

export const AiHubView: React.FC = () => {
  const activeSession = useTermiStore((s) => s.getActiveSession());
  const agentSessions = useTermiStore((s) => s.agentSessions);
  const settings = useTermiStore((s) => s.settings);
  const updateSettings = useTermiStore((s) => s.updateSettings);
  const launchAgentInTab = useTermiStore((s) => s.launchAgentInTab);
  const focusSessionPane = useTermiStore((s) => s.focusSessionPane);
  const insertCommandIntoTerminal = useTermiStore((s) => s.insertCommandIntoTerminal);
  const setActiveView = useTermiStore((s) => s.setActiveView);
  const pendingMcpApprovals = useTermiStore(
    (s) => s.mcpGatewayState?.pendingApprovals.length ?? 0
  );
  const cwd = activeSession?.cwd || '';

  const [subTab, setSubTab] = useState<'agents' | 'mcp' | 'skills' | 'audit'>('agents');
  const [agents, setAgents] = useState<LocalAgentStatus[]>([]);
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [mcp, setMcp] = useState<McpDiscoveryReport | null>(null);
  const [mcpTemplates, setMcpTemplates] = useState<CuratedMcpTemplate[]>([]);
  const [mcpRegChallenge, setMcpRegChallenge] = useState<{
    template: CuratedMcpTemplate;
    challenge: ApprovalChallenge;
  } | null>(null);
  const [mcpRegFeedback, setMcpRegFeedback] = useState<string | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffData, setDiffData] = useState<{
    ok: boolean;
    repoRoot: string | null;
    diffText: string;
    truncated: boolean;
    files: Array<{ code: string; filePath: string }>;
  } | null>(null);
  const [remoteAi, setRemoteAi] = useState<RemoteAiProviderConfig | null>(null);
  const [skillsPlugins, setSkillsPlugins] = useState<SkillsAndPluginsReport | null>(null);
  const [auditRecords, setAuditRecords] = useState<AuditRecord[]>([]);
  const [probeChallenge, setProbeChallenge] = useState<{
    serverName: string;
    command: string;
    args: string[];
    challenge: ApprovalChallenge;
  } | null>(null);
  const [probeResult, setProbeResult] = useState<McpStdioProbeResult | null>(null);
  const [remoteEndpoint, setRemoteEndpoint] = useState('https://api.openai.com/v1/chat/completions');
  const [remoteModel, setRemoteModel] = useState('gpt-4o-mini');
  const [remoteKeyInput, setRemoteKeyInput] = useState('');
  const [remoteFeedback, setRemoteFeedback] = useState<string | null>(null);

  const [draftGoal, setDraftGoal] = useState('');
  const [draftResult, setDraftResult] = useState<{
    sourceLabel: string;
    draft: WorkflowDefinition;
    reviewNote: string;
  } | null>(null);

  const load = async (force = false) => {
    const [res, tplRes] = await Promise.all([
      window.termi.ecosystem.ai.overview(cwd, force),
      window.termi.ecosystem.ai.mcpListTemplates(),
    ]);
    setAgents(res.agents);
    setPrompts(res.prompts);
    setMcp(res.mcp);
    setMcpTemplates(tplRes.templates);
    setRemoteAi(res.remoteAi);
    setRemoteEndpoint(res.remoteAi.endpointUrl);
    setRemoteModel(res.remoteAi.model);
    setSkillsPlugins(res.skillsAndPlugins);
    setAuditRecords(res.auditRecords);
  };

  const loadGitDiff = async () => {
    const res = await window.termi.ecosystem.identity.gitDiff(cwd);
    setDiffData(res);
  };

  useEffect(() => {
    void load();
  }, [cwd]);

  return (
    <div className="termi-module-view" data-testid="view-ai-hub">
      <div className="termi-module-header">
        <div>
          <h2 className="termi-module-title">AI Hub, MCP & Integrations</h2>
          <p className="termi-module-sub">
            Local CLI agent discovery & launching, offline prompt library, read-only MCP config inspection, and capability-based Skills/Plugins. Zero background uploads or fabricated usage metrics.
          </p>
        </div>
        <div className="termi-segmented">
          <button type="button" className={`termi-seg-btn ${subTab === 'agents' ? 'is-active' : ''}`} onClick={() => setSubTab('agents')}>
            <Bot size={13} /> Agents & Prompts
          </button>
          <button
            type="button"
            className={`termi-seg-btn ${subTab === 'mcp' ? 'is-active' : ''}`}
            data-testid="ai-subtab-mcp"
            onClick={() => setSubTab('mcp')}
          >
            <Plug size={13} /> MCP ({mcp?.servers.length ?? 0})
            {pendingMcpApprovals > 0 && (
              <span className="termi-badge is-error" style={{ marginLeft: 4 }}>
                {pendingMcpApprovals}
              </span>
            )}
          </button>
          <button type="button" className={`termi-seg-btn ${subTab === 'skills' ? 'is-active' : ''}`} onClick={() => setSubTab('skills')}>
            <Puzzle size={13} /> Local Skills
          </button>
          <button type="button" className={`termi-seg-btn ${subTab === 'audit' ? 'is-active' : ''}`} onClick={() => setSubTab('audit')}>
            <ScrollText size={13} /> Audit ({auditRecords.length})
          </button>
        </div>
      </div>

      {subTab === 'agents' && (
        <div className="termi-detail-stack">
          <div className="termi-info-card" data-testid="ai-cockpit-strip">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Bot size={14} /> Multi-Agent Cockpit ({Object.keys(agentSessions).length} active)
              </strong>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.terminal.aiAgentNotifications)}
                    onChange={(e) =>
                      void updateSettings({ terminal: { aiAgentNotifications: e.target.checked } })
                    }
                  />
                  <Bell size={11} /> Desktop toast alerts (opt-in)
                </label>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  data-testid="btn-toggle-ai-git-diff"
                  onClick={() => {
                    const next = !diffOpen;
                    setDiffOpen(next);
                    if (next) void loadGitDiff();
                  }}
                >
                  <GitCompare size={12} /> {diffOpen ? 'Hide Diff Drawer' : 'Review Git Diff'}
                </button>
              </div>
            </div>
            {Object.values(agentSessions).length === 0 ? (
              <div className="termi-muted-sm">
                Launch Claude Code, Codex CLI, Gemini CLI, OpenCode, or AutoTask below to track parallel states (Running, Waiting for Approval, Completed, Error).
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {Object.values(agentSessions).map((as) => (
                  <button
                    key={as.sessionId}
                    type="button"
                    className="termi-btn-secondary"
                    onClick={() => focusSessionPane(as.sessionId)}
                  >
                    <span>{as.agentName}</span>
                    <span
                      className={`termi-badge ${
                        as.state === 'waiting-approval'
                          ? 'is-warning'
                          : as.state === 'error'
                            ? 'is-error'
                            : as.state === 'completed'
                              ? 'is-success'
                              : ''
                      }`}
                    >
                      {as.state}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {diffOpen && (
            <div className="termi-info-card" data-testid="ai-git-diff-drawer">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>
                  Workspace Git Diff Review ({diffData?.files.length ?? 0} changed file(s))
                </strong>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  style={{ height: 22, padding: '0 8px' }}
                  onClick={() => void loadGitDiff()}
                >
                  <RefreshCw size={11} /> Refresh
                </button>
              </div>
              {!diffData?.ok ? (
                <div className="termi-muted-sm">Current working directory is not inside a Git repository.</div>
              ) : (
                <>
                  {diffData.files.length > 0 && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {diffData.files.map((f, i) => (
                        <span key={i} className="termi-kbd">
                          {f.code} {f.filePath}
                        </span>
                      ))}
                    </div>
                  )}
                  <pre className="termi-diff-viewer">
                    {(diffData.diffText || 'No unstaged unified diff changes.').split('\n').map((line, i) => (
                      <div
                        key={i}
                        className={
                          line.startsWith('+') && !line.startsWith('+++')
                            ? 'termi-diff-add'
                            : line.startsWith('-') && !line.startsWith('---')
                              ? 'termi-diff-del'
                              : line.startsWith('@@')
                                ? 'termi-diff-hunk'
                                : ''
                        }
                      >
                        {line}
                      </div>
                    ))}
                  </pre>
                </>
              )}
            </div>
          )}

          <div className="termi-info-card" data-testid="remote-ai-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <strong>Opt-In Remote AI Provider ({remoteAi?.protectionBackend ?? 'safeStorage'})</strong>
              <span className={`termi-badge ${remoteAi?.enabled ? 'is-success' : ''}`}>
                {remoteAi?.enabled ? 'Opt-In Active' : 'Disabled by Default'}
              </span>
            </div>
            <div className="termi-muted-sm">
              {remoteAi?.privacyNote ??
                'Remote AI requests are disabled by default. Termi never automatically sends terminal history, files, environment variables, or credentials.'}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
              <input
                type="text"
                className="termi-input"
                style={{ flex: 2, minWidth: 200 }}
                aria-label="Remote AI HTTPS endpoint"
                value={remoteEndpoint}
                onChange={(e) => setRemoteEndpoint(e.target.value)}
              />
              <input
                type="text"
                className="termi-input"
                style={{ width: 140 }}
                aria-label="Remote AI model"
                value={remoteModel}
                onChange={(e) => setRemoteModel(e.target.value)}
              />
              <input
                type="password"
                className="termi-input"
                style={{ width: 160 }}
                placeholder={remoteAi?.hasStoredApiKey ? 'Key stored in safeStorage' : 'API key (optional)'}
                value={remoteKeyInput}
                onChange={(e) => setRemoteKeyInput(e.target.value)}
              />
              <button
                type="button"
                className="termi-btn-secondary"
                onClick={async () => {
                  const res = await window.termi.ecosystem.ai.remoteConfigure({
                    enabled: !(remoteAi?.enabled ?? false),
                    endpointUrl: remoteEndpoint,
                    model: remoteModel,
                    apiKey: remoteKeyInput || undefined,
                  });
                  setRemoteAi(res.status);
                  setRemoteKeyInput('');
                  setRemoteFeedback(res.ok ? `Saved (${res.status.enabled ? 'Enabled' : 'Disabled'}).` : res.error ?? 'Failed');
                }}
              >
                {remoteAi?.enabled ? 'Disable' : 'Save & Enable'}
              </button>
              {remoteAi?.hasStoredApiKey && (
                <button
                  type="button"
                  className="termi-btn-secondary"
                  onClick={async () => {
                    const st = await window.termi.ecosystem.ai.remoteClearKey();
                    setRemoteAi(st);
                    setRemoteFeedback('Stored API key cleared.');
                  }}
                >
                  Clear Key
                </button>
              )}
            </div>
            {remoteFeedback && <div className="termi-muted-sm">{remoteFeedback}</div>}
          </div>

          <div className="termi-setting-group">
            <h4 className="termi-setting-group-title">
              Discovered Local CLI Agents ({agents.filter((a) => a.installed).length}/{agents.length})
            </h4>
            <div className="termi-runtime-grid">
              {agents.map((ag) => (
                <div key={ag.id} className="termi-metric-tile" style={{ gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600 }}>{ag.name}</span>
                    <span className={`termi-badge ${ag.installed ? 'is-success' : ''}`}>
                      {ag.installed ? ag.integrationMode : 'Not installed'}
                    </span>
                  </div>
                  <span className="termi-muted-sm">{ag.version ?? ag.note}</span>
                  {ag.installed && (
                    <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        onClick={() => void launchAgentInTab(ag.id, ag.name, ag.launchCommand, cwd)}
                      >
                        <Terminal size={12} /> Launch in Cockpit
                      </button>
                      <button
                        type="button"
                        className="termi-btn-secondary"
                        onClick={() => insertCommandIntoTerminal(ag.launchCommand)}
                      >
                        <CornerDownLeft size={12} /> Insert
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="termi-setting-group">
            <h4 className="termi-setting-group-title">Offline Workflow Drafter (Requires Explicit Approval)</h4>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                className="termi-input"
                style={{ flex: 1 }}
                placeholder="Describe a task (e.g. check git status and run tests)..."
                value={draftGoal}
                onChange={(e) => setDraftGoal(e.target.value)}
              />
              <button
                type="button"
                className="termi-btn-primary"
                disabled={!draftGoal.trim()}
                onClick={async () => {
                  const res = await window.termi.ecosystem.ai.draftWorkflow(draftGoal, cwd);
                  setDraftResult(res);
                }}
              >
                <Sparkles size={12} /> Draft Workflow
              </button>
            </div>
            {draftResult && (
              <div className="termi-info-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>{draftResult.draft.name}</strong>
                  <span className="termi-badge">{draftResult.sourceLabel}</span>
                </div>
                <div className="termi-muted-sm">{draftResult.reviewNote}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="termi-btn-primary"
                    onClick={async () => {
                      await window.termi.ecosystem.workflows.save(draftResult.draft);
                      setDraftResult(null);
                      setActiveView('workflows');
                    }}
                  >
                    Save Draft to Automation Studio
                  </button>
                  <button type="button" className="termi-btn-secondary" onClick={() => setDraftResult(null)}>
                    Discard
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="termi-setting-group">
            <h4 className="termi-setting-group-title">Prompt Library ({prompts.length})</h4>
            {prompts.map((p) => (
              <div key={p.id} className="termi-setting-row">
                <div className="termi-setting-row-text">
                  <span className="termi-setting-label">{p.title}</span>
                  <span className="termi-setting-desc">{p.prompt}</span>
                </div>
                <button
                  type="button"
                  className="termi-btn-secondary"
                  onClick={() => void navigator.clipboard.writeText(p.prompt)}
                >
                  <Copy size={12} /> Copy
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'mcp' && (
        <div className="termi-detail-stack" data-testid="ai-mcp-panel">
          <McpGatewayPanel />
          {mcp && (
            <>
          <div className="termi-info-card">{mcp.securityPolicy}</div>

          <div className="termi-setting-group" data-testid="mcp-curated-templates">
            <h4 className="termi-setting-group-title">
              Curated Local MCP Templates ({mcpTemplates.length})
            </h4>
            <div className="termi-runtime-grid">
              {mcpTemplates.map((tpl) => (
                <div key={tpl.id} className="termi-metric-tile" style={{ gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{tpl.name}</strong>
                    <span className="termi-badge">stdio</span>
                  </div>
                  <span className="termi-muted-sm">{tpl.description}</span>
                  <code className="termi-mono-strong" style={{ fontSize: 10.5 }}>
                    {tpl.command} {tpl.args.join(' ')}
                  </code>
                  <span className="termi-muted-sm" style={{ fontSize: 10.5 }}>
                    {tpl.securityNotice}
                  </span>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    data-testid={`btn-mcp-template-${tpl.id}`}
                    onClick={async () => {
                      const res = await window.termi.ecosystem.ai.mcpPreviewRegister({
                        projectCwd: cwd,
                        serverName: tpl.id,
                        command: tpl.command,
                        args: tpl.args,
                      });
                      if (res.ok) {
                        setMcpRegChallenge({ template: tpl, challenge: res.challenge });
                        setMcpRegFeedback(null);
                      } else {
                        setMcpRegFeedback(res.error);
                      }
                    }}
                  >
                    Add to .mcp.json (Approval)
                  </button>
                </div>
              ))}
            </div>
            {mcpRegChallenge && (
              <div className="termi-info-card" style={{ borderColor: 'var(--termi-accent)' }} data-testid="mcp-register-approval">
                <strong>Approve Registration: {mcpRegChallenge.template.name}</strong>
                <span className="termi-muted-sm">{mcpRegChallenge.challenge.preview.expectedChanges}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="termi-btn-primary"
                    onClick={async () => {
                      const res = await window.termi.ecosystem.ai.mcpApplyRegister({
                        projectCwd: cwd,
                        serverName: mcpRegChallenge.template.id,
                        command: mcpRegChallenge.template.command,
                        args: mcpRegChallenge.template.args,
                        approvalToken: mcpRegChallenge.challenge.token,
                      });
                      setMcpRegChallenge(null);
                      setMcpRegFeedback(
                        res.ok ? `Added to ${res.filePath}` : `Failed: ${res.error}`
                      );
                      void load();
                    }}
                  >
                    Approve & Write .mcp.json
                  </button>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={() => setMcpRegChallenge(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {mcpRegFeedback && <div className="termi-muted-sm">{mcpRegFeedback}</div>}
          </div>

          <div className="termi-setting-group">
            <h4 className="termi-setting-group-title">Discovered MCP Servers ({mcp.servers.length})</h4>
            {mcp.servers.length === 0 ? (
              <div className="termi-info-card">No MCP server definitions found in scanned project/user config files.</div>
            ) : (
              mcp.servers.map((srv, idx) => (
                <div key={`${srv.name}-${idx}`} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">
                      {srv.name} <span className="termi-badge">{srv.transport}</span>{' '}
                      <span className="termi-badge">{srv.scope}</span>
                    </span>
                    <span className="termi-mono-strong" style={{ fontSize: 11 }}>
                      {srv.commandOrUrl} {srv.argsPreview.join(' ')}
                    </span>
                    {srv.envVarNames.length > 0 && (
                      <span className="termi-muted-sm">
                        Env keys (values hidden): {srv.envVarNames.map((e) => e.name).join(', ')}
                      </span>
                    )}
                    {srv.securityWarnings.map((w, wi) => (
                      <span key={wi} style={{ color: 'var(--termi-warning)', fontSize: 11 }}>{w}</span>
                    ))}
                  </div>
                  {srv.transport === 'stdio' && (
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      data-testid={`btn-mcp-probe-${srv.name}`}
                      onClick={async () => {
                        setProbeResult(null);
                        const res = await window.termi.ecosystem.ai.mcpPreviewProbe({
                          serverName: srv.name,
                          command: srv.commandOrUrl,
                          args: srv.argsPreview,
                          cwd,
                        });
                        if (res.ok) {
                          setProbeChallenge({
                            serverName: srv.name,
                            command: srv.commandOrUrl,
                            args: srv.argsPreview,
                            challenge: res.challenge,
                          });
                        }
                      }}
                    >
                      Probe Tools
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {probeChallenge && (
            <div className="termi-info-card" style={{ borderColor: 'var(--termi-accent)' }} data-testid="mcp-probe-approval">
              <strong>Approve Read-Only MCP Stdio Probe: {probeChallenge.serverName}</strong>
              <span className="termi-mono-strong" style={{ fontSize: 11 }}>
                {probeChallenge.challenge.preview.executable} {probeChallenge.challenge.preview.args.join(' ')}
              </span>
              <span className="termi-muted-sm">{probeChallenge.challenge.preview.expectedChanges}</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="termi-btn-primary"
                  data-testid="btn-mcp-probe-confirm"
                  onClick={async () => {
                    const res = await window.termi.ecosystem.ai.mcpExecuteProbe({
                      serverName: probeChallenge.serverName,
                      command: probeChallenge.command,
                      args: probeChallenge.args,
                      cwd,
                      approvalToken: probeChallenge.challenge.token,
                    });
                    setProbeChallenge(null);
                    setProbeResult(res);
                    void load();
                  }}
                >
                  Approve & Probe
                </button>
                <button type="button" className="termi-btn-secondary" onClick={() => setProbeChallenge(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {probeResult && (
            <div className="termi-info-card" data-testid="mcp-probe-result">
              <strong>
                MCP Probe Result ({probeResult.serverName}):{' '}
                {probeResult.ok ? `${probeResult.tools.length} tools discovered (${probeResult.elapsedMs}ms)` : `Failed — ${probeResult.error}`}
              </strong>
              {probeResult.tools.map((tool) => (
                <div key={tool.name} className="termi-muted-sm">
                  <code>{tool.name}</code> — {tool.description}
                </div>
              ))}
            </div>
          )}
            </>
          )}
        </div>
      )}

      {subTab === 'skills' && skillsPlugins && (
        <div className="termi-detail-stack" data-testid="ai-skills-panel">
          <ExtensionsManagerPanel />

          <div className="termi-setting-group">
            <h4 className="termi-setting-group-title">Reviewed Built-in Adapters ({skillsPlugins.plugins.length})</h4>
            {skillsPlugins.plugins.map((pl) => (
              <div key={pl.id} className="termi-setting-row">
                <div className="termi-setting-row-text">
                  <span className="termi-setting-label">{pl.name} v{pl.version}</span>
                  <span className="termi-setting-desc">{pl.description}</span>
                </div>
                <span className="termi-badge is-success">{pl.capabilities.join(' · ')}</span>
              </div>
            ))}
          </div>

          <div className="termi-setting-group">
            <h4 className="termi-setting-group-title">Discovered Local Skills ({skillsPlugins.skills.length})</h4>
            {skillsPlugins.skills.slice(0, 16).map((sk) => (
              <div key={sk.sourcePath} className="termi-setting-row">
                <div className="termi-setting-row-text">
                  <span className="termi-setting-label">{sk.name}</span>
                  <span className="termi-setting-desc">{sk.description}</span>
                </div>
                <span className="termi-badge">{sk.scope}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'audit' && (
        <div className="termi-detail-stack" data-testid="ai-audit-panel">
          <div className="termi-setting-group">
            <h4 className="termi-setting-group-title">Execution Audit Log (Redacted)</h4>
            {auditRecords.length === 0 ? (
              <div className="termi-info-card">No state-changing ecosystem operations recorded in this session yet.</div>
            ) : (
              auditRecords.map((rec) => (
                <div key={rec.id} className="termi-setting-row">
                  <div className="termi-setting-row-text">
                    <span className="termi-setting-label">
                      [{rec.source}] {rec.action}
                    </span>
                    <span className="termi-mono-strong" style={{ fontSize: 11 }}>
                      {rec.executable} {rec.argsPreview}
                    </span>
                  </div>
                  <span className={`termi-badge ${rec.ok ? 'is-success' : 'is-error'}`}>
                    {rec.approved ? (rec.ok ? 'OK' : `Exit ${rec.exitCode ?? '-'}`) : 'Denied'}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AiHubView;
