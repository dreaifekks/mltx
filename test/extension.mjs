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
  const isBuiltSafari = Boolean(parsed.browser_specific_settings?.safari);
  const isSafari = safari || isBuiltSafari;
  const manifest = isBuiltSafari ? parsed : safari ? safariManifest(parsed) : parsed;
  if (isSafari) delete manifest.declarative_net_request;
  const files = manifest.content_scripts.flatMap(({ js, css = [] }) => [...js, ...css]);
  for (const name of new Set([...files, "icons", "_locales", "frame-rules.json", "popup.html", "popup.css", "popup.js"])) {
    // Prefer the built Safari entry when present; fall back to repo root for Chrome + XM_SAFARI=1.
    const builtPath = path.join(built, name);
    const source = name === "safari-entry.js" && !fs.existsSync(builtPath)
      ? fileURLToPath(new URL("../safari-entry.js", import.meta.url))
      : builtPath;
    fs.cpSync(source, path.join(ext, name), { recursive: true });
  }
  fs.writeFileSync(path.join(ext, "manifest.json"), isSafari ? JSON.stringify(manifest) : rawManifest);
  return ext;
}
