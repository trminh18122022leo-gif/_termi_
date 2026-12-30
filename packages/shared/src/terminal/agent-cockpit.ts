/**
 * Multi-Agent AI Terminal Cockpit classifier.
 * Pure browser + Node ES (zero `node:*` imports).
 * Strictly local heuristic over recent terminal state — zero network or cloud API calls.
 */

import type { AgentCockpitStatus, Osc7501BlockKind } from './osc7501-parser.js';

export type AgentRunState = 'idle' | 'running' | 'waiting-approval' | 'completed' | 'error';

export interface TrackedAgentSession {
  sessionId: string;
  agentId: string;
  agentName: string;
  cwd: string;
  state: AgentRunState;
  cockpitStatus?: AgentCockpitStatus;
  source?: 'osc7501' | 'heuristic';
  kind?: Osc7501BlockKind;
  progress?: number;
  app?: string;
  startedAt: number;
  updatedAt: number;
  lastMessage: string;
  exitCode: number | null;
}

const KNOWN_CLI_AGENTS: Array<{ id: string; name: string; re: RegExp }> = [
  { id: 'claude', name: 'Claude Code', re: /^\s*(?:claude|claude\.cmd|claude\.exe)(?:\s|$)/i },
  { id: 'codex', name: 'Codex CLI', re: /^\s*(?:codex|codex\.cmd|codex\.exe)(?:\s|$)/i },
  { id: 'gemini', name: 'Gemini CLI', re: /^\s*(?:gemini|gemini\.cmd|gemini\.exe)(?:\s|$)/i },
  { id: 'opencode', name: 'OpenCode', re: /^\s*(?:opencode|opencode\.cmd|opencode\.exe)(?:\s|$)/i },
  { id: 'autotask', name: 'AutoTask', re: /^\s*(?:autotask|autotask\.cmd|autotask\.exe)(?:\s|$)/i },
];

export function detectAgentFromCommand(commandLine: string): { agentId: string; agentName: string } | null {
  const clean = commandLine.trim();
  if (!clean) return null;
  for (const agent of KNOWN_CLI_AGENTS) {
    if (agent.re.test(clean)) {
      return { agentId: agent.id, agentName: agent.name };
    }
  }
  return null;
}

const APPROVAL_PATTERNS: RegExp[] = [
  /do you want to proceed\??/i,
  /allow this tool\??/i,
  /approve\s*(?:this|command|action|tool)?\?/i,
  /\[y\/n\]/i,
  /\(y\/n\)/i,
  /press enter to confirm/i,
  /waiting for (?:user )?(?:approval|confirmation|input)/i,
  /\bconfirm\?\s*$/i,
];

const ERROR_PATTERNS: RegExp[] = [
  /\bfatal error\b/i,
  /\bunhandled(?:promise)?rejection\b/i,
  /\bauthentication failed\b/i,
  /\bpermission denied\b/i,
  /\bcommand failed\b/i,
  /\btraceback \(most recent call last\)/i,
];

export function classifyAgentTerminalState(input: {
  promptState?: string;
  recentOutput?: string;
  exitCode?: number | null;
  exited?: boolean;
  previousState?: AgentRunState;
}): { state: AgentRunState; summary: string } {
  const tail = (input.recentOutput ?? '').trim();
  const lastLine =
    tail
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .pop() ?? '';

  if (input.exited) {
    if (input.exitCode !== null && input.exitCode !== undefined && input.exitCode !== 0) {
      return {
        state: 'error',
        summary: `Exited with code ${input.exitCode}`,
      };
    }
    return {
      state: 'completed',
      summary: lastLine.slice(0, 120) || 'Session completed cleanly',
    };
  }

  if (tail && APPROVAL_PATTERNS.some((re) => re.test(tail))) {
    return {
      state: 'waiting-approval',
      summary: lastLine.slice(0, 120) || 'Waiting for user confirmation',
    };
  }

  if (input.promptState === 'command' || input.promptState === 'prompt') {
    if (input.exitCode !== null && input.exitCode !== undefined && input.exitCode !== 0) {
      return {
        state: 'error',
        summary: `Command failed (exit ${input.exitCode})`,
      };
    }
    if (input.previousState === 'running' || input.previousState === 'waiting-approval') {
      return {
        state: 'completed',
        summary: 'Agent returned to prompt',
      };
    }
    return {
      state: 'idle',
      summary: 'Ready at prompt',
    };
  }

  if (tail && ERROR_PATTERNS.some((re) => re.test(tail)) && input.exitCode && input.exitCode !== 0) {
    return {
      state: 'error',
      summary: lastLine.slice(0, 120) || 'Error detected in output',
    };
  }

  return {
    state: 'running',
    summary: lastLine.slice(0, 120) || 'Running...',
  };
}
