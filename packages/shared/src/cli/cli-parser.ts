export type CliTargetWindow = 'current' | 'new' | '_quake' | string;

export type TermiCliAction =
  | {
      type: 'new-tab';
      profile?: string;
      cwd?: string;
      title?: string;
      tabColor?: string;
      command?: string[];
    }
  | {
      type: 'split-pane';
      direction: 'horizontal' | 'vertical';
      size?: number;
      profile?: string;
      cwd?: string;
      title?: string;
      command?: string[];
    }
  | {
      type: 'focus-tab';
      targetIndex?: number;
      next?: boolean;
      previous?: boolean;
    }
  | {
      type: 'quake';
    };

export interface ParsedTermiCliInvocation {
  targetWindow: CliTargetWindow;
  elevated: boolean;
  isQuake: boolean;
  actions: TermiCliAction[];
  rawWarnings: string[];
}

const TERMI_KNOWN_FLAGS = new Set([
  '-w',
  '--window',
  '-d',
  '--startingDirectory',
  '--cwd',
  '-p',
  '--profile',
  '--title',
  '--tabColor',
  '-H',
  '--horizontal',
  '-V',
  '--vertical',
  '-s',
  '--size',
  '-t',
  '--target',
  '-n',
  '--next',
  '--previous',
  '--elevated',
]);

/**
 * Strips Electron executable, Chromium/Playwright flags, and app entry script from
 * process.argv so only genuine user-supplied Termi CLI arguments are parsed.
 */
export function extractUserCliArgs(argv: string[], isPackaged: boolean): string[] {
  const raw = argv.slice(1);
  const filtered: string[] = [];
  let skippedEntryScript = isPackaged;

  for (let i = 0; i < raw.length; i++) {
    const arg = raw[i];
    if (arg === '--') {
      filtered.push(...raw.slice(i));
      break;
    }

    // In unpackaged dev/test launches (including Playwright Electron), skip the JS/CJS main entrypoint
    if (
      !skippedEntryScript &&
      !arg.startsWith('-') &&
      (/\.(?:c?js|mjs|ts)$/i.test(arg) || arg === '.')
    ) {
      // Only skip `.` if it is the very first non-flag arg of unpackaged `electron .`
      skippedEntryScript = true;
      continue;
    }

    if (arg.startsWith('-')) {
      const baseFlag = arg.split('=')[0];
      if (!TERMI_KNOWN_FLAGS.has(baseFlag)) {
        // Ignore Electron/Chromium/Playwright flags such as --inspect=0, --remote-debugging-port=0, --user-data-dir=...
        if (
          !arg.includes('=') &&
          (baseFlag === '--remote-debugging-port' ||
            baseFlag === '--user-data-dir' ||
            baseFlag === '--inspect')
        ) {
          i += 1;
        }
        continue;
      }
    }

    filtered.push(arg);
  }
  return filtered;
}

/**
 * Splits chained CLI invocations separated by `;` (matching `wt` grammar) while
 * leaving tokens after `--` untouched so command arguments are never split.
 */
function splitChainedSegments(args: string[]): string[][] {
  const segments: string[][] = [];
  let current: string[] = [];
  let inCommandTail = false;

  for (const token of args) {
    if (token === '--') {
      inCommandTail = true;
      current.push(token);
      continue;
    }
    if (!inCommandTail && token === ';') {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
      continue;
    }
    if (!inCommandTail && token.endsWith(';') && token.length > 1) {
      current.push(token.slice(0, -1));
      segments.push(current);
      current = [];
      continue;
    }
    current.push(token);
  }
  if (current.length > 0) {
    segments.push(current);
  }
  return segments;
}

/**
 * Parses Windows Terminal–compatible Termi CLI arguments:
 *   termi .
 *   termi -d C:\Projects -p "PowerShell 7"
 *   termi -w 0 new-tab -d C:\termi ; split-pane -V -s 0.4 -- git status
 *   termi -w _quake
 *   termi --elevated -p "PowerShell 7" -d C:\termi
 */
export function parseTermiCliArgs(userArgs: string[]): ParsedTermiCliInvocation {
  const warnings: string[] = [];
  let targetWindow: CliTargetWindow = 'current';
  let elevated = false;
  let isQuake = false;

  // Strip global flags before first subcommand (`-w/--window`, `--elevated`)
  const remaining: string[] = [];
  let seenDoubleDash = false;
  for (let i = 0; i < userArgs.length; i++) {
    const tok = userArgs[i];
    if (tok === '--') {
      seenDoubleDash = true;
      remaining.push(...userArgs.slice(i));
      break;
    }
    if (!seenDoubleDash && (tok === '-w' || tok === '--window')) {
      const next = userArgs[i + 1];
      if (next !== undefined && next !== ';') {
        targetWindow = next === '0' ? 'current' : next;
        if (next === '_quake') isQuake = true;
        i += 1;
      } else {
        warnings.push('Missing value for -w/--window');
      }
      continue;
    }
    if (!seenDoubleDash && tok.startsWith('--window=')) {
      const val = tok.slice('--window='.length).trim();
      if (val) {
        targetWindow = val === '0' ? 'current' : val;
        if (val === '_quake') isQuake = true;
      }
      continue;
    }
    if (!seenDoubleDash && tok === '--elevated') {
      elevated = true;
      continue;
    }
    remaining.push(tok);
  }

  const segments = splitChainedSegments(remaining);
  const actions: TermiCliAction[] = [];

  for (const seg of segments) {
    if (seg.length === 0) continue;
    let idx = 0;
    const head = seg[0].toLowerCase();

    if (head === 'quake') {
      isQuake = true;
      targetWindow = '_quake';
      actions.push({ type: 'quake' });
      continue;
    }

    if (head === 'focus-tab' || head === 'ft') {
      idx = 1;
      let targetIndex: number | undefined;
      let next = false;
      let previous = false;
      while (idx < seg.length) {
        const t = seg[idx];
        if ((t === '-t' || t === '--target') && seg[idx + 1] !== undefined) {
          const parsed = Number.parseInt(seg[idx + 1], 10);
          if (!Number.isNaN(parsed) && parsed >= 0) targetIndex = parsed;
          idx += 2;
        } else if (t === '-n' || t === '--next') {
          next = true;
          idx += 1;
        } else if (t === '-p' || t === '--previous') {
          previous = true;
          idx += 1;
        } else {
          idx += 1;
        }
      }
      actions.push({ type: 'focus-tab', targetIndex, next, previous });
      continue;
    }

    const isSplit = head === 'split-pane' || head === 'sp';
    const isNewTab = head === 'new-tab' || head === 'nt';
    if (isSplit || isNewTab) {
      idx = 1;
    }

    let profile: string | undefined;
    let cwd: string | undefined;
    let title: string | undefined;
    let tabColor: string | undefined;
    let direction: 'horizontal' | 'vertical' = 'vertical';
    let size: number | undefined;
    let command: string[] | undefined;

    while (idx < seg.length) {
      const t = seg[idx];
      if (t === '--') {
        const tail = seg.slice(idx + 1).filter((s) => s.length > 0);
        if (tail.length > 0) command = tail;
        break;
      }
      if ((t === '-d' || t === '--startingDirectory' || t === '--cwd') && seg[idx + 1] !== undefined) {
        cwd = seg[idx + 1];
        idx += 2;
        continue;
      }
      if ((t === '-p' || t === '--profile') && seg[idx + 1] !== undefined) {
        profile = seg[idx + 1];
        idx += 2;
        continue;
      }
      if (t === '--title' && seg[idx + 1] !== undefined) {
        title = seg[idx + 1].slice(0, 80);
        idx += 2;
        continue;
      }
      if (t === '--tabColor' && seg[idx + 1] !== undefined) {
        const c = seg[idx + 1];
        if (/^#[0-9a-fA-F]{6}$/.test(c)) tabColor = c;
        idx += 2;
        continue;
      }
      if (isSplit && (t === '-H' || t === '--horizontal')) {
        direction = 'horizontal';
        idx += 1;
        continue;
      }
      if (isSplit && (t === '-V' || t === '--vertical')) {
        direction = 'vertical';
        idx += 1;
        continue;
      }
      if (isSplit && (t === '-s' || t === '--size') && seg[idx + 1] !== undefined) {
        const parsed = Number.parseFloat(seg[idx + 1]);
        if (!Number.isNaN(parsed) && parsed >= 0.15 && parsed <= 0.85) {
          size = parsed;
        }
        idx += 2;
        continue;
      }
      // Shorthand `termi .` or `termi C:\path\to\folder`
      if (!t.startsWith('-') && !cwd && !isSplit) {
        cwd = t;
        idx += 1;
        continue;
      }
      warnings.push(`Unrecognized argument: ${t}`);
      idx += 1;
    }

    if (isSplit) {
      actions.push({ type: 'split-pane', direction, size, profile, cwd, title, command });
    } else {
      actions.push({ type: 'new-tab', profile, cwd, title, tabColor, command });
    }
  }

  return {
    targetWindow,
    elevated,
    isQuake,
    actions,
    rawWarnings: warnings,
  };
}

/**
 * Safely quotes an executable path + directory placeholder for Windows HKCU Explorer
 * Context Menu registry commands, handling spaces, trailing backslashes (e.g. `C:\`),
 * and Unicode / Vietnamese characters without shell injection.
 */
export function quoteWindowsCommandArg(arg: string): string {
  // Reject control chars / newlines outright
  const clean = arg.replace(/[\r\n\0]/g, '');
  if (!clean) return '""';
  // Escape double quotes and double any trailing backslashes before closing quote (MSVC argv rules)
  const escaped = clean.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1');
  return `"${escaped}"`;
}

/**
 * Builds the HKCU Explorer Context Menu command string for Directory\shell\Termi\command
 * and Directory\Background\shell\Termi\command.
 * Uses `%V` (Explorer selected directory / background directory) safely quoted.
 */
export function buildExplorerContextMenuCommand(termiExePath: string): string {
  const normalizedExe = termiExePath.replace(/\//g, '\\').replace(/\\+/g, '\\');
  return `${quoteWindowsCommandArg(normalizedExe)} -d "%V"`;
}

/**
 * Normalizes a Windows directory argument received from Explorer (`%V`) where drive roots
 * like `C:\` can accidentally escape a trailing quote into `C:"`.
 */
export function sanitizeExplorerDirArg(rawDir: string): string {
  let trimmed = rawDir.trim().replace(/[\r\n\0]/g, '');
  // Fix drive root escaped-quote artifact (`C:"` -> `C:\`)
  if (/^[A-Za-z]:"$/.test(trimmed)) {
    trimmed = `${trimmed.slice(0, 2)}\\`;
  }
  trimmed = trimmed.replace(/^"+|"+$/g, '');
  if (/^[A-Za-z]:$/.test(trimmed)) {
    trimmed = `${trimmed}\\`;
  }
  return trimmed;
}

/**
 * Validates and builds safe structured arguments for elevated Termi relaunch
 * via Windows UAC `runas` (`ShellExecuteW`). Rejects any injection metacharacters.
 */
export function buildElevatedLaunchArgs(options: {
  profileId?: string;
  cwd?: string;
}): { ok: true; args: string[] } | { ok: false; error: string } {
  const args = ['--elevated'];
  if (options.profileId) {
    if (!/^[A-Za-z0-9._:@/-]{1,128}$/.test(options.profileId)) {
      return { ok: false, error: 'Invalid profileId for elevated launch.' };
    }
    args.push('-p', options.profileId);
  }
  if (options.cwd) {
    if (/[\r\n\0]/.test(options.cwd) || options.cwd.length > 512) {
      return { ok: false, error: 'Invalid working directory for elevated launch.' };
    }
    args.push('-d', sanitizeExplorerDirArg(options.cwd));
  }
  return { ok: true, args };
}
