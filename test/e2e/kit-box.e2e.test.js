'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { startFakeObs } = require('../support/fake-obs');
const { ObsWs, EventSub } = require('../../overlay/js/obs-ws');

const BOX_FILE = path.join(__dirname, '..', '..', 'test-kit', 'kit-box.html');

// Collects kit-status messages and lets a test wait for one matching a predicate.
function statusWatcher(ws) {
  const seen = [];
  let waiters = [];
  ws.on('CustomEvent', (d) => {
    if (d.type !== 'kit-status') return;
    seen.push(d);
    waiters = waiters.filter((w) => { if (w.pred(d)) { w.resolve(d); return false; } return true; });
  });
  return {
    seen,
    waitFor(pred, ms = 8000) {
      const hit = seen.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const w = { pred, resolve };
        waiters.push(w);
        setTimeout(() => reject(new Error('timed out waiting for kit-status; last: ' + JSON.stringify(seen[seen.length - 1]))), ms);
      });
    },
  };
}

test('kit box reports status, live settings and resizes', async (t) => {
  const obs = await startFakeObs({
    password: 'pa&ss',
    inputs: [{ inputName: 'Kit Box', inputUuid: 'u1', inputKind: 'browser_source', inputSettings: { local_file: BOX_FILE, width: 1280, height: 400 } }],
  });
  const ws = new ObsWs({ url: `ws://127.0.0.1:${obs.port}`, password: 'pa&ss', eventSubscriptions: EventSub.All, WebSocketImpl: WebSocket });
  await ws.connect();
  const statuses = statusWatcher(ws);

  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); ws.close(); await obs.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 400 } });
  const url = pathToFileURL(BOX_FILE).href + `?box=u1&pw=pa%26ss&port=${obs.port}`;
  await page.goto(url);

  const first = await statuses.waitFor((s) => s.via === 'query' && s.box === 'u1');
  const later = await statuses.waitFor((s) => s.loadId === first.loadId && s.demoChars > first.demoChars, 10000);
  assert.ok(later.demoChars > 0);

  await ws.call('SetInputSettings', { inputUuid: 'u1', inputSettings: { kitColor: '#ff0000' } });
  const colored = await statuses.waitFor((s) => s.kitColor === '#ff0000' && s.settingsEvents === 1);
  assert.equal(colored.loadId, first.loadId);
  const color = await page.$eval('#captionText', (el) => getComputedStyle(el).color);
  assert.equal(color, 'rgb(255, 0, 0)');

  await page.setViewportSize({ width: 1480, height: 440 });
  const resized = await statuses.waitFor((s) => s.width === 1480 && s.resizeCount >= 1);
  assert.equal(resized.loadId, first.loadId);
  assert.equal(resized.height, 440);

  if (process.env.KIT_SCREENSHOT) await page.screenshot({ path: process.env.KIT_SCREENSHOT });
});

test('kit box finds its identity from the CSS marker', async (t) => {
  const obs = await startFakeObs({
    inputs: [{ inputName: 'Kit Box', inputUuid: 'u7', inputKind: 'browser_source', inputSettings: {} }],
  });
  const ws = new ObsWs({ url: `ws://127.0.0.1:${obs.port}`, eventSubscriptions: EventSub.All, WebSocketImpl: WebSocket });
  await ws.connect();
  const statuses = statusWatcher(ws);
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); ws.close(); await obs.close(); });
  const page = await browser.newPage({ viewport: { width: 800, height: 300 } });
  await page.goto(pathToFileURL(BOX_FILE).href);
  // OBS injects Custom CSS after the page loads; do the same.
  await page.addStyleTag({ content: `:root{--sto-box:"u7";--sto-pw:"";--sto-port:"${obs.port}";}` });
  const s = await statuses.waitFor((x) => x.via === 'css' && x.box === 'u7');
  assert.equal(s.box, 'u7');
});
