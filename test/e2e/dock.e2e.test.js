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
