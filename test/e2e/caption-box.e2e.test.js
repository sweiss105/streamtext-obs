'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startFakeObs } = require('../support/fake-obs');
const { startMockServer } = require('../../mock/server');
const { ObsWs, EventSub } = require('../../overlay/js/obs-ws');
const { normalizeSettings } = require('../../overlay/js/settings');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function statusWatcher(ws) {
  const seen = [];
  ws.on('CustomEvent', (d) => { if (d.type === 'caption-status') seen.push(d); });
  return {
    seen,
    async waitFor(pred, ms = 8000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const hit = seen.slice().reverse().find(pred);
        if (hit) return hit;
        await sleep(50);
      }
      throw new Error('timed out; last status: ' + JSON.stringify(seen[seen.length - 1]));
    },
  };
}

async function textOf(page) { return page.$eval('#text', (el) => el.textContent); }
async function opacityOf(page) { return page.$eval('#box', (el) => getComputedStyle(el).opacity); }

test('caption box', async (t) => {
  const mock = await startMockServer({ wordsPerSecond: 10 });
  const base = { server: mock.url, event: 'WCTC', bgOn: true };
  const obs = await startFakeObs({
    inputs: [{ inputName: 'Captions', inputUuid: 'u1', inputKind: 'browser_source', inputSettings: { local_file: '/x/overlay/captions.html', width: 1280, height: 200, wctcCaptions: base } }],
  });
  const ws = new ObsWs({ url: `ws://127.0.0.1:${obs.port}`, eventSubscriptions: EventSub.All, WebSocketImpl: WebSocket });
  await ws.connect();
  const statuses = statusWatcher(ws);
  const browser = await chromium.launch();
  const errors = [];
  t.after(async () => { await browser.close(); ws.close(); await obs.close().catch(() => {}); await mock.close(); });

  const page = await browser.newPage({ viewport: { width: 1280, height: 200 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${mock.url}/overlay/captions.html?box=u1&port=${obs.port}&errorGraceMs=3000`);

  await t.test('shows live captions with the saved style', async () => {
    await page.waitForFunction(() => document.querySelector('#text').textContent.trim().length > 10, null, { timeout: 8000 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#box')).opacity === '1');
    assert.match(await textOf(page), /[A-Z]{2,}/);
    const bg = await page.$eval('#box', (el) => getComputedStyle(el).backgroundColor);
    assert.equal(bg, 'rgba(0, 0, 0, 0.6)');
  });

  await t.test('the visible window fits whole lines', async () => {
    const h = await page.$eval('#window', (el) => el.getBoundingClientRect().height);
    assert.equal(h, 2 * 48 * 1.25);
  });

  let loadId;
  await t.test('settings changes apply live without a reload', async () => {
    const first = await statuses.waitFor((s) => s.box === 'u1' && s.state === 'live');
    loadId = first.loadId;
    await ws.call('SetInputSettings', { inputUuid: 'u1', inputSettings: { wctcCaptions: { ...base, fontSize: 64, rev: 5 } } });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#text')).fontSize === '64px', null, { timeout: 5000 });
    const later = await statuses.waitFor((s) => s.box === 'u1');
    assert.equal(later.loadId, loadId);
  });

  await t.test('caption-style events apply, older revisions are ignored', async () => {
    const styled = normalizeSettings({ ...base, fontSize: 64, color: '#ff0000', rev: 6 });
    await ws.call('BroadcastCustomEvent', { eventData: { type: 'caption-style', box: 'u1', settings: styled } });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#text')).color === 'rgb(255, 0, 0)', null, { timeout: 5000 });
    await ws.call('BroadcastCustomEvent', { eventData: { type: 'caption-style', box: 'u1', settings: { ...styled, color: '#00ff00', rev: 4 } } });
    await ws.call('BroadcastCustomEvent', { eventData: { type: 'caption-style', box: 'other', settings: { ...styled, color: '#0000ff', rev: 99 } } });
    await sleep(500);
    assert.equal(await page.$eval('#text', (el) => getComputedStyle(el).color), 'rgb(255, 0, 0)');
  });

  await t.test('a closed event hides the box, reopening shows it again', async () => {
    mock.setState('closed');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#box')).opacity === '0', null, { timeout: 4000 });
    await statuses.waitFor((s) => s.state === 'not-active');
    mock.setState('open');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#box')).opacity === '1', null, { timeout: 4000 });
  });

  await t.test('a short StreamText outage keeps the captions on screen; a long one hides them', async () => {
    mock.setState('unavailable');
    const seen = [];
    for (let i = 0; i < 15; i++) { seen.push(await opacityOf(page)); await sleep(100); }
    assert.ok(seen.every((o) => o === '1'), 'stayed visible during a 1.5 s outage: ' + seen.join(','));
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#box')).opacity === '0', null, { timeout: 5000 });
    mock.setState('open');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#box')).opacity === '1', null, { timeout: 5000 });
  });

  await t.test('captions keep running when OBS goes away', async () => {
    await obs.close();
    const before = await textOf(page);
    await sleep(2000);
    assert.notEqual(await textOf(page), before);
    assert.equal(await opacityOf(page), '1');
  });

  await t.test('no debug badge on air', async () => {
    assert.equal(await page.$('#debug'), null);
  });

  if (process.env.BOX_SCREENSHOT) {
    await page.setViewportSize({ width: 1920, height: 200 });
    await sleep(600);
    await page.screenshot({ path: process.env.BOX_SCREENSHOT });
  }
  assert.deepEqual(errors, []);
});

test('caption box: tiny box and practice feed without OBS', async (t) => {
  const browser = await chromium.launch();
  const mock = await startMockServer();
  t.after(async () => { await browser.close(); await mock.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 40 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${mock.url}/overlay/captions.html?source=demo&debug=1`);
  await page.waitForFunction(() => document.querySelector('#text').textContent.trim().length > 5, null, { timeout: 5000 });
  const r = await page.$eval('#window', (el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height }; });
  assert.equal(r.height, 48 * 1.25, 'one line');
  assert.ok(Math.abs((r.top + r.bottom) / 2 - 20) < 1, 'a line taller than the box is centred in it: ' + JSON.stringify(r));
  await page.setViewportSize({ width: 1280, height: 70 });
  await sleep(100);
  const r70 = await page.$eval('#window', (el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; });
  assert.ok(r70.top >= 0 && r70.bottom <= 70, 'a line that fits without the padding is fully inside: ' + JSON.stringify(r70));
  assert.ok(await page.$('#debug'), 'debug badge shows with debug=1');
  assert.deepEqual(errors, []);
});

test('caption box: OBS settings win over an older cached style', async (t) => {
  const mock = await startMockServer();
  const obs = await startFakeObs({
    inputs: [{ inputName: 'Captions', inputUuid: 'u9', inputKind: 'browser_source', inputSettings: { local_file: '/x/overlay/captions.html', wctcCaptions: { server: mock.url, fontSize: 30, rev: 5 } } }],
  });
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await obs.close(); await mock.close(); });
  const context = await browser.newContext();
  await context.addInitScript(() => {
    try { localStorage.setItem('wctcCaptions:u9', JSON.stringify({ fontSize: 80, rev: 100 })); } catch (e) { /* ignore */ }
  });
  const page = await context.newPage();
  await page.goto(`${mock.url}/overlay/captions.html?box=u9&port=${obs.port}`);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#text')).fontSize === '30px', null, { timeout: 5000 });
});
