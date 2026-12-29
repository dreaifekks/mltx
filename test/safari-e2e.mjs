import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { site } from "./site.mjs";
import { checkWrittenEntry, checkCsp, accelerateRetries } from "./written-entry.mjs";

process.env.XM_SAFARI = "1";
const { ctx, config, check, hits, requests, ext, close, finish } = await site();
try {
  const readManifest = dir => JSON.parse(fs.readFileSync(path.join(dir, "manifest.json")));
  const rootDir = fileURLToPath(new URL("..", import.meta.url));
  const sourceDir = process.env.EXT_DIR ? path.resolve(process.env.EXT_DIR) : rootDir;
  const sourceManifest = readManifest(sourceDir);
  const chrome = (sourceManifest.browser_specific_settings?.safari ? readManifest(rootDir) : sourceManifest).content_scripts;
  const safariScripts = readManifest(ext).content_scripts;
  const safari = safariScripts.filter(entry => entry.world === "MAIN");
  check("only Safari installs the writer, after client-web/common in both main-world entries",
    !chrome.some(e => e.js.includes("safari-entry.js")) &&
    !safariScripts.some(e => e.world !== "MAIN" && e.js.includes("safari-entry.js")) &&
    safari.some(e => e.all_frames) && safari.some(e => !e.all_frames) &&
    safari.every(e => e.js.filter(f => f === "safari-entry.js").length === 1 && e.js[e.js.indexOf("client-web/common.js") + 1] === "safari-entry.js") &&
    fs.existsSync(path.join(ext, "safari-entry.js")));

  const p = await ctx.newPage();
  await p.addInitScript(accelerateRetries);
  const notifications = p.locator('nav a[href="/notifications"]');
  const panel = p.frameLocator("#xm-panel iframe[data-xm-shown]");
  const direct = () => document.documentElement.hasAttribute("data-app-version") &&
    document.documentElement.dataset.xmUi === "x-web" && !window.__xmPanelEntry && !window.__xmWriteEntry;
  await p.goto("https://x.com/home");
  await p.waitForSelector("[data-xm-placed]");
  await notifications.click();
  await panel.locator("article").first().waitFor();
  check("x-web and its frames bypass the Safari entry", await p.evaluate(direct) &&
    await p.frame({ url: "https://x.com/notifications" }).evaluate(direct) &&
    !hits.includes("/robots.txt") && !hits.includes("/i/history"));

  config.ui = "client-web";
  await p.mouse.click(1400, 450);
  await p.waitForFunction(() => !history.state?.xmGuard);
  await p.reload();
  await p.waitForSelector("[data-xm-placed]");
  await p.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  });
  await notifications.click();
  await panel.locator("article").waitFor();
  const f = p.frame({ url: "https://x.com/notifications" });
  check("client-web writes the DENY response through robots.txt",
    requests.some(r => r.path === "/robots.txt?xm-panel=%2Fnotifications") && hits.includes("/i/history") &&
    await f.evaluate(() => document.documentElement.hasAttribute("data-xm-panel") &&
      !window.__xMasonry && !document.documentElement.hasAttribute("data-xm-on") &&
      ["header", '[data-testid="sidebarColumn"]'].every(s => getComputedStyle(document.querySelector(s)).display === "none")));
  await checkCsp(f, check);
  await panel.locator("article p").click();
  const post = p.frameLocator("#xm-post iframe");
  await post.locator("[data-xm-focal] .focal-photo").click();
  await post.locator('html[data-xm-media]:not([data-xm-media-pending]) [role="dialog"]').waitFor();
  check("the written thread opens fullscreen over the written panel",
    requests.some(r => r.path.startsWith("/robots.txt?xm-panel=") && r.path.includes("status")) &&
    await p.locator("html[data-xm-panel-open][data-xm-post-open][data-xm-post-media]").count());
  await p.keyboard.press("Escape");
  await post.locator("html:not([data-xm-media]) [data-xm-focal]").waitFor();
  for (const [layer, x] of [["post", 30], ["panel", 1400]]) {
    check(layer + " backdrop receives the pointer", await p.evaluate(([layer, x]) =>
      document.elementFromPoint(x, 450)?.id === "xm-" + layer + "-scrim", [layer, x]));
    await p.mouse.click(x, 450);
    await p.waitForFunction(layer => !document.documentElement.hasAttribute("data-xm-" + layer + "-open"), layer);
  }
  await p.waitForFunction(() => !history.state?.xmGuard);
  check("closing both layers restores the home board", p.url() === "https://x.com/home" &&
    await p.locator("html[data-xm-on][data-xm-ready] [data-xm-placed]").count() > 4);
  await checkWrittenEntry({ p, f, ext, check, hits, failEntry: value => config.failEntry = value });

  const before = hits.length;
  const q = await ctx.newPage();
  await q.goto("https://third.test/");
  const robots = q.frames().find(frame => frame.url().includes("robots.txt"));
  check("third-party embedding is blocked", !q.frame({ url: "https://x.com/notifications" }) &&
    q.frames().some(frame => frame.url().startsWith("chrome-error:")));
  check("third parties see raw robots.txt without a fetch", (await robots.locator("body").innerText()).includes("User-agent: *") &&
    !hits.slice(before).includes("/i/history"));
  finish();
} finally {
  await close();
}
