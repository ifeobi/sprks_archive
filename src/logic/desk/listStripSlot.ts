/* Which ONE banner the inbox list column is allowed to show.
 *
 * Three strips could stack above the list — the reconcile-import bar, the
 * "assign my line to me" nudge and the offline flag — and in a 282px column
 * three of them push the first real row off the screen. A calm one-time import
 * note then visually outranks "you are offline", which is exactly backwards.
 * The conversation panel already solved this for its own banners with a single
 * arbitrated slot (`bannerSlot`); this is the same idea for the list.
 *
 * PRIORITY IS BY HOW MUCH IT INVALIDATES WHAT IS BELOW IT.
 *   offline    — the rows on screen may be stale; nothing under it can be
 *                trusted, so it outranks everything.
 *   reconcile  — a real backlog to finish, but the rows are still true.
 *   line-nudge — an offer, not news.
 *
 * The pile bar and the filing door are NAVIGATION, not banners, and are not
 * part of this contest.
 *
 * Pure, so the order is a test and not a reading of 100 lines of JSX. */

export type ListStripSlot = "offline" | "reconcile" | "line-nudge" | null;

export function pickListStripSlot(input: {
  /** The list lost its connection (navigator.onLine mirror). */
  offline: boolean;
  /** Imported threads still waiting to be matched to the phonebook. */
  unlinkedCount: number;
  /** The import bar is suppressed until the backlog grows past what was
   *  dismissed — passed through rather than re-derived, so the strip's own
   *  dismissal rule stays in one place. */
  reconcileVisible: boolean;
  /** Unassigned chats on this operator's own line. */
  myLineCount: number;
}): ListStripSlot {
  if (input.offline) return "offline";
  if (input.unlinkedCount > 0 && input.reconcileVisible) return "reconcile";
  if (input.myLineCount > 0) return "line-nudge";
  return null;
}
