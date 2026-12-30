// X Masonry: lays the x.com home timeline out as a multi-column masonry.
//
// X's timeline is a virtualized list. It keeps one array of items, mounts the
// ones whose single-column position intersects the viewport rect, and positions
// them with translateY. Moving its cells to another container would fight React,
// so they stay where they are and only three things change:
//
//  1. X's list is handed a proxy viewport. Its rect is worked out from the board,
//     so X mounts the items the board shows rather than a single-column slice.
//  2. Each cell gets its board position through the CSS `translate` property.
//     X's own transform is disabled in the stylesheet.
//  3. The page keeps scrolling natively. The list root is resized to the board
//     height, so wheel, trackpad, scrollbar and keyboard all behave as usual.
//
// A card's column is decided once, when it is first measured, and never changes.
// Later height changes only move cards below it in that one column.
//
// If X renames any of this, nothing attaches and the page stays as X renders it.

window.__xmCommon.mountHome("client-web", () => {
  const GAP = 12; // between cards
  const PAD = 12; // around the board
  const MIN_CARD_WIDTH = 360; // used to pick the column count
  const MAX_AUTO_COLS = 4;
  const MIN_WINDOW = 900; // below this the window is too narrow, leave X alone
  const SETTLE_FRAMES = 2; // a height must hold this long before a card is placed
  const VANISH_MS = 500; // a placed card must stay empty this long to count as gone
  const KEEP_SCREENS = 0.75; // cards stay mounted this many screens around the view
  const FIRST_FILL_SCREENS = 0.75; // hold deeper prefetch while first-screen media loads
  const FILL_SCREENS = 2.5; // new cards are placed ahead of the view by this many screens
  const MEDIA_BUDGET_MS = 2500; // cap on holding prefetch for slow media
  const ATTACH_TIMEOUT = 8000; // ms on /home without a list before giving up
  const NAV_KEY = "xm-nav";
  const READY_TIMEOUT = 3000; // ms after attaching to stop hiding a list with nothing to place
  // X's service worker answers navigations to /home, /notifications, /explore, /<user> and
  // others from a cached page that says X-Frame-Options: DENY, and that never reaches
  // frame-rules.json. It leaves this route to the network; panel-frame.js then swaps in
  // the real address before X starts. Safari ignores frame-rules.json, so safari-entry.js
  // sets another route there, one that starts from a page without the header.
  const PANEL_ENTRY = window.__xmPanelEntry || "/i/history";
  const PANEL_RETRY_MS = 5000;
  const TABS_CLOSE_DELAY = 180; // ms, so moving from the icon to the list doesn't close it
  const TOP_FRAMES = 30; // the view is kept at the start this long after X sends it there
  const IDLE_FRAMES = 30; // quiet this long and the layout pass drops to every IDLE_EVERY frames
  const IDLE_EVERY = 6;

  const root = document.documentElement;
  const common = window.__xmCommon;
  const {
    NOT_A_CARD, MARKER, isCursor,
    arrange, forgetEmpty, newBoard, relayout,
    groupHead, lastPlacedIndex, farFromTop,
    placeReady, changeColumns, anchorAt, anchorSideways, cardCount,
  } = common.clientBoard;
  const home = common.home(pickColumns);
  const { setVar, setAttr, promoteCellMedia, isHome, OVERLAY_ROUTE, MEDIA_OVERLAY } = home;
  let accountsWarmed = false;
  let accountWarmTries = 0;
  let accountWarmAt = 0;
  const say = (key) => window.__xmI18n.t(common.settings().lang, key);
  const boards = new Map(); // cacheKey -> board; survives leaving and coming back
  const lists = []; // list instances X has created
  let latestList = window.scroller;
  let current = null; // { S, el, vp, st, board }
  let cfgCols = common.settings().cols;
  let homeSince = 0;
  let errors = 0;
  let failedPath = "";
  let themeAt = 0;
  let quietFrames = 0;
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

  const panelEntryUrl = (href) => `${PANEL_ENTRY}?xm-panel=${encodeURIComponent(href)}`;
  // Set by panel-frame.js. Chrome makes a refused frame unreadable, Safari leaves it blank.
  function frameIsOurs(frame) {
    try {
      const page = frame.contentDocument.documentElement;
      return page.hasAttribute("data-xm-panel") || page.hasAttribute("data-xm-entry");
    } catch {
      return false;
    }
  }
  // A page in the panel that reloads itself goes back through the service worker and is
  // refused, which shows up as a frame we can't read. Enter again, but don't keep trying.
  function recoverFrame(frame) {
    if (!frame.isConnected) return;
    frame.__xmLoaded = true;
    if (frameIsOurs(frame)) return;
    const now = performance.now();
    if (now - (frame.__xmRetriedAt || -Infinity) < PANEL_RETRY_MS) return;
    frame.__xmRetriedAt = now;
    frame.__xmPanelReady = false;
    if (frame === getPostFrame()) root.removeAttribute("data-xm-post-media");
    else armPanelLoading(frame);
    const url = panelEntryUrl(frame.dataset.xmHref);
    try {
      frame.contentWindow.location.replace(url);
    } catch {
      frame.src = url;
    }
  }
  const overlay = common.overlay({
    getCurrent: () => current,
    setTabsOpen: (open) => setTabsOpen(open),
    mediaOverlayRe: MEDIA_OVERLAY,
    postScope: () => current ? "[data-xm-board]" : '[data-testid="primaryColumn"]',
    wheelIgnore: `#layers, ${common.DIALOG}, [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-xm-tabs]`,
    frameEntryUrl: panelEntryUrl,
    frameIsOurs,
    onFrameCreated: (frame) => frame.addEventListener("load", () => recoverFrame(frame)),
    shouldReloadPanelFrame: (frame) => frame.__xmLoaded && !frameIsOurs(frame),
    skipEarlySamePost: true,
    pointPostFrame(win, frame, href, postLoaded, navigate) {
      if (win.location.origin !== location.origin || !win.document?.documentElement?.hasAttribute("data-xm-panel")) return false;
      win.__xmFrameHistory?.forget();
      const id = href.match(/\/status\/(\d+)/)?.[1];
      const rendered = Boolean(id && win.document.querySelector("main [data-xm-focal]")?.dataset.xmFocal === id);
      if (win.location.pathname !== href || !rendered) navigate(win, href);
      else postLoaded();
      return true;
    },
    onRailClick(e, { panelHref, openPanel, closePanel }) {
      const t = e.target;
      const header = t.closest('header[role="banner"]');
      if (!header || t.closest("#xm-tabs-btn, #xm-nav-btn")) return;
      const link = t.closest("nav a[href]");
      const railAction = !link && t.closest("a[href]");
      if (railAction && OVERLAY_ROUTE.test(railAction.getAttribute("href"))) return;
      // Home is the feed; everything else in the rail (post, more, account) opens over it.
      if (!link || link.matches('[data-testid="AppTabBar_Home_Link"]')) {
        if (panelHref) {
          closePanel();
          if (link) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        }
        return;
      }
      const href = link.getAttribute("href");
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
    restoreOverlayScroll, scrollFeedTo, scrollBoardTo, syncPanelLink, armPanelLoading, closePanel,
    closePost, getPostFrame, hasPanel, getOverlayScroll,
  } = overlay;

  // X does `window.scroller = this` in the list's constructor.
  if (latestList) lists.push(latestList);
  Object.defineProperty(window, "scroller", {
    configurable: true,
    get: () => latestList,
    set(v) {
      latestList = v;
      if (v && !lists.includes(v)) {
        lists.push(v);
        if (lists.length > 12) lists.shift();
      }
    },
  });

  common.onSettings((next, before) => {
    if (next.flow !== before.flow) {
      flowSideways = next.flow === "h";
      flowPlacedAt = 0;
    }
    cfgCols = next.cols;
    if (next.panel !== "sheet") closePanel();
    if (JSON.stringify(next.mute) !== JSON.stringify(before.mute)) {
      for (const board of boards.values()) forgetEmpty(board);
    }
    quietFrames = 0;
  });

  // ---- routes -------------------------------------------------------------

  function shouldLayOut(onOverlay) {
    if (innerWidth < MIN_WINDOW) return false;
    if (isHome()) return homeSince === 0 || current || document.hidden || performance.now() - homeSince < ATTACH_TIMEOUT || !!liveList();
    return onOverlay;
  }

  function liveList() {
    for (let i = lists.length - 1; i >= 0; i--) {
      const S = lists[i];
      const el = S && S._rootRef && S._rootRef.current;
      if (el?.isConnected && el.closest('[data-testid="primaryColumn"]') && !el.closest(common.DIALOG) && S._viewport && S.props && S.props.list) return S;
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

  function boardFor(key) {
    if (!boards.has(key)) boards.set(key, newBoard());
    return boards.get(key);
  }

  function attach(S) {
    const vp = S._viewport;
    const el = S._rootRef.current;
    const Rect = vp.getRect().constructor;
    const st = { top: 0, height: 1, k0: -1, k1: -1 };

    const proxy = Object.create(vp);
    proxy.getRect = () => new Rect(el.getBoundingClientRect().top + st.top, st.height);
    proxy.scrollBy = () => {}; // X's corrections are in single-column coordinates
    proxy.scrollTo = (x, y) => {
      if (!y) vp.scrollTo(x, y);
    };
    S._viewport = proxy;

    // "Back to the top" (the new-posts pill, Home, showing new posts) means the first
    // column sideways. Called on the proxy too, which inherits it.
    if (!vp.__xmHooked) {
      vp.__xmHooked = true;
      const toTop = vp.scrollToTop;
      vp.scrollToTop = function (...args) {
        const c = current && current.vp === vp ? current : null;
        if (c && c.board.flow === "h") c.el.scrollLeft = 0;
        const out = toTop.apply(this, args);
        try {
          if (c) wentToTop(c);
        } catch (e) {
          console.error("[x-masonry]", e); // X's own handler goes on either way
        }
        return out;
      };
    }

    let props = S.props;
    const adopt = (p) => {
      try {
        if (p && Array.isArray(p.list)) {
          const nextKey = String(p.cacheKey);
          const nextBoard = boardFor(nextKey);
          const wasCold = !cardCount(nextBoard);
          const out = arrange(nextBoard, p.list, () => { quietFrames = 0; });
          if (out !== p.list) p.list = out;
          const nowCold = !cardCount(nextBoard);
          if (current && current.S === S && (nextKey !== current.key || (!wasCold && nowCold))) {
            quietFrames = 0;
            if (nowCold) {
              st.top = 0;
              st.height = 1;
              st.k0 = st.k1 = -1;
            }
          }
          // Mount what the rect says, with no extra margin. The rect has its own.
          p.minimumOffscreenToViewportRatio = 0;
          p.preferredOffscreenToViewportRatio = 0;
        }
      } catch {}
      return p;
    };
    adopt(props);
    Object.defineProperty(S, "props", {
      configurable: true,
      enumerable: true,
      get: () => props,
      set: (v) => {
        props = adopt(v);
      },
    });

    el.setAttribute("data-xm-board", "");
    const key = String(S.props.cacheKey);
    const board = boardFor(key);
    board.restoreFrames = board.y > 0 || board.x > 0 ? 40 : 0;
    board.topFrames = 0;
    const now = performance.now();
    current = { S, el, vp, st, key, board, attachedAt: now, mediaSince: now };
    S._scheduleCriticalUpdate();
  }

  // X sent the view to the start of the list. It goes on to scroll to the first post it
  // has mounted and focus it, placed or not, without waiting for a frame. So the start of
  // the list is asked for now, and every cell is put where the board has it now: a post
  // that just left its place for the top isn't to be found where it was. And the view
  // stays put for a moment whatever X scrolls to.
  function wentToTop(c) {
    const b = c.board;
    const sideways = b.flow === "h";
    if (sideways ? c.el.scrollLeft > 0 : scrollY > 0) return; // still on its way there
    b.restoreFrames = 0;
    b.anchor = null;
    b.topFrames = TOP_FRAMES;
    if (sideways) b.x = 0;
    else b.y = 0;
    quietFrames = 0;
    if (!b.shownCols) return; // no frame has laid it out yet
    if (b.dirty) relayout(b);
    updateView(c, c.el.getBoundingClientRect(), performance.now());
  }

  function detach() {
    const c = current;
    if (!c) return;
    current = null;
    const { S, el, vp } = c;
    S._viewport = vp;
    const props = S.props;
    Object.defineProperty(S, "props", { configurable: true, enumerable: true, writable: true, value: props });
    el.scrollLeft = 0;
    el.removeAttribute("data-xm-board");
    home.unready();
    for (const cell of el.children) {
      cell.style.translate = "";
      cell.style.maxHeight = "";
      cell.removeAttribute("data-xm-squeezed");
      delete cell.__xm;
      cell.removeAttribute("data-xm-placed");
      cell.removeAttribute("data-xm-join");
    }
    try {
      S._scheduleCriticalUpdate();
    } catch {}
  }

  // ---- per frame ----------------------------------------------------------

  function pickColumns(width) {
    if (cfgCols) return cfgCols;
    return Math.max(1, Math.min(MAX_AUTO_COLS, Math.floor(width / MIN_CARD_WIDTH)));
  }

  function measure(c) {
    const { S, board: b } = c;
    // Don't wait for the heads of columns 2..N to settle before starting their images.
    let earlyHeads;
    if (!farFromTop(b) && cardCount(b) < b.shownCols * 2) {
      earlyHeads = new Set();
      for (const id of b.order) {
        if (id === b.barId || b.cursors.has(id) || MARKER.test(id) || NOT_A_CARD.test(id)) continue;
        earlyHeads.add(id);
        if (earlyHeads.size === b.shownCols * 2) break;
      }
    }
    for (const [id, comp] of S._cells) {
      const cell = comp && comp.getElement && comp.getElement();
      if (!cell) continue;
      if (earlyHeads?.has(id)) promoteCellMedia(cell, "high");
      common.checkCell(cell); // before measuring: a muted card has no height
      // Sideways a card can be held shorter than it is; the layout wants its real height.
      const h = b.flow === "h" ? Math.max(cell.scrollHeight, cell.offsetHeight) : cell.offsetHeight;
      const seen = b.seen.get(id);
      if (seen && seen.h === h) seen.frames++;
      else b.seen.set(id, { h, frames: 0 });
      // Kept on the node: a remounted card is a new node and starts counting again.
      if (h > 1) delete cell.__xmEmptySince;
      else if (!cell.__xmEmptySince) cell.__xmEmptySince = performance.now();
      if (b.placed.has(id)) {
        // A remounted card starts out short for a moment; only believe a settled height.
        // Empty needs longer, but it's real: an ad blocker can hide a card after it's placed.
        // The "new posts" bar mounts at height 0 and jumps straight to its real height.
        const barGrew = id === b.barId && h > 1 && (b.heights.get(id) || 0) <= 1;
        const settled = barGrew || (seen && seen.h === h && (h <= 1 ? performance.now() - cell.__xmEmptySince >= VANISH_MS : seen.frames >= SETTLE_FRAMES));
        if (settled && b.heights.get(id) !== h) {
          b.heights.set(id, h);
          b.dirty = true;
        }
      } else {
        b.heights.set(id, h);
      }
    }
  }

  // Which of X's items should be mounted: everything the board shows around the
  // view, plus the next few unplaced ones while a column still needs filling.
  function requestItems(c, y0, y1, fillTo, cols, holdPrefetch) {
    const { S, st, board: b } = c;
    const list = S.props.list;
    const sideways = b.flow === "h";
    const stride = b.colw + GAP;
    const reached = sideways ? b.columns.length * stride : b.bottoms.length ? Math.min(...b.bottoms) : 0;
    const cards = cardCount(b);
    let want = reached < fillTo ? cols * (holdPrefetch && cards > 0 ? 2 : 3) : 0;
    let wantFront = farFromTop(b) ? 0 : cols * 3; // new posts at the top don't depend on column depth
    const lastPlaced = lastPlacedIndex(b, list);
    b.requested.clear();
    let wantMid = cols * 2;
    let prevPlacedId = null;
    const nearView = (id) => {
      const p = id && b.placed.get(id);
      if (!p) return false;
      if (sideways) {
        const x = p.col * stride;
        return x + b.colw >= y0 && x <= y1;
      }
      const t = b.tops.get(id);
      return t + (b.heights.get(id) || 0) >= y0 && t <= y1;
    };
    let k0 = -1;
    let k1 = -1;
    let top = 0;
    let topAtK0 = 0;
    let bottomAtK1 = 0;
    let pendingCards = 0;
    for (let k = 0; k < list.length; k++) {
      const id = list[k].id;
      const h = S._getHeight(list[k]);
      // Mounting the cursor asks X for another page. Let a sparse first row fill up.
      if (holdPrefetch && cards + pendingCards >= cols && isCursor(list[k])) {
        top += h;
        continue;
      }
      const t = b.tops.get(id);
      let keep = false;
      if (b.placed.has(id)) {
        if (sideways) {
          const x = b.placed.get(id).col * stride;
          keep = x + b.colw >= y0 && x <= y1;
        } else {
          keep = t + (b.heights.get(id) || 0) >= y0 && t <= y1;
        }
      } else if (!NOT_A_CARD.test(id) && !MARKER.test(id) && !(b.skipped.has(id) && (b.heights.get(id) || 0) <= 1)) {
        const kind = b.kinds.get(id);
        const mid = b.mids.get(id);
        const behindCard = !kind && k < lastPlaced && prevPlacedId;
        if (mid || behindCard) {
          if (wantMid > 0 && (mid ? nearView(mid.prev) || nearView(mid.next) : nearView(prevPlacedId))) {
            keep = true;
            wantMid--;
          }
        } else if (kind === "front" || k < lastPlaced) {
          if (wantFront > 0) {
            keep = true;
            wantFront--;
          }
        } else if (want > 0) {
          keep = true;
          want--;
        }
        if (keep) {
          b.requested.add(id);
          if (!isCursor(list[k]) && !groupHead(b, id)) pendingCards++;
        }
      }
      if (b.placed.has(id) && id !== b.barId) prevPlacedId = id;
      if (keep) {
        if (k0 < 0) {
          k0 = k;
          topAtK0 = top;
        }
        k1 = k;
        bottomAtK1 = top + h;
      }
      top += h;
    }
    if (k0 < 0) return;
    // A pixel inside the first and last item, so their neighbours stay out. From the very
    // first item it starts a pixel before instead: with no height, as the bar has until X
    // shows it, that item would be left out too.
    const nextTop = k0 === 0 ? topAtK0 - 1 : topAtK0 + 1;
    const nextHeight = Math.max(1, bottomAtK1 - 1 - nextTop);
    // Same items but new coordinates also need a pass, or X keeps mounting by the old ones.
    const shifted = Math.abs(nextTop - st.top) > 1 || Math.abs(nextHeight - st.height) > 1;
    st.top = nextTop;
    st.height = nextHeight;
    if (k0 !== st.k0 || k1 !== st.k1 || shifted) {
      st.k0 = k0;
      st.k1 = k1;
      S._scheduleCriticalUpdate();
    }
  }

  // What the view needs mounted, as it is now.
  function requestForView(c, cols, rect, holdPrefetch) {
    const sideways = c.board.flow === "h";
    const start = sideways ? c.el.scrollLeft : -rect.top - PAD;
    const size = sideways ? c.el.clientWidth : innerHeight;
    const margin = size * KEEP_SCREENS;
    const fill = holdPrefetch ? FIRST_FILL_SCREENS : FILL_SCREENS;
    requestItems(c, start - margin, start + size + margin, start + size * (1 + fill), cols, holdPrefetch);
  }

  function placeCells(c, colw, rect, withinBudget) {
    const { S, board: b } = c;
    const sideways = b.flow === "h";
    const viewStart = sideways ? c.el.scrollLeft : -rect.top - PAD;
    const size = sideways ? c.el.clientWidth : innerHeight;
    const viewEnd = viewStart + size;
    const nearEnd = viewEnd + size * KEEP_SCREENS;
    const offscreen = withinBudget && !farFromTop(b) ? [] : null;
    let pendingMedia = false;
    // A card waiting to be placed sits where it's headed: X scrolls to the newest post
    // when it shows new ones, and from the end of the board that would take the view along.
    const parkAt = sideways ? `${b.totalW}px ${PAD}px` : `${PAD}px ${(b.bottoms.length ? Math.min(...b.bottoms) : 0) + PAD}px`;
    const parkFront = `${PAD}px ${PAD}px`;
    for (const [id, comp] of S._cells) {
      const cell = comp && comp.getElement && comp.getElement();
      if (!cell) continue;
      const p = b.placed.get(id);
      if (!p) {
        const front = b.kinds.get(id) === "front";
        if (!front) offscreen?.push(cell);
        const at = front ? parkFront : parkAt;
        if (cell.hasAttribute("data-xm-placed")) cell.removeAttribute("data-xm-placed");
        if (cell.__xm !== at) cell.style.translate = cell.__xm = at;
        continue;
      }
      const v = `${PAD + p.col * (colw + GAP)}px ${PAD + b.tops.get(id)}px`;
      if (cell.__xm !== v) cell.style.translate = cell.__xm = v;
      const pos = sideways ? PAD + p.col * (colw + GAP) : b.tops.get(id);
      const len = sideways ? colw : b.heights.get(id);
      if (pos < viewEnd && pos + len > viewStart) {
        if (promoteCellMedia(cell, "high")) pendingMedia = true;
      } else if (pos >= viewEnd && pos < nearEnd) {
        promoteCellMedia(cell, "near");
      } else if (pos >= nearEnd) {
        offscreen?.push(cell);
      }
      if (!cell.hasAttribute("data-xm-placed")) cell.setAttribute("data-xm-placed", "");
      const cap = p.capH ? `${p.capH}px` : "";
      if (cell.style.maxHeight !== cap) cell.style.maxHeight = cap;
      // Fades out only while there's more to scroll to.
      const more = !!cap && cell.scrollTop + cell.clientHeight < cell.scrollHeight - 1;
      if (cell.hasAttribute("data-xm-squeezed") !== more) cell.toggleAttribute("data-xm-squeezed", more);
      const join = [p.shownJoin && "prev", b.joinsNext.has(id) && "next"].filter(Boolean).join(" ");
      if ((cell.getAttribute("data-xm-join") || "") !== join) {
        if (join) cell.setAttribute("data-xm-join", join);
        else cell.removeAttribute("data-xm-join");
      }
    }
    // X can mount the tail before the visible cards.
    if (offscreen && (pendingMedia || cardCount(b) < b.shownCols)) {
      for (const cell of offscreen) promoteCellMedia(cell, "low");
    }
    return pendingMedia;
  }

  function updateView(c, rect, now) {
    const b = c.board;
    const cards = cardCount(b);
    const withinBudget = now - c.mediaSince < MEDIA_BUDGET_MS;
    c.mediaPending = placeCells(c, b.colw, rect, withinBudget);
    const holdPrefetch = withinBudget && !farFromTop(b) && (c.mediaPending || cards < b.shownCols);
    requestForView(c, b.shownCols, rect, holdPrefetch);
    c.holdingPrefetch = holdPrefetch;
  }

  // On some builds the switcher only has account ids. Look up just those
  // users, never the whole set of authors in the timeline.
  function warmAccounts(now = performance.now()) {
    if (accountsWarmed || (accountWarmAt && now - accountWarmAt < 1000)) return;
    accountWarmAt = now;
    const btn = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (!btn) {
      if (++accountWarmTries >= 5) accountsWarmed = true;
      home.rememberAvatars([], true);
      return;
    }
    const img = btn.querySelector("img");
    const src = img?.currentSrc || (img?.getAttribute("src")?.trim() ? img.src : "");
    const urls = src ? [src] : [];
    const add = (user) => urls.push(user?.avatarUrl || user?.profile_image_url_https);
    const ids = new Set();
    function collect(users) {
      if (!users || typeof users !== "object") return;
      let n = 0;
      for (const key in users) {
        if (++n > 12) break;
        const user = users[key];
        add(user);
        const id = typeof user === "object" ? user?.userId || user?.id_str || user?.id : user;
        if (typeof id === "string" || typeof id === "number") ids.add(id);
        if (!Array.isArray(users) && /^\d+$/.test(key)) ids.add(key);
      }
    }
    try {
      const key = Object.keys(btn).find((k) => k.startsWith("__reactFiber$"));
      let f = key && btn[key];
      let state;
      for (let i = 0; f && i < 25; i++, f = f.return) {
        const props = f.memoizedProps;
        const store = props?.store || props?.value?.store;
        if (!state && typeof store?.getState === "function") state = store.getState();
      }
      const multi = state?.multiAccount;
      for (const users of [multi, multi?.accounts, multi?.users, multi?.userIds, multi?.accountIds]) collect(users);
      collect([state?.session?.userId, state?.session?.user_id, state?.session?.user]);
      var hasState = !!state || !key;
      var missingEntity = false;
      for (const id of ids) {
        const entity = state?.entities?.users?.entities?.[id];
        if (entity) add(entity);
        else missingEntity = true;
      }
    } catch {}
    const found = urls.some(Boolean);
    if ((found && hasState && !missingEntity) || ++accountWarmTries >= 5) accountsWarmed = true;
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

  function placeControls(pc, frozen = false) {
    const header = document.querySelector('header[role="banner"]');
    const logo = header && header.querySelector("h1");
    if (!logo) return;
    // X's rail has no slot for these, so they go at the end of its header and
    // are positioned from the logo. They sit under X's dialogs that way.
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
    if (tabsBtn.parentElement !== header) header.append(tabsBtn, navBtn);
    const at = performance.now();
    const flowLabel = say(flowSideways ? "flowToVertical" : "flowToSideways");
    if (!flowPlacedAt || !flowBtn?.isConnected || flowBtn.title !== flowLabel || (!frozen && at - flowPlacedAt > 500)) {
      flowPlacedAt = at;
      placeFlowButton(header);
    }
    // React may have rebuilt the rail under an open panel.
    syncPanelLink(header.querySelector("nav") || header);

    // Below about 1265px X draws its rail without labels, so there is nothing to expand to.
    const canExpand = innerWidth >= 1265 && !!header.querySelector("nav a span");
    toggleAttr("data-xm-nav-can", canExpand);
    setAttr("data-xm-nav", navOpen && canExpand ? "open" : null);

    const r = logo.getBoundingClientRect();
    setVar("--xm-rail", header.offsetWidth + "px");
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

    // The tab bar only moves if its parts are where they were expected. Otherwise it stays on top.
    const list = pc.querySelector('[role="tablist"]');
    const nav = list && list.closest("nav");
    const box = nav && nav.parentElement && nav.parentElement.parentElement;
    const bar = pc.firstElementChild && pc.firstElementChild.firstElementChild;
    if (box && bar && bar.contains(box) && bar !== box) {
      if (!bar.hasAttribute("data-xm-tabbar")) bar.setAttribute("data-xm-tabbar", "");
      if (!box.hasAttribute("data-xm-tabs")) box.setAttribute("data-xm-tabs", "");
      const selected = list.querySelector('[role="tab"][aria-selected="true"]');
      const name = selected ? selected.innerText.trim() : "";
      if (tabsBtn.title !== name) tabsBtn.title = name;
    }
  }

  // Lives inside X's own topmost floating button (Grok, or chat without it), so it stays
  // right above it wherever X puts it, with no position to work out here. Styled from it.
  function placeFlowButton(header) {
    if (!flowBtn) {
      flowBtn = makeButton("xm-flow-btn", "", "");
      flowBtn.addEventListener("click", (e) => {
        e.stopPropagation(); // it's inside X's button area, and isn't meant to open anything there
        flowSideways = !flowSideways; // until the page reloads; the default is in the settings
        flowPlacedAt = 0;
        quietFrames = 0;
      });
    }
    const home = document.querySelector('[data-testid="GrokDrawer"]') || document.querySelector('[data-testid="chat-drawer-root"]');
    const target = home || header;
    if (flowBtn.parentElement !== target) target.append(flowBtn);
    const label = say(flowSideways ? "flowToVertical" : "flowToSideways");
    if (flowBtn.title !== label) {
      flowBtn.title = label;
      flowBtn.setAttribute("aria-label", label);
      setIcon(flowBtn, flowSideways ? ICON_FLOW_V : ICON_FLOW_H);
    }
    const twin = home && [...home.querySelectorAll("button")].find((e) => e !== flowBtn);
    if (!twin) return;
    const cs = getComputedStyle(twin);
    setVar("--xm-flow-size", twin.offsetWidth + "px");
    setVar("--xm-flow-bg", cs.backgroundColor);
    setVar("--xm-flow-border", cs.border);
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

  function step() {
    const onOverlay = home.onOverlay(current?.el);
    const want = shouldLayOut(onOverlay);
    // The give-up timer runs from the last moment a list was attached: switching
    // between For you and Following replaces the list instance.
    if ((isHome() || onOverlay) && innerWidth >= MIN_WINDOW) {
      if (!homeSince || current || document.hidden || onOverlay) homeSince = performance.now();
    } else if (!current) {
      homeSince = 0;
    }
    if (!want) {
      if (root.hasAttribute("data-xm-tabs-open")) setTabsOpen(false);
      if (hasPanel()) closePanel();
      closePost();
      clearOverlayScroll();
      if (current) detach();
      flowPlacedAt = 0;
      themeAt = 0;
      if (!accountsWarmed) {
        accountWarmTries = 0;
        accountWarmAt = 0;
      }
      if (!isHome()) homeSince = 0;
      home.stop();
      root.removeAttribute("data-xm-ready");
      return;
    }

    const live = liveList();
    if (current && (!current.el.isConnected || (live && live !== current.S))) detach();
    if (!root.hasAttribute("data-xm-ready")) home.start(navOpen, flowSideways);
    if (!current) {
      if (!live) return;
      attach(live);
    }

    const c = current;
    // Following and For you share a list instance when X reuses it.
    const key = String(c.S.props.cacheKey);
    const switched = key !== c.key;
    if (switched) {
      c.key = key;
      c.board = boardFor(key);
      c.board.restoreFrames = c.board.y > 0 || c.board.x > 0 ? 40 : 0;
      c.st.k0 = c.st.k1 = -1;
      resetGesture();
      if (!c.board.y) scrollTo(0, 0);
      c.el.scrollLeft = c.board.flow === "h" ? c.board.x : 0;
    }
    const b = c.board;
    const pc = c.el.closest('[data-testid="primaryColumn"]');
    const overlayOpen = overlayShowing();
    if (!switched && overlayOpen && root.hasAttribute("data-xm-ready") && c.settledOnce && !errors) {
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
        errors = 0;
        return;
      }
    }
    if (b.lastOut !== c.S.props.list) c.S.props.list = arrange(b, c.S.props.list, () => { quietFrames = 0; });
    if (switched) {
      const switchedAt = performance.now();
      c.mediaSince = switchedAt;
      if (!cardCount(b)) {
        c.settledOnce = false;
        c.attachedAt = switchedAt;
        c.st.top = 0;
        c.st.height = 1;
        home.unready();
        home.start(navOpen, flowSideways);
      }
    }

    placeControls(pc, overlayOpen);
    if ((b.flow === "h") !== flowSideways) {
      changeFlow(c, b, flowSideways);
      c.st.k0 = c.st.k1 = -1;
    }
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
    const placedAny = placeReady(c);
    const moved = placedAny || b.dirty;
    if (b.dirty) {
      // Sideways, a height change can send cards to other columns. Whatever else moves,
      // the first card in view stays where it is on screen. Except at the very start,
      // where new posts are meant to push the rest along and show.
      const stride = colw + GAP;
      const firstCol = sideways ? Math.floor(c.el.scrollLeft / stride) : -1;
      const held = sideways && !b.anchor && c.el.scrollLeft > 0 && b.columns[firstCol] ? b.columns[firstCol][0] : null;
      relayout(b);
      const now_ = held && b.placed.get(held);
      if (now_ && now_.col !== firstCol) {
        scrollBoardTo(c.el, c.el.scrollLeft + (now_.col - firstCol) * stride);
        b.x = c.el.scrollLeft;
      }
    }
    setVar("--xm-total", b.total + "px");
    if (sideways) setVar("--xm-total-w", b.totalW + "px");

    if (b.anchor) {
      const top = b.tops.get(b.anchor.id);
      if (sideways) {
        const p = b.placed.get(b.anchor.id);
        if (p) {
          scrollBoardTo(c.el, p.col * (colw + GAP));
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

    const wasHolding = c.holdingPrefetch;
    updateView(c, rect, now);
    if (!c.el.hasAttribute("data-xm-board")) c.el.setAttribute("data-xm-board", "");
    if (cardCount(b) > 0 || now - c.attachedAt > READY_TIMEOUT) {
      if (!root.hasAttribute("data-xm-ready")) home.ready();
      if (!themeAt || now - themeAt > 2000) {
        themeAt = now;
        home.sampleSurface(pc);
      }
    }
    const busy = moved || b.y !== yBefore || b.x !== xBefore || b.anchor || b.restoreFrames > 0 || b.topFrames > 0 || b.stallId !== null;
    if (!busy && !c.holdingPrefetch && cardCount(b) > 0 && !b.requested.size) c.settledOnce = true;
    quietFrames = busy || c.holdingPrefetch || wasHolding ? 0 : quietFrames + 1;
    if (!accountsWarmed && quietFrames > IDLE_FRAMES && !c.holdingPrefetch && cardCount(b) > 0 && !document.hidden && isHome()) warmAccounts(now);
    errors = 0;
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
      (current && (!current.el.isConnected || String(current.S.props?.cacheKey) !== current.key || liveList() !== current.S)) ||
      (b && (b.flow === "h" ? current.el.scrollLeft !== b.x : scrollY !== b.y));
    lastPath = location.pathname;
    wasOverlayShowing = overlayOpen;
    if (changed) quietFrames = 0;
    if (quietFrames > IDLE_FRAMES && frameCount % IDLE_EVERY) return;
    try {
      step();
    } catch (e) {
      errors++;
      console.error("[x-masonry]", e);
      quietFrames = 0;
      if (errors >= 3) {
        failedPath = location.pathname;
        closePanel();
        closePost();
        setTabsOpen(false);
        clearOverlayScroll();
        try {
          detach();
        } catch {}
        flowPlacedAt = 0;
        themeAt = 0;
        if (!accountsWarmed) {
          accountWarmTries = 0;
          accountWarmAt = 0;
        }
        home.stop();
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
