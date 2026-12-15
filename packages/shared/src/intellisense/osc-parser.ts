import type { PromptState } from '../terminal/types.js';
import { EMPTY_SHELL_CAPABILITY, type ShellIntegrationCapability } from './contracts.js';

export interface OscParserEvent {
  cwd?: string;
  title?: string;
  exitCode?: number;
  promptState?: PromptState;
  commandLine?: string;
  liveBuffer?: string;
  liveCursor?: number;
  isAlternateScreen?: boolean;
  isSecretInput?: boolean;
  capability?: ShellIntegrationCapability;
}

const SECRET_PROMPT_PATTERNS = [
  /\bpassword(?:\s+for\s+[^:]+)?\s*:\s*$/i,
  /\bpassphrase(?:\s+for\s+[^:]+)?\s*:\s*$/i,
  /\benter\s+pin(?:\s+for\s+[^:]+)?\s*:\s*$/i,
  /\bsudo\b.*password.*:\s*$/i,
  /\bverification\s+code\s*:\s*$/i,
  /\btoken\s*:\s*$/i,
];

/**
 * Incremental VT/OSC stream parser for shell integration markers:
 * - OSC 133 (FinalTerm / Windows Terminal / WezTerm / Ghostty): A, B, C, D;<exit>
 * - OSC 633 (VS Code shell integration): A, B, C, D;<exit>, E;<cmd>, P;Cwd=<path>
 * - OSC 7 (file://host/path CWD notification)
 * - OSC 0 / 2 (Window/Tab title)
 * - OSC 9;9;<path> (Windows Terminal / ConPTY CWD notification)
 * - DECSET/DECRST 1049 / 47 / 1047 (Alternate screen buffer detection for vim, nano, htop, TUIs)
 * - Secret prompt heuristic (suspends IntelliSense on password/passphrase prompts)
 */
export class OscIntegrationParser {
  private buffer = '';
  private capability: ShellIntegrationCapability = { ...EMPTY_SHELL_CAPABILITY };
  private promptState: PromptState = 'unknown';
  private isAlternateScreen = false;
  private isSecretInput = false;
  private lastTail = '';

  public getCapability(): ShellIntegrationCapability {
    return { ...this.capability };
  }

  public getState() {
    return {
      promptState: this.promptState,
      isAlternateScreen: this.isAlternateScreen,
      isSecretInput: this.isSecretInput,
      capability: this.getCapability(),
    };
  }

  public feed(chunk: string): OscParserEvent | null {
    if (!chunk) return null;

    const combined = this.buffer + chunk;
    // Keep bounded carry-over for split escape sequences (max 4KB)
    this.buffer = '';

    const event: OscParserEvent = {};
    let changed = false;

    // 1. Detect alternate screen buffer toggles (CSI ? 1049 h/l, ? 47 h/l, ? 1047 h/l)
    const altRegex = /\x1b\[\?(?:1049|1047|47)([hl])/g;
    let altMatch: RegExpExecArray | null;
    while ((altMatch = altRegex.exec(combined)) !== null) {
      const entering = altMatch[1] === 'h';
      if (entering !== this.isAlternateScreen) {
        this.isAlternateScreen = entering;
        event.isAlternateScreen = entering;
        changed = true;
      }
    }

    // 2. Parse complete OSC sequences: ESC ] <code> ; <payload> (BEL | ESC \)
    const oscRegex = /\x1b\](\d+);([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
    let oscMatch: RegExpExecArray | null;
    let lastIndex = 0;

    while ((oscMatch = oscRegex.exec(combined)) !== null) {
      lastIndex = oscRegex.lastIndex;
      const code = oscMatch[1];
      const payload = oscMatch[2];

      if (code === '0' || code === '2') {
        const cleanTitle = payload.trim().slice(0, 160);
        if (cleanTitle) {
          event.title = cleanTitle;
          changed = true;
        }
      } else if (code === '7') {
        const cwd = parseOsc7Path(payload);
        if (cwd) {
          event.cwd = cwd;
          this.capability.cwdTracking = true;
          event.capability = this.getCapability();
          changed = true;
        }
      } else if (code === '9') {
        // Windows Terminal / ConPTY OSC 9;9;<cwd>
        if (payload.startsWith('9;')) {
          const cwd = payload.slice(2).trim();
          if (cwd) {
            event.cwd = cwd;
            this.capability.cwdTracking = true;
            event.capability = this.getCapability();
            changed = true;
          }
        }
      } else if (code === '133' || code === '633') {
        const parts = payload.split(';');
        const marker = parts[0];
        this.markProtocol(code === '633' ? 'osc-633' : 'osc-133');

        if (marker === 'A') {
          this.promptState = 'prompt';
          this.isSecretInput = false;
          event.promptState = 'prompt';
          event.isSecretInput = false;
          this.capability.promptDetection = true;
          event.capability = this.getCapability();
          changed = true;
        } else if (marker === 'B') {
          this.promptState = 'command';
          event.promptState = 'command';
          this.capability.promptDetection = true;
          event.capability = this.getCapability();
          changed = true;
        } else if (marker === 'C') {
          this.promptState = 'executing';
          event.promptState = 'executing';
          changed = true;
        } else if (marker === 'D') {
          this.promptState = 'unknown';
          event.promptState = 'unknown';
          if (parts[1] !== undefined && parts[1] !== '') {
            const parsedCode = Number.parseInt(parts[1], 10);
            if (!Number.isNaN(parsedCode)) {
              event.exitCode = parsedCode;
              this.capability.exitCodeTracking = true;
              event.capability = this.getCapability();
            }
          }
          changed = true;
        } else if (code === '633' && marker === 'E' && parts[1] !== undefined) {
          event.commandLine = decodeOsc633String(parts[1]);
          this.capability.commandBufferSync = true;
          event.capability = this.getCapability();
          changed = true;
        } else if (code === '633' && marker === 'P' && parts[1]) {
          for (let i = 1; i < parts.length; i++) {
            const prop = parts[i];
            if (prop.startsWith('Cwd=')) {
              const cwd = decodeOsc633String(prop.slice(4));
              if (cwd) {
                event.cwd = cwd;
                this.capability.cwdTracking = true;
                event.capability = this.getCapability();
                changed = true;
              }
            } else if (prop.startsWith('Buffer=')) {
              event.liveBuffer = decodeOsc633String(prop.slice(7));
              this.capability.commandBufferSync = true;
              event.capability = this.getCapability();
              changed = true;
            } else if (prop.startsWith('Cursor=')) {
              const parsedCursor = Number.parseInt(prop.slice(7), 10);
              if (!Number.isNaN(parsedCursor) && parsedCursor >= 0) {
                event.liveCursor = parsedCursor;
                this.capability.cursorTracking = true;
                event.capability = this.getCapability();
                changed = true;
              }
            }
          }
        }
      }
    }

    // Preserve any incomplete trailing ESC ] sequence across chunk boundaries
    const trailingEsc = combined.lastIndexOf('\x1b]');
    if (trailingEsc >= lastIndex && combined.length - trailingEsc < 2048) {
      this.buffer = combined.slice(trailingEsc);
    }

    // 3. Secret-input heuristic on visible plain text tail (when not in alt screen)
    const visibleTail = stripAnsi(combined).slice(-160);
    this.lastTail = (this.lastTail + visibleTail).slice(-160);
    if (!this.isAlternateScreen) {
      const looksSecret = SECRET_PROMPT_PATTERNS.some((re) => re.test(this.lastTail.trimEnd()));
      if (looksSecret && !this.isSecretInput) {
        this.isSecretInput = true;
        this.capability.secretInputDetection = true;
        event.isSecretInput = true;
        event.capability = this.getCapability();
        changed = true;
      } else if (!looksSecret && this.isSecretInput && visibleTail.includes('\n')) {
        this.isSecretInput = false;
        event.isSecretInput = false;
        changed = true;
      }
    }

    return changed ? event : null;
  }

  private markProtocol(proto: 'osc-133' | 'osc-633'): void {
    if (this.capability.protocol === 'none') {
      this.capability.protocol = proto;
    } else if (this.capability.protocol !== proto) {
      this.capability.protocol = 'hybrid';
    }
  }
}

function parseOsc7Path(payload: string): string | null {
  try {
    if (!payload.startsWith('file://')) return null;
    const url = new URL(payload);
    let p = decodeURIComponent(url.pathname);
    // On Windows file:///C:/Users/... -> C:\Users\...
    if (/^\/[A-Za-z]:\//.test(p)) {
      p = p.slice(1).replace(/\//g, '\\');
    }
    return p || null;
  } catch {
    return null;
  }
}

function decodeOsc633String(raw: string): string {
  return raw.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  );
}

function stripAnsi(input: string): string {
  return input
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}
