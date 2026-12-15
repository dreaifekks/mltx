// Both UIs use the manifest's script order. Select the iframe's console for
// --panel or --post. Add --safari to include the client-web entry route.
import fs from "node:fs";
import { safariManifest } from "../scripts/safari-manifest.mjs";

const read = (file) => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
const frame = process.argv.includes("--post") || process.argv.includes("--panel");
const base = JSON.parse(read("manifest.json"));
const manifest = process.argv.includes("--safari") ? safariManifest(base) : base;
const entries = manifest.content_scripts.filter((entry) => entry.world === "MAIN");
const css = entries.filter((entry) => !frame || entry.all_frames).flatMap((entry) => entry.css).map(read).join("\n");
const scripts = entries.find((entry) => !!entry.all_frames === frame).js;

process.stdout.write(`(() => {
  const style = document.createElement("style");
  style.id = "xm-css";
  style.textContent = ${JSON.stringify(css)};
  document.getElementById(style.id)?.remove();
  document.documentElement.append(style);
  const before = location.href;
  ${scripts.map(read).join(";\n")}

  // The console runs after the router has read the client-web entry URL.
  if (location.href !== before) dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  // Safari's written document replaces the manually inserted style.
  if (document.documentElement.hasAttribute("data-xm-entry")) {
    const written = new MutationObserver(() => {
      written.disconnect();
      document.documentElement.append(style);
    });
    written.observe(document, { childList: true });
  }
})()`);
