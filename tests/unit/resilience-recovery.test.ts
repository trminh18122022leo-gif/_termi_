import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SettingsStore } from '../../apps/desktop/src/main/storage/settings-store.js';
import { PtyService } from '../../apps/desktop/src/main/pty/pty-service.js';
import { WindowsPlatformAdapter } from '../../packages/platform/src/index.js';
import { buildSshConnectArgs } from '../../packages/shared/src/index.js';
import { ExecutionPolicyEngine, parseSftpLsOutput, SafeProcessRunner, SftpService } from '../../packages/ecosystem/src/index.js';

const require = createRequire(import.meta.url);

function copyDirRecursive(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function removeConptyBinaries(dir: string): number {
  let removed = 0;
  if (!fs.existsSync(dir)) return removed;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removed += removeConptyBinaries(full);
    } else if (/^(conpty\.dll|OpenConsole\.exe)$/i.test(entry.name)) {
      fs.rmSync(full, { force: true });
      removed += 1;
    }
  }
  return removed;
}

describe('P8 Resilience & Recovery (settings.json, knownHostsFile, ConPTY & WASM quarantine)', () => {
  it('backs up broken JSON settings.json and restores safe defaults with invalid-json notice', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p8-settings-json-'));
    try {
      const settingsPath = path.join(dir, 'settings.json');
      const broken = '{ "locale": "vi", BROKEN_JSON';
      fs.writeFileSync(settingsPath, broken, 'utf8');

      const store = new SettingsStore(dir);
      const notice = store.getRecoveryNotice();
      expect(notice).not.toBeNull();
      expect(notice?.reason).toBe('invalid-json');
      expect(notice?.backupPath).toBeTruthy();
      expect(fs.existsSync(notice!.backupPath!)).toBe(true);
      expect(fs.readFileSync(notice!.backupPath!, 'utf8')).toBe(broken);

      const rewritten = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      expect(rewritten.schemaVersion).toBe(2);
      expect(store.getSettings().schemaVersion).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('backs up invalid-schema settings.json, preserves valid locale, and handles top-level array', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p8-settings-schema-'));
    try {
      const settingsPath = path.join(dir, 'settings.json');
      const invalidObj = JSON.stringify({
        schemaVersion: 2,
        locale: 'vi',
        terminal: 'not-an-object',
      });
      fs.writeFileSync(settingsPath, invalidObj, 'utf8');

      const store1 = new SettingsStore(dir);
      const notice1 = store1.getRecoveryNotice();
      expect(notice1?.reason).toBe('invalid-schema');
      expect(notice1?.backupPath).toBeTruthy();
      expect(fs.readFileSync(notice1!.backupPath!, 'utf8')).toBe(invalidObj);
      expect(store1.getSettings().locale).toBe('vi');
      expect(store1.getSettings().terminal.scrollback).toBe(5000);

      fs.writeFileSync(settingsPath, '[1,2,3]', 'utf8');
      const store2 = new SettingsStore(dir);
      expect(store2.getRecoveryNotice()?.reason).toBe('invalid-schema');
      expect(store2.getSettings().schemaVersion).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('migrates valid schemaVersion: 1 settings cleanly with zero backup and null notice', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p8-settings-v1-'));
    try {
      const settingsPath = path.join(dir, 'settings.json');
      fs.writeFileSync(
        settingsPath,
        JSON.stringify({ schemaVersion: 1, locale: 'vi', reducedMotion: true }),
        'utf8'
      );

      const store = new SettingsStore(dir);
      expect(store.getRecoveryNotice()).toBeNull();
      expect(store.getSettings().schemaVersion).toBe(2);
      expect(store.getSettings().locale).toBe('vi');
      expect(store.getSettings().ambient.motionLevel).toBe('off');
      const files = fs.readdirSync(dir);
      expect(files.some((f) => f.includes('.corrupt-'))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('validates knownHostsFile strictly in buildSshConnectArgs and SftpService', async () => {
    const validKh = path.join(os.tmpdir(), 'termi-test-known_hosts');
    const args = buildSshConnectArgs({
      host: '127.0.0.1',
      port: '2222',
      user: 'termi',
      knownHostsFile: validKh,
    });
    expect(args).toContain(`UserKnownHostsFile=${validKh}`);
    expect(args).toContain('termi@127.0.0.1');

    for (const bad of ['NUL', 'nul', '/dev/null', '../escape', '-oProxyCommand=evil', 'a\nb']) {
      expect(() =>
        buildSshConnectArgs({ host: '127.0.0.1', knownHostsFile: bad })
      ).toThrow(/Invalid SSH UserKnownHostsFile/i);
    }

    const sftp = new SftpService(
      new ExecutionPolicyEngine(),
      new SafeProcessRunner(new ExecutionPolicyEngine())
    );
    const res = await sftp.listRemoteDir({
      target: { host: '127.0.0.1', knownHostsFile: '/dev/null' },
      remotePath: '.',
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/UserKnownHostsFile/i);

    // Real Windows OpenSSH 9.5p1 sftp.exe ls -la format (masked `*` perm bits, `?` link count, full path)
    const parsed = parseSftpLsOutput(
      [
        'sftp> ls -la "/home/termi/upload"',
        'drwx******    ? termi    termi        4096 Dec 29 17:09 /home/termi/upload/.',
        'drwx******    ? termi    termi        4096 Dec 29 17:07 /home/termi/upload/..',
        '-rw-******    ? termi    termi    54525952 Dec 29 17:09 /home/termi/upload/payload-52mb.bin',
      ].join('\r\n'),
      '/home/termi/upload'
    );
    expect(parsed).toEqual([
      {
        name: 'payload-52mb.bin',
        path: '/home/termi/upload/payload-52mb.bin',
        isDir: false,
        isSymlink: false,
        size: 54525952,
        permissions: '-rw-******',
      },
    ]);
  });

  it('quarantines conpty.dll in a temp copy (Electron runtime) and verifies PtyService system-conpty fallback', async () => {
    if (process.platform !== 'win32') return;
    const desktopReq = createRequire(path.resolve('apps/desktop/package.json'));
    const electronExe = desktopReq('electron') as string;
    const nodePtyEntry = desktopReq.resolve('node-pty') as string;
    const nodePtyRoot = path.dirname(path.dirname(nodePtyEntry));

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p8-conpty-quarantine-'));
    try {
      const tempNodePty = path.join(tempRoot, 'node-pty');
      fs.mkdirSync(tempNodePty, { recursive: true });
      fs.copyFileSync(path.join(nodePtyRoot, 'package.json'), path.join(tempNodePty, 'package.json'));
      copyDirRecursive(path.join(nodePtyRoot, 'lib'), path.join(tempNodePty, 'lib'));
      if (fs.existsSync(path.join(nodePtyRoot, 'build', 'Release'))) {
        copyDirRecursive(path.join(nodePtyRoot, 'build', 'Release'), path.join(tempNodePty, 'build', 'Release'));
      }
      if (fs.existsSync(path.join(nodePtyRoot, 'prebuilds'))) {
        copyDirRecursive(path.join(nodePtyRoot, 'prebuilds'), path.join(tempNodePty, 'prebuilds'));
      }

      const removedCount = removeConptyBinaries(tempNodePty);
      expect(removedCount).toBeGreaterThanOrEqual(2);

      // Probe the quarantined temp copy inside the real Electron 45.8.2 runtime
      const probeScript = [
        'const pty = require(process.env.TERMI_TEMP_NODE_PTY);',
        'let dllFailed = false; let dllError = "";',
        'try {',
        '  const bad = pty.spawn("cmd.exe", ["/c", "echo BAD"], { cols: 80, rows: 24, useConpty: true, useConptyDll: true });',
        '  bad.kill();',
        '} catch (err) {',
        '  dllFailed = true; dllError = err && err.message ? err.message : String(err);',
        '}',
        'let out = "";',
        'const sys = pty.spawn("cmd.exe", ["/c", "echo CONPTY_FALLBACK_OK"], { cols: 80, rows: 24, useConpty: true });',
        'sys.onData((d) => { out += d; });',
        'sys.onExit(({ exitCode }) => {',
        '  console.log(JSON.stringify({ dllFailed, dllError, exitCode, hasMarker: out.includes("CONPTY_FALLBACK_OK") }));',
        '  process.exit(0);',
        '});',
      ].join('\n');

      const raw = execFileSync(electronExe, ['-e', probeScript], {
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          TERMI_TEMP_NODE_PTY: tempNodePty,
        },
        encoding: 'utf8',
        timeout: 20_000,
      }).trim();
      const lines = raw.split(/\r?\n/);
      const probe = JSON.parse(lines[lines.length - 1]) as {
        dllFailed: boolean;
        dllError: string;
        exitCode: number;
        hasMarker: boolean;
      };
      expect(probe.dllFailed).toBe(true);
      expect(probe.dllError.length).toBeGreaterThan(0);
      expect(probe.exitCode).toBe(0);
      expect(probe.hasMarker).toBe(true);

      // Verify PtyService records conptyFallbackReason, falls back to system-conpty, and leaves 0 leaked PIDs
      let dataBuf = '';
      let exitCodeSeen: number | null = null;
      const fakeSpawn = ((file: string, args: string[], opts: Record<string, unknown>) => {
        if (opts.useConptyDll === true) {
          throw new Error(`Simulated quarantined conpty.dll: ${probe.dllError}`);
        }
        let onDataCb: ((d: string) => void) | null = null;
        let onExitCb: ((e: { exitCode: number; signal?: number }) => void) | null = null;
        setTimeout(() => {
          onDataCb?.('CONPTY_FALLBACK_OK\r\n');
          onExitCb?.({ exitCode: 0 });
        }, 10);
        return {
          pid: 424242,
          cols: 80,
          rows: 24,
          process: file,
          handleFlowControl: false,
          onData: (cb: (d: string) => void) => {
            onDataCb = cb;
            return { dispose: () => {} };
          },
          onExit: (cb: (e: { exitCode: number; signal?: number }) => void) => {
            onExitCb = cb;
            return { dispose: () => {} };
          },
          write: () => {},
          resize: () => {},
          pause: () => {},
          resume: () => {},
          kill: () => {},
          clear: () => {},
        };
      }) as unknown as Parameters<typeof PtyService.prototype.createSession> extends never ? never : NonNullable<ConstructorParameters<typeof PtyService>[3]>;

      const service = new PtyService(
        new WindowsPlatformAdapter(),
        path.resolve('apps/desktop/resources/shell-integration'),
        {
          onData: (e) => {
            dataBuf += Buffer.from(e.data).toString('utf8');
          },
          onExit: (e) => {
            exitCodeSeen = e.exitCode;
          },
          onMeta: () => {},
        },
        fakeSpawn
      );
      service.createSession({
        profile: {
          id: 'win-cmd',
          name: 'CMD',
          shellKind: 'cmd',
          executable: 'cmd.exe',
          args: [],
          isDefault: false,
          isDiscovered: true,
          shellIntegrationSupported: false,
        },
        cols: 80,
        rows: 24,
        shellIntegration: false,
        command: ['cmd.exe', '/c', 'echo CONPTY_FALLBACK_OK'],
      });
      await new Promise((r) => setTimeout(r, 80));
      const diag = service.getDiagnostics();
      expect(diag.conptyRuntime).toBe('system-conpty');
      expect(diag.conptyFallbackReason).toContain('quarantined conpty.dll');
      expect(diag.ownedPids).toEqual([]);
      expect(exitCodeSeen).toBe(0);
      expect(dataBuf).toContain('CONPTY_FALLBACK_OK');
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('rejects cleanly when ghostty-vt.wasm path is missing/quarantined', async () => {
    const desktopReq = createRequire(path.resolve('apps/desktop/package.json'));
    const ghosttyPath = desktopReq.resolve('ghostty-web');
    const ghostty = (await import(pathToFileURL(ghosttyPath).href)) as {
      Ghostty: { load: (wasmPath: string) => Promise<unknown> };
    };
    const missingWasm = path.join(os.tmpdir(), `termi-missing-${Date.now()}`, 'ghostty-vt.wasm');
    await expect(ghostty.Ghostty.load(missingWasm)).rejects.toThrow();
  });
});
