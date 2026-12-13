// One expression for the console or opencli. Use --post or --panel after
// opening the respective frame. Names are private to the probe so a previous
// release installed in the browser can keep its document_start hooks.
import fs from "node:fs";

const read = (file) => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
const frame = process.argv.includes("--post") ? "#xm-post iframe" : process.argv.includes("--panel") ? "#xm-panel iframe[data-xm-shown]" : null;
const css = (frame ? "" : read("masonry.css")) + read("panel-frame.css");
const js = (frame ? ["common.js", "panel-frame.js"] : ["i18n.js", "common.js", "masonry.js"])
  .map(read)
  .join(";\n")
  .replaceAll("__xmCommon", "__xmProbeCommon")
  .replaceAll("__xMasonry", "__xmProbeMasonry")
  .replaceAll("__xmFrameStarted", "__xmProbeFrameStarted")
  .replaceAll("__xmI18n", "__xmProbeI18n")
  .replaceAll('name = "xm-post"', 'name = "xm-probe-post"')
  .replaceAll('name === "xm-post"', 'name === "xm-probe-post"')
  .replaceAll("window.top.postMessage(", "sendToTop(")
  .replace(/(^|\s)\/\/.*$/gm, "")
  .replaceAll("\n", " ");

const source = `(()=>{const s=document.createElement("style");s.id="xm-css";s.textContent=${JSON.stringify(css)};document.getElementById(s.id)?.remove();document.documentElement.appendChild(s);${js};return {injected:!!window.${frame ? "__xmProbeFrameStarted" : "__xmProbeMasonry"}}})()`;
// After its attach timeout 0.4.3 still clears these attributes on every frame.
const probe = source.replace(/data-xm-(on|ready|tabs-open|post[\w-]*)\b/g, "data-xmp-$1");
// X's CSP disallows eval in the child. Run in the top console with the child's
// globals and supply the message source that a real frame script would have.
const send = `const sendToTop=(data,origin)=>setTimeout(()=>window.top.dispatchEvent(new MessageEvent("message",{data,origin,source:window})),0);`;
process.stdout.write(frame ? `(()=>{with(document.querySelector("${frame}").contentWindow){${send}return ${probe}}})()` : probe);
