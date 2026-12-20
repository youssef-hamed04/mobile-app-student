const { readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

const secureStoreRoot = dirname(require.resolve('expo-secure-store/package.json'));
const modulePath = join(
  secureStoreRoot,
  'android/src/main/java/expo/modules/securestore/SecureStoreModule.kt',
);

// Expo SecureStore 57.0.3 ignores a failed non-null SharedPreferences commit.
// Report it before removing the older record or letting auth advance its tokens.
const unpatched = '      saveEncryptedItem(encryptedItem, prefs, keychainAwareKey, options.requireAuthentication, options.keychainService)';
const source = readFileSync(modulePath, 'utf8');
const newline = source.includes('\r\n') ? '\r\n' : '\n';
const patched = [
  `      if (!${unpatched.trim()}) {`,
  '        throw WriteException("Could not persist the encrypted SecureStore item", key, options.keychainService)',
  '      }',
].join(newline);

if (!source.includes(patched)) {
  if (source.indexOf(unpatched) === -1 || source.indexOf(unpatched) !== source.lastIndexOf(unpatched)) {
    throw new Error('Expo SecureStore Android changed. Recheck durable commit handling before building.');
  }
  writeFileSync(modulePath, source.replace(unpatched, patched));
}
