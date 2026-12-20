import { router } from "./router.mjs";
import fs from "node:fs";
import http2 from "node:http2";
import os from "node:os";
import path from "node:path";
import { getTlsCert, launch } from "./helpers.mjs";
import { home, inner, third, SW } from "./client-web.mjs";
import { page } from "./x-web.mjs";
import { windowList } from "./window-list.mjs";

const photo = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#268"/></svg>';
const shell = `
self.oninstall = event => event.waitUntil((async () => {
  const cache = await caches.open("app_shell");
  await cache.add("/home");
  await self.skipWaiting();
})());
self.onactivate = event => event.waitUntil(clients.claim());
self.onfetch = event => {
  if (event.request.mode === "navigate" && new URL(event.request.url).pathname === "/home")
    event.respondWith(caches.match("/home"));
};`;
const upgrade = `
self.oninstall = event => event.waitUntil(self.skipWaiting());
self.onactivate = event => event.waitUntil((async () => {
  await caches.delete("app_shell");
  await clients.claim();
  for (const client of await clients.matchAll({ type: "window" })) {
    if (new URL(client.url).pathname === "/home") void client.navigate(client.url);
  }
})());`;

// HTTP/2 keeps the held images from exhausting Chromium's six connections
// per origin. A click must still be able to fetch a thread before release.
export async function site() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xm-site-"));
  const { testExtension, SAFARI } = await import("./extension.mjs");
  const ext = testExtension(dir);
  const hits = [], requests = [], pending = new Set(), errors = [];
  const config = { hold: false, failEntry: false, np: true, ui: "x-web" };
  function releaseSlowMedia() {
    config.hold = false;
    for (const send of pending) send();
    pending.clear();
  }
  const server = http2.createSecureServer({ ...getTlsCert(dir), allowHTTP1: true }, (req, res) => {
    const url = new URL(req.url, "https://" + (req.headers[":authority"] || req.headers.host));
    const route = url.pathname;
    const client = (req.headers.cookie?.match(/\bxm_ui_mode=([\w-]+)/)?.[1] || config.ui) === "client-web";
    const send = (type, body, headers = {}) => res.writeHead(200, {
      "content-type": type, "cache-control": "no-store", ...headers,
    }).end(body);
    if (url.hostname === "third.test") return send("text/html", third);
    hits.push(route);
    requests.push({ path: req.url, at: performance.now(), client });
    if (route === "/favicon.ico") return res.writeHead(204).end();
    if (route === "/robots.txt") return send("text/plain", "User-agent: *\nDisallow: /");
    if (route === "/sw.js") return send("text/javascript", SAFARI ? SW : client ? shell : upgrade);
    if (route.startsWith("/slow-media/") && config.hold) {
      const finish = () => send("image/svg+xml", photo);
      pending.add(finish);
      res.on("close", () => pending.delete(finish));
      return;
    }
    if (route.endsWith(".svg")) return send("image/svg+xml", photo);
    if (route === "/i/history" && config.failEntry) return res.writeHead(503).end("<h1 id=down>down</h1>");
    const app = html => SAFARI ? html : html.replace(client ? "</body>" : "<script>(function startApp", tag => `<script>(${router})()</script>${tag}`);
    if (client) return send("text/html", app(route === "/home" ? home : inner(route)), {
      "x-frame-options": "DENY",
      ...(route === "/i/history" ? { "content-security-policy": "object-src 'none'; script-src-attr 'none'; img-src \"x\" *" } : {}),
    });
    const np = route === "/home" ? config.np : config.frameNp ?? config.np;
    send("text/html", app(page(route, np ? windowList : null, !SAFARI)), {
      "x-frame-options": "SAMEORIGIN",
      "content-security-policy": "frame-ancestors 'self'; object-src 'none'; script-src-attr 'none'",
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const ctx = await launch(dir, ext, server.address().port);
  ctx.on("weberror", event => errors.push(String(event.error())));
  let passed = 0;
  function check(name, ok, detail = "") {
    if (!ok) throw Error(name + " " + JSON.stringify(detail));
    console.log("ok  ", name);
    passed++;
  }
  async function close() {
    releaseSlowMedia();
    await ctx.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  function finish() {
    check("no page errors", !errors.length, errors);
    console.log(`all ${passed} passed`);
  }
  return { ctx, ext, hits, requests, errors, config, releaseSlowMedia, check, finish, close };
}
