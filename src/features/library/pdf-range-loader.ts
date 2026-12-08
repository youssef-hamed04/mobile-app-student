/**
 * How the reader page gets a PDF's bytes to pdf.js.
 *
 * The reader used to hand pdf.js the signed URL. The media edge answers a
 * plain GET with 200 and deliberately does not advertise Accept-Ranges there
 * (see docs/cloudflare-worker.js in the backend), so pdf.js read the whole
 * file before it could draw anything: 11.5 s for the 17 MB Math 1 handout on
 * the test network, every byte of it before page 1.
 *
 * The edge does answer a request that ASKS for a range, with 206 and a
 * Content-Range, after the same signature, expiry and live-grant checks as any
 * other request. Each request costs a fixed ~2 s at the edge before its first
 * byte (measured in production: the grant check), so what matters is how many
 * requests happen ONE AFTER ANOTHER before page 1, and that the old single
 * download is never slowed down:
 *
 *   1. the whole file from byte 0, as ONE streamed ranged request started the
 *      moment the page opens (before pdf.js itself has loaded), handed to
 *      pdf.js in order as progressive data. Its Content-Range gives the size.
 *      On its own this IS the old download, so a document pdf.js cannot open
 *      without nearly all of it opens no later than before. (The Mechanics 1
 *      handout is one: its page objects sit between the page scans, and pdf.js
 *      walks every one of them to count the pages.)
 *   2. once the stream has answered, the last two chunks: where pdf.js looks
 *      first (the trailer and the cross-reference table), answered from
 *      memory when it asks. Not for a file of up to twelve chunks (3 MB): the
 *      stream brings its end soon enough, and fetching it twice nearly doubled
 *      a 616 KB handout, which then opened later than a plain download.
 *
 * pdf.js then asks for what page 1 needs. A range the stream is about to
 * deliver anyway is left to the stream rather than paying for a request;
 * anything further away is fetched on its own, ahead of the stream.
 *
 * Until the document opens, those separate ranges may use a tenth of the file
 * at most. They share the connection with the stream, which delivers the same
 * bytes again. Page 1 of a well-formed file needs a few; a file whose page
 * objects are spread throughout makes pdf.js walk all of it, and on a slow
 * network that fetched the document twice. Past the limit the stream brings
 * the rest, so such a file opens at most about a tenth later than a plain
 * download.
 *
 * The stream is one request on purpose. The signed URL lives five minutes and
 * the edge checks it when a request starts, not while bytes flow. Fetching the
 * file as many small ranges would make pages beyond the first few minutes fail
 * with "expired"; one stream that started inside the window runs to the end,
 * as the single download did. An interrupted stream resumes from the last byte
 * it received, while the grant still allows it: when the network is away it
 * keeps asking for about as long as the URL is valid. If the download is over
 * and pdf.js still needs part of the file, onLost says so, and the page can
 * tell the student instead of loading forever.
 *
 * Nothing about the grant changes: every request is the same signed URL with
 * the same headers, nothing is cached (the edge sends no-store and the WebView
 * has its cache off), and the bytes go to pdf.js only, as before.
 *
 * Falls back to the whole file whenever ranges cannot be used: a server that
 * ignores Range (its 200 is the whole file), a document that finished before
 * pdf.js was ready, or an answer that does not describe the bytes asked for.
 *
 * It is a script string, like PDF_PAGE_LOOP_SCRIPT, so the jest suite runs the
 * exact code the WebView runs. ES5 only: it is injected verbatim into a page.
 *
 * Defines `__swRange` with `parseContentRange` and `begin`.
 */

/**
 * pdf.js asks for, and caches, whole chunks of this size. A request's cost is
 * dominated by the edge's fixed latency, not its size, so the chunk is larger
 * than pdf.js's 64 KB default: a page's image is usually one request rather
 * than several.
 */
export const PDF_RANGE_CHUNK_BYTES = 256 * 1024;

export const PDF_RANGE_LOADER_SCRIPT = `
var __swRange = (function () {
  var RANGE_RETRIES = 2;
  var STREAM_RETRIES = 3;
  var RESUME_WAIT_MS = 5000;
  var RESUME_RETRIES = 60; // with RESUME_WAIT_MS, the signed URL's five minutes
  var MAX_WAIT_MS = 1500;
  var SMALL_FILE_CHUNKS = 12; // up to this size the stream alone is enough
  var OPENING_SHARE = 0.1; // of the file, in separate ranges before it opens

  function noop() {}

  function parseContentRange(header) {
    var m = /^bytes (\\d+)-(\\d+)\\/(\\d+)$/.exec(String(header || '').trim());
    if (!m) return null;
    var start = Number(m[1]), end = Number(m[2]), total = Number(m[3]);
    if (end < start || end >= total) return null;
    return { start: start, end: end, total: total };
  }

  function httpError(res) {
    var reason = res.headers && res.headers.get ? res.headers.get('x-deny-reason') : null;
    var e = new Error('http-' + res.status + (reason ? ':' + reason : ''));
    e.status = res.status;
    return e;
  }

  // Worth asking again: the network dropped, or the edge could not reach the
  // API to confirm the grant (503). A refusal (403), a missing file or a bad
  // range is final.
  function retryable(e) {
    return !e || !e.status || e.status >= 500;
  }

  // No answer at all, as opposed to one the edge or this loader refused.
  function networkLost(e) {
    return !(e && (e.status || e.badAnswer));
  }

  function badAnswer(what) {
    var e = new Error(what);
    e.badAnswer = true;
    return e;
  }

  function describe(e) {
    if (e && e.status) return e.message.slice(5);
    return String((e && (e.name || e.message)) || e);
  }

  function discard(res) {
    try { if (res && res.body && res.body.cancel) res.body.cancel(); } catch (e) { /* already closed */ }
  }

  function begin(o) {
    var headers = o.headers || {};
    var chunk = o.chunkSize;
    var report = o.note || noop;
    // Held until pdf.js has the document: if it never does, the open's own
    // failure is the report, and these would only be noise.
    var notes = [];
    function note(msg) { if (transport) report(msg); else notes.push(msg); }
    var wait = o.wait || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var now = o.now || function () { return Date.now(); };
    var controller = o.newController ? o.newController() : null;
    var stopped = false;

    var total = null;        // file size, from the stream's Content-Range
    var tail = null;         // { start, bytes }: the last two chunks
    var transport = null;
    var queue = [];          // stream bytes that arrived before pdf.js was ready
    var streamed = 0;        // the next byte the stream will deliver
    var streamState = 'running';
    var streamStart = 0;
    var latency = 2000;      // ms before the stream's first answer; measured below
    var parked = [];         // ranges left to the stream
    var opening = true;      // pdf.js has not opened the document yet
    var spent = 0;           // bytes asked for separately while opening

    // Fetch Priority: what page 1 is waiting for goes ahead of the bulk of
    // the file. A WebView without the hint ignores it.
    function request(range, priority) {
      var h = {};
      for (var k in headers) if (Object.prototype.hasOwnProperty.call(headers, k)) h[k] = headers[k];
      if (range) h.Range = range;
      return o.fetch(o.url, {
        headers: h,
        cache: 'no-store',
        priority: priority || 'high',
        signal: controller ? controller.signal : undefined,
      });
    }

    function opened() {
      opening = false;
    }

    function stop() {
      stopped = true;
      if (controller) controller.abort();
    }

    // Nothing is left that could bring what pdf.js is waiting for.
    var lostReason = null;
    var lostListener = null;
    function lost(e) {
      if (lostReason !== null) return;
      lostReason = describe(e);
      if (lostListener) lostListener(lostReason);
    }
    function onLost(cb) {
      lostListener = cb;
      if (lostReason !== null) cb(lostReason);
    }

    function handle(open) {
      return { open: open, opened: opened, onLost: onLost, stop: stop };
    }

    if (!o.fetch) {
      return handle(function () {
        return Promise.resolve({ mode: 'url', source: { url: o.url, httpHeaders: headers } });
      });
    }

    // The stream's first answer decides the mode: 206 (ranges work), 200 (the
    // server ignores Range, and this answer IS the whole file), or a refusal.
    var settled = false;
    var settle;
    var fail;
    var head = new Promise(function (resolve, reject) { settle = resolve; fail = reject; });
    function decide(ok, value) {
      if (settled) return;
      settled = true;
      if (ok) settle(value); else fail(value);
    }

    // --- 1. the whole file, in order ------------------------------------------
    function deliver(bytes) {
      if (stopped || !bytes || !bytes.byteLength) return;
      if (!streamStart) streamStart = now();
      streamed += bytes.byteLength;
      if (transport) transport.onDataProgressiveRead(bytes); else queue.push(bytes);
    }

    function finishStream() {
      streamState = 'done';
      if (transport) transport.onDataProgressiveDone();
    }

    function streamFailed(e) {
      streamState = 'failed';
      note('stream:' + describe(e));
      // Whatever was left to the stream now needs its own request.
      var waiting = parked;
      parked = [];
      for (var i = 0; i < waiting.length; i++) fetchRange(waiting[i][0], waiting[i][1], 0);
    }

    var asked = now();
    function pump(attempt) {
      if (stopped) return;
      var from = streamed;
      request('bytes=' + from + '-', 'auto').then(function (res) {
        if (from === 0 && res.status === 200) {
          return res.arrayBuffer().then(function (b) { decide(true, { whole: b }); return 'none'; });
        }
        if (res.status !== 206) { discard(res); throw httpError(res); }
        var span = parseContentRange(res.headers.get('content-range'));
        if (!span || span.start !== from || (total !== null && span.total !== total)) {
          discard(res);
          if (!settled) { decide(true, { unusable: true }); return 'none'; }
          throw badAnswer('bad-range');
        }
        if (!settled) latency = Math.max(250, now() - asked);
        total = span.total;
        decide(true, { ranged: true });
        startTail();
        if (!res.body || !res.body.getReader) {
          return res.arrayBuffer().then(function (b) { deliver(new Uint8Array(b)); });
        }
        var reader = res.body.getReader();
        function next() {
          return reader.read().then(function (r) {
            if (r.done || stopped) return;
            deliver(r.value);
            attempt = 0;
            return next();
          });
        }
        return next();
      }).then(function (outcome) {
        if (stopped || outcome === 'none') return;
        if (streamed < total) throw badAnswer('short-stream');
        finishStream();
      }).catch(function (e) {
        if (stopped) return;
        // Once the download has begun, a network that went away is waited for.
        // Before that the student is told quickly, and can try again.
        var most = settled && networkLost(e) ? RESUME_RETRIES : STREAM_RETRIES;
        if (retryable(e) && attempt < most) {
          wait(Math.min(1000 * Math.pow(2, attempt), RESUME_WAIT_MS)).then(function () { pump(attempt + 1); });
        } else if (!settled) {
          decide(false, e);
        } else {
          streamFailed(e);
        }
      });
    }
    pump(0);

    // --- 2. the end of the file, where pdf.js looks first ----------------------
    // Asked for only once the stream has answered, never alongside it: the
    // stream on its own is the old download, and nothing may slow it down.
    var tailDone = null;
    function startTail() {
      if (tailDone || stopped || total <= SMALL_FILE_CHUNKS * chunk) return;
      tailDone = request('bytes=-' + 2 * chunk).then(function (res) {
        if (res.status !== 206) { discard(res); return; }
        var span = parseContentRange(res.headers.get('content-range'));
        if (!span || span.end !== span.total - 1) { discard(res); return; }
        return res.arrayBuffer().then(function (b) {
          if (b.byteLength === span.end - span.start + 1) tail = { start: span.start, bytes: new Uint8Array(b) };
        });
      }).catch(noop);
    }

    // --- ranges pdf.js asks for -----------------------------------------------
    function answer(begin, bytes) {
      try {
        transport.onDataRange(begin, bytes);
      } catch (e) {
        // pdf.js dropped this request because the stream delivered these
        // bytes first; nothing is waiting for them.
      }
    }

    // Will the stream bring [.., end) sooner than a request of its own would?
    function streamWillBringSoon(end) {
      if (streamState !== 'running') return false;
      if (end <= streamed) return true;
      var elapsed = streamStart ? now() - streamStart : 0;
      var rate = elapsed > 500 ? streamed / elapsed : 0; // bytes per ms
      var ahead = end - streamed;
      // Waiting wrongly costs seconds; asking wrongly costs a few duplicate
      // bytes. So the stream is only trusted for what it will bring well
      // inside one request's latency, and barely at all before its pace is known.
      return rate > 0 ? ahead / rate < Math.min(latency, MAX_WAIT_MS) : ahead <= 2 * chunk;
    }

    function fetchRange(begin, end, attempt) {
      if (stopped) return;
      request('bytes=' + begin + '-' + (end - 1)).then(function (res) {
        if (res.status !== 206) { discard(res); throw httpError(res); }
        var span = parseContentRange(res.headers.get('content-range'));
        if (!span || span.start !== begin || span.end !== end - 1) {
          discard(res);
          throw new Error('bad-range');
        }
        return res.arrayBuffer();
      }).then(function (buffer) {
        if (stopped) return;
        if (buffer.byteLength !== end - begin) throw new Error('short-range');
        answer(begin, new Uint8Array(buffer));
      }).catch(function (e) {
        if (stopped) return;
        if (retryable(e) && attempt < RANGE_RETRIES) {
          wait(500 * (attempt + 1)).then(function () { fetchRange(begin, end, attempt + 1); });
        } else {
          note('range:' + describe(e));
          // The stream still brings it, or asks again if it fails.
          if (streamState === 'running') parked.push([begin, end]); else lost(e);
        }
      });
    }

    // At least one chunk, so a small file can still fetch what page 1 needs.
    function overBudget(size) {
      return opening && streamState === 'running' &&
        spent > 0 && spent + size > Math.max(chunk, total * OPENING_SHARE);
    }

    function requestDataRange(begin, end) {
      // Already handed to pdf.js by the stream, and about to land there.
      if (stopped || end <= streamed) return;
      if (tail && begin >= tail.start && end <= tail.start + tail.bytes.length) {
        var bytes = tail.bytes.slice(begin - tail.start, end - tail.start);
        Promise.resolve().then(function () { if (!stopped) answer(begin, bytes); });
        return;
      }
      if (streamWillBringSoon(end) || overBudget(end - begin)) {
        parked.push([begin, end]);
        return;
      }
      if (opening) spent += end - begin;
      fetchRange(begin, end, 0);
    }

    function joined() {
      var size = 0, i;
      for (i = 0; i < queue.length; i++) size += queue[i].byteLength;
      var out = new Uint8Array(size), at = 0;
      for (i = 0; i < queue.length; i++) { out.set(queue[i], at); at += queue[i].byteLength; }
      return out;
    }

    // pdf.js is ready: hand it the document in the mode the first answer
    // allows. The tail is awaited too, so the trailer is answered from memory.
    function open(Transport) {
      return head.then(function (r) {
        if (r.whole || r.unusable || !Transport) stop();
        if (r.whole) return { mode: 'full', source: { data: new Uint8Array(r.whole) } };
        if (r.unusable || !Transport) return { mode: 'url', source: { url: o.url, httpHeaders: headers } };
        return Promise.resolve(tailDone).then(function () {
          // A small file may already be complete: no transport needed.
          if (streamState === 'done') return { mode: 'full', source: { data: joined() } };

          transport = new Transport(total, null, false);
          transport.requestDataRange = requestDataRange;
          transport.abort = stop;
          for (var i = 0; i < queue.length; i++) transport.onDataProgressiveRead(queue[i]);
          queue = [];
          for (var j = 0; j < notes.length; j++) report(notes[j]);
          notes = [];
          return {
            mode: 'range',
            source: { range: transport, length: total, rangeChunkSize: chunk, httpHeaders: headers },
          };
        });
      }, function (e) {
        stop();
        throw e;
      });
    }

    return handle(open);
  }

  return { parseContentRange: parseContentRange, begin: begin };
})();
`;
