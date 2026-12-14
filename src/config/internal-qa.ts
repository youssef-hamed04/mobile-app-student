// Inlined by Expo. Internal Testing uses the store package, so all data that
// could cross environments must use a different on-device namespace.
export const isAndroidInternalQa = process.env.EXPO_PUBLIC_ANDROID_INTERNAL_QA === 'true';
export const qaStoragePrefix = isAndroidInternalQa ? 'internal-qa14.' : '';
