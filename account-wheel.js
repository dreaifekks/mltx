// Shared bottom-left Zuma 1/4-circle endless account turntable for both x-web and client-web.
(() => {
  const common = window.__xmCommon;
  if (!common || common.accountWheel) return;

  const ACCT_COMMIT_MS = 1100;
  const ACCT_STEP_PX = 44;
  const ACCT_HOTZONE_R = 204;
  const ACCT_POCKET_R = 54;
  const ACCT_SNAP_MS = 160;
  const ACCT_SWITCH_TIMEOUT = 1150;
  const ACCT_LATE_MENU_MS = 750;
  const ACCT_DISMISS_TIMEOUT = 260;

  const XWEB_ACCT_BTN =
    '[data-xm-rail] button[aria-haspopup="menu"]:not(nav *):has(.x-avatar), ' +
    '[data-xm-rail] [data-slot="xds-menu-trigger"]:not(nav *):has(.x-avatar), ' +
    '[data-app-frame] button[aria-haspopup="menu"]:not(nav *):has(.x-avatar), ' +
    '[data-app-frame] [data-slot="xds-menu-trigger"]:not(nav *):has(.x-avatar)';
  const CLIENT_ACCT_BTN = '[data-testid="SideNav_AccountSwitcher_Button"]';
  const NAV_RESERVED = new Set(["home", "explore", "notifications", "messages", "search", "settings", "compose", "i", "jobs", "grok"]);
  const AVATAR_SIZE_RE = /_(?:normal|bigger|x96|reasonably_small|mini)(?=\.[a-z0-9]+(?:$|\?))/i;
  const DANGEROUS_HREF_RE = /\/(?:logout|login|i\/flow\/)/i;
  const DANGEROUS_TESTID_RE = /logout|addaccount/i;
  const ROW_SELECTOR = 'button, [role="menuitem"], [role="menuitemradio"], [role="option"], [data-testid="UserCell"], a[href]';
  const MENU_CORE_SEL =
    '[data-testid="AccountSwitcher_Container"], ' +
    '#layers [data-testid="HoverCard"]:has([data-testid="AccountSwitcher_Container"], [data-testid="UserCell"]), ' +
    '[role="menu"], ' +
    '[data-slot="xds-menu-content"], ' +
    '[data-slot="xds-popover-content"]';
  const MENU_PORTAL_SEL =
    '[data-radix-popper-content-wrapper], [data-floating-ui-portal]';
  const SVG_NS = "http://www.w3.org/2000/svg";

  common.accountWheel = ({ isActive, setAttr, warmAvatarUrl }) => {
    const root = document.documentElement;
    const knownAccounts = new Map();

    let armed = false, wheelOpen = false, wheelSnapping = false;
    let wheelEl = null, wheelBeadsEl = null, wheelCapsuleEl = null, wheelRingFgEl = null;
    let wheelNameEl = null, wheelHandleEl = null, wheelStatusEl = null;
    let wheelGuideLineEl = null, wheelGuideArrowEl = null;
    let wheelBtn = null, wheelAccounts = [], wheelSwitchFn = null;
    let selectedIdx = 0, wheelAccum = 0, commitTimer = 0, staggerTimer = 0, snapTimer = 0;
    let originX = 34, originY = 34, pullArmed = false, lastPtrDist = Infinity;
    let switching = false, switchBtn = null, switchObs = null, switchTimer = 0, lateMenuTimer = 0;
    let dismissTimer = 0, dismissRetryTimer = 0;
    let internalBtnClick = false, suppressBtnUntil = 0;

    const say = (key) => window.__xmI18n?.t(common.settings().lang, key) || "";
    const acctBtnSelector = () => (root.dataset.xmUi === "x-web" ? XWEB_ACCT_BTN : CLIENT_ACCT_BTN);
    const findAccountBtn = () => document.querySelector(acctBtnSelector());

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
      if (typeof common.fiberOf === "function") return common.fiberOf(el);
      const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
      return key ? el[key] : null;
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
        if (!el.matches('[data-testid="UserCell"]') &&
            !el.querySelector('.x-avatar, [data-testid^="UserAvatar"], [data-testid="UserCell"], img')) {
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
      if (!node) return;
      const menus = [];
      if (node.matches?.(MENU_CORE_SEL)) menus.push(node);
      const parentMenu = node.closest?.(MENU_CORE_SEL);
      if (parentMenu && !menus.includes(parentMenu)) menus.push(parentMenu);
      for (const m of node.querySelectorAll?.(MENU_CORE_SEL) || []) if (!menus.includes(m)) menus.push(m);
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

    function isAccountLikeMenu(el) {
      if (!el) return false;
      if (el.matches?.('[data-testid="AccountSwitcher_Container"]')) return true;
      if (el.querySelector?.('[data-testid="AccountSwitcher_Container"], [data-testid="AccountSwitcher_Logout_Button"], [data-testid="AccountSwitcher_AddAccount_Button"], a[href*="/logout"], a[href*="/i/flow/login"]')) {
        return true;
      }
      return safeAccountRows(el).length > 0;
    }

    function findOpenMenus() {
      const found = [];
      for (const el of document.querySelectorAll(MENU_CORE_SEL)) {
        if (el.hasAttribute("hidden") || el.hasAttribute("data-xm-menu-suppressed")) continue;
        found.push(el);
      }
      for (const portal of document.querySelectorAll(MENU_PORTAL_SEL)) {
        if (portal.hasAttribute("hidden") || portal.hasAttribute("data-xm-menu-suppressed")) continue;
        if (found.some((m) => portal.contains(m) || m.contains(portal))) continue;
        if (portal.querySelector('[role="menuitem"], [role="menuitemradio"], [data-testid="UserCell"], .x-avatar')) {
          found.push(portal);
        }
      }
      return found.filter((el) => !found.some((other) => other !== el && el.contains(other)));
    }

    function findOpenAccountMenus() {
      return findOpenMenus().filter(isAccountLikeMenu);
    }

    function isNativeMenuOpen(btn) {
      if (findOpenAccountMenus().length > 0) return true;
      if (btn?.isConnected && (btn.getAttribute("aria-expanded") === "true" || btn.dataset?.state === "open")) {
        return findOpenMenus().length > 0;
      }
      return false;
    }

    function internalClick(el) {
      if (!el) return;
      internalBtnClick = true;
      common._internalClick = true;
      try { el.click(); } catch {} finally {
        common._internalClick = false;
        internalBtnClick = false;
      }
    }

    function sendSyntheticEscape(target) {
      const host = target && target.isConnected ? target : (document.activeElement || document.body || document);
      for (const type of ["keydown", "keyup"]) {
        const ev = new KeyboardEvent(type, {
          key: "Escape",
          code: "Escape",
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true,
        });
        ev.__xmSynthetic = true;
        try { host.dispatchEvent(ev); } catch {}
      }
      const mask = document.querySelector('#layers [data-testid="mask"]');
      if (mask) internalClick(mask);
      else if (document.body) {
        for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
          const ev = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: 1, clientY: 1 });
          ev.__xmSynthetic = true;
          try { document.body.dispatchEvent(ev); } catch {}
        }
      }
    }

    function clearSwitchWatch() {
      switchObs?.disconnect();
      switchObs = null;
      clearTimeout(switchTimer);
      switchTimer = 0;
      clearTimeout(lateMenuTimer);
      lateMenuTimer = 0;
      clearTimeout(dismissTimer);
      dismissTimer = 0;
      clearTimeout(dismissRetryTimer);
      dismissRetryTimer = 0;
      switchBtn = null;
      setAttr("data-xm-switching", null);
      switching = false;
    }

    function settleNativeMenuClose(btn, forceDismissNow = false, watchLateMount = false) {
      switchObs?.disconnect();
      switchObs = null;
      clearTimeout(switchTimer);
      switchTimer = 0;
      clearTimeout(lateMenuTimer);
      lateMenuTimer = 0;
      clearTimeout(dismissTimer);
      clearTimeout(dismissRetryTimer);

      const hasMountedMenu = () => findOpenAccountMenus().length > 0;
      const expanded = () => Boolean(btn?.isConnected && (btn.getAttribute("aria-expanded") === "true" || btn.dataset?.state === "open"));
      if (!hasMountedMenu()) {
        if (!watchLateMount && !expanded()) {
          clearSwitchWatch();
          return;
        }
        if (watchLateMount) {
          switchObs = new MutationObserver(() => {
            if (hasMountedMenu()) settleNativeMenuClose(btn, true, false);
          });
          if (document.body) switchObs.observe(document.body, { childList: true, subtree: true });
          lateMenuTimer = setTimeout(() => {
            lateMenuTimer = 0;
            if (!switching) return;
            if (hasMountedMenu()) settleNativeMenuClose(btn, true, false);
            else {
              if (expanded()) sendSyntheticEscape(btn);
              clearSwitchWatch();
            }
          }, ACCT_LATE_MENU_MS);
          return;
        }
      }

      if (forceDismissNow) {
        const menus = findOpenAccountMenus();
        sendSyntheticEscape(menus[0] || findOpenMenus()[0] || btn);
      }

      const stillOpen = () => isNativeMenuOpen(btn) ||
        Boolean(btn?.isConnected && (btn.getAttribute("aria-expanded") === "true" || btn.dataset?.state === "open"));

      if (!stillOpen()) {
        clearSwitchWatch();
        return;
      }

      switchObs = new MutationObserver(() => {
        if (!stillOpen()) clearSwitchWatch();
      });
      if (document.body) switchObs.observe(document.body, { childList: true, subtree: true });
      if (btn?.isConnected) {
        switchObs.observe(btn, { attributes: true, attributeFilter: ["aria-expanded", "data-state"] });
      }

      dismissRetryTimer = setTimeout(() => {
        dismissRetryTimer = 0;
        if (!switching) return;
        if (!stillOpen()) {
          clearSwitchWatch();
          return;
        }
        const menus = findOpenAccountMenus();
        sendSyntheticEscape(menus[0] || findOpenMenus()[0] || btn);
        if (menus.length > 0 && stillOpen() && expanded()) {
          internalClick(btn);
        }
        if (!stillOpen()) clearSwitchWatch();
      }, forceDismissNow ? 90 : 36);

      dismissTimer = setTimeout(() => {
        dismissTimer = 0;
        if (!switching) return;
        for (const m of findOpenAccountMenus()) {
          if (!m.matches(MENU_PORTAL_SEL)) m.setAttribute("data-xm-menu-suppressed", "");
          else {
            for (const child of m.children) child.setAttribute("data-xm-menu-suppressed", "");
          }
        }
        clearSwitchWatch();
      }, ACCT_DISMISS_TIMEOUT);
    }

    function executeSwitch(btn, target, switchFn, accounts = []) {
      if (!target || target.active) return;
      if (switching) clearSwitchWatch();
      switching = true;
      switchBtn = btn;
      setAttr("data-xm-switching", "");
      const tAv = normAvatarKey(target.avatar);
      const uniqueInAccounts = !!tAv && accounts.filter((a) => normAvatarKey(a.avatar) === tAv).length <= 1;
      let triggeredOpen = false;

      const tryClick = () => {
        for (const m of findOpenMenus()) {
          learnMenuAccounts(m);
          const entries = safeAccountRows(m).map((row) => ({ row, meta: extractRowMeta(row) }));
          const allowAvatar = uniqueInAccounts && entries.filter((e) => normAvatarKey(e.meta.avatar) === tAv).length === 1;
          for (const { row, meta } of entries) {
            if (rowMatchesTarget(meta, target, allowAvatar)) {
              internalClick(row);
              settleNativeMenuClose(btn, false, false);
              return true;
            }
          }
        }
        return false;
      };

      if (tryClick()) return;
      const alreadyOpen = btn.getAttribute("aria-expanded") === "true" ||
        btn.dataset?.state === "open" ||
        findOpenAccountMenus().length > 0;
      if (!alreadyOpen) {
        triggeredOpen = true;
        internalClick(btn);
        if (tryClick()) return;
      }

      switchObs = new MutationObserver(() => {
        if (switching) tryClick();
      });
      if (document.body) switchObs.observe(document.body, { childList: true, subtree: true });
      switchTimer = setTimeout(() => {
        switchTimer = 0;
        if (!switching) return;
        if (tryClick()) return;
        try {
          if (target.onSelect) target.onSelect(target);
          else if (switchFn) switchFn(target.id || target.handle || target);
        } catch {}
        settleNativeMenuClose(btn, true, triggeredOpen);
      }, ACCT_SWITCH_TIMEOUT);
    }

    function measureAvatarOrigin(btn) {
      const avEl = btn?.querySelector('.x-avatar, [data-testid^="UserAvatar"], img') || btn;
      const r = avEl?.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0 && r.left < 180 && innerHeight - r.bottom < 180) {
        const w = Math.min(r.width, 52);
        originX = Math.round(Math.max(18, Math.min(72, r.left + w / 2)) * 10) / 10;
        originY = Math.round(Math.max(18, Math.min(72, innerHeight - (r.top + r.height / 2))) * 10) / 10;
      } else {
        originX = 34;
        originY = 34;
      }
    }

    function avatarIconRect(btn) {
      if (!btn?.isConnected) return null;
      const avEl = btn.querySelector('.x-avatar, [data-testid^="UserAvatar"], img');
      const r = (avEl || btn).getBoundingClientRect();
      if (!r || r.width <= 0 || r.height <= 0) return null;
      if (avEl) return r;
      const w = Math.min(r.width, 56);
      return { left: r.left, top: r.top, right: r.left + w, bottom: r.bottom, width: w, height: r.height };
    }

    function distToAvatarCenter(x, y) {
      const r = avatarIconRect(wheelBtn);
      const cx = r ? r.left + r.width / 2 : originX;
      const cy = r ? r.top + r.height / 2 : innerHeight - originY;
      return Math.hypot(x - cx, y - cy);
    }

    function inAvatarTarget(x, y) {
      const r = avatarIconRect(wheelBtn);
      if (r && x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) return true;
      const dy = innerHeight - y;
      return x >= -4 && dy >= -4 && Math.hypot(Math.max(0, x), Math.max(0, dy)) <= ACCT_POCKET_R;
    }

    function outsideAvatarZone(x, y) {
      const r = avatarIconRect(wheelBtn);
      if (r && x >= r.left - 14 && x <= r.right + 14 && y >= r.top - 14 && y <= r.bottom + 14) return false;
      const dy = innerHeight - y;
      if (x >= -6 && dy >= -6 && Math.hypot(Math.max(0, x), Math.max(0, dy)) <= ACCT_POCKET_R + 8) return false;
      return true;
    }

    function svgEl(tag, attrs = {}, ...children) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      if (children.length) el.append(...children);
      return el;
    }

    function hEl(tag, className, ...children) {
      const el = document.createElement(tag);
      if (className) el.className = className;
      if (children.length) el.append(...children);
      return el;
    }

    function ensureWheelDom() {
      if (wheelEl && wheelEl.isConnected) return;
      wheelGuideLineEl = svgEl("line", { class: "xm-acct-guide-line" });
      wheelGuideArrowEl = svgEl("path", { class: "xm-acct-guide-arrow" });
      const arc = hEl("div", "xm-acct-arc",
        svgEl("svg", { class: "xm-acct-track", viewBox: "0 0 176 176", "aria-hidden": "true" },
          svgEl("path", { class: "xm-acct-track-arc", d: "M 0 64 A 112 112 0 0 1 112 176" }),
          svgEl("g", { class: "xm-acct-guide" }, wheelGuideLineEl, wheelGuideArrowEl)));
      const pulse = hEl("div", "xm-acct-pulse");
      pulse.setAttribute("aria-hidden", "true");
      wheelRingFgEl = svgEl("circle", { class: "xm-acct-ring-fg", cx: "29", cy: "29", r: "26" });
      const ringWrap = hEl("div", "xm-acct-focal-ring",
        svgEl("svg", { viewBox: "0 0 58 58" },
          svgEl("circle", { class: "xm-acct-ring-bg", cx: "29", cy: "29", r: "26" }),
          wheelRingFgEl));
      ringWrap.setAttribute("aria-hidden", "true");
      wheelBeadsEl = hEl("div", "xm-acct-beads");
      wheelNameEl = hEl("div", "xm-acct-name");
      wheelHandleEl = hEl("span", "xm-acct-handle");
      wheelStatusEl = hEl("span", "xm-acct-status");
      wheelCapsuleEl = hEl("div", "xm-acct-capsule", wheelNameEl, hEl("div", "xm-acct-meta", wheelHandleEl, wheelStatusEl));
      wheelEl = hEl("div", "", arc, pulse, ringWrap, wheelBeadsEl, wheelCapsuleEl);
      wheelEl.id = "xm-acct-wheel";
      wheelEl.setAttribute("role", "listbox");
      wheelEl.setAttribute("aria-label", say("acctSwitchLabel") || "Switch account");
      document.body.append(wheelEl);
    }

    function applyOriginGeometry() {
      if (!wheelEl) return;
      const originR = Math.round(Math.hypot(originX, originY) * 10) / 10;
      const originDeg = Math.round(((Math.atan2(originY, originX) * 180) / Math.PI) * 10) / 10;
      const chamberDeg = Math.round(Math.max(4, originDeg - 26) * 10) / 10;
      wheelEl.style.setProperty("--xm-origin-x", `${originX}px`);
      wheelEl.style.setProperty("--xm-origin-y", `${originY}px`);
      wheelEl.style.setProperty("--xm-origin-r", `${originR}px`);
      wheelEl.style.setProperty("--xm-origin-deg", `${originDeg}deg`);
      wheelEl.style.setProperty("--xm-chamber-deg", `${chamberDeg}deg`);

      if (wheelGuideLineEl && wheelGuideArrowEl) {
        const fx = 79.2, fy = 176 - 79.2;
        const tx = originX, ty = 176 - originY;
        const dx = tx - fx, dy = ty - fy;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        const px = -uy, py = ux;
        const x1 = Math.round((fx + ux * 29) * 10) / 10;
        const y1 = Math.round((fy + uy * 29) * 10) / 10;
        const tipDist = Math.max(33, len - 22);
        const x2 = Math.round((fx + ux * tipDist) * 10) / 10;
        const y2 = Math.round((fy + uy * tipDist) * 10) / 10;
        wheelGuideLineEl.setAttribute("x1", String(x1));
        wheelGuideLineEl.setAttribute("y1", String(y1));
        wheelGuideLineEl.setAttribute("x2", String(Math.round((x2 - ux * 2) * 10) / 10));
        wheelGuideLineEl.setAttribute("y2", String(Math.round((y2 - uy * 2) * 10) / 10));
        const wing = 4.6, back = 5.4;
        const ax1 = Math.round((x2 - ux * back + px * wing) * 10) / 10;
        const ay1 = Math.round((y2 - uy * back + py * wing) * 10) / 10;
        const ax2 = Math.round((x2 - ux * back - px * wing) * 10) / 10;
        const ay2 = Math.round((y2 - uy * back - py * wing) * 10) / 10;
        wheelGuideArrowEl.setAttribute("d", `M ${ax1} ${ay1} L ${x2} ${y2} L ${ax2} ${ay2}`);
      }
    }

    function renderWheel(restartRing = true, stepDir = 0) {
      if (!wheelOpen || !wheelEl) return;
      const n = wheelAccounts.length;
      const stepDeg = n <= 3 ? 27 : 21;
      const beads = wheelBeadsEl.children;
      const wraps = [];
      const degs = [];
      for (let i = 0; i < n; i++) {
        let rel = i - selectedIdx;
        if (rel > n / 2) rel -= n;
        if (rel < -n / 2) rel += n;
        if (n % 2 === 0 && rel === -n / 2) rel = n / 2;
        degs.push({ rel, deg: 45 - rel * stepDeg });
      }
      const sortedAngles = [...degs].map((d) => d.deg).sort((a, b) => b - a);

      for (let i = 0; i < n; i++) {
        const acct = wheelAccounts[i];
        const bead = beads[i];
        if (!bead) continue;
        const { rel, deg } = degs[i];
        const chamberEntryDeg = Math.max(-12, deg - 24);
        bead.style.setProperty("--xm-entry-deg", `${chamberEntryDeg}deg`);
        const dist = Math.abs(rel);
        const scale = dist === 0 ? 1.18 : dist === 1 ? 0.92 : 0.78;
        const opacity = dist === 0 ? 1 : dist === 1 ? 0.88 : 0.62;
        const prevDeg = bead._xmDeg;
        const wrapped = stepDir !== 0 && typeof prevDeg === "number" &&
          ((stepDir > 0 && deg < prevDeg - stepDeg * 0.5) || (stepDir < 0 && deg > prevDeg + stepDeg * 0.5));
        if (wrapped) {
          bead.style.transition = "none";
          bead.style.setProperty("--xm-deg", `${stepDir > 0 ? -8 : 98}deg`);
          bead.style.setProperty("--xm-bs", "0.66");
          bead.style.setProperty("--xm-bo", "0");
          wraps.push({ bead, deg, scale, opacity });
        } else {
          bead.style.setProperty("--xm-deg", `${deg}deg`);
          bead.style.setProperty("--xm-bs", String(scale));
          bead.style.setProperty("--xm-bo", String(opacity));
        }
        bead._xmDeg = deg;
        const staggerIdx = Math.max(0, sortedAngles.indexOf(deg));
        bead.style.setProperty("--xm-delay", `${staggerIdx * 22}ms`);
        bead.style.zIndex = String(10 - Math.round(dist));
        bead.toggleAttribute("data-xm-acct-focal", dist === 0);
        bead.toggleAttribute("data-xm-acct-active", !!acct.active);
        bead.setAttribute("aria-selected", String(dist === 0));
      }
      if (wraps.length) {
        void wheelBeadsEl.offsetWidth;
        for (const { bead, deg, scale, opacity } of wraps) {
          bead.style.transition = "";
          bead.style.setProperty("--xm-deg", `${deg}deg`);
          bead.style.setProperty("--xm-bs", String(scale));
          bead.style.setProperty("--xm-bo", String(opacity));
        }
      }
      const focused = wheelAccounts[selectedIdx];
      wheelEl.dataset.xmAcctSelected = String(selectedIdx);
      wheelEl.dataset.xmAcctHandle = focused.handle || "";
      wheelEl.toggleAttribute("data-xm-acct-same", !!focused.active);
      wheelNameEl.textContent = focused.name || (focused.handle ? `@${focused.handle}` : "");
      wheelHandleEl.textContent = focused.handle ? `@${focused.handle}` : "";
      wheelStatusEl.textContent = say(focused.active ? "acctCurrent" : "acctPullHint");
      if (restartRing && wheelRingFgEl) {
        wheelRingFgEl.style.animation = "none";
        wheelRingFgEl.getBoundingClientRect();
        wheelRingFgEl.style.animation = "";
      }
    }

    function detachInteractiveListeners() {
      removeEventListener("pointermove", onAcctPointerMove, true);
      root.removeEventListener("pointerleave", onRootPointerLeave);
      removeEventListener("blur", onWindowBlur);
    }

    function finalizeWheelRemove() {
      clearTimeout(snapTimer);
      snapTimer = 0;
      clearTimeout(staggerTimer);
      staggerTimer = 0;
      wheelSnapping = false;
      setAttr("data-xm-wheel-open", null);
      wheelEl?.remove();
      wheelEl = null;
      wheelBeadsEl = wheelNameEl = wheelHandleEl = wheelStatusEl = null;
      wheelCapsuleEl = wheelRingFgEl = wheelGuideLineEl = wheelGuideArrowEl = null;
    }

    function closeWheel(immediate = true) {
      clearTimeout(commitTimer);
      commitTimer = 0;
      clearTimeout(staggerTimer);
      staggerTimer = 0;
      wheelAccum = 0;
      pullArmed = false;
      lastPtrDist = Infinity;
      const btn = wheelBtn;
      if (wheelOpen) {
        wheelOpen = false;
        wheelAccounts = [];
        wheelBtn = null;
        wheelSwitchFn = null;
        detachInteractiveListeners();
      }
      if (immediate || !wheelEl) {
        finalizeWheelRemove();
        if (!switching && btn && isNativeMenuOpen(btn)) {
          switching = true;
          setAttr("data-xm-switching", "");
          settleNativeMenuClose(btn, true);
        }
      }
    }

    function commitAccount(idx) {
      if (!wheelOpen) return;
      const btn = wheelBtn;
      const accounts = wheelAccounts.slice();
      const target = accounts[idx];
      const fn = wheelSwitchFn;
      clearTimeout(commitTimer);
      commitTimer = 0;
      clearTimeout(staggerTimer);
      staggerTimer = 0;

      if (!target || target.active || !btn) {
        suppressBtnUntil = performance.now() + 260;
        closeWheel(true);
        return;
      }

      suppressBtnUntil = performance.now() + 450;
      wheelOpen = false;
      wheelAccounts = [];
      wheelBtn = null;
      wheelSwitchFn = null;
      detachInteractiveListeners();

      executeSwitch(btn, target, fn, accounts);

      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!wheelEl || reduced) {
        finalizeWheelRemove();
        return;
      }
      wheelSnapping = true;
      if (wheelBeadsEl) {
        const beads = wheelBeadsEl.children;
        for (let i = 0; i < beads.length; i++) {
          beads[i].toggleAttribute("data-xm-acct-focal", i === idx);
        }
      }
      wheelEl.removeAttribute("data-xm-acct-stagger");
      wheelEl.setAttribute("data-xm-acct-snapping", "");
      clearTimeout(snapTimer);
      snapTimer = setTimeout(finalizeWheelRemove, ACCT_SNAP_MS);
    }

    function armCommitTimer() {
      clearTimeout(commitTimer);
      commitTimer = setTimeout(() => {
        commitTimer = 0;
        if (!wheelOpen) return;
        const target = wheelAccounts[selectedIdx];
        if (!target || target.active) closeWheel(true);
        else commitAccount(selectedIdx);
      }, ACCT_COMMIT_MS);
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
      if (!wheelOpen) return;
      const x = e.clientX, y = e.clientY;
      if (!inHotzone(x, y)) {
        closeWheel(true);
        return;
      }
      const curDist = distToAvatarCenter(x, y);
      const movingInward = curDist <= lastPtrDist + 0.5;
      lastPtrDist = curDist;
      if (outsideAvatarZone(x, y)) {
        pullArmed = true;
        return;
      }
      const focused = wheelAccounts[selectedIdx];
      if (!focused || focused.active || !movingInward) return;
      if (pullArmed && inAvatarTarget(x, y)) {
        commitAccount(selectedIdx);
      }
    }

    function onRootPointerLeave() { closeWheel(true); }
    function onWindowBlur() { closeWheel(true); }

    function onAcctKeyDown(e) {
      if (e.__xmSynthetic || !wheelOpen) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeWheel(true);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopImmediatePropagation();
        commitAccount(selectedIdx);
      }
    }

    function onGlobalPointerGuard(e) {
      if (internalBtnClick || e.__xmSynthetic) return;
      const t = e.target;
      if (!t?.closest) return;

      const guarding = wheelOpen || wheelSnapping || switching || performance.now() < suppressBtnUntil;
      if (!guarding) {
        if ((e.type === "pointerdown" || e.type === "click") && t.closest(acctBtnSelector())) {
          for (const el of document.querySelectorAll("[data-xm-menu-suppressed]")) {
            el.removeAttribute("data-xm-menu-suppressed");
          }
        }
        return;
      }

      if (t.closest("#xm-acct-wheel .xm-acct-bead")) return;

      const hasCoords = e.clientX !== 0 || e.clientY !== 0;
      const inWheelDom = Boolean(t.closest("#xm-acct-wheel"));
      const hitBtn = (wheelBtn && wheelBtn.contains(t)) || Boolean(t.closest(acctBtnSelector()));
      const hitAvatar = hitBtn || (wheelOpen && inWheelDom && hasCoords && inAvatarTarget(e.clientX, e.clientY));
      if (hitAvatar) {
        if (e.cancelable) e.preventDefault();
        e.stopImmediatePropagation();
        if (wheelOpen && (e.type === "pointerdown" || e.type === "click")) {
          commitAccount(selectedIdx);
        }
        return;
      }

      if (inWheelDom) return;

      if (wheelOpen && e.type === "pointerdown") {
        closeWheel(true);
      }
    }

    function openWheel(btn, accounts, switchFn) {
      if (wheelSnapping) finalizeWheelRemove();
      measureAvatarOrigin(btn);
      learnMenuAccounts(document);
      wheelBtn = btn;
      wheelAccounts = accounts;
      wheelSwitchFn = switchFn;
      selectedIdx = Math.max(0, accounts.findIndex((a) => a.active));
      wheelAccum = 0;
      wheelOpen = true;
      setAttr("data-xm-wheel-open", "");
      ensureWheelDom();
      wheelEl.removeAttribute("data-xm-acct-snapping");
      wheelEl.setAttribute("aria-label", say("acctSwitchLabel") || "Switch account");
      applyOriginGeometry();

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

      wheelEl.setAttribute("data-xm-acct-init", "");
      wheelEl.setAttribute("data-xm-acct-stagger", "");
      renderWheel(true, 0);
      void wheelEl.offsetWidth;
      wheelEl.removeAttribute("data-xm-acct-init");
      clearTimeout(staggerTimer);
      staggerTimer = setTimeout(() => {
        staggerTimer = 0;
        wheelEl?.removeAttribute("data-xm-acct-stagger");
      }, 280);

      addEventListener("pointermove", onAcctPointerMove, { capture: true, passive: true });
      root.addEventListener("pointerleave", onRootPointerLeave, { passive: true });
      addEventListener("blur", onWindowBlur);
    }

    function onAcctWheel(e) {
      if (e.ctrlKey || !isActive() || !root.hasAttribute("data-xm-on") || !root.hasAttribute("data-xm-ready")) return;
      if (common.hasDialog()) return;
      const t = e.target;
      if (!t?.closest) return;
      if (switching || wheelSnapping) {
        if (t.closest("#xm-acct-wheel") || t.closest(acctBtnSelector())) {
          if (e.cancelable) e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      const onWheel = wheelOpen && (!!t.closest("#xm-acct-wheel") || (wheelBtn && wheelBtn.contains(t)) || inHotzone(e.clientX, e.clientY));
      let btn = wheelOpen ? wheelBtn : null;
      if (!onWheel) {
        btn = t.closest(acctBtnSelector());
        if (!btn) return;
      }
      if (!btn || !btn.isConnected) btn = findAccountBtn();
      if (!btn) return;

      const freshlyOpened = !wheelOpen;
      if (freshlyOpened) {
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
        if (!freshlyOpened) wheelEl?.removeAttribute("data-xm-acct-stagger");
        selectedIdx = ((selectedIdx + step) % n + n) % n;
        renderWheel(true, freshlyOpened ? 0 : step);
      }
      if (e.clientX > 0 || e.clientY > 0) {
        lastPtrDist = distToAvatarCenter(e.clientX, e.clientY);
        if (outsideAvatarZone(e.clientX, e.clientY)) pullArmed = true;
        else if (freshlyOpened || step) pullArmed = false;
      } else if (freshlyOpened) {
        pullArmed = false;
        lastPtrDist = Infinity;
      }
      if (freshlyOpened || step) armCommitTimer();
    }

    function arm() {
      if (armed) return;
      armed = true;
      addEventListener("wheel", onAcctWheel, { capture: true, passive: false });
      addEventListener("keydown", onAcctKeyDown, true);
      for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
        addEventListener(type, onGlobalPointerGuard, true);
      }
    }

    function stop() {
      closeWheel(true);
      if (switching && switchBtn && isNativeMenuOpen(switchBtn)) {
        sendSyntheticEscape(findOpenAccountMenus()[0] || switchBtn);
      }
      clearSwitchWatch();
    }

    function destroy() {
      stop();
      if (armed) {
        armed = false;
        removeEventListener("wheel", onAcctWheel, true);
        removeEventListener("keydown", onAcctKeyDown, true);
        for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
          removeEventListener(type, onGlobalPointerGuard, true);
        }
      }
    }

    return { arm, close: closeWheel, stop, destroy, learnMenuAccounts };
  };
})();
