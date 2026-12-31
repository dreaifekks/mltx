// Shared top-frame overlay host for both x-web and client-web: scroll lock, browser
// Back/Forward history guard, side-panel LRU iframe pool, single warm post-window
// iframe, Escape/click routing, and sideways wheel gesture arbitration.
(() => {
  const common = window.__xmCommon;
  if (!common || common.overlay) return;

  const PANEL_CACHE = 3; // side-panel pages kept alive
  const PANEL_READY_TIMEOUT = 5000; // ms before unveiling a side panel whatever state it's in
  const POST_READY_TIMEOUT = 5000; // ms before showing the post window whatever state it's in
  // No allow-top-navigation, so a stray link can't send the feed away. This isn't an
  // isolation boundary: the frame is x.com's own code, same origin as the page.
  const FRAME_SANDBOX = "allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads";
  const FRAME_ALLOW = "autoplay; fullscreen; clipboard-write; encrypted-media";
  const GESTURE_DEADZONE = 8; // px of movement before an unclear gesture picks a direction
  const SIDEWAYS_BIAS = 2; // vertical must exceed sideways by this much to count as vertical
  const NATIVE_MIN_DX = 3; // px of sideways in a first event to hand the gesture to the browser
  const GESTURE_FORGET = 1000; // ms after which movement too small to decide is dropped
  const GESTURE_GAP = 180; // ms without wheel events before the next one starts a new gesture
  const SCROLL_KEYS = new Set(["PageDown", "PageUp", "Home", "End", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", " "]);
  const INTERACTIVE_SCROLL_KEYS = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", " "]);
  const EDITABLE_SEL = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]';
  const INTERACTIVE_SEL = 'button, a[href], [role="button"], [role="menuitem"], [role="option"], [role="tab"]';

  function stripXmGuard(state) {
    if (!state || typeof state !== "object" || !("xmGuard" in state)) return state;
    const copy = { ...state };
    delete copy.xmGuard;
    return Object.keys(copy).length ? copy : null;
  }

  function navigatePostFrame(win, href) {
    const prev = win.history.state;
    const state = prev && typeof prev === "object" && "__TSR_index" in prev
      ? { __TSR_index: 0, key: prev.key || "xm0", __TSR_key: prev.__TSR_key || prev.key || "xm0" }
      : null;
    win.history.replaceState(state, "", href);
    win.dispatchEvent(new win.PopStateEvent("popstate", { state }));
  }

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

  // Nearest scrollable floating container between `target` and document.body that
  // still has scroll room along the wheel vector.
  function floatingScroller(target, dx, dy) {
    for (let el = target; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (dy && (cs.overflowY === "auto" || cs.overflowY === "scroll" || cs.overflowY === "overlay")) {
        const max = el.scrollHeight - el.clientHeight;
        if (max > 1 && (dy > 0 ? el.scrollTop < max - 1 : el.scrollTop > 0)) return el;
      }
      if (dx && (cs.overflowX === "auto" || cs.overflowX === "scroll" || cs.overflowX === "overlay")) {
        const max = el.scrollWidth - el.clientWidth;
        if (max > 1) {
          const room = cs.direction === "rtl"
            ? (dx < 0 ? Math.abs(el.scrollLeft) < max - 1 : el.scrollLeft < -1)
            : (dx > 0 ? el.scrollLeft < max - 1 : el.scrollLeft > 0);
          if (room) return el;
        }
      }
    }
    return null;
  }

  common.overlay = (opts) => {
    const root = document.documentElement;
    const {
      getCurrent, setTabsOpen, mediaOverlayRe, postScope, wheelIgnore,
      frameEntryUrl = (href) => href, frameIsOurs, onFrameCreated, shouldReloadPanelFrame,
      pointPostFrame,
      skipEarlySamePost = false, onRailClick, onInteraction,
    } = opts;

    let panelEl = null, panelScrim = null, panelHref = null, panelLink = null, panelReadyTimer = 0;
    const panelFrames = new Map(); // href -> iframe, least recently used first
    let postEl = null, postScrim = null, postFrame = null, postHref = null, postReadyTimer = 0, postHiddenAt = 0;
    let postOpenMode = null, postMediaOpen = false;
    let backGuardOn = false, backGuardMoves = 0, backGuardUrl = "", backGuardTsr = null, backGuardInterrupted = false;
    let overlayScroll = null; // { y, sx, x } held while an overlay or its closing guard is active
    let savedScrollRestoration = null;
    let overlayUnlockRaf = 0;
    let gesture = { at: 0, kind: null, dx: 0, dy: 0, cell: null, scroller: null };

    const syncOverlayAttrs = () => {
      if (panelHref && root.getAttribute("data-xm-panel-open") !== "") root.setAttribute("data-xm-panel-open", "");
      if (panelHref && panelReadyTimer && root.getAttribute("data-xm-panel-loading") !== "") root.setAttribute("data-xm-panel-loading", "");
      if (postOpenMode !== null && root.getAttribute("data-xm-post-open") !== postOpenMode) root.setAttribute("data-xm-post-open", postOpenMode);
      if (postOpenMode !== null && postReadyTimer && root.getAttribute("data-xm-post-loading") !== "") root.setAttribute("data-xm-post-loading", "");
      if (postOpenMode !== null && postMediaOpen && root.getAttribute("data-xm-post-media") !== "") root.setAttribute("data-xm-post-media", "");
    };

    new MutationObserver(syncOverlayAttrs).observe(root, {
      attributes: true,
      attributeFilter: [
        "data-xm-panel-open",
        "data-xm-panel-loading",
        "data-xm-post-open",
        "data-xm-post-loading",
        "data-xm-post-media",
      ],
    });

    const resetGesture = () => {
      gesture = { at: 0, kind: null, dx: 0, dy: 0, cell: null, scroller: null };
    };

    const toggleAttr = (name, on) => {
      if (on && !root.hasAttribute(name)) root.setAttribute(name, "");
      else if (!on && root.hasAttribute(name)) root.removeAttribute(name);
    };

    const setPostMedia = (on) => {
      postMediaOpen = Boolean(on && postOpenMode !== null);
      toggleAttr("data-xm-post-media", postMediaOpen);
    };

    const overlayShowing = () => !!panelHref || postOpenMode !== null;

    const cancelOverlayUnlock = () => { if (overlayUnlockRaf) { cancelAnimationFrame(overlayUnlockRaf); overlayUnlockRaf = 0; } };

    function restoreScrollRestoration() {
      if (savedScrollRestoration === null) return;
      const prev = savedScrollRestoration;
      savedScrollRestoration = null;
      try {
        if ("scrollRestoration" in history) history.scrollRestoration = prev;
      } catch {}
    }

    const clearOverlayScroll = () => {
      cancelOverlayUnlock();
      overlayScroll = null;
      if (!backGuardOn && !backGuardMoves) restoreScrollRestoration();
    };

    function lockFeedScroll() {
      cancelOverlayUnlock();
      if (savedScrollRestoration === null) {
        try {
          if ("scrollRestoration" in history) {
            savedScrollRestoration = history.scrollRestoration;
            history.scrollRestoration = "manual";
          }
        } catch {}
      }
      const cur = getCurrent();
      if (!overlayScroll) overlayScroll = { y: scrollY, sx: scrollX, x: cur ? cur.el.scrollLeft : 0 };
    }

    function scrollFeedTo(x, y) {
      if (overlayScroll) { overlayScroll.sx = x; overlayScroll.y = y; }
      scrollTo(x, y);
      if (overlayScroll) { overlayScroll.sx = scrollX; overlayScroll.y = scrollY; }
    }

    function scrollBoardTo(el, left) {
      if (overlayScroll) overlayScroll.x = left;
      el.scrollLeft = left;
      if (overlayScroll) overlayScroll.x = el.scrollLeft;
    }

    function restoreOverlayScroll() {
      if (!overlayScroll || !root.hasAttribute("data-xm-on")) return;
      if (scrollY !== overlayScroll.y || scrollX !== overlayScroll.sx) scrollTo(overlayScroll.sx, overlayScroll.y);
      const cur = getCurrent();
      if (cur && cur.board.flow === "h" && cur.el.scrollLeft !== overlayScroll.x) {
        cur.el.scrollLeft = overlayScroll.x;
      }
    }

    addEventListener("scroll", () => { if (overlayScroll) restoreOverlayScroll(); }, { capture: true, passive: true });

    const nativePushState = History.prototype.pushState;
    History.prototype.pushState = function (...args) {
      const out = Reflect.apply(nativePushState, this, args);
      if (backGuardMoves) backGuardInterrupted = true;
      return out;
    };

    const moveInHistory = (delta) => { backGuardMoves++; history.go(delta); };

    // While a panel or the post window shows, the buttons work on it. A page can't cancel them,
    // so the tab's history gets an entry either side of the one in use, and arriving on one of
    // those means the button was pressed.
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
      if (!showing && !backGuardOn && !backGuardMoves) {
        if (overlayScroll) restoreOverlayScroll();
        if (fromPopstate && (overlayScroll || savedScrollRestoration !== null)) {
          // Blink restores the entry's saved scroll after popstate, right before the next frame.
          cancelOverlayUnlock();
          overlayUnlockRaf = requestAnimationFrame(() => {
            overlayUnlockRaf = 0;
            if (!overlayShowing() && !backGuardOn && !backGuardMoves) {
              restoreOverlayScroll();
              overlayScroll = null;
              restoreScrollRestoration();
            }
          });
        } else if (overlayScroll || savedScrollRestoration !== null) {
          clearOverlayScroll();
        }
      } else if (overlayScroll) {
        restoreOverlayScroll();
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
      const frame = postOpenMode !== null ? postFrame : panelFrames.get(panelHref);
      let pages = null;
      try {
        pages = frame.contentWindow.__xmFrameHistory;
      } catch {}
      if (pages && pages.canGo(delta)) pages.go(delta);
      else if (delta < 0) closeTopmost();
    }

    // Whether a page hidden since then should start over rather than come back as it was.
    function expired(hiddenAt) {
      const minutes = common.settings().panelKeep;
      return !!minutes && !!hiddenAt && Date.now() - hiddenAt >= minutes * 60000;
    }

    // ---- side panel ----------------------------------------------------------

    function buildPanel() {
      if (panelEl && panelEl.isConnected) return;
      panelEl = document.createElement("div");
      panelEl.id = "xm-panel";
      panelScrim = document.createElement("div");
      panelScrim.id = "xm-panel-scrim";
      panelScrim.addEventListener("click", closePanel);
      document.body.append(panelScrim, panelEl);
    }

    function panelLoaded(forFrame) {
      if (forFrame) forFrame.__xmPanelReady = true;
      if (!forFrame || (panelHref && panelFrames.get(panelHref) === forFrame)) {
        clearTimeout(panelReadyTimer);
        panelReadyTimer = 0;
        root.removeAttribute("data-xm-panel-loading");
      }
    }

    function armPanelLoading(frame) {
      if (!frame || !panelHref || panelFrames.get(panelHref) !== frame) return;
      frame.__xmPanelReady = false;
      clearTimeout(panelReadyTimer);
      panelReadyTimer = setTimeout(() => panelLoaded(frame), PANEL_READY_TIMEOUT);
      root.setAttribute("data-xm-panel-loading", "");
    }

    function pauseMediaIn(scope, selector = "video, audio") {
      if (!scope) return;
      try {
        for (const m of scope.querySelectorAll(selector)) {
          try { if (!m.paused) m.pause(); } catch {}
        }
      } catch {}
    }

    function pauseMedia(frame) {
      try {
        pauseMediaIn(frame?.contentDocument);
      } catch {}
    }

    function releaseFocus(frame) {
      if (!frame || document.activeElement !== frame) return;
      try {
        frame.contentDocument.activeElement?.blur();
      } catch {}
      frame.blur();
      window.focus();
    }

    function markLink(link) {
      if (panelLink) panelLink.removeAttribute("data-xm-active");
      panelLink = link;
      if (link) link.setAttribute("data-xm-active", "");
    }

    function syncPanelLink(nav) {
      if (panelHref && !panelLink?.isConnected) markLink(nav.querySelector(`a[href="${CSS.escape(panelHref)}"]`));
    }

    function openPanel(href, link) {
      lockFeedScroll();
      pauseMediaIn(document, "[data-xm-board] :is(video, audio)");
      buildPanel();
      let frame = panelFrames.get(href);
      if (frame) {
        panelFrames.delete(href);
        if (expired(frame.__xmHiddenAt) || shouldReloadPanelFrame?.(frame)) {
          frame.remove();
          frame = null;
        }
      }
      let warmReady = false;
      if (frame) {
        try { warmReady = !!(frame.__xmPanelReady && frameIsOurs(frame)); } catch {}
      }
      if (!frame) {
        frame = document.createElement("iframe");
        frame.setAttribute("sandbox", FRAME_SANDBOX);
        frame.setAttribute("allow", FRAME_ALLOW);
        frame.dataset.xmHref = href;
        frame.src = frameEntryUrl(href);
        onFrameCreated?.(frame);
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
      clearTimeout(panelReadyTimer);
      panelReadyTimer = 0;
      if (warmReady) {
        root.removeAttribute("data-xm-panel-loading");
      } else {
        armPanelLoading(frame);
      }
      root.setAttribute("data-xm-panel-open", "");
      syncBackGuard();
    }

    function closePanel() {
      clearTimeout(panelReadyTimer);
      panelReadyTimer = 0;
      root.removeAttribute("data-xm-panel-loading");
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

    // ---- post view -----------------------------------------------------------

    function ensurePostHost() {
      if (postEl && postEl.isConnected) return;
      postEl = document.createElement("div");
      postEl.id = "xm-post";
      postScrim = document.createElement("div");
      postScrim.id = "xm-post-scrim";
      postScrim.addEventListener("click", closePost);
      document.body.append(postScrim, postEl);
    }

    function createPostFrame(href) {
      ensurePostHost();
      const frame = document.createElement("iframe");
      postFrame = frame;
      frame.name = "xm-post";
      frame.setAttribute("sandbox", FRAME_SANDBOX);
      frame.setAttribute("allow", FRAME_ALLOW);
      frame.dataset.xmHref = href;
      frame.__xmSetMedia = (on) => {
        if (frame === postFrame && postOpenMode !== null) setPostMedia(on);
      };
      frame.addEventListener("load", () => {
        if (frame === postFrame && !frameIsOurs(frame)) setPostMedia(false);
      });
      frame.src = frameEntryUrl(href);
      onFrameCreated?.(frame);
      postEl.append(frame);
      return frame;
    }

    const postLoaded = () => {
      clearTimeout(postReadyTimer);
      postReadyTimer = 0;
      root.removeAttribute("data-xm-post-loading");
    };

    function postShows(href) {
      try {
        return postFrame.contentWindow.location.pathname === href && frameIsOurs(postFrame);
      } catch {
        return false;
      }
    }

    // Over the side panel if it came from there, so closing it goes back to that page.
    function openPost(href, overPanel) {
      lockFeedScroll();
      pauseMediaIn(document, "[data-xm-board] :is(video, audio)");
      if (overPanel && panelHref) pauseMedia(panelFrames.get(panelHref));
      setTabsOpen(false);
      ensurePostHost();
      postOpenMode = mediaOverlayRe.test(location.pathname) ? "media" : "";
      root.setAttribute("data-xm-post-open", postOpenMode);
      if (!overPanel) closePanel();
      syncBackGuard();
      const stale = expired(postHiddenAt);
      if (skipEarlySamePost && postFrame && href === postHref && postShows(href) && !stale) {
        postLoaded();
        try { postFrame.contentWindow.__xmFrameHistory?.forget(); } catch {}
        return;
      }
      setPostMedia(false);
      postHref = href;
      clearTimeout(postReadyTimer);
      postReadyTimer = setTimeout(postLoaded, POST_READY_TIMEOUT);
      root.setAttribute("data-xm-post-loading", "");
      let pointed = false;
      if (!stale && postFrame?.isConnected) {
        postFrame.dataset.xmHref = href;
        try {
          pointed = pointPostFrame(postFrame.contentWindow, postFrame, href, postLoaded, navigatePostFrame);
        } catch {}
      }
      if (!pointed) {
        postFrame?.remove();
        createPostFrame(href);
      }
    }

    function closePost() {
      resetGesture();
      postLoaded();
      if (postFrame) {
        postFrame.contentDocument?.dispatchEvent(new Event("xm-post-close"));
        pauseMedia(postFrame);
        releaseFocus(postFrame);
      }
      if (postOpenMode !== null) postHiddenAt = Date.now();
      postOpenMode = null;
      postMediaOpen = false;
      root.removeAttribute("data-xm-post-open");
      root.removeAttribute("data-xm-post-media");
      syncBackGuard();
    }

    function dismissPostMedia() {
      let pages = null;
      try {
        pages = postFrame && postFrame.contentWindow.__xmFrameHistory;
      } catch {}
      if (pages && pages.canGo(-1)) pages.go(-1);
      else closePost();
    }

    const closeTopmost = () => postOpenMode !== null ? closePost() : closePanel();

    addEventListener("message", (e) => {
      if (e.origin !== location.origin || !e.data) return;
      const fromPost = postFrame && e.source === postFrame.contentWindow;
      if (e.data.xm === "post-ready") {
        // A message about the post before this one mustn't uncover this one.
        if (fromPost && postHref && postHref.endsWith(`/status/${e.data.id}`)) postLoaded();
        return;
      }
      if (e.data.xm === "post-media") {
        if (fromPost && postOpenMode !== null) setPostMedia(e.data.on);
        return;
      }
      const panel = [...panelFrames.values()].find((f) => f.contentWindow === e.source);
      if (e.data.xm === "panel-ready") {
        if (panel) panelLoaded(panel);
        return;
      }
      const fromPanel = !!panel;
      if (e.data.xm === "close") {
        if (fromPost || fromPanel) closeTopmost();
      } else if (e.data.xm === "open-post" && fromPanel) {
        const path = common.postPath(e.data.href);
        if (path) openPost(path, true);
      }
    });

    addEventListener(
      "keydown",
      (e) => {
        if (e.__xmSynthetic || !overlayShowing()) return;
        // Only a post opened from X's media viewer sits above its dialog.
        if (postOpenMode !== "media" && common.hasDialog()) return;
        if (e.key === "Escape") {
          if (postOpenMode !== null) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (postMediaOpen) dismissPostMedia();
            else closePost();
            return;
          }
          if (panelHref) closePanel();
          return;
        }
        if (e.metaKey || e.ctrlKey || e.altKey || !SCROLL_KEYS.has(e.key)) return;
        const t = e.target;
        if (t?.isContentEditable || t?.closest?.(EDITABLE_SEL)) return;
        if (INTERACTIVE_SCROLL_KEYS.has(e.key) && t?.closest?.(INTERACTIVE_SEL)) return;
        if (e.cancelable) e.preventDefault();
      },
      true,
    );

    // A click on a card opens it, the same clicks that would go to the post page.
    addEventListener(
      "click",
      (e) => {
        const t = e.target;
        if (!t.closest || !root.hasAttribute("data-xm-on")) return;
        if (postOpenMode !== null) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const path = common.clickedPost(t, postScope()) || (mediaOverlayRe.test(location.pathname) && common.clickedPost(t, '[role="dialog"]'));
        if (!path) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        openPost(path);
      },
      true,
    );

    addEventListener("click", (e) => {
      if (!e.target.closest || !root.hasAttribute("data-xm-on") || common._internalClick || e.__xmSynthetic) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      onRailClick(e, { panelHref, openPanel, closePanel });
    }, true);

    // Sideways wheel arbitration (also locks wheel while an overlay is open).
    addEventListener(
      "wheel",
      (e) => {
        if (e.ctrlKey || !root.hasAttribute("data-xm-on")) return;
        const t = e.target;
        if (!t.closest) return;
        if (common.hasDialog() && postOpenMode !== "media") return;
        if (overlayShowing()) {
          if (e.cancelable) e.preventDefault();
          return;
        }
        if (t.closest(wheelIgnore)) return;
        if (!t.closest("[data-xm-board]") && floatingScroller(t, e.deltaX, e.deltaY)) return;
        const cur = getCurrent();
        if (!cur || cur.board.flow !== "h") return;

        const now = performance.now();
        const gap = now - gesture.at;
        if (gap > GESTURE_GAP && (gesture.kind || gap > GESTURE_FORGET)) resetGesture();
        gesture.at = now;
        if (!e.cancelable) {
          gesture.kind = "native";
          return;
        }
        const list = cur.el;
        const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? list.clientWidth : 1;
        const dx = e.deltaX * unit;
        const dy = e.deltaY * unit;

        if (!gesture.kind) {
          const first = !gesture.dx && !gesture.dy;
          if (first && Math.abs(dx) >= NATIVE_MIN_DX && Math.abs(dx) * SIDEWAYS_BIAS >= Math.abs(dy) && t.closest("[data-xm-board]")) {
            gesture.kind = "native";
            return;
          }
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
          onInteraction?.();
        },
        { capture: true, passive: true },
      );
    }

    return {
      overlayShowing, toggleAttr, resetGesture, lockFeedScroll, clearOverlayScroll,
      restoreOverlayScroll, scrollFeedTo, scrollBoardTo, syncPanelLink,
      armPanelLoading, closePanel, closePost, createPostFrame,
      getPostFrame: () => postFrame, hasPanel: () => !!panelHref, getOverlayScroll: () => overlayScroll,
    };
  };
})();
