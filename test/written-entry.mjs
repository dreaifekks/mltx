import fs from "node:fs";
import path from "node:path";

const ENTRY = "/robots.txt";

// Only the retry timer in a failed written entry. Leave all page timers alone.
export function accelerateRetries() {
  if (location.pathname !== "/robots.txt") return;
  window.__entryRetries = 0;
  const schedule = window.setTimeout;
  window.setTimeout = (fn, ms, ...args) => {
    if (ms === 2000 && document.documentElement.hasAttribute("data-xm-entry")) {
      window.__entryRetries++;
      ms = 50;
    }
    return schedule(fn, ms, ...args);
  };
}

export async function checkCsp(f, check) {
  const csp = await f.evaluate(() => {
    const el = document.createElement("div");
    el.setAttribute("onclick", "window.__attrRan = true");
    el.click();
    return { content: document.head.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content, attrRan: !!window.__attrRan };
  });
  check("the written page keeps the policy its response came with, and it applies", csp.content === `object-src 'none'; script-src-attr 'none'; img-src "x" *` && !csp.attrRan, csp);
}

export async function checkWrittenEntry({ p, f, ext, check, hits, failEntry }) {
  const railLink = name => p.locator(`[data-testid="AppTabBar_${name}_Link"]`);
  const frameOf = href => p.frames().find(frame => new URL(frame.url()).pathname === href);
  const framedTheme = (scheme) => p.evaluate(async ({ scheme, entry }) => {
    document.documentElement.style.colorScheme = scheme;
    const f = document.createElement("iframe");
    f.src = entry + "?xm-panel=" + encodeURIComponent("/themed");
    document.body.append(f);
    await window.__until(() => f.contentWindow.__topOk);
    const w = f.contentWindow, d = f.contentDocument;
    d.cookie = "xm_probe=1; path=/";
    const out = { dark: w.matchMedia("(prefers-color-scheme: dark)").matches, light: w.matchMedia("( prefers-color-scheme: light )").matches, other: w.matchMedia("(min-width: 1px)").matches, cookie: d.cookie, topCookie: document.cookie, bg: d.documentElement.style.backgroundColor, topBg: getComputedStyle(document.body).backgroundColor };
    f.remove();
    document.documentElement.style.colorScheme = "";
    return out;
  }, { scheme, entry: ENTRY });
  const again = await f.evaluate((source) => { const back = history.back; (0, eval)(source); return back === history.back; }, fs.readFileSync(path.join(ext, "client-web/panel-frame.js"), "utf8"));
  check("injected again into the same window, as Safari does, the frame isn't set up twice", again);
  const dark = await framedTheme("dark");
  check("a written page takes the feed's dark theme", dark.dark && !dark.light && dark.other && dark.cookie.includes("night_mode=2") && dark.bg === dark.topBg && !dark.topCookie.includes("night_mode"), dark);
  const light = await framedTheme("light");
  check("and its light theme", !light.dark && light.light && light.cookie.includes("night_mode=0"), light);
  const written = await p.evaluate(async (entry) => {
    document.documentElement.style.colorScheme = "dark";
    const f = document.createElement("iframe");
    f.src = entry + "?xm-panel=" + encodeURIComponent("/themed");
    document.body.append(f);
    await window.__until(() => f.contentWindow.__topOk);
    const d = f.contentDocument;
    d.cookie = "night_mode=2; path=/";
    await window.__frames(3);
    const repeated = document.cookie;
    d.cookie = "night_mode=0; path=/";
    await window.__frames(3); // another frame's write reaches this one a little later
    const out = { repeated, changed: document.cookie, frame: d.cookie, dark: f.contentWindow.matchMedia("(prefers-color-scheme: dark)").matches };
    f.remove();
    document.cookie = "night_mode=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    document.documentElement.style.colorScheme = "";
    return out;
  }, ENTRY);
  check("X repeating the theme doesn't pin it, a real change is kept and ends the following", !written.repeated.includes("night_mode") && written.changed.includes("night_mode=0") && written.frame.includes("night_mode=0") && !written.frame.includes("night_mode=2") && !written.dark, written);
  const cleared = await p.evaluate(async (entry) => {
    document.cookie = "night_mode=2; path=/";
    document.documentElement.style.colorScheme = "dark";
    const f = document.createElement("iframe");
    f.src = entry + "?xm-panel=" + encodeURIComponent("/themed");
    document.body.append(f);
    await window.__until(() => f.contentWindow.__topOk);
    const d = f.contentDocument;
    d.cookie = "night_mode=2; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    await window.__frames(3);
    const out = { top: document.cookie, frame: d.cookie };
    // what X does when it moves the cookie to the parent domain
    d.cookie = "night_mode=; Max-Age=0; Path=/";
    d.cookie = "night_mode=2; Max-Age=31536000; Path=/";
    await window.__frames(3);
    out.moved = document.cookie;
    out.dark = f.contentWindow.matchMedia("(prefers-color-scheme: dark)").matches;
    f.remove();
    document.documentElement.style.colorScheme = "";
    return out;
  }, ENTRY);
  check("clearing the theme, even with the same value, really clears it and the page keeps the feed's", !cleared.top.includes("night_mode") && cleared.frame.includes("night_mode=2"), cleared);
  check("X moving the cookie doesn't pin the theme", !cleared.moved.includes("night_mode") && cleared.dark, cleared);
  check("the frame's own cookies still reach the site", dark.cookie.includes("xm_probe=1") && dark.topCookie.includes("xm_probe=1"), dark.topCookie);
  failEntry(true);
  const failedFrom = hits.length;
  await railLink("Bookmarks").click();
  await p.waitForFunction(() => {
    const d = document.querySelector("#xm-panel iframe[data-xm-shown]").contentDocument;
    return d?.location.pathname === "/robots.txt" && d.defaultView.__entryRetries === 2 &&
      !d.documentElement.hasAttribute("data-xm-entry");
  });
  const failed = await p.evaluate(() => { const d = document.querySelector("#xm-panel iframe[data-xm-shown]").contentDocument; return { down: !!d.getElementById("down"), panel: d.documentElement.hasAttribute("data-xm-panel"), entry: d.documentElement.hasAttribute("data-xm-entry") }; });
  check("an entry that keeps failing is tried three times and isn't written in", !failed.down && !failed.panel && !failed.entry && hits.slice(failedFrom).filter((u) => u === "/i/history").length === 3, failed);
  await railLink("Bookmarks").click(); // closes
  failEntry(false);
  await railLink("Bookmarks").click();
  await p.frameLocator("#xm-panel iframe[data-xm-shown]").locator("article").waitFor();
  const back = frameOf("/i/bookmarks");
  check("opening it again starts over and shows the page", !!back && (await back.evaluate(() => document.documentElement.hasAttribute("data-xm-panel"))), p.frames().map((x) => x.url()));
  await railLink("Bookmarks").click();
}
