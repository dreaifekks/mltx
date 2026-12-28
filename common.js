// Runs first in every x.com frame, in the page's own world: the settings, what follows from
// them in this frame (theme, muted words), and what a click on a post means.
//
// Settings live in the extension's storage, which this world can't reach. settings-bridge.js
// copies them into localStorage, so they're there synchronously at document_start, and
// fires an event when they change.
(() => {
  // The manifest lists this file ahead of each script that needs it, because only the order
  // within one entry is promised. So the top frame gets it twice.
  if (window.__xmCommon) return;

  // x-web marks the opening html tag. A frame can still be waiting for its shell.
  const root = document.documentElement;
  let xWeb = root.hasAttribute("data-app-version");
  if (!xWeb && window !== window.top) {
    try {
      xWeb = window.top.document.documentElement.matches('[data-app-version], [data-xm-ui="x-web"]');
    } catch {} // Cross-origin parent.
  }

  const ui = () => xWeb ? "x-web" : "client-web";
  root.dataset.xmUi = ui();
  // React can reconcile the entire document, including the CSS gate on <html>.
  new MutationObserver(() => {
    if (root.dataset.xmUi !== ui()) root.dataset.xmUi = ui();
  }).observe(root, { attributes: true, attributeFilter: ["data-xm-ui"] });

  const KEY = "xm-settings";
  const CHANGED = "xm-settings"; // bridge -> page: read them again
  const WRITTEN = "xm-settings-write"; // page -> bridge: store them
  const MUTE_SCAN_MS = 120;
  const FLOWS = ["v", "h"];
  const THEMES = ["auto", "dark", "light"];
  const PANELS = ["sheet", "same", "tab"];
  const LANGS = ["auto", "zh", "en", "ja"]; // auto follows the browser, see i18n.js
  const PANEL_KEEPS = [0, 1, 5, 15, 30, 60]; // minutes; 0 is for as long as it's kept alive
  const CELL = "li[data-index]";
  const CARD = '[role="article"][data-href]';
  const MUTE_TEXT = '[dir="auto"], a[href], [role="link"][data-href]';

  function normalize(raw) {
    const s = raw && typeof raw === "object" ? raw : {};
    const cols = Number(s.cols);
    const panelKeep = Number(s.panelKeep);
    return {
      flow: FLOWS.includes(s.flow) ? s.flow : "v",
      theme: THEMES.includes(s.theme) ? s.theme : "auto",
      lang: LANGS.includes(s.lang) ? s.lang : "auto",
      panel: PANELS.includes(s.panel) ? s.panel : "sheet",
      panelKeep: PANEL_KEEPS.includes(panelKeep) ? panelKeep : 0,
      cols: Number.isInteger(cols) && cols >= 1 && cols <= 8 ? cols : 0,
      mute: Array.isArray(s.mute) ? s.mute.filter((w) => typeof w === "string" && w.trim()).map((w) => w.trim().toLowerCase()) : [],
    };
  }

  function read() {
    try {
      const stored = localStorage.getItem(KEY);
      if (stored) return normalize(JSON.parse(stored));
      // Before the first settings: what the old flow switch and column keys had stored.
      return normalize({ flow: localStorage.getItem("xm-flow"), cols: localStorage.getItem("xm-cols") });
    } catch {
      return normalize(null);
    }
  }

  let settings = read();
  let muteVersion = 0;
  const listeners = [];

  function settingsChanged() {
    const before = settings;
    settings = read();
    if (JSON.stringify(before.mute) !== JSON.stringify(settings.mute)) {
      muteVersion++;
      if (!settings.mute.length) {
        for (const el of document.querySelectorAll("[data-xm-muted]")) el.removeAttribute("data-xm-muted");
      }
    }
    // Reload back through X's theme bootstrap. Frames go along with the page around them.
    if (before.theme !== settings.theme && window === window.top) return location.reload();
    for (const fn of listeners) fn(settings, before);
  }

  addEventListener(CHANGED, settingsChanged);

  // ---- X's native dialogs --------------------------------------------------------------

  const DIALOG = ':is(dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"])';
  function hasDialog() {
    for (const dialog of document.querySelectorAll(DIALOG)) {
      if (dialog.closest('[hidden], [inert], [aria-hidden="true"]')) continue;
      if (dialog.getClientRects().length && getComputedStyle(dialog).visibility === "visible") return true;
    }
    return false;
  }

  // X may remove a focused dialog before Escape bubbles to the frame. The
  // event path still contains it. Keep letting controls consume Escape first.
  function frameEscape(e) {
    if (e.key !== "Escape" || e.defaultPrevented || hasDialog()) return;
    if (e.composedPath().some(node => node.matches?.(DIALOG))) return;
    window.top.postMessage({ xm: "close" }, location.origin);
  }

  // On x-web, Settings and other masked routes keep the underlying page in
  // history.state even before React mounts the dialog. With no mask, require
  // both a live view and a visible dialog. A direct load owns neither layout.
  function dialogOver(view, matches) {
    if (view && !view.isConnected) return false;
    const base = history.state?.__tempLocation?.pathname;
    return typeof base === "string" ? matches(base) : !!view && hasDialog();
  }

  // Keep driving the same thread while X recycles its rows behind the portal.
  function dialogPostId(view, focalId) {
    if (!view || !focalId) return null;
    const id = focalId.slice("tweet-".length);
    return dialogOver(view, path => POST_PATH.exec(path)?.[1] === id) ? id : null;
  }

  // ---- x-web's list ----------------------------------------------------------------------

  // The DOM pointer can refer to either side of React's double buffer.
  // React 18 can leave the host props untouched when only children change.
  function fiberOf(el) {
    if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    if (!key) return null;
    const fiber = el[key];
    if (!fiber.alternate) return fiber;
    let top = fiber;
    while (top.return) top = top.return;
    if (top.stateNode?.current === top) return fiber;
    if (top.alternate && top.stateNode?.current === top.alternate) return fiber.alternate;
    return fiber.alternate.memoizedProps === el[key.replace("Fiber", "Props")] ? fiber.alternate : fiber;
  }

  function windowHooks(fiber) {
    let view, controller;
    for (let h = fiber.memoizedState; h; h = h.next) {
      const s = h.memoizedState;
      if (typeof s?.isVirtualized === "boolean" && Array.isArray(s.window?.keys) &&
          typeof s.window.startIndex === "number" && typeof s.window.endIndex === "number" && typeof h.queue?.dispatch === "function") view = h;
      if (s?.handle && typeof s.connect === "function" && typeof s.syncAfterCommit === "function" && typeof s.onRowRef === "function") controller = s;
    }
    if (view && controller) return { rows: fiber, view, controller };
  }

  // The row renderer owns either TanStack Virtual or a controller and a React
  // window state. The outer list supplies the timeline id, API and pagination.
  function renderer(el) {
    let list;
    for (let fiber = fiberOf(el); fiber; fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!Array.isArray(p?.items)) continue;
      if (p.virtualizer) list = { rows: fiber };
      if (!list && typeof p.renderItem === "function" && typeof p.getItemKey === "function") list = windowHooks(fiber);
      if (list && p.api) return { ...list, parent: p };
    }
    return null;
  }

  const adapters = new WeakMap();
  function timeline(previous, focalId) {
    // A cached tab or a second section may precede the live list. Probe before
    // bridging any controller. Our own loading mask also hides the feed, so
    // test for a layout box rather than inherited visibility.
    let match;
    for (const el of document.querySelectorAll("main section ul")) {
      if (el !== previous && !el.querySelector(":scope > li[data-index]")) continue;
      if (!el.offsetWidth || el.closest(`aside, ${DIALOG}, [hidden]`)) continue;
      if (el !== previous && el.closest('[inert], [aria-hidden="true"]')) continue;
      const list = renderer(el);
      if (focalId) {
        const at = list?.rows.memoizedProps.items.findIndex((item) => item?.entry_id === focalId);
        if (at == null || at < 0) continue;
        if (match) return null;
        match = { el, list, at };
      } else {
        if (!list && !el.querySelector(':scope > li[data-index] article')) continue;
        if (match) return { native: true };
        match = { el, list };
      }
    }
    if (!match) return null;
    const { el, list, at } = match;
    if (!list) return { native: true };
    const { rows, controller, parent } = list;
    const { items, virtualizer } = rows.memoizedProps;
    let v = virtualizer;
    if (controller) {
      if (!adapters.has(controller)) adapters.set(controller, windowAdapter(el, controller));
      v = adapters.get(controller);
    }
    if (typeof v.getVirtualIndexes !== "function" || typeof v.notify !== "function") return focalId ? null : { native: true };
    if (focalId) {
      if (typeof v.resizeItem !== "function" || typeof v.measure !== "function") return null;
    } else if (parent.id == null || (!controller && typeof v.options?.getItemKey !== "function")) return { native: true };
    if (controller) v.syncApi(parent.api.current);
    return { el, v, items, id: parent.id, onNearEnd: parent.onNearEnd, at };
  }

  function connectEffect(fiber, mounted = false) {
    const last = fiber?.updateQueue?.lastEffect;
    if (!last) return;
    let effect = last;
    do {
      if ((!mounted || typeof (effect.inst ?? effect).destroy === "function") && String(effect.create).includes(".connect(")) return effect;
      effect = effect.next;
    } while (effect && effect !== last);
  }

  // The controller survives renders. Its fiber, props, hooks and layout effects
  // alternate, so only keep the controller and look up the committed side afresh.
  function windowAdapter(el, q) {
    const current = () => renderer(el);
    let restoreBoard, config;
    let through = -1;
    let restoreThread;
    let api, methods;

    function setWindow(view, keys, startIndex, endIndex) {
      const { isVirtualized, window: w } = view.memoizedState;
      if (isVirtualized && w.startIndex === startIndex && w.endIndex === endIndex && w.keys === keys) return;
      const anchorKey = keys[startIndex] ?? null;
      const window = { ...w, startIndex, endIndex, keys, anchorKey, anchorIndex: keys.length ? startIndex : -1 };
      view.queue.dispatch((prev) => ({ ...prev, isVirtualized: true, window }));
    }

    function showBoard(view, keys) {
      if (!keys.length) return setWindow(view, keys, 0, -1);
      const wanted = v.getVirtualIndexes();
      const last = keys.length - 1;
      const start = wanted.length ? Math.max(0, Math.min(last, ...wanted)) : 0;
      const end = wanted.length ? Math.min(last, Math.max(start, ...wanted)) : 0;
      setWindow(view, keys, start, end);
    }

    // The parent can replace its imperative handle on a later commit.
    function bridge(next) {
      if (next === api) return;
      if (api) Object.assign(api, methods);
      api = next;
      if (!api) return;
      methods = {};
      for (const [name, method] of [["scrollTo", "scrollToOffset"], ["scrollToIndex", "scrollToIndex"]]) {
        if (typeof api[name] !== "function") continue;
        const native = methods[name] = api[name];
        api[name] = (n, ...args) => n === 0 ? v[method](0) : native.call(next, n, ...args);
      }
    }

    function pauseController({ rows, parent, view }) {
      q.cancelIdleOverscan?.();
      const effect = connectEffect(rows, true);
      const other = connectEffect(rows.alternate, true);
      // React may share the effect instance between the two queues.
      const active = effect?.inst ?? effect;
      const alternate = other?.inst ?? other;
      const destroy = active?.destroy ?? alternate?.destroy;
      if (typeof destroy === "function") {
        if (active) active.destroy = undefined;
        if (alternate) alternate.destroy = undefined;
        destroy();
      }

      const original = {};
      config = { ...rows.memoizedProps, keys: view.memoizedState.window.keys };
      let refs = { container: el.parentElement, list: el, header: null, headroom: null };
      bridge(parent.api.current);
      for (const name of ["connect", "setPendingConfig", "syncAfterCommit", "promotePostPaint", "scheduleIdleOverscan", "syncSpaceBelow"]) {
        if (typeof q[name] !== "function") continue;
        original[name] = q[name];
        q[name] = () => {};
      }
      q.connect = (next) => { refs = next; };
      if (original.setPendingConfig) q.setPendingConfig = (next) => {
        config = next;
        return original.setPendingConfig.call(q, next);
      };
      q.syncAfterCommit = (next, range, layout) => {
        config = next;
        refs = { ...refs, ...layout };
        // Relay can replace the key array and move the window in the same commit.
        // Use the renderer's exact array or it will reconcile the range again.
        const list = current();
        if (!list) return;
        bridge(list.parent.api.current);
        showBoard(list.view, next.keys);
      };

      return () => {
        bridge(null);
        Object.assign(q, original);
        const list = el.isConnected && current();
        if (list?.controller !== q) return;
        const { window: w, isVirtualized } = list.view.memoizedState;
        const layout = connectEffect(list.rows) ?? connectEffect(list.rows.alternate);
        // Replay the layout effect to get the live container/header refs and
        // return ownership of the new subscription to React on unmount.
        const cleanup = layout?.create() ?? q.connect(refs);
        if (layout) (layout.inst ?? layout).destroy = cleanup;
        q.syncAfterCommit(config, { startIndex: w.startIndex, endIndex: w.endIndex }, refs, isVirtualized);
      };
    }

    // Keep X measuring and positioning replies. Remove the fixed rows from
    // its ResizeObserver and cancel their estimated space above the first reply.
    let prefix = new Set();
    let prefixKeys;
    function setPrefix(keys, count) {
      if (keys === prefixKeys && count === prefix.size) return;
      const next = new Set(keys.slice(0, count));
      for (const key of next) if (!prefix.has(key)) q.onRowRef(key, null);
      const old = prefix;
      prefix = next;
      prefixKeys = keys;
      if (el.isConnected && old.size) {
        for (const row of el.children) {
          const key = row.dataset.key;
          if (old.has(key) && !prefix.has(key)) q.onRowRef(key, row);
        }
      }
    }

    function watchThread() {
      const { onRowRef, syncAfterCommit } = q;
      q.onRowRef = (key, row) => {
        if (!prefix.has(key)) onRowRef.call(q, key, row);
      };
      q.syncAfterCommit = (config, ...args) => {
        syncAfterCommit.call(q, config, ...args);
        syncPrefix(config.keys);
      };
      return () => {
        Object.assign(q, { onRowRef, syncAfterCommit });
        setPrefix([], 0);
        el.style.removeProperty("--xm-prefix");
      };
    }

    function syncPrefix(keys) {
      const list = current();
      if (!list) return;
      const { view } = list;
      const w = view.memoizedState.window;
      keys ??= w.keys;
      const count = Math.min(through + 1, keys.length);
      setPrefix(keys, count);
      if (!count) return;
      const offset = keys.length > count ? q.handle.getItemOffset(keys[count]) :
        (q.handle.getItemOffset(keys[count - 1]) ?? 0) + (q.handle.getItemSize(keys[count - 1]) ?? 0);
      const value = (offset ?? 0) + "px";
      if (el.style.getPropertyValue("--xm-prefix") !== value) el.style.setProperty("--xm-prefix", value);
      if (w.startIndex > 0 || w.endIndex < count - 1) setWindow(view, keys, 0, Math.max(w.endIndex, count - 1));
    }

    const v = {
      get options() {
        // Masonry can scan every key on a reorder. Resolve the committed
        // props once for the scan, including the renderer's two-argument key.
        const p = current()?.rows.memoizedProps;
        return { get count() { return p ? p.items.length : 0; }, getItemKey: (i) => p?.getItemKey(p.items[i], i) };
      },
      getVirtualIndexes() {
        const list = current();
        if (!list) return [];
        const { startIndex, endIndex, keys } = list.view.memoizedState.window;
        const end = Math.min(endIndex, keys.length - 1);
        return Array.from({ length: Math.max(0, end - startIndex + 1) }, (_, i) => startIndex + i);
      },
      shouldAdjustScrollPositionOnItemSizeChange: () => true,
      syncApi(next) { if (restoreBoard) bridge(next); },
      scrollToOffset: (...args) => current()?.parent.api.current?.scrollTo(...args),
      scrollToIndex: (...args) => current()?.parent.api.current?.scrollToIndex(...args),
      notify() {
        if (!v.shouldAdjustScrollPositionOnItemSizeChange()) {
          const list = current();
          if (!list) return;
          restoreBoard ??= pauseController(list);
          showBoard(list.view, config.keys);
        } else if (restoreBoard) {
          restoreBoard();
          restoreBoard = config = null;
        } else if (through >= 0) {
          if (!current()) return;
          restoreThread ??= watchThread();
          syncPrefix();
        }
      },
      resizeItem(i, height) {
        if (height === 0) through = i;
      },
      syncPrefix,
      measure() {
        restoreThread?.();
        restoreThread = null;
        through = -1;
      },
    };
    return v;
  }

  // The in-house list pools LI slots. A slot can go straight to another
  // key or spend a few commits hidden with no index or key at all.
  function recycleRows(changes) {
    for (const { target: row, oldValue } of changes) {
      if (!oldValue || oldValue === row.dataset.key || row.localName !== "li" ||
          !row.parentElement?.matches("ul[data-virtualized], [data-xm-board], [data-xm-thread], main section ul")) continue;
      for (const name of ["placed", "focal", "chain", "muted"]) row.removeAttribute("data-xm-" + name);
      row.style.removeProperty("--xm-at");
      row.style.removeProperty("--xm-top");
      if (row.matches(CELL)) checkCell(row);
    }
  }

  // ---- muted words -----------------------------------------------------------------------

  // A conversation is one row containing several posts. Hide only the matching posts.
  // A single-post row can disappear entirely, including its divider.
  function checkCell(cell) {
    if (!settings.mute.length) return;
    const posts = cell.querySelectorAll(CARD);
    let hidden = 0;
    for (const post of posts) {
      const article = post.querySelector("article");
      if (!article) continue;
      const key = muteVersion + post.dataset.href;
      if (article.__xmChecked !== key) {
        article.__xmChecked = key;
        const text = [...article.querySelectorAll(MUTE_TEXT)].map((e) => e.textContent).join("\n").toLowerCase();
        post.toggleAttribute("data-xm-muted", settings.mute.some((word) => text.includes(word)));
      }
      if (post.hasAttribute("data-xm-muted")) hidden++;
    }
    cell.toggleAttribute("data-xm-muted", hidden > 0 && hidden === posts.length);
  }

  setInterval(() => {
    if (document.hidden || (!settings.mute.length && (xWeb || !muteVersion))) return;
    const selector = xWeb ? "main " + CELL : '[data-testid="cellInnerDiv"]';
    for (const cell of document.querySelectorAll(selector)) common.checkCell(cell);
  }, MUTE_SCAN_MS);

  // ---- clicks on posts -------------------------------------------------------------------

  const CARD_CONTROLS = 'button, input, textarea, video, [role="button"], [role="menuitem"], [role="slider"], [role="radio"], [role="checkbox"], [contenteditable="true"]';
  const POST_PATH = /^\/[^/]+\/status\/(\d+)\/?$/;

  function postPath(href) {
    try {
      const url = new URL(href, location.origin);
      return /^(?:.+\.)?(?:x|twitter)\.com$/.test(url.hostname) && POST_PATH.test(url.pathname) ? url.pathname.replace(/\/$/, "") : null;
    } catch {
      return null;
    }
  }

  // The nearest link wins, including the data-href on a quoted post. A photo,
  // an external link or a profile inside it mustn't fall through to the outer card.
  function clickedPost(target, scope) {
    if (scope && !target.closest(scope)) return null;
    const link = target.closest("a[href], [data-href]");
    if (!link) return null;
    const control = target.closest(CARD_CONTROLS);
    if (control && !control.matches("button[lang].text-brand")) return null;
    if (String(getSelection())) return null;
    return postPath(link.getAttribute("href") || link.dataset.href);
  }

  const sortsAbove = (a, b) => (a.length === b.length ? a > b : a.length > b.length);

  const common = {
    DIALOG, hasDialog, dialogOver, dialogPostId, frameEscape, sortsAbove,
    settings: () => settings,
    get muteVersion() { return muteVersion; },
    onSettings: (fn) => listeners.push(fn),
    update(patch) {
      settings = normalize({ ...settings, ...patch });
      try {
        localStorage.setItem(KEY, JSON.stringify(settings));
        dispatchEvent(new Event(WRITTEN));
      } catch {}
    },
  };
  Object.defineProperty(window, "__xmCommon", { value: common });

  function useXWeb() {
    xWeb = true;
    root.dataset.xmUi = ui();
    Object.assign(common, { checkCell, clickedPost, fiberOf, postPath, timeline, timelineId: el => renderer(el)?.parent.id });
    new MutationObserver(recycleRows).observe(root, {
      subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["data-key"],
    });
    // x-web resolves the cookie and system scheme into a single attribute.
    const { theme } = settings;
    if (theme !== "auto") {
      const show = () => {
        if (root.dataset.theme !== theme) root.dataset.theme = theme;
      };
      show();
      new MutationObserver(show).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    }
  }

  if (xWeb) useXWeb();
  else if (window === window.top) common.useXWeb = useXWeb;
})();
