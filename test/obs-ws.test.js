'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObsWs, EventSub } = require('../overlay/js/obs-ws');
const { obsAuth } = require('../overlay/js/sha256');

// In-memory stand-in for the browser WebSocket API.
function makeFakeSocketClass() {
  const instances = [];
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.sent = [];
      this.readyState = 0;
      instances.push(this);
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); }, 0);
    }
    send(text) { this.sent.push(JSON.parse(text)); }
    close(code = 1000, reason = '') { this.serverClose(code, reason); }
    serverSend(obj) { this.onmessage && this.onmessage({ data: JSON.stringify(obj) }); }
    serverClose(code, reason = '') {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose && this.onclose({ code, reason });
    }
    serverError() { this.onerror && this.onerror({}); this.serverClose(1006); }
    lastSent() { return this.sent[this.sent.length - 1]; }
  }
  return { FakeSocket, instances };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function connected(opts = {}) {
  const { FakeSocket, instances } = makeFakeSocketClass();
  const ws = new ObsWs({ WebSocketImpl: FakeSocket, ...opts });
  const p = ws.connect();
  await tick();
  const sock = instances[0];
  sock.serverSend({ op: 0, d: { obsWebSocketVersion: '5.5.4', rpcVersion: 1 } });
  sock.serverSend({ op: 2, d: { negotiatedRpcVersion: 1 } });
  await p;
  return { ws, sock };
}

test('EventSub has the protocol values', () => {
  assert.equal(EventSub.All, 2047);
  assert.equal(EventSub.Inputs, 8);
  assert.equal(EventSub.SceneItemTransformChanged, 1 << 19);
});

test('identifies without auth', async () => {
  const { FakeSocket, instances } = makeFakeSocketClass();
  const ws = new ObsWs({ WebSocketImpl: FakeSocket, eventSubscriptions: 9 });
  const p = ws.connect();
  await tick();
  const sock = instances[0];
  assert.equal(sock.url, 'ws://127.0.0.1:4455');
  sock.serverSend({ op: 0, d: { obsWebSocketVersion: '5.5.4', rpcVersion: 1 } });
  assert.deepEqual(sock.lastSent(), { op: 1, d: { rpcVersion: 1, eventSubscriptions: 9 } });
  sock.serverSend({ op: 2, d: { negotiatedRpcVersion: 1 } });
  assert.deepEqual(await p, { obsWebSocketVersion: '5.5.4', rpcVersion: 1 });
});

test('identifies with auth', async () => {
  const { FakeSocket, instances } = makeFakeSocketClass();
  const ws = new ObsWs({ WebSocketImpl: FakeSocket, password: 'pw' });
  const p = ws.connect();
  await tick();
  const sock = instances[0];
  sock.serverSend({ op: 0, d: { obsWebSocketVersion: '5.5.4', rpcVersion: 1, authentication: { challenge: 'c', salt: 's' } } });
  assert.equal(sock.lastSent().d.authentication, obsAuth('pw', 's', 'c'));
  assert.equal(sock.lastSent().d.eventSubscriptions, EventSub.All);
  sock.serverSend({ op: 2, d: { negotiatedRpcVersion: 1 } });
  await p;
});

test('rejects on auth failure with the close code', async () => {
  const { FakeSocket, instances } = makeFakeSocketClass();
  const ws = new ObsWs({ WebSocketImpl: FakeSocket, password: 'bad' });
  const p = ws.connect();
  await tick();
  instances[0].serverSend({ op: 0, d: { rpcVersion: 1, authentication: { challenge: 'c', salt: 's' } } });
  instances[0].serverClose(4009, 'Authentication failed.');
  await assert.rejects(p, (err) => err.code === 4009);
});

test('rejects on socket error with code 0', async () => {
  const { FakeSocket, instances } = makeFakeSocketClass();
  const ws = new ObsWs({ WebSocketImpl: FakeSocket });
  const p = ws.connect();
  await tick();
  instances[0].serverError();
  await assert.rejects(p, (err) => err.code === 0 && /Could not reach OBS WebSocket server/.test(err.message));
});

test('call resolves with responseData', async () => {
  const { ws, sock } = await connected();
  const p = ws.call('GetVersion');
  const req = sock.lastSent();
  assert.equal(req.op, 6);
  assert.equal(req.d.requestType, 'GetVersion');
  assert.equal(typeof req.d.requestId, 'string');
  sock.serverSend({ op: 7, d: { requestType: 'GetVersion', requestId: req.d.requestId, requestStatus: { result: true, code: 100 }, responseData: { obsVersion: '33.0.3' } } });
  assert.deepEqual(await p, { obsVersion: '33.0.3' });
});

test('call resolves with {} when there is no responseData', async () => {
  const { ws, sock } = await connected();
  const p = ws.call('SetInputSettings', { inputUuid: 'u' });
  assert.deepEqual(sock.lastSent().d.requestData, { inputUuid: 'u' });
  sock.serverSend({ op: 7, d: { requestId: sock.lastSent().d.requestId, requestStatus: { result: true, code: 100 } } });
  assert.deepEqual(await p, {});
});

test('call rejects with comment and code', async () => {
  const { ws, sock } = await connected();
  const p = ws.call('GetInputSettings', { inputName: 'x' });
  sock.serverSend({ op: 7, d: { requestId: sock.lastSent().d.requestId, requestStatus: { result: false, code: 600, comment: 'No source' } } });
  await assert.rejects(p, (err) => err.code === 600 && err.message === 'No source');
});

test('dispatches events by type and unsubscribe stops delivery', async () => {
  const { ws, sock } = await connected();
  const got = [];
  const off = ws.on('CustomEvent', (d) => got.push(d));
  ws.on('InputSettingsChanged', () => got.push('other'));
  sock.serverSend({ op: 5, d: { eventType: 'CustomEvent', eventIntent: 1, eventData: { n: 1 } } });
  off();
  sock.serverSend({ op: 5, d: { eventType: 'CustomEvent', eventIntent: 1, eventData: { n: 2 } } });
  assert.deepEqual(got, [{ n: 1 }]);
});

test('close event fires and pending calls are rejected when the server drops', async () => {
  const { ws, sock } = await connected();
  let closeInfo = null;
  ws.on('close', (info) => { closeInfo = info; });
  const p = ws.call('GetVersion');
  sock.serverClose(1006);
  await assert.rejects(p, /Connection closed/);
  assert.equal(closeInfo.code, 1006);
});

test('close() rejects pending calls', async () => {
  const { ws } = await connected();
  const p = ws.call('GetVersion');
  ws.close();
  await assert.rejects(p, /Connection closed/);
});
