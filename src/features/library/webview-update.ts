import { Linking, Platform } from 'react-native';

/**
 * Where a student with an outdated WebView can update it.
 *
 * Android 7 to 9 draw every WebView with Google Chrome when it is installed and
 * enabled; the Android System WebView package is disabled on those versions
 * while Chrome serves. From Android 10 the Android System WebView package
 * always provides it. Updating the wrong one changes nothing, so the target
 * follows the API level.
 */
export const CHROME_PACKAGE = 'com.android.chrome';
export const WEBVIEW_PACKAGE = 'com.google.android.webview';

export function webViewProviderPackage(apiLevel: number): string {
  return apiLevel >= 24 && apiLevel <= 28 ? CHROME_PACKAGE : WEBVIEW_PACKAGE;
}

/**
 * The Play Store app first, then the Play website, which the browser can open
 * on a phone without the Play Store app. Both are Google's own pages.
 */
export function webViewUpdateUrls(apiLevel: number): string[] {
  const pkg = webViewProviderPackage(apiLevel);
  return [
    `market://details?id=${pkg}`,
    `https://play.google.com/store/apps/details?id=${pkg}`,
  ];
}

/**
 * Opens the update page. Resolves false when nothing on the phone could open
 * either address, so the screen can say so instead of doing nothing.
 */
export async function openWebViewUpdate(
  apiLevel: number = typeof Platform.Version === 'number' ? Platform.Version : 0,
  open: (url: string) => Promise<unknown> = (url) => Linking.openURL(url)
): Promise<boolean> {
  for (const url of webViewUpdateUrls(apiLevel)) {
    try {
      await open(url);
      return true;
    } catch {
      // Not installed or not allowed; try the next one.
    }
  }
  return false;
}
