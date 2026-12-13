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
An `entry_id` identifies a card even when its index changes. A home conversation
is already a single row, thread links included. Only posts and home conversations
get places on the board. Ads and other modules keep their indexes in X's array.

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
reach the end of X's single-column scroll range.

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

x-web sends route-specific HTML. Chrome and Firefox load the destination directly.
`frame-rules.json` removes `X-Frame-Options` only for x.com framed by x.com. An older
service worker can still answer a navigation with a cached refusal outside that
rule. In that case the frame loads `/i/history` and waits for React to attach to
the entry's tabs before sending the destination to the router. The browser's
`load` event alone can arrive too early.

Safari can keep the framing header despite the rule. Only the Safari build includes
`safari-entry.js`. Its frame starts at `/robots.txt`, fetches the same-origin
destination and writes that page with its content security policy and script
nonces. `document.open()` clears the old listeners, so the settings and frame
hooks have to run on the new document before X's scripts.

In a status page the focal item is `tweet-<id>`. `panel-frame.js` keeps the prefix
through that item mounted alongside the virtualizer's own reply range. Reporting
zero height for the prefix lets the first reply start at the top of the right pane.
The left pane stacks those fixed rows in order and pins the post's action group
and reply form below them. The sort control scrolls away with the replies.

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

For a live check, run `node test/inject.mjs` and evaluate its output in the home
tab's console. After opening a panel or post, evaluate the output with `--panel`
or `--post` in the same console. The probe uses separate globals so it can run
alongside an older release. The console runs in the top window, so the probe
supplies the frame as the source of its messages. The end-to-end tests use
the manifest and real frame messages. Reload to discard the probe.

The original proxy viewport approach came from
[x-ultrawide](https://github.com/thehasnaink/x-ultrawide) (MIT). No code is copied.
