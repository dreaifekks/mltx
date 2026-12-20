// x-web renders a windowed UL from Relay records. Leave its children, keys and
// measurements with React. Give the virtualizer the indexes the board needs,
// position those LI elements through CSS, and size the UL to the board. Scrolling
// stays native in the document (vertical) or the UL itself (sideways).

window.__xmCommon.mountHome("x-web", () => {
  const GAP = 12; // between cards
  const PAD = 12; // around the board
  const MIN_CARD_WIDTH = 360; // used to pick the column count
  const MAX_AUTO_COLS = 4;
  const MIN_WINDOW = 900; // below this the window is too narrow, leave X alone
  const SETTLE_FRAMES = 2; // a height must hold this long before a card is placed
  const KEEP_SCREENS = 0.75; // cards stay mounted this many screens around the view
  const FIRST_FILL_SCREENS = 0.75; // hold deeper prefetch while first-screen media loads
  const FILL_SCREENS = 2.5; // new cards are placed ahead of the view by this many screens
  const MEDIA_BUDGET_MS = 2500; // cap on holding prefetch and warm frame for slow media
  const IDLE_WARM_MS = 450; // wall-clock quiet time so 120Hz screens don't warm at 250ms
  const LEADING_ROW = "leading-row"; // x-web's null head slot ("Show N posts")
  const PAGE_RETRY_MS = 3000; // Relay may still be busy when we first reach the end
  const ATTACH_TIMEOUT = 8000; // ms on /home without a list before giving up
  const NAV_KEY = "xm-nav";
  const FLOW_LOOKBACK = 3; // sideways: how many recent columns a card may fill a gap in
  const GESTURE_DEADZONE = 8; // px of movement before an unclear gesture picks a direction
  const SIDEWAYS_BIAS = 2; // vertical must exceed sideways by this much to count as vertical
  const NATIVE_MIN_DX = 3; // px of sideways in a first event to hand the gesture to the browser
  const GESTURE_FORGET = 1000; // ms after which movement too small to decide is dropped
  const GESTURE_GAP = 180; // ms without wheel events before the next one starts a new gesture
  const READY_TIMEOUT = 3000; // ms after attaching to stop hiding a list with nothing to place
  const PANEL_CACHE = 3; // side-panel pages kept alive
  const POST_WARM_PATH = "/settings/about"; // boots x-web without a feed or a dialog
  const POST_READY_TIMEOUT = 5000; // ms before showing the post window whatever state it's in
  // No allow-top-navigation, so a stray link can't send the feed away. This isn't an
  // isolation boundary: the frame is x.com's own code, same origin as the page.
  const FRAME_SANDBOX = "allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads";
  const FRAME_ALLOW = "autoplay; fullscreen; clipboard-write; encrypted-media";
  const TABS_CLOSE_DELAY = 180; // ms, so moving from the icon to the list doesn't close it

  const TOP_FRAMES = 30; // hold the start during a refresh until the user moves
  // Routes X opens as a dialog over the page. /compose/articles and other /i/ routes are full pages.
  const OVERLAY_ROUTE = /^\/(compose\/(?!articles(?:\/|$|\?))|i\/(flow|display|keyboard_shortcuts)(\/|$|\?)|[^/]+\/status\/\d+\/(photo|video)\/\d+)/;
  const MEDIA_OVERLAY = /^\/[^/]+\/status\/\d+\/(photo|video)\/\d+(?:\/|$)/;
  const IDLE_FRAMES = 30; // quiet this long and the layout pass drops to every IDLE_EVERY frames
  const IDLE_EVERY = 6;

  const root = document.documentElement;
  const common = window.__xmCommon;
  const home = common.home(pickColumns);
  const { setVar, setAttr, promoteCellMedia } = home;
  let accountsWarmed = false;
  let accountWarmTries = 0;
  let accountWarmAt = 0;
  const say = (key) => window.__xmI18n.t(common.settings().lang, key);
  const boards = new Map(); // timeline id -> board, survives tab switches
  let current = null;
  let cfgCols = common.settings().cols;
  let homeSince = 0;
  let errors = 0;
  let failedPath = "";
  let themeAt = 0;
  let quietFrames = 0;
  let quietSince = 0;
  let frameCount = 0;
  let lastPath = "";
  let navOpen = localStorage.getItem(NAV_KEY) === "open";
  let flowSideways = common.settings().flow === "h"; // the default until the switch is used
  let flowBtn = null;
  let flowPlacedAt = 0;
  let gesture = { at: 0, kind: null, dx: 0, dy: 0, cell: null, scroller: null };
  const resetGesture = () => {
    gesture = { at: 0, kind: null, dx: 0, dy: 0, cell: null, scroller: null };
  };
  let tabsBtn = null;
  let navBtn = null;
  let tabsCloseTimer = 0;
  let tabsClicked = false; // something inside the list was clicked, so a popup may be its own
  let panelEl = null;
  let panelScrim = null;
  let panelHref = null; // the page showing, or null when closed
  let panelLink = null;
  const panelFrames = new Map(); // href -> iframe, least recently used first
  let postFrame = null;
  let postHref = null;
  let postReadyTimer = 0;
  let postHiddenAt = 0;
  let backGuardOn = false;
  let backGuardMoves = 0; // our own traversals on their way, whose popstate isn't anyone else's
  let backGuardUrl = "";
  let backGuardTsr = null;
  let backGuardInterrupted = false;
  let overlayScroll = null; // { y, sx, x } held while an overlay or its closing guard is active
  let overlayUnlockRaf = 0;

  common.onSettings((next, before) => {
    if (next.flow !== before.flow) {
      flowSideways = next.flow === "h";
      flowPlacedAt = 0;
    }
    cfgCols = next.cols;
    if (next.panel !== "sheet") closePanel();
    if (JSON.stringify(next.mute) !== JSON.stringify(before.mute)) {
      for (const b of boards.values()) {
        b.skipped.clear();
        b.seen.clear();
      }
    }
    quietFrames = 0;
  });

  // ---- routes -------------------------------------------------------------

  const isHome = () => location.pathname.replace(/\/+$/, "") === "/home";

  // ---- timeline order -----------------------------------------------------

  // Keep our own order. Relay records, including ads and other modules, stay in
  // X's array at their original indexes. A whole conversation is already one row.
  // x-web heads the array with a literal null ("leading-row") for "Show N posts".
  function feedCard(item) {
    const id = item?.entry_id;
    if (!item) return false;
    if (typeof id !== "string") return null;
    if (/^(?:home|list)-conversation-/.test(id)) return true;
    if (id.startsWith("promoted-")) return false;
    const content = item.content;
    // Relay field names vary. Only inspect the immediate item payload, never
    // mistake an embedded tweet inside a module or quote for the outer post.
    const post = content?.itemContent ?? content?.content ??
      Object.values(content ?? {}).find((value) => value?.__typename === "TimelineTweet");
    if (post?.promoted_metadata || post?.promotedMetadata) return false;
    if (!id.startsWith("tweet-")) return post?.__typename === "TimelineTweet" ? null : false;
    return post?.__typename === "TimelineTweet" ? true : null;
  }

  // A new Relay array is a fresh opportunity to take over. When an ordinary
  // post can't be mapped, keep X's native window intact instead of requesting
  // only the subset we recognize (possibly an empty range).
  const feeds = new WeakMap();
  function feedIndexes(items) {
    if (!feeds.has(items)) {
      const indexes = new Map();
      for (let i = 0; i < items.length; i++) {
        const card = feedCard(items[i]);
        if (card === null) {
          feeds.set(items, null);
          return null;
        }
        if (card) indexes.set(items[i].entry_id, i);
      }
      feeds.set(items, indexes.size ? indexes : null);
    }
    return feeds.get(items);
  }

  function cellId(b, cell) {
    const raw = cell.dataset.index;
    if (raw === undefined) return null;
    const i = +raw;
    const item = b.items?.[i];
    if (item && typeof item.entry_id === "string") return item.entry_id;
    if (i === 0 && item === null && cell.dataset.key === LEADING_ROW) return LEADING_ROW;
    return null;
  }

  const sortsAbove = (a, b) => a.length === b.length ? a > b : a.length > b.length;

  // Old entries can move when a page loads. Keep their columns. A refresh numbers
  // its entire batch above the old maximum, including posts X sends again. Without
  // sort indexes only new posts before the first known one head the board.
  function arrange(b, items, v, el, cards) {
    // X also uses the null slot for a divider under a floating refresh button.
    // Its contents can change without a new Relay array. Don't evict a real
    // control just because the user has scrolled it out of the mounted range.
    const slot = items[0] === null && v.options.getItemKey(0) === LEADING_ROW;
    const row = slot && el.querySelector(':scope > li[data-index="0"][data-key="leading-row"]');
    const leading = slot && (row
      ? !!(row.querySelector('button, [role="button"], a[href]') || row.textContent.trim())
      : b.indexes.has(LEADING_ROW));
    if (items === b.items && leading === b.indexes.has(LEADING_ROW)) return;
    b.leadingSlot = slot;
    const indexes = leading ? new Map(cards).set(LEADING_ROW, 0) : cards;
    const known = b.order.filter((id) => id !== LEADING_ROW && indexes.has(id));
    const front = new Set();
    const tail = [];
    let beforeKnown = known.length > 0;
    let high = known.length ? b.high : "";
    for (const [id, i] of indexes) {
      if (id === LEADING_ROW) continue;
      const sort = items[i].sort_index || "";
      if (sortsAbove(sort, high)) high = sort;
      const seen = b.indexes.has(id);
      if (seen) beforeKnown = false;
      if ((known.length && b.high && sortsAbove(sort, b.high)) || beforeKnown) front.add(id);
      else if (!seen) tail.push(id);
    }

    if (front.size) b.batch.clear();
    for (const id of front) {
      b.front.add(id);
      b.placed.delete(id);
      b.skipped.delete(id);
    }
    if (leading && !b.placed.has(LEADING_ROW)) {
      b.front.add(LEADING_ROW);
      b.skipped.delete(LEADING_ROW);
    }
    for (const cache of [b.placed, b.front, b.batch, b.tops, b.heights, b.seen, b.skipped]) {
      for (const id of cache.keys()) if (!indexes.has(id)) cache.delete(id);
    }
    b.columns = b.columns.map((col) => col.filter((id) => b.placed.has(id)));
    const ordered = [...front, ...known.filter((id) => !front.has(id)), ...tail];
    b.order = leading ? [LEADING_ROW, ...ordered] : ordered;
    b.items = items;
    b.indexes = indexes;
    b.high = high;
    b.dirty = true;
    b.requested.clear();
  }

  // ---- board --------------------------------------------------------------

  function newBoard() {
    return {
      items: null,
      order: [],
      indexes: new Map(), // entry_id -> Relay array index
      high: "",
      columns: [], // arrays of ids, top to bottom
      placed: new Map(), // id -> column
      skipped: new Set(), // rows with no height (muted, for example)
      heights: new Map(),
      seen: new Map(), // id -> { h, frames } while waiting to settle
      tops: new Map(),
      bottoms: [],
      total: 0,
      dirty: true,
      front: new Set(), // new posts waiting to be placed at the top
      batch: new Set(), // the part of that batch already on the board
      requested: new Set(), // rows being measured
      y: 0,
      x: 0,
      flow: "v",
      listTop: 0,
      colH: 0,
      totalW: 0,
      restoreFrames: 0,
      topFrames: 0,
    };
  }

  // Screen-high columns in reading order. A short card can fill a gap in one
  // of the last few columns. A tall card scrolls inside its own column.
  function relayoutSideways(b) {
    const columns = [];
    const bottoms = [];
    for (const id of b.order) {
      if (!b.placed.has(id)) continue;
      const h = Math.min(b.heights.get(id), b.colH);
      let col = Math.max(0, columns.length - FLOW_LOOKBACK);
      while (col < columns.length && bottoms[col] + GAP + h > b.colH) col++;
      if (col === columns.length) {
        columns.push([]);
        bottoms.push(0);
      }
      const y = bottoms[col] ? bottoms[col] + GAP : 0;
      columns[col].push(id);
      b.placed.set(id, col);
      b.tops.set(id, y);
      bottoms[col] = y + h;
    }
    b.columns = columns;
    b.bottoms = bottoms;
    b.totalW = 2 * PAD + columns.length * (b.colw + GAP) - (columns.length ? GAP : 0);
    b.total = 0;
    b.dirty = false;
  }

  function relayout(b) {
    if (b.flow === "h") return relayoutSideways(b);
    b.bottoms = b.columns.map((col) => {
      let y = 0;
      for (const id of col) {
        const h = b.heights.get(id);
        if (y && h) y += GAP;
        b.tops.set(id, y);
        y += h;
      }
      return y;
    });
    b.total = Math.ceil(Math.max(0, ...b.bottoms)) + 2 * PAD;
    b.dirty = false;
  }

  const shortest = (values) => values.reduce((best, v, i) => (v < values[best] ? i : best), 0);

  // Place in order after heights settle. The new batch balances across the
  // column heads independently of the heights below it.
  function placeReady(b) {
    if (!b.requested.size) return;
    const front = b.columns.map((col) => {
      let n = col[0] === LEADING_ROW ? 1 : 0;
      while (n < col.length && b.batch.has(col[n])) n++;
      return n;
    });
    const heights = b.columns.map((col, i) => col.slice(0, front[i]).reduce((sum, id) => sum + b.heights.get(id) + GAP, 0));
    const bottoms = b.bottoms.slice();
    for (const id of b.requested) {
      const seen = b.seen.get(id);
      if (!seen || seen.frames < SETTLE_FRAMES) break;
      const atFront = b.front.delete(id);
      if (seen.h <= 1) {
        b.skipped.add(id);
        continue;
      }
      let col = 0;
      if (b.flow !== "h") {
        if (id === LEADING_ROW) {
          col = 0;
          b.columns[0].unshift(id);
          front[0]++;
          heights[0] += seen.h + GAP;
        } else if (atFront) {
          col = shortest(heights);
          b.columns[col].splice(front[col]++, 0, id);
          heights[col] += seen.h + GAP;
          b.batch.add(id);
        } else {
          col = shortest(bottoms);
          b.columns[col].push(id);
        }
        bottoms[col] += seen.h + GAP;
      }
      b.placed.set(id, col);
      b.dirty = true;
    }
    if (!b.front.size) b.batch.clear();
  }

  function changeColumns(b, cols) {
    b.columns = Array.from({ length: cols }, () => []);
    const bottoms = new Array(cols).fill(0);
    for (const id of b.order) {
      if (!b.placed.has(id)) continue;
      const col = id === LEADING_ROW ? 0 : shortest(bottoms);
      b.placed.set(id, col);
      b.columns[col].push(id);
      bottoms[col] += b.heights.get(id) + GAP;
    }
    b.dirty = true;
  }

  // The first card at or below the top of the view, so a re-deal can come back to it.
  function anchorAt(b, viewTop) {
    if (b.dirty) relayout(b);
    for (const id of b.order) {
      if (b.placed.has(id) && b.tops.get(id) >= viewTop) return { id, offset: b.tops.get(id) - viewTop, frames: 90 };
    }
    return null;
  }

  // The first card in the sideways view, to come back to after a change of layout.
  function anchorSideways(b, viewLeft) {
    if (b.dirty) relayout(b);
    const stride = b.colw + GAP;
    for (const id of b.order) {
      const p = b.placed.get(id);
      if (p !== undefined && p * stride + b.colw > viewLeft) return { id, offset: 0, frames: 90 };
    }
    return null;
  }

  // From the position this board saved: on a tab left in the other layout, what's on
  // screen right now says nothing about where it was.
  function changeFlow(c, b, sideways) {
    const anchor = b.flow === "h" ? anchorSideways(b, b.x) : anchorAt(b, b.y - b.listTop - PAD);
    resetGesture();
    b.flow = sideways ? "h" : "v";
    if (!sideways) b.columns = []; // dealt again below
    b.dirty = true;
    b.restoreFrames = 0;
    b.topFrames = 0;
    if (anchor && b.placed.size) b.anchor = anchor;
    if (overlayShowing()) {
      lockFeedScroll();
      if (sideways) {
        overlayScroll.y = 0;
        overlayScroll.sx = 0;
        overlayScroll.x = c.el.scrollLeft;
      } else {
        scrollBoardTo(c.el, 0);
        overlayScroll.y = scrollY;
        overlayScroll.sx = scrollX;
      }
    } else {
      clearOverlayScroll();
      if (!sideways) c.el.scrollLeft = 0;
    }
  }

  // ---- attach -------------------------------------------------------------

  // getVirtualItems reads getVirtualIndexes on every render and memoizes by
  // array identity. X resets options (including rangeExtractor) on every render,
  // so change just this input. On a Relay update the new keys reach React
  // before the next layout pass. Follow the mounted posts to their new indexes.
  function attach(list) {
    const { el, v, id } = list;
    if (!boards.has(id)) boards.set(id, newBoard());
    const board = boards.get(id);
    board.restoreFrames = board.y || board.x ? 40 : 0;
    board.topFrames = 0;
    const original = {
      getVirtualIndexes: v.getVirtualIndexes,
      shouldAdjustScrollPositionOnItemSizeChange: v.shouldAdjustScrollPositionOnItemSizeChange,
      scrollToIndex: v.scrollToIndex,
      scrollToOffset: v.scrollToOffset,
      notify: v.notify,
    };
    const c = current = { el, v, id, board, original, attachedAt: performance.now() };
    v.getVirtualIndexes = () => {
      if (!c.indexes) return original.getVirtualIndexes();
      const { count, getItemKey } = v.options;
      if (c.indexes.some((i) => i >= count || !c.keys.has(getItemKey(i)))) {
        c.indexes = [];
        for (let i = 0; i < count; i++) if (c.keys.has(getItemKey(i))) c.indexes.push(i);
      }
      return c.indexes;
    };
    v.shouldAdjustScrollPositionOnItemSizeChange = () => false;
    for (const method of ["scrollToOffset", "scrollToIndex"]) {
      v[method] = (n, ...args) => {
        if (n === 0) wentToTop();
        else original[method](n, ...args);
      };
    }
    el.setAttribute("data-xm-board", "");
    resetGesture();
  }

  function wentToTop() {
    if (!current) return;
    const { board: b, el } = current;
    b.restoreFrames = 0;
    b.anchor = null;
    b.topFrames = TOP_FRAMES;
    b.x = b.y = el.scrollLeft = 0;
    scrollTo(0, 0);
    quietFrames = 0;
  }

  function detach() {
    if (!current) return;
    const { el, v, original } = current;
    current = null;
    Object.assign(v, original);
    el.scrollLeft = 0;
    el.removeAttribute("data-xm-board");
    root.removeAttribute("data-xm-ready");
    for (const cell of el.children) {
      cell.style.removeProperty("--xm-at");
      cell.removeAttribute("data-xm-placed");
    }
    // Keep the original notification path even if a later render broke it.
    // The controller adapter must also release its hooks on an unmounted list.
    if (el.isConnected || v.syncApi) {
      try { v.notify(false); } catch {}
    }
  }

  // ---- per frame ----------------------------------------------------------

  function pickColumns(width) {
    if (cfgCols) return cfgCols;
    return Math.max(1, Math.min(MAX_AUTO_COLS, Math.floor(width / MIN_CARD_WIDTH)));
  }

  const cardCount = (b) => b.placed.size - (b.placed.has(LEADING_ROW) ? 1 : 0);

  function measure(c) {
    const { el, board: b } = c;
    const atStart = b.flow === "h" ? el.scrollLeft < el.clientWidth : scrollY < innerHeight;
    // Don't wait for the heads of columns 2..N to settle before starting their images.
    const first = b.order[0] === LEADING_ROW ? 1 : 0;
    const earlyHeads = atStart && cardCount(b) < b.shownCols * 2 ? new Set(b.order.slice(first, first + b.shownCols * 2)) : null;
    for (const cell of el.children) {
      const id = cellId(b, cell);
      if (!id || !b.indexes.has(id)) continue;
      if (earlyHeads?.has(id)) promoteCellMedia(cell, "high");
      common.checkCell(cell);
      const h = b.flow === "h" ? Math.max(cell.scrollHeight, cell.offsetHeight) : cell.offsetHeight;
      const seen = b.seen.get(id);
      if (seen && seen.h === h) seen.frames++;
      else b.seen.set(id, { h, frames: 0 });
      if (!b.placed.has(id)) b.heights.set(id, h);
      else if (seen?.h === h && seen.frames >= SETTLE_FRAMES && b.heights.get(id) !== h) {
        if (!h && !cell.hasAttribute("data-xm-muted") && seen.frames < 30) continue; // remounting
        b.heights.set(id, h);
        b.dirty = true;
      }
    }
  }

  // Ask for the visible rows plus a margin and, while a column needs filling,
  // a few rows to measure. The single-column scroll offset no longer reaches
  // the end, so also tell X when to load a page.
  function requestForView(c, rect, onNearEnd, holdPrefetch) {
    const { el, v, board: b } = c;
    const sideways = b.flow === "h";
    const stride = b.colw + GAP;
    const start = sideways ? el.scrollLeft : -rect.top - PAD;
    const size = sideways ? el.clientWidth : innerHeight;
    const margin = size * KEEP_SCREENS;
    const reached = sideways ? b.totalW : Math.min(...b.bottoms);
    const cards = cardCount(b);
    const fill = holdPrefetch ? FIRST_FILL_SCREENS : FILL_SCREENS;
    let want = reached < start + size * (1 + fill) ? b.shownCols * (holdPrefetch && cards > 0 ? 2 : 3) : 0;
    let wantFront = start < size ? b.shownCols * 3 : 0;
    const indexes = [];
    b.requested.clear();
    // Probe the slot at the top even when it currently has no board position.
    if (b.leadingSlot && !b.indexes.has(LEADING_ROW) && start < size) indexes.push(0);
    for (const id of b.order) {
      if (b.placed.has(id)) {
        const pos = sideways ? b.placed.get(id) * stride : b.tops.get(id);
        const length = sideways ? b.colw : b.heights.get(id);
        if (pos + length < start - margin || pos > start + size + margin) continue;
      } else {
        if (b.skipped.has(id)) continue;
        if (b.front.has(id)) {
          if (!wantFront) continue;
          wantFront--;
        } else {
          if (!want) continue;
          want--;
        }
        b.requested.add(id);
      }
      indexes.push(b.indexes.get(id));
    }
    indexes.sort((a, b) => a - b);
    const count = b.items.length;
    if (errors || c.count !== count || c.indexes.length !== indexes.length || indexes.some((n, i) => n !== c.indexes[i])) {
      c.indexes = indexes;
      // The renderer's mount keys can differ from Relay's entry ids.
      const { getItemKey } = v.options;
      c.keys = new Set(indexes.map((i) => getItemKey(i)));
      c.count = count;
      v.notify(false);
    }
    let last;
    for (let i = b.items.length - 1; i >= 0; i--) {
      if (typeof b.items[i]?.entry_id === "string") {
        last = b.items[i].entry_id;
        break;
      }
    }
    // A sparse page may need the next one just to fill the first row.
    const holdPage = holdPrefetch && cards >= b.shownCols;
    if (last && onNearEnd && !b.requested.size && !holdPage && reached < start + size * 2.75) {
      const now = performance.now();
      if (last === c.end && now < c.retryAt) return;
      c.end = last;
      c.retryAt = now + PAGE_RETRY_MS;
      onNearEnd();
    }
  }

  function placeCells(c, rect, withinBudget) {
    const { el, board: b } = c;
    const sideways = b.flow === "h";
    const stride = b.colw + GAP;
    const viewStart = sideways ? el.scrollLeft : -rect.top - PAD;
    const size = sideways ? el.clientWidth : innerHeight;
    const viewEnd = viewStart + size;
    const nearEnd = viewEnd + size * KEEP_SCREENS;
    const atStart = sideways ? viewStart < size : scrollY < size;
    const offscreen = withinBudget && atStart ? [] : null;
    let pendingMedia = false;
    for (const cell of el.children) {
      const id = cellId(b, cell);
      const col = id ? b.placed.get(id) : undefined;
      const placed = col !== undefined;
      if (cell.hasAttribute("data-xm-placed") !== placed) cell.toggleAttribute("data-xm-placed", placed);
      if (!placed) {
        if (id && !b.front.has(id)) offscreen?.push(cell);
        cell.style.removeProperty("--xm-at");
        continue;
      }
      const top = b.tops.get(id);
      const at = `${PAD + col * stride}px ${PAD + top}px`;
      if (cell.style.getPropertyValue("--xm-at") !== at) cell.style.setProperty("--xm-at", at);
      const pos = sideways ? PAD + col * stride : top;
      const len = sideways ? b.colw : b.heights.get(id);
      if (pos < viewEnd && pos + len > viewStart) {
        if (promoteCellMedia(cell, "high")) pendingMedia = true;
      } else if (pos >= viewEnd && pos < nearEnd) {
        promoteCellMedia(cell, "near");
      } else if (pos >= nearEnd) {
        offscreen?.push(cell);
      }
    }
    if (offscreen && (pendingMedia || cardCount(b) < b.shownCols)) {
      for (const cell of offscreen) promoteCellMedia(cell, "low");
    }
    return pendingMedia;
  }

  // Use the account button's own hover preload, once the feed has gone quiet.
  function warmAccounts(now = performance.now()) {
    if (accountsWarmed || (accountWarmAt && now - accountWarmAt < 1000)) return;
    accountWarmAt = now;
    const btn = document.querySelector(
      '[data-xm-rail] button[aria-haspopup="menu"]:not(nav *):has(.x-avatar), ' +
      '[data-xm-rail] [data-slot="xds-menu-trigger"]:not(nav *):has(.x-avatar), ' +
      '[data-app-frame] button[aria-haspopup="menu"]:not(nav *):has(.x-avatar), ' +
      '[data-app-frame] [data-slot="xds-menu-trigger"]:not(nav *):has(.x-avatar)'
    );
    if (!btn) {
      if (++accountWarmTries >= 5) accountsWarmed = true;
      home.rememberAvatars([], true);
      return;
    }
    const img = btn.querySelector(".x-avatar img");
    const urls = [img?.currentSrc || img?.src];
    let hovered = false;
    try {
      let f = common.fiberOf(btn);
      for (let i = 0; f && i < 25; i++, f = f.return) {
        const props = f.memoizedProps;
        if (!hovered && typeof props?.onPointerOver === "function" && ("handle" in props || "avatar" in props || "accounts" in props)) {
          hovered = true;
          try { props.onPointerOver()?.catch?.(() => {}); } catch {}
        }
        let child = props;
        for (let j = 0; child && j < 3; j++, child = child.children?.props) {
          if (!Array.isArray(child.accounts)) continue;
          for (const user of child.accounts.slice(0, 12)) urls.push(user?.avatarUrl || user?.profile_image_url_https);
        }
      }
    } catch {}
    if (hovered || ++accountWarmTries >= 5) accountsWarmed = true;
    home.rememberAvatars(urls, true);
  }

  // ---- rail controls and tabs ---------------------------------------------

  const ICON_LIST = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M8.5 6h12M8.5 12h12M8.5 18h12"/><path d="M3.8 6h.01M3.8 12h.01M3.8 18h.01" stroke-width="2.6"/></svg>';
  const ICON_CHEVRON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';

  const ICON_FLOW_V = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4" width="7" height="9" rx="1.5"/><rect x="3.5" y="16" width="7" height="4" rx="1.5"/><rect x="13.5" y="4" width="7" height="4" rx="1.5"/><rect x="13.5" y="11" width="7" height="9" rx="1.5"/></svg>';
  const ICON_FLOW_H = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="6" height="16" rx="1.5"/><rect x="11" y="4" width="6" height="16" rx="1.5"/><path d="M20 8l2 4-2 4"/></svg>';

  function setTabsOpen(open) {
    clearTimeout(tabsCloseTimer);
    tabsCloseTimer = 0;
    if (open) {
      root.setAttribute("data-xm-tabs-open", "");
    } else {
      root.removeAttribute("data-xm-tabs-open");
      tabsClicked = false;
    }
  }

  const setIcon = (button, svg) => {
    const icon = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    button.replaceChildren(document.importNode(icon, true));
  };

  function makeButton(id, label, icon) {
    const b = document.createElement("button");
    b.id = id;
    b.type = "button";
    b.setAttribute("aria-label", label);
    if (icon) setIcon(b, icon);
    return b;
  }

  function placeControls(main) {
    const nav = document.querySelector('[data-app-frame] nav:has(a[href="/home"])');
    const rail = nav?.parentElement.parentElement;
    const logo = rail?.querySelector('a[href="/home"]');
    if (!logo) return;
    if (!tabsBtn) {
      tabsBtn = makeButton("xm-tabs-btn", "", ICON_LIST);
      tabsBtn.addEventListener("click", () => {
        closePanel();
        setTabsOpen(!root.hasAttribute("data-xm-tabs-open"));
      });
      navBtn = makeButton("xm-nav-btn", "", ICON_CHEVRON);
      navBtn.addEventListener("click", () => {
        navOpen = !navOpen;
        if (navOpen) localStorage.setItem(NAV_KEY, "open");
        else localStorage.removeItem(NAV_KEY);
        quietFrames = 0;
      });
    }
    if (tabsBtn.parentElement !== rail) {
      rail.setAttribute("data-xm-rail", "");
      rail.append(tabsBtn, navBtn);
    }
    if (!flowPlacedAt || !flowBtn?.isConnected || performance.now() - flowPlacedAt > 500) placeFlowButton();
    if (panelHref && !panelLink?.isConnected) markLink(nav.querySelector(`a[href="${CSS.escape(panelHref)}"]`));

    // X's own breakpoint controls when the labels can be shown.
    const canExpand = getComputedStyle(rail).getPropertyValue("--x-sidebar-wide").trim() === "1";
    toggleAttr("data-xm-nav-can", canExpand);
    setAttr("data-xm-nav", navOpen && canExpand ? "open" : null);
    const r = logo.getBoundingClientRect();
    setVar("--xm-rail", rail.offsetWidth + "px");
    setVar("--xm-slot-top", Math.round(r.bottom) + "px");
    setVar("--xm-slot-left", Math.round(r.left + r.width / 2 - 22) + "px");
    setVar("--xm-logo-top", Math.round(r.top) + "px");
    setVar("--xm-logo-left", Math.round(r.left) + "px");
    setVar("--xm-logo-size", Math.round(r.width) + "px");
    const tip = say(navOpen ? "navCollapse" : "navExpand");
    if (navBtn.dataset.tip !== tip) {
      navBtn.dataset.tip = tip;
      navBtn.setAttribute("aria-label", tip);
    }
    const tabsLabel = say("timelines");
    if (tabsBtn.getAttribute("aria-label") !== tabsLabel) tabsBtn.setAttribute("aria-label", tabsLabel);

    // Keep X's buttons and their menus in React's tree. CSS moves their wrapper.
    const list = main.querySelector('header [role="tablist"]');
    if (!list) return;
    const box = list.parentElement;
    if (!box.hasAttribute("data-xm-tabs")) box.setAttribute("data-xm-tabs", "");
    const selected = list.querySelector('[role="tab"][aria-selected="true"]');
    const label = selected && [...selected.querySelectorAll("span")].find((s) => !s.childElementCount && s.textContent.trim());
    const name = label?.textContent.trim() || selected?.textContent.trim() || "";
    if (tabsBtn.title !== name) tabsBtn.title = name;
  }

  function placeFlowButton() {
    flowPlacedAt = performance.now();
    if (!flowBtn) {
      flowBtn = makeButton("xm-flow-btn", "", "");
      flowBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        flowSideways = !flowSideways;
        flowPlacedAt = 0;
        quietFrames = 0;
      });
    }
    // X's dock stacks the drawers from the bottom with a gap between them.
    const dock = document.querySelector('[data-slot="xds-dock"]');
    const target = dock || document.body;
    if (flowBtn.parentElement !== target) target.prepend(flowBtn);
    const label = say(flowSideways ? "flowToVertical" : "flowToSideways");
    if (flowBtn.title !== label) {
      flowBtn.title = label;
      flowBtn.setAttribute("aria-label", label);
      setIcon(flowBtn, flowSideways ? ICON_FLOW_V : ICON_FLOW_H);
    }
    const twin = dock?.querySelector('[role="region"]')?.parentElement;
    if (!twin || !twin.offsetWidth || twin.offsetWidth !== twin.offsetHeight) return;
    const cs = getComputedStyle(twin);
    setVar("--xm-flow-size", twin.offsetWidth + "px");
    setVar("--xm-flow-bg", cs.backgroundColor);
    setVar("--xm-flow-radius", cs.borderRadius);
    setVar("--xm-flow-shadow", cs.boxShadow);
  }

  // Hovering the icon or the list keeps it open, and so does anything opened from
  // it, like the For you popup (X renders those elsewhere in the page). This listens on the document
  // because X re-renders the tabs.
  function scheduleTabsClose() {
    if (tabsCloseTimer || !root.hasAttribute("data-xm-tabs-open")) return;
    tabsCloseTimer = setTimeout(() => {
      tabsCloseTimer = 0;
      // A popup opened from the list keeps it open; look again once that closes.
      if (tabsClicked && document.querySelector('[role="menu"], [role="dialog"]')) scheduleTabsClose();
      else setTabsOpen(false);
    }, TABS_CLOSE_DELAY);
  }

  addEventListener(
    "pointerover",
    (e) => {
      if (e.pointerType === "touch" || !e.target.closest) return;
      // With the panel open this is a click away, or passing over the icon would cover it.
      if (e.target.closest("#xm-tabs-btn, [data-xm-tabs]")) {
        if (!panelHref) setTabsOpen(true);
      } else {
        scheduleTabsClose();
      }
    },
    { capture: true, passive: true },
  );
  addEventListener(
    "click",
    (e) => {
      if (e.target.closest && e.target.closest("[data-xm-tabs]")) tabsClicked = true;
    },
    { capture: true, passive: true },
  );
  root.addEventListener("pointerleave", scheduleTabsClose, { passive: true });
  addEventListener("blur", scheduleTabsClose);

  // ---- the browser's back and forward buttons --------------------------------

  const overlayShowing = () => !!panelHref || root.hasAttribute("data-xm-post-open");

  function cancelOverlayUnlock() {
    if (overlayUnlockRaf) {
      cancelAnimationFrame(overlayUnlockRaf);
      overlayUnlockRaf = 0;
    }
  }

  function clearOverlayScroll() {
    cancelOverlayUnlock();
    overlayScroll = null;
  }

  function lockFeedScroll() {
    cancelOverlayUnlock();
    if (!overlayScroll) overlayScroll = { y: scrollY, sx: scrollX, x: current ? current.el.scrollLeft : 0 };
  }

  function scrollFeedTo(x, y) {
    if (overlayScroll) {
      overlayScroll.sx = x;
      overlayScroll.y = y;
    }
    scrollTo(x, y);
    if (overlayScroll) {
      overlayScroll.sx = scrollX;
      overlayScroll.y = scrollY;
    }
  }

  function scrollBoardTo(el, left) {
    if (overlayScroll) overlayScroll.x = left;
    el.scrollLeft = left;
    if (overlayScroll) overlayScroll.x = el.scrollLeft;
  }

  function restoreOverlayScroll() {
    if (!overlayScroll || !root.hasAttribute("data-xm-on")) return;
    if (scrollY !== overlayScroll.y || scrollX !== overlayScroll.sx) scrollTo(overlayScroll.sx, overlayScroll.y);
    if (current && current.board.flow === "h" && current.el.scrollLeft !== overlayScroll.x) {
      current.el.scrollLeft = overlayScroll.x;
    }
  }

  addEventListener(
    "scroll",
    () => {
      if (overlayScroll) restoreOverlayScroll();
    },
    { capture: true, passive: true },
  );

  function stripXmGuard(state) {
    if (!state || typeof state !== "object" || !("xmGuard" in state)) return state;
    const copy = { ...state };
    delete copy.xmGuard;
    return Object.keys(copy).length ? copy : null;
  }

  const nativePushState = History.prototype.pushState;
  History.prototype.pushState = function (...args) {
    const out = Reflect.apply(nativePushState, this, args);
    if (backGuardMoves) backGuardInterrupted = true;
    return out;
  };

  function moveInHistory(delta) {
    backGuardMoves++;
    history.go(delta);
  }

  // While a panel or the post window shows, the buttons work on it. A page can't cancel them,
  // so the tab's history gets an entry either side of the one in use, and arriving on one of
  // those means the button was pressed. Called whenever the overlays change. The entries are
  // copies of the feed's, in case they ever reach X, and left forward of it afterwards they
  // do nothing.
  function syncBackGuard(fromPopstate) {
    if (backGuardMoves) return; // comes back here when that lands
    const showing = overlayShowing();
    if (showing && !backGuardOn) {
      backGuardOn = true;
      const base = stripXmGuard(history.state);
      backGuardUrl = location.pathname + location.search;
      backGuardTsr = typeof base?.__TSR_index === "number" ? base.__TSR_index : null;
      history.pushState({ ...base, xmGuard: "middle" }, "");
      history.pushState({ ...base, xmGuard: "forward" }, "");
      moveInHistory(-1);
    } else if (!showing && backGuardOn) {
      backGuardOn = false;
      // Unless X went somewhere itself, which already took us off them.
      if (history.state && history.state.xmGuard === "middle") moveInHistory(-1);
    }
    if (overlayScroll) {
      restoreOverlayScroll();
      if (!showing && !backGuardMoves) {
        if (fromPopstate) {
          // Blink restores the entry's saved scroll after popstate, right before the next frame.
          cancelOverlayUnlock();
          overlayUnlockRaf = requestAnimationFrame(() => {
            overlayUnlockRaf = 0;
            if (!overlayShowing() && !backGuardMoves) {
              restoreOverlayScroll();
              overlayScroll = null;
            }
          });
        } else {
          clearOverlayScroll();
        }
      }
    }
  }

  // Registered before X's router, so what's meant for the overlay never reaches it.
  addEventListener("popstate", (e) => {
    const state = history.state;
    if (backGuardMoves) {
      const interrupted = backGuardInterrupted;
      backGuardMoves--;
      if (!backGuardMoves) backGuardInterrupted = false;
      if (!interrupted) e.stopImmediatePropagation();
      syncBackGuard(true);
    } else if (backGuardOn) {
      const xOwned =
        state?.xmGuard === "middle" ||
        (backGuardTsr !== null && typeof state?.__TSR_index === "number" && state.__TSR_index > backGuardTsr) ||
        (state?.xmGuard !== "forward" && location.pathname + location.search !== backGuardUrl);
      if (xOwned) return;
      e.stopImmediatePropagation();
      const delta = state && state.xmGuard === "forward" ? 1 : -1;
      moveInHistory(-delta);
      overlayGo(delta);
    } else if (state?.xmGuard) {
      history.replaceState(stripXmGuard(state), "");
    }
  });

  // Through the page's own history, then back out of it: past its first page closes it.
  function overlayGo(delta) {
    const frame = root.hasAttribute("data-xm-post-open") ? postFrame : panelFrames.get(panelHref);
    let pages = null;
    try {
      pages = frame.contentWindow.__xmFrameHistory;
    } catch {}
    if (pages && pages.canGo(delta)) pages.go(delta);
    else if (delta < 0) closeTopmost();
  }

  // ---- panel contents ---------------------------------------------------------

  // Whether a page hidden since then should start over rather than come back as it was.
  function expired(hiddenAt) {
    const minutes = common.settings().panelKeep;
    return !!minutes && !!hiddenAt && Date.now() - hiddenAt >= minutes * 60000;
  }

  // ---- side panel ----------------------------------------------------------

  // The rail's links open as a sheet over the feed, which stays mounted underneath.
  // Each page is its own iframe and stays alive when hidden, so its icon brings it
  // back as it was. frame-rules.json lets x.com frame itself; nothing else can.
  function buildPanel() {
    if (panelEl && panelEl.isConnected) return;
    panelEl = document.createElement("div");
    panelEl.id = "xm-panel";
    panelScrim = document.createElement("div");
    panelScrim.id = "xm-panel-scrim";
    panelScrim.addEventListener("click", closePanel);
    document.body.append(panelEl, panelScrim);
  }

  // A hidden page keeps its state but shouldn't keep playing.
  function pauseMedia(frame) {
    try {
      for (const m of frame.contentDocument.querySelectorAll("video, audio")) m.pause();
    } catch {}
  }

  // Hidden frames stay in the DOM, so move focus back to the page when one closes.
  function releaseFocus(frame) {
    if (!frame || document.activeElement !== frame) return;
    try {
      frame.contentDocument.activeElement?.blur();
    } catch {}
    frame.blur();
    window.focus();
  }

  function frameIsOurs(frame) {
    return frame.contentDocument?.documentElement?.hasAttribute("data-xm-panel");
  }

  function markLink(link) {
    if (panelLink) panelLink.removeAttribute("data-xm-active");
    panelLink = link;
    if (link) link.setAttribute("data-xm-active", "");
  }

  function openPanel(href, link) {
    lockFeedScroll();
    buildPanel();
    let frame = panelFrames.get(href);
    if (frame) {
      panelFrames.delete(href);
      if (expired(frame.__xmHiddenAt)) frame.src = href;
    } else {
      frame = document.createElement("iframe");
      frame.setAttribute("sandbox", FRAME_SANDBOX);
      frame.setAttribute("allow", FRAME_ALLOW);
      frame.dataset.xmHref = href;
      frame.src = href;
      panelEl.append(frame);
    }
    panelFrames.set(href, frame);
    for (const f of panelFrames.values()) {
      if (f !== frame && f.hasAttribute("data-xm-shown")) {
        pauseMedia(f);
        releaseFocus(f);
        f.__xmHiddenAt = Date.now();
      }
      f.toggleAttribute("data-xm-shown", f === frame);
    }
    for (const [h, f] of panelFrames) {
      if (panelFrames.size <= PANEL_CACHE) break;
      if (f !== frame) {
        f.remove();
        panelFrames.delete(h);
      }
    }
    panelHref = href;
    markLink(link);
    setTabsOpen(false);
    root.setAttribute("data-xm-panel-open", "");
    syncBackGuard();
  }

  // ---- post view -----------------------------------------------------------

  // The idle pass and a click that beats it both start the same frame.
  function buildPost(href) {
    const postEl = document.createElement("div");
    postEl.id = "xm-post";
    const postScrim = document.createElement("div");
    postScrim.id = "xm-post-scrim";
    postScrim.addEventListener("click", closePost);
    postFrame = document.createElement("iframe");
    postFrame.name = "xm-post";
    postFrame.setAttribute("sandbox", FRAME_SANDBOX);
    postFrame.setAttribute("allow", FRAME_ALLOW);
    postFrame.dataset.xmHref = href;
    postFrame.__xmSetMedia = (on) => {
      if (root.hasAttribute("data-xm-post-open")) toggleAttr("data-xm-post-media", !!on);
    };
    postFrame.src = href;
    postEl.append(postFrame);
    document.body.append(postScrim, postEl);
  }

  function postLoaded() {
    clearTimeout(postReadyTimer);
    root.removeAttribute("data-xm-post-loading");
  }

  // Points the warm frame's router at a post. False if the frame can't take it: it was
  // refused, went elsewhere, or hasn't got a page yet.
  function pointPostFrame(href) {
    try {
      const win = postFrame.contentWindow;
      if (win.location.origin !== location.origin || !frameIsOurs(postFrame) || !win.__xmFrameHistory) return false;
      // Our history hooks run at document_start, before X can handle a popstate.
      if (win.location.pathname === POST_WARM_PATH && !common.fiberOf(win.document.querySelector("main"))) return false;
      win.__xmFrameHistory.forget(); // a new visit has no past
      if (win.location.pathname !== href) {
        const prev = win.history.state;
        const state = prev && typeof prev === "object" && "__TSR_index" in prev
          ? { __TSR_index: 0, key: prev.key || "xm0", __TSR_key: prev.__TSR_key || prev.key || "xm0" }
          : null;
        win.history.replaceState(state, "", href);
        win.dispatchEvent(new win.PopStateEvent("popstate", { state }));
      } else if (win.document.querySelector("main [data-xm-focal]")) {
        // A reply left open on the last visit already sent its ready message.
        postLoaded();
      }
      return true;
    } catch {
      return false;
    }
  }

  // Over the side panel if it came from there, so closing it goes back to that page.
  function openPost(href, overPanel) {
    lockFeedScroll();
    setTabsOpen(false);
    root.setAttribute("data-xm-post-open", "");
    if (!overPanel) closePanel();
    syncBackGuard();
    const stale = expired(postHiddenAt);
    root.removeAttribute("data-xm-post-media");
    postHref = href;
    root.setAttribute("data-xm-post-loading", "");
    clearTimeout(postReadyTimer);
    postReadyTimer = setTimeout(postLoaded, POST_READY_TIMEOUT);
    if (!postFrame?.isConnected) return buildPost(href);
    postFrame.dataset.xmHref = href;
    // A committed shell without a router mustn't add a step to the tab's Back button.
    if (stale || !pointPostFrame(href)) postFrame.contentWindow.location.replace(href);
  }

  function closePost() {
    resetGesture();
    postLoaded();
    if (postFrame) {
      postFrame.contentDocument?.dispatchEvent(new Event("xm-post-close"));
      pauseMedia(postFrame);
      releaseFocus(postFrame);
    }
    if (root.hasAttribute("data-xm-post-open")) postHiddenAt = Date.now();
    root.removeAttribute("data-xm-post-open");
    root.removeAttribute("data-xm-post-media");
    syncBackGuard();
  }

  addEventListener("message", (e) => {
    if (e.origin !== location.origin || !e.data) return;
    const fromPost = postFrame && e.source === postFrame.contentWindow;
    if (e.data.xm === "post-ready") {
      // A message about the post before this one mustn't uncover this one.
      if (fromPost && postHref && postHref.endsWith(`/status/${e.data.id}`)) postLoaded();
      return;
    }
    if (e.data.xm === "post-media") {
      if (fromPost && root.hasAttribute("data-xm-post-open")) toggleAttr("data-xm-post-media", !!e.data.on);
      return;
    }
    const fromPanel = [...panelFrames.values()].some((f) => f.contentWindow === e.source);
    if (e.data.xm === "close") {
      if (fromPost || fromPanel) closeTopmost();
    } else if (e.data.xm === "open-post" && fromPanel) {
      const path = common.postPath(e.data.href);
      if (path) openPost(path, true);
    }
  });

  function dismissPostMedia() {
    let pages = null;
    try {
      pages = postFrame && postFrame.contentWindow.__xmFrameHistory;
    } catch {}
    if (pages && pages.canGo(-1)) pages.go(-1);
    else closePost();
  }

  function closeTopmost() {
    if (root.hasAttribute("data-xm-post-open")) closePost();
    else closePanel();
  }

  addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape") return;
      if (OVERLAY_ROUTE.test(location.pathname) && !MEDIA_OVERLAY.test(location.pathname) && document.querySelector('[role="dialog"]')) return;
      if (root.hasAttribute("data-xm-post-open")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (root.hasAttribute("data-xm-post-media")) dismissPostMedia();
        else closePost();
        return;
      }
      if (panelHref && !document.querySelector('[role="dialog"]')) closePanel();
    },
    true,
  );

  // A click on a card opens it, the same clicks that would go to the post page.
  addEventListener(
    "click",
    (e) => {
      const t = e.target;
      if (!t.closest || !root.hasAttribute("data-xm-on")) return;
      if (root.hasAttribute("data-xm-post-open")) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const scope = current ? "[data-xm-board]" : "main section ul";
      const path = common.clickedPost(t, scope) || (MEDIA_OVERLAY.test(location.pathname) && common.clickedPost(t, '[role="dialog"]'));
      if (!path) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      openPost(path);
    },
    true,
  );

  function closePanel() {
    const frame = panelHref && panelFrames.get(panelHref);
    if (frame) {
      pauseMedia(frame);
      releaseFocus(frame);
      frame.__xmHiddenAt = Date.now();
    }
    panelHref = null;
    markLink(null);
    root.removeAttribute("data-xm-panel-open");
    syncBackGuard();
  }

  addEventListener(
    "click",
    (e) => {
      const t = e.target;
      if (!t.closest || !root.hasAttribute("data-xm-on")) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new tab, as usual
      if (t.closest('main [data-top-chrome-follow], [data-xm-board] > li[data-key="leading-row"]')) wentToTop();
      const link = t.closest('[data-xm-rail] nav a[href], [data-app-frame] nav:has(a[href="/home"]) a[href]');
      if (!link) return;
      const href = link.getAttribute("href");
      if (link.pathname === "/home") {
        if (panelHref) {
          closePanel();
          e.preventDefault();
          e.stopImmediatePropagation();
        } else wentToTop();
        return;
      }
      const opensIn = common.settings().panel;
      // What X opens as a dialog stays over the feed however pages open.
      if (opensIn === "same" || link.origin !== location.origin || OVERLAY_ROUTE.test(href)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (opensIn === "tab") window.open(href, "_blank", "noopener");
      else if (href === panelHref) closePanel();
      else openPanel(href, link);
    },
    true,
  );

  function toggleAttr(name, on) {
    if (on && !root.hasAttribute(name)) root.setAttribute(name, "");
    else if (!on && root.hasAttribute(name)) root.removeAttribute(name);
  }

  function standDown() {
    clearOverlayScroll();
    detach();
    flowPlacedAt = 0;
    themeAt = 0;
    if (!accountsWarmed) {
      accountWarmTries = 0;
      accountWarmAt = 0;
    }
    if (root.hasAttribute("data-xm-tabs-open")) setTabsOpen(false);
    if (panelHref) closePanel();
    if (root.hasAttribute("data-xm-post-open")) closePost();
    home.stop();
    root.removeAttribute("data-xm-ready");
    root.removeAttribute("data-xm-nav-can");
  }

  function step() {
    const onOverlay = OVERLAY_ROUTE.test(location.pathname);
    const overlay = onOverlay && (current?.el.isConnected || root.hasAttribute("data-xm-on"));
    if (innerWidth < MIN_WINDOW || (!isHome() && !overlay)) {
      homeSince = 0;
      if (current || root.hasAttribute("data-xm-on")) standDown();
      return;
    }
    const list = common.timeline(current?.el);
    const entries = list?.items && feedIndexes(list.items);
    // Let X display its own error and retry UI without waiting for the
    // attach timeout. A successful retry will supply a fresh list.
    if (list ? !entries : document.querySelector('main [role="alert"] :is(button, [role="button"])')) {
      if (current || root.hasAttribute("data-xm-on")) standDown();
      return;
    }
    if (current && (list?.el !== current.el || list.v !== current.v || list.id !== current.id)) detach();
    if (!homeSince || list || document.hidden || onOverlay) homeSince = performance.now();
    if (!list && performance.now() - homeSince >= ATTACH_TIMEOUT) {
      if (root.hasAttribute("data-xm-on")) standDown();
      return;
    }
    if (!root.hasAttribute("data-xm-ready")) home.start(navOpen, flowSideways);
    if (!list) return;
    if (!current) attach(list);
    const c = current;
    const b = c.board;
    arrange(b, list.items, list.v, c.el, entries);
    const pc = c.el.closest("main");
    placeControls(pc);
    if ((b.flow === "h") !== flowSideways) changeFlow(c, b, flowSideways);
    setAttr("data-xm-flow", flowSideways ? "h" : null);
    const sideways = b.flow === "h";

    const width = pc.getBoundingClientRect().width;
    const cols = pickColumns(width);
    const colw = Math.floor((width - 2 * PAD - (cols - 1) * GAP) / cols);
    if (sideways) {
      const colH = c.el.clientHeight - 2 * PAD;
      if (b.placed.size && b.colH && (b.colw !== colw || b.colH !== colH) && !b.anchor) b.anchor = anchorSideways(b, c.el.scrollLeft);
      if (b.colw !== colw || b.colH !== colH) b.dirty = true;
      b.colH = colH;
      setVar("--xm-colh", colH + "px");
    } else if (b.columns.length !== cols || (b.colw && b.colw !== colw)) {
      const top = c.el.getBoundingClientRect().top;
      if (!b.anchor && b.columns.length && b.y > 0) b.anchor = anchorAt(b, -top - PAD);
      if (b.columns.length !== cols) changeColumns(b, cols);
    }
    b.colw = colw;
    b.shownCols = cols;
    setVar("--xm-colw", colw + "px");

    const now = performance.now();
    const yBefore = b.y;
    const xBefore = b.x;
    measure(c);
    const wasDirty = b.dirty;
    if (b.dirty && !sideways) relayout(b);
    placeReady(b);
    const moved = wasDirty || b.dirty;
    if (b.dirty) {
      // Sideways, a height change can send cards to other columns. Whatever else moves,
      // the first card in view stays where it is on screen. Except at the very start,
      // where new posts are meant to push the rest along and show.
      const stride = colw + GAP;
      const firstCol = sideways ? Math.floor(c.el.scrollLeft / stride) : -1;
      const held = sideways && !b.anchor && c.el.scrollLeft > 0 && b.columns[firstCol] ? b.columns[firstCol][0] : null;
      relayout(b);
      const now_ = held && b.placed.get(held);
      if (held && now_ !== undefined && now_ !== firstCol) {
        scrollBoardTo(c.el, c.el.scrollLeft + (now_ - firstCol) * stride);
        b.x = c.el.scrollLeft;
      }
    }
    setVar("--xm-total", b.total + "px");
    if (sideways) setVar("--xm-total-w", b.totalW + "px");

    if (b.anchor) {
      const top = b.tops.get(b.anchor.id);
      if (sideways) {
        const p = b.placed.get(b.anchor.id);
        if (p !== undefined) {
          scrollBoardTo(c.el, p * (colw + GAP));
          b.x = c.el.scrollLeft;
        }
      } else if (top !== undefined) {
        const docTop = c.el.getBoundingClientRect().top + scrollY;
        scrollFeedTo(0, docTop + PAD + top - b.anchor.offset);
        b.y = scrollY;
        b.listTop = docTop;
      }
      if (top === undefined || --b.anchor.frames <= 0) b.anchor = null;
    }
    // X sent the view to the start. Until the user moves it, nothing takes it away again.
    if (b.topFrames > 0) {
      b.topFrames--;
      if (sideways) {
        if (c.el.scrollLeft > 0) c.el.scrollLeft = 0;
      } else if (scrollY > 0) scrollTo(0, 0);
    }
    if (overlayScroll) restoreOverlayScroll();
    const rect = c.el.getBoundingClientRect();
    if (b.restoreFrames > 0) {
      b.restoreFrames--;
      if (sideways) c.el.scrollLeft = b.x;
      else if (b.y > 0) scrollTo(0, b.y);
    }
    if (!OVERLAY_ROUTE.test(location.pathname) && !overlayScroll && !b.restoreFrames) {
      if (sideways) {
        b.x = c.el.scrollLeft;
      } else {
        b.y = scrollY;
        b.listTop = rect.top + scrollY;
      }
    }

    // Count media on the cards that just settled before asking for the next batch.
    const atStart = sideways ? c.el.scrollLeft < c.el.clientWidth : scrollY < innerHeight;
    const cards = cardCount(b);
    const withinBudget = now - c.attachedAt < MEDIA_BUDGET_MS;
    c.mediaPending = placeCells(c, rect, withinBudget);
    const holdPrefetch = withinBudget && atStart && (c.mediaPending || cards < cols);
    requestForView(c, rect, list.onNearEnd, holdPrefetch);
    if (cards || now - c.attachedAt > READY_TIMEOUT) {
      if (!root.hasAttribute("data-xm-ready")) home.ready();
      if (!themeAt || now - themeAt > 2000) {
        themeAt = now;
        home.sampleSurface(pc);
      }
    }
    const busy = moved || b.y !== yBefore || b.x !== xBefore || b.anchor || b.restoreFrames > 0 || b.topFrames > 0 || b.requested.size;
    const wasHolding = c.holdingPrefetch;
    c.holdingPrefetch = holdPrefetch;
    if (busy || holdPrefetch || wasHolding) {
      quietFrames = 0;
      quietSince = 0;
    } else {
      if (!quietFrames) quietSince = now;
      quietFrames++;
    }
    const mediaWait = c.mediaPending && withinBudget;
    if (quietFrames > IDLE_FRAMES && now - quietSince >= IDLE_WARM_MS && !mediaWait && cards && !document.hidden && isHome()) {
      warmAccounts(now);
      if (!postFrame) buildPost(POST_WARM_PATH);
    }
  }

  function frame() {
    requestAnimationFrame(frame);
    if (errors >= 3) {
      if (location.pathname === failedPath) return;
      errors = 0;
      failedPath = "";
    }
    // With nothing moving, the layout pass runs a few times a second. A route
    // change or a scroll always gets it at once.
    frameCount++;
    const b = current && current.board;
    const changed = location.pathname !== lastPath ||
      (current && (!current.el.isConnected || common.timelineId(current.el) !== current.id)) ||
      (b && (b.flow === "h" ? current.el.scrollLeft !== b.x : scrollY !== b.y));
    lastPath = location.pathname;
    if (changed) quietFrames = 0;
    if (quietFrames > IDLE_FRAMES && frameCount % IDLE_EVERY) return;
    try {
      step();
      errors = 0;
    } catch (e) {
      errors++;
      console.error("[x-masonry]", e);
      quietFrames = 0;
      if (errors >= 3) {
        failedPath = location.pathname;
        standDown();
      }
    }
  }

  // Alt + - / Alt + = : one column fewer or more. Alt + 0 goes back to automatic.
  addEventListener(
    "keydown",
    (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || !current) return;
      const shown = current.board.shownCols;
      let next;
      if (e.code === "Minus") next = Math.max(1, shown - 1);
      else if (e.code === "Equal") next = Math.min(8, shown + 1);
      else if (e.code === "Digit0") next = 0;
      else return;
      e.preventDefault();
      cfgCols = next;
      quietFrames = 0;
      common.update({ cols: next });
    },
    true,
  );

  // Nearest horizontally scrollable box inside a placed card (e.g. multi-photo carousel)
  // that still has room in the direction of `dx`.
  function innerHorizontalScroller(target, dx) {
    if (!dx) return null;
    const card = target.closest("[data-xm-placed]");
    if (!card) return null;
    for (let el = target; el && el !== card; el = el.parentElement) {
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 1) continue;
      const cs = getComputedStyle(el);
      if (cs.overflowX !== "auto" && cs.overflowX !== "scroll") continue;
      const room = cs.direction === "rtl"
        ? (dx < 0 ? Math.abs(el.scrollLeft) < max - 1 : el.scrollLeft < -1)
        : (dx > 0 ? el.scrollLeft < max - 1 : el.scrollLeft > 0);
      if (room) return el;
    }
    return null;
  }

  // Sideways, the list scrolls itself, and the wheel works anywhere in the window. The
  // direction is decided once per gesture, but not from the first event alone: a swipe
  // often opens with a stray dx=0, dy=-1, and locking onto that would turn the whole swipe
  // into a vertical one, running backwards. So:
  //  - clearly sideways from the first event: entirely native, the smoothest case, and
  //    the small vertical wobble at the end of its inertia can't drag the list about. It
  //    takes more than a pixel to count: choosing native can't be taken back, and it
  //    would leave a vertical swipe with nothing to move.
  //  - otherwise hold the movement until there's enough to tell, then apply it all. Sideways
  //    wins unless vertical clearly dominates, since that's what this list scrolls in.
  //  - a sideways gesture starting on a horizontally scrollable strip inside a card (like a
  //    multi-photo carousel) scrolls that strip while it has room.
  //  - a vertical gesture starting on a card too tall for its column scrolls that card.
  addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || !root.hasAttribute("data-xm-on")) return;
      const t = e.target;
      if (!t.closest || t.closest('[role="dialog"], [role="menu"], [data-xm-tabs], [data-slot="xds-dock"]')) return;
      if (overlayShowing()) {
        if (e.cancelable) e.preventDefault();
        return;
      }
      if (!current || current.board.flow !== "h") return;

      const now = performance.now();
      const gap = now - gesture.at;
      // Small steps too far apart to reach a decision still add up, rather than vanishing.
      if (gap > GESTURE_GAP && (gesture.kind || gap > GESTURE_FORGET)) resetGesture();
      gesture.at = now;
      // The browser is already scrolling this natively, whatever the timing suggests.
      // Adding to it by hand is exactly what would run it backwards.
      if (!e.cancelable) {
        gesture.kind = "native";
        return;
      }
      const list = current.el;
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? list.clientWidth : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;

      if (!gesture.kind) {
        const first = !gesture.dx && !gesture.dy;
        if (first && Math.abs(dx) >= NATIVE_MIN_DX && Math.abs(dx) * SIDEWAYS_BIAS >= Math.abs(dy) && t.closest("[data-xm-board]")) {
          gesture.kind = "native";
          return;
        }
        // Prevented from the start, or the browser wouldn't let this be prevented later.
        e.preventDefault();
        gesture.dx += dx;
        gesture.dy += dy;
        if (Math.abs(gesture.dx) + Math.abs(gesture.dy) < GESTURE_DEADZONE) return;
        if (Math.abs(gesture.dx) * SIDEWAYS_BIAS >= Math.abs(gesture.dy)) {
          gesture.kind = "x";
          gesture.scroller = innerHorizontalScroller(t, gesture.dx);
          (gesture.scroller || list).scrollLeft += gesture.dx;
          return;
        }
        const cell = t.closest("[data-xm-placed]");
        const room = cell && cell.scrollHeight > cell.clientHeight + 1 && (gesture.dy > 0 ? cell.scrollTop + cell.clientHeight < cell.scrollHeight - 1 : cell.scrollTop > 0);
        if (room) {
          gesture.kind = "card";
          gesture.cell = cell;
          cell.scrollTop += gesture.dy;
        } else {
          gesture.kind = "y";
          list.scrollLeft += gesture.dy;
        }
        return;
      }
      if (gesture.kind === "native") return;
      e.preventDefault();
      if (gesture.kind === "x") (gesture.scroller && gesture.scroller.isConnected ? gesture.scroller : list).scrollLeft += dx;
      else if (gesture.kind === "y") list.scrollLeft += dy;
      else if (gesture.cell && gesture.cell.isConnected) gesture.cell.scrollTop += dy;
    },
    { capture: true, passive: false },
  );

  // Don't fight the user while putting the view back.
  for (const type of ["wheel", "touchstart", "keydown", "pointerdown"]) {
    addEventListener(
      type,
      (e) => {
        if (overlayScroll && !overlayShowing() && !(type === "keydown" && e.key === "Escape")) {
          clearOverlayScroll();
        }
        if (current) {
          current.board.restoreFrames = 0;
          current.board.topFrames = 0;
          current.board.anchor = null;
        }
      },
      { capture: true, passive: true },
    );
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      quietFrames = 0;
      if (!current && isHome()) homeSince = performance.now();
    }
  });

  // At document_start, so X's single-column page never gets a first paint.
  if (isHome() && (innerWidth === 0 || innerWidth >= MIN_WINDOW)) {
    homeSince = performance.now();
    home.start(navOpen, flowSideways);
  }

  requestAnimationFrame(frame);
});
