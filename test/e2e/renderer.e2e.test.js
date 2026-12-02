'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { DEMO_TEXT } = require('../../overlay/js/demo-feed');

const overlay = path.resolve(__dirname, '..', '..', 'overlay');

test('long captions are trimmed without re-wrapping the lines on screen', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 800, height: 300 } });
  const style = fs.readFileSync(path.join(overlay, 'captions.html'), 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1];
  await page.setContent(`<html><head><style>${style}</style></head><body></body></html>`);
  await page.addScriptTag({ path: path.join(overlay, 'js', 'settings.js') });
  await page.addScriptTag({ path: path.join(overlay, 'js', 'renderer.js') });
  await page.evaluate(() => {
    window.r = STO.createRenderer(document.body);
    window.r.applyStyle(STO.normalizeSettings({ fontSize: 32 }));
    window.r.setActive(true);
    // The text of each visual line of #text, top to bottom.
    window.lines = () => {
      const node = document.querySelector('#text').firstChild;
      if (!node) return [];
      const range = document.createRange();
      const out = [];
      let top = null;
      for (let i = 0; i < node.length; i++) {
        range.setStart(node, i); range.setEnd(node, i + 1);
        const rects = range.getClientRects();
        const y = rects.length ? Math.round(rects[rects.length - 1].top) : top;
        if (top === null || y > top + 1) { out.push(''); top = y; }
        out[out.length - 1] += node.data[i];
      }
      return out;
    };
  });

  const words = (DEMO_TEXT + ' ' + DEMO_TEXT).split(/\s+/);
  let text = '';
  let prev = [];
  let maxLen = 0;
  let trims = 0;
  for (const w of words) {
    text += (text ? ' ' : '') + w;
    const { lines, len } = await page.evaluate((s) => { window.r.setText(s); return { lines: window.lines(), len: document.querySelector('#text').textContent.length }; }, text);
    maxLen = Math.max(maxLen, len);
    if (len < maxLen) trims++;
    // Every complete line shown before (all but the growing last one) is
    // still there, unchanged and in order.
    const settled = prev.slice(-4, -1).join('|');
    if (settled) assert.ok(lines.join('|').includes(settled), `lines re-wrapped after "${w}"`);
    prev = lines;
  }
  assert.ok(maxLen <= 1500, 'never shows more than 1500 characters');
  assert.ok(trims >= 1, 'the text was trimmed at least once');
});
