import { frames } from "./helpers.mjs";

export async function checkWindowList(p, check) {
  // The six native rows settle together. Catch even a one-frame expansion on that pass.
  for (const short of [false, true]) {
    const held = Promise.withResolvers();
    await p.route("**/mock-photo.svg?first", async route => { await held.promise; await route.continue(); }, { times: 1 });
    await p.goto("https://x.com/home?no-list");
    await p.evaluate((short) => {
      document.querySelector('[role="tab"]').click();
      const f = __feed;
      if (short) f.update(f.items.slice(0, 6));
      for (const row of f.nodes.values()) row.style.height = "1700px";
      f.nodes.get("tweet-0").insertAdjacentHTML("afterbegin",
        '<img id="photo" src="/mock-photo.svg?first" loading="lazy" fetchpriority="low">' +
        '<img id="avatar" src="/profile_images/me" loading="lazy" fetchpriority="low">');
      const ref = f.controller.onRowRef;
      f.controller.onRowRef = (key, row) => {
        if (key === "tweet-11" && row) f.expanded = true; // beyond the initial 12 posts
        ref(key, row);
      };
    }, short);
    await p.waitForFunction(() => __feed.nodes.get("tweet-0")?.hasAttribute("data-xm-placed"));
    await frames(p, 3);
    const pending = await p.evaluate(() => ({
      pending: !photo.complete, priority: photo.fetchPriority, avatar: avatar.loading,
      expanded: !!__feed.expanded, pages: __feed.stats.pages,
    }));
    const release = await p.evaluate(() => performance.now());
    held.resolve();
    await p.waitForFunction((short) => photo.naturalWidth && (short ? __feed.stats.pages : __feed.expanded), short, { timeout: 1500 });
    check(`Np waits for first-screen media before ${short ? "calling onNearEnd" : "expanding the slice"}`,
      pending.pending && pending.priority === "high" && pending.avatar === "lazy" && !pending.expanded && !pending.pages, pending);
    if (short) {
      await p.waitForFunction(() => window.__accountWarmups && document.querySelector("#xm-post iframe"));
      check("Np waits a fresh idle interval after media settles", await p.evaluate(release =>
        window.__warmedAt - release >= 450 && window.__accountWarmups === 1, release));
    }
  }

  // Sideways, two 420px cards fill each visible column (8 cards across columns 1..4),
  // putting card 9 (tweet-7) at the head of offscreen column 5 (x = 1528px = clientWidth).
  {
    const heldCol5 = Promise.withResolvers();
    await p.route("**/mock-photo.svg?col5", async route => { await heldCol5.promise; await route.continue(); }, { times: 1 });
    await p.goto("https://x.com/home?no-list");
    await p.evaluate(() => {
      localStorage.setItem("xm-settings", JSON.stringify({ ...__xmCommon.settings(), flow: "h" }));
      dispatchEvent(new Event("xm-settings"));
      document.querySelector('[role="tab"]').click();
      const f = __feed;
      const ref = f.controller.onRowRef;
      f.controller.onRowRef = (key, row) => {
        if (row) {
          row.style.height = "420px";
          if (key === "tweet-7" && !row.querySelector("#col5Photo")) {
            row.insertAdjacentHTML("afterbegin",
              '<img id="col5Photo" src="/mock-photo.svg?col5" loading="lazy" fetchpriority="low">');
          }
          if (key === "tweet-14") f.expanded = true;
        }
        ref(key, row);
      };
      for (const row of f.nodes.values()) row.style.height = "420px";
    });
    await p.waitForFunction(() => __feed.nodes.get("tweet-7")?.hasAttribute("data-xm-placed"));
    await frames(p, 4);
    const sidewaysMedia = await p.evaluate(() => ({
      at: __feed.nodes.get("tweet-7").style.getPropertyValue("--xm-at"),
      view: __feed.el.clientWidth,
      pending: !col5Photo.complete,
      priority: col5Photo.fetchPriority,
      expanded: !!__feed.expanded,
    }));
    heldCol5.resolve();
    await p.evaluate(() => {
      localStorage.setItem("xm-settings", JSON.stringify({ ...__xmCommon.settings(), flow: "v" }));
      dispatchEvent(new Event("xm-settings"));
    });
    check("Np sideways excludes the offscreen fifth column at PAD + 4 * stride from first-screen high priority",
      sidewaysMedia.at.startsWith(sidewaysMedia.view + "px ") && sidewaysMedia.pending &&
      sidewaysMedia.priority !== "high" && sidewaysMedia.expanded, sidewaysMedia);
  }

  // The leading control plus three cards still needs another page to fill four columns.
  await p.goto("https://x.com/home?no-list");
  await p.evaluate(() => {
    document.querySelector('[role="tab"]').click();
    const f = __feed;
    f.nextPage = [f.tweet(9001)];
    f.update([null, ...f.items.slice(0, 3)]);
  });
  await p.waitForFunction(() => __feed.nodes.get("tweet-9001")?.hasAttribute("data-xm-placed"), null, { timeout: 1500 });
  check("Np paginates a sparse first row even with a leading control", await p.evaluate(() => __feed.stats.pages > 0));

  await p.goto("https://x.com/home");
  await p.waitForFunction(() => window.__feed?.el.querySelectorAll("[data-xm-placed]").length > 20);
  await frames(p, 6);
  const board = await p.evaluate(() => {
    const { el, stats, connected, controller, state } = __feed;
    const { v } = __xmCommon.timeline();
    window.adapter = v;
    const commits = stats.commits;
    controller.promotePostPaint();
    controller.syncSpaceBelow();
    controller.scheduleIdleOverscan();
    for (let i = 0; i < 10; i++) v.notify(false);
    const wanted = v.getVirtualIndexes();
    const rows = [...el.querySelectorAll("li[data-index]")];
    return {
      stable: commits === stats.commits && v === __xmCommon.timeline().v,
      full: el.offsetWidth === document.querySelector("main").offsetWidth && el.offsetWidth > 1200,
      contiguous: rows.length === Math.max(...wanted) - Math.min(...wanted) + 1 &&
        rows.every((row, i) => +row.dataset.index === Math.min(...wanted) + i) && rows.length > wanted.length,
      junk: rows.some((row) => row.hasAttribute("data-xm-placed") && __feed.junk.includes(__feed.items[row.dataset.index])),
      keys: state.window.keys === __feed.config.keys && v.options.getItemKey(1) === "tweet-0",
      connected, stats,
    };
  });
  check("Np expands the nested 600px wrapper and mounts one slice without placing ads", board.full && board.contiguous && !board.junk && board.keys, board);
  check("Np disconnects once and idle notifications never render", board.stable && !board.connected && board.stats.destroys === 1 &&
    board.stats.idleCancelled === 1 && board.stats.syncs === 1 && !board.stats.promoted && !board.stats.spaced, board.stats);
  await p.evaluate(() => {
    __xmCommon.settings().mute = ["post tweet-0"];
    scrollTo(0, 0);
  });
  await p.waitForSelector('li[data-key="tweet-0"][data-xm-muted]', { state: "attached" });
  await p.evaluate(() => scrollTo(0, 1800));
  await p.waitForFunction(() => __feed.state.window.startIndex > 0);
  await frames(p, 6);
  const refresh = await p.evaluate(() => {
    const f = __feed;
    const y = scrollY;
    const keys = adapter.getVirtualIndexes().map((i) => f.items[i].entry_id);
    const previous = f.api.current;
    f.api.current = { ...f.native };
    f.update([f.tweet(5004), ...f.items]);
    const w = f.state.window;
    return {
      y, after: scrollY, stable: adapter === __xmCommon.timeline().v,
      bridged: previous.scrollTo === f.native.scrollTo && f.api.current.scrollTo !== f.native.scrollTo,
      fresh: w.keys === f.config.keys && w.anchorKey === keys[0] && w.anchorIndex === w.startIndex &&
        w.keys[w.startIndex] === keys[0] && w.keys[w.endIndex] === keys.at(-1),
      recycled: f.stats.recycled, jumps: f.stats.jumps,
    };
  });
  check("Np follows keys across a Relay prepend on the committed fiber without settling scroll", refresh.stable &&
    refresh.fresh && refresh.bridged && refresh.y > 1200 && refresh.after === refresh.y && !refresh.jumps && refresh.recycled > 0, refresh);
  await frames(p);
  const pool = await p.evaluate(() => {
    const slots = [...__feed.el.querySelectorAll("li[hidden]")];
    const clean = slots.every((row) => !row.matches("[data-key],[data-index],[data-xm-placed],[data-xm-muted],[data-xm-chain],[data-xm-focal]") &&
      !row.style.getPropertyValue("--xm-at") && !row.style.getPropertyValue("--xm-top"));
    return { count: slots.length, clean, muted: !!__feed.el.querySelector("li[data-xm-muted]") };
  });
  check("Np clears pooled rows and recycled mute state", pool.count >= 2 && pool.clean && !pool.muted, pool);
  const unattrClean = await p.evaluate(async () => {
    __feed.el.removeAttribute("data-virtualized");
    const row = __feed.el.querySelector("li[data-key]");
    row.setAttribute("data-xm-placed", "");
    row.style.setProperty("--xm-at", "12px 34px");
    const prev = row.dataset.key;
    row.dataset.key = prev + "-recycled";
    // Check at MutationObserver delivery, before the next layout frame
    // can legitimately place the recycled slot again.
    await Promise.resolve();
    const cleared = !row.hasAttribute("data-xm-placed") && !row.style.getPropertyValue("--xm-at");
    row.dataset.key = prev;
    __feed.el.setAttribute("data-virtualized", "");
    return cleared;
  });
  check("Np clears recycled LI slots even when UL omits data-virtualized", unattrClean);
  const paged = await p.evaluate(async () => {
    __xmCommon.settings().mute = [];
    __feed.nextPage = [__feed.tweet(8000)];
    for (let i = 0; i < 50; i++) {
      scrollTo(0, document.documentElement.scrollHeight);
      await window.__frames(3);
      if (__feed.el.querySelector('[data-key="tweet-8000"][data-xm-placed]')) return __feed.stats.pages > 0;
    }
    return false;
  });
  check("Np's board paginates through the parent list", paged);
  await p.evaluate(() => {
    __feed.api.current.scrollTo(0);
    scrollTo(0, 450);
  });
  await p.waitForFunction(() => scrollY === 0 && __feed.state.window.startIndex === 0);
  check("Np's Home action holds the board at the top", await p.evaluate(() => !__feed.stats.nativeScrolls));
  await p.locator("#xm-flow-btn").click();
  await p.waitForFunction(() => __feed.el.scrollWidth > innerWidth * 1.5);
  await p.evaluate(() => {
    __feed.el.scrollLeft = 850;
    __feed.api.current.scrollToIndex(0);
  });
  check("Np's scrollToIndex resets sideways flow too", await p.evaluate(() => !__feed.el.scrollLeft && !__feed.stats.nativeScrolls));
  await p.locator("#xm-flow-btn").click();

  const native = () => p.evaluate(() => {
    const { connected, api, native, controller, methods, cleanup, el } = __feed;
    return connected && typeof cleanup === "function" && Object.keys(methods).every((key) => methods[key] === controller[key]) &&
      Object.keys(native).every((key) => native[key] === api.current[key]) && el.offsetWidth <= 600 &&
      !document.querySelector("[data-xm-board],[data-xm-placed]") && parseFloat(el.style.height) > 20000 &&
      [...el.querySelectorAll("li[data-index]")].every((row) => row.style.transform === "translateY(" + controller.handle.getItemOffset(row.dataset.key) + "px)") &&
      !document.adoptedStyleSheets.length && !getComputedStyle(document.documentElement).getPropertyValue("--xm-colw").trim();
  });
  await p.setViewportSize({ width: 899, height: 900 });
  await p.waitForFunction(() => __feed.connected);
  await p.evaluate(() => scrollTo(0, 3500));
  await p.waitForFunction(() => __feed.state.window.startIndex > 0);
  check("Np reconnects native measurements, scroll and cleanup below 900px", await native());
  await p.setViewportSize({ width: 1600, height: 900 });
  await p.waitForSelector("[data-xm-placed]");
  await p.evaluate(() => history.replaceState(null, "", "/explore"));
  await p.waitForFunction(() => __feed.connected);
  check("Np restores X on leaving home", await native());
  await p.evaluate(() => history.replaceState(null, "", "/home"));
  await p.waitForSelector("[data-xm-placed]");
  check("Np re-adopts a single stylesheet and restores board variables on returning to home", await p.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return document.adoptedStyleSheets.length === 1 && Boolean(cs.getPropertyValue("--xm-colw").trim()) &&
      Boolean(cs.getPropertyValue("--xm-flow-size").trim());
  }));
  await p.evaluate(() => __feed.api.current.scrollTo(0));

  await p.locator('nav a[href="/notifications"]').click();
  const panel = p.frameLocator("#xm-panel iframe[data-xm-shown]");
  const width = await panel.locator("ul[data-virtualized]").evaluate((el) => [el.offsetWidth, el.ownerDocument.documentElement.clientWidth]);
  check("Np's nested timeline fills the side panel", width[0] > 600 && width[0] === width[1], width);
  await p.locator('nav a[href="/notifications"]').click();
  await p.locator('[data-xm-placed] [data-href="/x/status/5004"] p').click();
  const post = p.frameLocator("#xm-post iframe");
  await post.locator('li[data-xm-focal][data-index="3"]').waitFor();
  const frame = p.frames().find((f) => f.url().endsWith("/x/status/5004"));
  const geometry = await frame.evaluate(() => {
    const { el, nodes, connected, controller } = __thread;
    const prefix = [...el.querySelectorAll("[data-xm-focal],[data-xm-chain]")];
    const sort = el.querySelector("[data-xm-sort]").getBoundingClientRect();
    const reply = el.querySelector('li[data-index="4"]').getBoundingClientRect();
    return {
      connected, fixed: prefix.length === 4 && prefix.every((row) => getComputedStyle(row).position === "fixed" && !nodes.has(row.dataset.key)),
      left: reply.left, split: innerWidth * 0.666, top: reply.top, sort: sort.bottom, scrollHeight: document.documentElement.scrollHeight,
      offset: controller.handle.getItemOffset("conversationthread-5900"), margin: parseFloat(getComputedStyle(el).marginTop),
    };
  });
  check("Np pins a deep conversation and starts replies just under the sort bar", geometry.connected && geometry.fixed &&
    Math.abs(geometry.left - geometry.split) < 2 && Math.abs(geometry.top - geometry.sort) < 1 && geometry.margin === -geometry.offset &&
    Math.abs(geometry.scrollHeight - geometry.sort - 40 * 120) < 2, geometry);

  const firstPaint = await frame.evaluate(async () => {
    scrollTo(0, 3800);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return document.querySelectorAll("main [data-xm-chain], main [data-xm-focal]").length;
  });
  await frame.waitForFunction(() => __thread.state.window.endIndex >= 36);
  await frames(frame);
  const deep = await frame.evaluate(() => {
    const { el, state, stats, nodes } = __thread;
    const focal = el.querySelector("[data-xm-focal]");
    const reply = el.querySelector('li[data-index="36"]');
    return {
      scroll: scrollY, requested: stats.requested, start: state.window.startIndex, pages: stats.pages,
      chain: el.querySelectorAll("[data-xm-chain]").length, focal: focal?.dataset.key,
      reply: reply?.getBoundingClientRect().top, observed: [...nodes.keys()].some((key) => key.startsWith("tweet-")),
      fixed: focal?.querySelector("[data-xm-composer]")?.getBoundingClientRect().bottom === innerHeight,
    };
  });
  check("Np keeps chain and focal mounted through 30+ native replies", firstPaint === 4 && deep.pages > 0 && deep.requested?.[0] > 20 && !deep.start && deep.chain === 3 &&
    deep.focal === "tweet-5004" && deep.fixed && !deep.observed && deep.reply > 0 && deep.reply < 300, deep);
  await frame.evaluate(() => {
    document.querySelector("[data-xm-composer] .cursor-text").click();
    document.querySelector("[data-xm-focal] article").style.height = "600px";
  });
  await frames(frame);
  check("Np ignores left pane and composer resizes while scrolled down", await frame.evaluate((y) =>
    scrollY === y && !__thread.stats.jumps && document.querySelector("[data-xm-composer] textarea") && __thread.connected, deep.scroll));
  await frame.evaluate(() => document.querySelector("a.activity").click());
  await post.locator("[data-xm-snapshot] [data-xm-focal]").waitFor();
  check("Np unpins on /quotes and keeps an inert conversation snapshot", await frame.evaluate(() =>
    location.pathname.endsWith("/quotes") && document.querySelectorAll("[data-xm-snapshot] [data-xm-chain][inert]").length === 3 &&
    !__thread.el.style.getPropertyValue("--xm-prefix") && __thread.controller.onRowRef === __thread.methods.onRowRef &&
    __thread.controller.syncAfterCommit === __thread.methods.syncAfterCommit && !__thread.connected));
  await frame.evaluate(() => {
    history.replaceState(null, "", "/x/status/6100");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await post.locator('main [data-xm-focal][data-key="tweet-6100"]').waitFor();
  check("Np cancels the last pinned row's size on a thread without replies", await frame.evaluate(() =>
    parseFloat(__thread.el.style.getPropertyValue("--xm-prefix")) === __thread.controller.handle.getItemSize("tweet-6100") &&
    document.documentElement.scrollHeight === innerHeight && !__thread.nodes.size));
  await frame.evaluate(() => {
    __thread.update([null, ...__thread.items]);
  });
  await frames(frame);
  check("Np post view tolerates a null leading-row item in thread items", await frame.evaluate(() =>
    !!document.querySelector('main [data-xm-focal][data-key="tweet-6100"]') && document.documentElement.hasAttribute("data-xm-post")));
  await p.keyboard.press("Escape");
  await p.waitForSelector("html:not([data-xm-post-open])");

  const leading = await p.evaluate(async () => {
    scrollTo(0, 0);
    await window.__frames(9);
    __feed.update([null, ...__feed.items]);
    await window.__frames(9);
    const row = __feed.el.querySelector('li[data-key="leading-row"]');
    const btn = row?.querySelector("#leading-btn");
    const placed = row?.hasAttribute("data-xm-placed");
    const at = row?.style.getPropertyValue("--xm-at");
    const fullBtn = !!btn && btn.offsetWidth === row.offsetWidth;
    const xmOn = document.documentElement.hasAttribute("data-xm-on");
    btn?.addEventListener("click", () => {
      const fresh = { ...__feed.tweet(9950), sort_index: "2999999999999999999" };
      __feed.update([fresh, ...__feed.items.filter(Boolean)]);
    });
    btn?.click();
    await window.__frames(9);
    const gone = !__feed.el.querySelector('li[data-key="leading-row"]');
    const freshPlaced = !!__feed.el.querySelector('li[data-key="tweet-9950"][data-xm-placed]');
    return { placed, at, fullBtn, xmOn, gone, freshPlaced };
  });
  check("Np places null leading-row at head of column 1 without crashing and flushes new posts on click",
    leading.xmOn && leading.placed && leading.at === "12px 12px" && leading.fullBtn && leading.gone && leading.freshPlaced, leading);

  // A fast local response can complete before the next promotion pass.
  let held;
  await p.route("**/mock-photo.svg?promotion", route => { held = route; }, { times: 1 });
  const media = await p.evaluate(async () => {
    scrollTo(0, 0);
    await window.__frames(9);
    const visible = [...__feed.el.querySelectorAll("li[data-xm-placed]")].find((li) => {
      const r = li.getBoundingClientRect();
      return r.top >= 0 && r.bottom < innerHeight && li.querySelector("article");
    });
    const wrap = document.createElement("div");
    wrap.innerHTML = '<img id="xm-test-vis-img" src="/mock-photo.svg?promotion" loading="lazy" fetchpriority="low">' +
      '<div class="x-avatar"><img id="xm-test-avatar-img" src="/mock-photo.svg" loading="lazy" fetchpriority="low"></div>';
    visible.querySelector("article").append(wrap);
    await window.__frames(9);
    const visImg = document.getElementById("xm-test-vis-img");
    const avImg = document.getElementById("xm-test-avatar-img");
    const out = {
      visLoading: visImg.loading,
      visFp: visImg.getAttribute("fetchpriority"),
      avLoading: avImg.loading,
      avFp: avImg.getAttribute("fetchpriority"),
    };
    wrap.remove();
    return out;
  });
  await held?.continue();
  check("Np promotes visible card media from lazy/low to eager without touching avatars",
    media.visLoading === "eager" && media.visFp === "high" && media.avLoading === "lazy" && media.avFp === "low", media);

  await p.evaluate(() => {
    window.failures = 0;
    const log = console.error;
    window.origNotify = adapter.notify;
    console.error = (...args) => args[0] === "[x-masonry]" ? failures++ : log(...args);
    adapter.notify = () => { throw Error("changed virtualizer"); };
    __feed.update([...__feed.items, __feed.tweet(8001)]);
  });
  await p.waitForFunction(() => failures >= 3, null, { timeout: 3000 });
  check("Np recovers native layout after three errors even with a broken notify", await native() &&
    await p.evaluate(() => failures === 3 && __feed.stats.connects === __feed.stats.destroys + 1));

  await p.evaluate(() => {
    adapter.notify = window.origNotify;
    history.replaceState(null, "", "/explore");
  });
  await frames(p);
  await p.evaluate(() => history.replaceState(null, "", "/home"));
  await p.waitForSelector("[data-xm-placed]");
  check("Np self-heals on returning to /home after a transient three-error fallback",
    await p.evaluate(() => document.documentElement.hasAttribute("data-xm-on") &&
      document.adoptedStyleSheets.length === 1 && document.querySelectorAll("[data-xm-placed]").length > 10));
}
