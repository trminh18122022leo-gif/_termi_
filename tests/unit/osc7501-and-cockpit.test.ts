import { describe, expect, it } from 'vitest';
import {
  AgentNotificationDebouncer,
  buildAgentNotificationPayload,
  classifyAgentOutputHeuristic,
  groupSessionsByProject,
  MAX_OSC7501_RECORDS,
  Osc7501StreamParser,
  parseOsc7501Payload,
  TerminalOutputShield,
} from '../../packages/shared/src/index.js';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

function toB64(str: string): string {
  return Buffer.from(str, 'utf8').toString('base64');
}

describe('Prompt 10 — OSC 7501 Program Status Protocol, Heuristics, Privacy & Grouping', () => {
  it('Gate 1: parses valid states (BEL & ST), Vietnamese UTF-8 msg/title, split chunks, and enforces bounds', () => {
    // 1. Direct payload parse
    const msgVi = 'Đang chờ cấp quyền chạy lệnh mới';
    const parsed = parseOsc7501Payload(
      `state=blocked:kind=permission:progress=42:app=claude:id=agent/sub1:title=${toB64('Tác vụ')}:msg=${toB64(msgVi)}`,
      1000
    );
    expect(parsed.kind).toBe('record');
    if (parsed.kind === 'record') {
      expect(parsed.record.status).toBe('waiting_input');
      expect(parsed.record.kind).toBe('permission');
      expect(parsed.record.progress).toBe(42);
      expect(parsed.record.app).toBe('claude');
      expect(parsed.record.id).toBe('agent/sub1');
      expect(parsed.record.title).toBe('Tác vụ');
      expect(parsed.record.message).toBe(msgVi);
    }

    // 2. Streaming split across OSC 7501 AND split Vietnamese UTF-8 `ớ` (E1 BB 9B)
    const parser = new Osc7501StreamParser();
    const seqBel = `\x1b]7501;state=working:app=codex:progress=15:msg=${toB64('Xử lý')}\x07`;
    const seqSt = `\x1b]7501;state=done:app=codex\x1b\\`;
    const viWordBytes = enc.encode('ớ'); // E1 BB 9B
    expect(Array.from(viWordBytes)).toEqual([0xe1, 0xbb, 0x9b]);

    // Zero-copy fast-path on plain ASCII
    const plain = enc.encode('hello world\n');
    const fast = parser.feedBytes(plain, { trusted: true, isReplay: false, now: 100 });
    expect(fast.cleanedBytes).toBe(plain);
    expect(fast.changed).toBe(false);

    // Split BEL sequence across 3 chunks + byte-by-byte Vietnamese UTF-8
    const partA = enc.encode('tr' + seqBel.slice(0, 12));
    const partB = enc.encode(seqBel.slice(12, 28));
    const partC = enc.encode(seqBel.slice(28) + 'ok ');
    const r1 = parser.feedBytes(partA, { trusted: true, isReplay: false, now: 200 });
    const r2 = parser.feedBytes(partB, { trusted: true, isReplay: false, now: 201 });
    const r3 = parser.feedBytes(partC, { trusted: true, isReplay: false, now: 202 });
    const v1 = parser.feedBytes(viWordBytes.subarray(0, 1), { trusted: true, isReplay: false, now: 203 });
    const v2 = parser.feedBytes(viWordBytes.subarray(1, 2), { trusted: true, isReplay: false, now: 204 });
    const v3 = parser.feedBytes(viWordBytes.subarray(2, 3), { trusted: true, isReplay: false, now: 205 });

    const outText =
      dec.decode(r1.cleanedBytes) +
      dec.decode(r2.cleanedBytes) +
      dec.decode(r3.cleanedBytes) +
      dec.decode(v1.cleanedBytes) +
      dec.decode(v2.cleanedBytes) +
      dec.decode(v3.cleanedBytes);
    expect(outText).toBe('trok ớ');
    expect(r3.changed).toBe(true);
    expect(r3.snapshot?.status).toBe('running');
    expect(r3.snapshot?.progress).toBe(15);
    expect(r3.snapshot?.message).toBe('Xử lý');

    // Prompt reset drops transient `working` / `blocked` records
    const resetRes = parser.onPromptReset();
    expect(resetRes.changed).toBe(true);
    expect(resetRes.snapshot).toBeNull();

    // `done` persists across prompt reset until cleared
    const doneRes = parser.feedBytes(enc.encode(seqSt), { trusted: true, isReplay: false, now: 300 });
    expect(doneRes.snapshot?.status).toBe('done');
    expect(parser.onPromptReset().snapshot?.status).toBe('done');
    const clearRes = parser.feedBytes(enc.encode('\x1b]7501;state=clear\x07'), {
      trusted: true,
      isReplay: false,
      now: 301,
    });
    expect(clearRes.snapshot).toBeNull();

    // Malformed & oversized (> 4096B) payloads do not crash, hang, or leak memory
    expect(parseOsc7501Payload('state=invalid').kind).toBe('invalid');
    expect(parseOsc7501Payload('state=working:progress=150').kind).toBe('invalid');
    expect(parseOsc7501Payload('state=working:id=a/b/c/d/e/f/g/h/i').kind).toBe('invalid');
    const huge = `\x1b]7501;state=working:msg=${'A'.repeat(65_536)}\x07after`;
    const hugeRes = parser.feedBytes(enc.encode(huge), { trusted: true, isReplay: false, now: 400 });
    expect(hugeRes.droppedMalformedCount).toBeGreaterThanOrEqual(1);
    expect(dec.decode(hugeRes.cleanedBytes)).toBe('after');

    // Control characters stripped from decoded msg
    const ctrlParsed = parseOsc7501Payload(`state=error:msg=${toB64('fail\x1b[31m\x07now')}`, 500);
    expect(ctrlParsed.kind).toBe('record');
    if (ctrlParsed.kind === 'record') {
      expect(ctrlParsed.record.message).not.toContain('\x1b');
      expect(ctrlParsed.record.message).not.toContain('\x07');
    }

    // Bounded record table cap
    for (let i = 0; i < MAX_OSC7501_RECORDS + 15; i++) {
      parser.feedBytes(enc.encode(`\x1b]7501;state=done:id=rec${i}\x07`), {
        trusted: true,
        isReplay: false,
        now: 1000 + i,
      });
    }
    expect(parser.getRecords().length).toBeLessThanOrEqual(MAX_OSC7501_RECORDS);
  });

  it('Gate 2: blocks untrusted remote OSC 7501 and suppresses OSC 7501 during REPLAY_CHUNK', () => {
    const parser = new Osc7501StreamParser();
    const seq = enc.encode('\x1b]7501;state=blocked:kind=auth:app=ssh-agent\x07visible');

    // Untrusted (SSH/remote default)
    const untrusted = parser.feedBytes(seq, { trusted: false, isReplay: false, now: 100 });
    expect(untrusted.changed).toBe(false);
    expect(untrusted.snapshot).toBeNull();
    expect(untrusted.ignoredUntrustedCount).toBe(1);
    expect(dec.decode(untrusted.cleanedBytes)).toBe('visible');

    // Replay chunk
    const replay = parser.feedBytes(seq, { trusted: true, isReplay: true, now: 200 });
    expect(replay.changed).toBe(false);
    expect(replay.snapshot).toBeNull();
    expect(dec.decode(replay.cleanedBytes)).toBe('visible');

    // TerminalOutputShield replay mode also strips OSC 7501
    const shield = new TerminalOutputShield();
    const shielded = dec.decode(
      shield.filterBytes(seq, { isReplay: true, osc52ReadPolicy: 'deny', blockDangerousQueries: true })
    );
    expect(shielded).toBe('visible');
    expect(shield.strippedCount).toBeGreaterThanOrEqual(1);
  });

  it('Gate 3: fallback heuristics always set source=heuristic and resist ReDoS payloads', () => {
    const wait = classifyAgentOutputHeuristic({
      recentOutput: 'Allow this tool? [y/N]',
      previousStatus: 'running',
    });
    expect(wait?.status).toBe('waiting_input');
    expect(wait?.source).toBe('heuristic');

    const err = classifyAgentOutputHeuristic({
      recentOutput: 'Fatal error: authentication failed',
      previousStatus: 'running',
    });
    expect(err?.status).toBe('error');
    expect(err?.source).toBe('heuristic');

    const done = classifyAgentOutputHeuristic({
      promptState: 'command',
      exitCode: 0,
      previousStatus: 'running',
    });
    expect(done?.status).toBe('done');
    expect(done?.source).toBe('heuristic');

    // ReDoS stress test with 100 KB repetitive payload
    const start = performance.now();
    const evil = 'a'.repeat(50_000) + ' ' + 'waiting for '.repeat(4_000);
    classifyAgentOutputHeuristic({ recentOutput: evil });
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(50);
  });

  it('Gate 4: OS notification privacy mode leaks 0 terminal output/secrets and debounces duplicates', () => {
    const canary = 'SECRET_TERMINAL_OUTPUT_CANARY_999';
    const fakeKey = 'sk-proj-SECRET1234567890abcdef';

    const viPriv = buildAgentNotificationPayload({
      sessionId: 'sess_1',
      sessionLabel: 'PowerShell',
      status: 'waiting_input',
      source: 'osc7501',
      detailMessage: `${canary} ${fakeKey}`,
      locale: 'vi',
      privacyMode: true,
    });
    expect(viPriv.privacyApplied).toBe(true);
    expect(viPriv.body).toBe('Đang chờ nhập liệu');
    expect(viPriv.title).not.toContain(canary);
    expect(viPriv.title).not.toContain(fakeKey);
    expect(viPriv.body).not.toContain(canary);
    expect(viPriv.body).not.toContain(fakeKey);

    const enPrivHeur = buildAgentNotificationPayload({
      sessionId: 'sess_2',
      sessionLabel: 'Claude Code',
      status: 'waiting_input',
      source: 'heuristic',
      detailMessage: canary,
      locale: 'en',
      privacyMode: true,
    });
    expect(enPrivHeur.body).toBe('Waiting for input (Heuristic)');
    expect(enPrivHeur.body).not.toContain(canary);

    // Even when privacyMode is off, secrets are still scrubbed
    const nonPriv = buildAgentNotificationPayload({
      sessionId: 'sess_1',
      sessionLabel: 'PowerShell',
      status: 'error',
      source: 'osc7501',
      detailMessage: `Token leak ${fakeKey}`,
      locale: 'en',
      privacyMode: false,
    });
    expect(nonPriv.privacyApplied).toBe(false);
    expect(nonPriv.body).not.toContain(fakeKey);
    expect(nonPriv.body).toContain('[REDACTED]');

    // Debouncer suppresses duplicates within cooldown window
    const debouncer = new AgentNotificationDebouncer(4000);
    expect(debouncer.shouldSend('sess_1', 'waiting_input', 1000)).toBe(true);
    expect(debouncer.shouldSend('sess_1', 'waiting_input', 2500)).toBe(false);
    expect(debouncer.shouldSend('sess_1', 'waiting_input', 5500)).toBe(true);
    expect(debouncer.shouldSend('sess_1', 'error', 5600)).toBe(true);
  });

  it('Gate 5: groups sessions cleanly by normalized workspace/project root', () => {
    const groups = groupSessionsByProject([
      { sessionId: 's1', cwd: 'C:\\Work\\ProjAlpha\\' },
      { sessionId: 's2', cwd: 'c:/work/projalpha' },
      { sessionId: 's3', cwd: 'C:\\Work\\ProjBeta' },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0].projectName.toLowerCase()).toBe('projalpha');
    expect(groups[0].items.map((i) => i.sessionId)).toEqual(['s1', 's2']);
    expect(groups[1].projectName.toLowerCase()).toBe('projbeta');
    expect(groups[1].items.map((i) => i.sessionId)).toEqual(['s3']);
  });
});
