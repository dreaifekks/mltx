// Uploads a packaged Chrome extension zip and submits it via Chrome Web Store API v2.
// Usage: node scripts/publish-chrome-store.mjs <path-to-chrome.zip>
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const API_BASE = process.env.CWS_API_BASE || "https://chromewebstore.googleapis.com";
const POLL_INTERVAL_MS = Number(process.env.CWS_POLL_INTERVAL_MS || 5000);
const POLL_TIMEOUT_MS = Number(process.env.CWS_POLL_TIMEOUT_MS || 120000);

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

async function apiRequest(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  if (!res.ok) {
    const detail = data?.error?.message || text || res.statusText;
    throw new Error(`CWS API ${res.status} on ${url}: ${detail}`);
  }
  return data;
}

function revisionHasVersion(revision, version) {
  if (!revision || !version) return false;
  return Array.isArray(revision.distributionChannels) &&
    revision.distributionChannels.some((ch) => ch.crxVersion === version);
}

async function main() {
  const zipPath = process.argv[2];
  if (!zipPath) throw new Error("Usage: node scripts/publish-chrome-store.mjs <zip-path>");

  const token = requiredEnv("CWS_ACCESS_TOKEN");
  const publisherId = requiredEnv("CWS_PUBLISHER_ID");
  const extensionId = requiredEnv("CWS_EXTENSION_ID");
  const publishType = process.env.CWS_PUBLISH_TYPE?.trim() || "DEFAULT_PUBLISH";
  const expectedVersion = (process.env.RELEASE_TAG || "").replace(/^v/, "");

  const itemResource = `publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}`;
  const statusUrl = `${API_BASE}/v2/${itemResource}:fetchStatus`;
  const uploadUrl = `${API_BASE}/upload/v2/${itemResource}:upload`;
  const publishUrl = `${API_BASE}/v2/${itemResource}:publish`;
  const authHeaders = { Authorization: `Bearer ${token}` };

  const status = await apiRequest(statusUrl, { method: "GET", headers: authHeaders });

  if (expectedVersion && revisionHasVersion(status.publishedItemRevisionStatus, expectedVersion)) {
    console.log(`Version ${expectedVersion} is already published on Chrome Web Store; skipping.`);
    return;
  }
  if (expectedVersion && revisionHasVersion(status.submittedItemRevisionStatus, expectedVersion)) {
    const state = status.submittedItemRevisionStatus?.state || "SUBMITTED";
    console.log(`Version ${expectedVersion} is already submitted (${state}); skipping.`);
    return;
  }
  if (status.submittedItemRevisionStatus?.state === "PENDING_REVIEW") {
    const pendingVersions = (status.submittedItemRevisionStatus.distributionChannels || [])
      .map((ch) => ch.crxVersion)
      .filter(Boolean)
      .join(", ");
    throw new Error(`Cannot upload: another revision (${pendingVersions || "unknown"}) is currently PENDING_REVIEW.`);
  }

  const zipBytes = readFileSync(zipPath);
  console.log(`Uploading ${zipPath} (${zipBytes.length} bytes) to Chrome Web Store...`);
  const uploadRes = await apiRequest(uploadUrl, {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/zip",
    },
    body: zipBytes,
  });

  if (expectedVersion && uploadRes.crxVersion && uploadRes.crxVersion !== expectedVersion) {
    throw new Error(`Uploaded zip version (${uploadRes.crxVersion}) does not match expected version (${expectedVersion}).`);
  }

  let uploadState = uploadRes.uploadState;
  console.log(`Upload response state: ${uploadState} (crxVersion=${uploadRes.crxVersion || "unknown"})`);

  if (uploadState === "IN_PROGRESS") {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    while (uploadState === "IN_PROGRESS") {
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for Chrome Web Store async upload processing after ${POLL_TIMEOUT_MS}ms.`);
      }
      await delay(POLL_INTERVAL_MS);
      const polled = await apiRequest(statusUrl, { method: "GET", headers: authHeaders });
      uploadState = polled.lastAsyncUploadState;
      console.log(`Polled async upload state: ${uploadState}`);
    }
  }

  if (uploadState !== "SUCCEEDED") {
    throw new Error(`Chrome Web Store upload did not succeed (state=${uploadState}): ${JSON.stringify(uploadRes)}`);
  }

  console.log(`Submitting revision for review (publishType=${publishType})...`);
  const publishRes = await apiRequest(publishUrl, {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ publishType }),
  });

  console.log(`Chrome Web Store publish response: state=${publishRes.state || "unknown"}`);
  if (publishRes.warningInfo?.warnings?.length) {
    console.warn(`Chrome Web Store warnings: ${JSON.stringify(publishRes.warningInfo.warnings)}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
