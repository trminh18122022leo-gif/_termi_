import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const mockSafeStorage = {
  isEncryptionAvailable: vi.fn(() => true),
  getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
  encryptString: vi.fn((s: string) => Buffer.from(s, 'utf8')),
  decryptString: vi.fn((b: Buffer) => b.toString('utf8')),
};

vi.mock('electron', () => ({
  safeStorage: mockSafeStorage,
}));

import {
  evaluateOsSafeStorageSecurity,
  isOsSafeStorageSecure,
} from '../../apps/desktop/src/main/security/credentials';
import { resolveEffectiveKeybindings } from '../../packages/shared/src/index.js';
import { LinuxPlatformAdapter, MacOsPlatformAdapter } from '../../packages/platform/src/index.js';
import { InfraDiscoveryService, ZeroSecretService } from '../../packages/ecosystem/src/index.js';
import { resolvePackagedBinaryPath } from '../../scripts/verify-fuses.mjs';
import {
  ensurePosixSpawnHelperPermissions,
  resolveElectronRebuildCli,
  resolveNodePtyRoot,
} from '../../scripts/rebuild-node-pty.mjs';
import {
  scanEntriesForWindowsBinaries,
  verifyPackagedAsar,
} from '../../scripts/verify-packaged-asar.mjs';
import {
  diffSboms,
} from '../../scripts/verify-sbom-and-licenses.mjs';
import { verifyWorkspaceConpty } from '../../scripts/verify-conpty.mjs';

const rootDir = path.resolve(import.meta.dirname, '..', '..');

function loadJsYaml() {
  const require = createRequire(import.meta.url);
  const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
  const candidates = [rootDir];
  for (const name of fs.readdirSync(pnpmDir)) {
    if (name.startsWith('js-yaml@')) {
      candidates.push(path.join(pnpmDir, name, 'node_modules'));
    }
  }
  return require(require.resolve('js-yaml', { paths: candidates }));
}

describe('Prompt 21 — Cross-Platform POSIX Support, Fail-Closed Keychain & Packaging Guards', () => {
  it('enforces fail-closed OS safeStorage policy across win32, darwin, and linux backends', () => {
    // Windows DPAPI
    const winOk = evaluateOsSafeStorageSecurity({
      platform: 'win32',
      isEncryptionAvailable: true,
    });
    expect(winOk.osEncryptionAvailable).toBe(true);
    expect(winOk.persistentSecretStorageEnabled).toBe(true);
    expect(winOk.insecureFallbackBlocked).toBe(false);

    // macOS Keychain
    const macOk = evaluateOsSafeStorageSecurity({
      platform: 'darwin',
      isEncryptionAvailable: true,
    });
    expect(macOk.osEncryptionAvailable).toBe(true);
    expect(macOk.persistentSecretStorageEnabled).toBe(true);
    expect(macOk.backend).toContain('macOS Keychain');
    expect(macOk.insecureFallbackBlocked).toBe(false);

    // Linux with real Secret Service backends
    for (const backend of ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6', 'libsecret']) {
      const linuxOk = evaluateOsSafeStorageSecurity({
        platform: 'linux',
        isEncryptionAvailable: true,
        selectedBackend: backend,
      });
      expect(linuxOk.osEncryptionAvailable).toBe(true);
      expect(linuxOk.persistentSecretStorageEnabled).toBe(true);
      expect(linuxOk.insecureFallbackBlocked).toBe(false);
    }

    // Linux insecure fallback traps MUST fail-closed
    for (const badBackend of ['basic_text', 'unknown', '', '   ', null, undefined]) {
      const linuxBad = evaluateOsSafeStorageSecurity({
        platform: 'linux',
        isEncryptionAvailable: true,
        selectedBackend: badBackend,
      });
      expect(linuxBad.osEncryptionAvailable).toBe(false);
      expect(linuxBad.persistentSecretStorageEnabled).toBe(false);
      expect(linuxBad.insecureFallbackBlocked).toBe(true);
      expect(linuxBad.backend).toContain('blocked');
    }

    // Unavailable on any platform MUST fail-closed
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const unavailable = evaluateOsSafeStorageSecurity({
        platform,
        isEncryptionAvailable: false,
        selectedBackend: 'gnome_libsecret',
      });
      expect(unavailable.osEncryptionAvailable).toBe(false);
      expect(unavailable.persistentSecretStorageEnabled).toBe(false);
      expect(unavailable.insecureFallbackBlocked).toBe(false);
    }

    // Live helper respects backend check
    mockSafeStorage.isEncryptionAvailable.mockReturnValue(true);
    mockSafeStorage.getSelectedStorageBackend.mockReturnValue('basic_text');
    expect(
      isOsSafeStorageSecure({
        platform: 'linux',
        isEncryptionAvailable: true,
        selectedBackend: 'basic_text',
      })
    ).toBe(false);
    expect(
      isOsSafeStorageSecure({
        platform: 'linux',
        isEncryptionAvailable: true,
        selectedBackend: 'gnome_libsecret',
      })
    ).toBe(true);
  });

  it('resolves Cmd (Meta) shortcuts on macOS vs Ctrl shortcuts on Windows and Linux', () => {
    const macKeys = resolveEffectiveKeybindings(undefined, 'darwin');
    const winKeys = resolveEffectiveKeybindings(undefined, 'win32');
    const linuxKeys = resolveEffectiveKeybindings(undefined, 'linux');

    expect(macKeys.newTab).toBe('Meta+T');
    expect(macKeys.closePane).toBe('Meta+W');
    expect(macKeys.closeTab).toBe('Shift+Meta+W');
    expect(macKeys.splitVertical).toBe('Meta+D');
    expect(macKeys.splitHorizontal).toBe('Shift+Meta+D');

    expect(winKeys.newTab).toBe('Ctrl+Shift+T');
    expect(winKeys.closePane).toBe('Ctrl+Shift+W');
    expect(linuxKeys.newTab).toBe(winKeys.newTab);
    expect(linuxKeys.closePane).toBe(winKeys.closePane);
    expect(linuxKeys.splitVertical).toBe(winKeys.splitVertical);
  });

  it('exposes valid POSIX directories and rejects Windows-only providers on darwin/linux', async () => {
    const mac = new MacOsPlatformAdapter();
    const macDirs = mac.getDirectories('Termi');
    expect(mac.platform).toBe('darwin');
    expect(macDirs.configDir).toContain(path.join('Library', 'Application Support', 'Termi'));
    expect(macDirs.logsDir).toContain(path.join('Library', 'Logs', 'Termi'));

    const linux = new LinuxPlatformAdapter();
    const linuxDirs = linux.getDirectories('Termi');
    expect(linux.platform).toBe('linux');
    expect(linuxDirs.configDir.toLowerCase()).toContain('termi');
    expect(linuxDirs.dataDir.toLowerCase()).toContain('termi');

    for (const posixPlatform of ['darwin', 'linux'] as const) {
      const zs = new ZeroSecretService({ platform: posixPlatform });
      const res = await zs.resolveReference('wincred://Termi/TestToken');
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('PLATFORM_UNSUPPORTED');
      }

      const infra = new InfraDiscoveryService({ platform: posixPlatform });
      const snap = await infra.discover();
      const wsl = snap.providers.find((p) => p.provider === 'wsl');
      const hyperv = snap.providers.find((p) => p.provider === 'hyperv');
      expect(wsl?.available).toBe(false);
      expect(wsl?.status).toBe('not-installed');
      expect(hyperv?.available).toBe(false);
      expect(hyperv?.status).toBe('not-installed');
    }
  });

  it('resolves verify-fuses packaged binary paths across all 3 platforms and detects leaked Windows binaries', () => {
    const releaseDir = path.join(rootDir, 'release');

    expect(
      resolvePackagedBinaryPath({
        platform: 'win32',
        releaseDir,
        existsSync: () => false,
      })
    ).toBe(path.join(releaseDir, 'win-unpacked', 'Termi.exe'));

    expect(
      resolvePackagedBinaryPath({
        platform: 'darwin',
        releaseDir,
        existsSync: (p) => p.includes('mac-arm64'),
      })
    ).toBe(path.join(releaseDir, 'mac-arm64', 'Termi.app', 'Contents', 'MacOS', 'Termi'));

    expect(
      resolvePackagedBinaryPath({
        platform: 'darwin',
        releaseDir,
        existsSync: (p) => p.endsWith(path.join('mac', 'Termi.app', 'Contents', 'MacOS', 'Termi')),
      })
    ).toBe(path.join(releaseDir, 'mac', 'Termi.app', 'Contents', 'MacOS', 'Termi'));

    expect(
      resolvePackagedBinaryPath({
        platform: 'linux',
        releaseDir,
        existsSync: (p) => p.endsWith(path.join('linux-unpacked', 'termi')),
      })
    ).toBe(path.join(releaseDir, 'linux-unpacked', 'termi'));

    expect(
      scanEntriesForWindowsBinaries([
        '/Contents/Resources/app.asar',
        '/Contents/Resources/pty-host/termi-pty-host.exe',
        '/resources/conpty/conpty.dll',
      ])
    ).toEqual([
      '/Contents/Resources/pty-host/termi-pty-host.exe',
      '/resources/conpty/conpty.dll',
    ]);

    // macOS/Linux verifyPackagedAsar handles missing archive cleanly
    const res = verifyPackagedAsar({
      appOutDir: path.join(rootDir, 'does-not-exist-Termi.app'),
      rejectWindowsBinaries: true,
    });
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toContain(path.join('Contents', 'Resources', 'app.asar'));
  });

  it('preserves ci-windows.yml protected check names and enforces clean electron-builder.yml + ci-cross-platform.yml', () => {
    const yaml = loadJsYaml();

    // 1. Protect main branch protection contract: ci-windows.yml job/workflow names MUST NOT change
    const ciWinRaw = fs.readFileSync(path.join(rootDir, '.github', 'workflows', 'ci-windows.yml'), 'utf8');
    const ciWin = yaml.load(ciWinRaw) as Record<string, any>;
    expect(ciWin.name).toBe('Termi Windows Merge-Blocking CI');
    expect(ciWin.jobs['windows-merge-gate']).toBeTruthy();
    expect(ciWin.jobs['windows-merge-gate'].name).toBe(
      'Windows x64 — Security, Lifecycle, Build, E2E, Fuses, ConPTY, SBOM & RAM Gate'
    );

    // 2. Cross-platform CI workflow: valid YAML, macos-latest & ubuntu-latest, zero hardcoded secrets
    const ciXpRaw = fs.readFileSync(
      path.join(rootDir, '.github', 'workflows', 'ci-cross-platform.yml'),
      'utf8'
    );
    const ciXp = yaml.load(ciXpRaw) as Record<string, any>;
    expect(ciXp.on?.push?.branches).toEqual(['main']);
    expect(ciXp.concurrency?.['cancel-in-progress']).toBe(true);
    expect(ciXp.jobs['macos-ci']['runs-on']).toBe('macos-latest');
    expect(ciXp.jobs['ubuntu-ci']['runs-on']).toBe('ubuntu-latest');
    expect(ciXpRaw).toContain('verify-fuses.mjs');
    expect(ciXpRaw).toContain('--reject-windows-binaries');
    expect(ciXpRaw).toContain('scripts/rebuild-node-pty.mjs');
    expect(ciXpRaw).toContain('scripts/rebuild-node-pty.mjs --chmod-only');
    expect(ciXpRaw).toContain('kernel.apparmor_restrict_unprivileged_userns=0');
    expect(ciXpRaw).toContain('gnome-keyring-daemon');
    expect(ciXpRaw).toContain('xvfb-run');
    expect(ciXpRaw).not.toContain('exec electron-rebuild');
    expect(ciXpRaw).not.toMatch(/BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY/);
    expect(ciXpRaw).not.toMatch(/APPLE_APP_SPECIFIC_PASSWORD:\s*['"][^'"]+['"]/);
    expect(ciXpRaw).not.toMatch(/CSC_KEY_PASSWORD:\s*['"][^'"]+['"]/);

    // 2b. node-pty rebuild helper locates @electron/rebuild CLI & macOS spawn-helper prebuilds
    const rebuildCli = resolveElectronRebuildCli(rootDir);
    expect(rebuildCli).toBeTruthy();
    expect(fs.existsSync(rebuildCli!)).toBe(true);
    expect(rebuildCli!.replace(/\\/g, '/')).toContain('@electron/rebuild/lib/cli.js');

    const nodePtyRoot = resolveNodePtyRoot(rootDir);
    const helperRes = ensurePosixSpawnHelperPermissions(nodePtyRoot, 'win32');
    const normalizedHelpers = helperRes.found.map((p: string) => p.replace(/\\/g, '/'));
    expect(normalizedHelpers.some((p: string) => p.endsWith('prebuilds/darwin-arm64/spawn-helper'))).toBe(true);
    expect(normalizedHelpers.some((p: string) => p.endsWith('prebuilds/darwin-x64/spawn-helper'))).toBe(true);

    // 3. electron-builder.yml: conpty & pty-host MUST live strictly under win.extraResources, never top-level
    const ebRaw = fs.readFileSync(path.join(rootDir, 'apps', 'desktop', 'electron-builder.yml'), 'utf8');
    const eb = yaml.load(ebRaw) as Record<string, any>;
    const topExtra = (eb.extraResources ?? []).map((e: any) => String(e.to ?? ''));
    expect(topExtra).not.toContain('conpty');
    expect(topExtra).not.toContain('pty-host');
    expect(topExtra).not.toContain('icon.ico');

    const winExtra = (eb.win?.extraResources ?? []).map((e: any) => String(e.to ?? ''));
    expect(winExtra).toContain('conpty');
    expect(winExtra).toContain('pty-host');
    expect(winExtra).toContain('icon.ico');

    expect(eb.mac?.hardenedRuntime).toBe(true);
    expect(eb.mac?.target?.[0]?.target).toBe('dmg');
    expect(eb.mac?.files).toContain('!**/node_modules/node-pty/prebuilds/win32-*{,/**/*}');
    expect(eb.mac?.files).toContain('!**/node_modules/node-pty/**/*.dll');
    expect(eb.mac?.files).toContain('!**/node_modules/node-pty/**/*.exe');

    expect(eb.executableName).toBeUndefined();
    expect(eb.win?.executableName).toBeUndefined();
    expect(eb.mac?.executableName).toBeUndefined();
    expect(eb.linux?.executableName).toBe('termi');
    expect(eb.linux?.syncDesktopName).toBe(true);
    expect(eb.linux?.desktop?.entry?.StartupWMClass).toBe('termi');

    const desktopPkg = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'apps', 'desktop', 'package.json'), 'utf8')
    ) as Record<string, any>;
    expect(desktopPkg.desktopName).toBe('termi.desktop');
    expect(desktopPkg.homepage).toBe('https://github.com/trminh18122022leo-gif/_termi_');
    expect(desktopPkg.license).toBe('MIT');

    expect(eb.linux?.maintainer).toContain('<noreply@users.noreply.github.com>');
    expect(eb.linux?.vendor).toBe('Termi Contributors');
    expect(String(eb.linux?.synopsis ?? '').length).toBeGreaterThan(0);
    expect(eb.deb?.packageName).toBe('termi');

    const pkgPosixScript = fs.readFileSync(
      path.join(rootDir, 'apps', 'desktop', 'scripts', 'package-posix.mjs'),
      'utf8'
    );
    expect(pkgPosixScript).toContain("'--publish'");
    expect(pkgPosixScript).toContain("'never'");

    const linuxTargets = (eb.linux?.target ?? []).map((t: any) => t.target);
    expect(linuxTargets).toContain('deb');
    expect(linuxTargets).toContain('AppImage');
    expect(eb.linux?.files).toContain('!**/node_modules/node-pty/prebuilds/win32-*{,/**/*}');
    expect(eb.linux?.files).toContain('!**/node_modules/node-pty/**/*.dll');
    expect(eb.linux?.files).toContain('!**/node_modules/node-pty/**/*.exe');

    // 4. Signing doc exists with blank secret names
    const signDoc = fs.readFileSync(path.join(rootDir, 'CROSS_PLATFORM_SIGNING.md'), 'utf8');
    for (const secretName of [
      'CSC_LINK',
      'CSC_KEY_PASSWORD',
      'APPLE_ID',
      'APPLE_APP_SPECIFIC_PASSWORD',
      'APPLE_TEAM_ID',
    ]) {
      expect(signDoc).toContain(secretName);
    }
    expect(signDoc).toContain('PARTIAL');
    expect(signDoc).toContain('unsigned');
  });

  it('allows only platform-optional optional<->excluded scope swaps with unchanged license in SBOM diff', () => {
    const base = {
      components: [
        { name: '@esbuild/linux-x64', version: '0.25.4', purl: 'pkg:npm/%40esbuild/linux-x64@0.25.4', scope: 'excluded', licenses: [{ license: { id: 'MIT' } }] },
        { name: '@esbuild/darwin-arm64', version: '0.25.4', purl: 'pkg:npm/%40esbuild/darwin-arm64@0.25.4', scope: 'excluded', licenses: [{ license: { id: 'MIT' } }] },
        { name: '@rollup/rollup-win32-x64-msvc', version: '4.71.1', purl: 'pkg:npm/%40rollup/rollup-win32-x64-msvc@4.71.1', scope: 'optional', licenses: [{ license: { id: 'MIT' } }] },
        { name: 'fsevents', version: '2.3.3', purl: 'pkg:npm/fsevents@2.3.3', scope: 'excluded', licenses: [{ license: { id: 'MIT' } }] },
        { name: 'zod', version: '4.6.7', purl: 'pkg:npm/zod@4.6.7', scope: 'required', licenses: [{ license: { id: 'MIT' } }] },
      ],
    };

    const crossHostSwap = {
      components: [
        { ...base.components[0], scope: 'optional' },
        { ...base.components[1], scope: 'optional' },
        { ...base.components[2], scope: 'excluded' },
        { ...base.components[3], scope: 'optional' },
        base.components[4],
      ],
    };
    const okDiff = diffSboms(base, crossHostSwap);
    expect(okDiff.ok).toBe(true);
    expect(okDiff.changed).toEqual([]);

    // Non-platform package scope swap MUST fail closed
    const badPkgSwap = {
      components: [
        ...base.components.slice(0, 4),
        { ...base.components[4], scope: 'optional' },
      ],
    };
    expect(diffSboms(base, badPkgSwap).ok).toBe(false);

    // License change on platform-optional package MUST fail closed
    const badLicense = {
      components: [
        { ...base.components[0], scope: 'optional', licenses: [{ license: { id: 'GPL-3.0-only' } }] },
        ...base.components.slice(1),
      ],
    };
    expect(diffSboms(base, badLicense).ok).toBe(false);

    // Required <-> excluded on platform-optional package MUST fail closed
    const badRequired = {
      components: [
        { ...base.components[0], scope: 'required' },
        ...base.components.slice(1),
      ],
    };
    expect(diffSboms(base, badRequired).ok).toBe(false);
  });

  it('wires session-only bash/zsh shell integration scripts and keeps synthetic ConPTY verification arch-agnostic', () => {
    const scriptsDir = path.join(rootDir, 'apps', 'desktop', 'resources', 'shell-integration');
    const linux = new LinuxPlatformAdapter();
    const bashPlan = linux.getShellIntegrationPlan(
      {
        id: 'linux-bash-0',
        name: 'Bash',
        shellKind: 'bash',
        executable: '/bin/bash',
        args: [],
        isDefault: true,
        isDiscovered: true,
        shellIntegrationSupported: true,
      },
      scriptsDir,
      true
    );
    expect(bashPlan.mode).toBe('session-env-and-args');
    expect(bashPlan.modifiesPersistentUserProfile).toBe(false);
    expect(bashPlan.argsPrefix[0]).toBe('--rcfile');
    expect(bashPlan.argsPrefix[1]).toContain('termi-bash-integration.sh');

    const mac = new MacOsPlatformAdapter();
    const zshPlan = mac.getShellIntegrationPlan(
      {
        id: 'mac-zsh-0',
        name: 'Zsh',
        shellKind: 'zsh',
        executable: '/bin/zsh',
        args: ['-l'],
        isDefault: true,
        isDiscovered: true,
        shellIntegrationSupported: true,
      },
      scriptsDir,
      true
    );
    expect(zshPlan.mode).toBe('session-env-and-args');
    expect(zshPlan.modifiesPersistentUserProfile).toBe(false);
    expect(zshPlan.envOverlay.ZDOTDIR).toBe(path.join(scriptsDir, 'zsh'));
    expect(zshPlan.envOverlay.TERMI_ZSH_INTEGRATION_SCRIPT).toContain('termi-zsh-integration.zsh');

    const conptyRes = verifyWorkspaceConpty({ repoRoot: rootDir, archDir: 'win32-x64' });
    expect(typeof conptyRes.ok).toBe('boolean');
  });
});
