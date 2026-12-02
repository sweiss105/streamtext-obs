// Caption box settings: defaults, validation, and how they map to CSS.
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.STO = root.STO || {}; Object.assign(root.STO, api); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SETTINGS_KEY = 'wctcCaptions';

  var DEFAULTS = Object.freeze({
    source: 'streamtext', event: 'WCTC', server: '', practiceClosed: false,
    fontFamily: 'Helvetica Neue', bold: true, fontSize: 48, color: '#ffffff',
    outlineWidth: 4, outlineColor: '#000000',
    shadowOn: true, shadowColor: '#000000', shadowBlur: 6, shadowX: 2, shadowY: 2,
    bgOn: false, bgColor: '#000000', bgOpacity: 0.6, bgRadius: 12,
    padding: 16, lineHeight: 1.25, align: 'left',
    rev: 0
  });

  var RANGES = {
    fontSize: [12, 200], outlineWidth: [0, 20], shadowBlur: [0, 50], shadowX: [-50, 50], shadowY: [-50, 50],
    bgOpacity: [0, 1], bgRadius: [0, 200], padding: [0, 200], lineHeight: [0.8, 3], rev: [0, Infinity]
  };
  var COLORS = ['color', 'outlineColor', 'shadowColor', 'bgColor'];
  var BOOLS = ['practiceClosed', 'bold', 'shadowOn', 'bgOn'];
  var NON_STYLE = ['source', 'event', 'server', 'practiceClosed', 'rev'];
  var STYLE_KEYS = Object.keys(DEFAULTS).filter(function (k) { return NON_STYLE.indexOf(k) < 0; });

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function normalizeSettings(raw) {
    var out = Object.assign({}, DEFAULTS);
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(RANGES).forEach(function (k) {
      if (isNum(raw[k])) out[k] = Math.min(RANGES[k][1], Math.max(RANGES[k][0], raw[k]));
    });
    COLORS.forEach(function (k) {
      if (typeof raw[k] === 'string' && /^#[0-9a-f]{6}$/i.test(raw[k])) out[k] = raw[k].toLowerCase();
    });
    BOOLS.forEach(function (k) { if (typeof raw[k] === 'boolean') out[k] = raw[k]; });
    if (raw.align === 'left' || raw.align === 'center' || raw.align === 'right') out.align = raw.align;
    if (raw.source === 'streamtext' || raw.source === 'demo') out.source = raw.source;
    if (typeof raw.event === 'string' && raw.event.trim()) out.event = raw.event.trim().slice(0, 100);
    if (typeof raw.server === 'string') {
      var server = raw.server.trim().replace(/\/+$/, '');
      out.server = /^https?:\/\/[^\s]+$/i.test(server) ? server : '';
    }
    if (typeof raw.fontFamily === 'string' && raw.fontFamily.trim()) out.fontFamily = raw.fontFamily.trim().slice(0, 100);
    return out;
  }

  function copyStyle(from, to) {
    var out = Object.assign({}, to);
    STYLE_KEYS.forEach(function (k) { out[k] = from[k]; });
    return out;
  }

  function rgba(hex, alpha) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ', ' + alpha + ')';
  }

  function styleToCss(s) {
    var name = String(s.fontFamily).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return {
      box: {
        background: s.bgOn ? rgba(s.bgColor, s.bgOpacity) : 'transparent',
        borderRadius: s.bgRadius + 'px',
        padding: s.padding + 'px'
      },
      text: {
        fontFamily: '"' + name + '", -apple-system, "Helvetica Neue", Arial, sans-serif',
        fontWeight: s.bold ? '700' : '400',
        fontSize: s.fontSize + 'px',
        lineHeight: String(s.lineHeight),
        color: s.color,
        textAlign: s.align,
        // The stroke is centred on the glyph edge and paint-order hides the
        // inner half, so double it to get the visible width asked for.
        webkitTextStroke: s.outlineWidth > 0 ? (2 * s.outlineWidth) + 'px ' + s.outlineColor : '0px transparent',
        textShadow: s.shadowOn ? s.shadowX + 'px ' + s.shadowY + 'px ' + s.shadowBlur + 'px ' + s.shadowColor : 'none'
      }
    };
  }

  function visibleLines(boxHeight, s) {
    var linePx = s.fontSize * s.lineHeight;
    return Math.max(1, Math.floor((boxHeight - 2 * s.padding) / linePx));
  }

  function cleanText(text) {
    return String(text || '').replace(/[ \t]+/g, ' ').replace(/(^|\n) /g, '$1');
  }

  return {
    SETTINGS_KEY: SETTINGS_KEY,
    DEFAULTS: DEFAULTS,
    STYLE_KEYS: STYLE_KEYS,
    normalizeSettings: normalizeSettings,
    copyStyle: copyStyle,
    styleToCss: styleToCss,
    visibleLines: visibleLines,
    cleanText: cleanText
  };
});
