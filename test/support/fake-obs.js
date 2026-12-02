'use strict';
// A small fake obs-websocket v5 server for tests. Implements just enough of
// RFC 6455 (text frames, close, ping) and the requests the test kit uses.
const http = require('node:http');
const crypto = require('node:crypto');
const { obsAuth } = require('../../overlay/js/sha256');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const EVENT_CATEGORY = {
  CustomEvent: 1,
  InputSettingsChanged: 8,
  InputCreated: 8,
  InputRemoved: 8,
  InputNameChanged: 8,
  SceneItemCreated: 128,
  SceneItemRemoved: 128,
  SceneItemSelected: 128,
  SceneItemTransformChanged: 1 << 19,
};

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) header = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | opcode; header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x80 | opcode; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([header, payload]);
}

class Conn {
  constructor(socket, server) {
    this.socket = socket;
    this.server = server;
    this.buf = Buffer.alloc(0);
    this.identified = false;
    this.subs = 0;
    this.closed = false;
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => { this.closed = true; server.conns.delete(this); });
    socket.on('error', () => {});
  }

  sendJson(obj) {
    if (this.closed) return;
    this.socket.write(encodeFrame(1, Buffer.from(JSON.stringify(obj))));
  }

  close(code, reason = '') {
    if (this.closed) return;
    const payload = Buffer.alloc(2 + Buffer.byteLength(reason));
    payload.writeUInt16BE(code, 0);
    payload.write(reason, 2);
    this.socket.write(encodeFrame(8, payload));
    this.closed = true;
    this.socket.end();
  }

  onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      if (this.buf.length < 2) return;
      const opcode = this.buf[0] & 0x0f;
      const masked = (this.buf[1] & 0x80) !== 0;
      let len = this.buf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      const maskLen = masked ? 4 : 0;
      if (this.buf.length < off + maskLen + len) return;
      const mask = masked ? this.buf.subarray(off, off + 4) : null;
      const payload = Buffer.from(this.buf.subarray(off + maskLen, off + maskLen + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      this.buf = this.buf.subarray(off + maskLen + len);
      if (opcode === 1) this.onMessage(payload.toString('utf8'));
      else if (opcode === 8) { if (!this.closed) { this.socket.write(encodeFrame(8, payload.subarray(0, 2))); this.closed = true; this.socket.end(); } return; }
      else if (opcode === 9) this.socket.write(encodeFrame(10, payload));
    }
  }

  onMessage(text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    const d = msg.d || {};
    if (msg.op === 1) {
      if (this.server.password) {
        const expected = obsAuth(this.server.password, this.server.salt, this.challenge);
        if (d.authentication !== expected) { this.close(4009, 'Authentication failed.'); return; }
      }
      this.identified = true;
      this.subs = d.eventSubscriptions == null ? 2047 : d.eventSubscriptions;
      this.sendJson({ op: 2, d: { negotiatedRpcVersion: 1 } });
    } else if (msg.op === 6 && this.identified) {
      const { requestType, requestId, requestData } = d;
      let responseData;
      let status = { result: true, code: 100 };
      try {
        responseData = this.server.handle(requestType, requestData || {}, this);
      } catch (err) {
        status = { result: false, code: err.code || 600, comment: err.message };
      }
      const out = { requestType, requestId, requestStatus: status };
      if (status.result && responseData !== undefined) out.responseData = responseData;
      this.sendJson({ op: 7, d: out });
    }
  }
}

function fail(message, code) { const e = new Error(message); e.code = code; throw e; }

class FakeObs {
  constructor({ password = '', inputs = [], scenes = {} }) {
    // Pass the same inputs/scenes objects to a restarted server to keep state.
    this.password = password;
    this.salt = 'fake-salt';
    this.state = { inputs, scenes, requests: [] };
    this.conns = new Set();
  }

  findInput(data) {
    const input = this.state.inputs.find((i) => (data.inputUuid && i.inputUuid === data.inputUuid) || (data.inputName && i.inputName === data.inputName));
    if (!input) fail('No source was found by the name or UUID', 600);
    return input;
  }

  findItem(data) {
    const items = this.state.scenes[data.sceneName];
    if (!items) fail('No scene or group was found', 600);
    const item = items.find((it) => it.sceneItemId === data.sceneItemId);
    if (!item) fail('No scene item was found', 600);
    return item;
  }

  emit(eventType, eventData) {
    const category = EVENT_CATEGORY[eventType] || 0;
    for (const c of this.conns) {
      if (c.identified && (category === 0 || (c.subs & category))) {
        c.sendJson({ op: 5, d: { eventType, eventIntent: category, eventData } });
      }
    }
  }

  handle(type, data) {
    this.state.requests.push({ type, data });
    switch (type) {
      case 'GetVersion':
        return { obsVersion: '33.0.3-fake', obsWebSocketVersion: '5.5.4-fake', rpcVersion: 1, platform: 'test' };
      case 'GetInputList':
        return { inputs: this.state.inputs.filter((i) => !data.inputKind || i.inputKind === data.inputKind).map((i) => ({ inputName: i.inputName, inputUuid: i.inputUuid, inputKind: i.inputKind })) };
      case 'GetInputDefaultSettings':
        if (data.inputKind !== 'browser_source') fail('Unknown input kind', 605);
        return { defaultInputSettings: { width: 800, height: 600, fps: 30, is_local_file: false, url: 'https://obsproject.com/browser-source', css: 'body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }', shutdown: false, restart_when_active: false } };
      case 'GetSceneList': {
        // Groups live in state.scenes too; they are the ones some item marks isGroup.
        const groups = new Set();
        Object.values(this.state.scenes).forEach((items) => items.forEach((it) => { if (it.isGroup) groups.add(it.sourceName); }));
        const names = Object.keys(this.state.scenes).filter((n) => !groups.has(n));
        return { currentProgramSceneName: names[0] || null, currentPreviewSceneName: null, scenes: names.map((n, i) => ({ sceneName: n, sceneIndex: names.length - 1 - i })) };
      }
      case 'RemoveInput': {
        const i = this.findInput(data);
        this.state.inputs.splice(this.state.inputs.indexOf(i), 1);
        Object.keys(this.state.scenes).forEach((k) => { this.state.scenes[k] = this.state.scenes[k].filter((it) => it.sourceUuid !== i.inputUuid); });
        this.emit('InputRemoved', { inputName: i.inputName, inputUuid: i.inputUuid });
        return undefined;
      }
      case 'GetCurrentProgramScene':
        return { sceneName: Object.keys(this.state.scenes)[0] || null, currentProgramSceneName: Object.keys(this.state.scenes)[0] || null };
      case 'GetCurrentPreviewScene':
        fail('Studio mode is not active.', 506);
        break;
      case 'CreateInput': {
        const uuid = 'created-' + (this.state.inputs.length + 1);
        this.state.inputs.push({ inputName: data.inputName, inputUuid: uuid, inputKind: data.inputKind, inputSettings: { ...(data.inputSettings || {}) } });
        const items = this.state.scenes[data.sceneName] || (this.state.scenes[data.sceneName] = []);
        const id = 100 + items.length;
        items.push({ sceneItemId: id, sourceName: data.inputName, sourceUuid: uuid, isGroup: false, sceneItemTransform: { sourceWidth: (data.inputSettings || {}).width || 800, sourceHeight: (data.inputSettings || {}).height || 600, scaleX: 1, scaleY: 1, boundsType: 'OBS_BOUNDS_NONE' } });
        this.emit('InputCreated', { inputName: data.inputName, inputUuid: uuid, inputKind: data.inputKind, inputSettings: { ...(data.inputSettings || {}) } });
        return { inputUuid: uuid, sceneItemId: id };
      }
      case 'GetInputSettings': {
        const i = this.findInput(data);
        return { inputSettings: structuredClone(i.inputSettings), inputKind: i.inputKind };
      }
      case 'SetInputSettings': {
        const i = this.findInput(data);
        i.inputSettings = data.overlay === false ? { ...data.inputSettings } : { ...i.inputSettings, ...data.inputSettings };
        this.emit('InputSettingsChanged', { inputName: i.inputName, inputUuid: i.inputUuid, inputSettings: structuredClone(i.inputSettings) });
        return undefined;
      }
      case 'BroadcastCustomEvent':
        this.emit('CustomEvent', data.eventData || {});
        return undefined;
      case 'GetSceneItemList':
      case 'GetGroupSceneItemList': {
        const items = this.state.scenes[data.sceneName];
        if (!items) fail('No scene or group was found', 600);
        return { sceneItems: items.map((it) => ({ sceneItemId: it.sceneItemId, sourceName: it.sourceName, sourceUuid: it.sourceUuid, isGroup: !!it.isGroup, sourceType: it.sourceType || 'OBS_SOURCE_TYPE_INPUT', inputKind: it.inputKind || null })) };
      }
      case 'GetSceneItemTransform':
        return { sceneItemTransform: structuredClone(this.findItem(data).sceneItemTransform) };
      case 'SetSceneItemTransform': {
        const it = this.findItem(data);
        it.sceneItemTransform = { ...it.sceneItemTransform, ...data.sceneItemTransform };
        this.emit('SceneItemTransformChanged', { sceneName: data.sceneName, sceneItemId: it.sceneItemId, sceneItemTransform: structuredClone(it.sceneItemTransform) });
        return undefined;
      }
      default:
        fail('Unknown request', 204);
    }
  }
}

function startFakeObs(opts = {}) {
  const fake = new FakeObs(opts);
  const server = http.createServer((req, res) => { res.writeHead(426); res.end(); });
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    const conn = new Conn(socket, fake);
    fake.conns.add(conn);
    conn.challenge = crypto.randomBytes(8).toString('hex');
    const hello = { obsWebSocketVersion: '5.5.4-fake', rpcVersion: 1 };
    if (fake.password) hello.authentication = { challenge: conn.challenge, salt: fake.salt };
    conn.sendJson({ op: 0, d: hello });
  });
  return new Promise((resolve) => {
    server.listen(opts.port || 0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        state: fake.state,
        emit: (type, data) => fake.emit(type, data),
        close: () => new Promise((r) => { for (const c of fake.conns) c.socket.destroy(); server.close(() => r()); }),
      });
    });
  });
}

module.exports = { startFakeObs };
