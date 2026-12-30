import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConnectionVaultService,
  DualSftpManagerService,
  ExecutionPolicyEngine,
  PortForwardManagerService,
  SafeProcessRunner,
  SftpService,
  type SecretProtectorAdapter,
} from '../../packages/ecosystem/src/index.js';

const IMAGE_NAME = 'termi-p13-sshd-img:local';
const CONTAINER_A = 'termi-p13-a';
const CONTAINER_B = 'termi-p13-b';
const SUDO_PASS = 'TermiSudoPass!2026';
const REPORT_PATH = path.resolve('reports', 'p13-real-env-result.json');
const SSH_BIN = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe';

const results: Array<{ id: string; status: 'PASS' | 'FAIL'; detail: string }> = [];
let tempDir = '';
let storageDir = '';
let localDir = '';
let portA = 0;
let portB = 0;
let keyPath = '';
let knownHostsPath = '';
let userKnownHostsBeforeHash: string | null = null;
let hostAId = '';
let hostBId = '';

let sftpService: SftpService;
let dualSftp: DualSftpManagerService;
let vault: ConnectionVaultService;
let pfManager: PortForwardManagerService;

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

function lockWindowsKeyAcl(fp: string): void {
  const user = os.userInfo().username;
  execFileSync('icacls.exe', [fp, '/inheritance:r', '/grant:r', `${user}:R`], {
    windowsHide: true,
    stdio: 'ignore',
  });
}

function readAllFilesInDir(dir: string): string {
  if (!fs.existsSync(dir)) return '';
  let out = '';
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out += readAllFilesInDir(full);
    else {
      try {
        out += fs.readFileSync(full, 'utf8') + '\n';
      } catch {}
    }
  }
  return out;
}

function countAllFilesInDir(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) n += countAllFilesInDir(full);
    else n += 1;
  }
  return n;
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

describe('P13 Real-Environment Verification (Dual-Pane SFTP, Resume, Unicode/Symlink, Remote↔Remote, Conflict, Safe Sudo & 5-Cycle Leak Check)', () => {
  beforeAll(async () => {
    const userKh = path.join(os.homedir(), '.ssh', 'known_hosts');
    if (fs.existsSync(userKh)) {
      userKnownHostsBeforeHash = sha256File(userKh);
    }

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p13-real-'));
    storageDir = path.join(tempDir, 'storage');
    localDir = path.join(tempDir, 'local');
    fs.mkdirSync(storageDir, { recursive: true });
    fs.mkdirSync(localDir, { recursive: true });

    portA = await getFreePort();
    portB = await getFreePort();

    for (const c of [CONTAINER_A, CONTAINER_B]) {
      try {
        execFileSync('docker', ['rm', '-f', c], { stdio: 'ignore' });
      } catch {}
    }

    // Derive image from cached termi-p12-sshd-img:local with sudo + root-owned 0644 file
    const buildDir = path.join(tempDir, 'img');
    fs.mkdirSync(buildDir, { recursive: true });
    const dockerfile = [
      'FROM termi-p12-sshd-img:local',
      'RUN apk add --no-cache sudo && \\',
      `    echo "termi:${SUDO_PASS}" | chpasswd && \\`,
      '    mkdir -p /etc/sudoers.d && \\',
      '    printf "termi ALL=(ALL) ALL\\n" > /etc/sudoers.d/termi && \\',
      '    chmod 440 /etc/sudoers.d/termi && \\',
      '    printf "ROOT_INITIAL_V1\\n" > /etc/termi-root-managed.conf && \\',
      '    chown root:root /etc/termi-root-managed.conf && \\',
      '    chmod 644 /etc/termi-root-managed.conf',
      'CMD ["/usr/sbin/sshd", "-D", "-e"]',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(buildDir, 'Dockerfile'), dockerfile, 'utf8');
    execFileSync('docker', ['build', '-t', IMAGE_NAME, buildDir], { stdio: 'pipe', timeout: 120_000 });

    execFileSync('docker', ['run', '-d', '--name', CONTAINER_A, '-p', `127.0.0.1:${portA}:22`, IMAGE_NAME], { stdio: 'pipe' });
    execFileSync('docker', ['run', '-d', '--name', CONTAINER_B, '-p', `127.0.0.1:${portB}:22`, IMAGE_NAME], { stdio: 'pipe' });

    keyPath = path.join(tempDir, 'id_ed25519_p13');
    knownHostsPath = path.join(tempDir, 'known_hosts');
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'p13-sftp', '-f', keyPath], { windowsHide: true });
    lockWindowsKeyAcl(keyPath);

    for (const [c, p] of [
      [CONTAINER_A, portA],
      [CONTAINER_B, portB],
    ] as const) {
      execFileSync('docker', ['cp', `${keyPath}.pub`, `${c}:/home/termi/.ssh/authorized_keys`], { stdio: 'pipe' });
      execFileSync(
        'docker',
        ['exec', c, 'sh', '-c', 'chown termi:termi /home/termi/.ssh/authorized_keys && chmod 600 /home/termi/.ssh/authorized_keys'],
        { stdio: 'pipe' }
      );
      await waitForPort(p);
    }

    const hostPubA = execFileSync('docker', ['exec', CONTAINER_A, 'cat', '/etc/ssh/ssh_host_ed25519_key.pub'], { encoding: 'utf8' }).trim().split(/\s+/);
    const hostPubB = execFileSync('docker', ['exec', CONTAINER_B, 'cat', '/etc/ssh/ssh_host_ed25519_key.pub'], { encoding: 'utf8' }).trim().split(/\s+/);
    fs.writeFileSync(
      knownHostsPath,
      `[127.0.0.1]:${portA} ${hostPubA[0]} ${hostPubA[1]}\n[127.0.0.1]:${portB} ${hostPubB[0]} ${hostPubB[1]}\n`,
      'utf8'
    );

    const policy = new ExecutionPolicyEngine(path.join(storageDir, 'audit-log.json'));
    const runner = new SafeProcessRunner(policy);
    sftpService = new SftpService(policy, runner);
    vault = new ConnectionVaultService(storageDir, makeDummyProtector(), { autoMigrate: false });
    pfManager = new PortForwardManagerService(storageDir, vault, { sshBin: SSH_BIN, knownHostsOverride: knownHostsPath });
    dualSftp = new DualSftpManagerService(storageDir, vault, pfManager, sftpService, policy, {
      sshBin: SSH_BIN,
      knownHostsOverride: knownHostsPath,
    });

    const aRes = vault.upsertHost({
      name: 'p13-a',
      hostName: '127.0.0.1',
      port: portA,
      user: 'termi',
      privateKeyPath: keyPath,
      knownHostsFile: knownHostsPath,
    });
    const bRes = vault.upsertHost({
      name: 'p13-b',
      hostName: '127.0.0.1',
      port: portB,
      user: 'termi',
      privateKeyPath: keyPath,
      knownHostsFile: knownHostsPath,
    });
    if (!aRes.ok || !bRes.ok) throw new Error('Failed to seed vault hosts');
    hostAId = aRes.data.id;
    hostBId = bRes.data.id;
  });

  afterAll(async () => {
    try {
      await dualSftp?.disposeAll();
      await pfManager?.disposeAll();
    } catch {}

    for (const c of [CONTAINER_A, CONTAINER_B]) {
      try {
        execFileSync('docker', ['rm', '-f', c], { stdio: 'ignore' });
      } catch {}
    }

    const userKh = path.join(os.homedir(), '.ssh', 'known_hosts');
    const afterHash = fs.existsSync(userKh) ? sha256File(userKh) : null;
    expect(afterHash).toBe(userKnownHostsBeforeHash);

    try {
      fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
      fs.writeFileSync(REPORT_PATH, JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2), 'utf8');
    } catch {}

    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('1. Large file (12 MB) resumable download from partial offset matches SHA-256 100%', async () => {
    const srcLocal = path.join(localDir, 'source-12mb.bin');
    const data = crypto.randomBytes(12 * 1024 * 1024);
    fs.writeFileSync(srcLocal, data);
    const expectedHash = crypto.createHash('sha256').update(data).digest('hex');

    execFileSync('docker', ['cp', srcLocal, `${CONTAINER_A}:/home/termi/big-12mb.bin`], { stdio: 'pipe' });
    execFileSync('docker', ['exec', CONTAINER_A, 'chown', 'termi:termi', '/home/termi/big-12mb.bin'], { stdio: 'pipe' });

    // Pre-seed exact first 4 MB into .termi-part to deterministically simulate mid-transfer drop
    const destLocal = path.join(localDir, 'big-12mb.bin');
    fs.writeFileSync(`${destLocal}.termi-part`, data.subarray(0, 4 * 1024 * 1024));

    const dl = dualSftp.enqueueTransfer({
      kind: 'download',
      sourceRef: { hostId: hostAId },
      sourcePath: '/home/termi/big-12mb.bin',
      destDir: localDir,
      fileName: 'big-12mb.bin',
    });
    expect(dl.ok).toBe(true);
    if (!dl.ok) return;
    const done = await dl.completion;
    expect(done.status).toBe('completed');
    expect(done.resumeOffsetBytes).toBe(4 * 1024 * 1024);
    expect(done.verifiedSha256).toBe(true);
    expect(sha256File(destLocal)).toBe(expectedHash);
    expect(fs.existsSync(`${destLocal}.termi-part`)).toBe(false);
    results.push({ id: 'large-file-resume-12mb', status: 'PASS', detail: `offset=4MB sha256=${expectedHash.slice(0, 12)}...` });
  });

  it('2. Unicode Vietnamese filename, symlink, and deep directory listing & download', async () => {
    const deepDir = '/home/termi/deep/tầng-1/thư mục 2';
    const remoteFile = `${deepDir}/báo cáo tiếng việt.txt`;
    const payload = 'Xin chào từ Termi SFTP hai khung 2026!';
    const localSeed = path.join(localDir, 'vn-seed.txt');
    fs.writeFileSync(localSeed, payload, 'utf8');

    execFileSync(
      'docker',
      ['exec', CONTAINER_A, 'sh', '-c', `mkdir -p '${deepDir}' && chown -R termi:termi /home/termi/deep`],
      { stdio: 'pipe' }
    );
    execFileSync('docker', ['cp', localSeed, `${CONTAINER_A}:${remoteFile}`], { stdio: 'pipe' });
    execFileSync(
      'docker',
      ['exec', CONTAINER_A, 'sh', '-c', `chown termi:termi '${remoteFile}' && ln -sf '${remoteFile}' '/home/termi/link-báo-cáo.txt'`],
      { stdio: 'pipe' }
    );

    const listedHome = await dualSftp.listRemoteDir({ hostId: hostAId }, '/home/termi');
    expect(listedHome.ok).toBe(true);
    const linkEntry = listedHome.entries.find((e) => e.name === 'link-báo-cáo.txt');
    expect(linkEntry?.isSymlink).toBe(true);
    expect(linkEntry?.symlinkTarget).toContain('báo cáo tiếng việt.txt');

    const listedDeep = await dualSftp.listRemoteDir({ hostId: hostAId }, deepDir);
    expect(listedDeep.ok).toBe(true);
    expect(listedDeep.entries.some((e) => e.name === 'báo cáo tiếng việt.txt')).toBe(true);

    const dl = dualSftp.enqueueTransfer({
      kind: 'download',
      sourceRef: { hostId: hostAId },
      sourcePath: remoteFile,
      destDir: localDir,
      fileName: 'báo cáo tiếng việt.txt',
    });
    expect(dl.ok).toBe(true);
    if (!dl.ok) return;
    const done = await dl.completion;
    expect(done.status).toBe('completed');
    expect(fs.readFileSync(path.join(localDir, 'báo cáo tiếng việt.txt'), 'utf8')).toBe(payload);
    results.push({ id: 'unicode-symlink-deep-dir', status: 'PASS', detail: `symlink=${linkEntry?.name}` });
  });

  it('3. Remote ↔ Remote real 4 MB transfer between 2 containers with staging cleanup', async () => {
    const r2rFile = path.join(localDir, 'r2r-4mb.bin');
    const buf = crypto.randomBytes(4 * 1024 * 1024);
    fs.writeFileSync(r2rFile, buf);
    const expectedHash = crypto.createHash('sha256').update(buf).digest('hex');

    execFileSync('docker', ['cp', r2rFile, `${CONTAINER_A}:/home/termi/r2r-4mb.bin`], { stdio: 'pipe' });
    execFileSync('docker', ['exec', CONTAINER_A, 'chown', 'termi:termi', '/home/termi/r2r-4mb.bin'], { stdio: 'pipe' });

    const xfer = dualSftp.enqueueTransfer({
      kind: 'remote-to-remote',
      sourceRef: { hostId: hostAId },
      destRef: { hostId: hostBId },
      sourcePath: '/home/termi/r2r-4mb.bin',
      destDir: '/home/termi',
      fileName: 'r2r-4mb.bin',
    });
    expect(xfer.ok).toBe(true);
    if (!xfer.ok) return;
    const done = await xfer.completion;
    expect(done.status).toBe('completed');
    expect(done.verifiedSha256).toBe(true);

    const hashB = execFileSync('docker', ['exec', CONTAINER_B, 'sha256sum', '/home/termi/r2r-4mb.bin'], { encoding: 'utf8' }).trim().split(/\s+/)[0];
    expect(hashB).toBe(expectedHash);
    expect(countAllFilesInDir(dualSftp.getStagingRoot())).toBe(0);
    results.push({ id: 'remote-to-remote-4mb', status: 'PASS', detail: `sha256=${hashB.slice(0, 12)}... staging=0` });
  });

  it('4. Remote edit watches save, detects conflict without silent overwrite, saves as new, and wipes temp', async () => {
    execFileSync('docker', ['exec', CONTAINER_A, 'sh', '-c', 'printf "LINE_ONE\\n" > /home/termi/editable.txt && chown termi:termi /home/termi/editable.txt'], { stdio: 'pipe' });

    const opened = await dualSftp.openRemoteEdit({
      ref: { hostId: hostAId },
      hostId: hostAId,
      remotePath: '/home/termi/editable.txt',
      editor: 'default',
      launchEditor: false,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const { editId, localTempPath } = opened.session;
    expect(fs.existsSync(localTempPath)).toBe(true);

    // Edit locally -> watcher flips to dirty-prompt
    fs.writeFileSync(localTempPath, 'LINE_ONE_EDITED_BY_TERMI\n', 'utf8');
    await new Promise((r) => setTimeout(r, 450));
    const afterWatch = dualSftp.getState().editSessions.find((s) => s.editId === editId);
    expect(afterWatch?.status).toBe('dirty-prompt');

    // Upload cleanly
    const up1 = await dualSftp.uploadRemoteEdit({ editId, resolution: 'check' });
    expect(up1.ok).toBe(true);
    expect(execFileSync('docker', ['exec', CONTAINER_A, 'cat', '/home/termi/editable.txt'], { encoding: 'utf8' }).trim()).toBe('LINE_ONE_EDITED_BY_TERMI');

    // Simulate concurrent remote edit by another user
    execFileSync('docker', ['exec', CONTAINER_A, 'sh', '-c', 'printf "REMOTE_CONFLICT_VERSION\\n" > /home/termi/editable.txt'], { stdio: 'pipe' });
    fs.writeFileSync(localTempPath, 'LOCAL_CONFLICT_VERSION\n', 'utf8');

    const conflictRes = await dualSftp.uploadRemoteEdit({ editId, resolution: 'check' });
    expect(conflictRes.ok).toBe(false);
    expect(conflictRes.conflict).toBe(true);
    // Remote original must NOT have been silently overwritten!
    expect(execFileSync('docker', ['exec', CONTAINER_A, 'cat', '/home/termi/editable.txt'], { encoding: 'utf8' }).trim()).toBe('REMOTE_CONFLICT_VERSION');

    // Resolve via Save As
    const saveAs = await dualSftp.uploadRemoteEdit({
      editId,
      resolution: 'save-as',
      saveAsPath: '/home/termi/editable.local.txt',
    });
    expect(saveAs.ok).toBe(true);
    expect(execFileSync('docker', ['exec', CONTAINER_A, 'cat', '/home/termi/editable.local.txt'], { encoding: 'utf8' }).trim()).toBe('LOCAL_CONFLICT_VERSION');

    // Close & verify 100% temp cleanup
    await dualSftp.closeRemoteEdit(editId);
    expect(fs.existsSync(localTempPath)).toBe(false);
    results.push({ id: 'remote-edit-conflict-cleanup', status: 'PASS', detail: 'dirty-prompt + conflict-blocked + save-as + temp-wiped' });
  });

  it('5. Safe sudo escalation updates root-owned file with 0 password leaks on disk/logs', async () => {
    const opened = await dualSftp.openRemoteEdit({
      ref: { hostId: hostAId },
      hostId: hostAId,
      remotePath: '/etc/termi-root-managed.conf',
      editor: 'default',
      launchEditor: false,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const { editId, localTempPath } = opened.session;

    fs.writeFileSync(localTempPath, 'ROOT_UPDATED_BY_TERMI_V2\n', 'utf8');

    // Standard unprivileged upload must fail with needsSudo: true
    const normalUp = await dualSftp.uploadRemoteEdit({ editId, resolution: 'overwrite' });
    expect(normalUp.ok).toBe(false);
    expect(normalUp.needsSudo).toBe(true);

    // Safe sudo upload succeeds using stdin pipe only
    const sudoUp = await dualSftp.uploadRemoteEdit({
      editId,
      resolution: 'overwrite',
      sudoPassword: SUDO_PASS,
    });
    expect(sudoUp.ok).toBe(true);

    const newRemote = execFileSync('docker', ['exec', CONTAINER_A, 'cat', '/etc/termi-root-managed.conf'], { encoding: 'utf8' }).trim();
    expect(newRemote).toBe('ROOT_UPDATED_BY_TERMI_V2');

    await dualSftp.closeRemoteEdit(editId);

    // Scan ALL files in storageDir (audit logs, vault, temp dirs) for 0 leaked sudo password!
    const diskDump = readAllFilesInDir(storageDir);
    expect(diskDump).not.toContain(SUDO_PASS);
    results.push({ id: 'safe-sudo-zero-leak', status: 'PASS', detail: 'root file updated, 0 sudo password on disk/logs' });
  });

  it('6. 5 consecutive open -> SFTP ops -> close cycles leave 0 leaked handles, PIDs, or temp files', async () => {
    for (let i = 0; i < 5; i += 1) {
      const l = await dualSftp.listRemoteDir({ hostId: hostAId }, '/home/termi');
      expect(l.ok).toBe(true);

      const src = path.join(localDir, `cycle-${i}.txt`);
      fs.writeFileSync(src, `CYCLE_${i}`, 'utf8');

      const up = dualSftp.enqueueTransfer({
        kind: 'upload',
        destRef: { hostId: hostAId },
        sourcePath: src,
        destDir: '/home/termi',
        fileName: `cycle-${i}.txt`,
      });
      expect(up.ok).toBe(true);
      if (up.ok) expect((await up.completion).status).toBe('completed');

      const ed = await dualSftp.openRemoteEdit({
        ref: { hostId: hostAId },
        hostId: hostAId,
        remotePath: `/home/termi/cycle-${i}.txt`,
        editor: 'default',
        launchEditor: false,
      });
      expect(ed.ok).toBe(true);
      if (ed.ok) await dualSftp.closeRemoteEdit(ed.session.editId);
    }

    await dualSftp.disposeAll();
    expect(sftpService.getDiagnostics().activeHandles).toBe(0);
    expect(sftpService.getDiagnostics().activeProcesses).toBe(0);
    expect(dualSftp.getTrackedProcessCount()).toBe(0);
    expect(countAllFilesInDir(dualSftp.getStagingRoot())).toBe(0);
    expect(countAllFilesInDir(dualSftp.getEditRoot())).toBe(0);
    results.push({ id: '5-cycle-leak-check', status: 'PASS', detail: 'activeHandles=0 activeProcesses=0 staging=0 editTemp=0' });
  });
});
