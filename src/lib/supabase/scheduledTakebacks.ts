"use client";

/* Cross-surface tombstones for scheduled sends taken back — cancelled, or fired
 * via Send-now — from ANY surface (the thread's Scheduled strip OR the Outbound
 * queue panel).
 *
 * Why this exists: a scheduled send has no message bubble, so the thread strip
 * is its only visible home, and the strip is driven by usePendingStatusMap's
 * per-conversation realtime subscription. That subscription is column-filtered,
 * and a column-filtered Postgres CDC stream NEVER delivers DELETE events — so a
 * Cancel (a row DELETE) issued from the Outbound panel, another tab, or a
 * teammate's device never reaches a strip open in the background. It would keep
 * rendering a phantom "Scheduled · <time>" row (with live Send-now / Cancel
 * buttons) for a send that no longer exists, asserting a pending reply that was
 * already taken back. Send-now has the same gap (the flip out of the scheduled
 * window can be missed).
 *
 * The fix: whoever takes a scheduled row back records its id here; every
 * usePendingStatusMap overlays this set and drops the row immediately,
 * everywhere. In-memory + session-scoped — cleared on reload, by which point a
 * fresh DB read reflects reality. Reschedule does NOT tombstone (the row stays
 * scheduled at a new time). Ids are UUIDs (never reused), so a tombstone can't
 * hide a later send. */

const takenBack = new Set<string>();
const subscribers = new Set<() => void>();

/** Record that a scheduled send has been cancelled or fired — hide it in every
 *  strip immediately. Called by the DeskStore take-back actions on success and
 *  by the strip when it learns a row was already taken back elsewhere ("gone"). */
export function markScheduledTakenBack(id: string): void {
  if (!id || takenBack.has(id)) return;
  takenBack.add(id);
  subscribers.forEach((cb) => cb());
}

export function isScheduledTakenBack(id: string): boolean {
  return takenBack.has(id);
}

/** Subscribe to re-render when a scheduled row is taken back anywhere. */
export function subscribeScheduledTakebacks(cb: () => void): () => void {
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}
