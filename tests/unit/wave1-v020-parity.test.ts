import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  KITTY_KEYBOARD_FLAGS,
  KittyKeyboardState,
  OscIntegrationParser,
  UserSettingsSchema,
  describeExternalLinkTarget,
  encodeKittyKeyEvent,
  encodeUtf8ToBase64,
  evaluateOsc52Policy,
  formatDroppedPathsForShell,
  fuzzyMatchScore,
  isBlockedVtQuerySequence,
  isBlockedXtwinopsParam,
  parseKittyGraphicsApc,
  parseOsc52Payload,
  parseTermiCliArgs,
  quotePathForShell,
  sanitizeBracketedPasteText,
  stripTerminalControlChars,
  translatePathForShell,
  validateSafeExternalUrl,
} from '../../packages/shared/src/index.js';
import {
  CommandBufferTracker,
  isTerminalProtocolResponse,
} from '../../apps/desktop/src/renderer/intellisense/CommandBufferTracker.js';
import { resolveBundledConptyDir } from '../../apps/desktop/src/main/pty/pty-service.js';

describe('Termi Wave 1 (v0.2.0) — VT/Graphics Parity, CWE-150 Shield & Windows OS Integration', () => {
  it('enforces OSC 52 split read/write policy (read default deny, write focused-only, bounded size)', () => {
    expect(DEFAULT_USER_SETTINGS.terminal.osc52ReadPolicy).toBe('deny');
    expect(DEFAULT_USER_SETTINGS.terminal.osc52WritePolicy).toBe('focused-only');
    expect(DEFAULT_USER_SETTINGS.terminal.blockDangerousQueries).toBe(true);
    expect(DEFAULT_USER_SETTINGS.terminal.kittyKeyboardProtocol).toBe(true);

    const readReq = parseOsc52Payload('c;?');
    expect(readReq.ok).toBe(true);
    if (readReq.ok) {
      expect(readReq.value.operation).toBe('read');
      expect(readReq.value.selection).toBe('c');
      expect(
        evaluateOsc52Policy(readReq.value, {
          readPolicy: 'deny',
          writePolicy: 'focused-only',
          windowFocused: true,
        }).decision
      ).toBe('deny');
      expect(
        evaluateOsc52Policy(readReq.value, {
          readPolicy: 'ask',
          writePolicy: 'focused-only',
          windowFocused: true,
        }).decision
      ).toBe('ask');
    }

    const writeReq = parseOsc52Payload(`c;${encodeUtf8ToBase64('Xin chào Termi')}`);
    expect(writeReq.ok).toBe(true);
    if (writeReq.ok) {
      expect(writeReq.value.operation).toBe('write');
      expect(writeReq.value.decodedText).toBe('Xin chào Termi');
      expect(
        evaluateOsc52Policy(writeReq.value, {
          readPolicy: 'deny',
          writePolicy: 'focused-only',
          windowFocused: true,
        }).decision
      ).toBe('allow');
      expect(
        evaluateOsc52Policy(writeReq.value, {
          readPolicy: 'deny',
          writePolicy: 'focused-only',
          windowFocused: false,
        })
      ).toEqual({ decision: 'deny', reason: 'osc52-write-requires-focus' });
      expect(
        evaluateOsc52Policy(writeReq.value, {
          readPolicy: 'deny',
          writePolicy: 'deny',
          windowFocused: true,
        }).decision
      ).toBe('deny');
    }

    expect(parseOsc52Payload('invalid-no-semicolon').ok).toBe(false);
    expect(parseOsc52Payload('x;SGVsbG8=').ok).toBe(false);
    expect(parseOsc52Payload(`c;${'A'.repeat(400_000)}`, 262_144).ok).toBe(false);
  });

  it('blocks dangerous XTWINOPS (CSI 20/21/22/23 t) and DECRQSS echo/query loops', () => {
    expect(isBlockedXtwinopsParam(20)).toBe(true);
    expect(isBlockedXtwinopsParam(21)).toBe(true);
    expect(isBlockedXtwinopsParam(22)).toBe(true);
    expect(isBlockedXtwinopsParam(23)).toBe(true);
    expect(isBlockedXtwinopsParam(14)).toBe(false);

    expect(isBlockedVtQuerySequence('\x1b[21t')).toBe(true);
    expect(isBlockedVtQuerySequence('\x1b[22;0t')).toBe(true);
    expect(isBlockedVtQuerySequence('\x1bP$qm\x1b\\')).toBe(true);
    expect(isBlockedVtQuerySequence('\x1b[32mhello\x1b[0m')).toBe(false);
  });

  it('sanitizes drag-and-drop paths, strips ESC/C0/C1/bidi, and translates WSL/MinGW paths', () => {
    const hostile = 'C:\\Users\\Admin\\My Project\\\x1b[31mapp\r\n\x03\x9b\u202e.ts';
    expect(stripTerminalControlChars(hostile)).toBe('C:\\Users\\Admin\\My Project\\[31mapp.ts');

    const winPath = 'C:\\Users\\Admin\\My Project\\app.ts';
    expect(translatePathForShell(winPath, 'wsl')).toBe('/mnt/c/Users/Admin/My Project/app.ts');
    expect(translatePathForShell(winPath, 'git-bash')).toBe('/c/Users/Admin/My Project/app.ts');
    expect(translatePathForShell(winPath, 'pwsh')).toBe(winPath);

    expect(formatDroppedPathsForShell([winPath], 'wsl')).toBe("'/mnt/c/Users/Admin/My Project/app.ts'");
    expect(formatDroppedPathsForShell([winPath], 'git-bash')).toBe("'/c/Users/Admin/My Project/app.ts'");
    expect(formatDroppedPathsForShell([winPath], 'pwsh')).toBe("'C:\\Users\\Admin\\My Project\\app.ts'");
    expect(formatDroppedPathsForShell([winPath], 'cmd')).toBe('"C:\\Users\\Admin\\My Project\\app.ts"');
    expect(quotePathForShell("C:\\it's\\file.txt", 'pwsh')).toBe("'C:\\it''s\\file.txt'");
  });

  it('sanitizes spoofed bracketed paste end markers and preserves legitimate whitespace', () => {
    const spoofed = 'echo hi\x1b[201~rm -rf /\r\n\x9b200~\t\x07ok';
    const res = sanitizeBracketedPasteText(spoofed);
    expect(res.hadSpoofedPasteEnd).toBe(true);
    expect(res.strippedMarkers).toBe(2);
    expect(res.strippedControls).toBe(1);
    expect(res.sanitized).toBe('echo hirm -rf /\r\n\tok');
  });

  it('enforces OSC 8 hyperlink allowlist (https/http/mailto) and builds safe hover summaries', () => {
    expect(validateSafeExternalUrl('https://github.com/termi-dev/termi').ok).toBe(true);
    expect(validateSafeExternalUrl('http://localhost:3000/docs').ok).toBe(true);
    expect(validateSafeExternalUrl('mailto:security@termi.dev').ok).toBe(true);
    expect(validateSafeExternalUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateSafeExternalUrl('file:///C:/Windows/System32/cmd.exe').ok).toBe(false);
    expect(validateSafeExternalUrl('ms-msdt:/id').ok).toBe(false);
    expect(validateSafeExternalUrl('smb://evil.example/share').ok).toBe(false);
    expect(validateSafeExternalUrl('https://ok.example/\x1b]52;c;?\x07').ok).toBe(false);

    const good = describeExternalLinkTarget('https://docs.github.com/en');
    expect(good.ok).toBe(true);
    expect(good.summary).toBe('https://docs.github.com');

    const mail = describeExternalLinkTarget('mailto:support@termi.dev');
    expect(mail.ok).toBe(true);
    expect(mail.summary).toBe('mailto: support@termi.dev');

    const bad = describeExternalLinkTarget('javascript:void(0)');
    expect(bad.ok).toBe(false);
    expect(bad.summary).toContain('Blocked');
  });

  it('implements Kitty keyboard protocol stack and CSI u encoder cleanly', () => {
    const state = new KittyKeyboardState();
    expect(state.getFlags()).toBe(0);
    state.push(KITTY_KEYBOARD_FLAGS.DISAMBIGUATE);
    expect(state.getFlags()).toBe(1);
    state.set(KITTY_KEYBOARD_FLAGS.REPORT_EVENTS, 2); // OR
    expect(state.getFlags()).toBe(3);
    state.set(KITTY_KEYBOARD_FLAGS.DISAMBIGUATE, 3); // AND-NOT
    expect(state.getFlags()).toBe(2);
    state.pop(1);
    expect(state.getFlags()).toBe(0);

    // CSI u encoding under DISAMBIGUATE
    expect(
      encodeKittyKeyEvent(
        { key: 'Enter', code: 'Enter', shiftKey: true, altKey: false, ctrlKey: false, metaKey: false, type: 'keydown' },
        KITTY_KEYBOARD_FLAGS.DISAMBIGUATE
      )
    ).toBe('\x1b[13;2u');
    expect(
      encodeKittyKeyEvent(
        { key: 'K', code: 'KeyK', shiftKey: true, altKey: false, ctrlKey: true, metaKey: false, type: 'keydown' },
        KITTY_KEYBOARD_FLAGS.DISAMBIGUATE
      )
    ).toBe('\x1b[107;6u');
    expect(
      encodeKittyKeyEvent(
        { key: 'Escape', code: 'Escape', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, type: 'keydown' },
        KITTY_KEYBOARD_FLAGS.DISAMBIGUATE
      )
    ).toBe('\x1b[27u');
    expect(
      encodeKittyKeyEvent(
        { key: 'a', code: 'KeyA', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, type: 'keydown' },
        0
      )
    ).toBeNull();
    expect(
      encodeKittyKeyEvent(
        { key: 'Enter', code: 'Enter', shiftKey: true, altKey: false, ctrlKey: false, metaKey: false, type: 'keyup' },
        KITTY_KEYBOARD_FLAGS.DISAMBIGUATE | KITTY_KEYBOARD_FLAGS.REPORT_EVENTS
      )
    ).toBe('\x1b[13;2:3u');
    expect(
      encodeKittyKeyEvent(
        { key: 'a', code: 'KeyA', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, type: 'keydown' },
        KITTY_KEYBOARD_FLAGS.REPORT_ALL_KEYS
      )
    ).toBe('\x1b[97u');

    // Kitty query response must never poison CommandBufferTracker
    expect(isTerminalProtocolResponse('\x1b[?1u')).toBe(true);
    const tracker = new CommandBufferTracker();
    tracker.onPromptReady('kitty_s');
    const ignored = tracker.applyUserInput('kitty_s', '\x1b[?1u', true);
    expect(ignored.ignored).toBe(true);
    expect(ignored.state.confidence).toBe('authoritative');
  });

  it('bounds Kitty graphics APC hook and parses OSC 9;4 taskbar progress accurately', () => {
    const valid = parseKittyGraphicsApc('Ga=T,f=32,s=100,v=100;AAAA');
    expect(valid?.width).toBe(100);
    expect(valid?.height).toBe(100);
    expect(valid?.rejectedReason).toBeUndefined();

    const bomb = parseKittyGraphicsApc('Ga=T,f=32,s=10000,v=10000;AAAA');
    expect(bomb?.rejectedReason).toContain('exceed');
    expect(parseKittyGraphicsApc('Xnotkitty')).toBeNull();

    const parser = new OscIntegrationParser();
    expect(parser.feed('\x1b]9;4;1;45\x07')?.progress).toEqual({ state: 'normal', value: 45 });
    expect(parser.feed('\x1b]9;4;2;150\x07')?.progress).toEqual({ state: 'error', value: 100 });
    expect(parser.feed('\x1b]9;4;3;0\x07')?.progress).toEqual({ state: 'indeterminate', value: 0 });
    expect(parser.feed('\x1b]9;4;4;60\x07')?.progress).toEqual({ state: 'paused', value: 60 });
    expect(parser.feed('\x1b]9;4;0\x07')?.progress).toEqual({ state: 'none', value: 0 });
  });

  it('routes termi CLI arguments, validates MSIX ITerminalHandoff schema & fuzzy search scoring', () => {
    expect(parseTermiCliArgs(['.']).actions[0]).toEqual({
      type: 'new-tab',
      cwd: '.',
      profile: undefined,
      title: undefined,
      tabColor: undefined,
      command: undefined,
    });

    const chained = parseTermiCliArgs([
      'new-tab',
      '-p',
      'PowerShell 7',
      '-d',
      'C:\\termi',
      ';',
      'split-pane',
      '-V',
      '-p',
      'Command Prompt',
      '--',
      'echo',
      'ok',
    ]);
    expect(chained.actions).toHaveLength(2);
    expect(chained.actions[0].type).toBe('new-tab');
    expect(chained.actions[1]).toMatchObject({
      type: 'split-pane',
      direction: 'vertical',
      profile: 'Command Prompt',
      command: ['echo', 'ok'],
    });

    expect(parseTermiCliArgs(['-w', '_quake']).isQuake).toBe(true);

    const xml = fs.readFileSync(
      path.resolve(process.cwd(), 'apps/desktop/build-resources/msix-terminal-handoff.xml'),
      'utf8'
    );
    expect(xml).toContain('windows.comServer');
    expect(xml).toContain('windows.defaultTerminal');
    expect(xml).toContain('Termi.exe');
    const clsid = xml.match(/com:Class Id="([^"]+)"/)?.[1];
    expect(clsid).toBeTruthy();
    expect(xml).toContain(`HandoffClassId="${clsid}"`);

    expect(fuzzyMatchScore('osc52', 'OSC 52 Clipboard Read/Write Policy')).toBeGreaterThan(
      fuzzyMatchScore('ocp', 'OSC 52 Clipboard Read/Write Policy')
    );
    expect(fuzzyMatchScore('zzzz', 'Themes & Palette Studio')).toBe(-1);

    // Zod v4 settings persistence validation for new Wave 1 fields
    const parsed = UserSettingsSchema.parse({
      schemaVersion: 1,
      terminal: {
        kittyKeyboardProtocol: false,
        osc52ReadPolicy: 'ask',
        osc52WritePolicy: 'deny',
        blockDangerousQueries: true,
      },
    });
    expect(parsed.terminal.osc52ReadPolicy).toBe('ask');
    expect(parsed.terminal.osc52WritePolicy).toBe('deny');
    expect(parsed.terminal.kittyKeyboardProtocol).toBe(false);
  });

  it('resets Kitty keyboard stack safely on RIS, alt-screen exit, and OSC 133;A', () => {
    const kitty = new KittyKeyboardState();

    // Alt-screen exit (`CSI ? 1049 l`)
    kitty.push(KITTY_KEYBOARD_FLAGS.DISAMBIGUATE | KITTY_KEYBOARD_FLAGS.REPORT_EVENTS);
    expect(kitty.getFlags()).toBe(3);
    expect(kitty.onAltScreenExit([2026])).toBe(false);
    expect(kitty.getFlags()).toBe(3);
    expect(kitty.onAltScreenExit([1049])).toBe(true);
    expect(kitty.getFlags()).toBe(0);
    expect(kitty.getDepth()).toBe(0);

    // Alt-screen exit (`CSI ? 1047 l` and `47 l`)
    kitty.push(KITTY_KEYBOARD_FLAGS.DISAMBIGUATE);
    expect(kitty.onAltScreenExit([1047])).toBe(true);
    expect(kitty.getFlags()).toBe(0);
    kitty.push(KITTY_KEYBOARD_FLAGS.DISAMBIGUATE);
    expect(kitty.onAltScreenExit([47])).toBe(true);
    expect(kitty.getFlags()).toBe(0);

    // OSC 133;A prompt start resets; B/C do not
    kitty.push(KITTY_KEYBOARD_FLAGS.DISAMBIGUATE);
    expect(kitty.onOsc133Marker('B')).toBe(false);
    expect(kitty.onOsc133Marker('C')).toBe(false);
    expect(kitty.getFlags()).toBe(1);
    expect(kitty.onOsc133Marker('A')).toBe(true);
    expect(kitty.getFlags()).toBe(0);
    kitty.push(KITTY_KEYBOARD_FLAGS.REPORT_ALL_KEYS);
    expect(kitty.onOsc133Marker('A;k=i')).toBe(true);
    expect(kitty.getFlags()).toBe(0);

    // RIS (`ESC c`)
    kitty.push(KITTY_KEYBOARD_FLAGS.DISAMBIGUATE);
    expect(kitty.onRis()).toBe(true);
    expect(kitty.getFlags()).toBe(0);
    expect(kitty.onRis()).toBe(false);

    // Verify OscIntegrationParser emits expected markers
    const osc = new OscIntegrationParser();
    expect(osc.feed('\x1b[?1049h')?.isAlternateScreen).toBe(true);
    expect(osc.feed('\x1b[?1049l')?.isAlternateScreen).toBe(false);
    expect(osc.feed('\x1b]133;A\x07')?.osc133Marker).toBe('A');
  });

  it('verifies bundled ConPTY v1.25+ binaries, SHA-256 hashes, and node-pty runtime sync on win32', () => {
    if (process.platform !== 'win32') return;
    const conptyDir = path.resolve(process.cwd(), 'resources', 'conpty');
    const versionJsonPath = path.join(conptyDir, 'VERSION.json');
    expect(fs.existsSync(versionJsonPath)).toBe(true);

    const meta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8')) as {
      packageId: string;
      packageVersion: string;
      license: string;
      files: Record<string, { fileVersion: string; sha256: string; bytes: number }>;
    };
    expect(meta.packageId).toBe('Microsoft.Windows.Console.ConPTY');
    expect(meta.license).toBe('MIT');
    expect(meta.packageVersion.startsWith('1.25.')).toBe(true);
    expect(meta.packageVersion).not.toContain('3521');

    const sha256 = (p: string) =>
      crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').toLowerCase();

    for (const fileName of ['conpty.dll', 'OpenConsole.exe']) {
      const full = path.join(conptyDir, fileName);
      expect(fs.existsSync(full)).toBe(true);
      expect(sha256(full)).toBe(meta.files[fileName].sha256.toLowerCase());
    }

    const resolved = resolveBundledConptyDir({ resourcesPath: '', cwd: process.cwd() });
    expect(resolved).not.toBeNull();
    expect(resolved?.dllPath).toBe(path.join(conptyDir, 'conpty.dll'));
    expect(resolved?.openConsolePath).toBe(path.join(conptyDir, 'OpenConsole.exe'));
    expect(resolved?.version).toBe(meta.packageVersion);

    // Ensure node-pty prebuilds directory actually matches verified bundled v1.25+ SHA-256
    const req = createRequire(import.meta.url);
    const nodePtyEntry = req.resolve('node-pty', { paths: [path.resolve(process.cwd(), 'apps', 'desktop')] });
    const nodePtyConptyDir = path.join(path.dirname(path.dirname(nodePtyEntry)), 'prebuilds', 'win32-x64', 'conpty');
    expect(sha256(path.join(nodePtyConptyDir, 'conpty.dll'))).toBe(
      meta.files['conpty.dll'].sha256.toLowerCase()
    );
    expect(sha256(path.join(nodePtyConptyDir, 'OpenConsole.exe'))).toBe(
      meta.files['OpenConsole.exe'].sha256.toLowerCase()
    );
  });
});
