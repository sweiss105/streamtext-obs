# Caption Boxes v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The real caption box (`overlay/captions.html`, an OBS Browser Source) and caption dock (`overlay/dock.html`, an OBS Custom Browser Dock) from the spec: roll-up StreamText captions styled live from the dock, settings saved in each source, handles that re-wrap instead of stretch, plus a Node mock of StreamText's feed.

**Architecture:** Classic-script modules in `overlay/js/` attach to `window.STO` and are unit tested under Node. The box reads its identity from a Custom CSS marker the dock writes, reads its style from its own input settings, and gets live changes through both `InputSettingsChanged` and a `caption-style` custom event. The dock talks to OBS only through obs-websocket. The box polls StreamText (or the built-in practice feed) on its own and keeps running with no dock open.

**Tech Stack:** Plain HTML/CSS/JS, Node 22 `node:test`, pre-installed Playwright Chromium. No dependencies.

**Spec:** `docs/superpowers/specs/2026-12-02-streamtext-caption-overlay-design.md`. The test-kit plan `docs/superpowers/plans/2026-12-02-obs-test-kit.md` built the modules reused here (`sha256.js`, `obs-ws.js`, `caption-buffer.js`, `demo-feed.js`) and the fake OBS (`test/support/fake-obs.js`).

## Decisions taken before the test-kit results (spec "Build order" step 2)

- **Box identity = Custom CSS marker** (test-kit method C). obs-browser encodes `?` in local file paths (`browser-source.cpp:497`), so a query on a local file can't work; Custom CSS injection is core obs-browser behaviour. `resolveIdentity` still accepts a query string so boxes can be tested in a normal browser.
- **Live updates use both channels**: `InputSettingsChanged` and `BroadcastCustomEvent { type: 'caption-style' }`. The box applies whichever arrives first and ignores a `rev` it has already applied.
- If the kit later contradicts either, only `obs-helpers.js` and the adopt step in `dock.js` change.

## Global Constraints

- No build step, no runtime or dev dependencies; Playwright from the pre-installed global copy.
- Every `overlay/js/*.js` uses the same UMD wrapper as `overlay/js/sha256.js` (attaches to `window.STO`, `module.exports` under Node). No ES modules. No `crypto.subtle`.
- Target OBS 33.0.3 on macOS, obs-websocket rpcVersion 1, default port 4455, host `127.0.0.1`.
- Settings live under the input-settings key **`wctcCaptions`**.
- Feed: `GET {server}/text-data.ashx?event={event}&last={position}`, default server `https://www.streamtext.net`, 500 ms interval, +100 ms linear backoff per failure capped at 10 s, reset on 200, 5 s request timeout; 404 → "not active" and reset position to −1; 403 → "not authorized"; 502/503/504 keep position; other failures reset to −1. Check status before `JSON.parse`.
- Nothing but caption text (and its background) may ever render in the box when not in `debug=1` mode: no errors, badges or placeholders. When the feed is not live, the box shows nothing, including no background.
- Boxes must keep running and showing captions with the dock closed and with the OBS WebSocket connection lost.
- Test commands: `node --test 'test/*.test.js'` (unit) and `node --test 'test/e2e/*.test.js'` (e2e).
- `test-kit/` is left untouched until Steve has run it.

## Review Focus

1. **OBS restarts or the WebSocket drops while a box is on air:** captions keep updating from the feed, and the box reconnects within ~5 s. Tested in Task 5 (fake OBS closed mid-test).
2. **Settings that are missing keys, have wrong types or come from a hand-edited scene collection:** the box renders with defaults, never blank or broken. Tested in Task 2 (`normalizeSettings`).
3. **Event names with spaces or symbols** (`WCTC Graduation & Awards`): URL-encoded in the feed request. Tested in Task 3.
4. **A duplicated caption source** (OBS "Duplicate" copies the old CSS marker): the dock re-marks it with its own UUID so two boxes never share settings. Tested in Task 6.
5. **Extreme sizes** (font bigger than the box, a 40 px-tall box): at least one line shows, no exceptions. Tested in Task 2 (`visibleLines`) and Task 5 (tiny box).

---

### Task 1: OBS helpers (identity, fit, box detection)

**Files:**
- Create: `overlay/js/obs-helpers.js`, `test/obs-helpers.test.js`

**Interfaces:**
- Produces:
  - `resolveIdentity`, `withIdentityCss`, `stripIdentityCss`: same contracts and tests as in `test-kit/kit-shared.js` (copy them; the kit stays untouched and will be deleted later).
  - `fitFromTransform(t: { sourceWidth, sourceHeight, scaleX, scaleY, boundsType?, boundsWidth?, boundsHeight? }) -> null | { width, height, scaleX, scaleY, boundsType: 'OBS_BOUNDS_NONE' }`. With `boundsType` set and not `'OBS_BOUNDS_NONE'`: size = `round(boundsWidth) × round(boundsHeight)`, scales = sign of the input scales. Otherwise as in the kit (null within 0.001 of scale 1, flips kept).
  - `boxPathFromSettings(s: { local_file?, url?, is_local_file? }) -> string | null`: the local file path without any query, or the decoded path of a `file://` URL; null otherwise.
  - `isCaptionBoxSettings(s) -> boolean`: `boxPathFromSettings(s)` ends with `/captions.html`.
- [ ] **Step 1: Write failing tests:** the kit's identity tests (renamed module), the kit's three `fitFromTransform` tests, plus:
  - bounds: `{ sourceWidth: 1920, sourceHeight: 200, scaleX: 1, scaleY: 1, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: 1200.4, boundsHeight: 180 }` → `{ width: 1200, height: 180, scaleX: 1, scaleY: 1, boundsType: 'OBS_BOUNDS_NONE' }`.
  - `isCaptionBoxSettings({ local_file: '/Users/s/streamtext-obs/overlay/captions.html' })` true; `{ is_local_file: false, url: 'file:///Users/s/OBS%20Stuff/overlay/captions.html?x=1' }` true; `{ local_file: '/x/kit-box.html' }` false; `{ url: 'https://example.com/captions.html' }` false.
- [ ] **Step 2: Run** `node --test test/obs-helpers.test.js`. Expected: FAIL (module missing). **Step 3: Implement. Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add OBS helper module for identity, fitting and box detection`.

### Task 2: Settings and style

**Files:**
- Create: `overlay/js/settings.js`, `test/settings.test.js`

**Interfaces:**
- Produces:
  - `SETTINGS_KEY = 'wctcCaptions'`
  - `DEFAULTS = { source: 'streamtext', event: 'WCTC', server: '', practiceClosed: false, fontFamily: 'Helvetica Neue', bold: true, fontSize: 48, color: '#ffffff', outlineWidth: 4, outlineColor: '#000000', shadowOn: true, shadowColor: '#000000', shadowBlur: 6, shadowX: 2, shadowY: 2, bgOn: false, bgColor: '#000000', bgOpacity: 0.6, bgRadius: 12, padding: 16, lineHeight: 1.25, align: 'left', rev: 0 }`
  - `normalizeSettings(raw: any) -> Settings`: starts from `DEFAULTS`; copies only known keys of the right type; clamps numbers (fontSize 12–200, outlineWidth 0–20, shadowBlur 0–50, shadowX/shadowY −50–50, bgOpacity 0–1, bgRadius 0–200, padding 0–200, lineHeight 0.8–3, rev ≥ 0); colours must match `/^#[0-9a-f]{6}$/i` (lower-cased); `align` ∈ left/center/right; `source` ∈ streamtext/demo; `event` trimmed, empty → `'WCTC'`; `server` must be `''` or start with `http://`/`https://` (trailing `/` removed); `fontFamily` trimmed, empty → default, max 100 chars.
  - `STYLE_KEYS`: every key except `source`, `event`, `server`, `practiceClosed`, `rev`.
  - `copyStyle(from: Settings, to: Settings) -> Settings`: `to` with every `STYLE_KEYS` value taken from `from`.
  - `styleToCss(s: Settings) -> { box: { background, borderRadius, padding }, text: { fontFamily, fontWeight, fontSize, lineHeight, color, textAlign, webkitTextStroke, textShadow } }` (all strings). `fontFamily` = `'"' + name (with `"` and `\` escaped) + '", -apple-system, "Helvetica Neue", Arial, sans-serif'`; `fontWeight` `'700'`/`'400'`; `webkitTextStroke` = `(2 × outlineWidth) + 'px ' + outlineColor`, or `'0px transparent'` when 0 (the stroke is centred and `paint-order: stroke fill` hides the inner half); `textShadow` `'Xpx Ypx Bpx color'` or `'none'`; `background` = `rgba(r, g, b, opacity)` or `'transparent'`.
  - `visibleLines(boxHeight: number, s: Settings) -> number` = `max(1, floor((boxHeight − 2·padding) / (fontSize·lineHeight)))`.
  - `cleanText(text: string) -> string`: runs of spaces/tabs → one space; no space at the very start or right after a newline.
- [ ] **Step 1: Write failing tests:**
  - `normalizeSettings(undefined)` deep-equals `DEFAULTS`; `normalizeSettings({ fontSize: '72', color: 'red', bgOpacity: 4, align: 'justify', event: '  ', server: 'ftp://x', extra: 1 })` → `fontSize: 48` (wrong type), `color: '#ffffff'`, `bgOpacity: 1`, `align: 'left'`, `event: 'WCTC'`, `server: ''`, no `extra` key; `{ fontSize: 500, color: '#FFAA00', server: 'http://localhost:8080/' }` → `200`, `'#ffaa00'`, `'http://localhost:8080'`.
  - `copyStyle({ ...DEFAULTS, fontSize: 80, event: 'A' }, { ...DEFAULTS, event: 'B' })` → `fontSize: 80`, `event: 'B'`.
  - `styleToCss`: defaults give `webkitTextStroke: '8px #000000'`, `textShadow: '2px 2px 6px #000000'`, `background: 'transparent'`; `bgOn: true, bgColor: '#102030', bgOpacity: 0.5` → `'rgba(16, 32, 48, 0.5)'`; `fontFamily: 'My "Font"'` → starts `'"My \\"Font\\"", '`.
  - `visibleLines(200, DEFAULTS)` → `2`; `visibleLines(40, DEFAULTS)` → `1`; `visibleLines(1080, { ...DEFAULTS, fontSize: 200 })` → `4`.
  - `cleanText(' THE CLASSROOM.  WITH\n  NEXT')` → `'THE CLASSROOM. WITH\nNEXT'`.
- [ ] **Step 2: Run** `node --test test/settings.test.js`. Expected: FAIL. **Step 3: Implement. Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add caption settings, validation and style mapping`.

### Task 3: StreamText feed client

**Files:**
- Create: `overlay/js/feed.js`, `test/feed.test.js`

**Interfaces:**
- Produces: `createFeed({ server = 'https://www.streamtext.net', event, onEntries, onStatus, fetch = root.fetch, setTimeout, clearTimeout, interval = 500, timeoutMs = 5000 }) -> { start(), stop() }`.
  - `onStatus(state)` only on change; states `'waiting'` (on start), `'live'`, `'not-active'`, `'not-authorized'`, `'unavailable'` (502/503/504), `'error'` (anything else, network errors, timeouts, bad JSON).
  - `onEntries(entries)` only for non-empty `i`.
  - Uses `AbortController` for the timeout when present.
- [ ] **Step 1: Write failing tests** with a scripted fake `fetch` (records URLs, returns `{ status, text: async () => body }`) and fake timers (record delays):
  - first URL is `https://www.streamtext.net/text-data.ashx?event=WCTC&last=-1`; after `{"lastPosition":1792,"i":[]}` the next is `&last=1792` with delay 500, status `'live'`, no `onEntries`.
  - entries are emitted and the position advances.
  - 404 text/plain `Event not found` → `'not-active'`, no JSON error, next URL `last=-1`, delay 600; a second 404 → delay 700.
  - 503 → `'unavailable'`, position kept.
  - 403 → `'not-authorized'`; a thrown network error → `'error'`, position reset.
  - backoff caps at 10000 after many failures and resets to 500 after a 200.
  - event `'WCTC Graduation & Awards'` → `event=WCTC%20Graduation%20%26%20Awards`; server `'http://localhost:8080'` used as given.
  - `stop()` cancels the pending timer and ignores a response that arrives afterwards.
- [ ] **Step 2: Run** `node --test test/feed.test.js`. Expected: FAIL. **Step 3: Implement. Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add StreamText feed client`.

### Task 4: Mock StreamText server

**Files:**
- Create: `mock/server.js`, `test/mock-server.test.js`
- Modify: `package.json` (script `"mock": "node mock/server.js"`)

**Interfaces:**
- Consumes: `buildDemoEntries` (demo-feed.js).
- Produces: `startMockServer({ port = 0, wordsPerSecond = 3, events = ['WCTC'] }) -> Promise<{ port, url, setState(state: 'open'|'closed'|'unavailable'|'paused'), close() }>`. Run directly (`node mock/server.js [--port 8080]`) it listens on 8080 and prints the box URL and control URLs.
  - `GET /text-data.ashx?event=&last=`: positions start at 1000 and advance by one entry per tick; entry at position p is `entries[(p − 1001) mod n]`. `last=-1` → `{"lastPosition":<pos>, "i":[]}`; `last=N` → entries N+1…pos (at most 500). Unknown event or state `closed` → 404 `text/plain` `Event not found`; `unavailable` → 503; `paused` stops advancing. `Access-Control-Allow-Origin` echoes the request `Origin` (including `null`); `Cache-Control: no-store`.
  - `GET /mock/state?set=closed|open|unavailable|paused` changes state (for Steve's browser and for tests).
  - Static files: `/overlay/*` served from the repo's `overlay/` folder with correct content types; anything outside it → 404.
- [ ] **Step 1: Write failing tests** (real HTTP with `fetch`): `last=-1` shape; after ~400 ms at `wordsPerSecond: 10`, `last=<that position>` returns ≥2 entries whose `d` match `buildDemoEntries()` from the start; unknown event → 404 text/plain body `Event not found`; `/mock/state?set=closed` → 404, then `open` → 200; `Origin: null` echoed; `/overlay/js/feed.js` served as JavaScript; `/overlay/../package.json` → 404.
- [ ] **Step 2: Run** `node --test test/mock-server.test.js`. Expected: FAIL. **Step 3: Implement. Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add mock StreamText server`.

### Task 5: Renderer and caption box

**Files:**
- Create: `overlay/js/renderer.js`, `overlay/js/caption-box.js`, `overlay/captions.html`, `test/e2e/caption-box.e2e.test.js`

**Interfaces:**
- Consumes: Tasks 1–4, `ObsWs`/`EventSub`, `CaptionBuffer`, `createDemoFeed`, `startFakeObs`.
- Produces:
  - `createRenderer(root: HTMLElement) -> { applyStyle(settings), setText(text), setActive(active: boolean), relayout() }`. DOM: `#box` (fills the page, background/radius/padding, `opacity` 0↔1 with a 300 ms transition) → `#window` (anchored to the bottom of `#box`, height = `visibleLines × fontSize × lineHeight` px, overflow hidden) → `#text` (absolutely positioned at the bottom, `white-space: pre-wrap`, `paint-order: stroke fill`). `setText` keeps only the last 1500 characters (cut at a space), and when `#text` grows by d px it starts at `translateY(d)` and transitions to 0 over 180 ms. `relayout()` runs on `resize`.
  - The box page posts `CustomEvent { type: 'caption-status', box, loadId, state, source, event, width, height }` on change and every 3 s, where `state` is the feed state (`'live'`, `'waiting'`, `'not-active'`, …).
  - Accepts `caption-style` custom events `{ type: 'caption-style', box, settings }`.
- Behaviour of `caption-box.js`:
  - Identity: `resolveIdentity` from `location.search` and the `--sto-*` CSS vars, polled every 250 ms for 3 s, then every 2 s (Custom CSS can arrive late).
  - Without identity (browser testing): settings = `normalizeSettings` of query params `source`, `event`, `server` merged over `DEFAULTS`.
  - With identity: connect `ObsWs` (`General | Inputs`); `GetInputSettings` → `normalizeSettings(inputSettings.wctcCaptions)`; apply `InputSettingsChanged` (own UUID) and `caption-style` (own box) whenever the incoming `rev` is greater than the applied one, or equal with different content. On `close`, retry every 5 s; captions keep running meanwhile.
  - Feed: `source: 'demo'` → `createDemoFeed` with `setClosed(practiceClosed)`; else `createFeed({ server: server || default, event })`. Restart the feed only when `source`, `event` or `server` changes; on restart clear the buffer.
  - Entries → `CaptionBuffer.push` → `renderer.setText(cleanText(buffer.text()))`. `setActive(state === 'live' && text !== '')`.
  - `debug=1` in the query shows a small badge with identity, feed state and connection; never otherwise.
- [ ] **Step 1: Write the e2e test** (mock server at `wordsPerSecond: 10`, fake OBS with input `u1` whose settings hold `wctcCaptions: { server: mock.url, event: 'WCTC', bgOn: true }`; page served by the mock at `/overlay/captions.html?box=u1&port=<obs>`, viewport 1280×200):
  - `#text` contains `AN OPPORTUNITY` within 5 s and `#box` has opacity 1;
  - `#window` height equals `2 × 48 × 1.25` px (two lines fit in 200 px);
  - after `SetInputSettings { wctcCaptions: { …, fontSize: 64, rev: 5 } }`, `#text` font-size becomes `64px` and the `caption-status` `loadId` is unchanged;
  - after a `caption-style` custom event with `rev: 6` and `color: '#ff0000'`, the colour applies; a later one with `rev: 4` is ignored;
  - `mock.setState('closed')` → `#box` opacity 0 within 3 s and status `'not-active'`; `open` → visible again;
  - close the fake OBS → captions keep growing for 2 s (Review Focus 1);
  - a 1280×40 viewport still shows one line (Review Focus 5);
  - `?source=demo` with no identity shows practice text;
  - without `debug=1` there is no badge element in the DOM.
- [ ] **Step 2: Run** `node --test test/e2e/caption-box.e2e.test.js`. Expected: FAIL (page missing).
- [ ] **Step 3: Implement** `renderer.js`, `caption-box.js`, `captions.html` (transparent body, `margin: 0`, `overflow: hidden`; script order: sha256, obs-ws, obs-helpers, settings, caption-buffer, demo-feed, feed, renderer, caption-box).
- [ ] **Step 4: Run** the e2e test. Expected: PASS. Take a screenshot at 1920×200 with `bgOn` (scale 1) and look at it: roll-up text, outline, background, nothing else.
- [ ] **Step 5: Commit** `feat: add caption box with roll-up renderer`.

### Task 6: Dock core (connect, find and adopt boxes, add box, status)

**Files:**
- Create: `overlay/dock.html`, `overlay/js/dock.js`, `test/e2e/dock.e2e.test.js`
- Modify: `test/support/fake-obs.js` (add a `port` option so a test can restart it on the same port, `GetSceneList`, and `RemoveInput` emitting `InputRemoved`)

**Interfaces:**
- Consumes: Tasks 1–2, `ObsWs`.
- Behaviour:
  - **Connect:** port + password (localStorage, try/catch). Auto-connects on load when a password or port was saved. After a drop, retries every 5 s and shows "Reconnecting…". Errors in plain words (4009 → "Wrong password"; code 0 → "Can't reach OBS. Turn on Tools → WebSocket Server Settings → Enable WebSocket server."). The password field is cleared from view but kept.
  - **Find boxes:** `GetInputList { inputKind: 'browser_source' }` + `GetInputSettings` each, keep `isCaptionBoxSettings`. Scene usage: `GetSceneList`, then `GetSceneItemList` per scene (and `GetGroupSceneItemList` for `isGroup` items) → for each box the list of scene/group names it appears in. Refresh on connect, on `InputCreated`/`InputRemoved`/`SceneItemCreated`/`SceneItemRemoved`/`InputNameChanged` (debounced 300 ms) and with a Refresh button.
  - **Adopt:** a box whose CSS (falling back to `GetInputDefaultSettings` CSS when absent) lacks a marker for its own UUID, port and password gets `css: withIdentityCss(stripIdentityCss(css), { box: uuid, pw, port })`; a box with no `wctcCaptions` gets `normalizeSettings({})` in the same `SetInputSettings` call. A duplicate carrying another UUID's marker is re-marked (Review Focus 4).
  - **Box picker:** `<select>` of boxes labelled `Name · in Scene A, Scene B` (or `· not in any scene`), with a status dot from that box's latest `caption-status`: green live, amber waiting/unavailable, grey not active, red not authorized/error or no report for 10 s ("not connected").
  - **Add caption box:** `CreateInput` in the current preview scene (fallback program scene) named `Captions`, `Captions 2`, … with `is_local_file: true`, `local_file` = the dock's own `file://` path with `dock.html` → `captions.html`, `width: 1920`, `height: 200`, `wctcCaptions: normalizeSettings({})`; then adopt and select it. Disabled with a hint when the dock isn't loaded from a file.
  - Exposes `window.STO_DOCK = { selectBox(uuid), current() }` for the next tasks and tests.
- [ ] **Step 1: Write the e2e test** (fake OBS: browser inputs `c1` captions box in scenes `Main` and `Wide`, `k1` kit box, `c2` a duplicate whose CSS carries `--sto-box:"c1"`; dock opened as `file://…/overlay/dock.html`):
  - connects with the password; wrong password shows "Wrong password";
  - picker lists `c1` and `c2` only; `c1`'s label contains `Main` and `Wide`;
  - after connecting, both have a marker for their own UUID in `css`, keep the default CSS rule, and have a `wctcCaptions` object (Review Focus 4);
  - a `caption-status` with `state: 'live'` for `c1` turns its dot green; with no report for 10 s it shows "not connected" (use a shortened timeout hook `?statusStaleMs=500` read by the dock only in tests);
  - closing the fake OBS shows "Reconnecting…"; restarting it on the same port reconnects without a click;
  - "Add caption box" creates `Captions` in `Main` with the computed `local_file` and selects it.
- [ ] **Step 2: Run** `node --test test/e2e/dock.e2e.test.js`. Expected: FAIL. **Step 3: Implement. Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add caption dock connection and box management`.

### Task 7: Dock style editor

**Files:**
- Modify: `overlay/dock.html`, `overlay/js/dock.js`, `test/e2e/dock.e2e.test.js`

**Interfaces:**
- Consumes: Task 2 (`normalizeSettings`, `copyStyle`, `SETTINGS_KEY`), Task 6.
- Behaviour:
  - Controls for the selected box, in Steve's order: **Text**: font (input + `<datalist>` of common macOS fonts: Helvetica Neue, Arial, Avenir Next, Futura, Gill Sans, Verdana, Tahoma, Trebuchet MS, Georgia, Menlo, SF Pro Display, Roboto if installed), bold, size, colour. **Outline**: width, colour. **Shadow**: on, colour, blur, x, y. **Background**: on, colour, opacity (slider 0–100 %), corner radius. **Layout**: padding, line spacing, alignment. **Captions**: source (StreamText event / Practice feed), event name, practice "Event closed" toggle, advanced feed server.
  - Any change → `normalizeSettings` → `rev = Date.now()` → after 100 ms debounce: `SetInputSettings { inputUuid, inputSettings: { wctcCaptions } }` and `BroadcastCustomEvent { eventData: { type: 'caption-style', box, settings } }`.
  - Switching boxes loads that box's `wctcCaptions` into the controls without sending anything.
  - **Copy style from…**: a select of the other boxes and a Copy button → `copyStyle(other, current)` then the same save path.
- [ ] **Step 1: Add e2e tests:** changing size to 64 and colour to `#ff0000` produces one `SetInputSettings` (after the debounce) whose `wctcCaptions.fontSize === 64`, `color === '#ff0000'`, `rev > 0`, and a matching `caption-style` event; switching to `c2` shows `c2`'s values and sends nothing; "Copy style from c1" onto `c2` copies `fontSize` but keeps `c2`'s `event`; choosing "Practice feed" sets `source: 'demo'`.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement. Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Run box + dock together** (mock server serves both pages over http; fake OBS): change the font size in the dock and see `#text` font-size change in the box page. Screenshot the dock at 340 px wide and look at it.
- [ ] **Step 6: Commit** `feat: add caption dock style editor`.

### Task 8: Dock canvas behaviour (follow selection, re-wrap on resize, hints)

**Files:**
- Modify: `overlay/js/dock.js`, `overlay/dock.html`, `test/e2e/dock.e2e.test.js`

**Interfaces:**
- Consumes: Task 1 (`fitFromTransform`), Task 6 scene usage data.
- Behaviour:
  - Subscriptions: `EventSub.All | EventSub.SceneItemTransformChanged`.
  - **Follow selection:** on `SceneItemSelected`, resolve the item (`GetSceneItemList`, fallback `GetGroupSceneItemList`; no caching of whether it's a caption box). A caption box → select it. A nested scene item → if that scene contains exactly one caption box (directly or in its groups), select it and show "To re-wrap text, resize the box inside the scene “X”"; otherwise leave the picker. Anything else → no change.
  - **Re-wrap on resize:** on `SceneItemTransformChanged` for a caption box item, wait for 400 ms of quiet, `GetSceneItemTransform`, `fitFromTransform`; if non-null, `SetInputSettings { width, height }` then `SetSceneItemTransform { scaleX, scaleY, boundsType: 'OBS_BOUNDS_NONE' }`. When the box is used in more than one scene, show "Used in N scenes: its size changes everywhere". A "Re-wrap after resizing" checkbox (on by default, saved in localStorage) turns this off.
- [ ] **Step 1: Add e2e tests:** selecting `c2`'s item selects `c2`; selecting a nested-scene item whose scene holds `c1` selects `c1` and shows the hint; scaling `c1`'s item to 0.5 × 1.5 leads to `width 960, height 300`, scale 1 and `boundsType 'OBS_BOUNDS_NONE'`; an item with `boundsType 'OBS_BOUNDS_SCALE_INNER'` and bounds 1200×180 becomes 1200×180 with bounds off; with the checkbox off nothing changes; the shared-box note appears for `c1`.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement. Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: dock follows canvas selection and re-wraps resized boxes`.

### Task 9: Setup guide and wrap-up

**Files:**
- Create: `docs/setup.md`
- Modify: `README.md`

- [ ] **Step 1: Write `docs/setup.md`** for Steve, plain language:
  1. Get the files (main branch ZIP → `~/Documents/streamtext-obs`).
  2. Turn on the WebSocket server, copy the password.
  3. Add the dock: Custom Browser Dock → `file:///Users/YOURNAME/Documents/streamtext-obs/overlay/dock.html`; allow Documents access.
  4. Connect, then **Add caption box** (or add a Browser source → Local file → `overlay/captions.html`; the dock picks it up).
  5. Style it: select the box on the canvas; the dock follows. Drag handles to size it; the text re-wraps.
  6. Before a show: set the event name (`WCTC`); use **Practice feed** to rehearse without a captioner.
  7. Layouts: one box per scene, one box reused (one size everywhere; duplicate for a different size), or a Captions scene nested in others (resize the box inside the Captions scene).
  8. Troubleshooting: blank box (event not live yet is normal: nothing shows until the captioner starts), dock says "Wrong password", grey status dot, testing in a browser with the mock server (`npm run mock`, then open the printed URL with `&debug=1`).
  - Note that the WebSocket password is stored in each caption source's Custom CSS in the scene collection.
- [ ] **Step 2: Update `README.md`**: what the project is, link to `docs/setup.md` as the main guide, the test kit as an optional check, development commands (`npm test`, `npm run test:e2e`, `npm run mock`).
- [ ] **Step 3: Check every path in the guide exists**, then run `node --test 'test/*.test.js'` and `node --test 'test/e2e/*.test.js'`. Expected: all PASS.
- [ ] **Step 4: Commit and push** `docs: add caption box setup guide`.
