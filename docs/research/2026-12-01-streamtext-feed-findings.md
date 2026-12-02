# Handoff: Custom StreamText caption overlay for OBS

## Goal

I'm Steve, AV/media production at WCTC (Waukesha County Technical College). We get live CART captions through StreamText. Right now I show them in OBS by loading StreamText's own player page (`https://www.streamtext.net/player?event=WCTC`) as a Browser Source. I want much more control over how the text is formatted and shown in OBS.

The plan is a **custom caption overlay page**: an HTML/JS page that I add to OBS as a Browser Source. It reads StreamText's raw caption feed itself and draws the text however we choose.

**Don't start building yet.** First, ask me the open questions at the bottom and confirm the plan with me.

The captioner has finished for the day and the WCTC event is closed, so the live feed currently returns `Event not found`. Work from the evidence below, and build a mock feed server so everything can be developed and tested without a live event.

---

## Findings (with evidence)

All of this was captured on 2026-12-01 (live event) and 2026-12-02 (event closed) by inspecting the StreamText player in a browser.

### 1. The player polls a simple, unauthenticated JSON endpoint

Network requests made by `https://www.streamtext.net/player?event=WCTC` on load:

```
GET https://www.streamtext.net/style/player-v2.css?v=20260422 → 200
GET https://www.streamtext.net/scripts/streamtext-player-app.js?v=20260714 → 200
GET https://www.streamtext.net/text-data.ashx?event=WCTC&last=-1 → 200
GET https://www.streamtext.net/text-data.ashx?event=WCTC&last=1784 → 200
```

Endpoint:

```
https://www.streamtext.net/text-data.ashx?event=<EVENT>&last=<POSITION>
```

Optional query params seen in the player source: `&language=<lang>` and `&access-token=<token>`. Neither was needed for the WCTC event.

### 2. Response format (live event)

`last=-1` returns only the current position, with no text. Captured response:

```json
{"lastPosition":1792, "i":[]}
```

`last=<N>` returns every entry after position N, plus the new `lastPosition`. Captured response for `last=1700` (truncated; real capture from the live event):

```json
{"lastPosition":1792, "i":[
 {"format":"basic","d":"%20AN"},{"format":"basic","d":"%20OPPORTUNITY"},{"format":"basic","d":"%20FOR"},
 {"format":"basic","d":"%20STUDENTS"},{"format":"basic","d":"%20TO"},{"format":"basic","d":"%20EXPAND"},
 {"format":"basic","d":"%20THEIR"},{"format":"basic","d":"%20LEARNING%20OUTSIDE"},{"format":"basic","d":"%20OF"},
 {"format":"basic","d":"%20THE"},{"format":"basic","d":"%20CLASSROOM"},{"format":"basic","d":"."},
 {"format":"basic","d":"%20"},{"format":"basic","d":"%20WITH"},{"format":"basic","d":"%20NEARLY"},
 {"format":"basic","d":"%2030"},{"format":"basic","d":"%20STUDENT"},{"format":"basic","d":"%20CLUBS"},
 {"format":"basic","d":"%20AT"},{"format":"basic","d":"%20WCTC"},{"format":"basic","d":"%2C"},
 {"format":"basic","d":"%20THERE"},{"format":"basic","d":"%20ARE"},{"format":"basic","d":"%20MANY"},
 {"format":"basic","d":"%20OPPORTUNITIES"},{"format":"basic","d":"%20FOR"},{"format":"basic","d":"%20INVOLVEMENT"},
 {"format":"basic","d":"%20AND"},{"format":"basic","d":"%20LEADERSHIP"},{"format":"basic","d":"%20DEVELOPMENT"},
 {"format":"basic","d":"."},{"format":"basic","d":"%20"},{"format":"basic","d":"%20ACADEMIC-"},
 {"format":"basic","d":"RELATED"},{"format":"basic","d":"%20CLUBS"},{"format":"basic","d":"%20ARE"},
 {"format":"basic","d":"%20CONNECTED"},{"format":"basic","d":"%20TO"},{"format":"basic","d":"%20SPECIFIC"},
 {"format":"basic","d":"%20PROGRAM"},{"format":"basic","d":"%20AREAS"},{"format":"basic","d":"%2C"},
 {"format":"basic","d":"%20GIVING"} ...
]}
```

Observations:

- `d` is URL-encoded. Decode it with `decodeURIComponent`.
- Text arrives roughly a word at a time, with the leading space inside the chunk.
- This captioner writes in **ALL CAPS**, so a sentence-case option would help readability.
- Only `format: "basic"` was seen during the live capture.
- A sentence boundary looked like `"."`, then `"%20"`, then `"%20NEXT"`, which gives a double space after periods.

### 3. When the event is closed or doesn't exist

Captured on 2026-12-02 after the captioner left:

```
GET https://www.streamtext.net/text-data.ashx?event=WCTC&last=-1
→ HTTP 404, Content-Type: text/plain, body: "Event not found"
```

The body is **not JSON**. The app must check the status before it calls `JSON.parse`.

### 4. How StreamText's own player handles the feed

This is from `streamtext-player-app.js?v=20260714`, a 116 KB browserify bundle. Below is a summary of the relevant modules. Re-fetch the file if you need more detail; it's public.

**Polling module:**

- The default interval is 500 ms. It uses a linear backoff: minimum = interval, maximum = 10 s, step = 100 ms. The backoff resets after each 200 response.
- It starts at `position = -1`. After each 200 response it sets `position = data.lastPosition`, emits `data.i` as entries, and schedules the next poll.
- Status 404, 502, 503 and 504 are treated as warnings (not fatal). 404 means "Event is not active", 403 means "You are not authorized to view this event".
- On 502, 503 or 504 it keeps its position. On any other non-200 response (including 404) it resets `position` to `-1`.
- Each request has a 5 s timeout and `withCredentials: false`.
- There's an optional display `delay` before entries are emitted.

**Format router.** Entries are sent to a handler based on `entry.format`:

| Handler | `format` values |
|---|---|
| basic/cart display | `basic`, `caseview` |
| ASR display | `asr` |
| CPrint display | `cprint` |
| also present | TypeWell display and a "legal" display (didn't extract their format names) |

**`basic` / `caseview` handling (the one WCTC uses):**

- `content = decodeURIComponent(entry.d)`
- **Backspaces:** the text can contain `\b` (backspace) characters. Each `\b` deletes one character before it. Any extra backspaces beyond the start of the chunk delete characters already on screen (they can reach back across earlier chunks and paragraphs). The player's helper:

  ```js
  function applyDeletes(value){
    let chars = value.split(""), deletes = 0;
    for (let i = chars.length - 1; i >= 0; i--) {
      if (chars[i] === "\b") { chars.splice(i,1); deletes++; }
      else if (deletes > 0) { chars.splice(i,1); deletes--; }
    }
    return { remaining: deletes, result: chars.join("") }; // remaining = chars to delete from existing text
  }
  ```

- **"Whole words" mode (optional):** it buffers text and only displays up to the last non-word character (`/[^a-zA-Z_0-9'-]/`), so partial words never show.
- Output goes into a `<p>` inside a container with the class `streamtext-pre-display`. That suggests newlines and spacing are kept with pre-style whitespace. Our renderer should treat `\n` / `\r\n` as line or paragraph breaks.

**`asr` handling:**

- Each entry replaces the current span's text: `textContent = decodeURIComponent(entry.d)`.
- When `entry.final === "true"`, the span is locked and a new one starts. So interim speech recognition results get overwritten until they're final.

**`cprint` handling:**

- Each entry has a command field `TYPE` with the value `NEW`, `INSERT` or `REMOVE`.
- `INSERT` uses `OFFSET` (character index) and `INSERT_STRING`. `REMOVE` uses `OFFSET` and `LENGTH`.
- Style flags are `ITALIC`, `BOLD`, `UNDERLINE`, `SUBSCRIPT` and `SUPERSCRIPT`, set to `"true"` or `"false"`.
- `NEW` starts a fresh document.

Supporting `basic` with backspaces is the priority. Handle `asr` too if it's cheap. For any unknown format, log it and skip it.

### 5. Cross-origin (CORS) access works from other websites

With the event live, I ran this from a page on `https://example.com`:

```js
fetch('https://www.streamtext.net/text-data.ashx?event=WCTC&last=-1')
// → ok: true, body: {"lastPosition":2098, "i":[]}
```

So the feed can be read from other websites, and the overlay can fetch it directly with no proxy.

Caveats:

- `access-control-allow-origin` read as `null` in JS. That's expected, because that header isn't exposed to scripts even when it's present. The body being readable is the proof.
- **Not yet tested: an OBS Browser Source loading a *local file*.** That page has a `null` origin. If the server answers with `*`, it works; if it echoes specific origins, it may not. Test this early inside OBS. If it fails, serve the overlay over a tiny local HTTP server or host it somewhere.

### 6. Other notes

- My workspace couldn't reach streamtext.net from its shell, so all of this was captured through a real browser. Your environment may differ.
- This is an unofficial endpoint that StreamText's own player uses. StreamText also offers an official API. Check their terms before relying on it long-term.

---

## Proposed design (not yet approved)

**Overlay page.** One self-contained HTML file with no build step, used as an OBS Browser Source.

- Event name passed in the URL, e.g. `captions.html?event=WCTC`.
- Polling that matches the player: about 500 ms with backoff, 404 handling, reset to `-1` on 404.
- A text buffer that handles `\b`.
- Rendering controls:
  - Font (including web fonts), size, weight, color, outline/stroke, shadow, letter and line spacing.
  - Case: as-is or sentence case. Sentence case needs care around "I", acronyms like WCTC, and `>>` speaker changes.
  - Background box: color, opacity, padding, corner radius, or transparent.
  - Visible line count (1–4), max width, alignment, position.
  - Roll-up animation vs. instant replace.
  - Fade out after N seconds of silence, fade back in when text arrives.
  - `>>` speaker-change handling: new line, optional color change.
  - Presets: "Lower third", "Full-screen confidence", "Big & bold".
- Status display: when the event isn't active, show nothing on air (optional debug badge).

**Settings.** Version 1 uses URL query parameters. Version 2 (optional) adds a settings page loaded as an **OBS Custom Browser Dock** (View → Docks → Custom Browser Docks) that updates the overlay live. Verify that BroadcastChannel/localStorage actually connects a dock and a browser source inside OBS before committing to that.

**Mock feed server.** A small Node script that serves `/text-data.ashx` exactly like the evidence above:

- Same JSON shape and `lastPosition` behavior.
- Replays the captured WCTC text word by word at realistic speed.
- Injects some `\b` corrections and `>>` speaker changes.
- Can switch to a 404 `Event not found` to test the closed-event case.

The overlay should accept a base URL override (e.g. `&server=http://localhost:8080`) so it can point at the mock.

---

## Open questions to ask me before building

1. Which formatting options matter most? Is anything missing from the list above?
2. Are URL parameters OK for version 1, or do I want the OBS dock settings panel from the start?
3. Where do captions usually sit: a lower third over the program feed, or a full-screen caption output?
4. Which OS is the OBS machine on, and which OBS version?
5. Burned-in captions only, or do I also want **embedded closed captions (CEA-608)** in the stream so YouTube viewers can toggle them? That would mean an OBS Python script or obs-websocket `SendStreamCaption` alongside the overlay.
