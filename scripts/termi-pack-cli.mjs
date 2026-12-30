#!/usr/bin/env node
/**
 * termi-pack-cli.mjs — Zero-dependency CLI for Termi Plugin SDK v2 (`.termi-pack.json`)
 *
 * Subcommands:
 *   init <dir> [--id <id>] [--name <name>] [--wasm]
 *   keygen --out <dir> [--name <prefix>]
 *   bundle <sourceDir> --out <outFile> [--key-id <64hex>]
 *   sign <packFile> --key <privateKeyPem> [--out <outFile>]
 *   verify <packFile> [--pubkey <publicKeyPem>]
 *
 * Uses Node.js built-in `node:crypto` Ed25519 + SHA-256 only (zero npm dependencies).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_PACK_BYTES = 4 * 1024 * 1024;
const MAX_WASM_BYTES = 2 * 1024 * 1024;
const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'script',
  'javascript',
  'eval',
  'html',
  'customCss',
  'glsl',
  'hlsl',
  'executable',
  'privateKey',
]);

export function isSafeRelativeAssetPath(relPath) {
  if (typeof relPath !== 'string') return false;
  if (relPath.length === 0 || relPath.length > 240) return false;
  if (/[\x00-\x1f\x7f]/.test(relPath)) return false;
  if (relPath.includes('\\')) return false;
  if (relPath.startsWith('/')) return false;
  if (/^[A-Za-z]:/.test(relPath)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(relPath)) return false;
  const segments = relPath.split('/');
  for (const seg of segments) {
    if (seg.length === 0 || seg === '.' || seg === '..') return false;
  }
  return true;
}

export function canonicalizePayload(value) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean' || t === 'string') return JSON.stringify(value);
  if (t === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Non-finite numbers are not allowed in canonical pack JSON.');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalizePayload(item))).join(',')}]`;
  }
  if (t === 'object') {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts = [];
    for (const k of keys) {
      parts.push(`${JSON.stringify(k)}:${canonicalizePayload(value[k])}`);
    }
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

function findForbiddenKey(value, depth = 0) {
  if (depth > 32 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return key;
    const hit = findForbiddenKey(value[key], depth + 1);
    if (hit) return hit;
  }
  return null;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function computeKeyFingerprint(publicKeyPem) {
  const pub = crypto.createPublicKey(publicKeyPem);
  if (pub.asymmetricKeyType !== 'ed25519') {
    throw new Error(`Expected Ed25519 public key, got "${pub.asymmetricKeyType ?? 'unknown'}".`);
  }
  const spkiDer = pub.export({ type: 'spki', format: 'der' });
  const normalizedPem = pub.export({ type: 'spki', format: 'pem' }).toString();
  return {
    fingerprint: sha256Hex(spkiDer),
    normalizedPem,
    spkiDer,
  };
}

function resolveSafeSourceFile(sourceDir, relPath) {
  if (!isSafeRelativeAssetPath(relPath)) {
    throw new Error(`PATH_TRAVERSAL: Unsafe relative asset path "${relPath}".`);
  }
  if (/\.pem$/i.test(relPath) || /private/i.test(path.basename(relPath))) {
    throw new Error(`SECURITY_POLICY: Refusing to bundle potential private key file "${relPath}".`);
  }
  const rootResolved = path.resolve(sourceDir);
  const fullPath = path.resolve(rootResolved, relPath);
  if (!fullPath.startsWith(rootResolved + path.sep)) {
    throw new Error(`PATH_TRAVERSAL: Asset "${relPath}" escapes source directory.`);
  }
  if (!fs.existsSync(fullPath)) {
    throw new Error(`ASSET_NOT_FOUND: Missing asset file "${relPath}".`);
  }
  return fullPath;
}

function getFlag(args, name, fallback = undefined) {
  const idx = args.indexOf(name);
  if (idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--')) {
    return args[idx + 1];
  }
  return fallback;
}

function cmdInit(args) {
  const targetDir = args[0];
  if (!targetDir) {
    throw new Error('Usage: termi-pack-cli init <dir> [--id <id>] [--name <name>] [--wasm]');
  }
  const id = getFlag(args, '--id', 'community.my-pack');
  const name = getFlag(args, '--name', 'My Termi Pack');
  const withWasm = args.includes('--wasm');
  const absDir = path.resolve(targetDir);
  fs.mkdirSync(absDir, { recursive: true });

  const sourceManifest = {
    id,
    name,
    version: '1.0.0',
    publisher: {
      id: 'my-publisher',
      name: 'My Publisher',
      keyId: '0'.repeat(64),
    },
    description: 'Starter Termi Plugin SDK v2 pack.',
    license: 'MIT',
    engines: { termi: '>=0.6.0' },
    permissions: withWasm ? ['wasm.execute', 'snippet.register'] : ['snippet.register'],
    assets: {
      snippets: [{ path: 'snippets/starter.json' }],
      ...(withWasm
        ? {
            wasmModules: [
              {
                id: `${id}.worker`,
                name: 'Starter WASM Module',
                path: 'wasm/module.wasm',
                exportName: 'run',
                maxMemoryPages: 4,
                timeoutMs: 250,
                requiredPermissions: ['wasm.execute'],
              },
            ],
          }
        : {}),
    },
  };

  fs.mkdirSync(path.join(absDir, 'snippets'), { recursive: true });
  fs.writeFileSync(
    path.join(absDir, 'snippets', 'starter.json'),
    JSON.stringify(
      [
        {
          id: 'hello-status',
          title: 'Git Short Status',
          description: 'Compact working tree status.',
          template: 'git status -sb',
          category: 'git',
        },
      ],
      null,
      2
    ) + '\n',
    'utf8'
  );
  if (withWasm) {
    fs.mkdirSync(path.join(absDir, 'wasm'), { recursive: true });
  }
  const manifestPath = path.join(absDir, 'pack.source.json');
  fs.writeFileSync(manifestPath, JSON.stringify(sourceManifest, null, 2) + '\n', 'utf8');
  return { ok: true, dir: absDir, manifestPath };
}

function cmdKeygen(args) {
  const outDir = getFlag(args, '--out', '.');
  const name = getFlag(args, '--name', 'publisher');
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) {
    throw new Error('Invalid key prefix name.');
  }
  const absDir = path.resolve(outDir);
  fs.mkdirSync(absDir, { recursive: true });

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const fingerprint = sha256Hex(spkiDer);

  const privateKeyPath = path.join(absDir, `${name}.private.pem`);
  const publicKeyPath = path.join(absDir, `${name}.public.pem`);
  fs.writeFileSync(privateKeyPath, privateKeyPem, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(privateKeyPath, 0o600);
  } catch {
    // Windows ACLs govern file mode
  }
  fs.writeFileSync(publicKeyPath, publicKeyPem, { encoding: 'utf8' });

  return {
    ok: true,
    fingerprint,
    publicKeyPath,
    privateKeyPath,
    warning: 'Keep the private key secret. Never commit or bundle *.private.pem.',
  };
}

function cmdBundle(args) {
  const sourceDir = args[0];
  const outFile = getFlag(args, '--out');
  const keyIdOverride = getFlag(args, '--key-id');
  if (!sourceDir || !outFile) {
    throw new Error('Usage: termi-pack-cli bundle <sourceDir> --out <outFile> [--key-id <64hex>]');
  }
  const absSource = path.resolve(sourceDir);
  const manifestPath = path.join(absSource, 'pack.source.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing pack.source.json in ${absSource}`);
  }
  const src = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const forbidden = findForbiddenKey(src);
  if (forbidden) {
    throw new Error(`FORBIDDEN_KEY: "${forbidden}" is not permitted in pack.source.json.`);
  }

  const keyId = keyIdOverride ?? src.publisher?.keyId ?? '0'.repeat(64);
  if (!/^[a-f0-9]{64}$/.test(keyId)) {
    throw new Error('publisher.keyId must be a 64-character lowercase hex SHA-256 fingerprint.');
  }

  const assets = {};
  const srcAssets = src.assets ?? {};

  if (Array.isArray(srcAssets.themes) && srcAssets.themes.length > 0) {
    assets.themes = srcAssets.themes.map((entry) => {
      const full = resolveSafeSourceFile(absSource, entry.path);
      const themeObj = JSON.parse(fs.readFileSync(full, 'utf8'));
      const canonical = Buffer.from(canonicalizePayload(themeObj), 'utf8');
      return {
        path: entry.path,
        sha256: sha256Hex(canonical),
        byteLength: canonical.byteLength,
        theme: themeObj,
      };
    });
  }

  if (Array.isArray(srcAssets.snippets) && srcAssets.snippets.length > 0) {
    assets.snippets = srcAssets.snippets.map((entry) => {
      const full = resolveSafeSourceFile(absSource, entry.path);
      const items = JSON.parse(fs.readFileSync(full, 'utf8'));
      const canonical = Buffer.from(canonicalizePayload(items), 'utf8');
      return {
        path: entry.path,
        sha256: sha256Hex(canonical),
        byteLength: canonical.byteLength,
        items,
      };
    });
  }

  if (Array.isArray(srcAssets.keymaps) && srcAssets.keymaps.length > 0) {
    assets.keymaps = srcAssets.keymaps.map((entry) => {
      const full = resolveSafeSourceFile(absSource, entry.path);
      const bindings = JSON.parse(fs.readFileSync(full, 'utf8'));
      const canonical = Buffer.from(canonicalizePayload(bindings), 'utf8');
      return {
        path: entry.path,
        sha256: sha256Hex(canonical),
        byteLength: canonical.byteLength,
        bindings,
      };
    });
  }

  if (Array.isArray(srcAssets.wasmModules) && srcAssets.wasmModules.length > 0) {
    assets.wasmModules = srcAssets.wasmModules.map((entry) => {
      const full = resolveSafeSourceFile(absSource, entry.path);
      const rawWasm = fs.readFileSync(full);
      if (rawWasm.byteLength < 8 || rawWasm.byteLength > MAX_WASM_BYTES) {
        throw new Error(`WASM asset "${entry.path}" size out of range.`);
      }
      if (!WebAssembly.validate(rawWasm)) {
        throw new Error(`WASM_VALIDATION_FAILED: "${entry.path}" is not valid WebAssembly.`);
      }
      return {
        id: entry.id,
        name: entry.name,
        path: entry.path,
        sha256: sha256Hex(rawWasm),
        byteLength: rawWasm.byteLength,
        exportName: entry.exportName,
        maxMemoryPages: entry.maxMemoryPages ?? 16,
        timeoutMs: entry.timeoutMs ?? 250,
        requiredPermissions: entry.requiredPermissions,
        wasmBase64: rawWasm.toString('base64'),
      };
    });
  }

  const unsignedPack = {
    schemaVersion: 2,
    format: 'termi-pack',
    id: src.id,
    name: src.name,
    version: src.version,
    publisher: {
      id: src.publisher.id,
      name: src.publisher.name,
      keyId,
    },
    description: src.description,
    license: src.license,
    engines: src.engines ?? { termi: '>=0.6.0' },
    permissions: src.permissions ?? [],
    assets,
  };

  const outJson = JSON.stringify(unsignedPack, null, 2) + '\n';
  if (Buffer.byteLength(outJson, 'utf8') > MAX_PACK_BYTES) {
    throw new Error(`Bundled pack exceeds ${MAX_PACK_BYTES} bytes.`);
  }
  const absOut = path.resolve(outFile);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, outJson, 'utf8');

  return {
    ok: true,
    outFile: absOut,
    signed: false,
    byteLength: Buffer.byteLength(outJson, 'utf8'),
    assetCounts: {
      themes: assets.themes?.length ?? 0,
      snippets: assets.snippets?.length ?? 0,
      keymaps: assets.keymaps?.length ?? 0,
      wasmModules: assets.wasmModules?.length ?? 0,
    },
  };
}

function cmdSign(args) {
  const packFile = args[0];
  const keyFile = getFlag(args, '--key');
  const outFile = getFlag(args, '--out', packFile);
  if (!packFile || !keyFile) {
    throw new Error('Usage: termi-pack-cli sign <packFile> --key <privateKeyPem> [--out <outFile>]');
  }
  const absPack = path.resolve(packFile);
  const absKey = path.resolve(keyFile);
  const absOut = path.resolve(outFile);

  const rawPack = JSON.parse(fs.readFileSync(absPack, 'utf8'));
  const forbidden = findForbiddenKey(rawPack);
  if (forbidden) {
    throw new Error(`FORBIDDEN_KEY: "${forbidden}" is not permitted in pack JSON.`);
  }

  const privPem = fs.readFileSync(absKey, 'utf8');
  const privKey = crypto.createPrivateKey(privPem);
  if (privKey.asymmetricKeyType !== 'ed25519') {
    throw new Error(`Expected Ed25519 private key, got "${privKey.asymmetricKeyType ?? 'unknown'}".`);
  }
  const pubKey = crypto.createPublicKey(privKey);
  const publicKeyPem = pubKey.export({ type: 'spki', format: 'pem' }).toString();
  const spkiDer = pubKey.export({ type: 'spki', format: 'der' });
  const keyId = sha256Hex(spkiDer);

  const { signature: _ignored, ...unsigned } = rawPack;
  unsigned.publisher = {
    ...unsigned.publisher,
    keyId,
  };

  const canonical = canonicalizePayload(unsigned);
  const sigValue = crypto.sign(null, Buffer.from(canonical, 'utf8'), privKey).toString('base64');

  const signedPack = {
    ...unsigned,
    signature: {
      algorithm: 'ed25519',
      keyId,
      publicKeyPem,
      value: sigValue,
      signedAt: new Date().toISOString(),
    },
  };

  const outJson = JSON.stringify(signedPack, null, 2) + '\n';
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, outJson, 'utf8');

  return {
    ok: true,
    outFile: absOut,
    keyId,
    algorithm: 'ed25519',
    packSha256: sha256Hex(Buffer.from(canonicalizePayload(signedPack), 'utf8')),
  };
}

export function verifyPackFile(packFile, pubkeyFile = undefined) {
  const absPack = path.resolve(packFile);
  if (!fs.existsSync(absPack)) {
    return { ok: false, code: 'FILE_NOT_FOUND', error: `Pack file not found: ${absPack}` };
  }
  const rawStr = fs.readFileSync(absPack, 'utf8');
  if (Buffer.byteLength(rawStr, 'utf8') > MAX_PACK_BYTES) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'Pack exceeds 4 MB safety cap.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawStr);
  } catch (err) {
    return { ok: false, code: 'INVALID_JSON', error: err.message };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'INVALID_MANIFEST', error: 'Pack root must be a JSON object.' };
  }

  const forbidden = findForbiddenKey(parsed);
  if (forbidden) {
    return { ok: false, code: 'FORBIDDEN_KEY', error: `Forbidden key "${forbidden}" detected.` };
  }

  const assets = parsed.assets ?? {};
  for (const groupKey of ['themes', 'snippets', 'keymaps', 'wasmModules']) {
    const group = assets[groupKey];
    if (!Array.isArray(group)) continue;
    for (const entry of group) {
      if (entry && typeof entry.path === 'string' && !isSafeRelativeAssetPath(entry.path)) {
        return { ok: false, code: 'PATH_TRAVERSAL', error: `Unsafe asset path "${entry.path}".` };
      }
    }
  }

  if (!parsed.signature || typeof parsed.signature !== 'object') {
    return { ok: false, code: 'UNSIGNED_PACK', error: 'Pack is missing Ed25519 signature.' };
  }
  if (parsed.signature.algorithm !== 'ed25519') {
    return { ok: false, code: 'UNSUPPORTED_SIGNATURE_ALGORITHM', error: 'Only ed25519 is supported.' };
  }

  let keyInfo;
  try {
    keyInfo = computeKeyFingerprint(parsed.signature.publicKeyPem);
  } catch (err) {
    return { ok: false, code: 'INVALID_SIGNATURE', error: err.message };
  }

  if (keyInfo.fingerprint !== parsed.signature.keyId || keyInfo.fingerprint !== parsed.publisher?.keyId) {
    return { ok: false, code: 'KEY_ID_MISMATCH', error: 'keyId does not match Ed25519 SPKI SHA-256 fingerprint.' };
  }

  if (pubkeyFile) {
    const pinnedPem = fs.readFileSync(path.resolve(pubkeyFile), 'utf8');
    const pinned = computeKeyFingerprint(pinnedPem);
    if (!pinned.spkiDer.equals(keyInfo.spkiDer)) {
      return { ok: false, code: 'UNTRUSTED_PUBLISHER', error: 'Pack key does not match pinned --pubkey.' };
    }
  }

  const { signature, ...unsigned } = parsed;
  const sigBytes = Buffer.from(String(signature.value || ''), 'base64');
  if (sigBytes.byteLength !== 64) {
    return { ok: false, code: 'INVALID_SIGNATURE', error: 'Signature must be 64 bytes (Ed25519).' };
  }
  const canonical = canonicalizePayload(unsigned);
  const ok = crypto.verify(
    null,
    Buffer.from(canonical, 'utf8'),
    crypto.createPublicKey(keyInfo.normalizedPem),
    sigBytes
  );
  if (!ok) {
    return { ok: false, code: 'INVALID_SIGNATURE', error: 'Ed25519 signature verification failed.' };
  }

  const perms = new Set(Array.isArray(parsed.permissions) ? parsed.permissions : []);

  for (const t of assets.themes ?? []) {
    if (!perms.has('theme.register')) return { ok: false, code: 'PERMISSION_MISMATCH', error: 'Missing theme.register permission.' };
    const buf = Buffer.from(canonicalizePayload(t.theme), 'utf8');
    if (sha256Hex(buf) !== t.sha256 || buf.byteLength !== t.byteLength) {
      return { ok: false, code: 'CHECKSUM_MISMATCH', error: `Theme checksum mismatch: ${t.path}` };
    }
  }
  for (const s of assets.snippets ?? []) {
    if (!perms.has('snippet.register')) return { ok: false, code: 'PERMISSION_MISMATCH', error: 'Missing snippet.register permission.' };
    const buf = Buffer.from(canonicalizePayload(s.items), 'utf8');
    if (sha256Hex(buf) !== s.sha256 || buf.byteLength !== s.byteLength) {
      return { ok: false, code: 'CHECKSUM_MISMATCH', error: `Snippet checksum mismatch: ${s.path}` };
    }
  }
  for (const k of assets.keymaps ?? []) {
    if (!perms.has('keymap.register')) return { ok: false, code: 'PERMISSION_MISMATCH', error: 'Missing keymap.register permission.' };
    const buf = Buffer.from(canonicalizePayload(k.bindings), 'utf8');
    if (sha256Hex(buf) !== k.sha256 || buf.byteLength !== k.byteLength) {
      return { ok: false, code: 'CHECKSUM_MISMATCH', error: `Keymap checksum mismatch: ${k.path}` };
    }
  }
  for (const m of assets.wasmModules ?? []) {
    if (!perms.has('wasm.execute')) return { ok: false, code: 'PERMISSION_MISMATCH', error: 'Missing wasm.execute permission.' };
    for (const rp of m.requiredPermissions ?? []) {
      if (!perms.has(rp)) return { ok: false, code: 'PERMISSION_MISMATCH', error: `Missing required permission "${rp}" for WASM module ${m.id}.` };
    }
    const rawWasm = Buffer.from(String(m.wasmBase64 || ''), 'base64');
    if (sha256Hex(rawWasm) !== m.sha256 || rawWasm.byteLength !== m.byteLength) {
      return { ok: false, code: 'CHECKSUM_MISMATCH', error: `WASM checksum mismatch: ${m.path}` };
    }
    if (!WebAssembly.validate(rawWasm)) {
      return { ok: false, code: 'WASM_VALIDATION_FAILED', error: `Invalid WebAssembly binary: ${m.path}` };
    }
  }

  return {
    ok: true,
    id: parsed.id,
    version: parsed.version,
    publisherFingerprint: keyInfo.fingerprint,
    packSha256: sha256Hex(Buffer.from(canonicalizePayload(parsed), 'utf8')),
    permissions: [...perms],
  };
}

function cmdVerify(args) {
  const packFile = args[0];
  const pubkeyFile = getFlag(args, '--pubkey');
  if (!packFile) {
    throw new Error('Usage: termi-pack-cli verify <packFile> [--pubkey <publicKeyPem>]');
  }
  return verifyPackFile(packFile, pubkeyFile);
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    let result;
    switch (command) {
      case 'init':
        result = cmdInit(rest);
        break;
      case 'keygen':
        result = cmdKeygen(rest);
        break;
      case 'bundle':
        result = cmdBundle(rest);
        break;
      case 'sign':
        result = cmdSign(rest);
        break;
      case 'verify':
        result = cmdVerify(rest);
        break;
      default:
        throw new Error(
          'Usage: termi-pack-cli <init|keygen|bundle|sign|verify> [...args]'
        );
    }
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
    process.exitCode = 1;
  }
}
