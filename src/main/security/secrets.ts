export interface SecretStorageAdapter {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

const PREFIX = 'safe:';

function defaultAdapter(): SecretStorageAdapter | null {
  if (!process.versions?.electron) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { safeStorage } = require('electron') as { safeStorage?: SecretStorageAdapter };
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function') {
      return safeStorage;
    }
  } catch {
    /* Running outside Electron main process (e.g. Vitest). */
  }
  return null;
}

export function isEncryptedSecret(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function encryptSecret(plain: string, adapter: SecretStorageAdapter | null = defaultAdapter()): string {
  const trimmed = plain.trim();
  if (!trimmed) return '';
  if (adapter && adapter.isEncryptionAvailable()) {
    return `${PREFIX}${adapter.encryptString(trimmed).toString('base64')}`;
  }
  return trimmed;
}

export function decryptSecret(
  stored: string,
  adapter: SecretStorageAdapter | null = defaultAdapter(),
): { value: string; needsMigration: boolean } {
  const trimmed = stored.trim();
  if (!trimmed) return { value: '', needsMigration: false };
  if (isEncryptedSecret(trimmed)) {
    if (!adapter || !adapter.isEncryptionAvailable()) {
      return { value: '', needsMigration: false };
    }
    try {
      const buf = Buffer.from(trimmed.slice(PREFIX.length), 'base64');
      return { value: adapter.decryptString(buf), needsMigration: false };
    } catch {
      return { value: '', needsMigration: false };
    }
  }
  return {
    value: trimmed,
    needsMigration: Boolean(adapter && adapter.isEncryptionAvailable()),
  };
}
