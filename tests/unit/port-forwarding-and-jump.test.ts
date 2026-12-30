import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildSshConnectArgs,
  buildSshTunnelArgs,
  classifySshTunnelFailure,
  generateJumpHostSshConfig,
  isExposedBindAddress,
  TunnelReconnectStateMachine,
} from '../../packages/shared/src/index.js';
import {
  ConnectionVaultService,
  LoopbackProxyBridge,
  type SecretProtectorAdapter,
} from '../../packages/ecosystem/src/index.js';

const tmpDirs: string[] = [];
const activeServers: net.Server[] = [];

function makeTempDir(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
}

function makeAesProtector(): SecretProtectorAdapter {
  const key = crypto.randomBytes(32);
  return {
    isAvailable: () => true,
    getBackendName: () => 'test-aes-256-gcm',
    encrypt: (plaintext: string) => {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), ct]);
    },
    decrypt: (buf: Buffer) => {
      const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
      d.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
    },
  };
}

function makeUnavailableProtector(): SecretProtectorAdapter {
  return {
    isAvailable: () => false,
    getBackendName: () => 'unavailable',
    encrypt: () => {
      throw new Error('safeStorage unavailable');
    },
    decrypt: () => {
      throw new Error('safeStorage unavailable');
    },
  };
}

async function startTcpServer(onConn: (s: net.Socket) => void): Promise<number> {
  const srv = net.createServer(onConn);
  activeServers.push(srv);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('bad server addr');
  return addr.port;
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const s = activeServers.pop()!;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  while (tmpDirs.length > 0) {
    try {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    } catch {}
  }
});

describe('Port Forwarding & Jump Host arg builders and security validators', () => {
  it('builds safe array args for -L, -R, -D, -J, ForwardAgent (default no), and -F config', () => {
    const localArgs = buildSshTunnelArgs({
      hostName: 'bastion.example.com',
      port: 2222,
      user: 'ops',
      mode: 'local',
      bindAddress: '127.0.0.1',
      localPort: 15432,
      remoteHost: 'db.internal',
      remotePort: 5432,
    });
    expect(localArgs).toContain('-N');
    expect(localArgs).toContain('ExitOnForwardFailure=yes');
    expect(localArgs).toContain('ForwardAgent=no');
    expect(localArgs).toContain('BatchMode=yes');
    expect(localArgs).toContain('-L');
    expect(localArgs).toContain('127.0.0.1:15432:db.internal:5432');
    expect(localArgs[localArgs.length - 1]).toBe('ops@bastion.example.com');

    const remoteArgs = buildSshTunnelArgs({
      hostName: 'gw.example.com',
      mode: 'remote',
      bindAddress: '127.0.0.1',
      localPort: 3000,
      remoteHost: '127.0.0.1',
      remotePort: 9000,
      proxyJump: 'hop1.example.com,hop2.example.com:2222',
      forwardAgent: true,
    });
    expect(remoteArgs).toContain('ForwardAgent=yes');
    expect(remoteArgs).toContain('-R');
    expect(remoteArgs).toContain('127.0.0.1:9000:127.0.0.1:3000');
    expect(remoteArgs).toContain('-J');
    expect(remoteArgs).toContain('hop1.example.com,hop2.example.com:2222');

    const dynArgs = buildSshTunnelArgs({
      hostName: 'proxy.example.com',
      mode: 'dynamic',
      bindAddress: '127.0.0.1',
      localPort: 1080,
    });
    expect(dynArgs).toContain('-D');
    expect(dynArgs).toContain('127.0.0.1:1080');

    expect(isExposedBindAddress('127.0.0.1')).toBe(false);
    expect(isExposedBindAddress('localhost')).toBe(false);
    expect(isExposedBindAddress('::1')).toBe(false);
    expect(isExposedBindAddress('0.0.0.0')).toBe(true);
    expect(isExposedBindAddress('::')).toBe(true);

    const cfg = generateJumpHostSshConfig({
      hops: [
        { hostName: '127.0.0.1', port: 2201, user: 'b1', identityFile: 'C:\\keys\\b1' },
        { hostName: '10.0.0.2', port: 2202, user: 'b2', identityFile: 'C:\\keys\\b2' },
      ],
      target: { hostName: '10.0.1.5', port: 22, user: 'app', identityFile: 'C:\\keys\\app' },
      forwardAgent: false,
      firstHopBridgePort: 45555,
    });
    expect(cfg.ok).toBe(true);
    if (cfg.ok) {
      expect(cfg.configText).toContain('Host termi-hop-0');
      expect(cfg.configText).toContain('Port 45555');
      expect(cfg.configText).toContain('HostKeyAlias 127.0.0.1');
      expect(cfg.configText).toContain('ProxyJump termi-hop-0');
      expect(cfg.configText).toContain('ProxyJump termi-hop-1');
      expect(cfg.configText).toContain('ForwardAgent no');
      expect(cfg.configText).not.toContain('ProxyCommand');
    }

    const interactive = buildSshConnectArgs({
      host: 'ignored',
      configFile: 'C:\\tmp\\termi.conf',
      targetAlias: 'termi-target',
      forwardAgent: false,
    });
    expect(interactive).toContain('-F');
    expect(interactive).toContain('ForwardAgent=no');
    expect(interactive[interactive.length - 1]).toBe('termi-target');
  });

  it('rejects argument injection, shell injection, invalid ports, and traversal paths', () => {
    expect(() =>
      buildSshTunnelArgs({
        hostName: '-oProxyCommand=calc.exe',
        mode: 'local',
        localPort: 8080,
      })
    ).toThrow();
    expect(() =>
      buildSshTunnelArgs({
        hostName: 'example.com; whoami',
        mode: 'local',
        localPort: 8080,
      })
    ).toThrow();
    expect(() =>
      buildSshTunnelArgs({
        hostName: 'example.com',
        mode: 'local',
        bindAddress: '-oEvil=1',
        localPort: 8080,
      })
    ).toThrow();
    expect(() =>
      buildSshTunnelArgs({
        hostName: 'example.com',
        mode: 'local',
        localPort: 70000,
      })
    ).toThrow();
    expect(() =>
      buildSshTunnelArgs({
        hostName: 'example.com',
        mode: 'local',
        localPort: 8080,
        proxyJump: 'ok.host,$(calc)',
      })
    ).toThrow();
    expect(() =>
      buildSshTunnelArgs({
        hostName: 'example.com',
        mode: 'local',
        localPort: 8080,
        identityFile: '..\\secret\\key',
      })
    ).toThrow();
  });

  it('classifies SSH tunnel errors and enforces bounded reconnect', () => {
    expect(classifySshTunnelFailure('bind [127.0.0.1]:8080: Address already in use', 255)).toBe('port-in-use');
    expect(classifySshTunnelFailure('Permission denied (publickey).', 255)).toBe('auth-failed');
    expect(classifySshTunnelFailure('REMOTE HOST IDENTIFICATION HAS CHANGED!', 255)).toBe('host-key-failed');
    expect(classifySshTunnelFailure('ssh: connect to host x port 22: Connection refused', 255)).toBe('connection-refused');
    expect(classifySshTunnelFailure('client_loop: send disconnect: Broken pipe', 255)).toBe('network-dropped');

    const sm = new TunnelReconnectStateMachine(3, 100, 1000);
    // Auth failure & port-in-use MUST NOT retry
    expect(sm.onFailure('auth-failed', true).shouldRetry).toBe(false);
    expect(sm.onFailure('port-in-use', true).shouldRetry).toBe(false);
    expect(sm.onFailure('host-key-failed', true).shouldRetry).toBe(false);

    // Network drop retries up to exact limit (3), then stops permanently in error
    const smNet = new TunnelReconnectStateMachine(3, 100, 1000);
    expect(smNet.onFailure('network-dropped', true)).toMatchObject({ shouldRetry: true, nextStatus: 'reconnecting', delayMs: 100 });
    expect(smNet.onFailure('network-dropped', true)).toMatchObject({ shouldRetry: true, nextStatus: 'reconnecting', delayMs: 200 });
    expect(smNet.onFailure('network-dropped', true)).toMatchObject({ shouldRetry: true, nextStatus: 'reconnecting', delayMs: 400 });
    expect(smNet.onFailure('network-dropped', true)).toMatchObject({ shouldRetry: false, nextStatus: 'error', delayMs: null });
  });
});

describe('Group inheritance & fail-closed proxy password storage', () => {
  it('inherits jumpHostIds, forwardAgent (default false), and proxy while failing closed on proxy passwords', () => {
    const dirFail = makeTempDir('termi-proxy-failclosed-');
    const failVault = new ConnectionVaultService(dirFail, makeUnavailableProtector(), { autoMigrate: false });
    const secretPw = 'PROXY_SECRET_NEVER_PLAINTEXT_999!';
    const refused = failVault.upsertHost({
      name: 'blocked-proxy-host',
      hostName: '10.0.0.1',
      proxy: { type: 'http', host: '127.0.0.1', port: 3128, username: 'alice' },
      proxyPassword: secretPw,
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.code).toBe('SAFE_STORAGE_UNAVAILABLE');
    const metaDump = fs.existsSync(path.join(dirFail, 'connections-vault.json'))
      ? fs.readFileSync(path.join(dirFail, 'connections-vault.json'), 'utf8')
      : '';
    expect(metaDump).not.toContain(secretPw);

    const dirOk = makeTempDir('termi-proxy-inherit-');
    const vault = new ConnectionVaultService(dirOk, makeAesProtector(), { autoMigrate: false });
    const bastion = vault.upsertHost({ name: 'bastion', hostName: '198.51.100.1', port: 2222, user: 'jump' });
    expect(bastion.ok).toBe(true);
    if (!bastion.ok) return;

    const grp = vault.upsertGroup({
      name: 'CorpNet',
      defaults: {
        jumpHostIds: [bastion.data.id],
        forwardAgent: false,
        proxy: { type: 'socks5', host: '127.0.0.1', port: 1080, username: 'corp' },
      },
      proxyPassword: secretPw,
    });
    expect(grp.ok).toBe(true);
    if (!grp.ok) return;

    const target = vault.upsertHost({
      name: 'internal-api',
      hostName: '10.2.0.5',
      groupId: grp.data.id,
      user: 'svc',
    });
    expect(target.ok).toBe(true);
    if (!target.ok) return;

    const chain = vault.resolveJumpChainForHost(target.data.id);
    expect(chain.ok).toBe(true);
    if (!chain.ok) return;
    expect(chain.data.hops.map((h) => h.alias)).toEqual(['bastion']);
    expect(chain.data.effective.forwardAgent).toBe(false);
    expect(chain.data.effective.proxy?.type).toBe('socks5');
    expect(chain.data.proxyPassword).toBe(secretPw);

    // Ensure raw metadata JSON does NOT contain proxy password
    const rawMeta = fs.readFileSync(path.join(dirOk, 'connections-vault.json'), 'utf8');
    expect(rawMeta).not.toContain(secretPw);
  });
});

describe('LoopbackProxyBridge real HTTP CONNECT & SOCKS5 RFC 1928/1929 handshakes', () => {
  it('tunnels real TCP traffic through authenticated HTTP CONNECT proxy', async () => {
    const echoPort = await startTcpServer((sock) => {
      sock.on('data', (d) => sock.write(`ECHO_HTTP:${d.toString('utf8')}`));
    });

    let seenAuthHeader = '';
    const httpProxyPort = await startTcpServer((client) => {
      let buf = '';
      const onData = (d: Buffer) => {
        buf += d.toString('latin1');
        if (!buf.includes('\r\n\r\n')) return;
        client.removeListener('data', onData);
        const match = /Proxy-Authorization:\s*([^\r\n]+)/i.exec(buf);
        seenAuthHeader = match?.[1] ?? '';
        const firstLine = buf.split('\r\n')[0];
        const target = firstLine.split(' ')[1];
        const [th, tp] = target.split(':');
        const up = net.connect(Number.parseInt(tp, 10), th, () => {
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          client.pipe(up);
          up.pipe(client);
        });
      };
      client.on('data', onData);
    });

    const bridge = new LoopbackProxyBridge(
      { type: 'http', host: '127.0.0.1', port: httpProxyPort, username: 'alice' },
      's3cr3t',
      '127.0.0.1',
      echoPort
    );
    const ep = await bridge.start();
    try {
      const reply = await new Promise<string>((resolve, reject) => {
        const s = net.connect(ep.port, ep.host, () => s.write('PING_HTTP'));
        s.on('data', (d) => {
          s.end();
          resolve(d.toString('utf8'));
        });
        s.on('error', reject);
      });
      expect(reply).toBe('ECHO_HTTP:PING_HTTP');
      expect(seenAuthHeader).toBe(`Basic ${Buffer.from('alice:s3cr3t').toString('base64')}`);
    } finally {
      await bridge.close();
    }
  });

  it('tunnels real TCP traffic through authenticated SOCKS5 RFC 1928/1929 proxy', async () => {
    const echoPort = await startTcpServer((sock) => {
      sock.on('data', (d) => sock.write(`ECHO_SOCKS:${d.toString('utf8')}`));
    });

    let authedUser = '';
    const socksProxyPort = await startTcpServer((client) => {
      let stage = 0;
      let buf = Buffer.alloc(0);
      const onData = (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        if (stage === 0 && buf.byteLength >= 2) {
          const n = buf[1];
          if (buf.byteLength < 2 + n) return;
          buf = buf.subarray(2 + n);
          client.write(Buffer.from([0x05, 0x02])); // select user/pass
          stage = 1;
        }
        if (stage === 1 && buf.byteLength >= 2) {
          const ulen = buf[1];
          if (buf.byteLength < 3 + ulen) return;
          const plen = buf[2 + ulen];
          if (buf.byteLength < 3 + ulen + plen) return;
          authedUser = buf.subarray(2, 2 + ulen).toString('utf8');
          buf = buf.subarray(3 + ulen + plen);
          client.write(Buffer.from([0x01, 0x00])); // auth success
          stage = 2;
        }
        if (stage === 2 && buf.byteLength >= 10) {
          const ip = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
          const port = buf.readUInt16BE(8);
          client.removeListener('data', onData);
          const up = net.connect(port, ip, () => {
            client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
            client.pipe(up);
            up.pipe(client);
          });
        }
      };
      client.on('data', onData);
    });

    const bridge = new LoopbackProxyBridge(
      { type: 'socks5', host: '127.0.0.1', port: socksProxyPort, username: 'bob' },
      'socks-pw',
      '127.0.0.1',
      echoPort
    );
    const ep = await bridge.start();
    try {
      const reply = await new Promise<string>((resolve, reject) => {
        const s = net.connect(ep.port, ep.host, () => s.write('PING_SOCKS'));
        s.on('data', (d) => {
          s.end();
          resolve(d.toString('utf8'));
        });
        s.on('error', reject);
      });
      expect(reply).toBe('ECHO_SOCKS:PING_SOCKS');
      expect(authedUser).toBe('bob');
    } finally {
      await bridge.close();
    }
  });
});
