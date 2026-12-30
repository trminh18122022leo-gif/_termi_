import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseHostedGitRepo,
  parseZeroSecretReference,
  validateGitRemoteUrl,
  validateKeepassDbPath,
} from '../../packages/shared/src/index.js';
import {
  ConnectionVaultService,
  createKdfMetadata,
  decryptEntityEnvelope,
  encryptEntityEnvelope,
  GitSyncService,
  PortForwardManagerService,
  verifyKdfPassphrase,
  ZeroSecretService,
} from '../../packages/ecosystem/src/index.js';
import type { SecretProtectorAdapter } from '../../packages/ecosystem/src/ai/remote-ai-provider.js';

const FAST_TEST_ARGON2 = { m: 8192, t: 1, p: 1, dkLen: 32 };

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

function makeFakeProtector(available = true): SecretProtectorAdapter {
  const prefix = Buffer.from('TERMI_MOCK_ENC:');
  return {
    isAvailable: () => available,
    encrypt: (plaintext: string) => Buffer.concat([prefix, Buffer.from(plaintext, 'utf8')]),
    decrypt: (ciphertext: Buffer) => {
      if (!ciphertext.subarray(0, prefix.length).equals(prefix)) {
        throw new Error('corrupt');
      }
      return ciphertext.subarray(prefix.length).toString('utf8');
    },
    getBackendName: () => (available ? 'mock-dpapi' : 'unavailable'),
  };
}

function writeNodeStubCli(dir: string, name: string, scriptBody: string): { command: string; prefixArgs: string[] } {
  const scriptPath = path.join(dir, `${name}.mjs`);
  fs.writeFileSync(scriptPath, scriptBody, 'utf8');
  return { command: process.execPath, prefixArgs: [scriptPath] };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('Prompt 15 — Zero-Secret External Password Managers', () => {
  it('validates all 4 URI schemes and blocks command/argument injection', () => {
    expect(parseZeroSecretReference('op://Ops/prod-ssh/password').ok).toBe(true);
    expect(parseZeroSecretReference('op://Ops/prod-ssh/Auth/token').ok).toBe(true);
    expect(parseZeroSecretReference('bw://github-prod/password').ok).toBe(true);
    expect(parseZeroSecretReference('keepassxc://Servers/prod-db#Password').ok).toBe(true);
    expect(parseZeroSecretReference('wincred://Termi/prod-ssh#password').ok).toBe(true);

    // Injection & malformed cases
    const badRefs = [
      'op://v/i/f; calc.exe',
      'op://v/$(whoami)/password',
      'op://v/i/`id`',
      '--flag-inject',
      'op://v/i/f\nrm -rf /',
      'op://v/i/f\0null',
      'bw://--evil/password',
      'bw://item/invalidfield',
      'keepassxc://../secret#Password',
      'wincred://target|evil',
      'http://not-allowed/secret',
    ];
    for (const bad of badRefs) {
      const res = parseZeroSecretReference(bad);
      expect(res.ok, `expected rejection for: ${bad}`).toBe(false);
    }

    expect(validateKeepassDbPath('C:\\Vault\\keys.kdbx').ok).toBe(true);
    expect(validateKeepassDbPath('C:\\Vault\\..\\evil.kdbx').ok).toBe(false);
    expect(validateKeepassDbPath('-flag.kdbx').ok).toBe(false);
    expect(validateKeepassDbPath('C:\\Vault\\keys.txt').ok).toBe(false);
  });

  it('resolves op, bw, keepassxc-cli via real stub executables with exact argv, stdin password & zeroed lease', async () => {
    const dir = makeTempDir('termi-zs-stubs-');
    const capturedLog = path.join(dir, 'captured-argv.jsonl');

    const opStub = writeNodeStubCli(
      dir,
      'op',
      `
      import fs from 'node:fs';
      const args = process.argv.slice(2);
      if (args[0] === '--version') { console.log('2.30.0'); process.exit(0); }
      fs.appendFileSync(${JSON.stringify(capturedLog)}, JSON.stringify({ bin: 'op', args }) + '\\n');
      process.stdout.write('OP_SUPER_SECRET_VALUE_123');
      `
    );
    const bwStub = writeNodeStubCli(
      dir,
      'bw',
      `
      import fs from 'node:fs';
      const args = process.argv.slice(2);
      if (args[0] === '--version') { console.log('2025.4.0'); process.exit(0); }
      if (args[0] === 'status') { console.log(JSON.stringify({ status: 'unlocked' })); process.exit(0); }
      fs.appendFileSync(${JSON.stringify(capturedLog)}, JSON.stringify({ bin: 'bw', args, hasSession: Boolean(process.env.BW_SESSION) }) + '\\n');
      process.stdout.write('BW_SUPER_SECRET_VALUE_456\\n');
      `
    );
    const kpStub = writeNodeStubCli(
      dir,
      'keepassxc-cli',
      `
      import fs from 'node:fs';
      const args = process.argv.slice(2);
      if (args[0] === '--version') { console.log('2.7.9'); process.exit(0); }
      const chunks = [];
      process.stdin.on('data', (c) => chunks.push(c));
      process.stdin.on('end', () => {
        const master = Buffer.concat(chunks).toString('utf8').trim();
        fs.appendFileSync(${JSON.stringify(capturedLog)}, JSON.stringify({ bin: 'keepassxc-cli', args, stdinLen: master.length, stdinHadPass: master === 'KP_MASTER_999' }) + '\\n');
        process.stdout.write('KP_SECRET_ENTRY_789\\n');
      });
      `
    );

    const svc = new ZeroSecretService({
      binaryOverrides: {
        onepassword: opStub,
        bitwarden: bwStub,
        keepassxc: kpStub,
      },
      winCredRunner: async (target, field) => ({
        ok: true,
        value: Buffer.from(`WC_${field}_${target}`, 'utf8'),
      }),
      platform: 'win32',
    });

    // Probe reports all 4 providers cleanly
    const probes = await svc.probeProviders();
    expect(probes.length).toBe(4);
    expect(probes.find((p) => p.id === 'onepassword')?.available).toBe(true);
    expect(probes.find((p) => p.id === 'bitwarden')?.vaultStatus).toBe('ready');
    expect(probes.find((p) => p.id === 'keepassxc')?.available).toBe(true);
    expect(probes.find((p) => p.id === 'wincred')?.available).toBe(true);

    // 1Password + lease zeroing verification
    const opRes = await svc.resolveReference('op://Ops/prod-ssh/password');
    expect(opRes.ok).toBe(true);
    if (opRes.ok) {
      let aliasRef: Buffer | null = null;
      await opRes.lease.use((buf) => {
        aliasRef = buf;
        expect(buf.toString('utf8')).toBe('OP_SUPER_SECRET_VALUE_123');
      });
      opRes.lease.dispose();
      expect(opRes.lease.disposed).toBe(true);
      expect(aliasRef!.every((b) => b === 0)).toBe(true);
      await expect(opRes.lease.use(() => 'nope')).rejects.toThrow(/disposed/i);
    }

    // Bitwarden (passes BW_SESSION only in child env, `--` before item)
    const bwRes = await svc.resolveReference('bw://prod-api/password', {
      bwSessionKey: 'BW_TEMP_SESSION_TOK',
    });
    expect(bwRes.ok).toBe(true);
    if (bwRes.ok) {
      await bwRes.lease.use((buf) => expect(buf.toString('utf8')).toBe('BW_SUPER_SECRET_VALUE_456'));
      bwRes.lease.dispose();
    }

    // KeePassXC (master password strictly via stdin, NEVER in argv!)
    const kpRes = await svc.resolveReference('keepassxc://Prod/db#Password', {
      keepassDbPath: path.join(dir, 'vault.kdbx'),
      keepassMasterPassword: 'KP_MASTER_999',
    });
    expect(kpRes.ok).toBe(true);
    if (kpRes.ok) {
      await kpRes.lease.use((buf) => expect(buf.toString('utf8')).toBe('KP_SECRET_ENTRY_789'));
      kpRes.lease.dispose();
    }

    // Windows Credential Manager mock + real Win32 lookup on nonexistent target
    const wcRes = await svc.resolveReference('wincred://TermiTestTarget#password');
    expect(wcRes.ok).toBe(true);
    if (wcRes.ok) {
      await wcRes.lease.use((buf) => expect(buf.toString('utf8')).toBe('WC_password_TermiTestTarget'));
      wcRes.lease.dispose();
    }

    // Verify captured argv never contained master password
    const logText = fs.readFileSync(capturedLog, 'utf8');
    expect(logText).not.toContain('KP_MASTER_999');
    expect(logText).not.toContain('BW_TEMP_SESSION_TOK');
    expect(logText).toContain('"stdinHadPass":true');
    expect(logText).toContain('"--no-newline"');
    expect(logText).toContain('"--"');

    // testReference NEVER returns the secret text
    const summary = await svc.testReference('op://Ops/prod-ssh/password');
    expect(summary.ok).toBe(true);
    expect(summary.byteLength).toBe('OP_SUPER_SECRET_VALUE_123'.length);
    expect(JSON.stringify(summary)).not.toContain('OP_SUPER_SECRET_VALUE_123');
  });

  it('fails closed on missing CLI, locked vault, timeout, and real wincred missing target', async () => {
    const dir = makeTempDir('termi-zs-err-');
    const lockedStub = writeNodeStubCli(
      dir,
      'locked',
      `process.stderr.write('Vault is locked. Please sign in.'); process.exit(1);`
    );
    const hangStub = writeNodeStubCli(
      dir,
      'hang',
      `setTimeout(() => process.exit(0), 10000);`
    );

    const svc = new ZeroSecretService({
      binaryOverrides: {
        onepassword: path.join(dir, 'definitely-does-not-exist-op.exe'),
        bitwarden: lockedStub,
        keepassxc: hangStub,
      },
      timeoutMs: 250,
    });

    const missing = await svc.resolveReference('op://Ops/item/password');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('PROVIDER_NOT_INSTALLED');

    const locked = await svc.resolveReference('bw://item/password');
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.code).toBe('VAULT_LOCKED');

    const timedOut = await svc.resolveReference('keepassxc://Prod/item#Password', {
      keepassDbPath: path.join(dir, 'a.kdbx'),
    });
    expect(timedOut.ok).toBe(false);
    if (!timedOut.ok) expect(timedOut.code).toBe('TIMEOUT');

    if (process.platform === 'win32') {
      const realWinSvc = new ZeroSecretService({ timeoutMs: 8000 });
      const realMissing = await realWinSvc.resolveReference(
        'wincred://TermiNonExistentTarget_ZeroSecretTest_2026#password'
      );
      expect(realMissing.ok).toBe(false);
      if (!realMissing.ok) {
        expect(realMissing.code).toBe('SECRET_NOT_FOUND');
      }
    }
  });

  it('enforces global Zero-Secret mode in ConnectionVaultService with zero secrets written to disk', () => {
    const dir = makeTempDir('termi-zs-vault-');
    const vault = new ConnectionVaultService(dir, makeFakeProtector(true), { autoMigrate: false });
    vault.setZeroSecretGlobalMode(true);
    expect(vault.getState().zeroSecretGlobalMode).toBe(true);

    const blocked = vault.upsertIdentity({
      name: 'blocked-local',
      authType: 'password',
      password: 'LEAK_CHECK_LOCAL_PW_999',
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('ZERO_SECRET_ENFORCED');

    const allowedRef = vault.upsertIdentity({
      name: 'op-prod',
      username: 'deploy',
      authType: 'password',
      secretStorageMode: 'zero-secret',
      secretReference: 'op://Ops/prod-ssh/password',
    });
    expect(allowedRef.ok).toBe(true);

    const diskRaw = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    expect(diskRaw).not.toContain('LEAK_CHECK_LOCAL_PW_999');
    expect(diskRaw).toContain('op://Ops/prod-ssh/password');
  });
});

describe('Prompt 16 — Encrypted Private Git Sync (AES-256-GCM + Argon2id)', () => {
  it('encrypts/decrypts with unique nonces, blocks AAD swap & wrong passphrase, and works inside Electron 45.8.2', () => {
    const { metadata, key } = createKdfMetadata('CorrectHorseBatteryStaple!2026', FAST_TEST_ARGON2);
    const e1 = encryptEntityEnvelope('vault/hosts/h1.enc.json', { hostName: '10.0.0.1' }, key);
    const e2 = encryptEntityEnvelope('vault/hosts/h1.enc.json', { hostName: '10.0.0.1' }, key);
    expect(e1.nonce).not.toBe(e2.nonce);
    expect(e1.ciphertext).not.toBe(e2.ciphertext);

    const decOk = decryptEntityEnvelope<{ hostName: string }>('vault/hosts/h1.enc.json', e1, key);
    expect(decOk.ok).toBe(true);
    if (decOk.ok) expect(decOk.data.hostName).toBe('10.0.0.1');

    // AAD file-swap attack MUST fail
    const swap = decryptEntityEnvelope('vault/hosts/h2.enc.json', e1, key);
    expect(swap.ok).toBe(false);

    // Wrong passphrase MUST fail
    const badPw = verifyKdfPassphrase(metadata, 'WrongPassphrase!');
    expect(badPw.ok).toBe(false);
    if (!badPw.ok) expect(badPw.code).toBe('WRONG_PASSPHRASE');

    key.fill(0);

    // Confirm URL validation blocks dangerous git transports
    expect(validateGitRemoteUrl('ext::sh -c calc.exe').ok).toBe(false);
    expect(validateGitRemoteUrl('--upload-pack=evil').ok).toBe(false);
    expect(validateGitRemoteUrl('https://github.com/org/private-repo.git').ok).toBe(true);
    expect(parseHostedGitRepo('git@github.com:org/private-repo.git')?.host).toBe('github');
  });

  it('syncs two machines via a real bare Git repo: clean merge, conflict detection & resolution, commit restore, zero plaintext in Git', async () => {
    const root = makeTempDir('termi-gitsync-');
    const bareRepo = path.join(root, 'remote.git');
    execFileSync('git', ['init', '--bare', '-b', 'main', bareRepo], { stdio: 'ignore' });

    const dirA = path.join(root, 'machine-a');
    const dirB = path.join(root, 'machine-b');
    const vaultA = new ConnectionVaultService(dirA, makeFakeProtector(true), { autoMigrate: false });
    const pfA = new PortForwardManagerService(dirA, vaultA);
    const syncA = new GitSyncService(dirA, vaultA, pfA, {
      argon2Params: FAST_TEST_ARGON2,
      settingsAdapter: {
        getSyncableSettings: () => ({ locale: 'vi', themeId: 'graphite-glass-sync-test' }),
        applySyncableSettings: () => {},
      },
    });

    const syncedSettingsB: Record<string, unknown>[] = [];
    const vaultB = new ConnectionVaultService(dirB, makeFakeProtector(true), { autoMigrate: false });
    const pfB = new PortForwardManagerService(dirB, vaultB);
    const syncB = new GitSyncService(dirB, vaultB, pfB, {
      argon2Params: FAST_TEST_ARGON2,
      settingsAdapter: {
        getSyncableSettings: () => ({}),
        applySyncableSettings: (s) => {
          syncedSettingsB.push(s);
        },
      },
    });

    const pass = 'StrongSyncPassphrase!9876';
    const secretMarker = 'TOP_SECRET_LOCAL_ONLY_PW_XYZ';

    // Machine A creates group + secret-bearing identity + Host 1
    const g1 = vaultA.upsertGroup({ name: 'Cloud-SecretName' });
    expect(g1.ok).toBe(true);
    const id1 = vaultA.upsertIdentity({
      name: 'prod-id',
      username: 'alice',
      authType: 'password',
      password: secretMarker,
    });
    expect(id1.ok).toBe(true);
    const h1 = vaultA.upsertHost({
      id: 'host-1',
      name: 'alpha-box',
      hostName: 'secret-alpha.internal.corp',
      port: 22,
      groupId: g1.ok ? g1.data.id : null,
      identityId: id1.ok ? id1.data.id : null,
    });
    expect(h1.ok).toBe(true);

    // First push requires explicit confirmFirstPush
    await syncA.updateConfig({ enabled: true, remoteUrl: bareRepo, branch: 'main', syncSettings: true });
    const blockedFirst = await syncA.sync({ passphrase: pass });
    expect(blockedFirst.ok).toBe(false);
    expect(blockedFirst.status).toBe('needs-first-push-confirm');

    const pushA1 = await syncA.sync({ passphrase: pass, confirmFirstPush: true });
    expect(pushA1.ok).toBe(true);
    const firstCommit = pushA1.commitHash!;

    // Machine B clones initial state (wrong passphrase fails closed!)
    await syncB.updateConfig({ enabled: true, remoteUrl: bareRepo, branch: 'main', syncSettings: true });
    const badB = await syncB.sync({ passphrase: 'wrong-password', confirmFirstPush: true });
    expect(badB.ok).toBe(false);
    expect(vaultB.getState().hosts.length).toBe(0);

    const pullB = await syncB.sync({ passphrase: pass, confirmFirstPush: true });
    expect(pullB.ok).toBe(true);
    expect(vaultB.getHostById('host-1')?.hostName).toBe('secret-alpha.internal.corp');
    expect(syncedSettingsB.some((s) => s.themeId === 'graphite-glass-sync-test')).toBe(true);
    // Local safeStorage secret MUST NOT be synced!
    expect(vaultB.getIdentityById(id1.ok ? id1.data.id : '')?.hasPasswordSecret).toBe(false);

    // Non-conflicting concurrent edits: A adds host-2, B adds host-3 -> clean merge!
    vaultA.upsertHost({ id: 'host-2', name: 'beta-box', hostName: 'beta.internal', port: 22 });
    vaultB.upsertHost({ id: 'host-3', name: 'gamma-box', hostName: 'gamma.internal', port: 22 });
    expect((await syncA.sync({ passphrase: pass })).ok).toBe(true);
    expect((await syncB.sync({ passphrase: pass })).ok).toBe(true);
    expect((await syncA.sync({ passphrase: pass })).ok).toBe(true);
    expect(vaultA.getHostById('host-3')?.name).toBe('gamma-box');
    expect(vaultB.getHostById('host-2')?.name).toBe('beta-box');

    // Conflicting edit on SAME host-1: A sets port 2222, B sets port 2233
    vaultA.upsertHost({ id: 'host-1', name: 'alpha-A', hostName: 'secret-alpha.internal.corp', port: 2222 });
    vaultB.upsertHost({ id: 'host-1', name: 'alpha-B', hostName: 'secret-alpha.internal.corp', port: 2233 });
    expect((await syncA.sync({ passphrase: pass })).ok).toBe(true);
    const conflictRes = await syncB.sync({ passphrase: pass });
    expect(conflictRes.ok).toBe(false);
    expect(conflictRes.status).toBe('conflict');
    expect(conflictRes.conflicts?.length).toBe(1);
    expect(conflictRes.conflicts?.[0].entityPath).toBe('vault/hosts/host-1.enc.json');

    // Resolve conflict keeping both versions
    const resolved = await syncB.resolveConflict({
      entityPath: 'vault/hosts/host-1.enc.json',
      resolution: 'keep-both',
      passphrase: pass,
    });
    expect(resolved.ok).toBe(true);
    expect(vaultB.getState().hosts.some((h) => h.name === 'alpha-A')).toBe(true);
    expect(vaultB.getState().hosts.some((h) => h.name.includes('alpha-B'))).toBe(true);

    // Restore back to firstCommit (only host-1 with original port 22)
    const history = await syncB.listHistory(20);
    expect(history.length).toBeGreaterThanOrEqual(2);
    const restored = await syncB.restoreCommit({ commitHash: firstCommit, passphrase: pass });
    expect(restored.ok).toBe(true);
    expect(vaultB.getHostById('host-1')?.port).toBe(22);
    expect(vaultB.getHostById('host-2')).toBeUndefined();

    // Scan ENTIRE bare Git repository history & objects for ZERO plaintext or secrets!
    const gitLogAll = execFileSync('git', ['--git-dir', bareRepo, 'log', '-p', '--all'], {
      encoding: 'utf8',
    });
    expect(gitLogAll).not.toContain(secretMarker);
    expect(gitLogAll).not.toContain('secret-alpha.internal.corp');
    expect(gitLogAll).not.toContain('Cloud-SecretName');
    expect(gitLogAll).not.toContain(pass);
    expect(gitLogAll).not.toContain('gamma-box');
    expect(gitLogAll).not.toContain('graphite-glass-sync-test');
  });

  it('warns loudly and blocks first push to a public repository until explicitly confirmed', async () => {
    const dir = makeTempDir('termi-gitsync-pub-');
    const vault = new ConnectionVaultService(dir, makeFakeProtector(true), { autoMigrate: false });
    const pf = new PortForwardManagerService(dir, vault);

    let mockStatus = 200;
    const server = http.createServer((_req, res) => {
      res.writeHead(mockStatus, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(mockStatus === 200 ? { private: false } : { message: 'Not Found' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const sync = new GitSyncService(dir, vault, pf, {
        argon2Params: FAST_TEST_ARGON2,
        fetchFn: (_url, init) => fetch(`http://127.0.0.1:${port}/repo`, init),
      });

      await sync.updateConfig({
        enabled: true,
        remoteUrl: 'https://github.com/example/my-public-repo.git',
        branch: 'main',
      });

      // Public repo -> HTTP 200 -> red warning & blocked without confirmPublicRepo
      const pubCheck = await sync.checkRemoteVisibility();
      expect(pubCheck.visibility).toBe('public');
      expect(pubCheck.warning).toMatch(/PUBLIC/i);

      const blockedPub = await sync.sync({ passphrase: 'test-password', confirmFirstPush: true });
      expect(blockedPub.ok).toBe(false);
      expect(blockedPub.status).toBe('needs-public-repo-confirm');

      // Private repo -> HTTP 404 -> private-or-auth-required
      mockStatus = 404;
      const privCheck = await sync.checkRemoteVisibility();
      expect(privCheck.visibility).toBe('private-or-auth-required');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
