import * as vm from 'node:vm';

import { buildPdfHtml, PDFJS_MIN_CHROME } from '@/features/library/pdf-html';

/**
 * Regression: Android 9 with the WebView it shipped with (Chromium 69).
 *
 * pdf.js 3.11's build targets Chromium 92 and newer. On an older WebView
 * `pdf.min.js` does not even parse ("Uncaught SyntaxError: Unexpected token
 * ."), every PDF failed, and the student was told to check their connection,
 * which can never fix it. The page now recognises an outdated WebView and says
 * what does fix it: updating Android System WebView.
 *
 * These run the page's own inline scripts, in order, against a fake window.
 */

const STRINGS = { loading: 'L', failed: 'F', outdated: 'O' };
const URL_ = 'https://edge.example/attachments/c/k.pdf?sig=x';

const UA = {
  android9: 'Mozilla/5.0 (Linux; Android 9; sdk) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/69.0.3497.100 Mobile Safari/537.36',
  android91: 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/91.0.4472.120 Mobile Safari/537.36',
  android113: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/113.0.5672.136 Mobile Safari/537.36',
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
};

function inlineScripts(html: string): string[] {
  const found: string[] = [];
  const re = /<script>([\s\S]*?)<\/script>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) found.push(m[1] ?? '');
  return found;
}

type Page = {
  ctx: vm.Context;
  posted: string[];
  fetches: string[];
  status: { textContent: string };
  fire: (type: string, event: unknown) => void;
};

/** Runs the scripts before pdf.min.js, then (optionally) the main script. */
function load(userAgent: string, opts: { pdfjs?: boolean; syntaxError?: boolean } = {}): Page {
  const posted: string[] = [];
  const fetches: string[] = [];
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const status = { textContent: 'L' };
  const element = () => ({ textContent: '', clientWidth: 400, appendChild: () => undefined });
  const win: Record<string, unknown> = {
    navigator: { userAgent },
    ReactNativeWebView: { postMessage: (m: string) => posted.push(m) },
    addEventListener: (type: string, cb: (e: unknown) => void) => {
      (listeners[type] ??= []).push(cb);
    },
    fetch: (url: string) => {
      fetches.push(url);
      return new Promise(() => undefined);
    },
    AbortController: class {
      signal = {};
      abort() {
        return undefined;
      }
    },
    document: {
      getElementById: (id: string) => (id === 'status' ? status : element()),
      addEventListener: () => undefined,
    },
    Promise,
    Number,
    Uint8Array,
    Math,
    setTimeout,
    clearTimeout,
  };
  win.window = win;
  const ctx = vm.createContext(win);
  const fire = (type: string, event: unknown) => (listeners[type] ?? []).forEach((cb) => cb(event));

  const html = buildPdfHtml(URL_, STRINGS);
  const [before, main] = inlineScripts(html);
  vm.runInContext(before ?? '', ctx);
  if (opts.syntaxError) {
    fire('error', {
      message: 'Uncaught SyntaxError: Unexpected token .',
      filename: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    });
  }
  if (opts.pdfjs) {
    win.pdfjsLib = {
      GlobalWorkerOptions: {},
      PDFDataRangeTransport: function Transport() {
        return undefined;
      },
      getDocument: () => ({ promise: new Promise(() => undefined) }),
    };
  }
  vm.runInContext(main ?? '', ctx);
  return { ctx, posted, fetches, status, fire };
}

describe('an outdated Android WebView', () => {
  it('pins the floor at the Chromium version pdf.js 3.11 is built for', () => {
    expect(PDFJS_MIN_CHROME).toBe(92);
  });

  it('is told to update Android System WebView, not to check the connection', () => {
    const page = load(UA.android9);
    expect(page.status.textContent).toBe('O');
    expect(page.posted).toContain('fail:webview-outdated');
    expect(page.posted.some((m) => m === 'fail:pdfjs-script-blocked')).toBe(false);
  });

  it('does not start downloading a document it cannot draw', () => {
    const page = load(UA.android9);
    expect(page.fetches).toEqual([]);
  });

  it('applies to the version just below the floor', () => {
    expect(load(UA.android91).posted).toContain('fail:webview-outdated');
  });

  it('is recognised by the script error too, whatever the user agent says', () => {
    const page = load(UA.android113, { syntaxError: true });
    expect(page.status.textContent).toBe('O');
    expect(page.posted).toContain('fail:webview-outdated');
  });
});

describe('a current WebView', () => {
  it('starts the transfer and goes on to pdf.js', () => {
    const page = load(UA.android113, { pdfjs: true });
    expect(page.fetches).toEqual(expect.arrayContaining([URL_]));
    expect(page.posted.filter((m) => m.startsWith('fail:'))).toEqual([]);
    expect(page.status.textContent).toBe('L');
  });

  it('is not judged by an iOS user agent, which names no Chromium version', () => {
    const page = load(UA.ios, { pdfjs: true });
    expect(page.posted.filter((m) => m.startsWith('fail:'))).toEqual([]);
  });

  it('still reports a blocked script as before when pdf.js did not load', () => {
    const page = load(UA.android113);
    expect(page.status.textContent).toBe('F');
    expect(page.posted).toContain('fail:pdfjs-script-blocked');
  });

  it('ignores errors from other scripts', () => {
    const page = load(UA.android113, { pdfjs: true });
    page.fire('error', { message: 'SyntaxError: x', filename: 'https://other.example/app.js' });
    expect(page.posted.filter((m) => m.startsWith('fail:'))).toEqual([]);
  });
});
