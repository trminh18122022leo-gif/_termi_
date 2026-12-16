import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ShellKind } from '@termi/shared';
import {
  BUILTIN_CLI_SPECS,
  findCliSpec,
  fuzzyMatch,
  isSensitiveCommandLine,
  parseShellCommand,
} from '@termi/intellisense';
import { classifyCommandRisk } from '../execution/policy-engine.js';
import type { RiskLevel } from '../execution/types.js';

export interface CommandExample {
  description: string;
  command: string;
  shells: readonly ('pwsh' | 'bash' | 'zsh' | 'cmd' | 'any')[];
  riskLevel: RiskLevel;
}

export interface CommandLibraryEntry {
  id: string;
  command: string;
  category: 'git' | 'packages' | 'python' | 'containers' | 'filesystem' | 'network' | 'powershell' | 'system';
  summary: string;
  documentation: string;
  sourceLabel: 'Offline Curated Docs';
  examples: CommandExample[];
  flags: Array<{ names: string[]; description: string }>;
  riskLevel: RiskLevel;
}

export interface CommandTranslationResult {
  original: string;
  targetShell: 'pwsh' | 'bash' | 'cmd';
  translated: string | null;
  exactEquivalence: boolean;
  behavioralNotes: string;
}

export interface CommandInspectionResult {
  commandLine: string;
  shellKind: ShellKind;
  commandName: string;
  subcommand: string | null;
  summary: string;
  documentation: string;
  sourceLabel: 'Offline Curated Docs' | 'Unrecognized Local Command';
  matchedFlags: Array<{ flag: string; description: string }>;
  riskLevel: RiskLevel;
  riskReasons: string[];
}

export interface ErrorDoctorDiagnosis {
  matched: boolean;
  title: string;
  sourceLabel: 'Factual Local Diagnostic';
  explanation: string;
  likelyCauses: string[];
  suggestedCommands: Array<{ label: string; command: string; riskLevel: RiskLevel }>;
}

export interface FavoriteCommand {
  id: string;
  title: string;
  command: string;
  tags: string[];
  createdAt: number;
}

const EXTRA_EXAMPLES: Record<string, { category: CommandLibraryEntry['category']; examples: CommandExample[] }> = {
  git: {
    category: 'git',
    examples: [
      { description: 'Compact working tree status with branch info', command: 'git status -sb', shells: ['any'], riskLevel: 'safe' },
      { description: 'Create and switch to a new branch', command: 'git switch -c feature/my-change', shells: ['any'], riskLevel: 'caution' },
      { description: 'Inspect staged diff summary before commit', command: 'git diff --staged --stat', shells: ['any'], riskLevel: 'safe' },
      { description: 'Compact commit graph for recent 15 commits', command: 'git log --oneline --graph --decorate -n 15', shells: ['any'], riskLevel: 'safe' },
      { description: 'Discard uncommitted tracked changes (destructive)', command: 'git reset --hard HEAD', shells: ['any'], riskLevel: 'destructive' },
    ],
  },
  pnpm: {
    category: 'packages',
    examples: [
      { description: 'Install workspace dependencies using frozen lockfile', command: 'pnpm install --frozen-lockfile', shells: ['any'], riskLevel: 'caution' },
      { description: 'Run a script in a specific workspace package', command: 'pnpm --filter @termi/desktop build', shells: ['any'], riskLevel: 'safe' },
      { description: 'Check outdated packages across workspace', command: 'pnpm outdated -r', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  npm: {
    category: 'packages',
    examples: [
      { description: 'Clean reproducible install from package-lock.json', command: 'npm ci', shells: ['any'], riskLevel: 'caution' },
      { description: 'Run security vulnerability audit', command: 'npm audit', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  uv: {
    category: 'python',
    examples: [
      { description: 'Sync Python virtual environment from uv.lock', command: 'uv sync --frozen', shells: ['any'], riskLevel: 'caution' },
      { description: 'Run Python command inside project venv', command: 'uv run pytest', shells: ['any'], riskLevel: 'safe' },
      { description: 'List installed Python runtimes', command: 'uv python list', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  python: {
    category: 'python',
    examples: [
      { description: 'Create an isolated local virtual environment', command: 'python -m venv .venv', shells: ['any'], riskLevel: 'caution' },
      { description: 'Check Python interpreter version', command: 'python --version', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  docker: {
    category: 'containers',
    examples: [
      { description: 'List all running and stopped containers', command: 'docker ps -a', shells: ['any'], riskLevel: 'safe' },
      { description: 'Start compose stack in detached mode', command: 'docker compose up -d', shells: ['any'], riskLevel: 'caution' },
      { description: 'Follow recent container logs', command: 'docker logs -f --tail 100 <container>', shells: ['any'], riskLevel: 'safe' },
      { description: 'Prune unused Docker data (destructive)', command: 'docker system prune', shells: ['any'], riskLevel: 'destructive' },
    ],
  },
  gh: {
    category: 'git',
    examples: [
      { description: 'List open pull requests in current repo', command: 'gh pr list', shells: ['any'], riskLevel: 'safe' },
      { description: 'Check CI workflow run statuses', command: 'gh run list --limit 10', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  'Get-ChildItem': {
    category: 'powershell',
    examples: [
      { description: 'List all files including hidden items', command: 'Get-ChildItem -Force', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'Find TypeScript files recursively', command: 'Get-ChildItem -Recurse -Filter *.ts', shells: ['pwsh'], riskLevel: 'safe' },
    ],
  },
  'Select-String': {
    category: 'powershell',
    examples: [
      { description: 'Search literal text in source files', command: 'Select-String -SimpleMatch -Pattern "TODO" -Path src\\*.ts', shells: ['pwsh'], riskLevel: 'safe' },
    ],
  },
  rg: {
    category: 'filesystem',
    examples: [
      { description: 'Fast case-insensitive recursive search', command: 'rg -i "pattern" src/', shells: ['any'], riskLevel: 'safe' },
      { description: 'List files searchable by ripgrep', command: 'rg --files', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  curl: {
    category: 'network',
    examples: [
      { description: 'Fetch HTTP response headers only', command: 'curl -I https://example.com', shells: ['any'], riskLevel: 'safe' },
      { description: 'Follow redirects silently', command: 'curl -sL https://example.com', shells: ['any'], riskLevel: 'safe' },
    ],
  },
};

function inferCategory(command: string): CommandLibraryEntry['category'] {
  const extra = EXTRA_EXAMPLES[command];
  if (extra) return extra.category;
  if (/^[A-Z][a-z]+-[A-Z]/.test(command)) return 'powershell';
  if (['npm', 'pnpm', 'pip'].includes(command)) return 'packages';
  if (['python', 'uv'].includes(command)) return 'python';
  if (['git', 'gh'].includes(command)) return 'git';
  if (command === 'docker') return 'containers';
  if (['cd', 'ls', 'rg'].includes(command)) return 'filesystem';
  if (command === 'curl') return 'network';
  return 'system';
}

const TRANSLATION_RULES: Array<{
  pattern: RegExp;
  pwsh: (m: RegExpMatchArray) => string;
  bash: (m: RegExpMatchArray) => string;
  cmd: (m: RegExpMatchArray) => string;
  note: string;
}> = [
  {
    pattern: /^(?:ls\s+-la|ls\s+-al|Get-ChildItem\s+-Force|dir\s+\/a)$/i,
    pwsh: () => 'Get-ChildItem -Force',
    bash: () => 'ls -la',
    cmd: () => 'dir /a',
    note: 'Output format differs: PowerShell returns structured FileInfo objects, Bash prints POSIX columns, CMD prints DOS directory listings.',
  },
  {
    pattern: /^(?:cat|Get-Content|type)\s+(.+)$/i,
    pwsh: (m) => `Get-Content ${m[1]}`,
    bash: (m) => `cat ${m[1]}`,
    cmd: (m) => `type ${m[1]}`,
    note: 'PowerShell Get-Content emits line-by-line string arrays unless -Raw is passed; Bash cat streams raw bytes.',
  },
  {
    pattern: /^(?:which|where|Get-Command)\s+([^\s]+)$/i,
    pwsh: (m) => `Get-Command ${m[1]}`,
    bash: (m) => `command -v ${m[1]}`,
    cmd: (m) => `where ${m[1]}`,
    note: 'Get-Command also resolves PowerShell cmdlets and aliases, while `where` and `command -v` locate PATH executables/builtins.',
  },
  {
    pattern: /^(?:export\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)|\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)|set\s+([A-Za-z_][A-Za-z0-9_]*)=(.*))$/i,
    pwsh: (m) => {
      const k = m[1] || m[3] || m[5];
      const v = (m[2] ?? m[4] ?? m[6] ?? '').replace(/^["']|["']$/g, '');
      return `$env:${k} = '${v}'`;
    },
    bash: (m) => {
      const k = m[1] || m[3] || m[5];
      const v = (m[2] ?? m[4] ?? m[6] ?? '').replace(/^["']|["']$/g, '');
      return `export ${k}='${v}'`;
    },
    cmd: (m) => {
      const k = m[1] || m[3] || m[5];
      const v = (m[2] ?? m[4] ?? m[6] ?? '').replace(/^["']|["']$/g, '');
      return `set ${k}=${v}`;
    },
    note: 'Session-scoped environment assignment only; quoting rules and child-process export semantics differ across shells.',
  },
  {
    pattern: /^(?:mkdir\s+-p\s+(.+)|New-Item\s+-ItemType\s+Directory\s+-Force\s+(.+))$/i,
    pwsh: (m) => `New-Item -ItemType Directory -Force -Path ${m[1] || m[2]}`,
    bash: (m) => `mkdir -p ${m[1] || m[2]}`,
    cmd: (m) => `mkdir ${m[1] || m[2]}`,
    note: 'CMD `mkdir` errors if the directory already exists unless guarded; PowerShell New-Item prints the created DirectoryInfo object.',
  },
  {
    pattern: /^(?:tail\s+-f\s+(.+)|Get-Content\s+(.+)\s+-Wait)$/i,
    pwsh: (m) => `Get-Content ${m[1] || m[2]} -Wait -Tail 20`,
    bash: (m) => `tail -f ${m[1] || m[2]}`,
    cmd: () => 'powershell -NoProfile -Command "Get-Content <file> -Wait -Tail 20"',
    note: 'CMD has no native log-follow command; PowerShell -Wait polls file growth differently from POSIX inotify-backed tail -f.',
  },
  {
    pattern: /^(?:rm\s+-rf\s+(.+)|Remove-Item\s+-Recurse\s+-Force\s+(.+))$/i,
    pwsh: (m) => `Remove-Item -Recurse -Force ${m[1] || m[2]}`,
    bash: (m) => `rm -rf ${m[1] || m[2]}`,
    cmd: (m) => `rmdir /s /q ${m[1] || m[2]}`,
    note: 'Destructive operation: CMD rmdir only deletes directories (use `del /f /q` for files); always inspect target path before running.',
  },
];

const ERROR_DOCTOR_RULES: Array<{
  pattern: RegExp;
  title: string;
  explanation: string;
  causes: string[];
  suggestions: Array<{ label: string; command: string; riskLevel: RiskLevel }>;
}> = [
  {
    pattern: /EADDRINUSE|address already in use/i,
    title: 'Port Already In Use (EADDRINUSE)',
    explanation: 'Another local process is already listening on the requested TCP/UDP port.',
    causes: ['An existing dev server or daemon is still running in another terminal or background process.'],
    suggestions: [
      { label: 'Inspect listening ports (Windows)', command: 'netstat -ano | findstr LISTENING', riskLevel: 'safe' },
      { label: 'Inspect listening ports (Unix)', command: 'lsof -i -P -n | grep LISTEN', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /CommandNotFoundException|is not recognized as an internal or external command|command not found/i,
    title: 'Executable Not Found on PATH',
    explanation: 'The shell could not locate the command binary in any directory listed in PATH.',
    causes: [
      'The tool is not installed yet or was installed in a user directory not added to PATH.',
      'A package manager binary lives in a local project workspace (use pnpm exec / npx / uv run).',
    ],
    suggestions: [
      { label: 'Check PowerShell command resolution', command: 'Get-Command <tool> -ErrorAction SilentlyContinue', riskLevel: 'safe' },
      { label: 'Inspect PATH entries (PowerShell)', command: '$env:PATH -split ";"', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /Permission denied \(publickey\)/i,
    title: 'SSH Public-Key Authentication Rejected',
    explanation: 'The remote SSH server rejected the offered public key(s).',
    causes: [
      'No SSH key is loaded into ssh-agent or configured in ~/.ssh/config for that host.',
      'The public key has not been added to your Git hosting account or authorized_keys.',
    ],
    suggestions: [
      { label: 'List keys loaded in ssh-agent', command: 'ssh-add -l', riskLevel: 'safe' },
      { label: 'Test GitHub SSH connection verbosely', command: 'ssh -T -v git@github.com', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /CONFLICT \(content\):|Merge conflict in/i,
    title: 'Git Merge Conflict',
    explanation: 'Git could not automatically reconcile overlapping changes between two branches or commits.',
    causes: ['Both branches modified the same region of one or more tracked files.'],
    suggestions: [
      { label: 'Inspect unmerged files', command: 'git status -sb', riskLevel: 'safe' },
      { label: 'Show conflict diff', command: 'git diff --check', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /fatal: not a git repository/i,
    title: 'Not Inside a Git Repository',
    explanation: 'Neither the current directory nor any parent directory contains a .git folder.',
    causes: ['You are in a parent or temporary folder outside your project repository.'],
    suggestions: [
      { label: 'Print current directory', command: 'Get-Location', riskLevel: 'safe' },
      { label: 'Initialize a new repository here', command: 'git init', riskLevel: 'caution' },
    ],
  },
  {
    pattern: /EBUSY: resource busy or locked/i,
    title: 'File Handle Locked (EBUSY)',
    explanation: 'Windows prevented access or watching because another process holds an exclusive lock on the path.',
    causes: [
      'A watcher (like Vite) was launched in a broad directory such as a user profile containing OS cache folders.',
      'An open Electron/Node process still holds a lock on a native DLL or build output.',
    ],
    suggestions: [
      { label: 'Verify current working directory', command: 'Get-Location', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /ENOENT|No such file or directory|Cannot find path/i,
    title: 'Path or File Not Found (ENOENT)',
    explanation: 'A referenced file, directory, or script target does not exist at the resolved path.',
    causes: ['Typo in relative path, wrong working directory, or missing build output/dependency install.'],
    suggestions: [
      { label: 'List current directory contents', command: 'Get-ChildItem -Force', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /MSB8040|Spectre-mitigated libraries/i,
    title: 'Missing Visual Studio Spectre-Mitigated C++ Libraries',
    explanation: 'A native node-gyp addon project requested MSVC Spectre-mitigated libraries that are not installed.',
    causes: ['An optional native rebuild ran instead of using prebuilt N-API binaries.'],
    suggestions: [
      { label: 'Check prebuilt native packages / skip rebuild', command: 'corepack pnpm install', riskLevel: 'caution' },
    ],
  },
];

export class CommandIntelligenceService {
  private readonly library: CommandLibraryEntry[];
  private favorites: FavoriteCommand[] = [];
  private readonly favoritesPath: string | null;

  constructor(favoritesPath?: string) {
    this.favoritesPath = favoritesPath ?? null;
    this.library = BUILTIN_CLI_SPECS.map((spec) => {
      const extra = EXTRA_EXAMPLES[spec.command];
      const examples: CommandExample[] =
        extra?.examples ??
        (spec.subcommands?.slice(0, 3).map((sub) => ({
          description: sub.description,
          command: `${spec.command} ${sub.name}`,
          shells: ['any'] as const,
          riskLevel: classifyCommandRisk(`${spec.command} ${sub.name}`).riskLevel,
        })) ?? [
          {
            description: spec.description,
            command: spec.command,
            shells: ['any'] as const,
            riskLevel: 'safe',
          },
        ]);

      return {
        id: `cmdlib:${spec.command.toLowerCase()}`,
        command: spec.command,
        category: inferCategory(spec.command),
        summary: spec.description,
        documentation: spec.documentation ?? spec.description,
        sourceLabel: 'Offline Curated Docs',
        examples,
        flags: (spec.flags ?? []).map((f) => ({ names: f.names, description: f.description })),
        riskLevel: classifyCommandRisk(spec.command).riskLevel,
      };
    });

    if (this.favoritesPath) {
      this.loadFavorites();
    }
  }

  private loadFavorites(): void {
    if (!this.favoritesPath) return;
    try {
      if (!fs.existsSync(this.favoritesPath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.favoritesPath, 'utf8'));
      if (Array.isArray(parsed)) {
        this.favorites = parsed.filter(
          (f) => f && typeof f.command === 'string' && !isSensitiveCommandLine(f.command)
        );
      }
    } catch {
      this.favorites = [];
    }
  }

  private saveFavorites(): void {
    if (!this.favoritesPath) return;
    try {
      fs.mkdirSync(path.dirname(this.favoritesPath), { recursive: true });
      const tmp = `${this.favoritesPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.favorites, null, 2), 'utf8');
      fs.renameSync(tmp, this.favoritesPath);
    } catch {}
  }

  public searchLibrary(query: string, category?: string): CommandLibraryEntry[] {
    const q = query.trim();
    const pool =
      category && category !== 'all'
        ? this.library.filter((e) => e.category === category)
        : this.library;
    if (!q) return pool;

    return pool
      .map((entry) => {
        const mCmd = fuzzyMatch(q, entry.command);
        const mSum = entry.summary.toLowerCase().includes(q.toLowerCase()) ? 250 : 0;
        const mEx = entry.examples.some(
          (ex) =>
            ex.command.toLowerCase().includes(q.toLowerCase()) ||
            ex.description.toLowerCase().includes(q.toLowerCase())
        )
          ? 200
          : 0;
        const score = (mCmd?.score ?? 0) + mSum + mEx;
        return { entry, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.entry);
  }

  public inspectCommand(commandLine: string, shellKind: ShellKind): CommandInspectionResult {
    const trimmed = commandLine.trim();
    const parsed = parseShellCommand(trimmed, trimmed.length, shellKind);
    const spec = findCliSpec(parsed.commandName, shellKind);
    const risk = classifyCommandRisk(trimmed);

    const subName = parsed.tokens[1]?.value && !parsed.tokens[1].value.startsWith('-')
      ? parsed.tokens[1].value
      : null;
    const subSpec = subName
      ? spec?.subcommands?.find(
          (s) =>
            s.name.toLowerCase() === subName.toLowerCase() ||
            s.aliases?.some((a) => a.toLowerCase() === subName.toLowerCase())
        )
      : undefined;

    const allFlags = [...(subSpec?.flags ?? []), ...(spec?.flags ?? [])];
    const matchedFlags: Array<{ flag: string; description: string }> = [];
    for (const tok of parsed.tokens.slice(1)) {
      if (!tok.value.startsWith('-')) continue;
      const match = allFlags.find((f) =>
        f.names.some((n) => n.toLowerCase() === tok.value.toLowerCase())
      );
      matchedFlags.push({
        flag: tok.value,
        description: match?.description ?? 'Unrecognized or tool-specific option',
      });
    }

    return {
      commandLine: trimmed,
      shellKind,
      commandName: parsed.commandName || '(empty)',
      subcommand: subSpec?.name ?? subName,
      summary: subSpec?.description ?? spec?.description ?? 'No offline spec registered for this command.',
      documentation:
        subSpec?.documentation ??
        spec?.documentation ??
        'Run `<command> --help` (or `Get-Help <cmdlet>` in PowerShell) for authoritative local usage.',
      sourceLabel: spec ? 'Offline Curated Docs' : 'Unrecognized Local Command',
      matchedFlags,
      riskLevel: risk.riskLevel,
      riskReasons: risk.reasons,
    };
  }

  public translateCommand(
    commandLine: string,
    targetShell: 'pwsh' | 'bash' | 'cmd'
  ): CommandTranslationResult {
    const trimmed = commandLine.trim();
    for (const rule of TRANSLATION_RULES) {
      const m = trimmed.match(rule.pattern);
      if (m) {
        const translated =
          targetShell === 'pwsh'
            ? rule.pwsh(m)
            : targetShell === 'bash'
              ? rule.bash(m)
              : rule.cmd(m);
        return {
          original: trimmed,
          targetShell,
          translated,
          exactEquivalence: false,
          behavioralNotes: rule.note,
        };
      }
    }

    return {
      original: trimmed,
      targetShell,
      translated: null,
      exactEquivalence: false,
      behavioralNotes:
        'No verified static translation exists for this command. Termi does not guess shell equivalence when syntax or flags may differ.',
    };
  }

  public diagnoseError(errorText: string, exitCode?: number | null): ErrorDoctorDiagnosis {
    const combined = `${errorText ?? ''}`.trim();
    for (const rule of ERROR_DOCTOR_RULES) {
      if (rule.pattern.test(combined)) {
        return {
          matched: true,
          title: rule.title,
          sourceLabel: 'Factual Local Diagnostic',
          explanation: rule.explanation,
          likelyCauses: rule.causes,
          suggestedCommands: rule.suggestions,
        };
      }
    }

    return {
      matched: false,
      title: exitCode !== undefined && exitCode !== null ? `Command Exited with Code ${exitCode}` : 'No Known Pattern Matched',
      sourceLabel: 'Factual Local Diagnostic',
      explanation:
        'No curated local error signature matched this output. Inspect the first error line or run the command with verbose/debug flags.',
      likelyCauses: ['Tool-specific validation error, missing input argument, or environment issue.'],
      suggestedCommands: [],
    };
  }

  public listFavorites(): FavoriteCommand[] {
    return [...this.favorites];
  }

  public addFavorite(title: string, command: string, tags: string[] = []): { ok: boolean; favorite?: FavoriteCommand; error?: string } {
    const cleanCmd = command.trim();
    if (!cleanCmd) return { ok: false, error: 'Command cannot be empty.' };
    if (isSensitiveCommandLine(cleanCmd)) {
      return { ok: false, error: 'Refused to save command containing potential secrets or credentials.' };
    }
    const fav: FavoriteCommand = {
      id: `fav_${crypto.randomBytes(5).toString('hex')}`,
      title: title.trim() || cleanCmd.slice(0, 48),
      command: cleanCmd,
      tags: tags.map((t) => t.trim()).filter(Boolean).slice(0, 8),
      createdAt: Date.now(),
    };
    this.favorites.unshift(fav);
    this.saveFavorites();
    return { ok: true, favorite: fav };
  }

  public removeFavorite(id: string): boolean {
    const before = this.favorites.length;
    this.favorites = this.favorites.filter((f) => f.id !== id);
    if (this.favorites.length !== before) {
      this.saveFavorites();
      return true;
    }
    return false;
  }
}
