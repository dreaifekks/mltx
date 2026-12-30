// The host app owns the photo and composer routes. Only the router's popstate
// listener may clear the modal slot, including on a send over an extension guard.
export function router() {
  const one = selector => document.querySelector(selector);
  if (window !== top) {
    document.addEventListener("click", event => {
      if (!event.target.closest("#photo-next")) return;
      history.replaceState(history.state, "", location.pathname.replace(/photo\/1$/, "photo/2"));
      one("#photo-next").textContent = "2 of 2";
    });
    new MutationObserver(() => {
      const dialog = one('[role="dialog"]:has(#media-reply)');
      if (!dialog || one("#photo-next")) return;
      dialog.insertAdjacentHTML("beforeend", '<button id="photo-next">Next photo</button>');
    }).observe(document.body, { childList: true, subtree: true });
    return;
  }
  const client = !document.documentElement.hasAttribute("data-app-version");
  const portal = one("#portal") || document.body.appendChild(document.createElement("div"));
  portal.id = "portal";
  portal.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:50";
  history.replaceState({ __TSR_index: 0, key: "feed", __TSR_key: "feed" }, "");
  window.modalDepth = window.composePops = 0;
  let seq = 0;
  function open(path, markup) {
    const key = "modal-" + ++seq;
    history.pushState({ __TSR_index: history.state.__TSR_index + 1, key, __TSR_key: key }, "", path);
    window.modalDepth++;
    portal.style.pointerEvents = "auto";
    portal.style.zIndex = path === "/compose/post" ? 100 : client ? 2 : 50;
    portal.innerHTML = markup;
  }
  addEventListener("popstate", () => {
    if (location.pathname !== "/home" || !window.modalDepth) return;
    if (one("#compose-dialog")) window.composePops++;
    window.modalDepth = 0;
    portal.replaceChildren();
    portal.style.pointerEvents = "none";
  });
  const close = () => history.go(-window.modalDepth);
  addEventListener("keydown", event => {
    if (event.key === "Escape" && window.modalDepth) close();
  });
  one("#rail-compose")?.addEventListener("click", () => {
    open("/compose/post", `<div role="dialog" id="compose-dialog" style="background:white;color:black;padding:80px">
      <textarea></textarea><button id="compose-send">Send</button><button id="compose-close">Close</button></div>`);
    one("#compose-close").onclick = one("#compose-send").onclick = close;
    one("#compose-dialog textarea").focus();
  });
  document.addEventListener("click", event => {
    const link = event.target.closest("a.card-photo");
    if (link) {
      event.preventDefault();
      open(link.pathname, `<div role="dialog" id="lightbox" style="height:100%;background:#111;color:white;padding:80px">
        <button id="photo-close">Close</button><img src="/mock-photo.svg">
        <div role="article" data-href="/x/status/5900" id="media-reply">
          <article data-testid="tweet"><span style="float:right;display:inline-flex;align-items:center"><button type="button" data-testid="caret" aria-haspopup="menu" aria-label="More" style="border:0;padding:0;background:none;display:inline-flex"><svg width="16" height="16"></svg></button></span><a href="/x/status/5900" role="link"><time>1h</time></a>
          <p data-testid="tweetText">media reply</p></article></div></div>`);
      one("#photo-close").onclick = close;
    }
    if (event.target.closest("#leading-btn")) {
      const f = window.__feed;
      f.update([{ ...f.tweet(9950), sort_index: "2999999999999999999" }, ...f.items.filter(Boolean)]);
      scrollTo(0, 0);
    }
    if (event.target.closest("#mock-bar")) {
      const s = window.scroller;
      s.props.list = [{ id: "tweet-9950" }, ...s.props.list.slice(1)];
      s._viewport.scrollToTop();
      s._scheduleCriticalUpdate();
    }
  });
  if (client && one("#root")) {
    const slow = new URLSearchParams(location.search).has("slow");
    new MutationObserver(() => {
      for (const article of document.querySelectorAll('#root article:not(:has(.card-photo))')) {
        const path = article.querySelector("time").parentElement.pathname;
        const photo = slow ? `src="/slow-media/${path.split("/").at(-1)}.svg" loading="lazy" fetchpriority="low"` : 'src="/mock-photo.svg"';
        article.querySelector("p").insertAdjacentHTML("afterend",
          `<a class="card-photo" href="${path}/photo/1"><img width="100" height="32" ${photo}></a>`);
      }
    }).observe(one("#root"), { childList: true });
  }
}
