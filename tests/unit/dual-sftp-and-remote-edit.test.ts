import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildSafeSudoPromoteRemoteCommand,
  canTransitionTransferStatus,
  computeResumePlan,
  detectRemoteEditConflict,
  escapeSftpBatchArg,
  posixSingleQuote,
  redactSessionLogText,
  sanitizeLocalTempFileName,
  validateSafeRemotePathStrict,
} from '../../packages/shared/src/index.js';
import {
  ConnectionVaultService,
  DualSftpManagerService,
  ExecutionPolicyEngine,
  PortForwardManagerService,
  SafeProcessRunner,
  SftpService,
  type SecretProtectorAdapter,
} from '../../packages/ecosystem/src/index.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
}

const unavailableProtector: SecretProtectorAdapter = {
  isAvailable: () => false,
  getBackendName: () => 'unavailable',
  encrypt: () => {
    throw new Error('unavailable');
  },
  decrypt: () => {
    throw new Error('unavailable');
  },
};

afterEach(() => {
  while (tmpDirs.length > 0) {
    try {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    } catch {}
  }
});

describe('Dual-Pane SFTP shared state machine, resume planner & conflict detection', () => {
  it('enforces valid transfer status transitions and computes exact resume plans', () => {
    expect(canTransitionTransferStatus('queued', 'running')).toBe(true);
    expect(canTransitionTransferStatus('running', 'paused')).toBe(true);
    expect(canTransitionTransferStatus('paused', 'resuming')).toBe(true);
    expect(canTransitionTransferStatus('failed', 'resuming')).toBe(true);
    expect(canTransitionTransferStatus('completed', 'paused')).toBe(false);
    expect(canTransitionTransferStatus('completed', 'running')).toBe(false);

    expect(computeResumePlan(10_000, 0)).toEqual({ mode: 'fresh', offsetBytes: 0 });
    expect(computeResumePlan(10_000, 4_000)).toEqual({ mode: 'resume', offsetBytes: 4_000 });
    expect(computeResumePlan(10_000, 10_000)).toEqual({ mode: 'already-complete', offsetBytes: 10_000 });
    expect(computeResumePlan(10_000, 12_000)).toEqual({ mode: 'restart-oversized', offsetBytes: 0 });
  });

  it('detects remote edit conflicts across deleted, size, mtime, and hash changes', () => {
    const base = { exists: true, size: 120, mtimeEpochSec: 1700000000, sha256: 'aaa' };
    expect(detectRemoteEditConflict(base, { ...base })).toEqual({ hasConflict: false, reasons: [] });
    expect(detectRemoteEditConflict(base, { exists: false, size: 0, mtimeEpochSec: 0 })).toEqual({
      hasConflict: true,
      reasons: ['deleted'],
    });
    expect(detectRemoteEditConflict(base, { exists: true, size: 150, mtimeEpochSec: 1700000000, sha256: 'bbb' })).toEqual({
      hasConflict: true,
      reasons: ['size-changed', 'hash-changed'],
    });
    expect(detectRemoteEditConflict(base, { exists: true, size: 120, mtimeEpochSec: 1700000050, sha256: 'aaa' })).toEqual({
      hasConflict: true,
      reasons: ['mtime-changed'],
    });
  });
});

describe('Dual-Pane SFTP path/filename sanitization & safe sudo command builder', () => {
  it('blocks traversal, shell injection, control chars, and Windows reserved names while keeping Vietnamese Unicode', () => {
    expect(validateSafeRemotePathStrict('/home/termi/deep/tầng-1/báo cáo tiếng việt.txt').ok).toBe(true);
    expect(validateSafeRemotePathStrict('/home/termi/../etc/passwd').ok).toBe(false);
    expect(validateSafeRemotePathStrict('/home/termi/file;id').ok).toBe(false);
    expect(validateSafeRemotePathStrict('/home/termi/$(whoami).txt').ok).toBe(false);
    expect(validateSafeRemotePathStrict('/home/termi/`id`.txt').ok).toBe(false);
    expect(validateSafeRemotePathStrict('/home/termi/a\x00b').ok).toBe(false);

    expect(sanitizeLocalTempFileName('/remote/báo cáo tiếng việt.txt')).toEqual({
      ok: true,
      fileName: 'báo cáo tiếng việt.txt',
    });
    expect(sanitizeLocalTempFileName('/remote/CON.txt')).toEqual({
      ok: true,
      fileName: '_CON.txt',
    });
    expect(sanitizeLocalTempFileName('/remote/..')).toMatchObject({ ok: false });
    expect(sanitizeLocalTempFileName('/remote/a..b')).toMatchObject({ ok: false });

    const q = posixSingleQuote("dir/it's $(ok)");
    expect(q.ok).toBe(true);
    if (q.ok) expect(q.quoted).toBe("'dir/it'\\''s $(ok)'");
    expect(posixSingleQuote('bad\nline').ok).toBe(false);

    const b = escapeSftpBatchArg('báo cáo "2026".txt');
    expect(b.ok).toBe(true);
    if (b.ok) expect(b.escaped).toBe('"báo cáo \\"2026\\".txt"');
  });

  it('builds safe sudo promote commands with trap cleanup, HISTFILE=/dev/null, and zero password leakage', () => {
    const cmd = buildSafeSudoPromoteRemoteCommand('/tmp/.termi-sudo-abc', '/etc/my app/config file.conf');
    expect(cmd.ok).toBe(true);
    if (cmd.ok) {
      expect(cmd.command).toContain('HISTFILE=/dev/null');
      expect(cmd.command).toContain('sudo -S -p ""');
      expect(cmd.command).toContain('trap "rm -f -- \\"$1\\"" EXIT');
      expect(cmd.command).toContain("'/tmp/.termi-sudo-abc'");
      expect(cmd.command).toContain("'/etc/my app/config file.conf'");
    }

    // Reject shell injection inside paths
    expect(buildSafeSudoPromoteRemoteCommand('/tmp/a', '/etc/foo;id').ok).toBe(false);
    expect(buildSafeSudoPromoteRemoteCommand('/tmp/a', '/etc/$(whoami)').ok).toBe(false);
    expect(buildSafeSudoPromoteRemoteCommand('/tmp/../evil', '/etc/a').ok).toBe(false);

    // Ensure redactSessionLogText scrubs sudo password passed in activeTokens
    const fakePw = 'MyRealSudoPass!987';
    const scrubbed = redactSessionLogText(`sudo error for ${fakePw} failed`, [fakePw]).text;
    expect(scrubbed).not.toContain(fakePw);
  });
});

describe('DualSftpManagerService local directory & handle tracking', () => {
  it('lists local Unicode Vietnamese files/dirs cleanly and tracks 0 leaked handles on disposeAll', async () => {
    const dir = makeTempDir('termi-sftp-local-');
    const storageDir = makeTempDir('termi-sftp-store-');
    fs.writeFileSync(path.join(dir, 'báo cáo tiếng việt.txt'), 'Xin chào Termi', 'utf8');
    fs.mkdirSync(path.join(dir, 'thư mục con'));

    const policy = new ExecutionPolicyEngine();
    const runner = new SafeProcessRunner(policy);
    const sftp = new SftpService(policy, runner);
    const vault = new ConnectionVaultService(storageDir, unavailableProtector, { autoMigrate: false });
    const pf = new PortForwardManagerService(storageDir, vault);
    const dual = new DualSftpManagerService(storageDir, vault, pf, sftp, policy);

    const listed = dual.listLocalDir(dir);
    expect(listed.ok).toBe(true);
    expect(listed.entries.map((e) => e.name)).toEqual(['thư mục con', 'báo cáo tiếng việt.txt']);
    expect(listed.entries[0].isDir).toBe(true);
    expect(listed.entries[1].isDir).toBe(false);

    const mk = await dual.mkdir({ side: 'local', parentPath: dir, name: 'mới-tạo' });
    expect(mk.ok).toBe(true);
    expect(fs.existsSync(path.join(dir, 'mới-tạo'))).toBe(true);

    const ren = await dual.rename({ side: 'local', oldPath: path.join(dir, 'mới-tạo'), newName: 'đã-đổi-tên' });
    expect(ren.ok).toBe(true);
    expect(fs.existsSync(path.join(dir, 'đã-đổi-tên'))).toBe(true);

    const del = await dual.deleteEntry({ side: 'local', targetPath: path.join(dir, 'đã-đổi-tên'), isDir: true });
    expect(del.ok).toBe(true);
    expect(fs.existsSync(path.join(dir, 'đã-đổi-tên'))).toBe(false);

    await dual.disposeAll();
    expect(sftp.getDiagnostics().activeHandles).toBe(0);
    expect(dual.getTrackedProcessCount()).toBe(0);
  });
});
