// End-to-end checks for x-web settings, popup, dialogs, post media, and framing guards.
import { frames, beforeAttachTimeout, popupReady, setMute, expireAnchor } from "./helpers.mjs";
import { checkWindowList } from "./window-e2e.mjs";
import { checkHelp } from "./help.mjs";
import { startE2E } from "./e2e-harness.mjs";

const { extId, ctx, p, hits, errors, state, check, panelState, frameOf, postFrameOf, railLink, finish, close } = await startE2E("x-web");

try {
{
  await p.goto("https://x.com/home");
  await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
  await frames(p, 3);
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

    const currentVer = await popup.evaluate(() => chrome.runtime.getManifest().version);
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
await p.setViewportSize({ width: 1200, height: 900 });
await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-on"));
await p.setViewportSize({ width: 1600, height: 900 });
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
  const expect = (name, ok, detail) => check((state.inHouse ? "Np " : "TanStack ") + name, ok, detail);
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
state.inHouse = true;
await checkPostMedia();
await checkWindowList(p, check);
state.inHouse = false;

// ---- a third party still can't frame x.com ------------------------------------------
const before3 = hits.length;
const q = await ctx.newPage();
await q.goto("https://third.test/");
const framed = q.frames().find((x) => x !== q.mainFrame());
check("a third-party page still can't frame x.com", hits.slice(before3).includes("/notifications") && framed?.url() !== "https://x.com/notifications", framed?.url());


finish();
} finally {
  await close();
}
