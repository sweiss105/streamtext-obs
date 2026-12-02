# OBS Test Kit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A throwaway test caption box and test dock that Steve loads into OBS 33 on macOS, which check the eight risky OBS behaviours from the spec's "Build order" and produce a text report he pastes back.

**Architecture:** The reusable pieces (SHA-256 + obs-websocket client, caption buffer, demo feed) go in `overlay/js/` with unit tests, because v1 uses them unchanged. The throwaway kit pages go in `test-kit/` and use those pieces. The box sends its findings to the dock through obs-websocket `BroadcastCustomEvent`, so the dock can assemble one report. A fake obs-websocket server in `test/support/` lets the kit be checked end to end here before Steve sees it.

**Tech Stack:** Plain HTML/CSS/JS (classic scripts), Node 22 `node:test` for unit tests, pre-installed Playwright Chromium for end-to-end checks. No npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-02-streamtext-caption-overlay-design.md` (feed evidence: `docs/research/2026-12-01-streamtext-feed-findings.md`)

## Global Constraints

- No build step, no runtime or dev dependencies (Playwright is used from the pre-installed global copy via `require('playwright')`).
- No ES modules in pages. Every `overlay/js/*.js` file uses this wrapper so it works as a classic script (attaches to `window.STO`) and under Node (`module.exports`):
  ```js
  (function (root, factory) {
    var api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else { root.STO = root.STO || {}; Object.assign(root.STO, api); }
  })(typeof self !== 'undefined' ? self : this, function (root) { /* ... */ return { /* api */ }; });
  ```
- `crypto.subtle` must not be used (pages at `http://absolute/` are not a secure context).
- Target: OBS 33.0.3 on macOS, obs-websocket protocol rpcVersion `1`, default port `4455`, host `127.0.0.1`.
- StreamText check URL: `https://www.streamtext.net/text-data.ashx?event=WCTC&last=-1`.
- Kit pages never need a server: they must work opened as local files.
- Test command: `node --test test/` (unit) and `node --test test/e2e/` (Playwright).

## Review Focus

1. **Passwords with special characters** (`&`, `"`, `#`, spaces, `é`): must survive the query string and the CSS marker. Tested in Task 6 (`resolveIdentity`, `withIdentityCss`, `buildBoxUrls`).
2. **Paths with spaces** (e.g. `/Users/steve/OBS Captions/test-kit/kit-box.html`): the `file://` URL must be percent-encoded and the local-file path must never carry a query from a previous run. Tested in Task 6 (`buildBoxUrls`).
3. **Wrong password or WebSocket server off:** the dock must show a clear error, not hang. Tested in Task 2 (connect rejects with code 4009, and on socket error) and Task 5 (fake server rejects a bad password).
4. **OBS restarts or the socket drops mid-test:** the dock must show "disconnected" and allow reconnecting. Tested in Task 2 (`close` event, pending calls rejected).
5. **Flipped boxes** (negative scale) during auto-fit: fitting must keep the flip. Tested in Task 7 (`fitFromTransform`).

---

### Task 1: Scaffolding and SHA-256 / obs auth

**Files:**
- Create: `package.json`, `overlay/js/sha256.js`, `test/sha256.test.js`

**Interfaces:**
- Produces: `sha256Base64(str: string) -> string` (UTF-8 encode, SHA-256, base64); `obsAuth(password: string, salt: string, challenge: string) -> string` = `sha256Base64(sha256Base64(password + salt) + challenge)`.

- [ ] **Step 1: Create `package.json`** with `"name": "streamtext-obs"`, `"private": true`, scripts `"test": "node --test test/"`, `"test:e2e": "node --test test/e2e/"`. No dependencies.
- [ ] **Step 2: Write failing tests** in `test/sha256.test.js`, comparing against Node's `crypto.createHash('sha256').update(s, 'utf8').digest('base64')`:
  - `sha256Base64('abc') === 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='`
  - `''`, `'é ünï 🎤'`, `'a'.repeat(1000)`, and strings of length 55, 56, 63, 64 (padding edges) match Node.
  - `obsAuth('pa"ss &#1', 'salt', 'chal')` matches the same two-step computation done with Node's crypto.
- [ ] **Step 3: Run** `node --test test/sha256.test.js`. Expected: FAIL (module not found).
- [ ] **Step 4: Implement** `overlay/js/sha256.js`: a standard FIPS 180-4 SHA-256 over a `Uint8Array` from a hand-written UTF-8 encoder (`TextEncoder` is fine where present), plus base64 via `btoa` in browsers / `Buffer` in Node.
- [ ] **Step 5: Run** `node --test test/sha256.test.js`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: add sha256 and obs-websocket auth helper`.

### Task 2: obs-websocket client

**Files:**
- Create: `overlay/js/obs-ws.js`, `test/obs-ws.test.js`

**Interfaces:**
- Consumes: `obsAuth` (Task 1). In browsers, `obs-ws.js` reads it from `root.STO.obsAuth`; in Node, from `require('./sha256')`.
- Produces: `EventSub` constants `{ General: 1, Config: 2, Scenes: 4, Inputs: 8, Transitions: 16, Filters: 32, Outputs: 64, SceneItems: 128, MediaInputs: 256, Vendors: 512, Ui: 1024, All: 2047, SceneItemTransformChanged: 1 << 19 }` and `class ObsWs`:
  - `new ObsWs({ url = 'ws://127.0.0.1:4455', password = '', eventSubscriptions = EventSub.All, WebSocketImpl = root.WebSocket })`
  - `connect() -> Promise<{ obsWebSocketVersion, rpcVersion }>`. Resolves on op 2 Identified. Rejects with `Error` whose `.code` is the close code (4009 = bad password) if the socket closes before Identified, or with code `0` and the message "Could not reach OBS WebSocket server" on a socket error.
  - `call(requestType: string, requestData?: object) -> Promise<object>`. Resolves with `responseData || {}`. Rejects with `Error(comment || 'Request failed')` and `.code = requestStatus.code` when `requestStatus.result` is false.
  - `on(eventType: string, handler: (eventData) => void) -> () => void` (returns an unsubscribe). The special type `'close'` receives `{ code, reason }`.
  - `close() -> void`. Pending calls reject with "Connection closed".
- Protocol (rpcVersion 1, JSON text frames `{ op, d }`): server sends op 0 Hello `{ obsWebSocketVersion, rpcVersion, authentication?: { challenge, salt } }`; client sends op 1 Identify `{ rpcVersion: 1, authentication?: obsAuth(pw, salt, challenge), eventSubscriptions }`; server sends op 2 Identified; events are op 5 `{ eventType, eventIntent, eventData }`; requests are op 6 `{ requestType, requestId, requestData }`; responses are op 7 `{ requestType, requestId, requestStatus: { result, code, comment }, responseData }`.

- [ ] **Step 1: Write failing tests** with an in-memory `FakeSocket` class passed as `WebSocketImpl` (exposes `serverSend(obj)`, `sent[]`, `serverClose(code, reason)`, `serverError()`):
  - `identifies without auth`: Hello without `authentication` → Identify has no `authentication`, `eventSubscriptions` as given; `connect()` resolves after op 2.
  - `identifies with auth`: Hello with `{ challenge: 'c', salt: 's' }` and password `'pw'` → Identify `authentication === obsAuth('pw','s','c')`.
  - `rejects on auth failure`: server closes with 4009 before op 2 → `connect()` rejects, `err.code === 4009`.
  - `rejects on socket error` → `err.code === 0`.
  - `call resolves responseData` and `call rejects with comment and code` (result false, code 600, comment `'No source'`).
  - `dispatches events by type` and the unsubscribe stops delivery.
  - `close event and pending calls rejected` when the server closes after Identified: `'close'` handler gets `{ code: 1006 }`, a pending `call` rejects.
- [ ] **Step 2: Run** `node --test test/obs-ws.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `overlay/js/obs-ws.js` (request ids from an incrementing counter as strings).
- [ ] **Step 4: Run** `node --test test/obs-ws.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: add minimal obs-websocket v5 client`.

### Task 3: Caption buffer

**Files:**
- Create: `overlay/js/caption-buffer.js`, `test/caption-buffer.test.js`

**Interfaces:**
- Produces: `applyDeletes(value: string) -> { remaining: number, result: string }` (the player's algorithm, verbatim from the findings file) and `class CaptionBuffer`:
  - `new CaptionBuffer({ maxChars = 2000, warn = console.warn })`
  - `push(entries: Array<{ format: string, d: string, final?: string }>) -> boolean` (true if the text changed)
  - `text() -> string` (locked text + current asr interim text)
- Rules (from spec): `basic` and `caseview` decode `d`, apply deletes, then remove `remaining` characters from the end of the existing text. `\r\n` and `\r` become `\n`. `asr`: the interim text is replaced by each entry; `final === "true"` (the string) locks it. Unknown formats call `warn` once per format name and are skipped. After each push, keep only the last `maxChars` characters.

- [ ] **Step 1: Write failing tests:**
  - `applyDeletes('ab\b')` → `{ remaining: 0, result: 'a' }`; `applyDeletes('\b\bx')` → `{ remaining: 2, result: 'x' }`.
  - basic append: entries `%20AN`, `%20OPPORTUNITY` → `' AN OPPORTUNITY'`.
  - backspace reaching into earlier chunks: `%20CLASS`, then `%08%08%08%08%08ROOM` (5 deletes, enough to reach the space) → `'ROOM'`; and `%20THE`, `%20CLAS`, `%08%08%08%08%20CLASSROOM` → `' THE CLASSROOM'`.
  - `%0D%0A` → `'\n'`.
  - asr: `{format:'asr', d:'HEL'}`, `{format:'asr', d:'HELLO'}` → `'HELLO'`; then `{format:'asr', d:'HELLO THERE', final:'true'}`, then `{format:'asr', d:' NEXT'}` → `'HELLO THERE NEXT'`; `final: true` (boolean) does **not** lock.
  - unknown format `cprint` twice → skipped, `warn` called once.
  - bounded: pushing 3000 characters with `maxChars: 2000` → `text().length === 2000`, ending with the last character pushed.
- [ ] **Step 2: Run** `node --test test/caption-buffer.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `overlay/js/caption-buffer.js`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add caption buffer with backspace and asr handling`.

### Task 4: Demo feed

**Files:**
- Create: `overlay/js/demo-feed.js`, `test/demo-feed.test.js`

**Interfaces:**
- Consumes: `CaptionBuffer` (tests only).
- Produces:
  - `DEMO_TEXT: string`: the captured WCTC passage from the findings file, continued with about 150 more words of similar college-event text in ALL CAPS, including two `>>` speaker changes.
  - `buildDemoEntries(text = DEMO_TEXT) -> Array<{ format: 'basic', d: string }>`: one entry per word with the leading space inside (`'%20WORD'`). Each sentence end is emitted as `'.'`, then `'%20'`, then the next `'%20WORD'` (the captured pattern). Every 25th word is first sent misspelled (last letter doubled), then corrected by an entry of `'%08%08'` + the right last letter (reaches back across the chunk boundary). `d` is encoded with `encodeURIComponent`.
  - `createDemoFeed({ onEntries, onStatus, wordsPerSecond = 3, setTimeout = root.setTimeout, clearTimeout = root.clearTimeout }) -> { start(), stop(), setClosed(closed: boolean) }`. While open, one entry per tick (corrections are entries of their own) every `1000 / wordsPerSecond` ms, looping forever; calls `onStatus('live')` on start or reopen. While closed, no entries; calls `onStatus('not-active')`.

- [ ] **Step 1: Write failing tests:**
  - every entry has `format === 'basic'` and `decodeURIComponent(d)` doesn't throw.
  - entries contain `'.'` followed by `'%20'` followed by an entry starting `'%20'`.
  - at least one entry contains `'%08'`; at least one decoded entry contains `'>>'`.
  - **round trip:** pushing all of `buildDemoEntries()` through a `CaptionBuffer({ maxChars: 100000 })` gives text whose collapsed-spaces form equals `' ' + DEMO_TEXT` collapsed (corrections resolve to the right words).
  - with fake timers: `start()` → `onStatus('live')`; after 3 ticks `onEntries` called 3 times; `setClosed(true)` → `onStatus('not-active')` and no entries on later ticks; `setClosed(false)` → `'live'` and entries resume; `stop()` cancels the timer.
- [ ] **Step 2: Run** `node --test test/demo-feed.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `overlay/js/demo-feed.js`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add built-in demo caption feed`.

### Task 5: Fake obs-websocket server (test support)

**Files:**
- Create: `test/support/fake-obs.js`, `test/fake-obs.test.js`

**Interfaces:**
- Consumes: `obsAuth` (Task 1) to check passwords; `ObsWs` (Task 2) in its test, using Node 22's global `WebSocket` as `WebSocketImpl`.
- Produces: `startFakeObs({ password = '', inputs = [], scenes = {} }) -> Promise<{ port, state, emit(eventType, eventData), close() }>`.
  - `inputs`: `[{ inputName, inputUuid, inputKind, inputSettings }]`; `scenes`: `{ [sceneName]: [{ sceneItemId, sourceName, sourceUuid, isGroup, sceneItemTransform }] }` (groups are entries in `scenes` too).
  - A minimal RFC 6455 server on `node:http` `upgrade` (handshake with `Sec-WebSocket-Accept`, unmasked server text frames, masked client text frames up to 64 KiB, close frames). Not fragmented.
  - Handles: `GetVersion`, `GetInputList` (optional `inputKind` filter), `GetInputSettings`, `SetInputSettings` (`overlay` defaults to true; after updating, broadcasts `InputSettingsChanged { inputName, inputUuid, inputSettings }`), `BroadcastCustomEvent` (broadcasts `CustomEvent` with `eventData` to all identified clients), `GetSceneItemList` and `GetGroupSceneItemList` (`{ sceneItems }`), `GetSceneItemTransform`, `SetSceneItemTransform` (merges, broadcasts `SceneItemTransformChanged`). Unknown request → `{ result: false, code: 204, comment: 'Unknown request' }`. Wrong password → close 4009.
- [ ] **Step 1: Write failing tests** (real sockets): connects with the right password; wrong password rejects with `code === 4009`; `SetInputSettings` then a second client receives `InputSettingsChanged` with merged settings; `BroadcastCustomEvent` reaches both clients as `CustomEvent`; unknown request rejects with code 204.
- [ ] **Step 2: Run** `node --test test/fake-obs.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `test/support/fake-obs.js`.
- [ ] **Step 4: Run** `node --test test/`. Expected: all PASS.
- [ ] **Step 5: Commit** `test: add fake obs-websocket server`.

### Task 6: Kit box

**Files:**
- Create: `test-kit/kit-box.html`, `test-kit/kit-box.js`, `test-kit/kit-shared.js`, `test/kit-shared.test.js`, `test/e2e/kit-box.e2e.test.js`

**Interfaces:**
- Consumes: `ObsWs`, `EventSub` (Task 2), `CaptionBuffer` (Task 3), `createDemoFeed` (Task 4), `startFakeObs` (Task 5).
- Produces (`test-kit/kit-shared.js`, same wrapper as Global Constraints):
  - `resolveIdentity({ search: string, cssVars: { box, pw, port } }) -> { box, pw, port, via: 'query' | 'css' | null }`. Query params `box`, `pw`, `port` win over CSS vars. CSS values arrive as the raw custom property text (`"…"` with quotes, possibly leading spaces) holding `encodeURIComponent` output; strip quotes and decode. `port` defaults to `4455`.
  - `withIdentityCss(css: string, { box, pw, port }) -> string`: removes any existing line starting `/*sto*/`, then appends `\n/*sto*/:root{--sto-box:"…";--sto-pw:"…";--sto-port:"…";}` with each value `encodeURIComponent`-encoded.
  - `stripIdentityCss(css) -> string`.
  - `buildBoxUrls(path: string, { box, pw, port }) -> { plainPath, localFileWithQuery, fileUrlWithQuery }`. `plainPath` is `path` with anything from the first `?` removed. `localFileWithQuery` is `plainPath + '?' + params`. `fileUrlWithQuery` is `'file://' + encodeURI(plainPath) + '?' + params`. Params are built with `URLSearchParams` in the order box, pw, port.
- Status message the box broadcasts (`BroadcastCustomEvent`, `eventData`), every 2 s and right after any change:
  `{ type: 'kit-status', box, via, loadId, loadedAt, href, origin, width, height, resizeCount, settingsEvents, kitColor, streamtext: { state: 'pending'|'ok'|'blocked', status, body }, dockHeartbeatAgeMs, demoChars }`. `loadId` is random per page load (a changed `loadId` means the page reloaded).
- The dock heartbeat it listens for: `CustomEvent` with `eventData.type === 'kit-dock-heartbeat'`.

- [ ] **Step 1: Write failing unit tests** in `test/kit-shared.test.js`:
  - `resolveIdentity` from query `?box=u1&pw=p%26%22%23%20%C3%A9&port=4456` → `{ box: 'u1', pw: 'p&"# é', port: 4456, via: 'query' }`.
  - from CSS vars `{ box: ' "u2"', pw: '"p%26%22"', port: '' }` → `{ box: 'u2', pw: 'p&"', port: 4455, via: 'css' }`.
  - neither → `via: null`.
  - `withIdentityCss` on the OBS default CSS `body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }` keeps that rule, adds one `/*sto*/` line; applying it twice still has exactly one `/*sto*/` line; `stripIdentityCss` returns the original.
  - `buildBoxUrls('/Users/steve/OBS Captions/test-kit/kit-box.html?box=old', { box: 'u', pw: 'a&b', port: 4455 })` → `plainPath` without `?box=old`; `fileUrlWithQuery === 'file:///Users/steve/OBS%20Captions/test-kit/kit-box.html?box=u&pw=a%26b&port=4455'`.
- [ ] **Step 2: Run** `node --test test/kit-shared.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `test-kit/kit-shared.js`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Build** `test-kit/kit-box.html` + `kit-box.js`. Script tags load, in order: `../overlay/js/sha256.js`, `obs-ws.js`, `caption-buffer.js`, `demo-feed.js`, `kit-shared.js`, `kit-box.js`. Behaviour:
  - Transparent background. Top half: a readable diagnostic panel (dark translucent card, 22 px text) listing every status field with a ✓/✗/… mark. Bottom: demo captions (white, 40 px, black outline, bottom-anchored, overflow hidden so it shows about 3 lines), coloured by `kitColor` when set.
  - Identity: read the query immediately. CSS vars are injected by OBS after load, so re-check `getComputedStyle(document.documentElement)` every 250 ms for 3 s before giving up.
  - StreamText check: one `fetch(STREAMTEXT_CHECK_URL)`. A readable response of any status → `state: 'ok'` with status and first 60 characters of body; a thrown `TypeError` → `'blocked'`.
  - With identity: connect `ObsWs` (`EventSub.General | EventSub.Inputs`). Count `InputSettingsChanged` where `inputUuid === box`, take `inputSettings.kitColor`. Track the dock heartbeat age. Broadcast status as specified.
  - Without identity: the panel says "No identity yet: run the identity tests from the kit dock".
  - Count `resize` events and show `innerWidth × innerHeight`.
- [ ] **Step 6: Write the e2e test** `test/e2e/kit-box.e2e.test.js`: start the fake OBS (password `'pa&ss'`, one browser input with uuid `u1`); open `file://…/test-kit/kit-box.html?box=u1&pw=pa%26ss&port=<port>` in Playwright Chromium at 1280×400; assert:
  - a `kit-status` CustomEvent arrives with `via: 'query'`;
  - `demoChars` grows across two statuses;
  - after `SetInputSettings { kitColor: '#ff0000' }` from a test client, a later status has `kitColor === '#ff0000'`, `settingsEvents === 1` and the same `loadId`;
  - after `page.setViewportSize(1480×440)`, a status shows `width === 1480` and `resizeCount >= 1`.
  - Do not assert on `streamtext` (no internet assumed).
- [ ] **Step 7: Run** `node --test test/e2e/kit-box.e2e.test.js`. Expected: PASS.
- [ ] **Step 8: Take a screenshot** of the box (deviceScaleFactor 1, scratchpad) and look at it: panel readable, captions rolling, transparent elsewhere.
- [ ] **Step 9: Commit** `feat(test-kit): add kit caption box`.

### Task 7: Kit dock

**Files:**
- Create: `test-kit/kit-dock.html`, `test-kit/kit-dock.js`, `test/e2e/kit-dock.e2e.test.js`
- Modify: `test-kit/kit-shared.js`, `test/kit-shared.test.js` (add `fitFromTransform`, `buildReport`)

**Interfaces:**
- Consumes: `ObsWs`, `EventSub`, `withIdentityCss`, `stripIdentityCss`, `buildBoxUrls`, and the status message from Task 6.
- Produces (in `kit-shared.js`):
  - `fitFromTransform(t: { sourceWidth, sourceHeight, scaleX, scaleY }) -> null | { width, height, scaleX, scaleY }`. Returns null when both `|scale|` are within 0.001 of 1. Otherwise `width = Math.round(sourceWidth * |scaleX|)`, same for height, and `scaleX`/`scaleY` set to `Math.sign` of the input (keeps a flip).
  - `buildReport(results: object) -> string`: plain text, one line per check: `[PASS|FAIL|NOT RUN] <n>. <name>: <detail>`, then environment lines (OBS version, obs-websocket version, dock `location.protocol`, box origins seen).

- [ ] **Step 1: Write failing unit tests:**
  - `fitFromTransform({ sourceWidth: 1920, sourceHeight: 200, scaleX: 0.5, scaleY: 1.5 })` → `{ width: 960, height: 300, scaleX: 1, scaleY: 1 }`.
  - scale 1/1 → `null`; scale 1.0004 → `null`.
  - `scaleX: -0.5` → `width: 960, scaleX: -1`.
  - `buildReport` puts `NOT RUN` for missing checks and includes each check number 1–8.
- [ ] **Step 2: Run** `node --test test/kit-shared.test.js`. Expected: FAIL. **Step 3: Implement. Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Build** `test-kit/kit-dock.html` + `kit-dock.js`. Plain, compact layout for a narrow dock (min width 300 px, system font, dark theme matching OBS). Sections, top to bottom:
  1. **Connect:** port (4455), password, Connect button. Errors in plain words: code 4009 → "Wrong password", code 0 → "Can't reach OBS. Is Tools → WebSocket Server Settings → Enable turned on?". On success, show OBS and obs-websocket versions (`GetVersion`) and `location.protocol`. Subscriptions: `EventSub.All | EventSub.SceneItemTransformChanged`. On `'close'`: show "Disconnected" and re-enable Connect. Broadcast the heartbeat `{ type: 'kit-dock-heartbeat', n, at }` every 1 s while connected. Password and port kept in `localStorage` (try/catch).
  2. **Kit boxes:** `GetInputList { inputKind: 'browser_source' }`, keep the ones whose `local_file` or `url` contains `kit-box.html`. Show each with its latest status (from `kit-status` CustomEvents keyed by `box`). Flag "duplicate" when two different `loadId`s report the same `box` within 5 s. Refresh button.
  3. **Run identity tests** (for the chosen box), each waiting up to 10 s for a `kit-status` with matching `box` and `via`:
     - A: `SetInputSettings { is_local_file: true, local_file: localFileWithQuery, css: stripIdentityCss(css) }` → expect `via: 'query'`.
     - B: `{ is_local_file: false, url: fileUrlWithQuery, css: stripIdentityCss(css) }` → expect `via: 'query'`, record `origin`.
     - C: `{ is_local_file: true, local_file: plainPath, css: withIdentityCss(css, …) }` → expect `via: 'css'`.
     - Finish by applying the first passing method in the order A, C, B. Record the streamtext result and origin from each passing run (this is check 1 for both origins).
  4. **Live update test:** a "Change colour" button → `SetInputSettings { kitColor: <random hex> }`. PASS when a status arrives with that `kitColor`, a higher `settingsEvents` and the same `loadId`. If `settingsEvents` didn't move but the colour changed some other way, FAIL with the note "InputSettingsChanged not received".
  5. **Resize test:** read width/height, set `+200`/`+40`. PASS when a status shows the new size, a higher `resizeCount` and the same `loadId`. Then restore the size.
  6. **Canvas resize (auto-fit):** a checkbox, on by default. On `SceneItemTransformChanged` for an item whose source is a kit box, wait until 400 ms pass with no further change, then `GetSceneItemTransform`, `fitFromTransform`, and if non-null: `SetInputSettings { width, height }` and `SetSceneItemTransform { sceneName, sceneItemId, sceneItemTransform: { scaleX, scaleY } }`. Log each fit. PASS once a fit leads to a status with the new size and the same `loadId`.
  7. **Selection log:** on `SceneItemSelected`, look up the item with `GetSceneItemList { sceneName }`, or `GetGroupSceneItemList` if that fails (it's a group). Log the time, the scene or group name, whether it's a group, the source name, and whether the source is a kit box, a nested scene or other. Keep the last 10 entries. Three tick boxes for Steve to confirm: "direct in scene", "inside a group", "nested scene".
  8. **Dock keeps running:** instructions only ("Close this dock, wait 10 s, look at the box's 'dock heartbeat' line, reopen"). The result is read from the box's `dockHeartbeatAgeMs` while the dock is closed; Steve ticks Yes/No.
  9. **Report:** a read-only textarea with `buildReport(results)` and a "Copy" button (`navigator.clipboard.writeText`, falling back to selecting the textarea text with the hint "press ⌘C").
- [ ] **Step 6: Write the e2e test** `test/e2e/kit-dock.e2e.test.js`: fake OBS with one kit box input `u1`, `local_file: '/tmp/x/kit-box.html'`, in scene `Main` as item 5 with transform `{ sourceWidth: 1920, sourceHeight: 200, scaleX: 1, scaleY: 1 }`. Open the dock as a `file://` page, fill password, connect; assert:
  - the versions are shown and the box `u1` is listed;
  - clicking "Change colour" sends `SetInputSettings` with `kitColor` (read from fake `state`), and a simulated `kit-status` reply from the test makes the live-update row show PASS;
  - emitting `SceneItemTransformChanged` with the fake transform set to scale 0.5/1.5 leads, after ≥400 ms, to fake state `inputSettings.width === 960`, `height === 300` and the item's scale back to 1;
  - the wrong password shows "Wrong password".
- [ ] **Step 7: Run** `node --test test/e2e/`. Expected: all PASS.
- [ ] **Step 8: Run the box and dock together** against the fake OBS in one Playwright browser (box at `?box=u1…`, dock connected). Click "Change colour" and "Resize test" and confirm both rows reach PASS. Take a screenshot of the dock at 360×900 and look at it.
- [ ] **Step 9: Commit** `feat(test-kit): add kit dock`.

### Task 8: Steve's test-kit guide

**Files:**
- Create: `docs/obs-test-kit.md`
- Modify: `README.md` (one paragraph pointing to the guide)

- [ ] **Step 1: Write** `docs/obs-test-kit.md` in plain language for Steve, numbered and short:
  1. **Get the files:** on GitHub, switch to branch `claude/gifted-cannon-ixc0cg` → Code → Download ZIP → unzip into `~/Documents/streamtext-obs` (exact path so the instructions match).
  2. **Turn on OBS's WebSocket server:** Tools → WebSocket Server Settings → Enable, keep port 4455, Show Connect Info → copy the password.
  3. **Add the dock:** Docks → Custom Browser Docks → name "Caption Test Kit", URL `file:///Users/<you>/Documents/streamtext-obs/test-kit/kit-dock.html`. If the dock stays blank, write that down (it's check 3) and open the same file in Safari or Chrome instead to carry on.
  4. **Add a test box:** in a test scene, + → Browser → name "Kit Box" → Local file → `test-kit/kit-box.html`, width 1920, height 400.
  5. **Run the checks** in the dock from top to bottom. For the selection log, click the Kit Box on the canvas, then put a copy inside a group and click it, then put the test scene inside another scene and click it there. For the dock check, close the dock for 10 s.
  6. **Send the report:** Copy in the dock → paste it into our chat, plus anything that looked wrong.
  - A short "What each check means" table mapping checks 1–8 to the spec's "Things to verify inside OBS" list.
  - Note: the kit puts the WebSocket password into the test source's settings. Delete the test scene afterwards.
- [ ] **Step 2: Walk through the guide** against the files: every path and file name in it exists in the repo.
- [ ] **Step 3: Run** `node --test test/` and `node --test test/e2e/`. Expected: all PASS.
- [ ] **Step 4: Commit and push** `docs: add OBS test kit guide`, then `git push -u origin claude/gifted-cannon-ixc0cg`.
