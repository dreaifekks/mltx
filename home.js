// Both home layouts share the first paint, the account menu's image cache,
// and the bottom-left Zuma 1/4-circle account turntable.
window.__xmCommon.home = (pickColumns) => {
  const root = document.documentElement;
  const xWeb = root.dataset.xmUi === "x-web";
  const SURFACE_KEY = "xm-surface";
  const AVATAR_KEY = "xm-avatars";
  const warmAvatars = new Map();

  // Known routes also work during initial loading and list remounts. For
  // everything else, use X's masked page or the dialog above our current list.
  const OVERLAY_ROUTE = /^\/(compose\/(?!articles(?:\/|$|\?))|i\/(flow|display|keyboard_shortcuts)(\/|$|\?)|[^/]+\/status\/\d+\/(photo|video)\/\d+)/;
  const MEDIA_OVERLAY = /^\/[^/]+\/status\/\d+\/(photo|video)\/\d+(?:\/|$)/;
  const isHome = (path = location.pathname) => path.replace(/\/+$/, "") === "/home";
  function onOverlay(el) {
    return active && !isHome() &&
      (OVERLAY_ROUTE.test(location.pathname) || window.__xmCommon.dialogOver(el, isHome));
  }

  function isAvatarOrEmoji(img) {
    return img.closest('.x-avatar, [data-testid^="UserAvatar"], [data-testid="Tweet-User-Avatar"]') ||
      /\/(?:profile_images|emoji|hashflags)\//.test(img.currentSrc || img.src);
  }

  function promoteCellMedia(cell, mode) {
    let pending = false;
    for (const img of cell.querySelectorAll("img")) {
      if (isAvatarOrEmoji(img)) continue;
      if (mode === "low") {
        if (!img.complete && img.fetchPriority !== "high" && img.fetchPriority !== "low") img.fetchPriority = "low";
        continue;
      }
      if (mode === "high") {
        if (!img.complete) {
          if (img.fetchPriority !== "high") img.fetchPriority = "high";
          pending = true;
        }
      } else if (img.fetchPriority === "low") {
        img.fetchPriority = "auto";
      }
      // Changing loading can dispatch the request synchronously.
      if (img.loading !== "eager") img.loading = "eager";
    }
    return pending;
  }

  function surface() {
    const theme = window.__xmCommon.settings().theme;
    if (theme === "auto") {
      try {
        const saved = JSON.parse(localStorage.getItem(SURFACE_KEY));
        if (saved && saved.bg !== "transparent" && saved.bg !== "rgba(0, 0, 0, 0)" &&
            [saved.bg, saved.fg, saved.stroke].every((v) => typeof v === "string" && !/[<>"{};&]/.test(v) && CSS.supports("color", v))) return saved;
      } catch {}
    }
    const mode = theme === "auto" ? root.dataset.theme : theme;
    const light = mode === "light" || (mode !== "dark" && matchMedia("(prefers-color-scheme: light)").matches);
    return light
      ? { bg: "rgb(255, 255, 255)", fg: "rgb(15, 20, 25)", stroke: "rgb(239, 243, 244)" }
      : { bg: "rgb(0, 0, 0)", fg: "rgb(231, 233, 234)", stroke: "rgb(47, 51, 54)" };
  }

  function applySurface({ bg, fg, stroke }) {
    setVar("--xm-bg", bg);
    setVar("--xm-fg", fg);
    setVar("--xm-stroke", stroke);
  }

  function sampleSurface(pc) {
    const body = getComputedStyle(document.body);
    const bg = body.backgroundColor;
    if (!bg || bg === "rgba(0, 0, 0, 0)" || bg === "transparent") return;
    const colors = { bg, fg: body.color, stroke: getComputedStyle(pc).borderLeftColor };
    applySurface(colors);
    try {
      const text = JSON.stringify(colors);
      if (localStorage.getItem(SURFACE_KEY) !== text) localStorage.setItem(SURFACE_KEY, text);
    } catch {}
  }

  // React hydrates the whole document. Keep even the board measurements in
  // a CSS rule so neither a new child nor an inline style appears on the root.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(":root {}");
  const wanted = new Map();
  let active = false;
  let expand = false;
  let dimensions = "";

  function setVar(name, value) {
    const style = sheet.cssRules[0].style;
    if (style.getPropertyValue(name) !== value) style.setProperty(name, value);
  }

  function setAttr(name, value) {
    wanted.set(name, value);
    if (root.getAttribute(name) === value) return;
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }

  // Repair a reconciliation in the mutation checkpoint before the next paint.
  const shield = new MutationObserver(() => {
    for (const [name, value] of wanted) setAttr(name, value);
  });

  const heights = [[196, 284, 168], [264, 172, 236], [180, 252, 208], [240, 188, 268]];
  function drawSkeleton() {
    if (!active || root.hasAttribute("data-xm-ready")) return;
    const width = innerWidth || 1440;
    const height = innerHeight || 900;
    const open = expand && width >= (xWeb ? 1280 : 1265);
    const rail = open ? (xWeb ? 256 : 260) : 72;
    const span = Math.max(1, width - rail);
    const cols = pickColumns(span);
    setAttr("data-xm-nav", open ? "open" : null);
    const key = [width, height, rail, cols].join("/");
    if (dimensions === key) return;
    const colors = surface();
    const { fg, stroke } = colors;
    const cardW = Math.floor((span - 12) / cols) - 12;
    let cards = "", fill = "";
    for (let i = 0; i < cols; i++) {
      const x = 12 + i * (cardW + 12);
      const column = heights[i % heights.length];
      for (let j = 0, y = 12; y < height; j++) {
        const h = column[j % column.length];
        cards += `<rect x="${x + 0.5}" y="${y + 0.5}" width="${cardW - 1}" height="${h - 1}" rx="14"/>`;
        fill += `<circle cx="${x + 32}" cy="${y + 32}" r="18"/>` +
          `<rect x="${x + 60}" y="${y + 18}" width="${Math.round((cardW - 74) * 0.44)}" height="10" rx="5"/>` +
          `<rect x="${x + 60}" y="${y + 37}" width="${Math.round((cardW - 74) * 0.28)}" height="8" rx="4"/>` +
          `<rect x="${x + 14}" y="${y + 62}" width="${cardW - 28}" height="${h - 76}" rx="10"/>`;
        y += h + 12;
      }
    }
    const svg = (attrs, shapes) => {
      const image = `<svg xmlns="http://www.w3.org/2000/svg" width="${span}" height="${height}" ${attrs}>${shapes}</svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(image)}")`;
    };
    applySurface(colors);
    setVar("--xm-rail", `${rail}px`);
    setVar("--xm-skel-cols", String(cols));
    setVar("--xm-skel-cards", svg(`fill="none" stroke="${stroke}"`, cards));
    setVar("--xm-skel-fill", svg(`fill="${fg}" fill-opacity=".08"`, fill));
    dimensions = key;
  }

  // The switcher picks a different size for each pixel density. Keep the decoded
  // images here, but only the original URLs across a reload or account switch.
  function warmAvatarUrl(raw) {
    const size = /_(?:normal|bigger|x96|reasonably_small|mini)(?=\.[a-z0-9]+(?:$|\?))/i;
    const urls = [raw];
    if (size.test(raw)) {
      for (const suffix of ["_normal", "_x96", "_reasonably_small", "_bigger"]) urls.push(raw.replace(size, suffix));
    }
    for (const url of urls) {
      if (warmAvatars.has(url)) continue;
      if (warmAvatars.size >= 48) warmAvatars.delete(warmAvatars.keys().next().value);
      const im = new Image();
      im.decoding = "sync";
      im.src = url;
      warmAvatars.set(url, im);
      im.decode().catch(() => {});
    }
  }

  function rememberAvatars(urls, warmSaved = false) {
    const bases = new Set();
    const add = (raw, warm) => {
      if (!raw || typeof raw !== "string" || bases.size >= 12) return;
      try {
        const u = new URL(raw, location.origin);
        const profile = u.origin === "https://pbs.twimg.com" && u.pathname.startsWith("/profile_images/");
        const local = u.origin === location.origin && /\.(?:png|jpe?g|webp|gif|avif|svg)$/i.test(u.pathname);
        if ((!profile && !local) || u.username || u.password) return;
        bases.add(u.href);
        if (warm) warmAvatarUrl(u.href);
      } catch {}
    };
    for (const url of urls) add(url, true);
    try {
      const stored = JSON.parse(localStorage.getItem(AVATAR_KEY));
      if (Array.isArray(stored)) for (const url of stored.slice(0, 12)) add(url, warmSaved);
    } catch {}
    if (bases.size) {
      try {
        localStorage.setItem(AVATAR_KEY, JSON.stringify([...bases]));
      } catch {}
    }
  }

  function markAvatarReady(img) {
    img.removeAttribute("data-loading");
    img.closest(".x-avatar")?.setAttribute("data-xm-avatar-ready", "");
  }

  const wheel = window.__xmCommon.accountWheel({
    isActive: () => active,
    setAttr,
    warmAvatarUrl,
  });

  // Menus mount afresh on each open. A cached image can be ready before paint.
  const menu = xWeb
    ? '[role="menu"], [data-slot="xds-menu-content"], [data-slot="xds-popover-content"]'
    : '[data-testid="AccountSwitcher_Container"], [role="menu"]';
  const avatar = xWeb ? `${menu.split(", ").map((s) => `${s} .x-avatar img`).join(", ")}` :
    '[data-testid="AccountSwitcher_Container"] img, [role="menu"] [data-testid^="UserAvatar"] img';
  const observer = new MutationObserver((changes) => {
    if (!root.hasAttribute("data-xm-ready")) return;
    const urls = new Set();
    for (const { addedNodes } of changes) {
      for (const node of addedNodes) {
        if (node.nodeType !== 1 || (!node.closest(menu) && !node.querySelector(menu))) continue;
        wheel.learnMenuAccounts(node);
        for (const img of node.matches(avatar) ? [node] : node.querySelectorAll(avatar)) {
          if (img.closest('article, [role="article"]')) continue;
          img.loading = "eager";
          img.decoding = "sync";
          urls.add(img.src || img.currentSrc);
          if (!xWeb) continue;
          const ready = (img.complete && img.naturalWidth) || warmAvatars.get(img.currentSrc || img.src)?.naturalWidth;
          if (ready) markAvatarReady(img);
          if (!img.complete) img.addEventListener("load", () => markAvatarReady(img), { once: true });
        }
      }
    }
    if (urls.size) rememberAvatars(urls);
  });

  function start(navOpen, sideways) {
    if (!active) {
      active = true;
      if (!document.adoptedStyleSheets.includes(sheet)) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      shield.observe(root, {
        attributes: true,
        attributeFilter: ["data-xm-on", "data-xm-nav", "data-xm-flow", "data-xm-ready", "data-xm-wheel-open", "data-xm-switching"],
      });
      addEventListener("resize", drawSkeleton);
    }
    expand = navOpen;
    setAttr("data-xm-on", "");
    setAttr("data-xm-flow", sideways ? "h" : null);
    drawSkeleton();
  }

  function unready() {
    wheel.close(true);
    setAttr("data-xm-ready", null);
  }

  function stop() {
    if (!active) return;
    active = false;
    dimensions = "";
    wheel.stop();
    shield.disconnect();
    observer.disconnect();
    removeEventListener("resize", drawSkeleton);
    if (document.adoptedStyleSheets.includes(sheet)) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    }
    sheet.replaceSync(":root {}");
    root.removeAttribute("data-xm-ready");
    for (const name of wanted.keys()) root.removeAttribute(name);
    wanted.clear();
  }

  function destroy() {
    stop();
    wheel.destroy();
  }

  // Arm at home() creation (before overlay.js registers its wheel capture) so
  // multi-account avatar wheel beats sideways board scroll on the very first notch.
  wheel.arm();

  function ready() {
    setAttr("data-xm-ready", "");
    dimensions = "";
    // The SVGs are only needed while loading. Avoid inheriting them on every card.
    const style = sheet.cssRules[0].style;
    style.removeProperty("--xm-skel-cards");
    style.removeProperty("--xm-skel-fill");
    if (document.body) observer.observe(document.body, { childList: true, subtree: true });
  }

  return { start, ready, unready, stop, destroy, setAttr, setVar, sampleSurface, rememberAvatars, promoteCellMedia,
    isHome, onOverlay, OVERLAY_ROUTE, MEDIA_OVERLAY };
};

// An unmarked opening tag can be either client-web or a streaming x-web
// document. Paint the loading surface immediately, but install only one set
// of listeners, history hooks and viewport overrides once the shell arrives.
(() => {
  const common = window.__xmCommon;
  const root = document.documentElement;
  const drivers = {};
  function launch(ui) {
    window.__xMasonry = true;
    common.mountHome = () => {};
    if (ui === "x-web" && common.useXWeb) {
      common.restoreTheme?.();
      delete common.pretendTheme;
      delete window.__xmPanelEntry;
      delete window.__xmWriteEntry;
      common.useXWeb();
    }
    delete common.useXWeb;
    delete common.restoreTheme;
    drivers[ui]();
  }
  common.mountHome = (ui, start) => {
    if (window.__xMasonry) return;
    drivers[ui] = start;
    if (root.dataset.xmUi === "x-web") return launch("x-web");
    if (!drivers["x-web"] || !drivers["client-web"]) return;

    let loading, timeout;
    function choose() {
      const modern = root.hasAttribute("data-app-version") || document.querySelector("[data-app-frame], main section ul > li[data-index]");
      if (!modern && !document.querySelector('[data-testid="primaryColumn"]')) return false;
      observer.disconnect();
      clearTimeout(timeout);
      loading?.destroy();
      launch(modern ? "x-web" : "client-web");
      return true;
    }
    const observer = new MutationObserver(choose);
    if (choose()) return;
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-app-version"] });
    if (location.pathname.replace(/\/+$/, "") === "/home" && (!innerWidth || innerWidth >= 900)) {
      loading = common.home(width => common.settings().cols || Math.max(1, Math.min(4, Math.floor(width / 360))));
      loading.start(localStorage.getItem("xm-nav") === "open", common.settings().flow === "h");
      timeout = setTimeout(() => loading.destroy(), 8000);
    }
  };
})();
