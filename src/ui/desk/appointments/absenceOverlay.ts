/* Absence overlay — Appointments-side consumption of the live Hol-Abs feed.

   The Hol-Abs absence cache is already wired team-wide (src/data/hol-abs.ts:
   getOperatorAbsence + the /api/hol-abs server resolver + the overdue clock).
   This module turns that same cache into two READ-ONLY Appointments overlays,
   per briefs/hol-abs-appointments-calendar-integration.md §Q2:

   - a soft, overrideable booking warning (an absent operator on the chosen day)
   - read-only "<name> — off" bands on the Week grid

   Both are borrowed/ghost data: never editable in SPRKS (the source of truth is
   Ben's shared iCloud "Hol-Abs" calendar), and every shown band carries how
   fresh the feed is — because the data is hand-typed + name-matched + can be
   stale, so anything VISIBLE must say when it last synced (Codex refinement #2
   in the brief). Pure, React-free, so WeekGrid + SlotPicker share one truth. */

import type { User } from "@/data/users";
import type { Entity } from "@/ui/desk/DeskStore";
import { getOperatorAbsence, getHolAbsStatus } from "@/data/hol-abs";
import { zonedParts, BOOKS_TZ } from "@/lib/time";

/** A partial-day absence slot, in minutes-from-local-midnight, for the timed
    grid body. Full-day absences ride in the all-day row instead. */
export type PartialOff = { id: string; name: string; startMin: number; endMin: number };

/** Merged timed band — overlapping partial absences collapse into ONE band so
    the grid never stacks unreadable grey blocks on top of each other (a single
    band labels every operator it covers). */
export type OffBand = { startMin: number; endMin: number; names: string[] };

/** First name only — "Asma Fateminezhad" → "Asma" — for compact band labels. */
function firstName(name: string): string {
  return name.split(/\s+/)[0] || name;
}

/** Is this operator off on this day? `full` = a full-day Hol-Abs entry;
    `partials` = precise closed-intervals (half day / leaving early) that touch
    the day, clamped to it and expressed in minutes-from-midnight.

    Partial intervals are absolute instants; we read their wall-clock in the
    BOOKS zone (Brussels) — the same clock the Week grid positions appointments
    in — NOT the viewer's browser zone. That keeps the time-of-day stable: a
    Brussels 15:00 absence sits at the 15:00 row for everyone, instead of
    sliding to 22:00 (off the 07:00–21:00 grid) for a viewer in Manila.
    (Which day COLUMN a band lands in is still the grid's naive local date —
    the same convention full-day chips and appointments already use — so a
    near-midnight cross-zone edge can still nudge a band by a day; acceptable
    for the current EU/PH roster and consistent with the rest of the grid.) */
export function offForUserOnDate(
  userId: string,
  dateKey: string,
): { full: boolean; partials: { startMin: number; endMin: number }[] } {
  const abs = getOperatorAbsence(userId);
  const full = abs.dates.includes(dateKey);
  const partials: { startMin: number; endMin: number }[] = [];
  if (!full) {
    for (const iv of abs.intervals) {
      const s = zonedParts(iv.start, BOOKS_TZ);
      const e = zonedParts(iv.end, BOOKS_TZ);
      /* Intersects the books-zone day `dateKey`? (ymd strings sort
         chronologically.) Clamp to the day: a part running in from an earlier
         day starts at 00:00; one running out to a later day ends at 24:00. */
      if (dateKey < s.ymd || dateKey > e.ymd) continue;
      const startMin = s.ymd === dateKey ? s.hour * 60 + s.minute : 0;
      const endMin = e.ymd === dateKey ? e.hour * 60 + e.minute : 24 * 60;
      if (endMin > startMin) partials.push({ startMin, endMin });
    }
  }
  return { full, partials };
}

/** Is this operator off RIGHT NOW? The point-in-time question both the Inbox
    cover-suggestion and any "can they take this now" check ask — distinct from
    `offForUserOnDate` (a whole day) and `appointmentOwnerOff` (a future slot).

    True when the person has a full-day Hol-Abs absence for TODAY (the books-zone
    date, so "today" is the same calendar day the Week grid uses), OR a partial
    absence interval that contains `nowMs`. Partial intervals are absolute
    instants, so the current-moment test is exact and timezone-proof; the
    full-day test is a books-zone date-string match, consistent with the rest of
    the overlay. Nobody matched in the feed → never off. Reuses the shared
    absence cache — no new availability model (brief second-cover-routing §2.3). */
export function isOperatorOffNow(
  userId: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!userId) return false;
  const abs = getOperatorAbsence(userId);
  const today = zonedParts(nowMs, BOOKS_TZ).ymd;
  if (abs.dates.includes(today)) return true;
  return abs.intervals.some((iv) => nowMs >= iv.start && nowMs < iv.end);
}

/** Appointment "HH:MM" → minutes-from-local-midnight. */
export function parseTimeMin(t: string): number {
  const [h, m] = t.split(":").map((v) => parseInt(v, 10));
  return (h || 0) * 60 + (m || 0);
}

/** Appointment duration string → minutes. "30" → 30, "1h" → 60, "1h30" not
    used by the seed; falls back to 30 when unparseable (mirrors the Week grid). */
export function parseDurationMin(d: string): number {
  const num = parseInt(d, 10);
  if (Number.isFinite(num)) {
    if (d.includes("h")) return num * 60;
    return num;
  }
  return 30;
}

/** Does THIS appointment need cover — i.e. is its assigned owner absent during
    the appointment's own time window on its day? A full-day Hol-Abs absence
    always counts; a partial absence (half day / leaving early) counts ONLY when
    it overlaps `[apptStart, apptEnd)` — so a 17:00 "leaving early" does NOT flag
    a 10:00 meeting (the precision the brief's "off that day" wording glosses
    over). Unowned appointments never need cover — there's no one assigned to be
    off (an unassigned booking is the Inbox "needs owner" case, not "needs
    cover"). Returns the clash kind for the tooltip, or null when the owner is
    free. Soft signal only — the caller shows a glance, never a block.

    TIMEZONE — the partial-overlap test is GRID-CLOCK, not real-instant: the
    appointment's naive wall-clock minutes are compared against the absence's
    BOOKS_TZ (Brussels) minutes from `offForUserOnDate`. That's the SAME
    projection the Week grid uses to position both blocks and "off" bands, so
    the ⚠ matches what the grid shows. For a cross-zone appointment (a.tz ≠
    Brussels, e.g. a Manila/NY call) overlapped by a PARTIAL absence this is the
    grid overlap, not a guaranteed real-instant overlap, and can mis-flag;
    full-day absences are date-label based (also the grid's convention). Accepted
    for the current EU/PH roster + consistent with `offForUserOnDate`'s note
    above — a real fix moves the whole Week grid + this signal onto one
    tz-aware projection together, as a separate scoped change. */
export function appointmentOwnerOff(
  ownerId: string | null | undefined,
  dateKey: string,
  time: string,
  duration: string,
): "full" | "partial" | null {
  if (!ownerId) return null;
  const off = offForUserOnDate(ownerId, dateKey);
  if (off.full) return "full";
  if (off.partials.length === 0) return null;
  const start = parseTimeMin(time);
  const end = start + parseDurationMin(duration);
  for (const iv of off.partials) {
    if (iv.startMin < end && iv.endMin > start) return "partial";
  }
  return null;
}

/** Who on the team is off on a given local day — drives the Week-grid bands.
    Full-day people become all-day chips; partial people feed the merged timed
    bands. Operators with no Hol-Abs match simply never appear. */
export function teamOffOnDate(
  users: User[],
  dateKey: string,
): { full: { id: string; name: string }[]; partial: PartialOff[] } {
  const full: { id: string; name: string }[] = [];
  const partial: PartialOff[] = [];
  for (const u of users) {
    const off = offForUserOnDate(u.id, dateKey);
    if (off.full) {
      full.push({ id: u.id, name: firstName(u.name) });
    } else if (off.partials.length) {
      for (const p of off.partials) {
        partial.push({ id: u.id, name: firstName(u.name), startMin: p.startMin, endMin: p.endMin });
      }
    }
  }
  return { full, partial };
}

/** Collapse overlapping partial-off slots into single labelled bands so the
    timed grid shows "2 off — Jun, Asma" instead of two grey blocks fighting for
    the same pixels (Codex spar fold-in). Names are de-duplicated + ordered. */
export function mergePartialBands(partials: PartialOff[]): OffBand[] {
  if (partials.length === 0) return [];
  const sorted = [...partials].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  /* Track contributors by id, not display name: the same person's two intervals
     must not double-count, and two DIFFERENT people who share a first name must
     both still show (id-keyed, so the count stays honest). */
  const bands: { startMin: number; endMin: number; people: { id: string; name: string }[] }[] = [];
  for (const p of sorted) {
    const last = bands[bands.length - 1];
    /* Strict overlap only — bands that merely ABUT (one ends exactly where the
       next starts) stay separate: they sit on different rows, and merging them
       would falsely claim both people are off the whole combined span. */
    if (last && p.startMin < last.endMin) {
      last.endMin = Math.max(last.endMin, p.endMin);
      if (!last.people.some((x) => x.id === p.id)) last.people.push({ id: p.id, name: p.name });
    } else {
      bands.push({ startMin: p.startMin, endMin: p.endMin, people: [{ id: p.id, name: p.name }] });
    }
  }
  return bands.map((b) => ({ startMin: b.startMin, endMin: b.endMin, names: b.people.map((x) => x.name) }));
}

/** Booking-warning input: who, among the people this booking plausibly concerns,
    is off the chosen day. The checked set is the appointment's assigned OWNER ∪
    the current booker — so a booking owned by Asma warns when Asma is off, and
    "I'm off that day" warns even on an unassigned internal booking. The chosen
    entity's scoped operators are only a BACKSTOP: they're checked while the
    appointment is still UNASSIGNED (no owner), preserving the interim "someone
    on the OJ team is off" signal until an owner is picked. Once an owner exists
    the warning sharpens to that owner, so an unrelated entity teammate being off
    no longer cries wolf. Ownership is a distinct truth from the ghost-overlay
    subject key (brief Codex refinement #1). Soft + overrideable: the caller
    shows it as a notice, never a block. Returns null when nobody's off. */
export function bookingAbsenceWarning(
  users: User[],
  entity: Entity | null | undefined,
  ownerId: string | null | undefined,
  currentUserId: string | undefined,
  dateKey: string,
): { full: string[]; partial: string[] } | null {
  const relevant = users.filter(
    (u) =>
      u.id === currentUserId ||
      u.id === ownerId ||
      /* Entity scope is a backstop only — checked while the appointment has
         no owner yet; an assigned owner makes the warning precise. */
      (!ownerId && !!entity && u.entityScope.includes(entity)),
  );
  const full: string[] = [];
  const partial: string[] = [];
  for (const u of relevant) {
    const off = offForUserOnDate(u.id, dateKey);
    if (off.full) full.push(firstName(u.name));
    else if (off.partials.length) partial.push(firstName(u.name));
  }
  if (full.length === 0 && partial.length === 0) return null;
  return { full, partial };
}

/** Human "synced 3m ago" / "just now" / "not synced yet" for the freshness tag
    + every band's tooltip. */
export function relativeSync(ts: number | null): string {
  if (!ts) return "not synced yet";
  const diff = Date.now() - ts;
  if (diff < 45_000) return "synced just now";
  const mins = Math.round(diff / 60_000);
  if (mins < 60) return `synced ${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `synced ${hrs}h ago`;
  return `synced ${Math.round(hrs / 24)}d ago`;
}

/** Visible freshness of the whole feed for the Week-grid tag. `configured`
    false = no team link set → show nothing. `stale` (error, or no sync for
    >30 min = 6 missed 5-min refreshes) flips the tag amber so a frozen feed
    can't quietly masquerade as current. */
export function holAbsFreshness(): { configured: boolean; stale: boolean; label: string } {
  const s = getHolAbsStatus();
  if (s.state === "off") return { configured: false, stale: false, label: "" };
  if (s.state === "error") {
    return { configured: true, stale: true, label: "Hol-Abs · sync issue" };
  }
  const stale = !!s.lastSyncedAt && Date.now() - s.lastSyncedAt > 30 * 60 * 1000;
  return { configured: true, stale, label: `Hol-Abs · ${relativeSync(s.lastSyncedAt)}` };
}
