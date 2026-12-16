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
  'https://github.com/termi-dev/termi/releases/',
  'https://releases.termi.dev/',
] as const;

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
}): UpdateIntegrityStatus {
  const trustedReleaseHost = 'github.com/termi-dev/termi/releases';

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
 */
export function validateUpdateSourceUrl(rawUrl: string): { ok: true; url: string } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Malformed update URL.' };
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
