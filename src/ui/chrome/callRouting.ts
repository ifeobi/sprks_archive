/* ═══ Live-call routing — should THIS operator's screen ring? ═══════════════════
   The pure decision behind the live incoming-call pop (Phase A of per-user
   live-call routing — briefs/per-user-live-call-routing.md). When the worker
   broadcasts a ring for a dialed line, every signed-in SPRKS runs this locally to
   decide whether to pop the CallerPop card for the operator using THAT browser:

     • the line's RESPONSIBLE operator rings — if they're within their working
       hours (or the line is flagged always-ring);
     • if the owner is NOT available right now, the call FALLS BACK to the line
       entity's other eligible operators (entity-scoped + client-track) who are
       themselves available — so a customer never waits on one person's day off;
     • nobody available → no screen rings (the call still lands in the Inbox and
       goes to voicemail via phone.systems — the durable record).

   Availability reuses the inbox overdue clock's working-time engine (isOpenAt over
   the person's country calendar) — one source of truth, no new model. SCREEN layer
   only: this decides whose screen pops, NOT which physical phone rings (that's
   phone.systems config). Pure + dependency-light so it's unit-testable. */

import { canOwnVoiceLine, type User } from "@/data/users";
import { lineForDialed, type VoiceLine } from "@/data/phone-lines";
import { getCountryCalendar } from "@/data/country-calendars";
import { isOpenAt, type WorkCalendar } from "@/ui/desk/overdue-clock";
import { isWithinWorkingHours } from "@/logic/calls/workingHours";

/** How the caller resolves a line's responsible operator. Injected (not imported)
    so this module stays pure + unit-testable; the live caller passes a resolver
    backed by the shared voice_line_owners store.

    `ownerUserId: null` means NOBODY IS ON RECORD (no saved row, unknown ext, or
    the cache hasn't hydrated). It is never a stand-in for a default person —
    that substitution is exactly what used to drop calls. */
export type OwnerResolver = (ext: string) => { ownerUserId: string | null; alwaysRing: boolean };

/** The working calendar to measure an operator's availability against — their
    home-country calendar (timezone + open hours + public holidays). Mirrors the
    person-branch of resolveWorkCalendar in InboxV2 (minus the Hol-Abs live feed,
    which is gated on Ben's shared link and layers in once available). */
export function workCalendarForUser(user: User): WorkCalendar {
  const cc = getCountryCalendar(user.homeCountry);
  return { timezone: cc.timezone, hours: cc.hours, holidays: cc.holidays };
}

/** Is this operator inside their open working time right now?
 *  Per-user editable schedule (operator_working_hours table → user.workingHours)
 *  takes priority; falls back to country calendar when not explicitly set. */
export function isOperatorAvailableNow(user: User, nowMs: number): boolean {
  if (user.workingHours) return isWithinWorkingHours(user.workingHours, new Date(nowMs));
  return isOpenAt(nowMs, workCalendarForUser(user));
}

export type RingDecision = {
  /** Whether the current operator's screen should ring. */
  ring: boolean;
  /** Plain reason — surfaced in dev logs + the honest "why" of the routing. */
  reason: string;
  line: VoiceLine | null;
  ownerUserId: string | null;
  /** The current operator IS the line owner. */
  isOwner: boolean;
  /** The current operator is ringing as a fallback (owner unavailable). */
  isFallback: boolean;
  /** This ring happened because something could NOT be resolved — an unknown
      line, an unresolved identity, an operator missing from the roster. The
      call is being put through rather than dropped, and the caller is expected
      to WARN so the underlying gap is visible instead of silent. */
  failOpen: boolean;
};

const NO_RING = (reason: string, line: VoiceLine | null, ownerUserId: string | null): RingDecision => ({
  ring: false,
  reason,
  line,
  ownerUserId,
  isOwner: false,
  isFallback: false,
  failOpen: false,
});

/* Ring BECAUSE we don't know enough not to. The whole direction of this module
   changed on 2026-08-02: an extra ring is a nuisance the operator can decline in
   one click; a missed ring is a customer nobody called back, with nothing on
   screen to say it ever happened. Every "we can't tell" branch below therefore
   puts the call through. */
const FAIL_OPEN_RING = (reason: string, line: VoiceLine | null, ownerUserId: string | null): RingDecision => ({
  ring: true,
  reason,
  line,
  ownerUserId,
  isOwner: false,
  isFallback: false,
  failOpen: true,
});

/** Decide whether the operator on THIS client should be rung for an inbound call
    on `dialed` (the dialed DID or its 4-digit ext — lineForDialed resolves both).

    `currentUserId` may be null: identity resolves asynchronously and a call does
    not wait for it. An unresolved operator rings (fail-open) rather than being
    told the call is not theirs. */
export function decideRing(args: {
  dialed: string;
  currentUserId: string | null;
  users: ReadonlyArray<User>;
  nowMs: number;
  resolveOwner: OwnerResolver;
}): RingDecision {
  const { dialed, currentUserId, users, nowMs, resolveOwner } = args;
  const line = lineForDialed(dialed) ?? null;
  /* An extension we don't recognise is still a real customer on a real line —
     one that was added to the phone system before it was added here. Ring. */
  if (!line) return FAIL_OPEN_RING(`unknown line "${dialed}" — ringing anyway`, null, null);
  /* Identity not resolved yet (auth still loading, or a login mapped to no
     operator). Ring: the operator can decline, but they cannot answer a call
     their screen never mentioned. */
  if (!currentUserId) return FAIL_OPEN_RING("operator identity not resolved yet — ringing anyway", line, null);
  const me = users.find((u) => u.id === currentUserId) ?? null;
  /* Signed in, but not in the roster this client has loaded (a teammate created
     after this tab's roster hydrated, or a roster read that failed). Ring. */
  if (!me) return FAIL_OPEN_RING(`operator ${currentUserId} is not in this client's roster — ringing anyway`, line, null);

  const { ownerUserId: ownerId, alwaysRing: always } = resolveOwner(line.ext);
  const owner = ownerId ? (users.find((u) => u.id === ownerId) ?? null) : null;
  // A line owner must be cleared for phone duty AND scoped to the line's legal
  // entity to be the ring target. A stale / call-barred / out-of-scope
  // assignment is treated as "no effective owner" so the call falls back to
  // eligible teammates instead of ringing the wrong person, covering the line they
  // can't see, or silently suppressing the fallback.
  // canOwnVoiceLine is the SAME rule the Settings picker lists by — the two must
  // never drift, or a line reads as assigned while the router ignores the owner.
  const ownerValid =
    !!owner &&
    canOwnVoiceLine(owner) &&
    (owner.entityScope?.includes(line.entity) ?? false);
  const meAvailable = isOperatorAvailableNow(me, nowMs);

  // 1) I'm the responsible (valid) owner of this line.
  if (ownerId === currentUserId && ownerValid) {
    if (always) return { ring: true, reason: "owner (always-ring)", line, ownerUserId: ownerId, isOwner: true, isFallback: false, failOpen: false };
    if (meAvailable) {
      return { ring: true, reason: "owner, within working hours", line, ownerUserId: ownerId, isOwner: true, isFallback: false, failOpen: false };
    }
    return NO_RING("owner, outside working hours", line, ownerId);
  }

  // 2) Fallback — only when a valid owner is NOT covering it right now.
  const ownerCovers = ownerValid && (always || isOperatorAvailableNow(owner!, nowMs));
  if (ownerCovers) return NO_RING("owner covers it", line, ownerId);

  // I can cover only if I'm scoped to the line's legal entity, can see the client
  // track (voice calls are client-facing), and I'm available right now.
  // NOTE: covering for someone else deliberately still demands the CLIENT TRACK,
  // not the softer canOwnVoiceLine used for ownership above. Owning one line is a
  // named, deliberate assignment; the fallback pool is automatic, so an internal
  // operator given phone duty for their own brand line never silently ends up in
  // the rotation for every other line in their entity.
  const eligible = (me.entityScope?.includes(line.entity) ?? false) && me.canSeeClientTrack;
  if (!eligible) return NO_RING("not eligible for this line's entity", line, ownerId);
  /* Working hours gate the fallback pool — EXCEPT on an always-ring line. With
     no effective owner (nobody assigned, or an assignment the router can't
     honour) an always-ring line has no one whose hours could cover it, so
     holding the ring back until business hours would drop the call outright.
     A line with a VALID always-ring owner never reaches here: ownerCovers
     already returned above. */
  if (!meAvailable && !always) return NO_RING("fallback eligible but outside my working hours", line, ownerId);
  const unowned = !ownerValid && always;
  return {
    ring: true,
    reason: unowned
      ? "no owner on record — always-ring, I'm eligible for this line"
      : "fallback — owner unavailable, I'm eligible + available",
    line,
    ownerUserId: ownerId,
    isOwner: false,
    isFallback: true,
    /* An unowned line ringing everyone eligible is the fail-open branch — the
       call gets through, and the missing assignment is worth surfacing. */
    failOpen: unowned,
  };
}
