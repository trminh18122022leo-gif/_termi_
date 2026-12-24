import type { CompletionItem } from '@termi/shared';
import { computeInsertionEdit } from '@termi/intellisense/parser';

const TERMINAL_PROTOCOL_RESPONSE_RE =
  /^(?:\x1b\[[IO]|\x1b\[\??\d+;\d+R|\x1b\[0n|\x1b\[[?>=]?[\d;]*c|\x1b\[\??\d+;\d+\$y|\x1b\[\?\d+u|\x1b\]\d+;[^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP(?:>\||[01]\+r)[^\x1b]*\x1b\\|\x1b\[[468];\d+;\d+t)+$/;

/**
 * Identifies automated terminal emulator protocol responses (focus reporting,
 * cursor position reports, DA/DECRPM, OSC color replies, DCS replies) that
 * xterm.js emits through `onData` and must NEVER taint shell command tracking.
 */
export function isTerminalProtocolResponse(data: string): boolean {
  return data.length > 0 && TERMINAL_PROTOCOL_RESPONSE_RE.test(data);
}

export type BufferConfidence = 'authoritative' | 'uncertain';

export interface TrackedBufferState {
  line: string;
  cursor: number;
  confidence: BufferConfidence;
  sequenceId: number;
}

/**
 * Per-session shell command-buffer tracker strictly gated by OSC 133/633 prompt boundaries.
 * - Never scrapes terminal screen text.
 * - Resets authoritatively on OSC 133;B (prompt ready).
 * - Immediately drops to 'uncertain' on OSC 133;C (executing), Enter, Up/Down history recall,
 *   native Tab, Ctrl+R, alternate-screen, or secret-input so IntelliSense NEVER corrupts
 *   interactive TUIs, REPLs, SSH sessions, or password prompts.
 */
export class CommandBufferTracker {
  private readonly states = new Map<string, TrackedBufferState>();

  public getState(sessionId: string): TrackedBufferState {
    let s = this.states.get(sessionId);
    if (!s) {
      s = { line: '', cursor: 0, confidence: 'uncertain', sequenceId: 0 };
      this.states.set(sessionId, s);
    }
    return s;
  }

  public onPromptReady(sessionId: string): TrackedBufferState {
    const prev = this.getState(sessionId);
    const next: TrackedBufferState = {
      line: '',
      cursor: 0,
      confidence: 'authoritative',
      sequenceId: prev.sequenceId + 1,
    };
    this.states.set(sessionId, next);
    return next;
  }

  public onExecutionStarted(sessionId: string): TrackedBufferState {
    const prev = this.getState(sessionId);
    const next: TrackedBufferState = {
      line: '',
      cursor: 0,
      confidence: 'uncertain',
      sequenceId: prev.sequenceId + 1,
    };
    this.states.set(sessionId, next);
    return next;
  }

  public onAuthoritativeSync(sessionId: string, line: string, cursor: number): TrackedBufferState {
    const prev = this.getState(sessionId);
    const clamped = Math.max(0, Math.min(line.length, cursor));
    const next: TrackedBufferState = {
      line,
      cursor: clamped,
      confidence: 'authoritative',
      sequenceId: prev.sequenceId + 1,
    };
    this.states.set(sessionId, next);
    return next;
  }

  public markUncertain(sessionId: string): TrackedBufferState {
    const prev = this.getState(sessionId);
    const next: TrackedBufferState = {
      ...prev,
      confidence: 'uncertain',
      sequenceId: prev.sequenceId + 1,
    };
    this.states.set(sessionId, next);
    return next;
  }

  /**
   * Processes raw terminal input emitted by xterm.onData ONLY when the session is
   * verified to be at an interactive integrated prompt.
   */
  public applyUserInput(
    sessionId: string,
    data: string,
    eligiblePrompt: boolean
  ): { state: TrackedBufferState; shouldQuery: boolean; triggerChar?: string; ignored?: boolean } {
    if (isTerminalProtocolResponse(data)) {
      return { state: this.getState(sessionId), shouldQuery: false, ignored: true };
    }
    if (!eligiblePrompt) {
      const next = this.onExecutionStarted(sessionId);
      return { state: next, shouldQuery: false };
    }

    const cur = this.getState(sessionId);
    if (cur.confidence !== 'authoritative') {
      // Allow clean reset if user pressed Ctrl+C
      if (data === '\x03') {
        return { state: this.onPromptReady(sessionId), shouldQuery: false };
      }
      return { state: cur, shouldQuery: false };
    }

    let { line, cursor } = cur;
    let shouldQuery = false;
    let triggerChar: string | undefined;

    // Enter / Return -> command submitted, wait for next OSC 133;B
    if (data === '\r' || data === '\n') {
      return { state: this.onExecutionStarted(sessionId), shouldQuery: false };
    }

    // Ctrl+C / Ctrl+D -> line cleared
    if (data === '\x03' || data === '\x04') {
      return { state: this.onPromptReady(sessionId), shouldQuery: false };
    }

    // Ambiguous shell-internal line mutations (Up/Down history, native Tab, Ctrl+R)
    if (
      data === '\t' ||
      data === '\x12' ||
      data === '\x1b[A' ||
      data === '\x1b[B' ||
      data === '\x1bOA' ||
      data === '\x1bOB'
    ) {
      return { state: this.markUncertain(sessionId), shouldQuery: false };
    }

    // Backspace
    if (data === '\x7f' || data === '\x08') {
      if (cursor > 0) {
        line = line.slice(0, cursor - 1) + line.slice(cursor);
        cursor -= 1;
        shouldQuery = line.trim().length > 0;
      }
    } else if (data === '\x1b[3~') {
      // Delete forward
      if (cursor < line.length) {
        line = line.slice(0, cursor) + line.slice(cursor + 1);
        shouldQuery = line.trim().length > 0;
      }
    } else if (data === '\x1b[D' || data === '\x1bOD') {
      cursor = Math.max(0, cursor - 1);
      shouldQuery = line.trim().length > 0;
    } else if (data === '\x1b[C' || data === '\x1bOC') {
      cursor = Math.min(line.length, cursor + 1);
      shouldQuery = line.trim().length > 0;
    } else if (data === '\x1b[H' || data === '\x1b[1~' || data === '\x01') {
      cursor = 0;
    } else if (data === '\x1b[F' || data === '\x1b[4~' || data === '\x05') {
      cursor = line.length;
    } else if (data === '\x15') {
      // Ctrl+U
      line = line.slice(cursor);
      cursor = 0;
    } else if (data === '\x0b') {
      // Ctrl+K
      line = line.slice(0, cursor);
    } else if (data === '\x17') {
      // Ctrl+W (delete previous word)
      const before = line.slice(0, cursor);
      const trimmedEnd = before.replace(/\s+$/, '');
      const lastSpace = trimmedEnd.lastIndexOf(' ');
      const newCursor = lastSpace >= 0 ? lastSpace + 1 : 0;
      line = line.slice(0, newCursor) + line.slice(cursor);
      cursor = newCursor;
      shouldQuery = line.trim().length > 0;
    } else if (data.startsWith('\x1b')) {
      // Unknown escape sequence (Alt+keys, word jumps, etc.) -> drop to uncertain safely
      return { state: this.markUncertain(sessionId), shouldQuery: false };
    } else {
      // Strip bracketed paste wrappers if present, reject multiline pastes from buffer tracking
      const clean = data.replace(/^\x1b\[200~/, '').replace(/\x1b\[201~$/, '');
      if (clean.includes('\r') || clean.includes('\n')) {
        return { state: this.markUncertain(sessionId), shouldQuery: false };
      }
      // Printable characters (including Unicode & Vietnamese)
      if (!/[\x00-\x1F\x7F]/.test(clean)) {
        line = line.slice(0, cursor) + clean + line.slice(cursor);
        cursor += clean.length;
        shouldQuery = true;
        triggerChar = clean.slice(-1);
      }
    }

    const next: TrackedBufferState = {
      line,
      cursor,
      confidence: 'authoritative',
      sequenceId: cur.sequenceId + 1,
    };
    this.states.set(sessionId, next);
    return { state: next, shouldQuery, triggerChar };
  }

  /**
   * Computes exact non-executing PTY write payload for accepting a CompletionItem
   * and updates the tracked editable buffer atomically.
   */
  public applyAcceptedSuggestion(
    sessionId: string,
    item: CompletionItem
  ): { ptyPayload: string; nextState: TrackedBufferState } | null {
    const cur = this.getState(sessionId);
    if (cur.confidence !== 'authoritative') return null;

    const edit = computeInsertionEdit(cur.line, cur.cursor, item);
    const ptyPayload =
      '\x1b[C'.repeat(edit.moveRightCount) +
      '\x7f'.repeat(edit.backspaceCount) +
      edit.writeText;

    const nextState: TrackedBufferState = {
      line: edit.resultingLine,
      cursor: edit.resultingCursor,
      confidence: 'authoritative',
      sequenceId: cur.sequenceId + 1,
    };
    this.states.set(sessionId, nextState);
    return { ptyPayload, nextState };
  }

  public dispose(sessionId: string): void {
    this.states.delete(sessionId);
  }
}

export const commandBufferTracker = new CommandBufferTracker();
