import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalizeTermiPackPayload,
  collectPackAssetPaths,
  findForbiddenPackKey,
  isSafeRelativeAssetPath,
  MAX_SIGNED_PACK_BYTES,
  TermiSignedPackSchema,
  type SignedPackErrorCode,
  type TermiPackPermission,
  type TermiSignedPack,
  type TermiUnsignedPack,
} from '@termi/shared';
import type { ExecutionPolicyEngine } from '../execution/policy-engine.js';
import type {
  SdkWasmExecutionContext,
  WasmExecutionResult,
  WasmPluginHost,
  WasmSecurityAuditEvent,
} from './wasm-plugin-host.js';

interface WasmValidatorGlobal {
  validate(bytes: Uint8Array): boolean;
}
const wasmValidator = (globalThis as unknown as { WebAssembly: WasmValidatorGlobal }).WebAssembly;

export interface TrustedPublisherRecord {
  fingerprint: string; // lowercase 64-hex SHA-256 of SPKI DER Ed25519 public key
  label: string;
  publicKeyPem: string;
  addedAt: number;
}

export interface SignedPackAssetCounts {
  themes: number;
  snippets: number;
  keymaps: number;
  wasmModules: number;
}

export type SignedPackVerificationResult =
  | {
      ok: true;
      pack: TermiSignedPack;
      publisherFingerprint: string;
      trustedPublisher: TrustedPublisherRecord | null;
      packSha256: string;
      requestedPermissions: TermiPackPermission[];
      counts: SignedPackAssetCounts;
    }
  | {
      ok: false;
      code: SignedPackErrorCode;
      error: string;
    };

export interface SignedPackPreviewResult {
  ok: boolean;
  code?: SignedPackErrorCode;
  error?: string;
  approvalToken?: string;
  pack?: {
    id: string;
    name: string;
    version: string;
    description: string;
    license: string;
    publisher: TermiSignedPack['publisher'];
    engines: TermiSignedPack['engines'];
    permissions: TermiPackPermission[];
    counts: SignedPackAssetCounts;
    wasmModules: Array<{
      id: string;
      name: string;
      path: string;
      sha256: string;
      byteLength: number;
      exportName: string;
      maxMemoryPages: number;
      timeoutMs: number;
      requiredPermissions: TermiPackPermission[];
    }>;
  };
  publisherFingerprint?: string;
  trustedPublisherLabel?: string;
  packSha256?: string;
}

export interface InstalledSignedPackRecord {
  pack: TermiSignedPack;
  publisherFingerprint: string;
  trustedPublisherLabel: string;
  packSha256: string;
  approvedPermissions: TermiPackPermission[];
  installedAt: number;
}

export interface InstalledSignedPackSummary {
  id: string;
  name: string;
  version: string;
  description: string;
  license: string;
  publisher: TermiSignedPack['publisher'];
  publisherFingerprint: string;
  trustedPublisherLabel: string;
  packSha256: string;
  approvedPermissions: TermiPackPermission[];
  installedAt: number;
  counts: SignedPackAssetCounts;
  wasmModules: Array<{
    id: string;
    name: string;
    exportName: string;
    sha256: string;
    byteLength: number;
    maxMemoryPages: number;
    timeoutMs: number;
    requiredPermissions: TermiPackPermission[];
  }>;
}

interface PendingInstallApproval {
  token: string;
  packSha256: string;
  publisherFingerprint: string;
  requiredPermissions: TermiPackPermission[];
  expiresAt: number;
}

const APPROVAL_TTL_MS = 5 * 60 * 1000;

export function computeEd25519Fingerprint(
  publicKeyPem: string
):
  | { ok: true; fingerprint: string; normalizedPem: string; spkiDer: Buffer }
  | { ok: false; error: string } {
  try {
    const trimmed = String(publicKeyPem ?? '').trim();
    const keyObj = crypto.createPublicKey(trimmed);
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      return {
        ok: false,
        error: `Expected an Ed25519 public key, received "${keyObj.asymmetricKeyType ?? 'unknown'}".`,
      };
    }
    const spkiDer = keyObj.export({ type: 'spki', format: 'der' }) as Buffer;
    const normalizedPem = keyObj.export({ type: 'spki', format: 'pem' }).toString();
    const fingerprint = crypto.createHash('sha256').update(spkiDer).digest('hex');
    return { ok: true, fingerprint, normalizedPem, spkiDer };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid Ed25519 public key PEM: ${err.message}` : 'Invalid Ed25519 public key.',
    };
  }
}

export function generateEd25519PublisherKeyPair(): {
  publicKeyPem: string;
  privateKeyPem: string;
  fingerprint: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const fingerprint = crypto.createHash('sha256').update(spkiDer).digest('hex');
  return { publicKeyPem, privateKeyPem, fingerprint };
}

export function computeAssetDigest(bytes: Uint8Array | Buffer | string): {
  sha256: string;
  byteLength: number;
} {
  const buf = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    byteLength: buf.byteLength,
  };
}

export function signTermiPack(
  unsignedPack: TermiUnsignedPack,
  privateKeyPem: string,
  signedAt = new Date().toISOString()
): TermiSignedPack {
  const privKey = crypto.createPrivateKey(privateKeyPem);
  if (privKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Private key must be Ed25519.');
  }
  const pubKey = crypto.createPublicKey(privKey);
  const publicKeyPem = pubKey.export({ type: 'spki', format: 'pem' }).toString();
  const spkiDer = pubKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const keyId = crypto.createHash('sha256').update(spkiDer).digest('hex');

  const payloadWithoutSignature: TermiUnsignedPack = {
    schemaVersion: 2,
    format: 'termi-pack',
    id: unsignedPack.id,
    name: unsignedPack.name,
    version: unsignedPack.version,
    publisher: {
      id: unsignedPack.publisher.id,
      name: unsignedPack.publisher.name,
      keyId,
    },
    description: unsignedPack.description,
    license: unsignedPack.license,
    engines: { termi: unsignedPack.engines.termi },
    permissions: [...unsignedPack.permissions],
    assets: unsignedPack.assets,
  };

  const canonical = canonicalizeTermiPackPayload(payloadWithoutSignature);
  const sig = crypto.sign(null, Buffer.from(canonical, 'utf8'), privKey).toString('base64');

  return {
    ...payloadWithoutSignature,
    signature: {
      algorithm: 'ed25519',
      keyId,
      publicKeyPem,
      value: sig,
      signedAt,
    },
  };
}

function fail(code: SignedPackErrorCode, error: string): SignedPackVerificationResult {
  return { ok: false, code, error };
}

/**
 * Strictly fail-closed verifier for `.termi-pack.json` v2 packs.
 * ZERO bypasses: rejects unsigned, malformed, tampered, untrusted, or traversal packs.
 */
export function verifySignedTermiPack(
  rawJson: string,
  options: {
    trustedPublishers: readonly TrustedPublisherRecord[];
    requireTrustedPublisher?: boolean;
  }
): SignedPackVerificationResult {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return fail('INVALID_JSON', 'Pack JSON is empty.');
  }
  const byteLength = Buffer.byteLength(rawJson, 'utf8');
  if (byteLength > MAX_SIGNED_PACK_BYTES) {
    return fail(
      'PAYLOAD_TOO_LARGE',
      `Pack JSON (${byteLength} bytes) exceeds ${MAX_SIGNED_PACK_BYTES} byte limit.`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return fail(
      'INVALID_JSON',
      err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON syntax.'
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return fail('INVALID_MANIFEST', 'Pack root must be a JSON object.');
  }

  const forbiddenKey = findForbiddenPackKey(parsed);
  if (forbiddenKey) {
    return fail('FORBIDDEN_KEY', `Forbidden key "${forbiddenKey}" detected in pack payload.`);
  }

  // Reject path traversal BEFORE schema validation so the caller receives PATH_TRAVERSAL explicitly
  for (const assetPath of collectPackAssetPaths(parsed)) {
    if (!isSafeRelativeAssetPath(assetPath)) {
      return fail('PATH_TRAVERSAL', `Unsafe asset path rejected: "${assetPath}".`);
    }
  }

  const rawObj = parsed as Record<string, unknown>;
  const rawSig = rawObj.signature;
  if (!rawSig || typeof rawSig !== 'object' || Array.isArray(rawSig)) {
    return fail('UNSIGNED_PACK', 'Pack is missing required Ed25519 signature block.');
  }
  const sigAlg = (rawSig as Record<string, unknown>).algorithm;
  if (sigAlg !== 'ed25519') {
    return fail(
      'UNSUPPORTED_SIGNATURE_ALGORITHM',
      `Unsupported signature algorithm "${String(sigAlg)}". Only "ed25519" is accepted.`
    );
  }

  const schemaRes = TermiSignedPackSchema.safeParse(parsed);
  if (!schemaRes.success) {
    const firstIssue = schemaRes.error.issues
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    return fail('INVALID_MANIFEST', firstIssue);
  }

  const pack = schemaRes.data;
  const keyInfo = computeEd25519Fingerprint(pack.signature.publicKeyPem);
  if (!keyInfo.ok) {
    return fail('INVALID_SIGNATURE', keyInfo.error);
  }
  const fingerprint = keyInfo.fingerprint;
  if (fingerprint !== pack.signature.keyId || fingerprint !== pack.publisher.keyId) {
    return fail(
      'KEY_ID_MISMATCH',
      `Publisher key fingerprint (${fingerprint.slice(0, 12)}…) does not match declared keyId.`
    );
  }

  const requireTrusted = options.requireTrustedPublisher !== false;
  let matchedTrusted: TrustedPublisherRecord | null = null;
  for (const rec of options.trustedPublishers) {
    if (rec.fingerprint === fingerprint) {
      const recKey = computeEd25519Fingerprint(rec.publicKeyPem);
      if (recKey.ok && recKey.spkiDer.equals(keyInfo.spkiDer)) {
        matchedTrusted = rec;
      }
      break;
    }
  }
  if (requireTrusted && !matchedTrusted) {
    return fail(
      'UNTRUSTED_PUBLISHER',
      `Publisher key ${fingerprint.slice(0, 16)}… is not in your local Trusted Publishers list.`
    );
  }

  // Reconstruct unsigned payload (everything except detached `signature`) and verify Ed25519 signature
  const { signature: sigBlock, ...unsignedPayload } = pack;
  let canonicalUnsigned: string;
  try {
    canonicalUnsigned = canonicalizeTermiPackPayload(unsignedPayload);
  } catch (err) {
    return fail('INVALID_MANIFEST', err instanceof Error ? err.message : 'Failed to canonicalize pack.');
  }

  let sigBytes: Buffer;
  try {
    sigBytes = Buffer.from(sigBlock.value, 'base64');
  } catch {
    return fail('INVALID_SIGNATURE', 'Signature value is not valid Base64.');
  }
  if (sigBytes.byteLength !== 64) {
    return fail(
      'INVALID_SIGNATURE',
      `Invalid Ed25519 signature byte length (${sigBytes.byteLength}; expected 64).`
    );
  }

  let verified = false;
  try {
    const pubKeyObj = crypto.createPublicKey(keyInfo.normalizedPem);
    verified = crypto.verify(null, Buffer.from(canonicalUnsigned, 'utf8'), pubKeyObj, sigBytes);
  } catch {
    verified = false;
  }
  if (!verified) {
    return fail(
      'INVALID_SIGNATURE',
      'Ed25519 signature verification failed (manifest or payload may have been tampered).'
    );
  }

  // Verify every asset digest, byteLength, WASM binary validity, and declared permissions
  const declaredPerms = new Set<TermiPackPermission>(pack.permissions);

  const themes = pack.assets.themes ?? [];
  if (themes.length > 0 && !declaredPerms.has('theme.register')) {
    return fail('PERMISSION_MISMATCH', 'Pack bundles themes without declaring "theme.register".');
  }
  for (const t of themes) {
    const digest = computeAssetDigest(canonicalizeTermiPackPayload(t.theme));
    if (digest.sha256 !== t.sha256 || digest.byteLength !== t.byteLength) {
      return fail('CHECKSUM_MISMATCH', `Theme asset checksum mismatch: "${t.path}".`);
    }
  }

  const snippets = pack.assets.snippets ?? [];
  if (snippets.length > 0 && !declaredPerms.has('snippet.register')) {
    return fail('PERMISSION_MISMATCH', 'Pack bundles snippets without declaring "snippet.register".');
  }
  for (const s of snippets) {
    const digest = computeAssetDigest(canonicalizeTermiPackPayload(s.items));
    if (digest.sha256 !== s.sha256 || digest.byteLength !== s.byteLength) {
      return fail('CHECKSUM_MISMATCH', `Snippet asset checksum mismatch: "${s.path}".`);
    }
  }

  const keymaps = pack.assets.keymaps ?? [];
  if (keymaps.length > 0 && !declaredPerms.has('keymap.register')) {
    return fail('PERMISSION_MISMATCH', 'Pack bundles keymaps without declaring "keymap.register".');
  }
  for (const k of keymaps) {
    const digest = computeAssetDigest(canonicalizeTermiPackPayload(k.bindings));
    if (digest.sha256 !== k.sha256 || digest.byteLength !== k.byteLength) {
      return fail('CHECKSUM_MISMATCH', `Keymap asset checksum mismatch: "${k.path}".`);
    }
  }

  const wasmModules = pack.assets.wasmModules ?? [];
  if (wasmModules.length > 0 && !declaredPerms.has('wasm.execute')) {
    return fail('PERMISSION_MISMATCH', 'Pack bundles WASM modules without declaring "wasm.execute".');
  }
  for (const mod of wasmModules) {
    for (const reqPerm of mod.requiredPermissions) {
      if (!declaredPerms.has(reqPerm)) {
        return fail(
          'PERMISSION_MISMATCH',
          `WASM module "${mod.id}" requires "${reqPerm}" which is missing from top-level permissions.`
        );
      }
    }
    const rawWasm = Buffer.from(mod.wasmBase64, 'base64');
    const digest = computeAssetDigest(rawWasm);
    if (digest.sha256 !== mod.sha256 || digest.byteLength !== mod.byteLength) {
      return fail('CHECKSUM_MISMATCH', `WASM asset checksum mismatch: "${mod.path}".`);
    }
    if (!wasmValidator.validate(rawWasm)) {
      return fail('WASM_VALIDATION_FAILED', `WASM module "${mod.id}" is not valid WebAssembly.`);
    }
  }

  const packSha256 = crypto
    .createHash('sha256')
    .update(canonicalizeTermiPackPayload(pack))
    .digest('hex');

  return {
    ok: true,
    pack,
    publisherFingerprint: fingerprint,
    trustedPublisher: matchedTrusted,
    packSha256,
    requestedPermissions: [...new Set(pack.permissions)],
    counts: {
      themes: themes.length,
      snippets: snippets.length,
      keymaps: keymaps.length,
      wasmModules: wasmModules.length,
    },
  };
}

function summarizeInstalledPack(rec: InstalledSignedPackRecord): InstalledSignedPackSummary {
  const { pack } = rec;
  return {
    id: pack.id,
    name: pack.name,
    version: pack.version,
    description: pack.description,
    license: pack.license,
    publisher: pack.publisher,
    publisherFingerprint: rec.publisherFingerprint,
    trustedPublisherLabel: rec.trustedPublisherLabel,
    packSha256: rec.packSha256,
    approvedPermissions: [...rec.approvedPermissions],
    installedAt: rec.installedAt,
    counts: {
      themes: pack.assets.themes?.length ?? 0,
      snippets: pack.assets.snippets?.length ?? 0,
      keymaps: pack.assets.keymaps?.length ?? 0,
      wasmModules: pack.assets.wasmModules?.length ?? 0,
    },
    wasmModules: (pack.assets.wasmModules ?? []).map((m) => ({
      id: m.id,
      name: m.name,
      exportName: m.exportName,
      sha256: m.sha256,
      byteLength: m.byteLength,
      maxMemoryPages: m.maxMemoryPages,
      timeoutMs: m.timeoutMs,
      requiredPermissions: [...m.requiredPermissions],
    })),
  };
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * Local-first Signed Pack & Trusted Publishers Manager (zero public marketplace, zero telemetry).
 * Enforces Ed25519 signature verification + asset SHA-256 + explicit permission approval modal token.
 */
export class SignedPackService {
  private trustedPublishers = new Map<string, TrustedPublisherRecord>();
  private installedPacks = new Map<string, InstalledSignedPackRecord>();
  private pendingApprovals = new Map<string, PendingInstallApproval>();
  private readonly publishersPath: string | null;
  private readonly packsPath: string | null;

  constructor(
    storageDir: string | undefined,
    private readonly wasmHost: WasmPluginHost,
    private readonly policy?: ExecutionPolicyEngine
  ) {
    this.publishersPath = storageDir ? path.join(storageDir, 'trusted-publishers.json') : null;
    this.packsPath = storageDir ? path.join(storageDir, 'signed-packs.json') : null;
    this.load();
  }

  private load(): void {
    if (this.publishersPath && fs.existsSync(this.publishersPath)) {
      try {
        const arr = JSON.parse(fs.readFileSync(this.publishersPath, 'utf8'));
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (item && typeof item.fingerprint === 'string' && typeof item.publicKeyPem === 'string') {
              const check = computeEd25519Fingerprint(item.publicKeyPem);
              if (check.ok && check.fingerprint === item.fingerprint) {
                this.trustedPublishers.set(check.fingerprint, {
                  fingerprint: check.fingerprint,
                  label: String(item.label || 'Trusted Publisher').slice(0, 80),
                  publicKeyPem: check.normalizedPem,
                  addedAt: Number(item.addedAt) || Date.now(),
                });
              }
            }
          }
        }
      } catch {
        this.trustedPublishers.clear();
      }
    }

    if (this.packsPath && fs.existsSync(this.packsPath)) {
      try {
        const arr = JSON.parse(fs.readFileSync(this.packsPath, 'utf8'));
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (item && item.pack && typeof item.pack.id === 'string' && Array.isArray(item.approvedPermissions)) {
              const parsed = TermiSignedPackSchema.safeParse(item.pack);
              if (parsed.success) {
                this.installedPacks.set(parsed.data.id, {
                  pack: parsed.data,
                  publisherFingerprint: String(item.publisherFingerprint || parsed.data.publisher.keyId),
                  trustedPublisherLabel: String(item.trustedPublisherLabel || parsed.data.publisher.name),
                  packSha256: String(item.packSha256 || ''),
                  approvedPermissions: item.approvedPermissions,
                  installedAt: Number(item.installedAt) || Date.now(),
                });
              }
            }
          }
        }
      } catch {
        this.installedPacks.clear();
      }
    }
  }

  private savePublishers(): void {
    if (!this.publishersPath) return;
    try {
      writeJsonAtomic(this.publishersPath, Array.from(this.trustedPublishers.values()));
    } catch {
      // Non-fatal
    }
  }

  private savePacks(): void {
    if (!this.packsPath) return;
    try {
      writeJsonAtomic(this.packsPath, Array.from(this.installedPacks.values()));
    } catch {
      // Non-fatal
    }
  }

  private sweepExpiredApprovals(): void {
    const now = Date.now();
    for (const [token, rec] of this.pendingApprovals.entries()) {
      if (rec.expiresAt <= now) {
        this.pendingApprovals.delete(token);
      }
    }
  }

  public listTrustedPublishers(): TrustedPublisherRecord[] {
    return Array.from(this.trustedPublishers.values()).sort((a, b) => b.addedAt - a.addedAt);
  }

  public addTrustedPublisher(req: {
    label: string;
    publicKeyPem: string;
  }):
    | { ok: true; publisher: TrustedPublisherRecord; publishers: TrustedPublisherRecord[] }
    | { ok: false; error: string; publishers: TrustedPublisherRecord[] } {
    const label = String(req.label ?? '').trim().slice(0, 80);
    if (!label) {
      return { ok: false, error: 'Publisher label is required.', publishers: this.listTrustedPublishers() };
    }
    const parsed = computeEd25519Fingerprint(req.publicKeyPem);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error, publishers: this.listTrustedPublishers() };
    }
    const rec: TrustedPublisherRecord = {
      fingerprint: parsed.fingerprint,
      label,
      publicKeyPem: parsed.normalizedPem,
      addedAt: Date.now(),
    };
    this.trustedPublishers.set(rec.fingerprint, rec);
    this.savePublishers();
    return { ok: true, publisher: rec, publishers: this.listTrustedPublishers() };
  }

  public removeTrustedPublisher(fingerprint: string): {
    ok: boolean;
    publishers: TrustedPublisherRecord[];
  } {
    const ok = this.trustedPublishers.delete(fingerprint);
    if (ok) this.savePublishers();
    return { ok, publishers: this.listTrustedPublishers() };
  }

  public listInstalledPacks(): InstalledSignedPackSummary[] {
    return Array.from(this.installedPacks.values())
      .map(summarizeInstalledPack)
      .sort((a, b) => b.installedAt - a.installedAt);
  }

  /**
   * Verifies a signed `.termi-pack.json` fail-closed and issues a single-use
   * approval token for the Permission Approval Modal when valid and trusted.
   */
  public verifyPackForInstall(rawJson: string): SignedPackPreviewResult {
    this.sweepExpiredApprovals();
    const res = verifySignedTermiPack(rawJson, {
      trustedPublishers: this.listTrustedPublishers(),
      requireTrustedPublisher: true,
    });
    if (!res.ok) {
      return { ok: false, code: res.code, error: res.error };
    }

    const token = crypto.randomBytes(24).toString('hex');
    this.pendingApprovals.set(token, {
      token,
      packSha256: res.packSha256,
      publisherFingerprint: res.publisherFingerprint,
      requiredPermissions: [...res.requestedPermissions],
      expiresAt: Date.now() + APPROVAL_TTL_MS,
    });

    return {
      ok: true,
      approvalToken: token,
      publisherFingerprint: res.publisherFingerprint,
      trustedPublisherLabel: res.trustedPublisher?.label ?? res.pack.publisher.name,
      packSha256: res.packSha256,
      pack: {
        id: res.pack.id,
        name: res.pack.name,
        version: res.pack.version,
        description: res.pack.description,
        license: res.pack.license,
        publisher: res.pack.publisher,
        engines: res.pack.engines,
        permissions: res.requestedPermissions,
        counts: res.counts,
        wasmModules: (res.pack.assets.wasmModules ?? []).map((m) => ({
          id: m.id,
          name: m.name,
          path: m.path,
          sha256: m.sha256,
          byteLength: m.byteLength,
          exportName: m.exportName,
          maxMemoryPages: m.maxMemoryPages,
          timeoutMs: m.timeoutMs,
          requiredPermissions: [...m.requiredPermissions],
        })),
      },
    };
  }

  /**
   * Completes installation ONLY when:
   * 1. Pack re-verifies fail-closed (Ed25519 + trusted publisher + asset SHA-256).
   * 2. Single-use approval token matches exact `packSha256`.
   * 3. User explicitly approved every declared permission.
   */
  public installApprovedPack(req: {
    rawJson: string;
    approvalToken: string;
    approvedPermissions: readonly TermiPackPermission[];
  }):
    | { ok: true; installed: InstalledSignedPackSummary; packs: InstalledSignedPackSummary[] }
    | { ok: false; code: SignedPackErrorCode; error: string; packs: InstalledSignedPackSummary[] } {
    this.sweepExpiredApprovals();
    const res = verifySignedTermiPack(req.rawJson, {
      trustedPublishers: this.listTrustedPublishers(),
      requireTrustedPublisher: true,
    });
    if (!res.ok) {
      return {
        ok: false,
        code: res.code,
        error: res.error,
        packs: this.listInstalledPacks(),
      };
    }

    const pending = this.pendingApprovals.get(req.approvalToken);
    if (
      !pending ||
      pending.packSha256 !== res.packSha256 ||
      pending.publisherFingerprint !== res.publisherFingerprint
    ) {
      return {
        ok: false,
        code: 'PERMISSION_APPROVAL_REQUIRED',
        error: 'Explicit permission approval is missing, expired, or does not match this pack.',
        packs: this.listInstalledPacks(),
      };
    }

    const approvedSet = new Set<TermiPackPermission>(req.approvedPermissions);
    const missing = res.requestedPermissions.filter((p) => !approvedSet.has(p));
    if (missing.length > 0) {
      return {
        ok: false,
        code: 'PERMISSION_APPROVAL_REQUIRED',
        error: `Missing user approval for required permission(s): ${missing.join(', ')}.`,
        packs: this.listInstalledPacks(),
      };
    }

    // Consume single-use token
    this.pendingApprovals.delete(req.approvalToken);

    const record: InstalledSignedPackRecord = {
      pack: res.pack,
      publisherFingerprint: res.publisherFingerprint,
      trustedPublisherLabel: res.trustedPublisher?.label ?? res.pack.publisher.name,
      packSha256: res.packSha256,
      approvedPermissions: res.requestedPermissions,
      installedAt: Date.now(),
    };
    this.installedPacks.set(res.pack.id, record);
    this.savePacks();

    this.policy?.recordAudit({
      source: 'plugin',
      action: `signed-pack-install:${res.pack.id}@${res.pack.version}`,
      executable: 'ed25519-verify',
      args: [res.publisherFingerprint.slice(0, 12), `perms=[${res.requestedPermissions.join(',')}]`],
      cwd: 'local-store',
      riskLevel: res.requestedPermissions.some((p) =>
        p === 'terminal.read_output' || p === 'terminal.transform_line' || p === 'workspace.read_metadata'
      )
        ? 'caution'
        : 'safe',
      approved: true,
      exitCode: 0,
      ok: true,
      elapsedMs: 0,
    });

    return {
      ok: true,
      installed: summarizeInstalledPack(record),
      packs: this.listInstalledPacks(),
    };
  }

  public uninstallPack(packId: string): { ok: boolean; packs: InstalledSignedPackSummary[] } {
    const ok = this.installedPacks.delete(packId);
    if (ok) this.savePacks();
    return { ok, packs: this.listInstalledPacks() };
  }

  public async runInstalledWasmModule(req: {
    packId: string;
    moduleId: string;
    inputText?: string;
    args?: number[];
    context?: SdkWasmExecutionContext;
  }): Promise<WasmExecutionResult> {
    const record = this.installedPacks.get(req.packId);
    if (!record) {
      return {
        ok: false,
        pluginId: `${req.packId}:${req.moduleId}`,
        elapsedMs: 0,
        errorCode: 'EXECUTION_ERROR',
        error: `Signed pack "${req.packId}" is not installed.`,
      };
    }
    const mod = (record.pack.assets.wasmModules ?? []).find((m) => m.id === req.moduleId);
    if (!mod) {
      return {
        ok: false,
        pluginId: `${req.packId}:${req.moduleId}`,
        elapsedMs: 0,
        errorCode: 'EXECUTION_ERROR',
        error: `WASM module "${req.moduleId}" not found in pack "${req.packId}".`,
      };
    }

    const wasmBytes = Buffer.from(mod.wasmBase64, 'base64');
    const digest = computeAssetDigest(wasmBytes);
    if (digest.sha256 !== mod.sha256 || digest.byteLength !== mod.byteLength) {
      return {
        ok: false,
        pluginId: `${req.packId}:${req.moduleId}`,
        elapsedMs: 0,
        errorCode: 'INVALID_WASM',
        error: 'CHECKSUM_MISMATCH: Stored WASM binary digest does not match signed manifest.',
      };
    }

    const res = await this.wasmHost.executeSignedPackWasm({
      pluginId: `${req.packId}:${mod.id}`,
      wasmBytes,
      exportName: mod.exportName,
      maxMemoryPages: mod.maxMemoryPages,
      timeoutMs: mod.timeoutMs,
      declaredPermissions: record.pack.permissions,
      approvedPermissions: record.approvedPermissions,
      inputText: req.inputText,
      args: req.args,
      context: req.context,
    });

    if (res.ok) {
      return {
        ...res,
        summary: `${mod.name}: result=${res.value} (${res.elapsedMs} ms)`,
      };
    }
    return res;
  }

  public getSecurityEvents(limit = 50): WasmSecurityAuditEvent[] {
    return this.wasmHost.getSecurityEvents(limit);
  }
}
