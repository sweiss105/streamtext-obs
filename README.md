# streamtext-obs

Custom caption boxes for OBS that show WCTC's live StreamText captions. Place and size the boxes on the canvas like any source, and style them from a **Captions** dock: font, size, colour, outline, shadow, background, corners and roll-up layout.

**Start here: [docs/setup.md](docs/setup.md)**, the setup guide for OBS on macOS.

Optional: [docs/obs-test-kit.md](docs/obs-test-kit.md) is a short test kit that checks OBS on your Mac supports everything the boxes rely on.

- Design: [docs/superpowers/specs/2026-12-02-streamtext-caption-overlay-design.md](docs/superpowers/specs/2026-12-02-streamtext-caption-overlay-design.md)
- Feed research: [docs/research/2026-12-01-streamtext-feed-findings.md](docs/research/2026-12-01-streamtext-feed-findings.md)

## What's in here

- `overlay/captions.html`: the caption box (an OBS Browser source).
- `overlay/dock.html`: the Captions dock (an OBS Custom Browser Dock).
- `overlay/js/`: shared code; plain browser scripts, no build step.
- `mock/server.js`: a stand-in for StreamText's caption feed, for testing without a live event.
- `test-kit/`: the OBS compatibility test kit.

## Development

No dependencies. Node 22 runs the tests; the end-to-end tests use Playwright's Chromium.

```bash
npm test
```

```bash
npm run test:e2e
```

Run the mock StreamText server (prints a caption box address to open in a browser):

```bash
npm run mock
```
