// End-to-end checks for the client-web (v0.4.3) feed, side panel, and sideways flow.
import { expandedHome, loadingHome, checkReadySurface, frames, expireAnchor, nextGesture, wheelStep } from "./helpers.mjs";
import { SAFARI } from "./extension.mjs";
import { checkCsp, checkWrittenEntry } from "./written-entry.mjs";
import { startE2E } from "./e2e-harness.mjs";

const { ext, ctx, p, hits, state, NEW_TAB_KEY, check, panelState, postState, frameOf, railLink, finish, close } = await startE2E("client-web");

try {
const ENTRY = SAFARI ? "/robots.txt" : "/i/history";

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
if (SAFARI) await checkWrittenEntry({ p, f, ext, check, hits, failEntry: value => { state.entryFails = value; } });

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
    wrap.dataset.testid = "ScrollSnap-SwipeableList";
    wrap.innerHTML = '<div id="rtl-carousel-list" data-testid="ScrollSnap-List" style="display:flex;direction:rtl;overflow-x:auto;scroll-snap-type:x mandatory;width:100%">' + [1, 2, 3].map((n) => `<div style="flex:0 0 300px;height:60px;scroll-snap-align:start;background:#222">rtl ${n}</div>`).join("") + "</div>";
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

// ---- bottom-left Zuma 1/4-circle endless account turntable (client-web) -------------
{
  const single = await p.evaluate(() => {
    const header = document.querySelector('header[role="banner"]');
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.testid = "SideNav_AccountSwitcher_Button";
    btn.innerHTML = '<img src="/mock-photo.svg?alice">';
    const state = {
      session: { userId: "1" },
      multiAccount: { userIds: ["1"] },
      entities: { users: { entities: {
        1: { id_str: "1", screen_name: "alice", name: "Alice One", profile_image_url_https: "/mock-photo.svg?alice" },
        99: { id_str: "99", screen_name: "stranger", name: "Timeline Author", profile_image_url_https: "/mock-photo.svg?other" },
      } } },
    };
    btn.__reactFiber$mock = { return: { memoizedProps: { users: state.entities.users.entities, store: { getState: () => state } } } };
    header.append(btn);
    const notPrevented = btn.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 }));
    return { notPrevented, opened: !!document.getElementById("xm-acct-wheel") };
  });
  check("client-web single-account wheel ignores timeline authors and leaves scroll native", single.notPrevented && !single.opened, single);

  await p.evaluate(() => {
    scrollTo(0, 400);
    const btn = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    window.__cwSwitchedTo = null;
    window.__cwDecoys = 0;
    window.__cwMenuOpens = 0;
    const state = {
      session: { userId: "1" },
      multiAccount: { userIds: ["1", "2", "3"] },
      entities: { users: { entities: {
        1: { id_str: "1", screen_name: "alice", name: "Alice One", profile_image_url_https: "/mock-photo.svg?alice" },
        2: { id_str: "2", screen_name: "bob", name: "Bob Two", profile_image_url_https: "/mock-photo.svg?shared" },
        3: { id_str: "3", screen_name: "carol", name: "Fan of @bob", profile_image_url_https: "/mock-photo.svg?shared" },
        99: { id_str: "99", screen_name: "stranger", name: "Timeline Author", profile_image_url_https: "/mock-photo.svg?other" },
      } } },
    };
    btn.__reactFiber$mock = { return: { memoizedProps: { users: state.entities.users.entities, store: { getState: () => state } } } };
    btn.onclick = () => {
      window.__cwMenuOpens++;
      document.getElementById("mock-cw-acct-menu")?.remove();
      const menu = document.createElement("div");
      menu.id = "mock-cw-acct-menu";
      menu.dataset.testid = "AccountSwitcher_Container";
      // Place Carol ("Fan of @bob", sharing Bob's avatar) before Bob with host DOM id, direct text @handle, and no data-userid.
      for (const [idx, id] of ["3", "1", "2"].entries()) {
        const u = state.entities.users.entities[id];
        const cell = document.createElement("button");
        cell.type = "button";
        cell.id = "cw-item-" + idx;
        cell.dataset.testid = "UserCell";
        cell.innerHTML = `<div class="x-avatar"><img src="${u.profile_image_url_https}"></div><span>${u.name}</span>@${u.screen_name}`;
        cell.__reactFiber$mock = { type: "button", memoizedProps: { id: cell.id } };
        cell.onclick = () => { window.__cwSwitchedTo = u.screen_name; menu.remove(); };
        menu.append(cell);
      }
      const add = document.createElement("a");
      add.dataset.testid = "AccountSwitcher_AddAccount_Button";
      add.href = "/i/flow/login";
      add.textContent = "Add an existing account";
      add.onclick = (e) => { e.preventDefault(); window.__cwDecoys++; };
      const logout = document.createElement("a");
      logout.dataset.testid = "AccountSwitcher_Logout_Button";
      logout.href = "/logout";
      logout.textContent = "Log out @bob";
      logout.onclick = (e) => { e.preventDefault(); window.__cwDecoys++; };
      menu.append(add, logout);
      document.body.append(menu);
    };
  });
  await frames(p, 3);
  const wheelState = () => p.evaluate(() => {
    const w = document.getElementById("xm-acct-wheel");
    return w ? {
      handle: w.dataset.xmAcctHandle,
      same: w.hasAttribute("data-xm-acct-same"),
      beads: w.querySelectorAll(".xm-acct-bead").length,
      name: w.querySelector(".xm-acct-name")?.textContent,
      y: scrollY,
    } : null;
  });
  const spinRaw = (deltaY, deltaX = 0) => p.evaluate(({ deltaY, deltaX }) => {
    const target = document.getElementById("xm-acct-wheel") || document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, deltaX }));
  }, { deltaY, deltaX });
  const spin = async (deltaY, deltaX = 0) => {
    await p.evaluate(async () => {
      if (document.getElementById("xm-acct-wheel")) {
        await window.__until(() => performance.now() - (window.__lastWheel ?? -Infinity) >= 95);
      }
    });
    await spinRaw(deltaY, deltaX);
  };

  const fwd = [];
  for (let i = 0; i < 3; i++) { await spin(120); fwd.push((await wheelState()).handle); }
  const bwd = [];
  for (let i = 0; i < 3; i++) { await spin(-120); bwd.push((await wheelState()).handle); }
  await spin(0, 60);
  const dxSnap = await wheelState();
  const { cwThrottled, cwReversed } = await p.evaluate(async () => {
    await window.__until(() => performance.now() - (window.__lastWheel ?? -Infinity) >= 95);
    const w = document.getElementById("xm-acct-wheel");
    w.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 }));
    w.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 }));
    const cwThrottled = w.dataset.xmAcctHandle;
    w.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 }));
    return { cwThrottled, cwReversed: w.dataset.xmAcctHandle };
  });
  await spin(-120);
  check("client-web turntable wraps endlessly across Redux multiAccount entries, enforces 90ms throttle, and allows immediate reversal",
    fwd.join(",") === "bob,carol,alice" && bwd.join(",") === "carol,bob,alice" &&
    dxSnap.handle === "bob" && dxSnap.beads === 3 && dxSnap.name === "Bob Two" && dxSnap.y === 400 &&
    cwThrottled === "carol" && cwReversed === "bob", { fwd, bwd, dxSnap, cwThrottled, cwReversed });

  // Active account stays unlocked past 550ms with minimal "当前" and closes quietly on Enter.
  const sameT0 = await p.evaluate(() => performance.now());
  await p.waitForFunction((end) => performance.now() >= end, sameT0 + 550);
  const cwSame = await p.evaluate(() => {
    const w = document.getElementById("xm-acct-wheel");
    return w ? { same: w.hasAttribute("data-xm-acct-same"), locked: w.hasAttribute("data-xm-acct-locked"), status: w.querySelector(".xm-acct-status")?.textContent } : null;
  });
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => !document.getElementById("xm-acct-wheel"));
  check("client-web landing on active account never locks and closes quietly on Enter",
    cwSame?.same && !cwSame.locked && cwSame.status === "当前" &&
    await p.evaluate(() => window.__cwSwitchedTo === null && window.__cwMenuOpens === 0), cwSame);

  await spin(120);
  await p.keyboard.press("Escape");
  const escClosed = await p.evaluate(() => !document.getElementById("xm-acct-wheel"));
  await spin(120);
  await p.mouse.move(720, 320);
  const ptrClosed = await p.evaluate(() => !document.getElementById("xm-acct-wheel"));
  check("client-web Escape and pointer exit out of hotzone cancel cleanly",
    escClosed && ptrClosed && await p.evaluate(() => window.__cwSwitchedTo === null));

  // Two-stage detent lock + >1600ms idle no-auto-switch + snap-back + reverse unlock + breakover commit with 400ms delayed #layers HoverCard.
  await p.evaluate(() => {
    const btn = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    btn.style.cssText = "position:fixed;left:12px;bottom:12px;width:48px;height:48px;z-index:20";
    window.__cwSwitchedTo = null;
    window.__cwDelayedLeaks = 0;
    window.__cwOrigClick = btn.onclick;
    btn.onclick = () => {
      setTimeout(() => {
        let layers = document.getElementById("layers");
        if (!layers) { layers = document.createElement("div"); layers.id = "layers"; document.body.append(layers); }
        const hover = document.createElement("div");
        hover.id = "cw-delayed-hover";
        hover.dataset.testid = "HoverCard";
        const box = document.createElement("div");
        box.dataset.testid = "AccountSwitcher_Container";
        const cell = document.createElement("button");
        cell.type = "button";
        cell.dataset.testid = "UserCell";
        cell.innerHTML = '<div class="x-avatar"><img src="/mock-photo.svg?bob"></div><span>Bob Two</span>@bob';
        cell.onclick = () => { window.__cwSwitchedTo = "bob"; hover.remove(); };
        box.append(cell);
        hover.append(box);
        layers.append(hover);
        const cs = getComputedStyle(hover);
        const r = hover.getBoundingClientRect();
        if (cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0 && r.right > 0) window.__cwDelayedLeaks++;
      }, 400);
    };
  });
  const cwT0 = await p.evaluate(() => performance.now());
  await spinRaw(120); // bob
  await p.waitForFunction(() => document.getElementById("xm-acct-wheel")?.hasAttribute("data-xm-acct-locked"), null, { timeout: 1500 });
  // Inward pull does not false-commit; sitting idle >1600ms keeps turntable locked open with zero auto-switch.
  await p.mouse.move(96, 804);
  await p.mouse.move(34, 866);
  await p.waitForFunction((end) => performance.now() >= end, cwT0 + 1650);
  const cwIdle = await p.evaluate(() => {
    const w = document.getElementById("xm-acct-wheel");
    return {
      locked: !!w?.hasAttribute("data-xm-acct-locked"),
      status: w?.querySelector(".xm-acct-status")?.textContent ?? null,
      switched: window.__cwSwitchedTo,
    };
  });
  // Sub-threshold 100px push compresses & snaps back after 180ms without switching.
  await spinRaw(100);
  await p.waitForFunction(() => {
    const f = document.querySelector("#xm-acct-wheel .xm-acct-bead[data-xm-acct-focal]");
    if (!f) return false;
    const r = f.getBoundingClientRect();
    return Math.hypot(r.left + r.width / 2, innerHeight - (r.top + r.height / 2)) < 108;
  });
  const cwPush = await p.evaluate(() => parseFloat(document.getElementById("xm-acct-wheel")?.style.getPropertyValue("--xm-push") || "0"));
  await p.waitForFunction(() => {
    const w = document.getElementById("xm-acct-wheel");
    return w && !w.hasAttribute("data-xm-acct-pushing") && parseFloat(w.style.getPropertyValue("--xm-push") || "0") === 0;
  }, null, { timeout: 1500 });
  // Reverse scroll unlocks and steps back to alice; re-step to bob, lock, then 2-notch breakover commits past 400ms delayed HoverCard.
  await spinRaw(-120);
  const cwRev = await p.evaluate(() => {
    const w = document.getElementById("xm-acct-wheel");
    return { handle: w?.dataset.xmAcctHandle, locked: !!w?.hasAttribute("data-xm-acct-locked"), same: !!w?.hasAttribute("data-xm-acct-same") };
  });
  await spinRaw(120); // bob
  await p.waitForFunction(() => document.getElementById("xm-acct-wheel")?.hasAttribute("data-xm-acct-locked"), null, { timeout: 1500 });
  await spinRaw(120);
  await spinRaw(120);
  await p.waitForFunction(() => window.__cwSwitchedTo === "bob" && !document.getElementById("xm-acct-wheel") &&
    !document.documentElement.hasAttribute("data-xm-switching"), null, { timeout: 2500 });
  const cwBreak = await p.evaluate(() => {
    const btn = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    btn.onclick = window.__cwOrigClick;
    return { switched: window.__cwSwitchedTo, leaks: window.__cwDelayedLeaks, decoys: window.__cwDecoys, gone: !document.getElementById("cw-delayed-hover") };
  });
  check("client-web two-stage detent lock holds past 1600ms, snaps back on sub-threshold push, unlocks on reverse, and breakover-commits past 400ms delayed HoverCard",
    cwIdle.locked && cwIdle.status === "" && cwIdle.switched === null &&
    cwPush > 0.7 && cwPush < 1 && cwRev.handle === "alice" && !cwRev.locked && cwRev.same &&
    cwBreak.switched === "bob" && cwBreak.leaks === 0 && cwBreak.decoys === 0 && cwBreak.gone,
    { cwIdle, cwPush, cwRev, cwBreak });

  // client-web open side panel stays open across turntable Escape and internal btn.click() switch.
  await nextGesture(p);
  await p.evaluate(() => { window.__cwSwitchedTo = null; });
  await railLink("Notifications").click();
  await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-panel-open") && history.state?.xmGuard === "middle");
  await spin(120);
  await p.keyboard.press("Escape");
  const cwPanelOnEsc = await p.evaluate(() =>
    !document.getElementById("xm-acct-wheel") && document.documentElement.hasAttribute("data-xm-panel-open"));
  await spin(120);
  await p.mouse.click(34, 866);
  await p.waitForFunction(() => window.__cwSwitchedTo === "bob" && !document.getElementById("xm-acct-wheel") &&
    !document.documentElement.hasAttribute("data-xm-switching"), null, { timeout: 1500 });
  const cwPanelOnTap = await p.evaluate(() => document.documentElement.hasAttribute("data-xm-panel-open"));
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-open") && !history.state?.xmGuard);
  check("client-web turntable Escape and tap-through-arc switch preserve open side panel",
    cwPanelOnEsc && cwPanelOnTap, { cwPanelOnEsc, cwPanelOnTap });

  await p.evaluate(() => { window.__cwSwitchedTo = null; });
  await spin(120);
  await p.locator('#xm-acct-wheel .xm-acct-bead[data-xm-acct-handle="carol"]').click();
  await p.waitForFunction(() => window.__cwSwitchedTo === "carol" && !document.getElementById("xm-acct-wheel"), null, { timeout: 1500 });
  await p.evaluate(() => { window.__cwSwitchedTo = null; });
  await spin(-120);
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => window.__cwSwitchedTo === "carol" && !document.getElementById("xm-acct-wheel"), null, { timeout: 1500 });
  check("client-web bead click and Enter switch immediately without hitting decoys",
    await p.evaluate(() => window.__cwSwitchedTo === "carol" && window.__cwDecoys === 0));

  // Component props.users Array fallback (without Redux store) and sideways real-wheel priority.
  await p.evaluate(() => {
    scrollTo(0, 0);
    const btn = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    btn.style.cssText = "position:fixed;left:12px;bottom:12px;width:48px;height:48px;z-index:20";
    const users = [
      { id_str: "1", screen_name: "alice", name: "Alice One", profile_image_url_https: "/mock-photo.svg?alice" },
      { id_str: "2", screen_name: "bob", name: "Bob Two", profile_image_url_https: "/mock-photo.svg?bob" },
      { id_str: "3", screen_name: "carol", name: "Carol Three", profile_image_url_https: "/mock-photo.svg?carol" },
    ];
    btn.__reactFiber$mock = { return: { memoizedProps: { currentUser: users[0], users } } };
  });
  await frames(p, 4);
  await p.locator("#xm-flow-btn").click();
  await p.waitForFunction(() => document.documentElement.dataset.xmFlow === "h");
  await expireAnchor(p);
  const cwSlBefore = await p.evaluate(() => document.querySelector("[data-xm-board]").scrollLeft);
  const cwBtnBox = await p.locator('[data-testid="SideNav_AccountSwitcher_Button"]').boundingBox();
  await p.mouse.move(720, 320);
  await p.mouse.move(cwBtnBox.x + cwBtnBox.width / 2, cwBtnBox.y + cwBtnBox.height / 2);
  await p.waitForFunction(() => document.querySelector("#xm-acct-peek[data-xm-peek-open]"));
  const cwPeek = await p.evaluate(() => ({
    handles: [...document.querySelectorAll("#xm-acct-peek .xm-acct-peek-item")].map((e) => e.dataset.xmAcctHandle),
    ptr: getComputedStyle(document.getElementById("xm-acct-peek")).pointerEvents,
  }));
  await nextGesture(p);
  await p.mouse.wheel(0, 120);
  await frames(p, 3);
  const cwSideways = await p.evaluate(() => ({
    handle: document.getElementById("xm-acct-wheel")?.dataset.xmAcctHandle || null,
    beads: document.querySelectorAll("#xm-acct-wheel .xm-acct-bead").length,
    peekGone: !document.querySelector("#xm-acct-peek[data-xm-peek-open]"),
    sl: document.querySelector("[data-xm-board]").scrollLeft,
  }));
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.getElementById("xm-acct-wheel"));
  await p.locator("#xm-flow-btn").click();
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-flow"));
  check("client-web discovers props.users array, shows Hover Peek that yields to turntable, and keeps sideways scrollLeft frozen",
    cwPeek.handles.join(",") === "bob,carol" && cwPeek.ptr === "none" &&
    cwSideways.handle === "bob" && cwSideways.beads === 3 && cwSideways.peekGone && cwSideways.sl === cwSlBefore,
    { cwPeek, cwSlBefore, cwSideways });

  // Post-switch cold reload on client-web: roster restores all accounts + decoded avatars when <img> is unloaded and Redux lacks multiAccount.
  await p.goto("https://x.com/home");
  await p.waitForFunction(() => document.querySelectorAll("html[data-xm-ready] [data-xm-placed]").length >= 12);
  await frames(p, 4);
  const cwCold = await p.evaluate(() => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.testid = "SideNav_AccountSwitcher_Button";
    btn.style.cssText = "position:fixed;left:12px;bottom:12px;width:48px;height:48px;z-index:20";
    btn.innerHTML = '<img src="" alt="">';
    const state = { session: { userId: "2" }, entities: { users: { entities: {} } } };
    btn.__reactFiber$mock = { return: { memoizedProps: { store: { getState: () => state } } } };
    document.querySelector('header[role="banner"]').append(btn);
    // Mount an ordinary timeline user HoverCard (UserCell without AccountSwitcher_Container) to verify zero roster pollution.
    let layers = document.getElementById("layers");
    if (!layers) { layers = document.createElement("div"); layers.id = "layers"; document.body.append(layers); }
    const hover = document.createElement("div");
    hover.id = "cw-user-hovercard";
    hover.dataset.testid = "HoverCard";
    hover.innerHTML = '<div data-testid="UserCell"><div data-testid="UserAvatar-Container-stranger_hc"><img src="/mock-photo.svg?stranger"></div><span>Stranger HC</span><span>@stranger_hc</span></div>';
    layers.append(hover);
    btn.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 }));
    const w = document.getElementById("xm-acct-wheel");
    const beads = [...(w?.querySelectorAll(".xm-acct-bead") || [])].map((b) => {
      const i = b.querySelector("img");
      return { h: b.dataset.xmAcctHandle, init: !!b.querySelector(".xm-acct-initial"), src: i?.getAttribute("src") || "", ok: Boolean(i?.complete && i.naturalWidth > 0) };
    });
    const stored = JSON.parse(localStorage.getItem("xm-acct-roster") || "[]").map((e) => e.handle);
    hover.remove();
    return { handle: w?.dataset.xmAcctHandle, beads, stored };
  });
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => !document.getElementById("xm-acct-wheel"));
  check("client-web cold reload restores roster avatars past empty src and ignores ordinary user HoverCard",
    cwCold.handle === "carol" && cwCold.beads.length === 3 &&
    cwCold.beads.every((b) => !b.init && b.src.includes("/mock-photo.svg?") && b.ok) &&
    !cwCold.stored.includes("stranger_hc"), cwCold);

  // client-web Copy Clean URL sits left of [data-testid="caret"], excludes Quote Tweets, and cleans URLs without opening #xm-post.
  const cwCopy = await p.evaluate(async () => {
    const copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });
    const art = [...document.querySelectorAll('[data-xm-placed] article[data-testid="tweet"]')].find((a) => a.querySelector('[data-testid="quote"]'));
    art.querySelector('a[href*="/status/"]').setAttribute("href", "/i/status/778899/analytics?s=20&t=abc&R5=1");
    const btn = art.querySelector(".xm-copy-url");
    const restOp = btn ? getComputedStyle(btn).opacity : null;
    btn?.click();
    await window.__until(() => copied.length === 1 && btn.hasAttribute("data-xm-copied"));
    return {
      leftOfCaret: btn?.nextElementSibling?.dataset?.testid === "caret",
      zeroText: btn?.textContent === "",
      restOp,
      copied: copied[0],
      postOpen: document.documentElement.hasAttribute("data-xm-post-open"),
    };
  });
  check("client-web Copy Clean URL sits left of caret, strips tracking/analytics, resolves /i/status via author, and ignores Quote Tweet",
    cwCopy.leftOfCaret && cwCopy.zeroText && cwCopy.restOp === "0" &&
    cwCopy.copied === "https://x.com/someone/status/778899" && !cwCopy.postOpen, cwCopy);

  await p.evaluate(() => {
    document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')?.remove();
    scrollTo(0, 0);
  });
  await frames(p, 3);
}

// a card's other links still navigate normally
await p.locator("[data-xm-placed] a.user").first().click();
await frames(p, 4);
const off = await p.evaluate(() => ({ path: location.pathname, on: document.documentElement.hasAttribute("data-xm-on"), ready: document.documentElement.hasAttribute("data-xm-ready"), panel: document.documentElement.hasAttribute("data-xm-panel-open"), copyBtns: document.querySelectorAll(".xm-copy-url").length }));
check("other pages turn everything off", off.path === "/someone" && !off.on && !off.ready && !off.panel && off.copyBtns === 0, off);


finish();
} finally {
  await close();
}
