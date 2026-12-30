// Local X shells with the structural variations that affect board ownership.
// Exercise actual Chromium requests as well as the final DOM.
import { site } from "./site.mjs";
import { frames } from "./helpers.mjs";
import { page } from "./x-web.mjs";
import { windowList } from "./window-list.mjs";

const { ctx, config, check, close, finish, releaseSlowMedia } = await site();
const home = "https://x.com/home";

async function variations(mode) {
  const p = await ctx.newPage();
  try {
    config.np = mode === "Np";
    await p.setViewportSize({ width: 1224, height: 763 });
    const markup = page("/home", mode === "Np" ? windowList : null)
      .replace(' data-app-version="mock"', "")
      .replace('<div id="timeline">', '<ul hidden><li data-index="0">old</li></ul><div id="timeline">');
    await p.route(home, route => route.fulfill({ contentType: "text/html", body: markup }));
    await p.goto(home);
    const ready = () => p.waitForFunction(() => document.querySelectorAll("html[data-xm-ready] [data-xm-placed]").length >= 12);
    await ready();
    await p.evaluate(() => { document.documentElement.dataset.appVersion = "late"; });
    await frames(p);
    check(mode + " chooses the active list before the version arrives", await p.evaluate(() =>
      document.documentElement.dataset.xmUi === "x-web" && !("scroller" in window) &&
      __feed.el.hasAttribute("data-xm-board") && document.querySelectorAll("#xm-flow-btn").length === 1));

    // Both the control and the empty divider use the same null slot and key.
    const heads = () => p.evaluate(() => {
      const byColumn = new Map();
      for (const cell of __feed.el.querySelectorAll("[data-xm-placed]")) {
        if (!cell.querySelector("article")) continue;
        const { x, y } = cell.getBoundingClientRect();
        byColumn.set(x, Math.min(byColumn.get(x) ?? Infinity, y));
      }
      return [...byColumn].sort(([a], [b]) => a - b).map(([, y]) => Math.round(y));
    });
    await p.evaluate(() => __feed.update([null, ...__feed.items]));
    await p.locator("[data-xm-placed] #leading-btn").waitFor();
    check(mode + " preserves the inline refresh button", (await heads()).join() === "72,12,12");
    await p.evaluate(() => {
      const button = document.querySelector("#leading-btn");
      const row = button.parentElement;
      document.querySelector("[data-top-chrome-follow]").append(button);
      row.innerHTML = '<div style="height:64px"><hr></div>';
      button.onclick = () => {
        button.remove();
        __feed.update([{ ...__feed.tweet(9001), sort_index: "2999999999999999999" }, ...__feed.items.slice(1)]);
      };
    });
    await frames(p, 10);
    check(mode + " ignores the 64px divider underneath a floating refresh button", (await heads()).join() === "12,12,12");
    await p.locator("#leading-btn").click();
    await p.locator('[data-xm-placed] [data-href="/x/status/9001"]').waitFor();
    check(mode + " floating refresh inserts a new head", (await heads()).join() === "12,12,12");

    await p.evaluate(() => {
      const f = __feed;
      f.update([f.tweet(9300, "renamed", { promotedMetadata: {} }),
        ...Array.from({ length: 42 }, (_, i) => f.tweet(i, "renamed"))]);
    });
    await ready();
    await p.locator('[data-xm-placed] [data-href="/x/status/0"]').waitFor();
    check(mode + " follows a renamed tweet field without placing promoted rows", await p.evaluate(() =>
      !__feed.el.querySelector('[data-xm-placed][data-index="0"]') && !!__feed.el.querySelector('[data-xm-placed][data-index="1"]')));

    const native = () => p.waitForFunction(() => {
      const f = __feed;
      const restored = f.v ? f.nativeIndexes === f.v.getVirtualIndexes : f.connected;
      return restored && !document.querySelector("[data-xm-on],[data-xm-board],[data-xm-placed]") &&
        f.el.querySelector("article")?.offsetHeight > 0;
    });
    await p.evaluate(() => {
      const f = __feed;
      f.update([f.tweet(90, "itemContent", { __typename: "UnknownItem" }), ...f.items]);
    });
    await native();
    await frames(p, 10);
    check(mode + " releases an undecodable feed and keeps the original post readable", await p.evaluate(() =>
      !document.adoptedStyleSheets.length && !document.querySelector(".xm-copy-url, [data-xm-caret-host]") &&
      !!__feed.el.querySelector('[data-href="/x/status/90"] article')?.offsetHeight));
    await p.evaluate(() => __feed.update(__feed.items.slice(1)));
    await ready();
    await p.evaluate(() => {
      const other = document.createElement("ul");
      other.id = "other";
      other.innerHTML = '<li data-index="0"><article>another feed</article></li>';
      __feed.el.before(other);
    });
    await native();
    await p.locator("#other").evaluate(el => el.remove());
    await ready();
    check(mode + " reattaches after ambiguous lists resolve", await p.evaluate(() =>
      document.querySelectorAll("[data-xm-board]").length === 1 && document.adoptedStyleSheets.length === 1));

    // Sample the commit itself. By the time Playwright sees a chain marker,
    // a one-frame jump or a transiently unmounted first reply can be over.
    await p.addInitScript(() => {
      if (window === top) return;
      const watch = new MutationObserver(() => {
        if (!document.querySelector("main [data-xm-chain]")) return;
        watch.disconnect();
        window.replyTops = [];
        function sample() {
          const first = document.querySelector('main [data-href="/x/status/5900"]')?.closest("li");
          window.replyTops.push(first ? Math.round(first.getBoundingClientRect().top) : null);
          if (window.replyTops.length < 6) requestAnimationFrame(sample);
        }
        sample();
      });
      watch.observe(document, { subtree: true, attributeFilter: ["data-xm-chain"] });
    });
    await p.goto(home + "?no-list");
    await p.evaluate(() => {
      const notice = document.createElement("div");
      notice.setAttribute("role", "alert");
      notice.innerHTML = '<button id="retry">Retry</button>';
      notice.firstChild.onclick = () => {
        notice.remove();
        document.querySelector('[role="tab"]').click();
      };
      document.querySelector("main section").append(notice);
    });
    await p.locator("#retry").click({ timeout: 1500 });
    await ready();
    check(mode + " exposes X's retry button immediately and reattaches on success",
      await p.evaluate(() => !document.querySelector("#retry") && __feed.el.hasAttribute("data-xm-board")));
    await p.evaluate(() => {
      const link = document.querySelector('[data-xm-placed] article a[role="link"]');
      link.href = "/x/status/5004";
      link.querySelector("time").click();
    });
    await p.frameLocator("#xm-post iframe").locator("main [data-xm-chain]").first().waitFor({ state: "attached" });
    const frame = p.frame({ name: "xm-post" });
    await frame.waitForFunction(() => window.replyTops?.length === 6);
    const samples = await frame.evaluate(() => window.replyTops);
    check(mode + " first reply stays mounted below the sort header as ancestors arrive",
      samples.every(y => y !== null && y > 0 && y < 100 && y === samples[0]), samples);
  } finally {
    await p.close();
  }
}

async function priorities(mode) {
  const p = await ctx.newPage();
  try {
    config.ui = mode === "client-web" ? mode : "x-web";
    config.np = mode === "Np";
    config.hold = true;
    const cdp = await ctx.newCDPSession(p);
    const initial = new Map();
    await cdp.send("Network.enable");
    cdp.on("Network.requestWillBeSent", ({ request, type }) => {
      if (type === "Image" && !initial.has(request.url)) initial.set(request.url, request.initialPriority);
    });
    await p.goto(home + "?slow", { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => document.querySelectorAll("[data-xm-placed]").length >= 16);
    await frames(p, 12);
    const visible = await p.evaluate(() => [...document.querySelectorAll('[data-xm-placed] img[src*="/slow-media/"]')].flatMap(img => {
      const r = img.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth || !img.checkVisibility()) return [];
      return [{ url: img.src, x: img.closest("[data-xm-placed]").getBoundingClientRect().x }];
    }));
    releaseSlowMedia();
    await p.waitForFunction(urls => urls.every(url => [...document.images].some(img => img.src === url && img.naturalWidth)), visible.map(v => v.url));
    const priorities = visible.map(v => initial.get(v.url));
    check(mode + " visible images in all four columns start at high request priority",
      new Set(visible.map(v => v.x)).size === 4 && priorities.every(v => v === "High" || v === "VeryHigh"), priorities);
  } finally {
    releaseSlowMedia();
    await p.close();
  }
}

async function warmPostReopen() {
  const p = await ctx.newPage();
  try {
    config.ui = "client-web";
    config.hold = false;
    await p.setViewportSize({ width: 1224, height: 763 });
    await p.goto(home);
    await p.waitForFunction(() => document.querySelectorAll("html[data-xm-ready] [data-xm-placed]").length >= 12);
    // Use post 5003 -> reply 5900 (the client-web fixture supports full thread rendering for 5000..5999).
    await p.evaluate(() => {
      const links = document.querySelectorAll('[data-xm-placed] [data-testid="tweet"] a[href*="/status/"]');
      links[0].setAttribute("href", "/x/status/5003");
      links[1].setAttribute("href", "/x/status/5900");
    });
    const links = p.locator('[data-xm-placed] [data-testid="tweet"] a[href*="/status/"]');
    // Open post A (/x/status/5003) and wait for its focal cell to mount.
    await links.nth(0).click();
    await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-post-open") && !document.documentElement.hasAttribute("data-xm-post-loading"));
    const frame = p.frame({ name: "xm-post" });
    await frame.waitForFunction(() => document.querySelector("main [data-xm-focal]") && location.pathname === "/x/status/5003");
    // Navigate A -> B inside the warm frame so tweet-5900 renders and frame history records A.
    await frame.locator('article:has(a[href="/x/status/5900"]) [data-testid="tweetText"]').first().click();
    await frame.waitForFunction(() => location.pathname === "/x/status/5900" && window.scroller?._cells?.get("tweet-5900")?.getElement?.() === document.querySelector("main [data-xm-focal]"));
    const hadPast = await frame.evaluate(() => !!window.__xmFrameHistory?.canGo(-1));
    // Simulate a secondary dialog/drawer list overwriting window.scroller.
    await frame.evaluate(() => { window.scroller = { _cells: new Map() }; });
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-open"));
    // Reopen post B from the home feed: loading clears immediately, focal is 5900, and Back closes the window.
    const t0 = Date.now();
    await links.nth(1).click();
    await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-post-open") && !document.documentElement.hasAttribute("data-xm-post-loading"), null, { timeout: 1500 });
    const elapsed = Date.now() - t0;
    const focalOk = await frame.evaluate(() => location.pathname === "/x/status/5900" && document.querySelector("main [data-xm-focal]")?.dataset.xmFocal === "5900");
    await p.goBack();
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-open"), null, { timeout: 1500 });
    check("client-web warm post-frame reopen clears loading, keeps focal B, and resets history",
      hadPast && elapsed < 1500 && focalOk, { hadPast, elapsed, focalOk });
  } finally {
    await p.close();
  }
}

async function expiredOverlayReload(ui) {
  const p = await ctx.newPage();
  let heldRoute = null;
  try {
    config.ui = ui;
    config.np = true;
    config.hold = false;
    await p.setViewportSize({ width: 1224, height: 763 });
    await p.goto(home);
    await p.waitForFunction(() => document.querySelectorAll("html[data-xm-ready] [data-xm-placed]").length >= 12);
    const entry = await p.evaluate(() => {
      const links = [...document.querySelectorAll('[data-xm-placed] article a[role="link"][href*="/status/"]')];
      links[0].setAttribute("href", "/x/status/5003");
      links[1].setAttribute("href", "/x/status/5900");
      window.__xmCommon.settings().panelKeep = 1;
      window.__xmClockShift = 0;
      const realNow = Date.now;
      Date.now = () => realNow() + window.__xmClockShift;
      return window.__xmPanelEntry || "/i/history";
    });
    const clickPost = (id) => p.evaluate((id) => {
      document.querySelector(`[data-xm-placed] article a[role="link"][href="/x/status/${id}"] time`).click();
    }, id);
    const waitPostReady = (id) => p.waitForFunction((id) => {
      if (!document.documentElement.matches("[data-xm-post-open]:not([data-xm-post-loading])")) return false;
      const win = document.querySelector("#xm-post iframe")?.contentWindow;
      const focal = win?.document?.querySelector("main [data-xm-focal]");
      return win?.location?.pathname === `/x/status/${id}` &&
        !!focal && (focal.dataset.xmFocal === id || !!focal.querySelector(`a[href="/x/status/${id}"]`));
    }, id, { timeout: 4000 });
    const expire = () => p.evaluate(() => { window.__xmClockShift += 2 * 60000; });

    await clickPost("5003");
    await waitPostReady("5003");
    await p.evaluate(() => {
      const f = document.querySelector("#xm-post iframe");
      window.__xmOldPostFrame = f;
      f.contentWindow.__xmOldPost = 1;
    });
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-open") && !history.state?.xmGuard, null, { timeout: 4000 });

    let onHeld;
    const heldPromise = new Promise((resolve) => { onHeld = resolve; });
    const matchUrl = (url) => ui === "x-web"
      ? url.pathname === "/x/status/5003"
      : entry === "/robots.txt"
        ? url.pathname === "/i/history"
        : url.pathname === "/i/history" && url.searchParams.get("xm-panel") === "/x/status/5003";
    await p.route(matchUrl, (route) => {
      if (!heldRoute) {
        heldRoute = route;
        onHeld();
      } else {
        route.continue();
      }
    });

    const reloadReq = p.waitForRequest((req) => matchUrl(new URL(req.url())), { timeout: 4000 });
    await expire();
    await clickPost("5003");
    await reloadReq;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(ui + " expired reload route was not intercepted")), 2000);
      heldPromise.then(() => { clearTimeout(timer); resolve(); });
    });
    await frames(p, 5);
    const stillMasked = await p.evaluate(() => {
      const current = document.querySelector("#xm-post iframe");
      const old = window.__xmOldPostFrame;
      return {
        open: document.documentElement.hasAttribute("data-xm-post-open"),
        loading: document.documentElement.hasAttribute("data-xm-post-loading"),
        frames: document.querySelectorAll("#xm-post iframe").length,
        oldDisconnected: !!old && !old.isConnected,
        replaced: !!current && current !== old,
      };
    });
    check(ui + " expired same-post slow reload discards old iframe and keeps loading mask armed",
      stillMasked.open && stillMasked.loading && stillMasked.frames === 1 &&
      stillMasked.oldDisconnected && stillMasked.replaced, stillMasked);

    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-open") && !history.state?.xmGuard, null, { timeout: 4000 });
    await clickPost("5900");
    await waitPostReady("5900");
    const lateRoute = heldRoute;
    heldRoute = null;
    await lateRoute.continue().catch(() => {});
    await p.unroute(matchUrl);
    await frames(p, 8);
    const stayedB = await p.evaluate(() => {
      const f = document.querySelector("#xm-post iframe");
      const win = f?.contentWindow;
      const focal = win?.document?.querySelector("main [data-xm-focal]");
      return {
        open: document.documentElement.hasAttribute("data-xm-post-open"),
        loading: document.documentElement.hasAttribute("data-xm-post-loading"),
        frames: document.querySelectorAll("#xm-post iframe").length,
        href: f?.dataset.xmHref,
        path: win?.location?.pathname,
        focalOk: !!focal && (focal.dataset.xmFocal === "5900" || !!focal.querySelector('a[href="/x/status/5900"]')),
        old: !!win?.__xmOldPost,
      };
    });
    check(ui + " late slow response from closed post A cannot overwrite post B",
      stayedB.open && !stayedB.loading && stayedB.frames === 1 && stayedB.href === "/x/status/5900" &&
      stayedB.path === "/x/status/5900" && stayedB.focalOk && !stayedB.old, stayedB);

    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-open") && !history.state?.xmGuard);
    await p.evaluate(() => { document.querySelector("#xm-post iframe").contentWindow.__xmOldPost = 1; });
    await expire();
    await clickPost("5900");
    await waitPostReady("5900");
    await p.waitForFunction(() => history.state?.xmGuard === "middle");
    const postReloaded = await p.evaluate(() => !document.querySelector("#xm-post iframe").contentWindow.__xmOldPost);
    await p.goBack({ waitUntil: "commit" });
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-open") && !history.state?.xmGuard, null, { timeout: 2500 });
    const postBackClosed = await p.evaluate(() => ({
      open: document.documentElement.hasAttribute("data-xm-post-open"),
      path: location.pathname,
      guard: history.state?.xmGuard || null,
    }));
    check(ui + " expired post reload closes on a single browser Back",
      postReloaded && !postBackClosed.open && postBackClosed.path === "/home" && !postBackClosed.guard,
      { postReloaded, postBackClosed });

    const navNotifications = p.locator('nav a[href="/notifications"]').first();
    await navNotifications.click();
    await p.waitForFunction(() => {
      const f = document.querySelector("#xm-panel iframe[data-xm-shown]");
      return document.documentElement.hasAttribute("data-xm-panel-open") &&
        history.state?.xmGuard === "middle" &&
        f?.contentWindow?.location?.pathname === "/notifications" &&
        !!f.contentDocument?.querySelector("article");
    });
    await p.evaluate(() => { document.querySelector("#xm-panel iframe[data-xm-shown]").contentWindow.__xmOldPanel = 1; });
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open") && !history.state?.xmGuard);
    await expire();
    let heldExpPanel = null;
    let onHeldExp;
    const heldExpPromise = new Promise((resolve) => { onHeldExp = resolve; });
    const matchExpPanel = (url) => ui === "x-web"
      ? url.pathname === "/notifications"
      : entry === "/robots.txt"
        ? url.pathname === "/i/history"
        : url.pathname === "/i/history" && url.searchParams.get("xm-panel") === "/notifications";
    await p.route(matchExpPanel, (route) => {
      if (!heldExpPanel) {
        heldExpPanel = route;
        onHeldExp();
      } else {
        route.continue();
      }
    });
    await navNotifications.click();
    await heldExpPromise;
    await frames(p, 3);
    const expMasked = await p.evaluate(() => ({
      open: document.documentElement.hasAttribute("data-xm-panel-open"),
      loading: document.documentElement.hasAttribute("data-xm-panel-loading"),
      opacity: getComputedStyle(document.querySelector("#xm-panel iframe[data-xm-shown]")).opacity,
    }));
    const expRoute = heldExpPanel;
    heldExpPanel = null;
    await expRoute.continue().catch(() => {});
    await p.unroute(matchExpPanel);
    await p.waitForFunction(() => {
      const f = document.querySelector("#xm-panel iframe[data-xm-shown]");
      return document.documentElement.hasAttribute("data-xm-panel-open") &&
        !document.documentElement.hasAttribute("data-xm-panel-loading") &&
        history.state?.xmGuard === "middle" &&
        !f?.contentWindow?.__xmOldPanel &&
        f?.contentWindow?.location?.pathname === "/notifications" &&
        !!f.contentDocument?.querySelector("article");
    });
    await p.goBack({ waitUntil: "commit" });
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open") && !history.state?.xmGuard, null, { timeout: 2500 });
    const panelBackClosed = await p.evaluate(() => ({
      open: document.documentElement.hasAttribute("data-xm-panel-open"),
      path: location.pathname,
      guard: history.state?.xmGuard || null,
    }));
    check(ui + " expired side panel reload arms loading shield and closes on a single browser Back",
      expMasked.open && expMasked.loading && expMasked.opacity === "0" &&
      !panelBackClosed.open && panelBackClosed.path === "/home" && !panelBackClosed.guard, { expMasked, panelBackClosed });
  } finally {
    await heldRoute?.abort().catch(() => {});
    await p.close();
  }
}

async function panelColdWarmAndStability(ui) {
  const p = await ctx.newPage();
  let heldRoute = null;
  try {
    config.ui = ui;
    config.np = false;
    config.hold = false;
    await p.setViewportSize({ width: 1224, height: 763 });
    await p.goto(home);
    await p.waitForFunction(() => document.querySelectorAll("html[data-xm-ready] [data-xm-placed]").length >= 16);
    await p.evaluate(() => scrollTo(0, 400));
    await frames(p, 16);
    const entry = await p.evaluate(() => window.__xmPanelEntry || "/i/history");

    let onHeld;
    const heldPromise = new Promise((resolve) => { onHeld = resolve; });
    const matchPanel = (url) => ui === "x-web"
      ? url.pathname === "/notifications"
      : entry === "/robots.txt"
        ? url.pathname === "/i/history"
        : url.pathname === "/i/history" && url.searchParams.get("xm-panel") === "/notifications";
    await p.route(matchPanel, (route) => {
      if (!heldRoute) {
        heldRoute = route;
        onHeld();
      } else {
        route.continue();
      }
    });

    const beforeOpen = await p.evaluate(() => ({ sr: history.scrollRestoration, y: scrollY }));
    const navNotifications = p.locator('nav a[href="/notifications"]').first();
    await navNotifications.click();
    await heldPromise;
    await frames(p, 3);
    const coldLoading = await p.evaluate(() => {
      const root = document.documentElement;
      const panel = document.querySelector("#xm-panel");
      const scrim = document.querySelector("#xm-panel-scrim");
      const iframe = document.querySelector("#xm-panel iframe[data-xm-shown]");
      const r = panel.getBoundingClientRect();
      const hit = document.elementFromPoint(Math.floor(r.left + r.width / 2), Math.floor(r.top + r.height / 2));
      const ps = getComputedStyle(panel);
      const is = getComputedStyle(iframe);
      const after = getComputedStyle(panel, "::after");
      return {
        open: root.hasAttribute("data-xm-panel-open"),
        loading: root.hasAttribute("data-xm-panel-loading"),
        sr: history.scrollRestoration,
        opacity: is.opacity,
        vis: is.visibility,
        hitFrame: hit === iframe,
        spinnerPtr: after.pointerEvents,
        scrimBeforePanel: !!(scrim.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING),
        contain: ps.contain,
        isolation: ps.isolation,
      };
    });
    check(ui + " cold side panel arms loading shield, isolates compositor above scrim, preserves hit-testing, and locks scrollRestoration",
      beforeOpen.sr === "auto" && beforeOpen.y === 400 && coldLoading.open && coldLoading.loading &&
      coldLoading.sr === "manual" && coldLoading.opacity === "0" && coldLoading.vis === "visible" &&
      coldLoading.hitFrame && coldLoading.spinnerPtr === "none" && coldLoading.scrimBeforePanel &&
      coldLoading.contain === "strict" && coldLoading.isolation === "isolate", { beforeOpen, coldLoading });

    const r = heldRoute;
    heldRoute = null;
    await r.continue().catch(() => {});
    await p.unroute(matchPanel);
    await p.waitForFunction(() => {
      const root = document.documentElement;
      const f = document.querySelector("#xm-panel iframe[data-xm-shown]");
      return root.hasAttribute("data-xm-panel-open") && !root.hasAttribute("data-xm-panel-loading") &&
        f?.contentDocument?.querySelector("article")?.offsetWidth > 0 && getComputedStyle(f).opacity === "1";
    }, null, { timeout: 4000 });

    // Steady-state open-panel stability: freeze background board churn and shield html attributes.
    await p.evaluate(() => {
      window.__bgNotifies = 0;
      if (window.__feed) {
        const orig = window.__feed.v.notify;
        window.__restoreNotify = () => { window.__feed.v.notify = orig; };
        window.__feed.v.notify = (...args) => { window.__bgNotifies++; return orig.apply(window.__feed.v, args); };
        window.__feed.update([null, { ...window.__feed.tweet(9801), sort_index: "2999999999999999999" }, ...window.__feed.items]);
      } else {
        const orig = window.scroller._scheduleCriticalUpdate;
        window.__restoreNotify = () => { window.scroller._scheduleCriticalUpdate = orig; };
        window.scroller._scheduleCriticalUpdate = (...args) => { window.__bgNotifies++; return orig.apply(window.scroller, args); };
        window.__barH = 48;
        window.scroller.props.list = [
          { id: "newEntriesItem", sortIndex: "-1", data: { type: "newEntries", content: { count: 12 } } },
          { id: "tweet-9801" },
          ...window.scroller.props.list,
        ];
      }
      // Simulate React <html> reconciliation stripping extension attributes on both top and panel frame.
      const frameRoot = document.querySelector("#xm-panel iframe[data-xm-shown]").contentDocument.documentElement;
      frameRoot.removeAttribute("data-xm-panel");
      document.documentElement.removeAttribute("data-xm-panel-open");
      document.documentElement.removeAttribute("data-xm-ready");
    });
    await frames(p, 10);
    const heldStable = await p.evaluate(() => {
      const root = document.documentElement;
      const frameRoot = document.querySelector("#xm-panel iframe[data-xm-shown]").contentDocument.documentElement;
      return {
        notifies: window.__bgNotifies,
        y: scrollY,
        panelAttr: frameRoot.hasAttribute("data-xm-panel"),
        openAttr: root.hasAttribute("data-xm-panel-open"),
        readyAttr: root.hasAttribute("data-xm-ready"),
        queuedPlaced: !!document.querySelector('[data-xm-placed] [data-href="/x/status/9801"], [data-xm-placed] a[href="/x/status/9801"]'),
      };
    });
    check(ui + " open side panel freezes background virtualizer churn, keeps scrollY, and shields html attributes",
      heldStable.notifies === 0 && heldStable.y === 400 && heldStable.panelAttr &&
      heldStable.openAttr && heldStable.readyAttr && !heldStable.queuedPlaced, heldStable);

    // Closing via Escape restores scrollRestoration and immediately resumes queued feed placement.
    await p.evaluate(() => window.__restoreNotify?.());
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open") &&
      !history.state?.xmGuard && history.scrollRestoration === "auto", null, { timeout: 3000 });
    await p.evaluate(() => scrollTo(0, 0));
    await p.waitForFunction(() =>
      !!document.querySelector('[data-xm-placed] [data-href="/x/status/9801"], [data-xm-placed] a[href="/x/status/9801"]'),
    null, { timeout: 3000 });
    const afterEsc = await p.evaluate(() => ({ sr: history.scrollRestoration, placed: true }));
    check(ui + " closing panel via Escape restores scrollRestoration and resumes queued feed updates",
      afterEsc.sr === "auto" && afterEsc.placed, afterEsc);

    // Warm cached reopen skips data-xm-panel-loading (0ms), and Back close restores scrollRestoration.
    await p.evaluate(() => {
      scrollTo(0, 400);
      window.__warmLoadingSeen = false;
      window.__warmObs = new MutationObserver(() => {
        if (document.documentElement.hasAttribute("data-xm-panel-loading")) window.__warmLoadingSeen = true;
      });
      window.__warmObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-xm-panel-loading"] });
    });
    await frames(p, 3);
    await navNotifications.click();
    await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-panel-open") && history.state?.xmGuard === "middle");
    await frames(p, 3);
    const warmOpen = await p.evaluate(() => {
      window.__warmObs?.disconnect();
      return {
        loadingSeen: window.__warmLoadingSeen,
        loadingNow: document.documentElement.hasAttribute("data-xm-panel-loading"),
        sr: history.scrollRestoration,
        opacity: getComputedStyle(document.querySelector("#xm-panel iframe[data-xm-shown]")).opacity,
      };
    });
    await p.goBack({ waitUntil: "commit" });
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open") &&
      !history.state?.xmGuard && history.scrollRestoration === "auto", null, { timeout: 3000 });
    const afterBack = await p.evaluate(() => ({ sr: history.scrollRestoration, y: scrollY }));
    check(ui + " warm cached panel reopens without loading flash and browser Back restores scrollRestoration",
      !warmOpen.loadingSeen && !warmOpen.loadingNow && warmOpen.sr === "manual" &&
      warmOpen.opacity === "1" && afterBack.sr === "auto" && afterBack.y === 400, { warmOpen, afterBack });

    // Self-reload recovery on a shown client-web panel re-arms data-xm-panel-loading during recovery.
    if (ui === "client-web") {
      await navNotifications.click();
      await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-panel-open") && history.state?.xmGuard === "middle");
      let onHeldRec;
      const heldRecPromise = new Promise((resolve) => { onHeldRec = resolve; });
      await p.route(matchPanel, (route) => {
        if (!heldRoute) {
          heldRoute = route;
          onHeldRec();
        } else {
          route.continue();
        }
      });
      // Simulate a refused frame navigation so client-web's load recovery re-enters panelEntryUrl.
      await p.evaluate(() => {
        const f = document.querySelector("#xm-panel iframe[data-xm-shown]");
        f.contentDocument.documentElement.removeAttribute("data-xm-panel");
        f.contentDocument.documentElement.removeAttribute("data-xm-entry");
        f.dispatchEvent(new Event("load"));
      });
      await heldRecPromise;
      await frames(p, 3);
      const recLoading = await p.evaluate(() => ({
        open: document.documentElement.hasAttribute("data-xm-panel-open"),
        loading: document.documentElement.hasAttribute("data-xm-panel-loading"),
        opacity: getComputedStyle(document.querySelector("#xm-panel iframe[data-xm-shown]")).opacity,
      }));
      const recRoute = heldRoute;
      heldRoute = null;
      await recRoute.continue().catch(() => {});
      await p.unroute(matchPanel);
      await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-loading") &&
        document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector("article")?.offsetWidth > 0, null, { timeout: 4000 });
      await p.keyboard.press("Escape");
      await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open") && !history.state?.xmGuard);
      check("client-web self-reload recovery on shown side panel re-arms loading shield until mounted",
        recLoading.open && recLoading.loading && recLoading.opacity === "0", recLoading);
    }

    // Standing down on viewport shrink (<900px) while a panel is open restores scrollRestoration on the base entry.
    await navNotifications.click();
    await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-panel-open") && history.state?.xmGuard === "middle");
    await p.setViewportSize({ width: 840, height: 763 });
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-on") &&
      !document.documentElement.hasAttribute("data-xm-panel-open") && !history.state?.xmGuard &&
      history.scrollRestoration === "auto", null, { timeout: 3000 });
    const afterShrink = await p.evaluate(() => ({ sr: history.scrollRestoration, guard: history.state?.xmGuard || null }));
    await p.setViewportSize({ width: 1224, height: 763 });
    check(ui + " exiting layout on narrow viewport restores history.scrollRestoration on the original entry",
      afterShrink.sr === "auto" && !afterShrink.guard, afterShrink);
  } finally {
    await heldRoute?.abort().catch(() => {});
    await p.close();
  }
}

async function copyUrlAndFrameCompat() {
  const p = await ctx.newPage();
  try {
    // 1) Np virtualizer: recycled slot clears [data-xm-copied] and copies newly bound URL; RNW column-wrapper stays horizontal.
    config.ui = "x-web";
    config.np = true;
    config.hold = false;
    await p.setViewportSize({ width: 1224, height: 763 });
    await p.goto(home);
    await p.waitForFunction(() => document.querySelectorAll("html[data-xm-ready] [data-xm-placed] .xm-copy-url").length >= 12);
    const recycleRes = await p.evaluate(async () => {
      const copied = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });
      const row = document.querySelector('[data-xm-placed] li[data-index], li[data-index][data-xm-placed]');
      const art = row.querySelector("article");
      const btn = art.querySelector(".xm-copy-url");
      btn.click();
      await window.__until(() => copied.length === 1 && btn.hasAttribute("data-xm-copied"));
      // Simulate pooled row reuse with a new data-key and new post link (before next frame re-renders Np slot).
      art.querySelector('a[href*="/status/"]').setAttribute("href", "/recycled_user/status/999001?s=20&t=r1");
      row.dataset.key = "tweet-999001";
      await Promise.resolve();
      const clearedOnRecycle = !btn.hasAttribute("data-xm-copied");
      btn.click();
      await window.__until(() => copied.length === 2);
      // Stale in-flight clipboard write resolving after row recycle must NOT mark [data-xm-copied] on the reused slot.
      let finishCopy;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: (t) => new Promise((res) => { copied.push(t); finishCopy = res; }) },
      });
      art.querySelector('a[href*="/status/"]').setAttribute("href", "/stale_user/status/999002");
      row.dataset.key = "tweet-999002";
      await Promise.resolve();
      btn.click();
      art.querySelector('a[href*="/status/"]').setAttribute("href", "/reused_user/status/999003");
      row.dataset.key = "tweet-999003";
      finishCopy();
      await window.__frames(2);
      const staleRecycleBlocked = !btn.hasAttribute("data-xm-copied");
      // In-place URL mutation without data-key change also blocks stale async copied mark.
      btn.click();
      art.querySelector('a[href*="/status/"]').setAttribute("href", "/inplace_user/status/999004");
      finishCopy();
      await window.__frames(2);
      const staleInPlaceBlocked = !btn.hasAttribute("data-xm-copied");
      // Verify single-child flex-column RNW wrapper inside a row header places .xm-copy-url beside wrapper horizontally.
      const rnwHost = document.createElement("article");
      rnwHost.id = "rnw-test-art";
      rnwHost.innerHTML = '<div id="rnw-row" style="display:flex;flex-direction:row"><div id="rnw-col" style="display:flex;flex-direction:column"><button type="button" data-testid="caret" aria-haspopup="menu"><svg width="16" height="16"></svg></button></div></div><a href="/rnw/status/333?s=20"><time>1h</time></a>';
      document.querySelector("main").append(rnwHost);
      await window.__frames(3);
      const rnwBtn = rnwHost.querySelector(".xm-copy-url");
      const rnwOk = rnwBtn?.parentElement?.id === "rnw-row" && rnwBtn.nextElementSibling?.id === "rnw-col";
      rnwHost.remove();
      // X's real header: the caret sits in three single-child wrappers and the Grok (and promo) icons are
      // siblings of the outermost one; copy sits left of the whole icon cluster.
      const grokHost = document.createElement("article");
      grokHost.innerHTML = '<div id="grok-head" style="display:flex;flex-direction:row"><div id="grok-name"><span>Alice</span></div>' +
        '<div id="grok-outer"><div id="grok-row" style="display:flex;flex-direction:row">' +
        '<div id="grok-promo"><a href="/i/ads"><svg width="16" height="16"></svg></a></div>' +
        '<div id="grok-btn" style="display:flex;flex-direction:row"><button type="button" aria-label="Grok actions"><div><svg width="16" height="16"></svg></div></button></div>' +
        '<div id="grok-wrap" style="display:flex;flex-direction:row"><div><div style="display:flex;flex-direction:row">' +
        '<button type="button" data-testid="caret" aria-haspopup="menu"><svg width="16" height="16"></svg></button></div></div></div>' +
        '</div></div></div><a href="/grok_user/status/444?s=20"><time>1h</time></a>';
      document.querySelector("main").append(grokHost);
      await window.__frames(3);
      const grokBtn = grokHost.querySelector(".xm-copy-url");
      const grokOk = grokBtn?.parentElement?.id === "grok-row" && grokBtn.nextElementSibling?.id === "grok-promo" &&
        !grokBtn.previousElementSibling && grokHost.querySelectorAll(".xm-copy-url").length === 1;
      grokHost.remove();
      return { copied, clearedOnRecycle, staleRecycleBlocked, staleInPlaceBlocked, rnwOk, grokOk };
    });
    check("Np recycled slot clears copied state, blocks stale async copy marks, copies updated URL, handles RNW column caret wrapper, and sits left of Grok/promo icons",
      recycleRes.clearedOnRecycle && recycleRes.staleRecycleBlocked && recycleRes.staleInPlaceBlocked &&
      recycleRes.copied[1] === "https://x.com/recycled_user/status/999001" && recycleRes.rnwOk && recycleRes.grokOk, recycleRes);

    // 2) client-web #xm-post focal/replies & #xm-panel tweets expose .xm-copy-url cleanly.
    config.ui = "client-web";
    await p.goto(home);
    await p.waitForFunction(() => document.querySelectorAll("html[data-xm-ready] [data-xm-placed] .xm-copy-url").length >= 12);
    await p.evaluate(() => {
      const a = document.querySelector('[data-xm-placed] article a[href*="/status/"]');
      a.setAttribute("href", "/x/status/5003");
      a.click();
    });
    await p.waitForFunction(() => document.documentElement.matches("[data-xm-post-open]:not([data-xm-post-loading])"));
    const pf = p.frame({ name: "xm-post" });
    await pf.waitForFunction(() => document.querySelector("[data-xm-focal] .xm-copy-url") &&
      document.querySelector('[data-testid="cellInnerDiv"]:not([data-xm-focal]):not([data-xm-chain]) .xm-copy-url'));
    const cwPostCopy = await pf.evaluate(async () => {
      const copied = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });
      document.querySelector("[data-xm-focal] .xm-copy-url").click();
      await window.__until(() => copied.length === 1);
      const repBtn = document.querySelector('[data-testid="cellInnerDiv"]:not([data-xm-focal]):not([data-xm-chain]) .xm-copy-url');
      repBtn.click();
      await window.__until(() => copied.length === 2 && repBtn.hasAttribute("data-xm-copied"));
      return { copied, path: location.pathname };
    });
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-open"));
    await p.locator('[data-testid="AppTabBar_Profile_Link"]').click();
    await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector(".xm-copy-url"));
    const panelF = p.frames().find((f) => new URL(f.url()).pathname === "/inkks");
    const cwPanelCopy = await panelF.evaluate(async () => {
      const copied = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });
      const btn = document.querySelector(".xm-copy-url");
      btn.click();
      await window.__until(() => copied.length === 1 && btn.hasAttribute("data-xm-copied"));
      return { copied, postOpen: window.top.document.documentElement.hasAttribute("data-xm-post-open") };
    });
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open"));
    check("client-web post window focal/replies and side panel tweets copy clean URLs without navigating",
      cwPostCopy.copied[0] === "https://x.com/x/status/5003" &&
      /^https:\/\/x\.com\/x\/status\/59\d+$/.test(cwPostCopy.copied[1]) && cwPostCopy.path === "/x/status/5003" &&
      cwPanelCopy.copied[0] === "https://x.com/z/status/5003" && !cwPanelCopy.postOpen,
      { cwPostCopy, cwPanelCopy });
  } finally {
    await p.close();
  }
}

async function accountWheelDwellCompat(ui) {
  const p = await ctx.newPage();
  try {
    config.ui = ui;
    config.np = false;
    config.hold = false;
    await p.setViewportSize({ width: 1224, height: 763 });
    await p.goto(home);
    await p.waitForFunction(() => document.querySelectorAll("html[data-xm-ready] [data-xm-placed]").length >= 12);
    await p.evaluate((ui) => {
      localStorage.setItem("xm-settings", JSON.stringify({ ...window.__xmCommon.settings(), lang: "en" }));
      dispatchEvent(new Event("xm-settings"));
      window.__switched = null;
      window.__leaks = 0;
      let btn;
      if (ui === "x-web") {
        btn = document.querySelector("#account-switcher");
        btn.style.cssText = "position:fixed;left:12px;bottom:12px;width:48px;height:48px;z-index:20";
        btn.__reactFiber$mock = { return: { memoizedProps: { accounts: [
          { id: "1", handle: "alice", name: "Alice One", avatarUrl: "/mock-photo.svg?alice", isActive: true },
          { id: "2", handle: "bob", name: "Bob Two", avatarUrl: "/mock-photo.svg?bob", isActive: false },
        ] } } };
      } else {
        btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.testid = "SideNav_AccountSwitcher_Button";
        btn.style.cssText = "position:fixed;left:12px;bottom:12px;width:48px;height:48px;z-index:20";
        btn.innerHTML = '<img src="/mock-photo.svg?alice">';
        const state = {
          session: { userId: "1" },
          multiAccount: { userIds: ["1", "2"] },
          entities: { users: { entities: {
            1: { id_str: "1", screen_name: "alice", name: "Alice One", profile_image_url_https: "/mock-photo.svg?alice" },
            2: { id_str: "2", screen_name: "bob", name: "Bob Two", profile_image_url_https: "/mock-photo.svg?bob" },
          } } },
        };
        btn.__reactFiber$mock = { return: { memoizedProps: { store: { getState: () => state } } } };
        document.querySelector('header[role="banner"]').append(btn);
      }
      btn.onclick = () => {
        btn.setAttribute("aria-expanded", "true");
        const menu = document.createElement("div");
        menu.id = "compat-acct-menu";
        menu.setAttribute(ui === "x-web" ? "role" : "data-testid", ui === "x-web" ? "menu" : "AccountSwitcher_Container");
        const row = document.createElement("button");
        row.type = "button";
        row.setAttribute(ui === "x-web" ? "role" : "data-testid", ui === "x-web" ? "menuitem" : "UserCell");
        row.innerHTML = '<div class="x-avatar"><img src="/mock-photo.svg?bob"></div><span>Bob Two</span>@bob';
        row.onclick = () => { window.__switched = "bob"; menu.remove(); btn.setAttribute("aria-expanded", "false"); };
        const logout = document.createElement("a");
        logout.href = "/logout";
        logout.textContent = "Log out @alice";
        menu.append(row, logout);
        document.body.append(menu);
        const cs = getComputedStyle(menu);
        const r = menu.getBoundingClientRect();
        if (cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0 && r.right > 0) window.__leaks++;
      };
    }, ui);
    await frames(p, 3);
    const spinBurst = (...deltas) => p.evaluate(({ deltas, ui }) => {
      const sel = ui === "x-web" ? "#account-switcher" : '[data-testid="SideNav_AccountSwitcher_Button"]';
      for (const deltaY of deltas) {
        const target = document.getElementById("xm-acct-wheel") || document.querySelector(sel);
        target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY }));
      }
    }, { deltas, ui });

    const at = (end) => p.waitForFunction((e) => performance.now() >= e, end);
    const snap = () => p.evaluate(() => {
      const w = document.getElementById("xm-acct-wheel");
      return {
        open: !!w,
        handle: w?.dataset.xmAcctHandle,
        same: !!w?.hasAttribute("data-xm-acct-same"),
        dwell: !!w?.hasAttribute("data-xm-acct-dwell"),
        p: parseFloat(w?.style.getPropertyValue("--xm-dwell-p") || "0"),
        nudge: parseFloat(w?.style.getPropertyValue("--xm-nudge") || "0"),
        nudging: !!w?.hasAttribute("data-xm-acct-nudging"),
        ringGap: (() => {
          const c = (el) => { const r = el?.getBoundingClientRect(); return r ? [r.left + r.width / 2, r.top + r.height / 2] : null; };
          const a = c(w?.querySelector(".xm-acct-focal-ring")), b = c(w?.querySelector(".xm-acct-bead[data-xm-acct-focal]"));
          return a && b ? Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]) * 10) / 10 : -1;
        })(),
        status: w?.querySelector(".xm-acct-status")?.textContent ?? null,
        switched: window.__switched,
      };
    });

    // Open onto bob (2-account roster); the ring starts filling, no text, no switch yet.
    await spinBurst(120, 120);
    const rest = await snap();
    // Small jittery input (±6px every ~40ms for 1.2s) slows the ring instead of restarting or stepping it.
    const heldFor = await p.evaluate(async (ui) => {
      const sel = ui === "x-web" ? "#account-switcher" : '[data-testid="SideNav_AccountSwitcher_Button"]';
      const t0 = performance.now();
      for (let i = 0; performance.now() - t0 < 1200; i++) {
        const next = performance.now() + 40;
        await window.__until(() => performance.now() >= next);
        const target = document.getElementById("xm-acct-wheel") || document.querySelector(sel);
        target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: i % 2 ? -6 : 6 }));
      }
      return performance.now() - t0;
    }, ui);
    const held = await snap();
    // A sub-step push leans the beads like a detent, then springs back once input stops.
    await spinBurst(30);
    await frames(p, 6);
    const leaned = await snap();
    await p.waitForFunction(() => !document.getElementById("xm-acct-wheel")?.hasAttribute("data-xm-acct-nudging"), null, { timeout: 1000 });
    const released = await snap();
    // Reverse scroll returns to active alice: "Current", no dwell, and staying still never commits.
    await spinBurst(-120);
    const backAt = await p.evaluate(() => performance.now());
    await at(backAt + 1100);
    const backActive = await snap();
    // Step to bob and hold still: the ring drains and sucks bob in with zero menu leaks.
    await spinBurst(120);
    const goAt = await p.evaluate(() => performance.now());
    await p.waitForFunction(() => window.__switched === "bob" && !document.getElementById("xm-acct-wheel") &&
      !document.documentElement.hasAttribute("data-xm-switching"), null, { timeout: 3000 });
    const done = await p.evaluate((goAt) => ({ switched: window.__switched, leaks: window.__leaks, after: performance.now() - goAt }), goAt);
    check(ui + " 2-account turntable only selects on wheel, slows the ring under small input with a detent lean, never commits the current account, and sucks in after stillness",
      rest.handle === "bob" && rest.dwell && rest.status === "" && rest.switched === null &&
      held.open && held.handle === "bob" && held.dwell && held.p > 0.2 && held.p < 0.7 && held.switched === null && heldFor >= 1200 &&
      leaned.open && leaned.handle === "bob" && leaned.nudging && leaned.nudge > 0 && leaned.ringGap >= 0 && leaned.ringGap < 2 &&
      released.ringGap >= 0 && released.ringGap < 2 &&
      released.open && released.handle === "bob" && released.nudge === 0 && released.p >= leaned.p && released.switched === null &&
      backActive.open && backActive.handle === "alice" && backActive.same && !backActive.dwell &&
      backActive.status === "Current" && backActive.switched === null &&
      done.switched === "bob" && done.leaks === 0 && done.after >= 800,
      { rest, held, heldFor, leaned, released, backActive, done });
  } finally {
    await p.close();
  }
}

try {
  for (const mode of ["TanStack", "Np"]) await variations(mode);
  for (const mode of ["TanStack", "Np", "client-web"]) await priorities(mode);
  await warmPostReopen();
  for (const ui of ["x-web", "client-web"]) await expiredOverlayReload(ui);
  for (const ui of ["x-web", "client-web"]) await panelColdWarmAndStability(ui);
  await copyUrlAndFrameCompat();
  for (const ui of ["x-web", "client-web"]) await accountWheelDwellCompat(ui);
  finish();
} finally {
  await close();
}
