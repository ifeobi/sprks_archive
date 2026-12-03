"use client";

/* ═══ Windowing React glue (W2.9) ═══
   Measures rendered rows, drives the visible index range, and holds scroll
   steady across height changes — all arithmetic delegated to the pure kernel
   in src/logic/desk/windowing.ts (unit-tested).

   Two consumers:
     • useMeasuredWindow — the message stream (variable bubble heights, manual
       scroll-anchoring, stick-to-bottom, jump-to-index).
     • WindowedRows — the thread list groups (near-uniform rows inside a
       `divide-y` container; padding-based spacers so the hairlines and the
       infinite-scroll sentinel are byte-identical to the un-windowed list).

   Zero-visual-change contract:
     - rendered slice [start,end) padded by the exact measured height above and
       below → scrollable height matches a fully-rendered list.
     - each rendered item is wrapped in a bare <div data-w-key> (no class, no
       style) — a block wrapper in normal flow changes nothing visually but
       gives one measurable box per row.
     - the scroll container carries `overflow-anchor:none` so ONLY our manual
       anchoring moves scrollTop (no double-compensation fights). */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  buildOffsets,
  computeVisibleRange,
  anchorFor,
  restoreScroll,
  unionForced,
  centerOffset,
  heightsFromKeys,
  isAtBottom,
  type VisibleRange,
} from "@/logic/desk/windowing";

/* How many measure→bump passes one synchronous chain may run before we stop
   re-rendering. A healthy settle takes 2–4 (measured); React aborts the whole
   subtree with #185 ("Maximum update depth exceeded") at 50. See the ceiling
   note on `noteSettlePass` below. */
const SETTLE_BUDGET = 12;

/** Bounded per-reset-key measurement store. A back-switch to a previously
 *  scrolled thread reuses its measured heights so round-1's saved scrollTop
 *  restores the exact reading position (not an estimate). Evicts oldest by
 *  insertion when over `cap` (mirrors round-1's "last ~5 threads"). */
function useMeasurementStore(resetKey: string | undefined, cap = 6) {
  const storeRef = useRef<Map<string, Map<string, number>>>(new Map());
  const key = resetKey ?? "__single__";
  let m = storeRef.current.get(key);
  if (!m) {
    m = new Map<string, number>();
    storeRef.current.set(key, m);
    while (storeRef.current.size > cap) {
      const oldest = storeRef.current.keys().next().value;
      if (oldest === undefined || oldest === key) break;
      storeRef.current.delete(oldest);
    }
  }
  return m;
}

export interface MeasuredWindow {
  range: VisibleRange;
  topPad: number;
  bottomPad: number;
  total: number;
  /** cumulative content-local top offset of an index (measured or estimated). */
  offsetOf: (index: number) => number;
  /** ensure `index` is rendered and scroll it near center; caller fine-scrolls
   *  to the real node once it mounts, then calls clearForced(). */
  scrollToIndex: (index: number) => void;
  clearForced: () => void;
  /** recompute the range from the live scroll position, synchronously — call
   *  right after a manual scrollTop write (thread-switch restore / bottom). */
  syncNow: () => void;
}

export function useMeasuredWindow(opts: {
  count: number;
  keyOf: (index: number) => string;
  estimateHeight: number;
  overscanPx: number;
  scrollRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  resetKey?: string;
  /** re-pin to the newest message after a height change if already at bottom. */
  stickToBottom?: boolean;
  /** manually anchor the top-of-viewport item across height changes (stream).
   *  Off for the list (uniform rows never jump). */
  anchor?: boolean;
  /** track the last measured height as the estimate for unmeasured items —
   *  makes offsets exact for uniform-height lists (zero jump on scroll-up). */
  adaptiveEstimate?: boolean;
}): MeasuredWindow {
  const {
    count,
    keyOf,
    estimateHeight,
    overscanPx,
    scrollRef,
    contentRef,
    resetKey,
    stickToBottom = false,
    anchor = true,
    adaptiveEstimate = false,
  } = opts;

  const measured = useMeasurementStore(resetKey);
  const estimateRef = useRef(estimateHeight);
  const forcedRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  /* The scroll position WE last wrote, read back so a browser clamp is what we
     compare against. The previous guard flipped a boolean around the write and
     cleared it on the very next line — but a scroll event is delivered
     asynchronously, well after that, so the handler ALWAYS read false and
     treated our own correction as a user scroll: every anchor restore and every
     stick-to-bottom re-pin scheduled another recompute (and re-armed the bottom
     intent) on top of the pass that caused it. Comparing positions survives the
     async delivery, which a synchronously-cleared flag cannot. */
  const selfScrollTopRef = useRef<number | null>(null);
  /* Bottom-stick INTENT (not a per-frame measurement). Progressive attachment /
     image growth after the initial scroll-to-bottom would otherwise leave the
     newest message just below the fold — a fresh isAtBottom check reads false the
     instant content grows. We keep re-pinning to the bottom until a genuine user
     scroll moves away from it. */
  const atBottomRef = useRef(true);
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => (v + 1) & 0xffffff), []);

  /* ── Runaway ceiling ──────────────────────────────────────────────────
     remeasure → bump → re-render → layout effect → remeasure is a feedback
     loop BY CONSTRUCTION. It settles in 2–4 passes normally, but nothing
     bounded it: a row whose height oscillates, a scrollTop the browser clamps
     back, or a ResizeObserver re-firing on the padding we just wrote can keep
     it going, and React kills the entire subtree with #185 once the nested
     updates pass 50. That is what replaced the whole Inbox with the failure
     card for Ben on 2026-08-01 — both recorded crashes name this hook's two
     consumers (WindowedRows in the thread list, SingleStreamChat in the
     message stream).

     The budget counts passes inside ONE synchronous chain: a deferred reset is
     queued as a macrotask, and React flushes an entire nested-update chain
     without yielding, so the reset can only land once the chain has ended.
     Legitimate async growth (an image decoding, a translation resolving, a
     user scroll) arrives in a later task and gets a full budget. Only a chain
     that genuinely refuses to converge hits the ceiling — and then we keep the
     measurements and merely stop re-rendering, so the worst case is padding
     that is one settle-pass stale instead of a section that disappears.

     BOTH of this hook's updaters draw on this one budget (2026-08-07). The
     first version bounded only `bump`, which left the message stream's real
     loop wide open: with `stickToBottom` on, `remeasure` re-pins scrollTop
     BEFORE its "nothing changed" early return, so once heights are measured
     `bump` never fires — yet the every-commit layout pass still calls
     `recompute` against a scroll position that just moved. A content height
     that will not settle then flips the range forever without the ceiling ever
     being consulted, and React aborts the subtree with #185 out of
     SingleStreamChat. That is the crash Ben hit on 2026-08-07. */
  const settleRef = useRef(0);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteSettlePass = useCallback((): boolean => {
    if (settleTimerRef.current == null) {
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null;
        settleRef.current = 0;
      }, 0);
    }
    if (settleRef.current >= SETTLE_BUDGET) {
      /* Left for diagnosis only (readable off a profile the same way the crash
         ring is) — never read at runtime, never rendered. */
      if (typeof window !== "undefined") {
        const w = window as unknown as { __sprksWindowSettleTrips?: number };
        w.__sprksWindowSettleTrips = (w.__sprksWindowSettleTrips ?? 0) + 1;
      }
      return false;
    }
    settleRef.current += 1;
    return true;
  }, []);
  useEffect(
    () => () => {
      if (settleTimerRef.current != null) clearTimeout(settleTimerRef.current);
    },
    [],
  );
  const [range, setRange] = useState<VisibleRange>(() => ({
    start: 0,
    end: Math.min(count, 20),
  }));

  const offsets = useMemo(
    () => buildOffsets(heightsFromKeys(count, keyOf, measured, estimateRef.current)),
    // `measured` is mutated in place; `version` is the change signal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [count, keyOf, version, resetKey],
  );

  /** Write scrollTop and remember what actually landed, so the scroll event it
   *  fires can be told apart from a real one. */
  const writeScrollTop = useCallback((el: HTMLElement, top: number) => {
    el.scrollTop = top;
    selfScrollTopRef.current = el.scrollTop;
  }, []);

  const groupTopOf = useCallback((): number => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || content === el) return 0;
    return content.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
  }, [scrollRef, contentRef]);

  const computeRange = useCallback((): VisibleRange => {
    const el = scrollRef.current;
    if (!el) return { start: 0, end: Math.min(count, 20) };
    const base = computeVisibleRange({
      offsets,
      scrollTop: el.scrollTop,
      viewportH: el.clientHeight,
      overscanPx,
      count,
      groupTop: groupTopOf(),
    });
    return unionForced(base, forcedRef.current, count);
  }, [offsets, overscanPx, count, scrollRef, groupTopOf]);

  /* Mirror of the committed range, plus whatever this chain has already
     scheduled — so a second pass in the same chain compares against the range
     it just asked for, not the one React has yet to commit. */
  const rangeRef = useRef(range);
  rangeRef.current = range;

  /** `pass` is the settle token for the layout pass this call belongs to —
   *  asked for LAZILY, and only when an update is actually about to be
   *  scheduled, so a quiet commit costs nothing. Omitted by the callers that
   *  arrive in a later task (a scroll, a jump, a thread switch): those must
   *  always land their range, exactly as before the ceiling existed. */
  const recompute = useCallback(
    (pass?: () => boolean) => {
      const next = computeRange();
      const cur = rangeRef.current;
      if (cur.start === next.start && cur.end === next.end) return;
      if (pass && !pass()) return;
      rangeRef.current = next;
      setRange(next);
    },
    [computeRange],
  );

  // Scroll → range, rAF-throttled. Ignores scrolls we triggered ourselves.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      // Ignore our own anchoring writes — one event per write.
      const self = selfScrollTopRef.current;
      selfScrollTopRef.current = null;
      if (self != null && Math.abs(el.scrollTop - self) < 1) return;
      // A genuine user scroll updates the bottom-stick intent: at the bottom →
      // keep sticking; scrolled up → stop (they're reading history).
      if (stickToBottom) {
        atBottomRef.current = isAtBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
      }
      if (rafRef.current != null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        recompute();
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [scrollRef, recompute]);

  // Measure rendered rows + hold scroll steady. Runs after every commit and on
  // any in-place growth (image decode / translation swap) via a ResizeObserver.
  const remeasure = useCallback((pass?: () => boolean) => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    const nodes = content.querySelectorAll<HTMLElement>("[data-w-key]");
    if (nodes.length === 0) return;

    const groupTop = groupTopOf();
    const localTop = el.scrollTop - groupTop;
    const wasBottom = stickToBottom && atBottomRef.current;
    const preAnchor = anchorFor(offsets, Math.max(0, localTop));

    let changed = false;
    let lastH = 0;
    nodes.forEach((node) => {
      const k = node.dataset.wKey;
      if (!k) return;
      const h = Math.round(node.getBoundingClientRect().height);
      // Record the REAL height of every rendered box, including 0 — an absorbed
      // album member / fold stub genuinely occupies no space, so it must read 0,
      // not the estimate (else offsets inflate and the virtual model desyncs
      // from the DOM). Only positive heights feed the adaptive estimate.
      if (h > 0) lastH = h;
      const prev = measured.get(k);
      if (prev == null || Math.abs(prev - h) >= 1) {
        measured.set(k, h);
        changed = true;
      }
    });
    if (adaptiveEstimate && lastH > 0) estimateRef.current = lastH;

    // Bottom-stick: re-pin to the REAL rendered bottom on EVERY pass while the
    // intent is bottom — including the settling commit where no height changed —
    // so progressive attachment growth can never leave the newest message below
    // the fold. Uses el.scrollHeight (ground truth) not the modeled total.
    // Skipped when we are ALREADY pinned there (2026-08-07): that write moves
    // nothing, but it does fire a scroll event and re-reads a scrollHeight the
    // pass we are inside is still changing — one half of the loop this pass is
    // trying to settle. Growth still re-pins, because growth is exactly what
    // makes isAtBottom read false.
    if (wasBottom && !isAtBottom(el.scrollTop, el.clientHeight, el.scrollHeight)) {
      writeScrollTop(el, el.scrollHeight);
    }
    if (!changed) return;

    const fresh = buildOffsets(heightsFromKeys(count, keyOf, measured, estimateRef.current));
    // Hold scroll steady when NOT sticking to bottom. Only compensate when the
    // viewport top sits within or below this block (localTop > 0) — a change
    // entirely below the viewport grows downward and needs no adjustment; a stub
    // group above the fold must never yank scroll (its localTop <= 0 short-circuits).
    if (!wasBottom && anchor && localTop > 0) {
      const restoredLocal = restoreScroll(fresh, preAnchor);
      const nextTop = groupTop + restoredLocal;
      if (Math.abs(nextTop - el.scrollTop) >= 1) writeScrollTop(el, nextTop);
    }
    /* Heights are already in the map; this only asks for the re-render that
       turns them into padding. Skipped once a chain refuses to converge.
       Shares the caller's pass token when it has one (the every-commit layout
       pass); takes its own when called on its own — the ResizeObserver's late
       growth and syncNow both arrive in a later task. */
    if ((pass ?? noteSettlePass)()) bump();
  }, [
    offsets,
    count,
    keyOf,
    measured,
    scrollRef,
    contentRef,
    stickToBottom,
    anchor,
    adaptiveEstimate,
    groupTopOf,
    bump,
    noteSettlePass,
    writeScrollTop,
  ]);

  /* After every commit: fold in mount-time heights + keep the range valid.
     This is the feedback loop itself, so both of its updates are budgeted —
     and they share ONE token, because they are two halves of a single settle
     pass, not two passes (Codex [P1], 2026-08-07). Spending twice per commit
     halved the real ceiling to ~6 corrections, and a stream restoring with
     rows far shorter than the estimate (collapsed members and absorbed album
     rows measure 0) can genuinely need more than that. Worse, the half more
     likely to be cut was the RANGE — and a stale range shows as blank spacer
     padding until the next scroll, where stale padding shows as nothing. */
  useLayoutEffect(() => {
    let token: boolean | null = null;
    const pass = () => (token ??= noteSettlePass());
    remeasure(pass);
    recompute(pass);
  });

  // Catch async growth (images loading, translation placeholders resolving).
  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const ro = new ResizeObserver(() => remeasure());
    ro.observe(content);
    return () => ro.disconnect();
  }, [contentRef, remeasure]);

  const offsetOf = useCallback(
    (index: number) => offsets[Math.max(0, Math.min(index, count))] ?? 0,
    [offsets, count],
  );

  const scrollToIndex = useCallback(
    (index: number) => {
      if (index < 0 || index >= count) return;
      forcedRef.current = index;
      const el = scrollRef.current;
      if (el) {
        const itemH = measured.get(keyOf(index)) ?? estimateRef.current;
        const target = centerOffset(offsets, index, itemH, el.clientHeight, groupTopOf());
        writeScrollTop(el, target);
      }
      recompute();
    },
    [count, offsets, scrollRef, keyOf, measured, groupTopOf, recompute, writeScrollTop],
  );

  const clearForced = useCallback(() => {
    forcedRef.current = null;
  }, []);

  const syncNow = useCallback(() => {
    // Refresh bottom-stick intent from the position the caller just set (a
    // fresh-open / new-inbound scroll-to-bottom → keep sticking through late
    // attachment growth; a back-switch restore mid-thread → stop sticking).
    const el = scrollRef.current;
    if (el && stickToBottom) {
      atBottomRef.current = isAtBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
    }
    remeasure();
    recompute();
  }, [remeasure, recompute, scrollRef, stickToBottom]);

  const start = Math.min(range.start, count);
  const end = Math.min(range.end, Math.max(start, count));
  return {
    range: { start, end },
    topPad: offsets[start] ?? 0,
    bottomPad: Math.max(0, (offsets[count] ?? 0) - (offsets[end] ?? 0)),
    total: offsets[count] ?? 0,
    offsetOf,
    scrollToIndex,
    clearForced,
    syncNow,
  };
}

/* ─────────────────────────────────────────────────────────────────────────
   WindowedRows — one row group (a `divide-y` list section). Renders only the
   visible slice; the skipped rows above/below become container padding so the
   divide hairlines, spacing and the shared scroll height are unchanged.
   ───────────────────────────────────────────────────────────────────────── */
export function WindowedRows<T>({
  items,
  keyOf,
  renderItem,
  scrollRef,
  className,
  estimateRowHeight = 56,
  overscanPx = 800,
  resetKey,
  ariaBusy,
  ariaLabel,
}: {
  items: readonly T[];
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  scrollRef: RefObject<HTMLElement | null>;
  /** the group container class (e.g. "divide-y divide-gray-100"). */
  className?: string;
  estimateRowHeight?: number;
  overscanPx?: number;
  resetKey?: string;
  ariaBusy?: boolean;
  ariaLabel?: string;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const keyByIndex = useCallback((i: number) => keyOf(items[i]!), [items, keyOf]);
  const win = useMeasuredWindow({
    count: items.length,
    keyOf: keyByIndex,
    estimateHeight: estimateRowHeight,
    overscanPx,
    scrollRef,
    contentRef,
    resetKey,
    stickToBottom: false,
    anchor: false, // uniform rows don't jump; keeps multi-group scroll calm
    adaptiveEstimate: true, // exact offsets for uniform rows → no scroll-up jump
  });

  const slice: ReactNode[] = [];
  for (let i = win.range.start; i < win.range.end; i += 1) {
    const item = items[i];
    if (item === undefined) continue;
    const k = keyOf(item);
    slice.push(
      <div key={k} data-w-key={k}>
        {renderItem(item)}
      </div>,
    );
  }

  return (
    <div
      ref={contentRef}
      className={className}
      style={{ paddingTop: win.topPad, paddingBottom: win.bottomPad }}
      aria-busy={ariaBusy}
      aria-label={ariaLabel}
    >
      {slice}
    </div>
  );
}
