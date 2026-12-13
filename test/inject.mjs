// Evaluate the bundle in the target document's console. Select the iframe's
// execution context first for --panel or --post so messages come from that frame.
import fs from "node:fs";

const read = (file) => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
const frame = process.argv.includes("--post") || process.argv.includes("--panel");
const css = (frame ? "" : read("masonry.css")) + read("panel-frame.css");
const scripts = frame ? ["common.js", "panel-frame.js"] : ["i18n.js", "common.js", "masonry.js"];

process.stdout.write(`(() => {
  const style = document.createElement("style");
  style.id = "xm-css";
  style.textContent = ${JSON.stringify(css)};
  document.getElementById(style.id)?.remove();
  document.documentElement.append(style);
  ${scripts.map(read).join(";\n")}
})()`);
