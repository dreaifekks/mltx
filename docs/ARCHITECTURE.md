# How it works

## Selecting the UI

At `document_start`, `common.js` reads settings once and checks the opening
`html` tag for `data-app-version`. A same-origin frame can inherit the top
document's x-web marker while its own HTML is streaming. An unmarked home
document shows the loading surface immediately. The first x-web shell or
client-web primary column selects a single home driver before it installs
scroll and history hooks. Both stylesheets use `data-xm-ui` inside `:where()`.

## The home timeline

On `/home` in a window at least 900px wide, the selected `masonry.js` sets
`data-xm-on` before the first paint. Both layouts give the space beside the rail to `main` and
keep the single column hidden until cards are ready. The tab buttons stay in X's
header, where React owns them. Opening the list under the logo puts their wrapper
in a fixed popover. The flow switch goes above X's drawers.

Both layouts use `home.js` to paint the loading skeleton. A constructed
`CSSStyleSheet` in `document.adoptedStyleSheets` supplies the board variables
and two SVG backgrounds for `html::before` and `html::after`. The skeleton
adds no DOM nodes and leaves the root's inline style alone during React 19
full-document hydration. The columns follow the window and rail width.
An explicit theme takes precedence over the last page colors saved in
`xm-surface`. Setting `data-xm-ready` removes both layers in the same paint.

Each UI's common script restores `data-xm-ui` if React changes it. While the
layout is active, a second attribute observer restores `data-xm-on`,
`data-xm-nav` and `data-xm-flow` before paint. It disconnects on shutdown.

While rows are being measured, CSS keeps their lazy post images outside
the browser's preload margin without changing the box used to measure a card
(including an offscreen translate guard for unplaced rows on Chromium 156).
Both boards set request priority before switching visible media to eager
loading, then request the next slice. During the first 2.5 seconds, pending
media limits prefetch to 0.75 screens beyond
the view. A sparse first row can still request another page. Once the feed
is quiet, x-web calls the account switcher's hover preload outside the nav.
Client-web looks up only the signed-in accounts in the page's user data.
The menu observer starts when the board is ready and learns avatar URLs
on open. Up to 12 URLs survive account switches in `xm-avatars`. The current
page keeps up to 48 image variants in memory.

### x-web

x-web renders a `ul` under `main section`, with one absolute `li[data-index]` per
mounted row. Home and the post frame select their lists independently, ignoring
hidden sections. The thread must contain the requested focal entry. If two
visible feeds compete, the home page keeps its native layout until it has a
single candidate. `common.js` follows the list's React fiber up to the row renderer for
the Relay items and either TanStack Virtual or X's in-house windowed list
controller, then to the outer list for its id, `api` and `onNearEnd`. React can
leave the DOM pointer on either copy of the fiber; checking `HostRoot.current`
first (with a committed-props fallback) finds the live buffer even when only
children changed. For X's in-house list, `windowAdapter` pauses the native scroll
controller while a board is attached, bridges `scrollTo(0)`/`scrollToIndex(0)`,
expands the contiguous `window` slice around requested indexes, and clears our
attributes whenever a pooled `li` slot changes `data-key`.

Each timeline id has its own board. X's `contentKey` changes as pages arrive.
An `entry_id` identifies a card even when its index changes. Conversations on
Home and pinned Lists are already single rows, thread links included. Standalone
tweets use `content.itemContent`, the earlier `content.content`, or a renamed
direct payload with the same `TimelineTweet` type. Ads and other modules keep
their indexes in X's array and get no place on the board. An undecodable post
releases the native list. The next Relay array can be recognized afresh.

The board decides which rows to mount by supplying `getVirtualIndexes` and calling
`notify(false)` when the range changes. X sets the virtualizer's options on every
render and memoizes the result by the identity of the index array. Between a Relay
update and our next layout pass, `getItemKey` lets us follow the mounted cards to
their new indexes.

A few extra rows mount for measurement. Once their heights settle, each goes in
the shortest column. Later height changes move the cards below it in that column.
CSS overrides X's transforms and resize animation, leaving React in charge of the
nodes. The document scrolls normally. Sideways, the list itself scrolls, columns
fill to the height of the screen, and tall cards scroll inside their column.
The board calls `onNearEnd` as it runs out of cards, since the document need never
reach the end of X's single-column scroll range. If Relay is busy and the last
entry hasn't changed after three seconds, the board tries again while it still
needs more cards.

X can put its new-posts button inside the leading row or float it above the
list. The empty divider stays mounted near the top without taking a place in
the first column. A refresh can send old posts again,
with the entire batch numbered above the previous highest `sort_index`. `common.sortsAbove`
compares these decimal strings without losing precision, and the board deals the
batch across the column heads in X's order. Without sort indexes, only new entries
before the first known one go to the top.

Leaving home, shrinking below 900px or hitting three consecutive layout errors
restores the virtualizer's methods and removes the layout. If the list never
attaches, X's layout comes back after eight seconds.

### client-web

`client-web/board.js` handles feed ordering (via `common.sortsAbove`) and board
geometry, while `client-web/masonry.js` tracks `window.scroller` and gives each
`props.cacheKey` its own board. A proxy viewport tells X which cells to mount.
The cells stay in `primaryColumn` and CSS translates them to their board
positions. A conversation spans several `cellInnerDiv` rows. The `newEntries`
bar stays mounted at the first column head, and `sortIndex` identifies refresh
batches.

## Panels and posts

`overlay.js` owns the shared top-frame overlay, history, and wheel host for both
UIs. The panel keeps three same-origin frames (LRU pool). The post window keeps
one and points its router at the next post with `replaceState` and `popstate`.
The feed holds its scroll position via a shared scroll lock while either is
open. Each frame keeps its own back and forward stacks so a hidden page can't
consume the tab's history. While a window is open, the `xmGuard` history sandwich
around the feed's current entry routes the browser buttons to that frame.

X can show Settings or a verification prompt over a live feed or thread.
On x-web, `history.state.__tempLocation.pathname` identifies the page underneath
before the dialog appears. Without a masked route, an unfamiliar URL keeps
the current layout only while its view is connected and a visible dialog is
present. The list continues updating, including when X reuses a row for the
focal post. Opening Settings directly leaves the full page with X.

Native dialogs receive wheel events and Escape first. A reply opened from
X's media viewer is the exception. Its window is marked
`data-xm-post-open="media"` and sits above that viewer.

### x-web

Once the visible home feed has cards and the layout settles, the post frame
loads `/settings/about` in the background. This starts X's router without
opening a dialog or loading another feed. Scroll and browser history stay with
the feed until the user clicks a post. The extension's history hooks run before
X hydrates `main`, so an earlier click loads the post directly and replaces the
unfinished page. The refresh interval counts from the last close.

All browsers load a frame's initial URL directly so redirects, streamed HTML and
hydration use the same route. X serves `X-Frame-Options: SAMEORIGIN` and allows
`'self'` in CSP `frame-ancestors`. Its service worker leaves navigations to the
browser. The existing `frame-rules.json` rule removes `X-Frame-Options` only on
x.com subframes initiated by x.com. The panels work with the header intact too.
Only direct, same-origin children marked with `data-xm-href` get the panel hooks.
A frame's `history.go(0)` reloads its current URL.

On a cold status load, `panel-frame.js` starts watching for the thread at
`document_start` and checks again at `DOMContentLoaded`. The focal item is
`tweet-<id>`. The script keeps the prefix through that item mounted alongside
the virtualizer's own reply range. Reporting zero height for the prefix lets
the first reply start at the top of the right pane. When the conversation
arrives after the focal post, TanStack may still have the old estimated heights
for one commit. A temporary translation absorbs that offset on the replies
without moving the list origin or changing its native scroll range.
The left pane stacks those fixed rows in order. It pins only the focal post's
engagement bar, leaving video controls and quoted posts in place. The collapsed
reply prompt and expanded form share a pinned row with X's own divider. A
`ResizeObserver` keeps the actions above that row as it grows. The reply sort
menu and **View quotes** share a row between the actions and the composer.
That row heads the right pane and scrolls with the replies, even when X shows
only **View quotes**. With neither control, the pane reserves no header space.

For the focal post's own photos, the frame copies X's inline portrait ratio or
carousel padding into CSS variables. CSS limits portrait width and carousel
padding using the space above the pinned bars. The original styles stay intact,
and the same limits apply to the snapshot during navigation.

Views (`/analytics`), media tags, people and promotion dialogs overlay the live
thread. Both panes stay pinned underneath. Quotes, reposts, likes, hidden
replies and history replace the thread in `main`. Before that navigation,
we copy the left rows outside `main`, strip their ids and remove media sources
so paused videos keep their posters without reloading temporary URLs.
The copies are inert and use the same wheel offset and pinned bars. The right
pane now has X's own header and tabs. Clicking the copy or using Back restores
the live thread. A quote opened here goes back to that thread too. Without a
matching conversation, activity gets the full width.

Between posts in the open window the same copy stays visible until the new
focal post and controls mount. Shared posts slide from their previous screen
positions, new posts settle in and replies fade in over 200 ms. The fixed bars
stay put. Reduced motion skips the animation. Scrolling cancels it, and closing
the window or entering media discards the copy. After three seconds without a
usable thread the frame shows X's page. A fresh open from the feed still masks
the warm frame until the requested post is ready. Closing clears the ready
signal so the same post can report readiness again from a different path.

Photo and video routes leave the post mounted. The frame tells its parent to fill
the viewport synchronously, hides the panes, and reveals X's dialog when the media
has a size, with a short timeout. Going back restores the same post and scroll.

### client-web

The first click opens a frame through `/i/history?xm-panel=…`. This route reaches
the network even when the service worker serves a cached shell with
`X-Frame-Options: DENY` for the target. The frame restores the target address
before X starts. Only Safari ships `safari-entry.js`. It enters through
`/robots.txt`, fetches the legacy shell and restores the UI marker, response
policy and frame hooks when writing the new document.

The post frame keeps the conversation mounted through the scroller's render
candidates and height methods. The media viewer waits for the main image or
video to have a size before revealing the dialog.

## Settings and scripts

Each main-world manifest entry lists both common scripts before the layout or
frame scripts. Chrome only promises the order inside a single entry.
`settings-bridge.js` runs in the extension's world
and copies local extension settings to `xm-settings` in x.com's local storage.
That lets the page scripts read them at `document_start`. `i18n.js` supplies the
words for the page and popup. `_locales` holds the manifest strings.

On x-web, a forced theme overrides `html[data-theme]`, including later writes
by X. On client-web, `pretendTheme` changes the page's view of `night_mode` and
`matchMedia` during startup. Both leave the saved preference intact. Changing
theme reloads the page.

## Testing

`npm test` first runs `scripts/validate.mjs` (manifest invariants, build coverage,
script ordering, Safari `document.write` isolation, syntax compilation, and i18n
parity) and then runs 10 Playwright Chromium suites against local HTTPS:
`mock-{feed,overlay,settings}-e2e.mjs` and `legacy-{feed,overlay,settings}-e2e.mjs`
(on `test/e2e-harness.mjs`) cover both x-web renderers, slot pooling, the
client-web scroller, and the popup; `test/safari-e2e.mjs` exercises the Safari
scripts with the frame rule disabled. `test/journeys-e2e.mjs` crosses the two
x-web home and thread renderers; `test/compat-e2e.mjs` checks shell detection,
recovery, both new-posts controls, and actual image request priorities; and
`test/dialogs-e2e.mjs` checks native dialog stacking, continuous rendering,
scroll positions, and full-page exits (all on `test/site.mjs` HTTP/2). See
`test/AGENTS.md` for routing and deterministic timing rules.

For a live check, use a browser without another copy of mltx running. Evaluate
the output of `node test/inject.mjs` in the home tab's console. After opening a
panel or post, select that iframe's execution context in DevTools and evaluate
the output of `node test/inject.mjs --panel` or `node test/inject.mjs --post`
there. The bundle follows the manifest and detects either UI. Add `--safari`
to include the Safari entry. Reload to discard it.

The original proxy viewport approach came from
[x-ultrawide](https://github.com/thehasnaink/x-ultrawide) (MIT). No code is copied.
