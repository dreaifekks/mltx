// What the Safari build's manifest adds to the one in the repository.
export function safariManifest(manifest) {
  return {
    ...manifest,
    // Content scripts in the page's own world need 18, and initiatorDomains in the frame
    // rule needs 18.4.
    browser_specific_settings: { safari: { strict_min_version: "18.4" } },
    // Both client-web MAIN-world entries need their entry route before they start.
    content_scripts: manifest.content_scripts.map((entry) => {
      if (entry.world !== "MAIN" || !Array.isArray(entry.js)) return entry;
      return {
        ...entry,
        js: entry.js.flatMap((file, i, list) =>
          file === "client-web/common.js" && list[i + 1] !== "safari-entry.js" ? [file, "safari-entry.js"] : [file],
        ),
      };
    }),
  };
}
