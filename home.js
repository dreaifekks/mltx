// Both home layouts share the first paint and the account menu's image cache.
window.__xmCommon.home = (pickColumns) => {
  const root = document.documentElement;
  const xWeb = root.dataset.xmUi === "x-web";
  const SURFACE_KEY = "xm-surface";
  const AVATAR_KEY = "xm-avatars";
  const ACCT_COMMIT_MS = 480;
  const ACCT_STEP_PX = 44;
  const ACCT_HOTZONE_R = 204;
  const ACCT_TRACK_R = 112;
  const ACCT_SWITCH_TIMEOUT = 180;
  const XWEB_ACCT_BTN =
    '[data-xm-rail] button[aria-haspopup="menu"]:not(nav *):has(.x-avatar), ' +
    '[data-xm-rail] [data-slot="xds-menu-trigger"]:not(nav *):has(.x-avatar), ' +
    '[data-app-frame] button[aria-haspopup="menu"]:not(nav *):has(.x-avatar), ' +
    '[data-app-frame] [data-slot="xds-menu-trigger"]:not(nav *):has(.x-avatar)';
  const CLIENT_ACCT_BTN = '[data-testid="SideNav_AccountSwitcher_Button"]';
  const NAV_RESERVED = new Set(["home", "explore", "notifications", "messages", "search", "settings", "compose", "i", "jobs", "grok"]);
  const warmAvatars = new Map();
  const knownAccounts = new Map(); // lowercase handle or normalized avatar key -> { id, handle, name, avatar }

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

  function start(navOpen, sideways) {
    if (!active) {
      active = true;
      if (!document.adoptedStyleSheets.includes(sheet)) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      shield.observe(root, { attributes: true, attributeFilter: ["data-xm-on", "data-xm-nav", "data-xm-flow", "data-xm-ready"] });
      addEventListener("resize", drawSkeleton);
    }
    expand = navOpen;
    setAttr("data-xm-on", "");
    setAttr("data-xm-flow", sideways ? "h" : null);
    drawSkeleton();
  }

  function unready() {
    closeWheel();
    setAttr("data-xm-ready", null);
  }

  function stop() {
    if (!active) return;
    active = false;
    dimensions = "";
    closeWheel();
    clearSwitchWatch();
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
    teardownAcctWheel();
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

  // Menus mount afresh on each open. A cached image can be ready before paint.
  const menu = xWeb ? '[role="menu"]' : '[data-testid="AccountSwitcher_Container"], [role="menu"]';
  const avatar = xWeb ? '[role="menu"] .x-avatar img' :
    '[data-testid="AccountSwitcher_Container"] img, [role="menu"] [data-testid^="UserAvatar"] img';
  const observer = new MutationObserver((changes) => {
    if (!root.hasAttribute("data-xm-ready")) return;
    const urls = new Set();
    for (const { addedNodes } of changes) {
      for (const node of addedNodes) {
        if (node.nodeType !== 1 || (!node.closest(menu) && !node.querySelector(menu))) continue;
        learnMenuAccounts(node);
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

  // ---- Bottom-left Zuma 1/4-circle endless account turntable -----------------

  const AVATAR_SIZE_RE = /_(?:normal|bigger|x96|reasonably_small|mini)(?=\.[a-z0-9]+(?:$|\?))/i;
  const DANGEROUS_HREF_RE = /\/(?:logout|login|i\/flow\/)/i;
  const DANGEROUS_TESTID_RE = /logout|addaccount/i;
  const ROW_SELECTOR = 'button, [role="menuitem"], [role="menuitemradio"], [role="option"], [data-testid="UserCell"], a[href]';
  const SVG_NS = "http://www.w3.org/2000/svg";

  let acctWheelArmed = false;
  let wheelOpen = false;
  let wheelEl = null;
  let wheelBeadsEl = null;
  let wheelNameEl = null;
  let wheelHandleEl = null;
  let wheelStatusEl = null;
  let wheelCapsuleEl = null;
  let wheelRingFgEl = null;
  let wheelBtn = null;
  let wheelAccounts = [];
  let wheelSwitchFn = null;
  let selectedIdx = 0;
  let wheelAccum = 0;
  let commitTimer = 0;
  let switching = false;
  let switchObs = null;
  let switchTimer = 0;
  let switchRaf = 0;

  const say = (key) => window.__xmI18n?.t(window.__xmCommon.settings().lang, key) || "";

  function cleanHandle(raw) {
    if (typeof raw !== "string") return "";
    const s = raw.trim().replace(/^@+/, "");
    return /^[A-Za-z0-9_]{1,32}$/.test(s) ? s : "";
  }

  function safeAvatar(raw) {
    if (!raw || typeof raw !== "string") return "";
    if (raw.startsWith("data:image/")) return raw;
    try {
      const u = new URL(raw, location.origin);
      if (u.username || u.password) return "";
      if (u.origin === "https://pbs.twimg.com" || u.origin === "https://abs.twimg.com" || u.origin === location.origin) {
        return u.href;
      }
    } catch {}
    return "";
  }

  function normAvatarKey(raw) {
    const url = safeAvatar(raw);
    return url ? url.replace(AVATAR_SIZE_RE, "") : "";
  }

  function fiberOfNode(el) {
    if (!el) return null;
    if (typeof window.__xmCommon.fiberOf === "function") return window.__xmCommon.fiberOf(el);
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    return key ? el[key] : null;
  }

  function findAccountBtn() {
    const sel = root.dataset.xmUi === "x-web" ? XWEB_ACCT_BTN : CLIENT_ACCT_BTN;
    return document.querySelector(sel);
  }

  function isDangerousRow(el, scope) {
    for (let cur = el; cur && cur !== scope; cur = cur.parentElement) {
      const href = cur.getAttribute?.("href") || "";
      const tid = cur.getAttribute?.("data-testid") || "";
      if (DANGEROUS_HREF_RE.test(href) || DANGEROUS_TESTID_RE.test(tid)) return true;
    }
    for (const child of el.querySelectorAll("a[href], [data-testid]")) {
      const href = child.getAttribute("href") || "";
      const tid = child.getAttribute("data-testid") || "";
      if (DANGEROUS_HREF_RE.test(href) || DANGEROUS_TESTID_RE.test(tid)) return true;
    }
    return false;
  }

  function safeAccountRows(scope) {
    if (!scope) return [];
    const raw = [];
    for (const el of scope.querySelectorAll(ROW_SELECTOR)) {
      if (isDangerousRow(el, scope)) continue;
      if (!el.matches('[data-testid="UserCell"]') && !el.querySelector('.x-avatar, [data-testid^="UserAvatar"], [data-testid="UserCell"], img')) {
        continue;
      }
      raw.push(el);
    }
    return raw.filter((el) => !raw.some((other) => other !== el && el.contains(other)));
  }

  function extractRowMeta(row) {
    const img = row.querySelector('.x-avatar img, [data-testid^="UserAvatar"] img, img');
    const avatar = safeAvatar(img?.currentSrc || img?.src);
    let id = String(row.dataset?.userid || row.getAttribute("data-user-id") || "").trim();
    let handle = cleanHandle(row.dataset?.handle || "");
    let name = "";
    try {
      let f = fiberOfNode(row);
      for (let i = 0; f && i < 6; i++, f = f.return) {
        const p = f.memoizedProps;
        if (!p || typeof p !== "object") continue;
        const host = typeof f.type === "string";
        const nested = (p.user && typeof p.user === "object" && p.user) ||
          (p.account && typeof p.account === "object" && p.account) || null;
        const userLike = !host && ("handle" in p || "screen_name" in p || "screenName" in p ||
          "username" in p || "avatarUrl" in p || "profile_image_url_https" in p || "profileImageUrl" in p);
        if (!id) {
          const cand = nested
            ? (nested.userId ?? nested.user_id ?? nested.rest_id ?? nested.id_str ?? nested.id)
            : (p.userId ?? p.user_id ?? p.rest_id ?? p.id_str ?? (userLike ? p.id : undefined));
          if (typeof cand === "string" || typeof cand === "number") id = String(cand).trim();
        }
        const u = nested || p;
        if (!handle) handle = cleanHandle(u.handle ?? u.screen_name ?? u.screenName ?? u.username);
        if (!name) {
          const rawName = nested ? (nested.name ?? nested.displayName) : (p.displayName ?? (userLike ? p.name : undefined));
          if (typeof rawName === "string" && rawName.trim()) name = rawName.trim();
        }
      }
    } catch {}
    if (!handle) {
      const avBox = row.querySelector('[data-testid^="UserAvatar-Container-"]');
      const avTid = avBox?.getAttribute("data-testid") || "";
      const avMatch = /^UserAvatar-Container-([A-Za-z0-9_]{1,32})$/.exec(avTid);
      if (avMatch) handle = cleanHandle(avMatch[1]);
    }
    let exactHandle = "";
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      for (const part of node.nodeValue.split(/[\r\n]+/)) {
        const t = part.trim();
        if (!t || t.length > 60) continue;
        const exact = /^@([A-Za-z0-9_]{1,32})$/.exec(t);
        if (exact) exactHandle = cleanHandle(exact[1]);
        else if (!name) name = t;
      }
    }
    if (!handle && exactHandle) handle = exactHandle;
    if (!handle) {
      const aria = row.getAttribute("aria-label") || "";
      const ariaMatches = [...aria.matchAll(/(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_]{1,32})(?![A-Za-z0-9_])/g)];
      if (ariaMatches.length) handle = cleanHandle(ariaMatches[ariaMatches.length - 1][1]);
    }
    return { id, handle, name, avatar };
  }

  function cacheKnownAccount(meta) {
    if (!meta || (!meta.handle && !meta.avatar && !meta.id)) return;
    const idKeys = [];
    if (meta.handle) idKeys.push("h:" + meta.handle.toLowerCase());
    if (meta.id) idKeys.push("i:" + meta.id);
    const merged = { id: meta.id || "", handle: meta.handle || "", name: meta.name || "", avatar: meta.avatar || "" };
    for (const k of idKeys) {
      const prev = knownAccounts.get(k);
      if (prev) {
        merged.id ||= prev.id;
        merged.handle ||= prev.handle;
        merged.name ||= prev.name;
        merged.avatar ||= prev.avatar;
      }
    }
    for (const k of idKeys) knownAccounts.set(k, merged);
    const av = normAvatarKey(meta.avatar);
    if (av) {
      const ak = "a:" + av;
      const prev = knownAccounts.get(ak);
      if (prev === undefined) {
        knownAccounts.set(ak, merged);
      } else if (prev) {
        const same = (!merged.id || !prev.id || merged.id === prev.id) &&
          (!merged.handle || !prev.handle || merged.handle.toLowerCase() === prev.handle.toLowerCase());
        if (same && (merged.id || merged.handle || (!prev.id && !prev.handle))) {
          knownAccounts.set(ak, {
            id: merged.id || prev.id,
            handle: merged.handle || prev.handle,
            name: merged.name || prev.name,
            avatar: merged.avatar || prev.avatar,
          });
        } else {
          knownAccounts.set(ak, null);
        }
      }
    }
  }

  function learnMenuAccounts(node) {
    const menus = [];
    if (node.matches?.(menu)) menus.push(node);
    const parentMenu = node.closest?.(menu);
    if (parentMenu && !menus.includes(parentMenu)) menus.push(parentMenu);
    for (const m of node.querySelectorAll?.(menu) || []) if (!menus.includes(m)) menus.push(m);
    for (const m of menus) {
      for (const row of safeAccountRows(m)) cacheKnownAccount(extractRowMeta(row));
    }
  }

  function normalizeAccount(raw, activeHint = false) {
    if (!raw || typeof raw !== "object") return null;
    const u = (raw.user && typeof raw.user === "object") ? raw.user
      : (raw.account && typeof raw.account === "object") ? raw.account
        : (raw.profile && typeof raw.profile === "object") ? raw.profile : raw;
    const idRaw = raw.userId ?? raw.user_id ?? raw.accountId ?? u.userId ?? u.user_id ?? u.rest_id ?? u.id_str ?? u.id ?? raw.id;
    let id = typeof idRaw === "string" || typeof idRaw === "number" ? String(idRaw).trim() : "";
    let handle = cleanHandle(
      raw.handle ?? raw.screen_name ?? raw.screenName ?? raw.username ??
      u.handle ?? u.screen_name ?? u.screenName ?? u.username ?? u.core?.screen_name ?? u.legacy?.screen_name,
    );
    let name = String(
      raw.name ?? raw.displayName ?? raw.display_name ??
      u.name ?? u.displayName ?? u.display_name ?? u.core?.name ?? u.legacy?.name ?? "",
    ).trim();
    let avatar = safeAvatar(
      raw.avatarUrl ?? raw.avatar_url ?? raw.avatar ?? raw.profile_image_url_https ?? raw.profileImageUrl ??
      u.avatarUrl ?? u.avatar_url ?? u.avatar ?? u.profile_image_url_https ?? u.profileImageUrl ?? u.legacy?.profile_image_url_https,
    );
    const active = Boolean(activeHint || raw.isActive || raw.active || raw.isCurrent || raw.current || raw.selected || u.isActive || u.active || u.isCurrent);
    const onSelect = typeof raw.onSelect === "function" ? raw.onSelect
      : typeof raw.select === "function" ? raw.select
        : typeof raw.onSwitch === "function" ? raw.onSwitch : null;
    const cached = (handle && knownAccounts.get("h:" + handle.toLowerCase())) ||
      (id && knownAccounts.get("i:" + id)) ||
      (avatar && knownAccounts.get("a:" + normAvatarKey(avatar)));
    if (cached) {
      id ||= cached.id;
      handle ||= cached.handle;
      name ||= cached.name;
      avatar ||= cached.avatar;
    }
    if (!id && !handle && !avatar) return null;
    return { id, handle, name, avatar, active, onSelect };
  }

  function activeFromDom(btn) {
    const img = btn.querySelector(".x-avatar img, img");
    const avatar = safeAvatar(img?.currentSrc || img?.src);
    const text = btn.textContent || "";
    const aria = btn.getAttribute("aria-label") || "";
    let handle = cleanHandle(/@([A-Za-z0-9_]{1,32})/.exec(text)?.[1] || /@([A-Za-z0-9_]{1,32})/.exec(aria)?.[1]);
    if (!handle) {
      const rail = btn.closest('[data-xm-rail], [data-app-frame], header[role="banner"]') || document;
      const profile = rail.querySelector('[data-testid="AppTabBar_Profile_Link"]') ||
        [...rail.querySelectorAll('nav a[href^="/"]')].find((a) => {
          const seg = a.getAttribute("href").replace(/^\/+|\/+$/g, "");
          return /^[A-Za-z0-9_]{1,15}$/.test(seg) && !NAV_RESERVED.has(seg.toLowerCase());
        });
      if (profile) handle = cleanHandle(profile.getAttribute("href").replace(/^\/+|\/+$/g, ""));
    }
    let name = "";
    for (const el of btn.querySelectorAll("span, div")) {
      if (el.childElementCount) continue;
      const t = el.textContent.trim();
      if (!t || t.startsWith("@") || t.length > 60) continue;
      name = t;
      break;
    }
    return normalizeAccount({ handle, name, avatar }, true);
  }

  function discoverAccounts(btn) {
    const list = [];
    let switchFn = null;
    const isXWeb = root.dataset.xmUi === "x-web";

    const mergeAccount = (entry, toFront = false) => {
      if (!entry) return;
      const hKey = entry.handle.toLowerCase();
      const aKey = normAvatarKey(entry.avatar);
      const sameAvatarCount = aKey ? list.filter((a) => normAvatarKey(a.avatar) === aKey).length : 0;
      const existing = list.find((a) => {
        if (hKey && a.handle && a.handle.toLowerCase() === hKey) return true;
        if (entry.id && a.id && a.id === entry.id) return true;
        if (aKey && sameAvatarCount === 1 && normAvatarKey(a.avatar) === aKey &&
            (!hKey || !a.handle) && (!entry.id || !a.id)) return true;
        return false;
      });
      if (existing) {
        existing.id ||= entry.id;
        existing.handle ||= entry.handle;
        existing.name ||= entry.name;
        existing.avatar ||= entry.avatar;
        existing.active = existing.active || entry.active;
        existing.onSelect ||= entry.onSelect;
        return;
      }
      if (list.length >= 5) return;
      if (toFront) list.unshift(entry);
      else list.push(entry);
    };

    const inspectSwitchFn = (obj) => {
      if (switchFn || !obj || typeof obj !== "object") return;
      const fn = obj.onSwitchAccount || obj.switchAccount || obj.onSelectAccount || obj.onAccountSwitch;
      if (typeof fn === "function") switchFn = fn;
    };

    const addCollection = (col, entities, activeId) => {
      if (!col || typeof col !== "object") return;
      const items = Array.isArray(col) ? col : Object.entries(col).map(([k, v]) => (typeof v === "object" && v ? { id: /^\d+$/.test(k) ? k : undefined, ...v } : v));
      for (const item of items.slice(0, 12)) {
        if (typeof item === "string" || typeof item === "number") {
          const sid = String(item);
          const ent = entities?.[sid];
          mergeAccount(normalizeAccount({ id: sid, ...(ent || {}) }, !!activeId && sid === activeId));
        } else if (item && typeof item === "object") {
          const sid = String(item.userId ?? item.user_id ?? item.id_str ?? item.id ?? "").trim();
          const ent = sid && entities?.[sid];
          const mergedRaw = ent ? { ...ent, ...item, id: sid } : item;
          mergeAccount(normalizeAccount(mergedRaw, !!activeId && !!sid && sid === activeId));
        }
      }
    };

    try {
      let f = fiberOfNode(btn);
      let reduxState = null;
      const listKeys = ["accounts", "otherAccounts", "loggedInAccounts", "availableAccounts", "multiAccounts", "switchableAccounts"];
      const activeKeys = ["currentUser", "viewer", "activeAccount", "activeUser", "user"];
      for (let i = 0; f && i < 25; i++, f = f.return) {
        const props = f.memoizedProps;
        inspectSwitchFn(props);
        if (!isXWeb) {
          const store = props?.store || props?.value?.store;
          if (!reduxState && typeof store?.getState === "function") reduxState = store.getState();
        }
        let child = props;
        for (let j = 0; child && typeof child === "object" && j < 3; j++, child = child.children?.props) {
          inspectSwitchFn(child);
          for (const k of activeKeys) {
            if (child[k] && typeof child[k] === "object") mergeAccount(normalizeAccount(child[k], true));
          }
          if (isXWeb && ("handle" in child || "avatar" in child || "avatarUrl" in child) && ("accounts" in child || "onPointerOver" in child)) {
            mergeAccount(normalizeAccount(child, true));
          }
          for (const k of listKeys) if (child[k]) addCollection(child[k]);
          if (Array.isArray(child.users)) addCollection(child.users);
        }
        if (isXWeb) {
          let h = f.memoizedState;
          for (let k = 0; h && k < 15; k++, h = h.next) {
            const s = h.memoizedState;
            if (!s || typeof s !== "object") continue;
            for (const lk of listKeys) if (Array.isArray(s[lk])) addCollection(s[lk]);
          }
        }
      }
      if (!isXWeb && reduxState) {
        const entities = reduxState.entities?.users?.entities || {};
        const activeId = String(reduxState.session?.userId ?? reduxState.session?.user_id ?? reduxState.session?.user?.id_str ?? reduxState.session?.user?.id ?? "").trim();
        if (reduxState.session?.user) mergeAccount(normalizeAccount(reduxState.session.user, true), true);
        else if (activeId) addCollection([activeId], entities, activeId);
        const multi = reduxState.multiAccount;
        for (const col of [multi?.accounts, multi?.users, multi?.userIds, multi?.accountIds]) addCollection(col, entities, activeId);
        if (multi && typeof multi === "object" && !Array.isArray(multi)) {
          for (const [k, v] of Object.entries(multi)) {
            if (/^\d+$/.test(k)) addCollection([typeof v === "object" && v ? { id: k, ...v } : k], entities, activeId);
          }
        }
      }
    } catch {}

    const domActive = activeFromDom(btn);
    if (domActive) {
      const activeEntry = list.find((a) => a.active);
      if (activeEntry) {
        activeEntry.handle ||= domActive.handle;
        activeEntry.name ||= domActive.name;
        activeEntry.avatar ||= domActive.avatar;
      } else {
        mergeAccount(domActive, true);
      }
    }
    if (list.length > 1 && !list.some((a) => a.active)) list[0].active = true;
    for (const acct of list) {
      if (!acct.name) acct.name = acct.handle || acct.id || "";
    }
    return { accounts: list.slice(0, 5), switchFn };
  }

  function rowMatchesTarget(meta, target, allowAvatar) {
    if (target.id && meta.id && meta.id !== target.id) return false;
    if (target.handle && meta.handle && meta.handle.toLowerCase() !== target.handle.toLowerCase()) return false;
    if (target.id && meta.id && meta.id === target.id) return true;
    if (target.handle && meta.handle && meta.handle.toLowerCase() === target.handle.toLowerCase()) return true;
    if (allowAvatar && !meta.id && !meta.handle &&
        normAvatarKey(meta.avatar) === normAvatarKey(target.avatar)) return true;
    return false;
  }

  function clearSwitchWatch() {
    switchObs?.disconnect();
    switchObs = null;
    clearTimeout(switchTimer);
    switchTimer = 0;
    if (switchRaf) { cancelAnimationFrame(switchRaf); switchRaf = 0; }
    root.removeAttribute("data-xm-switching");
    switching = false;
  }

  function executeSwitch(btn, target, switchFn, accounts = []) {
    if (switching || !target || target.active) return;
    switching = true;
    root.setAttribute("data-xm-switching", "");
    const tAv = normAvatarKey(target.avatar);
    const uniqueInAccounts = !!tAv && accounts.filter((a) => normAvatarKey(a.avatar) === tAv).length <= 1;

    const findOpenMenus = () => [...document.querySelectorAll('[data-testid="AccountSwitcher_Container"], [role="menu"]')];
    const tryClick = () => {
      for (const m of findOpenMenus()) {
        const entries = safeAccountRows(m).map((row) => ({ row, meta: extractRowMeta(row) }));
        const allowAvatar = uniqueInAccounts && entries.filter((e) => normAvatarKey(e.meta.avatar) === tAv).length === 1;
        for (const { row, meta } of entries) {
          if (rowMatchesTarget(meta, target, allowAvatar)) {
            row.click();
            clearSwitchWatch();
            return true;
          }
        }
      }
      return false;
    };

    if (tryClick()) return;
    const alreadyOpen = btn.getAttribute("aria-expanded") === "true" || findOpenMenus().some((m) => safeAccountRows(m).length > 0);
    if (!alreadyOpen) {
      try { btn.click(); } catch {}
      if (tryClick()) return;
    }

    switchObs = new MutationObserver(() => { tryClick(); });
    if (document.body) switchObs.observe(document.body, { childList: true, subtree: true });
    switchRaf = requestAnimationFrame(() => {
      switchRaf = 0;
      if (switching) tryClick();
    });
    switchTimer = setTimeout(() => {
      if (!switching) return;
      if (tryClick()) return;
      try {
        if (target.onSelect) target.onSelect(target);
        else if (switchFn) switchFn(target.id || target.handle || target);
      } catch {}
      clearSwitchWatch();
    }, ACCT_SWITCH_TIMEOUT);
  }

  function ensureWheelDom() {
    if (wheelEl && wheelEl.isConnected) return;
    wheelEl = document.createElement("div");
    wheelEl.id = "xm-acct-wheel";
    wheelEl.setAttribute("role", "listbox");
    wheelEl.setAttribute("aria-label", say("acctSwitchLabel") || "Switch account");

    const arc = document.createElement("div");
    arc.className = "xm-acct-arc";
    const trackSvg = document.createElementNS(SVG_NS, "svg");
    trackSvg.setAttribute("class", "xm-acct-track");
    trackSvg.setAttribute("viewBox", "0 0 176 176");
    trackSvg.setAttribute("aria-hidden", "true");
    const trackPath = document.createElementNS(SVG_NS, "path");
    trackPath.setAttribute("d", "M 0 64 A 112 112 0 0 1 112 176");
    trackSvg.append(trackPath);
    arc.append(trackSvg);

    const ringWrap = document.createElement("div");
    ringWrap.className = "xm-acct-focal-ring";
    ringWrap.setAttribute("aria-hidden", "true");
    const ringSvg = document.createElementNS(SVG_NS, "svg");
    ringSvg.setAttribute("viewBox", "0 0 58 58");
    const ringBg = document.createElementNS(SVG_NS, "circle");
    ringBg.setAttribute("class", "xm-acct-ring-bg");
    ringBg.setAttribute("cx", "29");
    ringBg.setAttribute("cy", "29");
    ringBg.setAttribute("r", "26");
    wheelRingFgEl = document.createElementNS(SVG_NS, "circle");
    wheelRingFgEl.setAttribute("class", "xm-acct-ring-fg");
    wheelRingFgEl.setAttribute("cx", "29");
    wheelRingFgEl.setAttribute("cy", "29");
    wheelRingFgEl.setAttribute("r", "26");
    ringSvg.append(ringBg, wheelRingFgEl);
    ringWrap.append(ringSvg);

    wheelBeadsEl = document.createElement("div");
    wheelBeadsEl.className = "xm-acct-beads";

    wheelCapsuleEl = document.createElement("div");
    wheelCapsuleEl.className = "xm-acct-capsule";
    wheelNameEl = document.createElement("div");
    wheelNameEl.className = "xm-acct-name";
    const meta = document.createElement("div");
    meta.className = "xm-acct-meta";
    wheelHandleEl = document.createElement("span");
    wheelHandleEl.className = "xm-acct-handle";
    wheelStatusEl = document.createElement("span");
    wheelStatusEl.className = "xm-acct-status";
    meta.append(wheelHandleEl, wheelStatusEl);
    wheelCapsuleEl.append(wheelNameEl, meta);

    wheelEl.append(arc, ringWrap, wheelBeadsEl, wheelCapsuleEl);
    document.body.append(wheelEl);
  }

  function renderWheel(restartRing = true) {
    if (!wheelOpen || !wheelEl) return;
    const n = wheelAccounts.length;
    const stepDeg = n <= 3 ? 27 : 21;
    const beads = wheelBeadsEl.children;
    for (let i = 0; i < n; i++) {
      const acct = wheelAccounts[i];
      const bead = beads[i];
      if (!bead) continue;
      let rel = i - selectedIdx;
      if (rel > n / 2) rel -= n;
      if (rel < -n / 2) rel += n;
      if (n % 2 === 0 && rel === -n / 2) rel = n / 2;
      const deg = 45 - rel * stepDeg;
      const rad = (deg * Math.PI) / 180;
      const bx = Math.round(ACCT_TRACK_R * Math.cos(rad) * 10) / 10;
      const by = Math.round(ACCT_TRACK_R * Math.sin(rad) * 10) / 10;
      const dist = Math.abs(rel);
      const scale = dist === 0 ? 1.16 : dist === 1 ? 0.92 : 0.78;
      const opacity = dist === 0 ? 1 : dist === 1 ? 0.88 : 0.62;
      bead.style.setProperty("--xm-bx", `${bx}px`);
      bead.style.setProperty("--xm-by", `${by}px`);
      bead.style.setProperty("--xm-bs", String(scale));
      bead.style.setProperty("--xm-bo", String(opacity));
      bead.style.zIndex = String(10 - Math.round(dist));
      bead.toggleAttribute("data-xm-acct-focal", dist === 0);
      bead.toggleAttribute("data-xm-acct-active", !!acct.active);
      bead.setAttribute("aria-selected", String(dist === 0));
    }
    const focused = wheelAccounts[selectedIdx];
    wheelEl.dataset.xmAcctSelected = String(selectedIdx);
    wheelEl.dataset.xmAcctHandle = focused.handle || "";
    wheelEl.toggleAttribute("data-xm-acct-same", !!focused.active);
    wheelNameEl.textContent = focused.name || (focused.handle ? `@${focused.handle}` : "");
    wheelHandleEl.textContent = focused.handle ? `@${focused.handle}` : "";
    wheelStatusEl.textContent = say(focused.active ? "acctCurrent" : "acctSwitching");
    if (restartRing && wheelRingFgEl) {
      wheelRingFgEl.style.animation = "none";
      wheelRingFgEl.getBoundingClientRect();
      wheelRingFgEl.style.animation = "";
    }
  }

  function armCommitTimer() {
    clearTimeout(commitTimer);
    commitTimer = setTimeout(() => {
      commitTimer = 0;
      if (!wheelOpen) return;
      const target = wheelAccounts[selectedIdx];
      if (!target || target.active) closeWheel();
      else commitAccount(selectedIdx);
    }, ACCT_COMMIT_MS);
  }

  function commitAccount(idx) {
    if (!wheelOpen) return;
    const btn = wheelBtn;
    const accounts = wheelAccounts.slice();
    const target = accounts[idx];
    const fn = wheelSwitchFn;
    closeWheel();
    if (!target || target.active || !btn) return;
    executeSwitch(btn, target, fn, accounts);
  }

  function inHotzone(x, y) {
    const inRect = (rect, pad) =>
      !!rect && x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad;
    if (inRect(wheelBtn?.getBoundingClientRect(), 16)) return true;
    if (inRect(wheelCapsuleEl?.getBoundingClientRect(), 18)) return true;
    const dy = innerHeight - y;
    return x >= -8 && dy >= -8 && Math.hypot(Math.max(0, x), Math.max(0, dy)) <= ACCT_HOTZONE_R;
  }

  function onAcctPointerMove(e) {
    if (wheelOpen && !inHotzone(e.clientX, e.clientY)) closeWheel();
  }

  function onAcctPointerDown(e) {
    if (!wheelOpen || !e.target?.closest) return;
    if (!e.target.closest("#xm-acct-wheel") && !(wheelBtn && wheelBtn.contains(e.target))) closeWheel();
  }

  function onAcctKeyDown(e) {
    if (!wheelOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeWheel();
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopImmediatePropagation();
      commitAccount(selectedIdx);
    }
  }

  function openWheel(btn, accounts, switchFn) {
    wheelBtn = btn;
    wheelAccounts = accounts;
    wheelSwitchFn = switchFn;
    selectedIdx = Math.max(0, accounts.findIndex((a) => a.active));
    wheelAccum = 0;
    wheelOpen = true;
    ensureWheelDom();
    wheelEl.setAttribute("aria-label", say("acctSwitchLabel") || "Switch account");
    const frag = document.createDocumentFragment();
    accounts.forEach((acct, idx) => {
      if (acct.avatar) warmAvatarUrl(acct.avatar);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "xm-acct-bead";
      b.setAttribute("role", "option");
      b.dataset.xmAcctIdx = String(idx);
      if (acct.handle) b.dataset.xmAcctHandle = acct.handle;
      b.setAttribute("aria-label", acct.handle ? `${acct.name} (@${acct.handle})` : acct.name);
      if (acct.avatar) {
        const img = document.createElement("img");
        img.src = acct.avatar;
        img.alt = "";
        img.loading = "eager";
        img.decoding = "sync";
        b.append(img);
      } else {
        const fallback = document.createElement("span");
        fallback.className = "xm-acct-initial";
        fallback.textContent = (acct.name || acct.handle || "?").slice(0, 1).toUpperCase();
        b.append(fallback);
      }
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        commitAccount(idx);
      });
      frag.append(b);
    });
    wheelBeadsEl.replaceChildren(frag);
    renderWheel(true);
    addEventListener("pointermove", onAcctPointerMove, { capture: true, passive: true });
    addEventListener("pointerdown", onAcctPointerDown, { capture: true, passive: true });
    addEventListener("keydown", onAcctKeyDown, true);
    root.addEventListener("pointerleave", closeWheel, { passive: true });
    addEventListener("blur", closeWheel);
  }

  function closeWheel() {
    clearTimeout(commitTimer);
    commitTimer = 0;
    wheelAccum = 0;
    if (!wheelOpen && !wheelEl) return;
    wheelOpen = false;
    wheelAccounts = [];
    wheelBtn = null;
    wheelSwitchFn = null;
    removeEventListener("pointermove", onAcctPointerMove, true);
    removeEventListener("pointerdown", onAcctPointerDown, true);
    removeEventListener("keydown", onAcctKeyDown, true);
    root.removeEventListener("pointerleave", closeWheel);
    removeEventListener("blur", closeWheel);
    wheelEl?.remove();
    wheelEl = null;
    wheelBeadsEl = wheelNameEl = wheelHandleEl = wheelStatusEl = wheelCapsuleEl = wheelRingFgEl = null;
  }

  function onAcctWheel(e) {
    if (e.ctrlKey || !active || !root.hasAttribute("data-xm-on") || !root.hasAttribute("data-xm-ready")) return;
    if (window.__xmCommon.hasDialog()) return;
    const t = e.target;
    if (!t?.closest) return;
    const onWheel = wheelOpen && (!!t.closest("#xm-acct-wheel") || (wheelBtn && wheelBtn.contains(t)) || inHotzone(e.clientX, e.clientY));
    let btn = wheelOpen ? wheelBtn : null;
    if (!onWheel) {
      const sel = root.dataset.xmUi === "x-web" ? XWEB_ACCT_BTN : CLIENT_ACCT_BTN;
      btn = t.closest(sel);
      if (!btn) return;
    }
    if (!btn || !btn.isConnected) btn = findAccountBtn();
    if (!btn) return;

    if (!wheelOpen) {
      const { accounts, switchFn } = discoverAccounts(btn);
      if (accounts.length <= 1) return;
      openWheel(btn, accounts, switchFn);
    }

    if (e.cancelable) e.preventDefault();
    e.stopImmediatePropagation();

    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 120 : 1;
    const dx = e.deltaX * unit;
    const dy = e.deltaY * unit;
    const delta = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
    if (!delta) return;

    if (wheelAccum && Math.sign(delta) !== Math.sign(wheelAccum)) wheelAccum = 0;
    let step = 0;
    if (Math.abs(delta) >= ACCT_STEP_PX) {
      step = Math.sign(delta);
      wheelAccum = 0;
    } else {
      wheelAccum += delta;
      if (Math.abs(wheelAccum) >= ACCT_STEP_PX) {
        step = Math.sign(wheelAccum);
        wheelAccum = 0;
      }
    }
    const n = wheelAccounts.length;
    if (step && n > 1) {
      selectedIdx = ((selectedIdx + step) % n + n) % n;
      renderWheel(true);
    }
    armCommitTimer();
  }

  function armAcctWheel() {
    if (acctWheelArmed) return;
    acctWheelArmed = true;
    addEventListener("wheel", onAcctWheel, { capture: true, passive: false });
  }

  function teardownAcctWheel() {
    closeWheel();
    clearSwitchWatch();
    if (acctWheelArmed) {
      acctWheelArmed = false;
      removeEventListener("wheel", onAcctWheel, true);
    }
  }

  // Arm at home() creation (before overlay.js registers its wheel capture) so
  // multi-account avatar wheel beats sideways board scroll on the very first notch.
  armAcctWheel();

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
