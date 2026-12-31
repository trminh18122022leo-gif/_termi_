import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isAuthorizedIpcOrigin,
  resolveStartupRuntimeFlags,
  resolveWindowSecurityPolicy,
  sanitizeLoopbackDevServerUrl,
} from '../../apps/desktop/src/main/startup-flags.js';

describe('Prompt 22 Audit Remediation — Packaged Security Lockdown (SEC-01 / SEC-02 / SEC-03)', () => {
  it('ignores ALL dev/test/benchmark CLI flags and env hooks when isPackaged === true', () => {
    const flags = resolveStartupRuntimeFlags({
      isPackaged: true,
      argv: [
        'Termi.exe',
        '--termi-low-memory',
        '--termi-wasm-engine',
        '--termi-no-hidden-suspend',
      ],
      env: {
        TERMI_DEV_SERVER_URL: 'https://attacker.example',
        TERMI_ENABLE_DEVTOOLS: '1',
        TERMI_SIMULATE_ELEVATED: '1',
        TERMI_UPDATER_SMOKE: 'upgrade',
        TERMI_UPDATE_FEED_URL: 'http://127.0.0.1:49321/',
        TERMI_USER_DATA_DIR: 'C:\\tmp\\termi-smoke',
        TERMI_LOW_MEMORY: '1',
        TERMI_WASM_ENGINE: '1',
        TERMI_NO_HIDDEN_SUSPEND: '1',
      },
    });

    expect(flags.devServerUrl).toBeUndefined();
    expect(flags.enableDevTools).toBe(false);
    expect(flags.simulateElevated).toBe(false);
    expect(flags.updaterSmokeMode).toBeUndefined();
    expect(flags.updateFeedUrlOverride).toBeUndefined();
    expect(flags.allowLoopbackUpdateFeed).toBe(false);
    expect(flags.lowMemoryMode).toBe(false);
    expect(flags.wasmEngineMode).toBe(false);
    expect(flags.noHiddenSuspendMode).toBe(false);
  });

  it('accepts only plain loopback HTTP dev URLs in unpackaged mode and rejects remote/non-HTTP origins', () => {
    expect(sanitizeLoopbackDevServerUrl('http://127.0.0.1:5173')).toBe('http://127.0.0.1:5173');
    expect(sanitizeLoopbackDevServerUrl('http://localhost:5173/')).toBe('http://localhost:5173/');

    for (const bad of [
      'https://attacker.example',
      'http://attacker.example:5173',
      'http://192.168.1.5:5173',
      'https://127.0.0.1:5173',
      'file:///C:/evil.html',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'not-a-url',
    ]) {
      expect(sanitizeLoopbackDevServerUrl(bad), `must reject ${bad}`).toBeUndefined();
    }

    const devFlags = resolveStartupRuntimeFlags({
      isPackaged: false,
      argv: ['electron.exe', 'apps/desktop'],
      env: {
        TERMI_DEV_SERVER_URL: 'https://attacker.example',
      },
    });
    expect(devFlags.devServerUrl).toBeUndefined();
    expect(devFlags.enableDevTools).toBe(false);
  });

  it('locks window CSP, DevTools, rendererUrl, and navigation prefix when isPackaged === true', () => {
    const htmlPath = path.resolve('C:\\app\\resources\\app.asar\\dist\\renderer\\index.html');
    const policy = resolveWindowSecurityPolicy({
      isPackaged: true,
      rendererUrl: 'https://attacker.example',
      rendererHtmlPath: htmlPath,
      enableDevTools: true,
    });

    expect(policy.effectiveRendererUrl).toBeUndefined();
    expect(policy.isDev).toBe(false);
    expect(policy.devTools).toBe(false);
    expect(policy.allowedNavigationPrefix.startsWith('file:///')).toBe(true);
    expect(policy.cspDirectives).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(policy.cspDirectives).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(policy.cspDirectives).not.toMatch(/script-src[^;]*'unsafe-eval'/);
    expect(policy.cspDirectives).not.toContain('5173');
    expect(policy.cspDirectives).not.toContain('attacker.example');
  });

  it('rejects remote IPC senderFrame origins in packaged mode even if devServerUrl is injected', () => {
    const expectedPrefix = 'file:///C:/app/dist/renderer/';
    expect(
      isAuthorizedIpcOrigin({
        isPackaged: true,
        devServerUrl: 'https://attacker.example',
        expectedFileOriginPrefix: expectedPrefix,
        frameUrl: 'https://attacker.example/index.html',
      })
    ).toBe(false);

    expect(
      isAuthorizedIpcOrigin({
        isPackaged: true,
        devServerUrl: 'http://127.0.0.1:5173',
        expectedFileOriginPrefix: expectedPrefix,
        frameUrl: 'http://127.0.0.1:5173/',
      })
    ).toBe(false);

    expect(
      isAuthorizedIpcOrigin({
        isPackaged: true,
        devServerUrl: 'https://attacker.example',
        expectedFileOriginPrefix: expectedPrefix,
        frameUrl: `${expectedPrefix}index.html`,
      })
    ).toBe(true);

    // Unpackaged dev mode allows loopback only
    expect(
      isAuthorizedIpcOrigin({
        isPackaged: false,
        devServerUrl: 'http://127.0.0.1:5173',
        expectedFileOriginPrefix: expectedPrefix,
        frameUrl: 'http://127.0.0.1:5173/index.html',
      })
    ).toBe(true);
    expect(
      isAuthorizedIpcOrigin({
        isPackaged: false,
        devServerUrl: 'https://attacker.example',
        expectedFileOriginPrefix: expectedPrefix,
        frameUrl: 'https://attacker.example/index.html',
      })
    ).toBe(false);
  });

  it('confirms main process sources do not read bypass env vars outside packaged-gated helpers', () => {
    const root = process.cwd();
    const indexSrc = fs.readFileSync(path.join(root, 'apps/desktop/src/main/index.ts'), 'utf8');
    const windowSrc = fs.readFileSync(path.join(root, 'apps/desktop/src/main/window.ts'), 'utf8');
    const integSrc = fs.readFileSync(
      path.join(root, 'apps/desktop/src/main/windows-shell/integration.ts'),
      'utf8'
    );

    expect(indexSrc).not.toContain('process.env.TERMI_DEV_SERVER_URL');
    expect(indexSrc).not.toContain('process.env.TERMI_UPDATER_SMOKE');
    expect(indexSrc).not.toContain('process.env.TERMI_UPDATE_FEED_URL');
    expect(windowSrc).not.toContain('process.env.TERMI_ENABLE_DEVTOOLS');
    expect(integSrc).toMatch(/!isPackaged\s*&&\s*process\.env\.TERMI_SIMULATE_ELEVATED\s*===\s*'1'/);
  });
});
