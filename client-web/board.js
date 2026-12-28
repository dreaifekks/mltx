// client-web feed filtering, stable order, conversation grouping, and 2D/sideways board layout.
(() => {
  const common = window.__xmCommon;
  if (!common || common.clientBoard) return;

  const GAP = 12; // between cards
  const PAD = 12; // around the board
  const SETTLE_FRAMES = 2; // a height must hold this long before a card is placed
  const MAX_THREAD = 12; // posts a conversation in the feed can span
  const REPLY_SHARE = 0.6; // sideways: how much of a column a reply can keep in a squeezed conversation
  const FLOW_LOOKBACK = 3; // sideways: how many recent columns a card may fill a gap in
  const STALL_FRAMES = 180; // a card that never gets ready stops holding up the rest

  const NOT_A_CARD = /^\$footer$/; // the loading spinner at the end of the list
  const CONVERSATION = /^impressionPlaceholder-home-conversation-(\d+)$/;
  const FEED_TYPES = new Set(["tweet", "tombstone", "ui_tombstone", "ui_moduleImpressionPlaceholder", "ui_conversationModuleGap", "timelineCursor", "newEntries"]);
  const NOT_IN_FEED = /^(?:promoted-|\$divider-)/;
  const MARKER = /^impressionPlaceholder-/;
  const NEW_POSTS_BAR = "newEntries";
  const MODULE = /^(?:header-|footer-|\$divider-bottom-)?((?!tweet-|promoted-tweet-|impressionPlaceholder-)[a-zA-Z-]+?-\d{10,})/;

  const { sortsAbove } = common;

  function belongsInFeed(item) {
    if (!item || typeof item.id !== "string" || NOT_IN_FEED.test(item.id)) return false;
    const data = item.data;
    if (!data || !data.type) return true;
    return FEED_TYPES.has(data.type) && !(data.content && data.content.promotedMetadata);
  }

  const isBar = (item) => !!item.data && item.data.type === NEW_POSTS_BAR;
  const isCursor = (item) => item?.data?.type === "timelineCursor" || /^cursor-bottom-/.test(item?.id);
  const sortOf = (item) => (typeof item.sortIndex === "string" && /^\d+$/.test(item.sortIndex) ? item.sortIndex : null);

  function arrange(board, incoming, onBatch) {
    if (incoming === board.lastIn || incoming === board.lastOut) return board.lastOut;
    const list = incoming.filter(belongsInFeed);
    board.cursors.clear();
    for (const item of list) if (isCursor(item)) board.cursors.add(item.id);
    const bar = list.find(isBar) || null;
    const known = new Map();
    board.order.forEach((id, i) => {
      if (id !== board.barId) known.set(id, i);
    });
    const byId = new Map(list.map((item) => [item.id, item]));

    const onTop = board.topSort !== null && list.some((item) => known.has(item.id));
    const batch = [];
    let top = board.topSort;
    for (const item of list) {
      const sort = item === bar ? null : sortOf(item);
      if (sort === null) continue;
      if (onTop && sortsAbove(sort, board.topSort)) batch.push(item.id);
      if (top === null || sortsAbove(sort, top)) top = sort;
    }
    board.topSort = top;
    const inBatch = new Set(batch);
    const lifted = new Set();
    for (const id of batch) {
      if (NOT_A_CARD.test(id) || MARKER.test(id)) continue;
      board.kinds.set(id, "front");
      board.mids.delete(id);
      if (board.placed.has(id)) lifted.add(id);
    }
    if (batch.length) {
      board.frontBatch.clear(); // what's left of an earlier batch goes under this one
      onBatch?.();
    }
    if (lifted.size) takeOff(board, board.order, (id) => !lifted.has(id));

    const front = [];
    const after = new Map();
    let anchor = null;
    let furthest = -1;
    for (const item of list) {
      if (item === bar || inBatch.has(item.id)) continue;
      const at = known.get(item.id);
      if (at !== undefined) {
        if (at > furthest) {
          furthest = at;
          anchor = item.id;
        }
      } else if (anchor === null) {
        front.push(item.id);
      } else {
        if (!after.has(anchor)) after.set(anchor, []);
        after.get(anchor).push(item.id);
      }
    }
    classifyNew(board, known, byId, front, after);

    const next = bar ? [bar.id, ...batch, ...front] : [...batch, ...front];
    for (const id of board.order) {
      if (!byId.has(id) || id === board.barId || inBatch.has(id)) continue;
      next.push(id);
      if (after.has(id) && board.mids.has(after.get(id)[0])) next.push(after.get(id)[0]);
    }
    const inPlace = new Set(next);
    for (const item of list) if (!inPlace.has(item.id)) next.push(item.id);
    const before = board.order;
    board.order = next;
    board.barId = bar ? bar.id : null;
    if (bar && !board.placed.has(bar.id)) {
      board.placed.set(bar.id, { col: 0, join: false, shownJoin: false });
      if (board.flow !== "h" && board.columns.length) board.columns[0].unshift(bar.id);
      board.skipped.delete(bar.id);
      board.dirty = true;
    }
    const same = next.length === incoming.length && next.every((id, i) => incoming[i]?.id === id);
    board.lastIn = incoming;
    board.lastOut = same ? incoming : next.map((id) => byId.get(id));
    rebuildGroups(board);
    forgetDropped(board, byId, before);
    return board.lastOut;
  }

  function classifyNew(board, known, byId, front, after) {
    let lastAlive = -1;
    for (const [id, i] of known) if (byId.has(id) && i > lastAlive) lastAlive = i;
    if (lastAlive < 0) return;
    for (const id of front) board.kinds.set(id, "front");
    for (const [anchor, news] of after) {
      const neighbours = neighboursOfReplaced(board, board.order[known.get(anchor) + 1], byId);
      if (!neighbours.prev && !neighbours.next) continue;
      board.kinds.set(news[0], "mid");
      board.mids.set(news[0], neighbours);
    }
    const first = board.order[board.order[0] === board.barId ? 1 : 0];
    if (front.length && !byId.has(first)) {
      const neighbours = neighboursOfReplaced(board, first, byId);
      if (neighbours.prev || neighbours.next) {
        board.kinds.set(front[0], "mid");
        board.mids.set(front[0], neighbours);
      }
    }
  }

  function neighboursOfReplaced(board, oldId, byId) {
    const p = oldId && !byId.has(oldId) && board.placed.get(oldId);
    const col = p && board.columns[p.col];
    const at = col ? col.indexOf(oldId) : -1;
    if (at < 0) return {};
    return { prev: col.slice(0, at).reverse().find((id) => byId.has(id)), next: col.slice(at + 1).find((id) => byId.has(id)) };
  }

  function rebuildGroups(board) {
    const order = board.order;
    board.groupPrev = new Map();
    let moduleKey = null;
    for (let k = 0; k < order.length; k++) {
      const id = order[k];
      const opens = CONVERSATION.exec(id);
      if (opens) {
        const end = order.indexOf(`tweet-${opens[1]}`, k);
        const run = end > k && end - k <= MAX_THREAD ? order.slice(k + 1, end + 1) : [];
        const gap = `home-conversation-${opens[1]}-gap-`;
        if (run.every((m) => m.startsWith("tweet-") || m.startsWith(gap))) {
          for (let i = 1; i < run.length; i++) board.groupPrev.set(run[i], run[i - 1]);
        }
      }
      const mod = MODULE.exec(id);
      const key = mod ? mod[1] : null;
      if (key && key === moduleKey) board.groupPrev.set(id, order[k - 1]);
      moduleKey = key;
    }
  }

  function forgetEmpty(board) {
    for (const id of board.skipped) {
      board.seen.delete(id);
      board.heights.delete(id);
    }
    board.skipped.clear();
  }

  function takeOff(board, order, stays) {
    let headAlive = true;
    for (const id of order) {
      const p = board.placed.get(id);
      if (!p) continue;
      if (!p.join) headAlive = stays(id);
      else if (!headAlive && stays(id)) {
        p.join = false;
        headAlive = true;
      }
    }
    for (const col of board.columns) {
      for (let i = col.length - 1; i >= 0; i--) {
        if (stays(col[i])) continue;
        col.splice(i, 1);
        board.dirty = true;
      }
    }
    for (const id of board.placed.keys()) {
      if (stays(id)) continue;
      board.placed.delete(id);
      board.tops.delete(id);
      board.dirty = true;
    }
    for (const [id, mid] of board.mids) {
      if (mid.prev && !stays(mid.prev)) mid.prev = null;
      if (mid.next && !stays(mid.next)) mid.next = null;
      if (!mid.prev && !mid.next) {
        board.mids.delete(id);
        board.kinds.delete(id);
      }
    }
  }

  function forgetDropped(board, byId, order) {
    takeOff(board, order, (id) => byId.has(id));
    for (const cache of [board.heights, board.seen, board.tops]) {
      for (const id of cache.keys()) if (!byId.has(id)) cache.delete(id);
    }
    for (const id of board.skipped) if (!byId.has(id)) board.skipped.delete(id);
    for (const map of [board.kinds, board.mids]) {
      for (const id of map.keys()) if (!byId.has(id)) map.delete(id);
    }
  }

  function newBoard() {
    return {
      order: [],
      lastIn: null,
      lastOut: null,
      topSort: null,
      barId: null,
      columns: [],
      placed: new Map(),
      cursors: new Set(),
      skipped: new Set(),
      heights: new Map(),
      seen: new Map(),
      tops: new Map(),
      bottoms: [],
      total: 0,
      dirty: true,
      groupPrev: new Map(),
      kinds: new Map(),
      mids: new Map(),
      frontBatch: new Set(),
      frontHeight: [],
      frontCount: [],
      joinsNext: new Set(),
      requested: new Set(),
      stallId: null,
      stallFrames: 0,
      y: 0,
      x: 0,
      flow: "v",
      listTop: 0,
      colH: 0,
      totalW: 0,
      restoreFrames: 0,
      topFrames: 0,
    };
  }

  function relayoutSideways(b) {
    const seq = b.order.filter((id) => b.placed.has(id));
    const columns = [];
    const bottoms = [];
    const natural = (id) => b.heights.get(id) || 0;

    const fit = (unit) => {
      const heights = unit.map((id) => Math.min(natural(id), b.colH));
      const total = heights.reduce((a, h) => a + h, 0);
      if (unit.length < 2 || total <= b.colH) return heights;
      const last = heights.length - 1;
      heights[last] = Math.min(heights[last], Math.round(b.colH * REPLY_SHARE));
      let room = b.colH - heights[last];
      const heads = heights.slice(0, last).map((h, i) => [h, i]).sort((x, y) => x[0] - y[0]);
      heads.forEach(([h, i], done) => {
        heights[i] = Math.min(h, Math.floor(room / (heads.length - done)));
        room -= heights[i];
      });
      return heights;
    };

    const put = (unit) => {
      const heights = fit(unit);
      const height = heights.reduce((a, h) => a + h, 0);
      let col = -1;
      for (let c = Math.max(0, columns.length - FLOW_LOOKBACK); c < columns.length; c++) {
        if (bottoms[c] + (bottoms[c] > 0 && height > 1 ? GAP : 0) + height <= b.colH) {
          col = c;
          break;
        }
      }
      if (col < 0) {
        col = columns.push([]) - 1;
        bottoms.push(0);
      }
      let y = bottoms[col];
      if (y > 0 && height > 1) y += GAP;
      unit.forEach((id, i) => {
        const p = b.placed.get(id);
        p.col = col;
        p.shownJoin = i > 0;
        p.capH = unit.length > 1 && heights[i] < natural(id) ? heights[i] : 0;
        if (i > 0) b.joinsNext.add(unit[i - 1]);
        columns[col].push(id);
        b.tops.set(id, y);
        y += heights[i];
      });
      bottoms[col] = y;
    };

    b.joinsNext.clear();
    for (let i = 0; i < seq.length; ) {
      let j = i + 1;
      while (j < seq.length && b.placed.get(seq[j]).join) j++;
      put(seq.slice(i, j));
      i = j;
    }
    b.columns = columns;
    b.bottoms = bottoms;
    b.totalW = 2 * PAD + columns.length * (b.colw + GAP) - (columns.length ? GAP : 0);
    b.total = 0;
    b.dirty = false;
  }

  function relayout(b) {
    if (b.flow === "h") return relayoutSideways(b);
    b.joinsNext.clear();
    b.bottoms = b.columns.map((col) => {
      let y = 0;
      col.forEach((id, i) => {
        const p = b.placed.get(id);
        const h = b.heights.get(id) || 0;
        p.shownJoin = p.join;
        p.capH = 0;
        if (y > 0 && !p.join && h > 1) y += GAP;
        if (i > 0 && p.join) b.joinsNext.add(col[i - 1]);
        b.tops.set(id, y);
        y += h;
      });
      return y;
    });
    b.total = Math.ceil(Math.max(0, ...b.bottoms)) + 2 * PAD;
    b.dirty = false;
  }

  const shortest = (values) => values.reduce((best, v, i) => (v < values[best] ? i : best), 0);

  function rebuildFront(b) {
    b.frontCount = b.columns.map((col) => {
      let n = col.length && col[0] === b.barId ? 1 : 0;
      while (n < col.length && b.frontBatch.has(col[n])) n++;
      return n;
    });
    b.frontHeight = b.columns.map((col, c) => {
      let h = 0;
      for (let i = 0; i < b.frontCount[c]; i++) h += b.heights.get(col[i]) || 0;
      return h;
    });
  }

  function groupHead(b, id) {
    let head = b.groupPrev.get(id);
    while (head && !b.placed.has(head) && b.skipped.has(head)) head = b.groupPrev.get(head);
    return head || null;
  }

  function midPosition(b, mid) {
    for (const [id, after] of [[mid.prev, 1], [mid.next, 0]]) {
      const p = id && b.placed.get(id);
      const col = p && b.columns[p.col];
      const at = col ? col.indexOf(id) : -1;
      if (at >= 0) return { col: p.col, at: at + after };
    }
    return null;
  }

  function placeCard(b, id, atFront, mid) {
    const head = groupHead(b, id);
    const join = !!head;
    const inFront = atFront || (head && b.frontBatch.has(head));
    if (inFront) b.frontBatch.add(id);
    b.dirty = true;
    if (b.flow === "h") {
      b.placed.set(id, { col: 0, join, shownJoin: join });
      return;
    }
    let col;
    if (head) {
      col = b.placed.get(head).col;
      b.columns[col].splice(b.columns[col].indexOf(head) + 1, 0, id);
      if (inFront) {
        b.frontCount[col]++;
        b.frontHeight[col] += b.heights.get(id) || 0;
      }
    } else {
      const position = mid && midPosition(b, mid);
      if (position) {
        col = position.col;
        b.columns[col].splice(position.at, 0, id);
        for (const other of b.mids.values()) if (other !== mid && other.prev === mid.prev && other.next === mid.next) other.prev = id;
      } else if (atFront) {
        col = shortest(b.frontHeight);
        b.columns[col].splice(b.frontCount[col], 0, id);
        b.frontCount[col]++;
        b.frontHeight[col] += b.heights.get(id) || 0;
      } else {
        if (b.columns.some((c) => c.length) || b.bottoms.length) relayout(b);
        col = shortest(b.bottoms);
        b.columns[col].push(id);
      }
    }
    b.placed.set(id, { col, join, shownJoin: join });
    b.dirty = true;
  }

  function lastPlacedIndex(b, list) {
    for (let k = list.length - 1; k >= 0; k--) if (b.placed.has(list[k].id)) return k;
    return -1;
  }

  const farFromTop = (b) => (b.flow === "h" ? b.x > innerWidth : b.y > innerHeight);

  function placeReady(c) {
    const { S, board: b } = c;
    const list = S.props.list;
    const lastPlaced = lastPlacedIndex(b, list);
    let placedAny = false;
    let frontPending = false;
    let waiting = null;
    let prevPlaced = null;
    rebuildFront(b);
    for (let k = 0; k < list.length; k++) {
      const id = list[k].id;
      if (id === b.barId) continue;
      if (b.placed.has(id)) {
        prevPlaced = id;
        continue;
      }
      if (NOT_A_CARD.test(id)) continue;
      if (MARKER.test(id)) {
        b.skipped.add(id);
        continue;
      }
      const kind = b.kinds.get(id);
      const within = k < lastPlaced;
      const mid = b.mids.get(id) || null;
      const atFront = kind === "front" || (!kind && within && !prevPlaced);
      const behind = !!mid || (!kind && within && !atFront);
      if (atFront && farFromTop(b)) {
        frontPending = true;
        continue;
      }
      if (b.skipped.has(id)) {
        if ((b.heights.get(id) || 0) <= 1) continue;
        b.skipped.delete(id);
      }
      const seen = b.seen.get(id);
      if (!seen || seen.frames < SETTLE_FRAMES) {
        if (behind) continue;
        if (atFront) frontPending = true;
        if (!b.requested.has(id)) break;
        if (b.stallId !== id) {
          b.stallId = id;
          b.stallFrames = 0;
        }
        if (++b.stallFrames < STALL_FRAMES) {
          waiting = id;
          break;
        }
        b.skipped.add(id);
        b.kinds.delete(id);
        b.mids.delete(id);
        continue;
      }
      const head = groupHead(b, id);
      if (head && !b.placed.has(head)) continue;
      if (seen.h <= 1) {
        b.skipped.add(id);
      } else {
        placeCard(b, id, atFront, mid);
        prevPlaced = id;
        placedAny = true;
      }
      b.kinds.delete(id);
      b.mids.delete(id);
    }
    if (waiting === null) b.stallId = null;
    if (!frontPending) b.frontBatch.clear();
    return placedAny;
  }

  function changeColumns(b, cols) {
    const seq = b.order.filter((id) => b.placed.has(id));
    b.columns = Array.from({ length: cols }, () => []);
    const bottoms = new Array(cols).fill(0);
    let col = 0;
    for (const id of seq) {
      const p = b.placed.get(id);
      if (!p.join) col = shortest(bottoms);
      p.col = col;
      b.columns[col].push(id);
      const h = b.heights.get(id) || 0;
      if (h > 1) bottoms[col] += h + GAP;
    }
    b.dirty = true;
  }

  function anchorAt(b, viewTop) {
    if (b.dirty) relayout(b);
    for (const id of b.order) {
      if (b.placed.has(id) && b.tops.get(id) >= viewTop) return { id, offset: b.tops.get(id) - viewTop, frames: 90 };
    }
    return null;
  }

  function anchorSideways(b, viewLeft) {
    if (b.dirty) relayout(b);
    const stride = b.colw + GAP;
    for (const id of b.order) {
      const p = b.placed.get(id);
      if (p && p.col * stride + b.colw > viewLeft) return { id, offset: 0, frames: 90 };
    }
    return null;
  }

  function cardCount(b) {
    let n = 0;
    for (const [id, p] of b.placed) if (id !== b.barId && !p.join && !b.cursors.has(id)) n++;
    return n;
  }

  common.clientBoard = {
    NOT_A_CARD, MARKER, isCursor,
    arrange, forgetEmpty, newBoard, relayout,
    groupHead, lastPlacedIndex, farFromTop,
    placeReady, changeColumns, anchorAt, anchorSideways, cardCount,
  };
})();
