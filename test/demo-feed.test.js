'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEMO_TEXT, buildDemoEntries, createDemoFeed } = require('../overlay/js/demo-feed');
const { CaptionBuffer } = require('../overlay/js/caption-buffer');

const collapse = (s) => s.replace(/\s+/g, ' ');

test('DEMO_TEXT starts with the captured WCTC passage and has two speaker changes', () => {
  assert.match(DEMO_TEXT, /^AN OPPORTUNITY FOR STUDENTS TO EXPAND THEIR LEARNING OUTSIDE OF THE CLASSROOM\./);
  assert.equal(DEMO_TEXT.split('>>').length - 1, 2);
  assert.ok(DEMO_TEXT.split(/\s+/).length >= 180, 'about 200 words');
});

test('every entry is basic and decodes', () => {
  for (const e of buildDemoEntries()) {
    assert.equal(e.format, 'basic');
    assert.doesNotThrow(() => decodeURIComponent(e.d));
  }
});

test('words carry their leading space', () => {
  const entries = buildDemoEntries();
  assert.equal(entries[0].d, '%20AN');
  assert.equal(entries[1].d, '%20OPPORTUNITY');
});

test('sentence ends follow the captured ".", "%20", "%20NEXT" pattern', () => {
  const d = buildDemoEntries().map((e) => e.d);
  const i = d.indexOf('.');
  assert.ok(i > 0);
  assert.equal(d[i + 1], '%20');
  assert.ok(d[i + 2].startsWith('%20') && d[i + 2].length > 3);
});

test('entries include backspace corrections and a speaker change', () => {
  const d = buildDemoEntries().map((e) => e.d);
  assert.ok(d.some((x) => x.includes('%08')));
  assert.ok(d.some((x) => decodeURIComponent(x).includes('>>')));
});

test('round trip through the caption buffer gives the demo text', () => {
  const b = new CaptionBuffer({ maxChars: 100000, warn: () => {} });
  b.push(buildDemoEntries());
  assert.equal(collapse(b.text()), collapse(' ' + DEMO_TEXT));
});

function fakeTimers() {
  let queue = [];
  return {
    setTimeout: (fn, ms) => { const t = { fn, ms }; queue.push(t); return t; },
    clearTimeout: (t) => { queue = queue.filter((x) => x !== t); },
    tick() { const q = queue; queue = []; q.forEach((t) => t.fn()); },
    pending: () => queue.length,
    lastDelay: () => queue[queue.length - 1] && queue[queue.length - 1].ms,
  };
}

test('demo feed emits one entry per tick and follows open/closed', () => {
  const timers = fakeTimers();
  const batches = [];
  const statuses = [];
  const feed = createDemoFeed({
    onEntries: (e) => batches.push(e),
    onStatus: (s) => statuses.push(s),
    wordsPerSecond: 4,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  });
  feed.start();
  assert.deepEqual(statuses, ['live']);
  assert.equal(timers.lastDelay(), 250);
  timers.tick(); timers.tick(); timers.tick();
  assert.equal(batches.length, 3);
  assert.equal(batches[0].length, 1);
  assert.deepEqual(batches[0][0], buildDemoEntries()[0]);

  feed.setClosed(true);
  assert.deepEqual(statuses, ['live', 'not-active']);
  timers.tick(); timers.tick();
  assert.equal(batches.length, 3);

  feed.setClosed(false);
  assert.deepEqual(statuses, ['live', 'not-active', 'live']);
  timers.tick();
  assert.equal(batches.length, 4);

  feed.stop();
  assert.equal(timers.pending(), 0);
});

test('demo feed loops back to the start', () => {
  const timers = fakeTimers();
  const batches = [];
  const feed = createDemoFeed({ onEntries: (e) => batches.push(e), onStatus: () => {}, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  feed.start();
  const n = buildDemoEntries().length;
  for (let i = 0; i < n + 1; i++) timers.tick();
  assert.deepEqual(batches[n][0], buildDemoEntries()[0]);
});
