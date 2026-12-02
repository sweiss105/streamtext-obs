// Minimal obs-websocket v5 client (rpcVersion 1).
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.STO = root.STO || {}; Object.assign(root.STO, api); }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var obsAuth = (root && root.STO && root.STO.obsAuth) ||
    (typeof require === 'function' ? require('./sha256').obsAuth : null);

  var EventSub = {
    General: 1, Config: 2, Scenes: 4, Inputs: 8, Transitions: 16, Filters: 32,
    Outputs: 64, SceneItems: 128, MediaInputs: 256, Vendors: 512, Ui: 1024,
    All: 2047, SceneItemTransformChanged: 1 << 19
  };

  var OP = { Hello: 0, Identify: 1, Identified: 2, Event: 5, Request: 6, RequestResponse: 7 };

  function makeError(message, code) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function ObsWs(opts) {
    opts = opts || {};
    this.url = opts.url || 'ws://127.0.0.1:4455';
    this.password = opts.password || '';
    this.eventSubscriptions = opts.eventSubscriptions == null ? EventSub.All : opts.eventSubscriptions;
    this.WebSocketImpl = opts.WebSocketImpl || root.WebSocket;
    this.socket = null;
    this.identified = false;
    this.nextId = 1;
    this.pending = {};
    this.handlers = {};
  }

  ObsWs.prototype.connect = function () {
    var self = this;
    return new Promise(function (resolve, reject) {
      var hello = null;
      var settled = false;
      var sawError = false;
      var sock;
      try {
        sock = new self.WebSocketImpl(self.url);
      } catch (e) {
        reject(makeError('Could not reach OBS WebSocket server', 0));
        return;
      }
      self.socket = sock;

      sock.onerror = function () { sawError = true; };

      sock.onmessage = function (ev) {
        var msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        var d = msg.d || {};
        if (msg.op === OP.Hello) {
          hello = d;
          var identify = { rpcVersion: 1 };
          if (d.authentication) {
            identify.authentication = obsAuth(self.password, d.authentication.salt, d.authentication.challenge);
          }
          identify.eventSubscriptions = self.eventSubscriptions;
          sock.send(JSON.stringify({ op: OP.Identify, d: identify }));
        } else if (msg.op === OP.Identified) {
          self.identified = true;
          settled = true;
          resolve({ obsWebSocketVersion: hello && hello.obsWebSocketVersion, rpcVersion: hello && hello.rpcVersion });
        } else if (msg.op === OP.Event) {
          self._emit(d.eventType, d.eventData || {});
        } else if (msg.op === OP.RequestResponse) {
          var p = self.pending[d.requestId];
          if (!p) return;
          delete self.pending[d.requestId];
          var status = d.requestStatus || {};
          if (status.result) p.resolve(d.responseData || {});
          else p.reject(makeError(status.comment || 'Request failed', status.code));
        }
      };

      sock.onclose = function (ev) {
        var code = ev && ev.code;
        var reason = (ev && ev.reason) || '';
        self.identified = false;
        self._rejectPending();
        if (!settled) {
          settled = true;
          if (sawError && !hello) reject(makeError('Could not reach OBS WebSocket server', 0));
          else reject(makeError(reason || 'Connection closed before OBS accepted it', code));
          return;
        }
        self._emit('close', { code: code, reason: reason });
      };
    });
  };

  ObsWs.prototype.call = function (requestType, requestData) {
    var self = this;
    if (!self.socket || !self.identified) return Promise.reject(makeError('Not connected', -1));
    var requestId = String(self.nextId++);
    return new Promise(function (resolve, reject) {
      self.pending[requestId] = { resolve: resolve, reject: reject };
      var d = { requestType: requestType, requestId: requestId };
      if (requestData !== undefined) d.requestData = requestData;
      self.socket.send(JSON.stringify({ op: OP.Request, d: d }));
    });
  };

  ObsWs.prototype.on = function (eventType, handler) {
    var list = this.handlers[eventType] || (this.handlers[eventType] = []);
    list.push(handler);
    return function () {
      var i = list.indexOf(handler);
      if (i >= 0) list.splice(i, 1);
    };
  };

  ObsWs.prototype.close = function () {
    this._rejectPending();
    if (this.socket) this.socket.close();
  };

  ObsWs.prototype._emit = function (eventType, data) {
    var list = (this.handlers[eventType] || []).slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](data); } catch (e) { if (root.console) root.console.error(e); }
    }
  };

  ObsWs.prototype._rejectPending = function () {
    var pending = this.pending;
    this.pending = {};
    Object.keys(pending).forEach(function (id) { pending[id].reject(makeError('Connection closed', -1)); });
  };

  return { ObsWs: ObsWs, EventSub: EventSub };
});
