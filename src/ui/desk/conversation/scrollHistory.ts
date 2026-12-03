/* ═══ Scroll-history kernel (WhatsApp full-history paging, 2026-07-27) ═══
   Pure decisions for the message stream's history paging: when a top-scroll
   should request an older page, and how the viewport should respond when the
   thread's content changes (prepend vs live append vs first page).

   WINDOWING-AWARE BY DESIGN: the stream renders through useMeasuredWindow
   (W2.9), so raw scrollTop/scrollHeight arithmetic is not a safe way to hold
   a reading position — pads and offsets are model-driven and re-measured
   across commits. This kernel therefore returns an ACTION (stay / bottom /
   compensate-by-N-rows) and the component executes it through the windowing
   hook's own machinery (offsetOf + syncNow), which anchor-holds the exact
   position as real measurements replace estimates. The pre-windowing version
   of this kernel (Ife's branch) returned a target scrollTop from raw height
   math; that math is deliberately gone. */

/** The thread's content edges as of the previous positioning pass. */
export interface MessageEdge {
  conversationId: string;
  firstId?: string;
  lastId?: string;
}

/** Should a scroll event trigger an older-history load? Top 80px of the
 *  (windowed, pad-modeled) scroll surface, only when the thread genuinely
 *  overflows the viewport, never while a load is already in flight. */
export function shouldLoadOlderMessages({
  scrollTop,
  scrollHeight,
  clientHeight,
  loading,
}: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  loading: boolean;
}): boolean {
  return scrollTop <= 80 && scrollHeight > clientHeight && !loading;
}

export type HistoryScrollAction =
  | { kind: "stay" }
  | { kind: "bottom" }
  /** Shift the viewport down by the modeled height of the `prependedCount`
   *  rows now sitting above the previously-first row (win.offsetOf(count)). */
  | { kind: "compensate"; prependedCount: number };

export function historyScrollAction({
  conversationId,
  firstId,
  lastId,
  previous,
  previousFirstIndex,
  nearBottom,
  suppressBottomScroll,
  isSwitch,
}: {
  conversationId: string;
  firstId?: string;
  lastId?: string;
  previous: MessageEdge | null;
  /** Current index of the previous edge's first message — null when that row
   *  is gone (deletion / fold), which must NOT read as a prepend. */
  previousFirstIndex: number | null;
  nearBottom: boolean;
  suppressBottomScroll: boolean;
  isSwitch: boolean;
}): HistoryScrollAction {
  /* The switch commit is positioned by the dedicated switch-restore effect
     (saved position or bottom); this pass must not fight it. */
  if (isSwitch) return { kind: "stay" };

  /* First content for this conversation — the async first page landing after
     a switch to a not-yet-cached thread. The pane must sit at the newest
     message, exactly like the pre-paging behavior; without this the thread
     opens parked wherever the (empty-list) switch effect left it. A deep-link
     open (suppress flag) still wins. */
  const noPriorContent =
    !previous || previous.conversationId !== conversationId || !previous.firstId;
  if (noPriorContent) {
    if (!suppressBottomScroll && firstId) return { kind: "bottom" };
    return { kind: "stay" };
  }

  /* History prepend: the old top row still exists BELOW at least one new row.
     Deliberately does NOT require the bottom edge to be unchanged — a live
     message can land in the same commit as an older page (the 1.5s remote
     poll windows make that race real), and the reading position must still
     hold. Anchoring runs even during a deep-link session — suppress only
     blocks bottom pulls. */
  const prepended =
    previousFirstIndex != null &&
    previousFirstIndex > 0 &&
    firstId !== previous.firstId;
  if (prepended) {
    return { kind: "compensate", prependedCount: previousFirstIndex };
  }

  /* Live growth at the bottom edge: follow it only when the operator is
     already reading near the bottom — never yank someone out of history. */
  if (!suppressBottomScroll && lastId !== previous.lastId && nearBottom) {
    return { kind: "bottom" };
  }

  return { kind: "stay" };
}
