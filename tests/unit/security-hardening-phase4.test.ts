import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  GRAPHITE_GLASS_THEME,
  UserSettingsSchema,
  evaluateUpdateIntegrityPolicy,
  exportThemeToWindowsTerminalScheme,
  validateSafeExternalUrl,
  validateUpdateSourceUrl,
  verifyExpectedHexDigest,
} from '../../packages/shared/src/index.js';
import {
  ExecutionPolicyEngine,
  GitCenterService,
  SafeProcessRunner,
  SshManagerService,
  ToolStoreService,
  WorkspaceInspectorService,
  parseLinuxSsPorts,
  parseUnixLsofPorts,
} from '../../packages/ecosystem/src/index.js';

describe('Termi Phase 4 & Final Audit — Security Hardening, Update Integrity, i18n & Cross-Platform Parsers', () => {
  it('strictly disables auto-update on development, unsigned-rc, MSIX Store, and package-manager channels', () => {
    const dev = evaluateUpdateIntegrityPolicy({ isPackaged: false, isSignedBuild: false });
    expect(dev.channel).toBe('development');
    expect(dev.autoUpdateEnabled).toBe(false);

    const unsignedRc = evaluateUpdateIntegrityPolicy({ isPackaged: true, isSignedBuild: false });
    expect(unsignedRc.channel).toBe('unsigned-rc');
    expect(unsignedRc.autoUpdateEnabled).toBe(false);
    expect(unsignedRc.requiresSignedRelease).toBe(true);

    const msix = evaluateUpdateIntegrityPolicy({
      isPackaged: true,
      isSignedBuild: true,
      isWindowsStore: true,
    });
    expect(msix.channel).toBe('msix-store');
    expect(msix.autoUpdateEnabled).toBe(false);

    const pkgMgr = evaluateUpdateIntegrityPolicy({
      isPackaged: true,
      isSignedBuild: true,
      isPackageManagerManaged: true,
    });
    expect(pkgMgr.channel).toBe('package-manager');
    expect(pkgMgr.autoUpdateEnabled).toBe(false);

    const signed = evaluateUpdateIntegrityPolicy({ isPackaged: true, isSignedBuild: true });
    expect(signed.channel).toBe('signed-release');
    expect(signed.userControlled).toBe(true);
    expect(signed.autoUpdateEnabled).toBe(true);

    const msixChannel = evaluateUpdateIntegrityPolicy({
      isPackaged: true,
      isSignedBuild: true,
      releaseChannel: 'msix-store',
    });
    expect(msixChannel.channel).toBe('msix-store');
    expect(msixChannel.autoUpdateEnabled).toBe(false);
  });

  it('enforces HTTPS allowlisted origins and constant-time digest verification for updates', () => {
    expect(
      validateUpdateSourceUrl('https://github.com/termi-dev/termi/releases/download/v0.1.0/Termi.exe').ok
    ).toBe(true);
    expect(validateUpdateSourceUrl('http://github.com/termi-dev/termi/releases/v0.1.0').ok).toBe(false);
    expect(validateUpdateSourceUrl('https://evil.example.com/Termi.exe').ok).toBe(false);
    expect(validateUpdateSourceUrl('file:///C:/Windows/System32/calc.exe').ok).toBe(false);
    expect(validateUpdateSourceUrl('not-a-url').ok).toBe(false);

    const validSha256 = 'a'.repeat(64);
    const wrongSha256 = 'a'.repeat(63) + 'b';
    expect(verifyExpectedHexDigest(validSha256, validSha256.toUpperCase())).toBe(true);
    expect(verifyExpectedHexDigest(validSha256, wrongSha256)).toBe(false);
    expect(verifyExpectedHexDigest('short', 'short')).toBe(false);
    expect(verifyExpectedHexDigest('z'.repeat(64), 'z'.repeat(64))).toBe(false);
  });

  it('blocks malicious terminal hyperlink schemes and validates EN/VI locale schemas', () => {
    expect(validateSafeExternalUrl('https://github.com/xtermjs/xterm.js').ok).toBe(true);
    expect(validateSafeExternalUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateSafeExternalUrl('file:///etc/passwd').ok).toBe(false);
    expect(validateSafeExternalUrl('ms-msdt:/id').ok).toBe(false);
    expect(validateSafeExternalUrl('data:text/html,<script>alert(1)</script>').ok).toBe(false);

    expect(DEFAULT_USER_SETTINGS.locale).toBe('en');
    expect(UserSettingsSchema.parse({ ...DEFAULT_USER_SETTINGS, locale: 'vi' }).locale).toBe('vi');
    expect(() =>
      UserSettingsSchema.parse({ ...DEFAULT_USER_SETTINGS, locale: 'xx-invalid' })
    ).toThrow();
  });

  it('generates a read-only Windows Terminal color scheme JSON without touching disk', () => {
    const json = exportThemeToWindowsTerminalScheme(GRAPHITE_GLASS_THEME);
    const parsed = JSON.parse(json) as Record<string, string>;
    expect(parsed.name).toBe('Termi — Graphite Glass');
    expect(parsed.background).toBe(GRAPHITE_GLASS_THEME.terminal.background);
    expect(parsed.foreground).toBe(GRAPHITE_GLASS_THEME.terminal.foreground);
    expect(parsed.cursorColor).toBe(GRAPHITE_GLASS_THEME.terminal.cursor);
    expect(parsed.red).toBe(GRAPHITE_GLASS_THEME.terminal.ansi.red);
    expect(parsed.brightBlue).toBe(GRAPHITE_GLASS_THEME.terminal.ansi.brightBlue);
  });

  it('audit regression: blocks expanded secret files & symlink escapes, and parses macOS/Linux port tables', async () => {
    const policy = new ExecutionPolicyEngine();
    const runner = new SafeProcessRunner(policy);
    const inspector = new WorkspaceInspectorService(runner);

    const outerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-audit-ws-'));
    const wsDir = path.join(outerDir, 'project');
    const outsideFile = path.join(outerDir, 'outside.txt');
    fs.mkdirSync(wsDir);
    fs.writeFileSync(outsideFile, 'OUTSIDE_SECRET_DATA', 'utf8');
    fs.writeFileSync(path.join(wsDir, '.npmrc'), '//registry.npmjs.org/:_authToken=secret', 'utf8');
    fs.writeFileSync(path.join(wsDir, 'credentials.json'), '{"client_secret":"abc"}', 'utf8');
    fs.writeFileSync(path.join(wsDir, 'id_ecdsa'), 'PRIVATE KEY', 'utf8');
    fs.writeFileSync(path.join(wsDir, 'readme.md'), '# Hello Termi', 'utf8');

    try {
      expect((await inspector.previewFile(wsDir, '.npmrc')).ok).toBe(false);
      expect((await inspector.previewFile(wsDir, 'credentials.json')).ok).toBe(false);
      expect((await inspector.previewFile(wsDir, 'id_ecdsa')).ok).toBe(false);
      expect((await inspector.previewFile(wsDir, 'readme.md')).ok).toBe(true);

      // Test symlink escape blocking if OS permissions allow creating symlinks
      const linkPath = path.join(wsDir, 'escape-link.txt');
      let symlinkCreated = false;
      try {
        fs.symlinkSync(outsideFile, linkPath);
        symlinkCreated = true;
      } catch {
        // Non-elevated Windows without Developer Mode may forbid file symlinks; skip assertion cleanly
      }
      if (symlinkCreated) {
        const res = await inspector.previewFile(wsDir, 'escape-link.txt');
        expect(res.ok).toBe(false);
        expect(res.error).toMatch(/Blocked/i);
      }
    } finally {
      fs.rmSync(outerDir, { recursive: true, force: true });
    }

    // Verify macOS lsof & Linux ss parsers
    const macPorts = parseUnixLsofPorts(
      'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nnode 4321 dev 22u IPv4 0x1 0t0 TCP 127.0.0.1:5173 (LISTEN)\n'
    );
    expect(macPorts).toEqual([
      { pid: 4321, protocol: 'TCP', localAddress: '127.0.0.1', port: 5173, state: 'LISTENING' },
    ]);

    const linuxPorts = parseLinuxSsPorts(
      'State Recv-Q Send-Q Local Address:Port Peer Address:Port Process\nLISTEN 0 511 127.0.0.1:8080 0.0.0.0:* users:(("node",pid=9876,fd=19))\n'
    );
    expect(linuxPorts).toEqual([
      { pid: 9876, protocol: 'TCP', localAddress: '127.0.0.1', port: 8080, state: 'LISTENING' },
    ]);
  });

  it('audit regression: blocks SSH keyname traversal/flags, Git signing flag injection, and invalid package IDs', async () => {
    const policy = new ExecutionPolicyEngine();
    const runner = new SafeProcessRunner(policy);
    const ssh = new SshManagerService(policy, runner);
    const git = new GitCenterService(policy, runner);
    const tools = new ToolStoreService(policy, runner);

    expect(ssh.createGenerateKeyApproval({ keyName: '..', comment: 'x' }).ok).toBe(false);
    expect(ssh.createGenerateKeyApproval({ keyName: '-oProxyCommand=x', comment: 'x' }).ok).toBe(false);
    expect(
      (await ssh.executeApprovedKeygen({ keyName: '..', comment: 'x', approvalToken: 'fake-token-1234' })).ok
    ).toBe(false);

    expect(
      git.createLocalSigningConfigApproval({
        repoRoot: process.cwd(),
        format: 'openpgp',
        signingKey: '--global',
        enableCommitSigning: true,
      }).ok
    ).toBe(false);

    expect(
      (
        await tools.createPackageOperationApproval({
          managerId: 'winget',
          operation: 'install',
          packageId: '../evil',
          cwd: process.cwd(),
        })
      ).ok
    ).toBe(false);
    expect(
      (
        await tools.executeApprovedPackageOperation({
          managerId: 'winget',
          operation: 'install',
          packageId: '../evil',
          cwd: process.cwd(),
          approvalToken: 'fake-token-1234',
        })
      ).ok
    ).toBe(false);
  });
});
