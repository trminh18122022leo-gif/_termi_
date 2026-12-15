import type { PromptState, ShellKind } from '../terminal/types.js';

/**
 * Capability negotiation contract between Termi and an active shell session.
 * Where reliable structured context is unavailable, IntelliSense must stay disabled
 * and preserve unmodified native terminal behavior.
 */
export interface ShellIntegrationCapability {
  protocol: 'none' | 'osc-133' | 'osc-633' | 'hybrid';
  promptDetection: boolean;
  commandBufferSync: boolean;
  cursorTracking: boolean;
  cwdTracking: boolean;
  exitCodeTracking: boolean;
  secretInputDetection: boolean;
}

export const EMPTY_SHELL_CAPABILITY: ShellIntegrationCapability = {
  protocol: 'none',
  promptDetection: false,
  commandBufferSync: false,
  cursorTracking: false,
  cwdTracking: false,
  exitCodeTracking: false,
  secretInputDetection: false,
};

/**
 * Structured shell input context derived solely from verified shell integration
 * sequences (OSC 133/633/7) and terminal mode state — never scraped from screen text.
 */
export interface ShellInputContext {
  sessionId: string;
  shellKind: ShellKind;
  cwd: string;
  promptState: PromptState;
  commandLine: string | null;
  cursorIndex: number | null;
  isAlternateScreen: boolean;
  isSecretInput: boolean;
  capability: ShellIntegrationCapability;
  /** Monotonically increasing sequence counter to reject stale completion responses. */
  sequenceId: number;
  timestamp: number;
}

/**
 * Explicit input ownership arbitration so normal terminal typing always remains
 * independent and responsive even when Phase 2 IntelliSense UI is active.
 */
export type InputOwnershipMode = 'terminal' | 'intellisense-popup' | 'command-palette' | 'search-bar';

export interface InputOwnershipDecision {
  owner: InputOwnershipMode;
  allowIntelliSense: boolean;
  suspendReason?:
    | 'alternate-screen'
    | 'secret-input'
    | 'not-at-prompt'
    | 'integration-unavailable'
    | 'modal-open'
    | 'user-disabled';
}

export function evaluateIntelliSenseEligibility(
  context: ShellInputContext,
  options: { intelliSenseEnabled: boolean; modalOpen: boolean }
): InputOwnershipDecision {
  if (options.modalOpen) {
    return { owner: 'command-palette', allowIntelliSense: false, suspendReason: 'modal-open' };
  }
  if (!options.intelliSenseEnabled) {
    return { owner: 'terminal', allowIntelliSense: false, suspendReason: 'user-disabled' };
  }
  if (context.isAlternateScreen) {
    return { owner: 'terminal', allowIntelliSense: false, suspendReason: 'alternate-screen' };
  }
  if (context.isSecretInput) {
    return { owner: 'terminal', allowIntelliSense: false, suspendReason: 'secret-input' };
  }
  if (!context.capability.promptDetection || context.capability.protocol === 'none') {
    return { owner: 'terminal', allowIntelliSense: false, suspendReason: 'integration-unavailable' };
  }
  if (context.promptState !== 'prompt' && context.promptState !== 'command') {
    return { owner: 'terminal', allowIntelliSense: false, suspendReason: 'not-at-prompt' };
  }
  return { owner: 'terminal', allowIntelliSense: true };
}

export type IntelliSenseMode = 'off' | 'basic' | 'smart';

/**
 * Future Phase 4 AI completion contract (not operational in Phase 2; zero remote calls).
 */
export interface FutureAiCompletionProviderContract {
  readonly mode: 'ai-enhanced';
  readonly enabled: false;
  readonly requiresExplicitOptIn: true;
  readonly allowPerKeypressRemoteCalls: false;
}

export type CompletionItemKind =
  | 'command'
  | 'subcommand'
  | 'flag'
  | 'argument'
  | 'path'
  | 'directory'
  | 'env-var'
  | 'alias'
  | 'git-ref'
  | 'script'
  | 'history'
  | 'snippet';

export type CompletionSource =
  | 'shell-native'
  | 'path'
  | 'spec'
  | 'git'
  | 'project'
  | 'env'
  | 'alias'
  | 'history'
  | 'snippet';

export interface CompletionItem {
  id: string;
  label: string;
  insertText: string;
  kind: CompletionItemKind;
  source: CompletionSource;
  detail?: string;
  documentation?: string;
  providerId: string;
  score: number;
  confidence?: number;
  /** Matched character indices within label for UI fuzzy-match highlighting */
  matchIndices?: number[];
  /** Exact replacement range within commandLine */
  replaceStart: number;
  replaceEnd: number;
  /** Optional shell compatibility tags */
  compatibleShells?: readonly ShellKind[];
  /** Optional trailing space hint after insertion */
  appendSpace?: boolean;
}

export interface CompletionRequest {
  requestId: string;
  context: ShellInputContext;
  mode: IntelliSenseMode;
  includeContextual: boolean;
  includeHistory: boolean;
  triggerKind: 'invoked' | 'character';
  triggerCharacter?: string;
  maxResults?: number;
}

export interface CompletionResponse {
  requestId: string;
  sequenceId: number;
  items: CompletionItem[];
  ghostText: string | null;
  isIncomplete: boolean;
  cacheHit: boolean;
  elapsedMs: number;
  suppressedReason?: InputOwnershipDecision['suspendReason'] | 'uncertain-buffer';
}

export interface CompletionProvider {
  readonly id: string;
  readonly name: string;
  readonly source: CompletionSource;
  readonly supportedShells: readonly ShellKind[] | '*';
  readonly modes: readonly IntelliSenseMode[];
  readonly priority: number;
  readonly timeoutMs?: number;
  provideCompletions(
    request: CompletionRequest,
    signal: AbortSignal
  ): Promise<CompletionItem[]>;
}

/**
 * Phase 1 opt-in, session-scoped shell integration strategy.
 * Must NEVER modify persistent user dotfiles (~/.bashrc, ~/.zshrc, PowerShell $PROFILE).
 */
export interface ShellIntegrationInjectionPlan {
  supported: boolean;
  mode: 'none' | 'session-env-and-args';
  argsPrefix: string[];
  envOverlay: Record<string, string>;
  reversible: true;
  modifiesPersistentUserProfile: false;
}
