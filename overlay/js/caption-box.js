// The caption box page: works out which OBS source it is, loads its style
// from that source's settings over obs-websocket, runs the caption feed and
// draws roll-up captions. Captions keep running if OBS's WebSocket server or
// the dock goes away; only style updates pause until it comes back.
(function (root) {
  'use strict';
  var STO = root.STO;
  var KEY = STO.SETTINGS_KEY;
  var params = new URLSearchParams(root.location.search);
  var debug = params.get('debug') === '1';
  // How long a StreamText or network problem may last before the box hides
  // (the parameter is for tests).
  var errorGraceMs = parseInt(params.get('errorGraceMs'), 10) || 10000;
  var BUFFER_CHARS = 10000;
  var loadId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);

  var renderer = STO.createRenderer(root.document.body);
  var buffer = new STO.CaptionBuffer({ maxChars: BUFFER_CHARS });
  var settings = null;
  var feed = null;
  var feedKey = '';
  var feedState = 'waiting';
  var troubleSince = null;
  var troubleTimer = null;
  var identity = { box: null, via: null };
  var ws = null;
  var conn = 'off';
  var retryTimer = null;
  var badge = null;

  // ---- settings -------------------------------------------------------

  function cacheKey() { return KEY + ':' + identity.box; }

  function readCache() {
    try { var raw = root.localStorage.getItem(cacheKey()); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }

  function writeCache(s) {
    try { root.localStorage.setItem(cacheKey(), JSON.stringify(s)); } catch (e) { /* storage may be off */ }
  }

  // Apply incoming settings when they are newer, or the same revision with
  // different content (a fresh box at rev 0, or a re-save). What OBS holds
  // when we (re)connect always wins, whatever its revision: a cached style
  // or an older scene collection must not override it.
  function offer(raw, fromObs) {
    if (!raw || typeof raw !== 'object') return;
    var next = STO.normalizeSettings(raw);
    if (settings && fromObs) {
      if (JSON.stringify(next) === JSON.stringify(settings)) return;
    } else if (settings) {
      if (next.rev < settings.rev) return;
      if (next.rev === settings.rev && JSON.stringify(next) === JSON.stringify(settings)) return;
    }
    applySettings(next);
  }

  function applySettings(next) {
    settings = next;
    renderer.applyStyle(next);
    if (identity.box) writeCache(next);
    var key = JSON.stringify([next.source, next.event, next.server]);
    if (key !== feedKey) { feedKey = key; restartFeed(); }
    else if (feed && feed.setClosed) feed.setClosed(next.practiceClosed);
    render();
    sendStatus();
  }

  function startWithFallback() {
    if (settings) return;
    var cached = identity.box ? readCache() : null;
    if (cached) { offer(cached); return; }
    offer({ source: params.get('source') || undefined, event: params.get('event') || undefined, server: params.get('server') || undefined });
  }

  // ---- feed -----------------------------------------------------------

  function restartFeed() {
    if (feed) feed.stop();
    buffer = new STO.CaptionBuffer({ maxChars: BUFFER_CHARS });
    feedState = 'waiting';
    setTrouble(false);
    var handlers = {
      onEntries: function (entries) { if (buffer.push(entries)) render(); },
      onStatus: function (s) { feedState = s; setTrouble(s === 'error' || s === 'unavailable'); render(); sendStatus(); }
    };
    if (settings.source === 'demo') {
      feed = STO.createDemoFeed(handlers);
      feed.setClosed(settings.practiceClosed);
    } else {
      feed = STO.createFeed({ server: settings.server || STO.DEFAULT_SERVER, event: settings.event,
        onEntries: handlers.onEntries, onStatus: handlers.onStatus });
    }
    feed.start();
  }

  // A blip (a timeout, one 503) keeps the last captions on screen; only a
  // problem that lasts errorGraceMs hides them.
  function setTrouble(on) {
    if (!on) {
      troubleSince = null;
      if (troubleTimer) { root.clearTimeout(troubleTimer); troubleTimer = null; }
      return;
    }
    if (troubleSince !== null) return;
    troubleSince = Date.now();
    troubleTimer = root.setTimeout(function () { troubleTimer = null; render(); }, errorGraceMs + 20);
  }

  function showing() {
    if (feedState === 'live') return true;
    return troubleSince !== null && Date.now() - troubleSince < errorGraceMs;
  }

  function render() {
    var text = STO.cleanText(buffer.text());
    renderer.setText(text);
    renderer.setActive(showing() && text.trim() !== '');
    updateBadge();
  }

  // ---- OBS connection -------------------------------------------------

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = root.setTimeout(function () { retryTimer = null; connect(); }, 5000);
  }

  function connect() {
    if (!identity.box) return;
    if (retryTimer) { root.clearTimeout(retryTimer); retryTimer = null; }
    if (ws) { var old = ws; ws = null; try { old.close(); } catch (e) { /* ignore */ } }
    var id = identity;
    var client = new STO.ObsWs({
      url: 'ws://127.0.0.1:' + id.port,
      password: id.pw,
      eventSubscriptions: STO.EventSub.General | STO.EventSub.Inputs
    });
    ws = client;
    conn = 'connecting';
    updateBadge();
    client.on('InputSettingsChanged', function (d) {
      if (d && d.inputUuid === identity.box && d.inputSettings) offer(d.inputSettings[KEY]);
    });
    client.on('CustomEvent', function (d) {
      if (d && d.type === 'caption-style' && d.box === identity.box) offer(d.settings);
    });
    client.on('close', function () {
      if (ws !== client) return;
      conn = 'retrying';
      updateBadge();
      scheduleRetry();
    });
    client.connect().then(function () {
      if (ws !== client) return;
      conn = 'connected';
      updateBadge();
      return client.call('GetInputSettings', { inputUuid: id.box }).then(function (r) {
        var saved = r && r.inputSettings && r.inputSettings[KEY];
        offer(saved && typeof saved === 'object' ? saved : {}, true);
      }, function () {
        conn = 'connected (source not found)';
        startWithFallback();
      }).then(sendStatus);
    }, function (err) {
      if (ws !== client) return;
      conn = err && err.code === 4009 ? 'wrong password' : 'retrying';
      updateBadge();
      startWithFallback();
      scheduleRetry();
    });
  }

  function sendStatus() {
    if (!ws || !ws.identified || !identity.box || !settings) return;
    ws.call('BroadcastCustomEvent', { eventData: {
      type: 'caption-status', box: identity.box, loadId: loadId, state: feedState,
      source: settings.source, event: settings.event,
      width: root.innerWidth, height: root.innerHeight
    } }).catch(function () { /* the next status will try again */ });
  }

  // ---- identity -------------------------------------------------------

  function readIdentity() {
    var cs = root.getComputedStyle(root.document.documentElement);
    return STO.resolveIdentity({
      search: root.location.search,
      cssVars: { box: cs.getPropertyValue('--sto-box'), pw: cs.getPropertyValue('--sto-pw'), port: cs.getPropertyValue('--sto-port') }
    });
  }

  function checkIdentity() {
    var id = readIdentity();
    if (!id.box) return;
    if (id.box === identity.box && id.pw === identity.pw && id.port === identity.port) return;
    var changedBox = id.box !== identity.box;
    identity = id;
    if (changedBox && !settings) {
      var cached = readCache();
      if (cached) offer(cached);
    }
    connect();
  }

  // ---- debug badge ----------------------------------------------------

  function updateBadge() {
    if (!debug) return;
    if (!badge) {
      badge = root.document.createElement('div');
      badge.id = 'debug';
      root.document.body.appendChild(badge);
    }
    badge.textContent = 'box: ' + (identity.box ? identity.box + ' (' + identity.via + ')' : 'none') +
      ' · feed: ' + feedState + (settings ? ' (' + settings.source + ' ' + settings.event + ')' : '') +
      ' · obs: ' + conn;
  }

  // ---- start ----------------------------------------------------------

  checkIdentity();
  // Custom CSS can arrive after load: look often at first, then now and then.
  var polls = 0;
  var fastPoll = root.setInterval(function () {
    checkIdentity();
    if (++polls >= 12) { root.clearInterval(fastPoll); root.setInterval(checkIdentity, 2000); }
  }, 250);
  // Don't wait forever for OBS: start the captions with what we have.
  root.setTimeout(startWithFallback, 1500);
  root.setInterval(sendStatus, 3000);
  root.addEventListener('resize', function () { renderer.relayout(); sendStatus(); });
  updateBadge();
})(typeof self !== 'undefined' ? self : this);
