import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  InfraDiscoveryService,
  RawShellFileService,
  SessionPathScriptsService,
  toWslPath,
} from '../../packages/ecosystem/src/index.js';

const IMAGE_NAME = 'termi-p13-sshd-img:local';
const CONTAINER_NAME = 'termi-p17-infra-ctr';
const COMPOSE_PROJECT = 'termi-p17-demo';
const SUDO_PASS = 'TermiSudoPass!2026';
const REPORT_PATH = path.resolve('reports', 'p17-real-env-result.json');

const results: Array<{ id: string; status: 'PASS' | 'FAIL'; detail: string }> = [];
let tempDir = '';
let containerId = '';
let wslTestDir = '';

function sha256File(fp: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
}

describe('Prompt 17 Real-Env — Infrastructure Discovery, Raw-Shell Files & WSL2', () => {
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p17-real-'));
    wslTestDir = `/tmp/termi-p17-wsl-${Date.now()}`;

    try {
      execFileSync('docker', ['rm', '-f', CONTAINER_NAME], { stdio: 'ignore' });
    } catch {}

    // Reuse existing termi-p13-sshd-img:local with Compose label & keep alive for raw-shell exec
    containerId = execFileSync(
      'docker',
      [
        'run',
        '-d',
        '--name',
        CONTAINER_NAME,
        '--label',
        `com.docker.compose.project=${COMPOSE_PROJECT}`,
        IMAGE_NAME,
        '/bin/sh',
        '-c',
        'while true; do sleep 30; done',
      ],
      { encoding: 'utf8' }
    ).trim();
  });

  afterAll(() => {
    try {
      execFileSync('docker', ['rm', '-f', CONTAINER_NAME], { stdio: 'ignore' });
    } catch {}
    try {
      execFileSync('wsl.exe', ['-d', 'Ubuntu-24.04', '--', 'rm', '-rf', '--', wslTestDir], {
        stdio: 'ignore',
      });
    } catch {}
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(
      REPORT_PATH,
      JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2),
      'utf8'
    );
  });

  it('Docker: discovers Compose-labeled container, runs shell exec, raw-shell Unicode SHA-256 & safe sudo', async () => {
    const discovery = new InfraDiscoveryService({ timeoutMs: 6000 });
    const snap = await discovery.discover();
    const dockerProv = snap.providers.find((p) => p.provider === 'docker');
    expect(dockerProv?.status).toBe('ready');
    const found = dockerProv?.nodes.find((n) => n.name === CONTAINER_NAME);
    expect(found).toBeDefined();
    expect(found?.groupName).toBe(`Compose: ${COMPOSE_PROJECT}`);
    results.push({ id: 'docker-compose-discovery', status: 'PASS', detail: found?.groupName ?? '' });

    // Real shell execution inside container
    const execOut = execFileSync('docker', ['exec', CONTAINER_NAME, '/bin/sh', '-c', 'echo TERMI_P17_EXEC_OK'], {
      encoding: 'utf8',
    }).trim();
    expect(execOut).toBe('TERMI_P17_EXEC_OK');
    results.push({ id: 'docker-shell-exec', status: 'PASS', detail: execOut });

    // Raw-shell file browser (Unicode Vietnamese filename, SHA-256 match, NO SFTP!)
    const rawFiles = new RawShellFileService();
    const target = { kind: 'docker' as const, containerId: found!.containerId! };
    const workDir = '/tmp/termi-p17-raw';
    expect((await rawFiles.mkdir(target, '/tmp', 'termi-p17-raw')).ok).toBe(true);

    const localSrc = path.join(tempDir, 'src-unicode.txt');
    const localDst = path.join(tempDir, 'dst-unicode.txt');
    fs.writeFileSync(localSrc, `Nội dung tiếng Việt kiểm chứng P17: ${crypto.randomBytes(64).toString('hex')}`, 'utf8');
    const expectedHash = sha256File(localSrc);
    const uniName = 'tệp hạ tầng.txt';
    const remoteUniPath = `${workDir}/${uniName}`;

    const upRes = await rawFiles.uploadFile(target, localSrc, remoteUniPath);
    expect(upRes.ok).toBe(true);

    const lsRes = await rawFiles.listDir(target, workDir);
    expect(lsRes.ok).toBe(true);
    if (lsRes.ok) {
      expect(lsRes.entries.some((e) => e.name === uniName)).toBe(true);
    }

    const dlRes = await rawFiles.downloadFile(target, remoteUniPath, localDst);
    expect(dlRes.ok).toBe(true);
    expect(sha256File(localDst)).toBe(expectedHash);
    results.push({ id: 'docker-raw-shell-unicode-sha256', status: 'PASS', detail: `sha256=${expectedHash.slice(0, 12)}...` });

    // Safe sudo promote root-owned file `/etc/termi-root-managed.conf` with zero password leak
    const rootSrc = path.join(tempDir, 'root-managed-new.conf');
    const rootMarker = `TERMI_P17_ROOT_OK_${Date.now()}`;
    fs.writeFileSync(rootSrc, `${rootMarker}\n`, 'utf8');
    const sudoUp = await rawFiles.uploadFile(
      target,
      rootSrc,
      '/etc/termi-root-managed.conf',
      SUDO_PASS
    );
    expect(sudoUp.ok).toBe(true);

    const readBack = execFileSync('docker', ['exec', CONTAINER_NAME, 'cat', '/etc/termi-root-managed.conf'], {
      encoding: 'utf8',
    });
    expect(readBack).toContain(rootMarker);

    const tmpListing = execFileSync('docker', ['exec', CONTAINER_NAME, 'ls', '-la', '/tmp'], {
      encoding: 'utf8',
    });
    expect(tmpListing).not.toContain('.termi-raw-sudo-');
    expect(tmpListing).not.toContain(SUDO_PASS);
    results.push({ id: 'docker-raw-shell-safe-sudo', status: 'PASS', detail: 'root file updated, 0 sudo leak' });
  });

  it('WSL2 (Ubuntu-24.04): discovery, raw-shell CRUD in /tmp, ephemeral PATH script exec & cleanup', async () => {
    const discovery = new InfraDiscoveryService({ timeoutMs: 6000 });
    const snap = await discovery.discover();
    const wslProv = snap.providers.find((p) => p.provider === 'wsl');
    expect(wslProv?.status).toBe('ready');
    const ubuntu = wslProv?.nodes.find((n) => n.name === 'Ubuntu-24.04');
    expect(ubuntu).toBeDefined();
    results.push({ id: 'wsl2-discovery', status: 'PASS', detail: `Ubuntu-24.04 (${ubuntu?.rawState})` });

    // Raw-shell file browser CRUD inside isolated /tmp/termi-p17-wsl-*
    const rawFiles = new RawShellFileService();
    const target = { kind: 'wsl' as const, distro: 'Ubuntu-24.04' };
    const baseParent = '/tmp';
    const dirName = path.posix.basename(wslTestDir);
    expect((await rawFiles.mkdir(target, baseParent, dirName)).ok).toBe(true);

    const localSrc = path.join(tempDir, 'wsl-src.txt');
    const localDst = path.join(tempDir, 'wsl-dst.txt');
    fs.writeFileSync(localSrc, 'Dữ liệu WSL2 kiểm chứng raw-shell P17!', 'utf8');
    const uniPath = `${wslTestDir}/ghi chú wsl.txt`;

    expect((await rawFiles.uploadFile(target, localSrc, uniPath)).ok).toBe(true);
    const lsRes = await rawFiles.listDir(target, wslTestDir);
    expect(lsRes.ok).toBe(true);
    if (lsRes.ok) {
      expect(lsRes.entries.some((e) => e.name === 'ghi chú wsl.txt')).toBe(true);
    }
    expect((await rawFiles.downloadFile(target, uniPath, localDst)).ok).toBe(true);
    expect(sha256File(localDst)).toBe(sha256File(localSrc));
    expect((await rawFiles.deleteEntry(target, uniPath, false)).ok).toBe(true);
    results.push({ id: 'wsl2-raw-shell-crud', status: 'PASS', detail: 'mkdir/upload/list/download/delete OK' });

    // Ephemeral session PATH script executed inside real WSL2 & temp dir deleted cleanly
    const pathSvc = new SessionPathScriptsService(tempDir, path.join(tempDir, 'ephemeral-path'));
    pathSvc.updateConfig({ enabled: true, position: 'prepend' });
    pathSvc.upsertScript({
      name: 'termi-p17-helper',
      content: '#!/bin/sh\necho TERMI_PATH_HELPER_OK\n',
    });
    const binDir = pathSvc.prepareSessionDir('p17-wsl-sess', 'posix');
    expect(binDir).toBeTruthy();
    const wslBinDir = toWslPath(binDir!);
    expect(wslBinDir).toBeTruthy();

    const helperOut = execFileSync(
      'wsl.exe',
      ['-d', 'Ubuntu-24.04', '--', '/bin/sh', '-c', `PATH="${wslBinDir}:$PATH" termi-p17-helper`],
      { encoding: 'utf8' }
    ).trim();
    expect(helperOut).toBe('TERMI_PATH_HELPER_OK');

    pathSvc.cleanupSession('p17-wsl-sess');
    expect(fs.existsSync(binDir!)).toBe(false);
    results.push({ id: 'wsl2-ephemeral-path-script', status: 'PASS', detail: 'executed & temp dir wiped' });
  });
});
