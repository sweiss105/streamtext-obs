# streamtext-obs

Custom caption boxes for OBS that read WCTC's live StreamText captions and let you style them from an OBS dock.

**Status:** test kit stage. To check that OBS on your Mac supports everything the caption boxes need, follow [docs/obs-test-kit.md](docs/obs-test-kit.md).

- Design: [docs/superpowers/specs/2026-12-02-streamtext-caption-overlay-design.md](docs/superpowers/specs/2026-12-02-streamtext-caption-overlay-design.md)
- Feed research: [docs/research/2026-12-01-streamtext-feed-findings.md](docs/research/2026-12-01-streamtext-feed-findings.md)

## Development

No dependencies. Node 22 runs the tests; the end-to-end tests use Playwright's Chromium.

```bash
npm test
```

```bash
npm run test:e2e
```
