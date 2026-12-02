// Helpers shared by the caption box and the caption dock: how a box learns
// which OBS source it is, how a stretched box is turned into a real size,
// and how a caption box source is recognised.
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.STO = root.STO || {}; Object.assign(root.STO, api); }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var DEFAULT_PORT = 4455;
  var MARKER = '/*sto*/';

  function cssValue(raw) {
    if (raw == null) return '';
    var s = String(raw).trim();
    if (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) s = s.slice(1, -1);
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }

  function toPort(v) {
    var n = parseInt(v, 10);
    return n > 0 && n < 65536 ? n : DEFAULT_PORT;
  }

  // Identity comes from the query string (browser testing) or from the CSS
  // custom properties the dock writes into the source's Custom CSS (in OBS).
  function resolveIdentity(opts) {
    var params = new URLSearchParams(opts.search || '');
    if (params.get('box')) {
      return { box: params.get('box'), pw: params.get('pw') || '', port: toPort(params.get('port')), via: 'query' };
    }
    var css = opts.cssVars || {};
    var box = cssValue(css.box);
    if (box) return { box: box, pw: cssValue(css.pw), port: toPort(cssValue(css.port)), via: 'css' };
    return { box: null, pw: '', port: DEFAULT_PORT, via: null };
  }

  function stripIdentityCss(css) {
    return String(css || '').split('\n').filter(function (line) { return line.indexOf(MARKER) !== 0; }).join('\n');
  }

  function withIdentityCss(css, id) {
    var e = encodeURIComponent;
    return stripIdentityCss(css) + '\n' + MARKER + ':root{--sto-box:"' + e(id.box) + '";--sto-pw:"' + e(id.pw || '') +
      '";--sto-port:"' + e(String(id.port || DEFAULT_PORT)) + '";}';
  }

  // Turns a stretched (scaled) or bounding-boxed scene item into a real
  // source size at scale 1, keeping any flip. Null when nothing to fix.
  function fitFromTransform(t) {
    var signX = t.scaleX < 0 ? -1 : 1, signY = t.scaleY < 0 ? -1 : 1;
    if (t.boundsType && t.boundsType !== 'OBS_BOUNDS_NONE') {
      return { width: Math.round(t.boundsWidth), height: Math.round(t.boundsHeight), scaleX: signX, scaleY: signY, boundsType: 'OBS_BOUNDS_NONE' };
    }
    var sx = Math.abs(t.scaleX), sy = Math.abs(t.scaleY);
    if (Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001) return null;
    return {
      width: Math.round(t.sourceWidth * sx),
      height: Math.round(t.sourceHeight * sy),
      scaleX: signX, scaleY: signY, boundsType: 'OBS_BOUNDS_NONE'
    };
  }

  function boxPathFromSettings(s) {
    s = s || {};
    var useUrl = s.is_local_file === false || (!s.local_file && s.url);
    if (!useUrl && s.local_file) return String(s.local_file).split('?')[0];
    if (s.url && /^file:\/\//i.test(s.url)) {
      try { return decodeURIComponent(String(s.url).replace(/^file:\/\//i, '').split(/[?#]/)[0]); } catch (e) { return null; }
    }
    return null;
  }

  function isCaptionBoxSettings(s) {
    var p = boxPathFromSettings(s);
    return !!p && /\/captions\.html$/.test(p);
  }

  return {
    DEFAULT_PORT: DEFAULT_PORT,
    resolveIdentity: resolveIdentity,
    withIdentityCss: withIdentityCss,
    stripIdentityCss: stripIdentityCss,
    fitFromTransform: fitFromTransform,
    boxPathFromSettings: boxPathFromSettings,
    isCaptionBoxSettings: isCaptionBoxSettings
  };
});
