'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startMockServer } = require('../mock/server');
const { buildDemoEntries } = require('../overlay/js/demo-feed');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('mock StreamText server', async (t) => {
  const mock = await startMockServer({ wordsPerSecond: 10 });
  t.after(() => mock.close());
  const feed = (q) => fetch(`${mock.url}/text-data.ashx?${q}`);

  await t.test('last=-1 returns only the current position', async () => {
    const res = await feed('event=WCTC&last=-1');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(typeof data.lastPosition, 'number');
    assert.ok(data.lastPosition >= 1000);
    assert.deepEqual(data.i, []);
  });

  await t.test('entries after a position replay the demo text from the start', async () => {
    const start = (await (await feed('event=WCTC&last=-1')).json()).lastPosition;
    await sleep(400);
    const data = await (await feed(`event=WCTC&last=${start}`)).json();
    assert.ok(data.lastPosition > start);
    assert.ok(data.i.length >= 2);
    const all = buildDemoEntries();
    const firstIndex = (start + 1 - 1001) % all.length;
    assert.deepEqual(data.i[0], all[firstIndex]);
    assert.deepEqual(data.i[1], all[(firstIndex + 1) % all.length]);
  });

  await t.test('an unknown event is a plain-text 404', async () => {
    const res = await feed('event=NOPE&last=-1');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /^text\/plain/);
    assert.equal(await res.text(), 'Event not found');
  });

  await t.test('the event can be closed and reopened', async () => {
    await fetch(`${mock.url}/mock/state?set=closed`);
    assert.equal((await feed('event=WCTC&last=-1')).status, 404);
    mock.setState('unavailable');
    assert.equal((await feed('event=WCTC&last=-1')).status, 503);
    await fetch(`${mock.url}/mock/state?set=open`);
    assert.equal((await feed('event=WCTC&last=-1')).status, 200);
  });

  await t.test('paused stops the position advancing', async () => {
    mock.setState('paused');
    const a = (await (await feed('event=WCTC&last=-1')).json()).lastPosition;
    await sleep(300);
    const b = (await (await feed('event=WCTC&last=-1')).json()).lastPosition;
    assert.equal(a, b);
    mock.setState('open');
  });

  await t.test('the request origin is echoed, including null', async () => {
    const res = await fetch(`${mock.url}/text-data.ashx?event=WCTC&last=-1`, { headers: { Origin: 'null' } });
    assert.equal(res.headers.get('access-control-allow-origin'), 'null');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  await t.test('serves the overlay folder and nothing outside it', async () => {
    const js = await fetch(`${mock.url}/overlay/js/feed.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
    const escape = await fetch(`${mock.url}/overlay/%2e%2e/package.json`);
    assert.equal(escape.status, 404);
    assert.equal((await fetch(`${mock.url}/package.json`)).status, 404);
  });
});
