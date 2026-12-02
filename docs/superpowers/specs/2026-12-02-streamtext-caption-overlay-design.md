# StreamText caption boxes for OBS: design

Date: 2026-12-02
Status: draft, awaiting Steve's approval

## Intent

WCTC gets live CART captions through StreamText. Today Steve shows them in OBS by loading StreamText's own player page as a Browser Source, which gives almost no control over the look. Steve comes from graphic design and wants captions to behave like a styled text frame: place a box on the OBS canvas, move and resize it with the normal handles, and style it from a panel, with the live captions rolling up inside it.

Success: Steve can add a caption box to any scene, drag it into place, size it, pick font/size/colors/background from a dock, and see the change live, with no URL editing and no squashed text. Settings survive OBS restarts.

## Evidence

The feed findings (captured requests and responses, the 404 case, CORS test, and a summary of StreamText's player logic including `applyDeletes`) are in `docs/research/2026-12-01-streamtext-feed-findings.md`. Key facts for building:

- Response: `{"lastPosition": <int>, "i": [ {"format": "basic", "d": "<url-encoded text>"}, ... ]}`.
- Backspaces arrive as the `\b` character inside the decoded `d` (URL-encoded as `%08`).
- `asr` entries carry `final` as the **string** `"true"` (the player checks `entry.final === "true"`, confirmed in `streamtext-player-app.js?v=20260714`).
- The player script is public at `https://www.streamtext.net/scripts/streamtext-player-app.js?v=20260714` if more detail is needed. It is not copied into this repo.
- The mock replays the captured WCTC text in the findings file (about 45 words) and repeats/extends it with similar filler text.

## Users and context

- Operator: Steve (AV/media production, WCTC). Comfortable with OBS and design tools, not a developer.
- OBS machine: macOS, OBS 33.0.3 (obs-websocket 5.x built in).
- Typical layout: lower third over the program feed. Sometimes full-screen captions.
- Captioner writes ALL CAPS, word by word, `format: "basic"`.

## Goals (v1)

1. **Caption box** (`captions.html`): an OBS Browser Source (local file) that reads the StreamText feed and renders roll-up captions sized to the box.
2. **Caption dock** (`dock.html`): an OBS Custom Browser Dock that edits the selected caption box's style live.
3. **Canvas-native sizing**: dragging a box's resize handles re-wraps text instead of stretching it.
4. **Settings persist** inside each source in the OBS scene collection.
5. **Mock feed server** that mimics StreamText so everything is testable without a live event.

### Style controls Steve asked for (priority)

- Font family, font size, (weight)
- Text color
- Background: color and opacity, including fully transparent
- Scrolling style: **roll-up** (the only style in v1)

### Additional controls (my proposals, cheap to include)

- Outline (stroke width and color) and drop shadow, for legibility on transparent backgrounds over video
- Line height, letter spacing, alignment (left, center, right)
- Background padding and corner radius; background drawn behind the whole box or only behind text lines
- Roll-up motion: smooth slide or instant jump
- Fade out after N seconds of no new text; fade back in when text arrives
- Speaker change (`>>`): start on a new line
- Text cleanup: collapse the double space after periods (always on)
- Case: as-is, or sentence case with a "keep in caps" word list (WCTC, names, etc.). Pronoun "I" stays capitalized.
- Starting presets: "Lower third" and "Full screen". "Copy style from another box."

## Non-goals (v1)

- Embedded CEA-608 captions. Planned for later; see "Future: CEA-608". The design keeps the obs-websocket connection that it would need.
- Other scrolling styles (paint-on, pop-on, crawl).
- `cprint`, TypeWell, and legal formats. Unknown formats are logged and skipped.
- StreamText's official API, translations (`language`), access tokens (accept `access-token` as a passthrough setting only if trivial).
- Windows/Linux testing (should work, not verified).

## Anti-goals (failures even if it "works")

- Anything other than caption text ever appearing on air: no error messages, status badges, placeholders, or settings UI in the program output.
- Stretched, squashed, or blurry caption text.
- Noticeably more delay than StreamText's own player.
- Losing a box's style after an OBS restart or scene collection reload.
- Caption boxes depending on the dock being open. The dock is only for editing; boxes run on their own.

## Constraints

- No build step, no runtime dependencies, plain HTML/CSS/JS. Node is only needed for the mock server and tests.
- **No ES modules in the pages.** The dock is likely loaded as a `file://` URL, where Chromium blocks module scripts. Use classic `<script src>` files that attach to one global namespace, written so Node tests can `require` them.
- Caption boxes are loaded through OBS's "Local file" option, which serves them from `http://absolute/<path>`. That is not a secure context, so `crypto.subtle` is unavailable. The obs-websocket auth needs SHA-256, so a small pure-JS SHA-256 is bundled.
- The feed endpoint is unofficial (StreamText's own player uses it). Check StreamText's terms before relying on it long term.

## Approaches considered

How the dock and the boxes talk to each other, and where settings live:

- **A. obs-websocket (chosen by Steve).** The dock and each box connect to OBS's built-in WebSocket server. The dock sees canvas selection and transforms, so it can follow the selected box and convert handle-stretching into a real resize. Settings are stored inside each source's settings, so they live in the scene collection. It is the same connection CEA-608 needs later. Cost: enable the WebSocket server in OBS once, enter its password in the dock once.
- **B. Local helper program.** A Node server serves pages, stores settings in a file, and relays changes. Needs Node installed and always running, and still can't see the canvas: no follow-selection, no handle resizing.
- **C. Hosted pages plus browser storage.** Least code, but relies on the dock and the boxes sharing storage inside OBS (unverified), needs internet, and settings can vanish with a cache clear. No canvas awareness.

## Design

### Repository layout (proposed)

```
overlay/
  captions.html        caption box (Browser Source)
  dock.html            settings panel (Custom Browser Dock)
  js/feed.js           StreamText polling client
  js/caption-buffer.js text buffer: basic + backspaces, asr
  js/text-cleanup.js   spacing, sentence case, keep-caps list
  js/renderer.js       roll-up rendering into the box
  js/obs-ws.js         minimal obs-websocket v5 client (+ sha256)
  js/settings.js       settings schema, defaults, presets, validation
mock/
  server.js            mock text-data.ashx
  wctc-sample.txt      captured WCTC text used for replay
test/                  node:test unit tests
docs/
  setup.md             one-page OBS setup guide for Steve
```

### Feed client (`feed.js`)

Mirrors StreamText's player (findings in the handoff):

- `GET {server}/text-data.ashx?event={event}&last={position}`, starting at `position = -1`, 5 s timeout, no credentials.
- 200: parse JSON, set `position = lastPosition`, emit entries in `i`.
- 404 ("Event not found", text/plain): status "not active", reset `position = -1`. Check status before `JSON.parse`.
- 403: status "not authorized". 502/503/504: keep position. Other non-200 and network errors: reset to `-1`.
- Interval 500 ms, linear backoff +100 ms per failure, capped at 10 s, reset on any 200.
- `server` defaults to `https://www.streamtext.net` and can be overridden (mock).

On first connect (`last=-1`) only the current position comes back, so the box starts empty and shows text from that point on. This matches the official player.

### Caption buffer (`caption-buffer.js`)

- `basic` and `caseview`: `decodeURIComponent(d)`, apply backspaces with the player's `applyDeletes` logic; leftover deletes remove characters from the end of the existing text, across chunk and line boundaries.
- `\n` and `\r\n` become line breaks.
- `asr` (cheap): an interim span is replaced by each entry until `final === "true"`, then locked.
- Unknown formats: `console.warn` once per format, skip.
- Keep only a bounded tail of text (e.g. last 2,000 characters) so memory doesn't grow over a long event.

### Text cleanup (`text-cleanup.js`)

Display-time transform applied to the buffer's text (the buffer keeps the raw text, so backspaces still line up):

- Collapse runs of spaces to one.
- `>>` speaker change: force a line break before it (setting).
- Sentence case (setting): lowercase, then capitalize the first letter of the text and after `.`, `?`, `!` and after `>>`; capitalize standalone `I` and `I'M`, `I'LL`, etc.; restore words on the keep-caps list (whole-word, case-insensitive match; e.g. `WCTC`).

### Renderer (`renderer.js`) and the caption box (`captions.html`)

- The page fills the Browser Source's width and height. Transparent page background.
- Text is laid out to the box width and anchored to the bottom. The number of visible lines is however many fit in the box height at the chosen font size and line height (a designer's text frame, not a "line count" setting).
- New text appears on the bottom line; when it wraps, lines roll up. Smooth mode animates the shift by one line height (~150–200 ms); jump mode shifts instantly.
- Off-screen lines are trimmed from the DOM.
- Fade on silence: after N seconds without new text, fade to transparent; fade in on the next text.
- When the feed is not active, show nothing. A debug badge exists only when `debug=1` is in the URL, for testing outside OBS.
- Web fonts: system fonts by name; optional Google Fonts family (loaded from fonts.googleapis.com when set, falls back to system font if offline).

### Box identity and setup

A box must know which OBS input it is, to read its own settings.

- Steve adds a box either with the dock's **"Add caption box"** button (creates a Browser Source in the current scene pointing at `captions.html`, default size 1920×200 for lower third), or by hand (Browser Source → Local file → `captions.html`).
- The dock scans for browser sources whose local file is `captions.html`. Any box whose URL lacks its own input UUID, or carries a different one (a duplicated source), is "adopted": the dock sets the local file query to `?box=<inputUuid>&port=<port>&pw=<password>`. This causes one page reload, at setup time only.
- Note: the WebSocket password ends up stored in the scene collection file (plain text, local machine). Acceptable for a local-only setup; documented in setup.md.

Open implementation detail: confirm OBS accepts a query string on a local file path. If not, the fallback is a handshake: the box publishes a random token on load (`BroadcastCustomEvent`), and the dock, which can read each browser source's settings, matches it and replies with the box's UUID. That fallback still needs the WebSocket password, so it would come from a small `config.js` next to the pages. The builder picks whichever works in OBS 33.

### Settings storage and live updates

- Each box's style is a JSON object stored under a custom key (e.g. `wctcCaptions`) in that input's settings, via `SetInputSettings` (overlay mode). obs-browser ignores unknown keys, so this does not reload the page (verified in obs-browser source: `Update()` only reloads on url/css/fps/etc. changes).
- On load, the box calls `GetInputSettings` for its UUID and applies the style.
- Live: the box listens for `InputSettingsChanged` (obs-websocket ≥ 5.4) for its own UUID. Fallback if that event doesn't fire for websocket-originated changes: the dock also sends `BroadcastCustomEvent { type: "caption-style", box, style }`.
- Settings include the event name (default `WCTC`) and an optional feed server override, so different boxes could follow different events.

### Dock (`dock.html`)

- Connects to `ws://127.0.0.1:<port>` (default 4455) with the password (stored in the dock's localStorage; it's the dock's own convenience setting).
- **Follows selection**: on `SceneItemSelected`, if the item is a caption box, the dock shows its settings. Also a dropdown listing all caption boxes in the current scene.
- Edits apply live (debounced ~100 ms) to the selected box.
- Controls in the order Steve prioritized: font, size, color, background color/opacity, then the rest grouped under "More".
- Status light per box: live / waiting / event not found / not connected, reported by each box via `BroadcastCustomEvent { type: "caption-status" }` every few seconds and on change.
- Presets: apply "Lower third" or "Full screen" starting styles; "Copy style from…" another box.

### Canvas-native resizing

OBS's handles scale a source's rendered picture. To make them behave like resizing a text frame:

- The dock subscribes to `SceneItemTransformChanged` (high-volume event; requires the subscription flag).
- When a caption box's transform has `scaleX` or `scaleY` ≠ 1 and no change has arrived for ~400 ms (drag finished), the dock sets the input's `width`/`height` to the displayed size (`round(sourceWidth × scaleX)`, same for height) and resets the scale to 1 with `SetSceneItemTransform`.
- obs-browser applies width/height changes in place without reloading (verified in source), so captions continue uninterrupted and re-wrap.
- Requires the item's bounding box type to be "none"; the dock sets that on adopted boxes.
- Limitations: the text looks stretched during the drag until release; this only happens while the dock is running; if the same source is used in two scenes at different scales, the last one resized wins (document this; recommend one source per scene or same size).

### Mock feed server (`mock/server.js`)

Node, no dependencies.

- Serves `GET /text-data.ashx?event=&last=` with the same JSON shape and `lastPosition` semantics, `Access-Control-Allow-Origin` echoing the request origin (like the real server).
- Replays the captured WCTC text word by word at ~3 words/s (configurable), with leading spaces and the `"."` `"%20"` `"%20NEXT"` sentence pattern.
- Injects occasional `\b` corrections (including ones that reach back into the previous chunk) and `>>` speaker changes, and a few `asr` entries behind a flag.
- Control endpoints or keyboard commands to: close the event (404 "Event not found", text/plain), reopen it, return 503, pause.
- Also serves the `overlay/` folder over http for browser testing outside OBS.

### Testing

- Unit tests (`node --test`): backspace handling, asr replace/finalize, cleanup (spacing, sentence case, keep-caps, `>>`), feed state machine (404 reset, 50x keep, backoff), settings validation.
- Browser check with Playwright against the mock: roll-up behaviour, line fitting at several box sizes, fade, nothing rendered when the event is closed.
- obs-websocket: a tiny fake WebSocket server in tests for auth handshake and request/response framing.
- In-OBS checklist (Steve runs; see below).

### Things to verify inside OBS early (spike checklist)

1. A local-file caption box can fetch the live StreamText feed (CORS from `http://absolute`). Recon on 2026-12-02 showed the server echoes the request Origin, including `null`, so this is expected to work.
2. Custom Browser Dock accepts a `file://` URL and can open `ws://127.0.0.1:4455`.
3. `InputSettingsChanged` fires when settings change via `SetInputSettings`.
4. `SceneItemSelected` fires on canvas click.
5. Width/height change via websocket resizes the box in place (page gets a `resize` event, no reload).
6. Local file path with a query string works.
7. Whether a hidden/closed dock keeps running (affects auto-resize only).

## Future: CEA-608

`SendStreamCaption` (obs-websocket ≥ 5.0) sends caption text into the stream. Exactly one sender is needed to avoid duplicates; a "send to stream captions" toggle on one box is the likely shape, sending each completed line. Not in v1.

## Decisions made by Steve

- Overlay page in OBS reading the StreamText feed directly; mock server for development.
- Style priorities: fonts, font sizes, colors, transparent backgrounds, scrolling style.
- Scrolling style: roll-up.
- Settings via an OBS dock panel from the start (not URL parameters).
- Layout: usually lower third over program, sometimes full screen.
- Interaction model: place and resize a box on the canvas, style it from a panel.
- Architecture: approach A (obs-websocket).
- CEA-608: later.

## Left to the builder

- Exact dock layout and control widgets.
- Animation timings, debounce intervals, default styles for presets.
- Whether to use `InputSettingsChanged` or the custom-event fallback, based on the OBS check.
- Box identity mechanism if query strings on local files don't work.
