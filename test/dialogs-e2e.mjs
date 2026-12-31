import { site } from "./site.mjs";
import { frames } from "./helpers.mjs";

const { ctx, config, check, finish, close } = await site();

// The URL can change before the portal commits. Observe removals too: checking
// just the last frame misses a detach/reattach and the resulting flash.
async function openDialog(masked) {
  const root = document.documentElement;
  const view = document.querySelector("[data-xm-board], main [data-xm-focal]");
  const main = view.closest("main");
  const before = location.pathname;
  const y = scrollY, x = view.scrollLeft;
  const lost = [];
  const observer = new MutationObserver(records => lost.push(...records.map(r => r.attributeName)));
  observer.observe(root, { attributeFilter: ["data-xm-ready", "data-xm-on", "data-xm-post", "data-xm-post-pending"] });
  observer.observe(view, { attributeFilter: ["data-xm-board"] });
  // X can recycle a row and restore its key in the same commit. Check
  // what actually reaches a paint, including the fixed post and its bars.
  let raf;
  function sample() {
    if (window !== top) {
      const focal = main.querySelector("[data-xm-focal]");
      if (!focal?.querySelector("[data-xm-actions]") || getComputedStyle(focal).position !== "fixed") lost.push("post");
    } else if (!view.querySelector("[data-xm-placed]")) lost.push("cards");
    raf = requestAnimationFrame(sample);
  }
  sample();
  const state = masked ? { __tempLocation: { pathname: before, resetScroll: false } } : null;
  history.pushState(state, "", masked ? "/settings" : "/i/check-by-phone");
  if (masked) await window.__frames(4);
  main.setAttribute("aria-hidden", "true");
  const dialog = document.createElement("div");
  dialog.id = "native-dialog";
  dialog.setAttribute("role", masked ? "dialog" : "alertdialog");
  dialog.style.cssText = "position:fixed;inset:30px auto auto 40px;pointer-events:auto;background:white;padding:40px";
  dialog.innerHTML = "<button>Close</button>";
  dialog.firstChild.onclick = () => history.back();
  document.querySelector("#layers, #portal").append(dialog);
  dialog.firstChild.focus();
  addEventListener("popstate", () => {
    main.removeAttribute("aria-hidden");
    dialog.remove();
  }, { once: true });
  window.dialogState = () => ({
    lost: lost.slice(), same: view === document.querySelector("[data-xm-board], main [data-xm-focal]"),
    scrolled: y !== scrollY || x !== view.scrollLeft, open: dialog.isConnected, returned: location.pathname === before,
  });
  window.endWatch = () => { observer.disconnect(); cancelAnimationFrame(raf); };
  // Force the in-house list to recycle slots while the dialog is up.
  dispatchEvent(new Event("scroll"));
  if (masked) {
    await window.__frames(3);
    history.replaceState(state, "", "/settings/about");
  }
}

async function exercise(view, label, masked) {
  await view.evaluate(openDialog, masked);
  await frames(view, 8);
  const during = await view.evaluate(() => {
    const button = document.querySelector("#native-dialog button");
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120, clientX: 80 });
    const r = button.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { ...window.dialogState(), clickable: hit === button, nativeWheel: button.dispatchEvent(wheel) };
  });
  check(label + " keeps the view while the dialog owns input",
    !during.lost.length && during.same && during.open && !during.scrolled && during.nativeWheel && during.clickable, during);
  const portals = await view.evaluate(() => {
    const viewEl = document.querySelector("[data-xm-board], main [data-xm-focal]");
    const y0 = scrollY, x0 = viewEl.scrollLeft;
    const makeBox = (attr) => {
      const box = document.createElement("div");
      box.style.cssText = "position:fixed;left:90px;top:90px;width:200px;height:120px;overflow-y:auto;background:#222;z-index:80";
      if (attr) box.setAttribute(attr[0], attr[1]);
      box.innerHTML = '<div style="height:600px">item</div>';
      document.body.append(box);
      return box;
    };
    const boxes = [
      makeBox(["role", "listbox"]),
      makeBox(["data-radix-popper-content-wrapper", ""]),
      makeBox(["data-floating-ui-portal", ""]),
      makeBox(null),
    ];
    const results = boxes.map((box) => {
      const mid = box.firstChild.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120, clientX: 120, clientY: 120 }));
      box.scrollTop = box.scrollHeight;
      const edge = box.firstChild.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120, clientX: 120, clientY: 120 }));
      box.remove();
      return { mid, edge };
    });
    return { results, scrolled: scrollY !== y0 || viewEl.scrollLeft !== x0 };
  });
  check(label + " leaves body-portaled pulldowns and floating scrollers un-prevented without moving the board",
    portals.results.every((r) => r.mid && r.edge) && !portals.scrolled, portals);
  await view.locator("#native-dialog button").click();
  await view.waitForFunction(() => !document.getElementById("native-dialog"));
  await frames(view, 6);
  const after = await view.evaluate(() => { window.endWatch(); return window.dialogState(); });
  check(label + " closes back to the same mounted view and scroll position",
    !after.lost.length && after.same && after.returned && !after.scrolled, after);
}

// X can remove the focused dialog in its own keydown handler, before the
// event bubbles to the window. An Escape must never dismiss two layers.
async function escapePrompt(p, view, label) {
  const accessible = await view.evaluate(() => {
    let portal = document.querySelector("#portal, #layers");
    if (window === top && document.documentElement.dataset.xmUi === "client-web") {
      portal = document.createElement("div");
      portal.id = "layers";
      portal.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:1";
      document.body.append(portal);
    }
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "alertdialog");
    dialog.style.cssText = "position:fixed;top:40%;left:40%;pointer-events:auto";
    dialog.innerHTML = "<button>Confirm on phone</button>";
    portal.append(dialog);
    dialog.firstChild.focus({ preventScroll: true });
    dialog.addEventListener("keydown", e => { if (e.key === "Escape") dialog.remove(); });
    const r = dialog.firstChild.getBoundingClientRect();
    return document.elementFromPoint(r.x + 5, r.y + 5) === dialog.firstChild;
  });
  check(label + " prompt is above the post", accessible);
  await p.keyboard.press("Escape");
  await frames(p, 3);
  check(label + " Escape dismisses X's prompt before the post",
    !await view.locator('[role="alertdialog"]').count() && await p.locator("html[data-xm-post-open]").count());
}

async function run(mode) {
  config.ui = mode === "client-web" ? mode : "x-web";
  config.np = mode === "Np";
  const p = await ctx.newPage();
  try {
    await p.goto("https://x.com/home");
    await p.waitForFunction(() => document.querySelector("html[data-xm-ready] [data-xm-placed]") &&
      document.documentElement.scrollHeight > innerHeight + 650);
    await p.evaluate(() => scrollTo(0, 650));
    await frames(p, 8);
    check(mode + " starts midway through the vertical feed", await p.evaluate(() => scrollY === 650));
    await exercise(p, mode + " settings and subpage", true);
    await p.locator("#xm-flow-btn").click();
    await p.waitForFunction(() => document.querySelector("[data-xm-board]").scrollWidth > innerWidth + 500);
    await p.mouse.move(450, 350);
    await p.mouse.wheel(420, 0);
    await p.waitForFunction(() => document.querySelector("[data-xm-board]").scrollLeft >= 420);
    await frames(p, 10);
    check(mode + " starts midway through the sideways feed", await p.evaluate(() =>
      document.querySelector("[data-xm-board]").scrollLeft >= 420));
    await exercise(p, mode + " sideways verification prompt", false);
    const floatingSideways = await p.evaluate(() => {
      const board = document.querySelector("[data-xm-board]");
      const sl0 = board.scrollLeft;
      const makeBox = (attr) => {
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;left:220px;top:120px;width:200px;height:120px;overflow-y:auto;background:#222;z-index:80";
        if (attr) box.setAttribute(attr[0], attr[1]);
        box.innerHTML = '<div style="height:600px">item</div>';
        document.body.append(box);
        return box;
      };
      const listbox = makeBox(["role", "listbox"]);
      const radix = makeBox(["data-radix-popper-content-wrapper", ""]);
      const floating = makeBox(null);
      const lbOk = listbox.firstChild.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120, clientX: 250, clientY: 150 }));
      const rxOk = radix.firstChild.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120, clientX: 250, clientY: 150 }));
      const flOk = floating.firstChild.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120, clientX: 250, clientY: 150 }));
      listbox.remove();
      radix.remove();
      floating.remove();
      return { lbOk, rxOk, flOk, moved: board.scrollLeft !== sl0 };
    });
    check(mode + " sideways flow lets body-portaled listbox, radix popper, and scrollable floating containers scroll natively",
      floatingSideways.lbOk && floatingSideways.rxOk && floatingSideways.flOk && !floatingSideways.moved, floatingSideways);

    await p.locator("[data-xm-placed] article time").first().evaluate(e => e.click());
    await p.waitForSelector("html[data-xm-post-open]:not([data-xm-post-loading]) #xm-post iframe");
    const frame = p.frame({ name: "xm-post" });
    await frame.waitForSelector("main [data-xm-focal]");
    await frame.evaluate(() => scrollTo(0, 350));
    await frames(frame, 5);
    check(mode + " starts among replies", await frame.evaluate(() => scrollY === 350));
    await exercise(frame, mode + " settings in a thread", true);
    await exercise(frame, mode + " verification prompt in a thread", false);
    await escapePrompt(p, frame, mode + " in-frame");
    await escapePrompt(p, p, mode + " top-level");
    if (mode === "client-web") {
      const nested = await p.evaluate(() => {
        document.getElementById("layers")?.remove();
        const reactRoot = document.createElement("div");
        reactRoot.id = "react-root";
        reactRoot.innerHTML =
          '<div id="trap-outer" style="position:relative;z-index:0">' +
            '<div id="trap-inner" style="position:relative;z-index:0">' +
              '<div id="layers" style="position:fixed;inset:0;z-index:1;pointer-events:none">' +
                '<div id="nested-alert" role="alertdialog" style="position:fixed;top:35%;left:35%;pointer-events:auto;padding:24px;background:#fff">' +
                  '<button id="nested-btn">Confirm</button>' +
                '</div>' +
              '</div>' +
              '<div id="trap-sibling" style="position:relative;z-index:0">' +
                '<div id="trap-card" style="position:fixed;top:12px;left:12px;width:48px;height:48px;z-index:99;background:#f00">card</div>' +
              '</div>' +
            '</div>' +
          '</div>';
        document.body.prepend(reactRoot);
        const btn = document.getElementById("nested-btn");
        const br = btn.getBoundingClientRect();
        const hitBtn = document.elementFromPoint(br.x + br.width / 2, br.y + br.height / 2);
        const hitCard = document.elementFromPoint(30, 30);
        const outerZ = getComputedStyle(document.getElementById("trap-outer")).zIndex;
        const innerZ = getComputedStyle(document.getElementById("trap-inner")).zIndex;
        const siblingZ = getComputedStyle(document.getElementById("trap-sibling")).zIndex;
        const layersZ = Number(getComputedStyle(document.getElementById("layers")).zIndex);
        document.getElementById("nested-alert").setAttribute("hidden", "");
        const hiddenLayersZ = Number(getComputedStyle(document.getElementById("layers")).zIndex);
        const hiddenOuterZ = getComputedStyle(document.getElementById("trap-outer")).zIndex;
        reactRoot.remove();
        return {
          hitBtn: hitBtn === btn,
          cardCovered: hitCard?.id === "xm-post-scrim" || hitCard?.id === "xm-post",
          outerZ, innerZ, siblingZ, layersZ, hiddenLayersZ, hiddenOuterZ,
        };
      });
      check("client-web nested #layers dialog escapes #react-root z-index:0 traps above #xm-post while sibling main stays trapped behind scrim",
        nested.hitBtn && nested.cardCovered && nested.outerZ === "auto" && nested.innerZ === "auto" &&
        nested.siblingZ === "0" && nested.layersZ === 50 && nested.hiddenLayersZ === 1 && nested.hiddenOuterZ === "0", nested);
    }
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !history.state?.xmGuard && !document.documentElement.hasAttribute("data-xm-post-open"));

    await p.evaluate(() => {
      document.body.insertAdjacentHTML("beforeend", '<div hidden role="dialog">cached</div>');
      history.replaceState(null, "", "/settings");
    });
    await frames(p, 8);
    check(mode + " full-page settings with no active dialog releases the feed",
      !await p.locator("[data-xm-on], [data-xm-board]").count());
    await p.evaluate(() => history.replaceState(null, "", "/home"));
    await p.waitForSelector("[data-xm-placed]");
    await p.evaluate(() => {
      document.body.insertAdjacentHTML("beforeend", '<div role="dialog">other page</div>');
      history.replaceState({ __tempLocation: { pathname: "/explore" } }, "", "/settings");
    });
    await frames(p, 8);
    check(mode + " a dialog over another route cannot retain the old board",
      !await p.locator("[data-xm-on], [data-xm-board]").count());
    await p.goto("https://x.com/settings/about");
    await frames(p);
    check(mode + " direct settings load stays native", !await p.locator("[data-xm-on]").count());
  } finally {
    await p.close();
  }
}

try {
  for (const mode of ["TanStack", "Np", "client-web"]) await run(mode);
  finish();
} finally {
  await close();
}
