import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getTlsCert } from "./helpers.mjs";

const jobs = Number(process.env.XM_TEST_JOBS) || Math.min(6, Math.max(2, os.availableParallelism()));
const skipLegacy = process.env.XM_SKIP_LEGACY === "1" || process.env.XM_SKIP_LEGACY === "true";
const queue = [
  ["mock", "1"], ["mock", "2"], ["journeys", ""],
  ["legacy", "1"], ["legacy", "2"], ["safari", ""], ["compat", ""], ["dialogs", ""],
].filter(([suite]) => !skipLegacy || suite !== "legacy");
if (skipLegacy) console.log("skipping legacy shards (XM_SKIP_LEGACY)");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xm-tls-"));
const start = performance.now();
let passed = 0;

async function worker(env) {
  while (queue.length) {
    const [suite, part] = queue.shift();
    const label = part ? `${suite}:${part}` : suite;
    const file = fileURLToPath(new URL(`./${suite}-e2e.mjs`, import.meta.url));
    const began = performance.now();
    const child = spawn(process.execPath, [file], {
      env: { ...process.env, ...env, XM_PART: part, XM_SAFARI: suite === "safari" ? "1" : "" },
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
