// Caption text buffer: applies StreamText entries (basic/caseview with
// backspaces, asr interim/final) and keeps a bounded tail of text.
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.STO = root.STO || {}; Object.assign(root.STO, api); }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  // Same algorithm as StreamText's player.
  function applyDeletes(value) {
    var chars = value.split(''), deletes = 0;
    for (var i = chars.length - 1; i >= 0; i--) {
      if (chars[i] === '\b') { chars.splice(i, 1); deletes++; }
      else if (deletes > 0) { chars.splice(i, 1); deletes--; }
    }
    return { remaining: deletes, result: chars.join('') };
  }

  function decode(d) {
    try { return decodeURIComponent(d || ''); } catch (e) { return d || ''; }
  }

  function normalizeNewlines(s) {
    return s.replace(/\r\n?/g, '\n');
  }

  function CaptionBuffer(opts) {
    opts = opts || {};
    this.maxChars = opts.maxChars || 2000;
    this.warn = opts.warn || function (m) { if (root && root.console) root.console.warn(m); };
    this.locked = '';
    this.interim = '';
    this.warned = {};
  }

  CaptionBuffer.prototype.push = function (entries) {
    var before = this.text();
    for (var i = 0; i < (entries || []).length; i++) {
      var e = entries[i] || {};
      var format = e.format;
      if (format === 'basic' || format === 'caseview') {
        var r = applyDeletes(normalizeNewlines(decode(e.d)));
        if (r.remaining > 0) this.locked = this.locked.slice(0, Math.max(0, this.locked.length - r.remaining));
        this.locked += r.result;
      } else if (format === 'asr') {
        this.interim = normalizeNewlines(decode(e.d));
        if (e.final === 'true') {
          this.locked += this.interim;
          this.interim = '';
        }
      } else if (!this.warned[format]) {
        this.warned[format] = true;
        this.warn('Unsupported caption format skipped: ' + format);
      }
    }
    var total = this.locked.length + this.interim.length;
    if (total > this.maxChars) {
      var cut = total - this.maxChars;
      if (cut <= this.locked.length) this.locked = this.locked.slice(cut);
      else { this.interim = this.interim.slice(cut - this.locked.length); this.locked = ''; }
    }
    return this.text() !== before;
  };

  CaptionBuffer.prototype.text = function () {
    return this.locked + this.interim;
  };

  return { applyDeletes: applyDeletes, CaptionBuffer: CaptionBuffer };
});
