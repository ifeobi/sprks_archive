/* Thread-open fetch resilience — the pure retry/timeout/abort kernel behind
 * messagesStore.loadConversationMessages. Extracted so the behaviour (each
 * attempt aborts after a timeout, failures retry with backoff, a thread switch
 * drops the loop silently) is unit-testable without React or Supabase.
 *
 * Correctness note: the loop NEVER clobbers. A stale outcome writes nothing; an
 * ok outcome hands its rows to the caller which merges them by id. */

export interface RetryDeps<T> {
  /** Do one fetch attempt. Must honour `signal` (abort → reject). */
  runFetch: (signal: AbortSignal) => Promise<T>;
  /** True once this attempt is superseded — i.e. a NEWER load for the SAME
   *  thread started. Checked before every attempt, after every backoff, and
   *  after every settle. Deliberately NOT "another thread is now open": several
   *  threads legitimately load at once (folded-in sub-threads, Combine-preview
   *  candidates), and treating those as supersession left all but the last
   *  unhydrated. */
  isStale: () => boolean;
  /** Backoff before retry attempts 2..N (attempt 1 is immediate). Length + 1 =
   *  total attempts. */
  backoffsMs: number[];
  /** Abort an attempt still running after this long → counts as a failure and
   *  retries (unless it was the last attempt). */
  timeoutMs: number;
  /** Called with each attempt's controller so the caller can abort the in-flight
   *  fetch on a thread switch. */
  registerController?: (controller: AbortController) => void;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export type RetryOutcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "stale" }
  | { kind: "error"; error: unknown };

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function fetchThreadWithRetry<T>(deps: RetryDeps<T>): Promise<RetryOutcome<T>> {
  const sleep = deps.sleep ?? defaultSleep;
  const attempts = 1 + deps.backoffsMs.length;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (deps.isStale()) return { kind: "stale" };
    if (attempt > 0) {
      await sleep(deps.backoffsMs[attempt - 1]);
      if (deps.isStale()) return { kind: "stale" };
    }
    const controller = new AbortController();
    deps.registerController?.(controller);
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
    try {
      const value = await deps.runFetch(controller.signal);
      clearTimeout(timer);
      if (deps.isStale()) return { kind: "stale" };
      return { kind: "ok", value };
    } catch (err) {
      clearTimeout(timer);
      /* Aborted BY a switch / superseded → drop silently (not a real failure).
         Otherwise a timeout / transient error → fall through to the next attempt. */
      if (deps.isStale()) return { kind: "stale" };
      lastErr = err;
    }
  }
  return { kind: "error", error: lastErr };
}
