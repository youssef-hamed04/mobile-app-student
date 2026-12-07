import { useLocalSearchParams, useRouter } from 'expo-router';
import * as React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { WebView } from 'react-native-webview';

import { AppBar } from '@/components/layout/AppBar';
import { ReaderFrame } from '@/components/layout/ReaderFrame';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Icon } from '@/components/ui/Icon';
import { Spinner } from '@/components/ui/Spinner';
import { Text } from '@/components/ui/Text';
import { SCREEN_CAPTURE_PROTECTION_ENABLED } from '@/constants';
import { useOpenDocument } from '@/features/library/hooks';
import { buildPdfHtml } from '@/features/library/pdf-html';
import { identityFromPayload } from '@/features/library/pdf-watermark';
import { usePdfWatermarkImage } from '@/features/library/use-pdf-watermark-image';
import { useRendererRecovery } from '@/features/library/use-renderer-recovery';
import { WebViewUpdatePrompt } from '@/features/library/WebViewUpdatePrompt';
import { Watermark } from '@/features/video/components/Watermark';
import { useProtectedScreen } from '@/hooks/use-content-protection';
import { useTranslation } from '@/hooks/use-translation';
import { createLogger } from '@/services/logger';
import { SecureContentView, capabilities } from '@modules/content-protection';

/**
 * Reading a purchased library document.
 *
 * Deliberately the same security posture as the course-attachment viewer, and
 * for the same reason: this is paid content that the platform sells, and the
 * one thing that would destroy its value is a student being able to save a copy
 * and pass it on.
 *
 * So: a short-lived, viewer-bound URL requested at open time and never cached;
 * a capture-excluded surface; the student's own watermark painted over the
 * page; and a WebView that cannot navigate away, download, cache, select text
 * or open a window. The storage key behind the document is never sent to the
 * client at all — only a signature that expires.
 *
 * The ticket is requested with a mutation rather than a query precisely so it
 * cannot be replayed from cache after it has expired.
 */
const log = createLogger('library-reader');

export default function LibraryReaderScreen() {
  return (
    <ReaderFrame>
      <ReaderContent />
    </ReaderFrame>
  );
}

function ReaderContent() {
  const { partId } = useLocalSearchParams<{ partId: string }>();
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const router = useRouter();

  const { blockReason } = useProtectedScreen({});
  const open = useOpenDocument();

  // The Student Web watermark, burned into every rendered page. Built once per
  // grant: the page is large (it carries the artwork) and a new string on
  // every render would hand the WebView the whole document again.
  const watermarkImage = usePdfWatermarkImage();
  const ticketData = open.data;
  const pdfHtml = React.useMemo(() => {
    if (!ticketData || watermarkImage === undefined) return null;
    return buildPdfHtml(
      ticketData.url,
      {
        loading: t('library.opening'),
        failed: t('library.readerFailed'),
        outdated: t('library.readerOutdatedWebView'),
      },
      {},
      { imageDataUri: watermarkImage, identity: identityFromPayload(ticketData.watermark) }
    );
  }, [ticketData, watermarkImage, t]);

  // Set when the page reports that this phone's WebView is too old for pdf.js.
  const [outdatedWebView, setOutdatedWebView] = React.useState(false);

  const close = () =>
    router.canGoBack() ? router.back() : router.replace('/library');

  // One request per visit. Re-requesting on a re-render would burn a reading
  // record and mint a second watermark session for the same sitting.
  const requested = React.useRef(false);
  React.useEffect(() => {
    if (!partId || requested.current) return;
    if (!capabilities.supportsSecureSurface) return;
    requested.current = true;
    open.mutate(partId);
    // `open` is a stable mutation object; depending on it would re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partId]);

  // A renderer killed for memory leaves a blank view; see use-renderer-recovery.
  // Recovery needs a fresh grant, which for the Library is a new open request.
  const recovery = useRendererRecovery({
    reissue: () => {
      if (partId) open.mutate(partId);
    },
    onGone: (info) => log.warn('pdf renderer gone', { partId, ...info }),
  });

  if (!capabilities.supportsSecureSurface || blockReason) {
    return (
      <>
        <AppBar title={t('security.title')} onBack={close} />
        <View className="flex-1 items-center justify-center px-8">
          <Icon name="shieldAlert" size={34} />
          <Text variant="h3" className="mt-3 text-center">
            {blockReason === 'recording'
              ? t('player.recordingDetectedTitle')
              : t('security.integrityTitle')}
          </Text>
          <Text variant="caption" tone="muted" className="mt-2 text-center">
            {blockReason === 'recording'
              ? t('player.recordingDetectedBody')
              : t('security.integrityBody')}
          </Text>
        </View>
      </>
    );
  }

  // The second clause waits for the watermark artwork; bounded by its load
  // timeout.
  if (open.isPending || (!open.data && !open.isError) || (open.data && !pdfHtml)) {
    return (
      <>
        <AppBar onBack={close} />
        <Spinner fullscreen label={t('library.opening')} />
      </>
    );
  }

  if (open.isError || !open.data) {
    return (
      <>
        <AppBar onBack={close} />
        <ErrorState
          error={open.error}
          onRetry={() => {
            if (partId) open.mutate(partId);
          }}
        />
      </>
    );
  }

  const ticket = open.data;

  if (recovery.lost) {
    return (
      <>
        <AppBar title={ticket.title} onBack={close} />
        <View className="flex-1 items-center justify-center px-8">
          <Icon name="error" size={34} />
          <Text variant="caption" tone="muted" className="mb-4 mt-2 text-center">
            {t('library.readerFailed')}
          </Text>
          <Button label={t('common.retry')} onPress={recovery.retry} />
        </View>
      </>
    );
  }

  const origin = new URL(ticket.url).origin;

  return (
    <>
      <AppBar title={ticket.title} onBack={close} />

      <SecureContentView enabled={SCREEN_CAPTURE_PROTECTION_ENABLED} style={{ flex: 1 }}>
        <View className="flex-1">
          <WebView
            key={recovery.key}
            source={{ html: pdfHtml ?? '', baseUrl: origin }}
            style={{ flex: 1, backgroundColor: 'transparent' }}
            originWhitelist={[origin]}
            allowFileAccess={false}
            allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false}
            allowsLinkPreview={false}
            javaScriptCanOpenWindowsAutomatically={false}
            setSupportMultipleWindows={false}
            onFileDownload={() => undefined}
            incognito
            cacheEnabled={false}
            sharedCookiesEnabled={false}
            thirdPartyCookiesEnabled={false}
            // The document is fetched by the page, not navigated to, so the
            // only load that may happen is this page itself. Everything else —
            // a link inside a PDF, a redirect — is refused.
            // The page reports whether it managed to draw the document. A
            // canvas leaves no trace in logs or the view tree, so without this
            // a failed render is indistinguishable from a blank screen.
            onMessage={(e) => {
              const msg = e.nativeEvent.data;
              if (msg.startsWith('fail:')) {
                if (msg === 'fail:webview-outdated') setOutdatedWebView(true);
                log.warn('pdf render failed', { reason: msg.slice(5) });
              }
              else if (msg.startsWith('net:')) log.warn('pdf transfer stopped', { reason: msg.slice(4) });
              else log.info('pdf rendered', { pages: msg.slice(3) });
            }}
            onRenderProcessGone={recovery.onRenderProcessGone}
            onContentProcessDidTerminate={recovery.onContentProcessDidTerminate}
            onShouldStartLoadWithRequest={(req) =>
              req.url === 'about:blank' || req.url.startsWith(origin)
            }
            injectedJavaScript={`
              document.addEventListener('contextmenu', e => e.preventDefault());
              const s = document.createElement('style');
              s.textContent = '*{-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none!important}';
              document.head.appendChild(s);
              true;
            `}
          />

          <Watermark payload={ticket.watermark} width={width} height={height} active />
          {outdatedWebView ? <WebViewUpdatePrompt /> : null}
        </View>
      </SecureContentView>
    </>
  );
}
