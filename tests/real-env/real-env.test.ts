import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExecutionPolicyEngine, SafeProcessRunner, SftpService } from '../../packages/ecosystem/src/index.js';
import { WindowsPlatformAdapter } from '../../packages/platform/src/index.js';
import { buildSshConnectArgs, ResilientSessionStateMachine } from '../../packages/shared/src/index.js';

const require = createRequire(import.meta.url);
const desktopReq = createRequire(path.resolve('apps/desktop/package.json'));
const electronExe = desktopReq('electron') as string;
const nodePtyEntry = desktopReq.resolve('node-pty') as string;

const CONTAINER_NAME = 'termi-p8-sshd';
const IMAGE_NAME = 'termi-p8-sshd-img:local';
const PREAUTH_BANNER = 'TERMI_P8_PREAUTH_BANNER_2026';
const KEY_PASSPHRASE = 'TermiP8-RealPass!2026';
const PAYLOAD_BYTES = 52 * 1024 * 1024; // 52 MB (> 50 MB requirement)
const REPORT_PATH = path.resolve('reports', 'p8-real-env-result.json');

interface ScenarioResult {
  id: string;
  status: 'PASS' | 'FAIL';
  detail: string;
  metrics?: Record<string, unknown>;
}

const results: ScenarioResult[] = [];
let tempDir = '';
let sshPort = 0;
let passKeyPath = '';
let sftpKeyPath = '';
let knownHostsPath = '';
let userKnownHostsBeforeHash: string | null = null;

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function getFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Failed to get free loopback port'));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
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

function countChildOpenSshProcesses(): number {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `@(Get-Process -Name ssh,sftp,scp -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -gt (Get-Date).AddMinutes(-5) }).Count`,
      ],
      { encoding: 'utf8', windowsHide: true }
    ).trim();
    return Number.parseInt(out, 10) || 0;
  } catch {
    return 0;
  }
}

/**
 * Spawns a real executable inside Electron 45.8.2 + node-pty ConPTY 1.25.261221001.
 * Avoids ABI mismatch between Vitest Node 24 and Electron 45.8.2 native addon.
 */
function runInElectronConpty(spec: {
  file: string;
  args: string[];
  cwd?: string;
  timeoutMs?: number;
  interactions: Array<{ match: string; send: string; once?: boolean }>;
  onSpawned?: (pid: number) => Promise<void> | void;
}): Promise<{ pid: number; exitCode: number | null; output: string; timedOut: boolean; elapsedMs: number }> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const helperCode = `
      const pty = require(process.env.TERMI_NODE_PTY_PATH);
      const spec = JSON.parse(process.env.TERMI_PTY_SPEC);
      const p = pty.spawn(spec.file, spec.args, {
        name: 'xterm-256color',
        cols: 120,
        rows: 32,
        cwd: spec.cwd || process.cwd(),
        useConpty: true,
        useConptyDll: true,
      });
      console.log('__TERMI_PID__:' + p.pid);
      let out = '';
      const fired = new Set();
      p.onData((chunk) => {
        out += chunk;
        process.stdout.write(chunk);
        for (let i = 0; i < spec.interactions.length; i++) {
          const item = spec.interactions[i];
          if (item.once !== false && fired.has(i)) continue;
          if (out.includes(item.match)) {
            fired.add(i);
            setTimeout(() => { try { p.write(item.send); } catch {} }, 120);
          }
        }
      });
      let finished = false;
      const done = (code, timedOut) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (timedOut) { try { p.kill(); } catch {} }
        process.stdout.write('\\n__TERMI_EXIT__:' + JSON.stringify({ exitCode: code, timedOut }) + '\\n');
        process.exit(0);
      };
      p.onExit(({ exitCode }) => done(exitCode, false));
      const timer = setTimeout(() => done(null, true), spec.timeoutMs || 25000);
    `;

    const { spawn } = require('node:child_process') as typeof import('node:child_process');
    const child = spawn(electronExe, ['-e', helperCode], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        TERMI_NODE_PTY_PATH: nodePtyEntry,
        TERMI_PTY_SPEC: JSON.stringify({
          file: spec.file,
          args: spec.args,
          cwd: spec.cwd ?? tempDir,
          timeoutMs: spec.timeoutMs ?? 25_000,
          interactions: spec.interactions,
        }),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let rawOut = '';
    let spawnedPid = 0;
    let triggered = false;
    child.stdout.on('data', (buf: Buffer) => {
      rawOut += buf.toString('utf8');
      if (!triggered) {
        const m = /__TERMI_PID__:(\d+)/.exec(rawOut);
        if (m) {
          triggered = true;
          spawnedPid = Number.parseInt(m[1], 10);
          if (spec.onSpawned) {
            void spec.onSpawned(spawnedPid);
          }
        }
      }
    });
    child.stderr.on('data', (buf: Buffer) => {
      rawOut += buf.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', () => {
      const exitMatch = /__TERMI_EXIT__:(\{.*\})/.exec(rawOut);
      let exitCode: number | null = null;
      let timedOut = false;
      if (exitMatch) {
        try {
          const parsed = JSON.parse(exitMatch[1]) as { exitCode: number | null; timedOut: boolean };
          exitCode = parsed.exitCode;
          timedOut = parsed.timedOut;
        } catch {}
      }
      resolve({
        pid: spawnedPid,
        exitCode,
        output: rawOut,
        timedOut,
        elapsedMs: Date.now() - started,
      });
    });
  });
}

function lockWindowsPrivateKeyAcl(keyPath: string): void {
  const user = os.userInfo().username;
  execFileSync('icacls.exe', [keyPath, '/inheritance:r', '/grant:r', `${user}:R`], {
    windowsHide: true,
  });
}

describe('P8 Real-Environment Verification (OpenSSH/SFTP Docker + WSL2 Ubuntu-24.04)', () => {
  beforeAll(async () => {
    const userKh = path.join(os.homedir(), '.ssh', 'known_hosts');
    if (fs.existsSync(userKh)) {
      userKnownHostsBeforeHash = sha256File(userKh);
    }

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p8-ssh-'));
    sshPort = await getFreeLoopbackPort();

    // Ensure no stale container with our exact dedicated name exists
    try {
      execFileSync('docker', ['rm', '-f', CONTAINER_NAME], { stdio: 'ignore' });
    } catch {}

    // Build real OpenSSH server image on Alpine (no mock)
    const dockerfile = [
      'FROM alpine:latest',
      'RUN apk add --no-cache openssh-server openssh-sftp-server shadow && \\',
      '    ssh-keygen -A && \\',
      '    adduser -D -s /bin/sh termi && \\',
      "    sed -i 's/^termi:!/termi:*/' /etc/shadow && \\",
      '    mkdir -p /home/termi/.ssh /home/termi/upload && \\',
      '    chown -R termi:termi /home/termi && \\',
      '    chmod 700 /home/termi/.ssh',
      `RUN printf '${PREAUTH_BANNER}\\n' > /etc/ssh/termi_banner`,
      'RUN printf "Port 22\\nPermitRootLogin no\\nPasswordAuthentication no\\nPubkeyAuthentication yes\\nKbdInteractiveAuthentication no\\nBanner /etc/ssh/termi_banner\\nSubsystem sftp /usr/lib/ssh/sftp-server\\nAllowUsers termi\\n" > /etc/ssh/sshd_config',
      'EXPOSE 22',
      'CMD ["/usr/sbin/sshd", "-D", "-e"]',
      '',
    ].join('\n');
    const buildDir = path.join(tempDir, 'docker-sshd');
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(path.join(buildDir, 'Dockerfile'), dockerfile, 'utf8');

    execFileSync('docker', ['build', '-t', IMAGE_NAME, buildDir], {
      stdio: 'pipe',
      timeout: 120_000,
    });

    execFileSync(
      'docker',
      ['run', '-d', '--name', CONTAINER_NAME, '-p', `127.0.0.1:${sshPort}:22`, IMAGE_NAME],
      { stdio: 'pipe' }
    );

    // Generate ephemeral Ed25519 keys strictly in %TEMP%
    passKeyPath = path.join(tempDir, 'id_ed25519_pass');
    sftpKeyPath = path.join(tempDir, 'id_ed25519_sftp');
    knownHostsPath = path.join(tempDir, 'known_hosts');

    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', KEY_PASSPHRASE, '-C', 'termi-p8-pass', '-f', passKeyPath], {
      windowsHide: true,
    });
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'termi-p8-sftp', '-f', sftpKeyPath], {
      windowsHide: true,
    });
    lockWindowsPrivateKeyAcl(passKeyPath);
    lockWindowsPrivateKeyAcl(sftpKeyPath);

    const authKeys = `${fs.readFileSync(`${passKeyPath}.pub`, 'utf8').trim()}\n${fs.readFileSync(`${sftpKeyPath}.pub`, 'utf8').trim()}\n`;
    const authKeysPath = path.join(tempDir, 'authorized_keys');
    fs.writeFileSync(authKeysPath, authKeys, 'utf8');
    execFileSync('docker', ['cp', authKeysPath, `${CONTAINER_NAME}:/home/termi/.ssh/authorized_keys`], {
      stdio: 'pipe',
    });
    execFileSync(
      'docker',
      ['exec', CONTAINER_NAME, 'sh', '-c', 'chown termi:termi /home/termi/.ssh/authorized_keys && chmod 600 /home/termi/.ssh/authorized_keys'],
      { stdio: 'pipe' }
    );

    // Extract real container Ed25519 host public key into isolated known_hosts
    const hostPub = execFileSync(
      'docker',
      ['exec', CONTAINER_NAME, 'cat', '/etc/ssh/ssh_host_ed25519_key.pub'],
      { encoding: 'utf8' }
    ).trim();
    const parts = hostPub.split(/\s+/);
    fs.writeFileSync(knownHostsPath, `[127.0.0.1]:${sshPort} ${parts[0]} ${parts[1]}\n`, 'utf8');

    // Wait briefly until sshd accepts TCP
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const ok = await new Promise<boolean>((resolve) => {
        const sock = net.createConnection({ host: '127.0.0.1', port: sshPort });
        sock.once('data', () => {
          sock.destroy();
          resolve(true);
        });
        sock.once('error', () => {
          sock.destroy();
          resolve(false);
        });
      });
      if (ok) break;
      await new Promise((r) => setTimeout(r, 200));
    }
  });

  afterAll(() => {
    try {
      execFileSync('docker', ['rm', '-f', CONTAINER_NAME], { stdio: 'ignore' });
    } catch {}
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    const userKh = path.join(os.homedir(), '.ssh', 'known_hosts');
    const afterHash = fs.existsSync(userKh) ? sha256File(userKh) : null;
    const leftoverContainer = execFileSync(
      'docker',
      ['ps', '-a', '--filter', `name=^/${CONTAINER_NAME}$`, '--format', '{{.Names}}'],
      { encoding: 'utf8' }
    ).trim();

    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(
      REPORT_PATH,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          sshPort,
          containerCleaned: leftoverContainer === '',
          userKnownHostsUntouched: userKnownHostsBeforeHash === afterHash,
          scenarios: results,
        },
        null,
        2
      ),
      'utf8'
    );
    expect(leftoverContainer).toBe('');
    expect(afterHash).toBe(userKnownHostsBeforeHash);
  });

  it('A1: displays pre-auth banner, rejects wrong passphrase, and succeeds with valid passphrase via real ConPTY', async () => {
    const sshArgs = buildSshConnectArgs({
      host: '127.0.0.1',
      port: String(sshPort),
      user: 'termi',
      identityFile: passKeyPath,
      knownHostsFile: knownHostsPath,
    });

    // Wrong passphrase rejection (3 retries rejected by OpenSSH -> exit 255 / Permission denied)
    const wrong = await runInElectronConpty({
      file: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
      args: ['-o', 'NumberOfPasswordPrompts=1', ...sshArgs, 'echo SHOULD_NOT_RUN'],
      timeoutMs: 15_000,
      interactions: [{ match: 'Enter passphrase for key', send: 'WRONG_PASS_123\r', once: false }],
    });
    expect(wrong.timedOut).toBe(false);
    expect(wrong.output).toContain(PREAUTH_BANNER);
    expect(wrong.output).not.toContain('SHOULD_NOT_RUN');
    expect(wrong.exitCode).not.toBe(0);
    await new Promise((r) => setTimeout(r, 300));
    expect(isPidAlive(wrong.pid)).toBe(false);

    // Correct passphrase succeeds
    const right = await runInElectronConpty({
      file: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
      args: [...sshArgs, 'printf "TERMI_SSH_REAL_OK:%s\\n" "$(uname -s)" && exit 0'],
      timeoutMs: 20_000,
      interactions: [{ match: 'Enter passphrase for key', send: `${KEY_PASSPHRASE}\r`, once: true }],
    });
    expect(right.timedOut).toBe(false);
    expect(right.output).toContain(PREAUTH_BANNER);
    expect(right.output).toContain('TERMI_SSH_REAL_OK:Linux');
    expect(right.exitCode).toBe(0);
    await new Promise((r) => setTimeout(r, 300));
    expect(isPidAlive(right.pid)).toBe(false);

    results.push({
      id: 'A1-ssh-banner-and-passphrase',
      status: 'PASS',
      detail: `Banner=${PREAUTH_BANNER}; wrongPassExit=${wrong.exitCode}; rightPassExit=${right.exitCode}; leakedPid=false`,
    });
  });

  it('A2: transfers >50 MB real file via SftpService with matching SHA-256 and zero leaked handles/PIDs', async () => {
    const srcFile = path.join(tempDir, 'payload-52mb.bin');
    const dlDir = path.join(tempDir, 'download');
    fs.mkdirSync(dlDir, { recursive: true });

    const fd = fs.openSync(srcFile, 'w');
    try {
      const chunk = crypto.randomBytes(1024 * 1024);
      for (let i = 0; i < 52; i++) {
        // Flip 1 byte per MB so chunks differ without wasting RNG time
        chunk[0] = i & 0xff;
        fs.writeSync(fd, chunk);
      }
    } finally {
      fs.closeSync(fd);
    }
    const srcSize = fs.statSync(srcFile).size;
    expect(srcSize).toBe(PAYLOAD_BYTES);
    const srcSha = sha256File(srcFile);

    const policy = new ExecutionPolicyEngine();
    const runner = new SafeProcessRunner(policy);
    const sftp = new SftpService(policy, runner);
    const target = {
      host: '127.0.0.1',
      port: String(sshPort),
      user: 'termi',
      identityFile: sftpKeyPath,
      knownHostsFile: knownHostsPath,
    };

    const up = await sftp.uploadFile({
      target,
      localPath: srcFile,
      remoteDir: '/home/termi/upload',
      baseRoot: '/home/termi',
    });
    expect(up.ok).toBe(true);
    expect(up.bytesTransferred).toBe(PAYLOAD_BYTES);

    const ls = await sftp.listRemoteDir({
      target,
      remotePath: '/home/termi/upload',
      baseRoot: '/home/termi',
    });
    expect(ls.ok).toBe(true);
    const entry = ls.entries.find((e) => e.name === 'payload-52mb.bin');
    expect(entry?.size).toBe(PAYLOAD_BYTES);

    const remoteShaLine = execFileSync(
      'docker',
      ['exec', CONTAINER_NAME, 'sha256sum', '/home/termi/upload/payload-52mb.bin'],
      { encoding: 'utf8' }
    ).trim();
    const remoteSha = remoteShaLine.split(/\s+/)[0];
    expect(remoteSha).toBe(srcSha);

    const dl = await sftp.downloadFile({
      target,
      remotePath: '/home/termi/upload/payload-52mb.bin',
      localDir: dlDir,
      baseRoot: '/home/termi',
    });
    expect(dl.ok).toBe(true);
    expect(dl.bytesTransferred).toBe(PAYLOAD_BYTES);
    const dlSha = sha256File(dl.localPath!);
    expect(dlSha).toBe(srcSha);

    const diag = sftp.getDiagnostics();
    expect(diag.activeHandles).toBe(0);
    expect(diag.activeProcesses).toBe(0);
    expect(diag.totalOperations).toBeGreaterThanOrEqual(3);

    results.push({
      id: 'A2-sftp-52mb-integrity-and-handles',
      status: 'PASS',
      detail: `size=${srcSize}; sha256=${srcSha}; activeHandles=${diag.activeHandles}; activeProcesses=${diag.activeProcesses}`,
      metrics: { bytes: srcSize, sha256: srcSha, ...diag },
    });
  });

  it('B1: verifies real WSL2 Ubuntu-24.04 discovery, bidirectional I/O, and zero leaked PIDs', async () => {
    const adapter = new WindowsPlatformAdapter();
    const profiles = await adapter.discoverShells();
    const wslProfile = profiles.find((p) => p.wslDistro === 'Ubuntu-24.04');
    expect(wslProfile).toBeDefined();

    const run = await runInElectronConpty({
      file: wslProfile!.executable,
      args: wslProfile!.args,
      timeoutMs: 25_000,
      interactions: [
        {
          match: '$',
          send: 'printf "TERMI_WSL2_IO_OK:%s:%s\\n" "$(uname -s)" "$((21+21))" && exit 0\r',
          once: true,
        },
      ],
    });
    expect(run.timedOut).toBe(false);
    expect(run.output).toContain('TERMI_WSL2_IO_OK:Linux:42');
    expect(run.exitCode).toBe(0);
    await new Promise((r) => setTimeout(r, 300));
    expect(isPidAlive(run.pid)).toBe(false);

    results.push({
      id: 'B1-wsl2-ubuntu-2404-io',
      status: 'PASS',
      detail: `profile=${wslProfile!.id}; exit=${run.exitCode}; elapsedMs=${run.elapsedMs}; leakedPid=false`,
    });
  });

  it('A3: handles abrupt mid-session SSH and SFTP disconnects without hanging or leaking processes', async () => {
    // 1. Abrupt SSH drop (kill server-side sshd session PID while sleep runs)
    const sshArgs = buildSshConnectArgs({
      host: '127.0.0.1',
      port: String(sshPort),
      user: 'termi',
      identityFile: sftpKeyPath,
      knownHostsFile: knownHostsPath,
    });
    const sshDrop = await runInElectronConpty({
      file: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
      args: [...sshArgs, 'echo SSH_READY_FOR_DROP && sleep 30'],
      timeoutMs: 20_000,
      interactions: [],
      onSpawned: async () => {
        await new Promise((r) => setTimeout(r, 1800));
        try {
          execFileSync(
            'docker',
            [
              'exec',
              CONTAINER_NAME,
              'sh',
              '-c',
              "ps -o pid,args | awk '/sshd(-session)?: termi/ && !/awk/ {print $1}' | xargs -r kill -9",
            ],
            { stdio: 'ignore' }
          );
        } catch {}
      },
    });
    expect(sshDrop.timedOut).toBe(false);
    expect(sshDrop.exitCode).not.toBe(0);
    await new Promise((r) => setTimeout(r, 300));
    expect(isPidAlive(sshDrop.pid)).toBe(false);

    const sm = new ResilientSessionStateMachine();
    const transition = sm.onDisconnect(sshDrop.exitCode, 'Connection reset');
    expect(transition.state).toBe('reconnecting');
    expect(transition.shouldRetry).toBe(true);

    // 2. Abrupt SFTP drop (stop container immediately during/before 52 MB download)
    const policy = new ExecutionPolicyEngine();
    const runner = new SafeProcessRunner(policy);
    const sftp = new SftpService(policy, runner);
    const dropDir = path.join(tempDir, 'drop-dl');
    fs.mkdirSync(dropDir, { recursive: true });
    const procsBefore = countChildOpenSshProcesses();

    const dlPromise = sftp.downloadFile({
      target: {
        host: '127.0.0.1',
        port: String(sshPort),
        user: 'termi',
        identityFile: sftpKeyPath,
        knownHostsFile: knownHostsPath,
      },
      remotePath: '/home/termi/upload/payload-52mb.bin',
      localDir: dropDir,
      baseRoot: '/home/termi',
    });
    setTimeout(() => {
      try {
        execFileSync('docker', ['stop', '-t', '0', CONTAINER_NAME], { stdio: 'ignore' });
      } catch {}
    }, 100);
    const dlRes = await dlPromise;
    expect(dlRes.ok).toBe(false);
    expect(dlRes.error?.length ?? 0).toBeGreaterThan(0);

    const diag = sftp.getDiagnostics();
    expect(diag.activeHandles).toBe(0);
    expect(diag.activeProcesses).toBe(0);
    await new Promise((r) => setTimeout(r, 300));
    const procsAfter = countChildOpenSshProcesses();
    expect(procsAfter).toBeLessThanOrEqual(procsBefore);

    results.push({
      id: 'A3-abrupt-ssh-sftp-disconnect',
      status: 'PASS',
      detail: `sshDropExit=${sshDrop.exitCode}; smState=${transition.state}; sftpDropOk=${dlRes.ok}; activeHandles=${diag.activeHandles}; activeProcesses=${diag.activeProcesses}; leakedPid=false`,
    });
  });
});
