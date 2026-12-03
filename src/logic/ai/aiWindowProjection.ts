/* When does the Claude plan window run out — the honest projection.
 *
 * Why this is not a threshold (brief `ai-usage-visibility.md` §3, Sol spar
 * fold-in): the 7-day window can sit at 95% for DAYS with nothing being spent,
 * so an app-wide warning built on the percentage alone parks itself on screen
 * for days and trains everyone to ignore it — which is the one thing an alarm
 * must never do. And the reading is success-fed: it stops refreshing exactly
 * when the plan starts rejecting, so a stale snapshot is at its most misleading
 * precisely at the ceiling.
 *
 * So the app-wide warning needs BOTH halves and refuses without either: a FRESH
 * reading, and a worker-measured burn rate that actually crosses the ceiling
 * before the window resets. Everything here returns null rather than guessing —
 * a wrong "empty in 3 hours" is worse than no line at all.
 *
 * Pure + dependency-free (no React, no client imports) so it unit-tests
 * directly and the same rules drive the strip, the settings pill and the
 * Cockpit alert without any of them re-deriving it slightly differently.
 */

/** Worker-written burn rate for one 7-day bucket. `fromReset` pins it to the
 *  window it was measured in — see the reset-boundary guard below. */
export type WindowSlope = {
  fractionPerHour: number | null;
  computedAt: string | null;
  fromReset: string | null;
} | null;

/** One plan row's 7-day bucket, as the billing payload carries it. */
export type WindowBucket = {
  planLabel: string;
  d7Utilization: number | null;
  d7ResetIso: string | null;
  d7Slope: WindowSlope;
  updatedAtIso: string | null;
};

export type WindowPreWarning = {
  /** What to call this window in the copy. */
  bucketLabel: string;
  /** Whole percent, for display. */
  pct: number;
  resetIso: string;
  emptyAtIso: string;
};

export type WindowPill = {
  bucketLabel: string;
  pct: number;
  resetIso: string | null;
};

/** A reading older than this is history, not the live level. Deliberately
 *  tighter than the wallet card's 15-minute staleness: this one gates an
 *  app-wide alarm, and the worker stamps every ~30s while it is working. */
export const READING_FRESH_MS = 5 * 60_000;

/** The app-wide pre-warning holds only above this. It is the CLEAR condition
 *  as much as the entry one: a window that drops back under 85 (a reset, a
 *  correction) takes the strip down with it. */
export const PRE_WARNING_MIN_UTILIZATION = 0.85;

/** The quiet tier: the settings pill + the Cockpit alert entry. */
export const PILL_UTILIZATION = 0.9;
export const PILL_URGENT_UTILIZATION = 0.95;

function ms(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/** Two reset markers are the same window even when one arrived as ISO 'Z' and
 *  the other round-tripped through Postgres as '+00:00' — compare instants. */
function sameInstant(a: string | null | undefined, b: string | null | undefined): boolean {
  const ta = ms(a);
  const tb = ms(b);
  return ta !== null && tb !== null && ta === tb;
}

/** Parse a stored d7_slope, refusing anything malformed. A half-read slope
 *  would drive a confident wrong "empty before…". */
export function asWindowSlope(v: unknown): WindowSlope {
  if (!v || typeof v !== "object") return null;
  const o = v as { fraction_per_hour?: unknown; computed_at?: unknown; from_reset?: unknown };
  const rate = typeof o.fraction_per_hour === "number" ? o.fraction_per_hour : Number(o.fraction_per_hour);
  if (!Number.isFinite(rate)) return null;
  return {
    fractionPerHour: rate,
    computedAt: typeof o.computed_at === "string" ? o.computed_at : null,
    fromReset: typeof o.from_reset === "string" ? o.from_reset : null,
  };
}

/** Is this reading recent enough to raise an app-wide alarm on? A stamp in the
 *  FUTURE is not fresh — it is a clock disagreeing with itself, and treating it
 *  as the most current reading there is would be the worst possible reading of
 *  a broken signal. */
export function isReadingFresh(updatedAtIso: string | null | undefined, now: number = Date.now()): boolean {
  const t = ms(updatedAtIso);
  if (t === null) return false;
  const age = now - t;
  return age >= 0 && age < READING_FRESH_MS;
}

/** "Sat 14:00" — the reset moment as every AI surface prints it. Shared so the
 *  strip, the pill and the Cockpit entry can never disagree about the same
 *  instant. Weekday + time only: no decimal separator is involved, and a full
 *  date is more than a deadline inside a week needs. */
export function formatResetMoment(iso: string | null | undefined): string {
  const t = ms(iso);
  if (t === null) return "";
  return new Date(t).toLocaleString(undefined, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** The plan's own name when it adds information; otherwise name the window.
 *  "subscription" / "api" are placeholder stamps, not plan names. */
export function bucketWindowLabel(planLabel: string | null | undefined): string {
  const p = (planLabel ?? "").trim();
  if (!p) return "7-day";
  const lower = p.toLowerCase();
  return lower === "subscription" || lower === "api" ? "7-day" : p;
}

/**
 * When this window empties at the measured pace — or null, which is the answer
 * far more often than not. Null whenever any of these hold:
 *
 *  · no reading, or the window is already full (that is the ceiling, already
 *    its own red state — not something still to warn about),
 *  · no slope, or a flat/falling one: the burn has STALLED, which is exactly
 *    the "95% for days" case this whole module exists to stay quiet through,
 *  · the slope was measured in a DIFFERENT window than the one we are asking
 *    about — a reading before a reset and one after it describe different
 *    windows, and subtracting across that boundary invents a burn,
 *  · the reset has already passed, or the projection lands at/after it: the
 *    window refills first, so nothing is about to run out.
 *
 * `readingAtIso` is when the utilization was actually MEASURED — the projection
 * runs from there, not from now, because that is the instant the number
 * describes. (Freshness keeps the two within five minutes anyway; using the
 * reading's own stamp is simply what the figure means.)
 */
export function projectEmptyAt(
  utilization: number | null,
  slope: WindowSlope,
  resetIso: string | null,
  now: number = Date.now(),
  readingAtIso: string | null = null,
): string | null {
  if (utilization === null || !Number.isFinite(utilization) || utilization >= 1) return null;

  const rate = slope?.fractionPerHour ?? null;
  if (rate === null || !Number.isFinite(rate) || rate <= 0) return null;

  const resetMs = ms(resetIso);
  if (resetMs === null || resetMs <= now) return null;

  // The reset-boundary guard. An unstamped slope (older worker) is not trusted
  // across windows either — we only project when we can prove the same window.
  if (!sameInstant(slope?.fromReset, resetIso)) return null;

  const fromMs = ms(readingAtIso) ?? now;
  const emptyAtMs = fromMs + ((1 - utilization) / rate) * 3_600_000;
  if (!Number.isFinite(emptyAtMs) || emptyAtMs >= resetMs) return null;
  return new Date(emptyAtMs).toISOString();
}

/**
 * The app-wide pre-warning, or null. Requires a fresh reading, a window at or
 * above 85%, and a projection that actually crosses before the reset. When two
 * windows qualify, the TIGHTEST one wins — one strip, one deadline.
 *
 * 5-hour buckets are structurally absent here: they refill within the day, and
 * an alarm for something that heals itself before anyone can act is noise.
 */
export function deriveWindowPreWarning(
  buckets: WindowBucket[] | null | undefined,
  now: number = Date.now(),
): WindowPreWarning | null {
  let best: WindowPreWarning | null = null;
  for (const b of buckets ?? []) {
    if (!isReadingFresh(b.updatedAtIso, now)) continue;
    const u = b.d7Utilization;
    if (u === null || !Number.isFinite(u) || u < PRE_WARNING_MIN_UTILIZATION) continue;
    const emptyAtIso = projectEmptyAt(u, b.d7Slope, b.d7ResetIso, now, b.updatedAtIso);
    if (!emptyAtIso || !b.d7ResetIso) continue;
    const candidate: WindowPreWarning = {
      bucketLabel: bucketWindowLabel(b.planLabel),
      pct: Math.round(u * 100),
      resetIso: b.d7ResetIso,
      emptyAtIso,
    };
    if (!best || Date.parse(candidate.emptyAtIso) < Date.parse(best.emptyAtIso)) best = candidate;
  }
  return best;
}

/**
 * The quiet tier — the settings pill and the Cockpit alert entry: any FRESH
 * 7-day bucket at or above 90%. No slope needed, because this tier only states
 * a fact ("the window is 94% used"), it does not predict anything. The fullest
 * window wins.
 */
export function deriveWindowPill(
  buckets: WindowBucket[] | null | undefined,
  now: number = Date.now(),
): WindowPill | null {
  let best: WindowPill | null = null;
  for (const b of buckets ?? []) {
    if (!isReadingFresh(b.updatedAtIso, now)) continue;
    const u = b.d7Utilization;
    if (u === null || !Number.isFinite(u) || u < PILL_UTILIZATION) continue;
    const candidate: WindowPill = {
      bucketLabel: bucketWindowLabel(b.planLabel),
      pct: Math.round(u * 100),
      resetIso: b.d7ResetIso,
    };
    if (!best || candidate.pct > best.pct) best = candidate;
  }
  return best;
}
