/**
 * The query cache moved from AsyncStorage (banned by lint: unencrypted, shared)
 * to an MMKV store of its own. Signing out must leave nothing of it behind, and
 * neither may the database that builds up to version code 12 wrote.
 */
import { Platform } from 'react-native';

import { deleteLegacyQueryCache, queryCacheStorage } from '@/services/query-cache-storage';

const mockDisk = new Set<string>();
jest.mock('expo-file-system', () => {
  const join = (parent: { uri: string } | string, name: string) =>
    `${typeof parent === 'string' ? parent : parent.uri}/${name}`;
  class Directory {
    uri: string;
    constructor(parent: { uri: string }, name: string) {
      this.uri = join(parent, name);
    }
  }
  class File extends Directory {
    get exists() {
      return mockDisk.has(this.uri);
    }
    delete() {
      mockDisk.delete(this.uri);
    }
  }
  return { Directory, File, Paths: { document: { parentDirectory: { uri: '/app' } } } };
});

const os = Platform.OS;
afterEach(() => {
  Platform.OS = os;
});

it('stores, reads back and fully empties the cache', () => {
  expect(queryCacheStorage.getItem('rq')).toBeNull();
  queryCacheStorage.setItem('rq', '{"a":1}');
  expect(queryCacheStorage.getItem('rq')).toBe('{"a":1}');
  queryCacheStorage.removeItem('rq');
  expect(queryCacheStorage.getItem('rq')).toBeNull();
});

it('deletes only the old cache database, on Android only', () => {
  const all = [
    '/app/databases/RKStorage',
    '/app/databases/RKStorage-journal',
    '/app/databases/exoplayer_internal.db',
  ];
  all.forEach((f) => mockDisk.add(f));

  Platform.OS = 'ios';
  deleteLegacyQueryCache();
  expect([...mockDisk]).toEqual(all);

  Platform.OS = 'android';
  deleteLegacyQueryCache();
  deleteLegacyQueryCache(); // nothing left: no error
  expect([...mockDisk]).toEqual(['/app/databases/exoplayer_internal.db']);
});
