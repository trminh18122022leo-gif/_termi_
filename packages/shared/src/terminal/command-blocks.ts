import { redactSensitiveBufferLines } from '../security/secret-redactor.js';

/**
 * Semantic OSC 133/633 Command Blocks & Parameterized Snippet Engine.
 * Pure browser + Node ES (zero `node:*` imports).
 */

export interface CommandBlockRecord {
  id: string;
  sessionId: string;
  command: string;
  cwd: string;
  startLine: number;
  commandStartLine?: number;
  endLine?: number;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  exitCode: number | null;
  status: 'running' | 'completed';
  outputPreview: string;
  outputLineCount: number;
  pinned: boolean;
  collapsed: boolean;
}

const MAX_BLOCKS_PER_SESSION = 120;
const MAX_OUTPUT_PREVIEW_CHARS = 12_000;
const MAX_OUTPUT_PREVIEW_LINES = 240;

export class CommandBlockTracker {
  private blocks: CommandBlockRecord[] = [];
  private seq = 0;
  private pendingCommand = '';
  private pendingCwd = '';

  constructor(private readonly sessionId: string) {}

  public onCommandLine(command: string, meta?: { cwd?: string; now?: number }): CommandBlockRecord | null {
    const clean = command.trim();
    if (!clean) return null;
    this.pendingCommand = clean;
    if (meta?.cwd) this.pendingCwd = meta.cwd;

    const last = this.blocks[this.blocks.length - 1];
    if (last && last.status === 'running' && !last.command) {
      last.command = clean;
      if (meta?.cwd) last.cwd = meta.cwd;
      return { ...last };
    }
    return null;
  }

  public onOsc133Marker(
    marker: 'A' | 'B' | 'C' | 'D',
    meta: { absLine: number; exitCode?: number | null; cwd?: string; now?: number }
  ): CommandBlockRecord | null {
    const now = meta.now ?? Date.now();
    if (meta.cwd) this.pendingCwd = meta.cwd;

    if (marker === 'A') {
      // Prompt start — close any orphaned running block quietly if shell returned without D
      const prev = this.blocks[this.blocks.length - 1];
      if (prev && prev.status === 'running' && prev.commandStartLine !== undefined) {
        prev.status = 'completed';
        prev.endLine = prev.endLine ?? meta.absLine;
        prev.finishedAt = now;
        prev.durationMs = Math.max(0, now - prev.startedAt);
      }
      return null;
    }

    if (marker === 'C') {
      const id = `blk_${this.sessionId.slice(-6)}_${++this.seq}`;
      const block: CommandBlockRecord = {
        id,
        sessionId: this.sessionId,
        command: this.pendingCommand,
        cwd: meta.cwd || this.pendingCwd || '',
        startLine: meta.absLine,
        commandStartLine: meta.absLine,
        startedAt: now,
        exitCode: null,
        status: 'running',
        outputPreview: '',
        outputLineCount: 0,
        pinned: false,
        collapsed: false,
      };
      this.pendingCommand = '';
      this.blocks.push(block);
      this.enforceBound();
      return { ...block };
    }

    if (marker === 'D') {
      const last = [...this.blocks].reverse().find((b) => b.status === 'running');
      if (!last) return null;
      last.status = 'completed';
      last.endLine = meta.absLine;
      last.finishedAt = now;
      last.durationMs = Math.max(0, now - last.startedAt);
      last.exitCode = meta.exitCode !== undefined ? meta.exitCode : 0;
      if (meta.cwd) last.cwd = meta.cwd;
      return { ...last };
    }

    return null;
  }

  public attachOutput(blockId: string, rawOutput: string): CommandBlockRecord | null {
    const block = this.blocks.find((b) => b.id === blockId);
    if (!block) return null;
    const rawLines = rawOutput.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const redacted = redactSensitiveBufferLines(rawLines, MAX_OUTPUT_PREVIEW_LINES);
    const joined = redacted.lines.join('\n').trimEnd();
    block.outputPreview = joined.slice(0, MAX_OUTPUT_PREVIEW_CHARS);
    block.outputLineCount = rawLines.length;
    return { ...block };
  }

  public togglePin(blockId: string): CommandBlockRecord | null {
    const block = this.blocks.find((b) => b.id === blockId);
    if (!block) return null;
    block.pinned = !block.pinned;
    return { ...block };
  }

  public toggleCollapse(blockId: string): CommandBlockRecord | null {
    const block = this.blocks.find((b) => b.id === blockId);
    if (!block) return null;
    block.collapsed = !block.collapsed;
    return { ...block };
  }

  public clear(): void {
    this.blocks = [];
    this.pendingCommand = '';
  }

  public getBlocks(): CommandBlockRecord[] {
    return this.blocks.map((b) => ({ ...b }));
  }

  public getLatestBlock(): CommandBlockRecord | null {
    if (this.blocks.length === 0) return null;
    return { ...this.blocks[this.blocks.length - 1] };
  }

  public getAdjacentBlockId(currentId: string | null, direction: 'prev' | 'next'): string | null {
    if (this.blocks.length === 0) return null;
    if (!currentId) {
      return direction === 'prev'
        ? this.blocks[this.blocks.length - 1].id
        : this.blocks[0].id;
    }
    const idx = this.blocks.findIndex((b) => b.id === currentId);
    if (idx < 0) {
      return this.blocks[this.blocks.length - 1].id;
    }
    const nextIdx = direction === 'prev' ? Math.max(0, idx - 1) : Math.min(this.blocks.length - 1, idx + 1);
    return this.blocks[nextIdx].id;
  }

  private enforceBound(): void {
    while (this.blocks.length > MAX_BLOCKS_PER_SESSION) {
      const oldestUnpinned = this.blocks.findIndex((b) => !b.pinned);
      if (oldestUnpinned >= 0) {
        this.blocks.splice(oldestUnpinned, 1);
      } else {
        this.blocks.shift();
      }
    }
  }
}

export function filterBlockOutputLines(output: string, query: string): string[] {
  const lines = output.replace(/\r\n/g, '\n').split('\n');
  const needle = query.trim().toLowerCase();
  if (!needle) return lines;
  return lines.filter((line) => line.toLowerCase().includes(needle));
}

const SNIPPET_PARAM_RE = /\{\{([A-Za-z0-9_.-]{1,32})\}\}/g;

export function extractSnippetParameters(template: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const re = new RegExp(SNIPPET_PARAM_RE.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = re.exec(template)) !== null) {
    const name = match[1];
    if (!seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

export function renderParameterizedSnippet(
  template: string,
  values: Record<string, string>
): { rendered: string; missingParams: string[] } {
  const params = extractSnippetParameters(template);
  const missingParams: string[] = [];
  for (const p of params) {
    const val = values[p];
    if (val === undefined || val.trim().length === 0) {
      missingParams.push(p);
    }
  }
  const rendered = template.replace(
    new RegExp(SNIPPET_PARAM_RE.source, 'g'),
    (_full, name: string) => {
      const raw = values[name];
      if (raw === undefined || raw.trim().length === 0) return `{{${name}}}`;
      // Strip C0 control chars & newlines so inline parameter substitution never injects extra commands
      return raw.replace(/[\x00-\x1f\x7f]/g, '');
    }
  );
  return { rendered, missingParams };
}
