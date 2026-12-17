export interface MarkCursorPos {
  line: number; // 0-based absolute buffer line
  col: number;  // 0-based column
}

export interface MarkModeState {
  active: boolean;
  sessionId: string | null;
  cursor: MarkCursorPos;
  anchor: MarkCursorPos | null;
}

export type MarkMoveKind =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'home'
  | 'end'
  | 'pageUp'
  | 'pageDown'
  | 'wordLeft'
  | 'wordRight';

export function compareMarkPos(a: MarkCursorPos, b: MarkCursorPos): number {
  if (a.line !== b.line) return a.line - b.line;
  return a.col - b.col;
}

export function normalizeMarkRange(
  anchor: MarkCursorPos,
  cursor: MarkCursorPos
): { start: MarkCursorPos; end: MarkCursorPos } {
  return compareMarkPos(anchor, cursor) <= 0
    ? { start: anchor, end: cursor }
    : { start: cursor, end: anchor };
}

export function moveMarkCursor(
  state: MarkModeState,
  move: MarkMoveKind,
  opts: {
    extending: boolean;
    cols: number;
    rows: number;
    totalLines: number;
    getLineText: (line: number) => string;
  }
): MarkModeState {
  const maxLine = Math.max(0, opts.totalLines - 1);
  const maxCol = Math.max(0, opts.cols - 1);
  let { line, col } = state.cursor;
  const anchor = opts.extending ? (state.anchor ?? { ...state.cursor }) : null;

  const currentText = opts.getLineText(line);

  switch (move) {
    case 'left':
      if (col > 0) col -= 1;
      else if (line > 0) {
        line -= 1;
        col = Math.min(maxCol, opts.getLineText(line).length);
      }
      break;
    case 'right':
      if (col < maxCol) col += 1;
      else if (line < maxLine) {
        line += 1;
        col = 0;
      }
      break;
    case 'up':
      line = Math.max(0, line - 1);
      break;
    case 'down':
      line = Math.min(maxLine, line + 1);
      break;
    case 'home':
      col = 0;
      break;
    case 'end':
      col = Math.min(maxCol, Math.max(0, currentText.trimEnd().length));
      break;
    case 'pageUp':
      line = Math.max(0, line - Math.max(1, opts.rows - 1));
      break;
    case 'pageDown':
      line = Math.min(maxLine, line + Math.max(1, opts.rows - 1));
      break;
    case 'wordLeft': {
      let c = Math.min(col, currentText.length);
      while (c > 0 && /\s/.test(currentText[c - 1] ?? '')) c -= 1;
      while (c > 0 && !/\s/.test(currentText[c - 1] ?? '')) c -= 1;
      col = c;
      break;
    }
    case 'wordRight': {
      const len = currentText.length;
      let c = Math.min(col, len);
      while (c < len && !/\s/.test(currentText[c] ?? '')) c += 1;
      while (c < len && /\s/.test(currentText[c] ?? '')) c += 1;
      col = Math.min(maxCol, c);
      break;
    }
  }

  return {
    ...state,
    cursor: { line, col },
    anchor,
  };
}

export function extractMarkedText(
  state: MarkModeState,
  getLineText: (line: number) => string,
  trimTrailingWhitespace = true
): string {
  if (!state.anchor) return '';
  const { start, end } = normalizeMarkRange(state.anchor, state.cursor);
  if (start.line === end.line) {
    const lineStr = getLineText(start.line);
    const slice = lineStr.slice(start.col, Math.max(start.col, end.col));
    return trimTrailingWhitespace ? slice.trimEnd() : slice;
  }
  const out: string[] = [];
  for (let l = start.line; l <= end.line; l++) {
    const lineStr = getLineText(l);
    let seg: string;
    if (l === start.line) seg = lineStr.slice(start.col);
    else if (l === end.line) seg = lineStr.slice(0, end.col);
    else seg = lineStr;
    out.push(trimTrailingWhitespace ? seg.trimEnd() : seg);
  }
  return out.join('\n');
}
