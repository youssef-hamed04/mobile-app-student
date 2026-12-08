/**
 * The page that actually draws a PDF.
 *
 * Android's WebView has no PDF renderer — pointing it at a document URL paints
 * a blank white page with no error at all. pdf.js draws the pages onto canvases
 * instead, which works identically on both platforms, so there is one code path
 * rather than "works on iOS, silently blank on Android".
 *
 * Two properties are load-bearing and easy to break:
 *
 *   1. The page is mounted with `baseUrl` set to the document's own origin, so
 *      fetching the signed URL from inside is SAME-ORIGIN. Without that the
 *      edge would need CORS headers it deliberately does not send.
 *
 *   2. pdf.js is pinned to one version and carries a Subresource Integrity
 *      hash, so a compromised CDN cannot swap in different code. This page
 *      holds paid content; an unpinned third-party script beside it would be a
 *      way to read that content out.
 *
 * The bytes never leave the device: pdf.js runs locally and only ever renders
 * to a canvas. Nothing is written to storage and there is no download path.
 */

import {
  PDF_MAX_CANVAS_PIXELS,
  PDF_MAX_LIVE_PAGES,
  PDF_NEAR_MARGIN,
  PDF_PAGE_LOOP_SCRIPT,
} from './pdf-page-loop';
import { PDF_RANGE_CHUNK_BYTES, PDF_RANGE_LOADER_SCRIPT } from './pdf-range-loader';
import { PDF_WATERMARK_LOAD_TIMEOUT_MS, PDF_WATERMARK_SCRIPT } from './pdf-watermark';

const PDFJS_VERSION = '3.11.174';

/**
 * The oldest Chromium the pdf.js build above runs on. 3.11's build targets
 * Chrome 92 and newer: it calls Array.prototype.at() on the normal path, and
 * older engines cannot even parse it (`?.`, `??=`). An Android WebView older
 * than this is told to update rather than to check the connection.
 */
export const PDFJS_MIN_CHROME = 92;

const PDFJS_BASE = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}`;

// sha384, computed from the exact files this version serves.
const PDFJS_SRI =
  'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e';

/** The Student Web watermark, burned into every rendered page (see pdf-watermark.ts). */
export interface PdfWatermark {
  /** `data:` URI of the brand artwork; null/absent draws the identity text only. */
  imageDataUri?: string | null;
  /** "Name · ID: …" from the grant. */
  identity: string;
}

/**
 * A JSON literal that is also safe inside an inline <script>: JSON.stringify
 * escapes quotes but not "<", and "</script>" would end the element early.
 */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/** A signed URL whose path ends in .pdf (the query string is the signature). */
export function isPdfUrl(url: string): boolean {
  return (url.split('?')[0] ?? '').toLowerCase().endsWith('.pdf');
}

export interface PdfPageStrings {
  /** Shown while the document is being fetched and drawn. */
  loading: string;
  /** Shown when it could not be rendered at all. */
  failed: string;
  /** Shown when the device's WebView is too old to run the viewer at all. */
  outdated: string;
}

/**
 * `documentUrl` is the short-lived, viewer-bound URL. It is embedded as a JSON
 * string literal so a key containing a quote cannot break out of the script.
 */
export function buildPdfHtml(
  documentUrl: string,
  strings: PdfPageStrings,
  /** Extra request headers the grant requires; course attachments send them. */
  headers: Record<string, string> = {},
  watermark?: PdfWatermark
): string {
  const url = scriptJson(documentUrl);
  const loading = JSON.stringify(strings.loading);
  const failed = scriptJson(strings.failed);
  const outdated = scriptJson(strings.outdated);
  const httpHeaders = scriptJson(headers);
  // The identity is the student's own (editable) name, so it gets the same
  // treatment: neither a quote nor a "</script>" can leave the string.
  const watermarkImage = scriptJson(watermark?.imageDataUri ?? null);
  const watermarkText = scriptJson(watermark?.identity ?? '');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=4">
<style>
  html, body { margin:0; padding:0; background:#0b0b0d; }
  #pages { padding: 8px 0 24px; }
  .page { position:relative; width:100%; height:0; margin:0 auto 10px; background:#fff; }
  .page canvas { position:absolute; top:0; left:0; display:block; width:100%; height:100%; }
  #status {
    color:#e7e7ea; font:15px -apple-system, Roboto, sans-serif;
    padding:32px 24px; text-align:center; line-height:1.6;
  }
  * { -webkit-user-select:none !important; user-select:none !important;
      -webkit-touch-callout:none !important; }
</style>
</head>
<body>
<div id="pages"></div>
<div id="status">${loading.slice(1, -1)}</div>
<script>
${PDF_RANGE_LOADER_SCRIPT}
// An Android WebView older than pdf.js supports cannot draw any document. It
// is recognised by its Chromium version, before anything is downloaded, and
// by the pdf.js script failing to parse, in case the version is not in the user
// agent. iOS names no Chromium version and is never judged by it.
var __swOutdated = (function () {
  var m = /Chrome\\/(\\d+)\\./.exec((window.navigator && window.navigator.userAgent) || '');
  return !!m && Number(m[1]) < ${PDFJS_MIN_CHROME};
})();
window.addEventListener('error', function (e) {
  if (e && /\\/pdf\\.min\\.js/.test(String(e.filename)) && /SyntaxError/.test(String(e.message))) {
    __swOutdated = true;
  }
});
// The document is requested in ranges, so page 1 does not wait for the whole
// file (see pdf-range-loader.ts). Started here, before pdf.js itself loads,
// so the two downloads overlap.
var __swLoad = __swOutdated ? null : __swRange.begin({
  url: ${url},
  headers: ${httpHeaders},
  chunkSize: ${PDF_RANGE_CHUNK_BYTES},
  fetch: window.fetch ? window.fetch.bind(window) : null,
  newController: window.AbortController ? function () { return new AbortController(); } : null,
  note: function (msg) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('net:' + msg);
  },
});
</script>
<script src="${PDFJS_BASE}/pdf.min.js" integrity="${PDFJS_SRI}" crossorigin="anonymous"></script>
<script>
${PDF_WATERMARK_SCRIPT}
${PDF_PAGE_LOOP_SCRIPT}
(function () {
  var pages  = document.getElementById('pages');
  var status = document.getElementById('status');
  var FAILED = ${failed};
  var OUTDATED = ${outdated};

  function report(msg) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(msg);
  }

  function fail(reason) { status.textContent = FAILED; report('fail:' + reason); }

  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  if (__swOutdated) {
    if (__swLoad) __swLoad.stop();
    status.textContent = OUTDATED;
    report('fail:webview-outdated');
    return;
  }
  if (!window.pdfjsLib) { __swLoad.stop(); fail('pdfjs-script-blocked'); return; }

  // Cross-origin workers cannot be constructed directly, so the worker is
  // fetched and handed over as a blob from this origin. pdf.js would otherwise
  // fall back to running on the main thread, which blocks scrolling on a long
  // document.
  function workerReady() {
    return fetch('${PDFJS_BASE}/pdf.worker.min.js')
      .then(function (r) { return r.ok ? r.text() : Promise.reject(); })
      .then(function (src) {
        pdfjsLib.GlobalWorkerOptions.workerSrc =
          URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      })
      .catch(function () { /* main-thread fallback is still correct */ });
  }

  // Requested alongside the document and awaited before page 1, so every page
  // carries the same marks. It never rejects: a missing image draws the
  // identity text only.
  var watermarkText = ${watermarkText};
  var watermarkImage = __swWatermark.loadImage(${watermarkImage}, ${PDF_WATERMARK_LOAD_TIMEOUT_MS});

  // The download ended for good while page 1 still needed part of it. Without
  // this the page said it was opening the document and never stopped.
  var drawn = false;
  __swLoad.onLost(function (reason) {
    if (drawn) return;
    __swLoad.stop();
    fail('net-' + reason);
  });

  // Leaving the reader: stop every transfer and give every canvas back.
  var reader = null;
  window.addEventListener('pagehide', function () {
    __swLoad.stop();
    if (reader) reader.stop();
  });

  Promise.all([workerReady(), __swLoad.open(pdfjsLib.PDFDataRangeTransport)]).then(function (ready) {
    var opened = pdfjsLib.getDocument(ready[1].source).promise.then(function (doc) {
      __swLoad.opened();
      return doc;
    });
    return Promise.all([opened, watermarkImage]);
  }).then(function (loaded) {
    var doc = loaded[0];
    var image = loaded[1];

    // Pages are drawn lazily, one at a time, and released as soon as they are
    // finished; see pdf-page-loop.ts for why drawing them all up front killed
    // the WebView on 600 dpi scans.
    var watchers = [];
    var shared = window.IntersectionObserver
      ? new IntersectionObserver(function (entries) {
          for (var i = 0; i < entries.length; i++) {
            for (var j = 0; j < watchers.length; j++) {
              if (watchers[j].el === entries[i].target) watchers[j].cb(entries[i].isIntersecting);
            }
          }
        }, { rootMargin: '${PDF_NEAR_MARGIN}' })
      : null;

    return __swPages.start({
      doc: doc,
      document: document,
      container: pages,
      cssWidth: pages.clientWidth || window.innerWidth,
      // Above CSS resolution so text stays sharp when the reader zooms in;
      // the canvas area cap in pdf-page-loop bounds what that costs.
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      maxLive: ${PDF_MAX_LIVE_PAGES},
      maxPixels: ${PDF_MAX_CANVAS_PIXELS},
      viewportCenter: function () { return window.scrollY + window.innerHeight / 2; },
      observe: function (el, onChange) {
        if (!shared) { onChange(true); return; }
        watchers.push({ el: el, cb: onChange });
        shared.observe(el);
      },
      decorate: function (ctx, w, h, pixelRatio) {
        // Into the page's own pixels: the marks scroll and zoom with it.
        __swWatermark.burnImage(ctx, w, h, image);
        __swWatermark.burnText(ctx, w, h, watermarkText, pixelRatio);
      },
      report: function (msg) {
        if (msg.indexOf('fail:') === 0) fail(msg.slice(5)); else report(msg);
      },
      onFirstPage: function () {
        drawn = true;
        status.textContent = '';
        report('ok:' + doc.numPages);
      },
    }).then(function (started) {
      reader = started;
      // Scrolling can change the closest page without crossing the observer margin.
      var scrollPending = false;
      window.addEventListener('scroll', function () {
        if (scrollPending) return;
        scrollPending = true;
        window.requestAnimationFrame(function () { scrollPending = false; reader.refresh(); });
      });
      // Rotation: draw the visible pages again at the new width.
      var timer = null;
      window.addEventListener('resize', function () {
        clearTimeout(timer);
        timer = setTimeout(function () { reader.relayout(pages.clientWidth || window.innerWidth); }, 200);
      });
    });
  }).catch(function (e) {
    __swLoad.stop();
    fail(String((e && (e.name || e.message)) || e));
  });
})();
</script>
</body>
</html>`;
}
