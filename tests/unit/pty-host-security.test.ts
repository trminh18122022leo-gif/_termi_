import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildPtyHostPipeNameFromHashes,
  encodeTph1Json,
  TPH1_MSG,
  Tph1FrameDecoder,
} from '../../packages/shared/src/pty-host/protocol.js';
import { verifyPtyHostBinary } from '../../scripts/verify-pty-host.mjs';
import {
  PtyHostClient,
  resolvePtyHostBinaryPath,
} from '../../apps/desktop/src/main/pty/pty-host-client.js';
import { PtyService } from '../../apps/desktop/src/main/pty/pty-service.js';
import { createPlatformAdapter } from '../../packages/platform/src/index.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe('PTY Host binary & security boundaries', () => {
  it('verifies built termi-pty-host.exe has PE64 ASLR, HighEntropyVA, DEP, CFG, and VS_VERSION_INFO', () => {
    if (process.platform !== 'win32') return;
    const exePath = resolvePtyHostBinaryPath();
    expect(exePath).toBeTruthy();
    const res = verifyPtyHostBinary(exePath!);
    expect(res.ok, res.errors.join('\n')).toBe(true);
    expect(res.peSecurity.highEntropyVa).toBe(true);
    expect(res.peSecurity.dynamicBase).toBe(true);
    expect(res.peSecurity.nxCompat).toBe(true);
    expect(res.peSecurity.guardCfDllChar).toBe(true);
    expect(res.peSecurity.cfgInstrumented).toBe(true);
    expect(res.peSecurity.cfgTablePresent).toBe(true);
    expect(res.peVersion?.fileVersion).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  });

  it('fails closed when OS safeStorage is unavailable (does not write plaintext .tok)', async () => {
    if (process.platform !== 'win32') return;
    const userDataDir = makeTempDir('termi-pty-host-nosec-');
    const mockVault = {
      getStatus: () => ({
        osEncryptionAvailable: false,
        backend: 'unavailable' as const,
        storedSecretCount: 0,
      }),
      encryptSecret: () => {
        throw new Error('safeStorage unavailable');
      },
      decryptSecret: () => {
        throw new Error('safeStorage unavailable');
      },
    };
    const platform = createPlatformAdapter('win32');
    const fallback = new PtyService(platform, '', {
      onData: () => {},
      onExit: () => {},
    });
    const client = new PtyHostClient(
      platform,
      '',
      userDataDir,
      false,
      mockVault as never,
      {
        onData: () => {},
        onExit: () => {},
      },
      fallback
    );

    try {
      await client.init();
      const status = client.getHostStatus();
      const hostDir = path.join(userDataDir, 'pty-host');
      if (fs.existsSync(hostDir)) {
        const files = fs.readdirSync(hostDir);
        expect(files.some((f) => f.endsWith('.tok'))).toBe(false);
      }
      expect(status.mode).toMatch(/external-host|in-process-fallback/);
      if (status.mode === 'external-host') {
        expect(status.persistentRestartEnabled).toBe(false);
      }
    } finally {
      await client.shutdownHost('kill-all');
      fallback.disposeAll();
    }
  });

  it('rejects Named Pipe client presenting wrong HMAC-SHA256 authentication token', async () => {
    if (process.platform !== 'win32') return;
    const exePath = resolvePtyHostBinaryPath();
    if (!exePath) throw new Error('termi-pty-host.exe not found');

    const userDataDir = makeTempDir('termi-pty-host-badauth-');
    const metaPath = path.join(userDataDir, 'host-m.meta.json');
    const pipeName = buildPtyHostPipeNameFromHashes(
      crypto.randomBytes(4).toString('hex'),
      crypto.randomBytes(4).toString('hex'),
      false
    );
    const realToken = crypto.randomBytes(32);

    const child = spawn(
      exePath,
      ['--serve', '--pipe', pipeName, '--meta', metaPath],
      {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      }
    );

    try {
      child.stdin!.end(realToken);

      const response = await new Promise<{ msgType: number; body: string }>((resolve, reject) => {
        const deadline = Date.now() + 5000;
        let settled = false;
        let activeSock: net.Socket | null = null;
        let stderrBuf = '';
        let exitInfo = '';
        child.once('exit', (code, sig) => {
          exitInfo = `code=${code} sig=${sig}`;
        });
        child.stderr?.on('data', (d: Buffer) => {
          stderrBuf += d.toString('utf8');
        });

        const attempt = () => {
          if (settled) return;
          if (Date.now() > deadline) {
            reject(new Error(`Named Pipe auth rejection test timed out (${exitInfo}) ${stderrBuf}`));
            return;
          }
          const sock = net.createConnection(pipeName);
          activeSock = sock;
          const decoder = new Tph1FrameDecoder();
          sock.once('error', (err: NodeJS.ErrnoException) => {
            sock.destroy();
            if (err.code === 'ENOENT' && Date.now() < deadline && !exitInfo) {
              setTimeout(attempt, 60);
              return;
            }
            if (!settled) {
              settled = true;
              reject(new Error(`${err.message} (${exitInfo}) ${stderrBuf}`));
            }
          });
          sock.once('connect', () => {
            const clientNonce = crypto.randomBytes(16).toString('hex');
            const bogusProof = crypto
              .createHmac('sha256', Buffer.alloc(32, 0xaa))
              .update(`termi-pty-v1:client:${clientNonce}`, 'utf8')
              .digest('hex');
            sock.write(
              encodeTph1Json(
                TPH1_MSG.HELLO,
                {
                  clientNonce,
                  clientMac: bogusProof,
                },
                { requestId: 1 }
              )
            );
          });
          sock.on('data', (chunk) => {
            decoder.push(chunk);
            const f = decoder.nextFrame();
            if (f && !settled) {
              settled = true;
              const body = new TextDecoder().decode(f.payload);
              sock.destroy();
              resolve({ msgType: f.msgType, body });
            }
          });
        };
        attempt();
        void activeSock;
      });

      expect(response.msgType).toBe(TPH1_MSG.ERROR);
      const parsed = JSON.parse(response.body) as { code?: string; message?: string };
      expect(parsed.code).toBe('AUTH_FAILED');
    } finally {
      try {
        child.kill('SIGKILL');
      } catch {}
    }
  });
});
