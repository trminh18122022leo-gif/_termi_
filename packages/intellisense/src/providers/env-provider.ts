import type { CompletionItem, CompletionProvider, CompletionRequest, ShellKind } from '@termi/shared';
import { parseShellCommand } from '../parser/shell-parser.js';
import { isSensitiveEnvVarName, sanitizeSuggestionText } from '../engine/security.js';

function formatEnvInsert(name: string, shellKind: ShellKind, envPrefix: string): string {
  if (shellKind === 'pwsh' || shellKind === 'powershell') {
    return `$env:${name}`;
  }
  if (shellKind === 'cmd') {
    return `%${name}%`;
  }
  if (envPrefix === '${') {
    return `\${${name}}`;
  }
  return `$${name}`;
}

/**
 * Safe environment-variable NAME provider.
 * Strictly filters out secret-bearing variable names and NEVER reads or displays values.
 */
export class EnvVarProvider implements CompletionProvider {
  public readonly id = 'termi.env';
  public readonly name = 'Environment Variables (Names Only)';
  public readonly source = 'env' as const;
  public readonly supportedShells = '*' as const;
  public readonly modes = ['basic', 'smart'] as const;
  public readonly priority = 91;
  public readonly timeoutMs = 150;

  public async provideCompletions(request: CompletionRequest): Promise<CompletionItem[]> {
    const parsed = parseShellCommand(
      request.context.commandLine ?? '',
      request.context.cursorIndex ?? 0,
      request.context.shellKind
    );

    if (!parsed.isEnvVarPosition) return [];

    const envKeys = Object.keys(process.env);
    const items: CompletionItem[] = [];

    for (const rawName of envKeys) {
      const name = sanitizeSuggestionText(rawName);
      if (!name || isSensitiveEnvVarName(name)) continue;

      const formatted = formatEnvInsert(name, request.context.shellKind, parsed.envPrefix);
      items.push({
        id: `env:${name}`,
        label: formatted,
        insertText: formatted,
        kind: 'env-var',
        source: 'env',
        detail: 'Environment variable (value hidden)',
        documentation: `Environment variable name \`${formatted}\`. Values are never surfaced in suggestions.`,
        providerId: this.id,
        score: 86,
        confidence: 0.9,
        replaceStart: parsed.replaceStart,
        replaceEnd: parsed.replaceEnd,
        appendSpace: false,
      });
    }

    return items;
  }
}
