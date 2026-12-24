import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  migrateUserSettings,
  parseAndValidateCommunityPack,
  parseKittyGraphicsApc,
  WasmPluginManifestSchema,
} from '../../packages/shared/src/index.js';
import {
  BUILTIN_WASM_PLUGINS,
  buildJsonLogFormatterWasm,
  buildStatusTelemetryWasm,
  CommunityPackManager,
  validateKittyGraphicsFileTransfer,
  WasmPluginHost,
} from '../../packages/ecosystem/src/index.js';

describe('Wave 4 (v0.2.0) — Kitty Guard, Declarative Packs & Sandboxed WASM Plugin Host', () => {
  it('4A: parses Kitty Graphics file transfer APC and enforces Contour 0.8.0-grade Windows hardening', () => {
    const encodedPath = Buffer.from('C:\\Temp\\demo.png', 'utf8').toString('base64');
    const cmd = parseKittyGraphicsApc(`Gf=100,t=f,s=32,v=32;${encodedPath}`);
    expect(cmd?.transmission).toBe('f');
    expect(cmd?.filePath).toBe('C:\\Temp\\demo.png');

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-w4-kitty-'));
    try {
      const validFile = path.join(tmpRoot, 'safe.png');
      fs.writeFileSync(validFile, Buffer.alloc(128, 0x42));
      const ok = validateKittyGraphicsFileTransfer(validFile, { allowedTempDir: tmpRoot });
      expect(ok.ok).toBe(true);
      expect(ok.sizeBytes).toBe(128);

      // Oversized file (> cap)
      expect(validateKittyGraphicsFileTransfer(validFile, { allowedTempDir: tmpRoot, maxBytes: 32 }).ok).toBe(false);

      // UNC, device namespace, Alternate Data Streams, 8.3 short names, traversal
      expect(validateKittyGraphicsFileTransfer('\\\\server\\share\\a.png', { allowedTempDir: tmpRoot }).ok).toBe(false);
      expect(validateKittyGraphicsFileTransfer('\\\\?\\C:\\Temp\\a.png', { allowedTempDir: tmpRoot }).ok).toBe(false);
      expect(validateKittyGraphicsFileTransfer(`${validFile}:hidden_ads`, { allowedTempDir: tmpRoot }).ok).toBe(false);
      expect(validateKittyGraphicsFileTransfer('C:\\PROGRA~1\\a.png', { allowedTempDir: tmpRoot }).ok).toBe(false);
      expect(validateKittyGraphicsFileTransfer(path.join(tmpRoot, '..', 'escape.png'), { allowedTempDir: tmpRoot }).ok).toBe(false);
      expect(validateKittyGraphicsFileTransfer('CON', { allowedTempDir: tmpRoot }).ok).toBe(false);

      // Outside allowlisted temp dir
      const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-w4-other-'));
      try {
        const outsideFile = path.join(otherDir, 'outside.png');
        fs.writeFileSync(outsideFile, Buffer.alloc(32));
        expect(validateKittyGraphicsFileTransfer(outsideFile, { allowedTempDir: tmpRoot }).ok).toBe(false);
      } finally {
        fs.rmSync(otherDir, { recursive: true, force: true });
      }

      // CI regression (GitHub Actions windows-latest os.tmpdir() contains RUNNER~1):
      // Allow OS 8.3 short-name segment in trusted allowedTempDir prefix,
      // but still strictly block untrusted 8.3 short-name segments inside it.
      const shortRoot = path.join(tmpRoot, 'RUNNER~1');
      const shortNested = path.join(shortRoot, 'EVIL~1');
      fs.mkdirSync(shortNested, { recursive: true });
      const fileInShortRoot = path.join(shortRoot, 'safe.png');
      const fileInEvilShortSub = path.join(shortNested, 'x.png');
      fs.writeFileSync(fileInShortRoot, Buffer.alloc(64, 0x41));
      fs.writeFileSync(fileInEvilShortSub, Buffer.alloc(64, 0x41));
      expect(validateKittyGraphicsFileTransfer(fileInShortRoot, { allowedTempDir: shortRoot }).ok).toBe(true);
      const nestedRes = validateKittyGraphicsFileTransfer(fileInEvilShortSub, { allowedTempDir: shortRoot });
      expect(nestedRes.ok).toBe(false);
      expect(nestedRes.reason).toMatch(/8\.3 short-name/i);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('4B Tier 1: validates, hashes, installs, exports, and uninstalls zero-code .termi-pack.json bundles', () => {
    // Reject forbidden executable keys
    const evilPack = JSON.stringify({
      schemaVersion: 1,
      format: 'termi-pack',
      id: 'evil.pack',
      name: 'Evil',
      version: '1.0.0',
      author: 'x',
      license: 'MIT',
      description: 'bad',
      script: 'alert(1)',
    });
    expect(parseAndValidateCommunityPack(evilPack).ok).toBe(false);

    const validPack = JSON.stringify({
      schemaVersion: 1,
      format: 'termi-pack',
      id: 'dev.git-pack',
      name: 'Git Pack',
      version: '1.0.0',
      author: 'Termi',
      license: 'MIT',
      description: 'Curated git snippets & specs.',
      snippets: [
        {
          id: 'git-short',
          title: 'Short status',
          description: 'Status check',
          template: 'git status -sb',
          category: 'git',
        },
      ],
      cliSpecs: [
        {
          command: 'git-extra',
          description: 'Sample CLI spec',
        },
      ],
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-w4-packs-'));
    try {
      const mgr = new CommunityPackManager(path.join(tmpDir, 'packs.json'));
      const prev = mgr.previewPack(validPack);
      expect(prev.ok).toBe(true);
      expect(prev.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(prev.counts?.snippets).toBe(1);

      const inst = mgr.installPack(validPack);
      expect(inst.ok).toBe(true);
      expect(mgr.listPacks()).toHaveLength(1);
      expect(mgr.exportPack('dev.git-pack').ok).toBe(true);

      const uninst = mgr.uninstallPack('dev.git-pack');
      expect(uninst.ok).toBe(true);
      expect(mgr.listPacks()).toHaveLength(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('4B Tier 2: runs both compiled reference WASM plugins inside isolated Worker sandbox after permission approval', async () => {
    expect(WebAssembly.validate(buildJsonLogFormatterWasm())).toBe(true);
    expect(WebAssembly.validate(buildStatusTelemetryWasm())).toBe(true);
    expect(BUILTIN_WASM_PLUGINS).toHaveLength(2);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-w4-wasm-'));
    try {
      const host = new WasmPluginHost(path.join(tmpDir, 'wasm.json'));

      // Unapproved execution MUST be denied
      const denied = await host.runBuiltinPlugin('termi.wasm.status-telemetry', {
        activeTabs: 2,
        lastExitCode: 0,
        failedBlocks: 0,
      });
      expect(denied.ok).toBe(false);
      expect(denied.error).toMatch(/permission approval/i);

      // Approve & run both built-in WASM plugins
      host.approvePlugin('termi.wasm.json-log-formatter');
      const fmtRes = await host.runBuiltinPlugin('termi.wasm.json-log-formatter', {
        inputText: 'line1\nline2\nline3',
      });
      expect(fmtRes.ok).toBe(true);
      expect(fmtRes.value).toBe(3);

      host.approvePlugin('termi.wasm.status-telemetry');
      const telRes = await host.runBuiltinPlugin('termi.wasm.status-telemetry', {
        activeTabs: 2,
        lastExitCode: 1,
        failedBlocks: 2,
      });
      expect(telRes.ok).toBe(true);
      expect(telRes.value).toBe(55); // 100 - 25 (exit!=0) - 20 (2*10 failed) = 55
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('4B Tier 2 security: terminates infinite loop, rejects memory bomb & blocks undeclared host imports', async () => {
    const host = new WasmPluginHost();
    const manifest = WasmPluginManifestSchema.parse({
      schemaVersion: 1,
      id: 'evil.sandbox-test',
      name: 'Malicious Test Plugin',
      version: '1.0.0',
      author: 'Test',
      description: 'Verifies sandbox containment.',
      capabilities: ['format_block_output'],
      maxMemoryPages: 4,
      timeoutMs: 120,
      builtIn: false,
    });

    // 1. Infinite loop: (func (export "spin") (result i32) (loop (br 0)) (i32.const 0))
    const infiniteLoopWasm = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f, // type: () -> i32
      0x03, 0x02, 0x01, 0x00, // func 0 -> type 0
      0x07, 0x08, 0x01, 0x04, 0x73, 0x70, 0x69, 0x6e, 0x00, 0x00, // export "spin"
      0x0a, 0x0b, 0x01, 0x09, 0x00, 0x03, 0x40, 0x0c, 0x00, 0x0b, 0x41, 0x00, 0x0b,
    ]);
    expect(WebAssembly.validate(infiniteLoopWasm)).toBe(true);
    const loopRes = await host.executeSandboxed({
      manifest,
      wasmBytes: infiniteLoopWasm,
      exportName: 'spin',
      skipApprovalCheck: true,
    });
    expect(loopRes.ok).toBe(false);
    expect(loopRes.terminatedByTimeout).toBe(true);

    // 2. Memory bomb declaring 512 pages (32 MB > 4 page limit)
    // ULEB128(512) = [0x80, 0x04]
    const memBombWasm = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      0x05, 0x04, 0x01, 0x00, 0x80, 0x04, // memory section: min 512 pages
    ]);
    expect(WebAssembly.validate(memBombWasm)).toBe(true);
    const memRes = host.inspectWasmBinary(memBombWasm, manifest);
    expect(memRes.ok).toBe(false);
    if (!memRes.ok) {
      expect(memRes.error).toMatch(/memory pages/i);
    }

    // 3. Undeclared host import: (import "env" "exec_shell" (func))
    const importEvilWasm = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      0x01, 0x04, 0x01, 0x60, 0x00, 0x00, // type () -> ()
      0x02, 0x12, 0x01,
      0x03, 0x65, 0x6e, 0x76, // "env"
      0x0a, 0x65, 0x78, 0x65, 0x63, 0x5f, 0x73, 0x68, 0x65, 0x6c, 0x6c, // "exec_shell"
      0x00, 0x00, // func type 0
    ]);
    expect(WebAssembly.validate(importEvilWasm)).toBe(true);
    const impRes = host.inspectWasmBinary(importEvilWasm, manifest);
    expect(impRes.ok).toBe(false);
    if (!impRes.ok) {
      expect(impRes.error).toMatch(/undeclared host import/i);
    }
  });

  it('4.1: keeps Standard WebGL2 (auto) as strict default for fresh installs and v0.1.0 migrations', () => {
    expect(DEFAULT_USER_SETTINGS.terminal.rendererPreference).toBe('auto');
    expect(DEFAULT_USER_SETTINGS.terminal.rendererPreference).not.toBe('wasm');
    const migrated = migrateUserSettings({
      schemaVersion: 1,
      themeId: 'graphite-glass',
      terminal: { fontSize: 14 },
    });
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.terminal.rendererPreference).toBe('auto');
    expect(migrated.retroEffect).toBe(false);
  });
});
