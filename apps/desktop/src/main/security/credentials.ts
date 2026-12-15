import { safeStorage } from 'electron';

export interface CredentialProtectionStatus {
  osEncryptionAvailable: boolean;
  persistentSecretStorageEnabled: boolean;
  backend: string;
  policyNote: string;
}

/**
 * OS-backed credential protection adapter using Electron safeStorage
 * (Windows DPAPI, macOS Keychain, Linux Secret Service/libsecret).
 * If OS encryption is unavailable, persistent secret storage is strictly disabled
 * and Termi will never fall back to plaintext storage.
 */
export class CredentialVaultService {
  public getStatus(): CredentialProtectionStatus {
    let available = false;
    let backend = 'unavailable';

    try {
      available = safeStorage.isEncryptionAvailable();
      if (available) {
        if (process.platform === 'win32') {
          backend = 'Windows DPAPI (safeStorage)';
        } else if (process.platform === 'darwin') {
          backend = 'macOS Keychain (safeStorage)';
        } else {
          backend =
            typeof safeStorage.getSelectedStorageBackend === 'function'
              ? `Linux (${safeStorage.getSelectedStorageBackend()})`
              : 'Linux Secret Service (safeStorage)';
        }
      }
    } catch {
      available = false;
      backend = 'unavailable';
    }

    return {
      osEncryptionAvailable: available,
      persistentSecretStorageEnabled: available,
      backend,
      policyNote: available
        ? 'OS-backed encryption is active. Secrets are never persisted in plaintext.'
        : 'OS-backed encryption is unavailable. Persistent secret storage is disabled.',
    };
  }

  public encryptSecret(plaintext: string): Buffer {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('OS-backed credential encryption is unavailable; refusing plaintext persistence.');
    }
    return safeStorage.encryptString(plaintext);
  }

  public decryptSecret(ciphertext: Buffer): string {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('OS-backed credential decryption is unavailable.');
    }
    return safeStorage.decryptString(ciphertext);
  }
}
