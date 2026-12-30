# Agent & Contributor Guide

Read [FOCUS.md](FOCUS.md) for current priorities and scope boundaries, [docs/README.md](docs/README.md) for architecture and release docs, and [test/AGENTS.md](test/AGENTS.md) before touching E2E suites.

## Canonical Script Loading & Execution World Map

Chrome only guarantees execution order within a single `content_scripts` entry. Keep these exact orders in `manifest.json` (and `scripts/safari-manifest.mjs` for Safari):

- **Isolated world (`all_frames: true`, `document_start`)**:
  `settings-bridge.js` — copies `chrome.storage.local` settings into page `localStorage["xm-settings"]`.
- **Top-frame `MAIN` world (`document_start`)**:
  `i18n.js` -> `common.js` -> `client-web/common.js` [-> `safari-entry.js` on Safari only] -> `account-wheel.js` -> `home.js` -> `overlay.js` -> `masonry.js` -> `client-web/board.js` -> `client-web/masonry.js`
  CSS: `masonry.css`, `client-web/masonry.css`
- **All-frames `MAIN` world (`document_start`)**:
  `common.js` -> `client-web/common.js` [-> `safari-entry.js` on Safari only] -> `panel-frame.js` -> `client-web/panel-frame.js`
  CSS: `panel-frame.css`, `client-web/panel-frame.css`
- **Safari rule**: `safari-entry.js` is inserted immediately after `client-web/common.js` in every `MAIN` world entry and nowhere else. Only `safari-entry.js` may call `document.write`.
- **Popup (`popup.html`)**: `i18n.js` -> `popup.js` with `popup.css`.
- **Storage keys**:
  - `chrome.storage.local`: `settings`, `seenVersion`
  - `localStorage`: `xm-settings`, `xm-surface`, `xm-avatars`, `xm-acct-roster`, `xm-nav` (plus read-only legacy migration keys `xm-flow`, `xm-cols`)

## Commands

```bash
make check               # check-privacy, check-test-health, validate, build, full 10-suite E2E on dist/chrome
make check-fast          # same gates with XM_SKIP_LEGACY=1 for fast local iteration
make check-static        # check-privacy, check-test-health, validate (no browser)
make validate            # manifest/build/order/Safari/syntax/i18n validator (scripts/validate.mjs)
make build               # build dist/chrome, dist/firefox, dist/safari
make package             # build release zips in packages/
make test                # full E2E matrix (EXT_DIR=dist/chrome npm test)
make test-fast           # skip legacy suites (XM_SKIP_LEGACY=1)
make check-privacy       # scan tracked/untracked text blobs for private paths, emails, keys, Team IDs
make check-test-health   # enforce file-size ceilings, anti-cement rules, and steering doc invariants
make check-attribution   # verify commit author/committer/trailers against BASE..TIP
```

Equivalent npm scripts: `npm run validate`, `npm run build`, `npm run package`, `npm test`, `npm run test:fast`.

## Global Rules (Engineering, Hygiene & CI)

- **Zero-Bundler MV3 & Frozen External Contracts**:
  - Keep zero runtime dependencies and no bundler/transpiler.
  - Keep `PRIVACY.md` pinned at repository root (live Chrome Web Store and App Store Connect URL).
  - Keep `manifest.json` minimal permissions (`declarativeNetRequestWithHostAccess`, `storage`, `https://x.com/*`) and parity across Chrome, Firefox, and Safari.
  - Keep default branch named `master`.
  - Keep the `.github/workflows/ci.yml` browser E2E job named `Test` (`name: Test`) so `.github/workflows/release.yml` can reuse verified code CI runs by SHA without falsely skipping E2E on docs-only tags.
- **Public Repo Hygiene (MIT)**:
  - Run `make check-privacy` and `make check-attribution` before every commit.
  - Never commit Apple Team IDs, personal emails, `/Users/...` or `/home/...` paths, Tailscale IPs or `*.ts.net` hostnames, API keys, private keys, or AI assistant names in Git author/committer/`Co-authored-by`.
- **Anti-Cement Testing & File-Size Discipline**:
  - Zero legacy exemptions: production/script `.js`/`.mjs`/`.cjs`/`.css` files `<= 1,200` LOC; `test/**` files `<= 1,500` LOC.
  - Zero `.js`/`.mjs`/`.cjs` source-text `readFileSync` scans in `test/*-e2e.mjs`.
  - Prefer deterministic frame/predicate waits (`frames`, `window.__until`, `nextGesture`, `expireAnchor`) over blind `waitForTimeout` (`MAX_E2E_WAIT_FOR_TIMEOUT = 2`).
  - Use behavioral test filenames (never `round-*`, `stage-*`, `phase-*`, or `review-regression`).
- **Branch, CI & Release Gate**:
  - Never push, tag, or publish without explicit instruction.
  - Docs-only changes run `Governance & Static Gates` (`check-privacy`, `check-test-health`, `check-attribution`, `validate`) and skip the `Test` job unless `[ci]`, `[test]`, or `[verify]` appears in the commit message or PR title.
