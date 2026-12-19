// Installed before navigation, active for the lifetime of the home document,
// including the SPA's media and compose routes. Retain the first bad paints.
export function installVisualAuditor() {
  if (top !== window || location.pathname !== "/home") return;
  const audit = window.audit = { frames: 0, violations: [], actions: 0 };
  const one = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  let active = false;
  function sample(label) {
    const html = document.documentElement;
    if (innerWidth < 900 || !html) return;
    const fail = reason => {
      if (audit.violations.length < 12) audit.violations.push({ label, frame: audit.frames, reason });
    };
    if (!html.hasAttribute("data-xm-on")) {
      if (active) fail("masonry dropped on " + location.pathname);
      return;
    }
    if (!html.hasAttribute("data-xm-ready")) {
      if (active) {
        const layers = ["::before", "::after"].map(p => getComputedStyle(html, p));
        if (!layers.every(s => s.content !== "none" && s.backgroundImage.includes("data:image/svg+xml")))
          fail("unready transition without skeleton");
      }
      return;
    }
    active = true;
    audit.frames++;
    const board = one("[data-xm-board]");
    const cards = all("[data-xm-placed]");
    if (!board || !cards.length) return fail("empty board");
    const sideways = html.dataset.xmFlow === "h";
    const post = html.hasAttribute("data-xm-post-open");
    const panel = html.hasAttribute("data-xm-panel-open");
    const dialog = one('#portal [role="dialog"]');
    const tabs = html.hasAttribute("data-xm-tabs-open");
    const hit = (element, x, y) => {
      // Chromium rounds a fractional last pixel up to the viewport edge.
      const target = document.elementFromPoint(Math.floor(x), Math.floor(y));
      if (!element || !element.contains(target)) {
        fail(`${element?.id || element?.tagName} at ${x},${y} hit ${target?.id || target?.outerHTML.slice(0, 80)}`);
      }
    };
    function center(element, target = element) {
      if (!element) return fail("missing control");
      const r = element.getBoundingClientRect();
      hit(target, r.left + r.width / 2, r.top + r.height / 2);
    }
    const bounds = board.getBoundingClientRect();
    const colH = parseFloat(getComputedStyle(html).getPropertyValue("--xm-colh"));
    const boxes = [];
    let visible = 0;
    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      const { left, right, top, bottom, width, height } = rect;
      const style = getComputedStyle(card);
      if (width < 240 || height < 40 || style.visibility !== "visible" || style.opacity === "0" ||
          !card.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
        fail(`unpainted card ${card.dataset.key || card.dataset.index} ${width}x${height}`);
      }
      if (sideways && (height > colH + 1.5 || top < bounds.top - 1.5 || bottom > bounds.top + board.clientHeight + 1.5))
        fail("card outside sideways column");
      // Check even the overscan cards. The client-web new-entries control
      // is measured over two frames offscreen, so include it once in view.
      if (bottom <= 0 && card.querySelector("#mock-bar")) continue;
      for (const b of boxes) {
        if (Math.min(right, b.right) - Math.max(left, b.left) > 1.5 &&
            Math.min(bottom, b.bottom) - Math.max(top, b.top) > 1.5)
          fail(`overlap ${left},${top} and ${b.left},${b.top}`);
      }
      boxes.push(rect);
      const x = (Math.max(left, bounds.left) + Math.min(right, innerWidth)) / 2;
      const y = top + height / 2;
      if (bottom > 0 && top < innerHeight && right > bounds.left && left < innerWidth) visible++;
      if (!post && !panel && !dialog && !tabs && left + width / 2 >= bounds.left && left + width / 2 < innerWidth && y >= 0 && y < innerHeight)
        hit(card, x, y);
    }
    if (!visible) fail("no visible cards");
    if (!sideways) {
      const hostWidth = board.closest('main, [data-testid="primaryColumn"]')?.getBoundingClientRect().width ?? bounds.width;
      const expected = window.__xmCommon.settings().cols || Math.max(1, Math.min(4, Math.floor(hostWidth / 360)));
      const cols = new Set(boxes.map(r => Math.round(r.left))).size;
      if (cols !== expected) fail(`${cols} columns, expected ${expected}`);
    }

    if (one("#compose-dialog")) return center(one("#compose-send"));
    if (post) {
      // Fullscreen consumes the margins. During loading the spinner owns the
      // exact center, so check the iframe beside it as well.
      const box = one("#xm-post");
      const frame = box.querySelector("iframe");
      if (html.hasAttribute("data-xm-post-loading")) {
        center(box);
        hit(frame, innerWidth / 2 + 40, innerHeight / 2);
      } else center(box, frame);
      if (!html.hasAttribute("data-xm-post-media")) {
        hit(one("#xm-post-scrim"), 30, 450);
        hit(one("#xm-post-scrim"), 1565, 450);
      }
    } else if (dialog) {
      center(one("#photo-close"));
    } else if (panel) {
      center(one("#xm-panel"), one("#xm-panel iframe[data-xm-shown]"));
      hit(one("#xm-panel-scrim"), 1400, 450);
    } else {
      for (const selector of ["#xm-nav-btn", "#xm-tabs-btn", "#xm-flow-btn"]) center(one(selector));
      for (const link of all('#rail nav a, header[role="banner"] nav a')) center(link);
    }
  }
  window.auditNow = label => {
    audit.actions++;
    sample(label);
  };
  function tick() {
    requestAnimationFrame(tick);
    sample("rAF");
  }
  addEventListener("DOMContentLoaded", () => requestAnimationFrame(tick));
}
