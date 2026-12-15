import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CompletionItem, CompletionProvider, CompletionRequest, ShellKind } from '@termi/shared';
import { escapeArgumentForShell, parseShellCommand } from '../parser/shell-parser.js';
import { sanitizeSuggestionText } from '../engine/security.js';

function preferredSeparator(shellKind: ShellKind, rawPrefix: string): string {
  if (rawPrefix.includes('/')) return '/';
  if (rawPrefix.includes('\\')) return '\\';
  return shellKind === 'cmd' || shellKind === 'pwsh' || shellKind === 'powershell' ? '\\' : '/';
}

/**
 * Local filesystem path & directory provider relative to the actual shell CWD.
 * Handles spaces, Unicode & Vietnamese names, shell-specific escaping, and bounded entries.
 */
export class FilesystemPathProvider implements CompletionProvider {
  public readonly id = 'termi.paths';
  public readonly name = 'Filesystem Paths';
  public readonly source = 'path' as const;
  public readonly supportedShells = '*' as const;
  public readonly modes = ['basic', 'smart'] as const;
  public readonly priority = 88;
  public readonly timeoutMs = 120;

  public async provideCompletions(
    request: CompletionRequest,
    signal: AbortSignal
  ): Promise<CompletionItem[]> {
    const cwd = request.context.cwd;
    if (!cwd) return [];

    const parsed = parseShellCommand(
      request.context.commandLine ?? '',
      request.context.cursorIndex ?? 0,
      request.context.shellKind
    );

    if (parsed.isFlagPosition || parsed.isEnvVarPosition) return [];
    if (parsed.isCommandPosition && !parsed.isPathLike) return [];
    if (!parsed.isPathLike && request.triggerKind === 'character') return [];

    const rawToken = parsed.currentToken;
    const sep = preferredSeparator(request.context.shellKind, rawToken);

    // Split directory portion and partial filename filter
    let dirPart = '';
    let baseFilter = rawToken;
    const lastSepIdx = Math.max(rawToken.lastIndexOf('/'), rawToken.lastIndexOf('\\'));
    if (lastSepIdx >= 0) {
      dirPart = rawToken.slice(0, lastSepIdx + 1);
      baseFilter = rawToken.slice(lastSepIdx + 1);
    }

    let resolvedDir = cwd;
    if (dirPart) {
      if (dirPart.startsWith('~')) {
        resolvedDir = path.resolve(os.homedir(), dirPart.slice(1).replace(/^[\\/]/, ''));
      } else {
        resolvedDir = path.resolve(cwd, dirPart);
      }
    }

    let entries;
    try {
      entries = await fs.readdir(resolvedDir, { withFileTypes: true });
    } catch {
      return [];
    }

    if (signal.aborted) return [];

    const showHidden = baseFilter.startsWith('.');
    const items: CompletionItem[] = [];
    const maxScan = 200;

    for (const entry of entries) {
      if (items.length >= maxScan) break;
      const name = sanitizeSuggestionText(entry.name);
      if (!name) continue;
      if (!showHidden && name.startsWith('.')) continue;

      const isDir = entry.isDirectory();
      const rawRelative = `${dirPart}${name}${isDir ? sep : ''}`;
      const escaped = escapeArgumentForShell(
        rawRelative,
        request.context.shellKind,
        parsed.quoteChar
      );

      items.push({
        id: `path:${rawRelative}`,
        label: isDir ? `${name}${sep}` : name,
        insertText: escaped,
        kind: isDir ? 'directory' : 'path',
        source: 'path',
        detail: isDir ? 'Directory' : 'File',
        documentation: path.join(resolvedDir, name),
        providerId: this.id,
        score: isDir ? 82 : 76,
        confidence: 0.92,
        replaceStart: parsed.replaceStart,
        replaceEnd: parsed.replaceEnd,
        appendSpace: !isDir,
      });
    }

    return items;
  }
}
