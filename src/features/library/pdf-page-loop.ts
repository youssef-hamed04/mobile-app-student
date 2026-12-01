/**
 * How the reader page draws a PDF without running out of memory.
 *
 * The first reader drew EVERY page onto its own full-width canvas, up front,
 * and never released anything. pdf.js keeps each page's decoded images until
 * `page.cleanup()`, so a document held every page's pixels twice: once as the
 * decoded image, once as the canvas.
 *
 * That is fatal for scanned lecture notes. The course PDFs uploaded for
 * Mechanics 1 and Math 3 are 600 dpi scans: every A4 page is a single
 * 4968x7016 image, about 139 MB once decoded. A 22-page handout therefore asked
 * the WebView for roughly 3 GB, and on a 3-4 GB tablet (the Galaxy Tab A7 most
 * students use) the renderer is killed: the student sees a blank or endlessly
 * loading screen and opens the file again and again.
 *
 * The loop below keeps memory bounded by the screen, not by the document:
 *
 *   - Every page gets a placeholder of the right height up front, so the
 *     scroll bar and scroll position are right from the start. The height is
 *     a padding-top percentage rather than CSS aspect-ratio, which Android
 *     System WebView only supports from Chrome 88: on an older WebView every
 *     placeholder would collapse to 0 px, every page would count as "near",
 *     and the loop would fall back to drawing the whole document.
 *   - Only pages near the viewport are drawn, ONE at a time, nearest first.
 *   - Each page's decoded images are released (`page.cleanup()`) as soon as
 *     its canvas and watermarks are finished, also when drawing fails.
 *   - At most `maxLive` canvases exist. A page that scrolls far away gives its
 *     canvas back (shrunk to 0x0, then removed) and is drawn again if the
 *     student scrolls back.
 *   - A canvas never exceeds `maxPixels`, however wide the screen or high the
 *     pixel ratio: a landscape tablet at 2x would otherwise ask for 20+ MB per
 *     page.
 *   - When the width changes (the tablet is rotated) every canvas is dropped
 *     and the visible pages are drawn again at the new width, so text stays
 *     sharp; a page still drawing at the old width is discarded, not shown.
 *
 * It is a script string, like PDF_WATERMARK_SCRIPT, so the jest suite runs the
 * exact code the WebView runs. ES5 only: it is injected verbatim into a page.
 *
 * Defines `__swPages` with `canvasScale`, `pickNext`, `pickEvictions`, `start`.
 */

/** Canvases kept alive at once. Enough for a screenful plus the next pages. */
export const PDF_MAX_LIVE_PAGES = 4;

/** Ceiling for one page's canvas: 4 MP is ~16 MB, sharp enough at 2x zoom on a phone. */
export const PDF_MAX_CANVAS_PIXELS = 4_000_000;

/** How far beyond the viewport (as a CSS margin) a page counts as "near". */
export const PDF_NEAR_MARGIN = '150% 0px';

export const PDF_PAGE_LOOP_SCRIPT = `
var __swPages = (function () {
  // Scale that fills the CSS width at the device pixel ratio, reduced so the
  // canvas stays within maxPixels.
  function canvasScale(baseW, baseH, cssWidth, dpr, maxPixels) {
    if (!(baseW > 0) || !(baseH > 0) || !(cssWidth > 0)) return 1;
    var scale = (cssWidth / baseW) * (dpr > 0 ? dpr : 1);
    var area = baseW * scale * baseH * scale;
    if (maxPixels > 0 && area > maxPixels) scale = scale * Math.sqrt(maxPixels / area);
    return scale;
  }

  // The undrawn near page closest to the anchor (the last page the reader
  // was looking at). Ties go to the later page: readers scroll down.
  function pickNext(near, drawn, anchor) {
    var best = null;
    for (var i = 0; i < near.length; i++) {
      var n = near[i];
      if (drawn.indexOf(n) !== -1) continue;
      if (best === null) { best = n; continue; }
      var d = Math.abs(n - anchor), bd = Math.abs(best - anchor);
      if (d < bd || (d === bd && n > best)) best = n;
    }
    return best;
  }

  // Which drawn pages to free so at most maxLive remain. Pages near the
  // viewport are kept; the farthest from the anchor go first.
  function pickEvictions(drawn, near, anchor, maxLive) {
    var excess = drawn.length - maxLive;
    if (excess <= 0) return [];
    var far = drawn.filter(function (n) { return near.indexOf(n) === -1; });
    far.sort(function (a, b) { return Math.abs(b - anchor) - Math.abs(a - anchor); });
    return far.slice(0, excess);
  }

  /**
   * env: {
   *   doc, document, container, cssWidth, dpr, maxLive, maxPixels,
   *   observe(element, onChange(isNear)),   // IntersectionObserver in the page
   *   viewportCenter(),                      // optional: scroll y of the screen's middle
   *   decorate(ctx, width, height, scale),  // watermarks, after each page
   *   report(message), onFirstPage()
   * }
   * Returns { stop(), relayout(cssWidth) }.
   */
  function start(env) {
    var doc = env.doc;
    var slots = [];      // index n-1 -> { el, canvas }
    var near = [];       // page numbers currently near the viewport
    var drawn = [];      // page numbers with a live canvas
    var busy = false;
    var stopped = false;
    var firstDone = false;
    var ratio = 1.4142;  // until page 1 says otherwise
    var generation = 0;  // bumped by relayout(); older renders are discarded

    function freePage(n) {
      var slot = slots[n - 1];
      if (slot && slot.canvas) {
        // Shrinking first releases the backing store at once; removal alone
        // waits for garbage collection.
        slot.canvas.width = 0;
        slot.canvas.height = 0;
        if (slot.canvas.parentNode) slot.canvas.parentNode.removeChild(slot.canvas);
        slot.canvas = null;
      }
      var i = drawn.indexOf(n);
      if (i !== -1) drawn.splice(i, 1);
    }

    // The page the reader is looking at: the one under the middle of the
    // screen, or failing that the top-most page near it. Pages are drawn
    // nearest-first from here and freed farthest-first.
    function anchor() {
      if (env.viewportCenter) {
        var y = env.viewportCenter();
        for (var i = 0; i < slots.length; i++) {
          var el = slots[i].el;
          if (typeof el.offsetTop === 'number' && el.offsetTop + el.offsetHeight >= y) return i + 1;
        }
      }
      return near.length ? Math.min.apply(null, near) : 1;
    }

    function evict() {
      var victims = pickEvictions(drawn, near, anchor(), env.maxLive);
      for (var i = 0; i < victims.length; i++) freePage(victims[i]);
    }

    function pump() {
      if (busy || stopped) return;
      var center = anchor();
      var wanted = near.slice().sort(function (a, b) {
        return Math.abs(a - center) - Math.abs(b - center) || b - a;
      }).slice(0, env.maxLive);
      var n = pickNext(wanted, drawn, center);
      if (n === null) return;
      if (drawn.length >= env.maxLive) {
        var victims = pickEvictions(drawn, wanted, center, env.maxLive - 1);
        if (victims.length) freePage(victims[0]);
      }
      busy = true;
      drawPage(n).then(function () {
        busy = false;
        evict();
        pump();
      }, function (e) {
        busy = false;
        if (!stopped) env.report('fail:' + String((e && (e.name || e.message)) || e));
      });
    }

    function drawPage(n) {
      var gen = generation;
      return doc.getPage(n).then(function (page) {
        var released = false;
        function release() { if (!released) { released = true; try { page.cleanup(); } catch (e) {} } }
        try {
          var base = page.getViewport({ scale: 1 });
          var scale = canvasScale(base.width, base.height, env.cssWidth, env.dpr, env.maxPixels);
          var viewport = page.getViewport({ scale: scale });
          var slot = slots[n - 1];
          slot.el.style.paddingTop = (base.height / base.width) * 100 + '%';
          var canvas = env.document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          var ctx = canvas.getContext('2d');
          return page.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
            release();
            if (stopped || gen !== generation) { canvas.width = 0; canvas.height = 0; return; }
            env.decorate(ctx, canvas.width, canvas.height, scale / ((env.cssWidth / base.width) || 1));
            slot.el.appendChild(canvas);
            slot.canvas = canvas;
            drawn.push(n);
            if (!firstDone) { firstDone = true; env.onFirstPage(); }
          }, function (e) {
            release();
            canvas.width = 0; canvas.height = 0;
            throw e;
          });
        } catch (e) {
          release();
          throw e;
        }
      });
    }

    return doc.getPage(1).then(function (first) {
      var v = first.getViewport({ scale: 1 });
      if (v.width > 0 && v.height > 0) ratio = v.height / v.width;
      try { first.cleanup(); } catch (e) {}
      for (var n = 1; n <= doc.numPages; n++) {
        var el = env.document.createElement('div');
        el.className = 'page';
        el.style.paddingTop = ratio * 100 + '%';
        env.container.appendChild(el);
        slots.push({ el: el, canvas: null });
        (function (page) {
          env.observe(el, function (isNear) {
            var i = near.indexOf(page);
            if (isNear && i === -1) near.push(page);
            if (!isNear && i !== -1) near.splice(i, 1);
            pump();
          });
        })(n);
      }
      return {
        refresh: pump,
        stop: function () {
          stopped = true;
          for (var p = drawn.length - 1; p >= 0; p--) freePage(drawn[p]);
        },
        relayout: function (cssWidth) {
          if (stopped || !(cssWidth > 0) || Math.abs(cssWidth - env.cssWidth) < 1) return;
          env.cssWidth = cssWidth;
          generation++;
          for (var p = drawn.length - 1; p >= 0; p--) freePage(drawn[p]);
          pump();
        },
      };
    });
  }

  return { canvasScale: canvasScale, pickNext: pickNext, pickEvictions: pickEvictions, start: start };
})();
`;
