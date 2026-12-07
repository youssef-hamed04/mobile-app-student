import {
  CHROME_PACKAGE,
  WEBVIEW_PACKAGE,
  openWebViewUpdate,
  webViewProviderPackage,
  webViewUpdateUrls,
} from '@/features/library/webview-update';

/**
 * The way out for an outdated WebView must lead to the package that actually
 * draws WebViews on that phone, on Google's own store, and must say so when
 * the phone cannot open it at all.
 */
describe('webViewProviderPackage', () => {
  it('is Chrome on Android 7 to 9, where Chrome serves WebViews', () => {
    expect(webViewProviderPackage(24)).toBe(CHROME_PACKAGE);
    expect(webViewProviderPackage(28)).toBe(CHROME_PACKAGE);
  });

  it('is Android System WebView from Android 10', () => {
    expect(webViewProviderPackage(29)).toBe(WEBVIEW_PACKAGE);
    expect(webViewProviderPackage(34)).toBe(WEBVIEW_PACKAGE);
    expect(webViewProviderPackage(37)).toBe(WEBVIEW_PACKAGE);
  });

  it('falls back to Android System WebView when the API level is unknown', () => {
    expect(webViewProviderPackage(0)).toBe(WEBVIEW_PACKAGE);
  });
});

describe('webViewUpdateUrls', () => {
  it('offers the Play Store app first, then the Play website, for the same package', () => {
    expect(webViewUpdateUrls(28)).toEqual([
      'market://details?id=com.android.chrome',
      'https://play.google.com/store/apps/details?id=com.android.chrome',
    ]);
    expect(webViewUpdateUrls(34)).toEqual([
      'market://details?id=com.google.android.webview',
      'https://play.google.com/store/apps/details?id=com.google.android.webview',
    ]);
  });

  it('only ever points at Google Play', () => {
    for (const level of [24, 28, 29, 34, 37]) {
      for (const url of webViewUpdateUrls(level)) {
        expect(url.startsWith('market://details?id=') || url.startsWith('https://play.google.com/')).toBe(true);
      }
    }
  });
});

describe('openWebViewUpdate', () => {
  it('opens the Play Store app when it can', async () => {
    const open = jest.fn(async () => undefined);
    await expect(openWebViewUpdate(28, open)).resolves.toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('market://details?id=com.android.chrome');
  });

  it('falls back to the Play website without the Play Store app', async () => {
    const open = jest.fn(async (url: string) => {
      if (url.startsWith('market://')) throw new Error('No Activity found');
    });
    await expect(openWebViewUpdate(34, open)).resolves.toBe(true);
    expect(open).toHaveBeenLastCalledWith(
      'https://play.google.com/store/apps/details?id=com.google.android.webview'
    );
  });

  it('reports failure when neither can be opened, instead of doing nothing', async () => {
    const open = jest.fn(async () => {
      throw new Error('No Activity found');
    });
    await expect(openWebViewUpdate(28, open)).resolves.toBe(false);
    expect(open).toHaveBeenCalledTimes(2);
  });
});
