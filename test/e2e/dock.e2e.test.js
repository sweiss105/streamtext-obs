'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { startFakeObs } = require('../support/fake-obs');
const { ObsWs, EventSub } = require('../../overlay/js/obs-ws');

const DEFAULT_CSS = 'body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }';
const DOCK_PATH = path.resolve(__dirname, '..', '..', 'overlay', 'dock.html');
const BOX_PATH = DOCK_PATH.replace(/dock\.html$/, 'captions.html');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeState() {
  return {
    inputs: [
      { inputName: 'Captions', inputUuid: 'c1', inputKind: 'browser_source', inputSettings: { is_local_file: true, local_file: '/Users/steve/Documents/streamtext-obs/overlay/captions.html', width: 1920, height: 200 } },
      { inputName: 'Kit box', inputUuid: 'k1', inputKind: 'browser_source', inputSettings: { is_local_file: true, local_file: '/Users/steve/Documents/streamtext-obs/test-kit/kit-box.html' } },
      { inputName: 'Captions copy', inputUuid: 'c2', inputKind: 'browser_source', inputSettings: { is_local_file: true, local_file: '/Users/steve/Documents/streamtext-obs/overlay/captions.html', css: DEFAULT_CSS + '\n/*sto*/:root{--sto-box:"c1";--sto-pw:"pw";--sto-port:"4455";}', wctcCaptions: { fontSize: 30, rev: 3 } } },
      { inputName: 'Web page', inputUuid: 'w1', inputKind: 'browser_source', inputSettings: { url: 'https://example.com' } },
    ],
    scenes: {
      Main: [
        { sceneItemId: 1, sourceName: 'Captions', sourceUuid: 'c1' },
        { sceneItemId: 2, sourceName: 'Kit box', sourceUuid: 'k1' },
      ],
      Wide: [
        { sceneItemId: 1, sourceName: 'Captions', sourceUuid: 'c1' },
        { sceneItemId: 2, sourceName: 'Lower', sourceUuid: 'g1', isGroup: true },
      ],
      Lower: [{ sceneItemId: 1, sourceName: 'Captions copy', sourceUuid: 'c2' }],
    },
  };
}

// Pages opened in the same context share storage, like OBS's docks do.
async function openDock(context, query = '') {
  const page = await context.newPage();
  await page.setViewportSize({ width: 340, height: 800 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL(DOCK_PATH).href + query);
  return { page, errors };
}

test('caption dock', async (t) => {
  const state = makeState();
  let obs = await startFakeObs({ password: 'pw', ...state });
  const port = obs.port;
  const browser = await chromium.launch();
  const watcher = new ObsWs({ url: `ws://127.0.0.1:${port}`, password: 'pw', eventSubscriptions: EventSub.All, WebSocketImpl: WebSocket });
  await watcher.connect();
  t.after(async () => { watcher.close(); await browser.close(); await obs.close().catch(() => {}); });
  const context = await browser.newContext();
  const { page, errors } = await openDock(context, '?statusStaleMs=500');
  const input = (uuid) => state.inputs.find((i) => i.inputUuid === uuid);

  await t.test('a wrong password is shown plainly', async () => {
    await page.fill('#port', String(port));
    await page.fill('#password', 'nope');
    await page.click('#btn-connect');
    await page.waitForFunction(() => /Wrong password/.test(document.querySelector('#conn-msg').textContent), null, { timeout: 5000 });
  });

  await t.test('connects with the right password and hides it', async () => {
    await page.fill('#password', 'pw');
    await page.click('#btn-connect');
    await page.waitForFunction(() => /Connected/.test(document.querySelector('#conn-msg').textContent), null, { timeout: 5000 });
    assert.equal(await page.inputValue('#password'), '');
  });

  await t.test('lists caption boxes only, with the scenes they are in', async () => {
    await page.waitForFunction(() => document.querySelectorAll('#box-select option[value]:not([value=""])').length === 2, null, { timeout: 5000 });
    const options = await page.$$eval('#box-select option', (os) => os.filter((o) => o.value).map((o) => ({ value: o.value, label: o.textContent })));
    assert.deepEqual(options.map((o) => o.value).sort(), ['c1', 'c2']);
    const c1 = options.find((o) => o.value === 'c1').label;
    assert.match(c1, /Main/);
    assert.match(c1, /Wide/);
    assert.match(options.find((o) => o.value === 'c2').label, /Lower/);
  });

  await t.test('adopts boxes: own marker, default CSS kept, settings added', async () => {
    const end = Date.now() + 5000;
    while (Date.now() < end && !(input('c1').inputSettings.css && input('c2').inputSettings.css.includes('"c2"'))) await sleep(50);
    const c1 = input('c1').inputSettings;
    assert.ok(c1.css.includes(DEFAULT_CSS), 'keeps the default CSS rule');
    assert.ok(c1.css.includes('--sto-box:"c1"'));
    assert.ok(c1.css.includes(`--sto-port:"${port}"`));
    assert.ok(c1.css.includes('--sto-pw:"pw"'));
    assert.equal(typeof c1.wctcCaptions, 'object');
    const c2 = input('c2').inputSettings;
    assert.ok(c2.css.includes('--sto-box:"c2"'), 'duplicate is re-marked with its own UUID');
    assert.ok(!c2.css.includes('--sto-box:"c1"'));
    assert.equal((c2.css.match(/\/\*sto\*\//g) || []).length, 1);
    assert.equal(c2.wctcCaptions.fontSize, 30, 'existing settings are kept');
    assert.equal(input('k1').inputSettings.css, undefined, 'kit box untouched');
  });

  await t.test('shows the selected box status and notices when it stops reporting', async () => {
    await page.evaluate(() => window.STO_DOCK.selectBox('c1'));
    await watcher.call('BroadcastCustomEvent', { eventData: { type: 'caption-status', box: 'c1', loadId: 'L1', state: 'live', source: 'streamtext', event: 'WCTC', width: 1920, height: 200 } });
    await page.waitForFunction(() => document.querySelector('#box-state').dataset.state === 'live', null, { timeout: 3000 });
    await page.waitForFunction(() => document.querySelector('#box-state').dataset.state === 'stale', null, { timeout: 3000 });
    assert.match(await page.textContent('#box-state'), /not connected/i);
  });

  await t.test('reconnects by itself after OBS restarts', async () => {
    await obs.close();
    await page.waitForFunction(() => /Reconnecting/.test(document.querySelector('#conn-msg').textContent), null, { timeout: 5000 });
    obs = await startFakeObs({ password: 'pw', port, ...state });
    await page.waitForFunction(() => /Connected/.test(document.querySelector('#conn-msg').textContent), null, { timeout: 9000 });
  });

  await t.test('adds a caption box to the current scene and selects it', async () => {
    await page.waitForFunction(() => !document.querySelector('#btn-add').disabled, null, { timeout: 5000 });
    await page.click('#btn-add');
    await page.waitForFunction(() => {
      const d = window.STO_DOCK.current();
      return d && d.inputName === 'Captions 2';
    }, null, { timeout: 5000 });
    const created = state.inputs.find((i) => i.inputName === 'Captions 2');
    assert.ok(created);
    assert.equal(created.inputSettings.local_file, BOX_PATH);
    assert.equal(created.inputSettings.is_local_file, true);
    assert.equal(created.inputSettings.width, 1920);
    assert.equal(created.inputSettings.height, 200);
    assert.ok(state.scenes.Main.some((it) => it.sourceUuid === created.inputUuid));
    const end = Date.now() + 3000;
    while (Date.now() < end && !(created.inputSettings.css || '').includes(created.inputUuid)) await sleep(50);
    assert.ok(created.inputSettings.css.includes(`--sto-box:"${created.inputUuid}"`));
    assert.equal(created.inputSettings.wctcCaptions.fontSize, 48);
  });

  await t.test('remembers the connection and connects on the next load', async () => {
    const again = await openDock(context);
    await again.page.waitForFunction(() => /Connected/.test(document.querySelector('#conn-msg').textContent), null, { timeout: 5000 });
    assert.deepEqual(again.errors, []);
    await again.page.close();
  });

  assert.deepEqual(errors, []);
});

test('caption dock served over http cannot add boxes', async (t) => {
  const browser = await chromium.launch();
  const { startMockServer } = require('../../mock/server');
  const mock = await startMockServer();
  t.after(async () => { await browser.close(); await mock.close(); });
  const page = await browser.newPage();
  await page.goto(`${mock.url}/overlay/dock.html`);
  assert.equal(await page.$eval('#btn-add', (b) => b.disabled), true);
  assert.match(await page.textContent('#box-msg'), /file/i);
});

test('caption dock style editor', async (t) => {
  const state = {
    inputs: [
      { inputName: 'Lower third', inputUuid: 'c1', inputKind: 'browser_source', inputSettings: { local_file: '/x/overlay/captions.html', wctcCaptions: { event: 'WCTC', fontSize: 48, rev: 1 } } },
      { inputName: 'Full screen', inputUuid: 'c2', inputKind: 'browser_source', inputSettings: { local_file: '/x/overlay/captions.html', wctcCaptions: { event: 'GRAD', fontSize: 30, color: '#00ff00', bgOn: true, rev: 2 } } },
    ],
    scenes: { Main: [{ sceneItemId: 1, sourceName: 'Lower third', sourceUuid: 'c1' }, { sceneItemId: 2, sourceName: 'Full screen', sourceUuid: 'c2' }] },
  };
  const obs = await startFakeObs(state);
  const browser = await chromium.launch();
  const watcher = new ObsWs({ url: `ws://127.0.0.1:${obs.port}`, eventSubscriptions: EventSub.All, WebSocketImpl: WebSocket });
  await watcher.connect();
  const styles = [];
  watcher.on('CustomEvent', (d) => { if (d.type === 'caption-style') styles.push(d); });
  t.after(async () => { watcher.close(); await browser.close(); await obs.close(); });
  const context = await browser.newContext();
  const { page, errors } = await openDock(context);
  const settingsWrites = () => obs.state.requests.filter((r) => r.type === 'SetInputSettings' && r.data.inputSettings.wctcCaptions && !r.data.inputSettings.css);
  const set = async (id, value) => { await page.fill(id, String(value)); };

  await page.fill('#port', String(obs.port));
  await page.click('#btn-connect');
  await page.waitForFunction(() => window.STO_DOCK.current() && !document.querySelector('#editor fieldset').disabled, null, { timeout: 5000 });
  await page.evaluate(() => window.STO_DOCK.selectBox('c1'));
  await sleep(400);

  await t.test('changes are saved once, after a short pause, and sent to the box', async () => {
    const before = settingsWrites().length;
    assert.equal(await page.inputValue('#s-fontSize'), '48');
    await set('#s-fontSize', 64);
    await set('#s-color', '#ff0000');
    await sleep(500);
    const writes = settingsWrites().slice(before);
    assert.equal(writes.length, 1);
    const s = writes[0].data.inputSettings.wctcCaptions;
    assert.equal(writes[0].data.inputUuid, 'c1');
    assert.equal(s.fontSize, 64);
    assert.equal(s.color, '#ff0000');
    assert.ok(s.rev > 1);
    const ev = styles[styles.length - 1];
    assert.equal(ev.box, 'c1');
    assert.equal(ev.settings.fontSize, 64);
    assert.equal(ev.settings.rev, s.rev);
  });

  await t.test('typing a size saves the finished number, not each digit', async () => {
    const before = settingsWrites().length;
    await page.fill('#s-fontSize', '');
    await page.type('#s-fontSize', '56', { delay: 250 });
    await sleep(1200);
    const sizes = settingsWrites().slice(before).map((w) => w.data.inputSettings.wctcCaptions.fontSize);
    assert.deepEqual(sizes, [56]);
  });

  await t.test('switching boxes shows that box and sends nothing', async () => {
    const before = settingsWrites().length;
    await page.selectOption('#box-select', 'c2');
    assert.equal(await page.inputValue('#s-fontSize'), '30');
    assert.equal(await page.inputValue('#s-event'), 'GRAD');
    assert.equal(await page.inputValue('#s-color'), '#00ff00');
    assert.equal(await page.isChecked('#s-bgOn'), true);
    await sleep(400);
    assert.equal(settingsWrites().length, before);
  });

  await t.test('copy style from another box keeps this box\'s event', async () => {
    await page.selectOption('#copy-from', 'c1');
    await page.click('#btn-copy');
    await sleep(400);
    const s = obs.state.inputs.find((i) => i.inputUuid === 'c2').inputSettings.wctcCaptions;
    assert.equal(s.fontSize, 56);
    assert.equal(s.color, '#ff0000');
    assert.equal(s.bgOn, false);
    assert.equal(s.event, 'GRAD');
    assert.equal(await page.inputValue('#s-fontSize'), '56');
  });

  await t.test('the sample text switch sets source demo and marks the box', async () => {
    assert.equal(await page.isChecked('#s-source-live'), true);
    await page.check('#s-source-demo');
    await sleep(400);
    assert.equal(obs.state.inputs.find((i) => i.inputUuid === 'c2').inputSettings.wctcCaptions.source, 'demo');
    assert.ok(await page.isVisible('#s-practiceClosed'));
    assert.ok(!(await page.isVisible('#s-event')), 'no event name while on sample text');
    const label = await page.$eval('#box-select option[value="c2"]', (o) => o.textContent);
    assert.match(label, /sample text/i);
  });

  await t.test('"use for every box" switches all boxes, keeping their styles', async () => {
    await page.click('#btn-source-all');
    await sleep(400);
    const c1 = obs.state.inputs.find((i) => i.inputUuid === 'c1').inputSettings.wctcCaptions;
    assert.equal(c1.source, 'demo');
    assert.equal(c1.event, 'WCTC');
    assert.equal(c1.color, '#ff0000');
    assert.match(await page.$eval('#box-select option[value="c1"]', (o) => o.textContent), /sample text/i);
    await page.check('#s-source-live');
    await page.click('#btn-source-all');
    await sleep(400);
    assert.equal(obs.state.inputs.find((i) => i.inputUuid === 'c1').inputSettings.wctcCaptions.source, 'streamtext');
    assert.equal(obs.state.inputs.find((i) => i.inputUuid === 'c2').inputSettings.wctcCaptions.source, 'streamtext');
  });

  await t.test('background opacity is a percentage', async () => {
    await page.fill('#s-bgOpacity', '25');
    await sleep(400);
    assert.equal(obs.state.inputs.find((i) => i.inputUuid === 'c2').inputSettings.wctcCaptions.bgOpacity, 0.25);
  });

  assert.deepEqual(errors, []);
});

test('dock and caption box together: a style change shows on the box', async (t) => {
  const { startMockServer } = require('../../mock/server');
  const mock = await startMockServer({ wordsPerSecond: 10 });
  const state = {
    inputs: [{ inputName: 'Captions', inputUuid: 'c1', inputKind: 'browser_source', inputSettings: { local_file: '/x/overlay/captions.html', wctcCaptions: { server: mock.url, event: 'WCTC', bgOn: true } } }],
    scenes: { Main: [{ sceneItemId: 1, sourceName: 'Captions', sourceUuid: 'c1' }] },
  };
  const obs = await startFakeObs(state);
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await obs.close(); await mock.close(); });
  const context = await browser.newContext();
  const box = await context.newPage();
  await box.setViewportSize({ width: 1280, height: 200 });
  await box.goto(`${mock.url}/overlay/captions.html?box=c1&port=${obs.port}`);
  const dock = await context.newPage();
  await dock.setViewportSize({ width: 340, height: 1100 });
  await dock.goto(`${mock.url}/overlay/dock.html`);
  await dock.fill('#port', String(obs.port));
  await dock.click('#btn-connect');
  await dock.waitForFunction(() => !document.querySelector('#editor fieldset').disabled, null, { timeout: 5000 });
  await dock.waitForFunction(() => document.querySelector('#box-state').dataset.state === 'live', null, { timeout: 8000 });
  await dock.fill('#s-fontSize', '72');
  await box.waitForFunction(() => getComputedStyle(document.querySelector('#text')).fontSize === '72px', null, { timeout: 3000 });
  // Switch to sample text: the box rolls practice captions and the dock warns.
  await dock.check('#s-source-demo');
  await dock.waitForFunction(() => document.querySelector('#box-state').dataset.state === 'sample', null, { timeout: 8000 });
  assert.match(await dock.textContent('#box-state'), /sample text.*not live/i);
  await box.waitForFunction(() => getComputedStyle(document.querySelector('#box')).opacity === '1', null, { timeout: 8000 });
  if (process.env.DOCK_SCREENSHOT) await dock.screenshot({ path: process.env.DOCK_SCREENSHOT, fullPage: true });
});

test('caption dock follows the canvas', async (t) => {
  const tf = (w, h) => ({ sourceWidth: w, sourceHeight: h, width: w, height: h, scaleX: 1, scaleY: 1, positionX: 0, positionY: 880, boundsType: 'OBS_BOUNDS_NONE', boundsWidth: 0, boundsHeight: 0 });
  const state = {
    inputs: [
      { inputName: 'Lower third', inputUuid: 'c1', inputKind: 'browser_source', inputSettings: { local_file: '/x/overlay/captions.html', width: 1920, height: 200, wctcCaptions: { rev: 1 } } },
      { inputName: 'Full screen', inputUuid: 'c2', inputKind: 'browser_source', inputSettings: { local_file: '/x/overlay/captions.html', width: 1920, height: 1080, wctcCaptions: { rev: 1 } } },
      { inputName: 'Camera', inputUuid: 'cam', inputKind: 'av_capture_input', inputSettings: {} },
    ],
    scenes: {
      Main: [
        { sceneItemId: 1, sourceName: 'Lower third', sourceUuid: 'c1', sceneItemTransform: tf(1920, 200) },
        { sceneItemId: 2, sourceName: 'Full screen', sourceUuid: 'c2', sceneItemTransform: tf(1920, 1080) },
        { sceneItemId: 3, sourceName: 'Camera', sourceUuid: 'cam', sceneItemTransform: tf(1920, 1080) },
      ],
      Wide: [{ sceneItemId: 1, sourceName: 'Lower third', sourceUuid: 'c1', sceneItemTransform: tf(1920, 200) }],
      'Captions scene': [{ sceneItemId: 1, sourceName: 'Lower third', sourceUuid: 'c1', sceneItemTransform: tf(1920, 200) }],
      Show: [{ sceneItemId: 5, sourceName: 'Captions scene', sourceUuid: 's1', sourceType: 'OBS_SOURCE_TYPE_SCENE', sceneItemTransform: tf(1920, 1080) }],
    },
  };
  const obs = await startFakeObs(state);
  const browser = await chromium.launch();
  const watcher = new ObsWs({ url: `ws://127.0.0.1:${obs.port}`, eventSubscriptions: EventSub.All, WebSocketImpl: WebSocket });
  await watcher.connect();
  t.after(async () => { watcher.close(); await browser.close(); await obs.close(); });
  const context = await browser.newContext();
  const { page, errors } = await openDock(context);
  const current = () => page.evaluate(() => (window.STO_DOCK.current() || {}).inputUuid);
  const c1 = () => state.inputs[0].inputSettings;
  const item = (scene, id) => state.scenes[scene].find((i) => i.sceneItemId === id).sceneItemTransform;
  const waitFor = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return; await sleep(50); } assert.fail('timed out'); };

  await page.fill('#port', String(obs.port));
  await page.click('#btn-connect');
  await page.waitForFunction(() => window.STO_DOCK.boxes().length === 2, null, { timeout: 5000 });

  await t.test('selecting a caption box on the canvas selects it in the dock', async () => {
    obs.emit('SceneItemSelected', { sceneName: 'Main', sceneItemId: 2 });
    await waitFor(async () => (await current()) === 'c2');
    obs.emit('SceneItemSelected', { sceneName: 'Main', sceneItemId: 3 });
    await sleep(300);
    assert.equal(await current(), 'c2', 'a camera leaves the picker alone');
  });

  await t.test('selecting a nested scene holding one box selects it, with a hint', async () => {
    obs.emit('SceneItemSelected', { sceneName: 'Show', sceneItemId: 5 });
    await waitFor(async () => (await current()) === 'c1');
    assert.match(await page.textContent('#canvas-msg'), /resize the box inside the scene “Captions scene”/);
  });

  await t.test('a box used in several scenes says so', async () => {
    assert.match(await page.textContent('#shared-note'), /Used in 3 scenes: its size changes everywhere/);
  });

  await t.test('stretching a box turns into a real size at scale 1', async () => {
    await watcher.call('SetSceneItemTransform', { sceneName: 'Main', sceneItemId: 1, sceneItemTransform: { scaleX: 0.5, scaleY: 1.5 } });
    await waitFor(() => c1().width === 960 && item('Main', 1).scaleX === 1);
    assert.equal(c1().height, 300);
    assert.equal(item('Main', 1).scaleY, 1);
    assert.equal(item('Main', 1).boundsType, 'OBS_BOUNDS_NONE');
  });

  await t.test('a bounding box becomes the real size', async () => {
    Object.assign(item('Main', 1), { sourceWidth: 960, sourceHeight: 300 });
    await watcher.call('SetSceneItemTransform', { sceneName: 'Main', sceneItemId: 1, sceneItemTransform: { boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: 1200, boundsHeight: 180 } });
    await waitFor(() => c1().width === 1200 && item('Main', 1).boundsType === 'OBS_BOUNDS_NONE');
    assert.equal(c1().height, 180);
  });

  await t.test('with re-wrap turned off, nothing changes', async () => {
    await page.uncheck('#rewrap');
    Object.assign(item('Main', 1), { sourceWidth: 1200, sourceHeight: 180 });
    await watcher.call('SetSceneItemTransform', { sceneName: 'Main', sceneItemId: 1, sceneItemTransform: { scaleX: 2, scaleY: 2 } });
    await sleep(900);
    assert.equal(c1().width, 1200);
    assert.equal(item('Main', 1).scaleX, 2);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('wctcDock')).rewrap), false);
  });

  assert.deepEqual(errors, []);
});
