import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConnectionVaultService,
  PortForwardManagerService,
  type SecretProtectorAdapter,
} from '../../packages/ecosystem/src/index.js';
import { buildSshConnectArgs } from '../../packages/shared/src/index.js';

const IMAGE_NAME = 'termi-p12-sshd-img:local';
const NETWORK_NAME = 'termi-p12-net';
const BASTION_NAME = 'termi-p12-bastion';
const TARGET_NAME = 'termi-p12-target';
const REPORT_PATH = path.resolve('reports', 'p12-real-env-result.json');
const SSH_BIN = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe';

const results: Array<{ id: string; status: 'PASS' | 'FAIL'; detail: string }> = [];
let tempDir = '';
let bastionPort = 0;
let bastionKeyPath = '';
let targetKeyPath = '';
let knownHostsPath = '';
let userKnownHostsBeforeHash: string | null = null;
let vault: ConnectionVaultService;
let pfManager: PortForwardManagerService;
let bastionHostId = '';
let targetHostId = '';

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Failed to get free port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

function lockWindowsKeyAcl(keyPath: string): void {
  const user = os.userInfo().username;
  execFileSync('icacls.exe', [keyPath, '/inheritance:r', '/grant:r', `${user}:R`], {
    windowsHide: true,
    stdio: 'ignore',
  });
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    const out = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    return out.includes(String(pid));
  } catch {
    return false;
  }
}

async function waitForPort(port: number, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => {
        s.destroy();
        resolve(true);
      });
      s.once('error', () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for 127.0.0.1:${port}`);
}

function makeDummyProtector(): SecretProtectorAdapter {
  const key = crypto.randomBytes(32);
  return {
    isAvailable: () => true,
    getBackendName: () => 'test-aes',
    encrypt: (p) => {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      return Buffer.concat([iv, c.getAuthTag(), c.update(p, 'utf8'), c.final()]);
    },
    decrypt: (b) => {
      const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    },
  };
}

function tcpSendAndReadLine(port: number, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => {
      s.write(`${payload}\n`);
    });
    let out = '';
    const timer = setTimeout(() => {
      s.destroy();
      reject(new Error(`TCP echo timeout on port ${port}`));
    }, 6000);
    s.on('data', (d) => {
      out += d.toString('utf8');
      if (out.includes('\n')) {
        clearTimeout(timer);
        s.end();
        resolve(out.trim());
      }
    });
    s.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function socks5ConnectAndEcho(
  socksPort: number,
  targetHost: string,
  targetPort: number,
  payload: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = net.connect(socksPort, '127.0.0.1');
    let stage = 0;
    let buf = Buffer.alloc(0);
    let replyText = '';
    const timer = setTimeout(() => {
      s.destroy();
      reject(new Error('SOCKS5 real-env timeout'));
    }, 8000);

    s.once('connect', () => {
      // RFC 1928 no-auth greeting
      s.write(Buffer.from([0x05, 0x01, 0x00]));
    });
    s.on('data', (chunk) => {
      if (stage === 2) {
        replyText += chunk.toString('utf8');
        if (replyText.includes('\n')) {
          clearTimeout(timer);
          s.end();
          resolve(replyText.trim());
        }
        return;
      }
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0 && buf.byteLength >= 2) {
        if (buf[0] !== 0x05 || buf[1] !== 0x00) {
          clearTimeout(timer);
          s.destroy();
          reject(new Error(`SOCKS5 greeting rejected: ${buf.subarray(0, 2).toString('hex')}`));
          return;
        }
        buf = buf.subarray(2);
        const hostBuf = Buffer.from(targetHost, 'utf8');
        const portBuf = Buffer.alloc(2);
        portBuf.writeUInt16BE(targetPort, 0);
        s.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.byteLength]), hostBuf, portBuf]));
        stage = 1;
      }
      if (stage === 1 && buf.byteLength >= 10) {
        if (buf[0] !== 0x05 || buf[1] !== 0x00) {
          clearTimeout(timer);
          s.destroy();
          reject(new Error(`SOCKS5 CONNECT rejected: 0x${buf[1].toString(16)}`));
          return;
        }
        stage = 2;
        s.write(`${payload}\n`);
      }
    });
    s.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('P12 Real-Environment Verification (2-Hop Docker OpenSSH: -L, -R, -D SOCKS5, ProxyJump & Reconnect)', () => {
  beforeAll(async () => {
    const userKh = path.join(os.homedir(), '.ssh', 'known_hosts');
    if (fs.existsSync(userKh)) {
      userKnownHostsBeforeHash = sha256File(userKh);
    }

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p12-real-'));
    bastionPort = await getFreePort();

    // Clean any leftover dedicated test resources
    for (const c of [BASTION_NAME, TARGET_NAME]) {
      try {
        execFileSync('docker', ['rm', '-f', c], { stdio: 'ignore' });
      } catch {}
    }
    try {
      execFileSync('docker', ['network', 'rm', NETWORK_NAME], { stdio: 'ignore' });
    } catch {}

    // Derive minimal local image enabling TCP forwarding (zero internet fetch)
    const buildDir = path.join(tempDir, 'img');
    fs.mkdirSync(buildDir, { recursive: true });
    // Copy echo-server.sh via COPY so Docker build shell never expands $line prematurely
    fs.writeFileSync(
      path.join(buildDir, 'echo-server.sh'),
      '#!/bin/sh\nIFS= read -r line || exit 0\nprintf "TERMI_P12_TARGET_ECHO:%s\\n" "$line"\n',
      'utf8'
    );
    const dockerfile = [
      'FROM termi-p8-sshd-img:local',
      'RUN printf "Port 22\\nPermitRootLogin no\\nPasswordAuthentication no\\nPubkeyAuthentication yes\\nKbdInteractiveAuthentication no\\nAllowTcpForwarding yes\\nPermitOpen any\\nGatewayPorts clientspecified\\nSubsystem sftp /usr/lib/ssh/sftp-server\\nAllowUsers termi\\n" > /etc/ssh/sshd_config',
      'COPY echo-server.sh /usr/local/bin/echo-server.sh',
      'RUN chmod +x /usr/local/bin/echo-server.sh',
      'CMD ["/usr/sbin/sshd", "-D", "-e"]',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(buildDir, 'Dockerfile'), dockerfile, 'utf8');
    execFileSync('docker', ['build', '-t', IMAGE_NAME, buildDir], { stdio: 'pipe', timeout: 60_000 });

    execFileSync('docker', ['network', 'create', NETWORK_NAME], { stdio: 'pipe' });

    // Bastion exposed strictly on 127.0.0.1:<bastionPort>
    execFileSync(
      'docker',
      ['run', '-d', '--name', BASTION_NAME, '--hostname', BASTION_NAME, '--network', NETWORK_NAME, '-p', `127.0.0.1:${bastionPort}:22`, IMAGE_NAME],
      { stdio: 'pipe' }
    );

    // Target has NO published host ports — reachable ONLY through bastion on Docker network!
    execFileSync(
      'docker',
      [
        'run', '-d', '--name', TARGET_NAME, '--hostname', TARGET_NAME, '--network', NETWORK_NAME, IMAGE_NAME,
        'sh', '-c', 'nc -lk -p 8080 -e /usr/local/bin/echo-server.sh & exec /usr/sbin/sshd -D -e',
      ],
      { stdio: 'pipe' }
    );

    // Ephemeral separate keys for bastion vs target
    bastionKeyPath = path.join(tempDir, 'id_ed25519_bastion');
    targetKeyPath = path.join(tempDir, 'id_ed25519_target');
    knownHostsPath = path.join(tempDir, 'known_hosts');

    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'p12-bastion', '-f', bastionKeyPath], { windowsHide: true });
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'p12-target', '-f', targetKeyPath], { windowsHide: true });
    lockWindowsKeyAcl(bastionKeyPath);
    lockWindowsKeyAcl(targetKeyPath);

    const installKey = (container: string, pubPath: string) => {
      execFileSync('docker', ['cp', pubPath, `${container}:/home/termi/.ssh/authorized_keys`], { stdio: 'pipe' });
      execFileSync(
        'docker',
        ['exec', container, 'sh', '-c', 'chown termi:termi /home/termi/.ssh/authorized_keys && chmod 600 /home/termi/.ssh/authorized_keys'],
        { stdio: 'pipe' }
      );
    };
    installKey(BASTION_NAME, `${bastionKeyPath}.pub`);
    installKey(TARGET_NAME, `${targetKeyPath}.pub`);

    const readHostPub = (container: string) =>
      execFileSync('docker', ['exec', container, 'cat', '/etc/ssh/ssh_host_ed25519_key.pub'], { encoding: 'utf8' }).trim();
    const bParts = readHostPub(BASTION_NAME).split(/\s+/);
    const tParts = readHostPub(TARGET_NAME).split(/\s+/);
    fs.writeFileSync(
      knownHostsPath,
      `[127.0.0.1]:${bastionPort} ${bParts[0]} ${bParts[1]}\n${TARGET_NAME} ${tParts[0]} ${tParts[1]}\n`,
      'utf8'
    );

    await waitForPort(bastionPort);

    vault = new ConnectionVaultService(path.join(tempDir, 'vault'), makeDummyProtector(), { autoMigrate: false });
    const bRes = vault.upsertHost({
      name: 'p12-bastion',
      hostName: '127.0.0.1',
      port: bastionPort,
      user: 'termi',
      privateKeyPath: bastionKeyPath,
      knownHostsFile: knownHostsPath,
    });
    if (!bRes.ok) throw new Error(bRes.error);
    bastionHostId = bRes.data.id;

    const tRes = vault.upsertHost({
      name: 'p12-target',
      hostName: TARGET_NAME,
      port: 22,
      user: 'termi',
      privateKeyPath: targetKeyPath,
      jumpHostIds: [bastionHostId],
      forwardAgent: false,
      knownHostsFile: knownHostsPath,
    });
    if (!tRes.ok) throw new Error(tRes.error);
    targetHostId = tRes.data.id;

    pfManager = new PortForwardManagerService(path.join(tempDir, 'pf'), vault, {
      sshBin: SSH_BIN,
      knownHostsOverride: knownHostsPath,
      reconnectBaseDelayMs: 300,
    });
  });

  afterAll(async () => {
    try {
      await pfManager?.disposeAll();
    } catch {}

    for (const c of [BASTION_NAME, TARGET_NAME]) {
      try {
        execFileSync('docker', ['rm', '-f', c], { stdio: 'ignore' });
      } catch {}
    }
    try {
      execFileSync('docker', ['network', 'rm', NETWORK_NAME], { stdio: 'ignore' });
    } catch {}

    // Confirm user ~/.ssh/known_hosts was NEVER modified
    const userKh = path.join(os.homedir(), '.ssh', 'known_hosts');
    const afterHash = fs.existsSync(userKh) ? sha256File(userKh) : null;
    expect(afterHash).toBe(userKnownHostsBeforeHash);

    try {
      fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
      fs.writeFileSync(
        REPORT_PATH,
        JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2),
        'utf8'
      );
    } catch {}

    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('1. Local Forward (-L): streams real TCP data to unreachable target container through bastion', async () => {
    const localPort = await getFreePort();
    const rule = pfManager.upsertRule({
      name: 'real-local',
      hostId: bastionHostId,
      mode: 'local',
      bindAddress: '127.0.0.1',
      localPort,
      remoteHost: TARGET_NAME,
      remotePort: 8080,
    });
    expect(rule.ok).toBe(true);
    if (!rule.ok) return;

    const started = await pfManager.startTunnel(rule.data.id);
    expect(started.state.status).toBe('active');
    const trackedPid = started.state.pid!;
    expect(trackedPid).toBeGreaterThan(0);

    await waitForPort(localPort);
    const echo = await tcpSendAndReadLine(localPort, 'HELLO_LOCAL_P12');
    expect(echo).toBe('TERMI_P12_TARGET_ECHO:HELLO_LOCAL_P12');

    await pfManager.stopTunnel(rule.data.id);
    expect(isPidAlive(trackedPid)).toBe(false);
    results.push({ id: 'local-forward-L', status: 'PASS', detail: echo });
  });

  it('2. Remote Forward (-R): exposes Windows host TCP service inside bastion container', async () => {
    const hostSvcPort = await getFreePort();
    const remotePort = 19090;
    const srv = net.createServer((s) => {
      s.on('data', (d) => {
        s.write(`HOST_ECHO:${d.toString('utf8').trim()}\n`, () => {
          s.end();
        });
      });
    });
    await new Promise<void>((resolve) => srv.listen(hostSvcPort, '127.0.0.1', () => resolve()));

    try {
      const rule = pfManager.upsertRule({
        name: 'real-remote',
        hostId: bastionHostId,
        mode: 'remote',
        bindAddress: '127.0.0.1',
        localPort: hostSvcPort,
        remoteHost: '127.0.0.1',
        remotePort,
      });
      expect(rule.ok).toBe(true);
      if (!rule.ok) return;

      const started = await pfManager.startTunnel(rule.data.id);
      expect(started.state.status).toBe('active');
      await new Promise((r) => setTimeout(r, 300));

      // Must use async execFile (NOT execFileSync) so Node's event loop can serve the
      // incoming forwarded TCP connection from the bastion container!
      const out = await new Promise<string>((resolve, reject) => {
        execFile(
          'docker',
          ['exec', BASTION_NAME, 'sh', '-c', `printf 'HELLO_REMOTE_P12\\n' | nc -w 5 127.0.0.1 ${remotePort}`],
          { encoding: 'utf8', timeout: 10_000 },
          (err, stdout, stderr) => {
            if (err) reject(new Error(`${err.message} ${stderr}`));
            else resolve(stdout.trim());
          }
        );
      });
      expect(out).toBe('HOST_ECHO:HELLO_REMOTE_P12');

      await pfManager.stopTunnel(rule.data.id);
      results.push({ id: 'remote-forward-R', status: 'PASS', detail: out });
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('3. Dynamic SOCKS5 (-D): completes real RFC 1928 handshake to internal target container', async () => {
    const socksPort = await getFreePort();
    const rule = pfManager.upsertRule({
      name: 'real-socks5',
      hostId: bastionHostId,
      mode: 'dynamic',
      bindAddress: '127.0.0.1',
      localPort: socksPort,
    });
    expect(rule.ok).toBe(true);
    if (!rule.ok) return;

    const started = await pfManager.startTunnel(rule.data.id);
    expect(started.state.status).toBe('active');

    await waitForPort(socksPort);
    const echo = await socks5ConnectAndEcho(socksPort, TARGET_NAME, 8080, 'HELLO_SOCKS5_P12');
    expect(echo).toBe('TERMI_P12_TARGET_ECHO:HELLO_SOCKS5_P12');

    await pfManager.stopTunnel(rule.data.id);
    results.push({ id: 'dynamic-socks5-D', status: 'PASS', detail: echo });
  });

  it('4. 2-Hop ProxyJump (bastion -> target): runs real command on unreachable target using separate keys', async () => {
    const prep = await pfManager.prepareInteractiveSshLaunch(targetHostId, { knownHostsFile: knownHostsPath });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;

    try {
      const args = buildSshConnectArgs({
        host: prep.data.hostName,
        configFile: prep.data.configFile,
        targetAlias: prep.data.targetAlias,
        forwardAgent: false,
      });
      const out = execFileSync(SSH_BIN, ['-o', 'BatchMode=yes', ...args, 'hostname && whoami'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 15_000,
      }).trim();
      expect(out).toContain(TARGET_NAME);
      expect(out).toContain('termi');
      results.push({ id: 'proxyjump-2hop', status: 'PASS', detail: out.replace(/\r?\n/g, ' / ') });
    } finally {
      await pfManager.releaseInteractiveSshRuntime(prep.data.runtimeId);
      if (prep.data.configFile) {
        expect(fs.existsSync(prep.data.configFile)).toBe(false);
      }
    }
  });

  it('5. Network drop triggers bounded reconnect & clean dispose leaves 0 leaked ssh.exe PIDs', async () => {
    const localPort = await getFreePort();
    const rule = pfManager.upsertRule({
      name: 'real-drop',
      hostId: bastionHostId,
      mode: 'local',
      bindAddress: '127.0.0.1',
      localPort,
      remoteHost: TARGET_NAME,
      remotePort: 8080,
      autoReconnect: true,
      maxReconnectAttempts: 2,
    });
    expect(rule.ok).toBe(true);
    if (!rule.ok) return;

    const started = await pfManager.startTunnel(rule.data.id);
    expect(started.state.status).toBe('active');
    const initialPid = started.state.pid!;

    // Stop bastion container to simulate hard network drop
    execFileSync('docker', ['stop', '-t', '1', BASTION_NAME], { stdio: 'pipe' });

    // Wait for bounded reconnect (max 2 attempts) to terminate cleanly in error state
    const deadline = Date.now() + 20_000;
    let finalState = pfManager.getState().runtimes[rule.data.id];
    while (Date.now() < deadline && finalState?.status !== 'error') {
      await new Promise((r) => setTimeout(r, 250));
      finalState = pfManager.getState().runtimes[rule.data.id];
    }

    expect(finalState.status).toBe('error');
    expect(finalState.reconnectAttempts).toBeLessThanOrEqual(2);
    await pfManager.disposeAll();
    expect(isPidAlive(initialPid)).toBe(false);
    expect(pfManager.getTrackedPids().length).toBe(0);
    results.push({
      id: 'bounded-reconnect-and-cleanup',
      status: 'PASS',
      detail: `status=${finalState.status} attempts=${finalState.reconnectAttempts}/${finalState.maxReconnectAttempts} kind=${finalState.errorKind}`,
    });
  });
});
