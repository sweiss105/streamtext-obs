'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { sha256Base64, obsAuth } = require('../overlay/js/sha256');

const nodeSha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('base64');

test('sha256Base64 of "abc" matches the known vector', () => {
  assert.equal(sha256Base64('abc'), 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=');
});

test('sha256Base64 matches Node crypto for empty, unicode and long input', () => {
  for (const s of ['', 'é ünï 🎤', 'a'.repeat(1000)]) {
    assert.equal(sha256Base64(s), nodeSha(s), JSON.stringify(s.slice(0, 20)));
  }
});

test('sha256Base64 matches Node crypto at padding edges', () => {
  for (const n of [55, 56, 63, 64, 65, 119, 120]) {
    const s = 'x'.repeat(n);
    assert.equal(sha256Base64(s), nodeSha(s), `length ${n}`);
  }
});

test('obsAuth follows the obs-websocket two-step hash', () => {
  const pw = 'pa"ss &#1', salt = 'salt', challenge = 'chal';
  const expected = nodeSha(nodeSha(pw + salt) + challenge);
  assert.equal(obsAuth(pw, salt, challenge), expected);
});
