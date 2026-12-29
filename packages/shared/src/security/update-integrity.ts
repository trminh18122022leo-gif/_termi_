export type UpdateDistributionChannel =
  | 'development'
  | 'unsigned-rc'
  | 'msix-store'
  | 'package-manager'
  | 'signed-release';

export interface UpdateIntegrityStatus {
  channel: UpdateDistributionChannel;
  autoUpdateEnabled: boolean;
  requiresSignedRelease: boolean;
  trustedReleaseHost: string;
  userControlled: true;
  reason: string;
}

export const TRUSTED_UPDATE_ORIGINS = [
  'https://github.com/trminh18122022leo-gif/_termi_/releases/',
  'https://github.com/termi-dev/termi/releases/',
  'https://releases.termi.dev/',
] as const;

export const DEFAULT_TRUSTED_RELEASE_HOST = 'github.com/termi-dev/termi/releases';

export type UpdaterPhase =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'installing'
  | 'error'
  | 'rolled-back';

export type UpdaterErrorCode =
  | 'UPDATE_DISABLED_CHANNEL'
  | 'NETWORK_ERROR'
  | 'MANIFEST_INVALID'
  | 'ORIGIN_UNTRUSTED'
  | 'DOWNLOAD_INTERRUPTED'
  | 'SHA512_MISMATCH'
  | 'SIGNATURE_INVALID'
  | 'SIGNATURE_VERIFIER_ERROR'
  | 'PUBLISHER_MISMATCH'
  | 'TOCTOU_VERIFICATION_FAILED'
  | 'INSTALL_FAILED_ROLLED_BACK';

export interface ParsedLatestYmlFile {
  url: string;
  sha512: string;
  size?: number;
}

export interface ParsedLatestYml {
  version: string;
  path: string;
  sha512: string;
  size?: number;
  releaseDate?: string;
  files: ParsedLatestYmlFile[];
}

export interface AuthenticodeSignatureInfo {
  status: string;
  statusMessage?: string;
  signerSubject?: string;
  signerThumbprint?: string;
  verifierError?: boolean;
}

export interface AuthenticodeCheckResult {
  ok: boolean;
  code?: 'SIGNATURE_INVALID' | 'SIGNATURE_VERIFIER_ERROR' | 'PUBLISHER_MISMATCH';
  reason?: string;
  signerSubject?: string;
  signerThumbprint?: string;
}

export interface UpdaterStateSnapshot {
  phase: UpdaterPhase;
  channel: UpdateDistributionChannel;
  autoUpdateEnabled: boolean;
  currentVersion: string;
  availableVersion: string | null;
  downloadedBytes: number;
  totalBytes: number | null;
  progressPercent: number | null;
  stagedFilePath: string | null;
  verifiedSigner: string | null;
  lastCheckedAt: string | null;
  errorCode: UpdaterErrorCode | null;
  errorDetail: string | null;
}

/**
 * Evaluates whether automatic updates may be enabled for the current build/channel.
 * Unsigned builds, local dev runs, Microsoft Store (MSIX), and package-manager installs
 * strictly disable in-app auto-updating to preserve OS/channel update integrity.
 */
export function evaluateUpdateIntegrityPolicy(context: {
  isPackaged: boolean;
  isSignedBuild: boolean;
  isWindowsStore?: boolean;
  isPackageManagerManaged?: boolean;
  releaseChannel?: UpdateDistributionChannel;
  trustedReleaseHost?: string;
}): UpdateIntegrityStatus {
  const trustedReleaseHost = context.trustedReleaseHost?.trim() || DEFAULT_TRUSTED_RELEASE_HOST;

  if (!context.isPackaged) {
    return {
      channel: 'development',
      autoUpdateEnabled: false,
      requiresSignedRelease: true,
      trustedReleaseHost,
      userControlled: true,
      reason: 'In-app auto-updater is disabled in unpackaged development builds.',
    };
  }

  if (context.isWindowsStore || context.releaseChannel === 'msix-store') {
    return {
      channel: 'msix-store',
      autoUpdateEnabled: false,
      requiresSignedRelease: true,
      trustedReleaseHost: 'Microsoft Store',
      userControlled: true,
      reason: 'Updates are managed exclusively by Microsoft Store (MSIX); in-app updater is disabled.',
    };
  }

  if (context.isPackageManagerManaged || context.releaseChannel === 'package-manager') {
    return {
      channel: 'package-manager',
      autoUpdateEnabled: false,
      requiresSignedRelease: true,
      trustedReleaseHost: 'OS Package Manager',
      userControlled: true,
      reason: 'Updates are managed by your system package manager; in-app updater is disabled.',
    };
  }

  if (!context.isSignedBuild || context.releaseChannel === 'unsigned-rc') {
    return {
      channel: 'unsigned-rc',
      autoUpdateEnabled: false,
      requiresSignedRelease: true,
      trustedReleaseHost,
      userControlled: true,
      reason:
        'Unsigned release-candidate build: in-app auto-update is strictly disabled until signed production releases are verified.',
    };
  }

  return {
    channel: 'signed-release',
    autoUpdateEnabled: true,
    requiresSignedRelease: true,
    trustedReleaseHost,
    userControlled: true,
    reason:
      'Signed GA release build: user-controlled updates verify HTTPS release origin, Authenticode signature, and SHA-512 digest before applying.',
  };
}

/**
 * Validates that a candidate update artifact URL belongs to an HTTPS trusted release origin.
 * Loopback HTTP/HTTPS (`127.0.0.1`) is rejected by default and permitted ONLY when
 * explicitly enabled for isolated offline Clean-VM verification (never weakening SHA-512
 * or Authenticode signature checks).
 */
export function validateUpdateSourceUrl(
  rawUrl: string,
  options?: { allowLoopbackHttp?: boolean }
): { ok: true; url: string } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Malformed update URL.' };
  }

  const allowLoopback = Boolean(options?.allowLoopbackHttp);
  if (allowLoopback && parsed.hostname === '127.0.0.1' && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
    return { ok: true, url: parsed.toString() };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: `Insecure update protocol rejected: ${parsed.protocol}` };
  }

  const normalized = parsed.toString();
  const allowed = TRUSTED_UPDATE_ORIGINS.some((prefix) => normalized.startsWith(prefix));
  if (!allowed) {
    return { ok: false, reason: `Untrusted update origin rejected: ${parsed.origin}` };
  }

  return { ok: true, url: normalized };
}

/**
 * Rejects path traversal, separators, drive letters, and non-.exe update artifact names.
 */
export function validateUpdateArtifactFilename(filename: string): boolean {
  const trimmed = filename.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes(':')) {
    return false;
  }
  return /^[A-Za-z0-9._-]+\.exe$/.test(trimmed);
}

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Compares two SemVer strings including dot-separated prerelease identifiers.
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareSemverVersions(a: string, b: string): number {
  const ma = SEMVER_RE.exec(a.trim());
  const mb = SEMVER_RE.exec(b.trim());
  if (!ma || !mb) {
    throw new Error(`Invalid SemVer comparison: "${a}" vs "${b}"`);
  }
  for (let i = 1; i <= 3; i++) {
    const na = Number(ma[i]);
    const nb = Number(mb[i]);
    if (na !== nb) return na < nb ? -1 : 1;
  }
  const pa = ma[4];
  const pb = mb[4];
  if (!pa && !pb) return 0;
  if (!pa) return 1;
  if (!pb) return -1;

  const ida = pa.split('.');
  const idb = pb.split('.');
  const len = Math.max(ida.length, idb.length);
  for (let i = 0; i < len; i++) {
    const xa = ida[i];
    const xb = idb[i];
    if (xa === undefined) return -1;
    if (xb === undefined) return 1;
    if (xa === xb) continue;
    const isNumA = /^\d+$/.test(xa);
    const isNumB = /^\d+$/.test(xb);
    if (isNumA && isNumB) {
      const na = Number(xa);
      const nb = Number(xb);
      return na < nb ? -1 : 1;
    }
    if (isNumA) return -1;
    if (isNumB) return 1;
    return xa < xb ? -1 : 1;
  }
  return 0;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"')))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function decodeBase64Bytes(b64: string): Uint8Array | null {
  const trimmed = b64.trim();
  if (!trimmed || !/^[A-Za-z0-9+/]+=*$/.test(trimmed) || trimmed.length % 4 !== 0) {
    return null;
  }
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(trimmed, 'base64');
      // Verify canonical base64 round-trip to reject malformed trailing bits
      if (buf.toString('base64') !== trimmed) return null;
      return new Uint8Array(buf);
    }
    const bin = atob(trimmed);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Constant-time SHA-512 digest verification for base64-encoded 64-byte digests (electron-builder latest.yml).
 */
export function verifyBase64Sha512Digest(actualBase64: string, expectedBase64: string): boolean {
  const actual = decodeBase64Bytes(actualBase64);
  const expected = decodeBase64Bytes(expectedBase64);
  if (!actual || !expected || actual.length !== 64 || expected.length !== 64) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < 64; i++) {
    diff |= actual[i] ^ expected[i];
  }
  return diff === 0;
}

/**
 * Strict line-oriented parser for electron-builder `latest.yml` manifests (zero YAML library deps).
 */
export function parseLatestYml(
  rawYaml: string
): { ok: true; manifest: ParsedLatestYml } | { ok: false; reason: string } {
  const normalized = rawYaml.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  let version = '';
  let topPath = '';
  let topSha512 = '';
  let releaseDate: string | undefined;
  const files: ParsedLatestYmlFile[] = [];
  let inFiles = false;
  let currentFile: Partial<ParsedLatestYmlFile> | null = null;

  const flushFile = () => {
    if (currentFile && (currentFile.url || currentFile.sha512 || currentFile.size !== undefined)) {
      files.push({
        url: currentFile.url ?? '',
        sha512: currentFile.sha512 ?? '',
        ...(currentFile.size !== undefined ? { size: currentFile.size } : {}),
      });
    }
    currentFile = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (/^files\s*:\s*$/.test(rawLine)) {
      inFiles = true;
      continue;
    }

    if (inFiles) {
      const listMatch = /^\s*-\s+([A-Za-z0-9_]+)\s*:\s*(.*)$/.exec(rawLine);
      if (listMatch) {
        flushFile();
        currentFile = {};
        const key = listMatch[1];
        const val = unquoteYamlScalar(listMatch[2]);
        if (key === 'url') currentFile.url = val;
        else if (key === 'sha512') currentFile.sha512 = val;
        else if (key === 'size' && /^\d+$/.test(val)) currentFile.size = Number(val);
        continue;
      }
      const nestedMatch = /^\s{2,}([A-Za-z0-9_]+)\s*:\s*(.*)$/.exec(rawLine);
      if (nestedMatch && currentFile) {
        const key = nestedMatch[1];
        const val = unquoteYamlScalar(nestedMatch[2]);
        if (key === 'url') currentFile.url = val;
        else if (key === 'sha512') currentFile.sha512 = val;
        else if (key === 'size' && /^\d+$/.test(val)) currentFile.size = Number(val);
        continue;
      }
      if (!/^\s/.test(rawLine)) {
        flushFile();
        inFiles = false;
      }
    }

    const topMatch = /^([A-Za-z0-9_]+)\s*:\s*(.*)$/.exec(rawLine);
    if (topMatch) {
      const key = topMatch[1];
      const val = unquoteYamlScalar(topMatch[2]);
      if (key === 'version') version = val;
      else if (key === 'path') topPath = val;
      else if (key === 'sha512') topSha512 = val;
      else if (key === 'releaseDate') releaseDate = val;
    }
  }
  flushFile();

  if (!version || !SEMVER_RE.test(version)) {
    return { ok: false, reason: `Invalid or missing version in latest.yml: "${version}"` };
  }

  const candidatePath = topPath || files[0]?.url || '';
  if (!validateUpdateArtifactFilename(candidatePath)) {
    return { ok: false, reason: `Invalid or unsafe artifact filename in latest.yml: "${candidatePath}"` };
  }

  const candidateSha = topSha512 || files[0]?.sha512 || '';
  const decodedSha = decodeBase64Bytes(candidateSha);
  if (!decodedSha || decodedSha.length !== 64) {
    return { ok: false, reason: 'Invalid or missing base64 SHA-512 digest in latest.yml.' };
  }

  for (const f of files) {
    if (!validateUpdateArtifactFilename(f.url)) {
      return { ok: false, reason: `Invalid or unsafe file entry in latest.yml: "${f.url}"` };
    }
    const d = decodeBase64Bytes(f.sha512);
    if (!d || d.length !== 64) {
      return { ok: false, reason: `Invalid SHA-512 digest for file entry "${f.url}" in latest.yml.` };
    }
  }

  const primaryFile = files.find((f) => f.url === candidatePath) ?? files[0];
  return {
    ok: true,
    manifest: {
      version,
      path: candidatePath,
      sha512: candidateSha,
      ...(primaryFile?.size !== undefined ? { size: primaryFile.size } : {}),
      ...(releaseDate ? { releaseDate } : {}),
      files: files.length > 0 ? files : [{ url: candidatePath, sha512: candidateSha }],
    },
  };
}

function extractCommonName(dn: string): string | null {
  const match = /(?:^|,)\s*CN\s*=\s*(?:"([^"]+)"|([^,]+))/i.exec(dn);
  const raw = match ? (match[1] ?? match[2] ?? '') : '';
  return raw.trim() || null;
}

/**
 * Evaluates Authenticode signature status and expected publisher DN/CN and/or certificate thumbprint strictly (fail-closed).
 * Rejects signatures when neither expectedPublisher nor expectedThumbprint is configured.
 */
export function evaluateAuthenticodeVerification(
  sig: AuthenticodeSignatureInfo,
  expected?: string | { expectedPublisher?: string; expectedThumbprint?: string }
): AuthenticodeCheckResult {
  const status = (sig.status ?? '').trim();
  const subject = (sig.signerSubject ?? '').trim();
  const thumbprint = (sig.signerThumbprint ?? '').trim() || undefined;

  if (
    sig.verifierError === true ||
    status === 'VerifierError' ||
    status === 'Timeout' ||
    status === 'UnsupportedPlatform'
  ) {
    return {
      ok: false,
      code: 'SIGNATURE_VERIFIER_ERROR',
      reason: `Authenticode verifier failed ("${status || 'VerifierError'}")${sig.statusMessage ? `: ${sig.statusMessage}` : '.'}`,
      signerSubject: subject || undefined,
      signerThumbprint: thumbprint,
    };
  }

  if (status !== 'Valid') {
    return {
      ok: false,
      code: 'SIGNATURE_INVALID',
      reason: `Authenticode signature status is "${status || 'Unknown'}"${sig.statusMessage ? `: ${sig.statusMessage}` : '.'}`,
      signerSubject: subject || undefined,
      signerThumbprint: thumbprint,
    };
  }

  if (!subject) {
    return {
      ok: false,
      code: 'SIGNATURE_INVALID',
      reason: 'Authenticode signature is missing signer certificate subject.',
      signerThumbprint: thumbprint,
    };
  }

  const expectedPublisher =
    typeof expected === 'string' ? expected.trim() : (expected?.expectedPublisher ?? '').trim();
  const expectedThumbprint =
    typeof expected === 'string'
      ? ''
      : (expected?.expectedThumbprint ?? '').replace(/\s+/g, '').trim().toLowerCase();

  // Fail-closed: never accept arbitrary Valid third-party certificates without a pinned publisher or thumbprint
  if (!expectedPublisher && !expectedThumbprint) {
    return {
      ok: false,
      code: 'PUBLISHER_MISMATCH',
      reason: 'No expected publisher or certificate thumbprint configured (fail-closed).',
      signerSubject: subject,
      signerThumbprint: thumbprint,
    };
  }

  if (expectedPublisher) {
    const normSubject = subject.replace(/\s+/g, ' ').trim().toLowerCase();
    const normExpected = expectedPublisher.replace(/\s+/g, ' ').trim().toLowerCase();
    const subjectCn = extractCommonName(subject)?.toLowerCase() ?? null;
    const expectedCn = extractCommonName(expectedPublisher)?.toLowerCase() ?? normExpected;

    const exactMatch = normSubject === normExpected;
    const cnMatch = Boolean(subjectCn && expectedCn && subjectCn === expectedCn);

    if (!exactMatch && !cnMatch) {
      return {
        ok: false,
        code: 'PUBLISHER_MISMATCH',
        reason: `Signer "${subject}" does not match expected publisher "${expectedPublisher}".`,
        signerSubject: subject,
        signerThumbprint: thumbprint,
      };
    }
  }

  if (expectedThumbprint) {
    const normActualThumb = (thumbprint ?? '').replace(/\s+/g, '').toLowerCase();
    if (!normActualThumb || normActualThumb !== expectedThumbprint) {
      return {
        ok: false,
        code: 'PUBLISHER_MISMATCH',
        reason: `Signer certificate thumbprint "${thumbprint ?? 'missing'}" does not match pinned thumbprint.`,
        signerSubject: subject,
        signerThumbprint: thumbprint,
      };
    }
  }

  return {
    ok: true,
    signerSubject: subject,
    signerThumbprint: thumbprint,
  };
}

/**
 * Constant-time hexadecimal digest comparison (e.g. SHA-512 / SHA-256) compatible with browser & Node.
 */
export function verifyExpectedHexDigest(actualHex: string, expectedHex: string): boolean {
  const a = actualHex.trim().toLowerCase();
  const b = expectedHex.trim().toLowerCase();
  if (!/^[a-f0-9]{64,128}$/.test(a) || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
