/**
 * ReDoS-safe fallback heuristics for CLI agents that do not emit OSC 7501,
 * plus workspace/project grouping utilities for Multi-Agent Cockpit.
 * Zero `node:*` imports — safe in both Electron Main and renderer.
 */
import type { AgentCockpitStatus, AgentStatusSnapshot } from './osc7501-parser.js';

const MAX_HEURISTIC_CHARS = 2048;
const MAX_HEURISTIC_LINES = 16;
const MAX_LINE_CHARS = 240;

// Linear-time ANSI/OSC stripping (no nested quantifiers)
const ANSI_STRIP_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

// Strictly bounded, non-backtracking confirmation/prompt cues
const WAITING_PATTERNS: RegExp[] = [
  /do you want to proceed\??/i,
  /allow this tool\??/i,
  /yes,\s*allow\s+(?:once|always)/i,
  /approve\s+(?:this|command|action|tool)\??/i,
  /\[y\/n\]/i,
  /\(y\/n\)/i,
  /press enter to confirm/i,
  /waiting for (?:user )?(?:approval|confirmation|input)/i,
  /continue\?\s*$/i,
];

const ERROR_PATTERNS: RegExp[] = [
  /\bfatal error\b/i,
  /\bunhandled(?:promise)?rejection\b/i,
  /\bauthentication failed\b/i,
  /\bpermission denied\b/i,
  /\bcommand failed\b/i,
  /\btraceback \(most recent call last\)/i,
];

const DONE_PATTERNS: RegExp[] = [
  /\btask completed\b/i,
  /\ball checks passed\b/i,
  /\bdone in \d/i,
];

/**
 * Classifies terminal tail output into an explicitly marked `source: 'heuristic'` snapshot.
 * Never claims authoritative OSC 7501 certainty.
 */
export function classifyAgentOutputHeuristic(input: {
  promptState?: string;
  recentOutput?: string;
  exitCode?: number | null;
  exited?: boolean;
  previousStatus?: AgentCockpitStatus;
  now?: number;
}): AgentStatusSnapshot | null {
  const now = input.now ?? Date.now();
  const rawTail = (input.recentOutput ?? '').slice(-MAX_HEURISTIC_CHARS);
  const cleaned = rawTail.replace(ANSI_STRIP_RE, '');
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim().slice(0, MAX_LINE_CHARS))
    .filter(Boolean)
    .slice(-MAX_HEURISTIC_LINES);
  const joined = lines.join('\n');
  const lastLine = lines[lines.length - 1] ?? '';

  if (input.exited) {
    const failed = input.exitCode !== null && input.exitCode !== undefined && input.exitCode !== 0;
    return {
      status: failed ? 'error' : 'done',
      source: 'heuristic',
      message: failed ? `Exit ${input.exitCode}` : lastLine.slice(0, 120) || undefined,
      updatedAt: now,
    };
  }

  if (joined && WAITING_PATTERNS.some((re) => re.test(joined))) {
    return {
      status: 'waiting_input',
      source: 'heuristic',
      message: lastLine.slice(0, 120) || undefined,
      updatedAt: now,
    };
  }

  if (input.promptState === 'command' || input.promptState === 'prompt') {
    if (input.exitCode !== null && input.exitCode !== undefined && input.exitCode !== 0) {
      return {
        status: 'error',
        source: 'heuristic',
        message: `Exit ${input.exitCode}`,
        updatedAt: now,
      };
    }
    if (input.previousStatus === 'running' || input.previousStatus === 'waiting_input') {
      return {
        status: 'done',
        source: 'heuristic',
        updatedAt: now,
      };
    }
    return {
      status: 'idle',
      source: 'heuristic',
      updatedAt: now,
    };
  }

  if (joined && ERROR_PATTERNS.some((re) => re.test(joined))) {
    return {
      status: 'error',
      source: 'heuristic',
      message: lastLine.slice(0, 120) || undefined,
      updatedAt: now,
    };
  }

  if (joined && DONE_PATTERNS.some((re) => re.test(joined))) {
    return {
      status: 'done',
      source: 'heuristic',
      message: lastLine.slice(0, 120) || undefined,
      updatedAt: now,
    };
  }

  return null;
}

export interface ProjectSessionGroup<T> {
  projectKey: string;
  projectName: string;
  projectRoot: string;
  items: T[];
}

function normalizeProjectRoot(cwd: string): { key: string; root: string; name: string } {
  const trimmed = (cwd || '').trim();
  if (!trimmed) {
    return { key: '__unknown__', root: '', name: '—' };
  }
  const unified = trimmed.replace(/[\\/]+$/, '');
  const root = unified || trimmed;
  // Windows drive-letter paths compare case-insensitively
  const isWinDrive = /^[a-zA-Z]:(?:[\\/]|$)/.test(root);
  const key = isWinDrive ? root.replace(/\\/g, '/').toLowerCase() : root;
  const parts = root.split(/[\\/]/).filter(Boolean);
  const name = parts[parts.length - 1] || root;
  return { key, root, name };
}

/**
 * Groups active sessions/agents by normalized workspace/project directory.
 */
export function groupSessionsByProject<T extends { sessionId: string; cwd: string }>(
  items: T[]
): ProjectSessionGroup<T>[] {
  const map = new Map<string, ProjectSessionGroup<T>>();
  for (const item of items) {
    const info = normalizeProjectRoot(item.cwd);
    const existing = map.get(info.key);
    if (existing) {
      existing.items.push(item);
    } else {
      map.set(info.key, {
        projectKey: info.key,
        projectName: info.name,
        projectRoot: info.root,
        items: [item],
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.projectName.localeCompare(b.projectName));
}
