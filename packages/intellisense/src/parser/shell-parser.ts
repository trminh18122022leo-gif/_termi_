import type { CompletionItem, ShellKind } from '@termi/shared';

export interface ParsedToken {
  raw: string;
  value: string;
  start: number;
  end: number;
  quoteChar: "'" | '"' | null;
  unclosedQuote: boolean;
}

export interface ParsedShellCommand {
  shellKind: ShellKind;
  fullCommandLine: string;
  cursorIndex: number;
  segmentStart: number;
  segmentText: string;
  tokens: ParsedToken[];
  commandName: string;
  commandNameLower: string;
  argsBeforeCursor: string[];
  currentToken: string;
  currentTokenRaw: string;
  quoteChar: "'" | '"' | null;
  replaceStart: number;
  replaceEnd: number;
  isCommandPosition: boolean;
  isFlagPosition: boolean;
  isEnvVarPosition: boolean;
  envPrefix: string;
  isPathLike: boolean;
  hasTrailingSpace: boolean;
}

const PATH_EXPECTING_COMMANDS = new Set([
  'cd',
  'sl',
  'set-location',
  'pushd',
  'ls',
  'dir',
  'gci',
  'get-childitem',
  'cat',
  'gc',
  'get-content',
  'type',
  'cp',
  'copy',
  'copy-item',
  'mv',
  'move',
  'move-item',
  'rm',
  'del',
  'ri',
  'remove-item',
  'mkdir',
  'md',
  'ni',
  'new-item',
  'touch',
  'code',
  'vim',
  'nvim',
  'nano',
  'node',
  'python',
  'python3',
  'py',
  'chmod',
  'chown',
  'tar',
  'head',
  'tail',
  'less',
  'more',
  'rg',
  'grep',
  'find',
  'test-path',
]);

function isPowerShell(shellKind: ShellKind): boolean {
  return shellKind === 'pwsh' || shellKind === 'powershell';
}

function getEscapeChar(shellKind: ShellKind): string {
  if (isPowerShell(shellKind)) return '`';
  if (shellKind === 'cmd') return '^';
  return '\\';
}

/**
 * Finds the active command segment containing cursorIndex across pipes/chains/newlines.
 */
function locateActiveSegment(commandLine: string, cursorIndex: number, shellKind: ShellKind): {
  start: number;
  end: number;
} {
  const escChar = getEscapeChar(shellKind);
  let quote: "'" | '"' | null = null;
  let segStart = 0;
  let segEnd = commandLine.length;

  for (let i = 0; i < commandLine.length; i++) {
    const ch = commandLine[i];

    if (ch === escChar && quote !== "'" && i + 1 < commandLine.length) {
      i += 1;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }

    const isTwoCharOp =
      (ch === '&' && commandLine[i + 1] === '&') ||
      (ch === '|' && commandLine[i + 1] === '|');
    const isOneCharOp = ch === '|' || ch === ';' || ch === '\n';

    if (isTwoCharOp || isOneCharOp) {
      const opLen = isTwoCharOp ? 2 : 1;
      if (i + opLen <= cursorIndex) {
        segStart = i + opLen;
      } else if (i >= cursorIndex) {
        segEnd = i;
        break;
      }
      if (isTwoCharOp) i += 1;
    }
  }

  return { start: segStart, end: segEnd };
}

function tokenizeSegment(
  fullCommandLine: string,
  segStart: number,
  segEnd: number,
  shellKind: ShellKind
): ParsedToken[] {
  const tokens: ParsedToken[] = [];
  const escChar = getEscapeChar(shellKind);
  let i = segStart;

  while (i < segEnd) {
    while (i < segEnd && (fullCommandLine[i] === ' ' || fullCommandLine[i] === '\t' || fullCommandLine[i] === '\r')) {
      i += 1;
    }
    if (i >= segEnd) break;

    const tokenStart = i;
    let value = '';
    let quote: "'" | '"' | null = null;
    let firstQuote: "'" | '"' | null = null;

    while (i < segEnd) {
      const ch = fullCommandLine[i];

      if (quote) {
        if (ch === escChar && quote === '"' && i + 1 < segEnd) {
          value += fullCommandLine[i + 1];
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
          i += 1;
          continue;
        }
        value += ch;
        i += 1;
        continue;
      }

      if (ch === ' ' || ch === '\t' || ch === '\r') {
        break;
      }

      if (ch === "'" || ch === '"') {
        quote = ch;
        if (firstQuote === null) firstQuote = ch;
        i += 1;
        continue;
      }

      if (ch === escChar && i + 1 < segEnd) {
        value += fullCommandLine[i + 1];
        i += 2;
        continue;
      }

      value += ch;
      i += 1;
    }

    tokens.push({
      raw: fullCommandLine.slice(tokenStart, i),
      value,
      start: tokenStart,
      end: i,
      quoteChar: firstQuote,
      unclosedQuote: quote !== null,
    });
  }

  return tokens;
}

export function parseShellCommand(
  commandLine: string,
  rawCursorIndex: number,
  shellKind: ShellKind
): ParsedShellCommand {
  const cursorIndex = Math.max(0, Math.min(commandLine.length, rawCursorIndex));
  const { start: segmentStart, end: segmentEnd } = locateActiveSegment(
    commandLine,
    cursorIndex,
    shellKind
  );
  const tokens = tokenizeSegment(commandLine, segmentStart, segmentEnd, shellKind);

  // Locate token under cursor (inclusive of end boundary so typing at token end matches it)
  let activeIndex = -1;
  for (let idx = 0; idx < tokens.length; idx++) {
    const t = tokens[idx];
    if (cursorIndex >= t.start && cursorIndex <= t.end) {
      activeIndex = idx;
      break;
    }
  }

  let currentToken = '';
  let currentTokenRaw = '';
  let quoteChar: "'" | '"' | null = null;
  let replaceStart = cursorIndex;
  let replaceEnd = cursorIndex;
  let isCommandPosition = false;
  let argsBeforeCursor: string[] = [];
  let commandName = '';

  if (tokens.length === 0) {
    isCommandPosition = true;
  } else if (activeIndex === 0) {
    const t = tokens[0];
    isCommandPosition = true;
    commandName = t.value;
    currentToken = t.value;
    currentTokenRaw = t.raw;
    quoteChar = t.quoteChar;
    replaceStart = t.start;
    replaceEnd = t.end;
  } else if (activeIndex > 0) {
    const t = tokens[activeIndex];
    commandName = tokens[0].value;
    argsBeforeCursor = tokens.slice(1, activeIndex).map((x) => x.value);
    currentToken = t.value;
    currentTokenRaw = t.raw;
    quoteChar = t.quoteChar;
    replaceStart = t.start;
    replaceEnd = t.end;
  } else {
    // Cursor is in whitespace (either before first token or between/after tokens)
    const beforeTokens = tokens.filter((t) => t.end < cursorIndex);
    if (beforeTokens.length === 0) {
      isCommandPosition = true;
    } else {
      commandName = beforeTokens[0].value;
      argsBeforeCursor = beforeTokens.slice(1).map((x) => x.value);
    }
  }

  const commandNameLower = commandName.toLowerCase().replace(/\.exe$/i, '');
  const hasTrailingSpace = cursorIndex > segmentStart && /\s/.test(commandLine[cursorIndex - 1] ?? '');

  // Env var detection per shell syntax
  let isEnvVarPosition = false;
  let envPrefix = '';
  if (isPowerShell(shellKind) && /^\$env:/i.test(currentToken)) {
    isEnvVarPosition = true;
    envPrefix = currentToken.slice(0, 5);
  } else if (!isPowerShell(shellKind) && shellKind !== 'cmd' && currentToken.startsWith('$')) {
    isEnvVarPosition = true;
    envPrefix = currentToken.startsWith('${') ? '${' : '$';
  } else if (shellKind === 'cmd' && currentToken.startsWith('%')) {
    isEnvVarPosition = true;
    envPrefix = '%';
  }

  // Flag detection per shell syntax
  const isFlagPosition =
    !isCommandPosition &&
    !isEnvVarPosition &&
    (currentToken.startsWith('-') || (shellKind === 'cmd' && currentToken.startsWith('/')));

  // Path heuristic
  const looksLikePathToken =
    currentToken.includes('/') ||
    currentToken.includes('\\') ||
    currentToken.startsWith('.') ||
    currentToken.startsWith('~') ||
    /^[a-zA-Z]:/.test(currentToken);

  const isGitPathSubcommand =
    commandNameLower === 'git' &&
    argsBeforeCursor.length >= 1 &&
    ['add', 'diff', 'restore', 'rm', 'mv'].includes(argsBeforeCursor[0].toLowerCase());

  const isPathLike =
    !isFlagPosition &&
    !isEnvVarPosition &&
    (looksLikePathToken ||
      (!isCommandPosition && (PATH_EXPECTING_COMMANDS.has(commandNameLower) || isGitPathSubcommand)));

  return {
    shellKind,
    fullCommandLine: commandLine,
    cursorIndex,
    segmentStart,
    segmentText: commandLine.slice(segmentStart, segmentEnd),
    tokens,
    commandName,
    commandNameLower,
    argsBeforeCursor,
    currentToken,
    currentTokenRaw,
    quoteChar,
    replaceStart,
    replaceEnd,
    isCommandPosition,
    isFlagPosition,
    isEnvVarPosition,
    envPrefix,
    isPathLike,
    hasTrailingSpace,
  };
}

/**
 * Applies safe shell-specific quoting/escaping for paths and arguments containing spaces
 * or shell metacharacters, while keeping Unicode & Vietnamese text intact.
 */
export function escapeArgumentForShell(
  value: string,
  shellKind: ShellKind,
  existingQuote: "'" | '"' | null = null
): string {
  if (!value) return value;

  if (existingQuote === '"') {
    if (isPowerShell(shellKind)) {
      return `"${value.replace(/`/g, '``').replace(/"/g, '`"').replace(/\$/g, '`$')}"`;
    }
    if (shellKind === 'cmd') {
      return `"${value.replace(/"/g, '""')}"`;
    }
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$')}"`;
  }

  if (existingQuote === "'") {
    if (isPowerShell(shellKind)) {
      return `'${value.replace(/'/g, "''")}'`;
    }
    return `'${value.replace(/'/g, "'\\''")}'`;
  }

  const needsQuoting = /[\s&|;()<>`$!*?[\]{}"'#]/.test(value);
  if (!needsQuoting) return value;

  if (isPowerShell(shellKind)) {
    return `'${value.replace(/'/g, "''")}'`;
  }
  if (shellKind === 'cmd') {
    return `"${value.replace(/"/g, '""')}"`;
  }
  // POSIX (bash, zsh, fish, git-bash)
  if (!value.includes("'")) {
    return `'${value}'`;
  }
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`')}"`;
}

export interface TerminalInsertionEdit {
  /** Number of right-arrow moves before backspacing (for mid-token cursor edits) */
  moveRightCount: number;
  /** Number of backspace characters (\x7f) to erase existing token */
  backspaceCount: number;
  /** Safe literal text to write to the PTY (never contains \r or \n) */
  writeText: string;
  /** Resulting command line after applying edit */
  resultingLine: string;
  /** Resulting cursor position */
  resultingCursor: number;
}

/**
 * Computes the minimal, exact PTY edit sequence to insert a CompletionItem without
 * executing the command or corrupting text after the cursor.
 */
export function computeInsertionEdit(
  commandLine: string,
  cursorIndex: number,
  item: Pick<CompletionItem, 'insertText' | 'replaceStart' | 'replaceEnd' | 'appendSpace'>
): TerminalInsertionEdit {
  const safeInsert = item.insertText.replace(/[\r\n]+/g, ' ');
  const start = Math.max(0, Math.min(commandLine.length, item.replaceStart));
  const end = Math.max(start, Math.min(commandLine.length, item.replaceEnd));
  const clampedCursor = Math.max(0, Math.min(commandLine.length, cursorIndex));

  const nextCharAfterToken = commandLine[end];
  const needsSpace = Boolean(item.appendSpace) && nextCharAfterToken !== ' ';
  const finalInsert = needsSpace ? `${safeInsert} ` : safeInsert;

  const existingSlice = commandLine.slice(start, end);
  const resultingLine = commandLine.slice(0, start) + finalInsert + commandLine.slice(end);
  const resultingCursor = start + finalInsert.length;

  // Fast path: cursor is at token end and finalInsert extends existingSlice cleanly
  if (
    clampedCursor === end &&
    finalInsert.startsWith(existingSlice) &&
    existingSlice.length > 0
  ) {
    return {
      moveRightCount: 0,
      backspaceCount: 0,
      writeText: finalInsert.slice(existingSlice.length),
      resultingLine,
      resultingCursor,
    };
  }

  // General path (supports mid-token & mid-command edits while preserving trailing arguments)
  const moveRightCount = Math.max(0, end - clampedCursor);
  const backspaceCount = Math.max(0, end - start);

  return {
    moveRightCount,
    backspaceCount,
    writeText: finalInsert,
    resultingLine,
    resultingCursor,
  };
}
