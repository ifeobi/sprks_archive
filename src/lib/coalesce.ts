/* coalesceTrailing — the app-wide realtime-refetch calmer.

   Wraps an async refetch so a BURST of realtime events (a worker sync writing
   dozens of rows, the attachment backfill, a bulk edit) costs ONE trailing
   refetch instead of one per event — and so overlapping runs can never stack:
   if the timer fires while a run is still in flight, the trigger is remembered
   and the fn runs exactly once more after the current run settles (a trailing
   catch-up), so no event is ever dropped.

   This is the shared version of the inline pattern DeskStore's conversations
   handler proved (1.5s trailing debounce, 2026-07-03 storm fix) — promoted to
   a helper so every table subscription uses the same discipline.

   MAX-WAIT (2026-07-07): a plain trailing debounce re-arms on every trigger,
   so a CONTINUOUS event stream with gaps shorter than delayMs would postpone
   the refetch FOREVER — during a worker sync storm the very data that changed
   never refreshes until the storm pauses (Codex + Claude review both caught
   this). The max-wait caps that starvation: once events have been arriving
   for maxWaitMs without a run, the next schedule fires immediately, so a
   storm still refreshes on a bounded cadence (default 4×delay) instead of
   never — while short bursts (< maxWaitMs) still collapse to one trailing
   run as before. */
export type CoalescedRunner = {
  /** Ask for a run. Bursts collapse; an in-flight run defers, never stacks. */
  trigger: () => void;
  /** Run NOW, bypassing the delay (still respects the in-flight guard). */
  flush: () => void;
  /** Cancel any pending timer + forget a deferred catch-up (unmount cleanup). */
  cancel: () => void;
};

export function coalesceTrailing(
  fn: () => void | Promise<void>,
  delayMs: number,
  maxWaitMs: number = delayMs * 4,
): CoalescedRunner {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let pendingWhileRunning = false;
  let cancelled = false;
  /* When the CURRENT un-run burst began (0 = no pending burst). The max-wait
     is measured from here, so a steady stream can't reset it away. */
  let burstStartedAt = 0;

  const run = () => {
    if (cancelled) return;
    if (running) {
      /* An event arrived while the previous refetch is still in flight —
         remember it; the settle handler runs ONE catch-up. */
      pendingWhileRunning = true;
      return;
    }
    burstStartedAt = 0; // this burst is being consumed
    running = true;
    Promise.resolve()
      .then(() => fn())
      .catch(() => {
        /* The wrapped refetch owns its own error reporting — the runner only
           guarantees the loop never dies. */
      })
      .finally(() => {
        running = false;
        if (pendingWhileRunning && !cancelled) {
          pendingWhileRunning = false;
          /* Trailing catch-up for whatever arrived mid-flight — after the
             normal delay so a continuing burst keeps collapsing. */
          schedule();
        }
      });
  };

  const schedule = () => {
    if (cancelled) return;
    const now = Date.now();
    if (burstStartedAt === 0) burstStartedAt = now;
    if (timer) clearTimeout(timer);
    /* Normal trailing debounce (delayMs from THIS trigger), but never wait
       past maxWaitMs since the burst began — so a continuous storm flushes on
       a cadence instead of being postponed indefinitely. */
    const remainingBeforeMax = maxWaitMs - (now - burstStartedAt);
    const wait = Math.max(0, Math.min(delayMs, remainingBeforeMax));
    timer = setTimeout(() => {
      timer = null;
      run();
    }, wait);
  };

  return {
    trigger: schedule,
    flush: () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      run();
    },
    cancel: () => {
      cancelled = true;
      pendingWhileRunning = false;
      burstStartedAt = 0;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
