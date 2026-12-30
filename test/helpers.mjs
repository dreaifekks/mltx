import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(process.env.PW_FROM || import.meta.url);

export function getTlsCert(dir) {
  let { XM_TLS_KEY: key, XM_TLS_CERT: cert } = process.env;
  if (!key || !cert) {
    key = path.join(dir, "k.pem");
    cert = path.join(dir, "c.pem");
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key,
      "-out", cert, "-days", "1", "-subj", "/CN=x.com"], { stdio: "ignore" });
  }
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert), env: { XM_TLS_KEY: key, XM_TLS_CERT: cert } };
}

export async function launch(dir, ext, port, fast = false) {
  const { chromium } = require("playwright-core");
  const ctx = await chromium.launchPersistentContext(path.join(dir, "p"), {
    headless: true,
    ...(!fs.existsSync(chromium.executablePath()) && fs.existsSync("/usr/bin/chromium")
      ? { executablePath: "/usr/bin/chromium" }
      : { channel: "chromium" }),
    locale: "zh-CN",
    ignoreHTTPSErrors: true,
    viewport: { width: 1600, height: 900 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
      `--host-resolver-rules=MAP x.com 127.0.0.1:${port},MAP third.test 127.0.0.1:${port}`,
      "--ignore-certificate-errors", ...(fast ? ["--disable-frame-rate-limit", "--disable-gpu-vsync", "--disable-gpu", "--in-process-gpu", "--num-raster-threads=1"] : [])],
  });
  ctx.setDefaultTimeout(5000);
  await ctx.addInitScript(() => {
    addEventListener("wheel", () => window.__lastWheel = performance.now(), { capture: true, passive: true });
    window.__until = async predicate => {
      const deadline = performance.now() + 4000;
      while (!predicate()) {
        if (performance.now() > deadline) throw Error("Timed out waiting for " + predicate);
        await new Promise(requestAnimationFrame);
      }
    };
    window.__frames = async (count = 2) => {
      while (count-- > 0) await new Promise(requestAnimationFrame);
    };
  });
  return ctx;
}

export const frames = (page, count = 2) => page.evaluate(n => window.__frames(n), count);

// Real-time spacing between dispatches, including Chromium's own latency.
export function wheelStep(p, x, y, ms) {
  return Promise.all([p.mouse.wheel(x, y), p.waitForTimeout(ms)]);
}

// Include the time spent checking the previous gesture in its idle gap.
// X shows the new account on the account button once a switch lands; the mocks never do,
// so emulate the landing to release the turntable's switch handoff.
export function landSwitch(p) {
  return p.evaluate(async () => {
    const root = document.documentElement;
    const face = document.querySelector("#xm-acct-handoff img");
    const img = document.querySelector('#account-switcher img, [data-testid="SideNav_AccountSwitcher_Button"] img');
    if (!root.hasAttribute("data-xm-acct-handoff") || !face || !img) return;
    const prev = img.getAttribute("src");
    img.setAttribute("src", face.getAttribute("src"));
    await window.__until(() => !root.hasAttribute("data-xm-acct-handoff"));
    img.setAttribute("src", prev);
  });
}

export function nextGesture(p) {
  return p.evaluate(() => window.__until(() => performance.now() - (window.__lastWheel ?? -Infinity) >= 190));
}

export async function beforeAttachTimeout(p) {
  await p.goto("https://x.com/home?no-list");
  await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-on"));
  await frames(p);
  await p.evaluate(() => {
    window.__extraSheet = new CSSStyleSheet();
    window.__extraSheet.replaceSync(":root { --host-keep: 1; }");
    document.adoptedStyleSheets = [window.__extraSheet, ...document.adoptedStyleSheets];
    const now = performance.now.bind(performance);
    window.__offset = 7500;
    performance.now = () => now() + window.__offset;
  });
  await frames(p);
  const before = await p.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return document.documentElement.hasAttribute("data-xm-on") &&
      document.adoptedStyleSheets.length === 2 &&
      Boolean(cs.getPropertyValue("--xm-skel-cards").trim());
  });
  await p.evaluate(() => window.__offset = 8200);
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-on") &&
    document.querySelector('aside, [data-testid="sidebarColumn"]').offsetWidth > 0);
  const cleaned = await p.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return document.adoptedStyleSheets.length === 1 &&
      document.adoptedStyleSheets[0] === window.__extraSheet &&
      cs.getPropertyValue("--host-keep").trim() === "1" &&
      ["--xm-skel-cards", "--xm-skel-fill", "--xm-bg", "--xm-rail"].every(k => !cs.getPropertyValue(k).trim());
  });
  return before && cleaned;
}

export function popupReady(popup) {
  return popup.waitForFunction(() => document.querySelector('input[name="flow"]:checked') && document.querySelector("#mute").placeholder);
}

export async function setMute(popup, page, words) {
  const box = popup.locator("#mute");
  await box.fill(words);
  await box.blur();
  await page.waitForFunction(expected => JSON.stringify(window.__xmCommon.settings().mute) === JSON.stringify(expected),
    words.split(/[，,\n]/).map(s => s.trim().toLowerCase()).filter(Boolean));
  if (words === "post tweet-") {
    // Each batch of hidden rows can pull a new batch into the mounted
    // range. Require consecutive empty layouts, not the first empty commit.
    await page.waitForFunction(() => {
      const shown = [...document.querySelectorAll("[data-xm-board] > *")].some(c => c.offsetHeight && c.querySelector("article"));
      window.__emptyFrames = shown ? 0 : (window.__emptyFrames || 0) + 1;
      return window.__emptyFrames >= 10;
    });
  } else if (!words) {
    await page.waitForFunction(() => [...document.querySelectorAll("[data-xm-placed]")].filter(c => c.offsetHeight).length > 4);
  }
  if (words !== "post tweet-") await frames(page, 5);
}

// Exercise the whole 90-step anchor lifetime. Drive the queued layout work
// between real frames without advancing wall time or changing input events.
export async function expireAnchor(p) {
  await frames(p, 4);
  await p.evaluate(async () => {
    const native = window.requestAnimationFrame;
    const queue = [];
    try {
      window.requestAnimationFrame = fn => queue.push(fn);
      await new Promise(native);
      for (let i = 0; i < 95; i++) {
        const batch = queue.splice(0);
        for (const fn of batch) fn(performance.now());
      }
    } finally {
      window.requestAnimationFrame = native;
      for (const fn of queue) native(fn);
    }
  });
  await frames(p);
}

// The rail changes width at different breakpoints on the two UIs.
export async function expandedHome(p, check, ui) {
  const xWeb = ui === "x-web";
  await p.evaluate(() => localStorage.setItem("xm-nav", "open"));
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.goto("https://x.com/home?no-list");
  await p.evaluate(() => {
    localStorage.removeItem("xm-nav");
    localStorage.setItem("xm-settings", JSON.stringify({ ...__xmCommon.settings(), flow: "h" }));
    dispatchEvent(new Event("xm-settings"));
  });
  await p.waitForFunction(() => document.documentElement.dataset.xmFlow === "h");
  const restored = await p.evaluate(async () => {
    const root = document.documentElement;
    root.removeAttribute("data-xm-nav");
    root.removeAttribute("data-xm-flow");
    await Promise.resolve();
    localStorage.setItem("xm-settings", JSON.stringify({ ...__xmCommon.settings(), flow: "v" }));
    return root.matches('[data-xm-nav="open"][data-xm-flow="h"]') &&
      getComputedStyle(root, "::after").animationName === "none";
  });
  const aligned = rail => p.evaluate(rail => {
    const style = getComputedStyle(document.documentElement, "::before");
    return style.left === rail + "px" && document.querySelector('#rail, header[role="banner"]').offsetWidth === rail &&
      Number(style.getPropertyValue("--xm-skel-cols")) === Math.floor((innerWidth - rail) / 360);
  }, rail);
  const expanded = await aligned(xWeb ? 256 : 260);
  await p.setViewportSize({ width: xWeb ? 1279 : 1264, height: 900 });
  await frames(p);
  check(ui + " protects expanded nav and flow, respects reduced motion and resizes beside the rail",
    restored && expanded && await aligned(72));
  await p.setViewportSize({ width: 1600, height: 900 });
  await p.emulateMedia({ reducedMotion: "no-preference" });
}

// Use a previous account's surface under the opposite system preference. Keep
// the list unmounted until all first-paint assertions have run.
export async function loadingHome(p, check, ui) {
  await p.emulateMedia({ colorScheme: "dark" });
  await p.evaluate(() => {
    localStorage.removeItem("xm-avatars");
    localStorage.setItem("xm-surface", JSON.stringify({
      bg: "rgb(255, 255, 255)", fg: "rgb(15, 20, 25)", stroke: "rgb(239, 243, 244)",
    }));
  });
  await p.goto("https://x.com/home?no-list");
  const early = await p.evaluate(async () => {
    const root = document.documentElement;
    root.dataset.xmUi = "wrong";
    root.removeAttribute("data-xm-on");
    await Promise.resolve();
    const before = getComputedStyle(root, "::before");
    const after = getComputedStyle(root, "::after");
    return {
      ui: root.dataset.xmUi, loading: root.matches("[data-xm-on]:not([data-xm-ready])"),
      inline: root.getAttribute("style"), node: !!document.getElementById("xm-skeleton"),
      bg: before.backgroundColor, cols: before.getPropertyValue("--xm-skel-cols").trim(),
      layers: [before, after].every(s => s.content !== "none" && s.position === "fixed" &&
        s.left === "72px" && s.pointerEvents === "none" && s.backgroundImage.includes("data:image/svg+xml")),
      staggered: [196, 264, 180, 240].every(h => decodeURIComponent(before.backgroundImage).includes('height="' + (h - 1) + '"')),
      pulse: after.animationName,
    };
  });
  check(ui + " restores both gates and paints four staggered columns without DOM or inline styles",
    early.ui === ui && early.loading && !early.node && early.inline === null && early.cols === "4" &&
    early.layers && early.staggered && early.pulse === "xm-skel-pulse", early);
  check(ui + " uses the saved light surface on a dark system", early.bg === "rgb(255, 255, 255)", early);
  if (await p.evaluate(() => !!window.__hydrationErrors)) await p.waitForFunction(() => window.__hydrated);
  await p.emulateMedia({ colorScheme: "light" });
}

export async function checkReadySurface(p, check) {
  check("the first cards replace both skeleton layers", await p.evaluate(() => {
    const html = document.documentElement;
    return html.hasAttribute("data-xm-ready") &&
      ["::before", "::after"].every(pseudo => getComputedStyle(html, pseudo).content === "none");
  }));
}
