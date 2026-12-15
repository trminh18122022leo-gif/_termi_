import fs from 'node:fs/promises';
import path from 'node:path';
import type { CompletionItem, CompletionProvider, CompletionRequest, ShellKind } from '@termi/shared';
import { parseShellCommand } from '../parser/shell-parser.js';
import { BUILTIN_CLI_SPECS } from '../specs/cli-specs.js';
import { sanitizeSuggestionText } from '../engine/security.js';

interface AliasDef {
  name: string;
  target: string;
  shells: readonly ShellKind[];
}

const SHELL_ALIASES: readonly AliasDef[] = [
  { name: 'gci', target: 'Get-ChildItem', shells: ['pwsh', 'powershell'] },
  { name: 'sls', target: 'Select-String', shells: ['pwsh', 'powershell'] },
  { name: 'irm', target: 'Invoke-RestMethod', shells: ['pwsh', 'powershell'] },
  { name: 'iwr', target: 'Invoke-WebRequest', shells: ['pwsh', 'powershell'] },
  { name: 'gcm', target: 'Get-Command', shells: ['pwsh', 'powershell'] },
  { name: 'gl', target: 'Get-Location', shells: ['pwsh', 'powershell'] },
  { name: 'sl', target: 'Set-Location', shells: ['pwsh', 'powershell'] },
  { name: 'ni', target: 'New-Item', shells: ['pwsh', 'powershell'] },
  { name: 'ri', target: 'Remove-Item', shells: ['pwsh', 'powershell'] },
  { name: 'cls', target: 'Clear-Host', shells: ['pwsh', 'powershell', 'cmd'] },
  { name: 'll', target: 'ls -la', shells: ['bash', 'zsh', 'fish', 'git-bash'] },
  { name: 'la', target: 'ls -A', shells: ['bash', 'zsh', 'fish', 'git-bash'] },
];

const POWERSHELL_EXTRA_CMDLETS: ReadonlyArray<[string, string]> = [
  ['Get-Location', 'Display the current working directory'],
  ['Get-Service', 'Get services on the local machine'],
  ['Get-Help', 'Display help for PowerShell commands and concepts'],
  ['Get-History', 'List commands entered in the current session'],
  ['New-Item', 'Create a new file, directory, or provider item'],
  ['Remove-Item', 'Delete files or directories'],
  ['Copy-Item', 'Copy an item from one location to another'],
  ['Move-Item', 'Move an item from one location to another'],
  ['Where-Object', 'Filter objects from a pipeline'],
  ['ForEach-Object', 'Perform an operation against each piped item'],
  ['Format-Table', 'Format output as a structured table'],
  ['Sort-Object', 'Sort objects by property values'],
  ['Measure-Object', 'Calculate numeric or text properties of objects'],
  ['Invoke-WebRequest', 'Retrieve content from a web page or endpoint'],
  ['Clear-Host', 'Clear the terminal display'],
];

const WIN_EXECUTABLE_EXTS = new Set(['.exe', '.cmd', '.bat', '.ps1', '.com']);

/**
 * Discovers installed executables on PATH (cached with 60s TTL, zero subprocesses)
 * alongside documented CLI specs, PowerShell cmdlets, and shell aliases.
 */
export class CommandDiscoveryProvider implements CompletionProvider {
  public readonly id = 'termi.commands';
  public readonly name = 'Installed Commands & Aliases';
  public readonly source = 'shell-native' as const;
  public readonly supportedShells = '*' as const;
  public readonly modes = ['basic', 'smart'] as const;
  public readonly priority = 90;
  public readonly timeoutMs = 150;

  private cachedPathCommands: string[] | null = null;
  private cacheExpiresAt = 0;
  private scanPromise: Promise<string[]> | null = null;

  public invalidateCache(): void {
    this.cachedPathCommands = null;
    this.cacheExpiresAt = 0;
  }

  private async getPathCommands(signal: AbortSignal): Promise<string[]> {
    const now = Date.now();
    if (this.cachedPathCommands && now < this.cacheExpiresAt) {
      return this.cachedPathCommands;
    }
    if (!this.scanPromise) {
      this.scanPromise = this.scanSystemPath().finally(() => {
        this.scanPromise = null;
      });
    }
    if (signal.aborted) return [];
    const result = await this.scanPromise;
    return result;
  }

  private async scanSystemPath(): Promise<string[]> {
    const rawPath = process.env.PATH ?? '';
    const dirs = Array.from(new Set(rawPath.split(path.delimiter).filter(Boolean))).slice(0, 40);
    const found = new Set<string>();
    const isWin = process.platform === 'win32';

    await Promise.all(
      dirs.map(async (dir) => {
        try {
          const entries = await fs.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (found.size >= 1500) break;
            if (entry.isDirectory()) continue;
            const name = entry.name;
            if (isWin) {
              const ext = path.extname(name).toLowerCase();
              if (!WIN_EXECUTABLE_EXTS.has(ext)) continue;
              const base = name.slice(0, -ext.length);
              if (base && !base.startsWith('.')) {
                found.add(sanitizeSuggestionText(base));
              }
            } else if (!name.startsWith('.')) {
              found.add(sanitizeSuggestionText(name));
            }
          }
        } catch {
          // Ignore unreadable PATH directories
        }
      })
    );

    const sorted = Array.from(found).sort((a, b) => a.localeCompare(b));
    this.cachedPathCommands = sorted;
    this.cacheExpiresAt = Date.now() + 60_000;
    return sorted;
  }

  public async provideCompletions(
    request: CompletionRequest,
    signal: AbortSignal
  ): Promise<CompletionItem[]> {
    const parsed = parseShellCommand(
      request.context.commandLine ?? '',
      request.context.cursorIndex ?? 0,
      request.context.shellKind
    );

    if (!parsed.isCommandPosition || parsed.isPathLike || parsed.isEnvVarPosition) {
      return [];
    }

    const query = parsed.currentToken;
    if (!query && request.triggerKind === 'character') {
      return [];
    }

    const items: CompletionItem[] = [];
    const seen = new Set<string>();
    const shell = request.context.shellKind;

    // 1. Curated documented CLI specs (highest detail quality)
    for (const spec of BUILTIN_CLI_SPECS) {
      if (spec.compatibleShells && !spec.compatibleShells.includes(shell)) continue;
      const key = spec.command.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        id: `cmd:${key}`,
        label: spec.command,
        insertText: spec.command,
        kind: 'command',
        source: 'spec',
        detail: spec.description,
        documentation: spec.documentation ?? spec.description,
        providerId: this.id,
        score: 85,
        confidence: 0.95,
        replaceStart: parsed.replaceStart,
        replaceEnd: parsed.replaceEnd,
        appendSpace: true,
        compatibleShells: spec.compatibleShells,
      });
    }

    // 2. Shell-specific PowerShell cmdlets
    if (shell === 'pwsh' || shell === 'powershell') {
      for (const [cmdlet, desc] of POWERSHELL_EXTRA_CMDLETS) {
        const key = cmdlet.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          id: `ps:${key}`,
          label: cmdlet,
          insertText: cmdlet,
          kind: 'command',
          source: 'shell-native',
          detail: desc,
          documentation: desc,
          providerId: this.id,
          score: 78,
          confidence: 0.9,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: true,
          compatibleShells: ['pwsh', 'powershell'],
        });
      }
    }

    // 3. Shell aliases
    for (const alias of SHELL_ALIASES) {
      if (!alias.shells.includes(shell)) continue;
      const key = alias.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        id: `alias:${key}`,
        label: alias.name,
        insertText: alias.name,
        kind: 'alias',
        source: 'alias',
        detail: `Alias → ${alias.target}`,
        documentation: `Shell alias expanding to \`${alias.target}\``,
        providerId: this.id,
        score: 74,
        confidence: 0.88,
        replaceStart: parsed.replaceStart,
        replaceEnd: parsed.replaceEnd,
        appendSpace: true,
      });
    }

    // 4. Installed PATH executables
    const pathCommands = await this.getPathCommands(signal);
    if (signal.aborted) return [];

    const qLower = query.toLowerCase();
    for (const bin of pathCommands) {
      const key = bin.toLowerCase();
      if (seen.has(key)) continue;
      if (qLower && !key.includes(qLower[0])) continue;
      seen.add(key);
      items.push({
        id: `pathbin:${key}`,
        label: bin,
        insertText: bin,
        kind: 'command',
        source: 'shell-native',
        detail: 'Installed executable (PATH)',
        providerId: this.id,
        score: 65,
        confidence: 0.8,
        replaceStart: parsed.replaceStart,
        replaceEnd: parsed.replaceEnd,
        appendSpace: true,
      });
    }

    return items;
  }
}
