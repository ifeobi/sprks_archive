import type { NavTarget } from "@/ui/chrome/Chrome";
import type { HistoryRow } from "./humanize";
import { sectionFor } from "./humanize";

/* Map a spine row to the richest deep-link target we can; fall back to the
 * section landing (kind:"screen"). Shared by the Activity page + the per-subject
 * feeds (contact tab, object feeds) so the "Open → record" door is identical
 * everywhere. */
export function targetFor(row: HistoryRow): NavTarget {
  const t = row.tableName;
  const id = row.rowPk;
  if (id) {
    if (t === "documents") return { kind: "doc", id };
    if (t === "inquiries" || t === "leads") return { kind: "inquiry", id };
    if (t === "conversations") return { kind: "conversation", id };
    if (t === "work_orders") return { kind: "workorder", id };
    if (t === "equipment") return { kind: "equipment", id };
  }
  const navId = sectionFor(t).navId;
  return { kind: "screen", id: navId ?? "operations" };
}

/* ─── Subject scope handoff for "open the full history" ───────────────────────
 * A feed's way out must land on THAT subject's history, not on the unfiltered
 * company-wide Activity page — otherwise the reader silently swaps one record's
 * log for everyone's and cannot tell. The Activity page already supports a
 * subject scope (the pinned-scope chips); this hands the keys across the
 * navigation, which cannot carry them itself. Client-only, single-shot: the
 * page consumes it on mount and clears it, so a later manual visit is
 * unscoped. */
export type ActivityScope = {
  keys: string[];
  label: string;
  /* The feed's OWN lower bound — its cutover instant, or null when it shows
     everything the spine holds. The destination must adopt it: the action says
     "open the FULL history", and landing on a rolling 30-day window silently
     drops every older event while still calling itself full. Carried across the
     navigation because the page cannot know which feed sent the reader. */
  since: string | null;
};

/* Single-shot means single-shot. Clearing only when the Activity page mounts is
 * not enough: a navigation that never lands (the reader closes the drawer, the
 * route change is cancelled, the click loses a race) leaves the scope parked in
 * this module for the rest of the session, and the NEXT — deliberate, unscoped —
 * visit to Activity silently opens filtered to a record the reader has since
 * forgotten about. The handoff is consumed within a tick of the request in the
 * real flow, so anything older than this window was never picked up and must
 * not be applied. */
export const ACTIVITY_SCOPE_TTL_MS = 15_000;
let pendingActivityScope: (ActivityScope & { at: number }) | null = null;

export function requestActivityScope(
  keys: string[],
  label: string,
  since: string | null = null,
  now = Date.now(),
): void {
  const clean = (keys ?? []).filter(Boolean);
  pendingActivityScope = clean.length ? { keys: clean, label, since, at: now } : null;
}

export function consumeActivityScope(now = Date.now()): ActivityScope | null {
  const p = pendingActivityScope;
  pendingActivityScope = null;
  if (!p) return null;
  if (now - p.at > ACTIVITY_SCOPE_TTL_MS) return null;
  return { keys: p.keys, label: p.label, since: p.since };
}

/** The date-input value ("YYYY-MM-DD") the Activity page's custom range needs
 *  for a handed-over lower bound. Null/unparseable → "" = no lower bound at all,
 *  which is the honest reading of "this feed shows everything". The day is taken
 *  whole (never the instant), so the window can only ever be WIDER than the feed
 *  — a narrower one would hide events the feed was showing. */
export function scopeSinceToDateInput(since: string | null | undefined): string {
  if (!since) return "";
  const t = new Date(since);
  if (!Number.isFinite(t.getTime())) return "";
  return t.toISOString().slice(0, 10);
}

/* ─── The page's live subject scope ───────────────────────────────────────────
 * The keys and the words that DESCRIBE them are ONE value, never two pieces of
 * state. Held apart they drift: arriving from a feed set both, then tapping a
 * pinned chip changed the keys and left the label, so the "showing one record
 * only" banner named one person over another record's rows. Bundling them makes
 * that unrepresentable — a label can never outlive the scope it describes. */
export type PageSubjectScope = {
  /** space-joined subject keys, exactly as the reader &&-matches them */
  keys: string;
  /** what to CALL this scope on screen */
  label: string;
};

/** Tap a scope: the same one clears it, a different one replaces it whole. */
export function toggleSubjectScope(
  current: PageSubjectScope | null,
  next: PageSubjectScope,
): PageSubjectScope | null {
  return current && current.keys === next.keys ? null : next;
}
