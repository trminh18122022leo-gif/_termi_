import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { isSensitiveEnvVarName } from '@termi/intellisense';
import type { ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type { ApprovalChallenge } from '../execution/types.js';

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
}
