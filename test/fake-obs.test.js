'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startFakeObs } = require('./support/fake-obs');
const { ObsWs, EventSub } = require('../overlay/js/obs-ws');

const INPUTS = [
  { inputName: 'Kit Box', inputUuid: 'u1', inputKind: 'browser_source', inputSettings: { local_file: '/tmp/x/kit-box.html', width: 1920, height: 400 } },
  { inputName: 'Mic', inputUuid: 'u2', inputKind: 'coreaudio_input_capture', inputSettings: {} },
];
const SCENES = {
  Main: [{ sceneItemId: 5, sourceName: 'Kit Box', sourceUuid: 'u1', isGroup: false, sceneItemTransform: { sourceWidth: 1920, sourceHeight: 400, scaleX: 1, scaleY: 1 } }],
};

function client(port, password, subs = EventSub.All | EventSub.SceneItemTransformChanged) {
  return new ObsWs({ url: `ws://127.0.0.1:${port}`, password, eventSubscriptions: subs, WebSocketImpl: WebSocket });
}

const waitFor = (ws, type) => new Promise((resolve) => { const off = ws.on(type, (d) => { off(); resolve(d); }); });

test('fake obs: auth, requests and events', async (t) => {
  const obs = await startFakeObs({ password: 'p&ss', inputs: structuredClone(INPUTS), scenes: structuredClone(SCENES) });
  t.after(() => obs.close());

  await t.test('connects with the right password', async () => {
    const a = client(obs.port, 'p&ss');
    const hello = await a.connect();
    assert.equal(hello.rpcVersion, 1);
    const v = await a.call('GetVersion');
    assert.equal(v.rpcVersion, 1);
    a.close();
  });

  await t.test('rejects the wrong password with 4009', async () => {
    const a = client(obs.port, 'nope');
    await assert.rejects(a.connect(), (err) => err.code === 4009);
  });

  await t.test('GetInputList filters by kind', async () => {
    const a = client(obs.port, 'p&ss');
    await a.connect();
    const { inputs } = await a.call('GetInputList', { inputKind: 'browser_source' });
    assert.deepEqual(inputs.map((i) => i.inputUuid), ['u1']);
    a.close();
  });

  await t.test('SetInputSettings merges and notifies other clients', async () => {
    const a = client(obs.port, 'p&ss');
    const b = client(obs.port, 'p&ss');
    await a.connect(); await b.connect();
    const changed = waitFor(b, 'InputSettingsChanged');
    await a.call('SetInputSettings', { inputUuid: 'u1', inputSettings: { kitColor: '#ff0000' } });
    const ev = await changed;
    assert.equal(ev.inputUuid, 'u1');
    assert.equal(ev.inputSettings.kitColor, '#ff0000');
    assert.equal(ev.inputSettings.width, 1920);
    const s = await a.call('GetInputSettings', { inputName: 'Kit Box' });
    assert.equal(s.inputSettings.kitColor, '#ff0000');
    a.close(); b.close();
  });

  await t.test('BroadcastCustomEvent reaches every client', async () => {
    const a = client(obs.port, 'p&ss');
    const b = client(obs.port, 'p&ss');
    await a.connect(); await b.connect();
    const gotA = waitFor(a, 'CustomEvent');
    const gotB = waitFor(b, 'CustomEvent');
    await a.call('BroadcastCustomEvent', { eventData: { type: 'hi', n: 1 } });
    assert.deepEqual(await gotA, { type: 'hi', n: 1 });
    assert.deepEqual(await gotB, { type: 'hi', n: 1 });
    a.close(); b.close();
  });

  await t.test('scene items and transforms', async () => {
    const a = client(obs.port, 'p&ss');
    await a.connect();
    const { sceneItems } = await a.call('GetSceneItemList', { sceneName: 'Main' });
    assert.equal(sceneItems[0].sourceName, 'Kit Box');
    const moved = waitFor(a, 'SceneItemTransformChanged');
    await a.call('SetSceneItemTransform', { sceneName: 'Main', sceneItemId: 5, sceneItemTransform: { scaleX: 0.5 } });
    const ev = await moved;
    assert.equal(ev.sceneItemTransform.scaleX, 0.5);
    const { sceneItemTransform } = await a.call('GetSceneItemTransform', { sceneName: 'Main', sceneItemId: 5 });
    assert.equal(sceneItemTransform.scaleX, 0.5);
    assert.equal(sceneItemTransform.sourceWidth, 1920);
    a.close();
  });

  await t.test('GetInputDefaultSettings returns browser source defaults', async () => {
    const a = client(obs.port, 'p&ss');
    await a.connect();
    const { defaultInputSettings } = await a.call('GetInputDefaultSettings', { inputKind: 'browser_source' });
    assert.equal(defaultInputSettings.width, 800);
    assert.equal(defaultInputSettings.height, 600);
    assert.match(defaultInputSettings.css, /background-color: rgba\(0, 0, 0, 0\)/);
    a.close();
  });

  await t.test('unknown request rejects with 204', async () => {
    const a = client(obs.port, 'p&ss');
    await a.connect();
    await assert.rejects(a.call('Nope'), (err) => err.code === 204);
    a.close();
  });

  await t.test('emit() sends an event to clients', async () => {
    const a = client(obs.port, 'p&ss');
    await a.connect();
    const got = waitFor(a, 'SceneItemSelected');
    obs.emit('SceneItemSelected', { sceneName: 'Main', sceneItemId: 5 });
    assert.deepEqual(await got, { sceneName: 'Main', sceneItemId: 5 });
    a.close();
  });
});
