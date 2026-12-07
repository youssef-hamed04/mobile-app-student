import { buildPdfHtml } from '@/features/library/pdf-html';
import {
  PDF_MAX_CANVAS_PIXELS,
  PDF_MAX_LIVE_PAGES,
  PDF_PAGE_LOOP_SCRIPT,
} from '@/features/library/pdf-page-loop';
import { PDF_RANGE_CHUNK_BYTES } from '@/features/library/pdf-range-loader';

/**
 * The reader page's page loop. These run the SAME script string the WebView
 * runs, against a fake pdf.js document and a fake DOM, so what passes here is
 * what draws on the device.
 *
 * Regression: course PDFs in Mechanics 1 / Math 3 are 600 dpi scans (one
 * 4968x7016 image per A4 page, ~139 MB decoded). The first reader drew every
 * page up front and never released them, and the WebView died on 3-4 GB
 * tablets. Memory must now be bounded by the screen, not by the page count.
 */

type Loop = {
  canvasScale: (w: number, h: number, css: number, dpr: number, max: number) => number;
  pickNext: (near: number[], drawn: number[], anchor: number) => number | null;
  pickEvictions: (drawn: number[], near: number[], anchor: number, maxLive: number) => number[];
  start: (env: Record<string, unknown>) => Promise<{ stop: () => void }>;
};
// eslint-disable-next-line no-new-func
const loop = new Function(`${PDF_PAGE_LOOP_SCRIPT}; return __swPages;`)() as Loop;

const A4 = { width: 595, height: 842 };

describe('canvasScale', () => {
  it('fills the CSS width at the device pixel ratio when that is small enough', () => {
    const s = loop.canvasScale(A4.width, A4.height, 400, 2, PDF_MAX_CANVAS_PIXELS);
    expect(A4.width * s).toBeCloseTo(800);
  });

  it('caps the canvas area on a wide tablet, keeping the aspect ratio', () => {
    // Galaxy Tab A7 in landscape: 1333 CSS px wide at DPR 1.5.
    const s = loop.canvasScale(A4.width, A4.height, 1333, 1.5, PDF_MAX_CANVAS_PIXELS);
    const area = A4.width * s * A4.height * s;
    expect(area).toBeLessThanOrEqual(PDF_MAX_CANVAS_PIXELS + 1);
    expect(area).toBeGreaterThan(PDF_MAX_CANVAS_PIXELS * 0.99);
  });

  it('never returns NaN or 0 for a degenerate page', () => {
    expect(loop.canvasScale(0, 842, 400, 2, PDF_MAX_CANVAS_PIXELS)).toBe(1);
    expect(loop.canvasScale(595, 842, 0, 2, PDF_MAX_CANVAS_PIXELS)).toBe(1);
  });
});

describe('pickNext / pickEvictions', () => {
  it('draws the undrawn near page closest to where the reader is', () => {
    expect(loop.pickNext([3, 4, 5], [4], 4)).toBe(5);
    expect(loop.pickNext([3, 4, 5], [3, 4, 5], 4)).toBeNull();
  });

  it('frees the pages farthest from the reader, never a near one', () => {
    expect(loop.pickEvictions([1, 2, 3, 7, 8], [7, 8], 8, 3)).toEqual([1, 2]);
    expect(loop.pickEvictions([7, 8], [7, 8], 8, 1)).toEqual([]);
  });
});

// --- a fake pdf.js document and DOM -----------------------------------------

interface FakeCanvas {
  width: number;
  height: number;
  parentNode: FakeEl | null;
  getContext: () => object;
}
interface FakeEl {
  style: Record<string, string>;
  className: string;
  children: (FakeEl | FakeCanvas)[];
  appendChild: (c: FakeEl | FakeCanvas) => void;
  removeChild: (c: FakeEl | FakeCanvas) => void;
}

function fakeDom() {
  const canvases: FakeCanvas[] = [];
  const el = (): FakeEl => {
    const e: FakeEl = {
      style: {},
      className: '',
      children: [],
      appendChild: (c) => {
        e.children.push(c);
        (c as FakeCanvas).parentNode = e;
      },
      removeChild: (c) => {
        e.children = e.children.filter((x) => x !== c);
        (c as FakeCanvas).parentNode = null;
      },
    };
    return e;
  };
  const document = {
    createElement: (tag: string) => {
      if (tag !== 'canvas') return el();
      const c: FakeCanvas = { width: 0, height: 0, parentNode: null, getContext: () => ({}) };
      canvases.push(c);
      return c;
    },
  };
  const liveCanvases = () => canvases.filter((c) => c.width > 0 && c.height > 0);
  return { document, container: el(), canvases, liveCanvases };
}

function fakeDoc(numPages: number, opts: { failOn?: number } = {}) {
  const log: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const heldImages = new Set<number>();
  const doc = {
    numPages,
    getPage: (n: number) =>
      Promise.resolve({
        getViewport: ({ scale }: { scale: number }) => ({ width: A4.width * scale, height: A4.height * scale }),
        render: () => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          heldImages.add(n); // pdf.js keeps the decoded scan until cleanup()
          log.push(`render:${n}`);
          return {
            // Settles on a microtask: still asynchronous (so overlapping
            // renders would show in maxInFlight), but the whole cascade drains
            // before the next macrotask, whatever the machine's load.
            promise: Promise.resolve().then(() => {
              inFlight--;
              if (opts.failOn === n) throw new Error('render failed');
            }),
          };
        },
        cleanup: () => {
          heldImages.delete(n);
          log.push(`cleanup:${n}`);
        },
      }),
  };
  return { doc, log, heldImages, maxInFlight: () => maxInFlight };
}

/** Every promise in the loop resolves on microtasks, so one macrotask drains it. */
const settleAll = () => new Promise((r) => setTimeout(r, 0));

function startReader(numPages: number, docOpts: { failOn?: number } = {}) {
  const dom = fakeDom();
  const pdf = fakeDoc(numPages, docOpts);
  const observers = new Map<number, (near: boolean) => void>();
  const reports: string[] = [];
  const decorated: number[] = [];
  let firstPage = 0;
  let slotIndex = 0;
  const handle = loop.start({
    doc: pdf.doc,
    document: dom.document,
    container: dom.container,
    cssWidth: 800,
    dpr: 1.5,
    maxLive: PDF_MAX_LIVE_PAGES,
    maxPixels: PDF_MAX_CANVAS_PIXELS,
    observe: (_el: unknown, onChange: (near: boolean) => void) => observers.set(++slotIndex, onChange),
    decorate: (_ctx: unknown, w: number) => decorated.push(w),
    report: (m: string) => reports.push(m),
    onFirstPage: () => firstPage++,
  });
  /** Scroll so exactly `pages` are near the viewport. */
  const showOnly = async (pages: number[]) => {
    observers.forEach((cb, n) => {
      if (!pages.includes(n)) cb(false);
    });
    for (const n of pages) observers.get(n)!(true);
    await settleAll();
  };
  return { dom, pdf, handle, showOnly, reports, decorated, firstPage: () => firstPage };
}

describe('start (the page loop)', () => {
  it('lays out one placeholder per page and draws nothing that is not near the viewport', async () => {
    const r = startReader(22);
    await r.handle;
    expect(r.dom.container.children).toHaveLength(22);
    await r.showOnly([1, 2]);
    expect(r.pdf.log.filter((l) => l.startsWith('render:'))).toEqual(['render:1', 'render:2']);
    expect(r.firstPage()).toBe(1);
  });

  it('draws one page at a time and releases every page as soon as it is drawn', async () => {
    const r = startReader(22);
    await r.handle;
    await r.showOnly([1, 2, 3]);
    expect(r.pdf.maxInFlight()).toBe(1);
    expect(r.pdf.heldImages.size).toBe(0);
    expect(r.pdf.log).toEqual(['cleanup:1', 'render:1', 'cleanup:1', 'render:2', 'cleanup:2', 'render:3', 'cleanup:3']);
  });

  it('keeps memory bounded by the screen while the reader scrolls through all 22 pages', async () => {
    const r = startReader(22);
    await r.handle;
    let peakLive = 0;
    for (let top = 1; top <= 21; top++) {
      await r.showOnly([top, top + 1]);
      peakLive = Math.max(peakLive, r.dom.liveCanvases().length);
      expect(r.pdf.heldImages.size).toBe(0);
    }
    expect(r.pdf.log.filter((l) => l.startsWith('render:'))).toHaveLength(22);
    expect(peakLive).toBeLessThanOrEqual(PDF_MAX_LIVE_PAGES);
    // Freed canvases are shrunk (backing store released) and detached.
    const freed = r.dom.canvases.filter((c) => c.width === 0);
    expect(freed.length).toBe(22 - r.dom.liveCanvases().length);
    expect(freed.every((c) => c.parentNode === null)).toBe(true);
  });

  it('caps live canvases even when every page is near', async () => {
    const r = startReader(22);
    await r.handle;
    await r.showOnly(Array.from({ length: 22 }, (_, i) => i + 1));
    expect(r.dom.liveCanvases()).toHaveLength(PDF_MAX_LIVE_PAGES);
    await r.showOnly([18, 19, 20, 21, 22]);
    expect(r.pdf.log).toContain('render:18');
    expect(r.dom.liveCanvases()).toHaveLength(PDF_MAX_LIVE_PAGES);
  });

  it('draws a page again when the reader scrolls back to it', async () => {
    const r = startReader(10);
    await r.handle;
    for (let top = 1; top <= 9; top++) await r.showOnly([top, top + 1]);
    await r.showOnly([1, 2]);
    expect(r.pdf.log.filter((l) => l === 'render:1')).toHaveLength(2);
  });

  it('reports a failed page, still releases it, and frees its canvas', async () => {
    const r = startReader(5, { failOn: 2 });
    await r.handle;
    await r.showOnly([1, 2]);
    // Same convention as the rest of the reader: the error's name, then its message.
    expect(r.reports).toEqual(['fail:Error']);
    expect(r.pdf.heldImages.size).toBe(0);
    expect(r.dom.liveCanvases()).toHaveLength(1); // page 1 only
  });

  it('gives every placeholder its height as a padding percentage (no aspect-ratio dependency)', async () => {
    const r = startReader(3);
    await r.handle;
    const slots = r.dom.container.children as FakeEl[];
    for (const el of slots) {
      expect(parseFloat(el.style.paddingTop ?? '')).toBeCloseTo((A4.height / A4.width) * 100, 3);
      expect(el.style.aspectRatio).toBeUndefined();
    }
  });

  it('burns the watermark into every page it draws, including redraws', async () => {
    const r = startReader(10);
    await r.handle;
    for (let top = 1; top <= 9; top++) await r.showOnly([top, top + 1]);
    await r.showOnly([1, 2]);
    const renders = r.pdf.log.filter((l) => l.startsWith('render:')).length;
    expect(r.decorated).toHaveLength(renders);
  });

  it('redraws the visible pages at the new width after a rotation, dropping the old canvases', async () => {
    const r = startReader(8);
    const h = (await r.handle) as unknown as { relayout: (w: number) => void };
    await r.showOnly([1, 2]);
    const before = r.dom.liveCanvases().map((c) => c.width);
    expect(before.every((w) => w === 1200)).toBe(true); // 800 CSS px at 1.5x

    h.relayout(1333); // landscape
    await settleAll();
    const after = r.dom.liveCanvases();
    expect(after).toHaveLength(2);
    // Wider, but held to the canvas area cap.
    for (const c of after) {
      expect(c.width).toBeGreaterThan(1200);
      expect(c.width * c.height).toBeLessThanOrEqual(PDF_MAX_CANVAS_PIXELS + c.width + c.height);
    }
    expect(r.pdf.heldImages.size).toBe(0);
  });

  it('discards a page that was still drawing at the old width when the screen rotated', async () => {
    const r = startReader(4);
    const h = (await r.handle) as unknown as { relayout: (w: number) => void };
    r.showOnly([1]); // not awaited: page 1 is mid-render
    h.relayout(400);
    await settleAll();
    const live = r.dom.liveCanvases();
    expect(live).toHaveLength(1);
    expect(live[0]!.width).toBe(600); // 400 CSS px at 1.5x, not the old 1200
  });

  it('stop() frees every canvas', async () => {
    const r = startReader(6);
    const h = await r.handle;
    await r.showOnly([1, 2, 3]);
    h.stop();
    expect(r.dom.liveCanvases()).toHaveLength(0);
  });
});

describe('buildPdfHtml', () => {
  const html = buildPdfHtml('https://edge.example/attachments/c/k.pdf?sig=x', { loading: 'L', failed: 'F', outdated: 'O' });

  it('ships the page loop and no longer draws every page up front', () => {
    expect(html).toContain('var __swPages');
    expect(html).toContain('__swPages.start(');
    expect(html).not.toMatch(/for \(var i = 1; i <= doc\.numPages; i\+\+\)/);
  });

  it('loads the document in ranges instead of downloading it before page 1', () => {
    expect(html).toContain('var __swRange');
    expect(html).toContain(`chunkSize: ${PDF_RANGE_CHUNK_BYTES}`);
    expect(html).toContain('__swLoad.open(pdfjsLib.PDFDataRangeTransport)');
    expect(html).toContain('pdfjsLib.getDocument(ready[1].source)');
    expect(html).not.toContain('getDocument({ url:');
    // The transfer starts before pdf.js itself is requested, so they overlap.
    expect(html.indexOf('__swRange.begin(')).toBeGreaterThan(0);
    expect(html.indexOf('__swRange.begin(')).toBeLessThan(html.indexOf('pdf.min.js'));
    // ...and stops with the reader.
    expect(html).toMatch(/addEventListener\('pagehide', function \(\) \{\s*__swLoad\.stop\(\);/);
  });

  it('runs as a script: the inline code parses', () => {
    const scripts = html
      .split('<script>')
      .slice(1)
      .map((s) => s.split('</script>')[0] ?? '');
    expect(scripts.length).toBeGreaterThan(0);
    // eslint-disable-next-line no-new-func
    for (const s of scripts) expect(() => new Function(s)).not.toThrow();
  });
});
