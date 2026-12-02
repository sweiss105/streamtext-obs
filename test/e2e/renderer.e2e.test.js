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
  assert.ok(maxLen <= 1500, 'keeps only a few lines beyond the window');
  assert.ok(trims >= 1, 'the text was trimmed at least once');
});

async function rendererPage(browser, viewport, settings) {
  const page = await browser.newPage({ viewport });
  const style = fs.readFileSync(path.join(overlay, 'captions.html'), 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1];
  await page.setContent(`<html><head><style>${style}</style></head><body></body></html>`);
  await page.addScriptTag({ path: path.join(overlay, 'js', 'settings.js') });
  await page.addScriptTag({ path: path.join(overlay, 'js', 'renderer.js') });
  await page.evaluate((s) => {
    window.r = STO.createRenderer(document.body);
    window.r.applyStyle(STO.normalizeSettings(s));
    window.r.setActive(true);
    const offset = () => { const t = getComputedStyle(document.querySelector('#text')).transform; return t && t !== 'none' ? new DOMMatrix(t).m42 : 0; };
    window.step = (full) => {
      const before = offset();
      window.r.setText(full);
      // How much this one update added to the slide (updates here come
      // faster than a slide finishes, so earlier slides are still pending).
      return { slide: offset() - before, height: document.querySelector('#text').getBoundingClientRect().height, win: document.querySelector('#window').getBoundingClientRect().height };
    };
  }, settings);
  return page;
}

test('a full-screen box fills up and stays full', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await rendererPage(browser, { width: 1920, height: 1080 }, { fontSize: 32 });
  const words = (DEMO_TEXT + ' ' + DEMO_TEXT + ' ' + DEMO_TEXT).split(/\s+/);
  let text = '';
  let full = false;
  for (let i = 0; i < words.length; i++) {
    text += (text ? ' ' : '') + words[i];
    if (i % 3) continue;
    const st = await page.evaluate((s) => window.step(s), text);
    if (st.height >= st.win) full = true;
    else if (full) assert.fail(`the window emptied out to ${st.height}px of ${st.win}px after word ${i}`);
  }
  assert.ok(full, 'the window filled up');
});

test('a repeated phrase, and text dropped from the front, never make the captions jump', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await rendererPage(browser, { width: 1280, height: 200 }, {});
  const para = 'PLEASE HOLD YOUR APPLAUSE UNTIL ALL OF THE GRADUATES HAVE CROSSED THE STAGE. THANK YOU. NEXT, FROM THE SCHOOL OF BUSINESS,';
  const words = Array(40).fill(para).join(' ').split(/\s+/);
  let text = '';
  let worst = 0;
  for (const w of words) {
    text += (text ? ' ' : '') + w;
    // Like the caption buffer: keep only the last 3000 characters.
    const full = text.length > 3000 ? text.slice(-3000) : text;
    const st = await page.evaluate((s) => window.step(s), full);
    worst = Math.max(worst, st.slide);
  }
  assert.ok(worst <= 2 * 48 * 1.25, `slid by ${worst}px; at most two lines expected`);
});

test('clearing the text (a new event or source) and starting again works', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await rendererPage(browser, { width: 1280, height: 200 }, {});
  const result = await Promise.race([
    page.evaluate(() => {
      window.step('AN OPPORTUNITY FOR STUDENTS TO HEAR ABOUT THE PROGRAMS');
      window.step('');
      window.step('PRACTICE');
      return document.querySelector('#text').textContent;
    }),
    new Promise((r) => setTimeout(() => r('hung'), 5000)),
  ]);
  assert.equal(result, 'PRACTICE');
});
