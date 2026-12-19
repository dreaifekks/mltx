// The in-house x-web renderer, passed to startApp in place of TanStack Virtual.
// React owns a *contiguous* slice and a pool of slots. The controller owns
// measurements, native range changes, and the lifetime of the listeners.
export function windowList(root, id, items, renderItem, keyed = false) {
  root.innerHTML = '<div data-1p-ignore><div data-scroll-direction="forward"><ul data-virtualized></ul></div></div>';
  const el = root.querySelector("ul");
  const refs = { list: el, container: el.parentElement, header: document.querySelector("header"), headroom: 0 };
  const nodes = new Map();
  const sizes = new Map();
  const offsets = new Map();
  const slots = [];
  let connected = false;
  let idle;
  let state;
  let config;
  let effect;
  const stats = { connects: 0, destroys: 0, idleCancelled: 0, commits: 0, syncs: 0, jumps: 0, nativeScrolls: 0, recycled: 0, pages: 0 };
  const list = {
    el, items, stats, nodes,
    update(next) {
      list.items = next;
      render();
    },
    destroy() { effect.destroy?.(); },
    get state() { return state; },
    get config() { return config; },
    get cleanup() { return effect.destroy; },
    get connected() { return connected; },
  };

  function nativeScroll(offset) {
    stats.nativeScrolls++;
    scrollTo(0, offset);
  }
  const api = { current: { scrollTo: nativeScroll, scrollToIndex: (i) => nativeScroll(offsets.get(config.keys[i])) } };
  function onNearEnd() {
    stats.pages++;
    if (list.nextPage) {
      const next = list.nextPage;
      list.nextPage = null;
      list.update([...list.items, ...next]);
    }
  }
  const size = (key) => sizes.get(key) ?? (key.startsWith("conversationthread-") ? 120 : 210);
  function position() {
    let y = 0;
    for (const key of config.keys) {
      offsets.set(key, y);
      const row = nodes.get(key);
      if (row) row.style.transform = "translateY(" + y + "px)";
      y += size(key);
    }
    el.style.height = y + "px";
  }
  function nativeRange() {
    const top = -el.getBoundingClientRect().top;
    const keys = config.keys;
    const first = keys.findIndex((key) => offsets.get(key) + size(key) > top);
    const last = keys.findLastIndex((key) => offsets.get(key) < top + innerHeight);
    const startIndex = Math.max(0, first - 2);
    const endIndex = Math.min(keys.length - 1, last + 2);
    if (endIndex === keys.length - 1) onNearEnd();
    if (startIndex === state.window.startIndex && endIndex === state.window.endIndex) return;
    stats.requested = [startIndex, endIndex];
    dispatch((prev) => ({ ...prev, window: { ...prev.window, startIndex, endIndex } }));
  }
  const observer = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const key = target.dataset.key;
      if (nodes.get(key) !== target) continue;
      const h = target.offsetHeight;
      if (sizes.get(key) === h) continue;
      if (target.matches("[data-xm-focal], [data-xm-chain]") && scrollY) {
        stats.jumps++;
        scrollBy(0, h - size(key));
      }
      sizes.set(key, h);
    }
    position();
  });

  const controller = {
    handle: {
      getItemOffset(key) {
        if (typeof key !== "string") throw Error("offset requires a key");
        return offsets.get(key);
      },
      getItemSize(key) {
        if (typeof key !== "string") throw Error("size requires a key");
        return size(key);
      },
    },
    connect({ container, list, header }) {
      if (list !== el || container !== el.parentElement || header !== refs.header || connected) throw Error("invalid connection");
      connected = true;
      stats.connects++;
      addEventListener("scroll", nativeRange);
      addEventListener("resize", nativeRange);
      for (const row of nodes.values()) observer.observe(row);
      position();
      controller.scheduleIdleOverscan();
      return () => {
        if (!connected) throw Error("double cleanup");
        connected = false;
        stats.destroys++;
        removeEventListener("scroll", nativeRange);
        removeEventListener("resize", nativeRange);
        observer.disconnect();
        controller.cancelIdleOverscan();
      };
    },
    cancelIdleOverscan() {
      if (idle) stats.idleCancelled++;
      clearTimeout(idle);
      idle = 0;
    },
    scheduleIdleOverscan() { idle = setTimeout(nativeRange, 120); },
    promotePostPaint() { stats.promoted = true; },
    syncSpaceBelow() { stats.spaced = true; },
    onRowRef(key, row) {
      if (nodes.has(key)) observer.unobserve(nodes.get(key));
      if (!row) return nodes.delete(key);
      nodes.set(key, row);
      if (connected) observer.observe(row);
    },
    setPendingConfig(next) { config = next; },
    syncAfterCommit(next) {
      if (next.keys !== config.keys) throw Error("stale config");
      stats.syncs++;
      if (el.hasAttribute("data-xm-board")) {
        stats.jumps++;
        scrollTo(0, 0);
      }
      position();
    },
  };
  Object.assign(list, { api, controller, methods: { ...controller }, native: { ...api.current } });

  // Use either side of the buffer, including the layout-effect ring. The DOM
  // pointer always stays on the first side, even when its props are obsolete.
  const hosts = [{}, {}];
  const renderers = [{}, {}];
  const rootState = {};
  const roots = [{ stateNode: rootState }, { stateNode: rootState }];
  for (const pair of [hosts, renderers, roots]) {
    pair[0].alternate = pair[1];
    pair[1].alternate = pair[0];
  }
  el.__reactFiber$mock = hosts[0];
  function dispatch(update) {
    state = update(state);
    render();
  }

  function render() {
    stats.commits++;
    const items = list.items;
    const getItemKey = (item, i) => {
      if (item === null && i === 0) return "leading-row";
      if (!item || item !== items[i]) throw Error("getItemKey requires (item, index)");
      return item.entry_id;
    };
    const keys = config?.items === items ? config.keys : items.map(getItemKey);
    if (state?.window.keys !== keys) {
      // A Relay change reconciles the window before the layout effect runs.
      const previous = keyed && state?.window;
      const startIndex = previous ? Math.max(0, keys.indexOf(previous.keys[previous.startIndex])) : 0;
      const endIndex = Math.min(keys.length - 1, startIndex + (previous ? previous.endIndex - previous.startIndex : 5));
      state = { isVirtualized: true, window: { keys, startIndex, endIndex, anchorKey: keys[startIndex], anchorIndex: startIndex } };
    }
    const { startIndex, endIndex } = state.window;
    const active = stats.commits % 2;
    const host = hosts[active];
    const renderer = renderers[active];
    const hook = { memoizedState: state, queue: { dispatch } };
    renderer.memoizedState = { memoizedState: { current: el }, next: { memoizedState: controller, next: { memoizedState: null, next: hook } } };
    renderer.memoizedProps = { items, getItemKey, renderItem };
    renderer.return = { memoizedProps: { id, items, api, onNearEnd }, return: roots[active] };
    rootState.current = roots[active];
    host.memoizedProps = { children: state.window };
    // On React 18 a children-only update needn't write host props to the UL.
    el.__reactProps$mock ??= host.memoizedProps;
    host.return = { memoizedProps: { value: controller.handle }, return: renderer };
    effect = { create: () => controller.connect(refs), destroy: effect?.destroy };
    const lastEffect = { create: () => {}, destroy: () => { throw Error("wrong effect"); }, next: effect };
    effect.next = lastEffect;
    renderer.updateQueue = { lastEffect };
    const next = { items, keys, estimateSize: size };
    controller.setPendingConfig(next);

    // Reuse LI slots by position, even when the previous item was pinned or
    // muted. Keep free slots at both ends without an index or key.
    const count = Math.min(keys.length - 1, endIndex) - startIndex + 1;
    while (slots.length < count + 2) {
      const row = document.createElement("li");
      slots.push(row);
      el.appendChild(row);
    }
    // A keyed commit retains overlapping rows and recycles the remainder.
    // The adapter stress tests also exercise fully positional slot reuse.
    if (keyed) {
      const current = new Map(slots.filter(row => row.dataset.key).map(row => [row.dataset.key, row]));
      const next = keys.slice(startIndex, endIndex + 1).map(key => current.get(key));
      const keep = new Set(next);
      const spare = slots.filter(row => !keep.has(row));
      const ordered = [spare.shift(), ...next.map(row => row || spare.shift()), ...spare];
      slots.splice(0, slots.length, ...ordered);
      slots.forEach((row, i) => {
        if (el.children[i] !== row) el.insertBefore(row, el.children[i]);
      });
    }
    const changes = [];
    for (const [slot, row] of slots.entries()) {
      const i = startIndex + slot - 1;
      const key = slot && slot <= count ? keys[i] : undefined;
      if (row.dataset.key === key && key) { row.dataset.index = i; continue; }
      if (row.dataset.key) {
        controller.onRowRef(row.dataset.key, null);
        stats.recycled++;
        row.replaceChildren();
      }
      row.hidden = !key;
      if (!key) {
        delete row.dataset.key;
        delete row.dataset.index;
        continue;
      }
      row.dataset.key = key;
      row.dataset.index = i;
      Object.assign(row.style, { position: "absolute", insetInline: "0px", top: "0px", contain: "layout style" });
      renderItem(row, items[i]);
      changes.push([key, row]);
    }
    for (const [key, row] of changes) controller.onRowRef(key, row);
    if (stats.commits === 1) effect.destroy = effect.create();
    controller.syncAfterCommit(next, { startIndex, endIndex }, { header: refs.header, headroom: 0 }, true);
  }
  render();
  return list;
}
