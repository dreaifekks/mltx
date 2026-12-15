# How it works

## The home timeline

On `/home` in a window at least 900px wide, `masonry.js` sets `data-xm-on` before the
first paint. The rules in `masonry.css` give the space beside the rail to `main` and
keep the single column hidden until cards are ready. The tab buttons stay in X's
header, where React owns them. Opening the list under the logo puts their wrapper
in a fixed popover. The flow switch goes in X's dock above the drawers.

x-web renders a `ul` under `main section`, with one absolute `li[data-index]` per
mounted row. `common.js` follows the list's React fiber up to the row renderer for
the Relay items and virtualizer, then to the list for its id and `onNearEnd`. React
can leave the DOM pointer on either copy of the fiber. The props last committed
to the element tell us which one to follow.

Each timeline id has its own board. X's `contentKey` changes as pages arrive.
An `entry_id` identifies a card even when its index changes. Conversations on
Home and pinned Lists are already single rows, thread links included. Only posts
and conversations get places on the board. Ads and other modules keep their
indexes in X's array.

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

X's new-posts control lives above the list. A refresh can send old posts again,
with the entire batch numbered above the previous highest `sort_index`. We compare
these decimal strings without losing precision and deal the batch across the column
heads in X's order. Without sort indexes, only new entries before the first known
one go to the top.

Leaving home, shrinking below 900px or hitting three consecutive layout errors
restores the virtualizer's methods and removes the layout. If the list never
attaches, X's layout comes back after eight seconds.

## Panels and posts

The panel keeps three same-origin frames. The post window keeps one and points
its router at the next post with `replaceState` and `popstate`. The feed holds its
scroll position while either is open. Each frame keeps its own back and forward
stacks so a hidden page can't consume the tab's history. While a window is open,
two entries around the feed's current one route the browser buttons to that frame.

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
the first reply start at the top of the right pane.
The left pane stacks those fixed rows in order. It pins only the focal post's
engagement bar, leaving video controls and quoted posts in place. The collapsed
reply prompt and expanded form share a pinned row with X's own divider. A
`ResizeObserver` keeps the actions above that row as it grows. The reply sort
menu and **View quotes** share a row between the actions and the composer.
That row heads the right pane and scrolls with the replies, even when X shows
only **View quotes**. With neither control, the pane reserves no header space.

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

## Settings and scripts

The manifest lists `common.js` before each script that uses it. Chrome only promises
the order inside a single entry. `settings-bridge.js` runs in the extension's world
and copies local extension settings to `xm-settings` in x.com's local storage.
That lets the page scripts read them at `document_start`. `i18n.js` supplies the
words for the page and popup. `_locales` holds the manifest strings.

X resolves its `night_mode` preference and the system colour scheme into
`html[data-theme]`. A forced theme overrides that attribute, including later writes
by X. Changing theme reloads the page. In auto mode X has full control again.
mltx leaves X's cookie, display settings and `matchMedia` alone.

## Testing

`npm test` loads the extension in Chromium against a local HTTPS server. The second
run uses the Safari manifest without the frame rule. `test/x-web.mjs` supplies
the shell, route-specific pages and a windowed list with alternating React fibers.

For a live check, use a browser without another copy of mltx running. Evaluate
the output of `node test/inject.mjs` in the home tab's console. After opening a
panel or post, select that iframe's execution context in DevTools and evaluate
the output of `node test/inject.mjs --panel` or `node test/inject.mjs --post`
there. The bundle includes the original page scripts and CSS. Reload to discard it.

The original proxy viewport approach came from
[x-ultrawide](https://github.com/thehasnaink/x-ultrawide) (MIT). No code is copied.
