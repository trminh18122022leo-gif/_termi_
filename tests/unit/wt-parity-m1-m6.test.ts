import { describe, expect, it } from 'vitest';
import {
  buildElevatedLaunchArgs,
  buildExplorerContextMenuCommand,
  detectKeybindingConflicts,
  eventToKeyChord,
  matchKeybindingAction,
  OscIntegrationParser,
  parseTermiCliArgs,
  ProfileOverrideSchema,
  quoteWindowsCommandArg,
  redactSensitiveBufferLines,
  resolveEffectiveKeybindings,
  sanitizeExplorerDirArg,
  UserSettingsSchema,
} from '../../packages/shared/src/index.js';
import {
  extractMarkedText,
  moveMarkCursor,
  type MarkModeState,
} from '../../apps/desktop/src/renderer/terminal/markMode.js';
import {
  createLeafPane,
  resizePaneInDirection,
  setPaneReadOnly,
  splitPaneNode,
  swapPaneWithNeighbor,
} from '../../apps/desktop/src/renderer/terminal/paneTree.js';

describe('Windows Terminal Parity (M1–M6) Unit Suite', () => {
  it('M1.1 parses Windows Terminal–equivalent CLI arguments, subcommands, chains, and `--` tails safely', () => {
    const simple = parseTermiCliArgs(['.']);
    expect(simple.targetWindow).toBe('current');
    expect(simple.actions).toEqual([{ type: 'new-tab', cwd: '.', profile: undefined, title: undefined, tabColor: undefined, command: undefined }]);

    const chained = parseTermiCliArgs([
      '-w',
      '0',
      'new-tab',
      '-p',
      'PowerShell 7',
      '-d',
      'C:\\Projects\\My App',
      '--tabColor',
      '#AEC3F0',
      ';',
      'sp',
      '-H',
      '-s',
      '0.35',
      '--',
      'git',
      'status',
      '-sb',
    ]);
    expect(chained.targetWindow).toBe('current');
    expect(chained.actions).toHaveLength(2);
    expect(chained.actions[0]).toMatchObject({
      type: 'new-tab',
      profile: 'PowerShell 7',
      cwd: 'C:\\Projects\\My App',
      tabColor: '#AEC3F0',
    });
    expect(chained.actions[1]).toMatchObject({
      type: 'split-pane',
      direction: 'horizontal',
      size: 0.35,
      command: ['git', 'status', '-sb'],
    });

    const quake = parseTermiCliArgs(['-w', '_quake']);
    expect(quake.isQuake).toBe(true);
    expect(quake.targetWindow).toBe('_quake');

    const focus = parseTermiCliArgs(['ft', '-t', '2']);
    expect(focus.actions).toEqual([{ type: 'focus-tab', targetIndex: 2, next: false, previous: false }]);
  });

  it('M1.2 quotes Explorer Context Menu paths with spaces, drive roots, and Vietnamese UTF-8 safely', () => {
    const cmd = buildExplorerContextMenuCommand('C:\\Users\\Admin\\AppData\\Local\\Programs\\Termi\\Termi.exe');
    expect(cmd).toBe('"C:\\Users\\Admin\\AppData\\Local\\Programs\\Termi\\Termi.exe" -d "%V"');

    const vnQuoted = quoteWindowsCommandArg('C:\\Dự án Tiếng Việt\\Thư mục có khoảng trắng\\');
    expect(vnQuoted).toBe('"C:\\Dự án Tiếng Việt\\Thư mục có khoảng trắng\\\\"');

    // Fix Windows Explorer drive root `%V` trailing backslash escaping closing quote (`C:"` -> `C:\`)
    expect(sanitizeExplorerDirArg('C:"')).toBe('C:\\');
    expect(sanitizeExplorerDirArg('"C:\\Dự án Tiếng Việt"')).toBe('C:\\Dự án Tiếng Việt');
  });

  it('M1.3 & M4.1 parses OSC 9;4 taskbar progress states and OSC 133 command block marks', () => {
    const parser = new OscIntegrationParser();

    const pNormal = parser.feed('\x1b]9;4;1;65\x07');
    expect(pNormal?.progress).toEqual({ state: 'normal', value: 65 });

    const pError = parser.feed('\x1b]9;4;2;80\x07');
    expect(pError?.progress).toEqual({ state: 'error', value: 80 });

    const pIndet = parser.feed('\x1b]9;4;3\x07');
    expect(pIndet?.progress).toEqual({ state: 'indeterminate', value: 0 });

    const pPaused = parser.feed('\x1b]9;4;4;40\x07');
    expect(pPaused?.progress).toEqual({ state: 'paused', value: 40 });

    const pClear = parser.feed('\x1b]9;4;0\x07');
    expect(pClear?.progress).toEqual({ state: 'none', value: 0 });

    expect(parser.feed('\x1b]133;A\x07')?.osc133Marker).toBe('A');
    expect(parser.feed('\x1b]133;C\x07')?.osc133Marker).toBe('C');
    const done = parser.feed('\x1b]133;D;127\x07');
    expect(done?.osc133Marker).toBe('D');
    expect(done?.exitCode).toBe(127);
  });

  it('M2.3 supports keyboard pane resize, pane swap, and read-only lock without mutating siblings', () => {
    const leafA = createLeafPane('sess_a', 'pwsh') as Extract<ReturnType<typeof createLeafPane>, { type: 'leaf' }>;
    const leafB = createLeafPane('sess_b', 'pwsh') as Extract<ReturnType<typeof createLeafPane>, { type: 'leaf' }>;
    const split = splitPaneNode(leafA, leafA.id, 'vertical', leafB, 0.5);
    expect(split.type).toBe('split');

    const resized = resizePaneInDirection(split, leafA.id, 'right', 0.1);
    expect(resized.type === 'split' && resized.ratio).toBeCloseTo(0.6, 2);

    const swapped = swapPaneWithNeighbor(split, leafA.id);
    expect(swapped.type === 'split' && swapped.first.type === 'leaf' && swapped.first.sessionId).toBe('sess_b');

    const locked = setPaneReadOnly(split, leafA.id, true);
    expect(locked.type === 'split' && locked.first.type === 'leaf' && locked.first.readOnly).toBe(true);
    expect(locked.type === 'split' && locked.second.type === 'leaf' && locked.second.readOnly).toBe(false);
  });

  it('M3 validates elevated launch arguments and rejects shell/newline injection', () => {
    const valid = buildElevatedLaunchArgs({ profileId: 'win-pwsh', cwd: 'C:\\termi' });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.args).toEqual(['--elevated', '-p', 'win-pwsh', '-d', 'C:\\termi']);
    }

    const badProfile = buildElevatedLaunchArgs({ profileId: 'pwsh; calc.exe' });
    expect(badProfile.ok).toBe(false);

    const badCwd = buildElevatedLaunchArgs({ cwd: 'C:\\termi\r\ncalc.exe' });
    expect(badCwd.ok).toBe(false);
  });

  it('M4.2 computes Mark Mode keyboard cursor movement and multi-line text extraction accurately', () => {
    const lines = ['hello world from termi   ', 'second line Vietnamese Tiếng Việt', 'third line end'];
    const getLineText = (l: number) => lines[l] ?? '';
    let state: MarkModeState = {
      active: true,
      sessionId: 'sess_1',
      cursor: { line: 0, col: 0 },
      anchor: null,
    };

    // Word jump right + extend selection across lines
    state = moveMarkCursor(state, 'wordRight', {
      extending: false,
      cols: 80,
      rows: 24,
      totalLines: lines.length,
      getLineText,
    });
    expect(state.cursor).toEqual({ line: 0, col: 6 });

    state = moveMarkCursor(state, 'down', {
      extending: true,
      cols: 80,
      rows: 24,
      totalLines: lines.length,
      getLineText,
    });
    state = moveMarkCursor(state, 'end', {
      extending: true,
      cols: 80,
      rows: 24,
      totalLines: lines.length,
      getLineText,
    });

    const extracted = extractMarkedText(state, getLineText, true);
    expect(extracted).toBe('world from termi\nsecond line Vietnamese Tiếng Việt');
  });

  it('M4.3 redacts API keys, tokens, passwords, and private keys before scrollback persistence', () => {
    const input = [
      'PS C:\\termi> git status',
      'GITHUB_TOKEN=ghp_1234567890abcdefghijklmnop',
      'Authorization: Bearer sk-secretkey1234567890abcdef',
      '-----BEGIN OPENSSH PRIVATE KEY-----',
      'b3BlbnNzaC1rZXktdjEAAAAABG5vbmU=',
      '-----END OPENSSH PRIVATE KEY-----',
      'normal output line',
    ];
    const { lines, redactedCount } = redactSensitiveBufferLines(input, 50);
    expect(redactedCount).toBeGreaterThanOrEqual(4);
    const joined = lines.join('\n');
    expect(joined).toContain('PS C:\\termi> git status');
    expect(joined).toContain('normal output line');
    expect(joined).not.toContain('ghp_1234567890abcdefghijklmnop');
    expect(joined).not.toContain('sk-secretkey1234567890abcdef');
    expect(joined).not.toContain('b3BlbnNzaC1rZXktdjEAAAAABG5vbmU=');
  });

  it('M5 validates Per-Profile Zod v4 overrides and Keybinding conflict detection', () => {
    const ov = ProfileOverrideSchema.parse({
      name: 'Admin PowerShell',
      elevate: true,
      tabColor: '#AEC3F0',
      fontSize: 15,
      cursorStyle: 'block',
      bellStyle: 'visual',
      retroEffect: true,
    });
    expect(ov.elevate).toBe(true);

    const parsedSettings = UserSettingsSchema.parse({
      schemaVersion: 1,
      backdropMaterial: 'mica',
      profileOverrides: { 'win-pwsh': ov },
      keybindings: {
        newTab: 'Ctrl+Shift+T',
        newWindow: 'Ctrl+Shift+T',
      },
    });
    expect(parsedSettings.backdropMaterial).toBe('mica');

    const effective = resolveEffectiveKeybindings(parsedSettings.keybindings, 'win32');
    const conflicts = detectKeybindingConflicts(effective);
    expect(conflicts.some((c) => c.chord === 'Ctrl+Shift+T' && c.actions.includes('newTab') && c.actions.includes('newWindow'))).toBe(true);

    const chord = eventToKeyChord({ ctrlKey: true, altKey: false, shiftKey: true, metaKey: false, key: 'm' });
    expect(chord).toBe('Ctrl+Shift+M');
    expect(matchKeybindingAction(chord, effective)).toBe('toggleMarkMode');
  });
});
