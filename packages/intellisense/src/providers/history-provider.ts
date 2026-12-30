import fs from 'node:fs';
import path from 'node:path';
import type { CompletionItem, CompletionProvider, CompletionRequest } from '@termi/shared';
import { isSensitiveCommandLine, sanitizeSuggestionText } from '../engine/security.js';

export interface HistoryEntry {
  command: string;
  cwd?: string;
  lastUsedAt: number;
  count: number;
  exitCode?: number | null;
  durationMs?: number;
  shellKind?: string;
}

const MAX_HISTORY_ENTRIES = 400;

/**
 * Local-only sanitized command history provider.
 * - Never records secrets, tokens, passwords, private keys, or auth headers.
 * - Supports explicit user clearing and zero network uploads.
 */
export class LocalHistoryProvider implements CompletionProvider {
  public readonly id = 'termi.history';
  public readonly name = 'Local Command History';
  public readonly source = 'history' as const;
  public readonly supportedShells = '*' as const;
  public readonly modes = ['smart'] as const;
  public readonly priority = 80;
  public readonly timeoutMs = 150;

  private entries: HistoryEntry[] = [];
  private readonly storageFilePath: string | null;

  constructor(storageFilePath?: string) {
    this.storageFilePath = storageFilePath ?? null;
    if (this.storageFilePath) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    if (!this.storageFilePath) return;
    try {
      if (!fs.existsSync(this.storageFilePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.storageFilePath, 'utf8'));
      if (!Array.isArray(raw)) return;
      const clean: HistoryEntry[] = [];
      for (const item of raw) {
        if (
          item &&
          typeof item.command === 'string' &&
          !isSensitiveCommandLine(item.command)
        ) {
          clean.push({
            command: sanitizeSuggestionText(item.command),
            cwd: typeof item.cwd === 'string' ? item.cwd : undefined,
            lastUsedAt: typeof item.lastUsedAt === 'number' ? item.lastUsedAt : Date.now(),
            count: typeof item.count === 'number' ? item.count : 1,
            exitCode: typeof item.exitCode === 'number' ? item.exitCode : item.exitCode === null ? null : undefined,
            durationMs: typeof item.durationMs === 'number' ? item.durationMs : undefined,
            shellKind: typeof item.shellKind === 'string' ? item.shellKind : undefined,
          });
        }
      }
      this.entries = clean.slice(0, MAX_HISTORY_ENTRIES);
    } catch {
      this.entries = [];
    }
  }

  private persistToDisk(): void {
    if (!this.storageFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.storageFilePath), { recursive: true });
      const tmp = `${this.storageFilePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.entries, null, 2), 'utf8');
      fs.renameSync(tmp, this.storageFilePath);
    } catch {
      // Non-fatal
    }
  }

  public recordCommand(
    rawCommand: string,
    cwd?: string,
    meta?: { exitCode?: number | null; durationMs?: number; shellKind?: string }
  ): boolean {
    const trimmed = sanitizeSuggestionText(rawCommand).trim();
    if (trimmed.length < 2 || trimmed.length > 300) return false;
    if (isSensitiveCommandLine(trimmed)) return false;

    const existingIdx = this.entries.findIndex((e) => e.command === trimmed);
    if (existingIdx >= 0) {
      const existing = this.entries[existingIdx];
      this.entries.splice(existingIdx, 1);
      this.entries.unshift({
        command: trimmed,
        cwd: cwd ?? existing.cwd,
        lastUsedAt: Date.now(),
        count: existing.count + 1,
        exitCode: meta?.exitCode !== undefined ? meta.exitCode : existing.exitCode,
        durationMs: meta?.durationMs !== undefined ? meta.durationMs : existing.durationMs,
        shellKind: meta?.shellKind ?? existing.shellKind,
      });
    } else {
      this.entries.unshift({
        command: trimmed,
        cwd,
        lastUsedAt: Date.now(),
        count: 1,
        exitCode: meta?.exitCode,
        durationMs: meta?.durationMs,
        shellKind: meta?.shellKind,
      });
      if (this.entries.length > MAX_HISTORY_ENTRIES) {
        this.entries.length = MAX_HISTORY_ENTRIES;
      }
    }

    this.persistToDisk();
    return true;
  }

  public queryHistory(filter?: {
    query?: string;
    cwd?: string;
    status?: 'all' | 'success' | 'failed';
    minDurationMs?: number;
    limit?: number;
  }): HistoryEntry[] {
    const q = (filter?.query ?? '').trim().toLowerCase();
    const cwdFilter = (filter?.cwd ?? '').trim().toLowerCase();
    const status = filter?.status ?? 'all';
    const minDur = filter?.minDurationMs ?? 0;
    const limit = Math.max(1, Math.min(200, filter?.limit ?? 80));

    const results: HistoryEntry[] = [];
    for (const entry of this.entries) {
      if (isSensitiveCommandLine(entry.command)) continue;
      if (q && !entry.command.toLowerCase().includes(q)) continue;
      if (cwdFilter && !(entry.cwd ?? '').toLowerCase().includes(cwdFilter)) continue;
      if (status === 'success' && entry.exitCode !== 0) continue;
      if (status === 'failed' && (entry.exitCode === null || entry.exitCode === undefined || entry.exitCode === 0)) {
        continue;
      }
      if (minDur > 0 && (entry.durationMs === undefined || entry.durationMs < minDur)) continue;
      results.push({ ...entry });
      if (results.length >= limit) break;
    }
    return results;
  }

  public clearHistory(): void {
    this.entries = [];
    this.persistToDisk();
  }

  public getEntryCount(): number {
    return this.entries.length;
  }

  public async provideCompletions(request: CompletionRequest): Promise<CompletionItem[]> {
    if (!request.includeHistory) return [];

    const line = request.context.commandLine ?? '';
    const cursor = request.context.cursorIndex ?? line.length;
    // Suggest full-line history only when editing at end of line with at least 2 chars
    if (cursor !== line.length || line.trim().length < 2) return [];

    const trimmed = line.trim();
    const lower = trimmed.toLowerCase();
    const items: CompletionItem[] = [];

    for (const entry of this.entries) {
      if (entry.command === trimmed) continue;
      if (!entry.command.toLowerCase().includes(lower)) continue;
      if (isSensitiveCommandLine(entry.command)) continue;

      const sameCwdBoost = entry.cwd && entry.cwd === request.context.cwd ? 10 : 0;
      const prefixBoost = entry.command.toLowerCase().startsWith(lower) ? 18 : 0;

      items.push({
        id: `hist:${entry.command}`,
        label: entry.command,
        insertText: entry.command,
        kind: 'history',
        source: 'history',
        detail: `Recent (${entry.count}×)`,
        documentation: `Local command history${entry.cwd ? ` · ${entry.cwd}` : ''}`,
        providerId: this.id,
        score: 68 + sameCwdBoost + prefixBoost + Math.min(8, entry.count),
        confidence: 0.85,
        replaceStart: 0,
        replaceEnd: line.length,
        appendSpace: false,
      });

      if (items.length >= 15) break;
    }

    return items;
  }
}
