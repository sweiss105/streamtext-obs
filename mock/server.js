'use strict';
// Mock of StreamText's text-data.ashx caption feed, for development and
// tests. Replays the captured WCTC passage (plus filler) word by word, with
// corrections and speaker changes, and can pretend the event is closed or the
// server is down. Also serves the overlay/ folder so the caption box can be
// opened in a browser.
//
//   node mock/server.js [--port 8080] [--wps 3]
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { buildDemoEntries } = require('../overlay/js/demo-feed');

const OVERLAY_DIR = path.resolve(__dirname, '..', 'overlay');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
};
const FIRST_POSITION = 1000;
const MAX_ENTRIES = 500;

function startMockServer({ port = 0, wordsPerSecond = 3, events = ['WCTC'] } = {}) {
  const entries = buildDemoEntries();
  let position = FIRST_POSITION;
  let state = 'open';
  const timer = setInterval(() => { if (state !== 'paused') position++; }, 1000 / wordsPerSecond);

  function entryAt(p) { return entries[(p - FIRST_POSITION - 1) % entries.length]; }

  function send(res, status, type, body, origin) {
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store' };
    if (origin !== undefined) headers['Access-Control-Allow-Origin'] = origin;
    res.writeHead(status, headers);
    res.end(body);
  }

  function handleFeed(url, req, res) {
    const origin = req.headers.origin;
    const event = url.searchParams.get('event');
    const last = parseInt(url.searchParams.get('last'), 10);
    if (state === 'unavailable') return send(res, 503, 'text/plain', 'Service Unavailable', origin);
    if (state === 'closed' || !events.includes(event)) return send(res, 404, 'text/plain', 'Event not found', origin);
    const items = [];
    if (Number.isFinite(last) && last >= 0) {
      for (let p = Math.max(last + 1, position - MAX_ENTRIES + 1, FIRST_POSITION + 1); p <= position; p++) items.push(entryAt(p));
    }
    return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ lastPosition: position, i: items }), origin);
  }

  function handleStatic(url, res) {
    const rel = decodeURIComponent(url.pathname).replace(/^\/overlay\//, '');
    const file = path.resolve(OVERLAY_DIR, rel);
    if (!file.startsWith(OVERLAY_DIR + path.sep)) return send(res, 404, 'text/plain', 'Not found');
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, 'text/plain', 'Not found');
      send(res, 200, TYPES[path.extname(file)] || 'application/octet-stream', data);
    });
  }

  const server = http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, 'text/plain', 'Bad request'); }
    if (url.pathname === '/text-data.ashx') return handleFeed(url, req, res);
    if (url.pathname === '/mock/state') {
      const next = url.searchParams.get('set');
      if (['open', 'closed', 'unavailable', 'paused'].includes(next)) state = next;
      return send(res, 200, 'text/plain', 'state: ' + state);
    }
    if (url.pathname.startsWith('/overlay/')) return handleStatic(url, res);
    return send(res, 404, 'text/plain', 'Not found');
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const actual = server.address().port;
      resolve({
        port: actual,
        url: `http://127.0.0.1:${actual}`,
        setState(next) { state = next; },
        close() { clearInterval(timer); return new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }); },
      });
    });
  });
}

module.exports = { startMockServer };

if (require.main === module) {
  const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? Number(process.argv[i + 1]) : def; };
  startMockServer({ port: arg('--port', 8080), wordsPerSecond: arg('--wps', 3) }).then((m) => {
    const box = `${m.url}/overlay/captions.html?server=${encodeURIComponent(m.url)}&event=WCTC&debug=1`;
    console.log(`Mock StreamText running at ${m.url}`);
    console.log(`  Feed:        ${m.url}/text-data.ashx?event=WCTC&last=-1`);
    console.log(`  Caption box: ${box}`);
    console.log(`  Close event: ${m.url}/mock/state?set=closed   (also: open, unavailable, paused)`);
  });
}
