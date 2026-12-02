'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SETTINGS_KEY, DEFAULTS, STYLE_KEYS, normalizeSettings, copyStyle, styleToCss, visibleLines, cleanText,
} = require('../overlay/js/settings');

test('SETTINGS_KEY is wctcCaptions', () => {
  assert.equal(SETTINGS_KEY, 'wctcCaptions');
});

test('normalizeSettings of nothing gives the defaults', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULTS);
  assert.deepEqual(normalizeSettings('junk'), DEFAULTS);
  assert.notEqual(normalizeSettings({}), DEFAULTS, 'returns a copy');
});

test('normalizeSettings rejects wrong types and bad values', () => {
  const s = normalizeSettings({ fontSize: '72', color: 'red', bgOpacity: 4, align: 'justify', event: '  ', server: 'ftp://x', extra: 1, bold: 'yes', source: 'tv' });
  assert.equal(s.fontSize, 48);
  assert.equal(s.color, '#ffffff');
  assert.equal(s.bgOpacity, 1);
  assert.equal(s.align, 'left');
  assert.equal(s.event, 'WCTC');
  assert.equal(s.server, '');
  assert.equal(s.bold, true);
  assert.equal(s.source, 'streamtext');
  assert.equal('extra' in s, false);
});

test('normalizeSettings clamps and tidies good values', () => {
  const s = normalizeSettings({ fontSize: 500, color: '#FFAA00', server: 'http://localhost:8080/', event: ' WCTC Graduation ', lineHeight: 0.1, shadowX: -99, fontFamily: '  Avenir Next ', rev: -3, source: 'demo', practiceClosed: true });
  assert.equal(s.fontSize, 200);
  assert.equal(s.color, '#ffaa00');
  assert.equal(s.server, 'http://localhost:8080');
  assert.equal(s.event, 'WCTC Graduation');
  assert.equal(s.lineHeight, 0.8);
  assert.equal(s.shadowX, -50);
  assert.equal(s.fontFamily, 'Avenir Next');
  assert.equal(s.rev, 0);
  assert.equal(s.source, 'demo');
  assert.equal(s.practiceClosed, true);
});

test('STYLE_KEYS leaves out the caption source settings', () => {
  for (const k of ['source', 'event', 'server', 'practiceClosed', 'rev']) assert.equal(STYLE_KEYS.includes(k), false, k);
  for (const k of ['fontFamily', 'fontSize', 'color', 'bgOn', 'align']) assert.equal(STYLE_KEYS.includes(k), true, k);
});

test('copyStyle copies looks but keeps the target event', () => {
  const out = copyStyle({ ...DEFAULTS, fontSize: 80, event: 'A', bgOn: true }, { ...DEFAULTS, event: 'B' });
  assert.equal(out.fontSize, 80);
  assert.equal(out.bgOn, true);
  assert.equal(out.event, 'B');
});

test('styleToCss maps the defaults', () => {
  const css = styleToCss(DEFAULTS);
  assert.equal(css.text.webkitTextStroke, '8px #000000');
  assert.equal(css.text.textShadow, '2px 2px 6px #000000');
  assert.equal(css.text.fontWeight, '700');
  assert.equal(css.text.fontSize, '48px');
  assert.equal(css.text.lineHeight, '1.25');
  assert.equal(css.text.textAlign, 'left');
  assert.equal(css.box.background, 'transparent');
  assert.equal(css.box.borderRadius, '12px');
  assert.equal(css.box.padding, '16px');
  assert.match(css.text.fontFamily, /^"Helvetica Neue", /);
});

test('styleToCss handles background, no outline, no shadow and quoted font names', () => {
  const css = styleToCss({ ...DEFAULTS, bgOn: true, bgColor: '#102030', bgOpacity: 0.5, outlineWidth: 0, shadowOn: false, bold: false, fontFamily: 'My "Font"' });
  assert.equal(css.box.background, 'rgba(16, 32, 48, 0.5)');
  assert.equal(css.text.webkitTextStroke, '0px transparent');
  assert.equal(css.text.textShadow, 'none');
  assert.equal(css.text.fontWeight, '400');
  assert.ok(css.text.fontFamily.startsWith('"My \\"Font\\"", '));
});

test('visibleLines fits whole lines and never goes below one', () => {
  assert.equal(visibleLines(200, DEFAULTS), 2);
  assert.equal(visibleLines(40, DEFAULTS), 1);
  assert.equal(visibleLines(0, DEFAULTS), 1);
  assert.equal(visibleLines(1080, { ...DEFAULTS, fontSize: 200 }), 4);
});

test('cleanText collapses spaces and drops them at line starts', () => {
  assert.equal(cleanText(' THE CLASSROOM.  WITH\n  NEXT'), 'THE CLASSROOM. WITH\nNEXT');
  assert.equal(cleanText('A\t\tB'), 'A B');
  assert.equal(cleanText(''), '');
});
