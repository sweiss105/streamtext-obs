'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveIdentity, withIdentityCss, stripIdentityCss, buildBoxUrls } = require('../test-kit/kit-shared');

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

test('buildBoxUrls handles spaces and drops an old query', () => {
  const urls = buildBoxUrls('/Users/steve/OBS Captions/test-kit/kit-box.html?box=old', { box: 'u', pw: 'a&b', port: 4455 });
  assert.equal(urls.plainPath, '/Users/steve/OBS Captions/test-kit/kit-box.html');
  assert.equal(urls.localFileWithQuery, '/Users/steve/OBS Captions/test-kit/kit-box.html?box=u&pw=a%26b&port=4455');
  assert.equal(urls.fileUrlWithQuery, 'file:///Users/steve/OBS%20Captions/test-kit/kit-box.html?box=u&pw=a%26b&port=4455');
});

test('buildBoxUrls escapes # in the path of the file URL', () => {
  const urls = buildBoxUrls('/Users/s/Show #2/kit-box.html', { box: 'u', pw: 'p', port: 4455 });
  assert.equal(urls.fileUrlWithQuery, 'file:///Users/s/Show%20%232/kit-box.html?box=u&pw=p&port=4455');
});
