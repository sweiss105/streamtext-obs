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
    setEditorEnabled();
  }

  // ---- connection ---------------------------------------------------------

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = root.setTimeout(function () { retryTimer = null; connect(false); }, 5000);
  }

  function connect(manual) {
    if (retryTimer) { root.clearTimeout(retryTimer); retryTimer = null; }
    var saved = load();
  if (saved.rewrap === false) $('rewrap').checked = false;
    var port = parseInt($('port').value, 10);
    if (!(port > 0 && port < 65536)) port = STO.DEFAULT_PORT;
    var typed = $('password').value;
    var pw = typed || saved.pw || '';
    if (obs) { var old = obs; obs = null; try { old.close(); } catch (e) { /* ignore */ } }
    var client = new STO.ObsWs({ url: 'ws://127.0.0.1:' + port, password: pw, eventSubscriptions: STO.EventSub.All | STO.EventSub.SceneItemTransformChanged });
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
    client.on('SceneItemSelected', function (d) { onItemSelected(client, d); });
    client.on('SceneItemTransformChanged', function (d) { onTransform(client, d); });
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
    var sample = b.settings[KEY] && b.settings[KEY].source === 'demo' ? ' · SAMPLE TEXT' : '';
    return b.inputName + sample + (b.scenes.length ? ' · in ' + b.scenes.join(', ') : ' · not in any scene');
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
    renderCopyFrom();
    setEditorEnabled();
  }

  function setSelected(uuid) {
    var changed = uuid !== selected;
    selected = uuid;
    if ($('box-select').value !== (uuid || '')) $('box-select').value = uuid || '';
    renderState();
    var b = boxByUuid(uuid);
    $('shared-note').textContent = b && b.scenes.length > 1 ? 'Used in ' + b.scenes.length + ' scenes: its size changes everywhere.' : '';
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
    if (st.source === 'demo') {
      el.dataset.state = 'sample';
      el.textContent = 'Showing sample text (not live). Switch to Live StreamText before the show.';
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

  // ---- style editor -------------------------------------------------------

  var fields = Array.prototype.slice.call(root.document.querySelectorAll('#editor [data-key]'));
  var pending = null;   // { uuid, settings } waiting for the debounce
  var saveTimer = null;

  function boxSettings(b) { return STO.normalizeSettings(b && b.settings[KEY]); }

  function setEditorEnabled() {
    root.document.querySelector('#editor fieldset').disabled = !(connected() && boxByUuid(selected));
  }

  function updateEditorView(s) {
    $('row-event').hidden = s.source !== 'streamtext';
    $('row-practice').hidden = s.source !== 'demo';
    $('bgOpacity-out').textContent = Math.round(s.bgOpacity * 100) + '%';
  }

  function fillEditor() {
    var s = boxSettings(boxByUuid(selected));
    fields.forEach(function (el) {
      var v = s[el.dataset.key];
      if (el.dataset.type === 'bool') el.checked = !!v;
      else if (el.dataset.type === 'radio') el.checked = el.value === v;
      else if (el.dataset.type === 'percent') el.value = String(Math.round(v * 100));
      else el.value = String(v);
    });
    updateEditorView(s);
    renderCopyFrom();
    setEditorEnabled();
  }

  // The controls over the box's current settings. A half-typed number
  // (empty field) keeps the current value.
  function readEditor(base) {
    var raw = Object.assign({}, base);
    fields.forEach(function (el) {
      var k = el.dataset.key, type = el.dataset.type;
      if (type === 'bool') raw[k] = el.checked;
      else if (type === 'radio') { if (el.checked) raw[k] = el.value; }
      else if (type === 'number' || type === 'percent') {
        var n = parseFloat(el.value);
        if (isFinite(n)) raw[k] = type === 'percent' ? n / 100 : n;
      } else raw[k] = el.value;
    });
    return raw;
  }

  function queueSave(b, next, delay) {
    if (pending && pending.uuid !== b.inputUuid) flushSave();
    next.rev = Math.max(Date.now(), boxSettings(b).rev + 1);
    b.settings[KEY] = next;
    updateEditorView(next);
    updateLabel(b);
    pending = { uuid: b.inputUuid, settings: next };
    if (saveTimer) root.clearTimeout(saveTimer);
    saveTimer = root.setTimeout(flushSave, delay || 100);
  }

  function flushSave() {
    if (saveTimer) { root.clearTimeout(saveTimer); saveTimer = null; }
    var p = pending;
    pending = null;
    if (p) sendSettings(p.uuid, p.settings);
  }

  function sendSettings(uuid, settings) {
    if (!connected()) { setMsg('box-msg', 'Not connected to OBS, so that change wasn’t saved.', 'bad'); return; }
    var patch = {};
    patch[KEY] = settings;
    obs.call('SetInputSettings', { inputUuid: uuid, inputSettings: patch }).catch(function (err) {
      setMsg('box-msg', 'Could not save the style: ' + (err && err.message), 'bad');
    });
    obs.call('BroadcastCustomEvent', { eventData: { type: 'caption-style', box: uuid, settings: settings } }).catch(function () {});
  }

  function updateLabel(b) {
    var o = root.document.querySelector('#box-select option[value="' + b.inputUuid + '"]');
    if (o) o.textContent = label(b);
  }

  // Put every box on the source the selected box uses (live or sample).
  function sourceForAll() {
    var cur = boxByUuid(selected);
    if (!cur) return;
    flushSave();
    var source = boxSettings(cur).source;
    boxes.forEach(function (b) {
      var s = boxSettings(b);
      if (s.source === source) return;
      var next = STO.normalizeSettings(Object.assign({}, s, { source: source }));
      next.rev = Math.max(Date.now(), s.rev + 1);
      b.settings[KEY] = next;
      updateLabel(b);
      sendSettings(b.inputUuid, next);
    });
    setMsg('box-msg', source === 'demo' ? 'Every box now shows sample text.' : 'Every box now shows live StreamText captions.', 'ok');
  }

  function onEdit(delay) {
    var b = boxByUuid(selected);
    if (!b) return;
    queueSave(b, STO.normalizeSettings(readEditor(boxSettings(b))), delay);
  }

  function renderCopyFrom() {
    var sel = $('copy-from');
    var others = boxes.filter(function (b) { return b.inputUuid !== selected; });
    var keep = sel.value;
    sel.textContent = '';
    if (!others.length) {
      var none = root.document.createElement('option');
      none.value = '';
      none.textContent = 'No other boxes';
      sel.appendChild(none);
    }
    others.forEach(function (b) {
      var o = root.document.createElement('option');
      o.value = b.inputUuid;
      o.textContent = 'From ' + b.inputName;
      sel.appendChild(o);
    });
    if (keep && boxByUuid(keep) && keep !== selected) sel.value = keep;
    $('btn-copy').disabled = !others.length;
  }

  function copyStyle() {
    var from = boxByUuid($('copy-from').value), to = boxByUuid(selected);
    if (!from || !to) return;
    queueSave(to, STO.normalizeSettings(STO.copyStyle(boxSettings(from), boxSettings(to))));
    fillEditor();
    setMsg('box-msg', 'Copied the style of “' + from.inputName + '”.', 'ok');
  }

  // Number fields wait for a pause in typing (so "64" isn't saved as "6"
  // first, which would flash tiny text on air) and save at once on Enter or
  // when the field loses focus.
  fields.forEach(function (el) {
    var t = el.dataset.type;
    if (t === 'number') {
      el.addEventListener('input', function () { onEdit(700); });
      el.addEventListener('change', function () { onEdit(100); });
    } else {
      el.addEventListener(el.dataset.on === 'change' ? 'change' : 'input', function () { onEdit(100); });
    }
  });
  $('btn-copy').addEventListener('click', copyStyle);
  $('btn-source-all').addEventListener('click', sourceForAll);
  selectListeners.push(function () { flushSave(); fillEditor(); });

  // ---- canvas: follow selection, re-wrap after resizing --------------------

  // Find a scene item in a scene, or in a group (GetSceneItemList fails on groups).
  function itemsOf(client, sceneName) {
    return client.call('GetSceneItemList', { sceneName: sceneName }).catch(function () {
      return client.call('GetGroupSceneItemList', { sceneName: sceneName });
    }).then(function (r) { return r.sceneItems || []; });
  }

  function findItem(client, sceneName, sceneItemId) {
    return itemsOf(client, sceneName).then(function (items) {
      for (var i = 0; i < items.length; i++) if (items[i].sceneItemId === sceneItemId) return items[i];
      return null;
    });
  }

  // Is this source a caption box? Asked fresh each time: a source can become one.
  function isBox(client, uuid) {
    if (!uuid) return Promise.resolve(false);
    return client.call('GetInputSettings', { inputUuid: uuid }).then(function (r) {
      return STO.isCaptionBoxSettings(r.inputSettings);
    }, function () { return false; });
  }

  function selectFromCanvas(uuid, hint) {
    setMsg('canvas-msg', hint || '', hint ? 'wait' : '');
    if (boxByUuid(uuid)) { setSelected(uuid); return; }
    pendingSelect = uuid;
    refresh();
  }

  // Caption boxes directly in a scene or in its groups (not deeper scenes).
  function boxesInScene(client, sceneName) {
    return itemsOf(client, sceneName).then(function (items) {
      return Promise.all(items.map(function (it) {
        if (it.isGroup) {
          return client.call('GetGroupSceneItemList', { sceneName: it.sourceName }).then(function (g) {
            return Promise.all((g.sceneItems || []).map(function (gi) { return isBox(client, gi.sourceUuid).then(function (y) { return y ? gi.sourceUuid : null; }); }));
          }, function () { return []; });
        }
        return isBox(client, it.sourceUuid).then(function (y) { return y ? [it.sourceUuid] : []; });
      }));
    }).then(function (lists) {
      var out = [];
      lists.forEach(function (l) { l.forEach(function (u) { if (u && out.indexOf(u) < 0) out.push(u); }); });
      return out;
    });
  }

  function onItemSelected(client, d) {
    if (!d || d.sceneItemId == null) return;
    findItem(client, d.sceneName, d.sceneItemId).then(function (it) {
      if (!it || obs !== client) return;
      if (it.sourceType === 'OBS_SOURCE_TYPE_SCENE') {
        return boxesInScene(client, it.sourceName).then(function (found) {
          if (found.length === 1) selectFromCanvas(found[0], 'To re-wrap text, resize the box inside the scene “' + it.sourceName + '”.');
        });
      }
      return isBox(client, it.sourceUuid).then(function (y) { if (y) selectFromCanvas(it.sourceUuid, ''); });
    }).catch(function () { /* the item may be gone already */ });
  }

  var fitTimers = {};
  function rewrapOn() { return $('rewrap').checked; }

  function onTransform(client, d) {
    if (!d || d.sceneItemId == null || !rewrapOn()) return;
    var key = d.sceneName + '\u0000' + d.sceneItemId;
    if (fitTimers[key]) root.clearTimeout(fitTimers[key]);
    fitTimers[key] = root.setTimeout(function () {
      delete fitTimers[key];
      if (obs !== client || !rewrapOn()) return;
      fitItem(client, d.sceneName, d.sceneItemId);
    }, 400);
  }

  // A stretched box would squash its text; give it a real size instead so
  // the text re-wraps, and put the scale back to 1 (keeping any flip).
  function fitItem(client, sceneName, sceneItemId) {
    findItem(client, sceneName, sceneItemId).then(function (it) {
      if (!it) return null;
      return isBox(client, it.sourceUuid).then(function (y) {
        if (!y) return null;
        return client.call('GetSceneItemTransform', { sceneName: sceneName, sceneItemId: sceneItemId }).then(function (r) {
          var fit = STO.fitFromTransform(r.sceneItemTransform || {});
          if (!fit || fit.width < 1 || fit.height < 1) return null;
          return client.call('SetInputSettings', { inputUuid: it.sourceUuid, inputSettings: { width: fit.width, height: fit.height } }).then(function () {
            return client.call('SetSceneItemTransform', { sceneName: sceneName, sceneItemId: sceneItemId,
              sceneItemTransform: { scaleX: fit.scaleX, scaleY: fit.scaleY, boundsType: fit.boundsType } });
          });
        });
      });
    }).catch(function (err) {
      setMsg('canvas-msg', 'Could not re-wrap the box: ' + (err && err.message), 'bad');
    });
  }

  $('rewrap').addEventListener('change', function () { save({ rewrap: $('rewrap').checked }); });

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
