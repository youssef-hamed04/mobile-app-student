import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { MMKV } from 'react-native-mmkv';

import { isAndroidInternalQa, qaStoragePrefix } from '@/config/internal-qa';

import { createLogger } from './logger';

const log = createLogger('query-cache');

/**
 * Disk store for the persisted query cache, and nothing else.
 *
 * Its own MMKV instance, so signing out empties the file (`clearAll`) instead of
 * only marking a key as deleted inside a store that also holds preferences.
 * What may be written is decided in `@/api/query-client` (NEVER_PERSIST_PREFIXES).
 */
const store = new MMKV({ id: qaStoragePrefix + 'edu-query-cache' });

export const queryCacheStorage = {
  getItem: (key: string): string | null => store.getString(key) ?? null,
  setItem: (key: string, value: string): void => store.set(key, value),
  removeItem: (_key: string): void => store.clearAll(),
};

/**
 * Builds up to version code 12 kept this cache in AsyncStorage, whose Android
 * file is a database the app used for nothing else. Nothing reads it any more,
 * so signing out would no longer remove it: it is deleted once, on the first
 * start after the update. (No iOS build with the old store was released.)
 */
export function deleteLegacyQueryCache(): void {
  if (Platform.OS !== 'android' || isAndroidInternalQa) return;
  try {
    const databases = new Directory(Paths.document.parentDirectory, 'databases');
    for (const name of ['RKStorage', 'RKStorage-journal']) {
      const file = new File(databases, name);
      if (file.exists) file.delete();
    }
  } catch (e) {
    log.warn('legacy query cache not removed', { e: String((e as Error)?.message ?? e) });
  }
}
