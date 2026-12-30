// Fast offline static validator for frozen manifest contracts, build coverage,
// popup assets, document.write isolation, JS syntax, and i18n parity.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { safariManifest } from "./safari-manifest.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const dirIdx = args.indexOf("--dir");
const explicitDir = dirIdx >= 0 ? path.resolve(args[dirIdx + 1] || "") : null;

const REQUIRED_PERMISSIONS = ["declarativeNetRequestWithHostAccess", "storage"];
const REQUIRED_HOST_PERMISSIONS = ["https://x.com/*"];
const REQUIRED_DNR_RULES = [{ id: "allow-panel-frame", enabled: true, path: "frame-rules.json" }];
const REQUIRED_ICONS = {
  "16": "icons/icon-16.png",
  "32": "icons/icon-32.png",
  "48": "icons/icon-48.png",
  "128": "icons/icon-128.png",
};
const REQUIRED_ACTION_ICONS = {
  "16": "icons/icon-16.png",
  "32": "icons/icon-32.png",
  "48": "icons/icon-48.png",
};
const EXTRA_REQUIRED_FILES = ["icons/icon-512.png"];
const POPUP_STYLES = ["popup.css"];
const POPUP_SCRIPTS = ["i18n.js", "popup.js"];
const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const LANGS = ["en", "zh", "ja"];
const LOCALES = ["en", "ja", "zh_CN"];

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function expectedContentScripts(isSafari) {
  const withSafari = (js) => (isSafari
    ? js.flatMap((file) => (file === "client-web/common.js" ? [file, "safari-entry.js"] : [file]))
    : js);
  return [
    {
      matches: ["https://x.com/*"],
      js: ["settings-bridge.js"],
      run_at: "document_start",
      all_frames: true,
    },
    {
      matches: ["https://x.com/*"],
      js: withSafari([
        "i18n.js",
        "common.js",
        "client-web/common.js",
        "account-wheel.js",
        "home.js",
        "overlay.js",
        "masonry.js",
        "client-web/board.js",
        "client-web/masonry.js",
      ]),
      css: ["masonry.css", "client-web/masonry.css"],
      run_at: "document_start",
      world: "MAIN",
    },
    {
      matches: ["https://x.com/*"],
      js: withSafari([
        "common.js",
        "client-web/common.js",
        "panel-frame.js",
        "client-web/panel-frame.js",
      ]),
      css: ["panel-frame.css", "client-web/panel-frame.css"],
      run_at: "document_start",
      all_frames: true,
      world: "MAIN",
    },
  ];
}

function buildCoverage() {
  const buildSrc = fs.readFileSync(path.join(root, "scripts/build.mjs"), "utf8");
  const filesMatch = buildSrc.match(/const FILES\s*=\s*\[([^\]]+)\]/);
  const files = new Set(filesMatch ? [...filesMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : []);
  const iconMatch = buildSrc.match(/const ICONS\s*=\s*\[([^\]]+)\]/);
  const iconSizes = new Set(iconMatch ? [...iconMatch[1].matchAll(/\d+/g)].map((m) => m[0]) : []);
  const copiesClientWeb = /for\s*\([^)]*"client-web"[^)]*\)/.test(buildSrc);
  return (rel) => {
    if (files.has(rel) || (copiesClientWeb && rel.startsWith("client-web/"))) return true;
    const m = rel.match(/^icons\/icon-(\d+)\.png$/);
    return !!(m && iconSizes.has(m[1]));
  };
}

function collectManifestFiles(manifest) {
  const refs = new Set(EXTRA_REQUIRED_FILES);
  for (const e of manifest.content_scripts || []) for (const f of [...(e.js || []), ...(e.css || [])]) refs.add(f);
  for (const r of manifest.declarative_net_request?.rule_resources || []) if (r.path) refs.add(r.path);
  if (manifest.background?.service_worker) refs.add(manifest.background.service_worker);
  for (const f of manifest.background?.scripts || []) refs.add(f);
  if (manifest.action?.default_popup) refs.add(manifest.action.default_popup);
  for (const f of [...Object.values(manifest.icons || {}), ...Object.values(manifest.action?.default_icon || {})]) refs.add(f);
  return [...refs];
}

function checkContentScripts(label, manifest, isSafari, errs) {
  const entries = manifest.content_scripts;
  const expected = expectedContentScripts(isSafari);
  if (!Array.isArray(entries) || entries.length !== expected.length) {
    errs.push(`${label}: expected ${expected.length} content_scripts entries (got ${Array.isArray(entries) ? entries.length : typeof entries})`);
    return;
  }
  for (let i = 0; i < expected.length; i++) {
    if (!isDeepStrictEqual(entries[i], expected[i])) {
      errs.push(`${label}: content_scripts[${i}] contract mismatch (got ${JSON.stringify(entries[i])})`);
    }
  }
}

function checkBrowserSettings(label, manifest, kind, errs) {
  const bss = manifest.browser_specific_settings;
  if (kind === "firefox") {
    const expected = {
      gecko: {
        id: "mltx@dreaifekks",
        strict_min_version: "128.0",
        data_collection_permissions: { required: ["none"] },
      },
    };
    if (!isDeepStrictEqual(bss, expected)) {
      errs.push(`${label}: browser_specific_settings mismatch (${JSON.stringify(bss)})`);
    }
  } else if (kind === "safari") {
    const expected = { safari: { strict_min_version: "18.4" } };
    if (!isDeepStrictEqual(bss, expected)) {
      errs.push(`${label}: browser_specific_settings mismatch (${JSON.stringify(bss)})`);
    }
  } else if (bss !== undefined) {
    errs.push(`${label}: unexpected browser_specific_settings (${JSON.stringify(bss)})`);
  }
}

function parseHtmlAttrs(raw) {
  const attrs = new Map();
  for (const m of raw.matchAll(/\s([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    attrs.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

function checkPopupAssets(targetDir, label, covers, errs) {
  const popupPath = path.join(targetDir, "popup.html");
  if (!fs.existsSync(popupPath)) return [];
  const html = fs.readFileSync(popupPath, "utf8").replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const styles = [];
  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = parseHtmlAttrs(m[1]);
    const rels = (attrs.get("rel") || "").toLowerCase().split(/\s+/).filter(Boolean);
    if (rels.includes("stylesheet") && attrs.has("href")) styles.push(attrs.get("href"));
  }
  const scripts = [];
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = parseHtmlAttrs(m[1]);
    if (attrs.has("src")) scripts.push(attrs.get("src"));
  }
  if (!isDeepStrictEqual(styles, POPUP_STYLES)) errs.push(`${label}: popup.html stylesheets mismatch (${JSON.stringify(styles)})`);
  if (!isDeepStrictEqual(scripts, POPUP_SCRIPTS)) errs.push(`${label}: popup.html scripts mismatch (${JSON.stringify(scripts)})`);
  for (const rel of [...styles, ...scripts]) {
    if (!fs.existsSync(path.join(targetDir, rel))) errs.push(`${label}: popup.html asset missing on disk: ${rel}`);
    if (!covers(rel)) errs.push(`${label}: popup.html asset missing from scripts/build.mjs: ${rel}`);
  }
  return scripts;
}

function validateTarget(targetDir, label, { kind, pkgVersion, covers }) {
  const isSafari = kind === "safari";
  const errs = [];
  const manifestPath = path.join(targetDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) return [`${label}: missing manifest.json`];
  const manifest = readJson(manifestPath);

  if (manifest.manifest_version !== 3) errs.push(`${label}: manifest_version must be 3 (got ${manifest.manifest_version})`);
  if (!SEMVER_RE.test(manifest.version || "") || manifest.version !== pkgVersion) {
    errs.push(`${label}: version "${manifest.version}" must be semver matching package.json "${pkgVersion}"`);
  }
  if (manifest.default_locale !== "en") errs.push(`${label}: default_locale must be "en" (got ${JSON.stringify(manifest.default_locale)})`);
  if (manifest.action?.default_popup !== "popup.html") {
    errs.push(`${label}: action.default_popup must be "popup.html" (got ${JSON.stringify(manifest.action?.default_popup)})`);
  }
  if (!isDeepStrictEqual(manifest.permissions, REQUIRED_PERMISSIONS)) {
    errs.push(`${label}: permissions mismatch (${JSON.stringify(manifest.permissions)})`);
  }
  if (!isDeepStrictEqual(manifest.host_permissions, REQUIRED_HOST_PERMISSIONS)) {
    errs.push(`${label}: host_permissions mismatch (${JSON.stringify(manifest.host_permissions)})`);
  }
  if (!isDeepStrictEqual(manifest.declarative_net_request?.rule_resources, REQUIRED_DNR_RULES)) {
    errs.push(`${label}: declarative_net_request.rule_resources mismatch (${JSON.stringify(manifest.declarative_net_request?.rule_resources)})`);
  }
  if (!isDeepStrictEqual(manifest.icons, REQUIRED_ICONS)) errs.push(`${label}: icons mismatch (${JSON.stringify(manifest.icons)})`);
  if (!isDeepStrictEqual(manifest.action?.default_icon, REQUIRED_ACTION_ICONS)) {
    errs.push(`${label}: action.default_icon mismatch (${JSON.stringify(manifest.action?.default_icon)})`);
  }

  checkBrowserSettings(label, manifest, kind, errs);
  checkContentScripts(label, manifest, isSafari, errs);

  for (const rel of collectManifestFiles(manifest)) {
    if (!fs.existsSync(path.join(targetDir, rel))) errs.push(`${label}: referenced file missing on disk: ${rel}`);
    if (rel !== "safari-entry.js" && !covers(rel)) errs.push(`${label}: referenced file missing from scripts/build.mjs: ${rel}`);
  }
  for (const loc of LOCALES) {
    const locFile = `_locales/${loc}/messages.json`;
    if (!fs.existsSync(path.join(targetDir, locFile))) errs.push(`${label}: locale file missing on disk: ${locFile}`);
  }
  const popupScripts = checkPopupAssets(targetDir, label, covers, errs);

  const bgScripts = [
    ...(manifest.background?.service_worker ? [manifest.background.service_worker] : []),
    ...(manifest.background?.scripts || []),
  ];
  const scripts = [...new Set([...(manifest.content_scripts || []).flatMap((e) => e.js || []), ...bgScripts, ...popupScripts])];
  const writers = scripts.filter((name) => {
    const filePath = path.join(targetDir, name);
    return fs.existsSync(filePath) && fs.readFileSync(filePath, "utf8").includes("document.write");
  });
  if (isSafari) {
    if (writers.join(",") !== "safari-entry.js") errs.push(`${label}: expected only safari-entry.js to write (got [${writers.join(", ")}])`);
  } else {
    if (scripts.includes("safari-entry.js")) errs.push(`${label}: non-Safari manifest must not register safari-entry.js`);
    if (writers.length > 0) errs.push(`${label}: unexpected document.write in registered scripts: [${writers.join(", ")}]`);
  }

  if (label === "root") {
    const transformed = safariManifest(manifest);
    checkBrowserSettings("root(safari)", transformed, "safari", errs);
    checkContentScripts("root(safari)", transformed, true, errs);
    if (!isDeepStrictEqual(safariManifest(transformed), transformed)) {
      errs.push("root(safari): safariManifest() must be idempotent");
    }
    const safariPath = path.join(root, "safari-entry.js");
    if (!fs.existsSync(safariPath) || !fs.readFileSync(safariPath, "utf8").includes("document.write")) {
      errs.push("root(safari): safari-entry.js must exist and contain document.write");
    }
  }
  return errs;
}

function detectKind(dir) {
  const base = path.basename(dir);
  if (base === "safari" || base === "firefox" || base === "chrome") return base;
  try {
    const manifest = readJson(path.join(dir, "manifest.json"));
    if (manifest.browser_specific_settings?.safari) return "safari";
    if (manifest.browser_specific_settings?.gecko) return "firefox";
  } catch {}
  return "chrome";
}

function listFiles(dir, ext) {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full).filter((f) => f.endsWith(ext)).sort().map((f) => path.join(dir, f));
}

function checkSyntax(errs) {
  for (const rel of [...listFiles(".", ".js"), ...listFiles("client-web", ".js")]) {
    try {
      new vm.Script(fs.readFileSync(path.join(root, rel), "utf8"), { filename: rel });
    } catch (err) {
      errs.push(`syntax: ${rel}: ${err.message}`);
    }
  }
  for (const rel of [...listFiles("scripts", ".mjs"), ...listFiles("test", ".mjs")]) {
    try {
      execFileSync(process.execPath, ["--check", path.join(root, rel)], { stdio: "pipe" });
    } catch (err) {
      errs.push(`syntax: ${rel}: ${(err.stderr || err.message).toString().trim().split("\n")[0]}`);
    }
  }
}

function checkI18n(pkgVersion, errs) {
  const baseKeys = Object.keys(readJson(path.join(root, "_locales/en/messages.json"))).sort();
  for (const loc of LOCALES) {
    const msgs = readJson(path.join(root, `_locales/${loc}/messages.json`));
    const keys = Object.keys(msgs).sort();
    if (!isDeepStrictEqual(keys, baseKeys)) {
      errs.push(`i18n: _locales/${loc}/messages.json keys mismatch (${keys.join(",")})`);
    }
    for (const k of keys) {
      if (typeof msgs[k]?.message !== "string" || !msgs[k].message.trim()) {
        errs.push(`i18n: _locales/${loc}/messages.json "${k}" must be a non-empty string`);
      }
    }
  }

  const i18nSrc = fs.readFileSync(path.join(root, "i18n.js"), "utf8");
  const ctx = vm.createContext({ navigator: { languages: ["en"] } });
  ctx.globalThis = ctx;
  vm.runInContext(i18nSrc, ctx, { filename: "i18n.js" });
  const i18n = ctx.__xmI18n;
  const stringsObj = vm.runInContext(
    `(${i18nSrc.match(/const STRINGS\s*=\s*(\{[\s\S]*?\n  \});/)?.[1] || "{}"})`,
    ctx,
  );
  const strKeys = Object.keys(stringsObj.en || {}).sort();
  if (!strKeys.length) errs.push("i18n: failed to read STRINGS keys from i18n.js");
  for (const lang of LANGS) {
    const langKeys = Object.keys(stringsObj[lang] || {}).sort();
    if (!isDeepStrictEqual(langKeys, strKeys)) {
      errs.push(`i18n: i18n.js STRINGS.${lang} keys mismatch with en`);
    }
    for (const k of strKeys) {
      if (typeof i18n.t(lang, k) !== "string" || !i18n.t(lang, k).trim()) {
        errs.push(`i18n: i18n.js "${lang}.${k}" must be a non-empty string`);
      }
    }
  }

  const popupHtml = fs.readFileSync(path.join(root, "popup.html"), "utf8");
  const attrKeys = new Set([...popupHtml.matchAll(/data-i18n(?:-placeholder)?="([^"]+)"/g)].map((m) => m[1]));
  for (const key of attrKeys) {
    for (const lang of LANGS) {
      const val = i18n.t(lang, key);
      if (typeof val !== "string" || !val.trim()) errs.push(`i18n: popup.html key "${key}" missing for "${lang}"`);
    }
  }

  const changelogObj = vm.runInContext(
    `(${i18nSrc.match(/const CHANGELOG\s*=\s*(\{[\s\S]*?\n  \});/)?.[1] || "{}"})`,
    ctx,
  );
  if (!Object.prototype.hasOwnProperty.call(changelogObj, pkgVersion)) {
    errs.push(`i18n: CHANGELOG["${pkgVersion}"] missing in i18n.js`);
  } else {
    const entry = changelogObj[pkgVersion] || {};
    for (const lang of LANGS) {
      const notes = Object.prototype.hasOwnProperty.call(entry, lang) ? entry[lang] : null;
      if (!Array.isArray(notes) || !notes.length || notes.some((n) => typeof n !== "string" || !n.trim())) {
        errs.push(`i18n: CHANGELOG["${pkgVersion}"].${lang} must be a non-empty array of strings`);
      }
    }
  }
}

const pkgVersion = readJson(path.join(root, "package.json")).version;
const covers = buildCoverage();
const errors = fs.existsSync(path.join(root, "PRIVACY.md")) ? [] : ["root: PRIVACY.md missing at repo root"];

const targets = explicitDir
  ? [{ dir: explicitDir, label: path.relative(root, explicitDir) || explicitDir, kind: detectKind(explicitDir) }]
  : [
      { dir: root, label: "root", kind: "root" },
      ...["chrome", "firefox", "safari"]
        .map((name) => ({ dir: path.join(root, "dist", name), label: `dist/${name}`, kind: name }))
        .filter((t) => fs.existsSync(path.join(t.dir, "manifest.json"))),
    ];

for (const t of targets) errors.push(...validateTarget(t.dir, t.label, { kind: t.kind, pkgVersion, covers }));
if (!explicitDir) {
  checkSyntax(errors);
  checkI18n(pkgVersion, errors);
}
if (errors.length > 0) {
  for (const err of errors) console.error(`FAIL ${err}`);
  process.exit(1);
}
console.log(`validate: ok (${targets.map((t) => t.label).join(", ")}${explicitDir ? "" : "; syntax, i18n"})`);
