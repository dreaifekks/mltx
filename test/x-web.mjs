// The parts of the x-web desktop shell exercised by mock-*-e2e. The server route
// matters: hydrating the HTML for one route at another URL must fail the tests.
export const NAV = {
  Home: "/home", Explore: "/explore", Notifications: "/notifications", Chat: "/i/chat",
  Bookmarks: "/i/bookmarks", Profile: "/inkks",
};

const tabs = ["For you", "Following", "List A", "List B"];

export const page = (path, windowList = null, journey = false) => `<!doctype html><html lang="en" data-app-version="mock" data-theme="light"><head>
<style>
* { box-sizing:border-box }
html[data-theme=dark] { color-scheme:dark; background:#000; color:#e7e9ea }
html[data-theme=light] { color-scheme:light; background:#fff; color:#14171a }
body { margin:0; background:inherit; font:16px sans-serif }
a { color:inherit }
.mt-2.flex { display:flex; margin-top:8px }
.ms-auto { margin-inline-start:auto }
[data-app-frame] { max-width:1024px; margin:auto; --x-sidebar-wide:0; --x-main-column-width:600px }
@media (min-width:1280px) { [data-app-frame] { max-width:1280px; --x-sidebar-wide:1 } }
#grid { display:grid; grid-template-columns:auto 1fr; min-height:100vh }
#rail { --x-sidebar-open:1; --x-sidebar-expanded:calc(var(--x-sidebar-wide)*var(--x-sidebar-open)); width:calc(72px + 184px * var(--x-sidebar-expanded)); position:sticky; top:0; height:100vh; overflow:hidden; display:flex; flex-direction:column }
#logo { display:block; width:50px; height:50px; margin:3px 0 3px 12px }
nav { overflow-y:auto; padding:12px }
nav a { display:flex; height:48px; align-items:center }
nav a span { display:flex; align-items:center; padding:10px }
nav a b { display:block; width:28px }
nav a i { max-width:calc(160px * var(--x-sidebar-expanded)); overflow:hidden }
#columns { min-width:0; display:grid; grid-template-columns:var(--x-main-column-width) minmax(0,1fr) }
main { margin:auto; margin-top:0; max-width:var(--x-main-column-width); min-width:0; width:100%; border-inline:1px solid rgb(47,51,54) }
#bar { position:sticky; top:0; z-index:20; height:57px; backdrop-filter:blur(12px) }
#tab-box { display:flex; height:56px }
[role=tablist] { display:flex; flex:1; overflow-x:auto }
[role=tab] { position:relative; padding:16px; flex:1 }
#composer { height:110px }
#timeline { max-width:var(--x-timeline-max-width,600px); margin:auto }
[data-top-chrome-follow] { position:sticky; top:73px; z-index:10; display:flex; height:0; justify-content:center }
[data-top-chrome-follow] button { height:36px }
ul { margin:0; padding:0; position:relative; list-style:none }
li[data-index] { position:absolute; inset:0 auto auto 0; width:100% }
p { margin:5px 0 }
.post-media { display:flex; flex-direction:column; margin-inline:24px }
.post-media .relative { position:relative }
.post-media .overflow-hidden { overflow:hidden }
.post-media .h-0 { height:0 }
.post-media .h-full { height:100% }
.post-media .absolute { position:absolute; inset:-2px 0 }
.post-media .overflow-x-auto { display:flex; overflow-x:auto; scrollbar-width:none }
.post-media .shrink-0 { flex-shrink:0 }
.post-media img.w-full { display:block; width:100%; object-fit:cover }
[data-slot=xds-dock] { position:fixed; inset:20px; pointer-events:none; display:flex; flex-direction:column; justify-content:flex-end; align-items:flex-end; gap:12px; z-index:40 }
[data-slot=xds-dock] > * { pointer-events:auto }
.drawer { width:52px; height:52px; overflow:hidden; border-radius:16px; background:rgba(0,0,0,.65) }
.drawer button { width:100%; height:100% }
#portal { position:fixed; inset:0; z-index:50; pointer-events:none }
</style>
<script>
window.__onAtHead=document.documentElement.hasAttribute("data-xm-on");
window.__pendingAtHead=document.documentElement.hasAttribute("data-xm-post-pending");
const applyTheme=()=>{
  const mode=document.cookie.match(/(?:^|; )night_mode=([^;]*)/)?.[1];
  document.documentElement.dataset.theme=mode==="0"?"light":mode==="1"||mode==="2"||matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
};
applyTheme();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change",applyTheme);
</script></head><body>
<div data-app-frame><div id="grid">
<div><div id="rail" class="[--x-sidebar-expanded:calc(var(--x-sidebar-wide)*var(--x-sidebar-open))]">
<div><a id="logo" href="/home">X</a></div>
<div><nav>${Object.entries(NAV).map(([name, url]) => `<a href="${url}"><span><b>●</b><i>${name}</i></span></a>`).join("")}${journey ? '<a href="/compose/articles"><span><b>●</b><i>Articles</i></span></a>' : ""}
<button type="button" id="rail-more" aria-label="More menu items" aria-haspopup="menu" data-slot="xds-menu-trigger"><span class="x-avatar">More</span></button></nav>
<div><button id="rail-compose">+</button></div></div>
<div><button type="button" id="account-switcher" aria-label="Account menu" aria-haspopup="menu"><div class="x-avatar"><img width="32" height="32" src="/mock-photo.svg" loading="lazy" fetchpriority="low"></div></button></div>
</div></div>
<div id="columns"><main><div>
${path === "/home" ? `<header id="bar" class="x-page-header-surface"><div><div id="tab-box"><div role="tablist" class="overflow-x-auto">
${tabs.map((t, i) => `<button role="tab" aria-selected="${!i}"><span><span>${t}</span><span style="position:absolute;visibility:hidden">${t}</span><span><svg width="8" height="8"></svg></span></span></button>`).join("")}
</div><button>+</button></div></div></header><div id="composer"><form><textarea></textarea></form></div>` : '<div class="x-page-header-surface">Post</div>'}
<div id="content"><section><div><div role="status" data-top-chrome-follow></div><div id="timeline"></div></div></section></div>
</div></main><aside>right</aside></div></div></div>
<div data-slot="xds-dock"><div class="drawer"><button id="grok">G</button><div role="region" hidden></div></div><div class="drawer"><button>C</button><div role="region" hidden></div></div></div>
<div role="presentation" id="portal"></div>
${journey ? '<div hidden id="S:0">stream</div><script>window.$RS = id => document.getElementById(id).remove(); $RS("S:0")</script>' : ""}
<script>(${startApp})(${JSON.stringify(path)}, ${windowList}, ${journey})</script></body></html>`;

// Runs in the page. Like x-web, the renderer sets options on every render,
// keys sizes and DOM nodes by entry_id, and reads the range by array identity.
function startApp(serverRoute, windowList, journey) {
  const params = new URLSearchParams(location.search);
  const slow = params.has("slow");
  window.__moreMenuClicks = window.__moreWarmups = 0;
  const more = document.querySelector("#rail-more");
  more.onclick = () => window.__moreMenuClicks++;
  more.__reactFiber$mock = { memoizedProps: { handle: "more", onPointerOver() { window.__moreWarmups++; } } };
  window.__accountWarmups = 0;
  document.querySelector("#account-switcher").__reactFiber$mock = { return: { memoizedProps: {
    accounts: [{ avatarUrl: "/mock-photo.svg?alt" }],
    onPointerOver() { window.__accountWarmups++; window.__warmedAt = performance.now(); },
  } } };
  if (journey && serverRoute === "/home") {
    // The server owns the full document. Capture its children before interactive.
    const expected = new Set(document.body.children);
    const html = document.documentElement;
    const attrs = { style: null, lang: "en", "data-app-version": "mock", "data-theme": html.dataset.theme };
    window.__hydrationErrors = [];
    function hydrateDocument() {
      for (const child of document.body.children) {
        if (!expected.has(child)) window.__hydrationErrors.push(child.id ? "#" + child.id : child.tagName);
      }
      for (const [name, value] of Object.entries(attrs)) {
        if (html.getAttribute(name) !== value) window.__hydrationErrors.push(name);
      }
      document.__reactContainer$mock = {};
      html.__reactFiber$mock = {};
      document.body.__reactFiber$mock = {};
      // A full-document recovery can remove extension attributes between frames.
      html.removeAttribute("data-xm-ui");
      html.removeAttribute("data-xm-on");
      queueMicrotask(() => {
        window.__shielded = html.matches('[data-xm-ui="x-web"][data-xm-on]');
        window.__hydrated = true;
      });
    }
    addEventListener("DOMContentLoaded", () => setTimeout(hydrateDocument, params.has("no-list") ? 50 : 0));
  }
  if (location.pathname !== serverRoute) throw Error("Wrong HTML for this route");
  window.__loadId = Math.random();
  window.__xPops = 0;
  window.__topOk = window !== window.top;
  document.getElementById("grok").onclick = () => window.__grokClicks = (window.__grokClicks || 0) + 1;
  const root = document.getElementById("timeline");
  const layers = document.getElementById("portal");
  let view;
  function virtualList(id, items, renderRow) {
    if (windowList) {
      view?.destroy();
      return windowList(root, id, items, renderRow, journey && serverRoute === "/home");
    }
    const el = document.createElement("ul");
    root.replaceChildren(el);
    const nodes = new Map();
    const sizes = new Map();
    const api = { current: {} };
    let native = [];
    let queued = false;
    // Keep the renderer's own ResizeObserver independent of the public
    // notify hook. The fallback test breaks that hook for the adapter.
    function scheduleRender() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(render);
    }
    const v = {
      options: {},
      elementsCache: nodes,
      getVirtualIndexes: () => native,
      notify: scheduleRender,
      scrollToOffset: (y) => scrollTo(0, y),
      scrollToIndex: (i) => v.scrollToOffset(v.measurementsCache[i].start),
      shouldAdjustScrollPositionOnItemSizeChange: () => true,
      resizeItem(i, height) {
        const key = list.items[i]?.entry_id ?? (i === 0 && list.items[i] === null ? "leading-row" : undefined);
        if (!key || sizes.get(key) === height) return;
        sizes.set(key, height);
        scheduleRender();
      },
      measure() {
        sizes.clear();
        for (const cell of nodes.values()) v.resizeItem(+cell.dataset.index, cell.offsetHeight);
        v.notify(false);
      },
    };
    const list = {
      items, el, v, nativeIndexes: v.getVirtualIndexes, pageAttempts: [],
      update(next) { list.items = next; render(); },
      cell: (key) => nodes.get(key),
      at(key) {
        const cell = nodes.get(key);
        return cell?.hasAttribute("data-xm-placed") ? cell.style.getPropertyValue("--xm-at").split(" ").map(parseFloat) : null;
      },
    };
    // __reactFiber can keep pointing at the previous render.
    const hosts = [{}, {}];
    hosts[0].alternate = hosts[1];
    hosts[1].alternate = hosts[0];
    el.__reactFiber$mock = hosts[0];
    let active = 1;
    function onNearEnd() {
      if (!list.nextPage) return;
      list.pageAttempts.push(performance.now());
      if (list.busy) return;
      const next = list.nextPage;
      list.nextPage = null;
      list.pageLoads = (list.pageLoads || 0) + 1;
      setTimeout(() => list.update([...list.items, ...next]), 60);
    }
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) if (target.isConnected) v.resizeItem(+target.dataset.index, target.offsetHeight);
    });
    function render() {
      queued = false;
      if (!el.isConnected) return;
      const items = list.items;
      const count = items.length;
      const margin = el.getBoundingClientRect().top + scrollY;
      const getItemKey = (i) => i === 0 && items[i] === null ? "leading-row" : items[i].entry_id;
      const rangeExtractor = ({ startIndex, endIndex }) => Array.from({ length: endIndex - startIndex + 1 }, (_, i) => startIndex + i);
      v.options = { count, getItemKey, rangeExtractor, scrollMargin: margin };
      let top = margin;
      v.measurementsCache = items.map((item, index) => {
        const key = getItemKey(index);
        const size = sizes.get(key) ?? 220;
        const start = top;
        top += size;
        return { index, start, end: top, size, key };
      });
      const first = v.measurementsCache.findIndex((row) => row.end >= scrollY);
      const last = v.measurementsCache.findLastIndex((row) => row.start <= scrollY + innerHeight);
      const next = rangeExtractor({ startIndex: Math.max(0, (first < 0 ? count : first) - 2), endIndex: Math.min(count - 1, last + 2) });
      if (native.join() !== next.join()) native = next;
      const indexes = v.getVirtualIndexes();
      const rows = indexes.map((i) => v.measurementsCache[i]);
      const props = { id, api, items, contentKey: count, getItemKey, onNearEnd };
      const renderer = { memoizedProps: { items, virtualItems: rows, virtualizer: v, contentKey: count }, return: { memoizedProps: props } };
      const host = hosts[active ^= 1];
      host.memoizedProps = el.__reactProps$mock = { children: rows };
      host.return = { memoizedProps: { value: {} }, return: renderer };
      el.style.height = (top - margin) + "px";
      const keep = new Set(rows.map((r) => r.key));
      for (const [key, cell] of nodes) if (!keep.has(key)) {
        observer.unobserve(cell);
        cell.remove();
        nodes.delete(key);
      }
      rows.forEach(({ index, start, key }, position) => {
        let cell = nodes.get(key);
        if (!cell) {
          cell = document.createElement("li");
          renderRow(cell, items[index]);
          nodes.set(key, cell);
          observer.observe(cell);
        }
        cell.dataset.index = index;
        if (key === "leading-row") cell.dataset.key = key;
        cell.style.transform = "translateY(" + (start - margin) + "px)";
        cell.style.transition = "var(--x-virtual-row-glide, none)";
        if (el.children[position] !== cell) el.insertBefore(cell, el.children[position] || null);
      });
    }
    render();
    return list;
  }

  if (!windowList) addEventListener("scroll", () => view?.v.notify(false));
  const tweet = (n, field = "itemContent", extra) => ({
    entry_id: "tweet-" + n, sort_index: String(2000000000000000000n - BigInt(n)), is_unread: false,
    content: { __typename: "TimelineTimelineItem", [field]: { __typename: "TimelineTweet", ...extra } },
  });
  const conversation = (n, timeline = "home") => ({
    entry_id: timeline + "-conversation-" + n, sort_index: tweet(n).sort_index,
    content: { __typename: "TimelineTimelineModule", items: [n - 1, n].map((i) => ({ entry_id: "tweet-" + i, item: tweet(i).content })) },
  });

  const caretHtml = '<span style="float:right;display:inline-flex;align-items:center"><button type="button" aria-haspopup="menu" aria-label="More" style="border:0;padding:0;background:none;display:inline-flex"><svg width="16" height="16"></svg></button></span>';

  function post(n, height, text, quote = false) {
    const href = "/x/status/" + n;
    const quoted = "/quoted/status/" + (70000 + n);
    return `<div role="article" data-href="${href}" data-navigation-stop><a href="${href}" style="position:absolute;pointer-events:none"></a>
      <article role="none" style="overflow:hidden;height:${height}px">${caretHtml}<a class="user" href="/someone">@someone</a>
      <a href="${href}" role="link"><time>1h</time></a><p dir="auto" lang="en">${text}</p><button class="like">like</button>
      ${quote ? `<div data-slot="embedded-tweet-frame" role="link" data-href="${quoted}" data-navigation-stop><article><time>2h</time>
      <a href="${quoted}/photo/1" class="photo" style="display:block;height:12px;background:#333"></a>quote</article></div>` : ""}</article></div>`;
  }

  if (serverRoute === "/home") {
    const junk = [
      { ...tweet(9100), entry_id: "promoted-tweet-9100-abcd" },
      tweet(9101, "content", { promoted_metadata: {} }),
      tweet(9104, "content", { promotedMetadata: {} }),
      tweet(9105, "itemContent", { promoted_metadata: {} }),
      tweet(9106, "itemContent", { promotedMetadata: {} }),
      { ...conversation(9102), entry_id: "who-to-follow-9102" },
      { entry_id: "trends-9103", content: { __typename: "TimelineTimelineModule" } },
    ];
    const timelines = new Map();
    const tabs = [...document.querySelectorAll('[role="tab"]')];
    function select(i) {
      if (view) timelines.set(tabs.findIndex((t) => t.getAttribute("aria-selected") === "true"), view.items);
      tabs.forEach((tab, j) => tab.setAttribute("aria-selected", String(i === j)));
      const initial = [
        conversation(1001, i >= 2 ? "list" : "home"),
        tweet(i * 10000, "content"), // one legacy row alongside the current format
        ...Array.from({ length: 134 }, (_, n) => tweet(i * 10000 + n + 1)),
      ];
      if (slow) initial.length = 22;
      else initial.splice(10, 0, ...junk);
      view = virtualList("urt:home:" + i, timelines.get(i) || initial, (cell, item) => {
        if (item === null) {
          cell.innerHTML = '<button type="button" id="leading-btn" style="height:48px">显示 35 条帖子</button>';
          return;
        }
        const n = +item.entry_id.split("-").at(-1);
        if (item.content?.items && !junk.includes(item)) {
          cell.innerHTML = `<div>${post(n - 1, 160, "post tweet-" + (n - 1))}<a href="/i/status/${n - 1}" style="display:block;height:36px">Show more replies</a>${post(n, 185, "post tweet-" + n)}</div>`;
        } else if (junk.includes(item)) cell.innerHTML = "<div>Ad or module</div>";
        else cell.innerHTML = post(n, 120 + (n * 37) % 160, "post tweet-" + n, n % 5 === 0);
        if (journey && !junk.includes(item)) {
          const article = cell.querySelector("article");
          const src = slow ? "/slow-media/card-" + n + ".svg" : "/mock-photo.svg";
          article.querySelector("p").insertAdjacentHTML("afterend", `
            <div class="overflow-x-auto card-track" style="display:flex;overflow-x:auto;height:44px;scrollbar-width:none">
              <a class="card-photo" href="/x/status/${n}/photo/1"><img width="280" height="44" src="${src}" loading="lazy" fetchpriority="low"></a>
              <a href="/x/status/${n}/photo/2"><img width="300" height="44" src="/mock-photo.svg"></a>
              <a href="/x/status/${n}/photo/3"><img width="300" height="44" src="/mock-photo.svg"></a>
            </div>`);
          article.querySelector(".user").insertAdjacentHTML("afterbegin", '<span class="x-avatar"><img width="16" height="16" loading="lazy" fetchpriority="low" src="/mock-photo.svg"></span>');
        }
        const quote = cell.querySelector('[data-slot="embedded-tweet-frame"]');
        quote?.addEventListener("click", (e) => { e.preventDefault(); window.__quoteLeft = (window.__quoteLeft || 0) + 1; });
      });
      Object.assign(view, { tweet, conversation, junk });
      if (slow) view.nextPage = [tweet(9900 + i)];
      window.__feed = view;
      scrollTo(0, 0);
    }
    tabs.forEach((tab, i) => tab.addEventListener("click", () => select(i)));
    if (!location.search.includes("no-list")) addEventListener("DOMContentLoaded", () => {
      setTimeout(() => select(0), window.__xmListDelay ?? Number(new URLSearchParams(location.search).get("list-delay") ?? 20));
    });
    addEventListener("popstate", () => window.__xPops++);
    return;
  }

  // Route changes in a warm frame keep the document, including its history hooks.
  const go = (href) => { history.pushState({ key: href }, "", href); renderPage(); };

  // The full-width image has its own intrinsic size. The carousel instead
  // sizes every slide from a shared, absolutely positioned track.
  function postMedia(id) {
    if (id < 6200 || id > 6203) return "";
    const photo = (width, height, index = 1) => `<a href="/x/status/${id}/photo/${index}">
      <img class="w-full${id === 6202 ? " h-full object-cover" : ""}"
        src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'%3E%3Crect width='100%25' height='100%25'/%3E%3C/svg%3E"></a>`;
    const portrait = `<div class="relative overflow-hidden rounded-md" style="aspect-ratio:0.61035;max-width:311.28px">${photo(1000, 1638.4)}</div>`;
    if (id === 6200) return portrait;
    if (id === 6201) return `<div class="relative overflow-hidden" style="aspect-ratio:1.75 / 1">${photo(700, 400)}</div>`;
    if (id === 6202) return `<div class="relative h-0" style="padding-bottom:calc(113.28% - 2.6px)">
      <div class="absolute inset-x-0 -inset-y-0.5"><div class="group/slides h-full"><div class="overflow-x-auto h-full">
        ${[1, 2, 3, 4].map((i) => `<div class="h-full shrink-0 overflow-hidden" style="aspect-ratio:0.4414">${photo(441.4, 1000, i)}</div>`).join("")}
      </div></div></div></div>`;
    return `<div data-slot="embedded-tweet-frame">${portrait}</div>
      <div role="link" data-href="/other/status/8888">${portrait}</div>
      <div class="x-avatar">${portrait}</div>`;
  }

  let renderedId;
  let pending;
  function renderPage() {
    clearTimeout(pending);
    // Views opens a masked dialog without replacing the thread in main.
    if (location.pathname.endsWith("/analytics")) {
      layers.style.pointerEvents = "auto";
      layers.innerHTML = '<div role="dialog" style="position:fixed;inset:0;background:rgba(0,0,0,.4)">Post analytics</div>';
      return;
    }
    if (/\/status\/\d+\/(photo|video)\/\d+/.test(location.pathname)) {
      layers.style.pointerEvents = "auto";
      const tag = location.pathname.includes("/video/") ? '<video style="width:300px;height:180px"></video>' : '<img src="/mock-photo.svg">';
      layers.innerHTML = `<div role="dialog" style="position:fixed;inset:0;background:#000">${tag}
        <div role="article" id="media-reply" data-href="/x/status/5900"><article>${caretHtml}media reply</article></div></div>`;
      layers.querySelector("#media-reply").onclick = () => go("/x/status/5900");
      return;
    }
    layers.replaceChildren();
    layers.style.pointerEvents = "none";
    const header = document.querySelector("main .x-page-header-surface");
    const activity = /^(\/[^/]+\/status\/\d+)\/(quotes|retweets(?:\/with_comments)?|likes|hidden|history)\/?$/.exec(location.pathname);
    if (activity) {
      renderedId = null;
      header.innerHTML = `<button id="back">Back</button>Post activity<div role="tablist">
        <a role="tab" href="${activity[1]}/quotes">Quotes</a>
        <a role="tab" href="${activity[1]}/retweets">Reposts</a></div>`;
      header.querySelector("#back").onclick = () => history.back();
      for (const tab of header.querySelectorAll("a")) {
        tab.setAttribute("aria-selected", String(tab.pathname === location.pathname));
        tab.onclick = (e) => { e.preventDefault(); history.replaceState(null, "", tab.href); renderPage(); };
      }
      view = virtualList("urt:activity:" + activity[2], [tweet(8800)], (cell) => {
        cell.innerHTML = post(8800, 160, "quote tweet");
        cell.querySelector("article").onclick = () => go("/x/status/8800");
      });
      return;
    }
    header.textContent = "Post";
    const match = /status\/(\d+)\/?$/.exec(location.pathname);
    if (!match) {
      renderedId = null;
      view = null;
      if (location.pathname === "/settings/about") {
        header.textContent = "Settings";
        root.textContent = "About";
      } else if (journey && location.pathname === "/i/bookmarks") {
        root.innerHTML = post(6202, 220, "saved carousel");
      } else if (journey && location.pathname === "/inkks") {
        root.innerHTML = post(6200, 220, "in the panel");
      } else if (windowList) {
        view = virtualList("urt:panel", [tweet(5003)], (cell) => { cell.innerHTML = post(5003, 220, "in the panel"); });
      } else root.innerHTML = '<div style="height:3000px">' + post(5003, 220, "in the panel") + "</div>";
      return;
    }
    const id = +match[1];
    if (renderedId === id) return;
    if (window.__postDelay) {
      renderedId = null;
      view = null;
      root.innerHTML = "<div role='status'>Loading</div>";
      pending = setTimeout(renderPage, window.__postDelay);
      window.__postDelay = 0;
      return;
    }
    renderedId = id;
    const above = id === 5500 ? [5400] : id > 5001 && id < 6000 ? [5001, 5002, 5003, 5004].filter((n) => n < id) : [];
    const replyCount = id === 6100 || id === 6101 ? 0 : 40;
    const replies = Array.from({ length: replyCount }, (_, i) => ({ ...tweet(5900 + i), entry_id: "conversationthread-" + (5900 + i) }));
    const after = [tweet(id), ...replies];
    const thread = [...above.map((n) => tweet(n)), ...after];
    const chainDelay = window.__chainDelay ?? 120;
    const list = view = virtualList("urt:post:" + id, chainDelay ? after : thread, (cell, item) => {
      if (item === null) {
        cell.innerHTML = '<button type="button" style="height:40px">Show earlier replies</button>';
        return;
      }
      const n = +item.entry_id.split("-").at(-1);
      if (item.entry_id !== "tweet-" + id) {
        const reply = item.entry_id.startsWith("conversationthread-");
        cell.innerHTML = post(n, reply ? 120 : n === 5001 ? 700 : 240, reply ? n === 5901 ? "reply with mutedword" : "reply " + n : "above " + n + " mutedword");
        cell.querySelector("article").onclick = (e) => { e.preventDefault(); go("/x/status/" + n); };
        return;
      }
      const sort = replies.length ? '<button aria-haspopup="menu" id="sort">Sort</button>' : "";
      const quotes = id === 5004 || id === 6100 || id === 6200 ? `<a class="activity ms-auto" href="/x/status/${id}/quotes"><span>View quotes</span></a>` : "";
      const media = journey && id === 6200 ? "" : postMedia(id);
      const attachments = media ? `<div class="post-media flex flex-col">${media}</div>` : `
        <a class="focal-photo" href="/x/status/${id}/photo/1">Photo</a>
        <a class="focal-video" href="/x/status/${id}/video/1">Video</a>
        <a class="quoted-photo" href="/other/status/8888/photo/1">Quote</a>
        <div role="group" aria-label="Video" class="w-full"><video width="160" height="90" poster="/mock-photo.svg" preload="none" src="/movie.mp4"><source src="/fallback.mp4"></video><button>Play</button></div>
        <div role="link" data-href="/other/status/8888"><div role="group" id="quoted-bar"><button data-engagement-action="like">Like</button></div></div>`;
      cell.innerHTML = `<div style="display:contents"><div data-navigation-stop><article style="position:relative;height:${media ? "auto" : journey && id === 6200 ? "1800px" : "300px"}"><div style="container-type:inline-size"><div class="focal-body">${caretHtml}post ${id}
        <a href="/x/status/${id}"><time>1h</time></a>
        <a class="views" href="/x/status/${id}/analytics">Views</a>
        ${attachments}</div>
        ${id === 5600 ? '<div id="head" style="position:relative;z-index:2;height:60px">header</div><div role="group" id="compact"><button class="x-engagement-button">reply</button></div>' : ""}
        <div><div role="group" id="postbar"><button data-engagement-action="reply">reply</button><button aria-haspopup="menu">share</button></div></div>
        ${sort || quotes ? `<div class="mt-2 flex items-center justify-between gap-4">${sort}${quotes}</div>` : ""}
        <div class="hidden flex-col gap-2 sm:flex">
          <div><div class="border-divider border-t" style="border-top:1px solid"></div></div>
          <div style="display:flex;padding:12px"><div class="cursor-text">Post your reply</div><button>Reply</button></div>
        </div>
      </div></article></div></div>`;
      const prompt = cell.querySelector(".cursor-text");
      prompt.onclick = () => {
        prompt.parentElement.innerHTML = "<form><textarea rows=5></textarea></form>";
      };
      for (const a of cell.querySelectorAll("a")) a.onclick = (e) => { e.preventDefault(); go(a.getAttribute("href")); };
    });
    window.__thread = list;
    if (above.length && chainDelay) setTimeout(() => {
      if (view === list) list.update(thread);
    }, chainDelay);
  }
  renderPage();
  addEventListener("popstate", renderPage);
  document.querySelector("main").__reactFiber$mock = {};
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && layers.querySelector('[role="dialog"]')) history.back();
  });
}
