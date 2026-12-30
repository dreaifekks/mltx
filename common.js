// Runs first in every x.com frame, in the page's own world: the settings, what follows from
// them in this frame (theme, muted words), and what a click on a post means.
//
// Settings live in the extension's storage, which this world can't reach. settings-bridge.js
// copies them into localStorage, so they're there synchronously at document_start, and
// fires an event when they change.
(() => {
  // The manifest lists this file ahead of each script that needs it, because only the order
  // within one entry is promised. So the top frame gets it twice. Re-sync copy controls if
  // Safari re-injects onto a rewritten documentElement.
  if (window.__xmCommon) {
    window.__xmCommon.syncCopyHost?.();
    return;
  }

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
    if (before.lang !== settings.lang) refreshCopyLabels();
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
      resetCopiedIn(row);
      if (row.matches(CELL)) checkCell(row);
      if (copyObsActive) {
        for (const art of row.querySelectorAll("article")) pendingArticles.add(art);
        if (pendingArticles.size) scheduleCopyScan();
      }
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

  // ---- Fade-in Copy Clean URL button next to each tweet's top-right menu -----

  const SVG_NS = "http://www.w3.org/2000/svg";
  const COPY_LABELS = { zh: "复制链接", en: "Copy link", ja: "リンクをコピー" };
  const NESTED_POST_SEL = '[data-slot="embedded-tweet-frame"], [data-testid="quote"], [data-testid^="card."]';
  const CARET_EXCLUDE_SEL = '[role="group"], form, [data-xm-actions], [data-xm-composer], [data-xm-sort]';
  const ENGAGEMENT_SEL = '[data-engagement-action], .x-engagement-button, [data-testid="reply"], [data-testid="like"], [data-testid="retweet"]';
  const RESERVED_HANDLES = new Set([
    "i", "home", "explore", "search", "hashtag", "settings", "compose",
    "notifications", "messages", "jobs", "grok", "tos", "privacy", "login",
    "logout", "signup", "intent", "share",
  ]);
  const COPY_COPIED_MS = 1200;

  let copyObsActive = false;
  let copyScanRaf = 0;
  let copyScanAll = false;
  let copyHostRoot = null;
  const pendingArticles = new Set();

  function copyLinkLabel() {
    let i18n = globalThis.__xmI18n;
    if (!i18n && window !== window.top) {
      try { i18n = window.top.__xmI18n; } catch {}
    }
    if (i18n?.t) {
      const text = i18n.t(settings.lang, "copyLink");
      if (text) return text;
    }
    if (COPY_LABELS[settings.lang]) return COPY_LABELS[settings.lang];
    for (const tag of navigator.languages || [navigator.language || "en"]) {
      const base = String(tag).toLowerCase().split("-")[0];
      if (COPY_LABELS[base]) return COPY_LABELS[base];
    }
    return COPY_LABELS.en;
  }

  function refreshCopyLabels() {
    const label = copyLinkLabel();
    for (const btn of document.querySelectorAll(".xm-copy-url")) {
      if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label", label);
      if (btn.title !== label) btn.title = label;
    }
  }

  function isOwnNode(el, article) {
    if (!el || !article || el === article || el.closest("article") !== article) return false;
    if (el.matches(NESTED_POST_SEL)) return false;
    if (el.getAttribute("role") === "link" && el.localName !== "a") return false;
    for (let cur = el.parentElement; cur && cur !== article; cur = cur.parentElement) {
      if (cur.matches(NESTED_POST_SEL)) return false;
      if (cur.getAttribute("role") === "link" && cur.localName !== "a") return false;
    }
    return true;
  }

  function findOwnCaret(article) {
    for (const el of article.querySelectorAll('[data-testid="caret"]')) {
      if (isOwnNode(el, article)) return el;
    }
    const ownBar = [...article.querySelectorAll('[role="group"]')].find(
      (g) => isOwnNode(g, article) && g.querySelector(ENGAGEMENT_SEL),
    );
    for (const btn of article.querySelectorAll('button[aria-haspopup="menu"], [role="button"][aria-haspopup="menu"], [data-slot="xds-menu-trigger"]')) {
      if (btn.classList.contains("xm-copy-url") || !isOwnNode(btn, article)) continue;
      if (btn.closest(CARET_EXCLUDE_SEL)) continue;
      if (ownBar && !(btn.compareDocumentPosition(ownBar) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      return btn;
    }
    return null;
  }

  function resolveCaretTarget(caret, article) {
    const parent = caret.parentElement;
    if (!parent || parent === article) return { host: parent, before: caret, markHost: false };
    const pcs = getComputedStyle(parent);
    if (pcs.display.includes("flex") && pcs.flexDirection.startsWith("column")) {
      const otherKids = [...parent.children].filter((c) => c !== caret && !c.classList.contains("xm-copy-url"));
      if (otherKids.length === 0) {
        const grand = parent.parentElement;
        if (grand && grand !== article) {
          const gcs = getComputedStyle(grand);
          if (gcs.display.includes("flex") && gcs.flexDirection.startsWith("row")) {
            return { host: grand, before: parent, markHost: false };
          }
        }
        return { host: parent, before: caret, markHost: true };
      }
    }
    return { host: parent, before: caret, markHost: false };
  }

  // Icon-only siblings right before the caret (Grok, promoted-post marks, ...) form one trailing
  // cluster; the copy button sits to the left of the whole cluster instead of splitting it.
  function isIconOnly(el) {
    if (el.classList.contains("xm-copy-url") || (el.textContent || "").trim()) return false;
    if (el.querySelector("img, time")) return false;
    return !!el.querySelector("svg") && (el.matches('button, [role="button"], a[href]') || !!el.querySelector('button, [role="button"], a[href]'));
  }

  // On X the caret sits inside a few single-child wrappers and the Grok button is a sibling of the
  // outermost one, so climb wrappers that hold nothing but the caret chain and icon-only siblings.
  function iconClusterTarget(caret, article) {
    let node = caret, best = null;
    for (let depth = 0; depth < 6; depth++) {
      const parent = node.parentElement;
      if (!parent || parent === article) break;
      let anchor = null;
      for (let el = node.previousElementSibling; el; el = el.previousElementSibling) {
        if (el.classList.contains("xm-copy-url")) continue;
        if (!isIconOnly(el)) break;
        anchor = el;
      }
      if (anchor) best = { host: parent, at: anchor };
      const onlyCluster = [...parent.children].every((c) => c === node || c.classList.contains("xm-copy-url") || isIconOnly(c));
      if (!onlyCluster) break;
      node = parent;
    }
    return best;
  }

  function makeSvg(className, paths) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", className);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (const d of paths) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  }

  function createCopyBtn() {
    const label = copyLinkLabel();
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "xm-copy-url";
    btn.setAttribute("aria-label", label);
    btn.title = label;
    btn.append(
      makeSvg("xm-copy-ico-link", [
        "M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11 4.93",
        "M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 1 0 7.07 7.07L13 19.07",
      ]),
      makeSvg("xm-copy-ico-ok", ["M5 12.5l4.5 4.5L19 7.5"]),
    );
    return btn;
  }

  function resetCopiedIn(scope) {
    for (const btn of scope.querySelectorAll(".xm-copy-url")) {
      btn.__xmCopyGen = (btn.__xmCopyGen || 0) + 1;
      clearTimeout(btn.__xmCopiedTimer);
      btn.__xmCopiedTimer = 0;
      btn.removeAttribute("data-xm-copied");
    }
  }

  function ensureCopyBtn(article) {
    if (!copyObsActive || !article?.isConnected) return;
    if (article.closest(`${NESTED_POST_SEL}, [data-xm-snapshot]`) || article.parentElement?.closest("article")) return;
    const caret = findOwnCaret(article);
    if (!caret) return;
    const { host, before, markHost } = resolveCaretTarget(caret, article);
    if (!host) return;
    const ownBtns = [...article.querySelectorAll(".xm-copy-url")].filter((b) => isOwnNode(b, article));
    const btn = ownBtns[0] || createCopyBtn();
    for (let i = 1; i < ownBtns.length; i++) ownBtns[i].remove();
    const label = copyLinkLabel();
    if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label", label);
    if (btn.title !== label) btn.title = label;
    if (markHost) host.setAttribute("data-xm-caret-host", "");
    const cluster = iconClusterTarget(caret, article);
    const into = cluster ? cluster.host : host;
    const at = cluster ? cluster.at : before;
    if (btn.parentElement !== into || btn.nextElementSibling !== at) {
      into.insertBefore(btn, at);
    }
  }

  function extractOwnAuthorHandle(article) {
    const parseHandleHref = (href) => {
      if (!href || typeof href !== "string") return "";
      const m = /^\/([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/.exec(href.trim());
      if (!m || RESERVED_HANDLES.has(m[1].toLowerCase())) return "";
      return m[1];
    };
    for (const a of article.querySelectorAll('[data-testid="User-Name"] a[href^="/"]')) {
      if (!isOwnNode(a, article)) continue;
      const h = parseHandleHref(a.getAttribute("href"));
      if (h) return h;
    }
    for (const a of article.querySelectorAll('a[href^="/"]')) {
      if (!isOwnNode(a, article) || a.closest('[role="group"]')) continue;
      const h = parseHandleHref(a.getAttribute("href"));
      if (h) return h;
    }
    return "";
  }

  function normalizeStatusUrl(rawHref, article) {
    if (!rawHref || typeof rawHref !== "string") return null;
    let u;
    try {
      u = new URL(rawHref, "https://x.com");
    } catch {
      return null;
    }
    if (!/^(?:.+\.)?(?:x|twitter)\.com$/.test(u.hostname)) return null;
    const iMatch = /^\/i\/(?:web\/)?status\/(\d+)(?:\/|$)/i.exec(u.pathname);
    if (iMatch) {
      const handle = extractOwnAuthorHandle(article);
      return handle ? `https://x.com/${handle}/status/${iMatch[1]}` : `https://x.com/i/web/status/${iMatch[1]}`;
    }
    const hMatch = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)(?:\/|$)/i.exec(u.pathname);
    if (!hMatch) return null;
    const [, handle, id] = hMatch;
    if (handle.toLowerCase() === "i") {
      const author = extractOwnAuthorHandle(article);
      return author ? `https://x.com/${author}/status/${id}` : `https://x.com/i/web/status/${id}`;
    }
    return `https://x.com/${handle}/status/${id}`;
  }

  function extractCleanPostUrl(article) {
    if (!article) return null;
    for (const t of article.querySelectorAll('a[href*="/status/"] time')) {
      const a = t.closest("a");
      if (!isOwnNode(a, article)) continue;
      const clean = normalizeStatusUrl(a.getAttribute("href"), article);
      if (clean) return clean;
    }
    for (const a of article.querySelectorAll('a[href*="/status/"]')) {
      if (!isOwnNode(a, article) || a.closest('[data-testid="tweetText"], p')) continue;
      const clean = normalizeStatusUrl(a.getAttribute("href"), article);
      if (clean) return clean;
    }
    const wrapper = article.parentElement?.closest('[role="article"][data-href]');
    if (wrapper && !wrapper.closest("article")) {
      const clean = normalizeStatusUrl(wrapper.dataset.href, article);
      if (clean) return clean;
    }
    if (article.closest("[data-xm-focal]")) {
      const clean = normalizeStatusUrl(location.pathname, article);
      if (clean) return clean;
    }
    return null;
  }

  async function writeClipboard(text) {
    const copyViaExec = () => {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;pointer-events:none";
        (document.body || document.documentElement).append(ta);
        ta.focus({ preventScroll: true });
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    };
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    if (window !== window.top) {
      try {
        if (window.top?.navigator?.clipboard?.writeText) {
          await window.top.navigator.clipboard.writeText(text);
          return true;
        }
      } catch {}
    }
    return copyViaExec();
  }

  function scanArticles() {
    copyScanRaf = 0;
    const all = copyScanAll;
    copyScanAll = false;
    const batch = all ? document.querySelectorAll("article") : [...pendingArticles];
    pendingArticles.clear();
    if (!copyObsActive) return;
    for (const article of batch) ensureCopyBtn(article);
  }

  function scheduleCopyScan(all = false) {
    if (all) copyScanAll = true;
    if (!copyObsActive || copyScanRaf) return;
    copyScanRaf = requestAnimationFrame(scanArticles);
  }

  const copyDomObs = new MutationObserver((changes) => {
    if (!copyObsActive) return;
    let queued = false;
    for (const { addedNodes } of changes) {
      for (const node of addedNodes) {
        if (node.nodeType !== 1 || node.classList?.contains("xm-copy-url")) continue;
        if (node.localName === "article") {
          pendingArticles.add(node);
          queued = true;
        } else {
          const host = node.closest?.("article");
          if (host) {
            pendingArticles.add(host);
            queued = true;
          }
        }
        if (node.querySelector?.("article")) {
          for (const art of node.querySelectorAll("article")) pendingArticles.add(art);
          queued = true;
        }
      }
    }
    if (queued) scheduleCopyScan();
  });

  function onCopyHover(e) {
    if (!copyObsActive) return;
    const article = e.target?.closest?.("article");
    if (article) ensureCopyBtn(article);
  }

  function copyShouldRun() {
    const docRoot = document.documentElement;
    if (!docRoot) return false;
    return window === window.top
      ? docRoot.hasAttribute("data-xm-on") && docRoot.hasAttribute("data-xm-ready")
      : docRoot.hasAttribute("data-xm-panel");
  }

  function syncCopyMode() {
    const docRoot = document.documentElement;
    const next = copyShouldRun();
    if (next === copyObsActive) return;
    copyObsActive = next;
    if (next && docRoot) {
      copyDomObs.observe(docRoot, { childList: true, subtree: true });
      addEventListener("pointerover", onCopyHover, { capture: true, passive: true });
      copyScanAll = true;
      scanArticles();
    } else {
      copyDomObs.disconnect();
      copyScanAll = false;
      pendingArticles.clear();
      if (copyScanRaf) {
        cancelAnimationFrame(copyScanRaf);
        copyScanRaf = 0;
      }
      removeEventListener("pointerover", onCopyHover, true);
      resetCopiedIn(document);
      for (const btn of document.querySelectorAll(".xm-copy-url")) btn.remove();
      for (const host of document.querySelectorAll("[data-xm-caret-host]")) host.removeAttribute("data-xm-caret-host");
    }
  }

  function onCopyPress(e) {
    if (e.target?.closest?.(".xm-copy-url")) e.stopPropagation();
  }

  function onCopyClick(e) {
    const btn = e.target?.closest?.(".xm-copy-url");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const article = btn.closest("article");
    const cleanUrl = extractCleanPostUrl(article);
    if (!cleanUrl) return;
    const row = btn.closest('li[data-index], [data-testid="cellInnerDiv"]');
    const rowKey = row?.dataset?.key;
    const gen = (btn.__xmCopyGen = (btn.__xmCopyGen || 0) + 1);
    writeClipboard(cleanUrl).then((ok) => {
      if (!ok || !copyObsActive || !btn.isConnected || btn.__xmCopyGen !== gen) return;
      const curArticle = btn.closest("article");
      if (!curArticle || curArticle !== article) return;
      if (row) {
        const curRow = btn.closest('li[data-index], [data-testid="cellInnerDiv"]');
        if (curRow !== row || curRow.dataset.key !== rowKey) return;
      }
      if (extractCleanPostUrl(curArticle) !== cleanUrl) return;
      btn.setAttribute("data-xm-copied", "");
      clearTimeout(btn.__xmCopiedTimer);
      btn.__xmCopiedTimer = setTimeout(() => {
        btn.__xmCopiedTimer = 0;
        btn.removeAttribute("data-xm-copied");
      }, COPY_COPIED_MS);
    });
  }

  const copyAttrObs = new MutationObserver(syncCopyMode);

  function mountCopyUrl() {
    const docRoot = document.documentElement;
    const replaced = Boolean(copyHostRoot && docRoot && docRoot !== copyHostRoot);
    copyHostRoot = docRoot;
    copyObsActive = false;
    copyDomObs.disconnect();
    copyAttrObs.disconnect();
    if (copyScanRaf) {
      cancelAnimationFrame(copyScanRaf);
      copyScanRaf = 0;
    }
    copyScanAll = false;
    pendingArticles.clear();
    removeEventListener("pointerover", onCopyHover, true);
    if (replaced) {
      removeEventListener(CHANGED, settingsChanged);
      addEventListener(CHANGED, settingsChanged);
    }
    for (const type of ["pointerdown", "mousedown"]) {
      removeEventListener(type, onCopyPress, true);
      addEventListener(type, onCopyPress, true);
    }
    removeEventListener("click", onCopyClick, true);
    addEventListener("click", onCopyClick, true);
    if (docRoot) {
      copyAttrObs.observe(docRoot, {
        attributes: true,
        attributeFilter: ["data-xm-on", "data-xm-ready", "data-xm-panel"],
      });
    }
    syncCopyMode();
  }

  function syncCopyHost() {
    if (document.documentElement && document.documentElement !== copyHostRoot) {
      mountCopyUrl();
    }
  }

  common.syncCopyHost = syncCopyHost;
  // Rebind copy controls if a subframe replaces documentElement (Safari rewritten entry).
  if (window !== window.top) {
    new MutationObserver(syncCopyHost).observe(document, { childList: true });
  }
  mountCopyUrl();
})();
