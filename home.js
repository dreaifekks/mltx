// Both home layouts share the first paint, the account menu's image cache,
// the bottom-left Hover Peek, and the Zuma 1/4-circle account turntable.
window.__xmCommon.home = (pickColumns) => {
  const common = window.__xmCommon;
  const root = document.documentElement;
  const xWeb = root.dataset.xmUi === "x-web";
  const SURFACE_KEY = "xm-surface";
  const AVATAR_KEY = "xm-avatars";
  const ROSTER_KEY = "xm-acct-roster";
  const AVATAR_SIZE_RE = /_(?:normal|bigger|x96|reasonably_small|mini)(?=\.[a-z0-9]+(?:$|\?))/i;
  const ROSTER_BAD_PARAM_RE = /(?:token|auth|cookie|session|secret|key|code|sig)/i;
  const XWEB_ACCT_BTN =
    '[data-xm-rail] button[aria-haspopup="menu"]:not(nav *):has(.x-avatar), ' +
    '[data-xm-rail] [data-slot="xds-menu-trigger"]:not(nav *):has(.x-avatar), ' +
    '[data-app-frame] button[aria-haspopup="menu"]:not(nav *):has(.x-avatar), ' +
    '[data-app-frame] [data-slot="xds-menu-trigger"]:not(nav *):has(.x-avatar)';
  const CLIENT_ACCT_BTN = '[data-testid="SideNav_AccountSwitcher_Button"]';
  const warmAvatars = new Map();
  const knownAccounts = new Map();
  let roster = [];
  let rosterRaw;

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

  const acctBtnSelector = () => (root.dataset.xmUi === "x-web" ? XWEB_ACCT_BTN : CLIENT_ACCT_BTN);
  const findAccountBtn = () => document.querySelector(acctBtnSelector());

  function cleanHandle(raw) {
    if (typeof raw !== "string") return "";
    const s = raw.trim().replace(/^@+/, "");
    return /^[A-Za-z0-9_]{1,32}$/.test(s) ? s : "";
  }

  function cleanId(raw) {
    if (typeof raw !== "string" && typeof raw !== "number") return "";
    const s = String(raw).trim();
    return /^[A-Za-z0-9_-]{1,40}$/.test(s) ? s : "";
  }

  function cleanName(raw) {
    if (typeof raw !== "string") return "";
    return raw.replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 60);
  }

  function imgSrcOf(img) {
    if (!img) return "";
    if (img.currentSrc) return img.currentSrc;
    const attr = img.getAttribute("src")?.trim();
    return attr ? img.src : "";
  }

  function safeAvatar(raw) {
    if (!raw || typeof raw !== "string") return "";
    const s = raw.trim();
    if (!s) return "";
    if (s.startsWith("data:image/")) return s;
    try {
      const u = new URL(s, location.origin);
      if (u.username || u.password) return "";
      if (u.origin === "https://pbs.twimg.com" && u.pathname.startsWith("/profile_images/")) return u.href;
      if ((u.origin === "https://abs.twimg.com" || u.origin === location.origin) &&
          /\.(?:png|jpe?g|webp|gif|avif|svg)$/i.test(u.pathname)) return u.href;
    } catch {}
    return "";
  }

  function safeRosterAvatar(raw) {
    if (!raw || typeof raw !== "string" || raw.trim().startsWith("data:")) return "";
    const safe = safeAvatar(raw);
    if (!safe) return "";
    try {
      const u = new URL(safe);
      u.hash = "";
      for (const [k] of u.searchParams) {
        if (ROSTER_BAD_PARAM_RE.test(k)) return "";
      }
      return u.href;
    } catch {}
    return "";
  }

  function normAvatarKey(raw) {
    const url = safeAvatar(raw);
    return url ? url.replace(AVATAR_SIZE_RE, "") : "";
  }

  // The switcher picks a different size for each pixel density. Keep the decoded
  // images here, but only the original URLs across a reload or account switch.
  function warmAvatarUrl(raw) {
    const safe = safeAvatar(raw);
    if (!safe) return;
    const urls = [safe];
    if (AVATAR_SIZE_RE.test(safe)) {
      for (const suffix of ["_normal", "_x96", "_reasonably_small", "_bigger"]) urls.push(safe.replace(AVATAR_SIZE_RE, suffix));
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

  function findDecodedAvatar(url) {
    const exact = warmAvatars.get(url);
    if (exact && exact.complete && exact.naturalWidth > 0) return exact;
    const key = normAvatarKey(url);
    if (!key) return null;
    for (const [k, im] of warmAvatars) {
      if (im.complete && im.naturalWidth > 0 && normAvatarKey(k) === key) return im;
    }
    return null;
  }

  function makeAvatarImg(raw) {
    const url = safeAvatar(raw);
    if (!url) return null;
    warmAvatarUrl(url);
    const cached = findDecodedAvatar(url);
    let img;
    if (cached) {
      img = cached.cloneNode(false);
      img.alt = "";
      img.loading = "eager";
      img.decoding = "sync";
      if (cached.src !== url) {
        const exact = warmAvatars.get(url);
        if (exact) {
          exact.decode().then(() => {
            if (img.isConnected && exact.naturalWidth > 0) img.src = url;
          }).catch(() => {});
        }
      }
    } else {
      img = document.createElement("img");
      img.alt = "";
      img.loading = "eager";
      img.decoding = "sync";
      img.src = url;
    }
    return img;
  }

  function fillAvatarBox(box, acct) {
    const initial = () => {
      const span = document.createElement("span");
      span.className = "xm-acct-initial";
      span.textContent = (acct.name || acct.handle || "?").slice(0, 1).toUpperCase();
      return span;
    };
    const img = acct.avatar ? makeAvatarImg(acct.avatar) : null;
    if (!img) {
      box.append(initial());
      return;
    }
    const readyNow = img.complete && img.naturalWidth > 0;
    let fallback = readyNow ? null : initial();
    img.addEventListener("error", () => {
      if (!fallback || !fallback.isConnected) {
        fallback = initial();
        box.append(fallback);
      }
      img.remove();
    }, { once: true });
    if (fallback) {
      box.append(fallback, img);
      img.addEventListener("load", () => fallback?.remove(), { once: true });
    } else {
      box.append(img);
    }
  }

  function cacheKnownAccount(meta) {
    const avatar = safeAvatar(meta?.avatar);
    if (!meta || (!meta.handle && !avatar && !meta.id)) return;
    const idKeys = [];
    if (meta.handle) idKeys.push("h:" + meta.handle.toLowerCase());
    if (meta.id) idKeys.push("i:" + meta.id);
    const merged = { id: meta.id || "", handle: meta.handle || "", name: meta.name || "", avatar };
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

  function sanitizeRosterEntry(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = cleanId(raw.id);
    const handle = cleanHandle(raw.handle);
    if (!id && !handle) return null;
    const name = cleanName(raw.name);
    const avatar = safeRosterAvatar(raw.avatar);
    return { id, handle, name, avatar };
  }

  function mergeRosterEntries(base, incoming) {
    const out = base.map((e) => ({ ...e }));
    for (const raw of incoming) {
      const entry = sanitizeRosterEntry(raw);
      if (!entry) continue;
      const dup = out.find((e) =>
        (entry.id && e.id && e.id === entry.id) ||
        (entry.handle && e.handle && e.handle.toLowerCase() === entry.handle.toLowerCase()));
      if (dup) {
        if (entry.id) dup.id = entry.id;
        if (entry.handle) dup.handle = entry.handle;
        if (entry.name) dup.name = entry.name;
        if (entry.avatar) dup.avatar = entry.avatar;
      } else if (out.length < 5) {
        out.push(entry);
      }
    }
    return out;
  }

  function syncRosterFromStorage() {
    try {
      const rawStr = localStorage.getItem(ROSTER_KEY);
      if (rawStr === rosterRaw) return;
      rosterRaw = rawStr;
      if (!rawStr) {
        roster = [];
        return;
      }
      const parsed = JSON.parse(rawStr);
      roster = Array.isArray(parsed) ? mergeRosterEntries([], parsed) : [];
      for (const entry of roster) {
        cacheKnownAccount(entry);
        if (entry.avatar) warmAvatarUrl(entry.avatar);
      }
    } catch {}
  }

  function saveRoster(entries, replace = false) {
    syncRosterFromStorage();
    const prevRoster = replace ? roster : null;
    const next = mergeRosterEntries(replace ? [] : roster, entries);
    if (prevRoster?.length) {
      for (const entry of next) {
        if (entry.avatar) continue;
        const prev = prevRoster.find((e) =>
          (entry.id && e.id && e.id === entry.id) ||
          (entry.handle && e.handle && e.handle.toLowerCase() === entry.handle.toLowerCase()));
        if (prev?.avatar) entry.avatar = prev.avatar;
      }
    }
    if (!next.length && !replace) return;
    roster = next;
    for (const entry of roster) {
      cacheKnownAccount(entry);
      if (entry.avatar) warmAvatarUrl(entry.avatar);
    }
    try {
      const text = JSON.stringify(roster);
      if (text !== rosterRaw) {
        localStorage.setItem(ROSTER_KEY, text);
        rosterRaw = text;
      }
    } catch {}
  }

  function rawAvatarOf(raw) {
    if (!raw || typeof raw !== "object") return "";
    const u = (raw.user && typeof raw.user === "object") ? raw.user
      : (raw.account && typeof raw.account === "object") ? raw.account
        : (raw.profile && typeof raw.profile === "object") ? raw.profile : raw;
    return safeAvatar(
      raw.avatarUrl ?? raw.avatar_url ?? raw.avatar ?? raw.profile_image_url_https ?? raw.profileImageUrl ??
      u.avatarUrl ?? u.avatar_url ?? u.avatar ?? u.profile_image_url_https ?? u.profileImageUrl ?? u.legacy?.profile_image_url_https,
    );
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
    let avatar = rawAvatarOf(raw);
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

  function reconcileRoster(list, btn, { sawCollection, collectionCount, collectionHasRawAvatar }) {
    syncRosterFromStorage();
    const domImg = btn.querySelector('.x-avatar img, [data-testid^="UserAvatar"] img, img');
    const btnImgLoaded = Boolean(domImg && safeAvatar(imgSrcOf(domImg)) && domImg.complete && domImg.naturalWidth > 0);
    const authoritativeSingle = sawCollection && collectionCount === 1 && collectionHasRawAvatar && btnImgLoaded;
    const matchesRoster = (r, a) =>
      (Boolean(r.id && a.id) && r.id === a.id) ||
      (Boolean(r.handle && a.handle) && r.handle.toLowerCase() === a.handle.toLowerCase());

    if (list.length < 2 && roster.length >= 2 && !authoritativeSingle) {
      const cur = list.find((a) => a.active) || list[0];
      if (cur && roster.some((r) => matchesRoster(r, cur))) {
        const restored = roster.map((r) => (matchesRoster(r, cur)
          ? {
              id: cur.id || r.id,
              handle: cur.handle || r.handle,
              name: cur.name || r.name,
              avatar: cur.avatar || r.avatar,
              active: true,
              onSelect: cur.onSelect || null,
            }
          : { id: r.id, handle: r.handle, name: r.name, avatar: r.avatar, active: false, onSelect: null }));
        list.length = 0;
        for (const item of restored.slice(0, 5)) list.push(item);
      }
    }

    if (list.length > 1 && !list.some((a) => a.active)) list[0].active = true;
    const finalList = list.slice(0, 5);
    for (const acct of finalList) {
      if (!acct.name) acct.name = acct.handle || acct.id || "";
      cacheKnownAccount(acct);
      if (acct.avatar) warmAvatarUrl(acct.avatar);
    }

    const inRoster = finalList.length === 1 && roster.some((r) => matchesRoster(r, finalList[0]));
    if (authoritativeSingle || (sawCollection && collectionCount >= 2)) {
      saveRoster(finalList, true);
    } else if (finalList.length >= 2 || inRoster) {
      saveRoster(finalList, false);
    } else if (finalList.length === 1 && (finalList[0].id || finalList[0].handle) &&
               (!roster.length || (sawCollection && collectionCount === 1))) {
      saveRoster(finalList, true);
    }
    return finalList;
  }

  // Preload cached roster avatars into decoded off-DOM Image instances on startup.
  syncRosterFromStorage();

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

  // ---- Bottom-left avatar Hover Peek (layered crescent buds behind main avatar) ----
  let peekEl = null, peekBtn = null, peekRemoveTimer = 0, peekArmed = false;

  function measureAvatarCircle(btn) {
    const img = btn.querySelector('.x-avatar img, [data-testid^="UserAvatar"] img, img');
    const box = btn.querySelector('.x-avatar, [data-testid^="UserAvatar"]');
    const ir = img?.getBoundingClientRect();
    const br = box?.getBoundingClientRect();
    const r = (ir && ir.width > 4 && ir.height > 4) ? ir
      : (br && br.width > 4 && br.height > 4 && Math.abs(br.width - br.height) <= 8) ? br
        : btn.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return null;
    const size = Math.min(r.width, r.height, 48);
    const cx = Math.round((r.left + size / 2) * 10) / 10;
    const cy = Math.round((r.top + r.height / 2) * 10) / 10;
    const avR = Math.round(Math.max(14, Math.min(24, size / 2)) * 10) / 10;
    return { cx, cy, avR };
  }

  function hidePeek(immediate = false) {
    peekBtn = null;
    clearTimeout(peekRemoveTimer);
    peekRemoveTimer = 0;
    if (!peekEl) return;
    peekEl.removeAttribute("data-xm-peek-open");
    if (immediate || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      peekEl.remove();
      peekEl = null;
      return;
    }
    peekRemoveTimer = setTimeout(() => {
      peekRemoveTimer = 0;
      if (!peekBtn && peekEl) {
        peekEl.remove();
        peekEl = null;
      }
    }, 260);
  }

  function showPeek(btn) {
    if (!active || !root.hasAttribute("data-xm-on") || !root.hasAttribute("data-xm-ready")) return;
    if (wheel.isOpen() || root.hasAttribute("data-xm-wheel-open") || root.hasAttribute("data-xm-switching") ||
        common.hasDialog() || wheel.isMenuOpen(btn)) return;
    const { accounts } = wheel.discover(btn);
    if (accounts.length <= 1) return hidePeek(true);
    const activeIdx = Math.max(0, accounts.findIndex((a) => a.active));
    const secondary = [];
    for (let k = 1; k <= Math.min(2, accounts.length - 1); k++) {
      const cand = accounts[(activeIdx + k) % accounts.length];
      if (cand && !cand.active) secondary.push(cand);
    }
    if (!secondary.length) return hidePeek(true);
    const geo = measureAvatarCircle(btn);
    if (!geo || !document.body) return;

    clearTimeout(peekRemoveTimer);
    peekRemoveTimer = 0;
    const fresh = !peekEl || !peekEl.isConnected;
    if (fresh) {
      peekEl = document.createElement("div");
      peekEl.id = "xm-acct-peek";
      peekEl.setAttribute("aria-hidden", "true");
      document.body.append(peekEl);
    }
    peekEl.style.setProperty("--xm-peek-x", `${geo.cx}px`);
    peekEl.style.setProperty("--xm-peek-y", `${geo.cy}px`);
    peekEl.style.setProperty("--xm-av-r", `${geo.avR}px`);

    const sig = secondary.map((a) => `${a.id}|${a.handle}|${a.avatar}`).join(";");
    if (fresh || peekEl.dataset.xmPeekSig !== sig) {
      peekEl.dataset.xmPeekSig = sig;
      const frag = document.createDocumentFragment();
      secondary.forEach((acct, idx) => {
        const item = document.createElement("div");
        item.className = "xm-acct-peek-item";
        item.dataset.xmPeekIdx = String(idx);
        if (acct.handle) item.dataset.xmAcctHandle = acct.handle;
        fillAvatarBox(item, acct);
        frag.append(item);
      });
      peekEl.replaceChildren(frag);
    }
    peekBtn = btn;
    if (!peekEl.hasAttribute("data-xm-peek-open")) {
      void peekEl.offsetWidth;
      peekEl.setAttribute("data-xm-peek-open", "");
    }
  }

  function onPeekPointerOver(e) {
    if (e.pointerType === "touch" || !active || !root.hasAttribute("data-xm-on") || !root.hasAttribute("data-xm-ready")) return;
    const btn = e.target?.closest?.(acctBtnSelector());
    if (!btn) return;
    if (e.relatedTarget && btn.contains(e.relatedTarget)) return;
    showPeek(btn);
  }

  function onPeekPointerOut(e) {
    if (!peekBtn) return;
    const btn = e.target?.closest?.(acctBtnSelector());
    if (!btn || btn !== peekBtn) return;
    if (e.relatedTarget && btn.contains(e.relatedTarget)) return;
    hidePeek(false);
  }

  function onPeekPointerDown(e) {
    if (!peekBtn || e.__xmSynthetic) return;
    if (e.target?.closest?.(acctBtnSelector())) hidePeek(true);
  }

  function onPeekLeave() { hidePeek(false); }

  function armPeek() {
    if (peekArmed) return;
    peekArmed = true;
    addEventListener("pointerover", onPeekPointerOver, { capture: true, passive: true });
    addEventListener("pointerout", onPeekPointerOut, { capture: true, passive: true });
    addEventListener("pointerdown", onPeekPointerDown, { capture: true, passive: true });
    root.addEventListener("pointerleave", onPeekLeave, { passive: true });
    addEventListener("blur", onPeekLeave);
  }

  function destroyPeek() {
    hidePeek(true);
    if (!peekArmed) return;
    peekArmed = false;
    removeEventListener("pointerover", onPeekPointerOver, true);
    removeEventListener("pointerout", onPeekPointerOut, true);
    removeEventListener("pointerdown", onPeekPointerDown, true);
    root.removeEventListener("pointerleave", onPeekLeave);
    removeEventListener("blur", onPeekLeave);
  }

  const wheel = window.__xmCommon.accountWheel({
    isActive: () => active,
    setAttr,
    acctBtnSelector,
    findAccountBtn,
    cleanHandle,
    imgSrcOf,
    safeAvatar,
    normAvatarKey,
    cacheKnownAccount,
    rawAvatarOf,
    normalizeAccount,
    syncRoster: syncRosterFromStorage,
    reconcileRoster,
    saveRoster,
    fillAvatarBox,
    onOpenWheel: () => hidePeek(true),
  });

  function syncAccounts(btn = findAccountBtn()) {
    if (!btn || !btn.isConnected) return;
    wheel.discover(btn);
  }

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
          const src = imgSrcOf(img);
          if (src) urls.add(src);
          if (!xWeb) continue;
          const ready = (img.complete && img.naturalWidth) || (src && warmAvatars.get(src)?.naturalWidth);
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
    hidePeek(true);
    wheel.close(true);
    setAttr("data-xm-ready", null);
  }

  function stop() {
    if (!active) return;
    active = false;
    dimensions = "";
    hidePeek(true);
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
    destroyPeek();
    wheel.destroy();
  }

  // Arm at home() creation (before overlay.js registers its wheel capture) so
  // multi-account avatar wheel beats sideways board scroll on the very first notch.
  wheel.arm();
  armPeek();

  function ready() {
    setAttr("data-xm-ready", "");
    dimensions = "";
    // The SVGs are only needed while loading. Avoid inheriting them on every card.
    const style = sheet.cssRules[0].style;
    style.removeProperty("--xm-skel-cards");
    style.removeProperty("--xm-skel-fill");
    if (document.body) observer.observe(document.body, { childList: true, subtree: true });
  }

  return { start, ready, unready, stop, destroy, setAttr, setVar, sampleSurface, rememberAvatars, syncAccounts,
    promoteCellMedia, isHome, onOverlay, OVERLAY_ROUTE, MEDIA_OVERLAY };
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
