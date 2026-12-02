// StreamText feed client. Polls text-data.ashx the way StreamText's own
// player does: 500 ms interval, +100 ms linear backoff per failure (max 10 s),
// position reset on 404 and other errors, position kept on 502/503/504.
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.STO = root.STO || {}; Object.assign(root.STO, api); }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var DEFAULT_SERVER = 'https://www.streamtext.net';
  var MAX_DELAY = 10000;
  var STEP = 100;

  function stateForStatus(status) {
    if (status === 200) return 'live';
    if (status === 404) return 'not-active';
    if (status === 403) return 'not-authorized';
    if (status === 502 || status === 503 || status === 504) return 'unavailable';
    return 'error';
  }

  function createFeed(opts) {
    var server = (opts.server || DEFAULT_SERVER).replace(/\/+$/, '');
    var event = opts.event;
    var onEntries = opts.onEntries || function () {};
    var onStatus = opts.onStatus || function () {};
    var doFetch = opts.fetch || function (u, o) { return root.fetch(u, o); };
    var setT = opts.setTimeout || function (fn, ms) { return root.setTimeout(fn, ms); };
    var clearT = opts.clearTimeout || function (t) { return root.clearTimeout(t); };
    var interval = opts.interval || 500;
    var timeoutMs = opts.timeoutMs || 5000;

    var position = -1;
    var failures = 0;
    var state = null;
    var running = false;
    var generation = 0;
    var pollTimer = null;
    var abortTimer = null;
    var controller = null;

    function setState(s) {
      if (s === state) return;
      state = s;
      onStatus(s);
    }

    function schedule() {
      if (!running) return;
      var delay = failures ? Math.min(interval + STEP * failures, MAX_DELAY) : interval;
      pollTimer = setT(function () { pollTimer = null; poll(); }, delay);
    }

    function finish(gen, nextState, keepPosition) {
      if (gen !== generation) return;
      if (abortTimer) { clearT(abortTimer); abortTimer = null; }
      controller = null;
      if (nextState === 'live') failures = 0;
      else {
        failures++;
        if (!keepPosition) position = -1;
      }
      setState(nextState);
      schedule();
    }

    function poll() {
      var gen = generation;
      var url = server + '/text-data.ashx?event=' + encodeURIComponent(event) + '&last=' + position;
      controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var c = controller;
      abortTimer = setT(function () { abortTimer = null; if (c) c.abort(); }, timeoutMs);
      var fetchOpts = { cache: 'no-store', credentials: 'omit' };
      if (c) fetchOpts.signal = c.signal;
      doFetch(url, fetchOpts).then(function (res) {
        return res.text().then(function (body) {
          if (gen !== generation) return;
          var next = stateForStatus(res.status);
          if (next !== 'live') { finish(gen, next, next === 'unavailable'); return; }
          var data;
          try { data = JSON.parse(body); } catch (e) { finish(gen, 'error', false); return; }
          if (typeof data.lastPosition === 'number') position = data.lastPosition;
          if (data.i && data.i.length) onEntries(data.i);
          finish(gen, 'live', true);
        });
      }).catch(function () {
        finish(gen, 'error', false);
      });
    }

    return {
      start: function () {
        if (running) return;
        running = true;
        generation++;
        position = -1;
        failures = 0;
        state = null;
        setState('waiting');
        poll();
      },
      stop: function () {
        running = false;
        generation++;
        if (pollTimer) { clearT(pollTimer); pollTimer = null; }
        if (abortTimer) { clearT(abortTimer); abortTimer = null; }
        if (controller) { try { controller.abort(); } catch (e) { /* ignore */ } controller = null; }
      }
    };
  }

  return { createFeed: createFeed, DEFAULT_SERVER: DEFAULT_SERVER };
});
