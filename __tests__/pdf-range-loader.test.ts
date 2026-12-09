/**
 * The reader page's document loader, run as the exact script string the
 * WebView runs (like pdf-page-loop.test.ts).
 *
 * What it must guarantee:
 *   - page 1 needs only the byte ranges pdf.js asks for, not the whole file,
 *     and the first requests start together, not one after another;
 *   - every request carries the same signed URL and the grant's headers, so
 *     each one is authorised at the edge exactly as the single download was;
 *   - the rest of the file arrives through ONE ranged request started while
 *     the grant is still valid, so a five-minute ticket expiring mid-read
 *     cannot leave pages missing;
 *   - a server that ignores Range, or answers oddly, falls back to reading the
 *     whole file, which is what the reader did before.
 */
import { PDF_RANGE_CHUNK_BYTES, PDF_RANGE_LOADER_SCRIPT } from '@/features/library/pdf-range-loader';

interface Source {
  range?: FakeTransport;
  data?: Uint8Array;
  url?: string;
  httpHeaders?: Record<string, string>;
  length?: number;
  rangeChunkSize?: number;
}
interface Opened {
  mode: string;
  source: Source;
}
interface Session {
  open(Transport?: unknown): Promise<Opened>;
  opened(): void;
  onLost(cb: (reason: string) => void): void;
  stop(): void;
}
interface RangeApi {
  parseContentRange(h: string | null): { start: number; end: number; total: number } | null;
  begin(o: Record<string, unknown>): Session;
}

// eslint-disable-next-line no-new-func
const api = new Function(`${PDF_RANGE_LOADER_SCRIPT}; return __swRange;`)() as RangeApi;

const URL_ = 'https://edge.example/library/doc.pdf?exp=1&uid=u&tid=lib_1&sig=s';
const C = 1000;

class FakeTransport {
  ranges: [number, Uint8Array][] = [];
  progressive: Uint8Array[] = [];
  done = false;
  rejectRanges = false;
  constructor(
    public length: number,
    public initialData: Uint8Array,
    public progressiveDone: boolean
  ) {}
  onDataRange(begin: number, chunk: Uint8Array) {
    if (this.rejectRanges) throw new Error('no PDFDataTransportStreamRangeReader');
    this.ranges.push([begin, chunk]);
  }
  onDataProgressiveRead(chunk: Uint8Array) {
    this.progressive.push(chunk);
  }
  onDataProgressiveDone() {
    this.done = true;
  }
  requestDataRange(_b: number, _e: number) {
    throw new Error('abstract');
  }
  abort() {}
}

type Deny = (range: string | null, n: number) => number | null;
interface EdgeOpts {
  ignoreRange?: boolean;
  deny?: Deny;
  /** Hold the open-ended stream's body (not its headers) until release() is called. */
  holdStream?: boolean;
}

/** A file of `size` bytes where byte i is i % 251, served like the edge serves it. */
function edge(size: number, opts: EdgeOpts = {}) {
  const file = Uint8Array.from({ length: size }, (_, i) => i % 251);
  const calls: { url: string; range: string | null; headers: Record<string, string> }[] = [];
  const cancelled: (string | null)[] = [];
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  const fetch = jest.fn(async (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => {
    const range = init.headers.Range ?? null;
    calls.push({ url, range, headers: init.headers });
    if (init.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    const denied = opts.deny?.(range, calls.length);
    if (denied) {
      return response(denied, new Uint8Array(0), { 'x-deny-reason': denied === 403 ? 'expired' : 'x' }, () =>
        cancelled.push(range)
      );
    }
    const onCancel = () => cancelled.push(range);
    if (!range || opts.ignoreRange) return response(200, file, {}, onCancel);
    let start: number;
    let end: number;
    const suffix = /^bytes=-(\d+)$/.exec(range);
    if (suffix) {
      start = Math.max(size - Number(suffix[1]), 0);
      end = size - 1;
    } else {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range)!;
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    }
    if (start >= size) return response(416, new Uint8Array(0), { 'content-range': `bytes */${size}` }, onCancel);
    const hold = opts.holdStream && /^bytes=\d+-$/.test(range) ? held : null;
    return response(206, file.slice(start, end + 1), { 'content-range': `bytes ${start}-${end}/${size}` }, onCancel, hold);
  });
  return { file, calls, cancelled, fetch, release: () => release() };
}

function response(
  status: number,
  body: Uint8Array,
  headers: Record<string, string>,
  onCancel: () => void,
  hold: Promise<void> | null = null
) {
  // Delivered in two pieces so the streaming path is exercised.
  const half = Math.ceil(body.length / 2);
  const pieces = body.length ? [body.slice(0, half), body.slice(half)] : [];
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    arrayBuffer: async () => body.slice().buffer,
    body: {
      cancel: () => onCancel(),
      getReader: () => ({
        read: async () => {
          if (hold) await hold;
          return pieces.length ? { done: false, value: pieces.shift() } : { done: true };
        },
        cancel: async () => undefined,
      }),
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
async function settle() {
  for (let i = 0; i < 20; i++) await flush();
}

function opts(server: { fetch: unknown }, extra: Record<string, unknown> = {}) {
  return {
    url: URL_,
    headers: { 'X-Device-Id': 'dev-1' },
    chunkSize: C,
    fetch: server.fetch,
    newController: () => new AbortController(),
    wait: () => Promise.resolve(),
    ...extra,
  };
}

function joined(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const rangesOf = (server: ReturnType<typeof edge>) => server.calls.map((c) => c.range);

/** Wraps `server` so the stream from byte 0 delivers `first` bytes, then runs `after`. */
function streamThen(server: ReturnType<typeof edge>, first: number, after: () => Promise<{ done: boolean }>) {
  let used = false;
  return jest.fn(async (url: string, init: { headers: Record<string, string> }) => {
    const res = await server.fetch(url, init);
    if (init.headers.Range !== 'bytes=0-' || used) return res;
    used = true;
    let n = 0;
    return {
      ...res,
      body: {
        cancel: () => undefined,
        getReader: () => ({
          read: async () => (n++ === 0 ? { done: false, value: server.file.slice(0, first) } : after()),
          cancel: async () => undefined,
        }),
      },
    };
  });
}

describe('pdf range loader', () => {
  it('uses a chunk large enough to keep the request count low', () => {
    expect(PDF_RANGE_CHUNK_BYTES).toBeGreaterThanOrEqual(64 * 1024);
    expect(PDF_RANGE_CHUNK_BYTES % 1024).toBe(0);
  });

  it('parses Content-Range and refuses anything else', () => {
    expect(api.parseContentRange('bytes 0-999/17000000')).toEqual({ start: 0, end: 999, total: 17000000 });
    expect(api.parseContentRange('bytes */5')).toBeNull();
    expect(api.parseContentRange('bytes 0-9/*')).toBeNull();
    expect(api.parseContentRange('bytes 9-0/20')).toBeNull();
    expect(api.parseContentRange(null)).toBeNull();
  });

  it('starts the whole file at once, and asks for its end only once that has answered', async () => {
    const server = edge(20_000, { holdStream: true });
    api.begin(opts(server));

    // Synchronously, before pdf.js exists: the old download and nothing else.
    expect(rangesOf(server)).toEqual(['bytes=0-']);
    await settle();
    expect(rangesOf(server)).toEqual(['bytes=0-', 'bytes=-2000']);
  });

  it('hands pdf.js the file as it streams, sized from the first answer', async () => {
    const server = edge(20_000, { holdStream: true });
    const session = api.begin(opts(server));
    const opening = session.open(FakeTransport);
    server.release();
    const opened = await opening;

    expect(opened.mode).toBe('range');
    const t = opened.source.range!;
    expect(t).toBeInstanceOf(FakeTransport);
    expect(t.length).toBe(20_000);
    expect(t.initialData).toBeNull();
    expect(t.progressiveDone).toBe(false);
    expect(opened.source.length).toBe(20_000);
    expect(opened.source.rangeChunkSize).toBe(C);
    await settle();
    expect(joined(t.progressive)).toEqual(server.file);
    expect(t.done).toBe(true);
    expect(server.calls).toHaveLength(2);
  });

  it('hands over a document that finished before pdf.js was ready as plain data', async () => {
    const server = edge(10_000);
    const session = api.begin(opts(server));
    await settle();
    const opened = await session.open(FakeTransport);
    expect(opened.mode).toBe('full');
    expect(opened.source.data).toEqual(server.file);
  });

  it('leaves the end of a small file to the stream, which would deliver it twice otherwise', async () => {
    // A 616 KB handout was downloaded with 512 KB on top: the end-of-file
    // request alone. Up to 12 chunks (3 MB) the stream is enough.
    const small = edge(12 * C, { holdStream: true });
    await api.begin(opts(small)).open(FakeTransport);
    expect(rangesOf(small)).toEqual(['bytes=0-']);

    const larger = edge(13 * C, { holdStream: true });
    await api.begin(opts(larger)).open(FakeTransport);
    expect(rangesOf(larger)).toEqual(['bytes=0-', 'bytes=-2000']);
  });

  it('answers the end of the file from memory, without another request', async () => {
    const server = edge(20_000, { holdStream: true });
    const session = api.begin(opts(server));
    const opening = session.open(FakeTransport);
    const t = (await opening).source.range!;

    t.requestDataRange(19_000, 20_000);
    t.requestDataRange(18_000, 19_000);
    await settle();

    expect(server.calls).toHaveLength(2);
    expect(t.ranges).toEqual([
      [19_000, server.file.slice(19_000, 20_000)],
      [18_000, server.file.slice(18_000, 19_000)],
    ]);
  });

  it('leaves a range just ahead of the stream to the stream, and fetches one far away', async () => {
    const server = edge(100_000, { holdStream: true });
    const session = api.begin(opts(server));
    const t = (await session.open(FakeTransport)).source.range!;

    t.requestDataRange(1000, 2000); // within reach of the stream
    t.requestDataRange(50_000, 52_000); // far away
    await settle();

    expect(rangesOf(server).slice(2)).toEqual(['bytes=50000-51999']);
    expect(t.ranges).toEqual([[50_000, server.file.slice(50_000, 52_000)]]);

    server.release();
    await settle();
    expect(joined(t.progressive)).toEqual(server.file);
  });

  // A document whose index is spread through the file makes pdf.js walk it
  // chunk by chunk before it opens. On a slow network every step went ahead of
  // the stream, so the file arrived twice: 86% later than a plain download at
  // 200 KB/s for a 10 MB file.
  it('spends at most a tenth of the file on separate ranges before the document opens', async () => {
    const server = edge(100_000, { holdStream: true });
    const t = (await api.begin(opts(server)).open(FakeTransport)).source.range!;

    for (let at = 5000; at < 95_000; at += 2000) t.requestDataRange(at, at + 1000);
    await settle();

    expect(rangesOf(server).slice(2)).toHaveLength(10); // 10 chunks of 1000 = 10% of the file
    server.release(); // the stream brings the rest
    await settle();
    expect(joined(t.progressive)).toEqual(server.file);
    expect(server.calls).toHaveLength(12);
  });

  it('still fetches one range ahead in a small file, where a tenth is less than a chunk', async () => {
    const server = edge(8000, { holdStream: true });
    const t = (await api.begin(opts(server)).open(FakeTransport)).source.range!;
    t.requestDataRange(3000, 4000);
    t.requestDataRange(5000, 6000);
    await settle();
    expect(rangesOf(server).slice(1)).toEqual(['bytes=3000-3999']);
    server.release();
  });

  it('fetches whatever the student scrolls to once the document is open', async () => {
    const server = edge(100_000, { holdStream: true });
    const session = api.begin(opts(server));
    const t = (await session.open(FakeTransport)).source.range!;
    for (let at = 5000; at < 45_000; at += 2000) t.requestDataRange(at, at + 1000);
    await settle();
    session.opened();
    t.requestDataRange(80_000, 81_000);
    await settle();
    expect(rangesOf(server)).toContain('bytes=80000-80999');
    server.release();
  });

  it('fetches the ranges it left to the stream if the stream is lost', async () => {
    const server = edge(100_000, { deny: (range) => (range === 'bytes=1000-' ? 403 : null) });
    let lose: () => void = () => undefined;
    const fetch = streamThen(server, 1000, () => new Promise((_, reject) => (lose = () => reject(new TypeError('lost')))));
    const t = (await api.begin(opts(server, { fetch })).open(FakeTransport)).source.range!;
    for (let at = 5000; at < 45_000; at += 2000) t.requestDataRange(at, at + 1000); // 20 ranges
    await settle();
    lose();
    await settle();
    expect(t.ranges).toHaveLength(20);
  });

  it('judges "soon" by how fast the stream is actually arriving', async () => {
    let clock = 0;
    const server = edge(1_000_000);
    let more: () => void = () => undefined;
    // 100 KB arrives, then the stream waits for the test.
    const fetch = streamThen(server, 100_000, () => new Promise((r) => (more = () => r({ done: true }))));
    const session = api.begin(opts(server, { fetch, now: () => clock }));
    clock = 2000; // the first answer took 2 s: one request's cost
    await settle(); // the first 100 KB lands at clock 2000
    const t = (await session.open(FakeTransport)).source.range!;

    clock = 3000; // 100 KB in 1 s: 100 bytes per ms
    t.requestDataRange(150_000, 151_000); // 51 KB ahead: 0.5 s by stream, sooner than a request
    t.requestDataRange(600_000, 601_000); // 501 KB ahead: 5 s by stream, so ask for it
    await settle();
    expect(rangesOf(server).slice(2)).toEqual(['bytes=600000-600999']);

    t.requestDataRange(50_000, 51_000); // already streamed: nothing to do
    await settle();
    expect(server.calls).toHaveLength(3);
    more();
  });

  it('puts what page 1 waits for ahead of the bulk of the file', async () => {
    const server = edge(20_000, { holdStream: true });
    api.begin(opts(server));
    await settle();
    const priorities = server.fetch.mock.calls.map(([, init]) => [init.headers.Range, (init as { priority?: string }).priority]);
    expect(priorities).toEqual([
      ['bytes=0-', 'auto'],
      ['bytes=-2000', 'high'],
    ]);
  });

  it('sends the same signed URL and the grant headers on every request', async () => {
    const server = edge(100_000, { holdStream: true });
    const session = api.begin(opts(server));
    const t = (await session.open(FakeTransport)).source.range!;
    t.requestDataRange(60_000, 61_000);
    server.release();
    await settle();

    expect(server.calls.length).toBe(3);
    for (const c of server.calls) {
      expect(c.url).toBe(URL_);
      expect(c.headers['X-Device-Id']).toBe('dev-1');
    }
  });

  it('resumes an interrupted stream from the last byte it received', async () => {
    const server = edge(20_000);
    const fetch = streamThen(server, 3000, () => Promise.reject(new TypeError('network lost')));
    const session = api.begin(opts(server, { fetch }));
    const t = (await session.open(FakeTransport)).source.range!;
    await settle();

    expect(rangesOf(server)).toEqual(['bytes=0-', 'bytes=-2000', 'bytes=3000-']);
    expect(joined(t.progressive)).toEqual(server.file);
    expect(t.done).toBe(true);
  });

  // Seen on a device: the network was away for about 8 s, the three resumes
  // were spent in 7 s, and the reader said "Opening the document" for good.
  it('keeps resuming while the network is away', async () => {
    const server = edge(20_000);
    const first = streamThen(server, 3000, () => Promise.reject(new TypeError('network lost')));
    let away = 12;
    const fetch = jest.fn((url: string, init: { headers: Record<string, string> }) =>
      init.headers.Range === 'bytes=3000-' && away-- > 0
        ? Promise.reject(new TypeError('Failed to fetch'))
        : first(url, init)
    );
    const waits: number[] = [];
    const wait = (ms: number) => (waits.push(ms), Promise.resolve());
    const t = (await api.begin(opts(server, { fetch, wait })).open(FakeTransport)).source.range!;
    await settle();

    expect(joined(t.progressive)).toEqual(server.file);
    expect(t.done).toBe(true);
    expect(Math.max(...waits)).toBe(5000);
  });

  it('gives up on a network that never returns, and says the document is lost', async () => {
    const server = edge(100_000);
    const first = streamThen(server, 3000, () => Promise.reject(new TypeError('network lost')));
    let gone = false;
    const fetch = jest.fn((url: string, init: { headers: Record<string, string> }) =>
      gone ? Promise.reject(new TypeError('Failed to fetch')) : first(url, init)
    );
    const session = api.begin(opts(server, { fetch }));
    const lost = jest.fn();
    session.onLost(lost);
    const t = (await session.open(FakeTransport)).source.range!;
    gone = true;
    t.requestDataRange(50_000, 51_000);
    for (let i = 0; i < 20; i++) await settle();

    expect(lost.mock.calls).toEqual([['TypeError']]);
    expect(fetch.mock.calls.length).toBeLessThan(90);
  });

  it('says the document is lost when the grant ran out before the download could resume', async () => {
    let expired = false;
    const server = edge(100_000, { deny: () => (expired ? 403 : null) });
    let lose: () => void = () => undefined;
    const fetch = streamThen(server, 1000, () => new Promise((_, reject) => (lose = () => reject(new TypeError('lost')))));
    const session = api.begin(opts(server, { fetch }));
    const t = (await session.open(FakeTransport)).source.range!;
    t.requestDataRange(1500, 2500); // what pdf.js is waiting for
    expired = true;
    lose();
    await settle();

    const lost = jest.fn();
    session.onLost(lost); // told even when it asks late
    expect(lost.mock.calls).toEqual([['403:expired']]);
  });

  it('leaves a range that failed to the stream, which is still bringing the file', async () => {
    const server = edge(100_000, { holdStream: true, deny: (range) => (range === 'bytes=50000-50999' ? 503 : null) });
    const session = api.begin(opts(server));
    const lost = jest.fn();
    session.onLost(lost);
    const t = (await session.open(FakeTransport)).source.range!;
    t.requestDataRange(50_000, 51_000);
    await settle();
    expect(lost).not.toHaveBeenCalled();
    server.release();
    await settle();
    expect(joined(t.progressive)).toEqual(server.file);
  });

  it('stops the stream once the grant is refused, says so, and fetches what was left to it', async () => {
    const server = edge(100_000, { deny: (range) => (range === 'bytes=1000-' ? 403 : null) });
    let lose: () => void = () => undefined;
    const fetch = streamThen(server, 1000, () => new Promise((_, reject) => (lose = () => reject(new TypeError('lost')))));
    const notes: string[] = [];
    const session = api.begin(opts(server, { fetch, note: (m: string) => notes.push(m) }));
    const t = (await session.open(FakeTransport)).source.range!;
    t.requestDataRange(1500, 2500); // left to the stream...
    lose(); // ...which drops, and its resume is refused
    await settle();

    expect(server.calls.filter((c) => c.range === 'bytes=1000-')).toHaveLength(1);
    expect(t.done).toBe(false);
    expect(notes).toEqual(['stream:403:expired']);
    expect(rangesOf(server)).toContain('bytes=1500-2499');
    expect(t.ranges).toEqual([[1500, server.file.slice(1500, 2500)]]);
  });

  it('retries a range the edge could not verify, a bounded number of times', async () => {
    const server = edge(100_000, {
      holdStream: true,
      deny: (range) => (range === 'bytes=50000-50999' ? 503 : null),
    });
    const notes: string[] = [];
    const session = api.begin(opts(server, { note: (m: string) => notes.push(m) }));
    (await session.open(FakeTransport)).source.range!.requestDataRange(50_000, 51_000);
    await settle();

    expect(server.calls.filter((c) => c.range === 'bytes=50000-50999')).toHaveLength(3);
    expect(notes).toEqual(['range:503:x']);
  });

  it('ignores a range whose reader pdf.js already dropped', async () => {
    const server = edge(100_000);
    const t = (await api.begin(opts(server)).open(FakeTransport)).source.range!;
    t.rejectRanges = true;
    t.requestDataRange(50_000, 51_000);
    await expect(settle()).resolves.toBeUndefined();
  });

  it('falls back to the whole file when the server ignores Range, in that one request', async () => {
    const server = edge(10_000, { ignoreRange: true });
    const notes: string[] = [];
    const session = api.begin(opts(server, { note: (m: string) => notes.push(m) }));
    const opened = await session.open(FakeTransport);
    await settle();

    expect(opened.mode).toBe('full');
    expect(opened.source.data).toEqual(server.file);
    // One answer, and it was the whole file: nothing else was asked.
    expect(server.calls).toHaveLength(1);
    expect(notes).toEqual([]);
  });

  it('reads a document no larger than one chunk without pdf.js asking for anything', async () => {
    const server = edge(600);
    const notes: string[] = [];
    const session = api.begin(opts(server, { note: (m: string) => notes.push(m) }));
    await settle();
    const opened = await session.open(FakeTransport);

    expect(opened.mode).toBe('full');
    expect(opened.source.data).toEqual(server.file);
    expect(notes).toEqual([]);
    // No end-of-file request for a file the first answer already holds.
    expect(rangesOf(server)).toEqual(['bytes=0-']);
  });

  it('lets pdf.js fetch the URL itself when ranges cannot be used at all', async () => {
    const server = edge(10_000);
    const noTransport = await api.begin(opts(server)).open(undefined);
    expect(noTransport.mode).toBe('url');
    expect(noTransport.source).toEqual({ url: URL_, httpHeaders: { 'X-Device-Id': 'dev-1' } });

    const noFetch = await api.begin(opts(server, { fetch: undefined })).open(FakeTransport);
    expect(noFetch.mode).toBe('url');

    const badRange = await api
      .begin(
        opts(server, {
          fetch: async () =>
            response(206, new Uint8Array(9995), { 'content-range': 'bytes 5-9999/10000' }, () => undefined),
        })
      )
      .open(FakeTransport);
    expect(badRange.mode).toBe('url');
  });

  it('fails like the old reader did when the grant is refused outright, without extra noise', async () => {
    const server = edge(10_000, { deny: () => 403 });
    const notes: string[] = [];
    const session = api.begin(opts(server, { note: (m: string) => notes.push(m) }));
    await expect(session.open(FakeTransport)).rejects.toThrow('http-403:expired');
    await settle();
    expect(notes).toEqual([]);
  });

  it('aborts everything in flight when the reader closes', async () => {
    const server = edge(100_000, { holdStream: true });
    const controller = new AbortController();
    const fetch = streamThen(server, 1000, () => new Promise(() => undefined));
    const session = api.begin(opts(server, { fetch, newController: () => controller }));
    const t = (await session.open(FakeTransport)).source.range!;
    const before = t.progressive.length;

    session.stop();
    expect(controller.signal.aborted).toBe(true);
    t.requestDataRange(50_000, 51_000);
    await settle();
    expect(server.calls).toHaveLength(2);
    expect(t.ranges).toEqual([]);
    expect(t.progressive).toHaveLength(before);
  });

  it('is plain ES5 that the WebView can run', () => {
    // eslint-disable-next-line no-new-func
    expect(() => new Function(PDF_RANGE_LOADER_SCRIPT)).not.toThrow();
    expect(PDF_RANGE_LOADER_SCRIPT).not.toMatch(/=>|\bconst\b|\blet\b|`/);
  });
});
