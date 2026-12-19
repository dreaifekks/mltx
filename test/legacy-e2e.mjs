// The client-web UI from v0.4.3, with a real pointer.
// A throwaway Chromium loads the unpacked extension; a local HTTPS server answers as
// x.com (and as a third party) and sends X-Frame-Options: DENY like the real site.
//   npm test                 tests this directory as it is
//   EXT_DIR=dist/chrome npm test   tests a build
import { expandedHome, loadingHome, checkReadySurface, launch, getTlsCert, frames, beforeAttachTimeout, popupReady, setMute, expireAnchor, nextGesture, wheelStep } from "./helpers.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { SAFARI, testExtension } from "./extension.mjs";
import { home, inner, third, SW } from "./client-web.mjs";
import { checkCsp, checkWrittenEntry, accelerateRetries } from "./written-entry.mjs";
import { checkHelp } from "./help.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xm-e2e-"));
const ENTRY = SAFARI ? "/robots.txt" : "/i/history";
const ext = testExtension(dir);

const hits = [];
let entryFails = false;
const server = https.createServer(getTlsCert(dir), (req, res) => {
  const host = (req.headers.host || "").split(":")[0];
  const url = req.url.split("?")[0];
  if (host !== "x.com") return res.writeHead(200, { "content-type": "text/html" }).end(third);
  hits.push(url);
  if (url === "/i/history" && entryFails) return res.writeHead(503, { "content-type": "text/html" }).end("<!doctype html><h1 id=down>down</h1>");
  if (url === "/favicon.ico") return res.writeHead(204).end();
  if (url === "/mock-photo.svg") return res.writeHead(200, { "content-type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#222"/></svg>');
  if (url === "/robots.txt") return res.writeHead(200, { "content-type": "text/plain;charset=utf-8" }).end("User-agent: *\nDisallow: /");
  if (url === "/sw.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(SW);
  res.writeHead(200, { "content-type": "text/html", "x-frame-options": "DENY", ...(url === "/i/history" ? { "content-security-policy": "object-src 'none'; script-src-attr 'none'; img-src \"x\" *" } : {}) });
  res.end(url === "/home" ? home : inner(url));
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
if (SAFARI) await p.addInitScript(accelerateRetries);
const errors = [];
p.on("pageerror", (e) => errors.push(String(e)));

const PART = process.env.XM_PART || "";
const panelState = () => p.evaluate(() => { const pe = document.querySelector("#xm-panel"); const r = pe && pe.getBoundingClientRect(); const shown = document.querySelector("#xm-panel iframe[data-xm-shown]"); return { open: document.documentElement.hasAttribute("data-xm-panel-open"), rect: r && [r.left, r.width], frames: pe ? pe.querySelectorAll("iframe").length : 0, src: shown && shown.dataset.xmHref, path: location.pathname, active: !!document.querySelector("nav a[data-xm-active]") }; });
const frameOf = (href) => p.frames().find((f) => new URL(f.url()).pathname === href);
const railLink = (t) => p.locator(`[data-testid="AppTabBar_${t}_Link"]`);
const postState = () => p.evaluate(() => { const e = document.documentElement; const pe = document.querySelector("#xm-post"); const r = pe && pe.getBoundingClientRect(); const sc = document.querySelector("#xm-post-scrim"); const f = pe && pe.querySelector("iframe"); return { open: e.hasAttribute("data-xm-post-open"), visible: !!pe && getComputedStyle(pe).visibility === "visible", rect: r && [r.left, r.top, r.width, r.height].map(Math.round), blur: sc ? getComputedStyle(sc).backdropFilter : null, path: location.pathname, y: window.scrollY, frameName: f && f.name, frameHref: f && f.dataset.xmHref }; });
const postFrameOf = () => p.frames().find((x) => x.name() === "xm-post");

if (!PART || PART === "1") {
// The first three rows fill the short window, or leave room up to an 8-tweet short-page cursor.
for (const cursor of [false, true]) {
  const held = Promise.withResolvers();
  await p.route("**/mock-photo.svg?first", async route => { await held.promise; await route.continue(); }, { times: 1 });
  await p.goto("https://x.com/home?no-list");
  await p.evaluate((cursor) => {
    const s = new List();
    s._h = () => cursor ? 400 : 550;
    s._viewport.getRect = () => new Rect(0, (cursor ? 6 : 12) * s._h() - 1);
    s.props.list = Array.from({ length: cursor ? 8 : 32 }, (_, i) => ({ id: "tweet-" + i }));
    if (cursor) s.props.list.push({ id: "cursor-bottom-home", data: { type: "timelineCursor" } });
    const render = s.u.bind(s);
    s.u = () => {
      render();
      if (s._cells.has(cursor ? "cursor-bottom-home" : "tweet-12")) s.expanded = true;
    };
    s.u();
    s._cells.get("tweet-1").getElement().querySelector("article").insertAdjacentHTML("afterbegin",
      '<div data-testid="tweetPhoto"><img id="photo" src="/mock-photo.svg?first" loading="lazy" fetchpriority="low"></div>' +
      '<div data-testid="UserAvatar-Container-me"><img id="avatar" src="/mock-photo.svg?first" loading="lazy" fetchpriority="low"></div>');
    if (!cursor) {
      const tail = s.tail = new Image();
      tail.loading = "lazy";
      tail.src = "/mock-photo.svg?first";
      s._cells.get("tweet-11").getElement().querySelector("article").append(tail);
      new MutationObserver(() => {
        if (tail.fetchPriority === "low") s.lowered = true;
      }).observe(tail, { attributes: true, attributeFilter: ["fetchpriority"] });
    }
  }, cursor);
  await p.waitForFunction((id) => scroller._cells.get(id)?.getElement().hasAttribute("data-xm-placed"), cursor ? "tweet-7" : "tweet-11");
  await frames(p, 3);
  const pending = await p.evaluate(() => ({
    pending: !photo.complete, loading: photo.loading, priority: photo.fetchPriority,
    avatar: avatar.loading, icon: avatar.fetchPriority, expanded: !!scroller.expanded,
    lowered: !!scroller.lowered, tail: scroller.tail?.fetchPriority,
  }));
  if (!cursor) {
    check("client-web promotes the first screen and leaves avatars alone", pending.loading === "eager" &&
      pending.priority === "high" && pending.avatar === "lazy" && pending.icon === "low", pending);
    check("an unplaced image goes from low to auto just below the fold", pending.lowered && pending.tail === "auto", pending);
  }
  held.resolve();
  await p.waitForFunction(() => photo.naturalWidth && scroller.expanded, null, { timeout: 1500 });
  check(`client-web waits for media before mounting the ${cursor ? "cursor" : "next row"}`, pending.pending && !pending.expanded, pending);
}

// Sparse first row (< shownCols distinct cards, even with newEntriesItem) still mounts cursor immediately.
{
  const heldSparse = Promise.withResolvers();
  await p.route("**/mock-photo.svg?sparse", async route => { await heldSparse.promise; await route.continue(); }, { times: 1 });
  await p.goto("https://x.com/home?no-list");
  await p.evaluate(() => {
    const s = new List();
    s._h = item => item.id === "newEntriesItem" ? 44 : 400;
    s._viewport.getRect = () => new Rect(0, 900);
    s.props.list = [
      { id: "newEntriesItem", data: { type: "newEntries" } },
      { id: "tweet-0" }, { id: "tweet-1" }, { id: "tweet-2" },
      { id: "cursor-bottom-home", data: { type: "timelineCursor" } },
    ];
    s.u();
    s._cells.get("tweet-0").getElement().querySelector("article").insertAdjacentHTML("afterbegin",
      '<div data-testid="tweetPhoto"><img id="sparsePhoto" src="/mock-photo.svg?sparse" loading="lazy" fetchpriority="low"></div>');
  });
  await p.waitForFunction(() => scroller._cells.has("cursor-bottom-home"), null, { timeout: 1500 });
  await frames(p, 5);
  check("client-web keeps cursor mounted past settle on a sparse first row despite pending media and newEntries bar",
    await p.evaluate(() => !sparsePhoto.complete && scroller._cells.has("cursor-bottom-home")));
  heldSparse.resolve();
}

// Sideways, two 420px cards fill each visible column (8 cards across columns 1..4),
// putting card 9 (tweet-8) at the head of offscreen column 5 (x = 1528px = clientWidth).
{
  const heldCol5 = Promise.withResolvers();
  await p.route("**/mock-photo.svg?cw-col5", async route => { await heldCol5.promise; await route.continue(); }, { times: 1 });
  await p.goto("https://x.com/home?no-list");
  await p.evaluate(() => {
    localStorage.setItem("xm-settings", JSON.stringify({ ...__xmCommon.settings(), flow: "h" }));
    dispatchEvent(new Event("xm-settings"));
    const s = new List();
    s._h = () => 420;
    s._viewport.getRect = () => new Rect(0, 10 * 420 - 1);
    s.props.list = Array.from({ length: 24 }, (_, i) => ({ id: "tweet-" + i }));
    const render = s.u.bind(s);
    s.u = () => {
      render();
      if (s._cells.has("tweet-12")) s.expanded = true;
    };
    s.u();
    s._cells.get("tweet-8").getElement().querySelector("article").insertAdjacentHTML("afterbegin",
      '<div data-testid="tweetPhoto"><img id="cwCol5Photo" src="/mock-photo.svg?cw-col5" loading="lazy" fetchpriority="low"></div>');
  });
  await p.waitForFunction(() => scroller._cells.get("tweet-8")?.getElement().hasAttribute("data-xm-placed"));
  await frames(p, 4);
  const cwSideways = await p.evaluate(() => ({
    at: scroller._cells.get("tweet-8").getElement().style.translate,
    view: scroller._rootRef.current.clientWidth,
    pending: !cwCol5Photo.complete,
    priority: cwCol5Photo.fetchPriority,
    expanded: !!scroller.expanded,
  }));
  heldCol5.resolve();
  await p.evaluate(() => {
    localStorage.setItem("xm-settings", JSON.stringify({ ...__xmCommon.settings(), flow: "v" }));
    dispatchEvent(new Event("xm-settings"));
  });
  check("client-web sideways excludes the offscreen fifth column at PAD + 4 * stride from first-screen high priority",
    cwSideways.at.startsWith(cwSideways.view + "px ") && cwSideways.pending &&
    cwSideways.priority !== "high" && cwSideways.expanded, cwSideways);
}

await expandedHome(p, check, "client-web");
await loadingHome(p, check, "client-web");

// ---- first paint: read styles while the list is still "loading" -----------------
await p.waitForFunction(() => document.getElementById("composer"));
const early = await p.evaluate(() => {
  const cs = (s, k) => getComputedStyle(document.querySelector(s))[k];
  return { onAtHead: window.__onAtHead, list: !!window.scroller, composer: cs("#composer", "display"), bar: cs("#bar", "visibility"), barH: document.getElementById("bar").offsetHeight, side: cs('[data-testid="sidebarColumn"]', "display"), region: cs('section[role="region"]', "visibility"), rail: document.querySelector("header").offsetWidth };
});
check("layout attribute is on before the head finishes parsing", early.onAtHead === true);
check("before the list exists, nothing of X's single column shows", !early.list && early.composer === "none" && early.bar === "hidden" && early.barH === 0 && early.side === "none" && early.region === "hidden" && early.rail === 72, early);
check("client-web selects the proxy viewport and leaves x-web styles inactive", await p.evaluate(() => {
  const probe = document.createElement("div");
  probe.innerHTML = '<main></main><aside></aside><li data-index="0" data-xm-muted></li>';
  document.body.append(probe);
  const visible = [...probe.children].every((el) => getComputedStyle(el).display !== "none");
  probe.remove();
  return visible && document.documentElement.dataset.xmUi === "client-web" && "scroller" in window &&
    !!window.__xmCommon.pretendTheme && !window.__xmCommon.timeline;
}));

await p.evaluate(() => {
  window.__cwSwitcherProbes = 0;
  const origQS = document.querySelector.bind(document);
  window.__restoreQS = () => { document.querySelector = origQS; };
  document.querySelector = (sel) => {
    if (typeof sel === "string" && sel.includes("SideNav_AccountSwitcher_Button")) window.__cwSwitcherProbes++;
    return origQS(sel);
  };
  new List().u();
});
const t0Place = Date.now();
await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
const firstPlacedMs = Date.now() - t0Place;
await checkReadySurface(p, check);
await frames(p, 4);
const firstConv = await p.evaluate(() => { const c = (id) => window.scroller._cells.get(id)?.getElement(); const a = c("tweet-1000"), b = c("tweet-1001"); return { a: a && a.style.translate, b: b && b.style.translate, joinA: a && a.getAttribute("data-xm-join"), joinB: b && b.getAttribute("data-xm-join") }; });
check("a conversation at the very top is one card, without a wait", firstPlacedMs < 1500 && firstConv.joinA === "next" && firstConv.joinB === "prev" && firstConv.a.split(" ")[0] === firstConv.b.split(" ")[0], { firstPlacedMs, firstConv });
check("board is ready and the region shows", await p.evaluate(() => document.documentElement.hasAttribute("data-xm-ready") && getComputedStyle(document.querySelector('section[role="region"]')).visibility === "visible"));
const nCols = await p.evaluate(() => new Set([...document.querySelectorAll("[data-xm-placed]")].map((c) => c.style.translate.split(" ")[0])).size);
check("cards are in columns", nCols === 4, nCols);

await p.waitForFunction(() => window.__cwSwitcherProbes >= 1, null, { timeout: 4000 });
check("delayed client-web switcher missed on initial idle probe and has not warmed yet",
  await p.evaluate(() => window.__cwSwitcherProbes >= 1 && !localStorage.getItem("xm-avatars")));
await p.evaluate(() => {
  const button = document.createElement("button");
  button.dataset.testid = "SideNav_AccountSwitcher_Button";
  button.innerHTML = '<img src="/mock-photo.svg?current">';
  const state = window.__cwState = {
    multiAccount: { userIds: ["42", "43"] },
    entities: { users: { entities: {
      42: { profile_image_url_https: "/mock-photo.svg?alt" },
      99: { profile_image_url_https: "/mock-photo.svg?other" },
    } } },
  };
  button.__reactFiber$mock = { return: { memoizedProps: { users: state.entities.users.entities, store: { getState: () => state } } } };
  document.querySelector("header").append(button);
});
await p.waitForFunction(() => localStorage.getItem("xm-avatars")?.includes("?alt"), null, { timeout: 4000 });
await p.evaluate(() => {
  window.__cwState.entities.users.entities[43] = { profile_image_url_https: "/mock-photo.svg?alt2" };
});
await p.waitForFunction(() => localStorage.getItem("xm-avatars")?.includes("?alt2"), null, { timeout: 4000 });
await p.evaluate(() => window.__restoreQS?.());
const switcher = await p.evaluate(async () => {
  const menu = document.createElement("div");
  menu.dataset.testid = "AccountSwitcher_Container";
  menu.innerHTML = '<div data-testid="UserAvatar-Container-me"><img src="/mock-photo.svg" loading="lazy" decoding="async"></div>';
  document.body.append(menu);
  await Promise.resolve();
  const img = menu.querySelector("img");
  const urls = JSON.parse(localStorage.getItem("xm-avatars"));
  menu.remove();
  document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]').remove();
  return { loading: img.loading, decoding: img.decoding, urls };
});
check("the switcher warms only account ids and learns avatars on open", switcher.loading === "eager" && switcher.decoding === "sync" &&
  switcher.urls.includes("https://x.com/mock-photo.svg") && !switcher.urls.some((url) => url.endsWith("?other")), switcher);

// ---- tab list ---------------------------------------------------------------------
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
const h1 = await p.locator("header h1").boundingBox();
check("the toggle sits exactly on the logo", Math.abs(logo.x - h1.x) < 1 && Math.abs(logo.y - h1.y) < 1 && logo.width === h1.width, { logo, h1 });
const before = await p.evaluate(() => getComputedStyle(document.querySelector("#xm-nav-btn")).opacity);
await p.mouse.move(logo.x + 20, logo.y + 20);
await frames(p);
const hov = await p.evaluate(() => { const b = document.querySelector("#xm-nav-btn"); return { o: getComputedStyle(b).opacity, tip: b.dataset.tip, after: getComputedStyle(b, "::after").content }; });
check("the logo shows the chevron and a hint on hover", before === "0" && hov.o === "1" && hov.tip === "展开侧边栏" && hov.after.includes("展开"), hov);
await p.mouse.click(logo.x + 20, logo.y + 20);
await frames(p);
const openNav = await p.evaluate(() => ({ attr: document.documentElement.getAttribute("data-xm-nav"), rail: document.querySelector("header").offsetWidth, path: location.pathname, tip: document.querySelector("#xm-nav-btn").dataset.tip }));
check("clicking it expands the sidebar and doesn't navigate", openNav.attr === "open" && openNav.rail === 260 && openNav.path === "/home" && openNav.tip === "收起侧边栏", openNav);
await p.mouse.click(logo.x + 20, logo.y + 20);
await frames(p);
check("clicking again collapses it", await p.evaluate(() => document.querySelector("header").offsetWidth === 72 && !localStorage.getItem("xm-nav")));

// ---- side panel -------------------------------------------------------------------
check("idle client-web leaves the post frame unbuilt", !hits.includes("/settings/about") && !(await p.locator("#xm-post iframe").count()));
await p.route("**/settings/about", (route) => route.fulfill({
  contentType: "text/html", body: "<!doctype html><html data-app-version><main>Settings</main></html>",
}), { times: 1 });
check("a frame's own version selects x-web even under a client-web parent", await p.evaluate(async () => {
  const frame = document.createElement("iframe");
  frame.dataset.xmHref = frame.src = "/settings/about";
  const loaded = new Promise((resolve) => frame.onload = resolve);
  document.body.append(frame);
  await loaded;
  const win = frame.contentWindow;
  const direct = win.document.documentElement.dataset.xmUi === "x-web" && !!win.__xmCommon.timeline &&
    !!win.__xmFrameHistory && !win.__xmPanelEntry && !win.__xmWriteEntry;
  frame.remove();
  return direct;
}));
await p.evaluate(async () => { const reg = await navigator.serviceWorker.register("/sw.js"); await new Promise((r) => { const w = reg.installing || reg.waiting; if (!w) return r(); w.addEventListener("statechange", () => w.state === "activated" && r()); }); });
check("a service worker answers the listed routes, as on X", await p.evaluate(async () => { const f = document.createElement("iframe"); f.src = "/notifications"; await new Promise(r => { f.onload = r; document.body.append(f); }); let blocked = false; try { blocked = !f.contentDocument || f.contentDocument.body.textContent === ""; } catch { blocked = true; } f.remove(); return blocked; }));

await p.evaluate(() => window.scrollTo(0, 900));
await frames(p, 3);
const yBefore = await p.evaluate(() => window.scrollY);
await railLink("Notifications").click();
await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector("article")?.offsetWidth);
await p.waitForFunction(() => document.querySelector("#xm-panel").getBoundingClientRect().left === 72);
let s = await panelState();
check("a rail link opens the panel and the page stays on /home", s.open && s.path === "/home" && s.src === "/notifications" && s.rect[0] === 72 && s.rect[1] === 700 && s.active, s);
let f = frameOf("/notifications");
const inFrame = f && (await f.evaluate(() => ({ mark: document.documentElement.hasAttribute("data-xm-panel"), header: getComputedStyle(document.querySelector("header")).display, side: getComputedStyle(document.querySelector('[data-testid="sidebarColumn"]')).display, inFrame: window.__topOk, masonry: window.__xMasonry === undefined })));
check(SAFARI ? "the panel shows X's page through the written entry, despite X-Frame-Options: DENY" : "x.com can frame itself despite X-Frame-Options: DENY", !!f, p.frames().map((x) => x.url()));
if (SAFARI) await checkCsp(f, check);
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
const entryHits = hits.filter((u) => u === "/i/history").length;
check("the icon brings the same page back, not a reload", restored.kept === 42 && restored.y === 700 && entryHits === 1, { restored, entryHits });

// a page that reloads itself is refused by the service worker, then re-enters
await f.evaluate(() => location.reload()).catch(() => {});
await p.waitForFunction(() => {
  const d = document.querySelector("#xm-panel iframe[data-xm-shown]").contentDocument;
  return d?.documentElement?.hasAttribute("data-xm-panel") && !d.defaultView.__kept && d.location.pathname === "/notifications";
});
f = frameOf("/notifications");
const recovered = f && (await f.evaluate(() => ({ path: location.pathname, mark: document.documentElement.hasAttribute("data-xm-panel") })).catch(() => null));
check("a page that reloads itself recovers instead of staying refused", !!recovered && recovered.path === "/notifications" && recovered.mark && hits.filter((u) => u === "/i/history").length === 2, { recovered, frames: p.frames().map((x) => x.url()) });
const bad = await p.evaluate(async (entry) => { const f = document.createElement("iframe"); f.src = entry + "?xm-panel=" + encodeURIComponent("/\\\\evil.example/p"); document.body.append(f); await window.__until(() => f.contentWindow.__topOk); const out = { path: f.contentWindow.location.pathname, host: f.contentWindow.location.host, shim: f.contentWindow.history.back.toString().includes("go(-1)") }; f.remove(); return out; }, ENTRY);
check("a hostile address is ignored and the page still starts", bad.host === "x.com" && bad.shim, bad);
await railLink("Notifications").click();
await frames(p);
check("clicking the active icon closes it", !(await panelState()).open);
if (SAFARI) await checkWrittenEntry({ p, f, ext, check, hits, failEntry: value => entryFails = value });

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

// ---- X swaps a post for a small note ("not interested") ---------------------------------
const swap = await p.evaluate(async () => {
  const S = window.scroller;
  window.scrollTo(0, 0); await window.__frames(4);
  const victim = "tweet-1";
  const cell = S._cells.get(victim).getElement();
  const before = cell.style.translate;
  const col = before.split(" ")[0];
  const list = S.props.list.map((i) => (i.id === victim ? { id: "feedback-1" } : i));
  S.props = { ...S.props, list };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const note = S._cells.get("feedback-1")?.getElement();
  const out = { before, note: note && note.style.translate, placed: !!note && note.hasAttribute("data-xm-placed") };
  return { ...out, sameSlot: !!note && note.style.translate.split(" ")[0] === col && Math.abs(parseFloat(note.style.translate.split(" ")[1]) - parseFloat(before.split(" ")[1])) < 1 };
});
check("a post swapped for a small note keeps its place, and the column closes up", swap.placed && swap.sameSlot, swap);
const swapMix = await p.evaluate(async () => {
  const S = window.scroller;
  window.scrollTo(0, 0); await window.__frames(4);
  const byCol = {};
  for (const [id, c] of S._cells) { const e = c.getElement(); if (id.startsWith("tweet-") && e.hasAttribute("data-xm-placed")) { const [x, y] = e.style.translate.split(" ").map(parseFloat); (byCol[x] = byCol[x] || []).push({ id, y }); } }
  const col = Object.values(byCol).find((a) => a.length >= 4).sort((m, n) => m.y - n.y);
  const [A, B, C, D] = col.map((c) => c.id);
  S.props = { ...S.props, list: S.props.list.filter((i) => i.id !== A).map((i) => (i.id === C ? { id: "feedback-3" } : i)) };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const y = (id) => { const c = S._cells.get(id)?.getElement(); return c && c.hasAttribute("data-xm-placed") ? parseFloat(c.style.translate.split(" ")[1]) : null; };
  return { order: [y(B), y("feedback-3"), y(D)] };
});
check("a replacement stays between its neighbours even when others go too", swapMix.order.every((v) => v !== null) && swapMix.order[0] < swapMix.order[1] && swapMix.order[1] < swapMix.order[2], swapMix);
const topBatch = await p.evaluate(async () => {
  const S = window.scroller;
  window.scrollTo(0, 0); await window.__frames(4);
  const news = [9001, 9002, 9003, 9004].map((n) => ({ id: "tweet-" + n }));
  S.props = { ...S.props, list: [...news, ...S.props.list] };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const at = news.map((n) => S._cells.get(n.id)?.getElement()?.style.translate);
  return { at, cols: new Set(at.map((v) => v && v.split(" ")[0])).size, tops: at.map((v) => v && parseFloat(v.split(" ")[1])) };
});
check("new posts at the top spread across columns, in order", topBatch.cols >= 3 && topBatch.tops.every((t) => t !== null && t < 500), topBatch);
// X moves old posts to the end when more load, so new ones arrive ahead of them
const moved = await p.evaluate(async () => {
  const S = window.scroller;
  const list = S.props.list;
  const unplaced = list.filter((i) => !S._cells.has(i.id)).slice(-12);
  const placedHead = list.filter((i) => !unplaced.includes(i));
  const fresh = Array.from({ length: 24 }, (_, n) => ({ id: "tweet-" + (7000 + n) }));
  S.props = { ...S.props, list: [...placedHead.slice(0, placedHead.length - 8), ...fresh, ...placedHead.slice(placedHead.length - 8), ...unplaced] };
  S._scheduleCriticalUpdate();
  const doc = document.documentElement;
  const seenFresh = new Set();
  const placed = id => S._cells.get(id)?.getElement()?.hasAttribute("data-xm-placed");
  for (let i = 0; i < 60; i++) {
    window.scrollTo(0, doc.scrollHeight);
    await window.__frames(4);
    for (const f of fresh) if (placed(f.id)) seenFresh.add(f.id);
    if (seenFresh.size === fresh.length && placed(list.at(-1).id)) break;
  }
  const counts = {};
  for (const [id, c] of S._cells) { const e = c.getElement(); if (e.hasAttribute("data-xm-placed")) { const x = e.style.translate.split(" ")[0]; counts[x] = (counts[x] || 0) + 1; } }
  const placedFresh = fresh.filter((f) => S._cells.get(f.id)?.getElement()?.hasAttribute("data-xm-placed")).length;
  const bottoms = {};
  for (const [id, c] of S._cells) { const e = c.getElement(); if (e.hasAttribute("data-xm-placed")) { const [x, y] = e.style.translate.split(" ").map(parseFloat); bottoms[x] = Math.max(bottoms[x] || 0, y + e.offsetHeight); } }
  const vals = Object.values(bottoms);
  window.scrollTo(0, 0); await window.__frames(5);
  return { counts, spread: Math.max(...vals) - Math.min(...vals), cols: vals.length, freshPlaced: seenFresh.size };
});
check("new posts landing ahead of moved ones still balance the columns", moved.cols === 4 && moved.spread < 700, moved);
check("and none of them gets left behind", moved.freshPlaced === 24, moved.freshPlaced);
const twoInGap = await p.evaluate(async () => {
  const S = window.scroller;
  window.scrollTo(0, 0); await window.__frames(4);
  const byCol = {};
  for (const [id, c] of S._cells) { const e = c.getElement(); if (id.startsWith("tweet-") && e.hasAttribute("data-xm-placed") && !e.getAttribute("data-xm-join")) { const [x, y] = e.style.translate.split(" ").map(parseFloat); (byCol[x] = byCol[x] || []).push({ id, y }); } }
  const col = Object.values(byCol).find((a) => a.length >= 4).sort((m, n) => m.y - n.y);
  const [A, B, C, D] = col.map((c) => c.id);
  S.props = { ...S.props, list: S.props.list.map((i) => (i.id === B ? { id: "feedback-5" } : i.id === C ? { id: "feedback-6" } : i)) };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const y = (id) => { const c = S._cells.get(id)?.getElement(); return c && c.hasAttribute("data-xm-placed") ? parseFloat(c.style.translate.split(" ")[1]) : null; };
  return { ys: [y(A), y("feedback-5"), y("feedback-6"), y(D)] };
});
check("two replacements in one gap keep their order", twoInGap.ys.every((v) => v !== null) && twoInGap.ys[0] < twoInGap.ys[1] && twoInGap.ys[1] < twoInGap.ys[2] && twoInGap.ys[2] < twoInGap.ys[3], twoInGap);
const crossed = await p.evaluate(async () => {
  const S = window.scroller;
  const conv1 = [{ id: "impressionPlaceholder-home-conversation-6003" }, { id: "tweet-6001" }, { id: "impressionPlaceholder-home-conversation-6005" }, { id: "tweet-6004" }, { id: "tweet-6005" }, { id: "tweet-6003" }];
  S.props = { ...S.props, list: [...S.props.list, ...conv1] };
  S._scheduleCriticalUpdate();
  const doc = document.documentElement;
  for (let i = 0; i < 40; i++) { window.scrollTo(0, doc.scrollHeight); await window.__frames(4); if (S._cells.get("tweet-6003")?.getElement()?.hasAttribute("data-xm-placed")) break; }
  await window.__frames(4);
  const j = (id) => { const c = S._cells.get(id)?.getElement(); return c ? c.getAttribute("data-xm-join") : "unmounted"; };
  const out = { a: j("tweet-6001"), inner1: j("tweet-6004"), inner2: j("tweet-6005"), tail: j("tweet-6003") };
  window.scrollTo(0, 0); await window.__frames(4);
  return out;
});
check("a conversation's range doesn't swallow another one", !crossed.a && !crossed.tail && crossed.inner1 === "next" && crossed.inner2 === "prev", crossed);
const noTail = await p.evaluate(async () => {
  const S = window.scroller;
  const after = S.props.list.findIndex((i) => i.id === "tweet-5");
  S.props = { ...S.props, list: [...S.props.list, { id: "impressionPlaceholder-home-conversation-77777" }, { id: "tweet-8001" }, { id: "tweet-8002" }] };
  S._scheduleCriticalUpdate();
  const b = document.documentElement;
  for (let i = 0; i < 30; i++) { window.scrollTo(0, b.scrollHeight); await window.__frames(4); const c = S._cells.get("tweet-8002")?.getElement(); if (c && c.hasAttribute("data-xm-placed")) break; }
  await window.__frames(4);
  const j = (id) => { const c = S._cells.get(id)?.getElement(); return c ? c.getAttribute("data-xm-join") : "unmounted"; };
  const out = { a: j("tweet-8001"), b: j("tweet-8002"), after };
  window.scrollTo(0, 0); await window.__frames(4);
  return out;
});
check("a conversation marker naming a post that isn't there joins nothing", !noTail.a && !noTail.b, noTail);

// ---- what isn't a post stays out of the feed --------------------------------------
const filtered = await p.evaluate(async () => {
  const S = window.scroller;
  const tweet = (id, content = { promotedMetadata: null }) => ({ id, data: { type: "tweet", content } });
  const junk = [
    { id: "promoted-tweet-9100-5535a724dee09493", data: { type: "tweet", content: { promotedMetadata: { advertiser: "a" } } } },
    { id: "tweet-9101", data: { type: "tweet", content: { promotedMetadata: { advertiser: "a" } } } },
    { id: "header-who-to-follow-1234567890123", data: { type: "ui_moduleHeader" } },
    { id: "who-to-follow-1234567890123-user-1", data: { type: "user", content: {} } },
    { id: "footer-who-to-follow-1234567890123", data: { type: "ui_moduleFooter" } },
    { id: "$divider-bottom-who-to-follow-1234567890123" },
    { id: "trends-1234567890123-trend-1", data: { type: "trend", content: {} } },
    { id: "something-new-1234567890123", data: { type: "someFutureModule", content: {} } },
  ];
  const incoming = [...S.props.list, ...junk.slice(0, 4), tweet("tweet-9102"), ...junk.slice(4), { id: "feedback-9" }, tweet("tweet-9103")];
  S.props = { ...S.props, list: incoming };
  S._scheduleCriticalUpdate();
  const b = document.documentElement;
  const mounted = new Set();
  for (let i = 0; i < 40; i++) {
    window.scrollTo(0, b.scrollHeight);
    await window.__frames(4);
    for (const id of S._cells.keys()) mounted.add(id);
    if (S._cells.get("tweet-9103")?.getElement()?.hasAttribute("data-xm-placed")) break;
  }
  await window.__frames(4);
  const ids = S.props.list.map((i) => i.id);
  const out = { inList: junk.filter((j) => ids.includes(j.id)).map((j) => j.id), mounted: junk.filter((j) => mounted.has(j.id)).map((j) => j.id), kept: ids.includes("tweet-9102") && ids.includes("tweet-9103") && ids.includes("feedback-9"), placed: !!S._cells.get("tweet-9103")?.getElement()?.hasAttribute("data-xm-placed") };
  window.scrollTo(0, 0); await window.__frames(4);
  return out;
});
check("ads and X's modules stay out of the list and are never mounted", filtered.inList.length === 0 && filtered.mounted.length === 0, filtered);
check("posts and untyped items around them stay and get placed", filtered.kept && filtered.placed, filtered);

// ---- a conversation's "show more replies" row -------------------------------------
const gapRow = await p.evaluate(async () => {
  const S = window.scroller;
  const tweet = (id) => ({ id, data: { type: "tweet", content: { promotedMetadata: null } } });
  const gapId = "home-conversation-8103-gap-8101";
  S.props = { ...S.props, list: [...S.props.list, { id: "impressionPlaceholder-home-conversation-8103", data: { type: "ui_moduleImpressionPlaceholder", content: {} } }, tweet("tweet-8101"), { id: gapId, data: { type: "ui_conversationModuleGap", content: { allTweetIds: ["8101", "8102", "8103"], focalTweetId: "8101" } } }, tweet("tweet-8103")] };
  S._scheduleCriticalUpdate();
  const b = document.documentElement;
  const cell = (id) => S._cells.get(id)?.getElement();
  for (let i = 0; i < 40; i++) { window.scrollTo(0, b.scrollHeight); await window.__frames(4); if (cell("tweet-8103")?.hasAttribute("data-xm-placed")) break; }
  await window.__frames(4);
  const at = (id) => { const c = cell(id); const [x, y] = (c ? c.style.translate : "").split(" ").map(parseFloat); return { x, y, h: c && c.offsetHeight, join: c && c.getAttribute("data-xm-join") }; };
  return { head: at("tweet-8101"), gap: at(gapId), tail: at("tweet-8103") };
});
check("the row sits inside its conversation's card, not in a block of its own", gapRow.head.join === "next" && gapRow.gap.join === "prev next" && gapRow.tail.join === "prev" && gapRow.head.x === gapRow.gap.x && gapRow.gap.x === gapRow.tail.x && gapRow.gap.y === gapRow.head.y + gapRow.head.h && gapRow.tail.y === gapRow.gap.y + gapRow.gap.h, gapRow);
await p.locator('[data-xm-board] a[href="/i/status/8101"]').click();
await p.waitForFunction(() => document.querySelector("#xm-post iframe")?.contentWindow.location.pathname === "/i/status/8101");
const gapOpened = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), path: location.pathname, frame: document.querySelector("#xm-post iframe")?.contentWindow.location.pathname }));
check("clicking the row opens the post window and stays on the feed", gapOpened.open && gapOpened.path === "/home" && gapOpened.frame === "/i/status/8101", gapOpened);
await p.keyboard.press("Escape");
await p.evaluate(async () => { window.scrollTo(0, 0); await window.__frames(5); });
const swapDeep = await p.evaluate(async () => {
  const S = window.scroller;
  const target = Math.min(1500, document.documentElement.scrollHeight - innerHeight - 50);
  window.scrollTo(0, target); await window.__frames(5);
  const vis = [...S._cells.entries()].map(([id, c]) => [id, c.getElement()]).filter(([id, e]) => id.startsWith("tweet-") && e.hasAttribute("data-xm-placed") && e.getBoundingClientRect().top > 100 && e.getBoundingClientRect().bottom < innerHeight);
  if (!vis.length) return { before: "", note: "", placed: false, debug: { y: window.scrollY, target, doc: document.documentElement.scrollHeight, cells: S._cells.size, ids: [...S._cells.keys()].slice(0, 6), placed: document.querySelectorAll("[data-xm-placed]").length, rects: [...S._cells.values()].slice(0, 4).map((c) => { const e = c.getElement(); const r = e.getBoundingClientRect(); return [e.hasAttribute("data-xm-placed"), Math.round(r.top), Math.round(r.height), e.style.translate]; }), list: S.props.list.length } };
  const [victim, cell] = vis[1] || vis[0];
  const before = cell.style.translate;
  S.props = { ...S.props, list: S.props.list.map((i) => (i.id === victim ? { id: "feedback-2" } : i)) };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const note = S._cells.get("feedback-2")?.getElement();
  window.scrollTo(0, 0); await window.__frames(4);
  return { before, note: note && note.style.translate, placed: !!note && note.hasAttribute("data-xm-placed") };
});
check("further down the feed too", swapDeep.placed && !!swapDeep.note && swapDeep.note.split(" ")[0] === swapDeep.before.split(" ")[0] && Math.abs(parseFloat(swapDeep.note.split(" ")[1]) - parseFloat(swapDeep.before.split(" ")[1])) < 1, swapDeep);

// ---- a refresh at the top ----------------------------------------------------------------
// X numbers its entries, and a refresh at the top numbers its own above all it had. Some
// are posts it had already and sends again: those leave their old place in its list.
await p.evaluate(() => {
  const S = window.scroller;
  const cell = (id) => S._cells.get(id)?.getElement();
  window.__t = {
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    frames: (n) => new Promise((r) => { const tick = () => (n-- > 0 ? requestAnimationFrame(tick) : r()); tick(); }),
    cell,
    at: (id) => { const c = cell(id); return c && c.hasAttribute("data-xm-placed") ? c.style.translate.split(" ").map(parseFloat) : null; },
    last: 0,
    // Numbered highest first, all above anything numbered before.
    stamp(items) { return items.slice().reverse().map((item) => ({ ...item, sortIndex: String(2000000000000000000n + BigInt(++this.last)) })).reverse(); },
    // What X does once new posts are in its list: to the top, an update, then focus on the first post it has mounted.
    toNewest() { S._viewport.scrollToTop(); S.u(); },
    focusNewest() { for (const item of S.props.list) { const f = cell(item.id)?.querySelector("a, [tabindex='0']"); if (f) { f.scrollIntoView({ block: "nearest" }); f.focus(); return item.id; } } return null; },
    // In each column: the batch first, in X's order, then what was there.
    onTop(ids) { const cols = {}; for (const id of S._cells.keys()) { const a = this.at(id); if (a) (cols[a[0]] = cols[a[0]] || []).push({ y: a[1], k: ids.indexOf(id) }); } return Object.values(cols).every((c) => { c.sort((m, n) => m.y - n.y); const n = c.filter((e) => e.k >= 0).length; return c.slice(0, n).every((e, i) => e.k >= 0 && (!i || e.k > c[i - 1].k)); }); },
  };
});
const refresh = await p.evaluate(async () => {
  const T = window.__t, S = window.scroller;
  window.scrollTo(0, 0); await window.__frames(4);
  S.props = { ...S.props, list: T.stamp([...S.props.list, { id: "tweet-9301" }, { id: "tweet-9302" }]) };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const alone = [...S._cells.keys()].filter((id) => id.startsWith("tweet-") && T.at(id) && !T.cell(id).getAttribute("data-xm-join"));
  const again = alone.find((id) => T.at(id)[1] > 100 && T.at(id)[1] < 600); // on the board, in the middle of a column
  const heads = alone.filter((id) => T.at(id)[1] === 12);
  const pick = (id) => S.props.list.find((i) => i.id === id);
  const fresh = [9201, 9202, 9203, 9204, 9205, 9206].map((n) => ({ id: "tweet-" + n }));
  // tweet-9301 is known and never was on the board; the conversation with its "show more
  // replies" row is on it, far down
  const gapId = "home-conversation-8103-gap-8101";
  const conv = ["impressionPlaceholder-home-conversation-8103", "tweet-8101", gapId, "tweet-8103"].map(pick);
  const batch = T.stamp([fresh[0], fresh[1], pick(again), fresh[2], pick("tweet-9301"), ...conv, fresh[3], fresh[4], fresh[5]]);
  const ids = batch.map((i) => i.id);
  const cards = ids.filter((id) => !id.startsWith("impressionPlaceholder"));
  S.props = { ...S.props, list: [...batch, ...S.props.list.filter((i) => !ids.includes(i.id))] };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const pos = cards.map((id) => T.at(id));
  const part = (id) => { const a = T.at(id); return a && { x: a[0], y: a[1], h: T.cell(id).offsetHeight, join: T.cell(id).getAttribute("data-xm-join") }; };
  const [head, gap, tail] = ["tweet-8101", gapId, "tweet-8103"].map(part);
  const together = !!head && !!gap && !!tail && head.x === gap.x && gap.x === tail.x && gap.y === head.y + head.h && tail.y === gap.y + gap.h && head.join === "next" && gap.join === "prev next" && tail.join === "prev";
  return { again, pos, together, conv: [head, gap, tail], onTop: T.onTop(cards), cols: new Set(pos.map((a) => a && a[0])).size, heads: heads.length, headsBelow: heads.every((id) => (T.at(id) || [0, 0])[1] > 12), y: window.scrollY };
});
check("a refresh at the top goes first as a whole, across the columns, posts X sent again included", !!refresh.again && refresh.pos.every(Boolean) && refresh.onTop && refresh.cols === 4 && refresh.pos[0][0] === 12 && refresh.pos[0][1] === 12 && refresh.heads >= 3 && refresh.headsBelow && refresh.y === 0, refresh);
check("a conversation X sent again comes back as one card", refresh.together, refresh.conv);

// X's "show N posts" bar heads the list with no height, and only gets one if it stays mounted
const bar = await p.evaluate(async () => {
  const T = window.__t, S = window.scroller;
  const grow = (h) => { window.__barH = h; const e = document.getElementById("mock-bar"); if (e) e.style.height = h + "px"; S._scheduleCriticalUpdate(); };
  const head = [...S._cells.keys()].find((id) => { const a = T.at(id); return a && a[0] === 12 && a[1] === 12; });
  window.__barH = 0;
  S.props = { ...S.props, list: [{ id: "newEntriesItem", sortIndex: "-1", data: { type: "newEntries", content: { count: 4 } } }, ...S.props.list] };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const hidden = { mounted: !!T.cell("newEntriesItem"), head: T.at(head) };
  grow(48); await window.__frames(5);
  const shown = { at: T.at("newEntriesItem"), head: T.at(head) };
  window.scrollTo(0, 3000); await window.__frames(5);
  const away = !!T.cell("newEntriesItem");
  window.scrollTo(0, 0); await window.__frames(5);
  return { hidden, shown, away, back: T.at("newEntriesItem"), y: window.scrollY };
});
check("X's bar for new posts stays mounted with no height, and heads the first column once it shows", bar.hidden.mounted && bar.hidden.head[1] === 12 && !!bar.shown.at && bar.shown.at[0] === 12 && bar.shown.at[1] === 12 && bar.shown.head[1] === 72 && !bar.away && !!bar.back && bar.back[1] === 12, bar);
// dealt again while X keeps the bar empty, it takes no room: the first post still leads
await p.evaluate(async () => { window.__barH = 0; document.getElementById("mock-bar").style.height = "0px"; window.scroller._scheduleCriticalUpdate(); });
await p.waitForFunction(() => performance.now() - document.querySelector("#mock-bar").parentElement.__xmEmptySince >= 500);
await p.keyboard.press("Alt+Minus");
await frames(p, 4);
await p.keyboard.press("Alt+Digit0");
await frames(p, 4);
const dealt = await p.evaluate(() => { const T = window.__t; const first = window.scroller.props.list.find((i) => i.id.startsWith("tweet-")); return { first: T.at(first.id), bar: T.at("newEntriesItem"), cols: new Set([...document.querySelectorAll("[data-xm-placed]")].map((c) => c.style.translate.split(" ")[0])).size }; });
check("dealt again with the bar still empty, the first post heads the first column", !!dealt.first && dealt.first[0] === 12 && dealt.first[1] === 12 && !!dealt.bar && dealt.cols === 4, dealt);
// a list without X's numbers still gets its new posts spread out, the bar's going aside
const plain = await p.evaluate(async () => {
  const T = window.__t, S = window.scroller;
  const news = [9451, 9452, 9453, 9454].map((n) => ({ id: "tweet-" + n }));
  S.props = { ...S.props, list: [...news, ...S.props.list.filter((i) => i.id !== "newEntriesItem")] };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const pos = news.map((n) => T.at(n.id));
  return { pos, cols: new Set(pos.map((a) => a && a[0])).size, bar: !!T.cell("newEntriesItem") };
});
check("the bar going isn't taken for a card being replaced", plain.pos.every(Boolean) && plain.cols === 4 && plain.pos[0][0] === 12 && plain.pos[0][1] === 12 && !plain.bar, plain);
// a click on the bar: the held posts join the list, the bar goes, and X scrolls to the first
// post it has mounted and focuses it, a frame or two later when the page is busy
const reveal = await p.evaluate(async () => {
  const T = window.__t, S = window.scroller;
  window.__barH = 48;
  S.props = { ...S.props, list: [{ id: "newEntriesItem", sortIndex: "-1", data: { type: "newEntries", content: { count: 12 } } }, ...S.props.list] };
  S._scheduleCriticalUpdate(); await window.__frames(5);
  const batch = T.stamp(Array.from({ length: 12 }, (_, n) => ({ id: "tweet-" + (9401 + n) })));
  const ids = batch.map((i) => i.id);
  S.props = { ...S.props, list: [...batch, ...S.props.list.filter((i) => i.id !== "newEntriesItem")] };
  T.toNewest();
  await T.frames(2);
  const focused = T.focusNewest();
  const yAfterFocus = window.scrollY;
  await window.__frames(5);
  const pos = ids.map((id) => T.at(id));
  return { focused, yAfterFocus, y: window.scrollY, pos: pos.slice(0, 4), placed: pos.filter(Boolean).length, onTop: T.onTop(ids), cols: new Set(pos.map((a) => a && a[0])).size };
});
check("shown from the bar, the new posts take the top of every column", reveal.placed === 12 && reveal.onTop && reveal.cols === 4 && reveal.pos[0][0] === 12 && reveal.pos[0][1] === 12, reveal);
check("X focusing its newest post, placed or not, leaves the view at the top", reveal.focused === "tweet-9401" && reveal.yAfterFocus === 0 && reveal.y === 0, { focused: reveal.focused, yAfterFocus: reveal.yAfterFocus, y: reveal.y });
// the same from far down: "." or Home shows what's held and goes to the top in one go, and
// X's update right then goes by whatever range it's given
const fromBelow = await p.evaluate(async () => {
  const T = window.__t, S = window.scroller;
  window.scrollTo(0, 3000); await window.__frames(5);
  const batch = T.stamp([9501, 9502, 9503, 9504, 9505].map((n) => ({ id: "tweet-" + n })));
  S.props = { ...S.props, list: [...batch, ...S.props.list] };
  T.toNewest();
  await T.sleep(0);
  const focused = T.focusNewest();
  const yAfterFocus = window.scrollY;
  await window.__frames(5);
  const pos = batch.map((i) => T.at(i.id));
  return { focused, yAfterFocus, y: window.scrollY, pos };
});
check("from far down too: the top of the list is what X has mounted when it looks", fromBelow.focused === "tweet-9501" && fromBelow.yAfterFocus === 0 && fromBelow.y === 0 && fromBelow.pos.every((a) => a && a[1] < 700), fromBelow);
// the first of a batch can be a post X sends again that is mounted further down: X looks
// for it at once, before any frame has moved it
const sentAgain = await p.evaluate(async () => {
  const T = window.__t, S = window.scroller;
  window.scrollTo(0, 0); await window.__frames(5);
  const again = [...S._cells.keys()].find((id) => { const a = T.at(id); return id.startsWith("tweet-") && a && a[1] > innerHeight + 150 && !T.cell(id).getAttribute("data-xm-join"); });
  const was = T.at(again);
  const batch = T.stamp([S.props.list.find((i) => i.id === again), { id: "tweet-9551" }, { id: "tweet-9552" }]);
  S.props = { ...S.props, list: [...batch, ...S.props.list.filter((i) => i.id !== again)] };
  T.toNewest();
  const focused = T.focusNewest();
  const yAfterFocus = window.scrollY;
  await window.__frames(5);
  return { again, was, focused, yAfterFocus, y: window.scrollY, now: T.at(again) };
});
check("a post X sends again at the head of a batch isn't looked for where it was", !!sentAgain.again && sentAgain.focused === sentAgain.again && sentAgain.yAfterFocus === 0 && sentAgain.y === 0 && !!sentAgain.now && sentAgain.now[0] === 12 && sentAgain.now[1] === 12, sentAgain);
// whatever else X scrolls to right after going to the top, the view stays there, until the user moves it
const held0 = await p.evaluate(async () => {
  const T = window.__t, S = window.scroller;
  window.scrollTo(0, 2000); await window.__frames(5);
  S._viewport.scrollToTop();
  await T.frames(1);
  window.scrollTo(0, 1500);
  await window.__frames(4);
  const kept = window.scrollY;
  S._viewport.scrollToTop();
  return { kept };
});
await p.mouse.move(800, 500);
await p.mouse.wheel(0, 600);
await frames(p, 4);
const wheeled = await p.evaluate(() => window.scrollY);
check("the view is kept at the top for a moment after X sends it there, and the wheel takes it back", held0.kept === 0 && wheeled > 300, { kept: held0.kept, wheeled });
await p.evaluate(async () => { window.scrollTo(0, 0); await window.__frames(5); });

// ---- post window ---------------------------------------------------------------------
const panelBlur = await p.evaluate(() => getComputedStyle(document.querySelector("#xm-panel-scrim")).backdropFilter);
check("the panel blurs the feed behind it", panelBlur.includes("blur"), panelBlur);
const card = p.locator('[data-xm-placed] [data-testid="tweetText"]').first();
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
const entryBefore = hits.filter((u) => u === "/i/history").length;
await p.locator('[data-xm-placed] [data-testid="tweetText"]').nth(2).click();
await p.waitForFunction(() => {
  const f = document.querySelector("#xm-post iframe");
  return f.contentWindow.location.pathname === f.dataset.xmHref && !document.documentElement.hasAttribute("data-xm-post-loading");
});
ps = await postState();
const framePath = await p.frames().find((x) => x.name() === "xm-post").evaluate(() => location.pathname);
check("the next post reuses the window, without loading a page", ps.open && ps.frameHref !== statusHref && framePath === ps.frameHref && hits.filter((u) => u === "/i/history").length === entryBefore, { ps, framePath, entryBefore });

// ---- two panes, ready signal, and leaving the post inside the window ------------------
const loadingCleared = async () => {
  const start = Date.now();
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-loading"), null, { timeout: 6000 });
  return Date.now() - start;
};
const panes = () => postFrameOf().evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width)]; }; return { on: document.documentElement.hasAttribute("data-xm-post"), w: innerWidth, focal: r("[data-xm-focal]"), actions: r("[data-xm-actions]"), composer: r("[data-xm-composer]"), pc: r('[data-testid="primaryColumn"]'), sort: r("[data-xm-sort]"), sortHasButton: !!document.querySelector("[data-xm-sort] #sort"), bottoms: ["[data-xm-focal]", "[data-xm-actions]", "[data-xm-composer]"].map((s) => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().bottom) : null; }), h: innerHeight, path: location.pathname }; });
await frames(p, 3);
let pn = await panes();
const split = Math.round(pn.w * 0.666);
check("the post is on the left with actions and reply box pinned below, replies on the right", pn.on && pn.focal[0] === 0 && pn.focal[1] === 0 && pn.focal[2] === split && pn.actions[0] === 0 && pn.composer[0] === 0 && pn.bottoms[0] === pn.actions[1] && pn.bottoms[1] === pn.composer[1] && pn.bottoms[2] === pn.h && pn.pc[0] === split, pn);
check("the sort button heads the right pane", pn.sortHasButton && pn.sort && pn.sort[0] === split && pn.sort[1] === 0, pn.sort);
const sortFollows = await postFrameOf().evaluate(async () => { document.querySelector('[data-testid="primaryColumn"]').style.minHeight = "3000px"; window.scrollTo(0, 200); await window.__frames(5); const top = Math.round(document.querySelector("[data-xm-sort]").getBoundingClientRect().top); window.scrollTo(0, 0); await window.__frames(); document.querySelector('[data-testid="primaryColumn"]').style.minHeight = ""; return { top, back: Math.round(document.querySelector("[data-xm-sort]").getBoundingClientRect().top) }; });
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
await p.locator('[data-xm-placed] [data-testid="tweetText"]').nth(3).click();
const readyMs = await loadingCleared();
check("the window is ready as soon as the post is, not on the timeout", readyMs < 1500, readyMs);
const hrefShown = (await postState()).frameHref;
await postFrameOf().evaluate(() => { history.replaceState(null, "", "/someone"); dispatchEvent(new PopStateEvent("popstate", { state: null })); });
await frames(p);
pn = await panes();
check("leaving the post inside the window goes back to X's plain page", !pn.on && pn.focal === null && pn.path === "/someone", pn);
await p.keyboard.press("Escape");
await frames(p);
await p.locator(`[data-xm-placed] article:has(a[href="${hrefShown}"]) [data-testid="tweetText"]`).click();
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
    const cells = [...document.querySelectorAll("[data-xm-chain]")].map((c) => { const r = c.getBoundingClientRect(); return { text: c.textContent.slice(2, 12), top: Math.round(r.top), bottom: Math.round(r.bottom), left: r.left, width: Math.round(r.width) }; });
    const f = document.querySelector("[data-xm-focal]");
    const r = f && f.getBoundingClientRect();
    const a = document.querySelector("[data-xm-actions]").getBoundingClientRect();
    const reply = [...document.querySelectorAll('[data-testid="cellInnerDiv"]')].find((c) => !c.hasAttribute("data-xm-chain") && !c.hasAttribute("data-xm-focal"));
    const rr = reply && reply.getBoundingClientRect();
    return { cells, focal: f && f.textContent.slice(0, 9), focalTop: r && r.top, focalBottom: r && r.bottom, actionsTop: Math.round(a.top), split: Math.round(a.right), reply: rr && Math.round(rr.left), replyTop: rr && Math.round(rr.top), mid: document.documentElement.hasAttribute("data-xm-has-chain"), page: scrollY, path: location.pathname };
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

  // clicking a reply in the window: the same layout, one further down
  await postFrameOf().evaluate(() => { window.__chainDelay = 0; });
  await postFrameOf().locator('[data-testid="cellInnerDiv"]:not([data-xm-chain]):not([data-xm-focal]) p').first().click();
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
  // Bring the second post into view. Going all the way to the start puts
  // its text under the fixed action bar below the 700px first post.
  await p.mouse.move(400, 300);
  await p.mouse.wheel(0, -700);
  await frames(p, 3);
  await postFrameOf().locator("[data-xm-chain] p").nth(1).click();
  await frames(p);
  c = await pane();
  check("clicking a post above moves up to it, and the old one's cell goes back to the list", c.path === "/x/status/5002" && c.focal.startsWith("post 5002") && c.cells.length === 1, c);
  const released = await postFrameOf().evaluate(() => [...document.querySelectorAll('[data-testid="cellInnerDiv"]')].filter((e) => e.style.getPropertyValue("top") && !e.hasAttribute("data-xm-chain") && !e.hasAttribute("data-xm-focal")).length);
  check("no cell keeps a position from the pane", released === 0, released);

  // with room for all of it, nothing moves up, and no space is left above it
  await postFrameOf().evaluate(() => { history.replaceState(null, "", "/x/status/5500"); dispatchEvent(new PopStateEvent("popstate", { state: null })); });
  await frames(p);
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
  await frameOf("/inkks").locator('article p[data-testid="tweetText"]').click();
  await p.waitForFunction(() => document.querySelector("#xm-post iframe").contentDocument?.querySelectorAll("[data-xm-chain]").length === 2);
  const over = await p.evaluate(() => ({ post: document.documentElement.hasAttribute("data-xm-post-open"), panel: document.documentElement.hasAttribute("data-xm-panel-open"), frame: document.querySelector("#xm-post iframe").contentWindow.location.pathname }));
  check("a post clicked in the side panel opens in the post window, with its conversation", over.post && over.panel && over.frame === "/z/status/5003", over);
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
  const quote = p.locator('[data-xm-placed] [data-testid="quote"]').first();
  await quote.scrollIntoViewIfNeeded();
  await quote.locator("time").click();
  await frames(p, 4);
  const quoted = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), path: location.pathname, frame: document.querySelector("#xm-post iframe").dataset.xmHref, left: window.__quoteLeft || 0 }));
  check("clicking a quoted post opens it in the post window, and X doesn't go there", quoted.open && quoted.path === "/home" && /^\/quoted\/status\/7\d+$/.test(quoted.frame) && quoted.left === 0, quoted);
  await p.keyboard.press("Escape");
  await frames(p);
  await quote.locator('[data-testid="tweetPhoto"]').click();
  await frames(p);
  const photo = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), left: window.__quoteLeft || 0 }));
  check("a photo in a quoted post is still X's to open", !photo.open && photo.left === 1, photo);
  await p.locator('[data-xm-placed] [data-testid="tweetText"]').nth(3).click();
  await frames(p, 3);
}
await p.keyboard.press("Escape");
await frames(p);
check("Esc closes it", !(await postState()).open);
// a post window whose page never arrived loads again, even for the same post
await p.evaluate(() => document.querySelector("#xm-post iframe").contentDocument.documentElement.removeAttribute("data-xm-panel"));
const lostFrom = hits.length;
await p.locator('[data-xm-placed] [data-testid="tweetText"]').nth(3).click();
await p.waitForFunction(() => document.documentElement.matches("[data-xm-post-open]:not([data-xm-post-loading])"));
const lostBack = await p.evaluate(() => document.querySelector("#xm-post iframe").contentDocument.documentElement.hasAttribute("data-xm-panel"));
check("reopening the same post after its page was lost loads it again", lostBack && hits.slice(lostFrom).includes("/i/history"), { lostBack, hits: hits.slice(lostFrom) });
await p.keyboard.press("Escape");
await frames(p);
const newTabsBefore = ctx.pages().length;
await p.locator('[data-xm-placed] [data-testid="tweetText"]').first().click({ modifiers: [NEW_TAB_KEY] });
await frames(p);
check("Cmd-click doesn't open the window", !(await postState()).open);
for (const extra of ctx.pages().slice(newTabsBefore)) await extra.close();
await p.locator('[data-xm-placed] [data-testid="like"]').first().click();
await frames(p);
check("buttons on a card don't open it", !(await postState()).open);

// ---- feed scroll lock while an overlay is open ----------------------------------------
{
  await p.evaluate(() => window.scrollTo(0, 1200));
  await frames(p, 4);
  const yLocked = await p.evaluate(() => window.scrollY);
  // Text selection inside a card still prevents opening the post window.
  const sel = await p.evaluate(() => {
    const pEl = [...document.querySelectorAll('[data-xm-placed] [data-testid="tweetText"]')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 80; });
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
    const pEl = [...document.querySelectorAll('[data-xm-placed] [data-testid="tweetText"]')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 80; });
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
    const pEl = [...document.querySelectorAll('[data-xm-placed] [data-testid="tweetText"]')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 80; });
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
    let layers = document.getElementById("layers");
    if (!layers) {
      layers = document.createElement("div");
      layers.id = "layers";
      layers.style.cssText = "position:fixed;inset:0;z-index:1;pointer-events:none";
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
    const photo = document.createElement("div");
    photo.id = "native-card-photo";
    photo.dataset.testid = "tweetPhoto";
    photo.style.cssText = "height:18px;background:#444;cursor:pointer";
    photo.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      history.pushState(null, "", "/x/status/42/photo/1");
      layers.style.pointerEvents = "auto";
      layers.innerHTML = '<div role="dialog" style="position:fixed;inset:0;background:rgba(0,0,0,.9);display:flex"><div data-testid="tweetPhoto" id="native-photo" style="width:60%;height:100%">big photo</div><div style="width:40%;padding:20px"><article data-testid="tweet" id="native-reply"><a href="/replyuser/status/5002" role="link"><time>1h</time></a><p data-testid="tweetText">reply inside media viewer</p><button data-testid="like" id="native-like">like</button><div data-testid="tweetPhoto" id="native-reply-photo" style="height:16px;background:#666"></div></article><a href="/i/status/5003" id="native-more">show more replies</a></div></div>';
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
  const viewerOpen = await p.evaluate(() => ({ path: location.pathname, on: document.documentElement.hasAttribute("data-xm-on"), post: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#layers [role="dialog"]') }));
  check("clicking a card photo opens X's native media viewer and keeps the board active", viewerOpen.path === "/x/status/42/photo/1" && viewerOpen.on && !viewerOpen.post && viewerOpen.dialog, viewerOpen);

  await p.locator("#native-photo").click();
  await p.locator("#native-like").click();
  await p.locator("#native-reply-photo").click();
  await frames(p);
  const nonPostClicks = await p.evaluate(() => ({ post: document.documentElement.hasAttribute("data-xm-post-open"), path: location.pathname, controls: window.__mediaControlClicks }));
  check("clicking photos or buttons inside the native media viewer isn't intercepted", !nonPostClicks.post && nonPostClicks.path === "/x/status/42/photo/1" && nonPostClicks.controls === 3, nonPostClicks);

  await p.locator('#native-reply [data-testid="tweetText"]').click();
  await frames(p, 4);
  const replyOpened = await p.evaluate(() => ({
    open: document.documentElement.hasAttribute("data-xm-post-open"),
    path: location.pathname,
    on: document.documentElement.hasAttribute("data-xm-on"),
    left: window.__mediaNavLeft,
    href: document.querySelector("#xm-post iframe")?.dataset.xmHref,
    dialog: !!document.querySelector('#layers [role="dialog"]'),
    above: Number(getComputedStyle(document.querySelector("#xm-post")).zIndex) > Number(getComputedStyle(document.querySelector("#layers")).zIndex),
  }));
  check("clicking a reply inside the native media viewer opens it in the post window above the viewer", replyOpened.open && replyOpened.path === "/x/status/42/photo/1" && replyOpened.on && replyOpened.left === 0 && replyOpened.href === "/replyuser/status/5002" && replyOpened.dialog && replyOpened.above, replyOpened);

  // Escape with focus on top window closes the post window first, leaving the native photo viewer open.
  await p.keyboard.press("Escape");
  await frames(p);
  const afterEsc1 = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#layers [role="dialog"]'), path: location.pathname }));
  check("Esc on top window closes the post window first and keeps the native photo viewer open", !afterEsc1.open && afterEsc1.dialog && afterEsc1.path === "/x/status/42/photo/1", afterEsc1);

  // Clicking "show more replies" inside the dialog opens it too, and Esc from inside the iframe closes only the post window.
  await p.locator("#native-more").click();
  await frames(p, 4);
  await postFrameOf().locator("[data-xm-focal]").click({ position: { x: 5, y: 5 } });
  await p.keyboard.press("Escape");
  await frames(p);
  const afterEscIframe = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#layers [role="dialog"]'), path: location.pathname }));
  check("Esc from inside the post iframe also leaves the native photo viewer intact", !afterEscIframe.open && afterEscIframe.dialog && afterEscIframe.path === "/x/status/42/photo/1", afterEscIframe);

  // Second Escape closes the native photo viewer back to /home.
  await p.keyboard.press("Escape");
  await frames(p);
  const afterEsc2 = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#layers [role="dialog"]'), path: location.pathname, on: document.documentElement.hasAttribute("data-xm-on") }));
  check("a second Esc closes the native photo viewer back to the feed", !afterEsc2.open && !afterEsc2.dialog && afterEsc2.path === "/home" && afterEsc2.on, afterEsc2);

  // Browser Back from a post opened over the native photo viewer unwinds cleanly back to a scrollable feed.
  await p.locator("#native-card-photo").click();
  await frames(p);
  await p.locator('#native-reply [data-testid="tweetText"]').click();
  await frames(p, 4);
  await p.goBack({ waitUntil: "commit" });
  await frames(p, 3);
  const afterBack1 = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#layers [role="dialog"]'), path: location.pathname }));
  check("first browser Back closes the post window while leaving the native photo viewer open", !afterBack1.open && afterBack1.dialog && afterBack1.path === "/x/status/42/photo/1", afterBack1);
  await p.goBack({ waitUntil: "commit" });
  await frames(p, 3);
  const afterBack2 = await p.evaluate(() => ({ open: document.documentElement.hasAttribute("data-xm-post-open"), dialog: !!document.querySelector('#layers [role="dialog"]'), path: location.pathname, on: document.documentElement.hasAttribute("data-xm-on"), y: window.scrollY }));
  await p.mouse.move(800, 400);
  await p.mouse.wheel(0, 400);
  await frames(p, 3);
  const yAfterBackScroll = await p.evaluate(() => window.scrollY);
  check("second browser Back returns to /home and the feed scrolls normally afterwards", !afterBack2.open && !afterBack2.dialog && afterBack2.path === "/home" && afterBack2.on && yAfterBackScroll > afterBack2.y + 200, { afterBack2, yAfterBackScroll });

  await p.evaluate(() => {
    removeEventListener("keydown", window.__mediaEsc);
    removeEventListener("popstate", window.__mediaPop);
    document.getElementById("native-card-photo")?.remove();
    document.getElementById("layers")?.remove();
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
    const layers = document.getElementById("layers");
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
      hitInLayers: !!(hit && hit.closest("#layers")),
      focalMoved: focal.getBoundingClientRect().top !== beforeTop,
    };
  });
  check("clicking a photo inside the post window expands it to full viewport", fullFocal.open && fullFocal.media && fullFocal.left === 0 && fullFocal.top === 0 && fullFocal.width === fullFocal.vw && fullFocal.height === fullFocal.ih && fullFocal.radius === "0px" && floatBox.width < fullFocal.vw, { floatBox, fullFocal });
  check("fullscreen media places #layers above the pinned action bar, hides underlying panes, and blocks background pane wheel", layerCheck.mediaAttr && !layerCheck.pendingAttr && layerCheck.focalVis === "hidden" && layerCheck.layersZ > layerCheck.actionsZ && layerCheck.hitInLayers && !layerCheck.focalMoved, layerCheck);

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
    const layers = document.getElementById("layers");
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
    layers.innerHTML = '<div role="dialog" style="position:fixed;inset:0;background:rgba(0,0,0,.9)"><div data-testid="swipe-to-dismiss"></div><div data-testid="UserAvatar-Container-me"><img src="/mock-photo.svg" style="width:40px;height:40px"></div><article data-testid="tweet"><video style="width:120px;height:80px"></video></article></div>';
    const dialog = layers.querySelector('[role="dialog"]');
    await window.__frames();
    const whileEmptyStage = {
      pending: root.hasAttribute("data-xm-media-pending"),
      opacity: getComputedStyle(dialog).opacity,
    };

    dialog.querySelector('[data-testid="swipe-to-dismiss"]').innerHTML = '<div id="staged-box" style="width:0px;height:0px;overflow:hidden"><img id="staged-img" src="/mock-photo.svg" style="width:100%;height:100%"></div>';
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

  // Reloading or recovering the post frame onto a normal post while in fullscreen media clears data-xm-post-media.
  await postFrameOf().evaluate(() => { window.__mediaObs.disconnect(); });
  await postFrameOf().locator(".focal-photo").click();
  await frames(p);
  await postFrameOf().evaluate((entry) => location.replace(`${entry}?xm-panel=${encodeURIComponent("/x/status/5004")}`), ENTRY).catch(() => {});
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-media") &&
    document.querySelector("#xm-post iframe").contentDocument?.querySelector("[data-xm-focal]"));
  const afterDirectReload = await boxOf();
  const pathAfterDirect = await postFrameOf().evaluate(() => location.pathname);
  check("reloading the post frame to a normal post clears fullscreen media mode", afterDirectReload.open && !afterDirectReload.media && afterDirectReload.width === floatBox.width && pathAfterDirect === "/x/status/5004", { afterDirectReload, pathAfterDirect });

  await postFrameOf().locator(".focal-photo").click();
  await frames(p);
  // A refused navigation within the same five-second recovery window
  // intentionally stays refused. This check starts a separate recovery.
  await p.waitForFunction(() => {
    const frame = document.querySelector("#xm-post iframe");
    return !frame.__xmRetriedAt || performance.now() - frame.__xmRetriedAt >= 5000;
  }, null, { timeout: 6000 });
  await postFrameOf().evaluate(() => location.replace("/notifications")).catch(() => {});
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-media") &&
    document.querySelector("#xm-post iframe").contentDocument?.querySelector("[data-xm-focal]"));
  const afterRecoverReload = await boxOf();
  const pathAfterRecover = await postFrameOf().evaluate(() => location.pathname);
  check("recovering a refused post frame also clears fullscreen media mode", afterRecoverReload.open && !afterRecoverReload.media && afterRecoverReload.width === floatBox.width && pathAfterRecover === "/x/status/5004", { afterRecoverReload, pathAfterRecover });

  // Clicking a reply inside fullscreen media shrinks back and loads the reply as the new focal post.
  await postFrameOf().evaluate(() => { window.__chainDelay = 0; });
  await postFrameOf().locator(".quoted-photo").click();
  await frames(p);
  await postFrameOf().locator("#media-reply").click();
  await frames(p, 4);
  const afterMediaReply = await boxOf();
  const newFocal = await postFrameOf().evaluate(() => ({ on: document.documentElement.hasAttribute("data-xm-post"), media: document.documentElement.hasAttribute("data-xm-media"), path: location.pathname, text: document.querySelector("[data-xm-focal]")?.textContent.slice(0, 9) }));
  check("clicking a reply inside fullscreen media shrinks back and shows the reply as the focal post", afterMediaReply.open && !afterMediaReply.media && afterMediaReply.width === floatBox.width && newFocal.on && !newFocal.media && newFocal.path === "/x/status/5900" && newFocal.text.startsWith("post 5900"), { afterMediaReply, newFocal });

  await postFrameOf().evaluate(() => { delete window.__chainDelay; });
  await p.keyboard.press("Escape");
  await frames(p);
  await p.evaluate(() => window.scrollTo(0, 0));
  await frames(p, 3);
}

// ---- sideways flow --------------------------------------------------------------------
const flowBtnBox = await p.locator("#xm-flow-btn").boundingBox();
const grokBox = await p.locator('[data-testid="GrokDrawer"] button:not(#xm-flow-btn)').boundingBox();
const flowStyle = await p.evaluate(() => { const c = getComputedStyle(document.querySelector("#xm-flow-btn")); return { bg: c.backgroundColor, r: c.borderRadius, title: document.querySelector("#xm-flow-btn").title }; });
const flowHome = await p.evaluate(() => document.querySelector("#xm-flow-btn").parentElement.getAttribute("data-testid"));
check("the switch lives in X's own floating button container", flowHome === "GrokDrawer", flowHome);
check("the switch sits above Grok's button, same size and style", flowBtnBox.x === grokBox.x && flowBtnBox.width === grokBox.width && Math.round(flowBtnBox.y + flowBtnBox.height + 12) === Math.round(grokBox.y) && flowStyle.bg === "rgba(0, 0, 0, 0.65)" && flowStyle.r === "16px" && flowStyle.title === "切换到横向流", { flowBtnBox, grokBox, flowStyle });
await p.locator("#xm-flow-btn").click();
await frames(p, 4);
const flow = () => p.evaluate(() => { const b = document.querySelector("[data-xm-board]"); const cards = [...document.querySelectorAll("[data-xm-placed]")].map((c) => { const [x, y] = c.style.translate.split(" ").map(parseFloat); return { x, y, h: c.offsetHeight, w: c.offsetWidth }; }); return { attr: document.documentElement.getAttribute("data-xm-flow"), pos: getComputedStyle(b).position, sl: b.scrollLeft, sw: b.scrollWidth, cw: b.clientWidth, ch: b.clientHeight, docY: window.scrollY, doc: document.documentElement.scrollHeight, cells: b.children.length, cards, list: window.scroller.props.list.length, title: document.querySelector("#xm-flow-btn").title }; });
let fl = await flow();
const colXs = [...new Set(fl.cards.map((c) => c.x))].sort((a, b) => a - b);
const fits = fl.cards.every((c) => c.y + c.h <= fl.ch);
const overlaps = (() => { const byX = {}; for (const c of fl.cards) (byX[c.x] = byX[c.x] || []).push(c); return Object.values(byX).some((a) => a.sort((m, n) => m.y - n.y).some((c, i) => i && c.y < a[i - 1].y + a[i - 1].h)); })();
check("clicking it doesn't reach X's Grok button", (await p.evaluate(() => window.__grokClicks || 0)) === 0);
check("switching lays cards out in screen-high columns, scrolling sideways", fl.attr === "h" && fl.pos === "fixed" && colXs.length >= 2 && fits && !overlaps && fl.sw > fl.cw && fl.title === "切换到纵向流", { attr: fl.attr, pos: fl.pos, colXs, fits, overlaps, sw: fl.sw, cw: fl.cw, doc: fl.doc });
// new posts shown from the first column push the rest along and stay in view
const sideBatch = await p.evaluate(async () => {
  const T = window.__t, S = window.scroller;
  const b = document.querySelector("[data-xm-board]");
  // one of them is a post already on the board, some columns along, that X sends again
  const again = [...S._cells.keys()].find((id) => { const a = T.at(id); return id.startsWith("tweet-") && a && a[0] > 700 && !T.cell(id).getAttribute("data-xm-join"); });
  const batch = T.stamp([...[9601, 9602, 9603].map((n) => ({ id: "tweet-" + n })), S.props.list.find((i) => i.id === again), ...[9604, 9605].map((n) => ({ id: "tweet-" + n }))]);
  S.props = { ...S.props, list: [...batch, ...S.props.list.filter((i) => i.id !== again)] };
  T.toNewest();
  await T.frames(2);
  const focused = T.focusNewest();
  const slAfterFocus = b.scrollLeft;
  await window.__frames(5);
  const pos = batch.map((i) => T.at(i.id));
  const xs = [...new Set([...document.querySelectorAll("[data-xm-placed]")].map((c) => parseFloat(c.style.translate)))].sort((m, n) => m - n);
  return { again, focused, slAfterFocus, sl: b.scrollLeft, pos, firstCols: pos.every((a) => a && xs.indexOf(a[0]) <= 2) };
});
check("sideways, new posts shown at the start take the first columns and stay in view", !!sideBatch.again && sideBatch.focused === "tweet-9601" && sideBatch.slAfterFocus === 0 && sideBatch.sl === 0 && sideBatch.pos.every(Boolean) && sideBatch.pos[0][0] === 12 && sideBatch.pos[0][1] === 12 && sideBatch.firstCols, sideBatch);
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

// a conversation too tall for a column, then its head dropped
const splitTest = await p.evaluate(async () => {
  const S = window.scroller;
  const orig = S._h; S._h = (i) => (i.id.startsWith("impressionPlaceholder") ? 0 : i.id === "tweet-901" || i.id === "tweet-902" ? 700 : orig(i));
  const mk = (id) => ({ id });
  const conv = [mk("impressionPlaceholder-home-conversation-902"), mk("tweet-901"), mk("tweet-902")];
  const list = S.props.list;
  S.props = { ...S.props, list: [...list, ...conv] };
  S._scheduleCriticalUpdate();
  const b = document.querySelector("[data-xm-board]");
  for (let i = 0; i < 40; i++) { const c = S._cells.get("tweet-902"); if (c && c.getElement().hasAttribute("data-xm-placed")) break; b.scrollLeft = b.scrollWidth; await window.__frames(4); }
  const cell = () => { const c = S._cells.get("tweet-902"); return c && c.getElement(); };
  const pos = (e) => e && e.style.translate.split(" ").map(parseFloat);
  const a = S._cells.get("tweet-901")?.getElement(), c2 = cell();
  const placedBoth = !!(a && c2 && a.hasAttribute("data-xm-placed") && c2.hasAttribute("data-xm-placed"));
  const ch = b.clientHeight;
  const rect = (e) => e.getBoundingClientRect();
  await window.__frames(4);
  const together = placedBoth && pos(a)[0] === pos(c2)[0] && c2.getAttribute("data-xm-join") === "prev" && Math.abs(rect(a).bottom - rect(c2).top) < 1 && rect(c2).bottom <= ch + 1 && a.hasAttribute("data-xm-squeezed") && rect(c2).height >= rect(a).height;
  S.props = { ...S.props, list: S.props.list.filter((i) => i.id !== "tweet-901" && !i.id.startsWith("impressionPlaceholder")) };
  // Short enough to share a column with what's before it, where a stale join would show.
  S._h = (i) => (i.id === "tweet-902" ? 60 : orig(i));
  c2.querySelector("article").style.height = "60px";
  S._scheduleCriticalUpdate();
  await window.__frames(5);
  const after = cell();
  S.props = { ...S.props, list: S.props.list.filter((i) => i.id !== "tweet-902") };
  S._h = orig;
  S._scheduleCriticalUpdate();
  await window.__frames(4);
  return { placedBoth, together, joinAfter: after ? after.getAttribute("data-xm-join") : "unmounted" };
});
check("a conversation too tall for a column is squeezed, not split, with the reply kept whole", splitTest.placedBoth && splitTest.together, splitTest);
check("a conversation losing its head doesn't glue the reply to another card", !splitTest.joinAfter, splitTest);

// the post window works from the sideways flow, and leaves the list where it was
await p.locator('[data-xm-placed] [data-testid="tweetText"]').nth(1).click();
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
    wrap.dataset.testid = "ScrollSnap-SwipeableList";
    wrap.innerHTML = '<div id="carousel-list" data-testid="ScrollSnap-List" style="display:flex;overflow-x:auto;scroll-snap-type:x mandatory;width:100%">' + [1, 2, 3].map((n) => `<div style="flex:0 0 300px;height:60px;scroll-snap-align:start;background:#222">img ${n}</div>`).join("") + "</div>";
    c.querySelector("article").prepend(wrap);
    const tabsList = document.querySelector('[data-xm-tabs] [data-testid="ScrollSnap-List"]');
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
    wrap.dataset.testid = "ScrollSnap-SwipeableList";
    wrap.innerHTML = '<div id="rtl-carousel-list" data-testid="ScrollSnap-List" style="display:flex;direction:rtl;overflow-x:auto;scroll-snap-type:x mandatory;width:100%">' + [1, 2, 3].map((n) => `<div style="flex:0 0 300px;height:60px;scroll-snap-align:start;background:#222">rtl ${n}</div>`).join("") + "</div>";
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
  const S = window.scroller;
  window.scrollTo(0, 2600); await window.__frames(5);
  const key = S.props.cacheKey;
  const firstSeen = () => { const v = [...document.querySelectorAll("[data-xm-placed]")].map((c) => ({ c, r: c.getBoundingClientRect() })).filter((o) => o.r.bottom > 0 && o.r.top < innerHeight && o.r.left < innerWidth && o.r.right > 72); return v.length; };
  S.props = { ...S.props, cacheKey: "other" }; await window.__frames(4);
  document.querySelector("#xm-flow-btn").click(); await window.__frames(5);
  S.props = { ...S.props, cacheKey: key }; await window.__frames(5);
  const b = document.querySelector("[data-xm-board]");
  const out = { flow: document.documentElement.getAttribute("data-xm-flow"), sl: Math.round(b.scrollLeft), seen: firstSeen() };
  document.querySelector("#xm-flow-btn").click(); await window.__frames(5);
  return out;
});
check("a tab left vertical and reopened sideways stays near where it was", tabTest.flow === "h" && tabTest.sl > 500 && tabTest.seen > 0, tabTest);
await expireAnchor(p);
await frames(p, 45);
const heldColdTab = Promise.withResolvers();
await p.route("**/mock-photo.svg?cold-tab", async route => { await heldColdTab.promise; await route.continue(); }, { times: 2 });
const coldSwitch = await p.evaluate(async () => {
  const S = window.scroller;
  const origKey = S.props.cacheKey;
  const origList = S.props.list;
  const origH = S._h;
  const root = document.documentElement;
  S._h = (it) => it.id.startsWith("cursor-bottom-") ? 400 : origH(it);
  const baseRender = S.u.bind(S);
  let cursorMountedEarly = false;
  S.u = () => {
    baseRender();
    if (S._cells.has("cursor-bottom-cold") || S._cells.has("cursor-bottom-replaced")) cursorMountedEarly = true;
  };

  // 1) From true idle, an empty cold destination wakes on the very next frame with the skeleton.
  S.props = { ...S.props, cacheKey: "following-empty", list: [] };
  S.u();
  await window.__frames(1);
  const loadingOnFirstIdleFrame = !root.hasAttribute("data-xm-ready") &&
    ["::before", "::after"].every(ps => getComputedStyle(root, ps).backgroundImage.includes("data:image/svg+xml"));

  // Return to populated origKey and re-establish true idle with a large proxy viewport.
  S.props = { ...S.props, cacheKey: origKey, list: origList };
  S.u();
  await window.__frames(45);

  // 2) Direct idle switch to a populated 8-tweet + cursor destination resets proxy synchronously in adopt().
  S.props = {
    ...S.props,
    cacheKey: "following-direct",
    list: [
      ...Array.from({ length: 8 }, (_, i) => ({ id: "tweet-" + (500 + i) })),
      { id: "cursor-bottom-cold", data: { type: "timelineCursor" } },
    ],
  };
  S.u();
  S._cells.get("tweet-500").getElement().querySelector("article").insertAdjacentHTML("afterbegin",
    '<div data-testid="tweetPhoto"><img src="/mock-photo.svg?cold-tab" loading="lazy" fetchpriority="low"></div>');
  await window.__until(() => root.hasAttribute("data-xm-ready") &&
    new Set([...document.querySelectorAll("[data-xm-placed]")].map(c => c.style.translate.split(" ")[0])).size === 4);
  await window.__frames(2);
  const settledCold = true;
  const suppressedDirect = !cursorMountedEarly && !S._cells.has("cursor-bottom-cold");

  // 3) Bounce back to origKey, then return to "following-direct" with 8 entirely new replacement tweets + cursor.
  S.props = { ...S.props, cacheKey: origKey, list: origList };
  S.u();
  await window.__frames(4);
  S.props = {
    ...S.props,
    cacheKey: "following-direct",
    list: [
      ...Array.from({ length: 8 }, (_, i) => ({ id: "tweet-" + (600 + i) })),
      { id: "cursor-bottom-replaced", data: { type: "timelineCursor" } },
    ],
  };
  S.u();
  S._cells.get("tweet-600").getElement().querySelector("article").insertAdjacentHTML("afterbegin",
    '<div data-testid="tweetPhoto"><img src="/mock-photo.svg?cold-tab" loading="lazy" fetchpriority="low"></div>');
  await window.__until(() => root.hasAttribute("data-xm-ready"));
  await window.__frames(3);
  const suppressedReplaced = !cursorMountedEarly && !S._cells.has("cursor-bottom-replaced");

  // 4) Return to cached origKey: stays ready immediately with 4 visible columns.
  S.u = baseRender;
  S._h = origH;
  S.props = { ...S.props, cacheKey: origKey, list: origList };
  S.u();
  const cachedImmediate = root.hasAttribute("data-xm-ready");
  await window.__frames(3);
  const visibleCols = new Set([...document.querySelectorAll("[data-xm-placed]")].filter(c => {
    const r = c.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.width > 200;
  }).map(c => c.style.translate.split(" ")[0])).size;
  return { loadingOnFirstIdleFrame, settledCold, suppressedDirect, suppressedReplaced, cachedStaysReady: cachedImmediate && root.hasAttribute("data-xm-ready"), visibleCols };
});
heldColdTab.resolve();
check("idle cacheKey switch paints skeleton on the next frame, suppresses short-page cursor across new and replaced tabs, and restores cached visible columns",
  coldSwitch.loadingOnFirstIdleFrame && coldSwitch.settledCold && coldSwitch.suppressedDirect &&
  coldSwitch.suppressedReplaced && coldSwitch.cachedStaysReady && coldSwitch.visibleCols === 4, coldSwitch);
await p.evaluate(() => window.scrollTo(0, 0));
await frames(p, 3);

// a card's other links still navigate normally
await p.locator("[data-xm-placed] a.user").first().click();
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
  // Chrome only promises the order inside one entry. Across entries, panel-frame.js has run
  // before common.js on real pages, which left frames on the entry page in one column.
  const needs = { "__xmCommon": "common.js", "__xmI18n": "i18n.js" };
  const unordered = JSON.parse(fs.readFileSync(path.join(ext, "manifest.json"), "utf8")).content_scripts.flatMap((e) =>
    e.js.flatMap((name, i) => Object.entries(needs).filter(([global, file]) => name !== file && fs.readFileSync(path.join(ext, name), "utf8").includes(`window.${global}`) && !e.js.slice(0, i).includes(file)).map(([, file]) => `${name} needs ${file}`)),
  );
  check("every script lists what it needs ahead of it in its own entry", unordered.length === 0, unordered);

  if (!SAFARI) {
    const scripts = JSON.parse(fs.readFileSync(path.join(ext, "manifest.json"), "utf8")).content_scripts.flatMap((e) => e.js);
    const written = scripts.filter((name) => fs.readFileSync(path.join(ext, name), "utf8").includes("document.write"));
    check("this build loads no script that writes a fetched page", !scripts.includes("safari-entry.js") && written.length === 0, { scripts, written });
  }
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
  const victim = await p.evaluate(() => { const c = [...document.querySelectorAll("[data-xm-placed]")].filter((e) => e.querySelector("article") && !e.hasAttribute("data-xm-join"))[2]; c.id = "victim"; return c.querySelector('[data-testid="tweetText"]').textContent; });
  const seenMuted = () => p.evaluate(() => { const c = document.getElementById("victim"); return c ? { hidden: c.hasAttribute("data-xm-muted"), display: getComputedStyle(c).display, h: c.offsetHeight } : null; });
  await setMute(popup, p, victim.toUpperCase() + "，unrelated\n ");
  await p.waitForFunction(() => document.querySelector("#victim")?.hasAttribute("data-xm-muted"));
  const muted = await seenMuted();
  check("a muted word hides the post whatever its case, and the column closes up", muted && muted.hidden && muted.display === "none" && muted.h === 0, muted);
  // The idle loop can skip the frame when the 500 ms disappearance timer
  // expires. Wait for the layout pass that actually closes the column.
  const closed = await p.waitForFunction(() => {
    const columns = new Map();
    for (const cell of document.querySelectorAll("[data-xm-placed]")) {
      if (!cell.offsetHeight) continue;
      const [x, y] = cell.style.translate.split(" ").map(parseFloat);
      if (!columns.has(x)) columns.set(x, []);
      columns.get(x).push({ y, h: cell.offsetHeight });
    }
    return columns.size === 4 && [...columns.values()].every(col =>
      col.sort((a, b) => a.y - b.y).every((c, i) => !i || c.y - col[i - 1].y - col[i - 1].h <= 12));
  }, null, { timeout: 2000 });
  check("no gap is left where it was", await closed.jsonValue());
  const words = (await stored()).mute;
  check("words can be split by newlines and commas", words.length === 2 && words[1] === "unrelated", words);
  await setMute(popup, p, "");
  await p.waitForFunction(() => document.querySelector("#victim")?.offsetHeight);
  const unmuted = await seenMuted();
  check("clearing the word brings it back", unmuted && !unmuted.hidden && unmuted.h > 0, unmuted);
  // a card muted while out of the mounted range also comes back
  await setMute(popup, p, "post tweet-");
  const allGone = await p.evaluate(() => [...document.querySelectorAll("[data-xm-board] > div")].filter((c) => c.offsetHeight > 0 && c.querySelector("article")).length);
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
  const inWindow = await postFrameOf().evaluate(() => { const cells = [...document.querySelectorAll('[data-testid="cellInnerDiv"]')]; return { chain: cells.filter((c) => c.hasAttribute("data-xm-chain") && c.offsetHeight > 0).length, reply: cells.filter((c) => c.textContent.includes("reply with")).map((c) => c.offsetHeight), other: cells.filter((c) => c.textContent.includes("reply 5900")).map((c) => c.offsetHeight) }; });
  check("in the post window a muted reply goes, what the post answers stays", inWindow.chain === 2 && inWindow.reply[0] === 0 && inWindow.other[0] === 120, inWindow);
  await p.keyboard.press("Escape");
  await setMute(popup, p, "");

  // theme: X only reads it starting up, so pages reload, and the real cookie stays
  const themeOf = (page) => page.evaluate(() => ({ attr: document.documentElement.getAttribute("data-xm-theme"), dark: matchMedia("(prefers-color-scheme: dark)").matches, light: matchMedia("(prefers-color-scheme: light)").matches, cookie: document.cookie, bg: getComputedStyle(document.body).backgroundColor, id: window.__xmLoadMark }));
  await p.evaluate(() => { window.__xmLoadMark = 1; });
  await Promise.all([p.waitForEvent("domcontentloaded"), on("theme", "light")]);
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  let th = await themeOf(p);
  check("choosing white reloads the page and shows it white", th.id === undefined && th.attr === "light" && th.light && !th.dark && th.cookie.includes("night_mode=0") && th.bg === "rgb(255, 255, 255)", th);
  const realCookie = await ctx.cookies("https://x.com");
  check("without touching the real cookie", !realCookie.some((c) => c.name === "night_mode"), realCookie.map((c) => c.name));
  const pinCheck = await p.evaluate(() => { document.cookie = "night_mode=0; path=/"; document.cookie = "night_mode=; Max-Age=0; path=/"; document.cookie = "night_mode=0; Max-Age=999; path=/"; return document.cookie; });
  const stillNone = await ctx.cookies("https://x.com");
  check("and X writing back what it read doesn't pin it", pinCheck.includes("night_mode=0") && !stillNone.some((c) => c.name === "night_mode"), stillNone.map((c) => c.name));
  await railLink("Notifications").click();
  await p.waitForFunction(() => document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector("article")?.offsetWidth);
  const frameTheme = await themeOf(frameOf("/notifications"));
  check("the side panel has the same theme", frameTheme.attr === "light" && frameTheme.light && frameTheme.bg === "rgb(255, 255, 255)", frameTheme);
  await p.keyboard.press("Escape");
  await Promise.all([p.waitForEvent("domcontentloaded"), on("theme", "dark")]);
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  th = await themeOf(p);
  check("and black", th.attr === "dark" && th.dark && th.cookie.includes("night_mode=2"), th);
  await Promise.all([p.waitForEvent("domcontentloaded"), on("theme", "auto")]);
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  th = await themeOf(p);
  check("following X again leaves no trace", th.attr === null && !th.cookie.includes("night_mode"), th);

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
  check("set to a new tab, it opens there and the feed stays", tabState.added === 1 && tabState.url === "https://x.com/i/bookmarks" && tabState.path === "/home" && !tabState.panel, tabState);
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
  const colCount = () => p.evaluate(() => new Set([...document.querySelectorAll("[data-xm-placed]")].map((c) => c.style.translate.split(" ")[0])).size);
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

// ---- errors fall back to X's own page, with nothing left on top ---------------------
await p.goto("https://x.com/home");
await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
await railLink("Notifications").click();
await frames(p);
await p.evaluate(() => { window.__err = console.error; console.error = () => {}; window.scroller._getHeight = null; });
await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-on"));
const fb = await p.evaluate(() => { const e = document.documentElement; const pe = document.querySelector("#xm-panel"); return { on: e.hasAttribute("data-xm-on"), open: e.hasAttribute("data-xm-panel-open"), ready: e.hasAttribute("data-xm-ready"), panel: getComputedStyle(pe).visibility, scrim: getComputedStyle(document.querySelector("#xm-panel-scrim")).visibility, frame: getComputedStyle(pe.querySelector("iframe")).visibility, side: getComputedStyle(document.querySelector('[data-testid="sidebarColumn"]')).display, composer: getComputedStyle(document.getElementById("composer")).display, region: getComputedStyle(document.querySelector('section[role="region"]')).visibility, bar: document.getElementById("bar").offsetHeight }; });
check("three errors close the panel and restore X's layout", !fb.on && !fb.open && !fb.ready && fb.panel === "hidden" && fb.scrim === "hidden" && fb.frame === "hidden" && fb.side !== "none" && fb.composer !== "none" && fb.region === "visible" && fb.bar === 53, fb);

const beforeTimeout = await beforeAttachTimeout(p);
check("an unsupported list falls back after eight seconds", beforeTimeout && await p.evaluate(() =>
  !document.documentElement.hasAttribute("data-xm-on") && document.querySelector('[data-testid="sidebarColumn"]').offsetWidth > 0));

// ---- a third party still can't frame x.com ------------------------------------------
const before3 = hits.length;
const q = await ctx.newPage();
q.on("pageerror", (e) => errors.push(String(e)));
await q.goto("https://third.test/");
const framed = q.frames().find((x) => x.url() && new URL(x.url()).pathname === "/notifications") || q.frames().find((x) => x !== q.mainFrame() && !x.url().includes("robots"));
const frameUrl = framed ? framed.url() : null;
check("a third-party page still can't frame x.com", frameUrl !== "https://x.com/notifications", { frameUrl, served: hits.length - before3 });

const robots = q.frames().find((x) => x.url().includes("robots.txt"));
const robotsText = robots ? await robots.evaluate(() => document.body.textContent) : null;
check("a third-party page framing the Safari entry gets robots.txt, not X's page", /User-agent/.test(robotsText || "") && !hits.slice(before3).includes("/i/history"), { robotsText, served: hits.slice(before3) });
}

check("no page errors", errors.length === 0, errors.slice(0, 3));
await ctx.close();
server.close();
fs.rmSync(dir, { recursive: true, force: true });
const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} FAILED of ${results.length}` : `\nall ${results.length} passed`);
process.exit(failed ? 1 : 0);
