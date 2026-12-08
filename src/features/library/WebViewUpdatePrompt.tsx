import * as React from 'react';
import { Platform, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { useTranslation } from '@/hooks/use-translation';

import { openWebViewUpdate } from './webview-update';

/**
 * Shown under a document the device's WebView is too old to draw. The page
 * itself already says why; this is the way out: Google Play's page for the
 * component that draws WebViews on this phone.
 *
 * Android only. On iOS the reader runs in the system WebKit, which a pdf.js
 * build supporting iOS 16.4 never finds outdated.
 */
export function WebViewUpdatePrompt() {
  const { t } = useTranslation();
  const [unavailable, setUnavailable] = React.useState(false);
  const [opening, setOpening] = React.useState(false);

  if (Platform.OS !== 'android') return null;

  const onPress = async () => {
    setOpening(true);
    const opened = await openWebViewUpdate();
    setOpening(false);
    setUnavailable(!opened);
  };

  return (
    <View className="absolute inset-x-0 bottom-0 items-center px-6 pb-8">
      <Button
        label={t('library.updateWebView')}
        iconStart="external"
        loading={opening}
        onPress={() => void onPress()}
        fullWidth
      />
      {unavailable ? (
        <Text variant="caption" className="mt-3 text-center text-white/80">
          {t('library.updateWebViewUnavailable')}
        </Text>
      ) : null}
    </View>
  );
}
