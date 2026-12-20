import { site } from "./site.mjs";
import { frames, loadingHome, checkReadySurface } from "./helpers.mjs";
import { installVisualAuditor } from "./auditor.mjs";

const { ctx, check, config, releaseSlowMedia, requests, hits, errors, close, finish } = await site();
const home = "https://x.com/home";
const board = "html[data-xm-on][data-xm-ready] [data-xm-placed]";
const post = "#xm-post iframe";
const panel = "#xm-panel iframe[data-xm-shown]";
const failures = [];
await ctx.addInitScript(installVisualAuditor);

async function journey(name, mode, run, query = "") {
  const p = await ctx.newPage();
  const start = hits.length;
  const layoutErrors = [];
  p.on("console", message => {
    if (message.type() === "error" && message.text().includes("[x-masonry]")) layoutErrors.push(message.text());
  });
  const from = errors.length;
  config.ui = mode === "client-web" ? mode : "x-web";
  config.np = mode === "Np";
  config.hold = query.includes("slow");
  const count = async () => p.evaluate(() => {
    const cards = [...document.querySelectorAll("[data-xm-placed]")];
    return new Set(cards.map(el => el.getBoundingClientRect().left)).size;
  });
  const wait = predicate => p.waitForFunction(predicate);
  const auditNow = label => p.evaluate(label => window.auditNow(label), label);
  const action = async (label, perform) => {
    await perform();
    await p.evaluate(async label => {
      await window.__frames();
      window.auditNow(label);
    }, label);
  };
  const click = selector => action(selector, () => p.locator(selector).click());
  const inside = (frame, selector) => action(selector, () => p.frameLocator(frame).locator(selector).click());
  const key = value => action(value, () => p.keyboard.press(value));
  const blank = (layer, x) => action(layer + " backdrop", async () => {
    check(layer + " receives blank click at " + x,
      await p.evaluate(([layer, x]) => document.elementFromPoint(x, 450)?.id === "xm-" + layer + "-scrim", [layer, x]));
    await p.mouse.click(x, 450);
    await p.waitForFunction(layer => !document.documentElement.hasAttribute("data-xm-" + layer + "-open"), layer);
  });
  const wheel = (x, y, dy, dx = 0) => action("wheel", async () => {
    await p.mouse.move(x, y);
    await p.mouse.wheel(dx, dy);
  });
  const card = async selector => {
    const point = await p.evaluate(selector => {
      for (const el of document.querySelectorAll("[data-xm-placed] " + selector)) {
        const r = el.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        if (x > 120 && x < 1450 && y > 100 && y < 800 && el.contains(document.elementFromPoint(x, y)))
          return { x, y };
      }
    }, selector);
    if (!point) throw Error("no clickable card " + selector);
    return point;
  };
  const clickCard = async selector => {
    const { x, y } = await card(selector);
    await action("card " + selector, () => p.mouse.click(x, y));
  };
  const ready = async () => {
    await wait(() => document.querySelectorAll("html[data-xm-on][data-xm-ready] [data-xm-placed]").length >= 16);
    await frames(p);
  };
  const thread = async () => {
    await wait(() => document.documentElement.matches("[data-xm-post-open]:not([data-xm-post-loading])") &&
      document.querySelector("#xm-post iframe")?.contentDocument?.querySelector("main [data-xm-focal]"));
    return p.frame({ name: "xm-post" });
  };
  const photo = async () => {
    const y = await p.evaluate(() => scrollY);
    await clickCard("a.card-photo");
    check("native photo opens over the locked board", await p.locator("#lightbox").isVisible() &&
      /\/x\/status\/\d+\/photo\/1$/.test(p.url()) && await p.locator(board).count() > 0 && await p.evaluate(() => scrollY) === y);
  };
  const rail = async path => {
    await click(`#rail nav a[href="${path}"]`);
    await p.waitForFunction(path => {
      const f = document.querySelector("#xm-panel iframe[data-xm-shown]");
      return document.documentElement.hasAttribute("data-xm-panel-open") && f?.dataset.xmHref === path &&
        f.contentDocument?.location.pathname === path && f.contentDocument.querySelector("article");
    }, path);
    await auditNow("panel " + path);
  };
  console.log("Running", name);
  try {
    if (run === hydration) {
      await p.goto("https://x.com/robots.txt");
      await loadingHome(p, check, "x-web");
      check("hydration restores the UI and layout before paint", await p.evaluate(() =>
        window.__shielded && !window.__feed && !window.__accountWarmups && !localStorage.getItem("xm-avatars")));
      await p.evaluate(() => document.querySelector('[role="tab"]').click());
    } else {
      await p.goto(home + query, { waitUntil: "domcontentloaded" });
    }
    await ready();
    check(name + " starts in four columns", await count() === 4 && await p.evaluate(() => document.documentElement.dataset.xmUi) === config.ui);
    await run({ p, wait, action, click, inside, key, blank, wheel, card, clickCard, ready, thread, photo, rail, start, auditNow });
    await frames(p);
    await auditNow(name);
    const audit = await p.evaluate(() => window.audit);
    check(name + " visual audit", audit.frames > 0 && !audit.violations.length, audit);
    check(name + " page errors", errors.length === from && !layoutErrors.length, [...errors.slice(from), ...layoutErrors]);
  } catch (error) {
    failures.push(name);
    const state = await p.evaluate(() => ({
      y: scrollY, url: location.href, attrs: document.documentElement.outerHTML.split(">")[0], audit: window.audit,
      depth: window.modalDepth, history: history.state, frames: [...document.querySelectorAll("iframe")].map(f => f.contentWindow.location.href),
    })).catch(() => p.url());
    console.error("FAIL " + name, error, JSON.stringify(state), errors.slice(from, from + 3), layoutErrors.slice(0, 3));
  } finally {
    releaseSlowMedia();
    await p.close();
  }
}

async function hydration({ p, wait, action, click }) {
  await checkReadySurface(p, check);
  check("More stays closed during cold start", await p.evaluate(() => !window.__moreMenuClicks));
  await wait(() => document.querySelector("#xm-post iframe")?.contentWindow.__loadId);
  const result = await p.evaluate(() => ({
    accounts: window.__accountWarmups, urls: JSON.parse(localStorage.getItem("xm-avatars")),
    errors: window.__hydrationErrors, clicks: window.__moreMenuClicks, warmups: window.__moreWarmups,
    hydrated: !!(document.__reactContainer$mock && document.body.__reactFiber$mock && document.documentElement.__reactFiber$mock),
  }));
  check("React 19 full-document hydration and idle More menu", result.hydrated && !result.errors.length &&
    result.clicks === 0 && result.warmups === 0 && result.accounts === 1 && result.urls?.includes("https://x.com/mock-photo.svg?alt"), result);
  await action("tabs hover", () => p.locator("#xm-tabs-btn").hover());
  await wait(() => document.documentElement.hasAttribute("data-xm-tabs-open"));
  await click("#xm-tabs-btn");
  check("clicking the timeline button closes the hovered picker", !await p.locator("html[data-xm-tabs-open]").count());
  await click("#xm-tabs-btn");
  check("clicking it again reopens the picker", await p.locator("html[data-xm-tabs-open] [data-xm-tabs]").isVisible());
}

async function waterfall({ p, wait, action, click, key, blank, photo, clickCard, thread, ready, start }) {
  const visible = () => p.evaluate(() => [...document.querySelectorAll("[data-xm-placed] .card-photo img")].flatMap(img => {
    const box = img.closest("[data-xm-placed]").getBoundingClientRect();
    return box.top < innerHeight && box.bottom > 0 ?
      [{ x: box.x, src: img.getAttribute("src"), eager: img.loading === "eager", high: img.fetchPriority === "high", complete: img.complete }] : [];
  }));
  const placed = performance.now();
  await frames(p, 5);
  const cards = await visible();
  const avatars = await p.evaluate(() => {
    const imgs = [...document.querySelectorAll(".x-avatar img")];
    return imgs.length > 1 && imgs.every(img => img.loading === "lazy" && img.fetchPriority === "low");
  });
  // Wait beyond the real idle warm deadline, with every response still held.
  await p.waitForFunction(t => performance.now() >= t + 600, await p.evaluate(() => performance.now()));
  const arrivals = requests.slice(start).filter(r => r.path.startsWith("/slow-media/card-"));
  const columns = new Set(cards.filter(c => arrivals.some(r => r.path === c.src && r.at < placed + 450)).map(c => c.x));
  const pages = await p.evaluate(() => __feed.stats.pages);
  const warm = hits.slice(start).includes("/settings/about") || await p.evaluate(() => window.__accountWarmups);
  check("first screen promotes all four columns, defers warmup and pagination", avatars && columns.size === 4 &&
    cards.every(c => c.eager && c.high && !c.complete) && !pages && !warm && performance.now() - placed < 2500,
    { avatars, columns: columns.size, first: cards[0], pages, warm, arrivals: arrivals.slice(0, 5) });
  await action("scroll the first screen", () => p.mouse.wheel(0, 60));
  await wait(() => scrollY > 0);
  for (const label of ["Following", "For you"]) {
    await action("tabs hover", () => p.locator("#xm-tabs-btn").hover());
    await p.locator("html[data-xm-tabs-open]").waitFor();
    await click(`[data-xm-tabs] [role=tab]:has-text("${label}")`);
    await ready();
    check(label + " timeline selected", await p.locator('[role=tab][aria-selected="true"]').innerText().then(s => s.includes(label)));
  }
  await photo();
  await key("Escape");
  await wait(() => location.pathname === "/home" && !document.querySelector("#lightbox"));
  check("media remains pending before an on-demand post", !(await p.locator(post).count()) && (await visible()).every(c => !c.complete));
  await clickCard("article p");
  await thread();
  check("post opens while responses are held", config.hold && (await visible()).every(c => !c.complete));
  await blank("post", 30);
  releaseSlowMedia();
  await wait(() => {
    const images = [...document.querySelectorAll("[data-xm-placed] .card-photo img")];
    return images.length && images.every(img => img.complete && img.naturalWidth > 0) && __feed.stats.pages > 0;
  });
  check("media decodes and pagination resumes", (await visible()).every(c => c.complete));
}

async function nestedPhoto({ p, wheel, wait, click, photo, inside, thread, key, blank, auditNow }) {
  await wait(() => document.documentElement.scrollHeight > 1850);
  await wheel(456, 450, 900);
  await wait(() => scrollY > 500);
  const y = await p.evaluate(() => scrollY);
  await photo();
  await click("#media-reply p");
  const frame = await thread();
  if (config.ui === "x-web") {
    check("home and thread use the requested renderers independently",
      await p.evaluate(() => !!__feed.controller) === config.np &&
      await frame.evaluate(() => !!__thread.controller) === config.frameNp);
  }
  check("reply opens above the native photo", frame.url().endsWith("/x/status/5900") && await p.locator("#lightbox").isVisible());
  await inside(post, ".focal-photo");
  await frame.waitForSelector('html[data-xm-media]:not([data-xm-media-pending]) [role="dialog"]');
  await inside(post, "#photo-next");
  check("second photo stays fullscreen", frame.url().endsWith("/photo/2") &&
    await frame.locator("html[data-xm-media]").count() && await p.locator("html[data-xm-post-media]").count());
  await key("Escape");
  await frame.waitForSelector("html:not([data-xm-media]) [data-xm-focal]");
  check("Escape returns only the thread to two panes", frame.url().endsWith("/x/status/5900") &&
    await p.locator("html[data-xm-post-open] #lightbox").isVisible() && await frame.locator("[data-xm-actions]").isVisible());
  await p.evaluate(() => {
    if (window.__feed) return __feed.update([null, ...__feed.items]);
    window.__barH = 48;
    scroller.props.list = [{ id: "newEntriesItem", sortIndex: "-1", data: { type: "newEntries", content: { count: 35 } } }, ...scroller.props.list];
    scroller._scheduleCriticalUpdate();
  });
  await frames(p, 8);
  check("leading-row arrival preserves the stacked overlays", await p.locator("html[data-xm-on][data-xm-post-open] #lightbox").isVisible());
  await blank("post", 30);
  await wait(() => !history.state?.xmGuard);
  check("blank dismissal leaves the underlying photo locked", await p.locator("html[data-xm-on] #lightbox").isVisible() && await p.evaluate(() => scrollY) === y);
  await key("Escape");
  await wait(() => location.pathname === "/home" && !history.state?.xmGuard && !document.querySelector("#lightbox"));
  check("native photo restores exact scroll", await p.evaluate(() => scrollY) === y);
  await key("Home");
  await wait(() => !scrollY && document.querySelector("[data-xm-placed] :is(#leading-btn,#mock-bar)"));
  const head = await p.evaluate(() => {
    const button = document.querySelector("#leading-btn,#mock-bar"), row = button.closest("[data-xm-placed]");
    return { at: row.style.getPropertyValue("--xm-at") || row.style.translate, width: row.offsetWidth, button: button.offsetWidth };
  });
  check("leading-row heads column one at full width", head.at === "12px 12px" && head.width === head.button, head);
  await click("#leading-btn,#mock-bar");
  await wait(() => !document.querySelector("#leading-btn,#mock-bar") &&
    [...document.querySelectorAll("[data-xm-placed]")].some(row => row.textContent.includes("tweet-9950")));
  await auditNow("new posts flushed");
}

async function interleave({ p, click, inside, thread, rail, wait, action, wheel, key, blank }) {
  await click("#xm-nav-btn");
  check("expanded rail exposes labels", await p.evaluate(() => document.querySelector("#rail").offsetWidth === 256 &&
    document.querySelector("#rail nav i").offsetWidth > 0));
  await rail("/notifications");
  await rail("/inkks");
  // Here the rail is still reachable. Exercise a real send over the panel
  // before the deeper case where the post backdrop covers the compose button.
  await click("#rail-compose");
  await click("#compose-send");
  await wait(() => location.pathname === "/home" && !window.modalDepth && !document.querySelector("#compose-dialog"));
  check("history.go(-depth) over Profile keeps the panel", await p.locator("html[data-xm-panel-open]").count() &&
    await p.evaluate(() => window.composePops === 1));
  await rail("/compose/articles");
  await rail("/i/bookmarks");
  await inside(panel, "article p");
  const carousel = await thread();
  await inside(post, 'main .post-media a[href="/x/status/6202/photo/1"]');
  await carousel.waitForSelector('html[data-xm-media]:not([data-xm-media-pending]) [role="dialog"]');
  check("a carousel slide opens fullscreen over Bookmarks", carousel.url().endsWith("/6202/photo/1") &&
    await p.locator("html[data-xm-panel-open][data-xm-post-media]").count());
  await key("Escape");
  await carousel.waitForSelector("html:not([data-xm-media]) main [data-xm-focal]");
  await blank("post", 30);
  await click('#rail nav a[href="/i/bookmarks"]');
  await wait(() => !history.state?.xmGuard && !document.documentElement.hasAttribute("data-xm-panel-open"));
  await click("#xm-nav-btn");
  await wait(() => document.querySelector("#rail").offsetWidth === 72);
  await wheel(456, 450, 700);
  await wait(() => scrollY > 500);
  const y = await p.evaluate(() => scrollY);
  await rail("/notifications");
  await rail("/inkks");
  await inside(panel, "article p");
  const frame = await thread();
  const stacked = () => p.evaluate(y => location.pathname === "/home" && scrollY === y &&
    document.documentElement.matches("[data-xm-panel-open][data-xm-post-open][data-xm-on]"), y);
  check("profile post stacks over the locked panel", await stacked() && frame.url().endsWith("/x/status/6200"));
  await inside(post, "main .quoted-photo");
  await frame.waitForSelector('html[data-xm-media]:not([data-xm-media-pending]) [role="dialog"]');
  check("quoted media covers the thread and panel", frame.url().endsWith("/other/status/8888/photo/1") && await stacked());
  await action("compose over fullscreen", () => p.evaluate(() => document.querySelector("#rail-compose").click()));
  await key("Escape");
  await wait(() => !window.modalDepth && !document.querySelector("#compose-dialog"));
  check("native compose yields back to fullscreen", await stacked() && await frame.locator("html[data-xm-media]").count());
  await key("Escape");
  await frame.waitForSelector("html:not([data-xm-media]) main [data-xm-focal]");
  await inside(post, "main a.activity");
  await frame.waitForSelector("[data-xm-snapshot] [data-xm-focal]");
  check("quotes pin the conversation", frame.url().endsWith("/6200/quotes") &&
    await frame.locator("[data-xm-snapshot]").evaluate(el => el.getBoundingClientRect().left === 0));
  await inside(post, 'main [data-href="/x/status/8800"] p');
  await frame.waitForFunction(() => location.pathname === "/x/status/8800" && document.querySelector("main [data-xm-focal]"));
  // panel-frame intentionally coalesces activity and returns to the live original.
  await action("Back from quote", () => p.goBack({ waitUntil: "commit" }));
  await frame.waitForFunction(() => location.pathname === "/x/status/6200" && document.querySelector("main [data-xm-focal]"));
  await inside(post, "main a.activity");
  await frame.waitForSelector("[data-xm-snapshot]");
  await inside(post, "#back");
  await inside(post, "main .cursor-text");
  await frame.waitForSelector("[data-xm-composer] textarea");
  await frame.waitForFunction(() => !document.getAnimations().length);
  const panes = () => frame.evaluate(() => ({ y: scrollY, top: document.querySelector("main [data-xm-focal]").getBoundingClientRect().top }));
  const before = await panes();
  await wheel(1200, 360, 370);
  const right = await panes();
  await wheel(400, 360, 280);
  const left = await panes();
  check("the expanded composer leaves the panes independently scrollable",
    right.y > before.y && right.top === before.top && left.y === right.y && left.top < right.top, { before, right, left });

  for (const dismiss of ["Escape", "send", "home"]) {
    if (dismiss === "home") await click("#rail-compose");
    else {
      // The scrim deliberately shields the rail. Invoke X's compose command
      // from the host, then use real keys and pointers in the native dialog.
      await action("compose over thread", () => p.evaluate(() => document.querySelector("#rail-compose").click()));
    }
    check("native compose depth is one", await p.evaluate(() => location.pathname === "/compose/post" && window.modalDepth === 1 &&
      history.state.__TSR_index === 1 && history.state.key === history.state.__TSR_key && !!document.querySelector("#compose-dialog")));
    if (dismiss === "Escape") await key("Escape");
    else await click("#compose-send");
    await wait(() => location.pathname === "/home" && !window.modalDepth && !document.querySelector("#compose-dialog"));
    if (dismiss === "home") {
      check("a second send stays on home without a guard", p.url() === home && await p.evaluate(() =>
        !history.state.xmGuard && history.state.__TSR_index === 0 && window.composePops === 5 && document.documentElement.hasAttribute("data-xm-on")));
    } else {
      check(dismiss + " unwinds only /compose/post", await stacked());
      if (dismiss === "send") {
        await blank("post", 1565);
        check("the panel underneath stays interactive", await p.locator(panel).isVisible());
        await blank("panel", 1400);
        await wait(() => !history.state?.xmGuard);
        check("the panel returns to the locked scroll position", await p.evaluate(() => scrollY) === y);
      }
    }
  }
}

async function sideways({ p, click, wheel, card, key, clickCard, wait, thread, blank }) {
  const offset = () => p.locator("[data-xm-board]").evaluate(el => el.scrollLeft);
  await click("#xm-flow-btn");
  await wait(() => document.documentElement.dataset.xmFlow === "h" && __feed.el.scrollWidth > innerWidth * 1.5);
  await wheel(500, 300, 600);
  await wait(() => __feed.el.scrollLeft >= 500);
  const x = await offset();
  const point = await card("a.card-photo");
  await p.waitForTimeout(200); // a separate gesture, after GESTURE_GAP
  await wheel(point.x, point.y, 0, 125);
  await wait(() => [...document.querySelectorAll(".card-track")].some(el => el.scrollLeft > 0));
  check("carousel scrolls first", await offset() === x);
  await wheel(point.x, point.y, 0, 800);
  await wait(() => [...document.querySelectorAll(".card-track")].some(el => el.scrollLeft && el.scrollLeft + el.clientWidth >= el.scrollWidth - 1));
  await p.waitForTimeout(200);
  await wheel(point.x, point.y, 0, 140);
  await wait(() => __feed.el.scrollLeft > 600);
  for (const [command, cols] of [["Minus", 3], ["Equal", 4], ["Digit0", 0]]) {
    await key("Alt+" + command);
    await p.waitForFunction(cols => window.__xmCommon.settings().cols === cols, cols);
    check("live resizing " + command + " retains a sideways anchor", await offset() > 0 &&
      await p.evaluate(n => Math.abs(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--xm-colw")) -
        (__feed.el.clientWidth - 24 - (n - 1) * 12) / n) < 1, cols || 4));
  }
  const locked = await offset();
  await clickCard("article p");
  await thread();
  await wheel(1560, 450, 500);
  check("scrim wheel cannot move the board", await offset() === locked);
  await blank("post", 1560);
  await wait(() => !history.state?.xmGuard);
  check("sideways offset survives blank dismissal", Math.abs(await offset() - locked) <= 2);
  await click("#xm-flow-btn");
  await wait(() => !document.documentElement.hasAttribute("data-xm-flow"));
}

async function accountSwitch({ p, ready, rail, blank, clickCard, thread, start }) {
  const cookie = value => ctx.addCookies([{ name: "xm_ui_mode", value, url: home }]);
  check("initial shell audit", await p.evaluate(() => window.audit.frames && !window.audit.violations.length));
  await p.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
    await navigator.serviceWorker.ready;
  });
  await p.waitForFunction(() => navigator.serviceWorker.controller);
  check("client-web worker cached the app shell", await p.evaluate(async () => !!await (await caches.open("app_shell")).match("/home")));
  await cookie("x-web");
  const stale = await p.goto(home, { waitUntil: "domcontentloaded" });
  await ready();
  check("stale navigation came from the client-web worker", stale.fromServiceWorker() && await p.evaluate(() =>
    document.documentElement.dataset.xmUi === "client-web" && window.audit.frames && !window.audit.violations.length));
  const navigated = p.waitForEvent("framenavigated", frame => frame === p.mainFrame() && frame.url() === home);
  await p.evaluate(async () => { const registration = await navigator.serviceWorker.ready; void registration.update(); });
  await navigated;
  await ready();
  check("updated worker purged app_shell and navigated to fresh x-web", requests.slice(start).some(r => r.path === "/home" && !r.client) &&
    await p.evaluate(async () => window.__shielded && !window.__hydrationErrors.length && !(await caches.has("app_shell")) && document.documentElement.matches('[data-app-version][data-xm-ui="x-web"][data-xm-on][data-xm-ready]') &&
      new Set([...document.querySelectorAll("[data-xm-placed]")].map(el => el.getBoundingClientRect().left)).size === 4));
  await rail("/notifications");
  await blank("panel", 1400);
  await clickCard("article p");
  await thread();
  await blank("post", 30);
}

try {
  await journey("hydration", "Np", hydration);
  await journey("slow media", "Np", waterfall, "?slow&list-delay=90");
  for (const mode of ["Np", "TanStack"]) {
    for (const frame of ["Np", "TanStack"]) {
      config.frameNp = frame === "Np";
      await journey(mode + " home with " + frame + " thread", mode, nestedPhoto);
    }
  }
  delete config.frameNp;
  await journey("client-web leading-row", "client-web", nestedPhoto);
  await journey("compose history.go(-depth)", "TanStack", interleave);
  await journey("sideways", "Np", sideways);
  await ctx.addCookies([{ name: "xm_ui_mode", value: "client-web", url: home }]);
  await journey("app_shell switch", "client-web", accountSwitch);
  if (failures.length) throw Error("Failed journeys " + failures.join(", "));
  finish();
} finally {
  await close();
}
