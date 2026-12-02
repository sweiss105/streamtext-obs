// The caption dock (an OBS Custom Browser Dock): connects to obs-websocket,
// finds caption boxes, tells each box who it is (a CSS marker), adds new
// boxes, and shows whether each box is receiving captions.
(function (root) {
  'use strict';
  var STO = root.STO;
  var KEY = STO.SETTINGS_KEY;
  var STORE = 'wctcDock';
  var $ = function (id) { return root.document.getElementById(id); };
  var params = new URLSearchParams(root.location.search);
  var staleMs = parseInt(params.get('statusStaleMs'), 10) || 10000;

  var obs = null;
  var conn = { port: STO.DEFAULT_PORT, pw: '' };   // what we are connected with
  var everConnected = false;
  var retryTimer = null;
  var refreshTimer = null;
  var refreshChain = Promise.resolve();
  var defaultCss = '';
  var boxes = [];          // { inputUuid, inputName, settings, scenes: [] }
  var selected = null;     // inputUuid
  var pendingSelect = null;
  var statuses = {};       // uuid -> { state, at, ... }
  var selectListeners = [];
  var boxPath = root.location.protocol === 'file:'
    ? decodeURIComponent(root.location.pathname).replace(/dock\.html$/, 'captions.html') : null;

  // ---- small helpers ----------------------------------------------------

  function load() {
    try { return JSON.parse(root.localStorage.getItem(STORE) || 'null') || {}; } catch (e) { return {}; }
  }
  function save(v) {
    try { root.localStorage.setItem(STORE, JSON.stringify(Object.assign(load(), v))); } catch (e) { /* storage off */ }
  }
  function setMsg(id, text, cls) { var el = $(id); el.textContent = text || ''; el.className = 'msg' + (cls ? ' ' + cls : ''); }
  function connected() { return !!(obs && obs.identified); }
  function boxByUuid(uuid) { for (var i = 0; i < boxes.length; i++) if (boxes[i].inputUuid === uuid) return boxes[i]; return null; }
  function setButtons() {
    $('btn-refresh').disabled = !connected();
    $('btn-add').disabled = !connected() || !boxPath;
  }

  // ---- connection ---------------------------------------------------------

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = root.setTimeout(function () { retryTimer = null; connect(false); }, 5000);
  }

  function connect(manual) {
    if (retryTimer) { root.clearTimeout(retryTimer); retryTimer = null; }
    var saved = load();
    var port = parseInt($('port').value, 10);
    if (!(port > 0 && port < 65536)) port = STO.DEFAULT_PORT;
    var typed = $('password').value;
    var pw = typed || saved.pw || '';
    if (obs) { var old = obs; obs = null; try { old.close(); } catch (e) { /* ignore */ } }
    var client = new STO.ObsWs({ url: 'ws://127.0.0.1:' + port, password: pw, eventSubscriptions: STO.EventSub.All });
    obs = client;
    if (manual || !everConnected) setMsg('conn-msg', 'Connecting…', 'wait');
    setButtons();

    client.on('close', function () {
      if (obs !== client) return;
      setMsg('conn-msg', 'Reconnecting… (lost the connection to OBS)', 'wait');
      setButtons();
      scheduleRetry();
    });
    client.on('CustomEvent', function (d) {
      if (d && d.type === 'caption-status' && d.box) {
        statuses[d.box] = Object.assign({}, d, { at: Date.now() });
        renderState();
      }
    });
    ['InputCreated', 'InputRemoved', 'InputNameChanged', 'SceneItemCreated', 'SceneItemRemoved'].forEach(function (ev) {
      client.on(ev, scheduleRefresh);
    });
    hooks.forEach(function (h) { if (h.onClient) h.onClient(client); });

    client.connect().then(function () {
      return client.call('GetVersion');
    }).then(function (v) {
      if (obs !== client) return;
      everConnected = true;
      conn = { port: port, pw: pw };
      save({ port: port, pw: pw });
      $('password').value = '';
      $('password').placeholder = pw ? 'Saved (type to change)' : 'None';
      $('conn').open = false;
      setMsg('conn-msg', 'Connected to OBS ' + v.obsVersion + '.', 'ok');
      setButtons();
      return client.call('GetInputDefaultSettings', { inputKind: 'browser_source' }).then(function (r) {
        defaultCss = (r.defaultInputSettings && r.defaultInputSettings.css) || '';
      }, function () { /* keep empty */ }).then(refresh);
    }).catch(function (err) {
      if (obs !== client) return;
      setButtons();
      if (err && err.code === 4009) {
        $('conn').open = true;
        setMsg('conn-msg', 'Wrong password. In OBS: Tools → WebSocket Server Settings → Show Connect Info.', 'bad');
        return;
      }
      if (everConnected) setMsg('conn-msg', 'Reconnecting… (lost the connection to OBS)', 'wait');
      else setMsg('conn-msg', "Can't reach OBS. Turn on Tools → WebSocket Server Settings → Enable WebSocket server. Trying again…", 'bad');
      scheduleRetry();
    });
  }

  // ---- finding and adopting boxes ----------------------------------------

  function scheduleRefresh() {
    if (refreshTimer) root.clearTimeout(refreshTimer);
    refreshTimer = root.setTimeout(function () { refreshTimer = null; refresh(); }, 300);
  }

  function refresh() {
    refreshChain = refreshChain.then(doRefresh, doRefresh);
    return refreshChain;
  }

  function sceneUsage(client) {
    var usage = {};
    function add(uuid, label) {
      if (!uuid) return;
      var list = usage[uuid] || (usage[uuid] = []);
      if (list.indexOf(label) < 0) list.push(label);
    }
    return client.call('GetSceneList').then(function (r) {
      var scenes = (r.scenes || []).slice().sort(function (a, b) { return b.sceneIndex - a.sceneIndex; });
      return Promise.all(scenes.map(function (sc) {
        return client.call('GetSceneItemList', { sceneName: sc.sceneName }).then(function (items) {
          return Promise.all((items.sceneItems || []).map(function (it) {
            if (!it.isGroup) { add(it.sourceUuid, sc.sceneName); return null; }
            return client.call('GetGroupSceneItemList', { sceneName: it.sourceName }).then(function (g) {
              (g.sceneItems || []).forEach(function (gi) { add(gi.sourceUuid, sc.sceneName + ' › ' + it.sourceName); });
            }, function () { /* ignore */ });
          }));
        }, function () { /* ignore */ });
      }));
    }).then(function () { return usage; }, function () { return usage; });
  }

  function doRefresh() {
    if (!connected()) return Promise.resolve();
    var client = obs;
    return client.call('GetInputList', { inputKind: 'browser_source' }).then(function (r) {
      return Promise.all((r.inputs || []).map(function (input) {
        return client.call('GetInputSettings', { inputUuid: input.inputUuid }).then(function (s) {
          return { inputUuid: input.inputUuid, inputName: input.inputName, settings: s.inputSettings || {}, scenes: [] };
        }, function () { return null; });
      }));
    }).then(function (found) {
      var list = found.filter(function (b) { return b && STO.isCaptionBoxSettings(b.settings); });
      return sceneUsage(client).then(function (usage) {
        list.forEach(function (b) { b.scenes = usage[b.inputUuid] || []; });
        return Promise.all(list.map(function (b) { return adopt(client, b); })).then(function () { return list; });
      });
    }).then(function (list) {
      if (obs !== client) return;
      boxes = list;
      renderPicker();
    }).catch(function (err) {
      setMsg('box-msg', 'Could not list sources: ' + (err && err.message), 'bad');
    });
  }

  // Give a box its identity marker (and settings, if it has none) so it can
  // find its own settings and talk to OBS. A duplicated source carries the
  // original's marker; it gets its own.
  function adopt(client, box) {
    var s = box.settings;
    var css = typeof s.css === 'string' ? s.css : defaultCss;
    var want = STO.withIdentityCss(css, { box: box.inputUuid, pw: conn.pw, port: conn.port });
    var patch = {};
    if (want !== css) patch.css = want;
    if (!s[KEY] || typeof s[KEY] !== 'object') patch[KEY] = STO.normalizeSettings({});
    if (!Object.keys(patch).length) return Promise.resolve();
    return client.call('SetInputSettings', { inputUuid: box.inputUuid, inputSettings: patch }).then(function () {
      Object.assign(s, patch);
    }, function () { /* try again on the next refresh */ });
  }

  // ---- picker and status --------------------------------------------------

  function label(b) {
    return b.inputName + (b.scenes.length ? ' · in ' + b.scenes.join(', ') : ' · not in any scene');
  }

  function renderPicker() {
    var sel = $('box-select');
    var want = pendingSelect && boxByUuid(pendingSelect) ? pendingSelect : selected;
    if (!boxByUuid(want)) want = boxes.length ? boxes[0].inputUuid : null;
    sel.textContent = '';
    if (!boxes.length) {
      var none = root.document.createElement('option');
      none.value = '';
      none.textContent = 'No caption boxes yet';
      sel.appendChild(none);
    }
    boxes.forEach(function (b) {
      var o = root.document.createElement('option');
      o.value = b.inputUuid;
      o.textContent = label(b);
      sel.appendChild(o);
    });
    if (want === pendingSelect) pendingSelect = null;
    sel.value = want || '';
    setSelected(want);
  }

  function setSelected(uuid) {
    var changed = uuid !== selected;
    selected = uuid;
    if ($('box-select').value !== (uuid || '')) $('box-select').value = uuid || '';
    renderState();
    if (changed) selectListeners.forEach(function (fn) { fn(boxByUuid(uuid)); });
  }

  var STATE_TEXT = {
    live: 'Live: captions are coming in',
    waiting: 'Waiting for captions',
    unavailable: 'StreamText is unavailable; retrying',
    'not-active': 'Event not active (box hidden until it starts)',
    'not-authorized': 'Not authorized for this event',
    error: "Can't reach StreamText; retrying"
  };

  function renderState() {
    var el = $('box-state');
    if (!selected) { el.dataset.state = 'none'; el.textContent = 'No box selected'; return; }
    var st = statuses[selected];
    if (!st || Date.now() - st.at > staleMs) {
      el.dataset.state = 'stale';
      el.textContent = 'Box not connected: it isn’t reporting. Is it in a scene, and is OBS’s WebSocket server on?';
      return;
    }
    el.dataset.state = st.state;
    el.textContent = STATE_TEXT[st.state] || st.state;
  }

  // ---- add a box ----------------------------------------------------------

  function addBox() {
    if (!connected() || !boxPath) return;
    var client = obs;
    $('btn-add').disabled = true;
    setMsg('box-msg', 'Adding…');
    var sceneP = client.call('GetCurrentPreviewScene').then(function (r) {
      return r.sceneName || r.currentPreviewSceneName;
    }, function () {
      return client.call('GetCurrentProgramScene').then(function (r) { return r.sceneName || r.currentProgramSceneName; });
    });
    var namesP = client.call('GetInputList').then(function (r) { return (r.inputs || []).map(function (i) { return i.inputName; }); });
    Promise.all([sceneP, namesP]).then(function (res) {
      var scene = res[0], names = res[1];
      var name = 'Captions', n = 1;
      while (names.indexOf(name) >= 0) name = 'Captions ' + (++n);
      return client.call('CreateInput', {
        sceneName: scene, inputName: name, inputKind: 'browser_source', sceneItemEnabled: true,
        inputSettings: { is_local_file: true, local_file: boxPath, width: 1920, height: 200, wctcCaptions: STO.normalizeSettings({}) }
      }).then(function (r) {
        pendingSelect = r.inputUuid;
        setMsg('box-msg', 'Added “' + name + '” to the scene “' + scene + '”. Drag it into place on the canvas.', 'ok');
        return refresh();
      });
    }).catch(function (err) {
      setMsg('box-msg', 'Could not add a box: ' + (err && err.message), 'bad');
    }).then(setButtons);
  }

  // ---- start --------------------------------------------------------------

  var hooks = [];   // later features: { onClient(client) }

  $('btn-connect').addEventListener('click', function () { connect(true); });
  $('password').addEventListener('keydown', function (e) { if (e.key === 'Enter') connect(true); });
  $('btn-refresh').addEventListener('click', refresh);
  $('btn-add').addEventListener('click', addBox);
  $('box-select').addEventListener('change', function () { setSelected($('box-select').value || null); });
  root.setInterval(renderState, 1000);
  if (!boxPath) setMsg('box-msg', 'To add boxes from here, add this dock in OBS using the file on your Mac (a file:///… address).');

  root.STO_DOCK = {
    selectBox: function (uuid) { if (boxByUuid(uuid)) setSelected(uuid); },
    current: function () { return boxByUuid(selected); },
    boxes: function () { return boxes.slice(); },
    client: function () { return connected() ? obs : null; },
    onSelect: function (fn) { selectListeners.push(fn); },
    addHook: function (h) { hooks.push(h); if (obs && h.onClient) h.onClient(obs); },
    refresh: refresh,
    setMsg: setMsg
  };

  var saved = load();
  if (saved.port) $('port').value = saved.port;
  if (saved.pw) $('password').placeholder = 'Saved (type to change)';
  if (saved.port || saved.pw) connect(false);
  setButtons();
})(typeof self !== 'undefined' ? self : this);
