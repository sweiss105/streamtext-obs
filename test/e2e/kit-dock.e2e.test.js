'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { startFakeObs } = require('../support/fake-obs');
const { ObsWs, EventSub } = require('../../overlay/js/obs-ws');

const DOCK_FILE = path.join(__dirname, '..', '..', 'test-kit', 'kit-dock.html');
const BOX_PATH = '/tmp/x/kit-box.html';

function fixture() {
  return {
    password: 'pw',
    inputs: [{ inputName: 'Kit Box', inputUuid: 'u1', inputKind: 'browser_source', inputSettings: { is_local_file: true, local_file: BOX_PATH, width: 1920, height: 200 } }],
    scenes: { Main: [{ sceneItemId: 5, sourceName: 'Kit Box', sourceUuid: 'u1', isGroup: false, sceneItemTransform: { sourceWidth: 1920, sourceHeight: 200, scaleX: 1, scaleY: 1, boundsType: 'OBS_BOUNDS_NONE' } }] },
  };
}

async function setup(t) {
  const obs = await startFakeObs(fixture());
  const ws = new ObsWs({ url: `ws://127.0.0.1:${obs.port}`, password: 'pw', eventSubscriptions: EventSub.All, WebSocketImpl: WebSocket });
  await ws.connect();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 360, height: 1400 } });
  t.after(async () => { await browser.close(); ws.close(); await obs.close(); });
  await page.goto(pathToFileURL(DOCK_FILE).href);
  return { obs, ws, page };
}

async function connectDock(page, obs, password = 'pw') {
  await page.fill('#port', String(obs.port));
  await page.fill('#password', password);
  await page.click('#btn-connect');
}

const status = (over) => ({ type: 'kit-status', box: 'u1', via: 'query', loadId: 'L1', origin: 'http://absolute', width: 1920, height: 200, resizeCount: 0, settingsEvents: 0, kitColor: null, streamtext: { state: 'ok', status: 404, body: 'Event not found' }, demoChars: 10, ...over });

test('dock connects, lists the box and runs the live update check', async (t) => {
  const { obs, ws, page } = await setup(t);
  await connectDock(page, obs);
  await page.waitForSelector('#connect-msg.ok');
  assert.match(await page.textContent('#connect-msg'), /33\.0\.3-fake/);
  await page.waitForFunction(() => document.querySelector('#box-select').options.length === 1);
  assert.equal(await page.$eval('#box-select', (s) => s.value), 'u1');

  await ws.call('BroadcastCustomEvent', { eventData: status() });
  await page.waitForFunction(() => /\[PASS\] 1\. /.test(document.querySelector('#report').value));

  await page.click('#btn-color');
  await page.waitForFunction(() => document.querySelector('#chip-5').textContent === 'RUNNING');
  const color = obs.state.inputs[0].inputSettings.kitColor;
  assert.match(color, /^#[0-9a-f]{6}$/);
  await ws.call('BroadcastCustomEvent', { eventData: status({ kitColor: color, settingsEvents: 1 }) });
  await page.waitForFunction(() => document.querySelector('#chip-5').textContent === 'PASS');

  const report = await page.$eval('#report', (el) => el.value);
  assert.match(report, /\[PASS\] 1\. /);
  assert.match(report, /\[PASS\] 5\. /);
  assert.match(report, /\[PASS\] 3\. /);

  if (process.env.KIT_SCREENSHOT) await page.screenshot({ path: process.env.KIT_SCREENSHOT, fullPage: true });
});

test('dock re-fits a box after its handles are dragged', async (t) => {
  const { obs, ws, page } = await setup(t);
  await connectDock(page, obs);
  await page.waitForFunction(() => document.querySelector('#box-select').options.length === 1);
  await ws.call('BroadcastCustomEvent', { eventData: status() });
  await page.waitForFunction(() => /via query/.test(document.querySelector('#box-list').textContent));
  await ws.call('SetSceneItemTransform', { sceneName: 'Main', sceneItemId: 5, sceneItemTransform: { scaleX: 0.5, scaleY: 1.5 } });
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && obs.state.inputs[0].inputSettings.width !== 960) await new Promise((r) => setTimeout(r, 100));
  assert.equal(obs.state.inputs[0].inputSettings.width, 960);
  assert.equal(obs.state.inputs[0].inputSettings.height, 300);
  const t2 = obs.state.scenes.Main[0].sceneItemTransform;
  assert.equal(t2.scaleX, 1);
  assert.equal(t2.scaleY, 1);
  await ws.call('BroadcastCustomEvent', { eventData: status({ width: 960, height: 300 }) });
  await page.waitForFunction(() => document.querySelector('#chip-9').textContent === 'PASS');
});

test('dock shows a wrong password plainly', async (t) => {
  const { obs, page } = await setup(t);
  await connectDock(page, obs, 'nope');
  await page.waitForSelector('#connect-msg.bad');
  assert.equal(await page.textContent('#connect-msg'), 'Wrong password');
});

test('identity tests try A, B, C and leave the box on the CSS marker when the query fails', async (t) => {
  const { obs, ws, page } = await setup(t);
  // Simulate how the box would react in OBS: a query on a local file breaks
  // the page (no report); a file:// URL and the CSS marker both work.
  let n = 0;
  ws.on('InputSettingsChanged', (d) => {
    if (d.inputUuid !== 'u1') return;
    const s = d.inputSettings;
    let via = null, origin = null;
    if (s.is_local_file && String(s.local_file).includes('?')) via = null;
    else if (!s.is_local_file && String(s.url).startsWith('file://') && s.url.includes('?box=u1')) { via = 'query'; origin = 'null'; }
    else if (s.is_local_file && String(s.css || '').includes('--sto-box:"u1"')) { via = 'css'; origin = 'http://absolute'; }
    if (via) setTimeout(() => ws.call('BroadcastCustomEvent', { eventData: status({ via, origin, loadId: 'L' + (++n) }) }).catch(() => {}), 50);
  });
  await connectDock(page, obs);
  await page.waitForFunction(() => document.querySelector('#box-select').options.length === 1);
  await page.click('#btn-identity');
  await page.waitForFunction(() => ['PASS', 'FAIL'].includes(document.querySelector('#chip-4').textContent), null, { timeout: 30000 });
  const detail = await page.textContent('#identity-msg');
  assert.match(detail, /A FAIL, B PASS \(origin null\), C PASS \(origin http:\/\/absolute\) → box left on C/);
  const s = obs.state.inputs[0].inputSettings;
  assert.equal(s.is_local_file, true);
  assert.equal(s.local_file, BOX_PATH);
  assert.match(s.css, /--sto-box:"u1";--sto-pw:"pw";--sto-port:"\d+";/);
  assert.match(s.css, /^body \{ background-color: rgba\(0, 0, 0, 0\)/, 'keeps the default CSS when the source had none');
});

test('dock keeps its results after it is closed and reopened', async (t) => {
  const { obs, ws, page } = await setup(t);
  await connectDock(page, obs);
  await page.waitForFunction(() => document.querySelector('#box-select').options.length === 1);
  await ws.call('BroadcastCustomEvent', { eventData: status() });
  await page.waitForFunction(() => /via query/.test(document.querySelector('#box-list').textContent));
  await page.click('#btn-color');
  await page.waitForFunction(() => document.querySelector('#chip-5').textContent === 'RUNNING');
  const color = obs.state.inputs[0].inputSettings.kitColor;
  await ws.call('BroadcastCustomEvent', { eventData: status({ kitColor: color, settingsEvents: 1 }) });
  await page.waitForFunction(() => document.querySelector('#chip-5').textContent === 'PASS');
  await page.reload();
  assert.equal(await page.textContent('#chip-5'), 'PASS');
  assert.match(await page.$eval('#report', (el) => el.value), /\[PASS\] 5\. .*InputSettingsChanged/);
  page.once('dialog', (d) => d.accept());
  await page.click('#btn-clear');
  assert.equal(await page.textContent('#chip-5'), 'NOT RUN');
  assert.match(await page.$eval('#report', (el) => el.value), /\[NOT RUN\] 5\. /);
  await page.reload();
  assert.equal(await page.textContent('#chip-5'), 'NOT RUN');
});

test('a source that becomes a kit box later is recognised on the canvas', async (t) => {
  const obs = await startFakeObs({
    inputs: [{ inputName: 'Kit Box', inputUuid: 'u1', inputKind: 'browser_source', inputSettings: { is_local_file: true, local_file: '/tmp/x/other.html' } }],
    scenes: { Main: [{ sceneItemId: 5, sourceName: 'Kit Box', sourceUuid: 'u1', isGroup: false, sceneItemTransform: { sourceWidth: 1920, sourceHeight: 200, scaleX: 1, scaleY: 1 } }] },
  });
  const ws = new ObsWs({ url: `ws://127.0.0.1:${obs.port}`, eventSubscriptions: EventSub.All, WebSocketImpl: WebSocket });
  await ws.connect();
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); ws.close(); await obs.close(); });
  const page = await browser.newPage({ viewport: { width: 360, height: 1400 } });
  await page.goto(pathToFileURL(DOCK_FILE).href);
  await page.fill('#port', String(obs.port));
  await page.click('#btn-connect');
  await page.waitForSelector('#connect-msg.ok');
  obs.emit('SceneItemSelected', { sceneName: 'Main', sceneItemId: 5 });
  await page.waitForFunction(() => /other source/.test(document.querySelector('#sel-log').textContent));
  await ws.call('SetInputSettings', { inputUuid: 'u1', inputSettings: { local_file: '/tmp/x/kit-box.html' } });
  await page.click('#btn-refresh');
  await page.waitForFunction(() => document.querySelector('#box-select').options.length === 1);
  obs.emit('SceneItemSelected', { sceneName: 'Main', sceneItemId: 5 });
  await page.waitForFunction(() => document.querySelector('#sel-direct').checked, null, { timeout: 5000 });
});

test('a kit box created after connecting shows up without Refresh', async (t) => {
  const obs = await startFakeObs({ inputs: [], scenes: { Main: [] } });
  const ws = new ObsWs({ url: `ws://127.0.0.1:${obs.port}`, eventSubscriptions: EventSub.All, WebSocketImpl: WebSocket });
  await ws.connect();
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); ws.close(); await obs.close(); });
  const page = await browser.newPage({ viewport: { width: 360, height: 1400 } });
  await page.goto(pathToFileURL(DOCK_FILE).href);
  await page.fill('#port', String(obs.port));
  await page.click('#btn-connect');
  await page.waitForSelector('#connect-msg.ok');
  await ws.call('CreateInput', { sceneName: 'Main', inputName: 'Hand Box', inputKind: 'browser_source', inputSettings: { is_local_file: true, local_file: '/tmp/x/kit-box.html' } });
  await page.waitForFunction(() => document.querySelector('#box-select').options.length === 1, null, { timeout: 5000 });
});
