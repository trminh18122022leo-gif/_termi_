import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildSshConnectArgs,
  parseCsvHostsImport,
  parseKnownHostsImport,
  parseMobaXtermImport,
  parsePuttyRegImport,
  parsePuttyRegQueryOutput,
  parseSshConfigImport,
  resolveEffectiveHostConfig,
  wouldCreateGroupCycle,
} from '../../packages/shared/src/index.js';
import {
  buildFido2KeygenArgs,
  ConnectionVaultService,
  inspectSshCertificate,
  parseSshKeygenCertOutput,
  probeWindowsFido2Support,
  SessionLogService,
  type SecretProtectorAdapter,
} from '../../packages/ecosystem/src/index.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function makeTestAesProtector(): SecretProtectorAdapter {
  const key = crypto.randomBytes(32);
  return {
    isAvailable: () => true,
    getBackendName: () => 'test-aes-256-gcm',
    encrypt: (plaintext: string) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, ct]);
    },
    decrypt: (buf: Buffer) => {
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const ct = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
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

function readAllFilesInDir(dir: string): string {
  if (!fs.existsSync(dir)) return '';
  let combined = '';
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      combined += readAllFilesInDir(full);
    } else {
      combined += fs.readFileSync(full, 'utf8') + '\n';
    }
  }
  return combined;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient Windows handle release delay
    }
  }
});

describe('Connection Vault: nested groups, cycle guard, identity propagation & migration', () => {
  it('inherits defaults across 3-level nested groups with host overrides and blocks cycles', () => {
    const dir = makeTempDir('termi-vault-tree-');
    const vault = new ConnectionVaultService(dir, makeTestAesProtector(), { autoMigrate: false });

    const idOps = vault.upsertIdentity({
      name: 'ops-key',
      username: 'ubuntu',
      authType: 'private-key',
      privateKeyPath: 'C:\\keys\\ops_ed25519',
      passphrase: 'InitialPassphrase123',
    });
    expect(idOps.ok).toBe(true);
    if (!idOps.ok) return;

    const gCorp = vault.upsertGroup({
      name: 'Corp',
      defaults: {
        protocol: 'ssh',
        proxyJump: 'bastion.corp.local',
        env: { CORP_ENV: '1', SHARED: 'corp' },
        themeId: 'graphite-glass',
        tag: 'dev',
      },
    });
    expect(gCorp.ok).toBe(true);
    if (!gCorp.ok) return;

    const gCloud = vault.upsertGroup({
      name: 'Cloud',
      parentId: gCorp.data.id,
      defaults: {
        identityId: idOps.data.id,
        startupSnippet: 'cd /srv/app',
        env: { SHARED: 'cloud' },
        tag: 'staging',
      },
    });
    expect(gCloud.ok).toBe(true);
    if (!gCloud.ok) return;

    const gProd = vault.upsertGroup({
      name: 'Prod',
      parentId: gCloud.data.id,
      defaults: { tag: 'prod' },
    });
    expect(gProd.ok).toBe(true);
    if (!gProd.ok) return;

    // Cycle prevention (self-parent and ancestor cycle)
    expect(wouldCreateGroupCycle(gCorp.data.id, gCorp.data.id, vault.getState().groups)).toBe(true);
    expect(wouldCreateGroupCycle(gCorp.data.id, gProd.data.id, vault.getState().groups)).toBe(true);
    const badCycle = vault.upsertGroup({
      id: gCorp.data.id,
      name: 'Corp',
      parentId: gProd.data.id,
    });
    expect(badCycle.ok).toBe(false);
    if (!badCycle.ok) expect(badCycle.code).toBe('GROUP_CYCLE_DETECTED');

    const h1 = vault.upsertHost({
      name: 'api-prod-1',
      hostName: '10.0.1.10',
      groupId: gProd.data.id,
      env: { HOST_ROLE: 'api' },
    });
    const h2 = vault.upsertHost({
      name: 'api-prod-2',
      hostName: '10.0.1.11',
      groupId: gProd.data.id,
      user: 'override-admin',
      tag: 'staging',
    });
    expect(h1.ok && h2.ok).toBe(true);
    if (!h1.ok || !h2.ok) return;

    const r1 = vault.resolveHost(h1.data.id);
    const r2 = vault.resolveHost(h2.data.id);
    expect(r1.ok && r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;

    expect(r1.data.proxyJump).toBe('bastion.corp.local');
    expect(r1.data.startupSnippet).toBe('cd /srv/app');
    expect(r1.data.themeId).toBe('graphite-glass');
    expect(r1.data.tag).toBe('prod');
    expect(r1.data.user).toBe('ubuntu');
    expect(r1.data.privateKeyPath).toBe('C:\\keys\\ops_ed25519');
    expect(r1.data.env).toEqual({ CORP_ENV: '1', SHARED: 'cloud', HOST_ROLE: 'api' });
    expect(r1.data.inheritedGroupNames).toEqual(['Corp', 'Cloud', 'Prod']);

    expect(r2.data.user).toBe('override-admin');
    expect(r2.data.tag).toBe('staging');
    expect(r2.data.fieldSources.user).toBe('host');

    // Update single Identity -> propagates automatically to every linked Host
    const updatedId = vault.upsertIdentity({
      id: idOps.data.id,
      name: 'ops-key',
      username: 'deployer',
      authType: 'private-key',
      privateKeyPath: 'C:\\keys\\ops_v2_ed25519',
      passphrase: 'RotatedPassphrase999',
    });
    expect(updatedId.ok).toBe(true);

    const r1After = vault.resolveHost(h1.data.id);
    const r2After = vault.resolveHost(h2.data.id);
    expect(r1After.ok && r2After.ok).toBe(true);
    if (!r1After.ok || !r2After.ok) return;
    expect(r1After.data.user).toBe('deployer');
    expect(r1After.data.privateKeyPath).toBe('C:\\keys\\ops_v2_ed25519');
    // Host 2 explicitly overrode username, so user stays override-admin while key updates!
    expect(r2After.data.user).toBe('override-admin');
    expect(r2After.data.privateKeyPath).toBe('C:\\keys\\ops_v2_ed25519');

    // Also guard pure resolver against manually corrupted cycle data
    const cyclicGroups = [
      { id: 'a', name: 'A', parentId: 'b', defaults: {}, createdAt: '', updatedAt: '' },
      { id: 'b', name: 'B', parentId: 'a', defaults: {}, createdAt: '', updatedAt: '' },
    ];
    const resolvedCyclic = resolveEffectiveHostConfig(
      {
        id: 'h',
        name: 'h',
        hostName: '127.0.0.1',
        port: 22,
        groupId: 'a',
        identityId: null,
        source: 'manual',
        createdAt: '',
        updatedAt: '',
      },
      cyclicGroups,
      []
    );
    expect(resolvedCyclic.cycleDetected).toBe(true);
  });

  it('migrates legacy JSON hosts and ~/.ssh/config idempotently without losing hosts', () => {
    const dir = makeTempDir('termi-vault-migrate-');
    const legacyJson = path.join(dir, 'legacy-hosts.json');
    fs.writeFileSync(
      legacyJson,
      JSON.stringify([
        { name: 'legacy-db', hostName: '10.1.0.5', port: 5432, user: 'dba', folder: 'Infra/DB', tag: 'prod' },
      ]),
      'utf8'
    );
    const sshCfg = path.join(dir, 'ssh_config');
    fs.writeFileSync(
      sshCfg,
      `
# @termi-tag staging
# @termi-folder Cloud/Web
# @termi-tmux true
Host web-stage
  HostName web.stage.internal
  User deploy
  Port 2222
  IdentityFile ~/.ssh/id_ed25519

Host *
  ServerAliveInterval 60
`,
      'utf8'
    );

    const vault = new ConnectionVaultService(dir, makeTestAesProtector(), {
      legacyHostsPath: legacyJson,
      sshConfigPath: sshCfg,
    });
    const st1 = vault.getState();
    expect(st1.hosts.map((h) => h.name).sort()).toEqual(['legacy-db', 'web-stage']);
    expect(st1.groups.map((g) => g.name).sort()).toEqual(['Cloud', 'DB', 'Infra', 'Web']);

    // Idempotent re-run must not duplicate hosts
    const again = vault.migrateLegacyData();
    expect(again.migratedHosts).toBe(0);
    expect(vault.getState().hosts.length).toBe(2);
  });
});

describe('Fail-closed OS safeStorage Keychain', () => {
  it('refuses to save secrets when safeStorage is unavailable and writes 0 secret bytes to disk', () => {
    const dir = makeTempDir('termi-vault-failclosed-');
    const vault = new ConnectionVaultService(dir, makeUnavailableProtector(), { autoMigrate: false });

    const samplePass = 'TOP_SECRET_PASSWORD_NEVER_ON_DISK_771!';
    const samplePhrase = 'TOP_SECRET_PASSPHRASE_882!';
    const sampleKey = '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRETKEYBODY993\n-----END OPENSSH PRIVATE KEY-----';

    const res = vault.upsertIdentity({
      name: 'blocked-id',
      username: 'root',
      authType: 'password',
      password: samplePass,
      passphrase: samplePhrase,
      privateKeyContent: sampleKey,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('SAFE_STORAGE_UNAVAILABLE');
    expect(vault.getState().identities.length).toBe(0);

    const dump = readAllFilesInDir(dir);
    expect(dump).not.toContain(samplePass);
    expect(dump).not.toContain(samplePhrase);
    expect(dump).not.toContain('SECRETKEYBODY993');
  });

  it('separates metadata JSON from encrypted secrets binary when safeStorage is active', () => {
    const dir = makeTempDir('termi-vault-encrypted-');
    const protector = makeTestAesProtector();
    const vault = new ConnectionVaultService(dir, protector, { autoMigrate: false });

    const samplePass = 'VAULT_ENCRYPTED_PASSWORD_442!';
    const saved = vault.upsertIdentity({
      name: 'enc-id',
      username: 'alice',
      authType: 'password',
      password: samplePass,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const metaRaw = fs.readFileSync(path.join(dir, 'connections-vault.json'), 'utf8');
    expect(metaRaw).not.toContain(samplePass);
    const binRaw = fs.readFileSync(path.join(dir, 'connections-secrets.bin'), 'utf8');
    expect(binRaw).not.toContain(samplePass);

    const loaded = vault.getIdentitySecret(saved.data.id);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.data?.password).toBe(samplePass);
  });
});

describe('Multi-format host importers & injection guards', () => {
  it('parses ~/.ssh/config with Include, wildcard skip, malicious input rejection, and known_hosts', () => {
    const res = parseSshConfigImport(
      `
Include conf.d/extra.conf
Host *
  ServerAliveInterval 30
Host prod-api
  HostName api.example.com
  User ops
  Port 2200
  IdentityFile ~/.ssh/id_ed25519
  CertificateFile ~/.ssh/id_ed25519-cert.pub
  ProxyJump bastion.example.com
Host evil-host
  HostName "10.0.0.1; calc.exe"
Host evil-path
  HostName 10.0.0.2
  IdentityFile ../../../etc/passwd
`,
      {
        resolveInclude: () => [
          {
            path: 'conf.d/extra.conf',
            content: 'Host inc-worker\n  HostName 10.0.9.9\n  User worker\n',
          },
        ],
      }
    );

    expect(res.valid.map((v) => v.name).sort()).toEqual(['inc-worker', 'prod-api']);
    expect(res.skipped.some((s) => s.reason === 'wildcard_host_skipped')).toBe(true);
    expect(res.skipped.some((s) => s.raw.includes('evil-host'))).toBe(true);
    expect(res.skipped.some((s) => s.raw.includes('evil-path') && s.reason === 'unsafe_path_traversal')).toBe(true);

    const kh = parseKnownHostsImport(
      `# comment\ngithub.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\nbad line\n`
    );
    expect(kh.knownHosts.length).toBe(1);
    expect(kh.knownHosts[0].host).toBe('github.com');
    expect(kh.skipped.length).toBe(1);
  });

  it('parses PuTTY .reg export and reg.exe query stdout (read-only)', () => {
    const regContent = `Windows Registry Editor Version 5.00

[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings]
"HostName"=""
"Protocol"="ssh"

[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Prod%20Bastion]
"HostName"="bastion.example.org"
"UserName"="admin"
"PortNumber"=dword:000008ae
"PublicKeyFile"="C:\\\\Keys\\\\bastion.ppk"
"Protocol"="ssh"

[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\ComPort]
"HostName"="COM3"
"Protocol"="serial"
`;
    const parsed = parsePuttyRegImport(regContent);
    expect(parsed.valid.length).toBe(1);
    expect(parsed.valid[0].name).toBe('Prod Bastion');
    expect(parsed.valid[0].port).toBe(2222);
    expect(parsed.valid[0].identityFile).toBe('C:\\Keys\\bastion.ppk');
    expect(parsed.skipped.some((s) => s.reason === 'putty_default_session_skipped')).toBe(true);
    expect(parsed.skipped.some((s) => s.reason === 'unsupported_protocol_skipped')).toBe(true);

    const queryOut = `
HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Stage%20Box
    HostName    REG_SZ    stage.example.org
    UserName    REG_SZ    deploy
    PortNumber    REG_DWORD    0x16
    Protocol    REG_SZ    ssh
`;
    const qParsed = parsePuttyRegQueryOutput(queryOut);
    expect(qParsed.valid.length).toBe(1);
    expect(qParsed.valid[0].name).toBe('Stage Box');
    expect(qParsed.valid[0].port).toBe(22);
  });

  it('parses MobaXterm .mobaconf / .mxtsession INI entries and skips non-SSH types', () => {
    const moba = `[Bookmarks]
SubRep=Cloud\\Prod
ImgNum=41
Web-01=#109#0%10.20.30.40%2222%ubuntu%%-1%-1%%%%%0%0%0%%%0%0%0%0%0%0%0%0%0
Win-RDP=#91#4%10.20.30.50%3389%admin%%0
`;
    const res = parseMobaXtermImport(moba);
    expect(res.valid.length).toBe(1);
    expect(res.valid[0].name).toBe('Web-01');
    expect(res.valid[0].groupPath).toBe('Cloud/Prod');
    expect(res.valid[0].port).toBe(2222);
    expect(res.skipped.some((s) => s.reason === 'unsupported_protocol_skipped')).toBe(true);
  });

  it('parses RFC 4180 CSV with CRLF, quoted fields, and blocks formula/shell injection', () => {
    const csv =
      'name,hostname,port,user,group,tag,proxy_jump\r\n' +
      '"App, EU",app-eu.internal,22,deploy,"EU/Prod",prod,bastion.eu\r\n' +
      'bad-formula,=CMD|calc,22,user,Lab,dev,\r\n' +
      'bad-cmd,10.0.0.9;rm -rf /,22,user,Lab,dev,\r\n' +
      'missing-host,,22,user,Lab,dev,\r\n';
    const res = parseCsvHostsImport(csv);
    expect(res.valid.length).toBe(1);
    expect(res.valid[0].name).toBe('App, EU');
    expect(res.valid[0].groupPath).toBe('EU/Prod');
    expect(res.skipped.length).toBe(3);
  });
});

describe('FIDO2 & SSH Certificates (real Windows OpenSSH integration)', () => {
  it('builds safe array args for FIDO2 keys & SSH Certificates and rejects unsafe paths', () => {
    const args = buildSshConnectArgs({
      host: 'prod-box',
      hostName: '10.0.2.5',
      user: 'alice',
      port: '2222',
      fido2KeyPath: 'C:\\Users\\alice\\.ssh\\id_ed25519_sk',
      certificateFile: 'C:\\Users\\alice\\.ssh\\id_ed25519_sk-cert.pub',
    });
    expect(args).toContain('-i');
    expect(args).toContain('C:\\Users\\alice\\.ssh\\id_ed25519_sk');
    expect(args).toContain('CertificateFile=C:\\Users\\alice\\.ssh\\id_ed25519_sk-cert.pub');

    expect(() =>
      buildSshConnectArgs({
        host: 'prod-box',
        certificateFile: '..\\evil-cert.pub',
      })
    ).toThrow();
    expect(() =>
      buildSshConnectArgs({
        host: 'prod-box',
        fido2KeyPath: '-oProxyCommand=evil',
      })
    ).toThrow();

    const kg = buildFido2KeygenArgs({
      algorithm: 'ed25519-sk',
      outputPath: path.join(os.tmpdir(), 'test_sk_key'),
      resident: true,
      verifyRequired: true,
      comment: 'termi-fido2',
    });
    expect(kg.ok).toBe(true);
    if (kg.ok) {
      expect(kg.args).toContain('ed25519-sk');
      expect(kg.args).toContain('resident');
      expect(kg.args).toContain('verify-required');
    }
  });

  it('probes real Windows OpenSSH FIDO2/WebAuthn support honestly', () => {
    const cap = probeWindowsFido2Support();
    expect(cap.physicalKeyTestStatus).toBe('unverified-no-hardware');
    if (process.platform === 'win32' && cap.sshInstalled) {
      expect(cap.sshVersion).toMatch(/OpenSSH/i);
      expect(cap.supportsSkEd25519).toBe(true);
      expect(cap.supportsCertificates).toBe(true);
    }
  });

  it('signs and inspects real SSH user certificates via ssh-keygen -L -f', () => {
    const dir = makeTempDir('termi-ssh-cert-');
    const caKey = path.join(dir, 'ca_ed25519');
    const userKey = path.join(dir, 'user_ed25519');
    const keygenBin =
      process.platform === 'win32' &&
      fs.existsSync('C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe')
        ? 'C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe'
        : 'ssh-keygen';

    execFileSync(keygenBin, ['-t', 'ed25519', '-N', '', '-f', caKey, '-C', 'test-ca'], { windowsHide: true });
    execFileSync(keygenBin, ['-t', 'ed25519', '-N', '', '-f', userKey, '-C', 'alice'], { windowsHide: true });

    // Sign expiring-soon certificate (+5 days)
    execFileSync(
      keygenBin,
      ['-s', caKey, '-I', 'alice-cert-soon', '-n', 'alice,deploy', '-V', '-1d:+5d', `${userKey}.pub`],
      { windowsHide: true }
    );
    const soonInfo = inspectSshCertificate(`${userKey}-cert.pub`);
    expect(soonInfo.valid).toBe(true);
    expect(soonInfo.keyId).toBe('alice-cert-soon');
    expect(soonInfo.principals).toEqual(['alice', 'deploy']);
    expect(soonInfo.status).toBe('expiring-soon');

    // Also test expired parser status deterministically
    const expiredParsed = parseSshKeygenCertOutput(
      `user_ed25519-cert.pub:
        Type: ssh-ed25519-cert-v01@openssh.com user certificate
        Key ID: "expired-id"
        Serial: 42
        Valid: from 2020-01-01T00:00:00 to 2020-01-02T00:00:00
        Principals:
                ops
        Extensions:
                permit-pty
`,
      'fake-expired-cert.pub',
      Date.parse('2026-06-01T00:00:00Z')
    );
    expect(expiredParsed.status).toBe('expired');
    expect(expiredParsed.principals).toEqual(['ops']);
    expect(expiredParsed.serial).toBe('42');
  });
});

describe('Local Session Logs: redaction, AES-256-GCM at rest, bookmarks, search & retention', () => {
  it('scrubs PEM blocks (even split across chunks), tokens, sudo/interactive passwords, and URL credentials BEFORE disk write', () => {
    const dir = makeTempDir('termi-logs-redact-');
    const svc = new SessionLogService(dir, makeTestAesProtector());
    const started = svc.startSessionLog('sess-1', 'host-1', 'prod-web');
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const secrets = [
      'ghp_AlphaBetaGammaDelta1234567890abcd',
      'AKIAIOSFODNN7EXAMPLE',
      'sk-proj-OpenAiSecretValue1234567890',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
      'Bearer SuperBearerSecretToken999',
      'tmcp_InternalMcpTokenSecret12345',
      'SuperSecretSudoPass99!',
      'MySshPassWord777',
      'DbSecretPass42',
      'CliFlagSecret88',
      'FAKE_PEM_BODY_NEVER_ON_DISK_XYZ',
    ];

    // Feed secrets split across streaming chunks
    svc.appendSessionOutput('sess-1', 'BENIGN_LOG_LINE_HELLO\r\n');
    svc.appendSessionOutput('sess-1', `token=${secrets[0]}\r\naws=${secrets[1]}\r\nopenai=${secrets[2]}\r\n`);
    svc.appendSessionOutput('sess-1', `jwt=${secrets[3]}\r\nAuthorization: ${secrets[4]}\r\n${secrets[5]}\r\n`);
    svc.appendSessionOutput('sess-1', `[sudo] password for admin: ${secrets[6]}\r\n`);
    svc.appendSessionOutput('sess-1', `Password: ${secrets[7]}\r\n`);
    svc.appendSessionOutput('sess-1', `psql postgres://alice:${secrets[8]}@db.internal:5432/app\r\n`);
    svc.appendSessionOutput('sess-1', `sshpass -p ${secrets[9]} ssh host\r\n`);
    svc.appendSessionOutput('sess-1', '-----BEGIN OPENSSH PRIVATE KEY-----\n');
    svc.appendSessionOutput('sess-1', `${secrets[10]}\n`);
    svc.appendSessionOutput('sess-1', '-----END OPENSSH PRIVATE KEY-----\n');
    svc.appendSessionOutput('sess-1', 'BENIGN_END_MARKER\r\n');
    svc.stopSessionLog('sess-1');

    const rawDisk = readAllFilesInDir(path.join(dir, 'session-logs'));
    for (const s of secrets) {
      expect(rawDisk).not.toContain(s);
    }
    expect(rawDisk).toContain('BENIGN_LOG_LINE_HELLO');
    expect(rawDisk).toContain('BENIGN_END_MARKER');
    expect(rawDisk).toContain('[REDACTED_PRIVATE_KEY]');

    const search = svc.searchLogs('BENIGN_END_MARKER');
    expect(search.matches.length).toBe(1);
    const bm = svc.addBookmark({
      logId: started.data.id,
      lineNumber: search.matches[0].lineNumber,
      label: 'deploy-end',
    });
    expect(bm.ok).toBe(true);
    if (bm.ok) expect(svc.removeBookmark(bm.data.id)).toBe(true);
  });

  it('enforces fail-closed AES-256-GCM encryption at rest and retention/purge policies', () => {
    const dirFail = makeTempDir('termi-logs-failclosed-');
    const failSvc = new SessionLogService(dirFail, makeUnavailableProtector());
    const refused = failSvc.updateConfig({ encryptAtRest: true });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.code).toBe('SAFE_STORAGE_UNAVAILABLE');

    const dirEnc = makeTempDir('termi-logs-enc-');
    const encSvc = new SessionLogService(dirEnc, makeTestAesProtector());
    expect(encSvc.updateConfig({ encryptAtRest: true, retentionDays: 7, maxTotalMb: 1 }).ok).toBe(true);

    const started = encSvc.startSessionLog('sess-enc', 'host-enc', 'enc-box');
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    encSvc.appendSessionOutput('sess-enc', 'ENCRYPTED_PLAIN_MARKER_2026\r\n');
    encSvc.stopSessionLog('sess-enc');

    // Disk file must be AES-256-GCM ciphertext (plaintext marker absent!)
    const diskPath = path.join(dirEnc, 'session-logs', started.data.fileName);
    expect(diskPath.endsWith('.log.enc')).toBe(true);
    const diskRaw = fs.readFileSync(diskPath, 'utf8');
    expect(diskRaw).not.toContain('ENCRYPTED_PLAIN_MARKER_2026');

    // Read & search decrypt transparently
    const readRes = encSvc.readLog(started.data.id);
    expect(readRes.ok).toBe(true);
    if (readRes.ok) {
      expect(readRes.data.lines[0]?.text).toBe('ENCRYPTED_PLAIN_MARKER_2026');
    }
    const searchRes = encSvc.searchLogs('ENCRYPTED_PLAIN_MARKER_2026');
    expect(searchRes.matches.length).toBe(1);

    // Purge cleans disk file
    const cleared = encSvc.clearLogs('host-enc');
    expect(cleared.deletedLogCount).toBe(1);
    expect(fs.existsSync(diskPath)).toBe(false);
  });
});
