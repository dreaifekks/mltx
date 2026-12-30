// Shared bottom-left Zuma 1/4-circle endless account turntable for both x-web and client-web.
(() => {
  const common = window.__xmCommon;
  if (!common || common.accountWheel) return;

  const ACCT_STEP_PX = 44;
  const ACCT_STEP_COOLDOWN_MS = 90;
  const ACCT_DWELL_MS = 850;
  const ACCT_BUSY_MS = 130;
  const ACCT_BUSY_RATE = 0.3;
  const ACCT_NUDGE_DEG = 6;
  const ACCT_RECOIL_MS = 65;
  const ACCT_HANDOFF_MS = 5000;
  const ACCT_HANDOFF_POLL_MS = 200;
  const ACCT_HOTZONE_R = 204;
  const ACCT_POCKET_R = 54;
  const ACCT_SNAP_MS = 160;
  const ACCT_SWITCH_TIMEOUT = 1150;
  const ACCT_LATE_MENU_MS = 750;
  const ACCT_DISMISS_TIMEOUT = 260;

  const NAV_RESERVED = new Set(["home", "explore", "notifications", "messages", "search", "settings", "compose", "i", "jobs", "grok"]);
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
  const SWITCHER_MARKER_SEL =
    '[data-testid="AccountSwitcher_Container"], ' +
    '[data-testid="AccountSwitcher_Logout_Button"], ' +
    '[data-testid="AccountSwitcher_AddAccount_Button"], ' +
    'a[href*="/logout"], a[href*="/i/flow/login"]';
  const SVG_NS = "http://www.w3.org/2000/svg";

  common.accountWheel = ({
    isActive, setAttr, acctBtnSelector, findAccountBtn,
    cleanHandle, imgSrcOf, safeAvatar, normAvatarKey, cacheKnownAccount,
    rawAvatarOf, normalizeAccount, syncRoster, reconcileRoster, saveRoster,
    fillAvatarBox, onOpenWheel,
  }) => {
    const root = document.documentElement;

    let armed = false, wheelOpen = false, wheelSnapping = false;
    let wheelEl = null, wheelBeadsEl = null, wheelCapsuleEl = null;
    let wheelNameEl = null, wheelHandleEl = null, wheelStatusEl = null;
    let wheelBtn = null, wheelAccounts = [], wheelSwitchFn = null;
    let selectedIdx = 0, wheelAccum = 0, staggerTimer = 0, snapTimer = 0;
    let lastStepDir = 0, lastStepAt = 0, recoilTimer = 0, nudgeTimer = 0;
    let dwellP = 0, dwellRaf = 0, dwellLastT = 0, lastInputAt = 0;
    let originX = 34, originY = 34;
    let switching = false, switchBtn = null, switchObs = null, switchTimer = 0, lateMenuTimer = 0;
    let dismissTimer = 0, dismissRetryTimer = 0;
    let internalBtnClick = false, suppressBtnUntil = 0;
    let handoffEl = null, handoffTarget = null, handoffTimer = 0, handoffPoll = 0;

    const say = (key) => window.__xmI18n?.t(common.settings().lang, key) || "";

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
      const avatar = safeAvatar(imgSrcOf(img));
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

    function hasSwitcherMarker(el) {
      return Boolean(el && (el.matches?.(SWITCHER_MARKER_SEL) || el.querySelector?.(SWITCHER_MARKER_SEL)));
    }

    function learnMenuAccounts(node) {
      if (!node) return;
      const menus = [];
      if (node.matches?.(MENU_CORE_SEL)) menus.push(node);
      const parentMenu = node.closest?.(MENU_CORE_SEL);
      if (parentMenu && !menus.includes(parentMenu)) menus.push(parentMenu);
      for (const m of node.querySelectorAll?.(MENU_CORE_SEL) || []) if (!menus.includes(m)) menus.push(m);
      const learned = [];
      for (const m of menus) {
        const marker = hasSwitcherMarker(m);
        if (!marker && !isAccountLikeMenu(m)) continue;
        const rows = safeAccountRows(m).map((row) => extractRowMeta(row));
        if (!marker) {
          const btn = switchBtn?.isConnected ? switchBtn : findAccountBtn();
          const cur = btn ? activeFromDom(btn) : null;
          const matchesActive = Boolean(cur && rows.some((r) =>
            (cur.id && r.id && cur.id === r.id) ||
            (cur.handle && r.handle && cur.handle.toLowerCase() === r.handle.toLowerCase())));
          if (!matchesActive) continue;
        }
        for (const meta of rows) {
          cacheKnownAccount(meta);
          if (meta.id || meta.handle) learned.push(meta);
        }
      }
      if (learned.length) saveRoster(learned, false);
    }

    function activeFromDom(btn) {
      const img = btn.querySelector(".x-avatar img, img");
      const avatar = safeAvatar(imgSrcOf(img));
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
      syncRoster();
      const list = [];
      let switchFn = null;
      const isXWeb = root.dataset.xmUi === "x-web";
      let sawCollection = false;
      let collectionHasRawAvatar = false;
      const colKeys = new Set();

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

      const addCollection = (col, entities, activeId, isMultiCol = true) => {
        if (!col || typeof col !== "object") return;
        const items = Array.isArray(col) ? col : Object.entries(col).map(([k, v]) => (typeof v === "object" && v ? { id: /^\d+$/.test(k) ? k : undefined, ...v } : v));
        if (isMultiCol && (Array.isArray(col) || items.length > 0)) sawCollection = true;
        for (const item of items.slice(0, 12)) {
          let rawObj = null;
          let isAct = false;
          if (typeof item === "string" || typeof item === "number") {
            const sid = String(item);
            const ent = entities?.[sid];
            rawObj = { id: sid, ...(ent || {}) };
            isAct = !!activeId && sid === activeId;
          } else if (item && typeof item === "object") {
            const sid = String(item.userId ?? item.user_id ?? item.id_str ?? item.id ?? "").trim();
            const ent = sid && entities?.[sid];
            rawObj = ent ? { ...ent, ...item, id: sid } : item;
            isAct = !!activeId && !!sid && sid === activeId;
          }
          if (!rawObj) continue;
          const norm = normalizeAccount(rawObj, isAct);
          if (!norm) continue;
          if (isMultiCol) {
            const ck = norm.id ? "i:" + norm.id : norm.handle ? "h:" + norm.handle.toLowerCase() : "a:" + normAvatarKey(norm.avatar);
            if (ck) colKeys.add(ck);
            if (rawAvatarOf(rawObj)) collectionHasRawAvatar = true;
          }
          mergeAccount(norm);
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
            for (const k of listKeys) if (child[k]) addCollection(child[k], null, "", true);
            if (Array.isArray(child.users)) addCollection(child.users, null, "", true);
          }
          if (isXWeb) {
            let h = f.memoizedState;
            for (let k = 0; h && k < 15; k++, h = h.next) {
              const s = h.memoizedState;
              if (!s || typeof s !== "object") continue;
              for (const lk of listKeys) if (Array.isArray(s[lk])) addCollection(s[lk], null, "", true);
            }
          }
        }
        if (!isXWeb && reduxState) {
          const entities = reduxState.entities?.users?.entities || {};
          const activeId = String(reduxState.session?.userId ?? reduxState.session?.user_id ?? reduxState.session?.user?.id_str ?? reduxState.session?.user?.id ?? "").trim();
          if (reduxState.session?.user) mergeAccount(normalizeAccount(reduxState.session.user, true), true);
          else if (activeId) addCollection([activeId], entities, activeId, false);
          const multi = reduxState.multiAccount;
          for (const col of [multi?.accounts, multi?.users, multi?.userIds, multi?.accountIds]) addCollection(col, entities, activeId, true);
          if (multi && typeof multi === "object" && !Array.isArray(multi)) {
            for (const [k, v] of Object.entries(multi)) {
              if (/^\d+$/.test(k)) addCollection([typeof v === "object" && v ? { id: k, ...v } : k], entities, activeId, true);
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

      const accounts = reconcileRoster(list, btn, {
        sawCollection,
        collectionCount: colKeys.size,
        collectionHasRawAvatar,
      });
      return { accounts, switchFn };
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
      if (!el || el.closest?.('article, [role="article"]')) return false;
      if (hasSwitcherMarker(el)) return true;
      if (el.matches?.('[data-testid="HoverCard"]')) return false;
      const btn = switchBtn?.isConnected ? switchBtn : findAccountBtn();
      const expanded = Boolean(btn && (btn.getAttribute("aria-expanded") === "true" || btn.dataset?.state === "open"));
      if (!expanded) return false;
      const ctrl = btn?.getAttribute("aria-controls");
      if (ctrl) {
        const esc = CSS.escape(ctrl);
        if (el.id !== ctrl && !el.closest(`[id="${esc}"]`) && !el.querySelector(`[id="${esc}"]`)) return false;
      } else if (el.matches?.('[data-slot="xds-popover-content"]')) {
        return false;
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
      const menus = findOpenMenus().filter(isAccountLikeMenu);
      const marked = menus.filter(hasSwitcherMarker);
      return marked.length ? marked : menus;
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

    // After a commit, X keeps showing the old account until its reload lands. Park the target
    // avatar over the account button with a spinner and keep the turntable shut until the button
    // shows the new account, the page goes away, or a safety timeout passes.
    function endHandoff() {
      clearTimeout(handoffTimer);
      clearInterval(handoffPoll);
      handoffTimer = handoffPoll = 0;
      handoffTarget = null;
      handoffEl?.remove();
      handoffEl = null;
      setAttr("data-xm-acct-handoff", null);
    }

    function startHandoff(target) {
      endHandoff();
      handoffTarget = target;
      setAttr("data-xm-acct-handoff", "");
      const face = hEl("div", "xm-acct-handoff-face");
      fillAvatarBox(face, target);
      handoffEl = hEl("div", "", face);
      handoffEl.id = "xm-acct-handoff";
      handoffEl.setAttribute("aria-hidden", "true");
      handoffEl.style.setProperty("--xm-origin-x", `${originX}px`);
      handoffEl.style.setProperty("--xm-origin-y", `${originY}px`);
      document.body.append(handoffEl);
      const tHandle = (target.handle || "").toLowerCase();
      const tAv = normAvatarKey(target.avatar);
      handoffPoll = setInterval(() => {
        const btn = findAccountBtn();
        if (!btn) return;
        const now = activeFromDom(btn);
        if ((tHandle && (now.handle || "").toLowerCase() === tHandle) || (tAv && normAvatarKey(now.avatar) === tAv)) endHandoff();
      }, ACCT_HANDOFF_POLL_MS);
      handoffTimer = setTimeout(endHandoff, ACCT_HANDOFF_MS);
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
        for (const m of findOpenAccountMenus()) {
          learnMenuAccounts(m);
          const entries = safeAccountRows(m).map((row) => ({ row, meta: extractRowMeta(row) }));
          const allowAvatar = hasSwitcherMarker(m) && uniqueInAccounts &&
            entries.filter((e) => normAvatarKey(e.meta.avatar) === tAv).length === 1;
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
          else endHandoff();
        } catch { endHandoff(); }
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

    function inAvatarTarget(x, y) {
      const r = avatarIconRect(wheelBtn);
      if (r && x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8) return true;
      const dy = innerHeight - y;
      return x >= -4 && dy >= -4 && Math.hypot(Math.max(0, x), Math.max(0, dy)) <= ACCT_POCKET_R;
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
      const ringCircle = (cls) => svgEl("circle", { class: cls, cx: "29", cy: "29", r: "26" });
      const arc = hEl("div", "xm-acct-arc",
        svgEl("svg", { class: "xm-acct-track", viewBox: "0 0 176 176", "aria-hidden": "true" },
          svgEl("path", { class: "xm-acct-track-arc", d: "M 0 64 A 112 112 0 0 1 112 176" })));
      const pulse = hEl("div", "xm-acct-pulse");
      pulse.setAttribute("aria-hidden", "true");
      const ringWrap = hEl("div", "xm-acct-focal-ring",
        svgEl("svg", { viewBox: "0 0 58 58" },
          ringCircle("xm-acct-ring-bg"), ringCircle("xm-acct-ring-fg")));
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
    }

    function renderWheel(stepDir = 0) {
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
      wheelStatusEl.textContent = focused.active ? say("acctCurrent") : "";
    }

    function detachInteractiveListeners() {
      removeEventListener("pointermove", onAcctPointerMove, true);
      root.removeEventListener("pointerleave", onRootPointerLeave);
      removeEventListener("blur", onWindowBlur);
    }

    function resetMotion(clearAll = true) {
      cancelAnimationFrame(dwellRaf);
      clearTimeout(nudgeTimer);
      clearTimeout(staggerTimer);
      clearTimeout(recoilTimer);
      dwellRaf = nudgeTimer = staggerTimer = recoilTimer = 0;
      wheelAccum = 0;
      setNudge(0);
      setDwellP(0);
      wheelEl?.removeAttribute("data-xm-acct-dwell");
      if (clearAll) lastStepDir = lastStepAt = 0;
    }

    function finalizeWheelRemove() {
      clearTimeout(snapTimer);
      snapTimer = 0;
      resetMotion(true);
      wheelSnapping = false;
      setAttr("data-xm-wheel-open", null);
      wheelEl?.remove();
      wheelEl = null;
      wheelBeadsEl = wheelNameEl = wheelHandleEl = wheelStatusEl = wheelCapsuleEl = null;
    }

    function closeWheel(immediate = true) {
      resetMotion(true);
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

    function commitAccount(idx, withRecoil = false) {
      if (!wheelOpen) return;
      const btn = wheelBtn;
      const accounts = wheelAccounts.slice();
      const target = accounts[idx];
      const fn = wheelSwitchFn;
      resetMotion(false);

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

      startHandoff(target);
      executeSwitch(btn, target, fn, accounts);

      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!wheelEl || reduced) {
        finalizeWheelRemove();
        return;
      }
      wheelSnapping = true;
      if (wheelBeadsEl) {
        const beads = wheelBeadsEl.children;
        for (let i = 0; i < beads.length; i++) beads[i].toggleAttribute("data-xm-acct-focal", i === idx);
      }
      wheelEl.removeAttribute("data-xm-acct-stagger");
      const launchSnap = () => {
        if (!wheelEl) return;
        wheelEl.removeAttribute("data-xm-acct-recoil");
        wheelEl.setAttribute("data-xm-acct-snapping", "");
        clearTimeout(snapTimer);
        snapTimer = setTimeout(finalizeWheelRemove, ACCT_SNAP_MS);
      };
      if (withRecoil) {
        wheelEl.setAttribute("data-xm-acct-recoil", "");
        recoilTimer = setTimeout(() => { recoilTimer = 0; launchSnap(); }, ACCT_RECOIL_MS);
      } else launchSnap();
    }

    // Wheel only selects; the focal ring fills toward an auto-commit. While small wheel input keeps
    // arriving the ring slows down instead of restarting, and the beads lean toward the scroll
    // direction like a detent; once input stops the lean springs back and the ring resumes.
    // Only a full step changes the selection and restarts the ring.
    function setDwellP(p) {
      dwellP = p;
      wheelEl?.style.setProperty("--xm-dwell-p", p >= 1 ? "1" : p > 0 ? p.toFixed(4) : "0");
    }

    function setNudge(accum) {
      if (!wheelEl) return;
      const x = Math.min(1, Math.abs(accum) / ACCT_STEP_PX);
      const deg = accum ? Math.sign(accum) * ACCT_NUDGE_DEG * (1 - (1 - x) * (1 - x)) : 0;
      wheelEl.style.setProperty("--xm-nudge", deg ? `${deg.toFixed(2)}deg` : "0deg");
      wheelEl.toggleAttribute("data-xm-acct-nudging", deg !== 0);
    }

    function holdNudge() {
      setNudge(wheelAccum);
      clearTimeout(nudgeTimer);
      nudgeTimer = setTimeout(() => {
        nudgeTimer = 0;
        wheelAccum = 0;
        setNudge(0);
      }, ACCT_BUSY_MS);
    }

    function dwellTick() {
      dwellRaf = 0;
      const focused = wheelOpen && !wheelSnapping && wheelAccounts[selectedIdx];
      if (!wheelEl || !focused || focused.active) return;
      const now = performance.now();
      const dt = Math.min(64, Math.max(0, now - dwellLastT));
      dwellLastT = now;
      const rate = now - lastInputAt < ACCT_BUSY_MS ? ACCT_BUSY_RATE : 1;
      setDwellP(Math.min(1, dwellP + (dt / ACCT_DWELL_MS) * rate));
      if (dwellP >= 1) commitAccount(selectedIdx);
      else dwellRaf = requestAnimationFrame(dwellTick);
    }

    function armDwell(restart) {
      lastInputAt = performance.now();
      const focused = wheelAccounts[selectedIdx];
      if (!wheelOpen || wheelSnapping || !wheelEl || !focused || focused.active) {
        cancelAnimationFrame(dwellRaf);
        dwellRaf = 0;
        setDwellP(0);
        wheelEl?.removeAttribute("data-xm-acct-dwell");
        return;
      }
      if (restart) setDwellP(0);
      wheelEl.setAttribute("data-xm-acct-dwell", "");
      if (!dwellRaf) {
        dwellLastT = performance.now();
        dwellRaf = requestAnimationFrame(dwellTick);
      }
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
      if (!inHotzone(e.clientX, e.clientY)) closeWheel(true);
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
        commitAccount(selectedIdx, true);
      }
    }

    function onGlobalPointerGuard(e) {
      if (internalBtnClick || e.__xmSynthetic) return;
      const t = e.target;
      if (!t?.closest) return;

      const guarding = wheelOpen || wheelSnapping || switching || !!handoffTarget || performance.now() < suppressBtnUntil;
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
        const primary = !("button" in e) || e.button === 0;
        if (wheelOpen && primary && (e.type === "pointerdown" || e.type === "click")) {
          commitAccount(selectedIdx, true);
        }
        return;
      }

      if (inWheelDom) return;

      if (wheelOpen && e.type === "pointerdown") {
        closeWheel(true);
      }
    }

    function openWheel(btn, accounts, switchFn) {
      onOpenWheel?.();
      if (wheelSnapping) finalizeWheelRemove();
      measureAvatarOrigin(btn);
      learnMenuAccounts(document);
      wheelBtn = btn;
      wheelAccounts = accounts;
      wheelSwitchFn = switchFn;
      selectedIdx = Math.max(0, accounts.findIndex((a) => a.active));
      resetMotion(true);
      wheelOpen = true;
      setAttr("data-xm-wheel-open", "");
      ensureWheelDom();
      for (const a of ["data-xm-acct-snapping", "data-xm-acct-recoil", "data-xm-acct-dwell"]) wheelEl.removeAttribute(a);
      wheelEl.setAttribute("aria-label", say("acctSwitchLabel") || "Switch account");
      applyOriginGeometry();

      const frag = document.createDocumentFragment();
      accounts.forEach((acct, idx) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "xm-acct-bead";
        b.setAttribute("role", "option");
        b.dataset.xmAcctIdx = String(idx);
        if (acct.handle) b.dataset.xmAcctHandle = acct.handle;
        b.setAttribute("aria-label", acct.handle ? `${acct.name} (@${acct.handle})` : acct.name);
        fillAvatarBox(b, acct);
        b.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          commitAccount(idx, true);
        });
        frag.append(b);
      });
      wheelBeadsEl.replaceChildren(frag);

      wheelEl.setAttribute("data-xm-acct-init", "");
      wheelEl.setAttribute("data-xm-acct-stagger", "");
      renderWheel(0);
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
      const now = performance.now();
      if (switching || wheelSnapping) {
        if (t.closest("#xm-acct-wheel") || t.closest(acctBtnSelector()) ||
          (wheelSnapping && (e.clientX > 0 || e.clientY > 0) && inHotzone(e.clientX, e.clientY))) {
          if (e.cancelable) e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      if (handoffTarget) {
        if (t.closest(acctBtnSelector()) || ((e.clientX > 0 || e.clientY > 0) && inHotzone(e.clientX, e.clientY))) {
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

      const dir = Math.sign(delta);
      const absDelta = Math.abs(delta);
      const n = wheelAccounts.length;

      // Ratchet slot selection with 90ms same-direction cooldown.
      if (!freshlyOpened && lastStepDir !== 0 && dir === lastStepDir && now - lastStepAt < ACCT_STEP_COOLDOWN_MS) {
        wheelAccum = 0;
        armDwell(false);
        return;
      }
      if (wheelAccum && Math.sign(delta) !== Math.sign(wheelAccum)) wheelAccum = 0;
      let step = 0;
      if (absDelta >= ACCT_STEP_PX) { step = dir; wheelAccum = 0; }
      else if (Math.abs(wheelAccum += delta) >= ACCT_STEP_PX) { step = Math.sign(wheelAccum); wheelAccum = 0; }
      if (step && n > 1) {
        if (!freshlyOpened) wheelEl?.removeAttribute("data-xm-acct-stagger");
        selectedIdx = ((selectedIdx + step) % n + n) % n;
        lastStepDir = step;
        lastStepAt = now;
        renderWheel(freshlyOpened ? 0 : step);
      }
      if (step) setNudge(0);
      else holdNudge();
      armDwell(freshlyOpened || !!step);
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
      endHandoff();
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

    return {
      arm, close: closeWheel, stop, destroy, learnMenuAccounts,
      discover: discoverAccounts,
      isOpen: () => wheelOpen || wheelSnapping || !!handoffTarget,
      isMenuOpen: isNativeMenuOpen,
    };
  };
})();
