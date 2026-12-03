import { type Inquiry } from "@/data/tickets-v2";

/**
 * Merge a server inquiry snapshot with current local state, preserving any
 * local inquiry that was created in the boot / realtime window and that the
 * snapshot doesn't include yet.
 *
 * Why this exists: the InquiryStore hydrate is staggered (~1s) to spare the
 * connection pool, so the kanban can be interactive before its first server
 * snapshot lands. A create in that window is persisted fire-and-forget; if the
 * snapshot predates the write, a plain `setTickets(rows)` drops the new card
 * from view — and loses it outright if the write failed. This keeps such
 * pending creates (newest-first) until the server confirms them by returning
 * them in a later snapshot.
 *
 * Pure. The caller owns the pending set: an id is "settled" once `server`
 * contains it and should be removed from the set by the caller. Passing a stale
 * (not-yet-cleared) id is still safe — a pending id that appears in `server` is
 * taken from `server` only (never duplicated).
 *
 * @param local            current in-memory tickets
 * @param server           fresh server snapshot — authoritative for everything it returns
 * @param pendingCreateIds ids of local-only creates not yet confirmed by the server
 */
export function mergeInquirySnapshot(
  local: Inquiry[],
  server: Inquiry[],
  pendingCreateIds: ReadonlySet<string>,
): Inquiry[] {
  if (pendingCreateIds.size === 0) return server;
  const serverIds = new Set(server.map((r) => r.id));
  const stillPending = local.filter(
    (t) => !serverIds.has(t.id) && pendingCreateIds.has(t.id),
  );
  return stillPending.length > 0 ? [...stillPending, ...server] : server;
}

/**
 * Drop a create whose `upsertInquiry` write FAILED out of the pending-creates
 * set — the other half of the pending-set lifecycle alongside
 * {@link mergeInquirySnapshot}.
 *
 * `pendingCreateIds` only ever holds local creates the server hasn't confirmed
 * yet (an id leaves the set the moment a snapshot returns it). So a rejected
 * write whose id is in the set was a create that never reached the server:
 * removing it un-protects the local-only card, so the next server snapshot
 * reaps it via `mergeInquirySnapshot` instead of it masquerading as saved
 * forever. A rejected *update* to an already-confirmed inquiry isn't in the
 * set, so this is a harmless no-op — the create-vs-update distinction is
 * structural, not a guess.
 *
 * Mutates the set in place (mirrors the store's ref) and returns whether an id
 * was actually removed — i.e. whether this was a pending create that should now
 * be reconciled against the server.
 *
 * @param pendingCreateIds the live pending-creates set (mutated)
 * @param id               the inquiry id whose write rejected
 */
export function dropFailedCreate(
  pendingCreateIds: Set<string>,
  id: string,
): boolean {
  return pendingCreateIds.delete(id);
}

/**
 * Decrement one settled `upsertInquiry` write from the in-flight tally for `id`
 * and report whether this settle is the trigger point for a create-failure reap.
 *
 * Creates persist fire-and-forget and every write is an UPSERT, so several
 * writes for the same id can be in flight at once and ANY of them succeeding
 * lands the row. So a reap (drop the pending marker + reconcile, see
 * {@link dropFailedCreate}) is only safe once this was the LAST in-flight write
 * for the id — no newer write can still save it — AND it failed. While any write
 * is still in flight, an eager reconcile could race ahead of one that's about to
 * land the just-created card and briefly drop it.
 *
 * Mutates the map in place: decrements the count, deleting the key when it
 * reaches zero so the map only ever holds ids with live writes.
 *
 * @param inFlight per-id count of upsert writes still in flight (mutated)
 * @param id       the inquiry id whose write just settled
 * @param failed   whether this settled write rejected
 * @returns true when the caller should attempt the reap — i.e. this was the
 *          last in-flight write for the id and it failed; false otherwise.
 */
export function settleInFlightWrite(
  inFlight: Map<string, number>,
  id: string,
  failed: boolean,
): boolean {
  const remaining = (inFlight.get(id) ?? 1) - 1;
  if (remaining > 0) {
    inFlight.set(id, remaining);
    return false;
  }
  inFlight.delete(id);
  return failed;
}
