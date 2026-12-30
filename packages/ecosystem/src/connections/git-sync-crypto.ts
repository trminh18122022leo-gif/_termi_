/**
 * Authenticated Encryption Helpers for Private Git Sync (Prompt 16).
 *
 * Construction:
 * - KDF: Argon2id via `@noble/hashes@2.5.1` (MIT, zero transitive deps).
 *   Required because Electron 45.8.2 bundles BoringSSL (`openssl: "0.0.0"`) which throws
 *   `ERR_CRYPTO_ARGON2_NOT_SUPPORTED` for native `node:crypto.argon2Sync`.
 * - Production defaults follow OWASP Argon2id guidance: m=65536 KiB (64 MiB), t=3, p=1, dkLen=32.
 * - Cipher: AES-256-GCM (`node:crypto`) with fresh 12-byte CSPRNG nonce per write.
 * - AAD: `termi-git-sync:v1:<logicalEntityPath>` binds ciphertext to its exact file path,
 *   preventing silent file-swapping attacks between hosts/groups/identities.
 */
import crypto from 'node:crypto';
import { argon2id } from '@noble/hashes/argon2.js';

export interface Argon2idParams {
  m: number; // memory in KiB
  t: number; // iterations (passes)
  p: number; // parallelism
  dkLen: number; // derived key bytes (32 for AES-256)
}

export const OWASP_ARGON2ID_PARAMS: Argon2idParams = Object.freeze({
  m: 65536, // 64 MiB
  t: 3,
  p: 1,
  dkLen: 32,
});

export interface EncryptedEntityEnvelope {
  schemaVersion: 1;
  alg: 'AES-256-GCM';
  entityPath: string;
  nonce: string; // base64, 12 bytes
  tag: string; // base64, 16 bytes
  ciphertext: string; // base64
}

export interface GitSyncKdfMetadata {
  schemaVersion: 1;
  kdf: 'argon2id';
  salt: string; // base64, 32 bytes
  params: Argon2idParams;
  canary: EncryptedEntityEnvelope;
}

const KDF_ENTITY_PATH = 'vault/kdf.json';
const CANARY_PAYLOAD = { marker: 'TERMI_GIT_SYNC_CANARY_V1' };

function makeAad(entityPath: string): Buffer {
  const normalized = entityPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return Buffer.from(`termi-git-sync:v1:${normalized}`, 'utf8');
}

export function deriveSyncKey(
  passphrase: string,
  salt: Buffer,
  params: Argon2idParams = OWASP_ARGON2ID_PARAMS
): Buffer {
  if (!passphrase || passphrase.length === 0) {
    throw new Error('Sync passphrase must not be empty.');
  }
  const passBytes = Buffer.from(passphrase, 'utf8');
  try {
    const derived = argon2id(passBytes, salt, {
      m: params.m,
      t: params.t,
      p: params.p,
      dkLen: params.dkLen,
    });
    const keyBuf = Buffer.from(derived);
    derived.fill(0);
    return keyBuf;
  } finally {
    passBytes.fill(0);
  }
}

export function encryptEntityEnvelope(
  entityPath: string,
  payloadObj: unknown,
  key: Buffer
): EncryptedEntityEnvelope {
  if (key.byteLength !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte key.');
  }
  const normalizedPath = entityPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(makeAad(normalizedPath));

  const plaintext = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  try {
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      schemaVersion: 1,
      alg: 'AES-256-GCM',
      entityPath: normalizedPath,
      nonce: nonce.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
  } finally {
    plaintext.fill(0);
  }
}

export function decryptEntityEnvelope<T>(
  expectedEntityPath: string,
  envelope: EncryptedEntityEnvelope,
  key: Buffer
): { ok: true; data: T } | { ok: false; error: string } {
  if (!envelope || envelope.schemaVersion !== 1 || envelope.alg !== 'AES-256-GCM') {
    return { ok: false, error: 'Unsupported or corrupted encrypted envelope.' };
  }
  if (key.byteLength !== 32) {
    return { ok: false, error: 'Invalid decryption key length.' };
  }
  const normalizedExpected = expectedEntityPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (envelope.entityPath !== normalizedExpected) {
    return {
      ok: false,
      error: `AAD entity path mismatch: expected "${normalizedExpected}", got "${envelope.entityPath}".`,
    };
  }
  try {
    const nonce = Buffer.from(envelope.nonce, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
    if (nonce.byteLength !== 12 || tag.byteLength !== 16) {
      return { ok: false, error: 'Invalid nonce or authentication tag length.' };
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(makeAad(normalizedExpected));
    decipher.setAuthTag(tag);
    const plainBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    try {
      const parsed = JSON.parse(plainBuf.toString('utf8')) as T;
      return { ok: true, data: parsed };
    } finally {
      plainBuf.fill(0);
    }
  } catch {
    return { ok: false, error: 'Authentication failed (wrong passphrase or tampered ciphertext).' };
  }
}

export function createKdfMetadata(
  passphrase: string,
  params: Argon2idParams = OWASP_ARGON2ID_PARAMS
): { metadata: GitSyncKdfMetadata; key: Buffer } {
  const salt = crypto.randomBytes(32);
  const key = deriveSyncKey(passphrase, salt, params);
  const canary = encryptEntityEnvelope(KDF_ENTITY_PATH, CANARY_PAYLOAD, key);
  return {
    metadata: {
      schemaVersion: 1,
      kdf: 'argon2id',
      salt: salt.toString('base64'),
      params: { ...params },
      canary,
    },
    key,
  };
}

export function verifyKdfPassphrase(
  metadata: GitSyncKdfMetadata,
  passphrase: string
): { ok: true; key: Buffer } | { ok: false; code: 'WRONG_PASSPHRASE' | 'CORRUPT_KDF'; error: string } {
  if (
    !metadata ||
    metadata.schemaVersion !== 1 ||
    metadata.kdf !== 'argon2id' ||
    !metadata.salt ||
    !metadata.params ||
    !metadata.canary
  ) {
    return { ok: false, code: 'CORRUPT_KDF', error: 'Invalid or corrupt vault/kdf.json metadata.' };
  }
  const salt = Buffer.from(metadata.salt, 'base64');
  if (salt.byteLength < 16) {
    return { ok: false, code: 'CORRUPT_KDF', error: 'KDF salt length is too short.' };
  }
  let key: Buffer;
  try {
    key = deriveSyncKey(passphrase, salt, metadata.params);
  } catch (err) {
    return {
      ok: false,
      code: 'WRONG_PASSPHRASE',
      error: err instanceof Error ? err.message : 'Key derivation failed.',
    };
  }
  const check = decryptEntityEnvelope<{ marker?: string }>(KDF_ENTITY_PATH, metadata.canary, key);
  if (!check.ok || check.data?.marker !== CANARY_PAYLOAD.marker) {
    key.fill(0);
    return {
      ok: false,
      code: 'WRONG_PASSPHRASE',
      error: 'Wrong sync passphrase or tampered vault/kdf.json.',
    };
  }
  return { ok: true, key };
}
