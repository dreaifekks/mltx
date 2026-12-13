// A panel is an ordinary same-origin x-web page with its own history. Only
// frames created by the extension get the trimmed layout and navigation hooks.
if (window !== window.top && window.frameElement?.dataset.xmHref) {
  const replace = History.prototype.replaceState;
  const ENTRY = window.__xmPanelEntry || "/i/history";
  const target = new URLSearchParams(location.search).get("xm-panel");

  function framedByThisSite() {
    try {
      for (let w = window; w !== window.top; w = w.parent) {
        if (w.parent.location.origin !== location.origin) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  if (framedByThisSite()) {
    const url = location.pathname === ENTRY && target ? new URL(target, location.origin) : null;
    if (url && window.__xmWriteEntry) window.__xmWriteEntry(url, startFrame);
    else startFrame(url);
  }

  function startFrame(destination) {
    // Safari injects this file again when a written page gets its document element, into
    // the same window. One set of history shims and one post view, or they fight.
    if (window.__xmFrameStarted) return;
    window.__xmFrameStarted = true;

    document.documentElement.setAttribute("data-xm-panel", "");
    // WebKit lets scrollIntoView inside a fixed iframe scroll the feed behind it. Leave
    // HTMLElement.prototype.focus native: wrapping it makes Chrome attribute X's own
    // focus-without-user-activation violations to this script in chrome://extensions.
    const keepTopScroll = (proto, name) => {
      const original = proto[name];
      if (typeof original !== "function") return;
      proto[name] = function (...args) {
        let x, y;
        try {
          x = window.top.scrollX;
          y = window.top.scrollY;
        } catch {
          return original.apply(this, args);
        }
        try {
          return original.apply(this, args);
        } finally {
          try {
            if (window.top.scrollX !== x || window.top.scrollY !== y) window.top.scrollTo(x, y);
          } catch {}
        }
      };
    };
    keepTopScroll(Element.prototype, "scrollIntoView");
    keepTopScroll(Element.prototype, "scrollIntoViewIfNeeded");

    const history = window.history;

    const behind = []; // entries before the current one
    const ahead = []; // and after it, nearest last

    history.pushState = (state, title, url) => {
      const entry = { state: history.state, url: location.href };
      replace.call(history, state, title, url); // throws on a bad state or URL, like the original
      behind.push(entry);
      ahead.length = 0;
    };

    // Asynchronous as a whole, like a real traversal, so several in a row stay in order
    // and the event always matches the current location.
    const go = (delta = 0) => {
      const n = Math.trunc(Number(delta)) || 0;
      // A plain reload would hit the service worker again.
      if (n === 0) return location.replace(`${ENTRY}?xm-panel=${encodeURIComponent(location.pathname + location.search + location.hash)}`);
      setTimeout(() => {
        const from = n < 0 ? behind : ahead;
        const to = n < 0 ? ahead : behind;
        if (Math.abs(n) > from.length) return;
        for (let i = Math.abs(n); i > 0; i--) {
          to.push({ state: history.state, url: location.href });
          const entry = from.pop();
          replace.call(history, entry.state, "", entry.url);
        }
        dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      });
    };

    history.go = go;
    history.back = () => go(-1);
    history.forward = () => go(1);

    // For the browser's own buttons, by way of masonry.js.
    window.__xmFrameHistory = {
      canGo: (delta) => (delta < 0 ? behind : ahead).length > 0,
      go,
      forget() {
        behind.length = 0;
        ahead.length = 0;
      },
    };

    // The entry can fire load before React hydrates its tabs. Changing the
    // address too soon leaves x-web trying to hydrate the wrong route.
    if (destination?.origin === location.origin) {
      document.documentElement.setAttribute("data-xm-entry", "");
      const enter = () => {
        const page = document.querySelector('main [role="tablist"]') || document.querySelector("main");
        if (!window.__xmCommon.fiberOf(page)) return requestAnimationFrame(enter);
        replace.call(history, null, "", destination);
        dispatchEvent(new PopStateEvent("popstate", { state: null }));
        document.documentElement.removeAttribute("data-xm-entry");
      };
      addEventListener("load", () => requestAnimationFrame(enter), { once: true });
    }

    // Esc closes the panel or post view, unless X has a dialog of its own open in here.
    addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !document.querySelector('[role="dialog"]')) {
        window.top.postMessage({ xm: "close" }, location.origin);
      }
    });

    if (window.name === "xm-post") {
      startPostView();
    } else if (window.parent === window.top) {
      // A post clicked in the side panel opens in the post window, over this page.
      addEventListener(
        "click",
        (e) => {
          if (!e.target.closest || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          const href = window.__xmCommon.clickedPost(e.target, "main, [role=dialog]");
          if (!href) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          window.top.postMessage({ xm: "open-post", href }, location.origin);
        },
        true,
      );
    }
  }
}

// ---- post view -----------------------------------------------------------------------
//
// X's post page splits into two panes. On the left is the conversation down to the post:
// everything above it in X's list, root first, then the post itself, with the action bar
// and reply box pinned below. On the right the sort button heads the replies and scrolls
// away with them. X's list has the conversation, the post and the replies in that order,
// and the post, action bar, reply box and sort button all live in one cell. So the cells
// on the left and those parts are placed with position: fixed, and everything else stays
// in X's list, in the page's own scroll.
//
// The wheel slides the fixed cells under the bars. This avoids a clipping or
// scrolling ancestor around the pinned controls, which can hide them on Safari.
function startPostView() {
  const STATUS = /^\/[^/]+\/status\/(\d+)/;
  const MEDIA_ROUTE = /^\/(?:[^/]+\/status\/\d+\/(?:photo|video)\/\d+|[^/]+\/(?:photo|header_photo))(?=\/|$)/;
  const CHAIN_TOP = 12; // px above the first post of a conversation
  const PENDING_MS = 3000; // how long to hide a page in between posts if the post doesn't come
  const MEDIA_READY_TIMEOUT = 250; // ms cap so a slow image never stalls the viewer
  const root = document.documentElement;
  let focalId = null;
  let chainIds = [];
  let chainCells = new Map(); // id -> mounted cell
  let wanted = null; // the post the address asks for
  let readyFor = null;
  let pendingTimer = 0;
  let mediaOpen = null; // null until the first syncMedia() reports where this load landed
  let mediaObserver = null;
  let mediaTimer = 0;
  let mediaRaf = 0;
  let mediaImg = null;
  let mediaImgCleanup = null;

  // The list's prefix stays mounted even when the replies scroll to the
  // other end. Report zero for these rows so X positions the first reply at
  // the top of its own pane. All other measurements and indexes are X's.
  let pinned = null;
  function unpin() {
    if (!pinned) return;
    const { el, v, original } = pinned;
    pinned = null;
    Object.assign(v, original);
    el.removeAttribute("data-xm-thread");
    if (el.isConnected) v.measure();
  }

  function pin(list, through) {
    const { v, el } = list;
    if (pinned?.v !== v) {
      unpin();
      const original = { getVirtualIndexes: v.getVirtualIndexes, resizeItem: v.resizeItem };
      const c = pinned = { el, v, original, through: -1 };
      v.getVirtualIndexes = () => {
        const native = original.getVirtualIndexes();
        if (native !== c.native || c.count !== v.options.count) {
          c.native = native;
          c.count = v.options.count;
          const prefix = Array.from({ length: Math.min(c.through + 1, c.count) }, (_, i) => i);
          c.indexes = prefix.concat(native.filter((i) => i > c.through));
        }
        return c.indexes;
      };
      v.resizeItem = (i, h) => original.resizeItem(i, i <= c.through ? 0 : h);
      el.setAttribute("data-xm-thread", "");
    }
    if (pinned.through === through) return;
    pinned.through = through;
    pinned.native = null;
    for (let i = 0; i <= through; i++) v.resizeItem(i, 0);
    v.notify(false);
    scrollTo(0, 0);
  }

  // ---- the left pane ---------------------------------------------------------

  let postOffset = 0; // how far the pane's content has moved up
  let hold = null; // { id, at }: keep this post at this height in the pane. None: show the focal post.
  let tops = new Map(); // id -> top in the pane's content
  let bounds = { low: 0, high: 0 };

  const placeAt = (cell, top) => {
    const value = `${top}px`;
    if (cell.style.getPropertyValue("--xm-top") !== value) cell.style.setProperty("--xm-top", value);
  };

  function placeLeft() {
    if (marked[0]) placeAt(marked[0], tops.get(focalId) - postOffset);
    for (const [id, cell] of chainCells) if (tops.has(id)) placeAt(cell, tops.get(id) - postOffset);
  }

  // Stacks the pane, then decides where it stands: from the top of the conversation, moved
  // up only as far as it takes to see the whole clicked post, or its start if it's taller
  // than the pane. Once the wheel has moved it, whatever loads above leaves what's in view
  // where it is.
  function layoutLeft() {
    const [focal, actions, box] = marked;
    if (!focal || !actions) return;
    const pane = innerHeight - actions.offsetHeight - (box ? box.offsetHeight : 0);
    const hasChain = chainCells.size > 0;
    const nextTops = new Map();
    let y = hasChain ? CHAIN_TOP : 0;
    for (const id of chainIds) {
      const cell = chainCells.get(id);
      if (!cell) continue;
      nextTops.set(id, y);
      y += cell.offsetHeight;
    }
    nextTops.set(focalId, y);
    tops = nextTops;

    const height = focal.offsetHeight;
    const end = Math.max(0, y + height - pane);
    bounds = { low: 0, high: end };
    const wantedAt = hold && tops.has(hold.id) ? tops.get(hold.id) - hold.at : Math.min(y, end);
    postOffset = Math.min(bounds.high, Math.max(bounds.low, wantedAt));
    placeLeft();
  }

  // False if the pane is already as far as it goes that way.
  function movePost(to) {
    // Not rounded: a slow trackpad sends fractions of a pixel, and they have to add up.
    const next = Math.min(bounds.high, Math.max(bounds.low, to));
    if (next === postOffset) return false;
    postOffset = next;
    hold = { id: focalId, at: tops.get(focalId) - next };
    placeLeft();
    return true;
  }

  // As with a scrolling pane, a post with nowhere left to go leaves the wheel to the replies,
  // and so do the bars.
  addEventListener(
    "wheel",
    (e) => {
      const focal = marked[0];
      if (!focal || mediaOpen || e.ctrlKey || !e.deltaY || !e.cancelable || !e.target.closest) return;
      if (e.clientX >= focal.offsetWidth) return;
      if (e.target.closest('[data-xm-actions], [data-xm-composer], [data-xm-sort], [role="dialog"], [role="menu"]')) return;
      if (movePost(postOffset + e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1))) e.preventDefault();
    },
    { passive: false },
  );

  function letGoOf(cell) {
    cell.removeAttribute("data-xm-chain");
    cell.style.removeProperty("--xm-top");
    heights.unobserve(cell);
  }

  function markChain(next) {
    for (const [id, cell] of chainCells) if (next.get(id) !== cell) letGoOf(cell);
    for (const cell of next.values()) {
      if (cell.hasAttribute("data-xm-chain")) continue;
      cell.setAttribute("data-xm-chain", "");
      heights.observe(cell);
    }
    chainCells = next;
    root.toggleAttribute("data-xm-has-chain", chainIds.length > 0);
  }

  const MAX_SORT_ROW = 80;
  const MARKS = ["data-xm-focal", "data-xm-actions", "data-xm-composer", "data-xm-sort"];
  let marked = [null, null, null, null];
  let spareBars = [];

  // Keeps the pane's parts together as they change, like the reply box growing as you type,
  // without waiting for the next tick.
  const heights = new ResizeObserver(() => {
    if (mediaOpen) return;
    updateHeights();
    layoutLeft();
  });

  function updateHeights() {
    const [, actions, box, sort] = marked;
    if (!actions) return;
    const boxHeight = box ? box.offsetHeight : 0;
    setVar("--xm-actions-height", `${actions.offsetHeight}px`);
    setVar("--xm-composer-height", `${boxHeight}px`);
    setVar("--xm-left-bottom", `${actions.offsetHeight + boxHeight}px`);
    setVar("--xm-right-top", `${sort ? sort.offsetHeight : 0}px`);
  }

  function setMarks(next) {
    next.forEach((el, i) => {
      if (marked[i] === el) return;
      if (marked[i]) {
        marked[i].removeAttribute(MARKS[i]);
        if (MARKS[i] === "data-xm-sort") marked[i].style.translate = "";
        if (MARKS[i] === "data-xm-focal") marked[i].style.removeProperty("--xm-top");
        heights.unobserve(marked[i]);
      }
      if (el) {
        el.setAttribute(MARKS[i], "");
        heights.observe(el);
      }
    });
    marked = next;
  }

  // With the post's bar pinned, another one would only say the same thing twice.
  function setSpareBars(next) {
    for (const bar of spareBars) if (!next.includes(bar)) bar.removeAttribute("data-xm-spare-bar");
    for (const bar of next) if (!bar.hasAttribute("data-xm-spare-bar")) bar.setAttribute("data-xm-spare-bar", "");
    spareBars = next;
  }

  function setVar(name, value) {
    if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
  }

  // Between posts, the page in between has nothing to show, and X's plain layout of the
  // new one would only flash by.
  function setPending(on) {
    clearTimeout(pendingTimer);
    root.toggleAttribute("data-xm-post-pending", on);
    if (on) pendingTimer = setTimeout(() => root.removeAttribute("data-xm-post-pending"), PENDING_MS);
  }

  // Back to X's plain page: its route has no post, or the post isn't laid out as expected.
  function standDown() {
    if (!pinned && !focalId) return;
    setMarks([null, null, null, null]);
    setSpareBars([]);
    root.removeAttribute("data-xm-post");
    postOffset = 0;
    hold = null;
    focalId = null;
    chainIds = [];
    markChain(new Map());
    unpin();
  }

  // The sort menu is between the action bar and the reply form. Other menus
  // in the post, its quoted post and the composer belong with their controls.
  function findSortRow(article, actions) {
    const buttons = article.querySelectorAll('button[aria-haspopup="menu"]');
    for (const button of buttons) {
      if (button.closest('form, [role="group"], [data-href]')) continue;
      if (!(actions.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const row = button.parentElement;
      if (row.offsetHeight <= MAX_SORT_ROW && !row.contains(actions)) return row;
    }
    return null;
  }

  // Fixed, it has to be moved by hand to scroll away with the replies.
  function followScroll() {
    const row = marked[3];
    if (row) row.style.translate = `0 ${-window.scrollY}px`;
  }
  addEventListener("scroll", followScroll, { passive: true });

  function windowClosed() {
    try {
      return !window.top.document.documentElement.hasAttribute("data-xm-post-open");
    } catch {
      return false;
    }
  }

  // Same-origin synchronous toggle keeps #xm-post resizing and iframe CSS in one paint frame.
  function setTopMedia(on) {
    try {
      if (window.frameElement && typeof window.frameElement.__xmSetMedia === "function") {
        window.frameElement.__xmSetMedia(on);
        return;
      }
    } catch {}
    window.top.postMessage({ xm: "post-media", on }, location.origin);
  }

  function detachMediaImg() {
    if (mediaImgCleanup) mediaImgCleanup();
    mediaImg = null;
    mediaImgCleanup = null;
  }

  function cancelMediaWait() {
    if (mediaObserver) {
      mediaObserver.disconnect();
      mediaObserver = null;
    }
    if (mediaTimer) {
      clearTimeout(mediaTimer);
      mediaTimer = 0;
    }
    if (mediaRaf) {
      cancelAnimationFrame(mediaRaf);
      mediaRaf = 0;
    }
    detachMediaImg();
  }

  function revealMedia() {
    cancelMediaWait();
    if (!mediaOpen) return;
    mediaRaf = requestAnimationFrame(() => {
      mediaRaf = 0;
      if (mediaOpen) root.removeAttribute("data-xm-media-pending");
    });
  }

  function watchMediaImg(img) {
    if (img === mediaImg) return;
    detachMediaImg();
    mediaImg = img;
    const onDone = () => {
      if (mediaOpen && root.hasAttribute("data-xm-media-pending")) checkMediaReady();
    };
    img.addEventListener("load", onDone, { once: true });
    img.addEventListener("error", onDone, { once: true });
    mediaImgCleanup = () => {
      img.removeEventListener("load", onDone);
      img.removeEventListener("error", onDone);
    };
  }

  function checkMediaReady() {
    if (!mediaOpen || !root.hasAttribute("data-xm-media-pending")) return;
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return;
    // A gallery gives each slide a list item. A single photo can be directly
    // inside the dialog, whose reply column may already have avatars and video.
    const scope = dialog.querySelector('[role="listitem"]') || dialog;
    const inStage = (node) => !node.closest("article, .x-avatar");
    const video = [...scope.querySelectorAll("video")].find(inStage);
    if (video) {
      if (video.offsetWidth > 0 && video.offsetHeight > 0) revealMedia();
      return;
    }
    const img = [...scope.querySelectorAll("img")].find(inStage);
    if (img) {
      // X's ImageModal mounts the image wrapper at 0x0 and sizes it on a later layout pass.
      if (img.complete && img.naturalWidth > 0 && img.offsetWidth > 0 && img.offsetHeight > 0) {
        revealMedia();
      } else if (!img.complete) {
        watchMediaImg(img);
      } else if (img.naturalWidth === 0) {
        revealMedia();
      }
      return;
    }
  }

  function waitForMediaReady() {
    cancelMediaWait();
    const target = document.body || root;
    mediaObserver = new MutationObserver(checkMediaReady);
    mediaObserver.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
    mediaTimer = setTimeout(revealMedia, MEDIA_READY_TIMEOUT);
    checkMediaReady();
  }

  function syncMedia() {
    const on = MEDIA_ROUTE.test(location.pathname);
    if (!on) {
      cancelMediaWait();
      root.removeAttribute("data-xm-media-pending");
      root.removeAttribute("data-xm-media");
      if (mediaOpen !== false) {
        mediaOpen = false;
        setTopMedia(false);
      }
      return;
    }
    if (mediaOpen === true) return;
    mediaOpen = true;
    root.setAttribute("data-xm-media", "");
    root.setAttribute("data-xm-media-pending", "");
    setTopMedia(true);
    waitForMediaReady();
  }

  function tick() {
    if (windowClosed()) {
      cancelMediaWait();
      return;
    }
    syncMedia();
    if (mediaOpen) return;
    const match = STATUS.exec(location.pathname);
    if (!match) {
      setPending(false);
      wanted = null;
      return standDown();
    }

    const id = `tweet-${match[1]}`;
    if (id !== wanted) {
      wanted = id;
      readyFor = null;
      standDown();
      setPending(true);
    }
    const list = window.__xmCommon.timeline(pinned?.el);
    if (!list) return;
    const at = list.items.findIndex((item) => item.entry_id === id);
    if (at < 0) return;
    const cell = list.el.querySelector(`li[data-index="${at}"]`);
    if (!cell) return pin(list, at);
    const article = cell.querySelector("article");
    if (!article) return standDown();
    const bars = [...article.querySelectorAll('[role="group"]')].filter((g) => g.querySelector("button") && !g.closest('[data-slot="embedded-tweet-frame"]'));
    const actions = bars.pop();
    if (!actions) return standDown();
    pin(list, at);

    let box = article.querySelector("form");
    while (box && box.parentElement !== article && !box.parentElement.contains(actions)) box = box.parentElement;
    const sort = findSortRow(article, actions);
    focalId = id;
    chainIds = list.items.slice(0, at).map((item) => item.entry_id);
    const chain = new Map();
    for (const row of list.el.children) {
      const key = chainIds[row.dataset.index];
      if (key) chain.set(key, row);
    }
    markChain(chain);
    setMarks([cell, actions, box, sort]);
    setSpareBars(bars);
    if (!root.hasAttribute("data-xm-post")) root.setAttribute("data-xm-post", "");
    followScroll();
    updateHeights();
    layoutLeft();
    setVar("--xm-canvas", getComputedStyle(document.body).backgroundColor);
    if (root.hasAttribute("data-xm-post-pending")) setPending(false);

    if (readyFor !== id && cell.offsetHeight > 0) {
      readyFor = id;
      window.top.postMessage({ xm: "post-ready", id: match[1] }, location.origin);
    }
  }

  // A click in the window changes the post right away, before X renders the new page.
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function (...args) {
      const out = original.apply(this, args);
      tick();
      return out;
    };
  }
  addEventListener("popstate", tick);

  setInterval(tick, 80);
}
