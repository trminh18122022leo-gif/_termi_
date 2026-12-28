import { describe, expect, it, vi } from 'vitest';
import {
  handleClipboardReadIpc,
  handleClipboardWriteIpc,
} from '../../apps/desktop/src/main/ipc/clipboard-policy.js';

describe('P1 Clipboard & OSC 52 IPC Security Policy (required source, default deny)', () => {
  it('denies missing or invalid source by default without invoking clipboard', async () => {
    const readText = vi.fn(async () => 'SECRET');
    const writeText = vi.fn(async () => undefined);

    const readCtx = { readPolicy: 'ask' as const, isWindowFocused: () => true, readText };
    const writeCtx = { writePolicy: 'focused-only' as const, isWindowFocused: () => true, writeText };

    await expect(handleClipboardReadIpc(undefined, readCtx)).resolves.toEqual({
      text: '',
      ok: false,
      reason: 'clipboard-source-required',
    });
    await expect(handleClipboardReadIpc({}, readCtx)).resolves.toEqual({
      text: '',
      ok: false,
      reason: 'clipboard-source-required',
    });
    await expect(handleClipboardReadIpc({ source: 'unknown' }, readCtx)).resolves.toEqual({
      text: '',
      ok: false,
      reason: 'clipboard-source-required',
    });
    await expect(handleClipboardWriteIpc({ text: 'payload' }, writeCtx)).resolves.toEqual({
      ok: false,
      reason: 'clipboard-source-required',
    });
    await expect(
      handleClipboardWriteIpc({ text: 'payload', source: 'invalid' }, writeCtx)
    ).resolves.toEqual({
      ok: false,
      reason: 'clipboard-source-required',
    });

    expect(readText).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('denies OSC 52 read and write when policies are set to deny', async () => {
    const readText = vi.fn(async () => 'SECRET');
    const writeText = vi.fn(async () => undefined);

    await expect(
      handleClipboardReadIpc(
        { source: 'osc52' },
        { readPolicy: 'deny', isWindowFocused: () => true, readText }
      )
    ).resolves.toEqual({
      text: '',
      ok: false,
      reason: 'osc52-read-denied',
    });

    await expect(
      handleClipboardWriteIpc(
        { text: 'from-osc52', source: 'osc52' },
        { writePolicy: 'deny', isWindowFocused: () => true, writeText }
      )
    ).resolves.toEqual({
      ok: false,
      reason: 'osc52-write-disabled',
    });

    expect(readText).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('denies OSC 52 read and write when window is unfocused even if policy permits', async () => {
    const readText = vi.fn(async () => 'SECRET');
    const writeText = vi.fn(async () => undefined);

    await expect(
      handleClipboardReadIpc(
        { source: 'osc52' },
        { readPolicy: 'ask', isWindowFocused: () => false, readText }
      )
    ).resolves.toEqual({
      text: '',
      ok: false,
      reason: 'osc52-read-requires-focus',
    });

    await expect(
      handleClipboardWriteIpc(
        { text: 'from-osc52', source: 'osc52' },
        { writePolicy: 'focused-only', isWindowFocused: () => false, writeText }
      )
    ).resolves.toEqual({
      ok: false,
      reason: 'osc52-write-requires-focus',
    });

    expect(readText).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('allows explicit user clipboard operations asynchronously (including unfocused & 262144 cap)', async () => {
    let value = '';
    const readText = vi.fn(async () => value);
    const writeText = vi.fn(async (text: string) => {
      value = text;
    });

    await expect(
      handleClipboardWriteIpc(
        { text: 'USER_TEXT', source: 'user' },
        { writePolicy: 'deny', isWindowFocused: () => false, writeText }
      )
    ).resolves.toEqual({ ok: true });

    await expect(
      handleClipboardReadIpc(
        { source: 'user' },
        { readPolicy: 'deny', isWindowFocused: () => false, readText }
      )
    ).resolves.toEqual({
      text: 'USER_TEXT',
      ok: true,
    });

    value = 'A'.repeat(300_000);
    const capped = await handleClipboardReadIpc(
      { source: 'user' },
      { readPolicy: 'deny', isWindowFocused: () => false, readText }
    );
    expect(capped.ok).toBe(true);
    expect(capped.text.length).toBe(262_144);
  });

  it('allows focused OSC 52 read (ask) and write (focused-only) when explicitly enabled', async () => {
    let value = '';
    const readText = vi.fn(async () => value);
    const writeText = vi.fn(async (text: string) => {
      value = text;
    });

    await expect(
      handleClipboardWriteIpc(
        { text: 'OSC52_OK', source: 'osc52' },
        { writePolicy: 'focused-only', isWindowFocused: () => true, writeText }
      )
    ).resolves.toEqual({ ok: true });

    await expect(
      handleClipboardReadIpc(
        { source: 'osc52' },
        { readPolicy: 'ask', isWindowFocused: () => true, readText }
      )
    ).resolves.toEqual({
      text: 'OSC52_OK',
      ok: true,
    });
  });
});
