// Fast offline static validator for manifest invariants, build coverage,
// intra-entry global ordering, document.write isolation, JS syntax, and i18n parity.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { safariManifest } from "./safari-manifest.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const dirIdx = args.indexOf("--dir");
const explicitDir = dirIdx >= 0 ? path.resolve(args[dirIdx + 1] || "") : null;

const REQUIRED_PERMISSIONS = ["declarativeNetRequestWithHostAccess", "storage"];
const REQUIRED_HOST_PERMISSIONS = ["https://x.com/*"];
const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const LANGS = ["en", "zh", "ja"];
const LOCALES = ["en", "ja", "zh_CN"];
const ORDER_RULES = [
  { file: "common.js", test: (src) => src.includes("window.__xmCommon") },
  { file: "i18n.js", test: (src) => src.includes("window.__xmI18n") },
  { file: "overlay.js", test: (src) => src.includes("common.overlay") || src.includes("window.__xmCommon.overlay") },
  { file: "client-web/board.js", test: (src) => src.includes("common.clientBoard") || src.includes("window.__xmCommon.clientBoard") },
];

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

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
  const refs = new Set();
  for (const e of manifest.content_scripts || []) for (const f of [...(e.js || []), ...(e.css || [])]) refs.add(f);
  for (const r of manifest.declarative_net_request?.rule_resources || []) if (r.path) refs.add(r.path);
  if (manifest.background?.service_worker) refs.add(manifest.background.service_worker);
  for (const f of manifest.background?.scripts || []) refs.add(f);
  if (manifest.action?.default_popup) refs.add(manifest.action.default_popup);
  for (const f of [...Object.values(manifest.icons || {}), ...Object.values(manifest.action?.default_icon || {})]) refs.add(f);
  return [...refs];
}

function checkSafariPlacement(label, manifest, errs) {
  for (const entry of manifest.content_scripts || []) {
    const js = entry.js || [];
    if (entry.world === "MAIN") {
      const idx = js.indexOf("client-web/common.js");
      if (idx < 0 || js[idx + 1] !== "safari-entry.js") {
        errs.push(`${label}: safari-entry.js must immediately follow client-web/common.js in every MAIN entry`);
      }
    } else if (js.includes("safari-entry.js")) {
      errs.push(`${label}: safari-entry.js must not be included in non-MAIN content_scripts entries`);
    }
  }
}

function validateTarget(targetDir, label, { isSafari, pkgVersion, covers }) {
  const errs = [];
  const manifestPath = path.join(targetDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) return [`${label}: missing manifest.json`];
  const manifest = readJson(manifestPath);

  if (manifest.manifest_version !== 3) errs.push(`${label}: manifest_version must be 3 (got ${manifest.manifest_version})`);
  if (!SEMVER_RE.test(manifest.version || "") || manifest.version !== pkgVersion) {
    errs.push(`${label}: version "${manifest.version}" must be semver matching package.json "${pkgVersion}"`);
  }
  if (JSON.stringify(manifest.permissions) !== JSON.stringify(REQUIRED_PERMISSIONS)) {
    errs.push(`${label}: permissions mismatch (${JSON.stringify(manifest.permissions)})`);
  }
  if (JSON.stringify(manifest.host_permissions) !== JSON.stringify(REQUIRED_HOST_PERMISSIONS)) {
    errs.push(`${label}: host_permissions mismatch (${JSON.stringify(manifest.host_permissions)})`);
  }

  for (const rel of collectManifestFiles(manifest)) {
    if (!fs.existsSync(path.join(targetDir, rel))) errs.push(`${label}: referenced file missing on disk: ${rel}`);
    if (rel !== "safari-entry.js" && !covers(rel)) errs.push(`${label}: referenced file missing from scripts/build.mjs: ${rel}`);
  }

  const entries = manifest.content_scripts || [];
  for (const entry of entries) {
    const js = entry.js || [];
    for (let i = 0; i < js.length; i++) {
      const name = js[i];
      const filePath = path.join(targetDir, name);
      if (!fs.existsSync(filePath)) continue;
      const src = fs.readFileSync(filePath, "utf8");
      for (const rule of ORDER_RULES) {
        if (name !== rule.file && rule.test(src) && !js.slice(0, i).includes(rule.file)) {
          errs.push(`${label}: ${name} references ${rule.file} without listing it earlier in the same entry`);
        }
      }
    }
  }

  const bgScripts = [
    ...(manifest.background?.service_worker ? [manifest.background.service_worker] : []),
    ...(manifest.background?.scripts || []),
  ];
  const scripts = [...new Set([...entries.flatMap((e) => e.js || []), ...bgScripts])];
  const writers = scripts.filter((name) => {
    const filePath = path.join(targetDir, name);
    return fs.existsSync(filePath) && fs.readFileSync(filePath, "utf8").includes("document.write");
  });
  if (isSafari) {
    checkSafariPlacement(label, manifest, errs);
    if (writers.join(",") !== "safari-entry.js") errs.push(`${label}: expected only safari-entry.js to write (got [${writers.join(", ")}])`);
  } else {
    if (scripts.includes("safari-entry.js")) errs.push(`${label}: non-Safari manifest must not register safari-entry.js`);
    if (writers.length > 0) errs.push(`${label}: unexpected document.write in registered scripts: [${writers.join(", ")}]`);
  }

  if (label === "root") {
    checkSafariPlacement("root(safari)", safariManifest(manifest), errs);
    const safariPath = path.join(root, "safari-entry.js");
    if (!fs.existsSync(safariPath) || !fs.readFileSync(safariPath, "utf8").includes("document.write")) {
      errs.push(`root(safari): safari-entry.js must exist and contain document.write`);
    }
  }
  return errs;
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
    if (JSON.stringify(keys) !== JSON.stringify(baseKeys)) {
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
    if (JSON.stringify(langKeys) !== JSON.stringify(strKeys)) {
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
  ? [{ dir: explicitDir, label: path.relative(root, explicitDir) || explicitDir, isSafari: path.basename(explicitDir) === "safari" }]
  : [
      { dir: root, label: "root", isSafari: false },
      ...["chrome", "firefox", "safari"]
        .map((name) => ({ dir: path.join(root, "dist", name), label: `dist/${name}`, isSafari: name === "safari" }))
        .filter((t) => fs.existsSync(path.join(t.dir, "manifest.json"))),
    ];

for (const t of targets) errors.push(...validateTarget(t.dir, t.label, { isSafari: t.isSafari, pkgVersion, covers }));
if (!explicitDir) {
  checkSyntax(errors);
  checkI18n(pkgVersion, errors);
}
if (errors.length > 0) {
  for (const err of errors) console.error(`FAIL ${err}`);
  process.exit(1);
}
console.log(`validate: ok (${targets.map((t) => t.label).join(", ")}${explicitDir ? "" : "; syntax, i18n"})`);
