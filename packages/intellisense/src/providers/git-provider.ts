import fs from 'node:fs/promises';
import path from 'node:path';
import type { CompletionItem, CompletionProvider, CompletionRequest } from '@termi/shared';
import { escapeArgumentForShell, parseShellCommand } from '../parser/shell-parser.js';
import { sanitizeSuggestionText } from '../engine/security.js';
import { BoundedLruCache } from '../engine/cache.js';

interface GitRepoSnapshot {
  gitDir: string;
  currentBranch: string | null;
  branches: string[];
  tags: string[];
  remotes: string[];
}

const BRANCH_SUBCOMMANDS = new Set(['checkout', 'switch', 'branch', 'merge', 'rebase', 'diff', 'log', 'reset', 'cherry-pick']);
const REMOTE_SUBCOMMANDS = new Set(['push', 'pull', 'fetch', 'remote']);
const TAG_SUBCOMMANDS = new Set(['tag', 'checkout', 'diff', 'log', 'reset']);

async function findGitDir(startDir: string): Promise<string | null> {
  let current = path.resolve(startDir);
  for (let depth = 0; depth < 12; depth++) {
    const candidate = path.join(current, '.git');
    try {
      const stat = await fs.stat(candidate);
      if (stat.isDirectory()) return candidate;
      if (stat.isFile()) {
        const text = (await fs.readFile(candidate, 'utf8')).trim();
        const match = /^gitdir:\s*(.+)$/i.exec(text);
        if (match) {
          return path.resolve(current, match[1].trim());
        }
      }
    } catch {
      // Walk up
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

async function listRefNames(baseDir: string, prefix = '', limit = 120): Promise<string[]> {
  const results: string[] = [];
  try {
    const entries = await fs.readdir(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (results.length >= limit) break;
      const full = path.join(baseDir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        const nested = await listRefNames(full, rel, limit - results.length);
        results.push(...nested);
      } else {
        results.push(sanitizeSuggestionText(rel));
      }
    }
  } catch {
    // Missing refs dir
  }
  return results;
}

async function readGitSnapshot(cwd: string): Promise<GitRepoSnapshot | null> {
  const gitDir = await findGitDir(cwd);
  if (!gitDir) return null;

  let currentBranch: string | null = null;
  const branchSet = new Set<string>();
  const tagSet = new Set<string>();
  const remoteSet = new Set<string>();

  // 1. Read HEAD
  try {
    const head = (await fs.readFile(path.join(gitDir, 'HEAD'), 'utf8')).trim();
    const m = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    if (m) {
      currentBranch = sanitizeSuggestionText(m[1]);
      branchSet.add(currentBranch);
    }
  } catch {}

  // 2. Read loose refs
  const [heads, tags] = await Promise.all([
    listRefNames(path.join(gitDir, 'refs', 'heads')),
    listRefNames(path.join(gitDir, 'refs', 'tags')),
  ]);
  for (const b of heads) branchSet.add(b);
  for (const t of tags) tagSet.add(t);

  // 3. Read packed-refs (bounded 512KB)
  try {
    const stat = await fs.stat(path.join(gitDir, 'packed-refs'));
    if (stat.size <= 512 * 1024) {
      const content = await fs.readFile(path.join(gitDir, 'packed-refs'), 'utf8');
      for (const line of content.split(/\r?\n/)) {
        if (!line || line.startsWith('#') || line.startsWith('^')) continue;
        const parts = line.split(/\s+/);
        const ref = parts[1];
        if (!ref) continue;
        if (ref.startsWith('refs/heads/')) {
          branchSet.add(sanitizeSuggestionText(ref.slice('refs/heads/'.length)));
        } else if (ref.startsWith('refs/tags/')) {
          tagSet.add(sanitizeSuggestionText(ref.slice('refs/tags/'.length)));
        }
      }
    }
  } catch {}

  // 4. Read remotes from .git/config (read-only, never executes hooks)
  try {
    const stat = await fs.stat(path.join(gitDir, 'config'));
    if (stat.size <= 256 * 1024) {
      const cfg = await fs.readFile(path.join(gitDir, 'config'), 'utf8');
      const re = /^\[remote\s+"([^"]+)"\]/gm;
      let match: RegExpExecArray | null;
      while ((match = re.exec(cfg)) !== null) {
        remoteSet.add(sanitizeSuggestionText(match[1]));
      }
    }
  } catch {}

  return {
    gitDir,
    currentBranch,
    branches: Array.from(branchSet),
    tags: Array.from(tagSet),
    remotes: Array.from(remoteSet),
  };
}

/**
 * Pure filesystem Git branch, tag, and remote provider.
 * Zero git subprocess spawning — sub-3ms latency and never triggers git hooks or code execution.
 */
export class GitContextProvider implements CompletionProvider {
  public readonly id = 'termi.git';
  public readonly name = 'Git Repository Context';
  public readonly source = 'git' as const;
  public readonly supportedShells = '*' as const;
  public readonly modes = ['smart'] as const;
  public readonly priority = 96;
  public readonly timeoutMs = 500;

  private readonly repoCache = new BoundedLruCache<GitRepoSnapshot | null>(32, 3000);

  public invalidateCache(cwd?: string): void {
    if (cwd) {
      this.repoCache.invalidatePrefix(cwd);
    } else {
      this.repoCache.clear();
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

    if (parsed.commandNameLower !== 'git' || parsed.isCommandPosition || parsed.isFlagPosition) {
      return [];
    }

    const sub = parsed.argsBeforeCursor[0]?.toLowerCase();
    if (!sub) return [];

    const wantBranches = BRANCH_SUBCOMMANDS.has(sub);
    const wantRemotes = REMOTE_SUBCOMMANDS.has(sub);
    const wantTags = TAG_SUBCOMMANDS.has(sub);
    if (!wantBranches && !wantRemotes && !wantTags) return [];

    let snapshot = this.repoCache.get(request.context.cwd);
    if (snapshot === undefined) {
      snapshot = await readGitSnapshot(request.context.cwd);
      this.repoCache.set(request.context.cwd, snapshot);
    }
    if (!snapshot || signal.aborted) return [];

    const items: CompletionItem[] = [];

    // For `git push <remote> <branch>` or `git pull <remote> <branch>`
    const positionalArgsAfterSub = parsed.argsBeforeCursor.slice(1).filter((a) => !a.startsWith('-'));

    if (wantRemotes && positionalArgsAfterSub.length === 0) {
      for (const remote of snapshot.remotes) {
        items.push({
          id: `git:remote:${remote}`,
          label: remote,
          insertText: escapeArgumentForShell(remote, request.context.shellKind, parsed.quoteChar),
          kind: 'git-ref',
          source: 'git',
          detail: 'Git remote',
          providerId: this.id,
          score: 96,
          confidence: 0.96,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: true,
        });
      }
    }

    if (wantBranches || (wantRemotes && positionalArgsAfterSub.length >= 1)) {
      for (const branch of snapshot.branches) {
        const isCurrent = branch === snapshot.currentBranch;
        items.push({
          id: `git:branch:${branch}`,
          label: branch,
          insertText: escapeArgumentForShell(branch, request.context.shellKind, parsed.quoteChar),
          kind: 'git-ref',
          source: 'git',
          detail: isCurrent ? 'Current Git branch' : 'Git branch',
          documentation: `Local branch \`${branch}\`${isCurrent ? ' (checked out)' : ''}`,
          providerId: this.id,
          score: isCurrent ? 88 : 95,
          confidence: 0.96,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: true,
        });
      }
    }

    if (wantTags) {
      for (const tag of snapshot.tags) {
        items.push({
          id: `git:tag:${tag}`,
          label: tag,
          insertText: escapeArgumentForShell(tag, request.context.shellKind, parsed.quoteChar),
          kind: 'git-ref',
          source: 'git',
          detail: 'Git tag',
          providerId: this.id,
          score: 84,
          confidence: 0.92,
          replaceStart: parsed.replaceStart,
          replaceEnd: parsed.replaceEnd,
          appendSpace: true,
        });
      }
    }

    return items;
  }
}
