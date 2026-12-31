import fs from 'node:fs/promises';
import path from 'node:path';
import type { CompletionItem, CompletionProvider, CompletionRequest } from '@termi/shared';
import { escapeArgumentForShell, parseShellCommand } from '../parser/shell-parser.js';
import { sanitizeSuggestionText } from '../engine/security.js';
import { BoundedLruCache } from '../engine/cache.js';

interface ProjectMetadata {
  packageJsonPath: string | null;
  npmScripts: Array<{ name: string; command: string }>;
  pythonScripts: Array<{ name: string; target: string }>;
}

async function readProjectMetadata(startDir: string): Promise<ProjectMetadata> {
  const npmScripts: Array<{ name: string; command: string }> = [];
  const pythonScripts: Array<{ name: string; target: string }> = [];
  let packageJsonPath: string | null = null;

  const readPackageJson = async (): Promise<void> => {
    let current = path.resolve(startDir);
    for (let depth = 0; depth < 8; depth++) {
      const pkgFile = path.join(current, 'package.json');
      try {
        const stat = await fs.stat(pkgFile);
        if (stat.isFile() && stat.size <= 256 * 1024) {
          const raw = await fs.readFile(pkgFile, 'utf8');
          const parsed = JSON.parse(raw) as { scripts?: Record<string, unknown> };
          packageJsonPath = pkgFile;
          if (parsed.scripts && typeof parsed.scripts === 'object') {
            for (const [k, v] of Object.entries(parsed.scripts)) {
              if (typeof v === 'string') {
                npmScripts.push({
                  name: sanitizeSuggestionText(k),
                  command: sanitizeSuggestionText(v),
                });
              }
            }
          }
          break;
        }
      } catch {
        // Walk up
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  };

  // Read-only pyproject.toml [project.scripts] scan (zero execution)
  const readPyproject = async (): Promise<void> => {
    try {
      const pyFile = path.join(path.resolve(startDir), 'pyproject.toml');
      const stat = await fs.stat(pyFile);
      if (stat.isFile() && stat.size <= 256 * 1024) {
        const raw = await fs.readFile(pyFile, 'utf8');
        const sectionMatch = /\[(?:project|tool\.poetry)\.scripts\]([\s\S]*?)(?:\r?\n\[|$)/i.exec(raw);
        if (sectionMatch) {
          const lines = sectionMatch[1].split(/\r?\n/);
          for (const line of lines) {
            const m = /^\s*([A-Za-z0-9._-]+)\s*=\s*["']([^"']+)["']/.exec(line);
            if (m) {
              pythonScripts.push({
                name: sanitizeSuggestionText(m[1]),
                target: sanitizeSuggestionText(m[2]),
              });
            }
          }
        }
      }
    } catch {}
  };

  await Promise.all([readPackageJson(), readPyproject()]);

  return { packageJsonPath, npmScripts, pythonScripts };
}

/**
 * Read-only project-aware completion provider for package.json scripts and pyproject.toml scripts.
 * Never executes project code or installs packages.
 */
export class ProjectScriptsProvider implements CompletionProvider {
  public readonly id = 'termi.project';
  public readonly name = 'Project Scripts';
  public readonly source = 'project' as const;
  public readonly supportedShells = '*' as const;
  public readonly modes = ['smart'] as const;
  public readonly priority = 97;
  public readonly timeoutMs = 500;

  private readonly cache = new BoundedLruCache<ProjectMetadata>(32, 4000);

  public invalidateCache(cwd?: string): void {
    if (cwd) {
      this.cache.invalidatePrefix(cwd);
    } else {
      this.cache.clear();
    }
  }

  public async provideCompletions(
    request: CompletionRequest,
    signal: AbortSignal
  ): Promise<CompletionItem[]> {
    if (!request.includeContextual || !request.context.cwd) return [];

    const parsed = parseShellCommand(
      request.context.commandLine ?? '',
      request.context.cursorIndex ?? 0,
      request.context.shellKind
    );

    if (parsed.isCommandPosition || parsed.isFlagPosition) return [];

    const cmd = parsed.commandNameLower;
    const sub = parsed.argsBeforeCursor[0]?.toLowerCase();

    const wantNpmScripts =
      ((cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn' || cmd === 'bun') && sub === 'run') ||
      (cmd === 'pnpm' && parsed.argsBeforeCursor.length === 0) ||
      (cmd === 'corepack' &&
        parsed.argsBeforeCursor[0]?.toLowerCase() === 'pnpm' &&
        (parsed.argsBeforeCursor.length === 1 || parsed.argsBeforeCursor[1]?.toLowerCase() === 'run'));

    const wantPyScripts = cmd === 'uv' && sub === 'run';

    if (!wantNpmScripts && !wantPyScripts) return [];

    let meta = this.cache.get(request.context.cwd);
    if (!meta) {
      meta = await readProjectMetadata(request.context.cwd);
      this.cache.set(request.context.cwd, meta);
    }
    if (signal.aborted) return [];

    const items: CompletionItem[] = [];

    if (wantNpmScripts) {
      for (const script of meta.npmScripts) {
        items.push({
          id: `script:npm:${script.name}`,
          label: script.name,
          insertText: escapeArgumentForShell(script.name, request.context.shellKind, parsed.quoteChar),
          kind: 'script',
          source: 'project',
          detail: script.command,
          documentation: `package.json script:\n${script.name} → ${script.command}`,
          providerId: this.id,
          score: 98,
          confidence: 0.98,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: false,
        });
      }
    }

    if (wantPyScripts) {
      for (const script of meta.pythonScripts) {
        items.push({
          id: `script:py:${script.name}`,
          label: script.name,
          insertText: escapeArgumentForShell(script.name, request.context.shellKind, parsed.quoteChar),
          kind: 'script',
          source: 'project',
          detail: script.target,
          documentation: `pyproject.toml script:\n${script.name} → ${script.target}`,
          providerId: this.id,
          score: 96,
          confidence: 0.96,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: true,
        });
      }
    }

    return items;
  }
}
