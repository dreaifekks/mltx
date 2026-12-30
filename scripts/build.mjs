// Writes the extension for each browser into dist/. There's nothing to compile: it copies
// the files and adjusts the manifest. With --package it also zips them into packages/.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { safariManifest } from "./safari-manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["i18n.js", "common.js", "settings-bridge.js", "account-wheel.js", "home.js", "overlay.js", "masonry.js", "masonry.css", "panel-frame.js", "panel-frame.css", "frame-rules.json", "popup.html", "popup.css", "popup.js"];
const ICONS = [16, 32, 48, 128, 512].map((size) => `icons/icon-${size}.png`);

const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));

const targets = {
  chrome: manifest,
  firefox: {
    ...manifest,
    browser_specific_settings: {
      gecko: {
        id: "mltx@dreaifekks",
        // Content scripts in the page's own world need 128.
        strict_min_version: "128.0",
        data_collection_permissions: { required: ["none"] },
      },
    },
  },
  safari: safariManifest(manifest),
};

rmSync(join(root, "dist"), { recursive: true, force: true });
for (const [name, content] of Object.entries(targets)) {
  const dir = join(root, "dist", name);
  mkdirSync(join(dir, "icons"), { recursive: true });
  for (const file of [...FILES, ...ICONS]) cpSync(join(root, file), join(dir, file));
  for (const folder of ["_locales", "client-web"]) cpSync(join(root, folder), join(dir, folder), { recursive: true });
  if (name === "safari") cpSync(join(root, "safari-entry.js"), join(dir, "safari-entry.js"));
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(content, null, 2)}\n`);
}

if (process.argv.includes("--package")) {
  const label = (process.env.RELEASE_TAG || "").replace(/^v/, "") || manifest.version;
  const out = join(root, "packages");
  mkdirSync(out, { recursive: true });
  for (const name of Object.keys(targets)) {
    const zip = join(out, `mltx-${label}-${name}.zip`);
    rmSync(zip, { force: true });
    execFileSync("zip", ["-qr", zip, "."], { cwd: join(root, "dist", name) });
    console.log(zip);
  }
}
