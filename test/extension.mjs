import fs from "node:fs";
import path from "node:path";
import { safariManifest } from "../scripts/safari-manifest.mjs";

export const SAFARI = !!process.env.XM_SAFARI;

// Exercise the Safari scripts in Chromium with the original framing headers intact.
export function testExtension(dir) {
  const built = process.env.EXT_DIR ? path.resolve(process.env.EXT_DIR) : new URL("..", import.meta.url).pathname;
  if (!SAFARI) return built;

  const ext = path.join(dir, "ext");
  const manifest = safariManifest(JSON.parse(fs.readFileSync(path.join(built, "manifest.json"), "utf8")));
  delete manifest.declarative_net_request;
  const files = manifest.content_scripts.flatMap(({ js, css = [] }) => [...js, ...css]);
  for (const name of new Set([...files, "icons", "_locales", "frame-rules.json", "popup.html", "popup.css", "popup.js"])) {
    // The Chrome build omits the Safari entry.
    const source = name === "safari-entry.js" ? new URL("../safari-entry.js", import.meta.url) : path.join(built, name);
    fs.cpSync(source, path.join(ext, name), { recursive: true });
  }
  fs.writeFileSync(path.join(ext, "manifest.json"), JSON.stringify(manifest));
  return ext;
}
