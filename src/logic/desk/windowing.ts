/* ═══ Windowing math — pure, framework-free, unit-tested ═══
   Shared kernel for the two inbox virtualized surfaces (W2.9):
     • the thread list  (src/ui/desk/InboxV2.tsx, near-uniform rows)
     • the message stream (src/ui/desk/conversation/SingleStreamChat.tsx,
       highly variable bubble heights, folds/albums/streaks).

   Everything here is a PURE function of numbers/arrays so the range +
   anchor + jump math is testable without a DOM. The React glue that
   measures elements and drives scrollTop lives in `useMeasuredWindow`
   (src/ui/desk/windowingHooks.tsx); it delegates ALL arithmetic here.

   Contract notes that matter for "zero visual change":
   - Offsets are a prefix sum: offsets[i] = top edge of item i, offsets[n]
     = total content height. Rendered slice [start,end) is padded above by
     offsets[start] and below by total-offsets[end], so the scrollable
     height is IDENTICAL to a fully-rendered list — the scrollbar, the
     infinite-scroll sentinel and per-thread scrollTop restore all still
     land where they did before windowing.
   - `anchorFor` + `restoreScroll` implement manual scroll-anchoring: pin
     the item at the top of the viewport across height changes (late image
     / translation resolve) and across spacer changes (scrolling new items
     in), so content never visibly jumps. */

export interface VisibleRange {
  /** first rendered index (inclusive) */
  start: number;
  /** one past the last rendered index (exclusive) */
  end: number;
}

/** Prefix-sum offsets from per-item heights.
 *  Result length = heights.length + 1; offsets[0] = 0; offsets[n] = total. */
export function buildOffsets(heights: readonly number[]): number[] {
  const out = new Array<number>(heights.length + 1);
  out[0] = 0;
  for (let i = 0; i < heights.length; i += 1) {
    const h = heights[i];
    out[i + 1] = out[i] + (h > 0 ? h : 0);
  }
  return out;
}

/** Total content height for an offsets array. */
export function totalHeight(offsets: readonly number[]): number {
  return offsets.length > 0 ? offsets[offsets.length - 1] : 0;
}

/** Largest index i with offsets[i] <= y — i.e. the item occupying vertical
 *  position `y`. Binary search; clamped to [0, count-1]. Empty → 0. */
export function indexAtOffset(offsets: readonly number[], y: number): number {
  const count = offsets.length - 1;
  if (count <= 0) return 0;
  if (y <= 0) return 0;
  const total = offsets[count];
  if (y >= total) return count - 1;
  let lo = 0;
  let hi = count; // candidate indices [0, count]
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return Math.min(lo, count - 1);
}

/** The rendered index window for a scroll position, padded by `overscanPx`
 *  above and below the viewport. `end` is exclusive. Always renders at least
 *  one item when count > 0. `groupTop` shifts the whole content down inside a
 *  shared scroll container (a row group that isn't the first child). */
export function computeVisibleRange(args: {
  offsets: readonly number[];
  scrollTop: number;
  viewportH: number;
  overscanPx: number;
  count: number;
  /** offset of this content block within the scroll container (default 0). */
  groupTop?: number;
}): VisibleRange {
  const { offsets, scrollTop, viewportH, overscanPx, count } = args;
  if (count <= 0) return { start: 0, end: 0 };
  const groupTop = args.groupTop ?? 0;
  const local = scrollTop - groupTop;
  const top = local - overscanPx;
  const bottom = local + viewportH + overscanPx;
  if (bottom <= 0 || top >= totalHeight(offsets)) {
    // Entirely off-screen — render a minimal 1-item stub so measurement of a
    // just-scrolled-past group keeps a live node (cheap, avoids empty group).
    const idx = top >= totalHeight(offsets) ? count - 1 : 0;
    return { start: idx, end: Math.min(count, idx + 1) };
  }
  const start = indexAtOffset(offsets, Math.max(0, top));
  // Render every item that INTERSECTS [top, bottom): the last such item is the
  // one whose top edge is strictly < bottom. An item starting exactly at the
  // (exclusive) bottom edge is not visible, so it's excluded — otherwise the
  // window renders one phantom extra row per frame (fencepost).
  let end = indexAtOffset(offsets, bottom);
  if (offsets[end] < bottom) end += 1;
  end = Math.min(count, Math.max(start + 1, end));
  return { start, end };
}

export interface ScrollAnchor {
  /** index of the item pinned at the top of the viewport */
  index: number;
  /** scrollTop minus that item's top edge (sub-item offset) */
  delta: number;
}

/** Snapshot which item sits at the top of the viewport, so scroll can be held
 *  steady across an offsets change. */
export function anchorFor(offsets: readonly number[], scrollTop: number): ScrollAnchor {
  const index = indexAtOffset(offsets, scrollTop);
  return { index, delta: scrollTop - (offsets[index] ?? 0) };
}

/** New scrollTop that keeps `anchor` pinned after offsets have been rebuilt. */
export function restoreScroll(newOffsets: readonly number[], anchor: ScrollAnchor): number {
  const maxIndex = Math.max(0, newOffsets.length - 1);
  const base = newOffsets[Math.min(anchor.index, maxIndex)] ?? 0;
  return Math.max(0, base + anchor.delta);
}

/** scrollTop that centers item `index` (of height `itemH`) in a `viewportH`
 *  viewport — used by jump-to before the real node has rendered. */
export function centerOffset(
  offsets: readonly number[],
  index: number,
  itemH: number,
  viewportH: number,
  groupTop = 0,
): number {
  const top = (offsets[index] ?? 0) + groupTop;
  return Math.max(0, top - viewportH / 2 + itemH / 2);
}

/** Widen a computed range so a forced index (a jump target) stays rendered
 *  through its landing scroll, with `pad` items of context on each side. */
export function unionForced(
  range: VisibleRange,
  forcedIndex: number | null,
  count: number,
  pad = 3,
): VisibleRange {
  if (forcedIndex == null || forcedIndex < 0 || forcedIndex >= count) return range;
  return {
    start: Math.max(0, Math.min(range.start, forcedIndex - pad)),
    end: Math.min(count, Math.max(range.end, forcedIndex + pad + 1)),
  };
}

/** Whether a scroll position is effectively at the bottom (within `threshold`
 *  px) — drives "stick to newest" after a height change / new inbound. */
export function isAtBottom(
  scrollTop: number,
  clientH: number,
  scrollH: number,
  threshold = 4,
): boolean {
  return scrollTop + clientH >= scrollH - threshold;
}

/** Build id → index lookup, honoring multiple id aliases per item (e.g. a
 *  message's UI id AND its DB uuid both resolve to the same row). First
 *  writer wins so a duplicate alias never shadows an earlier real index. */
export function buildIndexLookup<T>(
  items: readonly T[],
  idsOf: (item: T, index: number) => ReadonlyArray<string | null | undefined>,
): Map<string, number> {
  const m = new Map<string, number>();
  items.forEach((item, i) => {
    for (const id of idsOf(item, i)) {
      if (id && !m.has(id)) m.set(id, i);
    }
  });
  return m;
}

/** Heights array from a per-key measurement map + a flat estimate for the
 *  not-yet-measured. Key-based (not index-based) so it survives prepend/reorder
 *  of the underlying list (older-message pages load at the top). */
export function heightsFromKeys(
  count: number,
  keyOf: (index: number) => string,
  measured: ReadonlyMap<string, number>,
  estimate: number,
): number[] {
  const out = new Array<number>(count);
  for (let i = 0; i < count; i += 1) {
    const m = measured.get(keyOf(i));
    out[i] = m != null ? m : estimate;
  }
  return out;
}
