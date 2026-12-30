# Active Focus & Priority Steering

Zero-bundler, zero-runtime-dependency Manifest V3 browser extension (`dreaifekks/mltx`, MIT, default branch `master`) that lays out the x.com Home timeline into a window-filling masonry grid with side panels and a two-pane post window across Chrome (`cbbnhkbpnkddoofhjpkpdklllikbigfj`), Firefox 128+ (`mltx@dreaifekks`), and macOS Safari 18.4+ (`com.dreaifekks.mltx`).

## Now — Resilient x-web Layout, First-Screen Media & Overlay Fluency

- Dual `x-web` virtualizer resilience: keep `common.js` React fiber double-buffer resolution accurate for both TanStack Virtual and X's in-house `Np`/`CV` pooled windowed list controller.
- Zero-hydration-clash first paint: maintain `home.js` constructed `CSSStyleSheet` SVG loading skeleton, offscreen lazy-image containment before `data-xm-placed`, and first-screen high-priority media promotion (including Chromium 156 offscreen unplaced row translate guard).
- Unified top-frame overlay host: preserve `overlay.js` shared scroll lock, `xmGuard` history sandwich, 3-frame LRU side-panel pool, warm two-pane post window, and native `__tempLocation` dialog coexistence.

## Keep — Preserved Seams (Maintain, Do Not Over-Engineer)

- Zero-bundler MV3 parity and ordered `content_scripts` entries (`i18n.js` -> `common.js` -> `client-web/common.js` [-> `safari-entry.js` on Safari] -> `account-wheel.js` -> `home.js` -> `overlay.js` -> `masonry.js` -> `client-web/board.js` -> `client-web/masonry.js`, plus isolated-world `settings-bridge.js`).
- Legacy `client-web/` compatibility (`client-web/{common,board,masonry,panel-frame}.js` plus `safari-entry.js` `/robots.txt` fallback). Use `XM_SKIP_LEGACY=1` for fast local iteration; run the full matrix before merge or release.
- Local-only privacy and minimal permissions (`declarativeNetRequestWithHostAccess`, `storage`, `https://x.com/*`). Zero external servers or telemetry; keep `PRIVACY.md` pinned at repository root for store listings.

## Parked — Non-Goals & Deferred Directions

- No build bundler, TypeScript compile step, or runtime dependencies.
- No non-Home full-page redesigns (standalone profile, search, and explore tabs stay native X outside side panels), no automated X actions/posting/scraping, and no cloud sync backend.

## How to Pivot & Precedence

When documents disagree, resolve in this order:
`FOCUS.md` -> root `AGENTS.md` & `test/AGENTS.md` -> `docs/ARCHITECTURE.md` & `docs/RELEASING.md` (`docs/active/` when present) -> `docs/parked/` -> `docs/archive/`.
