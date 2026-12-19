import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { safariManifest } from "../scripts/safari-manifest.mjs";

export const SAFARI = !!process.env.XM_SAFARI;

// Stage into the worker's temp dir so parallel Chromium instances never race on
// _metadata/generated_indexed_rulesets or scan node_modules/.git when EXT_DIR is unset.
export function testExtension(dir) {
  const safari = !!process.env.XM_SAFARI;
  const built = process.env.EXT_DIR ? path.resolve(process.env.EXT_DIR) : fileURLToPath(new URL("..", import.meta.url));
  const ext = path.join(dir, "ext");
  const rawManifest = fs.readFileSync(path.join(built, "manifest.json"), "utf8");
  const parsed = JSON.parse(rawManifest);
  const manifest = safari ? safariManifest(parsed) : parsed;
  if (safari) delete manifest.declarative_net_request;
  const files = manifest.content_scripts.flatMap(({ js, css = [] }) => [...js, ...css]);
  for (const name of new Set([...files, "icons", "_locales", "frame-rules.json", "popup.html", "popup.css", "popup.js"])) {
    // The Chrome build omits the Safari entry.
    const source = name === "safari-entry.js"
      ? fileURLToPath(new URL("../safari-entry.js", import.meta.url))
      : path.join(built, name);
    fs.cpSync(source, path.join(ext, name), { recursive: true });
  }
  fs.writeFileSync(path.join(ext, "manifest.json"), safari ? JSON.stringify(manifest) : rawManifest);
  return ext;
}
