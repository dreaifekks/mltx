// End-to-end check of the extension against a fake x.com, with a real pointer.
// A throwaway Chromium loads the unpacked extension; a local HTTPS server answers as
// x.com (and as a third party) with route-specific HTML and framing headers.
//   npm test                 tests this directory as it is
//   EXT_DIR=dist/chrome npm test   tests a build
import { expandedHome, loadingHome, checkReadySurface, launch, getTlsCert, frames, beforeAttachTimeout, popupReady, setMute, expireAnchor, nextGesture, wheelStep } from "./helpers.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { NAV, page } from "./x-web.mjs";
import { windowList } from "./window-list.mjs";
import { checkWindowList } from "./window-e2e.mjs";
import { checkHelp } from "./help.mjs";
import { SAFARI, testExtension } from "./extension.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xm-e2e-"));
const ext = testExtension(dir);

// x-web's worker claims clients but does not intercept navigations.
const SW = `self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(clients.claim()));`;
const third = `<!doctype html><title>third</title><iframe src="https://x.com/notifications"></iframe>`;

const hits = [];
let inHouse = false;
const server = https.createServer(getTlsCert(dir), (req, res) => {
  const host = (req.headers.host || "").split(":")[0];
  const url = req.url.split("?")[0];
  if (host !== "x.com") return res.writeHead(200, { "content-type": "text/html" }).end(third);
  hits.push(url);
  if (url === "/i/bookmarks") return res.writeHead(302, { location: "/i/history" }).end();
  if (url === "/favicon.ico") return res.writeHead(204).end();
  if (url === "/mock-photo.svg") return res.writeHead(200, { "content-type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#222"/></svg>');
  if (url === "/sw.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(SW);
  res.writeHead(200, {
    "content-type": "text/html",
    "x-frame-options": "SAMEORIGIN",
    "content-security-policy": "frame-ancestors 'self'; object-src 'none'; script-src-attr 'none'",
  });
  res.end(page(url, inHouse ? windowList : null));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : "  " + JSON.stringify(detail)}`);
};

// Chromium opens a link in a new tab with Cmd on macOS and Ctrl elsewhere.
const NEW_TAB_KEY = process.platform === "darwin" ? "Meta" : "Control";
const ctx = await launch(dir, ext, port, true);
const p = ctx.pages()[0] || await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.stack || String(e)));

const PART = process.env.XM_PART || "";
const panelState = () => p.evaluate(() => { const pe = document.querySelector("#xm-panel"); const r = pe && pe.getBoundingClientRect(); const shown = document.querySelector("#xm-panel iframe[data-xm-shown]"); return { open: document.documentElement.hasAttribute("data-xm-panel-open"), rect: r && [r.left, r.width], frames: pe ? pe.querySelectorAll("iframe").length : 0, src: shown && shown.dataset.xmHref, path: location.pathname, active: !!document.querySelector("nav a[data-xm-active]") }; });
const frameOf = (href) => p.frames().find((f) => new URL(f.url()).pathname === href);
const railLink = (name) => p.locator(`nav a[href="${NAV[name]}"]`);
const postState = () => p.evaluate(() => { const e = document.documentElement; const pe = document.querySelector("#xm-post"); const r = pe && pe.getBoundingClientRect(); const sc = document.querySelector("#xm-post-scrim"); const f = pe && pe.querySelector("iframe"); return { open: e.hasAttribute("data-xm-post-open"), visible: !!pe && getComputedStyle(pe).visibility === "visible", rect: r && [r.left, r.top, r.width, r.height].map(Math.round), blur: sc ? getComputedStyle(sc).backdropFilter : null, path: location.pathname, y: window.scrollY, frameName: f && f.name, frameHref: f && f.dataset.xmHref }; });
const postFrameOf = () => p.frames().find((x) => x.name() === "xm-post");

if (!PART || PART === "1") {
// ---- the first post, before, during and after the idle load -------------------------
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
  for (let i = 0; i < 60 && !f.at("tweet-7023"); i++) { scrollTo(0, document.documentElement.scrollHeight); await sleep(); }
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
const card = p.locator('[data-xm-placed] [dir=auto][lang]').first();
await card.scrollIntoViewIfNeeded();
await frames(p, 3);
const cardY = await p.evaluate(() => window.scrollY);
await card.click();
await p.waitForFunction(() => document.documentElement.matches("[data-xm-post-open]:not([data-xm-post-loading])"));
let ps = await postState();
const statusHref = ps.frameHref;
check("clicking a card opens the post window over a blurred feed, feed stays", ps.open && ps.visible && ps.path === "/home" && ps.y === cardY && ps.blur.includes("blur") && /^\/x\/status\/\d+$/.test(ps.frameHref) && ps.frameName === "xm-post", ps);
await p.mouse.click(20, 860);
await frames(p);
ps = await postState();
check("clicking outside closes it, the feed where it was", !ps.open && !ps.visible && ps.y === cardY && ps.path === "/home", ps);
const entryBefore = hits.filter((u) => u.includes("/status/")).length;
await p.locator('[data-xm-placed] [dir=auto][lang]').nth(2).click();
await p.waitForFunction(() => {
  const f = document.querySelector("#xm-post iframe");
  return f.contentWindow.location.pathname === f.dataset.xmHref && !document.documentElement.hasAttribute("data-xm-post-loading");
});
ps = await postState();
const framePath = await p.frames().find((x) => x.name() === "xm-post").evaluate(() => location.pathname);
check("the next post reuses the window, without loading a page", ps.open && ps.frameHref !== statusHref && framePath === ps.frameHref && hits.filter((u) => u.includes("/status/")).length === entryBefore, { ps, framePath, entryBefore });

// ---- two panes, ready signal, and leaving the post inside the window ------------------
const loadingCleared = async () => {
  const start = Date.now();
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-loading"), null, { timeout: 6000 });
  return Date.now() - start;
};
const panes = () => postFrameOf().evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width)]; }; return { on: document.documentElement.hasAttribute("data-xm-post"), w: innerWidth, focal: r("[data-xm-focal]"), actions: r("[data-xm-actions]"), composer: r("[data-xm-composer]"), pc: r('main'), sort: r("[data-xm-sort]"), sortHasButton: !!document.querySelector("[data-xm-sort] #sort"), bottoms: ["[data-xm-focal]", "[data-xm-actions]", "[data-xm-composer]"].map((s) => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().bottom) : null; }), h: innerHeight, path: location.pathname }; });
await frames(p, 3);
let pn = await panes();
const split = Math.round(pn.w * 0.666);
check("the post is on the left with actions and reply box pinned below, replies on the right", pn.on && pn.focal[0] === 0 && pn.focal[1] === 0 && pn.focal[2] === split && pn.actions[0] === 0 && pn.composer[0] === 0 && pn.bottoms[0] === pn.actions[1] && pn.bottoms[1] === pn.composer[1] && pn.bottoms[2] === pn.h && pn.pc[0] === split, pn);
const controls = await postFrameOf().evaluate(() => {
  const video = document.querySelector("[data-xm-focal] video");
  const composer = document.querySelector("[data-xm-composer]");
  return {
    player: video.offsetWidth > 0 && video.closest('[role="group"]').querySelector("button").offsetWidth > 0,
    quote: document.querySelector("#quoted-bar").offsetWidth > 0,
    pinned: document.querySelector("[data-xm-actions]").id,
    collapsed: !!composer.querySelector(".cursor-text") && !composer.querySelector("form"),
    divider: getComputedStyle(composer).borderTopWidth === "0px" && getComputedStyle(composer.querySelector(".border-t")).borderTopWidth === "1px",
  };
});
check("the video player and quoted controls stay visible beside the post's own action bar", controls.player && controls.quote && controls.pinned === "postbar", controls);
check("the pinned reply prompt starts collapsed with a single divider", controls.collapsed && controls.divider, controls);
await postFrameOf().locator("[data-xm-composer] .cursor-text").click();
await postFrameOf().waitForSelector("[data-xm-composer] form textarea");
await postFrameOf().evaluate(() => new Promise((r) => requestAnimationFrame(r)));
const expanded = await panes();
check("expanding the reply box raises the pinned actions above it", expanded.composer[1] < pn.composer[1] && expanded.bottoms[0] === expanded.actions[1] && expanded.bottoms[1] === expanded.composer[1] && expanded.bottoms[2] === expanded.h, expanded);
check("the sort button heads the right pane", pn.sortHasButton && pn.sort && pn.sort[0] === split && pn.sort[1] === 0, pn.sort);
const sortFollows = await postFrameOf().evaluate(async () => { document.querySelector('main').style.minHeight = "3000px"; window.scrollTo(0, 200); await window.__frames(5); const top = Math.round(document.querySelector("[data-xm-sort]").getBoundingClientRect().top); window.scrollTo(0, 0); await window.__frames(); document.querySelector('main').style.minHeight = ""; return { top, back: Math.round(document.querySelector("[data-xm-sort]").getBoundingClientRect().top) }; });
check("the sort button scrolls away with the replies", sortFollows.top === -200 && sortFollows.back === 0, sortFollows);
const sortRelease = await postFrameOf().evaluate(async () => {
  const row = document.querySelector("[data-xm-sort]");
  row.style.translate = "0px -50px";
  const group = document.querySelector("[data-xm-actions]");
  const parent = group.parentElement;
  const next = group.nextSibling;
  group.remove(); // the post no longer looks as expected, so the layout stands down
  await window.__until(() => !document.documentElement.hasAttribute("data-xm-post"));
  const out = { on: document.documentElement.hasAttribute("data-xm-post"), marked: row.hasAttribute("data-xm-sort"), translate: row.style.translate };
  parent.insertBefore(group, next);
  await window.__until(() => document.documentElement.hasAttribute("data-xm-post"));
  return out;
});
check("standing down leaves the sort row as it was", !sortRelease.on && !sortRelease.marked && sortRelease.translate === "", sortRelease);
await p.keyboard.press("Escape");
await frames(p);
await p.locator('[data-xm-placed] [dir=auto][lang]').nth(3).click();
const readyMs = await loadingCleared();
check("the window is ready as soon as the post is, not on the timeout", readyMs < 1500, readyMs);
const hrefShown = (await postState()).frameHref;
await postFrameOf().evaluate(() => { history.replaceState(null, "", "/someone"); dispatchEvent(new PopStateEvent("popstate", { state: null })); });
await frames(p);
pn = await panes();
check("leaving the post inside the window goes back to X's plain page", !pn.on && pn.focal === null && pn.path === "/someone", pn);
await p.keyboard.press("Escape");
await frames(p);
await p.locator('[data-xm-placed] [dir=auto][lang]').nth(3).click();
const again = await loadingCleared();
pn = await panes();
check("reopening that post shows the post, not where the window had wandered", pn.on && pn.path === hrefShown && again < 1500, { pn, again });
{
  const left = () => postFrameOf().evaluate(() => {
    const q = (s) => document.querySelector(s);
    const f = q("[data-xm-focal]"), a = q("[data-xm-actions]"), c = q("[data-xm-composer]");
    return { focalTop: Math.round(f.getBoundingClientRect().top), focalBottom: Math.round(f.getBoundingClientRect().bottom), scrollTop: f.scrollTop, overflow: getComputedStyle(f).overflowY, articleOverflow: getComputedStyle(f.querySelector("article")).overflowY, actionsTop: Math.round(a.getBoundingClientRect().top), composerTop: Math.round(c.getBoundingClientRect().top), page: scrollY };
  });
  await postFrameOf().evaluate(() => { document.querySelector("[data-xm-focal] article").style.height = "2000px"; window.scrollTo(0, 0); });
  await frames(p);
  const atTop = await left();
  await p.mouse.move(400, 300);
  await p.mouse.wheel(0, 300);
  await frames(p, 3);
  const moved = await left();
  check("nothing around the bars clips, which Safari wouldn't draw", atTop.overflow === "visible" && atTop.articleOverflow === "visible", atTop);
  check("the wheel moves a long post under the bars, the replies stay", moved.focalTop === atTop.focalTop - 300 && moved.scrollTop === 0 && moved.actionsTop === atTop.actionsTop && moved.composerTop === atTop.composerTop && moved.page === 0, { atTop, moved });
  const slow = await postFrameOf().evaluate(() => {
    const article = document.querySelector("[data-xm-focal] article");
    const steps = [0.3, 0.3, 0.3, 0.3].map((deltaY) => !article.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true })));
    return { steps, offset: -document.querySelector("[data-xm-focal]").getBoundingClientRect().top };
  });
  check("slow trackpad fractions add up and stay with the post", slow.steps.every(Boolean) && Math.abs(slow.offset - 301.2) < 0.05, slow);
  const overSort = await postFrameOf().evaluate(() => {
    const before = document.querySelector("[data-xm-focal]").getBoundingClientRect().top;
    const taken = !document.querySelector("[data-xm-sort]").dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
    return { taken, same: before === document.querySelector("[data-xm-focal]").getBoundingClientRect().top };
  });
  check("the wheel over the sort row goes to the replies, not the post", !overSort.taken && overSort.same, overSort);
  await p.mouse.wheel(0, 99999);
  await frames(p, 3);
  const end = await left();
  check("it stops with the post's end above the bars", end.focalBottom === end.actionsTop && end.page === 0, end);
  await p.mouse.wheel(0, 300);
  await frames(p, 3);
  const beyond = await left();
  check("past the end the wheel goes to the replies", beyond.focalBottom === end.focalBottom && beyond.page > 0, beyond);

  await postFrameOf().evaluate(() => { document.querySelector("[data-xm-focal] article").style.height = "300px"; document.querySelector("[data-xm-focal]").scrollTop = 0; window.scrollTo(0, 0); });
  await frames(p);
  const short = await left();
  check("a post that got shorter comes back into its pane", short.focalTop === 0, short);
}

// ---- the conversation down to a reply, on the left ---------------------------------------
{
  const pane = () => postFrameOf().evaluate(() => {
    const cells = [...document.querySelectorAll("[data-xm-chain]")].map((c) => { const r = c.getBoundingClientRect(); return { text: c.querySelector("p").textContent.slice(0, 10), top: Math.round(r.top), bottom: Math.round(r.bottom), left: r.left, width: Math.round(r.width) }; });
    const f = document.querySelector("[data-xm-focal]");
    const r = f && f.getBoundingClientRect();
    const a = document.querySelector("[data-xm-actions]").getBoundingClientRect();
    const reply = [...document.querySelectorAll('li[data-index]')].find((c) => !c.hasAttribute("data-xm-chain") && !c.hasAttribute("data-xm-focal"));
    const rr = reply && reply.getBoundingClientRect();
    return { cells, focal: f && f.textContent.trim().slice(0, 9), focalTop: r && r.top, focalBottom: r && r.bottom, actionsTop: Math.round(a.top), split: Math.round(a.right), reply: rr && Math.round(rr.left), replyTop: rr && Math.round(rr.top), mid: document.documentElement.hasAttribute("data-xm-has-chain"), page: scrollY, path: location.pathname };
  });
  await p.keyboard.press("Escape");
  await frames(p);
  // a reply opens with what it answers above it, and stays in the middle as that arrives
  await p.evaluate(() => { const c = document.querySelector("[data-xm-placed] article"); const a = c.querySelector('a[role="link"]'); a.setAttribute("href", "/x/status/5004"); a.querySelector("time").click(); });
  await frames(p);
  await loadingCleared();
  await postFrameOf().waitForSelector("[data-xm-chain]");
  let c = await pane();
  check("a timestamp opens the post in the window, not on its own", (await postState()).open && (await p.evaluate(() => location.pathname)) === "/home", c.path);
  check("a reply shows everything above it down to itself, root first, on the left", c.mid && c.cells.map((x) => x.text).join() === "above 5001,above 5002,above 5003" && c.cells.every((x, i) => x.left === 0 && x.width === c.split && (!i || x.top === c.cells[i - 1].bottom)) && c.focal.startsWith("post 5004") && Math.abs(c.focalTop - c.cells[2].bottom) <= 1, c);
  check("the clicked post is in full view, once what it answers has arrived", Math.abs(c.focalBottom - c.actionsTop) <= 1, c);
  check("its replies are on the right, from the top", c.reply >= c.split && c.replyTop < 100, c);
  check("a long post above shows in full", c.cells[0].bottom - c.cells[0].top === 700, c.cells);

  // the wheel takes the pane up through the conversation
  await p.mouse.move(400, 300);
  await p.mouse.wheel(0, -120);
  await frames(p, 3);
  const up = await pane();
  check("the wheel moves the conversation and the post together, the replies stay", Math.abs(up.focalTop - c.focalTop - 120) < 1 && up.cells[0].top === c.cells[0].top + 120 && up.page === 0 && up.actionsTop === c.actionsTop, up);
  const stack = await postFrameOf().evaluate(() => { const a = document.querySelector("[data-xm-actions]").getBoundingClientRect(); const hit = document.elementFromPoint(100, a.top + 5); return { onBar: !!hit.closest("[data-xm-actions]") }; });
  check("what slides down stays under the bars", stack.onBar, stack);

  // Keep the prefix, but let X discard the replies between it and the visible range.
  const distant = await postFrameOf().evaluate(async () => {
    const { v } = window.__thread;
    const before = document.querySelector("[data-xm-focal]");
    scrollTo(0, 3200);
    for (let i = 0; i < 20 && v.getVirtualIndexes()[4] < 10; i++) await new Promise(requestAnimationFrame);
    const range = v.getVirtualIndexes();
    const pinned = before === document.querySelector("[data-xm-focal]") && before.isConnected;
    const prefix = v.measurementsCache.slice(0, 4).map((m) => m.size);
    scrollTo(0, 0);
    return { pinned, range, prefix };
  });
  check("scrolling deep into replies keeps only the conversation and the native reply range mounted", distant.pinned && distant.range.slice(0, 4).join() === "0,1,2,3" && distant.range[4] > 10 && distant.prefix.every((size) => size === 0), distant);
  await postFrameOf().waitForSelector('li[data-index="4"]');

  // clicking a reply in the window: the same layout, one further down
  await postFrameOf().evaluate(() => { window.__chainDelay = 0; });
  await postFrameOf().locator('li[data-index]:not([data-xm-chain]):not([data-xm-focal]) p').first().click();
  await frames(p);
  c = await pane();
  check("clicking a reply in the window shows it in full under the whole conversation", c.path === "/x/status/5900" && c.focal.startsWith("post 5900") && c.cells.length === 4 && Math.abs(c.focalBottom - c.actionsTop) <= 1, c);

  // the browser's buttons work on the window
  const tabState = () => p.evaluate(() => ({ path: location.pathname, pops: window.__xPops, post: document.documentElement.hasAttribute("data-xm-post-open"), panel: document.documentElement.hasAttribute("data-xm-panel-open"), frame: document.querySelector("#xm-post iframe").contentWindow.location.pathname, len: history.length }));
  const press = async (way) => { await (way < 0 ? p.goBack({ waitUntil: "commit" }) : p.goForward({ waitUntil: "commit" })); await frames(p, 3); };
  const popsBefore = (await tabState()).pops;
  await press(-1);
  let tab = await tabState();
  check("back goes to the previous post in the window, the feed doesn't notice", tab.post && tab.path === "/home" && tab.frame === "/x/status/5004" && tab.pops === popsBefore, tab);
  await press(1);
  tab = await tabState();
  check("forward comes back to the reply", tab.post && tab.path === "/home" && tab.frame === "/x/status/5900" && tab.pops === popsBefore, tab);
  await press(1);
  tab = await tabState();
  check("forward with nothing ahead does nothing", tab.post && tab.frame === "/x/status/5900" && tab.pops === popsBefore, tab);
  await press(-1);
  await press(-1);
  tab = await tabState();
  check("back past the first post closes the window", !tab.post && tab.path === "/home" && tab.pops === popsBefore, tab);
  await p.evaluate(() => { const a = document.querySelector('[data-xm-placed] article a[role="link"]'); a.setAttribute("href", "/x/status/5002"); a.querySelector("time").click(); });
  await frames(p, 3);
  tab = await tabState();
  check("opening another post starts a new past: no way back into the last one", tab.post && tab.frame === "/x/status/5002" && !(await postFrameOf().evaluate(() => window.__xmFrameHistory.canGo(-1))), tab);
  await p.keyboard.press("Escape");
  await frames(p);
  tab = await tabState();
  check("closing it takes the tab's history back to the feed's own entry", !tab.post && tab.pops === popsBefore && (await p.evaluate(() => !history.state || !history.state.xmGuard)), tab);
  await p.evaluate(() => { const a = document.querySelector('[data-xm-placed] article a[role="link"]'); a.setAttribute("href", "/x/status/5900"); a.querySelector("time").click(); });
  await postFrameOf().waitForSelector("[data-xm-chain]");
  await postFrameOf().evaluate(() => { window.__chainDelay = 0; });
  // clicking up the conversation
  await p.mouse.move(400, 300);
  await p.mouse.wheel(0, -700);
  await frames(p, 3);
  await postFrameOf().locator("[data-xm-chain] p").nth(1).click();
  await frames(p);
  c = await pane();
  check("clicking a post above moves up to it, and the old one's cell goes back to the list", c.path === "/x/status/5002" && c.focal.startsWith("post 5002") && c.cells.length === 1, c);
  const released = await postFrameOf().evaluate(() => [...document.querySelectorAll('li[data-index]')].filter((e) => e.style.getPropertyValue("--xm-top") && !e.hasAttribute("data-xm-chain") && !e.hasAttribute("data-xm-focal")).length);
  check("no cell keeps a position from the pane", released === 0, released);

  // with room for all of it, nothing moves up, and no space is left above it
  await postFrameOf().evaluate(() => { history.replaceState(null, "", "/x/status/5500"); dispatchEvent(new PopStateEvent("popstate", { state: null })); });
  await postFrameOf().waitForFunction(() => document.querySelector("main [data-xm-chain]") && !document.getAnimations().length);
  c = await pane();
  check("with room for it all, the conversation starts at the top of the pane", c.cells.length === 1 && c.cells[0].top === 12 && Math.abs(c.focalTop - c.cells[0].bottom) <= 1, c);

  // an article has a second bar under its title
  await postFrameOf().evaluate(() => { history.replaceState(null, "", "/x/status/5600"); dispatchEvent(new PopStateEvent("popstate", { state: null })); });
  await frames(p);
  const article = await postFrameOf().evaluate(() => {
    const bar = document.querySelector("[data-xm-actions]");
    const compact = document.getElementById("compact");
    const sort = document.querySelector("[data-xm-sort]");
    return { pinned: bar && bar.id, width: bar.offsetWidth, focalWidth: document.querySelector("[data-xm-focal]").offsetWidth, compact: getComputedStyle(compact).display, sort: !!sort && !!sort.querySelector("#sort"), sortLeft: sort && Math.round(sort.getBoundingClientRect().left) };
  });
  check("an article pins its own bar across the pane, hides the other, and its sort row heads the replies", article.pinned === "postbar" && article.width === article.focalWidth && article.compact === "none" && article.sort && article.sortLeft === c.split, article);
  const edge = await postFrameOf().evaluate(() => {
    const focal = document.querySelector("[data-xm-focal]");
    const before = focal.getBoundingClientRect().top;
    const x = focal.offsetWidth - 20;
    const taken = !document.querySelector("[data-xm-chain] article").dispatchEvent(new WheelEvent("wheel", { deltaY: -40, bubbles: true, cancelable: true, clientX: x, clientY: 100 }));
    return { taken, moved: focal.getBoundingClientRect().top - before };
  });
  check("the wheel works across the whole left pane, right up to its edge", edge.taken && Math.abs(edge.moved - 40) < 1, edge);
  const covered = await postFrameOf().evaluate(() => {
    const bar = document.querySelector("[data-xm-actions]").getBoundingClientRect();
    const head = document.getElementById("head");
    const delta = bar.top + 10 - head.getBoundingClientRect().top;
    document.querySelector("[data-xm-chain] article").dispatchEvent(new WheelEvent("wheel", { deltaY: -delta, bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    const r = head.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + 100, bar.top + 12);
    return { headTop: r.top, barTop: bar.top, onBar: !!hit.closest("[data-xm-actions]"), onHead: hit === head };
  });
  check("the post's header slides under the bar, not over it", covered.headTop < covered.barTop + 12 && covered.onBar && !covered.onHead, covered);

  // a post with nothing above stays at the top, as before
  await postFrameOf().evaluate(() => { history.replaceState(null, "", "/x/status/42"); dispatchEvent(new PopStateEvent("popstate", { state: null })); });
  await frames(p);
  c = await pane();
  check("a post with nothing above it starts at the top of the pane", c.cells.length === 0 && !c.mid && c.focalTop === 0, c);
  await postFrameOf().evaluate(() => { delete window.__chainDelay; });

  // a post in the side panel opens in the same window, over it
  await p.keyboard.press("Escape");
  await frames(p);
  await railLink("Profile").click();
  await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector("article")?.offsetWidth);
  await frameOf("/inkks").locator('article p[dir=auto][lang]').click();
  await p.waitForFunction(() => document.querySelector("#xm-post iframe").contentDocument?.querySelectorAll("[data-xm-chain]").length === 2);
  const over = await p.evaluate(() => ({ post: document.documentElement.hasAttribute("data-xm-post-open"), panel: document.documentElement.hasAttribute("data-xm-panel-open"), frame: document.querySelector("#xm-post iframe").contentWindow.location.pathname }));
  check("a post clicked in the side panel opens in the post window, with its conversation", over.post && over.panel && over.frame === "/x/status/5003" && await postFrameOf().locator("[data-xm-chain]").count() === 2, over);
  await p.keyboard.press("Escape");
  await frames(p);
  const underneath = await panelState();
  check("Esc goes back to the side panel, then to the feed", underneath.open && !(await postState()).open, underneath);
  await p.keyboard.press("Escape");
  await frames(p);
  check("and then the feed", !(await panelState()).open);

  // the browser's buttons work on the side panel too
  await railLink("Profile").click();
  await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentWindow.__loadId);
  const pops0 = await p.evaluate(() => window.__xPops);
  const framePage = () => frameOf("/inkks") || frameOf("/x/status/9");
  await framePage().evaluate(() => { history.pushState(null, "", "/x/status/9"); });
  await p.goBack({ waitUntil: "commit" });
  await frames(p);
  check("back goes through the side panel's own pages", !!frameOf("/inkks") && (await panelState()).open && (await p.evaluate(() => location.pathname)) === "/home", p.frames().map((x) => x.url()));
  await p.goForward({ waitUntil: "commit" });
  await frames(p);
  check("forward too", !!frameOf("/x/status/9") && (await panelState()).open, p.frames().map((x) => x.url()));
  await p.goBack({ waitUntil: "commit" });
  await frames(p);
  await p.goBack({ waitUntil: "commit" });
  await frames(p);
  const closedByBack = await panelState();
  check("back past its first page closes it, on the feed", !closedByBack.open && closedByBack.path === "/home" && (await p.evaluate(() => window.__xPops)) === pops0, closedByBack);
  await p.goForward({ waitUntil: "commit" }).catch(() => {});
  await frames(p);
  const forwardAfter = await panelState();
  check("forward afterwards stays on the feed", !forwardAfter.open && forwardAfter.path === "/home", forwardAfter);

  // a quoted post is the window's too
  const quote = p.locator('[data-xm-placed] [data-slot="embedded-tweet-frame"]').first();
  await quote.scrollIntoViewIfNeeded();
  await quote.locator("time").click();
  await frames(p, 4);
  const quoted = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), path: location.pathname, frame: document.querySelector("#xm-post iframe").dataset.xmHref, left: window.__quoteLeft || 0 }));
  check("clicking a quoted post opens it in the post window, and X doesn't go there", quoted.open && quoted.path === "/home" && /^\/quoted\/status\/7\d+$/.test(quoted.frame) && quoted.left === 0, quoted);
  await p.keyboard.press("Escape");
  await frames(p);
  await quote.locator('.photo').click();
  await frames(p);
  const photo = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), left: window.__quoteLeft || 0 }));
  check("a photo in a quoted post is still X's to open", !photo.open && photo.left === 1, photo);
  await p.locator('[data-xm-placed] [dir=auto][lang]').nth(3).click();
  await frames(p, 3);
}
await p.keyboard.press("Escape");
await frames(p);
check("Esc closes it", !(await postState()).open);
// a post window whose page never arrived loads again, even for the same post
await p.evaluate(() => document.querySelector("#xm-post iframe").contentDocument.documentElement.removeAttribute("data-xm-panel"));
const lostFrom = hits.length;
await p.locator('[data-xm-placed] [dir=auto][lang]').nth(3).click();
await p.waitForFunction(() => document.documentElement.matches("[data-xm-post-open]:not([data-xm-post-loading])"));
const lostBack = await p.evaluate(() => document.querySelector("#xm-post iframe").contentDocument.documentElement.hasAttribute("data-xm-panel"));
check("reopening the same post after its page was lost loads it again", lostBack && hits.slice(lostFrom).some((url) => url.includes("/status/")), { lostBack, hits: hits.slice(lostFrom) });
await p.keyboard.press("Escape");
await frames(p);
const newTabsBefore = ctx.pages().length;
await p.locator('[data-xm-placed] [dir=auto][lang]').first().click({ modifiers: [NEW_TAB_KEY] });
await frames(p);
check("Cmd-click doesn't open the window", !(await postState()).open);
for (const extra of ctx.pages().slice(newTabsBefore)) await extra.close();
await p.locator('[data-xm-placed] .like').first().click();
await frames(p);
check("buttons on a card don't open it", !(await postState()).open);

// ---- activity and navigation inside an already open post window -----------------------
{
  const open = async (id) => {
    const loading = await p.evaluate((id) => {
      const link = document.querySelector('[data-xm-placed] article a[role="link"]');
      link.href = "/x/status/" + id;
      link.querySelector("time").click();
      return document.documentElement.hasAttribute("data-xm-post-loading");
    }, id);
    await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-loading"));
    return loading;
  };
  await open(6100);
  const frame = postFrameOf();
  const live = (id) => frame.waitForFunction((id) =>
    location.pathname === "/x/status/" + id && window.__thread?.cell("tweet-" + id)?.matches("main [data-xm-focal]") &&
    !document.querySelector("[data-xm-snapshot]"), id, { timeout: 2500 });
  const delay = (ms = 180) => frame.evaluate((ms) => window.__postDelay = ms, ms);
  const activity = () => frame.locator("main .activity").click();
  const focalY = () => frame.locator("[data-xm-focal]").evaluate((el) => el.getBoundingClientRect().top);
  const quotesOnRight = async () => {
    const layout = await panes();
    return layout.sort?.[0] >= layout.pc[0] && layout.sort[1] === 0 && !layout.sortHasButton &&
      await frame.locator("[data-xm-sort] .activity").isVisible();
  };
  check("a post without replies puts View quotes alone at the top of the right pane", await quotesOnRight());
  await activity();
  check("View quotes opens activity on the right without copying the link into the left pane", await frame.evaluate(() => {
    const copy = document.querySelector("[data-xm-snapshot] [data-xm-focal]");
    return location.pathname === "/x/status/6100/quotes" && document.documentElement.hasAttribute("data-xm-activity") &&
      copy?.inert && !copy.querySelector("[data-xm-sort], .activity") &&
      document.querySelector("main #back").getBoundingClientRect().left >= copy.getBoundingClientRect().right;
  }));
  await frame.locator("#back").click();
  await live(6100);
  check("Back restores View quotes above the empty replies pane", await quotesOnRight());
  await p.keyboard.press("Escape");
  await p.locator("#xm-post-scrim").waitFor({ state: "hidden" });
  await open(6101);
  await live(6101);
  check("a post without replies or quotes leaves no space for a header", await frame.evaluate(() =>
    !document.querySelector("[data-xm-sort]") && document.documentElement.style.getPropertyValue("--xm-right-top") === "0px" &&
    !!document.querySelector("[data-xm-focal] time") && !!document.querySelector("[data-xm-focal] .views")));
  await p.keyboard.press("Escape");
  await p.locator("#xm-post-scrim").waitFor({ state: "hidden" });
  await open(5004);
  await frame.waitForSelector("main [data-xm-chain]");
  await frame.evaluate(() => window.__chainDelay = 0);
  await p.mouse.move(300, 300);
  await p.mouse.wheel(0, -70);
  await frames(p, 3);
  const oldTop = await focalY();
  await frame.locator("main .views").click();
  await frame.waitForSelector('[role="dialog"]');
  const views = await frame.evaluate(() => ({
    path: location.pathname,
    live: window.__thread.cell("tweet-5004").matches("main [data-xm-thread] [data-xm-focal]"),
    copies: document.querySelectorAll("[data-xm-snapshot]").length,
    controls: !!document.querySelector("main [data-xm-actions]") && !!document.querySelector("main [data-xm-sort]"),
    split: !document.documentElement.matches("[data-xm-activity], [data-xm-media]"),
  }));
  check("Views overlays the live split thread without copying it", views.path === "/x/status/5004/analytics" &&
    views.live && !views.copies && views.controls && views.split && await focalY() === oldTop, views);
  await p.keyboard.press("Escape");
  await live(5004);
  check("closing Views keeps the same scrolled conversation", await focalY() === oldTop && !await frame.locator('[role="dialog"]').count());
  await activity();
  const split = await frame.evaluate(() => {
    const copy = document.querySelector("[data-xm-snapshot]");
    const header = document.querySelector("main .x-page-header-surface");
    return {
      path: location.pathname, x: header.getBoundingClientRect().left, tabs: header.querySelectorAll("[role=tab]").length,
      back: !!header.querySelector("#back")?.offsetWidth, top: getComputedStyle(document.querySelector("main")).paddingTop,
      chain: copy?.querySelectorAll("[data-xm-chain]").length, width: copy?.offsetWidth, sort: !!document.querySelector("[data-xm-sort]"),
      clean: copy && !copy.querySelector("[id]") && [...copy.children].every((el) => el.inert),
      poster: !!copy?.querySelector("video[poster]")?.paused && !copy.querySelector("video[src], audio[src], source"),
      bars: !!copy?.querySelector("[data-xm-actions]") && !!copy.querySelector("[data-xm-composer]"),
    };
  });
  check("activity keeps the scrolled conversation and pinned bars in a clean copy", split.path === "/x/status/5004/quotes" && split.chain === 3 && split.clean && split.bars && await focalY() === oldTop, split);
  check("the held video keeps its poster without reloading media sources", split.poster);
  check("the activity header and tabs take the place of the sort row on the right", split.back && split.tabs === 2 && Math.abs(split.x - split.width) < 2 && !split.sort && split.top === "0px", split);
  await p.mouse.move(300, 300);
  await p.mouse.wheel(0, 60);
  await frames(p, 3);
  check("the held conversation still scrolls independently", await focalY() === oldTop - 60 && await frame.evaluate(() => scrollY === 0));
  await frame.locator('[role=tab][href$="/retweets"]').click();
  check("the native activity tabs keep the left pane", await frame.evaluate(() => location.pathname.endsWith("/retweets") && !!document.querySelector("[data-xm-snapshot]")));
  await delay();
  await frame.locator("#back").click();
  await frame.waitForSelector("html[data-xm-post-pending] [data-xm-snapshot] [data-xm-focal]");
  await live(5004);
  check("the header goes back to a live conversation at the same offset", await focalY() === oldTop - 60 && await frame.locator("main [data-xm-sort]").isVisible());
  await activity();
  await frame.locator("[data-xm-snapshot]").click({ position: { x: 100, y: 500 } });
  await live(5004);
  check("clicking the preserved post also returns to the live thread", await frame.locator("main [data-xm-actions]").isVisible());

  // Sample actual paints, including the gap after X discards the old list.
  await frame.evaluate(() => {
    window.__motionAudit = { blank: 0, held: 0, maxCopies: 0 };
    function sample() {
      const audit = window.__motionAudit;
      if (!audit) return;
      const copies = document.querySelectorAll("[data-xm-snapshot]").length;
      const f = document.querySelector("[data-xm-focal]");
      if (!f || !f.offsetHeight || getComputedStyle(f).visibility !== "visible") audit.blank++;
      if (copies) audit.held++;
      audit.maxCopies = Math.max(audit.maxCopies, copies);
      requestAnimationFrame(sample);
    }
    sample();
  });
  await activity();
  await delay();
  await frame.locator('main [data-href="/x/status/8800"] p').click();
  await live(8800);
  const unrelated = await frame.evaluate(() => document.querySelector(".focal-body").getAnimations()[0]?.effect.getKeyframes()[0]);
  check("an unrelated quote settles in from a slight offset", unrelated?.translate?.includes("12px") && Number(unrelated.opacity) < 1, unrelated);
  await p.goBack({ waitUntil: "commit" });
  await live(5004);
  check("browser Back from a quote returns to the live original, leaving home alone", await frame.locator("main [data-xm-chain]").count() === 3 && (await postState()).open);
  await frame.waitForFunction(() => !document.getAnimations().length);

  const reply = () => frame.locator('main [data-href="/x/status/5900"] p').first().click();
  const before = await focalY();
  await delay();
  await reply();
  const held = await frame.evaluate(() => ({
    visible: !!document.querySelector("[data-xm-snapshot] [data-xm-actions]")?.offsetWidth,
    live: !!document.querySelector("main [data-xm-focal]"), loading: !!document.querySelector("#timeline [role=status]"),
    pointer: getComputedStyle(document.querySelector("[data-xm-snapshot]")).pointerEvents,
  }));
  check("the outgoing pane covers the network wait without intercepting clicks", held.visible && !held.live && held.loading && held.pointer === "none", held);
  await live(5900);
  const fork = await frame.evaluate(() => {
    const row = window.__thread.cell("tweet-5004");
    const slide = row.getAnimations()[0];
    if (!slide) return {};
    // Check the rendered position. An !important rule can override the keyframes.
    slide.currentTime = 0;
    const from = row.getBoundingClientRect().top;
    slide.currentTime = 100;
    const bar = document.querySelector("[data-xm-actions]").getBoundingClientRect();
    return {
      from, halfway: row.getBoundingClientRect().top, final: parseFloat(row.style.getPropertyValue("--xm-top")),
      duration: slide.effect.getTiming().duration,
      replies: !!window.__thread.cell("conversationthread-5900").getAnimations().length,
      pinned: bar.bottom === document.querySelector("[data-xm-composer]").getBoundingClientRect().top,
    };
  });
  check("the old focal post slides from its last screen position into the chain", fork.duration === 200 && fork.from === before &&
    fork.from > fork.halfway && fork.halfway > fork.final && fork.replies && fork.pinned, { before, fork });
  const stopped = await frame.evaluate(() => {
    document.querySelector("[data-xm-focal]").dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -45 }));
    return !document.getAnimations().length && !document.querySelector("[data-xm-snapshot]");
  });
  check("wheel input stops the transition immediately", stopped);
  const parent = frame.locator('main [data-xm-chain] [data-href="/x/status/5004"] p');
  const offscreen = await frame.evaluate(() => window.__thread.cell("tweet-5002").getBoundingClientRect().toJSON());
  await delay();
  await parent.click();
  await live(5004);
  const entering = await frame.evaluate(() => {
    const row = window.__thread.cell("tweet-5002");
    const slide = row.getAnimations()[0];
    if (!slide) return {};
    slide.currentTime = 0;
    return { from: row.getBoundingClientRect().top, opacity: getComputedStyle(row).opacity,
      bottom: parseFloat(row.style.getPropertyValue("--xm-top")) + row.offsetHeight,
      hidden: window.__thread.cell("tweet-5001").getAnimations().length };
  });
  check("an ancestor entering from above slides from its old position while hidden rows stay still",
    offscreen.bottom <= 0 && entering.bottom > 0 && entering.from === offscreen.top && entering.opacity === "1" && !entering.hidden, { offscreen, entering });
  check("the shared ancestor moves into focus without moving its controls", await frame.evaluate(() =>
    !!document.querySelector(".focal-body").getAnimations().length && !document.querySelector("[data-xm-actions]").getAnimations().length));
  await frame.waitForFunction(() => !document.getAnimations().length);
  await p.emulateMedia({ reducedMotion: "reduce" });
  await delay();
  await reply();
  await frame.waitForSelector("[data-xm-snapshot] [data-xm-focal]");
  await live(5900);
  const audit = await frame.evaluate(() => {
    const result = { ...window.__motionAudit, animations: document.getAnimations().length };
    delete window.__motionAudit;
    return result;
  });
  check("activity, replies and ancestors never paint a blank pane, including reduced motion", audit.blank === 0 && audit.held > 5 && audit.maxCopies === 1 && !audit.animations, audit);
  await p.emulateMedia({ reducedMotion: "no-preference" });

  await delay(600);
  await parent.click();
  await frame.evaluate(() => history.back());
  await live(5900);
  await frame.locator("main .focal-photo").click();
  check("opening media after rapid navigation leaves no transition layer", await frame.evaluate(() =>
    document.documentElement.hasAttribute("data-xm-media") && !document.querySelector("[data-xm-snapshot]") && !document.querySelector("main").getAnimations({ subtree: true }).length));
  await p.keyboard.press("Escape");
  await live(5900);
  await delay(6000);
  // Hold just this navigation's three-second deadline until we have seen
  // the snapshot. Let the original timer callback release it.
  await frame.evaluate(() => {
    const schedule = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms !== 3000) return schedule(fn, ms, ...args);
      window.setTimeout = schedule;
      const timer = schedule(fn, ms, ...args);
      window.__expireSnapshot = () => {
        clearTimeout(timer);
        fn(...args);
      };
      return timer;
    };
  });
  await parent.click();
  await frame.waitForSelector("[data-xm-snapshot]");
  await frame.evaluate(() => window.__expireSnapshot());
  await frame.waitForSelector("[data-xm-snapshot]", { state: "detached", timeout: 4000 });
  check("a stalled navigation releases the snapshot and restores the native page", await frame.evaluate(() =>
    !document.documentElement.matches("[data-xm-post], [data-xm-post-pending]") && getComputedStyle(document.querySelector("main")).visibility === "visible"));
  await frame.evaluate(() => { history.replaceState(null, "", "/x/status/5004/quotes"); dispatchEvent(new PopStateEvent("popstate")); });
  check("a direct activity visit falls back to the full-width native page", await frame.evaluate(() =>
    document.querySelector("main").offsetWidth === innerWidth && !document.querySelector("[data-xm-snapshot]")));
  await frame.evaluate(() => history.back());
  await live(5900);
  await delay(900);
  await parent.click();
  await p.locator("#xm-post-scrim").click({ position: { x: 15, y: 15 } });
  check("closing during a fetch removes the snapshot and pending state synchronously", await frame.evaluate(() =>
    !document.querySelector("[data-xm-snapshot], [data-xm-post-pending]") && !document.getAnimations().length));
  await frames(p);
  const masked = await open(5004);
  await live(5004);
  check("reopening the unfinished destination keeps the loading mask until it is live", masked && await frame.evaluate(() =>
    !document.querySelector("[data-xm-snapshot]") && !document.getAnimations().length && !window.__xmFrameHistory.canGo(-1)));
  await reply();
  await live(5900);
  const cancelled = await p.evaluate(() => {
    const doc = document.querySelector("#xm-post iframe").contentDocument;
    const active = doc.getAnimations().length;
    document.querySelector("#xm-post-scrim").click();
    return active > 0 && !doc.getAnimations().length;
  });
  check("closing during the slide cancels it immediately", cancelled);
  await frames(p);
  const reused = !(await open(5900));
  check("opening the same live reply from home is immediate and starts a new history", reused && await frame.evaluate(() =>
    !window.__xmFrameHistory.canGo(-1) && !!document.querySelector("main [data-xm-focal]")));
  await frame.locator("main .focal-photo").click();
  await frame.waitForSelector('html[data-xm-media] [role="dialog"]');
  await p.evaluate(() => document.querySelector("#xm-post-scrim").click());
  const start = Date.now();
  await open(5900);
  const elapsed = Date.now() - start;
  await live(5900);
  check("reopening the same post from a media path clears loading before the fallback timeout", elapsed < 1500, elapsed);
  await frame.evaluate(() => { delete window.__chainDelay; });
  await p.keyboard.press("Escape");
  await frames(p);
}

// ---- feed scroll lock while an overlay is open ----------------------------------------
{
  await p.evaluate(() => window.scrollTo(0, 1200));
  await frames(p, 4);
  const yLocked = await p.evaluate(() => window.scrollY);
  // Text selection inside a card still prevents opening the post window.
  const sel = await p.evaluate(() => {
    const pEl = [...document.querySelectorAll('[data-xm-placed] [dir=auto][lang]')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 80; });
    const range = document.createRange();
    range.selectNodeContents(pEl);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(range);
    pEl.click();
    const open = document.documentElement.hasAttribute("data-xm-post-open");
    s.removeAllRanges();
    return { open, text: pEl.textContent };
  });
  check("selecting text in a card doesn't open the post window", !sel.open, sel);

  await p.evaluate(() => {
    const pEl = [...document.querySelectorAll('[data-xm-placed] [dir=auto][lang]')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 80; });
    pEl.click();
  });
  await frames(p, 4);
  const frameOverscroll = await postFrameOf().evaluate(() => getComputedStyle(document.documentElement).overscrollBehavior);
  check("framed pages contain overscroll so they don't chain to the feed", frameOverscroll === "contain", frameOverscroll);

  // WebKit lets scrollIntoView() inside a fixed iframe scroll window.top synchronously,
  // while HTMLElement.prototype.focus stays native so Chrome doesn't blame this script for
  // X's own focus-without-user-activation violations.
  const syncRestore = await postFrameOf().evaluate(() => {
    const startY = window.top.scrollY;
    const focusNative = /\[native code\]/.test(HTMLElement.prototype.focus.toString());
    const tall = document.createElement("div");
    tall.style.cssText = "position:absolute;top:1600px;height:40px;width:40px";
    document.body.append(tall);
    window.scrollTo(0, 0);
    tall.scrollIntoView({
      get block() {
        window.top.scrollTo(0, startY + 500);
        return "start";
      },
    });
    const afterIntoView = { topY: window.top.scrollY, frameY: window.scrollY };
    tall.remove();
    window.scrollTo(0, 0);
    return { startY, focusNative, afterIntoView };
  });
  check("scrollIntoView in a frame restores top scroll synchronously while focus stays native", syncRestore.focusNative && syncRestore.afterIntoView.topY === yLocked && syncRestore.afterIntoView.frameY > 0, syncRestore);

  // Forced top-window scroll and wheel over scrim do not move the feed while the post window is open.
  await p.evaluate((y) => window.scrollTo(0, y + 500), yLocked);
  await frames(p);
  const yAfterForce = await p.evaluate(() => window.scrollY);
  await p.mouse.move(20, 860);
  await p.mouse.wheel(0, 400);
  await frames(p, 3);
  const yAfterScrimWheel = await p.evaluate(() => window.scrollY);
  await p.keyboard.press("Escape");
  await frames(p);
  const yAfterClose = await p.evaluate(() => window.scrollY);
  check("opening, scrolling scrim, or forced scroll leaves the vertical feed locked through close", yLocked > 800 && yAfterForce === yLocked && yAfterScrimWheel === yLocked && yAfterClose === yLocked, { yLocked, yAfterForce, yAfterScrimWheel, yAfterClose });

  await railLink("Profile").click();
  await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentWindow.__loadId);
  const panelOverscroll = await frameOf("/inkks").evaluate(() => getComputedStyle(document.documentElement).overscrollBehavior);
  await p.mouse.move(1400, 400);
  await p.mouse.wheel(0, 400);
  await frames(p, 3);
  const yAfterPanelWheel = await p.evaluate(() => window.scrollY);
  await p.keyboard.press("Escape");
  await frames(p);
  check("the side panel also contains overscroll and locks feed wheel over its scrim", panelOverscroll === "contain" && yAfterPanelWheel === yLocked && (await p.evaluate(() => window.scrollY)) === yLocked, { panelOverscroll, yAfterPanelWheel, yLocked });

  // Changing column count while an overlay is open keeps the new anchored scroll position, even after anchor expiry and close.
  await p.evaluate(() => {
    const pEl = [...document.querySelectorAll('[data-xm-placed] [dir=auto][lang]')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 80; });
    pEl.click();
  });
  await frames(p, 4);
  await p.keyboard.press("Alt+Minus");
  await frames(p);
  await p.keyboard.press("Alt+Minus");
  await expireAnchor(p);
  const yAnchored = await p.evaluate(() => window.scrollY);
  await p.evaluate((y) => window.scrollTo(0, y), yLocked);
  await frames(p);
  const yAfterStaleForce = await p.evaluate(() => window.scrollY);
  await p.keyboard.press("Escape");
  await frames(p);
  const yAfterAnchoredClose = await p.evaluate(() => window.scrollY);
  check("changing columns while a post is open preserves the anchored scroll position after anchor expiry and close", yAnchored > yLocked + 300 && yAfterStaleForce === yAnchored && yAfterAnchoredClose === yAnchored, { yLocked, yAnchored, yAfterStaleForce, yAfterAnchoredClose });
  await p.keyboard.press("Alt+Digit0");
  await frames(p, 4);
  await p.evaluate(() => window.scrollTo(0, 1200));
  await frames(p, 3);
}

// ---- replies inside X's native photo viewer -------------------------------------------
{
  await p.evaluate(() => {
    let layers = document.getElementById("portal");
    if (!layers) {
      layers = document.createElement("div");
      layers.id = "portal";
      layers.style.cssText = "position:fixed;inset:0;z-index:50;pointer-events:none";
      document.body.append(layers);
    }
    window.__mediaNavLeft = 0;
    const closeViewer = () => {
      layers.innerHTML = "";
      layers.style.pointerEvents = "none";
      if (location.pathname !== "/home") history.back();
    };
    window.__mediaEsc = (e) => {
      if (e.key === "Escape" && layers.querySelector('[role="dialog"]')) closeViewer();
    };
    window.__mediaPop = () => {
      if (location.pathname === "/home") {
        layers.innerHTML = "";
        layers.style.pointerEvents = "none";
      }
    };
    addEventListener("keydown", window.__mediaEsc);
    addEventListener("popstate", window.__mediaPop);
    const card = [...document.querySelectorAll("[data-xm-placed] article")].find((a) => { const r = a.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 80; });
    const photo = document.createElement("a");
    photo.id = "native-card-photo";
    photo.href = "/x/status/42/photo/1";
    photo.style.cssText = "display:block;height:18px;background:#444;cursor:pointer";
    photo.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      history.pushState(null, "", "/x/status/42/photo/1");
      layers.style.pointerEvents = "auto";
      layers.innerHTML = '<div role="dialog" style="position:fixed;inset:0;background:rgba(0,0,0,.9);display:flex"><div id="native-photo" style="width:60%;height:100%">big photo</div><div style="width:40%;padding:20px"><article data-href="/replyuser/status/5002" id="native-reply"><a href="/replyuser/status/5002" role="link"><time>1h</time></a><p dir="auto" lang="en">reply inside media viewer</p><button id="native-like">like</button><div data-href="/replyuser/status/5002/photo/1" id="native-reply-photo" style="height:16px;background:#666"></div></article><a href="/i/status/5003" id="native-more">show more replies</a></div></div>';
      window.__mediaControlClicks = 0;
      for (const id of ["native-photo", "native-like", "native-reply-photo"]) {
        layers.querySelector("#" + id).addEventListener("click", (ev) => {
          ev.stopPropagation();
          window.__mediaControlClicks++;
        });
      }
      layers.querySelector("#native-reply").addEventListener("click", () => {
        window.__mediaNavLeft++;
        history.pushState(null, "", "/replyuser/status/5002");
      });
    });
    card.append(photo);
  });

  await p.locator("#native-card-photo").click();
  await frames(p);
  const viewerOpen = await p.evaluate(() => ({ path: location.pathname, on: document.documentElement.hasAttribute("data-xm-on"), post: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#portal [role="dialog"]') }));
  check("clicking a card photo opens X's native media viewer and keeps the board active", viewerOpen.path === "/x/status/42/photo/1" && viewerOpen.on && !viewerOpen.post && viewerOpen.dialog, viewerOpen);

  await p.locator("#native-photo").click();
  await p.locator("#native-like").click();
  await p.locator("#native-reply-photo").click();
  await frames(p);
  const nonPostClicks = await p.evaluate(() => ({ post: document.documentElement.hasAttribute("data-xm-post-open"), path: location.pathname, controls: window.__mediaControlClicks }));
  check("clicking photos or buttons inside the native media viewer isn't intercepted", !nonPostClicks.post && nonPostClicks.path === "/x/status/42/photo/1" && nonPostClicks.controls === 3, nonPostClicks);

  await p.locator('#native-reply [dir=auto][lang]').click();
  await frames(p, 4);
  const replyOpened = await p.evaluate(() => ({
    open: document.documentElement.hasAttribute("data-xm-post-open"),
    path: location.pathname,
    on: document.documentElement.hasAttribute("data-xm-on"),
    left: window.__mediaNavLeft,
    href: document.querySelector("#xm-post iframe")?.dataset.xmHref,
    dialog: !!document.querySelector('#portal [role="dialog"]'),
    above: Number(getComputedStyle(document.querySelector("#xm-post")).zIndex) > Number(getComputedStyle(document.querySelector("#portal")).zIndex),
  }));
  check("clicking a reply inside the native media viewer opens it in the post window above the viewer", replyOpened.open && replyOpened.path === "/x/status/42/photo/1" && replyOpened.on && replyOpened.left === 0 && replyOpened.href === "/replyuser/status/5002" && replyOpened.dialog && replyOpened.above, replyOpened);

  // Escape with focus on top window closes the post window first, leaving the native photo viewer open.
  await p.keyboard.press("Escape");
  await frames(p);
  const afterEsc1 = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#portal [role="dialog"]'), path: location.pathname }));
  check("Esc on top window closes the post window first and keeps the native photo viewer open", !afterEsc1.open && afterEsc1.dialog && afterEsc1.path === "/x/status/42/photo/1", afterEsc1);

  // Clicking "show more replies" inside the dialog opens it too, and Esc from inside the iframe closes only the post window.
  await p.locator("#native-more").click();
  await frames(p, 4);
  await postFrameOf().locator("[data-xm-focal]").click({ position: { x: 5, y: 5 } });
  await p.keyboard.press("Escape");
  await frames(p);
  const afterEscIframe = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#portal [role="dialog"]'), path: location.pathname }));
  check("Esc from inside the post iframe also leaves the native photo viewer intact", !afterEscIframe.open && afterEscIframe.dialog && afterEscIframe.path === "/x/status/42/photo/1", afterEscIframe);

  // Second Escape closes the native photo viewer back to /home.
  await p.keyboard.press("Escape");
  await frames(p);
  const afterEsc2 = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#portal [role="dialog"]'), path: location.pathname, on: document.documentElement.hasAttribute("data-xm-on") }));
  check("a second Esc closes the native photo viewer back to the feed", !afterEsc2.open && !afterEsc2.dialog && afterEsc2.path === "/home" && afterEsc2.on, afterEsc2);

  // Browser Back from a post opened over the native photo viewer unwinds cleanly back to a scrollable feed.
  await p.locator("#native-card-photo").click();
  await frames(p);
  await p.locator('#native-reply [dir=auto][lang]').click();
  await frames(p, 4);
  await p.goBack({ waitUntil: "commit" });
  await frames(p, 3);
  const afterBack1 = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#portal [role="dialog"]'), path: location.pathname }));
  check("first browser Back closes the post window while leaving the native photo viewer open", !afterBack1.open && afterBack1.dialog && afterBack1.path === "/x/status/42/photo/1", afterBack1);
  await p.goBack({ waitUntil: "commit" });
  await frames(p, 3);
  const afterBack2 = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#portal [role="dialog"]'), path: location.pathname, on: document.documentElement.hasAttribute("data-xm-on"), y: window.scrollY }));
  await p.mouse.move(800, 400);
  await p.mouse.wheel(0, 400);
  await frames(p, 3);
  const yAfterBackScroll = await p.evaluate(() => window.scrollY);
  check("second browser Back returns to /home and the feed scrolls normally afterwards", !afterBack2.open && !afterBack2.dialog && afterBack2.path === "/home" && afterBack2.on && yAfterBackScroll > afterBack2.y + 200, { afterBack2, yAfterBackScroll });

  await p.evaluate(() => {
    removeEventListener("keydown", window.__mediaEsc);
    removeEventListener("popstate", window.__mediaPop);
    document.getElementById("native-card-photo")?.remove();
    document.getElementById("portal")?.remove();
  });
}

// ---- fullscreen media inside the post window ------------------------------------------
{
  await p.evaluate(() => {
    const a = document.querySelector('[data-xm-placed] article a[role="link"]');
    a.setAttribute("href", "/x/status/5004");
    a.querySelector("time").click();
  });
  await frames(p);
  await loadingCleared();
  await postFrameOf().waitForSelector("[data-xm-chain]");

  const boxOf = () => p.evaluate(() => {
    const pe = document.querySelector("#xm-post");
    const r = pe.getBoundingClientRect();
    return {
      open: document.documentElement.hasAttribute("data-xm-post-open"),
      media: document.documentElement.hasAttribute("data-xm-post-media"),
      left: Math.round(r.left),
      top: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
      radius: getComputedStyle(pe).borderRadius,
      vw: document.documentElement.clientWidth,
      iw: innerWidth,
      ih: innerHeight,
    };
  });
  const floatBox = await boxOf();

  // Mark the focal cell and watch for any standDown or pending flash.
  await postFrameOf().evaluate(() => {
    const focal = document.querySelector("[data-xm-focal]");
    focal.__xmKeep = 1;
    window.__mediaAudit = { standDown: false, pending: false };
    window.__mediaObs = new MutationObserver(() => {
      if (!document.documentElement.hasAttribute("data-xm-post")) window.__mediaAudit.standDown = true;
      if (document.documentElement.hasAttribute("data-xm-post-pending")) window.__mediaAudit.pending = true;
    });
    window.__mediaObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-xm-post", "data-xm-post-pending"] });
  });

  // Clicking the focal post's photo expands the post window to full viewport.
  await postFrameOf().locator(".focal-photo").click();
  await frames(p);
  const fullFocal = await boxOf();
  const layerCheck = await postFrameOf().evaluate(() => {
    const layers = document.getElementById("portal");
    const actions = document.querySelector("[data-xm-actions]");
    const ar = actions.getBoundingClientRect();
    const hit = document.elementFromPoint(100, ar.top + 5);
    const focal = document.querySelector("[data-xm-focal]");
    const beforeTop = focal.getBoundingClientRect().top;
    focal.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    return {
      mediaAttr: document.documentElement.hasAttribute("data-xm-media"),
      pendingAttr: document.documentElement.hasAttribute("data-xm-media-pending"),
      focalVis: getComputedStyle(focal).visibility,
      layersZ: Number(getComputedStyle(layers).zIndex),
      actionsZ: Number(getComputedStyle(actions).zIndex),
      hitInLayers: !!(hit && hit.closest("#portal")),
      focalMoved: focal.getBoundingClientRect().top !== beforeTop,
    };
  });
  check("clicking a photo inside the post window expands it to full viewport", fullFocal.open && fullFocal.media && fullFocal.left === 0 && fullFocal.top === 0 && fullFocal.width === fullFocal.vw && fullFocal.height === fullFocal.ih && fullFocal.radius === "0px" && floatBox.width < fullFocal.vw, { floatBox, fullFocal });
  check("fullscreen media places #portal above the pinned action bar, hides underlying panes, and blocks background pane wheel", layerCheck.mediaAttr && !layerCheck.pendingAttr && layerCheck.focalVis === "hidden" && layerCheck.layersZ > layerCheck.actionsZ && layerCheck.hitInLayers && !layerCheck.focalMoved, layerCheck);

  // Escape inside the iframe shrinks back to floating post window with layout intact.
  await p.keyboard.press("Escape");
  await frames(p);
  const backFromFocal = await boxOf();
  const audit1 = await postFrameOf().evaluate(() => ({ keep: document.querySelector("[data-xm-focal]")?.__xmKeep === 1, path: location.pathname, ...window.__mediaAudit }));
  check("closing the photo shrinks back to the floating window without tearing down the post view", backFromFocal.open && !backFromFocal.media && backFromFocal.width === floatBox.width && backFromFocal.height === floatBox.height && audit1.keep && !audit1.standDown && !audit1.pending && audit1.path === "/x/status/5004", { backFromFocal, audit1 });

  // Flash-free reveal: synchronous top toggle, dark backdrop, 0x0 wrapper held at opacity 0 until sized, no re-pending on /photo/2, synchronous exit.
  const staged = await postFrameOf().evaluate(async () => {
    const root = document.documentElement;
    const topRoot = window.top.document.documentElement;
    const postEl = window.top.document.querySelector("#xm-post");
    const layers = document.getElementById("portal");
    const focal = document.querySelector("[data-xm-focal]");
    const main = document.querySelector("main");

    history.pushState(null, "", "/x/status/5004/photo/1");
    const syncEnter = {
      topMedia: topRoot.hasAttribute("data-xm-post-media"),
      frameMedia: root.hasAttribute("data-xm-media"),
      pending: root.hasAttribute("data-xm-media-pending"),
      postBg: getComputedStyle(postEl).backgroundColor,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      focalVis: getComputedStyle(focal).visibility,
      mainVis: getComputedStyle(main).visibility,
    };

    layers.style.pointerEvents = "auto";
    layers.innerHTML = '<div role="dialog" style="position:fixed;inset:0;background:rgba(0,0,0,.9)"><div role="listitem"></div><div class="x-avatar"><img src="/mock-photo.svg" style="width:40px;height:40px"></div><article><video style="width:120px;height:80px"></video></article></div>';
    const dialog = layers.querySelector('[role="dialog"]');
    await window.__frames();
    const whileEmptyStage = {
      pending: root.hasAttribute("data-xm-media-pending"),
      opacity: getComputedStyle(dialog).opacity,
    };

    dialog.querySelector('[role="listitem"]').innerHTML = '<div id="staged-box" style="width:0px;height:0px;overflow:hidden"><img id="staged-img" src="/mock-photo.svg" style="width:100%;height:100%"></div>';
    await document.getElementById("staged-img").decode();
    await window.__frames();
    const whileZero = {
      pending: root.hasAttribute("data-xm-media-pending"),
      opacity: getComputedStyle(dialog).opacity,
      complete: document.getElementById("staged-img").complete,
    };

    const box = document.getElementById("staged-box");
    box.style.width = "400px";
    box.style.height = "300px";
    // The reveal starts on a paint, and its CSS transition runs on the frame clock.
    for (const end = performance.now() + 1500; performance.now() < end && getComputedStyle(dialog).opacity !== "1";) await new Promise(requestAnimationFrame);
    const afterSized = {
      pending: root.hasAttribute("data-xm-media-pending"),
      opacity: getComputedStyle(dialog).opacity,
    };

    let reEnteredPending = false;
    const obs = new MutationObserver(() => {
      if (root.hasAttribute("data-xm-media-pending")) reEnteredPending = true;
    });
    obs.observe(root, { attributes: true, attributeFilter: ["data-xm-media-pending"] });
    history.replaceState(null, "", "/x/status/5004/photo/2");
    await window.__frames();
    obs.disconnect();
    const afterNextPhoto = {
      reEnteredPending,
      pending: root.hasAttribute("data-xm-media-pending"),
      frameMedia: root.hasAttribute("data-xm-media"),
    };

    layers.innerHTML = "";
    layers.style.pointerEvents = "none";
    history.replaceState(null, "", "/x/status/5004");
    const syncExit = {
      topMedia: topRoot.hasAttribute("data-xm-post-media"),
      frameMedia: root.hasAttribute("data-xm-media"),
      pending: root.hasAttribute("data-xm-media-pending"),
      focalVis: getComputedStyle(focal).visibility,
      mainVis: getComputedStyle(main).visibility,
    };
    window.__xmFrameHistory.forget();
    return { syncEnter, whileEmptyStage, whileZero, afterSized, afterNextPhoto, syncExit };
  });
  check("entering media toggles fullscreen synchronously with dark backdrop and hidden panes", staged.syncEnter.topMedia && staged.syncEnter.frameMedia && staged.syncEnter.pending && staged.syncEnter.postBg === "rgba(0, 0, 0, 0.9)" && staged.syncEnter.bodyBg === "rgba(0, 0, 0, 0)" && staged.syncEnter.focalVis === "hidden" && staged.syncEnter.mainVis === "hidden", staged.syncEnter);
  check("fullscreen dialog ignores reply video and avatar, stays hidden while empty or 0x0, and reveals once sized", staged.whileEmptyStage.pending && staged.whileEmptyStage.opacity === "0" && staged.whileZero.pending && staged.whileZero.opacity === "0" && !staged.afterSized.pending && staged.afterSized.opacity === "1", { whileEmptyStage: staged.whileEmptyStage, whileZero: staged.whileZero, afterSized: staged.afterSized });
  check("switching to another photo in media mode doesn't re-enter pending, and exit restores synchronously", !staged.afterNextPhoto.reEnteredPending && !staged.afterNextPhoto.pending && staged.afterNextPhoto.frameMedia && !staged.syncExit.topMedia && !staged.syncExit.frameMedia && !staged.syncExit.pending && staged.syncExit.focalVis === "visible" && staged.syncExit.mainVis === "visible", { afterNextPhoto: staged.afterNextPhoto, syncExit: staged.syncExit });

  // Clicking a quoted/reply photo (different status ID) also expands without standDown or pending flash.
  await postFrameOf().locator(".quoted-photo").click();
  await frames(p);
  const fullQuoted = await boxOf();
  const auditQuoted = await postFrameOf().evaluate(() => ({ keep: document.querySelector("[data-xm-focal]")?.__xmKeep === 1, path: location.pathname, ...window.__mediaAudit }));
  check("clicking a quoted/reply photo expands to full viewport without standing down the focal post", fullQuoted.open && fullQuoted.media && fullQuoted.left === 0 && fullQuoted.top === 0 && fullQuoted.width === fullQuoted.vw && fullQuoted.height === fullQuoted.ih && auditQuoted.keep && !auditQuoted.standDown && !auditQuoted.pending && auditQuoted.path === "/other/status/8888/photo/1", { fullQuoted, auditQuoted });

  // Escape with focus on the top window dismisses the media overlay instead of closing the whole post window.
  await postFrameOf().evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
  await p.evaluate(() => { window.focus(); document.body.tabIndex = -1; document.body.focus(); });
  await p.keyboard.press("Escape");
  await frames(p);
  const backFromTopEsc = await boxOf();
  const audit2 = await postFrameOf().evaluate(() => ({ keep: document.querySelector("[data-xm-focal]")?.__xmKeep === 1, path: location.pathname, ...window.__mediaAudit }));
  check("Esc on the top window dismisses fullscreen media and returns cleanly to the floating post window", backFromTopEsc.open && !backFromTopEsc.media && backFromTopEsc.width === floatBox.width && audit2.keep && !audit2.standDown && !audit2.pending && audit2.path === "/x/status/5004", { backFromTopEsc, audit2 });

  await postFrameOf().locator(".focal-video").click();
  await postFrameOf().waitForSelector('html[data-xm-media]:not([data-xm-media-pending]) [role="dialog"] video');
  const video = await boxOf();
  await p.keyboard.press("Escape");
  await postFrameOf().waitForSelector("html:not([data-xm-media]) [data-xm-focal]");
  const afterVideo = await boxOf();
  check("a video uses the full viewport and Escape restores the same post window", video.media && video.width === video.vw && video.height === video.ih && !afterVideo.media && afterVideo.open && afterVideo.width === floatBox.width, { video, afterVideo });

  // Reloading the post frame onto a normal post while in fullscreen media clears data-xm-post-media.
  await postFrameOf().evaluate(() => { window.__mediaObs.disconnect(); });
  await postFrameOf().locator(".focal-photo").click();
  await frames(p);
  await postFrameOf().evaluate(() => location.replace("/x/status/5004")).catch(() => {});
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-media") &&
    document.querySelector("#xm-post iframe").contentDocument?.querySelector("[data-xm-focal]"));
  const afterDirectReload = await boxOf();
  const pathAfterDirect = await postFrameOf().evaluate(() => location.pathname);
  check("reloading the post frame to a normal post clears fullscreen media mode", afterDirectReload.open && !afterDirectReload.media && afterDirectReload.width === floatBox.width && pathAfterDirect === "/x/status/5004", { afterDirectReload, pathAfterDirect });

  // Clicking a reply inside fullscreen media shrinks back and loads the reply as the new focal post.
  await postFrameOf().evaluate(() => { window.__chainDelay = 0; });
  await postFrameOf().locator(".quoted-photo").click();
  await frames(p);
  await postFrameOf().locator("#media-reply").click();
  await frames(p, 4);
  const afterMediaReply = await boxOf();
  const newFocal = await postFrameOf().evaluate(() => ({ on: document.documentElement.hasAttribute("data-xm-post"), media: document.documentElement.hasAttribute("data-xm-media"), path: location.pathname, text: document.querySelector("[data-xm-focal]")?.textContent.trim().slice(0, 9) }));
  check("clicking a reply inside fullscreen media shrinks back and shows the reply as the focal post", afterMediaReply.open && !afterMediaReply.media && afterMediaReply.width === floatBox.width && newFocal.on && !newFocal.media && newFocal.path === "/x/status/5900" && newFocal.text.startsWith("post 5900"), { afterMediaReply, newFocal });

  await postFrameOf().evaluate(() => { delete window.__chainDelay; });
  await p.keyboard.press("Escape");
  await frames(p);
  await p.evaluate(() => window.scrollTo(0, 0));
  await frames(p, 3);
}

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

// a card's other links still navigate normally
await p.locator('[data-xm-placed][data-index="0"] a.user').first().click();
await frames(p, 4);
const off = await p.evaluate(() => ({ path: location.pathname, on: document.documentElement.hasAttribute("data-xm-on"), ready: document.documentElement.hasAttribute("data-xm-ready"), panel: document.documentElement.hasAttribute("data-xm-panel-open") }));
check("other pages turn everything off", off.path === "/someone" && !off.on && !off.ready && !off.panel, off);
}

if (!PART || PART === "2") {
// ---- settings ----------------------------------------------------------------------------
{
  await p.goto("https://x.com/home");
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  await frames(p, 3);
  // An unpacked extension's id is made from its path.
  const realExt = fs.realpathSync(ext);
  const extId = createHash("sha256").update(realExt).digest("hex").slice(0, 32).replace(/./g, (h) => String.fromCharCode(97 + parseInt(h, 16)));
  // Chrome only promises the order inside one entry.
  const needs = { "__xmCommon": "common.js", "__xmI18n": "i18n.js" };
  const entries = JSON.parse(fs.readFileSync(path.join(ext, "manifest.json"), "utf8")).content_scripts;
  const unordered = entries.flatMap((e) =>
    e.js.flatMap((name, i) => Object.entries(needs).filter(([global, file]) => name !== file && fs.readFileSync(path.join(ext, name), "utf8").includes(`window.${global}`) && !e.js.slice(0, i).includes(file)).map(([, file]) => `${name} needs ${file}`)),
  );
  check("every script lists what it needs ahead of it in its own entry", unordered.length === 0, unordered);

  const scripts = [...new Set(entries.flatMap((e) => e.js))];
  const written = scripts.filter((name) => fs.readFileSync(path.join(ext, name), "utf8").includes("document.write"));
  check("only the Safari build includes the client-web page writer", SAFARI ? written.join() === "safari-entry.js" : written.length === 0, written);
  const popup = await ctx.newPage();
  popup.on("pageerror", (e) => errors.push("popup: " + e));
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popupReady(popup);
  const stored = () => popup.evaluate(async () => (await chrome.storage.local.get("settings")).settings);
  const on = (name, value) => popup.locator(`input[name="${name}"][value="${value}"]`).check({ force: true });
  const shown = await popup.evaluate(() => ({ flow: document.querySelector('input[name="flow"]:checked')?.value, theme: document.querySelector('input[name="theme"]:checked')?.value, panel: document.querySelector('input[name="panel"]:checked')?.value, w: document.body.offsetWidth }));
  check("the popup opens with the defaults", shown.flow === "v" && shown.theme === "auto" && shown.panel === "sheet" && shown.w === 320, shown);

  // language: follows the browser until one is chosen, and the page's hints go along at once
  const popupWords = () => popup.evaluate(() => ({ lang: document.documentElement.lang, box: document.querySelector("#lang").value, mute: document.querySelector('[data-i18n="mute"]').textContent, tip: document.querySelector("#mute").placeholder, option: document.querySelector('#cols option[value="0"]').textContent, blank: [...document.querySelectorAll("[data-i18n]")].filter((e) => !e.textContent).map((e) => e.dataset.i18n) }));
  const hints = () => p.evaluate(() => ({ nav: document.querySelector("#xm-nav-btn").dataset.tip, flow: document.querySelector("#xm-flow-btn").title, tabs: document.querySelector("#xm-tabs-btn").getAttribute("aria-label") }));
  const picked = await popup.evaluate(() => ({ zhTW: __xmI18n.resolve("auto", ["zh-TW"]), jaJP: __xmI18n.resolve("auto", ["ja-JP", "en"]), en: __xmI18n.resolve("auto", ["en-GB"]), second: __xmI18n.resolve("auto", ["de", "ja"]), none: __xmI18n.resolve("auto", ["de", "fr"]), chosen: __xmI18n.resolve("ja", ["zh-CN"]) }));
  check("auto takes the first browser language it has, else English, and a choice wins", picked.zhTW === "zh" && picked.jaJP === "ja" && picked.en === "en" && picked.second === "ja" && picked.none === "en" && picked.chosen === "ja", picked);
  const zhWords = await popupWords();
  check("on a Chinese browser the popup starts in Chinese, on the auto setting", zhWords.lang === "zh" && zhWords.box === "auto" && zhWords.mute === "屏蔽词" && zhWords.option === "自动" && zhWords.blank.length === 0, zhWords);
  await popup.locator("#lang").selectOption("en");
  await p.waitForFunction(() => document.querySelector("#xm-nav-btn").dataset.tip === "Expand sidebar" && document.querySelector("#xm-flow-btn").title === "Switch to sideways flow");
  const enWords = await popupWords();
  const enHints = await hints();
  check("choosing English changes the popup", enWords.lang === "en" && enWords.mute === "Muted words" && enWords.tip.startsWith("One per line") && enWords.option === "Auto" && (await stored()).lang === "en", enWords);
  check("and the page's hints, without a reload", enHints.nav === "Expand sidebar" && enHints.flow === "Switch to sideways flow" && enHints.tabs === "Timelines", enHints);
  await popup.locator("#lang").selectOption("ja");
  await p.waitForFunction(() => document.querySelector("#xm-nav-btn").dataset.tip === "サイドバーを開く" && document.querySelector("#xm-flow-btn").title === "横スクロールに切り替え");
  const jaWords = await popupWords();
  const jaHints = await hints();
  check("Japanese too", jaWords.lang === "ja" && jaWords.mute === "ミュートワード" && jaHints.nav === "サイドバーを開く" && jaHints.flow === "横スクロールに切り替え", { jaWords, jaHints });
  await popup.locator("#lang").selectOption("auto");
  await p.waitForFunction(() => document.querySelector("#xm-nav-btn").dataset.tip === "展开侧边栏" && document.querySelector("#xm-flow-btn").title === "切换到横向流");
  const backHints = await hints();
  check("back to auto follows the browser again", backHints.nav === "展开侧边栏" && (await popupWords()).mute === "屏蔽词" && (await stored()).lang === "auto", backHints);
  await p.bringToFront();

  // default flow: live, and what a reload goes back to
  await on("flow", "h");
  await frames(p, 3);
  check("choosing the sideways default changes an open feed", (await p.evaluate(() => document.documentElement.getAttribute("data-xm-flow"))) === "h");
  await p.reload();
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  await frames(p);
  check("and a new load starts that way", await p.evaluate(() => window.__onAtHead !== undefined && document.documentElement.getAttribute("data-xm-flow") === "h"));
  await p.locator("#xm-flow-btn").click();
  await frames(p, 3);
  check("the page's switch still flips it", (await p.evaluate(() => document.documentElement.getAttribute("data-xm-flow"))) === null);
  await p.reload();
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  check("but a reload goes back to the default", (await p.evaluate(() => document.documentElement.getAttribute("data-xm-flow"))) === "h");
  await on("flow", "v");
  await frames(p, 4);

  // switching flow via settings while an overlay is open keeps the background scroll lock intact until close
  {
    await p.bringToFront();
    await p.mouse.move(800, 400);
    await p.mouse.wheel(0, 1200);
    await frames(p, 4);
    await railLink("Notifications").click();
    await frames(p);
    await on("flow", "h");
    await expireAnchor(p);
    const hLocked = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-panel-open"), flow: document.documentElement.getAttribute("data-xm-flow"), sl: document.querySelector("[data-xm-board]").scrollLeft }));
    await p.evaluate(() => { document.querySelector("[data-xm-board]").scrollLeft = 0; });
    await frames(p);
    await p.mouse.move(1400, 400);
    await p.mouse.wheel(0, 400);
    await frames(p, 3);
    const slKept = await p.evaluate(() => document.querySelector("[data-xm-board]").scrollLeft);
    check("switching to sideways flow while the side panel is open keeps the board locked at the anchored column", hLocked.open && hLocked.flow === "h" && hLocked.sl > 200 && slKept === hLocked.sl, { hLocked, slKept });

    await on("flow", "v");
    await expireAnchor(p);
    const vLocked = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-panel-open"), flow: document.documentElement.getAttribute("data-xm-flow"), y: window.scrollY }));
    await p.evaluate(() => window.scrollTo(0, 0));
    await frames(p);
    await p.mouse.move(1400, 400);
    await p.mouse.wheel(0, 400);
    await frames(p, 3);
    const yKept = await p.evaluate(() => window.scrollY);
    await p.bringToFront();
    await p.keyboard.press("Escape");
    await frames(p);
    const afterPanelClose = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-panel-open"), y: window.scrollY }));
    await p.mouse.move(800, 400);
    await p.mouse.wheel(0, 400);
    await frames(p, 3);
    const yAfterUnlock = await p.evaluate(() => window.scrollY);
    check("switching back to vertical flow while open keeps vertical scroll locked until the panel closes", vLocked.open && vLocked.flow === null && vLocked.y > 200 && yKept === vLocked.y && !afterPanelClose.open && afterPanelClose.y === vLocked.y && yAfterUnlock > vLocked.y + 150, { vLocked, yKept, afterPanelClose, yAfterUnlock });
    await p.evaluate(() => window.scrollTo(0, 0));
    await frames(p, 3);
  }

  // muted words: in the feed, then out again
  const victim = await p.evaluate(() => { const c = [...document.querySelectorAll("[data-xm-placed]")].filter((e) => e.querySelector("article") && e.querySelectorAll('[role="article"]').length === 1)[2]; c.id = "victim"; return c.querySelector('[dir=auto][lang]').textContent; });
  const seenMuted = () => p.evaluate(() => { const c = document.getElementById("victim"); return c ? { hidden: c.hasAttribute("data-xm-muted"), display: getComputedStyle(c).display, h: c.offsetHeight } : null; });
  await setMute(popup, p, victim.toUpperCase() + "，unrelated\n ");
  await p.waitForFunction(() => document.querySelector("#victim")?.hasAttribute("data-xm-muted"));
  const muted = await seenMuted();
  check("a muted word hides the post whatever its case, and the column closes up", muted && muted.hidden && muted.display === "none" && muted.h === 0, muted);
  const sameSpot = await p.evaluate(() => { const cards = [...document.querySelectorAll("[data-xm-placed]")].filter((e) => e.offsetHeight > 0).map((e) => { const [x, y] = e.style.getPropertyValue("--xm-at").split(" ").map(parseFloat); return { x, y, h: e.offsetHeight }; }); const byX = {}; for (const c of cards) (byX[c.x] = byX[c.x] || []).push(c); return Object.values(byX).every((col) => col.sort((a, b) => a.y - b.y).every((c, i) => !i || c.y - (col[i - 1].y + col[i - 1].h) <= 12)); });
  check("no gap is left where it was", sameSpot);
  const words = (await stored()).mute;
  check("words can be split by newlines and commas", words.length === 2 && words[1] === "unrelated", words);
  await setMute(popup, p, "post tweet-1000,like");
  await p.waitForSelector('[role="article"][data-href="/x/status/1000"][data-xm-muted]', { state: "attached", timeout: 3000 });
  const partial = await p.evaluate(() => {
    const row = window.__feed.cell("home-conversation-1001");
    return [...row.querySelectorAll('[role="article"]')].map((e) => e.offsetHeight);
  });
  check("a mute skips just the matching post in a conversation and ignores the action button", partial.join() === "0,185", partial);
  await setMute(popup, p, "");
  await p.waitForFunction(() => document.querySelector("#victim")?.offsetHeight);
  const unmuted = await seenMuted();
  check("clearing the word brings it back", unmuted && !unmuted.hidden && unmuted.h > 0, unmuted);
  // a card muted while out of the mounted range also comes back
  await setMute(popup, p, "post tweet-");
  const allGone = await p.evaluate(() => [...document.querySelectorAll("[data-xm-board] > li")].filter((c) => c.offsetHeight > 0 && c.querySelector("article")).length);
  await setMute(popup, p, "");
  const allBack = await p.evaluate(() => [...document.querySelectorAll("[data-xm-placed]")].filter((c) => c.offsetHeight > 0).length);
  check("muting nearly everything and then nothing fills the feed again", allGone === 0 && allBack > 4, { allGone, allBack });

  // muted words in the post window: replies go, the conversation above doesn't
  await on("flow", "v");
  await setMute(popup, p, "mutedword");
  await p.evaluate(() => { const a = document.querySelector('[data-xm-placed] article a[role="link"]'); a.setAttribute("href", "/x/status/5003"); a.querySelector("time").click(); });
  await p.waitForFunction(() => {
    const d = document.querySelector("#xm-post iframe").contentDocument;
    return d?.querySelectorAll("[data-xm-chain]").length === 2 &&
      [...d.querySelectorAll("article")].some(el => el.textContent.includes("reply with") && !el.offsetHeight);
  });
  const inWindow = await postFrameOf().evaluate(() => { const cells = [...document.querySelectorAll('li[data-index]')]; return { chain: cells.filter((c) => c.hasAttribute("data-xm-chain") && c.offsetHeight > 0).length, reply: cells.filter((c) => c.textContent.includes("reply with")).map((c) => c.offsetHeight), other: cells.filter((c) => c.textContent.includes("reply 5900")).map((c) => c.offsetHeight) }; });
  check("in the post window a muted reply goes, what the post answers stays", inWindow.chain === 2 && inWindow.reply[0] === 0 && inWindow.other[0] === 120, inWindow);
  await setMute(popup, p, "");
  await postFrameOf().waitForFunction(() => window.__thread.cell("conversationthread-5901")?.offsetHeight);
  const restoredReply = await postFrameOf().evaluate(() => window.__thread.cell("conversationthread-5901")?.offsetHeight);
  check("clearing a mute restores the reply in the already open frame", restoredReply === 120, restoredReply);
  await p.keyboard.press("Escape");

  // Exercise X's cookie -> system fallback without logging either cookie.
  const themeOf = (page) => page.evaluate(() => ({
    attr: document.documentElement.dataset.theme,
    bg: getComputedStyle(document.body).backgroundColor, id: window.__xmLoadMark,
    native: !Object.hasOwn(document, "cookie") && matchMedia.toString().includes("[native code]"),
  }));
  await p.evaluate(() => { window.__xmLoadMark = 1; document.cookie = "night_mode=2; path=/"; });
  await Promise.all([p.waitForEvent("domcontentloaded"), on("theme", "light")]);
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  let th = await themeOf(p);
  check("light wins over X's dark setting, with no cookie or matchMedia shims", th.id === undefined && th.attr === "light" && th.native && th.bg === "rgb(255, 255, 255)", th);
  await p.evaluate(() => document.documentElement.dataset.theme = "dark");
  check("a late theme write by X still respects the override", (await themeOf(p)).attr === "light");
  await railLink("Notifications").click();
  await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector("article")?.offsetWidth);
  const frameTheme = await themeOf(frameOf("/notifications"));
  check("the side panel has the same theme", frameTheme.attr === "light" && frameTheme.bg === "rgb(255, 255, 255)", frameTheme);
  await p.keyboard.press("Escape");
  await Promise.all([p.waitForEvent("domcontentloaded"), on("theme", "auto")]);
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  th = await themeOf(p);
  check("auto restores X's original dark preference", th.attr === "dark" && th.bg === "rgb(0, 0, 0)" && await p.evaluate(() => document.cookie.includes("night_mode=2")), th);
  await p.evaluate(() => { document.cookie = "night_mode=; Max-Age=0; path=/"; });
  await p.emulateMedia({ colorScheme: "light" });
  await Promise.all([p.waitForEvent("domcontentloaded"), on("theme", "dark")]);
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  th = await themeOf(p);
  check("dark wins over a light system setting", th.attr === "dark" && th.bg === "rgb(0, 0, 0)", th);
  await Promise.all([p.waitForEvent("domcontentloaded"), on("theme", "auto")]);
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  th = await themeOf(p);
  check("auto follows the system when X has no preference", th.attr === "light" && await p.evaluate(() => !document.cookie.includes("night_mode=")), th);
  await p.emulateMedia({ colorScheme: "dark" });
  await frames(p);
  check("system changes reach the page again", (await themeOf(p)).attr === "dark");

  // the rail's links
  await on("panel", "same");
  await frames(p);
  await railLink("Notifications").click();
  await frames(p);
  const jumped = await p.evaluate(() => ({ path: location.pathname, panel: document.documentElement.hasAttribute("data-xm-panel-open") }));
  check("set to jump, a rail link leaves the feed like X's own", jumped.path === "/notifications" && !jumped.panel, jumped);
  await p.goto("https://x.com/home");
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  await on("panel", "tab");
  await frames(p);
  const before = ctx.pages().length;
  const [bookmarks] = await Promise.all([p.waitForEvent("popup"), railLink("Bookmarks").click()]);
  await bookmarks.waitForLoadState();
  const opened = ctx.pages().slice(before);
  const tabState = { added: opened.length, url: opened[0] && opened[0].url(), path: await p.evaluate(() => location.pathname), panel: await p.evaluate(() => document.documentElement.hasAttribute("data-xm-panel-open")) };
  check("set to a new tab, it opens there and the feed stays", tabState.added === 1 && tabState.url === "https://x.com/i/history" && tabState.path === "/home" && !tabState.panel, tabState);
  for (const extra of opened) await extra.close();
  await railLink("Bookmarks").click({ noWaitAfter: true }).catch(() => {});
  await frames(p, 3);
  for (const extra of ctx.pages().slice(before)) await extra.close();
  await on("panel", "sheet");
  await frames(p);
  await railLink("Bookmarks").click();
  await frames(p, 4);
  check("and back to the side panel", (await panelState()).open);
  await on("panel", "same");
  await frames(p);
  check("changing away closes an open one", !(await panelState()).open);
  await on("panel", "sheet");

  // how long a hidden page keeps its state
  await railLink("Notifications").click();
  await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector("article")?.offsetWidth);
  await frameOf("/notifications").evaluate(() => { window.__keptMark = 1; });
  await p.mouse.click(1400, 400);
  await frames(p);
  await railLink("Notifications").click();
  await frames(p);
  check("by default a hidden page comes back as it was", (await frameOf("/notifications").evaluate(() => window.__keptMark)) === 1);
  await p.mouse.click(1400, 400);
  await frames(p);
  await popup.locator("#panelKeep").selectOption("5");
  await frames(p);
  await railLink("Notifications").click();
  await frames(p);
  check("with a time set, it still does inside that time", (await frameOf("/notifications").evaluate(() => window.__keptMark)) === 1);
  await p.mouse.click(1400, 400);
  await frames(p);
  await p.evaluate(() => { for (const f of document.querySelectorAll("#xm-panel iframe")) f.__xmHiddenAt -= 6 * 60000; });
  await railLink("Notifications").click();
  await p.waitForFunction(() => {
    const win = document.querySelector("#xm-panel iframe[data-xm-shown]").contentWindow;
    return !win.__keptMark && win.location.pathname === "/notifications" && win.document.querySelector("article");
  });
  const fresh = await frameOf("/notifications").evaluate(() => ({ mark: window.__keptMark, panel: document.documentElement.hasAttribute("data-xm-panel") }));
  check("past it, the page starts over", fresh.mark === undefined && fresh.panel, fresh);
  await p.keyboard.press("Escape");
  await frames(p);
  await p.evaluate(() => { const a = document.querySelector('[data-xm-placed] article a[role="link"]'); a.setAttribute("href", "/x/status/42"); a.querySelector("time").click(); });
  await p.waitForFunction(() => document.documentElement.matches("[data-xm-post-open]:not([data-xm-post-loading])"));
  await postFrameOf().evaluate(() => { window.__keptMark = 1; });
  await p.keyboard.press("Escape");
  await frames(p);
  const reopenPost = () => p.evaluate(() => document.querySelector('[data-xm-placed] article a[role="link"][href="/x/status/42"] time').click());
  await reopenPost();
  await frames(p, 3);
  check("the same post reopened inside the time is as it was", (await postFrameOf().evaluate(() => window.__keptMark)) === 1);
  await p.keyboard.press("Escape");
  await frames(p);
  await p.evaluate(() => { const now = Date.now; Date.now = () => now() + 6 * 60000; });
  await reopenPost();
  await p.waitForFunction(() => {
    const win = document.querySelector("#xm-post iframe").contentWindow;
    return !win.__keptMark && win.location.pathname === "/x/status/42" &&
      win.document.querySelector("[data-xm-focal]") && !document.documentElement.hasAttribute("data-xm-post-loading");
  });
  const freshPost = await postFrameOf().evaluate(() => ({ mark: window.__keptMark, path: location.pathname }));
  check("and past it, the post window loads again", freshPost.mark === undefined && freshPost.path === "/x/status/42", freshPost);
  await p.keyboard.press("Escape");
  await frames(p);
  await popup.locator("#panelKeep").selectOption("0");
  await p.goto("https://x.com/home");
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);

  // columns: the popup and Alt keys say the same thing
  await popup.locator("#cols").selectOption("2");
  await frames(p, 4);
  const colCount = () => p.evaluate(() => new Set([...document.querySelectorAll("[data-xm-placed]")].map((c) => c.style.getPropertyValue("--xm-at").split(" ")[0])).size);
  check("the column count applies at once", (await colCount()) === 2, await colCount());
  await p.bringToFront();
  await p.keyboard.press("Alt+Equal");
  await frames(p, 4);
  check("Alt + = goes through to the setting", (await colCount()) === 3 && (await stored()).cols === 3, (await stored()).cols);
  await p.keyboard.press("Alt+Digit0");
  await frames(p, 3);

  // what the old keys had stored becomes the default, once
  await popup.evaluate(() => chrome.storage.local.remove("settings"));
  await p.evaluate(() => { localStorage.removeItem("xm-settings"); localStorage.setItem("xm-flow", "h"); localStorage.setItem("xm-cols", "5"); });
  await p.reload();
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  await frames(p, 3);
  const seeded = await p.evaluate(() => ({ flow: document.documentElement.getAttribute("data-xm-flow"), oldFlow: localStorage.getItem("xm-flow"), oldCols: localStorage.getItem("xm-cols") }));
  const seededStore = await stored();
  check("what the old switch had stored becomes the default", seeded.flow === "h" && !seeded.oldFlow && !seeded.oldCols && seededStore.flow === "h" && seededStore.cols === 5, { seeded, seededStore });

  // update indicator and offline changelog in the popup header
  await popup.bringToFront();
  {
    const verState = () => popup.evaluate(async () => {
      const btn = document.getElementById("version");
      const label = document.getElementById("versionLabel");
      const h1 = document.querySelector("h1").getBoundingClientRect();
      const target = btn.hidden ? label : btn;
      const r = target.getBoundingClientRect();
      const box = document.getElementById("changelog");
      const storage = await chrome.storage.local.get(["settings", "seenVersion"]);
      return {
        text: btn.textContent,
        hidden: btn.hidden,
        labelText: label.textContent,
        labelHidden: label.hidden,
        unread: btn.hasAttribute("data-unread"),
        dotBg: getComputedStyle(btn, "::after").backgroundColor,
        expanded: btn.getAttribute("aria-expanded"),
        tip: btn.title,
        topRight: r.left > h1.right && Math.abs(r.top - h1.top) < 12,
        w: document.body.offsetWidth,
        panelOpen: !box.hidden,
        title: document.getElementById("changelogTitle").textContent,
        closeLabel: document.getElementById("changelogClose").getAttribute("aria-label"),
        items: [...document.querySelectorAll("#changelogList li")].map((li) => li.textContent),
        seenVersion: storage.seenVersion,
        hasSettings: storage.settings !== undefined,
        noNotes: __xmI18n.changelog("en", "0.0.0"),
      };
    });

    const currentVer = JSON.parse(fs.readFileSync(path.join(ext, "manifest.json"), "utf8")).version;
    const sample043 = await popup.evaluate(() => ({
      zh: __xmI18n.changelog("zh", "0.4.3"),
      en: __xmI18n.changelog("en", "0.4.3"),
      ja: __xmI18n.changelog("ja", "0.4.3"),
      none: __xmI18n.changelog("en", "0.0.0"),
    }));
    check("0.4.3 changelog entries exist in zh, en, and ja, and unknown versions return null", Array.isArray(sample043.zh) && sample043.zh.length === 4 && Array.isArray(sample043.en) && sample043.en.length === 4 && Array.isArray(sample043.ja) && sample043.ja.length === 4 && sample043.none === null, sample043);

    const notes = await popup.evaluate((v) => ({
      zh: __xmI18n.changelog("zh", v),
      en: __xmI18n.changelog("en", v),
      ja: __xmI18n.changelog("ja", v),
    }), currentVer);

    // Fresh install: no settings and no seenVersion -> no unread dot, seenVersion recorded silently when notes exist.
    await popup.evaluate(() => chrome.storage.local.remove(["settings", "seenVersion"]));
    await popup.reload();
    await popupReady(popup);
    const fresh = await verState();
    if (notes.en) {
      check("a fresh install shows the version in the top-right with no unread dot and records seenVersion", fresh.text === `v${currentVer}` && !fresh.hidden && fresh.labelHidden && !fresh.unread && !fresh.panelOpen && fresh.topRight && fresh.w === 320 && fresh.seenVersion === currentVer && !fresh.hasSettings && fresh.noNotes === null, fresh);

      // Existing user upgrading from before seenVersion (settings exist, no seenVersion) -> unread dot shows.
      await popup.evaluate(async () => {
        await chrome.storage.local.remove("seenVersion");
        await chrome.storage.local.set({ settings: { flow: "v" } });
      });
      await popup.reload();
      await popupReady(popup);
      const fromLegacy = await verState();
      check("upgrading from a version before seenVersion shows the unread dot", fromLegacy.unread && fromLegacy.dotBg === "rgb(29, 155, 240)" && !fromLegacy.panelOpen, fromLegacy);

      // Existing user upgrading from an earlier seenVersion -> unread dot shows, opening clears it and updates live with language.
      await popup.evaluate(() => chrome.storage.local.set({ seenVersion: "0.0.1" }));
      await popup.reload();
      await popupReady(popup);
      const beforeOpen = await verState();
      await popup.locator("#version").click();
      const openedZh = await verState();
      check("clicking the upgraded version button expands the changelog, clears the dot, and saves seenVersion", beforeOpen.unread && openedZh.panelOpen && !openedZh.unread && openedZh.expanded === "true" && openedZh.seenVersion === currentVer && openedZh.title === `v${currentVer} 更新内容` && openedZh.tip === "更新内容" && openedZh.closeLabel === "关闭" && JSON.stringify(openedZh.items) === JSON.stringify(notes.zh) && openedZh.w === 320, { beforeOpen, openedZh });

      await popup.locator("#lang").selectOption("en");
      const openedEn = await verState();
      await popup.locator("#lang").selectOption("ja");
      const openedJa = await verState();
      await popup.locator("#lang").selectOption("auto");
      const openedAuto = await verState();
      check("switching language updates the changelog title, labels, and items live", openedEn.title === `What's new in v${currentVer}` && openedEn.tip === "What's new" && openedEn.closeLabel === "Close" && JSON.stringify(openedEn.items) === JSON.stringify(notes.en) && openedJa.title === `v${currentVer} の新機能` && openedJa.closeLabel === "閉じる" && JSON.stringify(openedJa.items) === JSON.stringify(notes.ja) && openedAuto.title === `v${currentVer} 更新内容`, { openedEn, openedJa, openedAuto });

      await popup.locator("#changelogClose").click();
      const closed = await verState();
      await popup.reload();
      await popupReady(popup);
      const reopened = await verState();
      await popup.locator("#version").click();
      const toggledOpen = await verState();
      await popup.locator("#version").click();
      const toggledClosed = await verState();
      check("after viewing, the unread dot stays gone on reopen while the changelog remains toggleable", !closed.panelOpen && closed.expanded === "false" && !reopened.unread && !reopened.panelOpen && toggledOpen.panelOpen && toggledOpen.items.length === notes.zh.length && !toggledClosed.panelOpen, { closed, reopened, toggledOpen, toggledClosed });
    } else {
      check("without changelog entries for the current version, only the plain version label shows", fresh.hidden && !fresh.labelHidden && fresh.labelText === `v${currentVer}` && !fresh.unread && !fresh.panelOpen && fresh.topRight && fresh.w === 320, fresh);
    }
  }

  await checkHelp(popup, check);
  await popup.evaluate(() => chrome.storage.local.set({ settings: {} }));
  await popup.close();
  await frames(p, 3);
}


// A missing list times out and a narrow page never attaches.
await p.setViewportSize({ width: 860, height: 860 });
await p.goto("https://x.com/home");
await p.waitForFunction(() => window.__feed);
check("a narrow window never takes over the native page", await p.evaluate(() => !window.__onAtHead && !document.documentElement.hasAttribute("data-xm-on") && !document.querySelector("[data-xm-board]")));
await p.setViewportSize({ width: 1600, height: 900 });
await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
await p.setViewportSize({ width: 899, height: 900 });
await frames(p, 3);
check("shrinking below 900px restores the original virtualizer", await p.evaluate(() => window.__feed.v.getVirtualIndexes === window.__feed.nativeIndexes && !document.querySelector("[data-xm-placed],[data-xm-board]") && !document.documentElement.hasAttribute("data-xm-on")));
await p.setViewportSize({ width: 1600, height: 900 });
const beforeTimeout = await beforeAttachTimeout(p);
check("an unsupported list falls back after eight seconds", beforeTimeout && await p.evaluate(() => !document.documentElement.hasAttribute("data-xm-on") && document.querySelector("aside").offsetWidth > 0));

// ---- errors fall back to X's own page, with nothing left on top ---------------------
await p.goto("https://x.com/home");
await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
await railLink("Notifications").click();
// Let the initial feed measurements and panel navigation finish before
// breaking notify, so the failure belongs to the deliberate update below.
await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentWindow.__loadId &&
  document.querySelectorAll("[data-xm-placed]").length > 20);
await frames(p, 4);
await p.evaluate(() => {
  window.__layoutFailures = 0;
  const log = console.error;
  console.error = (...args) => args[0] === "[x-masonry]" ? window.__layoutFailures++ : log(...args);
  // The failed method can also be the one called during cleanup.
  const feed = window.__feed;
  const notify = feed.v.notify;
  feed.v.notify = () => {
    if (!feed.el.hasAttribute("data-xm-board")) feed.v.notify = notify;
    throw Error("changed virtualizer");
  };
  feed.update([...feed.items, feed.tweet(8000)]);
});
await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-on"));
const fb = await p.evaluate(() => { const e = document.documentElement; const pe = document.querySelector("#xm-panel"); return { failures: window.__layoutFailures, native: window.__feed.v.getVirtualIndexes === window.__feed.nativeIndexes, on: e.hasAttribute("data-xm-on"), open: e.hasAttribute("data-xm-panel-open"), ready: e.hasAttribute("data-xm-ready"), panel: getComputedStyle(pe).visibility, scrim: getComputedStyle(document.querySelector("#xm-panel-scrim")).visibility, frame: getComputedStyle(pe.querySelector("iframe")).visibility, side: getComputedStyle(document.querySelector('aside')).display, composer: getComputedStyle(document.getElementById("composer")).display, region: getComputedStyle(document.querySelector('main section')).visibility, bar: document.getElementById("bar").offsetHeight }; });
check("three errors close the panel and restore X's layout", fb.failures === 3 && fb.native && !fb.on && !fb.open && !fb.ready && fb.panel === "hidden" && fb.scrim === "hidden" && fb.frame === "hidden" && fb.side !== "none" && fb.composer !== "none" && fb.region === "visible" && fb.bar === 57, fb);

// ---- native compose/overlay modals, /compose/articles, and blank-tab history safety ---
{
  const r = await ctx.newPage();
  r.on("pageerror", (e) => errors.push(String(e)));
  // Start from about:blank (history index 0), then enter /home (history index 1).
  await r.goto("https://x.com/home?list-delay=350", { waitUntil: "commit" });
  await r.waitForFunction(() => document.getElementById("rail"));
  const earlyOverlay = await r.evaluate(async () => {
    history.replaceState({ __TSR_index: 0, key: "h0", __TSR_key: "h0" }, "", "/home");
    const beforeFeed = !window.__feed && document.documentElement.hasAttribute("data-xm-on");
    // Open /compose/post before the timeline list mounts.
    history.pushState({ __TSR_index: 1, key: "c0", __TSR_key: "c0" }, "", "/compose/post");
    await window.__frames();
    const keptBeforeList = document.documentElement.hasAttribute("data-xm-on");
    await window.__until(() => window.__feed);
    // Simulate transient UL remount while still on /compose/post.
    const tl = document.getElementById("timeline");
    const ul = tl.querySelector("ul");
    if (ul) ul.remove();
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    const keptAcrossRemount = document.documentElement.hasAttribute("data-xm-on");
    if (ul) tl.append(ul);
    history.go(-1);
    return { beforeFeed, keptBeforeList, keptAcrossRemount };
  });
  await r.waitForFunction(() => location.pathname === "/home" && document.querySelectorAll("[data-xm-placed]").length > 4);
  check("opening /compose/post on initial load or across a transient list remount keeps masonry active",
    earlyOverlay.beforeFeed && earlyOverlay.keptBeforeList && earlyOverlay.keptAcrossRemount &&
    r.url() === "https://x.com/home", earlyOverlay);

  // /compose/articles is a full page, so clicking it in the rail opens the side panel instead of leaving /home.
  await r.evaluate(() => {
    const a = document.createElement("a");
    a.id = "rail-articles";
    a.href = "/compose/articles";
    a.innerHTML = "<span><b>●</b><i>Articles</i></span>";
    document.querySelector("#rail nav").append(a);
  });
  await r.locator("#rail-articles").click();
  await r.waitForFunction(() => history.state?.xmGuard === "middle");
  const articlesPanel = await r.evaluate(() => ({
    path: location.pathname,
    on: document.documentElement.hasAttribute("data-xm-on"),
    panelOpen: document.documentElement.hasAttribute("data-xm-panel-open"),
    panelHref: document.querySelector("#xm-panel iframe[data-xm-shown]")?.dataset.xmHref,
    guard: history.state?.xmGuard,
  }));
  check("/compose/articles opens in the side panel without tearing down /home",
    articlesPanel.path === "/home" && articlesPanel.on && articlesPanel.panelOpen &&
    articlesPanel.panelHref === "/compose/articles" && articlesPanel.guard === "middle", articlesPanel);

  // Simulate TanStack Router modal slot depth tracking while #xm-panel is open, then send post (go(-depth)),
  // close #xm-panel, and compose/send a second post — must never accumulate depth=2 or jump to about:blank.
  const modalFlow = await r.evaluate(async () => {
    const portal = document.getElementById("portal");
    let modalDepth = 0;
    let routerPops = 0;
    const onRouterPop = () => {
      routerPops++;
      if (location.pathname === "/home") {
        modalDepth = 0;
        portal.replaceChildren();
        portal.style.pointerEvents = "none";
      }
    };
    addEventListener("popstate", onRouterPop);
    const openCompose = (key) => {
      modalDepth = modalDepth ? modalDepth + 1 : 1;
      const idx = (history.state?.__TSR_index ?? 0) + 1;
      history.pushState({ __TSR_index: idx, key, __TSR_key: key }, "", "/compose/post");
      portal.style.pointerEvents = "auto";
      portal.innerHTML = '<div role="dialog" id="mock-compose">compose</div>';
      return modalDepth;
    };
    const sendCompose = () => {
      const d = modalDepth;
      if (d > 0 && history.state?.__TSR_index !== 0) history.go(-d);
    };

    const depth1 = openCompose("c1");
    sendCompose();
    await window.__until(() => !modalDepth);
    const afterFirstSend = {
      href: location.href,
      modalDepth,
      routerPops,
      dialogGone: !document.getElementById("mock-compose"),
      panelStillOpen: document.documentElement.hasAttribute("data-xm-panel-open"),
      xmOn: document.documentElement.hasAttribute("data-xm-on"),
    };

    // Close #xm-panel and wait for backGuard step-off.
    document.getElementById("xm-panel-scrim").click();
    await window.__until(() => !history.state?.xmGuard);

    // Open and send a second post from /home: depth must be 1 (not 2) and stay on /home (not about:blank).
    const depth2 = openCompose("c2");
    sendCompose();
    await window.__until(() => !modalDepth);
    const afterSecondSend = {
      href: location.href,
      modalDepth,
      routerPops,
      xmOn: document.documentElement.hasAttribute("data-xm-on"),
      cleanGuard: !history.state?.xmGuard,
      tsrIndex: history.state?.__TSR_index,
    };

    // Race: closePanel() step-off in flight at the exact tick X pushes /compose/post.
    document.getElementById("rail-articles").click();
    await window.__until(() => history.state?.xmGuard === "middle");
    document.getElementById("xm-panel-scrim").click();
    openCompose("c3");
    await window.__until(() => !modalDepth && !history.state?.xmGuard);
    const afterRace = {
      href: location.href,
      modalDepth,
      dialogGone: !document.getElementById("mock-compose"),
      cleanGuard: !history.state?.xmGuard,
      xmOn: document.documentElement.hasAttribute("data-xm-on"),
    };

    removeEventListener("popstate", onRouterPop);
    return { depth1, depth2, afterFirstSend, afterSecondSend, afterRace };
  });
  check("sending /compose/post over an open side panel lets X's router popstate run and never backs out to about:blank",
    modalFlow.depth1 === 1 && modalFlow.depth2 === 1 &&
    modalFlow.afterFirstSend.href === "https://x.com/home" && modalFlow.afterFirstSend.modalDepth === 0 &&
    modalFlow.afterFirstSend.dialogGone && modalFlow.afterFirstSend.panelStillOpen && modalFlow.afterFirstSend.xmOn &&
    modalFlow.afterSecondSend.href === "https://x.com/home" && modalFlow.afterSecondSend.modalDepth === 0 &&
    modalFlow.afterSecondSend.xmOn && modalFlow.afterSecondSend.cleanGuard && modalFlow.afterSecondSend.tsrIndex === 0 &&
    modalFlow.afterRace.href === "https://x.com/home" && modalFlow.afterRace.modalDepth === 0 &&
    modalFlow.afterRace.dialogGone && modalFlow.afterRace.cleanGuard && modalFlow.afterRace.xmOn, modalFlow);

  // Escape while a non-media native dialog (/compose/post) is open over #xm-post leaves #xm-post open so X closes the dialog first,
  // and pointPostFrame preserves __TSR_index: 0 on warm post frames.
  await r.locator('[data-xm-placed] [data-href="/x/status/1"] p').click();
  await r.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-loading"));
  await r.evaluate(() => {
    const win = document.querySelector("#xm-post iframe").contentWindow;
    win.history.replaceState({ __TSR_index: 0, key: "pf0", __TSR_key: "pf0" }, "", win.location.pathname);
    history.pushState({ __TSR_index: 2, key: "c4", __TSR_key: "c4" }, "", "/compose/post");
    const portal = document.getElementById("portal");
    portal.style.pointerEvents = "auto";
    portal.innerHTML = '<div role="dialog" id="top-compose">compose</div>';
  });
  await r.keyboard.press("Escape");
  await frames(r);
  const escOverPost = await r.evaluate(() => {
    const keptPost = document.documentElement.hasAttribute("data-xm-post-open");
    document.getElementById("portal").replaceChildren();
    document.getElementById("portal").style.pointerEvents = "none";
    history.go(-1);
    return keptPost;
  });
  await frames(r);
  await r.keyboard.press("Escape");
  await r.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-open"));
  await r.locator('[data-xm-placed] [data-href="/x/status/2"] p').click();
  await r.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-loading"));
  const postTsr = await r.evaluate(() => document.querySelector("#xm-post iframe").contentWindow.history.state);
  check("Escape yields to a native /compose/post dialog above #xm-post and pointPostFrame preserves __TSR_index: 0",
    escOverPost && postTsr?.__TSR_index === 0, { escOverPost, postTsr });
  await r.close();
}

// ---- focal media under both list implementations ------------------------------------
async function checkPostMedia() {
  const expect = (name, ok, detail) => check((inHouse ? "Np " : "TanStack ") + name, ok, detail);
  await p.goto("https://x.com/home");
  await p.locator('[data-xm-placed] article a[role="link"]').first().evaluate((link) => {
    link.href = "/x/status/6200";
    link.querySelector("time").click();
  });
  await p.waitForSelector("html[data-xm-post-open]:not([data-xm-post-loading]) #xm-post iframe");
  const frame = postFrameOf();
  const live = (id) => frame.waitForFunction((id) =>
    document.querySelector(`main [data-xm-focal] a[href="/x/status/${id}"]`) &&
    document.querySelector("main [data-xm-focal] .post-media img")?.naturalWidth &&
    !document.getAnimations().length, id);
  const visit = async (id) => {
    await frame.evaluate((id) => {
      history.pushState(null, "", "/x/status/" + id);
      dispatchEvent(new PopStateEvent("popstate"));
    }, id);
    await live(id);
  };
  const measure = () => frame.locator("[data-xm-focal] .post-media").evaluate((media) => {
    const rect = (el) => el.getBoundingClientRect();
    const box = rect(media.firstElementChild);
    const img = rect(media.querySelector("img"));
    const focal = rect(media.closest("[data-xm-focal]"));
    const bar = rect(document.querySelector("[data-xm-actions]"));
    return {
      width: box.width, height: box.height, left: box.left, top: box.top, column: rect(media).width,
      aligned: box.left === rect(media).left, imgW: img.width, imgH: img.height,
      fits: focal.top === 0 && focal.bottom <= bar.top + 1 && box.bottom < bar.top && img.bottom < bar.top,
      cap: Math.min(innerHeight * 0.74, bar.top - 124),
    };
  });

  await live(6200);
  const portrait = await measure();
  expect("the portrait expands left-aligned without cropping or pushing the post under the bars",
    portrait.width > 330 && portrait.aligned && portrait.fits && Math.abs(portrait.height - portrait.cap) < 1 &&
    Math.abs(portrait.width - portrait.height * 0.61035) < 2 && portrait.imgW === portrait.width &&
    Math.abs(portrait.imgH - portrait.height) < 2, portrait);
  await frame.locator("main .activity").click();
  await frame.waitForSelector("html[data-xm-activity] [data-xm-snapshot] [data-xm-focal] .post-media img");
  const copy = await measure();
  expect("View quotes preserves the exact portrait size and position", JSON.stringify(copy) === JSON.stringify(portrait), copy);
  await frame.locator("#back").click();
  await live(6200);
  await frame.locator("[data-xm-composer] .cursor-text").click();
  await frame.waitForFunction(() => parseFloat(document.documentElement.style.getPropertyValue("--xm-composer-height")) > 90);
  const smaller = await measure();
  expect("the growing reply box reduces the portrait budget", smaller.fits && smaller.height < portrait.height &&
    Math.abs(smaller.height - smaller.cap) < 1 && Math.abs(smaller.width - smaller.height * 0.61035) < 2, smaller);

  // Give the left pane a real offset to preserve across the fullscreen resize.
  const before = await frame.evaluate(async () => {
    const f = document.querySelector("[data-xm-focal]");
    f.querySelector("article").style.paddingBottom = "400px";
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    f.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 72 }));
    return f.getBoundingClientRect().top;
  });
  await frame.locator(".post-media img").click();
  await frame.waitForSelector('html[data-xm-media]:not([data-xm-media-pending]) [role="dialog"] img');
  await p.keyboard.press("Escape");
  await frame.waitForSelector("html:not([data-xm-media]) [data-xm-focal] .post-media");
  const back = await measure();
  expect("Escape restores the portrait at the same wheel offset", before === -72 && back.top === smaller.top - 72 &&
    back.width === smaller.width && back.height === smaller.height, { before, back });

  const transition = await frame.evaluate(async (expected) => {
    window.__postDelay = 200;
    history.pushState(null, "", "/x/status/6201");
    dispatchEvent(new PopStateEvent("popstate"));
    const audit = { held: 0, blank: 0, jumped: 0 };
    do {
      await new Promise(requestAnimationFrame);
      const img = document.querySelector("[data-xm-focal] .post-media img");
      if (!img?.offsetHeight || getComputedStyle(img).visibility !== "visible") audit.blank++;
      else if (img.closest("[data-xm-snapshot]")) {
        audit.held++;
        const rect = img.getBoundingClientRect();
        if (rect.top !== expected.top || rect.width !== expected.imgW || rect.height !== expected.imgH) audit.jumped++;
      }
    } while (document.documentElement.hasAttribute("data-xm-post-pending"));
    return audit;
  }, back);
  expect("the scrolled portrait stays visible and still until the next post mounts",
    transition.held > 0 && !transition.blank && !transition.jumped, transition);
  await live(6201);
  const landscape = await measure();
  expect("the landscape fills the column at its native aspect", landscape.width === landscape.column &&
    landscape.imgW === landscape.width && Math.abs(landscape.imgH - landscape.height) < 2 &&
    Math.abs(landscape.width - landscape.height * 1.75) < 2, landscape);
  await visit(6203);
  const quoted = await frame.locator(".post-media img").evaluateAll((imgs) => imgs.map((img) => img.getBoundingClientRect().width));
  expect("both embedded tweet wrappers and avatars keep their native caps", quoted.length === 3 && quoted.every((w) => Math.abs(w - 311.28) < 1), quoted);

  await visit(6202);
  const carousel = await measure();
  const track = await frame.locator(".post-media .overflow-x-auto").evaluate((el) => {
    el.scrollLeft = 80;
    return {
      overflow: getComputedStyle(el).overflowX, scroll: el.scrollLeft, width: el.clientWidth, total: el.scrollWidth,
      slides: [...el.children].map((slide) => {
        const { width, height } = slide.getBoundingClientRect();
        return height === el.clientHeight && Math.abs(width - height * 0.4414) < 2;
      }),
    };
  });
  expect("the tall carousel fits above the bars at full column width", carousel.column * 1.1328 > 900 &&
    carousel.width === carousel.column && carousel.fits && Math.abs(carousel.height - carousel.cap) < 1, carousel);
  expect("slides retain their ratios and native horizontal scrolling", track.overflow === "auto" &&
    track.total > track.width && track.scroll === 80 && track.slides.length === 4 && track.slides.every(Boolean), track);
  const spacer = frame.locator(".post-media .h-0");
  const stable = await spacer.evaluate(async (el) => {
    let changes = 0;
    const observer = new MutationObserver((records) => changes += records.length);
    observer.observe(el, { attributes: true, subtree: true });
    await new Promise((resolve) => setTimeout(resolve, 200));
    observer.disconnect();
    return !changes;
  });
  expect("steady layout ticks leave the carousel untouched", stable);
  await spacer.evaluate((el) => el.style.paddingBottom = "calc(65.1399% - 2.606px)");
  await frame.waitForFunction(() => document.querySelector(".post-media .h-0").offsetHeight < 560);
  const short = await measure();
  expect("a shorter carousel retains X's exact padding calculation", Math.abs(short.height - (short.width * 0.651399 - 2.606)) < 0.1, short);
  const native = await spacer.evaluate((el) => {
    // Change the route before the renderer unmounts the post.
    history.replaceState(null, "", "/someone");
    el.style.paddingBottom = "calc(113.28% - 2.6px)";
    return !document.documentElement.hasAttribute("data-xm-post") &&
      Math.abs(el.getBoundingClientRect().height - (el.parentElement.getBoundingClientRect().width * 1.1328 - 2.6)) < 0.1;
  });
  expect("leaving the post releases the carousel to native sizing", native);
  await p.keyboard.press("Escape");
  await p.waitForSelector("html:not([data-xm-post-open])");
}

await checkPostMedia();

// ---- the in-house virtualized list, including its panel and post frames -------------
inHouse = true;
await checkPostMedia();
await checkWindowList(p, check);
inHouse = false;

// ---- a third party still can't frame x.com ------------------------------------------
const before3 = hits.length;
const q = await ctx.newPage();
await q.goto("https://third.test/");
const framed = q.frames().find((x) => x !== q.mainFrame());
check("a third-party page still can't frame x.com", hits.slice(before3).includes("/notifications") && framed?.url() !== "https://x.com/notifications", framed?.url());
}

check("no page errors", errors.length === 0, errors.slice(0, 3));
await ctx.close();
server.close();
fs.rmSync(dir, { recursive: true, force: true });
const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} FAILED of ${results.length}` : `\nall ${results.length} passed`);
process.exit(failed ? 1 : 0);
