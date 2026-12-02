'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { applyDeletes, CaptionBuffer } = require('../overlay/js/caption-buffer');

const basic = (d) => ({ format: 'basic', d });
const quiet = () => {};

test('applyDeletes removes the character before a backspace', () => {
  assert.deepEqual(applyDeletes('ab\b'), { remaining: 0, result: 'a' });
});

test('applyDeletes reports deletes left over past the start', () => {
  assert.deepEqual(applyDeletes('\b\bx'), { remaining: 2, result: 'x' });
});

test('basic entries append decoded text', () => {
  const b = new CaptionBuffer({ warn: quiet });
  assert.equal(b.push([basic('%20AN'), basic('%20OPPORTUNITY')]), true);
  assert.equal(b.text(), ' AN OPPORTUNITY');
});

test('leftover backspaces delete from earlier chunks', () => {
  const b = new CaptionBuffer({ warn: quiet });
  b.push([basic('%20CLASS')]);
  b.push([basic('%08%08%08%08%08%08ROOM')]);
  assert.equal(b.text(), 'ROOM');
});

test('a correction can rewrite the end of the previous word', () => {
  const b = new CaptionBuffer({ warn: quiet });
  b.push([basic('%20THE'), basic('%20CLAS'), basic('%08%08%08%08%08%20CLASSROOM')]);
  assert.equal(b.text(), ' THE CLASSROOM');
});

test('CRLF and CR become newlines', () => {
  const b = new CaptionBuffer({ warn: quiet });
  b.push([basic('A%0D%0AB%0DC')]);
  assert.equal(b.text(), 'A\nB\nC');
});

test('asr interim text is replaced until final is the string "true"', () => {
  const b = new CaptionBuffer({ warn: quiet });
  b.push([{ format: 'asr', d: 'HEL' }, { format: 'asr', d: 'HELLO' }]);
  assert.equal(b.text(), 'HELLO');
  b.push([{ format: 'asr', d: 'HELLO%20THERE', final: 'true' }]);
  b.push([{ format: 'asr', d: '%20NEXT' }]);
  assert.equal(b.text(), 'HELLO THERE NEXT');
});

test('asr final as a boolean does not lock', () => {
  const b = new CaptionBuffer({ warn: quiet });
  b.push([{ format: 'asr', d: 'A', final: true }, { format: 'asr', d: 'B' }]);
  assert.equal(b.text(), 'B');
});

test('unknown formats are skipped and warned about once', () => {
  const warnings = [];
  const b = new CaptionBuffer({ warn: (m) => warnings.push(m) });
  assert.equal(b.push([{ format: 'cprint', d: 'X' }, { format: 'cprint', d: 'Y' }]), false);
  assert.equal(b.text(), '');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /cprint/);
});

test('caseview is handled like basic', () => {
  const b = new CaptionBuffer({ warn: quiet });
  b.push([{ format: 'caseview', d: 'OK' }]);
  assert.equal(b.text(), 'OK');
});

test('text is bounded to maxChars, keeping the newest', () => {
  const b = new CaptionBuffer({ maxChars: 2000, warn: quiet });
  for (let i = 0; i < 30; i++) b.push([basic('x'.repeat(99) + (i % 10))]);
  assert.equal(b.text().length, 2000);
  assert.equal(b.text().slice(-1), '9');
});
