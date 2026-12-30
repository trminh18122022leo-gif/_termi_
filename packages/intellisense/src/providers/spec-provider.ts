import type { CompletionItem, CompletionProvider, CompletionRequest } from '@termi/shared';
import type { DeclarativeSubcommandSpec } from '../engine/security.js';
import { parseShellCommand } from '../parser/shell-parser.js';
import { findCliSpec } from '../specs/cli-specs.js';

/**
 * Declarative subcommand, nested subcommand, flag, and documentation provider.
 * Uses pure validated declarative data — never evaluates untrusted scripts.
 */
export class CliSpecProvider implements CompletionProvider {
  public readonly id = 'termi.specs';
  public readonly name = 'CLI Specs & Documentation';
  public readonly source = 'spec' as const;
  public readonly supportedShells = '*' as const;
  public readonly modes = ['basic', 'smart'] as const;
  public readonly priority = 95;
  public readonly timeoutMs = 150;

  public async provideCompletions(request: CompletionRequest): Promise<CompletionItem[]> {
    const parsed = parseShellCommand(
      request.context.commandLine ?? '',
      request.context.cursorIndex ?? 0,
      request.context.shellKind
    );

    if (parsed.isCommandPosition || parsed.isEnvVarPosition) {
      return [];
    }

    const spec = findCliSpec(parsed.commandName, request.context.shellKind);
    if (!spec) return [];

    // Walk nested subcommands matched by argsBeforeCursor (skipping flags)
    let activeSubcommands: DeclarativeSubcommandSpec[] | undefined = spec.subcommands;
    let activeFlags = [...(spec.flags ?? [])];
    const usedFlags = new Set<string>();

    for (const arg of parsed.argsBeforeCursor) {
      if (arg.startsWith('-')) {
        usedFlags.add(arg.toLowerCase());
        continue;
      }
      if (activeSubcommands && activeSubcommands.length > 0) {
        const lower = arg.toLowerCase();
        const match = activeSubcommands.find(
          (sc) =>
            sc.name.toLowerCase() === lower ||
            sc.aliases?.some((a) => a.toLowerCase() === lower)
        );
        if (match) {
          activeSubcommands = match.subcommands;
          if (match.flags) {
            activeFlags = [...match.flags, ...activeFlags];
          }
          continue;
        }
      }
    }

    const items: CompletionItem[] = [];

    // Subcommands (when not typing a flag)
    if (!parsed.isFlagPosition && activeSubcommands && activeSubcommands.length > 0) {
      for (const sub of activeSubcommands) {
        items.push({
          id: `sub:${spec.command}:${sub.name}`,
          label: sub.name,
          insertText: sub.name,
          kind: 'subcommand',
          source: 'spec',
          detail: sub.description,
          documentation: sub.documentation ?? `${spec.command} ${sub.name} — ${sub.description}`,
          providerId: this.id,
          score: 94,
          confidence: 0.96,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: true,
        });
      }
    }

    // Flags (always shown when typing `-`, or shown at lower rank on invoked Ctrl+Space)
    if (parsed.isFlagPosition || request.triggerKind === 'invoked') {
      for (const flag of activeFlags) {
        const primary = flag.names[0];
        const alreadyUsed = flag.names.some((n) => usedFlags.has(n.toLowerCase()));
        if (alreadyUsed) continue;

        const allNames = flag.names.join(', ');
        items.push({
          id: `flag:${spec.command}:${primary}`,
          label: allNames,
          insertText: primary,
          kind: 'flag',
          source: 'spec',
          detail: flag.valueHint ? `${flag.description} <${flag.valueHint}>` : flag.description,
          documentation:
            flag.documentation ??
            `${allNames}${flag.valueHint ? ` <${flag.valueHint}>` : ''}\n${flag.description}`,
          providerId: this.id,
          score: parsed.isFlagPosition ? 92 : 55,
          confidence: 0.94,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: true,
        });
      }
    }

    return items;
  }
}
