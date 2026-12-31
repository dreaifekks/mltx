// End-to-end checks for the x-web post window, conversation chain, scroll lock,
// native photo viewer replies, and fullscreen media.
import { frames, expireAnchor } from "./helpers.mjs";
import { startE2E } from "./e2e-harness.mjs";

const { ctx, p, hits, NEW_TAB_KEY, check, panelState, postState, frameOf, postFrameOf, railLink, finish, close } = await startE2E("x-web");

try {
await p.goto("https://x.com/home");
await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
await frames(p, 3);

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
  const carousel = await postFrameOf().evaluate(() => {
    const focal = document.querySelector("[data-xm-focal]");
    const article = focal.querySelector("article");
    const track = document.createElement("div");
    track.id = "xm-test-carousel";
    track.style.cssText = "width:240px;height:80px;overflow-x:auto;display:flex";
    track.innerHTML = '<div style="flex:0 0 900px;height:80px">slides</div>';
    article.prepend(track);
    const slide = track.firstElementChild;
    const top0 = focal.getBoundingClientRect().top;
    const horizAllowed = slide.dispatchEvent(new WheelEvent("wheel", { deltaX: 48, deltaY: 6, bubbles: true, cancelable: true, clientX: 80, clientY: 80 }));
    const topAfterHoriz = focal.getBoundingClientRect().top;
    const diagAllowed = slide.dispatchEvent(new WheelEvent("wheel", { deltaX: 20, deltaY: 30, bubbles: true, cancelable: true, clientX: 80, clientY: 80 }));
    const topAfterDiag = focal.getBoundingClientRect().top;
    track.scrollLeft = track.scrollWidth;
    const diagAtEndTaken = !slide.dispatchEvent(new WheelEvent("wheel", { deltaX: 20, deltaY: 30, bubbles: true, cancelable: true, clientX: 80, clientY: 80 }));
    const topAfterDiagEnd = focal.getBoundingClientRect().top;
    const vertTaken = !slide.dispatchEvent(new WheelEvent("wheel", { deltaX: 0, deltaY: 60, bubbles: true, cancelable: true, clientX: 80, clientY: 80 }));
    const topAfterVert = focal.getBoundingClientRect().top;
    track.remove();
    return { horizAllowed, diagAllowed, diagAtEndTaken, vertTaken, dHoriz: topAfterHoriz - top0, dDiag: topAfterDiag - top0, dDiagEnd: topAfterDiagEnd - top0, dVert: topAfterVert - topAfterDiagEnd };
  });
  check("horizontal carousel swipes inside a tall focal post aren't hijacked while vertical wheels still scroll it", carousel.horizAllowed && carousel.dHoriz === 0 && carousel.diagAllowed && carousel.dDiag === 0 && carousel.diagAtEndTaken && Math.abs(carousel.dDiagEnd + 30) < 1 && carousel.vertTaken && Math.abs(carousel.dVert + 60) < 1, carousel);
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
  const replyOpened = await p.evaluate(async () => {
    const post = document.querySelector("#xm-post");
    const scrim = document.querySelector("#xm-post-scrim");
    const portal = document.querySelector("#portal");
    const postZ = Number(getComputedStyle(post).zIndex);
    const scrimZ = Number(getComputedStyle(scrim).zIndex);
    const portalZ = Number(getComputedStyle(portal).zIndex);
    document.documentElement.setAttribute("data-xm-post-open", "");
    await Promise.resolve();
    const mediaModeRestored = document.documentElement.getAttribute("data-xm-post-open") === "media";
    return {
      open: document.documentElement.hasAttribute("data-xm-post-open"),
      path: location.pathname,
      on: document.documentElement.hasAttribute("data-xm-on"),
      left: window.__mediaNavLeft,
      href: document.querySelector("#xm-post iframe")?.dataset.xmHref,
      dialog: !!document.querySelector('#portal [role="dialog"]'),
      postZ, scrimZ, portalZ, mediaModeRestored,
      above: postZ > portalZ && scrimZ > portalZ,
    };
  });
  check("clicking a reply inside the native media viewer opens it in the post window above the viewer", replyOpened.open && replyOpened.path === "/x/status/42/photo/1" && replyOpened.on && replyOpened.left === 0 && replyOpened.href === "/replyuser/status/5002" && replyOpened.dialog && replyOpened.above && replyOpened.scrimZ === 59 && replyOpened.postZ === 60 && replyOpened.mediaModeRestored, replyOpened);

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

// ---- compositor isolation, scrim deduplication, scroll-lock hardening & root shield ----
{
  await p.evaluate(() => window.scrollTo(0, 1200));
  await frames(p, 4);
  const y0 = await p.evaluate(() => window.scrollY);

  // Start a real playing video inside the background board.
  const boardPlaying = await p.evaluate(async () => {
    const card = document.querySelector("[data-xm-board] [data-xm-placed]");
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    c.getContext("2d").fillRect(0, 0, 16, 16);
    const v = document.createElement("video");
    v.id = "xm-bg-video";
    v.muted = true;
    v.playsInline = true;
    v.srcObject = c.captureStream(5);
    card.append(v);
    await v.play();
    return !v.paused;
  });

  await railLink("Profile").click();
  await p.waitForFunction(() => document.documentElement.matches("[data-xm-panel-open]:not([data-xm-panel-loading])") &&
    document.querySelector("#xm-panel iframe[data-xm-shown]")?.contentDocument?.querySelector("article")?.offsetWidth &&
    getComputedStyle(document.getElementById("xm-panel-scrim")).opacity === "1");

  const panelChecks = await p.evaluate(() => {
    const panel = document.getElementById("xm-panel");
    const scrim = document.getElementById("xm-panel-scrim");
    const pcs = getComputedStyle(panel);
    const scs = getComputedStyle(scrim);
    const v = document.getElementById("xm-bg-video");
    const dockBtn = document.getElementById("grok");
    const dockWheelBlocked = !dockBtn.dispatchEvent(new WheelEvent("wheel", { deltaY: 160, bubbles: true, cancelable: true }));
    const keysBlocked = ["PageDown", "ArrowDown", " "].every((key) =>
      !document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    const inp = document.createElement("input");
    document.body.append(inp);
    const inputAllowed = inp.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    const btnSpaceAllowed = dockBtn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    const btnPgDnBlocked = !dockBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
    inp.remove();
    return {
      boardPaused: v.paused,
      scrimVis: scs.visibility,
      scrimOpacity: scs.opacity,
      scrimBlur: scs.backdropFilter,
      scrimTranslate: scs.translate,
      scrimTransition: scs.transitionProperty,
      scrimBackface: scs.backfaceVisibility,
      panelZ: Number(pcs.zIndex),
      scrimZ: Number(scs.zIndex),
      panelContain: pcs.contain,
      panelIso: pcs.isolation,
      panelBackface: pcs.backfaceVisibility,
      tabsBtnZ: Number(getComputedStyle(document.getElementById("xm-tabs-btn")).zIndex),
      dockWheelBlocked,
      keysBlocked,
      inputAllowed,
      btnSpaceAllowed,
      btnPgDnBlocked,
      y: window.scrollY,
    };
  });
  check("opening the side panel pauses board video, decouples panel scrim translate, and blocks dock wheel + scroll keys",
    boardPlaying && panelChecks.boardPaused && panelChecks.scrimVis === "visible" && panelChecks.scrimOpacity === "1" &&
    panelChecks.scrimBlur.includes("blur") && panelChecks.scrimTranslate === "none" && panelChecks.scrimTransition === "opacity" &&
    panelChecks.scrimBackface === "hidden" && panelChecks.scrimZ === 44 && panelChecks.panelZ === 45 &&
    panelChecks.panelContain === "strict" && panelChecks.panelIso === "isolate" && panelChecks.panelBackface === "hidden" &&
    panelChecks.tabsBtnZ === 1 && panelChecks.dockWheelBlocked && panelChecks.keysBlocked &&
    panelChecks.inputAllowed && panelChecks.btnSpaceAllowed && panelChecks.btnPgDnBlocked && panelChecks.y === y0, panelChecks);

  // Start a playing video inside the side panel before opening #xm-post over it.
  const panelPlaying = await frameOf("/inkks").evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    c.getContext("2d").fillRect(0, 0, 16, 16);
    const v = document.createElement("video");
    v.id = "xm-panel-video";
    v.muted = true;
    v.playsInline = true;
    v.srcObject = c.captureStream(5);
    document.body.append(v);
    await v.play();
    return !v.paused;
  });

  await p.waitForFunction(() => getComputedStyle(document.getElementById("xm-post-scrim")).opacity === "0");
  await p.evaluate(() => {
    window.__postScrimFrame0 = null;
    const obs = new MutationObserver(() => {
      if (!document.documentElement.hasAttribute("data-xm-post-open")) return;
      const pscs = getComputedStyle(document.getElementById("xm-panel-scrim"));
      const postScrimCs = getComputedStyle(document.getElementById("xm-post-scrim"));
      window.__postScrimFrame0 = {
        panelScrimVis: pscs.visibility,
        panelScrimOpacity: pscs.opacity,
        postScrimVis: postScrimCs.visibility,
        postScrimOpacity: postScrimCs.opacity,
        postScrimTransition: postScrimCs.transitionProperty,
      };
      obs.disconnect();
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-xm-post-open"] });
  });

  await frameOf("/inkks").locator('article p[dir=auto][lang]').click();
  await p.waitForFunction(() => document.documentElement.matches("[data-xm-post-open]:not([data-xm-post-loading])"));

  const stacked = await p.evaluate(() => {
    const panelScrim = document.getElementById("xm-panel-scrim");
    const panel = document.getElementById("xm-panel");
    const postScrim = document.getElementById("xm-post-scrim");
    const post = document.getElementById("xm-post");
    const pscs = getComputedStyle(panelScrim);
    const postCs = getComputedStyle(post);
    const postScrimCs = getComputedStyle(postScrim);
    const probe = (id) => {
      const existing = document.getElementById(id);
      if (existing) return Number(getComputedStyle(existing).zIndex);
      const el = document.createElement("div");
      el.id = id;
      document.body.append(el);
      const z = Number(getComputedStyle(el).zIndex);
      el.remove();
      return z;
    };
    const peekZ = probe("xm-acct-peek");
    const wheelZ = probe("xm-acct-wheel");
    const handoffZ = probe("xm-acct-handoff");
    const panelVideo = document.querySelector("#xm-panel iframe[data-xm-shown]").contentDocument.getElementById("xm-panel-video");
    const frame0 = window.__postScrimFrame0;
    delete window.__postScrimFrame0;
    return {
      frame0,
      panelVideoPaused: panelVideo.paused,
      panelScrimVis: pscs.visibility,
      panelScrimOpacity: pscs.opacity,
      postContain: postCs.contain,
      postIso: postCs.isolation,
      postBackface: postCs.backfaceVisibility,
      postScrimBackface: postScrimCs.backfaceVisibility,
      postScrimBlur: postScrimCs.backdropFilter,
      z: {
        panelScrim: Number(pscs.zIndex),
        panel: Number(getComputedStyle(panel).zIndex),
        peek: peekZ,
        wheel: wheelZ,
        handoff: handoffZ,
        postScrim: Number(postScrimCs.zIndex),
        post: Number(postCs.zIndex),
      },
    };
  });
  check("opening reused post over side panel hits frame-0 opaque post scrim, pauses panel video, hides panel scrim at opacity 1, and obeys the unified z-index ladder",
    panelPlaying && stacked.frame0?.panelScrimVis === "hidden" && stacked.frame0?.panelScrimOpacity === "1" &&
    stacked.frame0?.postScrimVis === "visible" && stacked.frame0?.postScrimOpacity === "1" &&
    stacked.frame0?.postScrimTransition === "none" && stacked.panelVideoPaused &&
    stacked.panelScrimVis === "hidden" && stacked.panelScrimOpacity === "1" &&
    stacked.postContain === "strict" && stacked.postIso === "isolate" && stacked.postBackface === "hidden" &&
    stacked.postScrimBackface === "hidden" && stacked.postScrimBlur.includes("blur") &&
    stacked.z.panelScrim === 44 && stacked.z.panel === 45 && stacked.z.peek === 46 &&
    stacked.z.wheel === 47 && stacked.z.handoff === 47 && stacked.z.postScrim === 48 &&
    stacked.z.post === 49, stacked);

  // Closing #xm-post restores #xm-panel-scrim visibility immediately with opacity still 1.
  await p.keyboard.press("Escape");
  const restoredScrim = await p.evaluate(() => {
    const cs = getComputedStyle(document.getElementById("xm-panel-scrim"));
    return { postOpen: document.documentElement.hasAttribute("data-xm-post-open"), vis: cs.visibility, opacity: cs.opacity };
  });
  check("closing post over side panel reveals panel scrim immediately at full opacity",
    !restoredScrim.postOpen && restoredScrim.vis === "visible" && restoredScrim.opacity === "1", restoredScrim);

  // Root <html> attribute shield restores active panel-loading, post-loading, post-open, and post-media.
  await p.keyboard.press("Escape");
  await frames(p);
  const panelLoadShield = await p.evaluate(async () => {
    const link = document.querySelector('nav a[href="/explore"]');
    link.click();
    const hadLoading = document.documentElement.hasAttribute("data-xm-panel-loading");
    document.documentElement.removeAttribute("data-xm-panel-loading");
    document.documentElement.removeAttribute("data-xm-panel-open");
    await Promise.resolve();
    return {
      hadLoading,
      loadingRestored: document.documentElement.hasAttribute("data-xm-panel-loading"),
      openRestored: document.documentElement.hasAttribute("data-xm-panel-open"),
    };
  });
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-panel-loading"));
  await p.keyboard.press("Escape");
  await frames(p);

  await postFrameOf().evaluate(() => { window.__postDelay = 250; });
  const postShield = await p.evaluate(async () => {
    const link = document.querySelector('[data-xm-placed] article a[role="link"]');
    link.setAttribute("href", "/x/status/5004");
    link.querySelector("time").click();
    const hadLoading = document.documentElement.hasAttribute("data-xm-post-loading");
    document.documentElement.removeAttribute("data-xm-post-open");
    document.documentElement.removeAttribute("data-xm-post-loading");
    await Promise.resolve();
    return {
      hadLoading,
      soloScrimTransition: getComputedStyle(document.getElementById("xm-post-scrim")).transitionProperty,
      openRestored: document.documentElement.getAttribute("data-xm-post-open") === "",
      loadingRestored: document.documentElement.hasAttribute("data-xm-post-loading"),
    };
  });
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-post-loading"));
  await postFrameOf().locator(".focal-photo").click();
  await frames(p);
  const mediaShield = await p.evaluate(async () => {
    const hadMedia = document.documentElement.hasAttribute("data-xm-post-media");
    document.documentElement.setAttribute("data-xm-post-open", "wrong");
    document.documentElement.removeAttribute("data-xm-post-media");
    await Promise.resolve();
    return {
      hadMedia,
      openRestored: document.documentElement.getAttribute("data-xm-post-open") === "",
      mediaRestored: document.documentElement.hasAttribute("data-xm-post-media"),
      loadingStayedClear: !document.documentElement.hasAttribute("data-xm-post-loading"),
    };
  });
  check("root html shield synchronously restores active panel/post loading, open, and media attributes",
    panelLoadShield.hadLoading && panelLoadShield.loadingRestored && panelLoadShield.openRestored &&
    postShield.hadLoading && postShield.soloScrimTransition === "opacity" && postShield.openRestored && postShield.loadingRestored &&
    mediaShield.hadMedia && mediaShield.openRestored && mediaShield.mediaRestored && mediaShield.loadingStayedClear,
    { panelLoadShield, postShield, mediaShield });

  await p.keyboard.press("Escape");
  await frames(p);
  await p.keyboard.press("Escape");
  await frames(p);
  await p.evaluate(() => {
    const v = document.getElementById("xm-bg-video");
    v?.srcObject?.getTracks().forEach((t) => t.stop());
    v?.remove();
    const pv = document.querySelector("#xm-panel iframe[data-xm-href='/inkks']")?.contentDocument?.getElementById("xm-panel-video");
    pv?.srcObject?.getTracks().forEach((t) => t.stop());
    pv?.remove();
    window.scrollTo(0, 0);
  });
  await frames(p, 3);
}


finish();
} finally {
  await close();
}
