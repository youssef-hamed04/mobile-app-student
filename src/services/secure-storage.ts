import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { qaStoragePrefix } from '@/config/internal-qa';

import { createLogger } from './logger';


const log = createLogger('secure-storage');

/**
 * Hardware-backed storage (iOS Keychain / Android Keystore + EncryptedSharedPrefs).
 *
 * WHEN_UNLOCKED_THIS_DEVICE_ONLY means the value is:
 *  - unreadable while the device is locked, and
 *  - excluded from iCloud/iTunes backups and device-to-device transfer,
 * which is exactly what we want for tokens and the device-binding secret:
 * restoring a backup onto a new phone must NOT carry the authorized device
 * identity with it.
 */
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const SecureKeys = {
  tokenPair: 'auth.tokenPair',
  accessToken: 'auth.accessToken',
  refreshToken: 'auth.refreshToken',
  sessionId: 'auth.sessionId',
  userSnapshot: 'auth.userSnapshot',
  deviceSecret: 'device.secret',
  deviceId: 'device.id',
} as const;

export type SecureKey = (typeof SecureKeys)[keyof typeof SecureKeys];

export async function secureGet(
  key: SecureKey,
  { throwOnError = false } = {}
): Promise<string | null> {
  const storageKey = qaStoragePrefix + key;
  try {
    if (Platform.OS === 'web') {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey) : null;
    }
    return await SecureStore.getItemAsync(storageKey, OPTIONS);
  } catch (e) {
    log.error('read failed', { key });
    if (throwOnError) throw e;
    return null;
  }
}

export async function secureSet(key: SecureKey, value: string): Promise<void> {
  const storageKey = qaStoragePrefix + key;
  if (Platform.OS === 'web') {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(storageKey, value);
    } catch (e) {
      log.error('web write failed', { key, e: String(e) });
    }
    return;
  }
  try {
    await SecureStore.setItemAsync(storageKey, value, OPTIONS);
  } catch (e) {
    log.error('write failed', { key });
    throw e;
  }
}

export async function secureDelete(key: SecureKey): Promise<void> {
  const storageKey = qaStoragePrefix + key;
  if (Platform.OS === 'web') {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(storageKey);
    } catch (e) {
      log.warn('web delete failed', { key, e: String(e) });
    }
    return;
  }
  try {
    await SecureStore.deleteItemAsync(storageKey, OPTIONS);
  } catch (e) {
    log.warn('delete failed', { key, e: String(e) });
  }
}

/** Wipes auth material only. The device identity survives logout on purpose. */
export async function secureClearSession(): Promise<void> {
  await Promise.all([
    secureDelete(SecureKeys.tokenPair),
    secureDelete(SecureKeys.accessToken),
    secureDelete(SecureKeys.refreshToken),
    secureDelete(SecureKeys.sessionId),
    secureDelete(SecureKeys.userSnapshot),
  ]);
}
