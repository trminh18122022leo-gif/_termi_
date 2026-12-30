import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildInfraShellCommand,
  buildVsCodeRemoteUri,
  parseDockerPsJsonLines,
  parseHyperVVmJson,
  parseKubernetesDiscovery,
  parsePodmanPsJson,
  parseRawShellLsOutput,
  parseTailscaleStatusJson,
  parseWslListVerbose,
  redactKubeconfigSecrets,
  validateEphemeralScriptName,
  validateInfraIdentifier,
} from '../../packages/shared/src/index.js';
import {
  buildRawShellExecArgs,
  InfraDiscoveryService,
  SessionPathScriptsService,
  toWslPath,
} from '../../packages/ecosystem/src/index.js';

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

function writeStub(dir: string, name: string, js: string) {
  const p = path.join(dir, `${name}.mjs`);
  fs.writeFileSync(p, js, 'utf8');
  return { command: process.execPath, prefixArgs: [p] };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('Prompt 17 — Infrastructure Connection Hub Parsers & Security', () => {
  it('parses all 6 provider outputs including Windows UTF-16LE WSL output', () => {
    // 1. WSL UTF-16LE with BOM
    const wslText = '  NAME            STATE           VERSION\r\n* Ubuntu-24.04    Running         2\r\n  Debian          Stopped         2\r\n';
    const wslBuf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(wslText, 'utf16le')]);
    const wslNodes = parseWslListVerbose(wslBuf);
    expect(wslNodes.length).toBe(2);
    expect(wslNodes[0]).toMatchObject({
      name: 'Ubuntu-24.04',
      status: 'running',
      isDefault: true,
      wslVersion: 2,
      supportsRawFiles: true,
    });
    expect(wslNodes[1]).toMatchObject({ name: 'Debian', status: 'stopped', isDefault: false });

    // 2. Docker NDJSON with Compose label grouping
    const dockerOut = [
      JSON.stringify({
        ID: 'aaa111bbb222',
        Names: 'web-1',
        Image: 'nginx:alpine',
        State: 'running',
        Labels: 'com.docker.compose.project=my-stack,foo=bar',
      }),
      JSON.stringify({
        ID: 'ccc333ddd444',
        Names: 'standalone-box',
        Image: 'alpine:latest',
        State: 'exited',
        Labels: '',
      }),
    ].join('\n');
    const dockerNodes = parseDockerPsJsonLines(dockerOut);
    expect(dockerNodes[0]).toMatchObject({
      name: 'web-1',
      groupName: 'Compose: my-stack',
      status: 'running',
    });
    expect(dockerNodes[1]).toMatchObject({
      name: 'standalone-box',
      groupName: 'Standalone',
      status: 'stopped',
    });

    // 3. Podman JSON array with PodName
    const podmanOut = JSON.stringify([
      { Id: 'pod123456', Names: ['api-pod'], Image: 'node:24', State: 'running', PodName: 'backend-pod' },
    ]);
    const podmanNodes = parsePodmanPsJson(podmanOut);
    expect(podmanNodes[0]).toMatchObject({
      name: 'api-pod',
      groupName: 'Pod: backend-pod',
      status: 'running',
    });

    // 4. Kubernetes safe metadata allowlist (ignores secrets/env!)
    const podsJson = JSON.stringify({
      items: [
        {
          metadata: { name: 'api-7f8b', namespace: 'prod', annotations: { token: 'MUST_NOT_APPEAR' } },
          spec: { containers: [{ name: 'server', env: [{ name: 'DB_PASSWORD', value: 'SUPER_SECRET' }] }] },
          status: { phase: 'Running' },
        },
      ],
    });
    const k8sNodes = parseKubernetesDiscovery('prod-cluster', 'prod-cluster\ndev-cluster\n', podsJson);
    expect(k8sNodes[0]).toMatchObject({
      provider: 'kubernetes',
      groupName: 'prod-cluster / prod',
      kubePod: 'api-7f8b',
      kubeContainer: 'server',
      status: 'running',
    });
    const serialized = JSON.stringify(k8sNodes);
    expect(serialized).not.toContain('MUST_NOT_APPEAR');
    expect(serialized).not.toContain('SUPER_SECRET');

    // 5. Tailscale status JSON
    const tsJson = JSON.stringify({
      Peer: {
        key1: {
          HostName: 'dev-box',
          DNSName: 'dev-box.tail123.ts.net.',
          TailscaleIPs: ['100.64.0.10'],
          Online: true,
          OS: 'linux',
          CapMap: { ssh: [] },
        },
      },
    });
    const tsNodes = parseTailscaleStatusJson(tsJson);
    expect(tsNodes[0]).toMatchObject({
      name: 'dev-box',
      tailscaleHost: 'dev-box.tail123.ts.net',
      tailscaleSsh: true,
      status: 'running',
    });

    // 6. Hyper-V JSON (single object & numeric state 2 = Running)
    const hvNodes = parseHyperVVmJson(
      JSON.stringify({ Name: 'Win11 Lab', Id: 'vm-1', State: 2, Version: '11.0' })
    );
    expect(hvNodes[0]).toMatchObject({ name: 'Win11 Lab', status: 'running', vmName: 'Win11 Lab' });
  });

  it('isolates timeouts, errors, and missing CLIs without affecting healthy providers', async () => {
    const dir = makeTempDir('termi-infra-iso-');
    const okDocker = writeStub(
      dir,
      'docker',
      `console.log(JSON.stringify({ ID: 'abc123def456', Names: 'healthy-ctr', Image: 'alpine', State: 'running', Labels: '' }));`
    );
    const hangPodman = writeStub(dir, 'podman', `setTimeout(() => process.exit(0), 10000);`);
    const leakKubectl = writeStub(
      dir,
      'kubectl',
      `process.stderr.write('Auth error: client-key-data: SECRET_KEY_AAA token: SECRET_TOK_BBB Bearer SECRET_BEARER_CCC password=SECRET_PW_DDD AWS_SECRET_ACCESS_KEY=SECRET_AWS_EEE'); process.exit(1);`
    );

    const svc = new InfraDiscoveryService({
      binaryOverrides: {
        wsl: path.join(dir, 'missing-wsl.exe'),
        docker: okDocker,
        podman: hangPodman,
        kubernetes: leakKubectl,
        tailscale: path.join(dir, 'missing-tailscale.exe'),
      },
      hyperVRunner: async () => ({ ok: false, permissionRequired: true, stdout: '', stderr: 'Access denied' }),
      timeoutMs: 1500,
      platform: 'win32',
    });

    const snap = await svc.discover();
    expect(snap.providers.length).toBe(6);

    const byId = new Map(snap.providers.map((p) => [p.provider, p]));
    expect(byId.get('docker')?.status).toBe('ready');
    expect(byId.get('docker')?.nodes[0].name).toBe('healthy-ctr');
    expect(byId.get('podman')?.status).toBe('timeout');
    expect(byId.get('wsl')).toMatchObject({ available: false, status: 'not-installed' });
    expect(byId.get('tailscale')).toMatchObject({ available: false, status: 'not-installed' });
    expect(byId.get('hyperv')).toMatchObject({ available: true, status: 'permission-required' });

    // Kubeconfig secret redaction check (ZERO leaked secrets in error/result!)
    const k8sErr = JSON.stringify(byId.get('kubernetes'));
    expect(k8sErr).not.toContain('SECRET_KEY_AAA');
    expect(k8sErr).not.toContain('SECRET_TOK_BBB');
    expect(k8sErr).not.toContain('SECRET_BEARER_CCC');
    expect(k8sErr).not.toContain('SECRET_PW_DDD');
    expect(k8sErr).not.toContain('SECRET_AWS_EEE');
    expect(redactKubeconfigSecrets('client-certificate-data: ABCDEF123\nrefresh-token: XYZ999')).not.toMatch(/ABCDEF123|XYZ999/);
  });

  it('blocks argument/command injection and builds valid VS Code Remote URIs', () => {
    expect(validateInfraIdentifier('Ubuntu-24.04', 'wsl-distro').ok).toBe(true);
    expect(validateInfraIdentifier('ctr; id', 'container-id').ok).toBe(false);
    expect(validateInfraIdentifier('$(whoami)', 'k8s-pod').ok).toBe(false);
    expect(validateInfraIdentifier('--privileged', 'container-id').ok).toBe(false);
    expect(validateInfraIdentifier('../escape', 'wsl-distro').ok).toBe(false);

    const wslNode = {
      id: 'wsl:Ubuntu-24.04',
      provider: 'wsl' as const,
      groupName: 'Distros',
      name: 'Ubuntu-24.04',
      status: 'running' as const,
      supportsRawFiles: true,
      supportsVsCode: true,
      supportsStartStop: false,
    };
    expect(buildInfraShellCommand(wslNode)).toEqual({
      ok: true,
      command: ['wsl.exe', '-d', 'Ubuntu-24.04'],
    });
    expect(buildVsCodeRemoteUri(wslNode, '/home/user')).toEqual({
      ok: true,
      uri: 'vscode-remote://wsl+Ubuntu-24.04/home/user',
    });

    const dockerNode = {
      id: 'docker:abc123',
      provider: 'docker' as const,
      groupName: 'Standalone',
      name: 'web',
      containerId: 'abc123',
      status: 'running' as const,
      supportsRawFiles: true,
      supportsVsCode: true,
      supportsStartStop: true,
    };
    const dockerUri = buildVsCodeRemoteUri(dockerNode, '/app');
    expect(dockerUri.ok).toBe(true);
    if (dockerUri.ok) expect(dockerUri.uri.startsWith('vscode-remote://attached-container+')).toBe(true);

    const k8sNode = {
      id: 'k8s:c:n:p:ctr',
      provider: 'kubernetes' as const,
      groupName: 'c / n',
      name: 'p (ctr)',
      kubeContext: 'ctx1',
      kubeNamespace: 'ns1',
      kubePod: 'pod1',
      kubeContainer: 'ctr1',
      status: 'running' as const,
      supportsRawFiles: false,
      supportsVsCode: true,
      supportsStartStop: false,
    };
    const k8sUri = buildVsCodeRemoteUri(k8sNode, '/srv');
    expect(k8sUri.ok).toBe(true);
    if (k8sUri.ok) expect(k8sUri.uri.startsWith('vscode-remote://k8s-container+')).toBe(true);

    const tsNode = {
      id: 'ts:1',
      provider: 'tailscale' as const,
      groupName: 'Peers',
      name: 'box1',
      tailscaleHost: 'box1.ts.net',
      tailscaleSsh: true,
      status: 'running' as const,
      supportsRawFiles: false,
      supportsVsCode: true,
      supportsStartStop: false,
    };
    expect(buildVsCodeRemoteUri(tsNode, '/root')).toEqual({
      ok: true,
      uri: 'vscode-remote://ssh-remote+box1.ts.net/root',
    });

    // Reject raw shell injection target
    expect(buildRawShellExecArgs({ kind: 'docker', containerId: 'abc; rm -rf /' }, 'ls').ok).toBe(false);
  });

  it('parses raw-shell Unicode & symlink ls output and manages ephemeral session PATH scripts cleanly', () => {
    const lsSample = [
      'total 12',
      'drwxr-xr-x 2 root root 4096 2026-12-30 12:00:00.000000000 +0000 thư mục tiếng việt',
      '-rw-r--r-- 1 root root  128 2026-12-30 12:00:00.000000000 +0000 báo cáo.txt',
      'lrwxrwxrwx 1 root root   14 2026-12-30 12:00:00.000000000 +0000 link-bc -> báo cáo.txt',
    ].join('\n');
    const entries = parseRawShellLsOutput(lsSample, '/tmp');
    expect(entries.length).toBe(3);
    expect(entries[0]).toMatchObject({ name: 'thư mục tiếng việt', isDir: true, path: '/tmp/thư mục tiếng việt' });
    expect(entries[1]).toMatchObject({ name: 'báo cáo.txt', size: 128 });
    expect(entries[2]).toMatchObject({ name: 'link-bc', isSymlink: true, symlinkTarget: 'báo cáo.txt' });

    // Ephemeral session PATH scripts (default OFF, strict name validation, auto-cleanup)
    const dir = makeTempDir('termi-path-scripts-');
    const tmpRoot = path.join(dir, 'ephemeral-bin');
    const svc = new SessionPathScriptsService(dir, tmpRoot);
    expect(svc.isEnabled()).toBe(false);
    expect(validateEphemeralScriptName('../evil.sh').ok).toBe(false);
    expect(validateEphemeralScriptName('helper;id').ok).toBe(false);
    expect(svc.prepareSessionDir('sess-1')).toBeNull();

    svc.updateConfig({ enabled: true, position: 'prepend' });
    const add = svc.upsertScript({ name: 'termi-helper.sh', content: '#!/bin/sh\necho OK_HELPER\n' });
    expect(add.ok).toBe(true);

    const binDir = svc.prepareSessionDir('sess-1', 'posix');
    expect(binDir).toBeTruthy();
    expect(fs.existsSync(path.join(binDir!, 'termi-helper.sh'))).toBe(true);
    expect(toWslPath('C:\\Temp\\bin')).toBe('/mnt/c/Temp/bin');

    const env = svc.buildEnvWithPath({ PATH: '/usr/bin' }, binDir!, ':');
    expect(env.PATH.startsWith(`${binDir}:`)).toBe(true);

    svc.cleanupSession('sess-1');
    expect(fs.existsSync(binDir!)).toBe(false);
    expect(svc.getActiveDirCount()).toBe(0);
  });
});
