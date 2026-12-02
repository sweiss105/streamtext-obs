// Helpers shared by the test-kit box and dock (throwaway test kit).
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

  // Works out which OBS input this box is, from its URL query or from the
  // CSS custom properties the dock writes into the source's Custom CSS.
  function resolveIdentity(opts) {
    var params = new URLSearchParams(opts.search || '');
    if (params.get('box')) {
      return { box: params.get('box'), pw: params.get('pw') || '', port: toPort(params.get('port')), via: 'query' };
    }
    var css = opts.cssVars || {};
    var box = cssValue(css.box);
    if (box) {
      return { box: box, pw: cssValue(css.pw), port: toPort(cssValue(css.port)), via: 'css' };
    }
    return { box: null, pw: '', port: DEFAULT_PORT, via: null };
  }

  function stripIdentityCss(css) {
    return String(css || '').split('\n').filter(function (line) {
      return line.indexOf(MARKER) !== 0;
    }).join('\n');
  }

  function withIdentityCss(css, id) {
    var e = encodeURIComponent;
    return stripIdentityCss(css) + '\n' + MARKER + ':root{--sto-box:"' + e(id.box) + '";--sto-pw:"' + e(id.pw || '') +
      '";--sto-port:"' + e(String(id.port || DEFAULT_PORT)) + '";}';
  }

  function buildBoxUrls(path, id) {
    var plainPath = String(path).split('?')[0];
    var params = new URLSearchParams();
    params.set('box', id.box);
    params.set('pw', id.pw || '');
    params.set('port', String(id.port || DEFAULT_PORT));
    var q = params.toString();
    var encodedPath = encodeURI(plainPath).replace(/#/g, '%23');
    return {
      plainPath: plainPath,
      localFileWithQuery: plainPath + '?' + q,
      fileUrlWithQuery: 'file://' + encodedPath + '?' + q
    };
  }

  // Converts a stretched scene item into a real source size at scale 1,
  // keeping any flip. Returns null when there is nothing to fix.
  function fitFromTransform(t) {
    var sx = Math.abs(t.scaleX), sy = Math.abs(t.scaleY);
    if (Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001) return null;
    return {
      width: Math.round(t.sourceWidth * sx),
      height: Math.round(t.sourceHeight * sy),
      scaleX: t.scaleX < 0 ? -1 : 1,
      scaleY: t.scaleY < 0 ? -1 : 1
    };
  }

  var CHECKS = [
    { id: 1, name: 'Box can read the StreamText feed (cross-origin)' },
    { id: 2, name: 'Demo captions show in the box' },
    { id: 3, name: 'Dock loads in OBS and connects to the WebSocket server' },
    { id: 4, name: 'Box learns which source it is (identity)' },
    { id: 5, name: 'Live setting change reaches the box without reloading' },
    { id: 6, name: 'Clicking on the canvas reaches the dock (selection)' },
    { id: 7, name: 'Changing width/height resizes the box without reloading' },
    { id: 8, name: 'Dock keeps running while closed' },
    { id: 9, name: 'Dragging the handles re-wraps instead of stretching (auto-fit)' }
  ];

  function buildReport(results) {
    var checks = (results && results.checks) || {};
    var env = (results && results.env) || {};
    var lines = ['Caption test kit report', ''];
    CHECKS.forEach(function (c) {
      var r = checks[c.id];
      var status = r && r.status ? r.status : 'NOT RUN';
      lines.push('[' + status + '] ' + c.id + '. ' + c.name + (r && r.detail ? ': ' + r.detail : ''));
    });
    lines.push('');
    lines.push('OBS ' + (env.obsVersion || '?') + ', obs-websocket ' + (env.obsWebSocketVersion || '?'));
    lines.push('Dock loaded from: ' + (env.dockProtocol || '?'));
    lines.push('Box origins seen: ' + ((env.boxOrigins && env.boxOrigins.length) ? env.boxOrigins.join(', ') : 'none'));
    if (env.notes && env.notes.length) {
      lines.push('');
      lines.push('Notes:');
      env.notes.forEach(function (n) { lines.push('- ' + n); });
    }
    return lines.join('\n');
  }

  return {
    fitFromTransform: fitFromTransform,
    CHECKS: CHECKS,
    buildReport: buildReport,
    DEFAULT_PORT: DEFAULT_PORT,
    resolveIdentity: resolveIdentity,
    withIdentityCss: withIdentityCss,
    stripIdentityCss: stripIdentityCss,
    buildBoxUrls: buildBoxUrls
  };
});
