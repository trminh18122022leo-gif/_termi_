/**
 * Privacy-first OS notification builder and per-session debouncer for Multi-Agent Cockpit.
 * Zero `node:*` imports — safe in both Electron Main and renderer.
 *
 * Security invariant: when `privacyMode === true` (default), `title` and `body` NEVER
 * include terminal output, running commands, OSC 7501 `msg`/`title`, or secrets.
 */
import { redactMcpSecrets } from '../security/mcp-output-sanitizer.js';
import type { AgentCockpitStatus } from './osc7501-parser.js';

export interface AgentNotificationPayload {
  title: string;
  body: string;
  sessionId: string;
  status: AgentCockpitStatus;
  source: 'osc7501' | 'heuristic';
  privacyApplied: boolean;
}

const LABELS_EN: Record<AgentCockpitStatus, string> = {
  idle: 'Idle',
  running: 'Running',
  waiting_input: 'Waiting for input',
  done: 'Completed',
  error: 'Error occurred',
};

const LABELS_VI: Record<AgentCockpitStatus, string> = {
  idle: 'Đang chờ',
  running: 'Đang chạy',
  waiting_input: 'Đang chờ nhập liệu',
  done: 'Đã hoàn tất',
  error: 'Đã gặp lỗi',
};

function sanitizeShortLabel(label: string): string {
  const clean = redactMcpSecrets(label || 'Session')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (clean || 'Session').slice(0, 48);
}

/**
 * Builds a localized notification payload enforcing strict privacy mode by default.
 */
export function buildAgentNotificationPayload(opts: {
  sessionId: string;
  sessionLabel: string;
  status: AgentCockpitStatus;
  source: 'osc7501' | 'heuristic';
  detailMessage?: string;
  locale: 'en' | 'vi';
  privacyMode: boolean;
}): AgentNotificationPayload {
  const label = sanitizeShortLabel(opts.sessionLabel);
  const statusText = opts.locale === 'vi' ? LABELS_VI[opts.status] : LABELS_EN[opts.status];
  const heuristicTag =
    opts.source === 'heuristic' ? (opts.locale === 'vi' ? ' (Suy đoán)' : ' (Heuristic)') : '';
  const title = `Termi · ${label}`;

  if (opts.privacyMode) {
    return {
      title,
      body: `${statusText}${heuristicTag}`,
      sessionId: opts.sessionId,
      status: opts.status,
      source: opts.source,
      privacyApplied: true,
    };
  }

  const safeDetail = opts.detailMessage
    ? redactMcpSecrets(opts.detailMessage)
        .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120)
    : '';

  return {
    title,
    body: safeDetail ? `${statusText}${heuristicTag}: ${safeDetail}` : `${statusText}${heuristicTag}`,
    sessionId: opts.sessionId,
    status: opts.status,
    source: opts.source,
    privacyApplied: false,
  };
}

/**
 * Per-(sessionId, status) cooldown debouncer to prevent OS notification spam.
 */
export class AgentNotificationDebouncer {
  private readonly lastSent = new Map<string, number>();

  constructor(private readonly cooldownMs = 4000) {}

  public shouldSend(sessionId: string, status: AgentCockpitStatus, now = Date.now()): boolean {
    const key = `${sessionId}:${status}`;
    const prev = this.lastSent.get(key);
    if (prev !== undefined && now - prev < this.cooldownMs) {
      return false;
    }
    this.lastSent.set(key, now);
    return true;
  }

  public resetSession(sessionId: string): void {
    const prefix = `${sessionId}:`;
    for (const k of Array.from(this.lastSent.keys())) {
      if (k.startsWith(prefix)) this.lastSent.delete(k);
    }
  }
}
