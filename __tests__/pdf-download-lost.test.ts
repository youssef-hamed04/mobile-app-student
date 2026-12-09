import * as vm from 'node:vm';

import { buildPdfHtml } from '@/features/library/pdf-html';

/**
 * Regression: the network went away for a few seconds while a PDF was opening.
 * The loader gave up, only a log line said so, and the page stayed on "Opening
 * the document" for good. These run the page's own main script with a loader
 * that reports the download as lost.
 */

const html = buildPdfHtml('https://edge.example/a/k.pdf?sig=x', { loading: 'L', failed: 'F', outdated: 'O' });
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');

function page() {
  const posted: string[] = [];
  const status = { textContent: 'L' };
  const stop = jest.fn();
  let lost: (reason: string) => void = () => undefined;
  const win: Record<string, unknown> = {
    navigator: { userAgent: 'Chrome/113.0.0.0' },
    ReactNativeWebView: { postMessage: (m: string) => posted.push(m) },
    addEventListener: () => undefined,
    fetch: () => new Promise(() => undefined),
    document: {
      getElementById: (id: string) => (id === 'status' ? status : { clientWidth: 400 }),
      addEventListener: () => undefined,
    },
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    pdfjsLib: { GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => undefined) }) },
  };
  win.window = win;
  const ctx = vm.createContext(win);
  vm.runInContext(scripts[0] ?? '', ctx);
  win.__swLoad = {
    open: () => new Promise(() => undefined),
    opened: () => undefined,
    onLost: (cb: typeof lost) => (lost = cb),
    stop,
  };
  vm.runInContext(scripts[1] ?? '', ctx);
  return { posted, status, stop, lose: (reason: string) => lost(reason) };
}

describe('a download that ends before page 1', () => {
  it('tells the student, and stops the transfer', () => {
    const p = page();
    expect(p.status.textContent).toBe('L');
    p.lose('TypeError');
    expect(p.status.textContent).toBe('F');
    expect(p.posted).toContain('fail:net-TypeError');
    expect(p.stop).toHaveBeenCalled();
  });
});
