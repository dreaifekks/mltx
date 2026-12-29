// End-to-end checks for client-web (v0.4.3) settings, popup, written entry, and framing guards.
import { frames, beforeAttachTimeout, popupReady, setMute, expireAnchor } from "./helpers.mjs";
import { checkHelp } from "./help.mjs";
import { startE2E } from "./e2e-harness.mjs";

const { extId, ctx, p, hits, errors, state, check, panelState, frameOf, postFrameOf, railLink, finish, close } = await startE2E("client-web");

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

// ---- errors fall back to X's own page, with nothing left on top ---------------------
await p.goto("https://x.com/home");
await p.waitForFunction(() => document.querySelector("[data-xm-placed]")?.offsetHeight > 0);
await railLink("Notifications").click();
await frames(p);
await p.evaluate(() => { window.__err = console.error; console.error = () => {}; window.scroller._getHeight = null; });
await p.setViewportSize({ width: 1200, height: 900 });
await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-on"));
await p.setViewportSize({ width: 1600, height: 900 });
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


finish();
} finally {
  await close();
}
