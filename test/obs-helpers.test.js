'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveIdentity, withIdentityCss, stripIdentityCss } = require('../overlay/js/obs-helpers');

const OBS_DEFAULT_CSS = 'body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }';

test('resolveIdentity reads the query string, decoding special characters', () => {
  const id = resolveIdentity({ search: '?box=u1&pw=p%26%22%23%20%C3%A9&port=4456', cssVars: {} });
  assert.deepEqual(id, { box: 'u1', pw: 'p&"# é', port: 4456, via: 'query' });
});

test('resolveIdentity reads CSS custom properties with quotes and spaces', () => {
  const id = resolveIdentity({ search: '', cssVars: { box: ' "u2"', pw: '"p%26%22"', port: '' } });
  assert.deepEqual(id, { box: 'u2', pw: 'p&"', port: 4455, via: 'css' });
});

test('resolveIdentity prefers the query over CSS', () => {
  const id = resolveIdentity({ search: '?box=q&pw=x', cssVars: { box: '"c"', pw: '"y"', port: '"4460"' } });
  assert.equal(id.box, 'q');
  assert.equal(id.via, 'query');
});

test('resolveIdentity returns via null when neither is present', () => {
  const id = resolveIdentity({ search: '?debug=1', cssVars: { box: '', pw: '', port: '' } });
  assert.equal(id.via, null);
  assert.equal(id.box, null);
});

test('withIdentityCss keeps the existing rule and adds exactly one marker line', () => {
  const once = withIdentityCss(OBS_DEFAULT_CSS, { box: 'u1', pw: 'a"b&c', port: 4455 });
  assert.ok(once.startsWith(OBS_DEFAULT_CSS));
  assert.equal(once.split('/*sto*/').length - 1, 1);
  assert.match(once, /--sto-box:"u1";/);
  assert.match(once, /--sto-pw:"a%22b%26c";/);
  const twice = withIdentityCss(once, { box: 'u1', pw: 'new', port: 4455 });
  assert.equal(twice.split('/*sto*/').length - 1, 1);
  assert.match(twice, /--sto-pw:"new";/);
});

test('stripIdentityCss returns the original CSS', () => {
  const css = withIdentityCss(OBS_DEFAULT_CSS, { box: 'u1', pw: 'p', port: 4455 });
  assert.equal(stripIdentityCss(css), OBS_DEFAULT_CSS);
  assert.equal(stripIdentityCss(OBS_DEFAULT_CSS), OBS_DEFAULT_CSS);
});

test('CSS marker round-trips through resolveIdentity', () => {
  const css = withIdentityCss('', { box: 'u9', pw: 'é "x" & #', port: 4457 });
  const val = (name) => new RegExp('--sto-' + name + ':([^;]*);').exec(css)[1];
  const id = resolveIdentity({ search: '', cssVars: { box: val('box'), pw: val('pw'), port: val('port') } });
  assert.deepEqual(id, { box: 'u9', pw: 'é "x" & #', port: 4457, via: 'css' });
});



const { fitFromTransform, isCaptionBoxSettings, boxPathFromSettings } = require('../overlay/js/obs-helpers');

test('fitFromTransform turns a stretch into a new size at scale 1', () => {
  assert.deepEqual(fitFromTransform({ sourceWidth: 1920, sourceHeight: 200, scaleX: 0.5, scaleY: 1.5 }), { width: 960, height: 300, scaleX: 1, scaleY: 1, boundsType: 'OBS_BOUNDS_NONE' });
});

test('fitFromTransform ignores scale 1 and tiny rounding noise', () => {
  assert.equal(fitFromTransform({ sourceWidth: 1920, sourceHeight: 200, scaleX: 1, scaleY: 1 }), null);
  assert.equal(fitFromTransform({ sourceWidth: 1920, sourceHeight: 200, scaleX: 1.0004, scaleY: 0.9997 }), null);
});

test('fitFromTransform keeps a flip', () => {
  assert.deepEqual(fitFromTransform({ sourceWidth: 1920, sourceHeight: 200, scaleX: -0.5, scaleY: 1 }), { width: 960, height: 200, scaleX: -1, scaleY: 1, boundsType: 'OBS_BOUNDS_NONE' });
});


test('fitFromTransform converts a bounding box into a real size', () => {
  const t = { sourceWidth: 1920, sourceHeight: 200, scaleX: 1, scaleY: 1, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: 1200.4, boundsHeight: 180 };
  assert.deepEqual(fitFromTransform(t), { width: 1200, height: 180, scaleX: 1, scaleY: 1, boundsType: 'OBS_BOUNDS_NONE' });
});

test('fitFromTransform with bounds off behaves like plain scaling', () => {
  assert.equal(fitFromTransform({ sourceWidth: 10, sourceHeight: 10, scaleX: 1, scaleY: 1, boundsType: 'OBS_BOUNDS_NONE' }), null);
});

test('isCaptionBoxSettings recognises local files and file URLs to captions.html', () => {
  assert.equal(isCaptionBoxSettings({ local_file: '/Users/s/streamtext-obs/overlay/captions.html' }), true);
  assert.equal(isCaptionBoxSettings({ is_local_file: false, url: 'file:///Users/s/OBS%20Stuff/overlay/captions.html?x=1' }), true);
  assert.equal(isCaptionBoxSettings({ local_file: '/x/kit-box.html' }), false);
  assert.equal(isCaptionBoxSettings({ url: 'https://example.com/captions.html' }), false);
  assert.equal(isCaptionBoxSettings({}), false);
});

test('boxPathFromSettings strips queries and decodes file URLs', () => {
  assert.equal(boxPathFromSettings({ local_file: '/a/b/captions.html?box=1' }), '/a/b/captions.html');
  assert.equal(boxPathFromSettings({ is_local_file: false, url: 'file:///Users/s/OBS%20Stuff/overlay/captions.html?x=1' }), '/Users/s/OBS Stuff/overlay/captions.html');
  assert.equal(boxPathFromSettings({ url: 'https://example.com/x.html' }), null);
});
