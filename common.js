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
      xWeb = window.top.document.documentElement.hasAttribute("data-app-version");
    } catch {} // Cross-origin parent.
  }
  root.dataset.xmUi = xWeb ? "x-web" : "client-web";
  if (!xWeb) return; // client-web/common.js follows in the same manifest entry.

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

  // ---- theme -----------------------------------------------------------------------------

  // x-web resolves the cookie and system setting into one attribute. Override the
  // result, leaving both inputs alone. Its bootstrap also runs on a change of scheme.
  addEventListener(CHANGED, settingsChanged);
  const { theme } = settings;
  if (theme !== "auto") {
    const show = () => {
      if (root.dataset.theme !== theme) root.dataset.theme = theme;
    };
    show();
    new MutationObserver(show).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  }

  // ---- x-web's list ----------------------------------------------------------------------

  // The DOM pointer can refer to either side of React's double buffer.
  // Follow the one whose props React last committed to this element.
  function fiberOf(el) {
    if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    if (!key) return null;
    const fiber = el[key];
    if (fiber.alternate && fiber.alternate.memoizedProps === el[key.replace("Fiber", "Props")]) return fiber.alternate;
    return fiber;
  }

  // The row renderer owns the virtualizer. Its parent list supplies the
  // stable timeline id and pagination.
  function timeline(previous) {
    const el = previous?.isConnected && previous.offsetWidth ? previous : document.querySelector("main section ul:has(> li[data-index])");
    let rows;
    for (let fiber = fiberOf(el); fiber; fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!Array.isArray(p?.items)) continue;
      if (p.virtualizer) rows = p;
      if (rows && p.api) {
        const v = rows.virtualizer;
        if (typeof v.getVirtualIndexes !== "function" || typeof v.notify !== "function") return null;
        return { el, v, items: rows.items, id: p.id, onNearEnd: p.onNearEnd };
      }
    }
    return null;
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
    if (document.hidden || !settings.mute.length) return;
    for (const cell of document.querySelectorAll("main " + CELL)) checkCell(cell);
  }, MUTE_SCAN_MS);

  // ---- clicks on posts -------------------------------------------------------------------

  const CARD_CONTROLS = 'button, input, textarea, video, [role="button"], [role="menuitem"], [role="slider"], [role="radio"], [role="checkbox"], [contenteditable="true"]';
  const POST_PATH = /^\/[^/]+\/status\/\d+\/?$/;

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

  Object.defineProperty(window, "__xmCommon", {
    value: {
      settings: () => settings,
      onSettings: (fn) => listeners.push(fn),
      update(patch) {
        settings = normalize({ ...settings, ...patch });
        try {
          localStorage.setItem(KEY, JSON.stringify(settings));
          dispatchEvent(new Event(WRITTEN));
        } catch {}
      },
      checkCell,
      clickedPost,
      fiberOf,
      postPath,
      timeline,
    },
  });
})();
