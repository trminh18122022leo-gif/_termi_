import path from 'node:path';
import { ExecutionPolicyEngine } from './execution/policy-engine.js';
import { SafeProcessRunner } from './execution/safe-runner.js';
import { CommandIntelligenceService } from './commands/command-intelligence.js';
import { ToolStoreService } from './devtools/tool-store.js';
import { EnvironmentManagerService } from './devtools/environment-manager.js';
import { WorkspaceInspectorService } from './devtools/workspace-inspector.js';
import { WorkflowEngineService } from './workflows/workflow-engine.js';
import { SshManagerService } from './identity/ssh-manager.js';
import { SftpService } from './identity/sftp-service.js';
import { GpgManagerService } from './identity/gpg-manager.js';
import { GitCenterService } from './identity/git-center.js';
import { AiHubService } from './ai/ai-hub.js';
import { McpManagerService } from './ai/mcp-manager.js';
import { RemoteAiProviderService, type SecretProtectorAdapter } from './ai/remote-ai-provider.js';
import { SkillsPluginsService } from './ai/skills-plugins.js';
import { CommunityPackManager } from './ai/pack-manager.js';
import { WasmPluginHost } from './ai/wasm-plugin-host.js';
import { ConnectionVaultService } from './connections/connection-vault.js';
import { PortForwardManagerService } from './connections/port-forward-manager.js';
import { DualSftpManagerService } from './connections/dual-sftp-manager.js';
import { SessionLogService } from './connections/session-log-service.js';
import { ZeroSecretService } from './connections/zero-secret-service.js';
import { GitSyncService } from './connections/git-sync-service.js';
import { InfraDiscoveryService } from './connections/infra-discovery-service.js';
import { RawShellFileService } from './connections/raw-shell-files-service.js';
import { SessionPathScriptsService } from './connections/session-path-scripts-service.js';

export * from './execution/types.js';
export * from './execution/policy-engine.js';
export * from './execution/safe-runner.js';
export * from './commands/command-intelligence.js';
export * from './devtools/tool-store.js';
export * from './devtools/environment-manager.js';
export * from './devtools/workspace-inspector.js';
export * from './workflows/workflow-engine.js';
export * from './identity/ssh-manager.js';
export * from './identity/sftp-service.js';
export * from './identity/gpg-manager.js';
export * from './identity/git-center.js';
export * from './ai/ai-hub.js';
export * from './ai/mcp-manager.js';
export * from './ai/mcp-agent-gateway.js';
export * from './ai/remote-ai-provider.js';
export * from './ai/skills-plugins.js';
export * from './ai/pack-manager.js';
export * from './ai/builtin-wasm-plugins.js';
export * from './ai/wasm-plugin-host.js';
export * from './security/kitty-file-guard.js';
export * from './connections/connection-vault.js';
export * from './connections/proxy-bridge.js';
export * from './connections/port-forward-manager.js';
export * from './connections/dual-sftp-manager.js';
export * from './connections/ssh-cert-fido2.js';
export * from './connections/session-log-service.js';
export * from './connections/zero-secret-service.js';
export * from './connections/git-sync-crypto.js';
export * from './connections/git-sync-service.js';
export * from './connections/infra-discovery-service.js';
export * from './connections/raw-shell-files-service.js';
export * from './connections/session-path-scripts-service.js';

export interface TermiEcosystemServices {
  policy: ExecutionPolicyEngine;
  runner: SafeProcessRunner;
  commands: CommandIntelligenceService;
  toolStore: ToolStoreService;
  environments: EnvironmentManagerService;
  workspace: WorkspaceInspectorService;
  workflows: WorkflowEngineService;
  ssh: SshManagerService;
  sftp: SftpService;
  gpg: GpgManagerService;
  git: GitCenterService;
  aiHub: AiHubService;
  mcp: McpManagerService;
  remoteAi: RemoteAiProviderService;
  skillsPlugins: SkillsPluginsService;
  packs: CommunityPackManager;
  wasmPlugins: WasmPluginHost;
  connections: ConnectionVaultService;
  portForwards: PortForwardManagerService;
  dualSftp: DualSftpManagerService;
  sessionLogs: SessionLogService;
  zeroSecret: ZeroSecretService;
  gitSync: GitSyncService;
  infraDiscovery: InfraDiscoveryService;
  rawShellFiles: RawShellFileService;
  sessionPathScripts: SessionPathScriptsService;
}

const DEFAULT_UNAVAILABLE_SECRET_PROTECTOR: SecretProtectorAdapter = {
  isAvailable: () => false,
  encrypt: () => {
    throw new Error('OS secret protection unavailable');
  },
  decrypt: () => {
    throw new Error('OS secret protection unavailable');
  },
  getBackendName: () => 'unavailable',
};

export function createTermiEcosystemServices(
  storageDir?: string,
  secretProtector: SecretProtectorAdapter = DEFAULT_UNAVAILABLE_SECRET_PROTECTOR
): TermiEcosystemServices {
  const policy = new ExecutionPolicyEngine(
    storageDir ? path.join(storageDir, 'audit-log.json') : undefined
  );
  const runner = new SafeProcessRunner(policy);

  const connections = new ConnectionVaultService(storageDir, secretProtector);
  const portForwards = new PortForwardManagerService(storageDir, connections);
  const sftp = new SftpService(policy, runner);
  return {
    policy,
    runner,
    commands: new CommandIntelligenceService(
      storageDir ? path.join(storageDir, 'favorite-commands.json') : undefined
    ),
    toolStore: new ToolStoreService(policy, runner),
    environments: new EnvironmentManagerService(runner),
    workspace: new WorkspaceInspectorService(runner),
    workflows: new WorkflowEngineService(policy, runner, storageDir),
    ssh: new SshManagerService(policy, runner),
    sftp,
    gpg: new GpgManagerService(runner),
    git: new GitCenterService(policy, runner),
    aiHub: new AiHubService(
      runner,
      storageDir ? path.join(storageDir, 'ai-prompts.json') : undefined
    ),
    mcp: new McpManagerService(policy),
    remoteAi: new RemoteAiProviderService(
      secretProtector,
      storageDir ? path.join(storageDir, 'remote-ai-provider.json') : undefined
    ),
    skillsPlugins: new SkillsPluginsService(),
    packs: new CommunityPackManager(
      storageDir ? path.join(storageDir, 'community-packs.json') : undefined
    ),
    wasmPlugins: new WasmPluginHost(
      storageDir ? path.join(storageDir, 'wasm-plugins.json') : undefined
    ),
    connections,
    portForwards,
    dualSftp: new DualSftpManagerService(storageDir, connections, portForwards, sftp, policy),
    sessionLogs: new SessionLogService(storageDir, secretProtector),
    zeroSecret: new ZeroSecretService(),
    gitSync: new GitSyncService(storageDir, connections, portForwards),
    infraDiscovery: new InfraDiscoveryService(),
    rawShellFiles: new RawShellFileService(),
    sessionPathScripts: new SessionPathScriptsService(storageDir),
  };
}
