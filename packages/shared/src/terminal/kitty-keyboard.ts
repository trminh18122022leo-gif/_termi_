/**
 * Kitty Keyboard Protocol (CSI u / Progressive Enhancement)
 * Spec: https://sw.kovidgoyal.net/kitty/keyboard-protocol/
 *
 * Pure browser + Node compatible state machine and key event encoder.
 */

export const KITTY_KEYBOARD_FLAGS = {
  DISAMBIGUATE: 1,
  REPORT_EVENTS: 2,
  REPORT_ALTERNATE: 4,
  REPORT_ALL_KEYS: 8,
  REPORT_TEXT: 16,
} as const;

const MAX_STACK_DEPTH = 16;
const ALL_FLAGS_MASK =
  KITTY_KEYBOARD_FLAGS.DISAMBIGUATE |
  KITTY_KEYBOARD_FLAGS.REPORT_EVENTS |
  KITTY_KEYBOARD_FLAGS.REPORT_ALTERNATE |
  KITTY_KEYBOARD_FLAGS.REPORT_ALL_KEYS |
  KITTY_KEYBOARD_FLAGS.REPORT_TEXT;

/**
 * Per-terminal Kitty keyboard flag stack (max depth 16).
 */
export class KittyKeyboardState {
  private readonly stack: number[] = [];

  public getFlags(): number {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1] : 0;
  }

  public getDepth(): number {
    return this.stack.length;
  }

  public push(flags: number): void {
    const masked = Math.max(0, flags) & ALL_FLAGS_MASK;
    if (this.stack.length >= MAX_STACK_DEPTH) {
      this.stack.shift();
    }
    this.stack.push(masked);
  }

  public pop(count = 1): void {
    const n = Math.max(1, count | 0);
    for (let i = 0; i < n; i++) {
      if (this.stack.length === 0) break;
      this.stack.pop();
    }
  }

  /**
   * Implements `CSI = flags ; mode u`:
   *   mode 1 (default): replace current flags
   *   mode 2: bitwise OR
   *   mode 3: bitwise AND-NOT
   */
  public set(flags: number, mode = 1): void {
    const masked = Math.max(0, flags) & ALL_FLAGS_MASK;
    const current = this.getFlags();
    let next = current;
    if (mode === 1) {
      next = masked;
    } else if (mode === 2) {
      next = current | masked;
    } else if (mode === 3) {
      next = current & ~masked;
    } else {
      return;
    }
    if (this.stack.length === 0) {
      this.stack.push(next);
    } else {
      this.stack[this.stack.length - 1] = next;
    }
  }

  public reset(): void {
    this.stack.length = 0;
  }

  /**
   * Crash-safety reset on RIS (`ESC c`). Returns `true` when non-empty state was cleared.
   */
  public onRis(): boolean {
    if (this.stack.length === 0) return false;
    this.reset();
    return true;
  }

  /**
   * Crash-safety reset on alt-screen exit (`CSI ? 1049/1047/47 l`).
   */
  public onAltScreenExit(params: ReadonlyArray<number | number[]>): boolean {
    const exitedAlt = params.some((p) => typeof p === 'number' && isAltScreenExitDecrstParam(p));
    if (!exitedAlt || this.stack.length === 0) return false;
    this.reset();
    return true;
  }

  /**
   * Crash-safety reset on fresh shell prompt start (`OSC 133;A` / `OSC 633;A`).
   */
  public onOsc133Marker(markerOrPayload: string): boolean {
    if (!isOsc133PromptStartPayload(markerOrPayload) || this.stack.length === 0) return false;
    this.reset();
    return true;
  }
}

export function isAltScreenExitDecrstParam(param: number): boolean {
  return param === 1049 || param === 1047 || param === 47;
}

export function isOsc133PromptStartPayload(data: string): boolean {
  return data === 'A' || data.startsWith('A;');
}

export interface KittyKeyInput {
  key: string;
  code: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
  type: 'keydown' | 'keyup';
}

const MODIFIER_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'AltGraph',
  'CapsLock',
  'NumLock',
  'ScrollLock',
]);

const MODIFIER_KEY_CODES: Record<string, number> = {
  ShiftLeft: 57441,
  ControlLeft: 57442,
  AltLeft: 57443,
  MetaLeft: 57444,
  ShiftRight: 57447,
  ControlRight: 57448,
  AltRight: 57449,
  MetaRight: 57450,
  CapsLock: 57358,
  NumLock: 57360,
  ScrollLock: 57359,
};

const FUNCTIONAL_CSI_U_KEYS: Record<string, number> = {
  Escape: 27,
  Enter: 13,
  Tab: 9,
  Backspace: 127,
};

const TILDE_KEYS: Record<string, number> = {
  Insert: 2,
  Delete: 3,
  PageUp: 5,
  PageDown: 6,
  F5: 15,
  F6: 17,
  F7: 18,
  F8: 19,
  F9: 20,
  F10: 21,
  F11: 23,
  F12: 24,
};

const LETTER_KEYS: Record<string, string> = {
  ArrowUp: 'A',
  ArrowDown: 'B',
  ArrowRight: 'C',
  ArrowLeft: 'D',
  Home: 'H',
  End: 'F',
  F1: 'P',
  F2: 'Q',
  F4: 'S',
};

function computeModifierMask(ev: KittyKeyInput): number {
  let mod = 0;
  if (ev.shiftKey) mod |= 1;
  if (ev.altKey) mod |= 2;
  if (ev.ctrlKey) mod |= 4;
  if (ev.metaKey) mod |= 8;
  return mod + 1;
}

function eventTypeCode(ev: KittyKeyInput): number {
  if (ev.type === 'keyup') return 3;
  if (ev.repeat) return 2;
  return 1;
}

function resolveUnshiftedCodepoint(ev: KittyKeyInput): number | null {
  if (/^Key[A-Z]$/.test(ev.code)) {
    return ev.code.charCodeAt(3) + 32; // lowercase ASCII letter
  }
  if (/^Digit[0-9]$/.test(ev.code)) {
    return ev.code.charCodeAt(5);
  }
  const chars = Array.from(ev.key);
  if (chars.length === 1) {
    const cp = chars[0].codePointAt(0);
    if (cp !== undefined && cp >= 0x20) {
      return cp;
    }
  }
  return null;
}

function buildModifierAndEvent(mod: number, evType: number, reportEvents: boolean): string {
  const includeEvent = reportEvents && evType !== 1;
  if (mod === 1 && !includeEvent) return '';
  if (includeEvent) return `${mod}:${evType}`;
  return String(mod);
}

/**
 * Encodes a keyboard event according to the active Kitty keyboard protocol flags.
 * Returns `null` when the key should fall through to legacy VT/xterm.js handling.
 */
export function encodeKittyKeyEvent(ev: KittyKeyInput, flags: number): string | null {
  if (flags <= 0) return null;

  const disambiguate = Boolean(flags & KITTY_KEYBOARD_FLAGS.DISAMBIGUATE);
  const reportEvents = Boolean(flags & KITTY_KEYBOARD_FLAGS.REPORT_EVENTS);
  const reportAll = Boolean(flags & KITTY_KEYBOARD_FLAGS.REPORT_ALL_KEYS);
  const reportText = Boolean(flags & KITTY_KEYBOARD_FLAGS.REPORT_TEXT);

  // Only emit keyup when REPORT_EVENTS is negotiated
  if (ev.type === 'keyup' && !reportEvents) {
    return null;
  }

  const mod = computeModifierMask(ev);
  const hasAnyMod = mod > 1;
  const evType = eventTypeCode(ev);
  const modEvent = buildModifierAndEvent(mod, evType, reportEvents);

  // Bare modifier keys are only reported under REPORT_ALL_KEYS
  if (MODIFIER_KEYS.has(ev.key)) {
    if (!reportAll) return null;
    const modCode = MODIFIER_KEY_CODES[ev.code];
    if (!modCode) return null;
    return modEvent ? `\x1b[${modCode};${modEvent}u` : `\x1b[${modCode}u`;
  }

  // F3 uses `13~` in Kitty spec
  if (ev.key === 'F3') {
    if (!disambiguate && !reportAll && !reportEvents) return null;
    if (ev.type === 'keydown' && !ev.repeat && !hasAnyMod && !reportAll) return null;
    return modEvent ? `\x1b[13;${modEvent}~` : '\x1b[13~';
  }

  // Functional keys represented with `~`
  if (ev.key in TILDE_KEYS) {
    const num = TILDE_KEYS[ev.key];
    if (!reportAll && ev.type === 'keydown' && !ev.repeat && !hasAnyMod) {
      return null;
    }
    if (!reportEvents && !reportAll && !hasAnyMod) return null;
    return modEvent ? `\x1b[${num};${modEvent}~` : `\x1b[${num}~`;
  }

  // Arrow, Home, End, F1, F2, F4
  if (ev.key in LETTER_KEYS) {
    const finalChar = LETTER_KEYS[ev.key];
    if (!reportAll && ev.type === 'keydown' && !ev.repeat && !hasAnyMod) {
      return null;
    }
    if (!reportEvents && !reportAll && !hasAnyMod) return null;
    const param = modEvent || '1';
    return `\x1b[1;${param}${finalChar}`;
  }

  // Escape, Enter, Tab, Backspace -> CSI u
  if (ev.key in FUNCTIONAL_CSI_U_KEYS) {
    const keyCode = FUNCTIONAL_CSI_U_KEYS[ev.key];
    const shouldEncode =
      reportAll ||
      (reportEvents && evType !== 1) ||
      (ev.key === 'Escape' && disambiguate) ||
      (disambiguate && hasAnyMod);

    if (!shouldEncode) return null;
    return modEvent ? `\x1b[${keyCode};${modEvent}u` : `\x1b[${keyCode}u`;
  }

  // Printable Unicode / ASCII keys
  const baseCodepoint = resolveUnshiftedCodepoint(ev);
  if (baseCodepoint === null) return null;

  const hasNonShiftMod = ev.ctrlKey || ev.altKey || ev.metaKey;
  const shouldEncodePrintable =
    reportAll ||
    (reportEvents && evType !== 1 && (hasNonShiftMod || reportAll)) ||
    (disambiguate && hasNonShiftMod);

  if (!shouldEncodePrintable) return null;

  // Optionally append shifted/text codepoints when REPORT_TEXT is negotiated
  let textSuffix = '';
  if (reportText && ev.type !== 'keyup' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    const chars = Array.from(ev.key);
    if (chars.length === 1) {
      const textCp = chars[0].codePointAt(0);
      if (textCp !== undefined && textCp >= 0x20) {
        textSuffix = `;${textCp}`;
      }
    }
  }

  if (modEvent) {
    return `\x1b[${baseCodepoint};${modEvent}${textSuffix}u`;
  }
  if (textSuffix) {
    return `\x1b[${baseCodepoint};1${textSuffix}u`;
  }
  return `\x1b[${baseCodepoint}u`;
}
