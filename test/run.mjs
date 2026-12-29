import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getTlsCert } from "./helpers.mjs";

const validateScript = fileURLToPath(new URL("../scripts/validate.mjs", import.meta.url));
execFileSync(process.execPath, [validateScript], { stdio: "inherit" });
if (process.env.EXT_DIR) {
  execFileSync(process.execPath, [validateScript, "--dir", process.env.EXT_DIR], { stdio: "inherit" });
}

function detectSafariDir(extDir) {
  if (!extDir) return false;
  const resolved = path.resolve(extDir);
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(resolved, "manifest.json"), "utf8"));
    return Boolean(manifest.browser_specific_settings?.safari);
  } catch {
    return path.basename(resolved) === "safari";
  }
}

const jobs = Number(process.env.XM_TEST_JOBS) || Math.min(6, Math.max(2, os.availableParallelism()));
const skipLegacy = process.env.XM_SKIP_LEGACY === "1" || process.env.XM_SKIP_LEGACY === "true";
const isSafariDir = detectSafariDir(process.env.EXT_DIR);
const safariSuites = isSafariDir || process.env.XM_SAFARI === "1";
const queue = [
  "mock-feed", "mock-overlay", "mock-settings", "journeys",
  "legacy-feed", "legacy-overlay", "legacy-settings", "safari", "compat", "dialogs",
].filter((suite) => !skipLegacy || !suite.startsWith("legacy"));
if (skipLegacy) console.log("skipping legacy suites (XM_SKIP_LEGACY)");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xm-tls-"));
const start = performance.now();
let passed = 0;

async function worker(env) {
  while (queue.length) {
    const suite = queue.shift();
    const label = suite;
    const file = fileURLToPath(new URL(`./${suite}-e2e.mjs`, import.meta.url));
    const began = performance.now();
    const child = spawn(process.execPath, [file], {
      env: {
        ...process.env,
        ...env,
        XM_SAFARI: suite === "safari" || (safariSuites && /^(?:mock|legacy)-/.test(suite)) ? "1" : "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    let failed = false;
    function append(chunk) {
      log += chunk;
      if (!failed && /^FAIL /m.test(log)) {
        failed = true;
        console.error(`\n--- ${label} ---\n${log}`);
        log = "";
      }
    }
    child.stdout.setEncoding("utf8").on("data", append);
    child.stderr.setEncoding("utf8").on("data", append);
    child.on("error", err => append(err.stack));
    const [code, signal] = await new Promise(resolve => child.on("close", (...args) => resolve(args)));
    const count = Number(log.match(/^all (\d+) passed$/m)?.[1]);
    const elapsed = Math.round(performance.now() - began);
    if (failed || code !== 0 || !count) {
      console.error(`--- ${label} failed (${signal ?? code}, ${elapsed} ms) ---\n${log}`);
      process.exitCode = 1;
    } else {
      passed += count;
      console.log(`${label}  ${count} passed in ${elapsed} ms`);
    }
  }
}

try {
  const { env } = getTlsCert(dir);
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, queue.length)) }, () => worker(env)));
  console.log(`${process.exitCode ? "FAILED" : "all " + passed + " passed"} in ${Math.round(performance.now() - start)} ms`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
