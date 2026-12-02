// Roll-up caption renderer: a box (background, corners, padding) holding a
// window exactly N lines tall, with the text anchored to its bottom. New
// lines push the text up with a short slide, like a broadcast roll-up.
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.STO = root.STO || {}; Object.assign(root.STO, api); }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var MAX_CHARS = 1500;   // never show more than this
  var TRIM_TO = 1100;     // when over, cut back to about this many
  var ANCHOR = 60;        // chars used to find the shown start in new text
  var SLIDE_MS = 180;

  function createRenderer(container) {
    var STO = root.STO;
    var doc = container.ownerDocument;
    var box = doc.createElement('div'); box.id = 'box';
    var win = doc.createElement('div'); win.id = 'window';
    var text = doc.createElement('div'); text.id = 'text';
    win.appendChild(text); box.appendChild(win); container.appendChild(box);

    var settings = STO.normalizeSettings({});
    var shown = '';

    function height() { return text.getBoundingClientRect().height; }

    function currentOffset() {
      var t = root.getComputedStyle(text).transform;
      if (!t || t === 'none') return 0;
      try { return new root.DOMMatrix(t).m42; } catch (e) { return 0; }
    }

    // Index of the first character of the visual line holding char i.
    function lineStartAt(i) {
      var node = text.firstChild;
      if (!node) return i;
      var range = doc.createRange();
      function top(k) { range.setStart(node, k); range.setEnd(node, k + 1); var r = range.getClientRects(); return r.length ? r[r.length - 1].top : null; }
      var t0 = top(i);
      var k = i;
      while (k > 0 && k > i - 400) {
        var t = top(k - 1);
        if (t !== null && t0 !== null && t < t0 - 1) break;
        k--;
      }
      return k;
    }

    function relayout() {
      var s = settings;
      var lines = STO.visibleLines(root.innerHeight || container.clientHeight, s);
      win.style.left = s.padding + 'px';
      win.style.right = s.padding + 'px';
      win.style.bottom = s.padding + 'px';
      win.style.height = (lines * s.fontSize * s.lineHeight) + 'px';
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

    function setText(full) {
      full = String(full || '');
      // Keep the start of what is already shown, so line breaks stay put.
      var start = 0;
      if (shown) {
        var idx = full.indexOf(shown.slice(0, ANCHOR));
        if (idx >= 0) start = idx;
      }
      var next = full.slice(start);
      if (next === shown) return;
      var before = shown ? height() : 0;
      var offset = currentOffset();
      text.textContent = next;
      var after = height();
      if (next.length > MAX_CHARS) {
        // Cut at the start of a visual line so the lines below don't rewrap.
        var cut = lineStartAt(next.length - TRIM_TO);
        if (cut > 0) { next = next.slice(cut); text.textContent = next; }
      }
      var grew = next.indexOf(shown.slice(0, ANCHOR)) >= 0 || start > 0 ? after - before : 0;
      shown = next;
      var from = offset + Math.max(0, grew);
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

    function setActive(active) {
      box.style.opacity = active ? '1' : '0';
    }

    applyStyle(settings);
    return { applyStyle: applyStyle, setText: setText, setActive: setActive, relayout: relayout };
  }

  return { createRenderer: createRenderer };
});
