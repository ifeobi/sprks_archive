/* Who sees which live event, and in what order — the band's two pure rules.

   Extracted from the band on purpose: "does this call show on MY screen yet?"
   is the single decision that, when it went wrong, made a real call ring
   nowhere. It must be testable at boundaries (exactly at escalate_at, no
   operator resolved, a missing clock) without a browser or a database.

   OWNER-FIRST, and its honest limit. A call belongs to its line's owner for the
   first ~30 seconds; after escalate_at it belongs to everyone. This module is
   the CLIENT mirror of that rule — it decides what to PAINT. The authority is
   claim_live_event(), which refuses a pre-escalation claim from a non-owner
   server-side no matter what any client believes.

   FAIL-OPEN IS DELIBERATE. Every unknown here resolves toward SHOWING the
   event: no owner resolved, an unparseable escalate_at, a null operator on a
   row RLS already decided this session may read. A wrongly-shown event costs a
   glance; a wrongly-hidden one is a customer nobody answered — the exact
   failure the live layer exists to end. */

import type { LiveEvent } from "@/lib/supabase/liveEventsRepo";

/** Only the fields the visibility rule reads — so the band, a test fixture and
 *  a future server-side mirror can all call it. */
export type VisibilityEvent = Pick<LiveEvent, "state" | "ownerUserId" | "escalateAt">;

/** Only the fields the ordering rule reads. */
export type PriorityEvent = Pick<LiveEvent, "kind" | "startedAt">;

function parseMs(iso: string | null | undefined): number | null {
  if (typeof iso !== "string" || iso === "") return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** Should `event` render on the screen of `operatorId` right now?
 *
 *  - already claimed, or ended → yes; owner-first only gates the WAIT, and once
 *    an event has an owner-in-fact the whole team should see who took it.
 *  - no owner on the event → yes, immediately, for everyone (nobody was
 *    resolved, so a silent drop is the only wrong answer).
 *  - the owner is me → yes, immediately.
 *  - now ≥ escalate_at → yes (boundary INCLUSIVE: at the escalate instant the
 *    event has escalated).
 *  - otherwise → no: it is still the owner's 30 seconds.
 *
 *  operatorId null (auth still loading, or a login mapped to no operator) is
 *  treated as "not the owner" — never as a guess at who the owner might be. It
 *  therefore sees the un-owned and the already-escalated, and waits out an
 *  owner's head start on the rest. That is safe rather than restrictive: RLS
 *  has already refused this session every row it may not read (a null operator
 *  gets nothing server-side), so anything reaching this function is a row the
 *  session is entitled to see. */
export function isEventVisibleTo(
  event: VisibilityEvent,
  operatorId: string | null,
  nowMs: number,
): boolean {
  if (event.state === "claimed" || event.state === "ended") return true;

  const owner = event.ownerUserId ?? "";
  if (owner === "") return true;
  if (operatorId && owner === operatorId) return true;

  const escalateAt = parseMs(event.escalateAt);
  if (escalateAt === null) return true; // no usable clock → never hide it
  return nowMs >= escalateAt;
}

/** Band ordering: a ringing phone outranks a waiting chat (the caller is on the
 *  line NOW), then oldest first — the person who has waited longest is the one
 *  the operator owes. Use as an Array#sort comparator.
 *
 *  An unusable started_at sorts LAST rather than first: without a clock we
 *  cannot claim it has waited longest, and quietly promoting it would push a
 *  real waiter down the band. */
export function liveEventPriority(a: PriorityEvent, b: PriorityEvent): number {
  const rank = (e: PriorityEvent) => (e.kind === "call" ? 0 : 1);
  const byKind = rank(a) - rank(b);
  if (byKind !== 0) return byKind;

  const aStarted = parseMs(a.startedAt) ?? Number.POSITIVE_INFINITY;
  const bStarted = parseMs(b.startedAt) ?? Number.POSITIVE_INFINITY;
  if (aStarted === bStarted) return 0;
  return aStarted < bStarted ? -1 : 1;
}
