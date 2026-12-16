import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CircleDot,
  Clock,
  Download,
  Play,
  Plus,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  WorkflowDefinition,
  WorkflowExecutionPreview,
  WorkflowRunRecord,
} from '@termi/ecosystem';
import { useTermiStore } from '../store/useTermiStore.js';

export const WorkflowsView: React.FC = () => {
  const activeSession = useTermiStore((s) => s.getActiveSession());
  const cwd = activeSession?.cwd || '';

  const [workflows, setWorkflows] = useState<WorkflowDefinition[]>([]);
  const [history, setHistory] = useState<WorkflowRunRecord[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordedCount, setRecordedCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [paramValues, setParamValues] = useState<Record<string, string>>({});

  const [preview, setPreview] = useState<WorkflowExecutionPreview | null>(null);
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<WorkflowRunRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState('');
  const [builderOpen, setBuilderOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCommand, setNewCommand] = useState('git status -sb');

  const refresh = async () => {
    const res = await window.termi.ecosystem.workflows.list();
    setWorkflows(res.workflows);
    setHistory(res.history);
    setRecording(res.recording.recording);
    setRecordedCount(res.recording.commands.length);
    if (!selectedId && res.workflows.length > 0) {
      setSelectedId(res.workflows[0].id);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const selected = workflows.find((w) => w.id === selectedId) ?? workflows[0] ?? null;

  useEffect(() => {
    if (!selected) return;
    const defaults: Record<string, string> = {};
    for (const p of selected.parameters) {
      defaults[p.name] = p.defaultValue;
    }
    setParamValues(defaults);
    setPreview(null);
    setErrorMsg(null);
  }, [selected?.id]);

  const handlePrepare = async () => {
    if (!selected) return;
    setErrorMsg(null);
    const res = await window.termi.ecosystem.workflows.prepare(selected.id, cwd, paramValues);
    if (res.ok) {
      setPreview(res.preview);
    } else {
      setErrorMsg(res.error);
    }
  };

  const handleApproveAndRun = async () => {
    if (!preview || !selected) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await window.termi.ecosystem.workflows.execute({
        workflowId: selected.id,
        cwd: preview.cwd,
        inputParams: paramValues,
        approvalToken: preview.challenge.token,
      });
      setPreview(null);
      if (res.run) {
        setLastRun(res.run);
      } else if (res.error) {
        setErrorMsg(res.error);
      }
      await refresh();
    } finally {
      setRunning(false);
    }
  };

  const handleCreateQuickWorkflow = async () => {
    const slug = `wf_${Date.now().toString(36)}`;
    const res = await window.termi.ecosystem.workflows.save({
      schemaVersion: 1,
      id: slug,
      name: newName.trim() || 'Custom Workflow',
      description: 'Created in Automation Studio Visual Builder.',
      maxConcurrency: 1,
      parameters: [],
      steps: [
        {
          id: 'step_1',
          name: 'Run Command',
          mode: 'shell',
          command: newCommand.trim() || 'git status -sb',
          dependsOn: [],
          condition: 'on-success',
          timeoutMs: 30_000,
          retries: 0,
        },
      ],
      builtIn: false,
    });
    if (res.ok && res.workflow) {
      setBuilderOpen(false);
      setNewName('');
      await refresh();
      setSelectedId(res.workflow.id);
    } else {
      setErrorMsg(res.errors.join('; '));
    }
  };

  const handleImport = async () => {
    const res = await window.termi.ecosystem.workflows.importJson(importJson);
    if (res.ok && res.workflow) {
      setImportOpen(false);
      setImportJson('');
      await refresh();
      setSelectedId(res.workflow.id);
    } else {
      setErrorMsg(res.errors.join('; '));
    }
  };

  return (
    <div className="termi-module-view" data-testid="view-workflows">
      <div className="termi-module-header">
        <div>
          <h2 className="termi-module-title">Automation Studio</h2>
          <p className="termi-module-sub">
            DAG workflow runner with explicit pre-execution approval gates, cancellation, and structured logs. Scheduled runs execute only while Termi is open (no OS background tasks registered).
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className={`termi-btn-secondary ${recording ? 'is-recording' : ''}`}
            onClick={async () => {
              if (!recording) {
                await window.termi.ecosystem.workflows.setRecording(true);
                await refresh();
              } else {
                const res = await window.termi.ecosystem.workflows.saveRecorded('Recorded Terminal Sequence');
                if (!res.ok) await window.termi.ecosystem.workflows.setRecording(false);
                await refresh();
                if (res.workflow) setSelectedId(res.workflow.id);
              }
            }}
          >
            {recording ? <Square size={12} /> : <CircleDot size={12} />}
            {recording ? `Stop & Save (${recordedCount})` : 'Record Commands'}
          </button>
          <button type="button" className="termi-btn-secondary" onClick={() => setImportOpen((v) => !v)}>
            <Upload size={12} /> Import JSON
          </button>
          <button type="button" className="termi-btn-primary" onClick={() => setBuilderOpen((v) => !v)}>
            <Plus size={12} /> New Workflow
          </button>
        </div>
      </div>

      {builderOpen && (
        <div className="termi-info-card" style={{ marginBottom: 12 }}>
          <strong>Create Workflow Step (Requires Explicit Approval Before Running)</strong>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <input
              type="text"
              className="termi-input"
              placeholder="Workflow name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              type="text"
              className="termi-input"
              style={{ flex: 1, fontFamily: 'var(--termi-font-mono)' }}
              placeholder="Shell command"
              value={newCommand}
              onChange={(e) => setNewCommand(e.target.value)}
            />
            <button type="button" className="termi-btn-primary" onClick={() => void handleCreateQuickWorkflow()}>
              Save Draft
            </button>
          </div>
        </div>
      )}

      {importOpen && (
        <div className="termi-info-card" style={{ marginBottom: 12 }}>
          <strong>Import Workflow JSON (Validated Only — Never Auto-Executed)</strong>
          <textarea
            className="termi-textarea"
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            placeholder="Paste schemaVersion: 1 workflow JSON..."
          />
          <div>
            <button type="button" className="termi-btn-primary" onClick={() => void handleImport()}>
              Validate & Import
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="termi-info-card" style={{ borderColor: 'var(--termi-error)', marginBottom: 10 }}>
          {errorMsg}
        </div>
      )}

      <div className="termi-module-split">
        <div className="termi-module-list-col">
          <div className="termi-setting-group-title">Workflows ({workflows.length})</div>
          <div className="termi-card-list">
            {workflows.map((wf) => (
              <button
                key={wf.id}
                type="button"
                data-testid={`workflow-card-${wf.id}`}
                className={`termi-list-card ${selected?.id === wf.id ? 'is-active' : ''}`}
                onClick={() => setSelectedId(wf.id)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600 }}>{wf.name}</span>
                  <span className="termi-badge">{wf.steps.length} steps</span>
                </div>
                <span className="termi-muted-sm">{wf.description}</span>
              </button>
            ))}
          </div>

          <div className="termi-setting-group-title" style={{ marginTop: 14 }}>
            Recent Runs ({history.length})
          </div>
          <div className="termi-card-list">
            {history.slice(0, 6).map((run) => (
              <button
                key={run.runId}
                type="button"
                className="termi-list-card"
                onClick={() => setLastRun(run)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 500 }}>{run.workflowName}</span>
                  <span className={`termi-badge ${run.status === 'passed' ? 'is-success' : 'is-error'}`}>
                    {run.status}
                  </span>
                </div>
                <span className="termi-muted-sm">{new Date(run.startedAt).toLocaleTimeString()}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="termi-module-detail-col">
          {selected && (
            <div className="termi-detail-stack">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>{selected.name}</h3>
                  <div className="termi-muted-sm">{selected.description}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="termi-btn-secondary"
                    onClick={async () => {
                      const res = await window.termi.ecosystem.workflows.exportJson(selected.id);
                      if (res.json) await navigator.clipboard.writeText(res.json);
                    }}
                  >
                    <Download size={12} /> Copy JSON
                  </button>
                  {!selected.builtIn && (
                    <button
                      type="button"
                      className="termi-icon-btn"
                      onClick={async () => {
                        await window.termi.ecosystem.workflows.delete(selected.id);
                        setSelectedId(null);
                        await refresh();
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="termi-btn-primary"
                    data-testid="btn-workflow-preview"
                    disabled={running}
                    onClick={() => void handlePrepare()}
                  >
                    <Play size={12} /> Preview & Approve Run
                  </button>
                </div>
              </div>

              {selected.parameters.length > 0 && (
                <div className="termi-setting-group">
                  <h4 className="termi-setting-group-title">Parameters</h4>
                  {selected.parameters.map((p) => (
                    <div key={p.name} className="termi-setting-row">
                      <span className="termi-setting-label">{p.label} ({p.type})</span>
                      <input
                        type="text"
                        className="termi-input"
                        value={paramValues[p.name] ?? ''}
                        onChange={(e) => setParamValues({ ...paramValues, [p.name]: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              )}

              <div className="termi-setting-group">
                <h4 className="termi-setting-group-title">
                  DAG Steps (Max Concurrency: {selected.maxConcurrency})
                </h4>
                {selected.steps.map((s, idx) => (
                  <div key={s.id} className="termi-setting-row">
                    <div className="termi-setting-row-text">
                      <span className="termi-setting-label">
                        {idx + 1}. {s.name}
                      </span>
                      <span className="termi-mono-strong" style={{ fontSize: 11.5 }}>
                        {s.mode === 'structured'
                          ? `${s.executable} ${(s.args ?? []).join(' ')}`
                          : s.command}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <span className="termi-badge">{s.mode}</span>
                      {s.dependsOn.length > 0 && (
                        <span className="termi-badge">after: {s.dependsOn.join(',')}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {preview && (
                <div
                  className="termi-info-card"
                  style={{ borderColor: 'var(--termi-accent)' }}
                  data-testid="workflow-approval-gate"
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <ShieldCheck size={14} style={{ color: 'var(--termi-accent)' }} />
                      Approval Required Before Execution
                    </strong>
                    <span
                      className={`termi-badge ${
                        preview.overallRisk === 'destructive'
                          ? 'is-error'
                          : preview.overallRisk === 'caution'
                            ? 'is-warning'
                            : 'is-success'
                      }`}
                    >
                      Risk: {preview.overallRisk}
                    </span>
                  </div>
                  <div className="termi-muted-sm">Working Directory: {preview.cwd}</div>
                  {preview.resolvedSteps.map((rs) => (
                    <code key={rs.stepId} className="termi-code-block">
                      [{rs.stepId}] {rs.displayCommand}
                    </code>
                  ))}
                  <div className="termi-muted-sm">{preview.safetyNotice}</div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                    <button
                      type="button"
                      className="termi-btn-primary"
                      data-testid="btn-workflow-approve-run"
                      disabled={running}
                      onClick={() => void handleApproveAndRun()}
                    >
                      Approve & Execute Now
                    </button>
                    <button
                      type="button"
                      className="termi-btn-secondary"
                      onClick={() => setPreview(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {lastRun && (
                <div className="termi-info-card" data-testid="workflow-run-output">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {lastRun.status === 'passed' ? (
                        <CheckCircle2 size={14} style={{ color: 'var(--termi-success)' }} />
                      ) : (
                        <XCircle size={14} style={{ color: 'var(--termi-error)' }} />
                      )}
                      Run {lastRun.runId} — {lastRun.status.toUpperCase()}
                    </strong>
                    <span className="termi-muted-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Clock size={11} /> {(lastRun.finishedAt ?? Date.now()) - lastRun.startedAt} ms
                    </span>
                  </div>
                  {lastRun.steps.map((st) => (
                    <div key={st.stepId} style={{ marginTop: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                        <span style={{ fontWeight: 600 }}>{st.name}</span>
                        <span className="termi-kbd">
                          {st.status} · exit {st.exitCode ?? '-'} · {st.elapsedMs}ms
                        </span>
                      </div>
                      {st.stdout && <pre className="termi-code-block">{st.stdout.trim().slice(0, 800)}</pre>}
                      {st.stderr && (
                        <pre className="termi-code-block" style={{ color: 'var(--termi-error)' }}>
                          {st.stderr.trim().slice(0, 600)}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default WorkflowsView;
