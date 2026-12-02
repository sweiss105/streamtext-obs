# StreamText caption boxes for OBS: design

Date: 2026-12-02
Status: draft, awaiting Steve's approval

## Intent

WCTC gets live CART captions through StreamText. Today Steve shows them in OBS by loading StreamText's own player page as a Browser Source, which gives almost no control over the look. Steve comes from graphic design and wants captions to behave like a styled text frame: place a box on the OBS canvas, move and resize it with the normal handles, and style it from a panel, with the live captions rolling up inside it.

Success: Steve can add a caption box to any scene, drag it into place, size it, pick font/size/colors/background from a dock, and see the change live, with no URL editing and no squashed text. Settings survive OBS restarts. It works however Steve arranges that event's show.

## Evidence

The feed findings (captured requests and responses, the 404 case, CORS test, and a summary of StreamText's player logic including `applyDeletes`) are in `docs/research/2026-12-01-streamtext-feed-findings.md`. Key facts for building:

- Response: `{"lastPosition": <int>, "i": [ {"format": "basic", "d": "<url-encoded text>"}, ... ]}`.
- Backspaces arrive as the `\b` character inside the decoded `d` (URL-encoded as `%08`).
- `asr` entries carry `final` as the **string** `"true"` (the player checks `entry.final === "true"`, confirmed in `streamtext-player-app.js?v=20260714`).
- The player script is public at `https://www.streamtext.net/scripts/streamtext-player-app.js?v=20260714` if more detail is needed. It is not copied into this repo.
- Recon on 2026-12-02 from this project's environment: the feed endpoint echoes the request's `Origin` back in `access-control-allow-origin` (including `null`), on the 404 response for the closed WCTC event.

## Users and context

- Operator: Steve (AV/media production, WCTC). Comfortable with OBS and design tools, not a developer.
- OBS machine: macOS, OBS 33.0.3 (obs-websocket 5.x built in).
- Layout: usually lower third over the program feed, sometimes full screen.
- Scene arrangement varies by event. All three are in use: a separate caption box in each scene, one caption box reused in several scenes, and a "Captions" scene or group nested inside other scenes.
- Captioner writes ALL CAPS, word by word, `format: "basic"`.

## Goals (v1)

1. **Caption box** (`captions.html`): an OBS Browser Source (local file) that reads the StreamText feed and renders roll-up captions sized to the box.
2. **Caption dock** (`dock.html`): an OBS Custom Browser Dock that edits a caption box's style live.
3. **Canvas-native sizing**: resizing a box with its handles re-wraps text instead of stretching it.
4. **Settings persist** inside each source in the OBS scene collection.
5. **Works with all three scene arrangements** above.
6. **Test inputs that mimic StreamText**: a demo feed built into the caption box (for testing in OBS on the Mac with nothing to install) and a Node mock server (for development and automated tests).

### Style controls in v1 (Steve's list)

- Font family and font size
- Text color
- Outline: width and color
- Shadow: color, blur, offset
- Background: on/off toggle, color, opacity, corner radius
- Scrolling: roll-up
- Copy style from one box to another

### Also in v1 (my calls, small and needed for the above to look right)

- Font weight (bold) alongside font family.
- Background padding, so text doesn't touch the rounded corners.
- Line spacing; the box's line count is worked out from box height and line spacing.
- Text alignment: left, center, right.
- Double spaces after periods collapsed to one (always on, not a setting).
- A sensible default style for new boxes (white text, black outline, background off, sized for a lower third).

### Later (proposed, not in v1)

- Fade out on silence, fade in on new text
- Sentence case with a keep-in-caps word list
- `>>` speaker changes forced onto a new line (v1 shows `>>` inline as sent)
- Presets ("Lower third", "Full screen")
- Embedded CEA-608 captions (see "Future: CEA-608")
- Other scrolling styles

## Non-goals

- `cprint`, TypeWell and legal formats. Unknown formats are logged and skipped.
- StreamText's official API, translations, access tokens.
- Windows/Linux testing (should work, not verified).

## Anti-goals (failures even if it "works")

- Anything other than caption text appearing on air: no error messages, status badges, placeholders or settings UI in the program output.
- Stretched, squashed or blurry caption text.
- Noticeably more delay than StreamText's own player.
- Losing a box's style after an OBS restart or scene collection reload.
- Caption boxes depending on the dock being open. The dock is only for editing; boxes run on their own.

## Constraints

- No build step, no runtime dependencies, plain HTML/CSS/JS. Node is only needed for the mock server and tests, never on the show machine.
- **No ES modules in the pages.** The dock is likely loaded as a `file://` URL, where Chromium blocks module scripts. Use classic `<script src>` files that attach to one global namespace, written so Node tests can `require` them.
- Caption boxes are loaded through OBS's "Local file" option, which serves them from `http://absolute/<path>`. That is not a secure context, so `crypto.subtle` is unavailable. The obs-websocket auth needs SHA-256, so a small pure-JS SHA-256 is bundled.
- The feed endpoint is unofficial. Check StreamText's terms before relying on it long term.

## Approaches considered

How the dock and the boxes talk to each other, and where settings live:

- **A. obs-websocket (chosen by Steve).** The dock and each box connect to OBS's built-in WebSocket server. The dock sees canvas selection and transforms, so it can follow the selected box and convert handle-stretching into a real resize. Settings are stored inside each source's settings, so they live in the scene collection. It is the same connection CEA-608 needs later. Cost: enable the WebSocket server in OBS once, enter its password in the dock once.
- **B. Local helper program.** A Node server serves pages, stores settings in a file, and relays changes. Needs Node installed and always running on the show machine, and still can't see the canvas: no follow-selection, no handle resizing.
- **C. Hosted pages plus browser storage.** Least code, but relies on the dock and the boxes sharing storage inside OBS (unverified), needs internet, and settings can vanish with a cache clear. No canvas awareness.

## Design

### Repository layout (proposed)

```
overlay/
  captions.html        caption box (Browser Source)
  dock.html            settings panel (Custom Browser Dock)
  js/feed.js           StreamText polling client
  js/demo-feed.js      built-in simulated feed (same interface as feed.js)
  js/caption-buffer.js text buffer: basic + backspaces, asr
  js/text-cleanup.js   space collapsing
  js/renderer.js       roll-up rendering into the box
  js/obs-ws.js         minimal obs-websocket v5 client (+ sha256)
  js/settings.js       settings schema, defaults, validation
mock/
  server.js            mock text-data.ashx
test/                  node:test unit tests
docs/
  setup.md             one-page OBS setup guide for Steve
  obs-test-kit.md      the in-OBS checklist
```

### Feed client (`feed.js`)

Mirrors StreamText's player:

- `GET {server}/text-data.ashx?event={event}&last={position}`, starting at `position = -1`, 5 s timeout, no credentials.
- 200: parse JSON, set `position = lastPosition`, emit entries in `i`.
- 404 ("Event not found", text/plain): status "not active", reset `position = -1`. Check status before `JSON.parse`.
- 403: status "not authorized". 502/503/504: keep position. Other non-200 and network errors: reset to `-1`.
- Interval 500 ms, linear backoff +100 ms per failure, capped at 10 s, reset on any 200.
- `server` defaults to `https://www.streamtext.net` and can be overridden (mock server).

On first connect (`last=-1`) only the current position comes back, so the box starts empty and shows text from that point on, like the official player.

### Test inputs that mimic StreamText

Steve needs something feeding captions to test with in OBS. Two pieces, sharing one script of sample content (the captured WCTC text plus similar filler, with corrections and `>>` changes mixed in):

- **Demo feed, built into the box** (`event=demo`, or a "Demo" toggle in the dock). Runs entirely inside the page and produces the same entries a real feed would: words at ~3 per second with leading spaces, the `"."`, `"%20"`, `"%20NEXT"` sentence pattern, `\b` corrections (including ones that reach back into the previous chunk), and `>>`. The dock can switch the demo to "event closed" to check the box goes blank. Nothing to install on the Mac.
- **Node mock server** (`mock/server.js`, no dependencies). Serves `/text-data.ashx` with the same JSON shape and `lastPosition` behaviour, echoes `Origin` in `access-control-allow-origin` like the real server, and can be switched to 404 "Event not found" (text/plain), 503, or paused. Also serves `overlay/` over http. Used for development and automated tests here; Steve can use it on the Mac if Node is installed, but it isn't required.
- The real network path (CORS from `http://absolute`) is tested against the real StreamText server: even with WCTC closed, a box that can read the 404 "Event not found" response proves cross-origin access works.

### Caption buffer (`caption-buffer.js`)

- `basic` and `caseview`: `decodeURIComponent(d)`, apply backspaces with the player's `applyDeletes` logic; leftover deletes remove characters from the end of the existing text, across chunk and line boundaries.
- `\n` and `\r\n` become line breaks.
- `asr`: an interim span is replaced by each entry until `final === "true"`, then locked.
- Unknown formats: `console.warn` once per format, skip.
- Keep only a bounded tail of text (e.g. last 2,000 characters).

### Renderer (`renderer.js`) and the caption box (`captions.html`)

- The page fills the Browser Source's width and height. Transparent page background.
- Text is laid out to the box width minus padding and anchored to the bottom. The number of visible lines is however many fit in the box height at the chosen font size and line spacing.
- New text appears on the bottom line; when it wraps, lines roll up with a short smooth slide (~150–200 ms).
- Off-screen lines are trimmed from the DOM.
- Background (when on) fills the whole box, with the chosen color, opacity and corner radius.
- Outline uses `-webkit-text-stroke` with `paint-order: stroke fill` (so the outline doesn't eat into letters); shadow uses `text-shadow`.
- When the feed is not active, show nothing, including no background. A debug badge exists only with `debug=1` in the URL, for testing outside OBS.
- Fonts: any font installed on the Mac, by name. The dock offers a list of common macOS fonts plus a free-text field. (Google Fonts can come later.)

### Box identity and setup

A box must know which OBS input it is, to read its own settings.

- Steve adds a box with the dock's **"Add caption box"** button (creates a Browser Source in the current scene, or in the selected group, pointing at `captions.html`, default 1920×200) or by hand (Browser Source → Local file → `captions.html`).
- The dock scans all inputs for browser sources whose local file is `captions.html`. A box whose query lacks its own input UUID, or carries a different one (a duplicated source), is "adopted": the dock sets the local file query to `?box=<inputUuid>&port=<port>&pw=<password>`. This reloads the page once, at setup time only.
- The WebSocket password ends up in the scene collection file (plain text, local machine). Acceptable for a local-only setup; documented in setup.md.
- If OBS doesn't accept a query string on a local file path (checked in the test kit), fallback: the box publishes a random token on load (`BroadcastCustomEvent`), the dock matches it to a source and replies with the UUID, and the password comes from a small `config.js` next to the pages.

### Settings storage and live updates

- Each box's style is a JSON object stored under a custom key (e.g. `wctcCaptions`) in that input's settings, via `SetInputSettings` (overlay mode). obs-browser ignores unknown keys, so this does not reload the page (verified in obs-browser source: `Update()` only reloads on url/css/fps/etc. changes).
- On load, the box calls `GetInputSettings` for its UUID and applies the style.
- Live: the box listens for `InputSettingsChanged` (obs-websocket ≥ 5.4) for its own UUID. Fallback if that doesn't fire for websocket-originated changes: the dock also sends `BroadcastCustomEvent { type: "caption-style", box, style }`.
- Settings include the event name (default `WCTC`, or `demo`) and an optional feed server override.

### Dock (`dock.html`)

- Connects to `ws://127.0.0.1:<port>` (default 4455) with the password (kept in the dock's localStorage).
- **Box picker**: a list of every caption box in the scene collection, labelled by source name, showing which scenes use each one.
- **Follows selection** when it can: on `SceneItemSelected`, if the item is a caption box (directly in the scene or inside a group), the dock switches to it. If the selected item is a nested scene, the dock switches to the caption box inside it when there is exactly one, otherwise leaves the picker as is.
- Edits apply live (debounced ~100 ms).
- Controls in Steve's order: font, size, color, outline, shadow, background (on/off, color, opacity, corners), then padding, line spacing, alignment.
- **Copy style from…**: copies another box's style (everything except event name, server and size).
- Status light per box: live / waiting / event not found / not connected, reported by each box via `BroadcastCustomEvent { type: "caption-status" }` on change and every few seconds.

### Canvas-native resizing, across scene arrangements

OBS's handles scale a source's rendered picture. To make them behave like resizing a text frame:

- The dock subscribes to `SceneItemTransformChanged` (high-volume event; needs the subscription flag).
- When a **caption box's own scene item** has `scaleX` or `scaleY` ≠ 1 and no change has arrived for ~400 ms (drag finished), the dock sets the input's `width`/`height` to the displayed size (`round(sourceWidth × scaleX)`, same for height) and resets that item's scale to 1 with `SetSceneItemTransform`. obs-browser applies width/height changes in place without reloading (verified in source), so captions continue and re-wrap.
- The dock sets bounding box type "none" on caption box items so the swap is exact.

How that plays with each arrangement:

| Arrangement | Behaviour |
|---|---|
| Separate box in each scene | Resize works directly. |
| Box inside a group | Resize the box itself (select it inside the group): works. Scaling the group scales everything in it, as OBS normally does; the dock leaves group transforms alone. |
| "Captions" scene nested in other scenes | Resize the box inside the Captions scene: works, and every scene using the nest updates. Scaling the nested scene item in a parent scene scales the whole picture, as OBS normally does; the dock leaves it alone and shows a hint ("To re-wrap text, resize the box inside its Captions scene"). |
| One box reused in several scenes | The box has one size, like a linked graphic. Resizing it in one scene changes it everywhere it's used; the dock says so ("Used in 3 scenes"). For a different size in one scene, duplicate the box (Duplicate, not Reference), which the dock adopts as a new box. If an item of a shared box is already at a non-1 scale in another scene, the dock leaves those other items' scales alone. |

Limitations: the text looks stretched during the drag until release; auto-fit only happens while the dock is running (otherwise the box simply stays stretched until the dock is next open, which then fixes it).

### Testing

- Unit tests (`node --test`): backspace handling, asr replace/finalize, space collapsing, feed state machine (404 reset, 50x keep, backoff), demo feed output, settings validation, resize maths.
- Browser check with Playwright against the mock server: roll-up behaviour, line fitting at several box sizes, outline/shadow/background rendering, nothing rendered when the event is closed.
- obs-websocket client: a small fake WebSocket server in tests for the auth handshake and request/response framing.
- In-OBS test kit (Steve runs on the Mac, below).

## Build order

1. **OBS test kit (throwaway).** A bare caption box and dock, plus `docs/obs-test-kit.md`. Steve runs it in OBS 33 on the Mac (~10 minutes) and reports results. It checks:
   1. A local-file box can read StreamText's response (404 "Event not found" for the closed WCTC event is enough to prove cross-origin access).
   2. The demo feed shows text in a box.
   3. A Custom Browser Dock accepts a `file://` URL and connects to `ws://127.0.0.1:4455` with the password.
   4. A local file path with a query string works in a Browser Source.
   5. `InputSettingsChanged` reaches the box when the dock changes a setting.
   6. `SceneItemSelected` reaches the dock for a box directly in a scene, inside a group, and for a nested scene item.
   7. Changing width/height from the dock resizes the box in place (no reload).
   8. Whether a closed or hidden dock keeps running.
2. Fix the two open choices (box identity, live-update path) from the results.
3. Build v1 against the mock and demo feed with tests.
4. Steve checks v1 in OBS, then on a live event.

## Future: CEA-608

`SendStreamCaption` (obs-websocket ≥ 5.0) sends caption text into the stream. Exactly one sender is needed to avoid duplicates; a "send to stream captions" toggle on one box is the likely shape, sending each completed line.

## Decisions made by Steve

- Overlay page in OBS reading the StreamText feed directly; test inputs that mimic StreamText.
- v1 controls: font, font size, color, outline, shadow, background on/off, background color, background opacity, background corner radius, roll-up, copy style between boxes.
- Settings via an OBS dock panel from the start.
- Layout: usually lower third over program, sometimes full screen.
- Interaction model: place and resize a box on the canvas, style it from a panel.
- Scene arrangement varies; all three arrangements must work.
- Architecture: approach A (obs-websocket).
- Steve will run an in-OBS test kit before the full build.
- CEA-608: later.

## My calls (for Steve to check)

- Bold, padding, line spacing and alignment included in v1; fade, sentence case, `>>` new line and presets moved to "later".
- Demo feed built into the box so testing on the Mac needs nothing installed; Node mock server for development.
- A box reused in several scenes behaves like a linked graphic (one size everywhere); duplicate it for a different size.
- Scaling a group or nested scene keeps OBS's normal behaviour; re-wrapping happens when the box itself is resized.
- Fonts in v1 are fonts installed on the Mac; Google Fonts later.

## Left to the builder

- Exact dock layout and widgets, animation timings, debounce intervals, default style values.
- Box identity mechanism and live-update path, from the test kit results.
