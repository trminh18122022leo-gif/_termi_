/**
 * Zero-dependency in-memory Loopback Proxy Bridge (HTTP CONNECT & SOCKS5 RFC 1928/1929).
 *
 * Security invariants:
 * - Binds strictly to `127.0.0.1:0` (never LAN/0.0.0.0).
 * - Eliminates `ProxyCommand` shell execution completely (works even with Electron `RunAsNode: false`
 *   and on clean Windows 11 machines without ncat.exe/connect.exe).
 * - Proxy username/password stay strictly in Main-process memory — NEVER passed via CLI args,
 *   environment variables, temp config files, or logs.
 */
import net from 'node:net';
import type { SshProxyConfig } from '@termi/shared';

export interface ProxyBridgeEndpoint {
  host: '127.0.0.1';
  port: number;
}

function readUntil(
  socket: net.Socket,
  predicate: (buf: Buffer) => { done: true; consumed: number; result?: Buffer } | { done: false },
  timeoutMs = 10_000
): Promise<{ consumed: Buffer; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    let acc = Buffer.alloc(0);
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const timer = setTimeout(() => fail(new Error('Proxy handshake timed out')), timeoutMs);

    const onError = (err: Error) => fail(err);
    const onClose = () => fail(new Error('Proxy connection closed during handshake'));

    const onData = (chunk: Buffer) => {
      acc = Buffer.concat([acc, chunk]);
      if (acc.byteLength > 65_536) {
        fail(new Error('Proxy handshake response exceeded maximum size'));
        return;
      }
      const check = predicate(acc);
      if (check.done) {
        settled = true;
        cleanup();
        resolve({
          consumed: acc.subarray(0, check.consumed),
          rest: acc.subarray(check.consumed),
        });
      }
    };

    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

function formatHttpTarget(host: string, port: number): string {
  const clean = host.trim();
  if (clean.includes(':') && !clean.startsWith('[')) {
    return `[${clean}]:${port}`;
  }
  return `${clean}:${port}`;
}

async function openHttpConnectUpstream(
  proxy: SshProxyConfig,
  proxyPassword: string | undefined,
  targetHost: string,
  targetPort: number
): Promise<{ upstream: net.Socket; trailing: Buffer }> {
  const upstream = net.connect({ host: proxy.host, port: proxy.port });
  await new Promise<void>((resolve, reject) => {
    upstream.once('connect', resolve);
    upstream.once('error', reject);
  });

  const authority = formatHttpTarget(targetHost, targetPort);
  const headers: string[] = [
    `CONNECT ${authority} HTTP/1.1`,
    `Host: ${authority}`,
    'Proxy-Connection: keep-alive',
  ];

  if (proxy.username && proxy.username.length > 0) {
    const creds = `${proxy.username}:${proxyPassword ?? ''}`;
    headers.push(`Proxy-Authorization: Basic ${Buffer.from(creds, 'utf8').toString('base64')}`);
  }
  headers.push('', '');
  upstream.write(headers.join('\r\n'));

  const headerSep = Buffer.from('\r\n\r\n');
  const { consumed, rest } = await readUntil(upstream, (buf) => {
    const idx = buf.indexOf(headerSep);
    if (idx === -1) return { done: false };
    return { done: true, consumed: idx + 4 };
  });

  const statusLine = consumed.toString('latin1').split('\r\n')[0] ?? '';
  if (!/^HTTP\/1\.[01]\s+200\b/i.test(statusLine)) {
    upstream.destroy();
    throw new Error(`HTTP CONNECT proxy rejected tunnel: ${statusLine || 'empty response'}`);
  }

  return { upstream, trailing: rest };
}

function buildSocks5ConnectRequest(targetHost: string, targetPort: number): Buffer {
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(targetPort, 0);

  if (net.isIPv4(targetHost)) {
    const octets = targetHost.split('.').map((o) => Number.parseInt(o, 10));
    return Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x01, ...octets]), portBuf]);
  }

  const hostBuf = Buffer.from(targetHost, 'utf8');
  if (hostBuf.byteLength > 255) {
    throw new Error('SOCKS5 target hostname exceeds 255 bytes');
  }
  return Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.byteLength]), hostBuf, portBuf]);
}

async function openSocks5Upstream(
  proxy: SshProxyConfig,
  proxyPassword: string | undefined,
  targetHost: string,
  targetPort: number
): Promise<{ upstream: net.Socket; trailing: Buffer }> {
  const upstream = net.connect({ host: proxy.host, port: proxy.port });
  await new Promise<void>((resolve, reject) => {
    upstream.once('connect', resolve);
    upstream.once('error', reject);
  });

  const hasAuth = Boolean(proxy.username && proxy.username.length > 0);
  // Offer username/password (0x02) + no-auth (0x00) when credentials are set, else no-auth only
  upstream.write(
    hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00])
  );

  const methodRes = await readUntil(upstream, (buf) =>
    buf.byteLength >= 2 ? { done: true, consumed: 2 } : { done: false }
  );
  if (methodRes.consumed[0] !== 0x05 || methodRes.consumed[1] === 0xff) {
    upstream.destroy();
    throw new Error('SOCKS5 proxy rejected authentication methods');
  }

  if (methodRes.consumed[1] === 0x02) {
    const uBuf = Buffer.from(proxy.username ?? '', 'utf8');
    const pBuf = Buffer.from(proxyPassword ?? '', 'utf8');
    if (uBuf.byteLength > 255 || pBuf.byteLength > 255) {
      upstream.destroy();
      throw new Error('SOCKS5 credentials exceed RFC 1929 maximum length');
    }
    upstream.write(
      Buffer.concat([Buffer.from([0x01, uBuf.byteLength]), uBuf, Buffer.from([pBuf.byteLength]), pBuf])
    );
    const authRes = await readUntil(upstream, (buf) =>
      buf.byteLength >= 2 ? { done: true, consumed: 2 } : { done: false }
    );
    if (authRes.consumed[0] !== 0x01 || authRes.consumed[1] !== 0x00) {
      upstream.destroy();
      throw new Error('SOCKS5 proxy authentication failed');
    }
  }

  upstream.write(buildSocks5ConnectRequest(targetHost, targetPort));

  const replyRes = await readUntil(upstream, (buf) => {
    if (buf.byteLength < 4) return { done: false };
    const atyp = buf[3];
    let needed = 0;
    if (atyp === 0x01) needed = 4 + 4 + 2;
    else if (atyp === 0x04) needed = 4 + 16 + 2;
    else if (atyp === 0x03) {
      if (buf.byteLength < 5) return { done: false };
      needed = 4 + 1 + buf[4] + 2;
    } else {
      return { done: true, consumed: 4 };
    }
    return buf.byteLength >= needed ? { done: true, consumed: needed } : { done: false };
  });

  if (replyRes.consumed[0] !== 0x05 || replyRes.consumed[1] !== 0x00) {
    const rep = replyRes.consumed[1];
    upstream.destroy();
    throw new Error(`SOCKS5 CONNECT failed (reply code 0x${rep.toString(16)})`);
  }

  return { upstream, trailing: replyRes.rest };
}

export class LoopbackProxyBridge {
  private server: net.Server | null = null;
  private readonly sockets = new Set<net.Socket>();
  private endpoint: ProxyBridgeEndpoint | null = null;

  constructor(
    private readonly proxy: SshProxyConfig,
    private readonly proxyPassword: string | undefined,
    private readonly targetHost: string,
    private readonly targetPort: number
  ) {}

  public async start(): Promise<ProxyBridgeEndpoint> {
    if (this.endpoint) return this.endpoint;

    const server = net.createServer((client) => {
      this.sockets.add(client);
      client.once('close', () => this.sockets.delete(client));
      client.pause();

      const openPromise =
        this.proxy.type === 'http'
          ? openHttpConnectUpstream(this.proxy, this.proxyPassword, this.targetHost, this.targetPort)
          : openSocks5Upstream(this.proxy, this.proxyPassword, this.targetHost, this.targetPort);

      void openPromise
        .then(({ upstream, trailing }) => {
          this.sockets.add(upstream);
          upstream.once('close', () => this.sockets.delete(upstream));
          upstream.on('error', () => client.destroy());
          client.on('error', () => upstream.destroy());
          if (trailing.byteLength > 0) {
            client.write(trailing);
          }
          client.pipe(upstream);
          upstream.pipe(client);
          client.resume();
        })
        .catch(() => {
          client.destroy();
        });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      server.close();
      throw new Error('Failed to bind loopback proxy bridge');
    }
    this.server = server;
    this.endpoint = { host: '127.0.0.1', port: addr.port };
    return this.endpoint;
  }

  public async close(): Promise<void> {
    for (const sock of this.sockets) {
      try {
        sock.destroy();
      } catch {}
    }
    this.sockets.clear();
    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.endpoint = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
}
