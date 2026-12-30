// End-to-end checks for the x-web feed, side panel, updates, and sideways flow.
import { expandedHome, loadingHome, checkReadySurface, frames, nextGesture, wheelStep, expireAnchor } from "./helpers.mjs";
import { startE2E } from "./e2e-harness.mjs";

const { ctx, p, hits, NEW_TAB_KEY, check, panelState, postState, frameOf, railLink, finish, close } = await startE2E("x-web");

try {
{
  const firstCard = p.locator('[data-xm-placed] [data-href="/x/status/1"] p');
  const waitForPost = () => p.waitForFunction(() => {
    const frame = document.querySelector("html[data-xm-post-open]:not([data-xm-post-loading]) #xm-post iframe");
    return frame?.contentDocument.querySelector('[data-xm-focal] a[href="/x/status/1"]');
  }, null, { timeout: 3000 });

  for (const stage of ["before idle", "before the response", "before hydration"]) {
    let held;
    if (stage === "before the response") await p.route("**/settings/about", (route) => { held = route; }, { times: 1 });
    // The streamed shell has the extension's document_start hooks but no router yet.
    if (stage === "before hydration") await p.route("**/settings/about", (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><main>Settings</main>" }), { times: 1 });
    await p.goto("https://x.com/home");
    await p.waitForFunction(() => document.querySelector('[data-xm-placed] [data-href="/x/status/1"] p')?.offsetWidth);
    if (stage === "before the response") await p.waitForFunction(() => document.querySelector("#xm-post iframe"));
    if (stage === "before hydration") {
      await p.waitForFunction(() => document.querySelector("#xm-post iframe")?.contentWindow.__xmFrameHistory);
      check("a streamed frame without its own version inherits x-web from home", await p.evaluate(() => {
        const win = document.querySelector("#xm-post iframe").contentWindow;
        const root = win.document.documentElement;
        return !root.hasAttribute("data-app-version") && root.dataset.xmUi === "x-web" &&
          !!win.__xmCommon.timeline && !win.__xmPanelEntry && !win.__xmWriteEntry;
      }));
    }
    const cold = !(await p.locator("#xm-post iframe").count());
    const start = hits.length;
    await firstCard.click();
    await waitForPost();
    await held?.abort();
    const armed = await p.evaluate(() => document.querySelector("#xm-post iframe").contentWindow.__pendingAtHead);
    check(`a click ${stage} loads the post directly with the observer armed at document_start`,
      cold === (stage === "before idle") && armed && hits.slice(start).includes("/x/status/1"), hits.slice(start));
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !history.state?.xmGuard, null, { timeout: 3000 });
  }

  await p.goto("https://x.com/home");
  const len = await p.evaluate(() => {
    history.replaceState({ page: "feed" }, "");
    document.getElementById("grok").focus();
    window.__messages = [];
    addEventListener("message", (e) => { if (e.data?.xm) window.__messages.push(e.data); });
    return history.length;
  });
  await p.waitForFunction(() => document.querySelector('[data-xm-placed] [data-href="/x/status/1"] p')?.offsetWidth);
  check("placing the first cards doesn't start a frame yet", !(await p.locator("#xm-post iframe").count()));
  await p.waitForFunction(() => document.querySelector("#xm-post iframe")?.contentWindow.__loadId, null, { timeout: 5000 });
  const warm = await p.evaluate(() => {
    const frame = document.querySelector("#xm-post iframe");
    const win = frame.contentWindow;
    return {
      id: win.__loadId, path: win.location.pathname, hooked: !!win.__xmFrameHistory && win.document.documentElement.hasAttribute("data-xm-panel"),
      hidden: getComputedStyle(frame).visibility === "hidden" && !document.documentElement.matches("[data-xm-post-open], [data-xm-post-loading], [data-xm-post-media]"),
      empty: !win.document.querySelector('article, video, audio, [role="dialog"]'), messages: window.__messages.length,
      focus: document.activeElement.id, len: history.length, state: history.state, pops: window.__xPops, feed: location.pathname,
    };
  });
  check("idle home boots only a hidden x-web shell", warm.path === "/settings/about" && warm.hooked && warm.hidden && warm.empty && !warm.messages, warm);
  check("the idle load leaves focus and browser history alone", warm.focus === "grok" && warm.len === len && warm.state?.page === "feed" && !warm.state.xmGuard && !warm.pops && warm.feed === "/home", warm);
  await p.evaluate(() => scrollTo(0, 120));
  await frames(p);
  check("the idle load doesn't lock the feed", await p.evaluate(() => scrollY === 120));
  await p.keyboard.press("Enter");
  await p.mouse.move(800, 450);
  await p.mouse.wheel(0, 120);
  await frames(p, 3);
  check("the feed still takes keys and wheel input", await p.evaluate(() => window.__grokClicks === 1 && scrollY > 120));

  // The refresh clock starts on close, even if the first click comes much later.
  await p.evaluate(() => {
    window.__xmCommon.settings().panelKeep = 1;
    const now = Date.now;
    Date.now = () => now() + 120000;
  });
  const start = hits.length;
  await firstCard.click();
  await waitForPost();
  const first = await p.evaluate(() => {
    const win = document.querySelector("#xm-post iframe").contentWindow;
    return {
      id: win.__loadId, path: win.location.pathname, back: win.__xmFrameHistory.canGo(-1),
      dialog: !!win.document.querySelector('[role="dialog"]'), ready: window.__messages.some((m) => m.xm === "post-ready" && m.id === "1"),
    };
  });
  check("the first click routes the warm document to the post without a reload or leftover UI",
    first.id === warm.id && first.path === "/x/status/1" && !first.back && !first.dialog && first.ready && !hits.slice(start).includes("/x/status/1"), first);
  await p.evaluate(() => history.replaceState(null, "", "/explore"));
  await p.waitForSelector("html:not([data-xm-on])");
  check("leaving home removes the adopted stylesheet and board variables", await p.evaluate(() =>
    !document.adoptedStyleSheets.length && !getComputedStyle(document.documentElement).getPropertyValue("--xm-colw").trim()));
  await p.evaluate(() => history.replaceState(null, "", "/home"));
  await p.waitForFunction(() => document.querySelector('[data-xm-placed] [data-href="/x/status/1"] p')?.offsetWidth);
  await p.waitForFunction(() => document.querySelector("#xm-post iframe"));
  check("leaving home and returning keeps a single hidden post frame", await p.evaluate(() =>
    !document.documentElement.hasAttribute("data-xm-post-open") && document.querySelectorAll("#xm-post iframe").length === 1 && document.querySelectorAll("#xm-post-scrim").length === 1));
}

// ---- first paint: read styles while the list is still "loading" -----------------
await expandedHome(p, check, "x-web");
await loadingHome(p, check, "x-web");
await p.waitForFunction(() => document.getElementById("composer"));
const early = await p.evaluate(() => {
  const cs = (s, k) => getComputedStyle(document.querySelector(s))[k];
  return { onAtHead: window.__onAtHead, list: !!window.__feed, composer: cs("#composer", "display"), bar: cs("#bar", "visibility"), barH: document.getElementById("bar").offsetHeight, side: cs('aside', "display"), region: cs('main section', "visibility"), rail: document.querySelector("#rail").offsetWidth };
});
check("layout attribute is on before the head finishes parsing", early.onAtHead === true);
check("before the list exists, nothing of X's single column shows", !early.list && early.composer === "none" && early.bar === "hidden" && early.barH === 0 && early.side === "none" && early.region === "hidden" && early.rail === 72, early);
check("x-web leaves the legacy scroller, entry route and styles inactive", await p.evaluate(() => {
  const probe = document.createElement("div");
  probe.innerHTML = '<div data-testid="sidebarColumn"></div><div data-testid="cellInnerDiv" data-xm-muted></div>';
  document.body.append(probe);
  const visible = [...probe.children].every((el) => getComputedStyle(el).display !== "none");
  probe.remove();
  return visible && document.documentElement.dataset.xmUi === "x-web" && !("scroller" in window) &&
    !window.__xmCommon.pretendTheme && !window.__xmPanelEntry && !window.__xmWriteEntry;
}));

await p.evaluate(() => {
  const sw = document.querySelector("#account-switcher");
  window.__switcherSlot = sw.parentElement;
  window.__switcherNode = sw;
  sw.remove();
  document.querySelector('[role="tab"]').click();
});
const t0Place = Date.now();
await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
const firstPlacedMs = Date.now() - t0Place;
await checkReadySurface(p, check);
await frames(p, 4);
const firstConv = await p.evaluate(() => {
  const cell = window.__feed.cell("home-conversation-1001");
  const posts = [...cell.querySelectorAll('[role="article"]')];
  const gap = cell.querySelector('a[href^="/i/status/"]');
  return { placed: cell.hasAttribute("data-xm-placed"), count: posts.length, joined: posts[0].getBoundingClientRect().bottom === gap.getBoundingClientRect().top && posts[1].getBoundingClientRect().top === gap.getBoundingClientRect().bottom };
});
check("a home conversation and its thread link share a single card", firstPlacedMs < 1500 && firstConv.placed && firstConv.count === 2 && firstConv.joined, { firstPlacedMs, firstConv });
const singles = await p.evaluate(() => {
  const f = window.__feed;
  return ["itemContent", "content"].map((field) => {
    const item = f.items.find(({ content }) => content[field]?.__typename === "TimelineTweet");
    return item && f.at(item.entry_id);
  });
});
check("the board places both itemContent and legacy content tweets", singles.every(Boolean), singles);
check("board is ready and the region shows", await p.evaluate(() => document.documentElement.hasAttribute("data-xm-ready") && getComputedStyle(document.querySelector('main section')).visibility === "visible"));
const nCols = await p.evaluate(() => new Set([...document.querySelectorAll("[data-xm-placed]")].map((c) => c.style.getPropertyValue("--xm-at").split(" ")[0])).size);
check("cards are in columns", nCols === 4, nCols);

await p.waitForFunction(() => document.querySelector("#xm-post iframe")?.contentWindow?.location.pathname === "/settings/about", null, { timeout: 4000 });
check("delayed account switcher has not warmed yet and More decoy in nav stays untouched",
  await p.evaluate(() => !window.__accountWarmups && !window.__moreWarmups && !window.__moreMenuClicks));
await p.evaluate(() => window.__switcherSlot.append(window.__switcherNode));
await p.waitForFunction(() => window.__accountWarmups && performance.getEntriesByName("https://x.com/mock-photo.svg?alt").length, null, { timeout: 4000 });
const switcher = await p.evaluate(async () => {
  const urls = JSON.parse(localStorage.getItem("xm-avatars"));
  const menu = document.createElement("div");
  menu.role = "menu";
  menu.innerHTML = '<div class="x-avatar"><img src="/mock-photo.svg?alt" loading="lazy" decoding="async" data-loading="" style="opacity:0;transition:opacity 200ms"></div>';
  document.body.append(menu);
  const img = menu.querySelector("img");
  await img.decode();
  await new Promise(requestAnimationFrame);
  const style = getComputedStyle(img);
  const result = {
    calls: window.__accountWarmups, clicks: window.__moreMenuClicks, more: window.__moreWarmups, urls, loading: img.loading, decoding: img.decoding, pending: img.hasAttribute("data-loading"),
    ready: img.parentElement.hasAttribute("data-xm-avatar-ready"), opacity: style.opacity, fade: style.transitionDuration,
  };
  menu.remove();
  return result;
});
check("idle home preloads the account menu once and remembers its avatars", switcher.calls === 1 &&
  switcher.urls?.includes("https://x.com/mock-photo.svg?alt") && switcher.clicks === 0 && switcher.more === 0, switcher);
check("a menu avatar shows without shimmer or fade", switcher.ready && !switcher.pending && switcher.loading === "eager" &&
  switcher.decoding === "sync" && switcher.opacity === "1" && switcher.fade === "0s", switcher);

// ---- tab list ---------------------------------------------------------------------
check("the tab hint reads the label once, skipping the sizing copy and icon", await p.locator("#xm-tabs-btn").getAttribute("title") === "For you");
const btn = await p.locator("#xm-tabs-btn").boundingBox();
await p.mouse.move(btn.x + 22, btn.y + 22);
await frames(p);
const fly = await p.evaluate(() => { const b = document.querySelector("[data-xm-tabs]").getBoundingClientRect(); const t = [...document.querySelectorAll("[data-xm-tabs] [role=tab]")].map((e) => e.getBoundingClientRect().height); return { open: document.documentElement.hasAttribute("data-xm-tabs-open"), left: b.left, top: b.top, w: b.width, h: b.height, tabH: t }; });
check("hovering the icon opens a compact list beside the rail", fly.open && fly.left === 76 && fly.w <= 240 && fly.tabH.every((h) => h <= 36), fly);
const tab = await p.locator("[data-xm-tabs] [role=tab]").nth(1).boundingBox();
await p.mouse.move(tab.x + 10, tab.y + 10, { steps: 4 });
await p.waitForTimeout(200); // past the tabs close delay
check("moving onto the list keeps it open", await p.evaluate(() => document.documentElement.hasAttribute("data-xm-tabs-open")));
await p.mouse.move(1000, 500, { steps: 4 });
await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-tabs-open"));
check("moving away closes it", await p.evaluate(() => !document.documentElement.hasAttribute("data-xm-tabs-open")));

// ---- logo: expand / collapse ------------------------------------------------------
const logo = await p.locator("#xm-nav-btn").boundingBox();
const h1 = await p.locator("#logo").boundingBox();
check("the toggle sits exactly on the logo", Math.abs(logo.x - h1.x) < 1 && Math.abs(logo.y - h1.y) < 1 && logo.width === h1.width, { logo, h1 });
const before = await p.evaluate(() => getComputedStyle(document.querySelector("#xm-nav-btn")).opacity);
await p.mouse.move(logo.x + 20, logo.y + 20);
await frames(p);
const hov = await p.evaluate(() => { const b = document.querySelector("#xm-nav-btn"); return { o: getComputedStyle(b).opacity, tip: b.dataset.tip, after: getComputedStyle(b, "::after").content }; });
check("the logo shows the chevron and a hint on hover", before === "0" && hov.o === "1" && hov.tip === "展开侧边栏" && hov.after.includes("展开"), hov);
await p.mouse.click(logo.x + 20, logo.y + 20);
await frames(p);
const openNav = await p.evaluate(() => ({ attr: document.documentElement.getAttribute("data-xm-nav"), rail: document.querySelector("#rail").offsetWidth, path: location.pathname, tip: document.querySelector("#xm-nav-btn").dataset.tip }));
check("clicking it expands the sidebar and doesn't navigate", openNav.attr === "open" && openNav.rail === 256 && openNav.path === "/home" && openNav.tip === "收起侧边栏", openNav);
await p.mouse.click(logo.x + 20, logo.y + 20);
await frames(p);
check("clicking again collapses it", await p.evaluate(() => document.querySelector("#rail").offsetWidth === 72 && !localStorage.getItem("xm-nav")));

// ---- side panel -------------------------------------------------------------------
await p.evaluate(async () => { const reg = await navigator.serviceWorker.register("/sw.js"); await new Promise((r) => { const w = reg.installing || reg.waiting; if (!w) return r(); w.addEventListener("statechange", () => w.state === "activated" && r()); }); });
check("a service worker controls the page", await p.evaluate(() => !!navigator.serviceWorker.controller));
const untouched = await p.evaluate(async () => {
  const frame = document.createElement("iframe");
  frame.src = "/explore";
  const loaded = new Promise((resolve) => frame.onload = resolve);
  document.body.append(frame);
  await loaded;
  const nested = frame.contentDocument.createElement("iframe");
  nested.dataset.xmHref = "/explore";
  nested.src = nested.dataset.xmHref;
  const nestedLoaded = new Promise((resolve) => nested.onload = resolve);
  frame.contentDocument.body.append(nested);
  await nestedLoaded;
  const normal = [frame, nested].every(({ contentWindow: win }) =>
    win.__loadId && !win.__xmFrameHistory && !win.document.documentElement.hasAttribute("data-xm-panel")
  );
  frame.remove();
  return normal;
});
check("unmarked and nested same-origin frames keep their own layout and history", untouched);

await p.evaluate(() => window.scrollTo(0, 900));
await frames(p, 3);
const yBefore = await p.evaluate(() => window.scrollY);
await railLink("Notifications").click();
await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector("article")?.offsetWidth);
await p.waitForFunction(() => document.querySelector("#xm-panel").getBoundingClientRect().left === 72);
let s = await panelState();
check("a rail link opens the panel and the page stays on /home", s.open && s.path === "/home" && s.src === "/notifications" && s.rect[0] === 72 && s.rect[1] === 700 && s.active, s);
let f = frameOf("/notifications");
const inFrame = f && (await f.evaluate(() => ({ mark: document.documentElement.hasAttribute("data-xm-panel"), header: getComputedStyle(document.querySelector("#rail").parentElement).display, side: getComputedStyle(document.querySelector('aside')).display, inFrame: window.__topOk, masonry: window.__xMasonry === undefined })));
check("the panel loads the requested route directly", !!f && await p.locator("#xm-panel iframe").getAttribute("src") === "/notifications" && !hits.includes("/i/history"), hits);
check("the framed page drops X's rail and right column, and runs no masonry", inFrame && inFrame.mark && inFrame.header === "none" && inFrame.side === "none" && inFrame.masonry, inFrame);
await f.evaluate(() => { window.scrollTo(0, 700); window.__kept = 42; });

await p.mouse.click(1400, 400);
await frames(p);
s = await panelState();
check("clicking outside the panel goes back to the feed, scroll kept", !s.open && !s.active && (await p.evaluate(() => window.scrollY)) === yBefore, { s, yBefore });
await railLink("Notifications").click();
await frames(p);
f = frameOf("/notifications");
const restored = await f.evaluate(() => ({ kept: window.__kept, y: window.scrollY }));
const panelHits = () => hits.filter((url) => url === "/notifications").length;
check("the icon brings the same page back, not a reload", restored.kept === 42 && restored.y === 700 && panelHits() === 1, restored);

await Promise.all([f.waitForNavigation(), f.evaluate(() => history.go(0))]);
const reloaded = await f.evaluate(() => ({ path: location.pathname, mark: document.documentElement.hasAttribute("data-xm-panel"), fresh: !window.__kept }));
check("history.go(0) reloads the current panel directly", reloaded.fresh && reloaded.path === "/notifications" && reloaded.mark && panelHits() === 2 && !hits.includes("/i/history"), reloaded);
await railLink("Notifications").click();
await frames(p);
check("clicking the active icon closes it", !(await panelState()).open);

// ---- the panel stays out of the tab's history --------------------------------------
await railLink("Notifications").click();
await frames(p);
const lenBefore = await p.evaluate(() => history.length);
f = frameOf("/notifications");
await f.evaluate(() => { window.__pops = []; addEventListener("popstate", (e) => window.__pops.push(e.state)); history.pushState({ page: "detail" }, "", "/x/status/9"); });
const lenAfter = await p.evaluate(() => history.length);
check("navigating inside the panel adds nothing to the tab's history", lenAfter === lenBefore && f.url().endsWith("/x/status/9"), { lenBefore, lenAfter, url: f.url() });
await f.evaluate(() => history.back());
await frames(p);
const backed = await f.evaluate(() => ({ path: location.pathname, pops: window.__pops.length }));
check("the panel's own back still works", backed.path === "/notifications" && backed.pops === 1 && (await p.evaluate(() => location.pathname)) === "/home", backed);
const chain = await f.evaluate(async () => {
  const seen = [];
  const on = (e) => seen.push([e.state && e.state.n, history.state && history.state.n, location.pathname]);
  addEventListener("popstate", on);
  history.pushState({ n: 1 }, "", "/a");
  history.pushState({ n: 2 }, "", "/b");
  history.pushState({ n: 3 }, "", "/c");
  history.back();
  history.back();
  const sameTask = location.pathname;
  await new Promise((r) => setTimeout(r, 0));
  history.go(-99);
  await new Promise((r) => setTimeout(r, 0));
  const afterFar = location.pathname;
  let threw = false;
  try { history.pushState(() => {}, "", "/bad"); } catch { threw = true; }
  history.back();
  await new Promise((r) => setTimeout(r, 0));
  removeEventListener("popstate", on);
  return { seen, sameTask, afterFar, threw, end: location.pathname };
});
check("repeated back stays consistent, too-far is ignored, a failed push leaves no entry", chain.sameTask === "/c" && JSON.stringify(chain.seen.slice(0, 2)) === JSON.stringify([[2, 2, "/b"], [1, 1, "/a"]]) && chain.afterFar === "/a" && chain.threw && chain.end === "/notifications" && chain.seen.length === 3, chain);
await railLink("Notifications").click();
await frames(p);

// ---- Cmd-click isn't intercepted ----------------------------------------------------
await railLink("Chat").click();
await frames(p);
const pagesBefore = ctx.pages().length;
await Promise.all([ctx.waitForEvent("page"), railLink("Home").click({ modifiers: [NEW_TAB_KEY] })]);
const cmd = { pages: ctx.pages().length - pagesBefore, open: (await panelState()).open };
check("Cmd-click on Home opens a new tab and leaves the panel", cmd.pages === 1 && cmd.open, cmd);
for (const extra of ctx.pages().slice(pagesBefore)) await extra.close();
await railLink("Chat").click();
await frames(p);

for (const t of ["Chat", "Bookmarks", "Profile"]) {
  await railLink(t).click();
  await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentWindow.__loadId);
}
const bookmarks = frameOf("/i/history");
check("the browser follows the bookmarks redirect and hydrates the destination", !!bookmarks && await bookmarks.evaluate(() => !!window.__loadId && !!window.__xmFrameHistory));
s = await panelState();
check("only the 3 most recent pages stay alive", s.frames === 3 && s.src === "/inkks" && !frameOf("/notifications"), s);
await railLink("Home").click();
await frames(p);
s = await panelState();
check("Home closes the panel and stays put", !s.open && s.path === "/home", s);

// the tab icon doesn't pop over an open panel when just passed over
await railLink("Chat").click();
await frames(p);
await p.mouse.move(btn.x + 22, btn.y + 22);
await frames(p);
check("passing over the tab icon leaves an open panel alone", await p.evaluate(() => document.documentElement.hasAttribute("data-xm-panel-open") && !document.documentElement.hasAttribute("data-xm-tabs-open")));
await p.mouse.click(btn.x + 22, btn.y + 22);
await frames(p);
check("clicking the tab icon swaps the panel for the list", await p.evaluate(() => !document.documentElement.hasAttribute("data-xm-panel-open") && document.documentElement.hasAttribute("data-xm-tabs-open")));
await p.mouse.move(1000, 500);
await frames(p);
// ---- x-web updates. The list id survives changes to contentKey (entry count). ----
await p.evaluate(() => scrollTo(0, 0));
await frames(p, 4);
const stable = await p.evaluate(async () => {
  const f = window.__feed;
  const before = f.at("tweet-1");
  const inView = () => f.items.filter((row) => f.at(row.entry_id)?.[1] < innerHeight).map((row) => row.entry_id);
  const original = inView();
  const row = f.cell("tweet-1");
  row.querySelector("article").style.height = "390px";
  row.style.translate = "0 250px"; // x-web's temporary resize animation
  const col = f.at("tweet-5")[0];
  const moved = f.items.find((item) => item.entry_id === "tweet-1");
  const next = [...f.items.filter((i) => i !== moved), f.tweet(8888), moved];
  f.update(next.slice());
  await window.__frames(5);
  return {
    before, after: f.at("tweet-1"), retained: f.cell("tweet-1") === row,
    actual: Math.round(row.getBoundingClientRect().top), sameColumn: f.at("tweet-5")[0] === col,
    mounted: f.el.children.length, total: f.items.length,
    skipped: f.junk.every((item) => f.items.includes(item) && !f.cell(item.entry_id)),
    untouched: f.items.length === next.length && next.every((item, i) => f.items[i] === item),
    complete: original.every((id) => !!f.at(id)),
  };
});
check("a changed height and a far-away Relay reorder keep the card, its position and the other columns", stable.retained && stable.actual === stable.before[1] && stable.after.join() === stable.before.join() && stable.sameColumn && stable.complete, stable);
check("the mounted indexes skip promoted posts and modules without mutating Relay", stable.skipped && stable.untouched && stable.mounted < stable.total / 2, stable);

await p.locator('a[href="/i/status/1000"]').click();
await p.waitForFunction(() => document.querySelector("#xm-post iframe")?.contentWindow.location.pathname === "/i/status/1000");
const gapOpened = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), path: location.pathname, frame: document.querySelector("#xm-post iframe")?.contentWindow.location.pathname }));
check("a thread link opens the post window and stays on the feed", gapOpened.open && gapOpened.path === "/home" && gapOpened.frame === "/i/status/1000", gapOpened);
await p.keyboard.press("Escape");
await frames(p);

const loaded = await p.evaluate(async () => {
  const f = window.__feed;
  const sleep = () => window.__frames(3);
  f.busy = true;
  f.nextPage = Array.from({ length: 24 }, (_, i) => f.tweet(7000 + i));
  for (let i = 0; i < 50 && !f.pageAttempts.length; i++) { scrollTo(0, document.documentElement.scrollHeight); await sleep(); }
  // Check just before Relay's retry boundary, then advance across it.
  const now = performance.now.bind(performance);
  performance.now = () => f.pageAttempts[0] + 2900;
  await window.__frames();
  performance.now = () => now() + 3000;
  f.busy = false;
  for (const end = now() + 3000; now() < end && !f.at("tweet-7023"); ) { scrollTo(0, document.documentElement.scrollHeight); await sleep(); }
  delete performance.now;
  const result = { attempts: f.pageAttempts, loads: f.pageLoads, tail: f.at("tweet-7023"), head: !!f.cell("tweet-0"), y: scrollY };
  scrollTo(0, 0);
  return result;
});
check("a busy Relay list retries the same tail after a cooldown", loaded.attempts.length === 2 && loaded.attempts[1] - loaded.attempts[0] >= 2950, loaded);
check("scrolling to the end paginates and unmounts distant rows", loaded.loads === 1 && loaded.tail && !loaded.head && loaded.y > 3500, loaded);
await frames(p, 4);

const showBatch = async (base, sideways) => p.evaluate(async ({ base, sideways }) => {
  const f = window.__feed;

  // X resends a known entry with a higher sort_index, between two new posts.
  const batch = [f.tweet(base), f.tweet(base + 1), f.tweet(5), f.tweet(base + 2), f.conversation(base + 3), f.tweet(base + 4)];
  const high = 2000000000000000000n + BigInt(base);
  batch.forEach((item, i) => item.sort_index = String(high - BigInt(i)));
  const pill = document.createElement("button");
  pill.textContent = "Show posts";
  document.querySelector("[data-top-chrome-follow]").append(pill);
  pill.onclick = () => {
    f.update([...batch, ...f.items.filter((item) => item.entry_id !== "tweet-5")]);
    f.v.scrollToIndex(0);
    pill.remove();
  };
  f.el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  if (sideways) f.el.scrollLeft = 1200;
  else scrollTo(0, 1700);
  await window.__frames(5);
  const top = pill.getBoundingClientRect().top;
  const away = sideways ? f.el.scrollLeft : scrollY;
  pill.click();
  await window.__frames(5);
  const pos = batch.map((item) => f.at(item.entry_id));
  const ids = batch.map((item) => item.entry_id);
  const old = f.items.filter((item) => !ids.includes(item.entry_id)).map((item) => f.at(item.entry_id)).filter(Boolean);
  const inOrder = pos.every((pt, i) => pt && pos.slice(0, i).every((prev) => prev[0] !== pt[0] || prev[1] < pt[1]));
  const above = pos.every((pt) => pt && old.every((other) => other[0] !== pt[0] || other[1] > pt[1]));
  return { pos, inOrder, above, away, top, y: scrollY, x: f.el.scrollLeft };
}, { base, sideways });
const refresh = await showBatch(9200, false);
check("X's sticky new posts pill stays available away from the top", refresh.away > 900 && refresh.top >= 0 && refresh.top < 100, refresh);
check("a refresh lifts the whole batch including a repeated post, in X's order", refresh.y === 0 && refresh.above && refresh.inOrder && new Set(refresh.pos.map((p) => p[0])).size === 4, refresh);
await p.keyboard.press("Alt+Minus");
await frames(p, 4);
check("Alt+- removes a column", await p.evaluate(() => new Set([...document.querySelectorAll("[data-xm-placed]")].map((e) => e.offsetWidth)).size === 1 && document.querySelector("[data-xm-placed]").offsetWidth > 450));
await p.keyboard.press("Alt+Digit0");
await frames(p, 4);

// ---- post window ---------------------------------------------------------------------
const panelBlur = await p.evaluate(() => getComputedStyle(document.querySelector("#xm-panel-scrim")).backdropFilter);
check("the panel blurs the feed behind it", panelBlur.includes("blur"), panelBlur);

// ---- sideways flow --------------------------------------------------------------------
const flowBtnBox = await p.locator("#xm-flow-btn").boundingBox();
const grokBox = await p.locator('#grok').boundingBox();
const flowStyle = await p.evaluate(() => { const c = getComputedStyle(document.querySelector("#xm-flow-btn")); return { bg: c.backgroundColor, r: c.borderRadius, title: document.querySelector("#xm-flow-btn").title }; });
const flowHome = await p.evaluate(() => document.querySelector("#xm-flow-btn").parentElement.getAttribute("data-slot"));
check("the switch lives in X's own floating button container", flowHome === "xds-dock", flowHome);
check("the switch sits above Grok's button, same size and style", flowBtnBox.x === grokBox.x && flowBtnBox.width === grokBox.width && Math.round(flowBtnBox.y + flowBtnBox.height + 12) === Math.round(grokBox.y) && flowStyle.bg === "rgba(0, 0, 0, 0.65)" && flowStyle.r === "16px" && flowStyle.title === "切换到横向流", { flowBtnBox, grokBox, flowStyle });
await p.locator("#xm-flow-btn").click();
await frames(p, 4);
const flow = () => p.evaluate(() => { const b = document.querySelector("[data-xm-board]"); const cards = [...document.querySelectorAll("[data-xm-placed]")].map((c) => { const [x, y] = c.style.getPropertyValue("--xm-at").split(" ").map(parseFloat); return { x, y, h: c.offsetHeight, w: c.offsetWidth }; }); return { attr: document.documentElement.getAttribute("data-xm-flow"), pos: getComputedStyle(b).position, sl: b.scrollLeft, sw: b.scrollWidth, cw: b.clientWidth, ch: b.clientHeight, docY: window.scrollY, doc: document.documentElement.scrollHeight, cells: b.children.length, cards, list: window.__feed.items.length, title: document.querySelector("#xm-flow-btn").title }; });
let fl = await flow();
const colXs = [...new Set(fl.cards.map((c) => c.x))].sort((a, b) => a - b);
const fits = fl.cards.every((c) => c.y + c.h <= fl.ch);
const overlaps = (() => { const byX = {}; for (const c of fl.cards) (byX[c.x] = byX[c.x] || []).push(c); return Object.values(byX).some((a) => a.sort((m, n) => m.y - n.y).some((c, i) => i && c.y < a[i - 1].y + a[i - 1].h)); })();
check("clicking it doesn't reach X's Grok button", (await p.evaluate(() => window.__grokClicks || 0)) === 0);
check("switching lays cards out in screen-high columns, scrolling sideways", fl.attr === "h" && fl.pos === "fixed" && colXs.length >= 2 && fits && !overlaps && fl.sw > fl.cw && fl.title === "切换到纵向流", { attr: fl.attr, pos: fl.pos, colXs, fits, overlaps, sw: fl.sw, cw: fl.cw, doc: fl.doc });
const sideBatch = await showBatch(9600, true);
check("in sideways flow the pill returns to the start and refreshes the first columns", sideBatch.x === 0 && sideBatch.away > 500 && sideBatch.inOrder && sideBatch.pos[0].join() === "12,12", sideBatch);
check("sideways, new posts shown at the start take the first columns and stay in view", sideBatch.pos.every((pos) => pos && pos[0] <= 770) && sideBatch.pos[2][1] > sideBatch.pos[0][1], sideBatch);
const box = await p.locator("[data-xm-board]").boundingBox();
await p.mouse.move(box.x + 400, 400);
await p.mouse.wheel(0, 600);
await frames(p, 4);
fl = await flow();
const afterY = fl.sl;
check("a vertical wheel moves the list sideways, the page doesn't scroll", afterY > 500 && fl.docY === 0, { afterY, docY: fl.docY });
await nextGesture(p);
await p.mouse.wheel(500, 0);
await frames(p, 4);
fl = await flow();
check("a sideways wheel scrolls it natively", fl.sl > afterY + 400, { before: afterY, now: fl.sl });
// a sideways swipe that opens with a stray vertical event must not run backwards
await nextGesture(p);
const startWobble = fl.sl;
await p.mouse.wheel(0, -1);
await p.mouse.wheel(1, -2);
for (let i = 0; i < 12; i++) await wheelStep(p, 25, -3, 16);
await frames(p, 3);
fl = await flow();
check("a sideways swipe opening with a vertical wobble goes the way it was swiped", fl.sl > startWobble + 250, { before: startWobble, now: fl.sl });
// and a mostly vertical gesture doesn't flip when it wobbles sideways
await nextGesture(p);
const startV = fl.sl;
await p.mouse.wheel(0, -1);
for (let i = 0; i < 12; i++) await wheelStep(p, i % 2 ? 2 : -2, -25, 16);
await frames(p, 3);
fl = await flow();
check("a vertical gesture stays vertical through a sideways wobble", fl.sl < startV - 200, { before: startV, now: fl.sl });
// a pixel of sideways noise first doesn't leave a vertical swipe with nothing to move
await nextGesture(p);
await p.mouse.wheel(600, 0);
await frames(p, 3);
fl = await flow();
const startNoise = fl.sl;
await nextGesture(p);
await p.mouse.wheel(1, 0);
for (let i = 0; i < 8; i++) await wheelStep(p, 0, 40, 16);
await frames(p, 3);
fl = await flow();
check("a vertical swipe opening with sideways noise still moves the list", fl.sl > startNoise + 250, { before: startNoise, now: fl.sl });
// small slow steps add up instead of vanishing
await nextGesture(p);
const startSlow = fl.sl;
for (let i = 0; i < 6; i++) await wheelStep(p, 0, 4, 220);
await frames(p, 3);
fl = await flow();
check("small slow wheel steps still move it", fl.sl > startSlow + 5, { before: startSlow, now: fl.sl });
const overRail = fl.sl;
await nextGesture(p);
await p.mouse.move(30, 400);
await p.mouse.wheel(0, 400);
await frames(p, 4);
fl = await flow();
check("the wheel also works over the rail", fl.sl > overRail + 300, { before: overRail, now: fl.sl });
for (let i = 0; i < 8; i++) await wheelStep(p, 0, 1200, 220);
await frames(p, 4);
fl = await flow();
check("scrolling on mounts and unmounts, and keeps loading the width", fl.sl > 3000 && fl.cells < fl.list && fl.cards.some((c) => c.x >= fl.sl - 600), { sl: fl.sl, cells: fl.cells, list: fl.list });
// a height change sending cards to other columns leaves the first card in view in place
await p.evaluate(() => { const b = document.querySelector("[data-xm-board]"); b.scrollLeft = Math.round(b.scrollLeft / 379) * 379; });
await frames(p, 4);
const held = await p.evaluate(() => { const b = document.querySelector("[data-xm-board]"); const cards = [...document.querySelectorAll("[data-xm-placed]")]; const view = b.getBoundingClientRect().left + 12; const first = cards.filter((c) => Math.abs(c.getBoundingClientRect().left - view) < 3).sort((x, y) => x.getBoundingClientRect().top - y.getBoundingClientRect().top)[0]; const earlier = cards.filter((c) => c.getBoundingClientRect().right < view).sort((x, y) => y.getBoundingClientRect().left - x.getBoundingClientRect().left || x.getBoundingClientRect().top - y.getBoundingClientRect().top)[0]; first.id = "held"; earlier.querySelector("article").style.height = "860px"; return { left: Math.round(first.getBoundingClientRect().left), hadEarlier: !!earlier }; });
await frames(p, 4);
const heldAfter = await p.evaluate(() => { const e = document.getElementById("held"); return e ? Math.round(e.getBoundingClientRect().left) : null; });
check("a card growing earlier on leaves the first card in view where it is", held.hadEarlier && heldAfter !== null && Math.abs(heldAfter - held.left) <= 2, { held, heldAfter });

// the post window works from the sideways flow, and leaves the list where it was
await p.locator('[data-xm-placed] [dir=auto][lang]').nth(1).click();
await frames(p, 4);
const postInFlow = await postState();
const slForPost = (await flow()).sl; // the click itself may scroll the card into view
await p.mouse.move(1500, 880);
await p.mouse.wheel(0, 500);
await frames(p, 3);
const slUnderPost = (await flow()).sl;
await p.keyboard.press("Escape");
await frames(p);
check("the post window opens from the sideways flow; the wheel doesn't move the list under it", postInFlow.open && postInFlow.visible && Math.abs(slUnderPost - slForPost) < 2, { open: postInFlow.open, slForPost, slUnderPost });
// a card taller than its column scrolls inside itself, for the whole gesture
await nextGesture(p);
const tall = await p.evaluate(() => { const c = [...document.querySelectorAll("[data-xm-placed]")].find((e) => { const r = e.getBoundingClientRect(); return r.left > 100 && r.right < innerWidth; }); c.querySelector("article").style.height = "3000px"; c.id = "tall"; return true; });
await frames(p, 4);
const tallBox = await p.locator("#tall").boundingBox();
const slBefore = (await flow()).sl;
await p.mouse.move(tallBox.x + 40, tallBox.y + 40);
await p.mouse.wheel(0, 300);
await frames(p, 3);
const tallState = await p.evaluate(() => { const c = document.getElementById("tall"); return { top: c.scrollTop, h: c.clientHeight, sh: c.scrollHeight, sl: document.querySelector("[data-xm-board]").scrollLeft }; });
check("a card taller than its column scrolls itself", tall && tallState.top > 200 && Math.abs(tallState.sl - slBefore) < 2 && tallState.h <= (await flow()).ch, { tallState, slBefore });
await frames(p);

// multi-photo carousel inside a card disables mandatory snap and receives small sideways scrolls
{
  const setup = await p.evaluate(() => {
    const c = [...document.querySelectorAll("[data-xm-placed]")].find((e) => {
      if (e.id === "tall") return false;
      const r = e.getBoundingClientRect();
      return r.left > 100 && r.right < innerWidth && r.top > 0 && r.bottom < innerHeight;
    });
    const wrap = document.createElement("div");
    wrap.id = "carousel-wrap";
    wrap.innerHTML = '<div id="carousel-list" class="overflow-x-auto" style="display:flex;overflow-x:auto;scroll-snap-type:x mandatory;width:100%">' + [1, 2, 3].map((n) => `<div style="flex:0 0 300px;height:60px;scroll-snap-align:start;background:#222">img ${n}</div>`).join("") + "</div>";
    c.querySelector("article").prepend(wrap);
    const tabsList = document.querySelector('[data-xm-tabs] [role="tablist"]');
    tabsList.style.scrollSnapType = "x mandatory";
    const tabSnap = getComputedStyle(tabsList).scrollSnapType;
    tabsList.style.scrollSnapType = "";
    const car = document.getElementById("carousel-list");
    return { snap: getComputedStyle(car).scrollSnapType, tabSnap, sw: car.scrollWidth, cw: car.clientWidth };
  });
  check("multi-photo carousels in the board disable mandatory snap while leaving tabs untouched", setup.snap === "none" && setup.tabSnap.includes("mandatory") && setup.sw > setup.cw + 100, setup);

  await frames(p, 4);
  const carBox = await p.locator("#carousel-list").boundingBox();
  await p.mouse.move(carBox.x + 60, carBox.y + 20);
  await nextGesture(p);
  const beforeSmall = await p.evaluate(() => ({ car: document.getElementById("carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  for (let i = 0; i < 6; i++) await wheelStep(p, 2, 0, 16);
  await frames(p, 3);
  const afterSmall = await p.evaluate(() => ({ car: document.getElementById("carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  check("small sideways wheel steps over a card's multi-photo carousel scroll the carousel, not the board", afterSmall.car > beforeSmall.car + 5 && Math.abs(afterSmall.board - beforeSmall.board) < 2, { beforeSmall, afterSmall });

  await nextGesture(p);
  const beforeWobble = await p.evaluate(() => ({ car: document.getElementById("carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  await p.mouse.wheel(0, -1);
  await p.mouse.wheel(1, -1);
  for (let i = 0; i < 5; i++) await wheelStep(p, 14, -2, 16);
  await frames(p, 3);
  const afterWobble = await p.evaluate(() => ({ car: document.getElementById("carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  check("a sideways swipe with vertical wobble over a carousel still scrolls the carousel", afterWobble.car > beforeWobble.car + 40 && Math.abs(afterWobble.board - beforeWobble.board) < 2, { beforeWobble, afterWobble });

  await p.evaluate(() => { const car = document.getElementById("carousel-list"); car.scrollLeft = car.scrollWidth; });
  await nextGesture(p);
  const beforeEdge = await p.evaluate(() => ({ car: document.getElementById("carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  for (let i = 0; i < 6; i++) await wheelStep(p, 2, 0, 16);
  await frames(p, 3);
  const afterEdge = await p.evaluate(() => ({ car: document.getElementById("carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  check("once at the carousel's edge, further sideways scrolling moves the outer board", afterEdge.board > beforeEdge.board + 5, { beforeEdge, afterEdge });
  await p.evaluate(() => document.getElementById("carousel-wrap")?.remove());
  await frames(p);

  // RTL multi-photo carousel scrolled leftward from its start (scrollLeft === 0) scrolls the carousel, not the board.
  const rtlSetup = await p.evaluate(() => {
    const c = [...document.querySelectorAll("[data-xm-placed]")].find((e) => {
      if (e.id === "tall") return false;
      const r = e.getBoundingClientRect();
      return r.left > 100 && r.right < innerWidth && r.top > 0 && r.bottom < innerHeight;
    });
    const wrap = document.createElement("div");
    wrap.id = "rtl-carousel-wrap";
    wrap.innerHTML = '<div id="rtl-carousel-list" class="overflow-x-auto" style="display:flex;direction:rtl;overflow-x:auto;scroll-snap-type:x mandatory;width:100%">' + [1, 2, 3].map((n) => `<div style="flex:0 0 300px;height:60px;scroll-snap-align:start;background:#222">rtl ${n}</div>`).join("") + "</div>";
    c.querySelector("article").prepend(wrap);
    const car = document.getElementById("rtl-carousel-list");
    return { dir: getComputedStyle(car).direction, snap: getComputedStyle(car).scrollSnapType, sl: car.scrollLeft, sw: car.scrollWidth, cw: car.clientWidth };
  });
  await frames(p, 4);
  const rtlBox = await p.locator("#rtl-carousel-list").boundingBox();
  await p.mouse.move(rtlBox.x + 60, rtlBox.y + 20);
  await nextGesture(p);
  const beforeRtl = await p.evaluate(() => ({ car: document.getElementById("rtl-carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  for (let i = 0; i < 6; i++) await wheelStep(p, -2, 0, 16);
  await frames(p, 3);
  const afterRtl = await p.evaluate(() => ({ car: document.getElementById("rtl-carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  check("small leftward wheel steps over an RTL carousel scroll the carousel from scrollLeft 0, not the board", rtlSetup.dir === "rtl" && rtlSetup.snap === "none" && beforeRtl.car === 0 && afterRtl.car < -5 && Math.abs(afterRtl.board - beforeRtl.board) < 2, { rtlSetup, beforeRtl, afterRtl });

  await p.evaluate(() => { const car = document.getElementById("rtl-carousel-list"); car.scrollLeft = -(car.scrollWidth - car.clientWidth); });
  await nextGesture(p);
  const beforeRtlEdge = await p.evaluate(() => ({ car: document.getElementById("rtl-carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  for (let i = 0; i < 6; i++) await wheelStep(p, -2, 0, 16);
  await frames(p, 3);
  const afterRtlEdge = await p.evaluate(() => ({ car: document.getElementById("rtl-carousel-list").scrollLeft, board: document.querySelector("[data-xm-board]").scrollLeft }));
  check("at the RTL carousel's left edge, further leftward scrolling moves the outer board", afterRtlEdge.board < beforeRtlEdge.board - 5, { beforeRtlEdge, afterRtlEdge });
  await p.evaluate(() => document.getElementById("rtl-carousel-wrap")?.remove());
  await frames(p);
}
await p.locator("#xm-flow-btn").click();
await frames(p, 4);
fl = await flow();
const backXs = new Set(fl.cards.map((c) => c.x));
check("switching back gives the vertical masonry", fl.attr === null && fl.pos !== "fixed" && backXs.size === 4 && fl.sl === 0 && fl.docY > 0, { attr: fl.attr, pos: fl.pos, cols: backXs.size, docY: fl.docY });
// a tab left in the other layout keeps its place when it comes back
const tabTest = await p.evaluate(async () => {
  scrollTo(0, 2600);
  await window.__frames(5);
  const tabs = document.querySelectorAll('[role="tab"]');
  const original = window.__feed;
  tabs[2].click();
  await window.__frames(5);
  const listConversation = window.__feed.cell("list-conversation-1001");
  const listCard = listConversation?.hasAttribute("data-xm-placed") && listConversation.querySelectorAll('[role="article"]').length === 2;
  tabs[1].click();
  await window.__frames(5);
  const other = window.__feed;
  const newTimeline = !!other.at("tweet-10000") && !other.at("tweet-0");
  document.querySelector("#xm-flow-btn").click();
  await window.__frames(5);
  tabs[0].click();
  await window.__frames(5);
  const b = document.querySelector("[data-xm-board]");
  const seen = [...b.children].filter((c) => {
    const r = c.getBoundingClientRect();
    return c.hasAttribute("data-xm-placed") && r.left < innerWidth && r.right > 72;
  }).length;
  const out = { flow: document.documentElement.dataset.xmFlow, sl: b.scrollLeft, seen, newTimeline, listCard, released: original.v.getVirtualIndexes === original.nativeIndexes };
  document.querySelector("#xm-flow-btn").click();
  await window.__frames(5);
  return out;
});
check("pinned Lists keep conversation rows intact", tabTest.listCard, tabTest);
check("switching timelines attaches a new virtualizer and releases the old one", tabTest.newTimeline && tabTest.released, tabTest);
check("a tab left vertical and reopened sideways stays near where it was", tabTest.flow === "h" && tabTest.sl > 500 && tabTest.seen > 0, tabTest);
// Real input releases the flow change's anchor before going to the top.
await p.keyboard.press("Home");
await p.waitForFunction(() => scrollY === 0 && document.querySelector('[data-xm-placed][data-index="0"]'));

// ---- bottom-left Zuma 1/4-circle endless account turntable ---------------------------
{
  // 1) Single logged-in account: wheel does not open turntable or preventDefault().
  const single = await p.evaluate(() => {
    const btn = document.querySelector("#account-switcher");
    btn.querySelector("img").src = "/mock-photo.svg?alice";
    btn.__reactFiber$mock = { return: { memoizedProps: {
      accounts: [{ id: "1", handle: "alice", name: "Alice", avatarUrl: "/mock-photo.svg?alice", isActive: true }],
    } } };
    const ev = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
    const notPrevented = btn.dispatchEvent(ev);
    return { notPrevented, opened: !!document.getElementById("xm-acct-wheel") };
  });
  check("single-account wheel on avatar leaves scroll native and does not open turntable", single.notPrevented && !single.opened, single);

  // 2) Multi-account (3 accounts + Logout & Add-account decoys): endless wrap, horizontal dx, cancel, no-op active, auto-commit, click & Enter.
  await p.evaluate(() => {
    scrollTo(0, 400);
    const btn = document.querySelector("#account-switcher");
    btn.style.cssText = "position:fixed;left:12px;bottom:12px;width:48px;height:48px;z-index:20";
    window.__switchedTo = null;
    window.__decoyClicks = 0;
    window.__menuOpens = 0;
      const accts = [
        { id: "1", handle: "alice", name: "Alice One", avatarUrl: "/mock-photo.svg?alice", isActive: true },
        { id: "2", handle: "bob", name: "Bob Two", avatarUrl: "/mock-photo.svg?shared", isActive: false },
        { id: "3", handle: "carol", name: "Fan of @bob", avatarUrl: "/mock-photo.svg?shared", isActive: false },
      ];
      btn.__reactFiber$mock = { return: { memoizedProps: { accounts: accts } } };
      btn.onclick = () => {
        window.__menuOpens++;
        document.getElementById("mock-acct-menu")?.remove();
        const menu = document.createElement("div");
        menu.id = "mock-acct-menu";
        menu.setAttribute("role", "menu");
        // Place Carol ("Fan of @bob", sharing Bob's default avatar) BEFORE Bob with direct text @handle and no data-userid.
        for (const [idx, a] of [accts[2], accts[0], accts[1]].entries()) {
          const row = document.createElement("button");
          row.type = "button";
          row.id = "menuitem-" + idx;
          row.setAttribute("role", "menuitem");
          row.innerHTML = `<div class="x-avatar"><img src="${a.avatarUrl}"></div><span>${a.name}</span>@${a.handle}`;
          if (window.__hostIdFiberMode) {
            // Host element has DOM props.id="menuitem-...", parent component fiber provides user.id without DOM @handle.
            row.innerHTML = `<div class="x-avatar"><img src="${a.avatarUrl}"></div><span>${a.name}</span>`;
            row.__reactFiber$mock = {
              type: "button",
              memoizedProps: { id: row.id, role: "menuitem" },
              return: {
                type: function MenuItemWrap() {},
                memoizedProps: { id: "radix-" + idx },
                return: {
                  type: function AccountRow() {},
                  memoizedProps: window.__ambiguousAvatarOnly ? {} : { user: { id: a.id } },
                },
              },
            };
          }
          row.onclick = () => { window.__switchedTo = a.handle; menu.remove(); };
          menu.append(row);
        }
      const addRow = document.createElement("a");
      addRow.setAttribute("role", "menuitem");
      addRow.href = "/i/flow/login";
      addRow.textContent = "Add an existing account";
      addRow.onclick = (e) => { e.preventDefault(); window.__decoyClicks++; };
      const logoutA = document.createElement("a");
      logoutA.setAttribute("role", "menuitem");
      logoutA.href = "/logout";
      logoutA.textContent = "Log out @alice";
      logoutA.onclick = (e) => { e.preventDefault(); window.__decoyClicks++; };
      const logoutB = document.createElement("button");
      logoutB.type = "button";
      logoutB.setAttribute("role", "menuitem");
      logoutB.dataset.testid = "AccountSwitcher_Logout_Button";
      logoutB.textContent = "Log out @bob";
      logoutB.onclick = () => { window.__decoyClicks++; };
      const logoutC = document.createElement("button");
      logoutC.type = "button";
      logoutC.setAttribute("role", "menuitem");
      logoutC.textContent = "Log out @carol";
      logoutC.onclick = () => { window.__decoyClicks++; };
      menu.append(addRow, logoutA, logoutB, logoutC);
      document.body.append(menu);
    };
  });
  await frames(p, 3);
  const wheelState = () => p.evaluate(() => {
    const w = document.getElementById("xm-acct-wheel");
    if (!w) return null;
    const focal = w.querySelector("[data-xm-acct-focal]");
    const st = w.querySelector(".xm-acct-status");
    const d = w.querySelector(".xm-acct-detent");
    const r = focal?.getBoundingClientRect();
    return {
      idx: Number(w.dataset.xmAcctSelected),
      handle: w.dataset.xmAcctHandle,
      same: w.hasAttribute("data-xm-acct-same"),
      locked: w.hasAttribute("data-xm-acct-locked"),
      pushing: w.hasAttribute("data-xm-acct-pushing"),
      push: parseFloat(w.style.getPropertyValue("--xm-push") || "0"),
      focalHandle: focal?.dataset.xmAcctHandle,
      focalDeg: focal?.style.getPropertyValue("--xm-deg"),
      polarR: r ? Math.round(Math.hypot(r.left + r.width / 2, innerHeight - (r.top + r.height / 2)) * 10) / 10 : 0,
      name: w.querySelector(".xm-acct-name")?.textContent,
      handleText: w.querySelector(".xm-acct-handle")?.textContent,
      status: st?.textContent ?? null,
      statusDisp: st ? getComputedStyle(st).display : null,
      detentOp: d ? parseFloat(getComputedStyle(d).opacity) : -1,
      noGuide: !w.querySelector(".xm-acct-guide"),
      beads: w.querySelectorAll(".xm-acct-bead").length,
      y: scrollY,
    };
  });
  const spinRaw = (deltaY, deltaX = 0, deltaMode = 0) => p.evaluate(({ deltaY, deltaX, deltaMode }) => {
    const target = document.getElementById("xm-acct-wheel") || document.querySelector("#account-switcher");
    target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, deltaX, deltaMode }));
  }, { deltaY, deltaX, deltaMode });
  const spin = async (deltaY, deltaX = 0) => {
    await p.evaluate(async () => {
      if (document.getElementById("xm-acct-wheel")) {
        await window.__until(() => performance.now() - (window.__lastWheel ?? -Infinity) >= 95);
      }
    });
    await spinRaw(deltaY, deltaX);
  };

  // Hover Peek: hovering bottom-left avatar previews 2 secondary crescent buds (pointer-events: none, zero native menu),
  // expanded rail shifts peek angle clear of labels, wheeling tucks peek away immediately, leaving retracts it.
  {
    const swRect = await p.locator("#account-switcher").boundingBox();
    const cx = swRect.x + swRect.width / 2, cy = swRect.y + swRect.height / 2;
    await p.mouse.move(720, 320);
    await frames(p, 2);
    await p.mouse.move(cx, cy);
    await p.waitForFunction(() => document.querySelector("#xm-acct-peek[data-xm-peek-open]"));
    const peekOn = await p.evaluate(({ cx, cy }) => {
      const peek = document.getElementById("xm-acct-peek");
      const items = [...(peek?.querySelectorAll(".xm-acct-peek-item") || [])];
      const cs = peek && getComputedStyle(peek);
      const mask = cs ? (cs.maskImage || cs.webkitMaskImage || "") : "";
      const hit = document.elementFromPoint(cx, cy);
      return {
        open: !!peek?.hasAttribute("data-xm-peek-open"),
        handles: items.map((el) => el.dataset.xmAcctHandle),
        ptr: cs?.pointerEvents,
        hasMask: mask.includes("radial-gradient"),
        hitBtn: Boolean(hit?.closest("#account-switcher")),
        menuOpens: window.__menuOpens,
        ang0: items[0] ? getComputedStyle(items[0]).getPropertyValue("--xm-peek-ang").trim() : "",
      };
    }, { cx, cy });
    await p.locator("#xm-nav-btn").evaluate((el) => el.click());
    await p.waitForFunction(() => document.documentElement.getAttribute("data-xm-nav") === "open");
    const expandedAng = await p.evaluate(() => {
      const item = document.querySelector("#xm-acct-peek .xm-acct-peek-item");
      return item ? getComputedStyle(item).getPropertyValue("--xm-peek-ang").trim() : "";
    });
    await p.locator("#xm-nav-btn").evaluate((el) => el.click());
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-nav"));
    // Wheeling immediately hides peek to yield to turntable.
    await spin(120);
    const peekHiddenOnWheel = await p.evaluate(() =>
      !!document.getElementById("xm-acct-wheel") && !document.querySelector("#xm-acct-peek[data-xm-peek-open]"));
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.getElementById("xm-acct-wheel"));
    // Hover again, then move pointer off button -> retracts and removes cleanly.
    await p.mouse.move(720, 320);
    await p.mouse.move(cx, cy);
    await p.waitForFunction(() => document.querySelector("#xm-acct-peek[data-xm-peek-open]"));
    await p.mouse.move(720, 320);
    await p.waitForFunction(() => !document.getElementById("xm-acct-peek"), null, { timeout: 1500 });
    check("bottom-left avatar Hover Peek previews 2 secondary crescents non-blockingly, adapts to expanded nav, yields to turntable, and retracts on leave",
      peekOn.open && peekOn.handles.join(",") === "bob,carol" && peekOn.ptr === "none" &&
      peekOn.hasMask && peekOn.hitBtn && peekOn.menuOpens === 0 && peekOn.ang0 === "64deg" &&
      expandedAng === "80deg" && peekHiddenOnWheel,
      { peekOn, expandedAng, peekHiddenOnWheel });
  }

  await frames(p, 3);
  await p.evaluate(() => scrollTo(0, 400));
  await frames(p, 2);
  const forward = [];
  for (let i = 0; i < 3; i++) { await spin(120); forward.push((await wheelState()).handle); }
  const backward = [];
  for (let i = 0; i < 3; i++) { await spin(-120); backward.push((await wheelState()).handle); }
  await spin(0, 60); // horizontal trackpad dx fallback -> bob
  const dxSnap = await wheelState();
  // Rapid <90ms same-direction burst is throttled to 1 slot, while immediate reversal is NOT throttled.
  const { throttledHandle, reversedImmediately } = await p.evaluate(async () => {
    await window.__until(() => performance.now() - (window.__lastWheel ?? -Infinity) >= 95);
    const w = document.getElementById("xm-acct-wheel");
    w.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 }));
    w.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 }));
    const throttledHandle = w.dataset.xmAcctHandle;
    w.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 }));
    return { throttledHandle, reversedImmediately: w.dataset.xmAcctHandle };
  });
  await spin(-120); // back to active alice
  check("turntable wraps endlessly, enforces 90ms same-direction ratchet throttle, and allows immediate reversal without scrolling feed",
    forward.join(",") === "bob,carol,alice" && backward.join(",") === "carol,bob,alice" &&
    dxSnap.handle === "bob" && dxSnap.focalHandle === "bob" && dxSnap.name === "Bob Two" &&
    dxSnap.handleText === "@bob" && dxSnap.beads === 3 && dxSnap.y === 400 &&
    throttledHandle === "carol" && reversedImmediately === "bob",
    { forward, backward, dxSnap, throttledHandle, reversedImmediately });

  // Active account (data-xm-acct-same): shows minimal "当前", never locks past 550ms, and closes quietly on in-place avatar click or Enter.
  const sameT0 = await p.evaluate(() => performance.now());
  await p.waitForFunction((end) => performance.now() >= end, sameT0 + 550);
  const activeSnap = await wheelState();
  const swRect = await p.locator("#account-switcher").boundingBox();
  await p.mouse.click(swRect.x + 18, swRect.y + swRect.height / 2);
  await p.waitForFunction(() => !document.getElementById("xm-acct-wheel"));
  const sameClickOk = await p.evaluate(() => window.__switchedTo === null && window.__menuOpens === 0 && !document.getElementById("mock-acct-menu"));
  await spin(120);
  await spinRaw(-120); // back onto alice
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => !document.getElementById("xm-acct-wheel"));
  const sameEnterOk = await p.evaluate(() => window.__switchedTo === null && window.__menuOpens === 0);
  check("active account displays minimal status, never locks or auto-closes, and dismisses quietly on avatar click or Enter",
    activeSnap?.handle === "alice" && activeSnap.same && !activeSnap.locked && activeSnap.status === "当前" && sameClickOk && sameEnterOk,
    { activeSnap, sameClickOk, sameEnterOk });

  // Escape & pointer exit out of hotzone cancel cleanly.
  await spin(120);
  await p.keyboard.press("Escape");
  const escClosed = await p.evaluate(() => !document.getElementById("xm-acct-wheel"));
  await spin(120);
  await p.mouse.move(720, 320);
  const ptrClosed = await p.evaluate(() => !document.getElementById("xm-acct-wheel"));
  check("Escape and moving pointer out of hotzone cancel turntable cleanly",
    escClosed && ptrClosed && await p.evaluate(() => window.__switchedTo === null && window.__menuOpens === 0));

  // Secondary account visual subtraction + detent mark + 320ms detent lock + >1600ms idle NEVER auto-switches + pull-to-avatar disabled.
  await p.mouse.move(swRect.x + 18, swRect.y + swRect.height / 2);
  const lockT0 = await p.evaluate(() => performance.now());
  await spinRaw(120); // bob
  await frames(p, 2);
  const selectSnap = await wheelState();
  await p.waitForFunction(() => document.getElementById("xm-acct-wheel")?.hasAttribute("data-xm-acct-locked"), null, { timeout: 1500 });
  const lockElapsed = await p.evaluate((t0) => performance.now() - t0, lockT0);
  await p.waitForFunction(() => {
    const d = document.querySelector("#xm-acct-wheel .xm-acct-detent");
    const l = document.querySelector("#xm-acct-wheel .xm-acct-ring-latch");
    return d && l && parseFloat(getComputedStyle(d).opacity) >= 0.3 && parseFloat(getComputedStyle(l).opacity) >= 0.9;
  });
  await p.mouse.move(96, 804);
  await p.mouse.move(swRect.x + 18, swRect.y + swRect.height / 2);
  await p.waitForFunction((end) => performance.now() >= end, lockT0 + 1650);
  const idleLocked = await wheelState();
  const idleNoSwitch = await p.evaluate(() => document.documentElement.hasAttribute("data-xm-wheel-open") && window.__switchedTo === null && window.__menuOpens === 0);
  check("secondary account hides pull hint/arrow, locks after 320ms with subtle detent brighten, ignores inward pointer pull, and never auto-switches past 1600ms",
    !selectSnap.locked && selectSnap.noGuide && selectSnap.detentOp > 0 && selectSnap.detentOp <= 0.16 &&
    selectSnap.status === "" && selectSnap.statusDisp === "none" && selectSnap.focalDeg === "45deg" &&
    Math.abs(idleLocked.polarR - 112) < 6 && lockElapsed >= 260 && lockElapsed < 1200 &&
    idleLocked?.locked && idleLocked.handle === "bob" && idleLocked.status === "" &&
    idleLocked.detentOp >= 0.3 && idleLocked.detentOp <= 0.4 && idleNoSwitch,
    { selectSnap, lockElapsed, idleLocked, idleNoSwitch });

  // Locked Stage 2: single oversized line-mode notch (deltaMode:1, deltaY:5 -> 160px) caps at 120/130 (<1), compresses & snaps back;
  // 2 notches break over directly into snap commit and swallow a 240ms+ 16ms-cadence momentum tail before reopening after 190ms silence.
  await spinRaw(5, 0, 1);
  await p.waitForFunction(() => {
    const r = document.querySelector("#xm-acct-wheel .xm-acct-bead[data-xm-acct-focal]")?.getBoundingClientRect();
    return !!r && Math.hypot(r.left + r.width / 2, innerHeight - (r.top + r.height / 2)) < 108;
  });
  const midPush = await wheelState();
  const midPushNoSwitch = await p.evaluate(() => window.__switchedTo === null);
  await p.waitForFunction(() => {
    const w = document.getElementById("xm-acct-wheel");
    const r = w?.querySelector(".xm-acct-bead[data-xm-acct-focal]")?.getBoundingClientRect();
    return !!r && !w.hasAttribute("data-xm-acct-pushing") && parseFloat(w.style.getPropertyValue("--xm-push") || "0") === 0 &&
      Math.hypot(r.left + r.width / 2, innerHeight - (r.top + r.height / 2)) > 109;
  }, null, { timeout: 1500 });
  const snappedBack = await p.evaluate(() => ({ locked: !!document.getElementById("xm-acct-wheel")?.hasAttribute("data-xm-acct-locked"), switched: window.__switchedTo }));
  await spinRaw(5, 0, 1);
  await spinRaw(5, 0, 1);
  const breakSnap = await p.evaluate(() => {
    const w = document.getElementById("xm-acct-wheel");
    return { snapping: !!w?.hasAttribute("data-xm-acct-snapping"), recoil: !!w?.hasAttribute("data-xm-acct-recoil"), ptr: w ? getComputedStyle(w).pointerEvents : null };
  });
  // Continuous 16ms momentum tail past 240ms (crossing 160ms snap end) must NOT re-open turntable.
  const tailReopened = await p.evaluate(async () => {
    const btn = document.querySelector("#account-switcher");
    let reopened = false;
    for (const dy of [80, 60, 48, 36, 28, 22, 18, 16, 14, 12, 10, 8, 8, 6, 6, 6]) {
      const next = performance.now() + 16;
      await window.__until(() => performance.now() >= next);
      const target = document.getElementById("xm-acct-wheel") || btn;
      target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: dy }));
      const w = document.getElementById("xm-acct-wheel");
      if (w && !w.hasAttribute("data-xm-acct-snapping")) reopened = true;
    }
    return reopened || !!document.getElementById("xm-acct-wheel");
  });
  await p.waitForFunction(() => window.__switchedTo === "bob" && !document.getElementById("xm-acct-wheel") &&
    !document.documentElement.hasAttribute("data-xm-switching") && !document.documentElement.hasAttribute("data-xm-wheel-open"), null, { timeout: 2000 });
  const breakDone = await p.evaluate(() => ({ switched: window.__switchedTo, decoys: window.__decoyClicks, menuLeft: !!document.getElementById("mock-acct-menu") }));
  await nextGesture(p); // >= 190ms wheel silence restores normal opening
  check("locked oversized single notch caps below breakover and snaps back; 2-notch push breaks over cleanly and swallows post-breakover momentum tail",
    midPush.push > 0.9 && midPush.push < 1 && midPush.pushing && midPush.locked && midPush.polarR < 108 && midPushNoSwitch &&
    snappedBack.locked && snappedBack.switched === null && breakSnap.snapping && !breakSnap.recoil && breakSnap.ptr === "none" &&
    !tailReopened && breakDone.switched === "bob" && breakDone.decoys === 0 && !breakDone.menuLeft,
    { midPush, snappedBack, breakSnap, tailReopened, breakDone });

  // Locked reverse scroll (-lockDir >= 44px) unlocks & clears push; non-primary avatar click is ignored; primary click commits cleanly.
  await p.evaluate(() => { window.__switchedTo = null; window.__menuOpens = 0; });
  await spin(120); // bob
  await spin(120); // carol
  await p.waitForFunction(() => document.getElementById("xm-acct-wheel")?.hasAttribute("data-xm-acct-locked"), null, { timeout: 1500 });
  await spinRaw(60); // partial push
  await spinRaw(-120); // reverse unlock -> back to bob
  const afterReverse = await wheelState();
  const nonPrimaryIgnored = await p.evaluate(({ x, y }) => {
    const target = document.elementFromPoint(x, y);
    for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y }));
    }
    return !!document.getElementById("xm-acct-wheel") && window.__switchedTo === null && window.__menuOpens === 0 && Boolean(target?.closest("#xm-acct-wheel"));
  }, { x: Math.round(swRect.x + 18), y: Math.round(swRect.y + swRect.height / 2) });
  const tapT0 = await p.evaluate(() => performance.now());
  await p.mouse.click(swRect.x + 18, swRect.y + swRect.height / 2);
  await p.waitForFunction(() => window.__switchedTo === "bob" && !document.getElementById("xm-acct-wheel") &&
    !document.documentElement.hasAttribute("data-xm-switching"), null, { timeout: 1500 });
  const tapClean = await p.evaluate((t0) => ({ tapElapsed: performance.now() - t0, switched: window.__switchedTo, opens: window.__menuOpens, menuLeft: !!document.getElementById("mock-acct-menu") }), tapT0);
  check("locked reverse scroll clears lock/push and steps back; non-primary avatar click is ignored while primary click commits cleanly",
    afterReverse.handle === "bob" && !afterReverse.locked && !afterReverse.pushing && afterReverse.push === 0 &&
    nonPrimaryIgnored && tapClean.tapElapsed < 600 && tapClean.switched === "bob" && tapClean.opens === 1 && !tapClean.menuLeft,
    { afterReverse, nonPrimaryIgnored, tapClean });

  // Open side panel coexistence: Escape cancels turntable first without closing #xm-panel, and switching keeps #xm-panel open.
  await p.evaluate(() => { window.__switchedTo = null; });
  await railLink("Notifications").click();
  await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-panel-open") && history.state?.xmGuard === "middle");
  await spin(120); // bob
  await p.keyboard.press("Escape");
  const panelKeptOnEsc = await p.evaluate(() =>
    !document.getElementById("xm-acct-wheel") && document.documentElement.hasAttribute("data-xm-panel-open"));
  await spin(120); // bob
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => window.__switchedTo === "bob" && !document.getElementById("xm-acct-wheel") &&
    !document.documentElement.hasAttribute("data-xm-switching"), null, { timeout: 1500 });
  const panelKeptOnSwitch = await p.evaluate(() => document.documentElement.hasAttribute("data-xm-panel-open"));
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open") && !history.state?.xmGuard);
  check("turntable Escape and switch preserve an open side panel",
    panelKeptOnEsc && panelKeptOnSwitch, { panelKeptOnEsc, panelKeptOnSwitch });

  // Direct bead click and Enter commit immediately.
  await p.evaluate(() => { window.__switchedTo = null; });
  await spin(120);
  await p.locator('#xm-acct-wheel .xm-acct-bead[data-xm-acct-handle="carol"]').click();
  await p.waitForFunction(() => window.__switchedTo === "carol" && !document.getElementById("xm-acct-wheel"), null, { timeout: 1500 });
  const clickOk = await p.evaluate(() => window.__switchedTo === "carol" && window.__decoyClicks === 0);
  await p.evaluate(() => { window.__switchedTo = null; });
  await spin(-120);
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => window.__switchedTo === "carol" && !document.getElementById("xm-acct-wheel"), null, { timeout: 1500 });
  const enterOk = await p.evaluate(() => window.__switchedTo === "carol" && window.__decoyClicks === 0);
  check("direct bead click and Enter commit immediately without hitting decoys", clickOk && enterOk, { clickOk, enterOk });

  // Delayed native menu mount (400ms > old 180ms timeout) switches silently with zero visible menu frames,
  // and timeout with an unmatched open menu dispatches Escape to unmount before clearing data-xm-switching.
  await p.evaluate(() => {
    const btn = document.querySelector("#account-switcher");
    window.__origOnClick = btn.onclick;
    window.__switchedTo = null;
    window.__leakedMenuFrames = 0;
    window.__escDismissed = 0;
    window.__delayedUnmatched = false;
    const auditMenu = () => {
      const m = document.getElementById("mock-delayed-menu");
      if (m) {
        const cs = getComputedStyle(m);
        const r = m.getBoundingClientRect();
        const visible = cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0 && r.right > 0 && r.bottom > 0;
        if (visible) window.__leakedMenuFrames++;
      }
      if (window.__auditActive) requestAnimationFrame(auditMenu);
    };
    window.__startMenuAudit = () => {
      window.__leakedMenuFrames = 0;
      window.__auditActive = true;
      requestAnimationFrame(auditMenu);
    };
    window.__stopMenuAudit = () => { window.__auditActive = false; };
    window.__onDelayedEsc = (e) => {
      if (e.key === "Escape" && document.getElementById("mock-delayed-menu")) {
        window.__escDismissed++;
        document.getElementById("mock-delayed-menu")?.remove();
        btn.setAttribute("aria-expanded", "false");
      }
    };
    document.addEventListener("keydown", window.__onDelayedEsc);
    btn.onclick = () => {
      window.__delayedBtnClicks = (window.__delayedBtnClicks || 0) + 1;
      const delay = window.__menuMountDelay || 400;
      btn.setAttribute("aria-expanded", "true");
      setTimeout(() => {
        document.getElementById("mock-delayed-menu")?.remove();
        const popper = document.createElement("div");
        popper.id = "mock-delayed-menu";
        popper.setAttribute("data-radix-popper-content-wrapper", "");
        const menu = document.createElement("div");
        menu.setAttribute("data-slot", "xds-menu-content");
        const row = document.createElement("button");
        row.type = "button";
        row.setAttribute("role", "menuitem");
        const handle = window.__delayedUnmatched ? "stranger_only" : "bob";
        row.innerHTML = `<div class="x-avatar"><img src="/mock-photo.svg?bob"></div><span>Bob Delayed</span>@${handle}`;
        row.onclick = () => {
          window.__switchedTo = handle;
          popper.remove();
          btn.setAttribute("aria-expanded", "false");
        };
        menu.append(row);
        popper.append(menu);
        document.body.append(popper);
      }, delay);
    };
    window.__startMenuAudit();
  });
  await spin(120); // bob
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => window.__switchedTo === "bob" && !document.getElementById("xm-acct-wheel") &&
    !document.documentElement.hasAttribute("data-xm-switching"), null, { timeout: 2500 });
  await frames(p, 3);
  const delayedHit = await p.evaluate(() => ({
    switched: window.__switchedTo,
    leaks: window.__leakedMenuFrames,
    menuGone: !document.getElementById("mock-delayed-menu"),
    expanded: document.querySelector("#account-switcher").getAttribute("aria-expanded"),
  }));
  // Post-timeout late mount (1350ms > 1150ms switch timeout, even with early aria-expanded="true"):
  // no duplicate btn.click(), real rail link still opens #xm-panel mid-switch, and late menu is Escape-dismissed!
  await p.evaluate(() => {
    window.__switchedTo = null;
    window.__delayedUnmatched = true;
    window.__menuMountDelay = 1350;
    window.__delayedBtnClicks = 0;
    window.__leakedMenuFrames = 0;
  });
  await spin(120);
  await p.keyboard.press("Enter");
  await railLink("Notifications").click();
  await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-panel-open") && history.state?.xmGuard === "middle");
  const railOpenedMidSwitch = await p.evaluate(() => document.documentElement.hasAttribute("data-xm-panel-open"));
  await p.waitForFunction(() => window.__escDismissed >= 1 && !document.getElementById("xm-acct-wheel") &&
    !document.documentElement.hasAttribute("data-xm-switching"), null, { timeout: 3500 });
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open") && !history.state?.xmGuard);
  await frames(p, 4);
  const delayedTimeout = await p.evaluate(() => {
    window.__stopMenuAudit();
    document.removeEventListener("keydown", window.__onDelayedEsc);
    const btn = document.querySelector("#account-switcher");
    btn.onclick = window.__origOnClick;
    delete window.__menuMountDelay;
    const res = {
      switched: window.__switchedTo,
      clicks: window.__delayedBtnClicks,
      leaks: window.__leakedMenuFrames,
      escDismissed: window.__escDismissed,
      menuGone: !document.getElementById("mock-delayed-menu"),
      expanded: btn.getAttribute("aria-expanded"),
    };
    document.getElementById("mock-delayed-menu")?.remove();
    return res;
  });
  check("400ms delayed native menu switches silently and 1350ms post-timeout late mount avoids duplicate clicks, keeps rail links live, and dismisses via Escape",
    delayedHit.switched === "bob" && delayedHit.leaks === 0 && delayedHit.menuGone && delayedHit.expanded === "false" &&
    railOpenedMidSwitch && delayedTimeout.switched === null && delayedTimeout.clicks === 1 &&
    delayedTimeout.leaks === 0 && delayedTimeout.escDismissed >= 1 &&
    delayedTimeout.menuGone && delayedTimeout.expanded === "false",
    { delayedHit, railOpenedMidSwitch, delayedTimeout });

  // Host DOM props.id="menuitem-..." + parent user.id matches Bob cleanly; shared avatar with zero id/handle refuses blind misclick and hides orphan menu.
  await p.evaluate(() => { window.__switchedTo = null; window.__hostIdFiberMode = true; window.__ambiguousAvatarOnly = false; });
  await spin(120);
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => window.__switchedTo === "bob" && !document.getElementById("xm-acct-wheel"), null, { timeout: 1500 });
  const hostIdOk = await p.evaluate(() => window.__switchedTo === "bob" && window.__decoyClicks === 0);
  await p.evaluate(() => { window.__switchedTo = null; window.__ambiguousAvatarOnly = true; });
  await spin(120);
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-switching") &&
    !document.getElementById("xm-acct-wheel"), null, { timeout: 3200 });
  const noBlindSharedClick = await p.evaluate(() => {
    const orphan = document.getElementById("mock-acct-menu");
    const hidden = !orphan || getComputedStyle(orphan).display === "none";
    const ok = window.__switchedTo === null && window.__decoyClicks === 0 && hidden;
    window.__hostIdFiberMode = false;
    window.__ambiguousAvatarOnly = false;
    orphan?.remove();
    return ok;
  });
  check("ignores host DOM props.id in favor of user.id, refuses blind clicks on shared default avatars, and suppresses non-Escape orphan menus",
    hostIdOk && noBlindSharedClick, { hostIdOk, noBlindSharedClick });

  // Sideways flow real pointer wheel over avatar: multi-account does not steal scrollLeft on first notch; single-account passes through.
  await p.evaluate(() => scrollTo(0, 0));
  await frames(p, 4);
  await p.locator("#xm-flow-btn").click();
  await p.waitForFunction(() => document.documentElement.dataset.xmFlow === "h");
  await expireAnchor(p);
  const slBeforeMulti = await p.evaluate(() => document.querySelector("[data-xm-board]").scrollLeft);
  const swBox = await p.locator("#account-switcher").boundingBox();
  await p.mouse.move(swBox.x + swBox.width / 2, swBox.y + swBox.height / 2);
  await nextGesture(p);
  await p.mouse.wheel(0, 120);
  await p.waitForFunction(() => document.getElementById("xm-acct-wheel"));
  const sidewaysMulti = await p.evaluate(() => ({
    handle: document.getElementById("xm-acct-wheel")?.dataset.xmAcctHandle || null,
    sl: document.querySelector("[data-xm-board]").scrollLeft,
  }));
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.getElementById("xm-acct-wheel"));
  await p.evaluate(() => {
    const btn = document.querySelector("#account-switcher");
    btn.__reactFiber$mock = { return: { memoizedProps: {
      accounts: [{ id: "1", handle: "alice", name: "Alice One", avatarUrl: "/mock-photo.svg?alice", isActive: true }],
    } } };
  });
  await p.mouse.click(720, 4);
  await p.mouse.move(swBox.x + swBox.width / 2, swBox.y + swBox.height / 2);
  await frames(p, 2);
  const singleNoPeek = await p.evaluate(() => !document.querySelector("#xm-acct-peek[data-xm-peek-open]"));
  // Flush wheel-scroll latching via neutral click + timer so this wheel starts a fresh cancelable gesture.
  const prevWheelAt = await p.evaluate(async () => {
    await window.__until(() => performance.now() - (window.__lastWheel ?? -Infinity) >= 650);
    return window.__lastWheel ?? -1;
  });
  await p.mouse.wheel(0, 120);
  await p.waitForFunction((prev) => (window.__lastWheel ?? -1) > prev, prevWheelAt);
  await frames(p, 2);
  const sidewaysSingle = await p.evaluate(() => ({
    opened: !!document.getElementById("xm-acct-wheel"),
    sl: document.querySelector("[data-xm-board]").scrollLeft,
  }));
  await p.locator("#xm-flow-btn").click();
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-flow"));
  check("sideways flow gives avatar wheel priority for multi-account while passing single-account through without Hover Peek",
    sidewaysMulti.handle === "bob" && sidewaysMulti.sl === slBeforeMulti &&
    singleNoPeek && !sidewaysSingle.opened && sidewaysSingle.sl >= slBeforeMulti + 100,
    { slBeforeMulti, sidewaysMulti, singleNoPeek, sidewaysSingle });
  await p.evaluate(() => scrollTo(0, 0));
  await frames(p, 3);

  // Post-switch cold reload: xm-acct-roster sanitizes untrusted URLs/extra fields, preloads decoded warmAvatars,
  // and recovers all accounts without black initial circles even when <img> is unloaded and Fiber only exposes currentUser.
  await p.evaluate(() => {
    const badCred = "https://u:p" + "@" + "pbs.twimg.com/profile_images/1/a.jpg";
    localStorage.setItem("xm-acct-roster", JSON.stringify([
      { id: "1", handle: "alice", name: "Alice\u0007 One", avatar: "/mock-photo.svg?alice", secretToken: "drop" },
      { id: "2", handle: "bob", name: "Bob Two", avatar: "/mock-photo.svg?bob" },
      { id: "3", handle: "carol", name: "Carol Three", avatar: "/mock-photo.svg?carol#frag" },
      { id: "4", handle: "badurl", name: "Bad", avatar: badCred },
      { id: "5", handle: "badtok", name: "BadTok", avatar: "https://x.com/mock-photo.svg?token=abc" },
      { id: "6", handle: "sixth", name: "Overflow", avatar: "/mock-photo.svg?six" },
    ]));
  });
  await p.goto("https://x.com/home");
  await p.waitForFunction(() => document.querySelectorAll("html[data-xm-ready] [data-xm-placed]").length >= 12);
  await frames(p, 4);
  const coldRecovery = await p.evaluate(() => {
    const btn = document.querySelector("#account-switcher");
    btn.style.cssText = "position:fixed;left:12px;bottom:12px;width:48px;height:48px;z-index:20";
    // Simulate empty src="" (where img.src resolves to location.href) and unhydrated Fiber (currentUser only).
    const img = btn.querySelector("img");
    img.setAttribute("src", "");
    btn.__reactFiber$mock = { return: { memoizedProps: { currentUser: { id: "1", handle: "alice" } } } };
    btn.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    const peek = document.getElementById("xm-acct-peek");
    const peekOpen = !!peek?.hasAttribute("data-xm-peek-open");
    const peekImgs = [...(peek?.querySelectorAll(".xm-acct-peek-item img") || [])].map((i) => ({
      src: i.getAttribute("src"),
      ready: i.complete && i.naturalWidth > 0,
    }));
    const peekInitials = peek?.querySelectorAll(".xm-acct-initial").length || 0;
    btn.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 }));
    const wheel = document.getElementById("xm-acct-wheel");
    const beads = [...(wheel?.querySelectorAll(".xm-acct-bead") || [])].map((b) => {
      const bi = b.querySelector("img");
      return {
        handle: b.dataset.xmAcctHandle,
        hasInitial: !!b.querySelector(".xm-acct-initial"),
        src: bi?.getAttribute("src") || "",
        ready: Boolean(bi && bi.complete && bi.naturalWidth > 0),
      };
    });
    const stored = JSON.parse(localStorage.getItem("xm-acct-roster") || "[]");
    return {
      emptyAttrResolvedHref: img.src,
      peekOpen,
      peekImgs,
      peekInitials,
      wheelHandle: wheel?.dataset.xmAcctHandle,
      beads,
      stored,
    };
  });
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.getElementById("xm-acct-wheel"));
  const valid3 = coldRecovery.beads.slice(0, 3);
  const badEntries = coldRecovery.stored.filter((e) => e.handle === "badurl" || e.handle === "badtok");
  check("cold reload recovers roster avatars from decoded warmAvatars without empty src overwrite and strips unsafe URLs/fields",
    coldRecovery.emptyAttrResolvedHref.endsWith("/home") &&
    coldRecovery.peekOpen && coldRecovery.peekImgs.length === 2 && coldRecovery.peekInitials === 0 &&
    coldRecovery.peekImgs.every((i) => i.src.includes("/mock-photo.svg?") && i.ready) &&
    coldRecovery.wheelHandle === "bob" && coldRecovery.beads.length === 5 &&
    coldRecovery.beads[0].src.includes("/mock-photo.svg?alice") &&
    valid3.every((b) => !b.hasInitial && b.src.includes("/mock-photo.svg?") && b.ready) &&
    coldRecovery.stored.length === 5 &&
    coldRecovery.stored.every((e) => Object.keys(e).sort().join(",") === "avatar,handle,id,name") &&
    coldRecovery.stored[0].name === "Alice One" &&
    !coldRecovery.stored[2].avatar.includes("#") &&
    badEntries.every((e) => e.avatar === ""),
    { coldRecovery });

  // Ordinary user profile popovers and portaled tweet menus must never pollute xm-acct-roster or get misclicked during a switch.
  const noPopoverPollute = await p.evaluate(() => {
    window.__wrongMenuClicks = 0;
    window.__switchedTo = null;
    const btn = document.querySelector("#account-switcher");
    btn.removeAttribute("aria-expanded");
    btn.onclick = () => {
      btn.setAttribute("aria-expanded", "true");
      const menu = document.createElement("div");
      menu.id = "mock-real-switcher";
      menu.setAttribute("role", "menu");
      const row = document.createElement("button");
      row.type = "button";
      row.setAttribute("role", "menuitem");
      row.innerHTML = '<div class="x-avatar"><img src="/mock-photo.svg?bob"></div><span>Bob Two</span>@bob';
      row.onclick = () => {
        window.__switchedTo = "bob";
        menu.remove();
        btn.setAttribute("aria-expanded", "false");
      };
      const logout = document.createElement("a");
      logout.href = "/logout";
      logout.textContent = "Log out @alice";
      menu.append(row, logout);
      document.body.append(menu);
    };
    localStorage.setItem("xm-acct-roster", JSON.stringify([
      { id: "1", handle: "alice", name: "Alice One", avatar: "/mock-photo.svg?alice" },
      { id: "2", handle: "bob", name: "Bob Two", avatar: "/mock-photo.svg?bob" },
    ]));
    const pop = document.createElement("div");
    pop.id = "mock-user-popover";
    pop.setAttribute("data-slot", "xds-popover-content");
    pop.innerHTML = '<a href="/stranger_pop"><div class="x-avatar"><img src="/mock-photo.svg?stranger"></div><span>Stranger Pop</span><span>@stranger_pop</span></a>' +
      '<button type="button"><div class="x-avatar"><img src="/mock-photo.svg?stranger"></div><span>@stranger_pop</span></button>';
    const caretMenu = document.createElement("div");
    caretMenu.id = "mock-tweet-menu";
    caretMenu.setAttribute("role", "menu");
    const wrongBtn = document.createElement("button");
    wrongBtn.type = "button";
    wrongBtn.setAttribute("role", "menuitem");
    wrongBtn.innerHTML = '<div class="x-avatar"><img src="/mock-photo.svg?bob"></div><span>Mute @bob</span>';
    wrongBtn.onclick = () => { window.__wrongMenuClicks++; };
    const strangerBtn = document.createElement("button");
    strangerBtn.type = "button";
    strangerBtn.setAttribute("role", "menuitem");
    strangerBtn.innerHTML = '<div class="x-avatar"><img src="/mock-photo.svg?stranger2"></div><span>Mute @stranger_menu</span>';
    caretMenu.append(wrongBtn, strangerBtn);
    document.body.append(pop, caretMenu);
    return true;
  });
  await frames(p, 3);
  const afterPop = await p.evaluate(() => {
    const btn = document.querySelector("#account-switcher");
    btn.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 }));
    const handles = [...document.querySelectorAll("#xm-acct-wheel .xm-acct-bead")].map((b) => b.dataset.xmAcctHandle);
    const stored = JSON.parse(localStorage.getItem("xm-acct-roster") || "[]").map((e) => e.handle);
    return { handles, stored };
  });
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => window.__switchedTo === "bob" && !document.getElementById("xm-acct-wheel") &&
    !document.documentElement.hasAttribute("data-xm-switching"), null, { timeout: 2000 });
  const switchPastTweetMenu = await p.evaluate(() => {
    document.getElementById("mock-user-popover")?.remove();
    document.getElementById("mock-tweet-menu")?.remove();
    document.getElementById("mock-real-switcher")?.remove();
    return { wrongClicks: window.__wrongMenuClicks, switched: window.__switchedTo };
  });
  check("ordinary user popovers and portaled tweet menus neither pollute xm-acct-roster nor intercept turntable switch",
    noPopoverPollute && afterPop.handles.join(",") === "alice,bob" && afterPop.stored.join(",") === "alice,bob" &&
    switchPastTweetMenu.wrongClicks === 0 && switchPastTweetMenu.switched === "bob",
    { afterPop, switchPastTweetMenu });
}

// ---- Fade-in Copy Clean URL button beside every tweet's top-right menu -------------
{
  const cardCopy = await p.evaluate(() => {
    window.__copiedTexts = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (t) => { window.__copiedTexts.push(t); } },
    });
    const quoteCard = [...document.querySelectorAll('[data-xm-placed] article')].find((a) =>
      a.querySelector('[data-slot="embedded-tweet-frame"]'));
    const userLink = quoteCard.querySelector("a.user");
    userLink.setAttribute("href", "/clean_author");
    const tsLink = quoteCard.querySelector('a[href*="/status/"]');
    tsLink.setAttribute("href", "/i/web/status/424242?s=20&t=track&R5=abc");
    const btn = quoteCard.querySelector(".xm-copy-url");
    const caret = btn?.nextElementSibling;
    const restOpacity = btn ? getComputedStyle(btn).opacity : null;
    const r = quoteCard.getBoundingClientRect();
    return {
      found: !!btn,
      leftOfCaret: caret?.getAttribute("aria-haspopup") === "menu",
      zeroText: btn?.textContent === "",
      label: btn?.getAttribute("aria-label"),
      restOpacity,
      cardId: quoteCard.closest("[role=article]").dataset.href,
      x: Math.round(r.left + 20),
      y: Math.round(r.top + 20),
    };
  });
  // Hover card -> fades in; click .xm-copy-url -> copies clean URL without opening #xm-post.
  const quoteArt = p.locator('[data-xm-placed] article:has([data-slot="embedded-tweet-frame"])').first();
  await quoteArt.scrollIntoViewIfNeeded();
  await quoteArt.hover();
  await p.waitForFunction(() => {
    const b = document.querySelector('[data-xm-placed] article:has([data-slot="embedded-tweet-frame"]) .xm-copy-url');
    return b && parseFloat(getComputedStyle(b).opacity) >= 0.7;
  });
  const hoverOpacity = await quoteArt.locator(".xm-copy-url").evaluate((b) => parseFloat(getComputedStyle(b).opacity));
  await quoteArt.locator(".xm-copy-url").click();
  await p.waitForFunction(() => {
    const b = document.querySelector(".xm-copy-url[data-xm-copied]");
    return b && getComputedStyle(b).opacity === "1";
  });
  const afterCopy = await p.evaluate(() => {
    const b = document.querySelector(".xm-copy-url[data-xm-copied]");
    return {
      copied: window.__copiedTexts.slice(),
      postOpen: document.documentElement.hasAttribute("data-xm-post-open"),
      opacity: b ? getComputedStyle(b).opacity : null,
      checkShown: b ? getComputedStyle(b.querySelector(".xm-copy-ico-ok")).display : null,
    };
  });
  await p.waitForFunction(() => !document.querySelector(".xm-copy-url[data-xm-copied]"), null, { timeout: 2600 });
  // Also verify /photo/1 suffix and tracking query stripping on a normal card.
  const suffixCopied = await p.evaluate(async () => {
    const art = [...document.querySelectorAll("[data-xm-placed] article")].find((a) => !a.querySelector('[data-slot="embedded-tweet-frame"]'));
    art.querySelector('a[href*="/status/"]').setAttribute("href", "/alice/status/98765/photo/1?s=46&t=xyz&R5=1");
    art.querySelector(".xm-copy-url").click();
    await window.__until(() => window.__copiedTexts.length >= 2);
    return window.__copiedTexts.at(-1);
  });
  check("masonry card Copy Clean URL sits left of caret with zero text, fades in on hover, strips tracking/media tails, resolves /i/web/status, excludes Quote Tweets, and toggles checkmark without opening post window",
    cardCopy.found && cardCopy.leftOfCaret && cardCopy.zeroText && cardCopy.label === "复制链接" &&
    cardCopy.restOpacity === "0" && hoverOpacity > 0.6 &&
    afterCopy.copied[0] === "https://x.com/clean_author/status/424242" && !afterCopy.postOpen &&
    afterCopy.opacity === "1" && afterCopy.checkShown === "block" &&
    suffixCopied === "https://x.com/alice/status/98765",
    { cardCopy, hoverOpacity, afterCopy, suffixCopied });

  // Verify #xm-post focal post & replies and #xm-panel tweets also have .xm-copy-url without navigating/opening.
  await p.evaluate(() => {
    const a = document.querySelector('[data-xm-placed] article a[role="link"]');
    a.setAttribute("href", "/x/status/5004");
    a.querySelector("time").click();
  });
  await p.waitForFunction(() => document.documentElement.matches("[data-xm-post-open]:not([data-xm-post-loading])"));
  const postFrame = p.frames().find((f) => f.name() === "xm-post");
  await postFrame.waitForFunction(() => document.querySelector("[data-xm-focal] .xm-copy-url") &&
    document.querySelector('li[data-index]:not([data-xm-focal]):not([data-xm-chain]) .xm-copy-url'));
  const frameCopy = await postFrame.evaluate(async () => {
    const copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });
    const focalBtn = document.querySelector("[data-xm-focal] .xm-copy-url");
    focalBtn.click();
    await window.__until(() => copied.length === 1 && focalBtn.hasAttribute("data-xm-copied"));
    const replyBtn = document.querySelector('li[data-index]:not([data-xm-focal]):not([data-xm-chain]) .xm-copy-url');
    replyBtn.click();
    await window.__until(() => copied.length === 2 && replyBtn.hasAttribute("data-xm-copied"));
    return { copied, path: location.pathname, leftOfCaret: focalBtn.nextElementSibling?.getAttribute("aria-haspopup") === "menu" };
  });
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-open"));
  await railLink("Profile").click();
  await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector(".xm-copy-url"));
  const panelFrame = p.frames().find((f) => new URL(f.url()).pathname === "/inkks");
  const panelCopy = await panelFrame.evaluate(async () => {
    const copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });
    const btn = document.querySelector(".xm-copy-url");
    btn.click();
    await window.__until(() => copied.length === 1 && btn.hasAttribute("data-xm-copied"));
    return { copied, openPost: window.top.document.documentElement.hasAttribute("data-xm-post-open") };
  });
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open"));
  check("post window focal/replies and side panel tweets expose .xm-copy-url and copy cleanly without navigating or opening overlays",
    frameCopy.leftOfCaret && frameCopy.copied[0] === "https://x.com/x/status/5004" &&
    /^https:\/\/x\.com\/x\/status\/59\d+$/.test(frameCopy.copied[1]) && frameCopy.path === "/x/status/5004" &&
    panelCopy.copied[0] === "https://x.com/x/status/5003" && !panelCopy.openPost,
    { frameCopy, panelCopy });
}

// a card's other links still navigate normally
await p.locator('[data-xm-placed][data-index="0"] a.user').first().click();
await frames(p, 4);
const off = await p.evaluate(() => ({ path: location.pathname, on: document.documentElement.hasAttribute("data-xm-on"), ready: document.documentElement.hasAttribute("data-xm-ready"), panel: document.documentElement.hasAttribute("data-xm-panel-open"), copyBtns: document.querySelectorAll(".xm-copy-url").length }));
check("other pages turn everything off", off.path === "/someone" && !off.on && !off.ready && !off.panel && off.copyBtns === 0, off);


finish();
} finally {
  await close();
}
