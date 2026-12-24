import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { redactSensitiveText } from '@termi/shared';
import { isSensitiveEnvVarName } from '@termi/intellisense';
import type { ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type { ApprovalChallenge } from '../execution/types.js';

export interface McpToolSummary {
  name: string;
  description: string;
}

export interface McpStdioProbeResult {
  ok: boolean;
  serverName: string;
  serverInfo?: { name: string; version?: string };
  tools: McpToolSummary[];
  elapsedMs: number;
  error?: string;
}

function killProbeTree(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 2500 }, () => {});
    } catch {}
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  }
}

export const McpServerConfigSchema = z.object({
  command: z.string().min(1).max(260).optional(),
  args: z.array(z.string().max(512)).optional(),
  url: z.string().url().optional(),
  env: z.record(z.string(), z.string()).optional(),
});

export interface DiscoveredMcpServer {
  name: string;
  sourceFile: string;
  scope: 'project' | 'user';
  transport: 'stdio' | 'http' | 'unknown';
  commandOrUrl: string;
  argsPreview: string[];
  envVarNames: Array<{ name: string; sensitive: boolean }>;
  securityWarnings: string[];
}

export interface McpDiscoveryReport {
  servers: DiscoveredMcpServer[];
  scannedSources: Array<{ path: string; exists: boolean; scope: 'project' | 'user' }>;
  securityPolicy: string;
}

export interface CuratedMcpTemplate {
  id: string;
  name: string;
  description: string;
  command: string;
  args: string[];
  requiredEnvVarNames: string[];
  securityNotice: string;
}

export const CuratedMcpTemplateSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().min(1).max(80),
  description: z.string().min(1).max(240),
  command: z.string().min(1).max(120),
  args: z.array(z.string().max(200)).max(16),
  requiredEnvVarNames: z.array(z.string().max(64)).max(8),
  securityNotice: z.string().min(1).max(260),
});

export const CURATED_LOCAL_MCP_TEMPLATES: readonly CuratedMcpTemplate[] = [
  {
    id: 'filesystem',
    name: 'Local Filesystem (Scoped)',
    description: 'Read/write files strictly inside a user-approved workspace directory.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem@2025.3.28', '.'],
    requiredEnvVarNames: [],
    securityNotice: 'Pinned version. Restricts access to the active project root only.',
  },
  {
    id: 'git',
    name: 'Git Repository Inspector',
    description: 'Read status, diffs, logs, and branches from the local repository via uvx.',
    command: 'uvx',
    args: ['mcp-server-git==2025.1.14', '--repository', '.'],
    requiredEnvVarNames: [],
    securityNotice: 'Pinned version. Uses local repo only; no remote push capability.',
  },
  {
    id: 'sqlite',
    name: 'SQLite Local Database',
    description: 'Query and inspect a local SQLite database file safely.',
    command: 'uvx',
    args: ['mcp-server-sqlite==2025.1.14', '--db-path', './data.db'],
    requiredEnvVarNames: [],
    securityNotice: 'Verify database path before approving. Never point at production credentials.',
  },
  {
    id: 'memory',
    name: 'Local Knowledge Memory',
    description: 'Lightweight local graph memory persisted strictly on disk.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory@2025.3.28'],
    requiredEnvVarNames: [],
    securityNotice: 'Pinned version. Zero cloud sync; review stored entities for secrets.',
  },
];

/**
 * Local MCP Server discovery & project-scoped configuration manager.
 * Security invariants:
 * - Never exposes environment variable VALUES to renderer or logs (names + sensitivity tags only).
 * - Treats MCP server output as untrusted.
 * - Never auto-installs or auto-executes arbitrary MCP server packages.
 * - Project `.mcp.json` writes require an explicit ApprovalChallenge.
 */
export class McpManagerService {
  constructor(private readonly policy: ExecutionPolicyEngine) {}

  public listCuratedTemplates(): CuratedMcpTemplate[] {
    return CURATED_LOCAL_MCP_TEMPLATES.map((t) => CuratedMcpTemplateSchema.parse(t));
  }

  public discoverServers(projectCwd: string): McpDiscoveryReport {
    const home = os.homedir();
    const candidates: Array<{ filePath: string; scope: 'project' | 'user' }> = [
      { filePath: path.join(path.resolve(projectCwd), '.mcp.json'), scope: 'project' },
      { filePath: path.join(home, '.claude.json'), scope: 'user' },
      { filePath: path.join(home, '.cursor', 'mcp.json'), scope: 'user' },
      { filePath: path.join(home, '.gemini', 'antigravity', 'mcp_config.json'), scope: 'user' },
    ];

    const servers: DiscoveredMcpServer[] = [];
    const scannedSources: McpDiscoveryReport['scannedSources'] = [];

    for (const c of candidates) {
      const exists = fs.existsSync(c.filePath);
      scannedSources.push({ path: c.filePath, exists, scope: c.scope });
      if (!exists) continue;

      try {
        const stat = fs.statSync(c.filePath);
        if (stat.size > 512 * 1024) continue;
        const parsed = JSON.parse(fs.readFileSync(c.filePath, 'utf8')) as {
          mcpServers?: Record<string, unknown>;
        };
        if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object') continue;

        for (const [name, rawServer] of Object.entries(parsed.mcpServers)) {
          const valid = McpServerConfigSchema.safeParse(rawServer);
          if (!valid.success) continue;

          const cfg = valid.data;
          const transport: DiscoveredMcpServer['transport'] = cfg.command
            ? 'stdio'
            : cfg.url
              ? 'http'
              : 'unknown';
          const warnings: string[] = [];

          if (cfg.command && /\b(?:npx|bunx|uvx)\b/i.test(cfg.command)) {
            warnings.push('Uses ephemeral package runner (npx/uvx); verify package version pinning and provenance.');
          }
          if (cfg.url && !cfg.url.startsWith('https://') && !cfg.url.startsWith('http://127.0.0.1') && !cfg.url.startsWith('http://localhost')) {
            warnings.push('Remote non-HTTPS MCP URL detected.');
          }

          // Expose env var NAMES only — strictly mask values
          const envVarNames = Object.keys(cfg.env ?? {}).map((k) => ({
            name: k,
            sensitive: isSensitiveEnvVarName(k),
          }));

          servers.push({
            name,
            sourceFile: c.filePath,
            scope: c.scope,
            transport,
            commandOrUrl: cfg.command ?? cfg.url ?? '(unconfigured)',
            argsPreview: (cfg.args ?? []).slice(0, 8),
            envVarNames,
            securityWarnings: warnings,
          });
        }
      } catch {
        // Skip unreadable/invalid JSON silently
      }
    }

    return {
      servers,
      scannedSources,
      securityPolicy:
        'MCP servers are inspected read-only. Secret env values are never exposed to the UI, and Termi never auto-installs or auto-starts untrusted MCP packages.',
    };
  }

  public createProjectMcpRegistrationApproval(params: {
    projectCwd: string;
    serverName: string;
    command: string;
    args: string[];
  }): { ok: true; challenge: ApprovalChallenge } | { ok: false; error: string } {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(params.serverName)) {
      return { ok: false, error: 'Invalid MCP server name.' };
    }
    const targetFile = path.join(path.resolve(params.projectCwd), '.mcp.json');
    const challenge = this.policy.createApprovalChallenge({
      source: 'system-integration',
      action: `mcp:register:${params.serverName}`,
      executable: 'write-mcp-json',
      args: [targetFile, params.serverName, params.command, ...params.args],
      cwd: path.resolve(params.projectCwd),
      expectedChanges: `Adds project-scoped MCP server "${params.serverName}" to ${targetFile}. Does not auto-start the server.`,
    });
    return { ok: true, challenge };
  }

  public applyApprovedProjectMcpRegistration(params: {
    projectCwd: string;
    serverName: string;
    command: string;
    args: string[];
    approvalToken: string;
  }): { ok: boolean; filePath?: string; error?: string } {
    const targetFile = path.join(path.resolve(params.projectCwd), '.mcp.json');
    const auth = this.policy.authorizeRequest({
      id: `mcp_reg_${Date.now()}`,
      source: 'system-integration',
      action: `mcp:register:${params.serverName}`,
      executable: 'write-mcp-json',
      args: [targetFile, params.serverName, params.command, ...params.args],
      cwd: path.resolve(params.projectCwd),
      approvalToken: params.approvalToken,
    });
    if (!auth.ok) return { ok: false, error: auth.reason };

    let doc: { mcpServers: Record<string, unknown> } = { mcpServers: {} };
    if (fs.existsSync(targetFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          doc = { ...parsed, mcpServers: { ...(parsed.mcpServers ?? {}) } };
        }
      } catch {}
    }

    doc.mcpServers[params.serverName] = {
      command: params.command,
      args: params.args,
    };

    const tmp = `${targetFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
    fs.renameSync(tmp, targetFile);

    this.policy.recordAudit({
      source: 'system-integration',
      action: `mcp:register:${params.serverName}`,
      executable: 'write-mcp-json',
      args: [targetFile, params.serverName],
      cwd: path.resolve(params.projectCwd),
      riskLevel: 'caution',
      approved: true,
      ok: true,
      exitCode: 0,
      elapsedMs: 1,
    });

    return { ok: true, filePath: targetFile };
  }

  /**
   * Generates a mandatory ApprovalChallenge before spawning a local MCP stdio server
   * for a read-only `initialize` + `tools/list` probe.
   */
  public createMcpProbeApproval(params: {
    serverName: string;
    command: string;
    args: string[];
    cwd: string;
  }): { ok: true; challenge: ApprovalChallenge } | { ok: false; error: string } {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(params.serverName)) {
      return { ok: false, error: 'Invalid MCP server name.' };
    }
    const cleanCmd = params.command.trim();
    if (!cleanCmd || /[\r\n\0]/.test(cleanCmd)) {
      return { ok: false, error: 'Invalid MCP executable command.' };
    }
    const challenge = this.policy.createApprovalChallenge({
      source: 'system-integration',
      action: `mcp:probe:${params.serverName}`,
      executable: cleanCmd,
      args: params.args,
      cwd: path.resolve(params.cwd),
      expectedChanges: `Spawns "${cleanCmd}" with shell:false for a timeout-bounded read-only MCP initialize + tools/list probe, then terminates the process tree.`,
      limitationsNote: 'MCP server output is treated as untrusted data; secret environment variables are omitted from probe logs.',
    });
    return { ok: true, challenge };
  }

  /**
   * Executes an approved, timeout-bounded MCP stdio JSON-RPC probe (`initialize` + `tools/list`).
   */
  public async executeApprovedMcpStdioProbe(params: {
    serverName: string;
    command: string;
    args: string[];
    cwd: string;
    approvalToken: string;
    timeoutMs?: number;
  }): Promise<McpStdioProbeResult> {
    const startedAt = Date.now();
    const resolvedCwd = path.resolve(params.cwd);
    const auth = this.policy.authorizeRequest({
      id: `mcp_probe_${startedAt}`,
      source: 'system-integration',
      action: `mcp:probe:${params.serverName}`,
      executable: params.command.trim(),
      args: params.args,
      cwd: resolvedCwd,
      approvalToken: params.approvalToken,
    });
    if (!auth.ok) {
      return {
        ok: false,
        serverName: params.serverName,
        tools: [],
        elapsedMs: Date.now() - startedAt,
        error: auth.reason,
      };
    }

    const timeoutMs = Math.min(Math.max(params.timeoutMs ?? 5000, 1000), 15_000);
    const sanitizedEnv: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue;
      if (k.startsWith('ELECTRON_') || isSensitiveEnvVarName(k)) continue;
      sanitizedEnv[k] = v;
    }

    return new Promise<McpStdioProbeResult>((resolve) => {
      let settled = false;
      let buffer = '';
      let stderrBuf = '';
      let serverInfo: { name: string; version?: string } | undefined;
      let initializedSent = false;

      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(params.command.trim(), params.args, {
          cwd: resolvedCwd,
          env: sanitizedEnv,
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
          detached: process.platform !== 'win32',
        });
      } catch (err) {
        const msg = err instanceof Error ? redactSensitiveText(err.message) : 'Failed to spawn MCP server';
        resolve({
          ok: false,
          serverName: params.serverName,
          tools: [],
          elapsedMs: Date.now() - startedAt,
          error: msg,
        });
        return;
      }

      const finish = (result: McpStdioProbeResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (child.pid) killProbeTree(child.pid);
        try {
          child.kill();
        } catch {}

        this.policy.recordAudit({
          source: 'system-integration',
          action: `mcp:probe:${params.serverName}`,
          executable: params.command.trim(),
          args: params.args,
          cwd: resolvedCwd,
          riskLevel: 'caution',
          approved: true,
          ok: result.ok,
          exitCode: result.ok ? 0 : 1,
          elapsedMs: result.elapsedMs,
          note: result.ok ? `Discovered ${result.tools.length} tool(s)` : result.error,
        });
        resolve(result);
      };

      const timer = setTimeout(() => {
        finish({
          ok: false,
          serverName: params.serverName,
          tools: [],
          elapsedMs: Date.now() - startedAt,
          error: `MCP stdio probe timed out after ${timeoutMs}ms.`,
        });
      }, timeoutMs);

      const handleJsonLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) return;
        try {
          const msg = JSON.parse(trimmed) as {
            id?: number;
            result?: {
              serverInfo?: { name?: string; version?: string };
              tools?: Array<{ name?: string; description?: string }>;
            };
            error?: { message?: string };
          };
          if (msg.id === 1) {
            if (msg.error) {
              finish({
                ok: false,
                serverName: params.serverName,
                tools: [],
                elapsedMs: Date.now() - startedAt,
                error: redactSensitiveText(msg.error.message || 'MCP initialize error'),
              });
              return;
            }
            if (msg.result?.serverInfo?.name) {
              serverInfo = {
                name: String(msg.result.serverInfo.name).slice(0, 80),
                version: msg.result.serverInfo.version
                  ? String(msg.result.serverInfo.version).slice(0, 40)
                  : undefined,
              };
            }
            if (!initializedSent) {
              initializedSent = true;
              child.stdin?.write(
                `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`
              );
              child.stdin?.write(
                `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`
              );
            }
          } else if (msg.id === 2) {
            const rawTools = Array.isArray(msg.result?.tools) ? msg.result!.tools : [];
            const tools: McpToolSummary[] = rawTools.slice(0, 64).map((t) => ({
              name: String(t.name ?? 'unnamed').slice(0, 80),
              description: redactSensitiveText(String(t.description ?? '')).slice(0, 200),
            }));
            finish({
              ok: true,
              serverName: params.serverName,
              serverInfo,
              tools,
              elapsedMs: Date.now() - startedAt,
            });
          }
        } catch {
          // Ignore non-JSON stdout noise
        }
      };

      child.stdout?.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        if (buffer.length > 256 * 1024) {
          finish({
            ok: false,
            serverName: params.serverName,
            tools: [],
            elapsedMs: Date.now() - startedAt,
            error: 'MCP stdout exceeded 256 KB safety limit.',
          });
          return;
        }
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const l of lines) handleJsonLine(l);
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrBuf.length < 4096) stderrBuf += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        finish({
          ok: false,
          serverName: params.serverName,
          tools: [],
          elapsedMs: Date.now() - startedAt,
          error: redactSensitiveText(err.message),
        });
      });

      child.on('close', (code) => {
        finish({
          ok: false,
          serverName: params.serverName,
          tools: [],
          elapsedMs: Date.now() - startedAt,
          error: redactSensitiveText(stderrBuf.trim()) || `MCP process exited before tools/list (code ${code ?? 'null'}).`,
        });
      });

      // Kick off MCP JSON-RPC initialize handshake
      child.stdin?.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'Termi', version: '0.2.0' },
          },
        })}\n`
      );
    });
  }
}
