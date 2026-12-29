import {
  ClipboardReadSchema,
  ClipboardWriteSchema,
  type Osc52ReadPolicy,
  type Osc52WritePolicy,
} from '@termi/shared';

export interface ClipboardReadContext {
  readPolicy: Osc52ReadPolicy;
  isWindowFocused: () => boolean;
  readText: () => Promise<string> | string;
}

export interface ClipboardWriteContext {
  writePolicy: Osc52WritePolicy;
  isWindowFocused: () => boolean;
  writeText: (text: string) => Promise<void> | void;
}

const MAX_CLIPBOARD_READ_CHARS = 262_144;

/**
 * Pure main-process clipboard read handler enforcing required `source` (default deny)
 * and strict OSC 52 split policy before invoking Electron's async clipboard API.
 */
export async function handleClipboardReadIpc(
  rawArg: unknown,
  ctx: ClipboardReadContext
): Promise<{ text: string; ok: boolean; reason?: string }> {
  const parsed = ClipboardReadSchema.safeParse(rawArg);
  if (!parsed.success) {
    return { text: '', ok: false, reason: 'clipboard-source-required' };
  }
  if (parsed.data.source === 'osc52') {
    if (ctx.readPolicy !== 'ask') {
      return { text: '', ok: false, reason: 'osc52-read-denied' };
    }
    if (!ctx.isWindowFocused()) {
      return { text: '', ok: false, reason: 'osc52-read-requires-focus' };
    }
  }
  try {
    const raw = await ctx.readText();
    return { text: String(raw ?? '').slice(0, MAX_CLIPBOARD_READ_CHARS), ok: true };
  } catch {
    return { text: '', ok: false, reason: 'clipboard-read-failed' };
  }
}

/**
 * Pure main-process clipboard write handler enforcing required `source` (default deny),
 * OSC 52 write policy, and focused-only guard before invoking Electron's async clipboard API.
 */
export async function handleClipboardWriteIpc(
  rawArg: unknown,
  ctx: ClipboardWriteContext
): Promise<{ ok: boolean; reason?: string }> {
  const parsed = ClipboardWriteSchema.safeParse(rawArg);
  if (!parsed.success) {
    return { ok: false, reason: 'clipboard-source-required' };
  }
  const { text, requireFocused, source } = parsed.data;
  if (source === 'osc52' && ctx.writePolicy === 'deny') {
    return { ok: false, reason: 'osc52-write-disabled' };
  }
  if ((requireFocused || source === 'osc52') && !ctx.isWindowFocused()) {
    return { ok: false, reason: 'osc52-write-requires-focus' };
  }
  try {
    await ctx.writeText(text);
    return { ok: true };
  } catch {
    return { ok: false, reason: 'clipboard-write-failed' };
  }
}
