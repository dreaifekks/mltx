// A panel is an ordinary same-origin x-web page with its own history. Only
// frames created by the extension get the trimmed layout and navigation hooks.
// frameElement is null for a top-level page or a cross-origin parent.
(() => {
  if (document.documentElement.dataset.xmUi !== "x-web" || window.parent !== window.top || !window.frameElement?.dataset.xmHref) return;

  const replace = History.prototype.replaceState;
  const common = window.__xmCommon;
  const panelRoot = document.documentElement;
  panelRoot.setAttribute("data-xm-panel", "");
  new MutationObserver(() => {
    if (panelRoot.hasAttribute("data-xm-panel")) return;
    let keep = window.name !== "xm-post";
    if (!keep) {
      try { keep = window.top.document.documentElement.hasAttribute("data-xm-post-open"); } catch {}
    }
    if (keep) panelRoot.setAttribute("data-xm-panel", "");
  }).observe(panelRoot, { attributes: true, attributeFilter: ["data-xm-panel"] });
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
    // A quote opened from activity goes back to the original conversation.
    if (!document.documentElement.hasAttribute("data-xm-activity") || !common.postPath(location.href)) behind.push(entry);
    ahead.length = 0;
  };

  // Asynchronous as a whole, like a real traversal, so several in a row stay in order
  // and the event always matches the current location.
  const go = (delta = 0) => {
    const n = Math.trunc(Number(delta)) || 0;
    if (n === 0) return location.reload();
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

  addEventListener("keydown", common.frameEscape);

  if (window.name === "xm-post") {
    startPostView();
  } else {
    let panelReadySent = false;
    let panelReadyObs = null;
    const stopPanelWatch = () => {
      panelReadyObs?.disconnect();
      panelReadyObs = null;
      removeEventListener("DOMContentLoaded", checkPanelReady);
      removeEventListener("load", checkPanelReady);
    };
    function checkPanelReady() {
      if (panelReadySent) return;
      if (!(document.querySelector('main, [role="dialog"]')?.offsetWidth > 0) && document.readyState !== "complete") return;
      panelReadySent = true;
      stopPanelWatch();
      requestAnimationFrame(() => {
        window.top.postMessage({ xm: "panel-ready" }, location.origin);
      });
    }
    panelReadyObs = new MutationObserver(checkPanelReady);
    panelReadyObs.observe(panelRoot, { childList: true, subtree: true });
    addEventListener("DOMContentLoaded", checkPanelReady, { once: true });
    addEventListener("load", checkPanelReady, { once: true });
    checkPanelReady();

    // A post clicked in the side panel opens in the post window, over this page.
    addEventListener(
      "click",
      (e) => {
        if (!e.target.closest || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const href = common.clickedPost(e.target, "main, [role=dialog]");
        if (!href) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        window.top.postMessage({ xm: "open-post", href }, location.origin);
      },
      true,
    );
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
    // Masked dialogs keep the thread mounted. Only activity pages replace main.
    const STATUS = /^\/[^/]+\/status\/(\d+)(?:\/(?:analytics|media_tags|people|quick_promote(?:_web)?\/[^/]+))?\/?$/;
    const ACTIVITY = /^\/[^/]+\/status\/(\d+)\/(?:quotes|retweets(?:\/with_comments)?|likes|hidden|history)\/?$/;
    const MEDIA_ROUTE = /^\/(?:[^/]+\/status\/\d+\/(?:photo|video)\/\d+|[^/]+\/(?:photo|header_photo))(?=\/|$)/;
    const CHAIN_TOP = 12; // px above the first post of a conversation
    const PENDING_MS = 3000; // release the held pane if the destination never arrives
    const MEDIA_READY_TIMEOUT = 250; // ms cap so a slow image never stalls the viewer
    const root = document.documentElement;
    let focalId = null;
    let chainIds = [];
    let chainCells = new Map(); // id -> mounted cell
    let wanted = null; // the post the address asks for
    let readyFor = null;
    let pendingTimer = 0;
    let snapshot = null;
    let previousTops = null;
    const motion = new Set();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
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
    const slots = new MutationObserver(tick);
    // When ancestors arrive late, TanStack commits their old estimated space
    // before applying resizeItem(0). Cancel just that residual offset until
    // its next commit. Never pull a distant reply up to the top of the list.
    const settling = new MutationObserver(alignFirstReply);
    function alignFirstReply() {
      settling.disconnect();
      const { el, through } = pinned;
      el.removeAttribute("data-xm-aligning");
      const reply = el.querySelector(`:scope > li[data-index="${through + 1}"]`);
      const gap = reply && reply.getBoundingClientRect().top - el.getBoundingClientRect().top;
      if (gap > 0) {
        setVar("--xm-reply-shift", -gap + "px", el);
        el.setAttribute("data-xm-aligning", "");
        settling.observe(el, { subtree: true, childList: true, attributeFilter: ["style"] });
      } else el.style.removeProperty("--xm-reply-shift");
    }

    function unpin() {
      if (!pinned) return;
      const { el, v, original } = pinned;
      pinned = null;
      slots.disconnect();
      settling.disconnect();
      Object.assign(v, original);
      el.removeAttribute("data-xm-thread");
      el.removeAttribute("data-xm-aligning");
      el.style.removeProperty("--xm-reply-shift");
      if (el.isConnected || v.syncPrefix) v.measure();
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
        // Catch delayed ancestors and recycled slots at commit time, before
        // the next paint, even if the periodic tick has already run.
        slots.observe(el, { subtree: true, attributeFilter: ["data-key", "data-index"], childList: true });
      }
      if (pinned.through === through) return v.syncPrefix?.();
      pinned.through = through;
      pinned.native = null;
      for (let i = 0; i <= through; i++) v.resizeItem(i, 0);
      v.notify(false);
      if (!v.syncPrefix) alignFirstReply();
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

    function hasHorizontalScroller(target, dx) {
      const cell = target.closest("[data-xm-focal], [data-xm-chain]");
      if (!cell) return false;
      for (let el = target; el && el !== cell; el = el.parentElement) {
        const max = el.scrollWidth - el.clientWidth;
        if (max <= 1) continue;
        const cs = getComputedStyle(el);
        if (cs.overflowX !== "auto" && cs.overflowX !== "scroll" && cs.overflowX !== "overlay") continue;
        const room = cs.direction === "rtl"
          ? (dx < 0 ? Math.abs(el.scrollLeft) < max - 1 : el.scrollLeft < -1)
          : (dx > 0 ? el.scrollLeft < max - 1 : el.scrollLeft > 0);
        if (room) return true;
      }
      return false;
    }

    // As with a scrolling pane, a post with nowhere left to go leaves the wheel to the replies,
    // and so do the bars and horizontal carousels.
    addEventListener(
      "wheel",
      (e) => {
        cancelMotion();
        const focal = marked[0];
        if (!focal || mediaOpen || common.hasDialog() || e.ctrlKey || !e.deltaY || !e.cancelable || !e.target.closest) return;
        if (e.clientX >= focal.offsetWidth) return;
        if (e.target.closest(`[data-xm-actions], [data-xm-composer], [data-xm-sort], ${common.DIALOG}, [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [data-floating-ui-portal]`)) return;
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        if (e.deltaX && Math.abs(e.deltaX) * 2 >= Math.abs(e.deltaY) && hasHorizontalScroller(e.target, e.deltaX)) return;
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
      for (const [id, cell] of next) {
        if (chainCells.get(id) === cell && cell.hasAttribute("data-xm-chain")) continue;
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
        if (marked[i] === el && (!el || el.hasAttribute(MARKS[i]))) return;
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

    function setVar(name, value, el = root) {
      if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
    }

    // Copy only inline inputs, never measured sizes. CSS follows the pane and
    // composer, and keepLeft() clones the same inputs along with the photos.
    function markPhotos(article) {
      const skip = '[data-slot="embedded-tweet-frame"], [role="link"][data-href], .x-avatar, [data-xm-composer]';
      for (const box of article.querySelectorAll('div[style*="aspect-ratio"][style*="max-width"], [data-xm-photo-box]')) {
        const [w, h = 1] = box.style.aspectRatio.split("/").map(Number);
        const ratio = w / h;
        const photo = box.querySelector('a[href*="/status/"][href*="/photo/"] img');
        const fit = ratio > 0 && ratio < 1 && box.style.maxWidth.endsWith("px") && photo &&
          !photo.closest(skip + ", .overflow-x-auto") && !box.querySelector("video");
        box.toggleAttribute("data-xm-photo-box", !!fit);
        setVar("--xm-aspect", fit ? String(ratio) : "", box);
      }
      for (const box of article.querySelectorAll('div.h-0[style*="padding-bottom"], [data-xm-carousel]')) {
        const padding = box.style.paddingBottom;
        const photo = box.querySelector('.overflow-x-auto a[href*="/status/"][href*="/photo/"] img');
        const fit = padding.includes("%") && photo && !photo.closest(skip) && !box.querySelector("video");
        box.toggleAttribute("data-xm-carousel", !!fit);
        setVar("--xm-carousel-padding", fit ? padding : "", box);
      }
    }

    // ---- navigation inside the post window ------------------------------------

    // X unmounts the thread on activity pages and while fetching a different
    // thread. Give the same layout and wheel code inert copies outside main.
    function keepLeft() {
      if (snapshot || !marked[0]) return;
      snapshot = document.createElement("ul");
      snapshot.setAttribute("data-xm-snapshot", "");
      const copy = (cell) => {
        const row = cell.cloneNode(true);
        row.inert = true;
        row.removeAttribute("data-index");
        row.removeAttribute("id");
        row.querySelector("[data-xm-sort]")?.remove();
        for (const el of row.querySelectorAll("[id]")) el.removeAttribute("id");
        for (const media of row.querySelectorAll("video, audio")) {
          media.autoplay = false;
          media.removeAttribute("src");
          for (const source of media.querySelectorAll("source")) source.remove();
          media.pause();
        }
        snapshot.append(row);
        return row;
      };
      const chain = new Map();
      for (const [id, cell] of chainCells) chain.set(id, copy(cell));
      const focal = copy(marked[0]);
      snapshot.onclick = () => history.back();
      document.body.append(snapshot);
      markChain(chain);
      setMarks([focal, focal.querySelector("[data-xm-actions]"), focal.querySelector("[data-xm-composer]"), null]);
      setSpareBars([]);
      unpin();
      updateHeights();
      layoutLeft();
    }

    function cancelMotion() {
      previousTops = null;
      for (const animation of motion) animation.cancel();
      motion.clear();
    }

    function animate(el, frames) {
      const animation = el.animate(frames, { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      motion.add(animation);
      animation.onfinish = animation.oncancel = () => motion.delete(animation);
    }

    // A transform on the focal cell itself would move the fixed controls with
    // it. Animate only the branches outside the path to those controls.
    function slide(el, frames) {
      if (marked.includes(el)) return;
      if (el.querySelector("[data-xm-actions], [data-xm-composer], [data-xm-sort]") || getComputedStyle(el).display === "contents") {
        for (const child of el.children) slide(child, frames);
      } else {
        animate(el, frames);
      }
    }

    function leftPositions() {
      const positions = new Map();
      const bottom = marked[1].getBoundingClientRect().top;
      for (const [id, cell] of [...chainCells, [focalId, marked[0]]]) {
        const rect = cell.getBoundingClientRect();
        positions.set(id, { top: rect.top, visible: rect.bottom > 0 && rect.top < bottom });
      }
      return positions;
    }

    function settle() {
      const from = previousTops;
      previousTops = null;
      if (!from || reduced.matches) return;
      for (const [id, { top, visible }] of leftPositions()) {
        const shared = from.get(id);
        if (!visible && !shared?.visible) continue;
        const dy = shared ? shared.top - top : 12;
        if (!dy) continue;
        const frames = [{ translate: `0 ${dy}px`, opacity: shared ? 1 : 0.65 }, { translate: "0 0", opacity: 1 }];
        if (id === focalId) {
          for (const child of marked[0].children) slide(child, frames);
        } else {
          animate(chainCells.get(id), frames);
        }
      }
      for (const row of pinned.el.children) {
        if (+row.dataset.index > pinned.through) animate(row, [{ opacity: 0.4 }, { opacity: 1 }]);
      }
    }

    reduced.addEventListener("change", cancelMotion);

    // Swap on the commit that mounts the new post. The periodic layout pass
    // can be throttled for seconds in a background window.
    const mounting = new MutationObserver(tick);
    function setPending(on) {
      clearTimeout(pendingTimer);
      if (on) mounting.observe(root, { childList: true, subtree: true });
      else mounting.disconnect();
      root.toggleAttribute("data-xm-post-pending", on);
      pendingTimer = on ? setTimeout(standDown, PENDING_MS) : 0;
    }

    // Back to X's plain page: its route has no post, or the post isn't laid out as expected.
    function standDown() {
      cancelMotion();
      setPending(false);
      root.removeAttribute("data-xm-activity");
      snapshot?.remove();
      snapshot = null;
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

    // With no replies X can leave just View quotes in the row between the
    // action bar and the composer. Prefer the sort menu when present.
    function findSortRow(article, actions, box) {
      let activityRow = null;
      for (const control of article.querySelectorAll('button[aria-haspopup="menu"], a[href]')) {
        if (!(actions.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (box && !(control.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (control.closest('form, [role="group"], [data-href]')) continue;
        const link = control.localName === "a";
        if (link && (control.origin !== location.origin || !ACTIVITY.test(control.pathname))) continue;
        const row = control.parentElement;
        if (row.contains(actions) || (box && row.contains(box)) || row.offsetHeight > MAX_SORT_ROW) continue;
        if (!link) return row;
        activityRow = row;
      }
      return activityRow;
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
      endTransition();
      mediaOpen = true;
      root.setAttribute("data-xm-media", "");
      root.setAttribute("data-xm-media-pending", "");
      setTopMedia(true);
      waitForMediaReady();
    }

    function endTransition() {
      cancelMotion();
      if (snapshot || pendingTimer) {
        wanted = null;
        standDown();
      }
    }
    document.addEventListener("xm-post-close", () => {
      readyFor = null;
      endTransition();
    });

    function tick() {
      if (windowClosed()) {
        cancelMediaWait();
        return;
      }
      syncMedia();
      if (mediaOpen) return;
      const path = location.pathname;
      const activity = ACTIVITY.exec(path);
      const postId = STATUS.exec(path)?.[1] || (!activity && common.dialogPostId(pinned?.el, focalId));
      if (!postId) {
        wanted = null;
        if (activity && focalId === `tweet-${activity[1]}`) {
          if (root.hasAttribute("data-xm-activity")) return;
          cancelMotion();
          keepLeft();
          setPending(false);
          root.setAttribute("data-xm-activity", "");
          return;
        }
        return standDown();
      }

      const id = `tweet-${postId}`;
      if (id !== wanted) {
        wanted = id;
        readyFor = null;
        cancelMotion();
        root.removeAttribute("data-xm-activity");
        if (window.top.document.documentElement.hasAttribute("data-xm-post-loading")) standDown();
        else if (marked[0]) {
          previousTops = leftPositions();
          keepLeft();
        }
        setPending(true);
      }
      const list = common.timeline(pinned?.el, id);
      if (!list) return;
      const { at } = list;
      const cell = list.el.querySelector(`li[data-index="${at}"]`);
      if (!cell) return pin(list, at);
      const article = cell.querySelector("article");
      // Video controls are groups too. Only the focal post's engagement bars move.
      const bars = [...(article?.querySelectorAll('[role="group"]') || [])].filter(
        (g) => g.querySelector("[data-engagement-action], .x-engagement-button") && !g.closest('[data-slot="embedded-tweet-frame"], [data-href]'),
      );
      const actions = bars.pop();
      if (!actions) {
        if (!pendingTimer) standDown();
        return;
      }
      pin(list, at);

      const prefix = list.items.slice(0, at).map((item) => item?.entry_id);
      const chain = new Map();
      for (const row of list.el.children) {
        const key = prefix[row.dataset.index];
        if (key) chain.set(key, row);
      }
      const realChain = prefix.filter(Boolean);
      if (snapshot && chain.size < realChain.length) return; // pin() requested the remaining ancestors

      // The prompt becomes a form on click. Pin their shared row, including its divider.
      let box = article.querySelector("form, .cursor-text");
      while (box && box.parentElement !== article && !box.parentElement.contains(actions)) box = box.parentElement;
      const sort = findSortRow(article, actions, box);
      if (id !== focalId) {
        postOffset = 0;
        hold = null;
      }
      focalId = id;
      chainIds = realChain;
      markChain(chain);
      setMarks([cell, actions, box, sort]);
      setSpareBars(bars);
      markPhotos(article);
      if (!root.hasAttribute("data-xm-post")) root.setAttribute("data-xm-post", "");
      followScroll();
      updateHeights();
      layoutLeft();
      setVar("--xm-canvas", getComputedStyle(document.body).backgroundColor);
      if (pendingTimer) setPending(false);
      if (snapshot) {
        snapshot.remove();
        snapshot = null;
        settle();
      }

      if (readyFor !== id && cell.offsetHeight > 0) {
        readyFor = id;
        window.top.postMessage({ xm: "post-ready", id: postId }, location.origin);
      }
    }

    // A click in the window changes the post right away, before X renders the new page.
    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      history[method] = function (...args) {
        const out = original.apply(this, args);
        // A push can precede the portal by one React commit. Keep known
        // transitions synchronous, especially fullscreen and activity.
        const path = location.pathname;
        if (method === "pushState" && focalId && !STATUS.test(path) && !ACTIVITY.test(path) && !MEDIA_ROUTE.test(path)) {
          requestAnimationFrame(tick);
        } else tick();
        return out;
      };
    }
    addEventListener("popstate", tick);

    tick();
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tick, { once: true });
    setInterval(tick, 80);
  }
})();
