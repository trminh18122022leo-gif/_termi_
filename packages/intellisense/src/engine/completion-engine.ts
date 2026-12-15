import { performance } from 'node:perf_hooks';
import {
  evaluateIntelliSenseEligibility,
  type CompletionItem,
  type CompletionProvider,
  type CompletionRequest,
  type CompletionResponse,
} from '@termi/shared';
import { parseShellCommand } from '../parser/shell-parser.js';
import { fuzzyMatch } from './fuzzy.js';
import { BoundedLruCache } from './cache.js';
import { isSensitiveCommandLine, sanitizeSuggestionText } from './security.js';

export interface CompletionEngineMetrics {
  totalQueries: number;
  cacheHits: number;
  cancelledQueries: number;
  providerErrors: number;
  providerTimeouts: number;
  latencySamplesMs: number[];
  p50LatencyMs: number;
  p95LatencyMs: number;
  cachedP50LatencyMs: number;
  uncachedP50LatencyMs: number;
  cacheStats: {
    size: number;
    maxEntries: number;
    hits: number;
    misses: number;
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

function isValidCompletionItem(item: unknown): item is CompletionItem {
  if (!item || typeof item !== 'object') return false;
  const c = item as Record<string, unknown>;
  return (
    typeof c.id === 'string' &&
    typeof c.label === 'string' &&
    c.label.length > 0 &&
    typeof c.insertText === 'string' &&
    c.insertText.length > 0 &&
    typeof c.replaceStart === 'number' &&
    typeof c.replaceEnd === 'number' &&
    c.replaceStart >= 0 &&
    c.replaceEnd >= c.replaceStart
  );
}

/**
 * Modular, async, local-first Termi IntelliSense Completion Engine.
 * Guarantees:
 * - Strict eligibility & secret-input suppression
 * - Per-provider timeout & error isolation
 * - AbortController cancellation & stale-sequenceId rejection
 * - Fuzzy scoring, deduplication, deterministic ranking, and bounded LRU cache
 */
export class CompletionEngine {
  private readonly providers: CompletionProvider[] = [];
  private readonly responseCache = new BoundedLruCache<CompletionItem[]>(256, 5000);
  private readonly activeControllers = new Map<string, { seq: number; controller: AbortController }>();
  private readonly lastSeenSequence = new Map<string, number>();

  private totalQueries = 0;
  private cacheHits = 0;
  private cancelledQueries = 0;
  private providerErrors = 0;
  private providerTimeouts = 0;
  private readonly allLatencies: number[] = [];
  private readonly cachedLatencies: number[] = [];
  private readonly uncachedLatencies: number[] = [];

  public registerProvider(provider: CompletionProvider): void {
    this.providers.push(provider);
    this.providers.sort((a, b) => b.priority - a.priority);
  }

  public getProviders(): readonly CompletionProvider[] {
    return this.providers;
  }

  public invalidateCache(cwdPrefix?: string): void {
    if (cwdPrefix) {
      this.responseCache.invalidatePrefix(cwdPrefix);
    } else {
      this.responseCache.clear();
    }
  }

  public cancelSession(sessionId: string): void {
    const active = this.activeControllers.get(sessionId);
    if (active) {
      active.controller.abort();
      this.activeControllers.delete(sessionId);
      this.cancelledQueries += 1;
    }
    this.lastSeenSequence.delete(sessionId);
  }

  public async query(request: CompletionRequest): Promise<CompletionResponse> {
    const t0 = performance.now();
    this.totalQueries += 1;

    const { context, mode } = request;
    const commandLine = context.commandLine ?? '';
    const cursorIndex = context.cursorIndex ?? commandLine.length;

    // 0. Reject strictly stale sequenceIds immediately
    const lastSeq = this.lastSeenSequence.get(context.sessionId) ?? -1;
    if (context.sequenceId < lastSeq) {
      return this.emptyResponse(request, t0);
    }
    this.lastSeenSequence.set(context.sessionId, context.sequenceId);

    // 1. Mode & eligibility gates (alternate-screen, secret-input, executing, unintegrated)
    if (mode === 'off') {
      return this.emptyResponse(request, t0, 'user-disabled');
    }

    const eligibility = evaluateIntelliSenseEligibility(context, {
      intelliSenseEnabled: true,
      modalOpen: false,
    });
    if (!eligibility.allowIntelliSense) {
      return this.emptyResponse(request, t0, eligibility.suspendReason);
    }

    // 2. Secret command-line guard (never suggest on tokens/passwords/private keys)
    if (isSensitiveCommandLine(commandLine)) {
      return this.emptyResponse(request, t0, 'secret-input');
    }

    // 3. Cancel any older in-flight query for this session & reject stale sequenceIds
    const prev = this.activeControllers.get(context.sessionId);
    if (prev) {
      if (context.sequenceId < prev.seq) {
        return this.emptyResponse(request, t0);
      }
      prev.controller.abort();
      this.cancelledQueries += 1;
    }

    const controller = new AbortController();
    this.activeControllers.set(context.sessionId, { seq: context.sequenceId, controller });

    const maxResults = Math.max(5, Math.min(40, request.maxResults ?? 15));
    const parsed = parseShellCommand(commandLine, cursorIndex, context.shellKind);

    // Cache key scopes by cwd + shell + mode + contextual flags + commandLine + cursor
    const cacheKey = `${context.cwd}|${context.shellKind}|${mode}|${request.includeContextual ? 1 : 0}|${request.includeHistory ? 1 : 0}|${request.triggerKind}|${cursorIndex}|${commandLine}`;

    const cached = this.responseCache.get(cacheKey);
    if (cached) {
      this.cacheHits += 1;
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      this.recordLatency(elapsedMs, true);
      const bounded = cached.slice(0, maxResults);
      return {
        requestId: request.requestId,
        sequenceId: context.sequenceId,
        items: bounded,
        ghostText: computeGhostText(commandLine, cursorIndex, bounded[0]),
        isIncomplete: false,
        cacheHit: true,
        elapsedMs,
      };
    }

    // 4. Select eligible providers for current mode & shell
    const eligibleProviders = this.providers.filter((p) => {
      if (!p.modes.includes(mode)) return false;
      if (p.supportedShells !== '*' && !p.supportedShells.includes(context.shellKind)) return false;
      return true;
    });

    // 5. Execute providers concurrently with per-provider timeout & error isolation
    let isIncomplete = false;
    const providerResults = await Promise.all(
      eligibleProviders.map(async (provider) => {
        const timeoutMs = provider.timeoutMs ?? 160;
        const pController = new AbortController();
        const onParentAbort = () => pController.abort();
        controller.signal.addEventListener('abort', onParentAbort, { once: true });

        let timer: NodeJS.Timeout | null = null;
        try {
          const timeoutPromise = new Promise<CompletionItem[]>((resolve) => {
            timer = setTimeout(() => {
              this.providerTimeouts += 1;
              isIncomplete = true;
              pController.abort();
              resolve([]);
            }, timeoutMs);
          });

          const runPromise = provider.provideCompletions(request, pController.signal).catch(() => {
            this.providerErrors += 1;
            return [] as CompletionItem[];
          });

          const raw = await Promise.race([runPromise, timeoutPromise]);
          return Array.isArray(raw) ? raw : [];
        } catch {
          this.providerErrors += 1;
          return [] as CompletionItem[];
        } finally {
          if (timer) clearTimeout(timer);
          controller.signal.removeEventListener('abort', onParentAbort);
        }
      })
    );

    // 6. Stale-result rejection if superseded while awaiting async providers
    const currentActive = this.activeControllers.get(context.sessionId);
    if (controller.signal.aborted || (currentActive && currentActive.seq !== context.sequenceId)) {
      return this.emptyResponse(request, t0);
    }

    // 7. Normalize, sanitize, fuzzy-score, deduplicate, and rank
    const filterQuery = parsed.currentToken;
    const deduped = new Map<string, CompletionItem>();

    for (const batch of providerResults) {
      for (const rawItem of batch) {
        if (!isValidCompletionItem(rawItem)) continue;

        const cleanLabel = sanitizeSuggestionText(rawItem.label);
        const cleanInsert = sanitizeSuggestionText(rawItem.insertText);
        if (!cleanLabel || !cleanInsert) continue;

        // Match full-line history/snippets against full trimmed line; tokens against currentToken
        const isFullLine = rawItem.kind === 'history' || rawItem.kind === 'snippet';
        const queryForMatch = isFullLine ? commandLine.trim() : filterQuery;

        let matchScore = 100;
        let matchIndices: number[] | undefined;

        if (queryForMatch) {
          // For path completions like ./src/ind, match against basename or full insertText
          const pathBase =
            rawItem.kind === 'path' || rawItem.kind === 'directory'
              ? queryForMatch.slice(Math.max(queryForMatch.lastIndexOf('/'), queryForMatch.lastIndexOf('\\')) + 1)
              : queryForMatch;

          const primaryMatch = fuzzyMatch(pathBase, cleanLabel);
          const fallbackMatch =
            !primaryMatch && cleanInsert !== cleanLabel
              ? fuzzyMatch(queryForMatch, cleanInsert)
              : null;

          const bestMatch = primaryMatch ?? fallbackMatch;
          if (!bestMatch) continue;

          matchScore = bestMatch.score;
          matchIndices = primaryMatch ? bestMatch.indices : undefined;
        }

        const combinedScore = Math.round(matchScore + rawItem.score * 2);

        const normalized: CompletionItem = {
          ...rawItem,
          label: cleanLabel,
          insertText: cleanInsert,
          detail: rawItem.detail ? sanitizeSuggestionText(rawItem.detail) : undefined,
          documentation: rawItem.documentation,
          score: combinedScore,
          matchIndices,
        };

        const dedupeKey = `${normalized.insertText.toLowerCase()}::${normalized.kind === 'history' ? 'hist' : 'tok'}`;
        const existing = deduped.get(dedupeKey);
        if (!existing || normalized.score > existing.score) {
          deduped.set(dedupeKey, normalized);
        }
      }
    }

    const ranked = Array.from(deduped.values())
      .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
      .slice(0, 40);

    if (!isIncomplete) {
      this.responseCache.set(cacheKey, ranked);
    }

    const elapsedMs = Number((performance.now() - t0).toFixed(2));
    this.recordLatency(elapsedMs, false);

    const items = ranked.slice(0, maxResults);
    return {
      requestId: request.requestId,
      sequenceId: context.sequenceId,
      items,
      ghostText: computeGhostText(commandLine, cursorIndex, items[0]),
      isIncomplete,
      cacheHit: false,
      elapsedMs,
    };
  }

  private emptyResponse(
    request: CompletionRequest,
    t0: number,
    suppressedReason?: CompletionResponse['suppressedReason']
  ): CompletionResponse {
    return {
      requestId: request.requestId,
      sequenceId: request.context.sequenceId,
      items: [],
      ghostText: null,
      isIncomplete: false,
      cacheHit: false,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      suppressedReason,
    };
  }

  private recordLatency(ms: number, cached: boolean): void {
    const pushBounded = (arr: number[], val: number) => {
      arr.push(val);
      if (arr.length > 500) arr.shift();
    };
    pushBounded(this.allLatencies, ms);
    pushBounded(cached ? this.cachedLatencies : this.uncachedLatencies, ms);
  }

  public getMetrics(): CompletionEngineMetrics {
    const allSorted = [...this.allLatencies].sort((a, b) => a - b);
    const cachedSorted = [...this.cachedLatencies].sort((a, b) => a - b);
    const uncachedSorted = [...this.uncachedLatencies].sort((a, b) => a - b);

    return {
      totalQueries: this.totalQueries,
      cacheHits: this.cacheHits,
      cancelledQueries: this.cancelledQueries,
      providerErrors: this.providerErrors,
      providerTimeouts: this.providerTimeouts,
      latencySamplesMs: this.allLatencies.slice(-50),
      p50LatencyMs: percentile(allSorted, 50),
      p95LatencyMs: percentile(allSorted, 95),
      cachedP50LatencyMs: percentile(cachedSorted, 50),
      uncachedP50LatencyMs: percentile(uncachedSorted, 50),
      cacheStats: this.responseCache.getStats(),
    };
  }
}

/**
 * Computes non-intrusive inline ghost text suffix when cursor is at the end of
 * the current line and the top suggestion cleanly extends the typed prefix.
 */
export function computeGhostText(
  commandLine: string,
  cursorIndex: number,
  topItem?: CompletionItem
): string | null {
  if (!topItem) return null;
  if (cursorIndex !== commandLine.length) return null;
  if (topItem.replaceEnd !== commandLine.length) return null;

  const existing = commandLine.slice(topItem.replaceStart, topItem.replaceEnd);
  if (!existing) {
    // Only show ghost text after a trailing space for subcommands/git/scripts
    if (commandLine.endsWith(' ') && (topItem.kind === 'subcommand' || topItem.kind === 'git-ref' || topItem.kind === 'script')) {
      return topItem.insertText;
    }
    return null;
  }

  if (
    topItem.insertText.length > existing.length &&
    topItem.insertText.toLowerCase().startsWith(existing.toLowerCase())
  ) {
    return topItem.insertText.slice(existing.length);
  }

  return null;
}
