import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CommandBlockTracker,
  KittyApcStreamExtractor,
} from '../../packages/shared/src/index.js';
import {
  createTermiEcosystemServices,
  isEcosystemServiceInitialized,
} from '../../packages/ecosystem/src/index.js';
import { resolveStartupRuntimeFlags } from '../../apps/desktop/src/main/startup-flags.js';

describe('Prompt 19 — Startup Flag Locks, Lazy Services, Preload Hygiene & Bounded Buffers', () => {
  it('strictly locks --termi-no-hidden-suspend and TERMI_NO_HIDDEN_SUSPEND off in packaged production builds', () => {
    const prodArg = resolveStartupRuntimeFlags({
      isPackaged: true,
      argv: ['Termi.exe', '--termi-no-hidden-suspend'],
      env: {},
    });
    expect(prodArg.noHiddenSuspendMode).toBe(false);

    const prodEnv = resolveStartupRuntimeFlags({
      isPackaged: true,
      argv: ['Termi.exe'],
      env: { TERMI_NO_HIDDEN_SUSPEND: '1' },
    });
    expect(prodEnv.noHiddenSuspendMode).toBe(false);

    const devArg = resolveStartupRuntimeFlags({
      isPackaged: false,
      argv: ['electron.exe', 'apps/desktop', '--termi-no-hidden-suspend'],
      env: {},
    });
    expect(devArg.noHiddenSuspendMode).toBe(true);
  });

  it('lazily initializes heavy ecosystem services on first access and memoizes instances', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p19-lazy-'));
    const createdKeys: string[] = [];
    try {
      const services = createTermiEcosystemServices(tmpDir, undefined, {
        onServiceCreated: (key) => {
          createdKeys.push(key);
        },
      });

      const lazyKeys = [
        'commands',
        'gitSync',
        'dualSftp',
        'infraDiscovery',
        'wasmPlugins',
        'workflows',
        'portForwards',
        'sftp',
        'connections',
        'sessionPathScripts',
      ] as const;

      for (const k of lazyKeys) {
        expect(isEcosystemServiceInitialized(services, k)).toBe(false);
      }

      const ds1 = services.dualSftp;
      const ds2 = services.dualSftp;
      expect(ds1).toBe(ds2);
      expect(isEcosystemServiceInitialized(services, 'dualSftp')).toBe(true);
      // Accessing dualSftp transitively initializes only its direct deps
      expect(isEcosystemServiceInitialized(services, 'connections')).toBe(true);
      expect(isEcosystemServiceInitialized(services, 'portForwards')).toBe(true);
      expect(isEcosystemServiceInitialized(services, 'sftp')).toBe(true);
      // Unrelated heavy services stay unloaded!
      expect(isEcosystemServiceInitialized(services, 'gitSync')).toBe(false);
      expect(isEcosystemServiceInitialized(services, 'infraDiscovery')).toBe(false);
      expect(isEcosystemServiceInitialized(services, 'wasmPlugins')).toBe(false);
      expect(createdKeys).toContain('dualSftp');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps heavy views, modals, WASM, and optional xterm addons out of dist/renderer/index.html preloads', () => {
    const indexHtmlPath = path.resolve(process.cwd(), 'apps/desktop/dist/renderer/index.html');
    expect(fs.existsSync(indexHtmlPath)).toBe(true);
    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    const forbidden = [
      'vendor-ghostty-wasm',
      'vendor-xterm-image',
      'vendor-xterm-ligatures',
      'vendor-xterm-search',
      'vendor-xterm-unicode',
      'SettingsModal',
      'ConnectionsView',
      'AiHubView',
      'DualPaneSftpPanel',
      'InfraHubPanel',
      'GitSyncPanel',
      'McpGatewayPanel',
      'MultiAgentCockpitPanel',
      'ExtensionsManagerPanel',
      'KittyGraphicsOverlay',
    ];
    for (const chunk of forbidden) {
      expect(html, `index.html must not statically preload ${chunk}`).not.toContain(chunk);
    }
  });

  it('bounds CommandBlockTracker memory and preserves zero-copy fast path on plain burst chunks', () => {
    const tracker = new CommandBlockTracker('sess_p19_mem');
    for (let i = 0; i < 160; i++) {
      tracker.onCommandLine(`echo ${i}`, { cwd: 'C:\\termi', now: 1000 + i });
      tracker.onOsc133Marker('C', { absLine: i * 2, now: 1000 + i });
      const blk = tracker.onOsc133Marker('D', { absLine: i * 2 + 1, exitCode: 0, now: 1005 + i });
      if (blk) {
        tracker.attachOutput(blk.id, 'X'.repeat(50_000));
      }
    }
    const blocks = tracker.getBlocks();
    expect(blocks.length).toBeLessThanOrEqual(120);
    for (const b of blocks) {
      expect(b.outputPreview.length).toBeLessThanOrEqual(12_000);
    }

    const extractor = new KittyApcStreamExtractor();
    const plainBurst = new TextEncoder().encode('0123456789abcdef'.repeat(4096));
    const segs = extractor.feed(plainBurst);
    expect(segs).toHaveLength(1);
    expect(segs[0].kind).toBe('text');
    expect(segs[0].data).toBe(plainBurst);
  });
});
