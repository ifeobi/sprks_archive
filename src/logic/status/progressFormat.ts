/* Shared progress formatting + freshness helpers for every background-job
 * surface (Background AI, System status, the import activity pill).
 *
 * Extracted from BackgroundAiTab 2026-07-18 so the ETA / rate / "is this
 * actually moving?" maths has ONE implementation. Two surfaces quoting
 * different numbers for the same drain is the kind of drift that makes the
 * whole status story untrustworthy.
 *
 * The freshness rule is the honest core: a job is only "working" when we have
 * evidence it wrote recently. Incomplete-and-silent is STALLED, never
 * "working" — otherwise a drain that died at 42% claims to be busy forever.
 */

/** Wrote within this window → genuinely active. The enrichment scan commits
 *  in batches every few minutes, so a short window would flash "idle" while
 *  work is really in flight. */
export const ACTIVE_MS = 12 * 60 * 1000;

/** The one-time import drain writes after every batch; if it has gone quiet
 *  for longer than this it is stalled, not working. Deliberately wider than
 *  ACTIVE_MS — a big attachment batch can take a while between writes. */
export const IMPORT_STALE_MS = 15 * 60 * 1000;

/** Human "time left" from a seconds estimate. Empty string when unknowable —
 *  callers render nothing rather than a fake "0 min". */
export function humanEta(sec: number | null): string {
  if (sec == null || !isFinite(sec) || sec <= 0) return "";
  if (sec < 60) return "under a minute left";
  const m = Math.round(sec / 60);
  if (m < 60) return `~${m} min left`;
  const h = m / 60;
  if (h < 48) {
    const hh = Math.floor(h);
    const mm = Math.round((h - hh) * 60);
    return mm ? `~${hh}h ${mm}m left` : `~${hh}h left`;
  }
  return `~${Math.round(h / 24)} days left`;
}

/** Compact "time left" for a dense row — "~4m" / "~2h" / "~3d". */
export function shortEta(sec: number | null): string {
  if (sec == null || !isFinite(sec) || sec <= 0) return "";
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return `~${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `~${h}h`;
  return `~${Math.round(h / 24)}d`;
}

export function humanRate(perSec: number): string {
  if (perSec <= 0) return "";
  const perMin = perSec * 60;
  if (perMin >= 1) return `~${Math.round(perMin)}/min`;
  const perHour = perSec * 3600;
  return `~${Math.max(1, Math.round(perHour))}/hour`;
}

/** Did this signal write inside `windowMs`? Absent timestamp → false (we do
 *  not assume liveness we cannot prove). */
export function isFresh(at: string | null, now: number, windowMs = ACTIVE_MS): boolean {
  if (!at) return false;
  const t = Date.parse(at);
  return !isNaN(t) && now - t < windowMs;
}

/** Back-compat alias for the original BackgroundAiTab helper name. */
export const isActive = isFresh;

/** Minutes since a timestamp, or null when it can't be parsed. */
export function minutesSince(at: string | null, now: number): number | null {
  if (!at) return null;
  const t = Date.parse(at);
  if (isNaN(t)) return null;
  return Math.max(0, Math.round((now - t) / 60000));
}

/** "4 min ago" / "2 h ago" / "3 days ago" — for last-run captions. */
export function agoLabel(at: string | null, now: number): string {
  const m = minutesSince(at, now);
  if (m == null) return "unknown";
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** Compact "5m ago" / "2h ago" / "3d ago". The short sibling of agoLabel —
 *  AgentControlTab and AiHomeTab each carried a byte-identical private copy of
 *  this (audit 2026-07-19, finding 5); this is the one implementation.
 *  Pass `now` to keep the caller render-pure; it defaults for drop-in use. */
export function agoShort(iso: string | null, now: number = Date.now()): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (isNaN(t)) return "—";
  const m = Math.round((now - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 60 / 24)}d ago`;
}

/** Percent from raw counts, clamped, never NaN. Returns null when there is no
 *  total to divide by — callers show "—", not a fake 0%.
 *
 *  FLOORS rather than rounds, so 100% means DONE and nothing else. Rounding
 *  made a job with 183 messages still to go display "100 %" while its pill was
 *  still on screen — it read as stuck rather than nearly-finished (Ben, 2026-07-19:
 *  "why do i stil see it?"). Flooring can understate by a hair; overstating
 *  completion is the one thing this page must never do. */
export function pctOf(done: number, total: number): number | null {
  if (!total || total <= 0) return null;
  if (done >= total) return 100;
  return Math.min(99, Math.max(0, Math.floor((done / total) * 100)));
}
