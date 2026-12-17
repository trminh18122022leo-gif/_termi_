import { describe, expect, it } from 'vitest';
import {
  OscIntegrationParser,
  evaluateIntelliSenseEligibility,
  type ShellInputContext,
} from '../../packages/shared/src/index.js';
import {
  CommandBufferTracker,
  isTerminalProtocolResponse,
} from '../../apps/desktop/src/renderer/intellisense/CommandBufferTracker.js';

describe('IntelliSense Shell Integration Architecture (OSC 133/633 & Eligibility)', () => {
  it('parses OSC 133/633 prompt, CWD, exit code, and command line markers', () => {
    const parser = new OscIntegrationParser();

    const ev1 = parser.feed('\x1b]133;D;0\x07\x1b]633;P;Cwd=C:\\termi\x07\x1b]133;A\x07PS C:\\termi> \x1b]133;B\x07');
    expect(ev1?.exitCode).toBe(0);
    expect(ev1?.cwd).toBe('C:\\termi');
    expect(ev1?.promptState).toBe('command');
    expect(parser.getCapability().promptDetection).toBe(true);
    expect(parser.getCapability().cwdTracking).toBe(true);
    expect(parser.getCapability().exitCodeTracking).toBe(true);

    const ev2 = parser.feed('\x1b]133;C\x07output...\x1b]133;D;2\x07');
    expect(ev2?.exitCode).toBe(2);
    expect(ev2?.promptState).toBe('unknown');
  });

  it('handles OSC sequences split across arbitrary PTY chunks', () => {
    const parser = new OscIntegrationParser();
    const part1 = parser.feed('hello \x1b]633;P;Cwd=C:\\Users');
    expect(part1).toBeNull();
    const part2 = parser.feed('\\Admin\\termi\x07');
    expect(part2?.cwd).toBe('C:\\Users\\Admin\\termi');
  });

  it('detects alternate screen enter/leave for interactive TUIs (vim, nano, htop)', () => {
    const parser = new OscIntegrationParser();
    const enter = parser.feed('\x1b[?1049h');
    expect(enter?.isAlternateScreen).toBe(true);
    const leave = parser.feed('\x1b[?1049l');
    expect(leave?.isAlternateScreen).toBe(false);
  });

  it('detects secret/password prompts and suspends IntelliSense automatically', () => {
    const parser = new OscIntegrationParser();
    parser.feed('\x1b]133;A\x07\x1b]133;B\x07');
    const sec = parser.feed('Enter passphrase for key: ');
    expect(sec?.isSecretInput).toBe(true);

    const ctx: ShellInputContext = {
      sessionId: 'sess_1',
      shellKind: 'pwsh',
      cwd: 'C:\\termi',
      promptState: 'command',
      commandLine: null,
      cursorIndex: null,
      isAlternateScreen: false,
      isSecretInput: true,
      capability: parser.getCapability(),
      sequenceId: 1,
      timestamp: Date.now(),
    };

    const decision = evaluateIntelliSenseEligibility(ctx, {
      intelliSenseEnabled: true,
      modalOpen: false,
    });
    expect(decision.allowIntelliSense).toBe(false);
    expect(decision.suspendReason).toBe('secret-input');
  });

  it('disables IntelliSense gracefully when shell integration is unavailable or in alternate screen', () => {
    const baseCtx: ShellInputContext = {
      sessionId: 'sess_2',
      shellKind: 'cmd',
      cwd: 'C:\\termi',
      promptState: 'command',
      commandLine: null,
      cursorIndex: null,
      isAlternateScreen: false,
      isSecretInput: false,
      capability: {
        protocol: 'none',
        promptDetection: false,
        commandBufferSync: false,
        cursorTracking: false,
        cwdTracking: false,
        exitCodeTracking: false,
        secretInputDetection: false,
      },
      sequenceId: 2,
      timestamp: Date.now(),
    };

    expect(
      evaluateIntelliSenseEligibility(baseCtx, { intelliSenseEnabled: true, modalOpen: false })
        .suspendReason
    ).toBe('integration-unavailable');

    const altCtx: ShellInputContext = {
      ...baseCtx,
      isAlternateScreen: true,
      capability: { ...baseCtx.capability, protocol: 'osc-133', promptDetection: true },
    };
    expect(
      evaluateIntelliSenseEligibility(altCtx, { intelliSenseEnabled: true, modalOpen: false })
        .suspendReason
    ).toBe('alternate-screen');
  });

  it('ignores terminal protocol responses without poisoning CommandBufferTracker confidence', () => {
    expect(isTerminalProtocolResponse('\x1b[I')).toBe(true);
    expect(isTerminalProtocolResponse('\x1b[O')).toBe(true);
    expect(isTerminalProtocolResponse('\x1b[14;32R')).toBe(true);
    expect(isTerminalProtocolResponse('\x1b[?1;2c')).toBe(true);
    expect(isTerminalProtocolResponse('\x1b[0n')).toBe(true);
    expect(isTerminalProtocolResponse('\x1b[?1004;1$y')).toBe(true);
    expect(isTerminalProtocolResponse('\x1b]11;rgb:1010/1212/1616\x1b\\')).toBe(true);
    expect(isTerminalProtocolResponse('\x1b[O\x1b[I')).toBe(true);

    const tracker = new CommandBufferTracker();
    tracker.onPromptReady('s1');

    for (const proto of ['\x1b[O', '\x1b[14;32R', '\x1b[I']) {
      const res = tracker.applyUserInput('s1', proto, true);
      expect(res.ignored).toBe(true);
      expect(res.shouldQuery).toBe(false);
      expect(res.state.confidence).toBe('authoritative');
    }

    let lastRes = tracker.applyUserInput('s1', 'd', true);
    for (const ch of 'ocker co') {
      lastRes = tracker.applyUserInput('s1', ch, true);
    }
    expect(lastRes.state.line).toBe('docker co');
    expect(lastRes.state.confidence).toBe('authoritative');
    expect(lastRes.shouldQuery).toBe(true);

    const realAlt = tracker.applyUserInput('s1', '\x1bb', true);
    expect(realAlt.ignored).toBeUndefined();
    expect(realAlt.state.confidence).toBe('uncertain');

    tracker.onPromptReady('s1');
    const standaloneEsc = tracker.applyUserInput('s1', '\x1b', true);
    expect(standaloneEsc.ignored).toBeUndefined();
    expect(standaloneEsc.state.confidence).toBe('uncertain');
  });
});
