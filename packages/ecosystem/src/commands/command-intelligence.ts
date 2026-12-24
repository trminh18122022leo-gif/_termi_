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
  type DeclarativeCliSpec,
} from '@termi/intellisense';
import { classifyCommandRisk } from '../execution/policy-engine.js';
import type { RiskLevel } from '../execution/types.js';
import {
  CURATED_COMMAND_KNOWLEDGE,
  ERROR_DOCTOR_RULES,
  SHELL_TRANSLATION_RULES,
} from './command-knowledge.js';

export type CommandLibraryCategory =
  | 'git'
  | 'packages'
  | 'languages'
  | 'python'
  | 'containers'
  | 'cloud'
  | 'database'
  | 'filesystem'
  | 'archive'
  | 'network'
  | 'security'
  | 'powershell'
  | 'windows'
  | 'system';

export interface CommandExample {
  description: string;
  command: string;
  shells: readonly ('pwsh' | 'bash' | 'zsh' | 'cmd' | 'any')[];
  riskLevel: RiskLevel;
}

export interface CommandSubcommandSummary {
  name: string;
  aliases?: string[];
  description: string;
  flags?: Array<{ names: string[]; description: string }>;
}

export interface CommandLibraryEntry {
  id: string;
  command: string;
  aliases: string[];
  category: CommandLibraryCategory;
  compatibleShells?: string[];
  summary: string;
  documentation: string;
  sourceLabel: 'Offline Curated Docs';
  examples: CommandExample[];
  subcommands: CommandSubcommandSummary[];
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

export interface ParameterizedSnippet {
  id: string;
  title: string;
  category: string;
  description: string;
  template: string;
  shells: readonly ('pwsh' | 'bash' | 'zsh' | 'cmd' | 'any')[];
  riskLevel: RiskLevel;
}

export const CURATED_PARAMETERIZED_SNIPPETS: readonly ParameterizedSnippet[] = [
  {
    id: 'snip-git-branch',
    title: 'Create & Switch Git Branch',
    category: 'git',
    description: 'Creates a new branch from a specified base branch without pushing.',
    template: 'git checkout -b {{branch}} {{base}}',
    shells: ['any'],
    riskLevel: 'safe',
  },
  {
    id: 'snip-docker-compose-env',
    title: 'Docker Compose Up (Environment File)',
    category: 'containers',
    description: 'Starts a compose stack using an explicit environment file and profile.',
    template: 'docker compose --env-file {{env_file}} -f {{compose_file}} up -d',
    shells: ['any'],
    riskLevel: 'caution',
  },
  {
    id: 'snip-ssh-tunnel',
    title: 'SSH Local Port Forward',
    category: 'security',
    description: 'Forwards a local port securely over SSH to a remote service.',
    template: 'ssh -L {{local_port}}:127.0.0.1:{{remote_port}} -N {{user}}@{{host}}',
    shells: ['any'],
    riskLevel: 'caution',
  },
  {
    id: 'snip-kubectl-logs',
    title: 'Stream Kubernetes Pod Logs',
    category: 'cloud',
    description: 'Tails logs from a deployment in a given namespace.',
    template: 'kubectl -n {{namespace}} logs -f deploy/{{deployment}} --tail={{lines}}',
    shells: ['any'],
    riskLevel: 'safe',
  },
  {
    id: 'snip-tar-archive',
    title: 'Create Compressed Tar Archive',
    category: 'archive',
    description: 'Packages a target directory into a .tar.gz archive.',
    template: 'tar -czvf {{archive_name}}.tar.gz {{target_dir}}',
    shells: ['any'],
    riskLevel: 'safe',
  },
  {
    id: 'snip-git-grep',
    title: 'Search Tracked Files in Git Ref',
    category: 'git',
    description: 'Searches tracked code quickly for a pattern on a specific ref.',
    template: 'git grep -n "{{pattern}}" {{ref}}',
    shells: ['any'],
    riskLevel: 'safe',
  },
];

function inferCategory(command: string): CommandLibraryCategory {
  const curated = CURATED_COMMAND_KNOWLEDGE[command];
  if (curated) return curated.category;
  if (/^[A-Z][a-z]+-[A-Z]/.test(command)) return 'powershell';
  if (['npm', 'pnpm', 'yarn', 'bun', 'npx', 'corepack', 'winget', 'scoop', 'choco', 'brew', 'apt', 'mise'].includes(command)) {
    return 'packages';
  }
  if (['python', 'pip', 'uv', 'pytest'].includes(command)) return 'python';
  if (['node', 'tsc', 'tsx', 'cargo', 'rustup', 'go', 'dotnet', 'java', 'mvn', 'gradle', 'cmake', 'gcc', 'make'].includes(command)) {
    return 'languages';
  }
  if (['git', 'gh'].includes(command)) return 'git';
  if (['docker', 'kubectl', 'helm'].includes(command)) return 'containers';
  if (['terraform', 'aws', 'az', 'gcloud'].includes(command)) return 'cloud';
  if (['psql', 'sqlite3', 'redis-cli'].includes(command)) return 'database';
  if (['cd', 'ls', 'rg', 'fd', 'find', 'grep', 'jq', 'sed', 'awk', 'tree', 'chmod', 'du', 'df'].includes(command)) {
    return 'filesystem';
  }
  if (['tar', '7z', 'Compress-Archive', 'Expand-Archive'].includes(command)) return 'archive';
  if (['curl', 'wget', 'scp', 'rsync', 'netstat', 'ipconfig', 'ping', 'nslookup'].includes(command)) {
    return 'network';
  }
  if (['ssh', 'ssh-keygen', 'ssh-add', 'gpg', 'openssl'].includes(command)) return 'security';
  if (['wsl', 'robocopy', 'tasklist', 'taskkill', 'where', 'systeminfo'].includes(command)) return 'windows';
  return 'system';
}

export class CommandIntelligenceService {
  private readonly library: CommandLibraryEntry[];
  private favorites: FavoriteCommand[] = [];
  private readonly favoritesPath: string | null;

  constructor(favoritesPath?: string) {
    this.favoritesPath = favoritesPath ?? null;
    this.library = BUILTIN_CLI_SPECS.map((spec) => {
      const curated = CURATED_COMMAND_KNOWLEDGE[spec.command];
      const examples: CommandExample[] =
        curated?.examples ??
        (spec.subcommands && spec.subcommands.length > 0
          ? spec.subcommands.slice(0, 4).map((sub) => ({
              description: sub.description,
              command: `${spec.command} ${sub.name}`,
              shells: ['any'] as const,
              riskLevel: classifyCommandRisk(`${spec.command} ${sub.name}`).riskLevel,
            }))
          : [
              {
                description: spec.description,
                command: spec.command,
                shells: ['any'] as const,
                riskLevel: classifyCommandRisk(spec.command).riskLevel,
              },
            ]);

      const subcommands: CommandSubcommandSummary[] = (spec.subcommands ?? []).map((sub) => ({
        name: sub.name,
        aliases: sub.aliases,
        description: sub.description,
        flags: sub.flags?.map((f) => ({ names: f.names, description: f.description })),
      }));

      return {
        id: `cmdlib:${spec.command.toLowerCase()}`,
        command: spec.command,
        aliases: spec.aliases ?? [],
        category: inferCategory(spec.command),
        compatibleShells: spec.compatibleShells,
        summary: spec.description,
        documentation: spec.documentation ?? spec.description,
        sourceLabel: 'Offline Curated Docs',
        examples,
        subcommands,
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

  public mergeDynamicSpecs(dynamicSpecs: DeclarativeCliSpec[]): number {
    let mergedCount = 0;
    for (const spec of dynamicSpecs) {
      const existing = this.library.find(
        (e) => e.command.toLowerCase() === spec.command.toLowerCase()
      );
      if (existing) {
        // Merge any newly discovered flags or subcommands that aren't in static specs yet
        const knownFlags = new Set(existing.flags.flatMap((f) => f.names.map((n) => n.toLowerCase())));
        for (const f of spec.flags ?? []) {
          if (!f.names.some((n) => knownFlags.has(n.toLowerCase()))) {
            existing.flags.push({ names: f.names, description: f.description });
            mergedCount += 1;
          }
        }
        const knownSubs = new Set(existing.subcommands.map((s) => s.name.toLowerCase()));
        for (const sub of spec.subcommands ?? []) {
          if (!knownSubs.has(sub.name.toLowerCase())) {
            existing.subcommands.push({
              name: sub.name,
              aliases: sub.aliases,
              description: sub.description,
              flags: sub.flags?.map((f) => ({ names: f.names, description: f.description })),
            });
            mergedCount += 1;
          }
        }
      } else {
        this.library.push({
          id: `cmdlib:dyn:${spec.command.toLowerCase()}`,
          command: spec.command,
          aliases: spec.aliases ?? [],
          category: inferCategory(spec.command),
          compatibleShells: spec.compatibleShells,
          summary: spec.description,
          documentation: spec.documentation ?? spec.description,
          sourceLabel: 'Offline Curated Docs',
          examples: [
            {
              description: spec.description,
              command: spec.command,
              shells: ['any'] as const,
              riskLevel: classifyCommandRisk(spec.command).riskLevel,
            },
          ],
          subcommands: (spec.subcommands ?? []).map((sub) => ({
            name: sub.name,
            aliases: sub.aliases,
            description: sub.description,
            flags: sub.flags?.map((f) => ({ names: f.names, description: f.description })),
          })),
          flags: (spec.flags ?? []).map((f) => ({ names: f.names, description: f.description })),
          riskLevel: classifyCommandRisk(spec.command).riskLevel,
        });
        mergedCount += 1;
      }
    }
    return mergedCount;
  }

  public searchLibrary(query: string, category?: string): CommandLibraryEntry[] {
    const q = query.trim();
    const ql = q.toLowerCase();
    const pool =
      category && category !== 'all'
        ? this.library.filter((e) => e.category === category)
        : this.library;
    if (!q) return pool;

    return pool
      .map((entry) => {
        const mCmd = fuzzyMatch(q, entry.command);
        const exactCmd = entry.command.toLowerCase() === ql ? 1000 : 0;
        const mAlias = entry.aliases.some((a) => a.toLowerCase() === ql)
          ? 700
          : entry.aliases.some((a) => a.toLowerCase().includes(ql))
            ? 320
            : 0;
        const mSum = entry.summary.toLowerCase().includes(ql) ? 260 : 0;
        const mCat = entry.category.toLowerCase().includes(ql) ? 180 : 0;
        const mSub = entry.subcommands.some(
          (s) =>
            s.name.toLowerCase().includes(ql) ||
            s.description.toLowerCase().includes(ql) ||
            `${entry.command} ${s.name}`.toLowerCase().includes(ql)
        )
          ? 240
          : 0;
        const mFlag = entry.flags.some(
          (f) =>
            f.names.some((n) => n.toLowerCase().includes(ql)) ||
            f.description.toLowerCase().includes(ql)
        )
          ? 160
          : 0;
        const mEx = entry.examples.some(
          (ex) =>
            ex.command.toLowerCase().includes(ql) ||
            ex.description.toLowerCase().includes(ql)
        )
          ? 210
          : 0;
        const score = exactCmd + (mCmd?.score ?? 0) + mAlias + mSum + mCat + mSub + mFlag + mEx;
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

    // Walk nested subcommands (e.g. `docker compose up`, `gh pr list`, `git stash push`)
    let currentSubcommands = spec?.subcommands;
    let matchedSubSpec:
      | {
          name: string;
          description: string;
          documentation?: string;
          flags?: Array<{ names: string[]; description: string }>;
          subcommands?: typeof currentSubcommands;
        }
      | undefined;
    const matchedSubChain: string[] = [];
    const collectedFlags: Array<{ names: string[]; description: string }> = [...(spec?.flags ?? [])];

    for (let i = 1; i < parsed.tokens.length; i++) {
      const tokVal = parsed.tokens[i].value;
      if (tokVal.startsWith('-')) continue;
      const found = currentSubcommands?.find(
        (s) =>
          s.name.toLowerCase() === tokVal.toLowerCase() ||
          s.aliases?.some((a) => a.toLowerCase() === tokVal.toLowerCase())
      );
      if (found) {
        matchedSubSpec = found;
        matchedSubChain.push(found.name);
        if (found.flags) collectedFlags.unshift(...found.flags);
        currentSubcommands = found.subcommands;
      } else {
        if (matchedSubChain.length === 0 && i === 1) {
          matchedSubChain.push(tokVal);
        }
        break;
      }
    }

    const matchedFlags: Array<{ flag: string; description: string }> = [];
    for (const tok of parsed.tokens.slice(1)) {
      if (!tok.value.startsWith('-')) continue;
      const cleanFlag = tok.value.includes('=') ? tok.value.slice(0, tok.value.indexOf('=')) : tok.value;
      const match = collectedFlags.find((f) =>
        f.names.some((n) => n.toLowerCase() === cleanFlag.toLowerCase() || n.toLowerCase() === tok.value.toLowerCase())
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
      subcommand: matchedSubChain.length > 0 ? matchedSubChain.join(' ') : null,
      summary: matchedSubSpec?.description ?? spec?.description ?? 'No offline spec registered for this command.',
      documentation:
        matchedSubSpec?.documentation ??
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
    for (const rule of SHELL_TRANSLATION_RULES) {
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

  public listSnippets(): ParameterizedSnippet[] {
    return [...CURATED_PARAMETERIZED_SNIPPETS];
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
