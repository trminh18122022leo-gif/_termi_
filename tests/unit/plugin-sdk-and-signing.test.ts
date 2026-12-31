import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canonicalizeTermiPackPayload,
  isSafeRelativeAssetPath,
  type TermiUnsignedPack,
} from '../../packages/shared/src/index.js';
import {
  computeAssetDigest,
  generateEd25519PublisherKeyPair,
  SignedPackService,
  signTermiPack,
  verifySignedTermiPack,
  WasmPluginHost,
} from '../../packages/ecosystem/src/index.js';

function uleb(n: number): number[] {
  const out: number[] = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    out.push(b);
  } while (v !== 0);
  return out;
}

function strBytes(s: string): number[] {
  const buf = Array.from(Buffer.from(s, 'utf8'));
  return [...uleb(buf.length), ...buf];
}

function sec(id: number, payload: number[]): number[] {
  return [id, ...uleb(payload.length), ...payload];
}

function buildImportCallingWasm(modName: string, fnName: string, returnsI32: boolean): Uint8Array {
  const typeSec = sec(
    1,
    returnsI32
      ? [0x01, 0x60, 0x00, 0x01, 0x7f] // () -> i32
      : [0x02, 0x60, 0x00, 0x00, 0x60, 0x00, 0x01, 0x7f]
  );
  const impSec = sec(2, [0x01, ...strBytes(modName), ...strBytes(fnName), 0x00, 0x00]);
  const funcSec = sec(3, [0x01, returnsI32 ? 0x00 : 0x01]);
  const memSec = sec(5, [0x01, 0x01, 0x01, 0x02]);
  const expSec = sec(7, [0x02, ...strBytes('memory'), 0x02, 0x00, ...strBytes('run'), 0x00, 0x01]);
  const code = returnsI32
    ? [0x00, 0x10, 0x00, 0x0b]
    : [0x00, 0x10, 0x00, 0x41, 0x01, 0x0b];
  const codeSec = sec(10, [0x01, ...uleb(code.length), ...code]);
  return Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...typeSec,
    ...impSec,
    ...funcSec,
    ...memSec,
    ...expSec,
    ...codeSec,
  ]);
}

function buildUnsignedPackWithWasm(keyId: string, wasmBytes: Uint8Array): TermiUnsignedPack {
  const digest = computeAssetDigest(wasmBytes);
  return {
    schemaVersion: 2,
    format: 'termi-pack',
    id: 'test.signed-wasm-pack',
    name: 'Test Signed WASM Pack',
    version: '1.0.0',
    publisher: {
      id: 'acme-test',
      name: 'Acme Test Publisher',
      keyId,
    },
    description: 'Signed pack fixture for unit and security verification.',
    license: 'MIT',
    engines: { termi: '>=0.6.0' },
    permissions: ['wasm.execute', 'terminal.read_output'],
    assets: {
      wasmModules: [
        {
          id: 'reader-mod',
          name: 'Output Length Reader',
          path: 'wasm/reader.wasm',
          sha256: digest.sha256,
          byteLength: digest.byteLength,
          exportName: 'run',
          maxMemoryPages: 4,
          timeoutMs: 250,
          requiredPermissions: ['wasm.execute', 'terminal.read_output'],
          wasmBase64: Buffer.from(wasmBytes).toString('base64'),
        },
      ],
    },
  };
}

describe('Prompt 20 — Plugin SDK v2, Ed25519 Fail-Closed Signing & Capability Sandbox', () => {
  const readOutputWasm = buildImportCallingWasm('termi', 'read_output_len', true);
  const forbiddenFsWasm = buildImportCallingWasm('env', 'read_file', false);
  const forbiddenEnvWasm = buildImportCallingWasm('wasi_snapshot_preview1', 'environ_get', false);

  it('validates canonical JSON determinism and blocks traversal asset paths', () => {
    const a = canonicalizeTermiPackPayload({ b: 1, a: { z: true, y: 'x' }, skip: undefined });
    const b = canonicalizeTermiPackPayload({ a: { y: 'x', z: true }, b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"y":"x","z":true},"b":1}');

    expect(isSafeRelativeAssetPath('wasm/word-counter.wasm')).toBe(true);
    expect(isSafeRelativeAssetPath('themes/nordic-fjord.json')).toBe(true);
    expect(isSafeRelativeAssetPath('../escape.wasm')).toBe(false);
    expect(isSafeRelativeAssetPath('wasm/../../secret.json')).toBe(false);
    expect(isSafeRelativeAssetPath('C:\\Windows\\System32\\cmd.exe')).toBe(false);
    expect(isSafeRelativeAssetPath('/etc/passwd')).toBe(false);
    expect(isSafeRelativeAssetPath('wasm\\win.wasm')).toBe(false);
  });

  it('accepts valid signed trusted pack and rejects unsigned, tampered, untrusted & traversal packs (fail-closed)', () => {
    const trusted = generateEd25519PublisherKeyPair();
    const untrusted = generateEd25519PublisherKeyPair();
    const trustedList = [
      {
        fingerprint: trusted.fingerprint,
        label: 'Acme Trusted',
        publicKeyPem: trusted.publicKeyPem,
        addedAt: Date.now(),
      },
    ];

    const unsigned = buildUnsignedPackWithWasm(trusted.fingerprint, readOutputWasm);
    const signed = signTermiPack(unsigned, trusted.privateKeyPem);
    const signedJson = JSON.stringify(signed);

    // 1. Valid trusted pack -> PASS
    const ok = verifySignedTermiPack(signedJson, { trustedPublishers: trustedList });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.publisherFingerprint).toBe(trusted.fingerprint);
      expect(ok.counts.wasmModules).toBe(1);
      expect(ok.requestedPermissions).toContain('terminal.read_output');
    }

    // 2. Unsigned pack -> UNSIGNED_PACK
    const unsignedRes = verifySignedTermiPack(JSON.stringify(unsigned), {
      trustedPublishers: trustedList,
    });
    expect(unsignedRes.ok).toBe(false);
    if (!unsignedRes.ok) expect(unsignedRes.code).toBe('UNSIGNED_PACK');

    // 3. Invalid signature (corrupted signature bytes) -> INVALID_SIGNATURE
    const badSig = structuredClone(signed);
    const sigBuf = Buffer.from(badSig.signature.value, 'base64');
    sigBuf[0] ^= 0xff;
    badSig.signature.value = sigBuf.toString('base64');
    const badSigRes = verifySignedTermiPack(JSON.stringify(badSig), {
      trustedPublishers: trustedList,
    });
    expect(badSigRes.ok).toBe(false);
    if (!badSigRes.ok) expect(badSigRes.code).toBe('INVALID_SIGNATURE');

    // 4. 1-byte tamper in manifest description -> INVALID_SIGNATURE
    const tamperedManifest = structuredClone(signed);
    tamperedManifest.description = tamperedManifest.description.slice(0, -1) + '!';
    const tamManRes = verifySignedTermiPack(JSON.stringify(tamperedManifest), {
      trustedPublishers: trustedList,
    });
    expect(tamManRes.ok).toBe(false);
    if (!tamManRes.ok) expect(tamManRes.code).toBe('INVALID_SIGNATURE');

    // 5. 1-byte tamper in embedded WASM -> INVALID_SIGNATURE
    const tamperedWasm = structuredClone(signed);
    const rawWasm = Buffer.from(tamperedWasm.assets.wasmModules![0].wasmBase64, 'base64');
    rawWasm[rawWasm.byteLength - 1] ^= 0x01;
    tamperedWasm.assets.wasmModules![0].wasmBase64 = rawWasm.toString('base64');
    const tamWasmRes = verifySignedTermiPack(JSON.stringify(tamperedWasm), {
      trustedPublishers: trustedList,
    });
    expect(tamWasmRes.ok).toBe(false);
    if (!tamWasmRes.ok) expect(tamWasmRes.code).toBe('INVALID_SIGNATURE');

    // 6. Re-signed pack with mismatched asset SHA-256 -> CHECKSUM_MISMATCH
    const badHashUnsigned = structuredClone(unsigned);
    badHashUnsigned.assets.wasmModules![0].sha256 = 'a'.repeat(64);
    const badHashSigned = signTermiPack(badHashUnsigned, trusted.privateKeyPem);
    const badHashRes = verifySignedTermiPack(JSON.stringify(badHashSigned), {
      trustedPublishers: trustedList,
    });
    expect(badHashRes.ok).toBe(false);
    if (!badHashRes.ok) expect(badHashRes.code).toBe('CHECKSUM_MISMATCH');

    // 7. Signed by untrusted Ed25519 key -> UNTRUSTED_PUBLISHER
    const untrustedSigned = signTermiPack(unsigned, untrusted.privateKeyPem);
    const untrustedRes = verifySignedTermiPack(JSON.stringify(untrustedSigned), {
      trustedPublishers: trustedList,
    });
    expect(untrustedRes.ok).toBe(false);
    if (!untrustedRes.ok) expect(untrustedRes.code).toBe('UNTRUSTED_PUBLISHER');

    // 8. Path traversal in asset path -> PATH_TRAVERSAL
    const traversalPack = structuredClone(unsigned);
    traversalPack.assets.wasmModules![0].path = '../evil.wasm';
    const traversalRes = verifySignedTermiPack(JSON.stringify(traversalPack), {
      trustedPublishers: trustedList,
    });
    expect(traversalRes.ok).toBe(false);
    if (!traversalRes.ok) expect(traversalRes.code).toBe('PATH_TRAVERSAL');
  });

  it('requires explicit single-use permission approval token before installing signed packs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p20-svc-'));
    try {
      const host = new WasmPluginHost(path.join(tmpDir, 'wasm.json'));
      const svc = new SignedPackService(tmpDir, host);
      const kp = generateEd25519PublisherKeyPair();

      const addPub = svc.addTrustedPublisher({ label: 'Local Lab', publicKeyPem: kp.publicKeyPem });
      expect(addPub.ok).toBe(true);

      const signed = signTermiPack(
        buildUnsignedPackWithWasm(kp.fingerprint, readOutputWasm),
        kp.privateKeyPem
      );
      const rawJson = JSON.stringify(signed);

      // Installing without approvalToken MUST fail
      const noToken = svc.installApprovedPack({
        rawJson,
        approvalToken: 'forged-token-1234',
        approvedPermissions: ['wasm.execute', 'terminal.read_output'],
      });
      expect(noToken.ok).toBe(false);
      if (!noToken.ok) expect(noToken.code).toBe('PERMISSION_APPROVAL_REQUIRED');

      const preview = svc.verifyPackForInstall(rawJson);
      expect(preview.ok).toBe(true);
      expect(preview.approvalToken).toBeTruthy();

      // Installing with incomplete permission approval MUST fail
      const partial = svc.installApprovedPack({
        rawJson,
        approvalToken: preview.approvalToken!,
        approvedPermissions: ['wasm.execute'],
      });
      expect(partial.ok).toBe(false);
      if (!partial.ok) expect(partial.code).toBe('PERMISSION_APPROVAL_REQUIRED');

      // Completing approval with all declared permissions succeeds
      const installed = svc.installApprovedPack({
        rawJson,
        approvalToken: preview.approvalToken!,
        approvedPermissions: ['wasm.execute', 'terminal.read_output'],
      });
      expect(installed.ok).toBe(true);
      expect(svc.listInstalledPacks()).toHaveLength(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces capability boundaries, blocks FS/env imports, memory bombs & timeouts in WASM sandbox', async () => {
    const host = new WasmPluginHost();

    // 1. Authorized capability execution -> PASS
    const allowed = await host.executeSignedPackWasm({
      pluginId: 'test.allowed',
      wasmBytes: readOutputWasm,
      exportName: 'run',
      maxMemoryPages: 4,
      timeoutMs: 1000,
      declaredPermissions: ['wasm.execute', 'terminal.read_output'],
      approvedPermissions: ['wasm.execute', 'terminal.read_output'],
      context: { terminalOutput: 'termi-output-123' },
    });
    expect(allowed.ok).toBe(true);
    expect(allowed.value).toBe(16);

    // 2. Undeclared/unapproved capability import -> PERMISSION_DENIED + audit event
    const deniedCap = await host.executeSignedPackWasm({
      pluginId: 'test.overreach',
      wasmBytes: readOutputWasm,
      exportName: 'run',
      maxMemoryPages: 4,
      timeoutMs: 1000,
      declaredPermissions: ['wasm.execute'],
      approvedPermissions: ['wasm.execute'],
    });
    expect(deniedCap.ok).toBe(false);
    expect(deniedCap.errorCode).toBe('PERMISSION_DENIED');
    expect(deniedCap.blockedImport).toBe('termi.read_output_len');

    // 3. Forbidden FS import -> PERMISSION_DENIED
    const deniedFs = await host.executeSignedPackWasm({
      pluginId: 'test.fs-escape',
      wasmBytes: forbiddenFsWasm,
      exportName: 'run',
      maxMemoryPages: 4,
      timeoutMs: 1000,
      declaredPermissions: ['wasm.execute'],
      approvedPermissions: ['wasm.execute'],
    });
    expect(deniedFs.ok).toBe(false);
    expect(deniedFs.errorCode).toBe('PERMISSION_DENIED');
    expect(deniedFs.blockedImport).toBe('env.read_file');

    // 4. Forbidden env import (WASI environ_get) -> PERMISSION_DENIED
    const deniedEnv = await host.executeSignedPackWasm({
      pluginId: 'test.env-escape',
      wasmBytes: forbiddenEnvWasm,
      exportName: 'run',
      maxMemoryPages: 4,
      timeoutMs: 1000,
      declaredPermissions: ['wasm.execute'],
      approvedPermissions: ['wasm.execute'],
    });
    expect(deniedEnv.ok).toBe(false);
    expect(deniedEnv.errorCode).toBe('PERMISSION_DENIED');
    expect(deniedEnv.blockedImport).toBe('wasi_snapshot_preview1.environ_get');

    // 5. Memory limit exceeded -> MEMORY_LIMIT
    const memBomb = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x05, 0x04, 0x01, 0x00, 0x80, 0x04]);
    const memRes = await host.executeSignedPackWasm({
      pluginId: 'test.mem-bomb',
      wasmBytes: memBomb,
      exportName: 'run',
      maxMemoryPages: 4,
      timeoutMs: 1000,
      declaredPermissions: ['wasm.execute'],
      approvedPermissions: ['wasm.execute'],
    });
    expect(memRes.ok).toBe(false);
    expect(memRes.errorCode).toBe('MEMORY_LIMIT');

    // 6. Infinite loop -> TIMEOUT
    const spinWasm = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f,
      0x03, 0x02, 0x01, 0x00,
      0x07, 0x08, 0x01, 0x04, 0x73, 0x70, 0x69, 0x6e, 0x00, 0x00,
      0x0a, 0x0b, 0x01, 0x09, 0x00, 0x03, 0x40, 0x0c, 0x00, 0x0b, 0x41, 0x00, 0x0b,
    ]);
    const loopRes = await host.executeSignedPackWasm({
      pluginId: 'test.infinite-loop',
      wasmBytes: spinWasm,
      exportName: 'spin',
      maxMemoryPages: 4,
      timeoutMs: 120,
      declaredPermissions: ['wasm.execute'],
      approvedPermissions: ['wasm.execute'],
    });
    expect(loopRes.ok).toBe(false);
    expect(loopRes.errorCode).toBe('TIMEOUT');
    expect(loopRes.terminatedByTimeout).toBe(true);

    expect(host.getSecurityEvents().length).toBeGreaterThanOrEqual(5);
  });

  it('bundles, signs & verifies both examples/termi-packs/ via scripts/termi-pack-cli.mjs and rejects 1-byte tamper', () => {
    const cli = path.resolve(process.cwd(), 'scripts', 'termi-pack-cli.mjs');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'termi-p20-cli-'));
    try {
      const keygenOut = JSON.parse(
        execFileSync(process.execPath, [cli, 'keygen', '--out', tmpDir, '--name', 'pub'], {
          encoding: 'utf8',
        })
      );
      expect(keygenOut.ok).toBe(true);
      expect(keygenOut.fingerprint).toMatch(/^[a-f0-9]{64}$/);
      const privKeyPem = fs.readFileSync(keygenOut.privateKeyPath, 'utf8');

      const examples = [
        path.resolve(process.cwd(), 'examples', 'termi-packs', 'hello-wasm-pack'),
        path.resolve(process.cwd(), 'examples', 'termi-packs', 'nordic-theme-snippets-pack'),
      ];

      for (let i = 0; i < examples.length; i++) {
        const srcDir = examples[i];
        const outFile = path.join(tmpDir, `pack-${i}.termi-pack.json`);

        const bundleOut = JSON.parse(
          execFileSync(process.execPath, [cli, 'bundle', srcDir, '--out', outFile], {
            encoding: 'utf8',
          })
        );
        expect(bundleOut.ok).toBe(true);

        const signOut = JSON.parse(
          execFileSync(process.execPath, [cli, 'sign', outFile, '--key', keygenOut.privateKeyPath], {
            encoding: 'utf8',
          })
        );
        expect(signOut.ok).toBe(true);
        expect(signOut.keyId).toBe(keygenOut.fingerprint);

        // Private key must NEVER appear inside signed pack output
        const signedContent = fs.readFileSync(outFile, 'utf8');
        expect(signedContent).not.toContain('PRIVATE KEY');
        expect(signedContent).not.toContain(privKeyPem.slice(0, 40));

        // Standalone CLI verify with pinned --pubkey passes
        const verifyOut = JSON.parse(
          execFileSync(process.execPath, [cli, 'verify', outFile, '--pubkey', keygenOut.publicKeyPath], {
            encoding: 'utf8',
          })
        );
        expect(verifyOut.ok).toBe(true);

        // Also passes @termi/ecosystem SignedPackVerifier!
        const ecoVerify = verifySignedTermiPack(signedContent, {
          trustedPublishers: [
            {
              fingerprint: keygenOut.fingerprint,
              label: 'CLI Test Publisher',
              publicKeyPem: fs.readFileSync(keygenOut.publicKeyPath, 'utf8'),
              addedAt: Date.now(),
            },
          ],
        });
        expect(ecoVerify.ok).toBe(true);

        // Tamper 1 byte in signed file -> CLI verify exits non-zero
        const tamperedFile = path.join(tmpDir, `pack-${i}.tampered.json`);
        const tamperedObj = JSON.parse(signedContent);
        tamperedObj.description = `${tamperedObj.description}X`;
        fs.writeFileSync(tamperedFile, JSON.stringify(tamperedObj, null, 2), 'utf8');
        let failed = false;
        try {
          execFileSync(process.execPath, [cli, 'verify', tamperedFile, '--pubkey', keygenOut.publicKeyPath], {
            encoding: 'utf8',
          });
        } catch {
          failed = true;
        }
        expect(failed).toBe(true);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
