# E2E Suite Routing, Harnesses & Deterministic Timing

See root [../AGENTS.md](../AGENTS.md) for global engineering, hygiene, and CI rules.

## Running Suites

```bash
EXT_DIR=dist/chrome npm test                  # full 10-suite matrix
XM_SKIP_LEGACY=1 EXT_DIR=dist/chrome npm test # fast loop (skips legacy-* suites)
EXT_DIR=dist/safari npm test                  # full 10-suite Safari artifact matrix
XM_SAFARI=1 EXT_DIR=dist/chrome npm test      # full 10-suite Safari transform matrix
```

`test/run.mjs` always runs `scripts/validate.mjs` before launching Playwright workers.

## Suite Routing Table

| Suite | UI / Scope | Harness | Extend Here When |
| --- | --- | --- | --- |
| `test/mock-feed-e2e.mjs` | x-web Home feed masonry, virtualizer, tabs, mute, scroll | `test/e2e-harness.mjs` | Home layout, card placement, paging, or column math |
| `test/mock-overlay-e2e.mjs` | x-web side panels, two-pane post window, history, media | `test/e2e-harness.mjs` | Overlay host, panel LRU pool, post transitions, or thread panes |
| `test/mock-settings-e2e.mjs` | x-web popup, theme, i18n, changelog, settings bridge | `test/e2e-harness.mjs` | Popup UI, theme overrides, `i18n.js`, or storage sync |
| `test/legacy-feed-e2e.mjs` | client-web Home scroller, board placement, new entries | `test/e2e-harness.mjs` | Legacy `client-web/board.js` or `client-web/masonry.js` feed |
| `test/legacy-overlay-e2e.mjs` | client-web panels, post frame, history, media viewer | `test/e2e-harness.mjs` | Legacy `client-web/panel-frame.js` or `overlay.js` integration |
| `test/legacy-settings-e2e.mjs` | client-web popup, `pretendTheme`, `night_mode`, settings | `test/e2e-harness.mjs` | Legacy theme or popup/storage parity |
| `test/journeys-e2e.mjs` | Cross-renderer x-web Home + thread user journeys | `test/site.mjs` | Interactions crossing TanStack Virtual and `Np`/`CV` window list |
| `test/compat-e2e.mjs` | Shell detection, recovery, new-posts controls, image priority | `test/site.mjs` | Startup detection, fallback recovery, or `fetchpriority`/lazy media |
| `test/dialogs-e2e.mjs` | Native dialogs (`__tempLocation`), stacking, scroll preservation | `test/site.mjs` | Settings/verification overlays or full-page route exits |
| `test/safari-e2e.mjs` | `safari-entry.js` with `frame-rules.json` disabled | `test/site.mjs` | Safari manifest transform or `/robots.txt` document rewrite |

## Harnesses & Shared Fixtures

- **`test/e2e-harness.mjs`**: Fast HTTP/1.1 harness for `mock-*` and `legacy-*` suites.
- **`test/site.mjs`** + **`test/router.mjs`**: HTTP/2 local HTTPS server with slow-media gating for `journeys`, `compat`, `dialogs`, and `safari`.
- Note: both `EXT_DIR=dist/safari npm test` and `XM_SAFARI=1 EXT_DIR=dist/chrome npm test` run all 10 suites. When `EXT_DIR`'s manifest declares `browser_specific_settings.safari`, `test/extension.mjs` stages the built Safari artifact directly (removing `declarative_net_request` to mirror Safari's iframe XFO behavior and copying `safari-entry.js` from `EXT_DIR`), and `test/run.mjs` automatically passes `XM_SAFARI=1` to `mock-*`, `legacy-*`, and `safari` while keeping `XM_SAFARI=""` for `journeys`, `compat`, and `dialogs`.
- **Fixtures & helpers**: `x-web.mjs` (TanStack Virtual mock), `window-list.mjs` (in-house `Np`/`CV` window list mock), `client-web.mjs` (legacy scroller mock), `helpers.mjs` (TLS cert, launch, deterministic waiters), `extension.mjs`, `written-entry.mjs`, `auditor.mjs`, `help.mjs`, and `inject.mjs` (DevTools live bundle generator).

## Deterministic Timing & Anti-Cement Rules

- Use deterministic frame and predicate waits (`frames`, `window.__until`, `nextGesture`, `expireAnchor`, `beforeAttachTimeout`) instead of blind sleeps.
- `make check-test-health` enforces:
  - `MAX_E2E_WAIT_FOR_TIMEOUT = 2` across `test/*-e2e.mjs` (reserved for the two `TABS_CLOSE_DELAY` negative timer assertions in `mock-feed-e2e.mjs` and `legacy-feed-e2e.mjs`).
  - `MAX_E2E_JS_READFILESYNC = 0` in `test/*-e2e.mjs` (do not assert implementation source text; reading `manifest.json` in `safari-e2e.mjs` is allowed).
  - Test file ceiling `<= 1,500` LOC with zero legacy exemptions.
  - Behavioral filenames only (no `round-*`, `stage-*`, `phase-*`, or `review-regression`).
