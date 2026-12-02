// Test-kit dock: runs the in-OBS checks and builds a report. Throwaway.
(function () {
  'use strict';
  var STO = window.STO;
  var $ = function (id) { return document.getElementById(id); };
  var STATUS_TIMEOUT_MS = 10000;
  var FIT_QUIET_MS = 400;

  var obs = null;
  var boxes = [];             // [{ inputName, inputUuid }]
  var statuses = {};          // box uuid -> [{ status, at }]
  var statusWaiters = [];
  var results = { checks: {}, env: { boxOrigins: [], notes: [] } };
  var browserDefaults = null;
  var heartbeatTimer = null;
  var heartbeatN = 0;
  var itemCache = {};         // "scene|id" -> scene item info
  var fitTimers = {};
  var pendingFits = {};       // box uuid -> { width, height }

  // ---------- small helpers ----------
  function store(key, value) {
    try { if (value === undefined) return localStorage.getItem(key); localStorage.setItem(key, value); } catch (e) { return null; }
    return null;
  }
  function setMsg(id, text, cls) { var el = $(id); el.textContent = text || ''; el.className = 'msg' + (cls ? ' ' + cls : ''); }
  function showChip(n) {
    var chip = $('chip-' + n);
    var r = results.checks[n];
    if (chip && r) { chip.textContent = r.status; chip.className = 'chip ' + r.status; }
  }
  // Results are saved so they survive the dock being closed and reopened (check 8).
  function saveResults() { try { localStorage.setItem('kitResults', JSON.stringify(results)); } catch (e) { /* ignore */ } }
  function loadResults() {
    try {
      var saved = JSON.parse(localStorage.getItem('kitResults') || 'null');
      if (saved && saved.checks && saved.env) {
        results = saved;
        results.env.boxOrigins = results.env.boxOrigins || [];
        results.env.notes = results.env.notes || [];
      }
    } catch (e) { /* ignore */ }
    Object.keys(results.checks).forEach(showChip);
  }
  function setCheck(n, status, detail) {
    results.checks[n] = { status: status, detail: detail };
    showChip(n);
    saveResults();
    renderReport();
  }
  function log(id, text) {
    var el = $(id);
    var line = document.createElement('div');
    line.textContent = new Date().toTimeString().slice(0, 8) + '  ' + text;
    el.insertBefore(line, el.firstChild);
    while (el.childNodes.length > 10) el.removeChild(el.lastChild);
  }
  function note(text) { results.env.notes.push(text); saveResults(); renderReport(); }
  function renderReport() { $('report').value = STO.buildReport(results); }
  function selectedBox() { return $('box-select').value || null; }
  function boxByUuid(uuid) { for (var i = 0; i < boxes.length; i++) if (boxes[i].inputUuid === uuid) return boxes[i]; return null; }
  function latestStatus(uuid) { var l = statuses[uuid]; return l && l.length ? l[l.length - 1] : null; }
  function setButtons(enabled) {
    ['btn-refresh', 'btn-add', 'btn-identity', 'btn-color', 'btn-resize'].forEach(function (id) { $(id).disabled = !enabled; });
  }

  function waitForStatus(pred, ms) {
    return new Promise(function (resolve) {
      var w = { pred: pred, resolve: resolve };
      statusWaiters.push(w);
      setTimeout(function () {
        var i = statusWaiters.indexOf(w);
        if (i >= 0) { statusWaiters.splice(i, 1); resolve(null); }
      }, ms || STATUS_TIMEOUT_MS);
    });
  }

  // ---------- box status handling ----------
  function onStatus(s) {
    if (!s.box) return;
    var at = Date.now();
    var list = statuses[s.box] || (statuses[s.box] = []);
    list.push({ status: s, at: at });
    if (list.length > 50) list.shift();

    if (s.origin && results.env.boxOrigins.indexOf(s.origin) < 0) { results.env.boxOrigins.push(s.origin); saveResults(); }
    updateStreamTextCheck(s);
    if (s.demoChars > 0 && !(results.checks[2] && results.checks[2].status === 'PASS')) {
      setCheck(2, 'PASS', s.demoChars + ' characters shown');
    }
    var fit = pendingFits[s.box];
    if (fit && s.width === fit.width && s.height === fit.height) {
      delete pendingFits[s.box];
      var same = fit.loadId == null || s.loadId === fit.loadId;
      setCheck(9, same ? 'PASS' : 'FAIL', same ? 're-wrapped to ' + fit.width + ' × ' + fit.height + ' without reloading' : 'box reloaded after the fit');
    }

    statusWaiters = statusWaiters.filter(function (w) {
      if (w.pred(s, at)) { w.resolve({ status: s, at: at }); return false; }
      return true;
    });
    renderBoxList();
  }

  var streamTextByOrigin = {};
  function updateStreamTextCheck(s) {
    if (!s.streamtext || s.streamtext.state === 'pending') return;
    streamTextByOrigin[s.origin] = s.streamtext;
    var origins = Object.keys(streamTextByOrigin);
    var anyBlocked = origins.some(function (o) { return streamTextByOrigin[o].state !== 'ok'; });
    var detail = origins.map(function (o) {
      var st = streamTextByOrigin[o];
      return o + ' → ' + (st.state === 'ok' ? 'readable, HTTP ' + st.status + ' "' + String(st.body).slice(0, 30) + '"' : 'blocked (' + st.body + ')');
    }).join('; ');
    setCheck(1, anyBlocked ? 'FAIL' : 'PASS', detail);
  }

  function duplicateLoads(uuid) {
    var cutoff = Date.now() - 5000;
    var counts = {};
    (statuses[uuid] || []).forEach(function (e) { if (e.at >= cutoff) counts[e.status.loadId] = (counts[e.status.loadId] || 0) + 1; });
    return Object.keys(counts).filter(function (k) { return counts[k] >= 2; }).length > 1;
  }

  function renderBoxList() {
    var el = $('box-list');
    el.textContent = '';
    if (!boxes.length) { el.textContent = 'No kit boxes found yet.'; return; }
    boxes.forEach(function (b) {
      var last = latestStatus(b.inputUuid);
      var line = document.createElement('div');
      line.className = 'box-line';
      var text = b.inputName + ': ';
      if (!last) text += 'no report yet (run the identity tests)';
      else {
        var s = last.status;
        text += 'via ' + s.via + ', ' + s.width + '×' + s.height + ', ' + Math.round((Date.now() - last.at) / 1000) + ' s ago';
        if (duplicateLoads(b.inputUuid)) text += ' · DUPLICATE: two pages report as this box';
      }
      line.textContent = text;
      el.appendChild(line);
    });
  }
  setInterval(renderBoxList, 2000);

  // ---------- connect ----------
  function connect() {
    var port = parseInt($('port').value, 10) || 4455;
    var password = $('password').value;
    store('kitPort', String(port));
    store('kitPassword', password);
    if (obs) { try { obs.close(); } catch (e) { /* ignore */ } }
    setMsg('connect-msg', 'Connecting…');
    $('btn-connect').disabled = true;
    obs = new STO.ObsWs({
      url: 'ws://127.0.0.1:' + port,
      password: password,
      eventSubscriptions: STO.EventSub.All | STO.EventSub.SceneItemTransformChanged
    });
    obs.on('CustomEvent', function (d) { if (d && d.type === 'kit-status') onStatus(d); });
    obs.on('SceneItemSelected', onSelected);
    obs.on('InputCreated', function (d) { if (d.inputKind === 'browser_source') refreshBoxes(); });
    obs.on('InputRemoved', function () { refreshBoxes(); });
    obs.on('SceneItemTransformChanged', onTransformChanged);
    obs.on('close', function () {
      setMsg('connect-msg', 'Disconnected from OBS. Press Connect to try again.', 'bad');
      $('btn-connect').disabled = false;
      setButtons(false);
      stopHeartbeat();
    });
    obs.connect().then(function () {
      return obs.call('GetVersion');
    }).then(function (v) {
      results.env.obsVersion = v.obsVersion;
      results.env.obsWebSocketVersion = v.obsWebSocketVersion;
      results.env.dockProtocol = location.protocol;
      saveResults();
      setMsg('connect-msg', 'Connected to OBS ' + v.obsVersion + ' (obs-websocket ' + v.obsWebSocketVersion + ').\nThis dock is loaded from ' + location.protocol, 'ok');
      setCheck(3, 'PASS', 'dock loaded from ' + location.protocol + ', connected to obs-websocket ' + v.obsWebSocketVersion);
      $('btn-connect').disabled = false;
      setButtons(true);
      startHeartbeat();
      return obs.call('GetInputDefaultSettings', { inputKind: 'browser_source' }).then(function (r) {
        browserDefaults = r.defaultInputSettings || {};
      }).then(refreshBoxes);
    }).catch(function (err) {
      $('btn-connect').disabled = false;
      var text = err.code === 4009 ? 'Wrong password'
        : err.code === 0 ? "Can't reach OBS. Is Tools → WebSocket Server Settings → Enable WebSocket server turned on, and the port right?"
        : 'Could not connect: ' + err.message;
      setMsg('connect-msg', text, 'bad');
    });
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(function () {
      heartbeatN++;
      if (obs && obs.identified) obs.call('BroadcastCustomEvent', { eventData: { type: 'kit-dock-heartbeat', n: heartbeatN, at: Date.now() } }).catch(function () {});
    }, 1000);
  }
  function stopHeartbeat() { if (heartbeatTimer) clearInterval(heartbeatTimer); heartbeatTimer = null; }

  // ---------- boxes ----------
  function isKitBoxSettings(s) {
    return /kit-box\.html/.test(String((s && s.local_file) || '')) || /kit-box\.html/.test(String((s && s.url) || ''));
  }

  function refreshBoxes() {
    return obs.call('GetInputList', { inputKind: 'browser_source' }).then(function (r) {
      return Promise.all(r.inputs.map(function (input) {
        return obs.call('GetInputSettings', { inputUuid: input.inputUuid }).then(function (s) {
          return isKitBoxSettings(s.inputSettings) ? input : null;
        }, function () { return null; });
      }));
    }).then(function (found) {
      var prev = selectedBox();
      boxes = found.filter(Boolean);
      var sel = $('box-select');
      sel.textContent = '';
      boxes.forEach(function (b) {
        var opt = document.createElement('option');
        opt.value = b.inputUuid;
        opt.textContent = b.inputName;
        sel.appendChild(opt);
      });
      if (prev && boxByUuid(prev)) sel.value = prev;
      setMsg('box-msg', boxes.length ? '' : 'No kit box found. Use "Add kit box to current scene", or add a Browser source with Local file = test-kit/kit-box.html.');
      renderBoxList();
    }).catch(function (err) { setMsg('box-msg', 'Could not list sources: ' + err.message, 'bad'); });
  }

  function kitBoxPath() {
    if (location.protocol !== 'file:') return null;
    return decodeURIComponent(location.pathname).replace(/kit-dock\.html$/, 'kit-box.html');
  }

  function addBox() {
    var path = kitBoxPath();
    if (!path) { setMsg('box-msg', 'The dock is not loaded from a file, so it cannot work out where kit-box.html is. Add the box by hand.', 'bad'); return; }
    obs.call('GetCurrentPreviewScene').catch(function () { return obs.call('GetCurrentProgramScene'); }).then(function (r) {
      var sceneName = r.currentPreviewSceneName || r.currentProgramSceneName || r.sceneName;
      var name = 'Kit Box ' + new Date().toTimeString().slice(0, 8);
      return obs.call('CreateInput', {
        sceneName: sceneName, inputName: name, inputKind: 'browser_source',
        inputSettings: { is_local_file: true, local_file: path, width: 1920, height: 400 }
      }).then(function () { setMsg('box-msg', 'Added "' + name + '" to scene "' + sceneName + '".', 'ok'); });
    }).then(refreshBoxes).catch(function (err) { setMsg('box-msg', 'Could not add the box: ' + err.message, 'bad'); });
  }

  function getBoxSettings(uuid) {
    return obs.call('GetInputSettings', { inputUuid: uuid }).then(function (r) {
      var s = r.inputSettings || {};
      var d = browserDefaults || {};
      return {
        raw: s,
        css: s.css != null ? s.css : (d.css || ''),
        width: s.width != null ? s.width : (d.width || 800),
        height: s.height != null ? s.height : (d.height || 600),
        isLocal: s.is_local_file != null ? s.is_local_file : !!d.is_local_file,
        localFile: s.local_file || '',
        url: s.url || ''
      };
    });
  }

  function pathFromSettings(s) {
    if (s.localFile) return s.localFile.split('?')[0];
    if (/^file:\/\//.test(s.url)) {
      try { return decodeURIComponent(s.url.replace(/^file:\/\//, '').split('?')[0]); } catch (e) { return null; }
    }
    return null;
  }

  // ---------- check 4: identity ----------
  function runIdentity() {
    var uuid = selectedBox();
    if (!uuid) { setMsg('identity-msg', 'Pick a kit box first.', 'bad'); return; }
    var id = { box: uuid, pw: $('password').value, port: parseInt($('port').value, 10) || 4455 };
    $('btn-identity').disabled = true;
    setCheck(4, 'RUNNING', '');
    setMsg('identity-msg', 'Running…');
    var original, path, urls;
    var outcome = {};

    function attempt(key, label, settings, via) {
      setMsg('identity-msg', 'Trying ' + label + '…');
      var appliedAt = Date.now();
      return obs.call('SetInputSettings', { inputUuid: uuid, inputSettings: settings }).then(function () {
        return waitForStatus(function (s, at) { return s.box === uuid && s.via === via && at > appliedAt; });
      }).then(function (hit) {
        outcome[key] = hit ? { pass: true, origin: hit.status.origin } : { pass: false };
      });
    }

    getBoxSettings(uuid).then(function (s) {
      original = s;
      path = pathFromSettings(s);
      if (!path) throw new Error('This box is not set to a local file. Set it to Local file → test-kit/kit-box.html and try again.');
      urls = STO.buildBoxUrls(path, id);
      var plainCss = STO.stripIdentityCss(s.css);
      return attempt('A', 'A (local file + query)', { is_local_file: true, local_file: urls.localFileWithQuery, css: plainCss }, 'query')
        .then(function () { return attempt('B', 'B (file:// URL + query)', { is_local_file: false, url: urls.fileUrlWithQuery, css: plainCss }, 'query'); })
        .then(function () { return attempt('C', 'C (Custom CSS marker)', { is_local_file: true, local_file: urls.plainPath, css: STO.withIdentityCss(plainCss, id) }, 'css'); });
    }).then(function () {
      var plainCss = STO.stripIdentityCss(original.css);
      var pick = outcome.A.pass ? 'A' : outcome.C.pass ? 'C' : outcome.B.pass ? 'B' : null;
      var finalSettings = pick === 'A' ? { is_local_file: true, local_file: urls.localFileWithQuery, css: plainCss }
        : pick === 'C' ? { is_local_file: true, local_file: urls.plainPath, css: STO.withIdentityCss(plainCss, id) }
        : pick === 'B' ? { is_local_file: false, url: urls.fileUrlWithQuery, css: plainCss }
        : { is_local_file: true, local_file: urls.plainPath, css: plainCss };
      return obs.call('SetInputSettings', { inputUuid: uuid, inputSettings: finalSettings }).then(function () {
        var parts = ['A', 'B', 'C'].map(function (k) {
          var o = outcome[k];
          return k + ' ' + (o.pass ? 'PASS (origin ' + o.origin + ')' : 'FAIL');
        });
        var detail = parts.join(', ') + (pick ? ' → box left on ' + pick : ' → none worked');
        setCheck(4, pick ? 'PASS' : 'FAIL', detail);
        setMsg('identity-msg', detail, pick ? 'ok' : 'bad');
      });
    }).catch(function (err) {
      setCheck(4, 'FAIL', err.message);
      setMsg('identity-msg', err.message, 'bad');
    }).then(function () { $('btn-identity').disabled = false; });
  }

  // ---------- check 5: live update ----------
  function runColor() {
    var uuid = selectedBox();
    var before = uuid && latestStatus(uuid);
    if (!before) { setMsg('color-msg', 'This box has not reported yet. Run the identity tests first.', 'bad'); return; }
    var color = '#' + ('00000' + Math.floor(Math.random() * 0xffffff).toString(16)).slice(-6);
    setCheck(5, 'RUNNING', '');
    var appliedAt = Date.now();
    obs.call('SetInputSettings', { inputUuid: uuid, inputSettings: { kitColor: color } }).then(function () {
      return waitForStatus(function (s, at) { return s.box === uuid && s.kitColor === color && at > appliedAt; });
    }).then(function (hit) {
      if (!hit) {
        setCheck(5, 'FAIL', 'box never showed the new colour (InputSettingsChanged not received)');
        setMsg('color-msg', 'The box did not get the change.', 'bad');
        return;
      }
      var s = hit.status;
      var reloaded = s.loadId !== before.status.loadId;
      var viaEvent = s.settingsEvents > before.status.settingsEvents;
      var pass = !reloaded && viaEvent;
      var detail = reloaded ? 'colour applied but the box reloaded' : viaEvent ? 'colour ' + color + ' arrived through InputSettingsChanged, no reload' : 'colour changed but InputSettingsChanged not received';
      setCheck(5, pass ? 'PASS' : 'FAIL', detail);
      setMsg('color-msg', detail, pass ? 'ok' : 'bad');
    }).catch(function (err) { setCheck(5, 'FAIL', err.message); setMsg('color-msg', err.message, 'bad'); });
  }

  // ---------- check 7: resize ----------
  function runResize() {
    var uuid = selectedBox();
    var before = uuid && latestStatus(uuid);
    if (!before) { setMsg('resize-msg', 'This box has not reported yet. Run the identity tests first.', 'bad'); return; }
    setCheck(7, 'RUNNING', '');
    var orig;
    getBoxSettings(uuid).then(function (s) {
      orig = s;
      var w = s.width + 200, h = s.height + 40;
      var appliedAt = Date.now();
      return obs.call('SetInputSettings', { inputUuid: uuid, inputSettings: { width: w, height: h } }).then(function () {
        return waitForStatus(function (st, at) { return st.box === uuid && st.width === w && st.height === h && at > appliedAt; });
      }).then(function (hit) {
        var detail, pass;
        if (!hit) { pass = false; detail = 'box never reported the new size ' + w + ' × ' + h; }
        else {
          pass = hit.status.loadId === before.status.loadId;
          detail = pass ? 'resized to ' + w + ' × ' + h + ' in place (resize events: ' + hit.status.resizeCount + ')' : 'resized, but the page reloaded';
        }
        setCheck(7, pass ? 'PASS' : 'FAIL', detail);
        setMsg('resize-msg', detail + '. Putting the size back.', pass ? 'ok' : 'bad');
        return obs.call('SetInputSettings', { inputUuid: uuid, inputSettings: { width: orig.width, height: orig.height } });
      });
    }).catch(function (err) { setCheck(7, 'FAIL', err.message); setMsg('resize-msg', err.message, 'bad'); });
  }

  // ---------- scene item lookup ----------
  function lookupItem(sceneName, sceneItemId) {
    var key = sceneName + '|' + sceneItemId;
    if (itemCache[key]) return Promise.resolve(withKitBox(itemCache[key]));
    var inGroup = false;
    return obs.call('GetSceneItemList', { sceneName: sceneName }).catch(function () {
      inGroup = true;
      return obs.call('GetGroupSceneItemList', { sceneName: sceneName });
    }).then(function (r) {
      var item = (r.sceneItems || []).filter(function (it) { return it.sceneItemId === sceneItemId; })[0] || null;
      if (!item) return null;
      var info = {
        sceneName: sceneName,
        inGroup: inGroup,
        sourceName: item.sourceName,
        sourceUuid: item.sourceUuid,
        isGroup: !!item.isGroup,
        isScene: item.sourceType === 'OBS_SOURCE_TYPE_SCENE' && !item.isGroup
      };
      itemCache[key] = info;
      return withKitBox(info);
    });
  }

  // Whether an item is a kit box is worked out fresh each time, because the
  // box list changes (Refresh, new sources) after an item is first seen.
  function withKitBox(info) {
    if (!info) return info;
    var copy = Object.assign({}, info);
    copy.isKitBox = !!(info.sourceUuid && boxByUuid(info.sourceUuid)) || boxes.some(function (b) { return b.inputName === info.sourceName; });
    return copy;
  }

  // ---------- check 6: selection ----------
  function onSelected(d) {
    lookupItem(d.sceneName, d.sceneItemId).then(function (info) {
      if (!info) { log('sel-log', 'selected item ' + d.sceneItemId + ' in "' + d.sceneName + '" (not found)'); return; }
      var kind = info.isKitBox ? 'kit box' : info.isScene ? 'nested scene' : info.isGroup ? 'group' : 'other source';
      log('sel-log', (info.inGroup ? 'group "' : 'scene "') + d.sceneName + '": ' + info.sourceName + ' (' + kind + ')');
      if (info.isKitBox && !info.inGroup) $('sel-direct').checked = true;
      if (info.isKitBox && info.inGroup) $('sel-group').checked = true;
      if (info.isScene) $('sel-nested').checked = true;
      updateSelectionCheck();
    }).catch(function (err) { log('sel-log', 'lookup failed: ' + err.message); });
  }

  function updateSelectionCheck() {
    var got = [['sel-direct', 'direct'], ['sel-group', 'in group'], ['sel-nested', 'nested scene']].filter(function (p) { return $(p[0]).checked; });
    var detail = got.length ? 'events seen for: ' + got.map(function (p) { return p[1]; }).join(', ') : '';
    setCheck(6, got.length === 3 ? 'PASS' : 'RUNNING', detail + (got.length < 3 ? ' (still waiting for the rest)' : ''));
  }

  // ---------- check 9: auto-fit ----------
  function onTransformChanged(d) {
    if (!$('autofit').checked) return;
    var key = d.sceneName + '|' + d.sceneItemId;
    if (fitTimers[key]) clearTimeout(fitTimers[key]);
    fitTimers[key] = setTimeout(function () {
      delete fitTimers[key];
      lookupItem(d.sceneName, d.sceneItemId).then(function (info) {
        if (!info || !info.isKitBox) return;
        return obs.call('GetSceneItemTransform', { sceneName: d.sceneName, sceneItemId: d.sceneItemId }).then(function (r) {
          var t = r.sceneItemTransform;
          if (t.boundsType && t.boundsType !== 'OBS_BOUNDS_NONE') {
            log('fit-log', info.sourceName + ' has a bounding box set; auto-fit skipped. Right-click → Transform → Reset Transform.');
            return;
          }
          var fit = STO.fitFromTransform(t);
          if (!fit) return;
          var uuid = info.sourceUuid || (boxes.filter(function (b) { return b.inputName === info.sourceName; })[0] || {}).inputUuid;
          var before = latestStatus(uuid);
          pendingFits[uuid] = { width: fit.width, height: fit.height, loadId: before ? before.status.loadId : null };
          log('fit-log', info.sourceName + ': ' + Math.round(t.scaleX * 100) + '% × ' + Math.round(t.scaleY * 100) + '% → ' + fit.width + ' × ' + fit.height + ' at 100%');
          return obs.call('SetInputSettings', { inputUuid: uuid, inputSettings: { width: fit.width, height: fit.height } }).then(function () {
            return obs.call('SetSceneItemTransform', { sceneName: d.sceneName, sceneItemId: d.sceneItemId, sceneItemTransform: { scaleX: fit.scaleX, scaleY: fit.scaleY } });
          });
        });
      }).catch(function (err) { log('fit-log', 'auto-fit failed: ' + err.message); });
    }, FIT_QUIET_MS);
  }

  // ---------- check 8 + report ----------
  function copyReport() {
    var text = $('report').value;
    var done = function () { $('copy-msg').textContent = ' Copied.'; };
    var fallback = function () { $('report').focus(); $('report').select(); $('copy-msg').textContent = ' Selected: press ⌘C.'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }

  // ---------- wire up ----------
  $('port').value = store('kitPort') || '4455';
  $('password').value = store('kitPassword') || '';
  $('btn-connect').addEventListener('click', connect);
  $('btn-refresh').addEventListener('click', refreshBoxes);
  $('btn-add').addEventListener('click', addBox);
  $('btn-identity').addEventListener('click', runIdentity);
  $('btn-color').addEventListener('click', runColor);
  $('btn-resize').addEventListener('click', runResize);
  $('btn-hb-yes').addEventListener('click', function () { setCheck(8, 'PASS', 'heartbeat continued while the dock was closed'); });
  $('btn-hb-no').addEventListener('click', function () { setCheck(8, 'FAIL', 'heartbeat stopped while the dock was closed'); });
  $('btn-copy').addEventListener('click', copyReport);
  $('btn-clear').addEventListener('click', function () {
    if (!window.confirm('Clear all test results?')) return;
    results.checks = {};
    results.env.boxOrigins = [];
    results.env.notes = [];
    streamTextByOrigin = {};
    for (var n = 1; n <= 9; n++) { var chip = $('chip-' + n); if (chip) { chip.textContent = 'NOT RUN'; chip.className = 'chip'; } }
    ['sel-direct', 'sel-group', 'sel-nested'].forEach(function (id) { $(id).checked = false; });
    saveResults();
    renderReport();
  });
  loadResults();
  window.STO_KIT_DOCK = { results: results, note: note };
  renderReport();
  renderBoxList();
})();
