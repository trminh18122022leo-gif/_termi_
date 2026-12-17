import { CompletionEngine } from './engine/completion-engine.js';
import { CommandDiscoveryProvider } from './providers/command-provider.js';
import { CliSpecProvider } from './providers/spec-provider.js';
import { FilesystemPathProvider } from './providers/path-provider.js';
import { GitContextProvider } from './providers/git-provider.js';
import { ProjectScriptsProvider } from './providers/project-provider.js';
import { EnvVarProvider } from './providers/env-provider.js';
import { LocalHistoryProvider } from './providers/history-provider.js';
import { SnippetsProvider } from './providers/snippet-provider.js';
import { DynamicLocalSpecProvider } from './providers/dynamic-spec-provider.js';

export * from './parser/shell-parser.js';
export * from './engine/fuzzy.js';
export * from './engine/cache.js';
export * from './engine/security.js';
export * from './engine/completion-engine.js';
export * from './specs/cli-specs.js';
export * from './providers/command-provider.js';
export * from './providers/spec-provider.js';
export * from './providers/dynamic-spec-provider.js';
export * from './providers/path-provider.js';
export * from './providers/git-provider.js';
export * from './providers/project-provider.js';
export * from './providers/env-provider.js';
export * from './providers/history-provider.js';
export * from './providers/snippet-provider.js';

export interface DefaultIntelliSenseBundle {
  engine: CompletionEngine;
  historyProvider: LocalHistoryProvider;
  gitProvider: GitContextProvider;
  projectProvider: ProjectScriptsProvider;
  commandProvider: CommandDiscoveryProvider;
  dynamicSpecProvider: DynamicLocalSpecProvider;
}

export function createDefaultIntelliSenseEngine(options?: {
  historyStoragePath?: string;
  dynamicSpecsCachePath?: string;
}): DefaultIntelliSenseBundle {
  const engine = new CompletionEngine();
  const commandProvider = new CommandDiscoveryProvider();
  const specProvider = new CliSpecProvider();
  const dynamicSpecProvider = new DynamicLocalSpecProvider(options?.dynamicSpecsCachePath);
  const pathProvider = new FilesystemPathProvider();
  const gitProvider = new GitContextProvider();
  const projectProvider = new ProjectScriptsProvider();
  const envProvider = new EnvVarProvider();
  const historyProvider = new LocalHistoryProvider(options?.historyStoragePath);
  const snippetProvider = new SnippetsProvider();

  engine.registerProvider(projectProvider);
  engine.registerProvider(gitProvider);
  engine.registerProvider(specProvider);
  engine.registerProvider(dynamicSpecProvider);
  engine.registerProvider(envProvider);
  engine.registerProvider(commandProvider);
  engine.registerProvider(pathProvider);
  engine.registerProvider(historyProvider);
  engine.registerProvider(snippetProvider);

  return {
    engine,
    historyProvider,
    gitProvider,
    projectProvider,
    commandProvider,
    dynamicSpecProvider,
  };
}
