/**
 * Documented internal extension contracts for Phase 2-4 modules.
 * Phase 1 defines clean boundaries without shipping fake placeholder UIs or empty packages.
 */

export type FutureModuleId =
  | 'intellisense'
  | 'command-intelligence'
  | 'automation-studio'
  | 'tool-store'
  | 'environment-manager'
  | 'library-manager'
  | 'project-dna'
  | 'git-center'
  | 'ssh-manager'
  | 'gpg-manager'
  | 'ai-hub'
  | 'mcp-plugins'
  | 'release-integration';

export interface TermiModuleManifest {
  readonly id: FutureModuleId;
  readonly displayName: string;
  readonly phase: 2 | 3 | 4;
  readonly requiresApprovalForMutations: boolean;
  readonly requiresOsCredentialStore: boolean;
}

export interface TermiModuleContext {
  readonly appVersion: string;
  readonly platform: 'win32' | 'darwin' | 'linux';
  readonly getActiveSessionId: () => string | null;
}

export interface TermiExtensionModule {
  readonly manifest: TermiModuleManifest;
  activate(ctx: TermiModuleContext): Promise<void> | void;
  deactivate(): Promise<void> | void;
}
