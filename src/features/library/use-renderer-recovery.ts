import * as React from 'react';

/**
 * Recovery for a PDF reader's WebView whose renderer died.
 *
 * Android kills a WebView's renderer when memory runs out (and
 * react-native-webview then keeps the app alive but leaves the view blank);
 * iOS ends the WKWebView content process for the same reason. Nothing on
 * screen says so: the student just sees a blank page.
 *
 * The first `maxRestarts` deaths are absorbed: the WebView is remounted (its
 * `key` changes) on a freshly issued grant, because the old signed URL may
 * have expired by then. After that the reader shows a retry button instead of
 * looping: a document that kills the renderer twice in a row will do it again.
 */
export interface RendererRecovery {
  /** Pass as the WebView's `key`. */
  key: number;
  /** True once the automatic restarts are used up. */
  lost: boolean;
  /** Wire to `onRenderProcessGone` (Android). */
  onRenderProcessGone: (e: { nativeEvent: { didCrash?: boolean } }) => void;
  /** Wire to `onContentProcessDidTerminate` (iOS). */
  onContentProcessDidTerminate: () => void;
  /** The retry button: fresh grant, fresh WebView, restarts reset. */
  retry: () => void;
}

export function useRendererRecovery(options: {
  /** Re-issues the grant (refetch a ticket query, re-run a mutation). */
  reissue: () => void;
  /** Called on every renderer death, for logging. */
  onGone?: (info: { didCrash: boolean | null; restarts: number }) => void;
  maxRestarts?: number;
}): RendererRecovery {
  const maxRestarts = options.maxRestarts ?? 1;
  const [key, setKey] = React.useState(0);
  const [lost, setLost] = React.useState(false);
  const restarts = React.useRef(0);
  // The latest callbacks, read only from event handlers (never during render).
  const latest = React.useRef(options);
  React.useEffect(() => {
    latest.current = options;
  });

  const gone = React.useCallback(
    (didCrash: boolean | null) => {
      latest.current.onGone?.({ didCrash, restarts: restarts.current });
      if (restarts.current < maxRestarts) {
        restarts.current += 1;
        setKey((k) => k + 1);
        latest.current.reissue();
      } else {
        setLost(true);
      }
    },
    [maxRestarts]
  );

  return {
    key,
    lost,
    onRenderProcessGone: (e) => gone(e.nativeEvent.didCrash ?? null),
    onContentProcessDidTerminate: () => gone(null),
    retry: () => {
      restarts.current = 0;
      setLost(false);
      setKey((k) => k + 1);
      latest.current.reissue();
    },
  };
}
