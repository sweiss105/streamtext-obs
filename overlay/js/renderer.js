// Roll-up caption renderer: a box (background, corners, padding) holding a
// window exactly N lines tall, with the text anchored to its bottom. New
// lines push the text up with a short slide, like a broadcast roll-up.
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.STO = root.STO || {}; Object.assign(root.STO, api); }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var SPARE_MAX = 8;    // trim once this many lines sit above the window...
  var SPARE_KEEP = 2;   // ...back down to this many
  var ANCHOR = 60;      // chars used to find the shown text again
  var SLIDE_MS = 180;

  function createRenderer(container) {
    var STO = root.STO;
    var doc = container.ownerDocument;
    var box = doc.createElement('div'); box.id = 'box';
    var win = doc.createElement('div'); win.id = 'window';
    var text = doc.createElement('div'); text.id = 'text';
    win.appendChild(text); box.appendChild(win); container.appendChild(box);

    var settings = STO.normalizeSettings({});
    var visible = 1;      // whole lines the window shows
    var prevFull = '';    // the last full text we were given
    var start = 0;        // where the shown text starts in prevFull
    var shown = '';       // prevFull.slice(start): what #text holds

    function height() { return text.getBoundingClientRect().height; }
    function linePx() { return settings.fontSize * settings.lineHeight; }

    function currentOffset() {
      var t = root.getComputedStyle(text).transform;
      if (!t || t === 'none') return 0;
      try { return new root.DOMMatrix(t).m42; } catch (e) { return 0; }
    }

    // Index of the first character on visual line n (0 = top) of #text.
    function charAtLine(n) {
      var node = text.firstChild;
      if (!node || n <= 0) return 0;
      var range = doc.createRange();
      var textTop = text.getBoundingClientRect().top;
      var target = n * linePx() - linePx() / 2;
      function topOf(k) {
        // Some characters (a newline) have no box; use the next one that does.
        for (var j = k; j < node.length && j < k + 8; j++) {
          range.setStart(node, j); range.setEnd(node, j + 1);
          var r = range.getClientRects();
          if (r.length) return r[r.length - 1].top - textTop;
        }
        return Infinity;
      }
      var lo = 0, hi = node.length;
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (topOf(mid) >= target) hi = mid; else lo = mid + 1;
      }
      return lo;
    }

    function relayout() {
      var s = settings;
      var boxH = root.innerHeight || container.clientHeight;
      visible = STO.visibleLines(boxH, s);
      var winH = visible * linePx();
      // When even one line doesn't fit inside the padding, give up padding
      // (and centre the line if it is taller than the whole box).
      var bottom = winH > boxH - 2 * s.padding ? (boxH - winH) / 2 : s.padding;
      win.style.left = s.padding + 'px';
      win.style.right = s.padding + 'px';
      win.style.bottom = bottom + 'px';
      win.style.height = winH + 'px';
      // Clip the top edge exactly (older lines stay hidden) but let the
      // outline and shadow bleed past the sides and bottom.
      var shadow = s.shadowOn ? Math.max(Math.abs(s.shadowX), Math.abs(s.shadowY)) + s.shadowBlur : 0;
      var bleed = s.outlineWidth + shadow + 2;
      win.style.clipPath = 'inset(0px -' + (bleed + s.padding) + 'px -' + bleed + 'px -' + (bleed + s.padding) + 'px)';
    }

    function applyStyle(next) {
      settings = next;
      var css = STO.styleToCss(next);
      Object.keys(css.box).forEach(function (k) { box.style[k] = css.box[k]; });
      Object.keys(css.text).forEach(function (k) { text.style[k] = css.text[k]; });
      relayout();
    }

    // Where the shown text starts in the new full text, or -1 if we lost it.
    // New words and corrections arrive at the end; the caption buffer drops
    // old text from the front.
    function locate(full) {
      if (!shown || !full) return -1;
      var probe = Math.min(prevFull.length, start + ANCHOR);
      if (full.length >= probe && full.slice(0, probe) === prevFull.slice(0, probe)) return start;
      // Some text was dropped from the front: find how much, checking a long
      // stretch so a repeated phrase can't fool us, and preferring the drop
      // that matches the change in length.
      var head = full.slice(0, ANCHOR);
      if (!head) return -1;
      var expected = prevFull.length - full.length;
      var best = -1, bestDist = Infinity;
      for (var i = prevFull.indexOf(head); i >= 0; i = prevFull.indexOf(head, i + 1)) {
        var len = Math.min(prevFull.length - i, full.length) - 300;
        if (len > ANCHOR && prevFull.slice(i, i + len) !== full.slice(0, len)) continue;
        var dist = Math.abs(i - expected);
        if (dist < bestDist) { best = i; bestDist = dist; }
      }
      if (best < 0 || best > start) return -1;
      return start - best;
    }

    function slide(from) {
      if (from > 0.5) {
        text.style.transition = 'none';
        text.style.transform = 'translateY(' + from + 'px)';
        void text.offsetHeight;
        text.style.transition = 'transform ' + SLIDE_MS + 'ms ease-out';
        text.style.transform = 'translateY(0px)';
      } else {
        text.style.transition = 'none';
        text.style.transform = 'translateY(0px)';
      }
    }

    function setText(full) {
      full = String(full || '');
      var s = locate(full);
      var continued = s >= 0;
      if (!continued) s = 0;
      var next = full.slice(s);
      if (continued && next === shown) { prevFull = full; start = s; return; }
      var before = shown ? height() : 0;
      var offset = currentOffset();
      text.textContent = next;
      var after = height();
      // Keep only a few lines above the window, cutting at the start of a
      // visual line so the lines below don't re-wrap.
      var lines = Math.round(after / linePx());
      if (lines > visible + SPARE_MAX) {
        var cut = charAtLine(lines - visible - SPARE_KEEP);
        if (cut > 0 && cut < next.length) { next = next.slice(cut); s += cut; text.textContent = next; }
      }
      var grew = continued ? after - before : 0;
      prevFull = full; start = s; shown = next;
      // Never slide further than the window is tall.
      slide(Math.min(offset + Math.max(0, grew), (visible + 1) * linePx()));
    }

    function setActive(active) {
      box.style.opacity = active ? '1' : '0';
    }

    applyStyle(settings);
    return { applyStyle: applyStyle, setText: setText, setActive: setActive, relayout: relayout };
  }

  return { createRenderer: createRenderer };
});
