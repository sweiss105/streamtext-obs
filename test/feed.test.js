'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFeed } = require('../overlay/js/feed');

const flush = () => new Promise((r) => setImmediate(r));

// A fetch whose responses the test hands out one at a time.
function scriptedFetch() {
  const calls = [];
  const fetch = (url, opts) => new Promise((resolve, reject) => { calls.push({ url, opts, resolve, reject }); });
  const respond = async (status, body) => {
    const c = calls[calls.length - 1];
    c.resolve({ status, ok: status === 200, text: async () => body });
    await flush(); await flush();
  };
  const fail = async (err = new TypeError('Failed to fetch')) => {
    calls[calls.length - 1].reject(err);
    await flush(); await flush();
  };
  return { fetch, calls, respond, fail, lastUrl: () => calls[calls.length - 1].url };
}

function fakeTimers() {
  let queue = [];
  return {
    setTimeout: (fn, ms) => { const t = { fn, ms }; queue.push(t); return t; },
    clearTimeout: (t) => { queue = queue.filter((x) => x !== t); },
    pending: () => queue.slice(),
    async tick() { const q = queue; queue = []; q.forEach((t) => t.fn()); await flush(); },
  };
}

function makeFeed(over = {}) {
  const f = scriptedFetch();
  const timers = fakeTimers();
  const entries = [];
  const statuses = [];
  const feed = createFeed({
    event: 'WCTC',
    onEntries: (e) => entries.push(e),
    onStatus: (s) => statuses.push(s),
    fetch: f.fetch,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    ...over,
  });
  return { feed, f, timers, entries, statuses };
}

const pollDelay = (timers) => {
  const p = timers.pending();
  assert.equal(p.length, 1, 'only the next poll is scheduled');
  return p[0].ms;
};

test('first poll asks for the current position, then polls from it', async () => {
  const { feed, f, timers, entries, statuses } = makeFeed();
  feed.start();
  assert.deepEqual(statuses, ['waiting']);
  assert.equal(f.lastUrl(), 'https://www.streamtext.net/text-data.ashx?event=WCTC&last=-1');
  await f.respond(200, '{"lastPosition":1792, "i":[]}');
  assert.deepEqual(statuses, ['waiting', 'live']);
  assert.equal(entries.length, 0);
  assert.equal(pollDelay(timers), 500);
  await timers.tick();
  assert.equal(f.lastUrl(), 'https://www.streamtext.net/text-data.ashx?event=WCTC&last=1792');
});

test('entries are emitted and the position advances', async () => {
  const { feed, f, timers, entries } = makeFeed();
  feed.start();
  await f.respond(200, '{"lastPosition":10,"i":[]}');
  await timers.tick();
  await f.respond(200, '{"lastPosition":12,"i":[{"format":"basic","d":"%20AN"},{"format":"basic","d":"%20OPPORTUNITY"}]}');
  assert.deepEqual(entries, [[{ format: 'basic', d: '%20AN' }, { format: 'basic', d: '%20OPPORTUNITY' }]]);
  await timers.tick();
  assert.match(f.lastUrl(), /last=12$/);
});

test('404 Event not found is "not active", resets the position and backs off', async () => {
  const { feed, f, timers, statuses } = makeFeed();
  feed.start();
  await f.respond(200, '{"lastPosition":10,"i":[]}');
  await timers.tick();
  await f.respond(404, 'Event not found');
  assert.equal(statuses[statuses.length - 1], 'not-active');
  assert.equal(pollDelay(timers), 600);
  await timers.tick();
  assert.match(f.lastUrl(), /last=-1$/);
  await f.respond(404, 'Event not found');
  assert.equal(pollDelay(timers), 700);
  assert.deepEqual(statuses, ['waiting', 'live', 'not-active']);
});

test('503 is "unavailable" and keeps the position', async () => {
  const { feed, f, timers, statuses } = makeFeed();
  feed.start();
  await f.respond(200, '{"lastPosition":10,"i":[]}');
  await timers.tick();
  await f.respond(503, 'Service Unavailable');
  assert.equal(statuses[statuses.length - 1], 'unavailable');
  await timers.tick();
  assert.match(f.lastUrl(), /last=10$/);
});

test('403 is "not authorized"; network errors are "error" and reset', async () => {
  const { feed, f, timers, statuses } = makeFeed();
  feed.start();
  await f.respond(200, '{"lastPosition":10,"i":[]}');
  await timers.tick();
  await f.respond(403, 'Forbidden');
  assert.equal(statuses[statuses.length - 1], 'not-authorized');
  await timers.tick();
  await f.respond(200, '{"lastPosition":20,"i":[]}');
  await timers.tick();
  await f.fail();
  assert.equal(statuses[statuses.length - 1], 'error');
  await timers.tick();
  assert.match(f.lastUrl(), /last=-1$/);
});

test('bad JSON on a 200 counts as an error', async () => {
  const { feed, f, statuses } = makeFeed();
  feed.start();
  await f.respond(200, '<html>oops</html>');
  assert.equal(statuses[statuses.length - 1], 'error');
});

test('backoff caps at 10 s and resets after a 200', async () => {
  const { feed, f, timers } = makeFeed();
  feed.start();
  for (let i = 0; i < 120; i++) {
    await f.respond(404, 'Event not found');
    if (i < 119) await timers.tick();
  }
  assert.equal(pollDelay(timers), 10000);
  await timers.tick();
  await f.respond(200, '{"lastPosition":1,"i":[]}');
  assert.equal(pollDelay(timers), 500);
});

test('event names and server overrides are used safely', async () => {
  const { feed, f } = makeFeed({ event: 'WCTC Graduation & Awards', server: 'http://localhost:8080' });
  feed.start();
  assert.equal(f.lastUrl(), 'http://localhost:8080/text-data.ashx?event=WCTC%20Graduation%20%26%20Awards&last=-1');
});

test('a request that takes too long is aborted and counted as an error', async () => {
  const { feed, f, timers, statuses } = makeFeed({ timeoutMs: 5000 });
  feed.start();
  const t = timers.pending();
  assert.equal(t.length, 1);
  assert.equal(t[0].ms, 5000);
  assert.ok(f.calls[0].opts.signal, 'passes an abort signal');
  t[0].fn();
  assert.equal(f.calls[0].opts.signal.aborted, true);
  await f.fail(Object.assign(new Error('aborted'), { name: 'AbortError' }));
  assert.equal(statuses[statuses.length - 1], 'error');
});

test('stop cancels the next poll and ignores a late response', async () => {
  const { feed, f, timers, entries, statuses } = makeFeed();
  feed.start();
  await f.respond(200, '{"lastPosition":10,"i":[]}');
  await timers.tick();
  feed.stop();
  await f.respond(200, '{"lastPosition":11,"i":[{"format":"basic","d":"X"}]}');
  assert.equal(entries.length, 0);
  assert.equal(timers.pending().length, 0);
  assert.deepEqual(statuses, ['waiting', 'live']);
});
