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
export function nextGesture(p) {
  return p.evaluate(() => window.__until(() => performance.now() - (window.__lastWheel ?? -Infinity) >= 190));
}

export async function beforeAttachTimeout(p) {
  await p.goto("https://x.com/home?no-list");
  await p.waitForFunction(() => document.documentElement.hasAttribute("data-xm-on"));
  await frames(p);
  await p.evaluate(() => {
    const now = performance.now.bind(performance);
    window.__offset = 7500;
    performance.now = () => now() + window.__offset;
  });
  await frames(p);
  const before = await p.evaluate(() => document.documentElement.hasAttribute("data-xm-on"));
  await p.evaluate(() => window.__offset = 8200);
  await p.waitForFunction(() => !document.documentElement.hasAttribute("data-xm-on") &&
    document.querySelector('aside, [data-testid="sidebarColumn"]').offsetWidth > 0);
  return before;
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
