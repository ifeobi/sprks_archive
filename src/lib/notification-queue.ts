/* Pure notification-queue reconciliation kernel.
 *
 * Deliberately dependency-free + generic so it can be unit-tested in
 * isolation (no window, no app imports). `rule-consumers.ts` wires these
 * to the real localStorage queue; the work-order scanner drives them.
 *
 * Two operations, both pure (input queue is never mutated):
 *
 *   upsertByDedupeKey — a notification that carries a stable `dedupeKey`
 *     represents an ongoing SITUATION (e.g. "this WO is overdue"), not a
 *     one-off event. Re-publishing the same situation must NOT append a
 *     duplicate row — it updates the existing one in place, preserving
 *     its identity (`id`) and first-seen time (`dispatchedAt`) so the
 *     bell doesn't re-alert on every page reload. Notifications with no
 *     `dedupeKey` (one-off events — a lost-stone flag, an @-mention) are
 *     always appended, exactly as before.
 *
 *   reconcileByKeys — drops situations that have RESOLVED. The caller
 *     passes only the keys it is authoritative about (situations it can
 *     currently judge as no-longer-true); a stale snapshot in one browser
 *     tab therefore can't wipe a still-valid alert another tab raised.
 *
 * This is what turns the bell from an append-only log that spams the same
 * few real situations up to its cap into a live reflection of what is
 * actually open right now. */

export type Dedupable = {
  id: string;
  /** Stable per-situation key (e.g. "wo-alert:<woId>"). Absent for
   *  one-off events, which are never deduped or auto-resolved. */
  dedupeKey?: string;
  /** First-seen timestamp — drives the bell's unread logic. Preserved
   *  across in-place updates unless `escalate` says the situation
   *  materially changed. */
  dispatchedAt: number;
};

/** Insert `incoming`, or update the existing item with the same
 *  `dedupeKey` in place. Returns a NEW array (never mutates `queue`).
 *
 *  - No `dedupeKey`, or no existing match → append.
 *  - Existing match → replace with `incoming`'s fields but keep the
 *    original `id` + `dispatchedAt` (first-seen), so a re-fired situation
 *    neither duplicates nor re-alerts.
 *  - `opts.escalate(prev, next)` → when it returns true, the situation
 *    materially changed (e.g. "due soon" became "overdue"); take
 *    `incoming.dispatchedAt` instead so the bell surfaces it as unread
 *    again. Exactly-once per real transition — the next scan sees the
 *    same state and won't re-bump. */
export function upsertByDedupeKey<T extends Dedupable>(
  queue: T[],
  incoming: T,
  opts?: { escalate?: (prev: T, next: T) => boolean },
): T[] {
  if (!incoming.dedupeKey) return [...queue, incoming];
  const idx = queue.findIndex((q) => q.dedupeKey === incoming.dedupeKey);
  if (idx === -1) return [...queue, incoming];

  const prev = queue[idx];
  const escalated = opts?.escalate ? opts.escalate(prev, incoming) : false;
  const merged: T = {
    ...incoming,
    id: prev.id,
    dispatchedAt: escalated ? incoming.dispatchedAt : prev.dispatchedAt,
  };
  const next = queue.slice();
  next[idx] = merged;
  return next;
}

/** Remove every item whose `dedupeKey` is in `resolvedKeys`. Items with
 *  no key, or a key the caller didn't list as resolved, are kept.
 *  Returns a NEW array (never mutates `queue`); returns the same array
 *  reference when nothing matches so callers can cheaply detect no-ops. */
export function reconcileByKeys<T extends Dedupable>(
  queue: T[],
  resolvedKeys: Set<string>,
): T[] {
  if (resolvedKeys.size === 0) return queue;
  const next = queue.filter(
    (q) => !(q.dedupeKey != null && resolvedKeys.has(q.dedupeKey)),
  );
  return next.length === queue.length ? queue : next;
}

/** Cap the queue at `maxKeyless` entries WITHOUT ever dropping a keyed
 *  situation row. Keyed rows are bounded (one per live situation) and
 *  must stay findable by `upsertByDedupeKey` — evicting one would make
 *  the next scan re-append it with a fresh timestamp and re-alert,
 *  resurrecting the very spam this kernel removes. So the cap applies
 *  only to the append-only event log (keyless rows): the most recent
 *  `maxKeyless` of those are kept, older ones dropped. Relative order is
 *  preserved. Returns a NEW array; never mutates `queue`. */
export function trimQueue<T extends Dedupable>(
  queue: T[],
  maxKeyless: number,
): T[] {
  let keylessKept = 0;
  const out: T[] = [];
  for (let i = queue.length - 1; i >= 0; i--) {
    const item = queue[i];
    if (item.dedupeKey != null) {
      out.push(item); // situations are never trimmed
    } else if (keylessKept < maxKeyless) {
      out.push(item);
      keylessKept++;
    }
  }
  out.reverse();
  return out;
}
