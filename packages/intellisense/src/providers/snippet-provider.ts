import type { CompletionItem, CompletionProvider, CompletionRequest } from '@termi/shared';

interface CuratedSnippet {
  id: string;
  command: string;
  description: string;
  documentation: string;
}

const CURATED_SNIPPETS: readonly CuratedSnippet[] = [
  {
    id: 'git-log-graph',
    command: 'git log --oneline --graph --decorate -n 20',
    description: 'Compact visual commit graph (last 20)',
    documentation: 'Displays recent commit topology across branches and tags.',
  },
  {
    id: 'git-status-short',
    command: 'git status -sb',
    description: 'Short working tree status with branch info',
    documentation: 'Compact summary of branch tracking and modified files.',
  },
  {
    id: 'git-diff-staged',
    command: 'git diff --staged --stat',
    description: 'Summary of staged changes before commit',
    documentation: 'Inspect file-level additions/deletions staged in the index.',
  },
  {
    id: 'docker-ps-table',
    command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"',
    description: 'Clean container status and ports table',
    documentation: 'Lists running containers with concise Name, Status, and Ports columns.',
  },
  {
    id: 'pnpm-recursive-typecheck',
    command: 'pnpm -r typecheck',
    description: 'Run TypeScript typecheck across all workspace packages',
    documentation: 'Executes typecheck recursively across every pnpm workspace member.',
  },
  {
    id: 'uv-sync-frozen',
    command: 'uv sync --frozen',
    description: 'Sync Python virtual environment from locked uv.lock',
    documentation: 'Reproduces locked dependencies without mutating uv.lock.',
  },
];

/**
 * Curated developer command snippets (inserted into editable buffer, never executed).
 */
export class SnippetsProvider implements CompletionProvider {
  public readonly id = 'termi.snippets';
  public readonly name = 'Curated Snippets';
  public readonly source = 'snippet' as const;
  public readonly supportedShells = '*' as const;
  public readonly modes = ['smart'] as const;
  public readonly priority = 62;
  public readonly timeoutMs = 150;

  public async provideCompletions(request: CompletionRequest): Promise<CompletionItem[]> {
    if (!request.includeContextual) return [];
    const line = request.context.commandLine ?? '';
    const cursor = request.context.cursorIndex ?? line.length;
    if (cursor !== line.length || line.trim().length < 3) return [];

    const lower = line.trim().toLowerCase();
    const items: CompletionItem[] = [];

    for (const snip of CURATED_SNIPPETS) {
      if (snip.command.toLowerCase().startsWith(lower) && snip.command !== line.trim()) {
        items.push({
          id: `snippet:${snip.id}`,
          label: snip.command,
          insertText: snip.command,
          kind: 'snippet',
          source: 'snippet',
          detail: snip.description,
          documentation: snip.documentation,
          providerId: this.id,
          score: 64,
          confidence: 0.82,
          replaceStart: 0,
          replaceEnd: line.length,
          appendSpace: false,
        });
      }
    }

    return items;
  }
}
