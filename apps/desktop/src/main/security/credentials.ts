import { safeStorage } from 'electron';

export interface CredentialProtectionStatus {
  osEncryptionAvailable: boolean;
  persistentSecretStorageEnabled: boolean;
  backend: string;
  policyNote: string;
  insecureFallbackBlocked?: boolean;
}

export interface SafeStorageProbeInput {
  platform: NodeJS.Platform;
  isEncryptionAvailable: boolean;
  selectedBackend?: string | null;
}

const ALLOWED_LINUX_BACKENDS_RE = /^(?:gnome_libsecret|kwallet\d*|libsecret)$/;

/**
 * Pure cross-platform evaluator enforcing strict fail-closed OS keychain security.
 *
 * Critically on Linux, Electron's `safeStorage.isEncryptionAvailable()` may return `true`
 * while `getSelectedStorageBackend()` falls back to `'basic_text'` (a hardcoded public key
 * equivalent to plaintext on disk). This helper strictly rejects `'basic_text'`, `'unknown'`,
 * or empty backends on Linux and disables persistent secret storage fail-closed.
 */
export function evaluateOsSafeStorageSecurity(
  input: SafeStorageProbeInput
): CredentialProtectionStatus {
  if (!input.isEncryptionAvailable) {
    return {
      osEncryptionAvailable: false,
      persistentSecretStorageEnabled: false,
      backend: 'unavailable',
      insecureFallbackBlocked: false,
      policyNote:
        'OS-backed encryption is unavailable. Persistent secret storage is disabled.',
    };
  }

  if (input.platform === 'win32') {
    return {
      osEncryptionAvailable: true,
      persistentSecretStorageEnabled: true,
      backend: 'Windows DPAPI (safeStorage)',
      insecureFallbackBlocked: false,
      policyNote:
        'OS-backed encryption is active. Secrets are never persisted in plaintext.',
    };
  }

  if (input.platform === 'darwin') {
    return {
      osEncryptionAvailable: true,
      persistentSecretStorageEnabled: true,
      backend: 'macOS Keychain (safeStorage)',
      insecureFallbackBlocked: false,
      policyNote:
        'OS-backed encryption is active. Secrets are never persisted in plaintext.',
    };
  }

  const normalized = (input.selectedBackend ?? '').trim().toLowerCase();
  if (!ALLOWED_LINUX_BACKENDS_RE.test(normalized)) {
    const label = normalized || 'unknown';
    return {
      osEncryptionAvailable: false,
      persistentSecretStorageEnabled: false,
      backend: `Linux (${label} — blocked)`,
      insecureFallbackBlocked: true,
      policyNote:
        'Linux safeStorage fell back to insecure basic_text/unknown backend. Enable gnome-keyring (libsecret) or KWallet to allow persistent secret storage.',
    };
  }

  return {
    osEncryptionAvailable: true,
    persistentSecretStorageEnabled: true,
    backend: `Linux Secret Service (${normalized})`,
    insecureFallbackBlocked: false,
    policyNote:
      'OS-backed encryption is active. Secrets are never persisted in plaintext.',
  };
}

function readLiveSafeStorageProbe(): SafeStorageProbeInput {
  let available = false;
  let selectedBackend: string | null = null;
  try {
    available = safeStorage.isEncryptionAvailable();
    if (
      available &&
      process.platform !== 'win32' &&
      process.platform !== 'darwin' &&
      typeof safeStorage.getSelectedStorageBackend === 'function'
    ) {
      selectedBackend = safeStorage.getSelectedStorageBackend();
    }
  } catch {
    available = false;
    selectedBackend = null;
  }
  return {
    platform: process.platform,
    isEncryptionAvailable: available,
    selectedBackend,
  };
}

/**
 * Returns `true` ONLY when Electron safeStorage is backed by a real OS keyring
 * (Windows DPAPI, macOS Keychain, or Linux gnome_libsecret / kwallet*).
 */
export function isOsSafeStorageSecure(input?: SafeStorageProbeInput): boolean {
  const probe = input ?? readLiveSafeStorageProbe();
  return evaluateOsSafeStorageSecurity(probe).osEncryptionAvailable;
}

/**
 * OS-backed credential protection adapter using Electron safeStorage
 * (Windows DPAPI, macOS Keychain, Linux Secret Service/libsecret/KWallet).
 * If OS encryption is unavailable or falls back to Linux `basic_text`,
 * persistent secret storage is strictly disabled and Termi will never fall back
 * to plaintext storage.
 */
export class CredentialVaultService {
  public getStatus(): CredentialProtectionStatus {
    return evaluateOsSafeStorageSecurity(readLiveSafeStorageProbe());
  }

  public encryptSecret(plaintext: string): Buffer {
    const status = this.getStatus();
    if (!status.osEncryptionAvailable) {
      throw new Error(
        status.insecureFallbackBlocked
          ? 'Linux safeStorage fell back to insecure basic_text backend; refusing plaintext persistence.'
          : 'OS-backed credential encryption is unavailable; refusing plaintext persistence.'
      );
    }
    return safeStorage.encryptString(plaintext);
  }

  public decryptSecret(ciphertext: Buffer): string {
    const status = this.getStatus();
    if (!status.osEncryptionAvailable) {
      throw new Error('OS-backed credential decryption is unavailable.');
    }
    return safeStorage.decryptString(ciphertext);
  }
}
