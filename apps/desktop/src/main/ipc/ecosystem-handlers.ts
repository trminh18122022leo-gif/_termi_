import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { z } from 'zod';
import { TermiPackPermissionSchema, MAX_SIGNED_PACK_BYTES } from '@termi/shared';
import type { TermiEcosystemServices } from '@termi/ecosystem';
import { isAuthorizedIpcOrigin } from '../startup-flags.js';

const ShellKindSchema = z.enum([
  'pwsh', 'powershell', 'cmd', 'git-bash', 'wsl', 'zsh', 'bash', 'fish', 'sh', 'custom',
]);
const PackageManagerIdSchema = z.enum([
  'winget', 'scoop', 'choco', 'brew', 'apt', 'dnf', 'pacman', 'mise',
]);

export function registerEcosystemIpcHandlers(deps: {
  isManagedWebContents: (wc: WebContents) => boolean;
  ecosystem: TermiEcosystemServices;
  defaultCwd: string;
  isPackaged?: boolean;
  devServerUrl?: string;
  rendererHtmlPath?: string;
}): void {
  const expectedFileOriginPrefix = deps.rendererHtmlPath
    ? pathToFileURL(path.dirname(deps.rendererHtmlPath)).href
    : 'file://';

  const validateSender = (event: IpcMainInvokeEvent): void => {
    if (!deps.isManagedWebContents(event.sender)) {
      throw new Error('Unauthorized IPC sender: unknown webContents');
    }
    const frameUrl = event.senderFrame?.url ?? '';
    if (
      !isAuthorizedIpcOrigin({
        isPackaged: deps.isPackaged ?? app.isPackaged,
        devServerUrl: deps.devServerUrl,
        expectedFileOriginPrefix,
        frameUrl,
      })
    ) {
      throw new Error(`Unauthorized IPC origin: ${frameUrl}`);
    }
  };

  const handle = <T>(
    channel: string,
    fn: (event: IpcMainInvokeEvent, rawArg: unknown) => Promise<T> | T
  ) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, rawArg) => {
      validateSender(event);
      return fn(event, rawArg);
    });
  };

  const eco = deps.ecosystem;

  // --- 3A: Command Intelligence ---
  handle('termi:eco:commands:search', (_e, arg) => {
    const req = z.object({ query: z.string().max(200).default(''), category: z.string().max(40).optional() }).parse(arg ?? {});
    return { entries: eco.commands.searchLibrary(req.query, req.category) };
  });

  handle('termi:eco:commands:inspect', (_e, arg) => {
    const req = z.object({ commandLine: z.string().max(2048), shellKind: ShellKindSchema.default('pwsh') }).parse(arg);
    return eco.commands.inspectCommand(req.commandLine, req.shellKind);
  });

  handle('termi:eco:commands:translate', (_e, arg) => {
    const req = z.object({ commandLine: z.string().max(1024), targetShell: z.enum(['pwsh', 'bash', 'cmd']) }).parse(arg);
    return eco.commands.translateCommand(req.commandLine, req.targetShell);
  });

  handle('termi:eco:commands:diagnoseError', (_e, arg) => {
    const req = z.object({ errorText: z.string().max(4000), exitCode: z.number().int().nullable().optional() }).parse(arg);
    return eco.commands.diagnoseError(req.errorText, req.exitCode);
  });

  handle('termi:eco:commands:listFavorites', () => ({
    favorites: eco.commands.listFavorites(),
  }));

  handle('termi:eco:commands:addFavorite', (_e, arg) => {
    const req = z.object({
      title: z.string().max(100),
      command: z.string().min(1).max(1024),
      tags: z.array(z.string().max(32)).max(8).optional(),
    }).parse(arg);
    return eco.commands.addFavorite(req.title, req.command, req.tags);
  });

  handle('termi:eco:commands:removeFavorite', (_e, arg) => {
    const req = z.object({ id: z.string().min(1).max(64) }).parse(arg);
    return { ok: eco.commands.removeFavorite(req.id) };
  });

  handle('termi:eco:commands:snippets', () => ({
    snippets: eco.commands.listSnippets(),
  }));

  // --- 3B: Developer Tools, Environments, Project DNA & Workspace ---
  handle('termi:eco:devtools:managers', async (_e, arg) => {
    const req = z.object({ forceRefresh: z.boolean().optional() }).parse(arg ?? {});
    return {
      managers: await eco.toolStore.discoverPackageManagers(req.forceRefresh),
      collections: eco.toolStore.getToolCollections(),
      pathDiagnostics: eco.toolStore.diagnosePath(),
    };
  });

  handle('termi:eco:devtools:listInstalled', async (_e, arg) => {
    const req = z.object({ managerId: PackageManagerIdSchema, limit: z.number().int().min(1).max(100).optional() }).parse(arg);
    return eco.toolStore.listInstalledPackages(req.managerId, req.limit);
  });

  handle('termi:eco:devtools:searchPackages', async (_e, arg) => {
    const req = z.object({ managerId: PackageManagerIdSchema, query: z.string().min(1).max(80) }).parse(arg);
    return eco.toolStore.searchPackages(req.managerId, req.query);
  });

  handle('termi:eco:devtools:previewPackageOp', async (_e, arg) => {
    const req = z.object({
      managerId: PackageManagerIdSchema,
      operation: z.enum(['install', 'upgrade', 'uninstall']),
      packageId: z.string().min(1).max(128),
      cwd: z.string().max(1024).optional(),
    }).parse(arg);
    return eco.toolStore.createPackageOperationApproval({
      ...req,
      cwd: req.cwd || deps.defaultCwd,
    });
  });

  handle('termi:eco:devtools:executePackageOp', async (_e, arg) => {
    const req = z.object({
      managerId: PackageManagerIdSchema,
      operation: z.enum(['install', 'upgrade', 'uninstall']),
      packageId: z.string().min(1).max(128),
      cwd: z.string().max(1024).optional(),
      approvalToken: z.string().min(8).max(128),
    }).parse(arg);
    return eco.toolStore.executeApprovedPackageOperation({
      ...req,
      cwd: req.cwd || deps.defaultCwd,
    });
  });

  handle('termi:eco:devtools:environments', async (_e, arg) => {
    const req = z.object({ cwd: z.string().max(1024).optional(), forceRefresh: z.boolean().optional() }).parse(arg ?? {});
    const targetCwd = req.cwd || deps.defaultCwd;
    const [runtimes, projectDna] = await Promise.all([
      eco.environments.discoverRuntimes(req.forceRefresh),
      eco.environments.analyzeProjectDna(targetCwd),
    ]);
    return { runtimes, projectDna };
  });

  handle('termi:eco:devtools:exportManifest', async (_e, arg) => {
    const req = z.object({ cwd: z.string().max(1024).optional() }).parse(arg ?? {});
    const json = await eco.environments.exportEnvironmentManifest(req.cwd || deps.defaultCwd);
    return { json };
  });

  handle('termi:eco:workspace:listDir', async (_e, arg) => {
    const req = z.object({ rootDir: z.string().min(1).max(1024), relPath: z.string().max(512).default('') }).parse(arg);
    return eco.workspace.listDirectory(req.rootDir, req.relPath);
  });

  handle('termi:eco:workspace:previewFile', async (_e, arg) => {
    const req = z.object({ rootDir: z.string().min(1).max(1024), relPath: z.string().min(1).max(512) }).parse(arg);
    return eco.workspace.previewFile(req.rootDir, req.relPath);
  });

  handle('termi:eco:workspace:ports', () => eco.workspace.listListeningPorts());
  handle('termi:eco:workspace:processes', () => eco.workspace.listLocalProcesses());

  // --- 3C: Automation Studio ---
  handle('termi:eco:workflows:list', () => ({
    workflows: eco.workflows.listWorkflows(),
    history: eco.workflows.getRunHistory(),
    recording: eco.workflows.getRecordingStatus(),
  }));

  handle('termi:eco:workflows:save', (_e, arg) => eco.workflows.saveWorkflow(arg));

  handle('termi:eco:workflows:delete', (_e, arg) => {
    const req = z.object({ id: z.string().min(1).max(64) }).parse(arg);
    return { ok: eco.workflows.deleteWorkflow(req.id) };
  });

  handle('termi:eco:workflows:importJson', (_e, arg) => {
    const req = z.object({ rawJson: z.string().min(2).max(200_000) }).parse(arg);
    return eco.workflows.importWorkflowJson(req.rawJson);
  });

  handle('termi:eco:workflows:exportJson', (_e, arg) => {
    const req = z.object({ id: z.string().min(1).max(64) }).parse(arg);
    return { json: eco.workflows.exportWorkflowJson(req.id) };
  });

  handle('termi:eco:workflows:prepare', (_e, arg) => {
    const req = z.object({
      workflowId: z.string().min(1).max(64),
      cwd: z.string().max(1024).optional(),
      inputParams: z.record(z.string(), z.string()).optional(),
    }).parse(arg);
    return eco.workflows.prepareExecution(req.workflowId, req.cwd || deps.defaultCwd, req.inputParams);
  });

  handle('termi:eco:workflows:execute', async (_e, arg) => {
    const req = z.object({
      workflowId: z.string().min(1).max(64),
      cwd: z.string().max(1024).optional(),
      inputParams: z.record(z.string(), z.string()).optional(),
      approvalToken: z.string().min(8).max(128),
    }).parse(arg);
    return eco.workflows.executeApprovedWorkflow({
      workflowId: req.workflowId,
      cwd: req.cwd || deps.defaultCwd,
      inputParams: req.inputParams,
      approvalToken: req.approvalToken,
    });
  });

  handle('termi:eco:workflows:cancel', (_e, arg) => {
    const req = z.object({ runId: z.string().min(1).max(64) }).parse(arg);
    return { ok: eco.workflows.cancelRun(req.runId) };
  });

  handle('termi:eco:workflows:setRecording', (_e, arg) => {
    const req = z.object({ enabled: z.boolean() }).parse(arg);
    return eco.workflows.setRecording(req.enabled);
  });

  handle('termi:eco:workflows:saveRecorded', (_e, arg) => {
    const req = z.object({ name: z.string().max(96) }).parse(arg);
    return eco.workflows.saveRecordedWorkflow(req.name);
  });

  // --- 3D: Security, Identity & Git ---
  handle('termi:eco:identity:sshOverview', () => eco.ssh.getOverview());

  handle('termi:eco:identity:sshPreviewKeygen', (_e, arg) => {
    const req = z.object({
      keyName: z.string().min(1).max(64),
      comment: z.string().max(120).default(''),
      algorithm: z.enum(['ed25519', 'rsa']).default('ed25519'),
    }).parse(arg);
    return eco.ssh.createGenerateKeyApproval(req);
  });

  handle('termi:eco:identity:sshExecuteKeygen', (_e, arg) => {
    const req = z.object({
      keyName: z.string().min(1).max(64),
      comment: z.string().max(120).default(''),
      algorithm: z.enum(['ed25519', 'rsa']).default('ed25519'),
      passphrase: z.string().max(256).optional(),
      approvalToken: z.string().min(8).max(128),
    }).parse(arg);
    return eco.ssh.executeApprovedKeygen(req);
  });

  handle('termi:eco:identity:sshSavePreview', (_e, arg) => {
    const req = z.object({
      host: z.string().min(1).max(64),
      hostName: z.string().min(1).max(256),
      user: z.string().max(64).optional(),
      port: z.string().max(8).optional(),
      identityFile: z.string().max(512).optional(),
      tag: z.enum(['prod', 'staging', 'dev', 'default']).default('default'),
      folder: z.string().max(48).optional(),
      tmuxAttach: z.boolean().optional(),
    }).parse(arg);
    return eco.ssh.createSaveSshHostApproval(req);
  });

  handle('termi:eco:identity:sshSaveApply', (_e, arg) => {
    const req = z.object({
      host: z.string().min(1).max(64),
      hostName: z.string().min(1).max(256),
      user: z.string().max(64).optional(),
      port: z.string().max(8).optional(),
      identityFile: z.string().max(512).optional(),
      tag: z.enum(['prod', 'staging', 'dev', 'default']).default('default'),
      folder: z.string().max(48).optional(),
      tmuxAttach: z.boolean().optional(),
      approvalToken: z.string().min(8).max(128),
    }).parse(arg);
    return eco.ssh.applyApprovedSaveSshHost(req);
  });

  const SftpTargetSchema = z.object({
    host: z.string().min(1).max(256),
    user: z.string().max(64).optional(),
    port: z.string().max(8).optional(),
    identityFile: z.string().max(512).optional(),
    knownHostsFile: z.string().max(512).optional(),
  });

  handle('termi:eco:sftp:list', (_e, arg) => {
    const req = z.object({
      target: SftpTargetSchema,
      remotePath: z.string().max(1024).default('.'),
      baseRoot: z.string().max(512).optional(),
    }).parse(arg);
    return eco.sftp.listRemoteDir(req);
  });

  handle('termi:eco:sftp:preview', (_e, arg) => {
    const req = z.object({
      target: SftpTargetSchema,
      remotePath: z.string().min(1).max(1024),
      baseRoot: z.string().max(512).optional(),
    }).parse(arg);
    return eco.sftp.previewRemoteTextFile(req);
  });

  handle('termi:eco:sftp:upload', (_e, arg) => {
    const req = z.object({
      target: SftpTargetSchema,
      localPath: z.string().min(1).max(1024),
      remoteDir: z.string().min(1).max(1024),
      baseRoot: z.string().max(512).optional(),
    }).parse(arg);
    return eco.sftp.uploadFile(req);
  });

  handle('termi:eco:sftp:download', (_e, arg) => {
    const req = z.object({
      target: SftpTargetSchema,
      remotePath: z.string().min(1).max(1024),
      localDir: z.string().min(1).max(1024),
      baseRoot: z.string().max(512).optional(),
      allowOverwrite: z.boolean().optional(),
    }).parse(arg);
    return eco.sftp.downloadFile(req);
  });

  handle('termi:eco:identity:gpgOverview', () => eco.gpg.getOverview());

  handle('termi:eco:identity:gpgExportPublic', (_e, arg) => {
    const req = z.object({ fingerprint: z.string().min(16).max(64) }).parse(arg);
    return eco.gpg.exportPublicKey(req.fingerprint);
  });

  handle('termi:eco:identity:gitInspect', (_e, arg) => {
    const req = z.object({ cwd: z.string().max(1024).optional() }).parse(arg ?? {});
    return eco.git.inspectRepository(req.cwd || deps.defaultCwd);
  });

  handle('termi:eco:identity:gitDiff', (_e, arg) => {
    const req = z.object({
      cwd: z.string().max(1024).optional(),
      filePath: z.string().max(512).optional(),
    }).parse(arg ?? {});
    return eco.git.getUnifiedDiff(req.cwd || deps.defaultCwd, req.filePath);
  });

  handle('termi:eco:identity:gitPreviewSigning', (_e, arg) => {
    const req = z.object({
      repoRoot: z.string().min(1).max(1024),
      format: z.enum(['openpgp', 'ssh']),
      signingKey: z.string().min(1).max(256),
      enableCommitSigning: z.boolean(),
    }).parse(arg);
    return eco.git.createLocalSigningConfigApproval(req);
  });

  handle('termi:eco:identity:gitApplySigning', (_e, arg) => {
    const req = z.object({
      repoRoot: z.string().min(1).max(1024),
      format: z.enum(['openpgp', 'ssh']),
      signingKey: z.string().min(1).max(256),
      enableCommitSigning: z.boolean(),
      approvalToken: z.string().min(8).max(128),
    }).parse(arg);
    return eco.git.applyApprovedLocalSigningConfig(req);
  });

  // --- 3E: AI Hub, MCP, Skills & Plugins, Audit ---
  handle('termi:eco:ai:overview', async (_e, arg) => {
    const req = z.object({ cwd: z.string().max(1024).optional(), forceRefresh: z.boolean().optional() }).parse(arg ?? {});
    const targetCwd = req.cwd || deps.defaultCwd;
    const agents = await eco.aiHub.discoverAgents(req.forceRefresh);
    return {
      agents,
      prompts: eco.aiHub.listPrompts(),
      mcp: eco.mcp.discoverServers(targetCwd),
      remoteAi: eco.remoteAi.getStatus(),
      skillsAndPlugins: eco.skillsPlugins.discoverSkillsAndPlugins(targetCwd),
      auditRecords: eco.policy.getAuditRecords(50),
    };
  });

  handle('termi:eco:ai:addPrompt', (_e, arg) => {
    const req = z.object({
      title: z.string().max(80),
      prompt: z.string().min(1).max(2000),
      category: z.enum(['debugging', 'review', 'git', 'architecture', 'custom']).default('custom'),
    }).parse(arg);
    return eco.aiHub.addPrompt(req.title, req.prompt, req.category);
  });

  handle('termi:eco:ai:removePrompt', (_e, arg) => {
    const req = z.object({ id: z.string().min(1).max(64) }).parse(arg);
    return { ok: eco.aiHub.removePrompt(req.id) };
  });

  handle('termi:eco:ai:draftWorkflow', (_e, arg) => {
    const req = z.object({ goal: z.string().min(1).max(300), cwd: z.string().max(1024).optional() }).parse(arg);
    return eco.aiHub.draftWorkflowFromGoal(req.goal, req.cwd || deps.defaultCwd);
  });

  handle('termi:eco:ai:mcpPreviewRegister', (_e, arg) => {
    const req = z.object({
      projectCwd: z.string().min(1).max(1024),
      serverName: z.string().min(1).max(64),
      command: z.string().min(1).max(260),
      args: z.array(z.string().max(512)).max(24),
    }).parse(arg);
    return eco.mcp.createProjectMcpRegistrationApproval(req);
  });

  handle('termi:eco:ai:mcpTemplates', () => ({
    templates: eco.mcp.listCuratedTemplates(),
  }));

  handle('termi:eco:ai:mcpApplyRegister', (_e, arg) => {
    const req = z.object({
      projectCwd: z.string().min(1).max(1024),
      serverName: z.string().min(1).max(64),
      command: z.string().min(1).max(260),
      args: z.array(z.string().max(512)).max(24),
      approvalToken: z.string().min(8).max(128),
    }).parse(arg);
    return eco.mcp.applyApprovedProjectMcpRegistration(req);
  });

  handle('termi:eco:ai:mcpPreviewProbe', (_e, arg) => {
    const req = z.object({
      serverName: z.string().min(1).max(64),
      command: z.string().min(1).max(260),
      args: z.array(z.string().max(512)).max(24),
      cwd: z.string().max(1024).optional(),
    }).parse(arg);
    return eco.mcp.createMcpProbeApproval({ ...req, cwd: req.cwd || deps.defaultCwd });
  });

  handle('termi:eco:ai:mcpExecuteProbe', async (_e, arg) => {
    const req = z.object({
      serverName: z.string().min(1).max(64),
      command: z.string().min(1).max(260),
      args: z.array(z.string().max(512)).max(24),
      cwd: z.string().max(1024).optional(),
      approvalToken: z.string().min(8).max(128),
      timeoutMs: z.number().int().min(1000).max(15_000).optional(),
    }).parse(arg);
    return eco.mcp.executeApprovedMcpStdioProbe({ ...req, cwd: req.cwd || deps.defaultCwd });
  });

  handle('termi:eco:ai:remoteStatus', () => eco.remoteAi.getStatus());

  handle('termi:eco:ai:remoteConfigure', (_e, arg) => {
    const req = z.object({
      enabled: z.boolean(),
      endpointUrl: z.string().min(8).max(512),
      model: z.string().min(1).max(120),
      apiKey: z.string().max(512).optional(),
    }).parse(arg);
    return eco.remoteAi.configure(req);
  });

  handle('termi:eco:ai:remoteClearKey', () => eco.remoteAi.clearApiKey());

  handle('termi:eco:ai:remoteExplain', async (_e, arg) => {
    const req = z.object({
      commandLine: z.string().min(1).max(1000),
    }).parse(arg);
    return eco.remoteAi.requestCommandExplanation(req.commandLine);
  });

  handle('termi:eco:audit:list', () => ({
    records: eco.policy.getAuditRecords(100),
  }));

  // --- Wave 4: Two-Tier Secure Extensibility (Declarative Packs + WASM Sandbox Plugins) ---
  handle('termi:eco:packs:list', () => ({
    packs: eco.packs.listPacks(),
  }));

  handle('termi:eco:packs:preview', (_e, arg) => {
    const req = z.object({ rawJson: z.string().min(2).max(524_288) }).parse(arg);
    return eco.packs.previewPack(req.rawJson);
  });

  handle('termi:eco:packs:install', (_e, arg) => {
    const req = z.object({ rawJson: z.string().min(2).max(524_288) }).parse(arg);
    return eco.packs.installPack(req.rawJson);
  });

  handle('termi:eco:packs:uninstall', (_e, arg) => {
    const req = z.object({ id: z.string().min(1).max(64) }).parse(arg);
    return eco.packs.uninstallPack(req.id);
  });

  handle('termi:eco:packs:export', (_e, arg) => {
    const req = z.object({ id: z.string().min(1).max(64) }).parse(arg);
    return eco.packs.exportPack(req.id);
  });

  handle('termi:eco:wasm:list', () => ({
    plugins: eco.wasmPlugins.listPlugins(),
  }));

  handle('termi:eco:wasm:approve', (_e, arg) => {
    const req = z.object({ pluginId: z.string().min(1).max(64) }).parse(arg);
    return eco.wasmPlugins.approvePlugin(req.pluginId);
  });

  handle('termi:eco:wasm:revoke', (_e, arg) => {
    const req = z.object({ pluginId: z.string().min(1).max(64) }).parse(arg);
    return eco.wasmPlugins.revokePlugin(req.pluginId);
  });

  handle('termi:eco:wasm:runBuiltin', (_e, arg) => {
    const req = z
      .object({
        pluginId: z.string().min(1).max(64),
        inputText: z.string().max(16_384).optional(),
        activeTabs: z.number().int().min(0).max(200).optional(),
        lastExitCode: z.number().int().min(-128).max(255).optional(),
        failedBlocks: z.number().int().min(0).max(200).optional(),
      })
      .parse(arg);
    return eco.wasmPlugins.runBuiltinPlugin(req.pluginId, req);
  });

  // --- Prompt 20: Plugin SDK v2 (Signed `.termi-pack.json`, Ed25519 Fail-Closed & Trusted Publishers) ---
  handle('termi:eco:signedPacks:listPublishers', () => ({
    publishers: eco.signedPacks.listTrustedPublishers(),
  }));

  handle('termi:eco:signedPacks:addPublisher', (_e, arg) => {
    const req = z
      .object({
        label: z.string().min(1).max(80),
        publicKeyPem: z.string().min(60).max(512),
      })
      .parse(arg);
    return eco.signedPacks.addTrustedPublisher(req);
  });

  handle('termi:eco:signedPacks:removePublisher', (_e, arg) => {
    const req = z
      .object({
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .parse(arg);
    return eco.signedPacks.removeTrustedPublisher(req.fingerprint);
  });

  handle('termi:eco:signedPacks:list', () => ({
    packs: eco.signedPacks.listInstalledPacks(),
  }));

  handle('termi:eco:signedPacks:verify', (_e, arg) => {
    const req = z
      .object({
        rawJson: z.string().min(2).max(MAX_SIGNED_PACK_BYTES),
      })
      .parse(arg);
    return eco.signedPacks.verifyPackForInstall(req.rawJson);
  });

  handle('termi:eco:signedPacks:install', (_e, arg) => {
    const req = z
      .object({
        rawJson: z.string().min(2).max(MAX_SIGNED_PACK_BYTES),
        approvalToken: z.string().min(8).max(128),
        approvedPermissions: z.array(TermiPackPermissionSchema).max(16),
      })
      .parse(arg);
    return eco.signedPacks.installApprovedPack(req);
  });

  handle('termi:eco:signedPacks:uninstall', (_e, arg) => {
    const req = z
      .object({
        packId: z.string().min(1).max(64),
      })
      .parse(arg);
    return eco.signedPacks.uninstallPack(req.packId);
  });

  handle('termi:eco:signedPacks:runWasm', (_e, arg) => {
    const req = z
      .object({
        packId: z.string().min(1).max(64),
        moduleId: z.string().min(1).max(64),
        inputText: z.string().max(16_384).optional(),
        args: z.array(z.number()).max(8).optional(),
        terminalOutput: z.string().max(16_384).optional(),
        workspaceName: z.string().max(128).optional(),
      })
      .parse(arg);
    return eco.signedPacks.runInstalledWasmModule({
      packId: req.packId,
      moduleId: req.moduleId,
      inputText: req.inputText,
      args: req.args,
      context: {
        terminalOutput: req.terminalOutput,
        workspaceName: req.workspaceName,
      },
    });
  });

  handle('termi:eco:signedPacks:securityEvents', (_e, arg) => {
    const req = z.object({ limit: z.number().int().min(1).max(100).optional() }).parse(arg ?? {});
    return { events: eco.signedPacks.getSecurityEvents(req.limit) };
  });
}
