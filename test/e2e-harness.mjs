// Shared HTTP/1.1 E2E harness for mock-*-e2e.mjs (ui: "x-web") and
// legacy-*-e2e.mjs (ui: "client-web").
import { createHash } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { getTlsCert, launch } from "./helpers.mjs";
import { SAFARI, testExtension } from "./extension.mjs";
import { NAV, page } from "./x-web.mjs";
import { windowList } from "./window-list.mjs";
import { home, inner, third as clientThird, SW as clientSW } from "./client-web.mjs";
import { accelerateRetries } from "./written-entry.mjs";

// x-web's worker claims clients but does not intercept navigations.
const xWebSW = `self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(clients.claim()));`;
const xWebThird = `<!doctype html><title>third</title><iframe src="https://x.com/notifications"></iframe>`;
const MOCK_PHOTO = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#222"/></svg>';

// Chromium opens a link in a new tab with Cmd on macOS and Ctrl elsewhere.
export const NEW_TAB_KEY = process.platform === "darwin" ? "Meta" : "Control";

export async function startE2E(ui = "x-web") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xm-e2e-"));
  let server = null;
  let ctx = null;
  let closed = false;

  async function close() {
    if (closed) return;
    closed = true;
    try { await ctx?.close(); } catch {}
    try { server?.close(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }

  try {
    const ext = testExtension(dir);
    const hits = [];
    const state = { inHouse: false, entryFails: false };

    server = https.createServer(getTlsCert(dir), (req, res) => {
      const host = (req.headers.host || "").split(":")[0];
      const url = req.url.split("?")[0];
      if (host !== "x.com") {
        return res.writeHead(200, { "content-type": "text/html" }).end(ui === "client-web" ? clientThird : xWebThird);
      }
      hits.push(url);
      if (ui === "x-web" && url === "/i/bookmarks") return res.writeHead(302, { location: "/i/history" }).end();
      if (ui === "client-web" && url === "/i/history" && state.entryFails) {
        return res.writeHead(503, { "content-type": "text/html" }).end("<!doctype html><h1 id=down>down</h1>");
      }
      if (url === "/favicon.ico") return res.writeHead(204).end();
      if (url === "/mock-photo.svg") return res.writeHead(200, { "content-type": "image/svg+xml" }).end(MOCK_PHOTO);
      if (ui === "client-web" && url === "/robots.txt") {
        return res.writeHead(200, { "content-type": "text/plain;charset=utf-8" }).end("User-agent: *\nDisallow: /");
      }
      if (url === "/sw.js") {
        return res.writeHead(200, { "content-type": "text/javascript" }).end(ui === "client-web" ? clientSW : xWebSW);
      }
      if (ui === "client-web") {
        res.writeHead(200, {
          "content-type": "text/html",
          "x-frame-options": "DENY",
          ...(url === "/i/history" ? { "content-security-policy": "object-src 'none'; script-src-attr 'none'; img-src \"x\" *" } : {}),
        });
        res.end(url === "/home" ? home : inner(url));
      } else {
        res.writeHead(200, {
          "content-type": "text/html",
          "x-frame-options": "SAMEORIGIN",
          "content-security-policy": "frame-ancestors 'self'; object-src 'none'; script-src-attr 'none'",
        });
        res.end(page(url, state.inHouse ? windowList : null));
      }
    });

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const port = server.address().port;

    const results = [];
    const check = (name, ok, detail = "") => {
      results.push(ok);
      console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : "  " + JSON.stringify(detail)}`);
    };

    ctx = await launch(dir, ext, port, true);
    const p = ctx.pages()[0] || (await ctx.newPage());
    if (SAFARI && ui === "client-web") await p.addInitScript(accelerateRetries);
    const errors = [];
    p.on("pageerror", (e) => errors.push(ui === "x-web" ? e.stack || String(e) : String(e)));

    const realExt = fs.realpathSync(ext);
    const extId = createHash("sha256").update(realExt).digest("hex").slice(0, 32).replace(/./g, (h) => String.fromCharCode(97 + parseInt(h, 16)));

    const panelState = () => p.evaluate(() => {
      const pe = document.querySelector("#xm-panel");
      const r = pe && pe.getBoundingClientRect();
      const shown = document.querySelector("#xm-panel iframe[data-xm-shown]");
      return {
        open: document.documentElement.hasAttribute("data-xm-panel-open"),
        rect: r && [r.left, r.width],
        frames: pe ? pe.querySelectorAll("iframe").length : 0,
        src: shown && shown.dataset.xmHref,
        path: location.pathname,
        active: !!document.querySelector("nav a[data-xm-active]"),
      };
    });

    const postState = () => p.evaluate(() => {
      const e = document.documentElement;
      const pe = document.querySelector("#xm-post");
      const r = pe && pe.getBoundingClientRect();
      const sc = document.querySelector("#xm-post-scrim");
      const f = pe && pe.querySelector("iframe");
      return {
        open: e.hasAttribute("data-xm-post-open"),
        visible: !!pe && getComputedStyle(pe).visibility === "visible",
        rect: r && [r.left, r.top, r.width, r.height].map(Math.round),
        blur: sc ? getComputedStyle(sc).backdropFilter : null,
        path: location.pathname,
        y: window.scrollY,
        frameName: f && f.name,
        frameHref: f && f.dataset.xmHref,
      };
    });

    const frameOf = (href) => p.frames().find((f) => new URL(f.url()).pathname === href);
    const postFrameOf = () => p.frames().find((x) => x.name() === "xm-post");
    const railLink = (name) => (ui === "client-web" ? p.locator(`[data-testid="AppTabBar_${name}_Link"]`) : p.locator(`nav a[href="${NAV[name]}"]`));

    function finish() {
      check("no page errors", errors.length === 0, errors.slice(0, 3));
      const failed = results.filter((r) => !r).length;
      console.log(failed ? `\n${failed} FAILED of ${results.length}` : `\nall ${results.length} passed`);
      if (failed) process.exitCode = 1;
    }

    return { dir, ext, extId, ctx, p, hits, errors, state, NEW_TAB_KEY, check, panelState, postState, frameOf, postFrameOf, railLink, finish, close };
  } catch (err) {
    await close();
    throw err;
  }
}
