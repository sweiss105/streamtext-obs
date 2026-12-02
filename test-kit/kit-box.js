// Test-kit caption box: reports what it can see from inside OBS to the
// test-kit dock, and rolls demo captions. Throwaway.
(function () {
  'use strict';
  var STO = window.STO;
  var STREAMTEXT_CHECK_URL = 'https://www.streamtext.net/text-data.ashx?event=WCTC&last=-1';
  var STATUS_EVERY_MS = 2000;

  var state = {
    type: 'kit-status',
    box: null,
    via: null,
    loadId: Math.random().toString(36).slice(2, 10),
    loadedAt: new Date().toISOString(),
    href: location.href,
    origin: location.origin,
    width: window.innerWidth,
    height: window.innerHeight,
    resizeCount: 0,
    settingsEvents: 0,
    kitColor: null,
    streamtext: { state: 'pending', status: null, body: '' },
    dockHeartbeatAgeMs: null,
    demoChars: 0
  };
  var obsState = { text: 'Waiting for identity', cls: 'wait' };
  var lastHeartbeatAt = null;
  var obs = null;

  // ---- Diagnostics panel ----
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function row(cls, label, value) {
    var mark = cls === 'ok' ? '✓' : cls === 'bad' ? '✗' : '…';
    return '<div class="row"><span class="mark ' + cls + '">' + mark + '</span>' + esc(label) + ': ' + esc(value) + '</div>';
  }
  function render() {
    var st = state.streamtext;
    var hb = state.dockHeartbeatAgeMs;
    var html = [
      state.via
        ? row('ok', 'Identity', 'found via ' + state.via + ' (' + state.box + ')')
        : row('wait', 'Identity', 'none yet: run the identity tests from the kit dock'),
      row('ok', 'Page', state.origin + ' · load ' + state.loadId + ' at ' + state.loadedAt.slice(11, 19)),
      row('ok', 'Size', state.width + ' × ' + state.height + ' · resized ' + state.resizeCount + '×'),
      st.state === 'ok'
        ? row('ok', 'StreamText', 'readable (HTTP ' + st.status + ' "' + st.body.slice(0, 30) + '")')
        : st.state === 'blocked' ? row('bad', 'StreamText', 'blocked (' + st.body + ')') : row('wait', 'StreamText', 'checking…'),
      row(obsState.cls, 'OBS connection', obsState.text),
      row(state.settingsEvents ? 'ok' : 'wait', 'Settings events', state.settingsEvents + (state.kitColor ? ' · colour ' + state.kitColor : '')),
      hb == null ? row('wait', 'Dock heartbeat', 'not seen')
        : row(hb < 3000 ? 'ok' : 'bad', 'Dock heartbeat', 'last seen ' + Math.round(hb / 1000) + ' s ago'),
      row(state.demoChars ? 'ok' : 'wait', 'Demo captions', state.demoChars + ' characters received')
    ];
    document.getElementById('rows').innerHTML = html.join('');
  }

  // ---- Demo captions ----
  var buffer = new STO.CaptionBuffer({ maxChars: 2000 });
  var captionEl = document.getElementById('captionText');
  var demo = STO.createDemoFeed({
    wordsPerSecond: 3,
    onEntries: function (entries) {
      entries.forEach(function (e) { try { state.demoChars += decodeURIComponent(e.d).length; } catch (x) { /* ignore */ } });
      buffer.push(entries);
      captionEl.textContent = buffer.text().replace(/ {2,}/g, ' ').slice(-400);
    },
    onStatus: function () {}
  });
  demo.start();

  function applyColor() {
    captionEl.style.color = state.kitColor || '#fff';
  }

  // ---- Size ----
  window.addEventListener('resize', function () {
    state.resizeCount++;
    state.width = window.innerWidth;
    state.height = window.innerHeight;
    changed();
  });

  // ---- StreamText cross-origin check ----
  function checkStreamText() {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, 8000);
    fetch(STREAMTEXT_CHECK_URL, { cache: 'no-store', signal: controller ? controller.signal : undefined })
      .then(function (res) {
        return res.text().then(function (body) {
          state.streamtext = { state: 'ok', status: res.status, body: body.slice(0, 60) };
        });
      })
      .catch(function (err) {
        state.streamtext = { state: 'blocked', status: null, body: err && err.name === 'AbortError' ? 'timed out' : String(err && err.message || err) };
      })
      .then(function () { clearTimeout(timer); changed(); });
  }

  // ---- Identity ----
  function readCssVars() {
    var cs = getComputedStyle(document.documentElement);
    return {
      box: cs.getPropertyValue('--sto-box'),
      pw: cs.getPropertyValue('--sto-pw'),
      port: cs.getPropertyValue('--sto-port')
    };
  }
  function findIdentity(attemptsLeft) {
    var id = STO.resolveIdentity({ search: location.search, cssVars: readCssVars() });
    if (id.via) {
      state.box = id.box;
      state.via = id.via;
      changed();
      connect(id);
    } else if (attemptsLeft > 0) {
      setTimeout(function () { findIdentity(attemptsLeft - 1); }, 250);
    } else {
      obsState = { text: 'not connected (no identity)', cls: 'wait' };
      changed();
    }
  }

  // ---- OBS connection ----
  function connect(id) {
    obsState = { text: 'connecting to port ' + id.port + '…', cls: 'wait' };
    render();
    obs = new STO.ObsWs({
      url: 'ws://127.0.0.1:' + id.port,
      password: id.pw,
      eventSubscriptions: STO.EventSub.General | STO.EventSub.Inputs
    });
    obs.on('InputSettingsChanged', function (d) {
      if (d.inputUuid !== state.box) return;
      state.settingsEvents++;
      state.kitColor = (d.inputSettings && d.inputSettings.kitColor) || state.kitColor;
      applyColor();
      changed();
    });
    obs.on('CustomEvent', function (d) {
      if (d && d.type === 'kit-dock-heartbeat') lastHeartbeatAt = Date.now();
    });
    obs.on('close', function () {
      obsState = { text: 'disconnected, retrying…', cls: 'bad' };
      render();
      setTimeout(function () { connect(id); }, 5000);
    });
    obs.connect().then(function (info) {
      obsState = { text: 'connected (obs-websocket ' + info.obsWebSocketVersion + ')', cls: 'ok' };
      changed();
      return obs.call('GetInputSettings', { inputUuid: state.box }).then(function (r) {
        if (r.inputSettings && r.inputSettings.kitColor) { state.kitColor = r.inputSettings.kitColor; applyColor(); }
        changed();
      }, function (err) {
        obsState = { text: 'connected, but this box was not found in OBS (' + err.message + ')', cls: 'bad' };
        render();
      });
    }, function (err) {
      obsState = { text: (err.code === 4009 ? 'wrong password' : err.message) + ', retrying…', cls: 'bad' };
      render();
      setTimeout(function () { connect(id); }, 5000);
    });
  }

  // ---- Status reporting ----
  var pendingSend = null;
  function sendStatus() {
    pendingSend = null;
    state.dockHeartbeatAgeMs = lastHeartbeatAt == null ? null : Date.now() - lastHeartbeatAt;
    render();
    if (obs && obs.identified) {
      obs.call('BroadcastCustomEvent', { eventData: Object.assign({}, state) }).catch(function () {});
    }
  }
  function changed() {
    if (!pendingSend) pendingSend = setTimeout(sendStatus, 50);
  }
  setInterval(sendStatus, STATUS_EVERY_MS);

  render();
  checkStreamText();
  findIdentity(12);
})();
