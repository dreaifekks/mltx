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
  const READY_TIMEOUT = 3000; // ms after attaching to stop hiding a list with nothing to place
  const POST_WARM_PATH = "/settings/about"; // boots x-web without a feed or a dialog
  const TABS_CLOSE_DELAY = 180; // ms, so moving from the icon to the list doesn't close it

  const TOP_FRAMES = 30; // hold the start during a refresh until the user moves
  const IDLE_FRAMES = 30; // quiet this long and the layout pass drops to every IDLE_EVERY frames
  const IDLE_EVERY = 6;

  const root = document.documentElement;
  const common = window.__xmCommon;
  const { sortsAbove } = common;
  const home = common.home(pickColumns);
  const { setVar, setAttr, promoteCellMedia, isHome, OVERLAY_ROUTE, MEDIA_OVERLAY } = home;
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
  let tabsBtn = null;
  let navBtn = null;
  let tabsCloseTimer = 0;
  let tabsClicked = false; // something inside the list was clicked, so a popup may be its own
  let wasOverlayShowing = false;

  const frameIsOurs = (frame) => frame.contentDocument?.documentElement?.hasAttribute("data-xm-panel");
  const overlay = common.overlay({
    getCurrent: () => current,
    setTabsOpen: (open) => setTabsOpen(open),
    mediaOverlayRe: MEDIA_OVERLAY,
    postScope: () => current ? "[data-xm-board]" : "main section ul",
    wheelIgnore: `${common.DIALOG}, [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-xm-tabs], [data-slot="xds-dock"]`,
    frameIsOurs,
    pointPostFrame(win, frame, href, postLoaded, navigate) {
      if (win.location.origin !== location.origin || !frameIsOurs(frame) || !win.__xmFrameHistory) return false;
      // Our history hooks run at document_start, before X can handle a popstate.
      if (win.location.pathname === POST_WARM_PATH && !common.fiberOf(win.document.querySelector("main"))) return false;
      win.__xmFrameHistory.forget(); // a new visit has no past
      if (win.location.pathname !== href) navigate(win, href);
      else if (win.document.querySelector("main [data-xm-focal]")) postLoaded();
      return true;
    },
    onRailClick(e, { panelHref, openPanel, closePanel }) {
      const t = e.target;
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
    onInteraction() {
      if (!current) return;
      current.board.restoreFrames = 0;
      current.board.topFrames = 0;
      current.board.anchor = null;
    },
  });
  const {
    overlayShowing, toggleAttr, resetGesture, lockFeedScroll, clearOverlayScroll,
    restoreOverlayScroll, scrollFeedTo, scrollBoardTo, syncPanelLink, closePanel,
    closePost, createPostFrame, getPostFrame, hasPanel, getOverlayScroll,
  } = overlay;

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
      const os = getOverlayScroll();
      if (sideways) {
        os.y = 0;
        os.sx = 0;
        os.x = c.el.scrollLeft;
      } else {
        scrollBoardTo(c.el, 0);
        os.y = scrollY;
        os.sx = scrollX;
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
    home.unready();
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
      if (!placed) {
        if (cell.hasAttribute("data-xm-placed")) cell.removeAttribute("data-xm-placed");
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
      if (!cell.hasAttribute("data-xm-placed")) cell.setAttribute("data-xm-placed", "");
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
    const src = img?.currentSrc || (img?.getAttribute("src")?.trim() ? img.src : "");
    const urls = src ? [src] : [];
    let hovered = false;
    try {
      let f = common.fiberOf(btn);
      for (let i = 0; f && i < 25; i++, f = f.return) {
        const props = f.memoizedProps;
        if (!hovered && typeof props?.onPointerOver === "function" && ("handle" in props || "avatar" in props || "accounts" in props)) {
          hovered = true;
          try {
            const p = props.onPointerOver();
            if (p && typeof p.then === "function") p.then(() => home.syncAccounts(btn), () => {});
          } catch {}
        }
        let child = props;
        for (let j = 0; child && j < 3; j++, child = child.children?.props) {
          if (!Array.isArray(child.accounts)) continue;
          for (const user of child.accounts.slice(0, 12)) urls.push(user?.avatarUrl || user?.profile_image_url_https);
        }
      }
    } catch {}
    if (hovered || ++accountWarmTries >= 5) accountsWarmed = true;
    home.syncAccounts(btn);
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

  function placeControls(main, frozen = false) {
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
    const flowLabel = say(flowSideways ? "flowToVertical" : "flowToSideways");
    if (!flowPlacedAt || !flowBtn?.isConnected || flowBtn.title !== flowLabel || (!frozen && performance.now() - flowPlacedAt > 500)) {
      placeFlowButton();
    }
    syncPanelLink(nav);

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
        if (!hasPanel()) setTabsOpen(true);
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

  function standDown() {
    if (root.hasAttribute("data-xm-tabs-open")) setTabsOpen(false);
    if (hasPanel()) closePanel();
    if (root.hasAttribute("data-xm-post-open")) closePost();
    clearOverlayScroll();
    detach();
    flowPlacedAt = 0;
    themeAt = 0;
    if (!accountsWarmed) {
      accountWarmTries = 0;
      accountWarmAt = 0;
    }
    home.stop();
    root.removeAttribute("data-xm-ready");
    root.removeAttribute("data-xm-nav-can");
  }

  function step() {
    const onOverlay = home.onOverlay(current?.el);
    if (innerWidth < MIN_WINDOW || (!isHome() && !onOverlay)) {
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
    const pc = c.el.closest("main");
    const overlayOpen = overlayShowing();
    if (overlayOpen && root.hasAttribute("data-xm-ready") && c.settledOnce && !errors) {
      placeControls(pc, true);
      const width = pc.getBoundingClientRect().width;
      const cols = pickColumns(width);
      const colw = Math.floor((width - 2 * PAD - (cols - 1) * GAP) / cols);
      const curSideways = b.flow === "h";
      const curColH = curSideways ? c.el.clientHeight - 2 * PAD : b.colH;
      if (!b.anchor && !b.restoreFrames && !b.topFrames &&
          curSideways === flowSideways && b.shownCols === cols && b.colw === colw &&
          (!curSideways || b.colH === curColH)) {
        if (getOverlayScroll()) restoreOverlayScroll();
        quietFrames++;
        return;
      }
    }
    arrange(b, list.items, list.v, c.el, entries);
    placeControls(pc, overlayOpen);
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
    if (getOverlayScroll()) restoreOverlayScroll();
    const rect = c.el.getBoundingClientRect();
    if (b.restoreFrames > 0) {
      b.restoreFrames--;
      if (sideways) c.el.scrollLeft = b.x;
      else if (b.y > 0) scrollTo(0, b.y);
    }
    if (!onOverlay && !getOverlayScroll() && !b.restoreFrames) {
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
    if (!busy && !holdPrefetch && cards > 0) c.settledOnce = true;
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
      if (!getPostFrame()) createPostFrame(POST_WARM_PATH);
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
    const overlayOpen = overlayShowing();
    const changed = location.pathname !== lastPath ||
      overlayOpen !== wasOverlayShowing ||
      (current && (!current.el.isConnected || common.timelineId(current.el) !== current.id)) ||
      (b && (b.flow === "h" ? current.el.scrollLeft !== b.x : scrollY !== b.y));
    lastPath = location.pathname;
    wasOverlayShowing = overlayOpen;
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
