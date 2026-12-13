// Only the Safari build includes this file. WebKit keeps X-Frame-Options even
// with the network rule. robots.txt can be framed, and fetch can read the page.
// Keep the CSP and nonces. x-web hydrates route-specific HTML, so fetch the
// destination itself, never a different route's shell.
(() => {
  window.__xmPanelEntry = "/robots.txt";
  const replace = History.prototype.replaceState;

  window.__xmWriteEntry = (url, startFrame) => writeEntryPage(url, startFrame);

  async function writeEntryPage(url, startFrame, triesLeft = 3) {
    if (url.origin !== location.origin) return;
    const root = document.documentElement;
    root.setAttribute("data-xm-entry", "");
    root.style.display = "none";
    let html, csp;
    try {
      const response = await fetch(url, { credentials: "same-origin", headers: { Accept: "text/html" } });
      if (!response.ok) throw new Error(response.status);
      html = await response.text();
      csp = response.headers.get("content-security-policy");
    } catch {
      if (triesLeft > 1) setTimeout(() => writeEntryPage(url, startFrame, triesLeft - 1), 2000);
      else root.removeAttribute("data-xm-entry");
      return;
    }
    const opening = /^[\s\S]*?<html\b[^>]*>/i.exec(html)?.[0] || "";
    let page = html.slice(opening.length);
    if (csp) {
      const meta = `<meta http-equiv="Content-Security-Policy" content="${csp.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">`;
      page = page.replace(/<head\b[^>]*>/i, (head) => head + meta);
    }
    // document.open resets the address and clears listeners. Restore both
    // on the new document before the first script runs.
    document.open();
    replace.call(history, null, "", url);
    document.write(opening || "<!doctype html><html>");
    window.__xmCommon.startDocument();
    startFrame();
    document.write(page);
    document.close();
  }
})();
