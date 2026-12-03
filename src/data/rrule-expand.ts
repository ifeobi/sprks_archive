/* ═══ Client-side RRULE expansion — the fallback for iCloud CalDAV ═══

   iCloud's CalDAV server is documented as INCONSISTENT about honouring the
   <C:expand> REPORT element: the same recurring event can come back expanded
   into per-occurrence VEVENTs on one request and as a bare RRULE master on the
   next (and historically it has rejected the expanded query outright). The IN
   pull asks for server-side expansion (`expand:true`); when iCloud ignores or
   rejects it, this module expands the recurrence here instead, so a weekly
   standup still lands on every week of the Week grid rather than only its
   original series date.

   Scope = what a real personal / work calendar actually emits:
   - FREQ DAILY / WEEKLY / MONTHLY / YEARLY
   - INTERVAL, COUNT, UNTIL
   - WEEKLY BYDAY (multi-day, e.g. MO,WE,FR)
   - MONTHLY BYDAY with an ordinal (3TH = 3rd Thursday, -1FR = last Friday) and
     plain MONTHLY (the DTSTART day-of-month, short months skipped per RFC 5545)
   - EXDATE exclusions + RECURRENCE-ID overrides (the overridden instance is
     dropped from the master so the standalone override VEVENT is the only copy)

   DST-safe: occurrences step in the event's OWN local wall-clock — the calendar
   date is advanced with cheap UTC date math, then the fixed wall-clock time is
   re-anchored to the zone via zonedToMs — so 10:00 Brussels stays 10:00 across
   the March/October transitions instead of drifting an hour. Only occurrences
   inside the pull window pay the Intl conversion cost; the stepping itself is
   integer arithmetic, so a decade-old daily series is still cheap. */

import { zonedParts, zonedToMs } from "@/lib/time/zone";

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

/** One BYDAY token: `day` is 0=Sun..6=Sat; `ord` is the ordinal (3 = "3rd",
    -1 = "last") or 0 when the token had no ordinal (plain weekday). */
export type ByDay = { ord: number; day: number };

export type RRule = {
  freq: Freq;
  interval: number;
  count?: number;
  /** UNTIL as epoch ms (inclusive). */
  untilMs?: number;
  byDay?: ByDay[];
};

const WD: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const DAY_MS = 86_400_000;

/* ── parse one RRULE value (the text after "RRULE:") ─────────────────── */
export function parseRRule(raw: string): RRule | null {
  const parts: Record<string, string> = {};
  for (const seg of raw.trim().split(";")) {
    const eq = seg.indexOf("=");
    if (eq === -1) continue;
    parts[seg.slice(0, eq).trim().toUpperCase()] = seg.slice(eq + 1).trim();
  }
  const freq = parts.FREQ?.toUpperCase();
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return null;

  const interval = Math.max(1, parseInt(parts.INTERVAL ?? "1", 10) || 1);
  const rule: RRule = { freq, interval };

  if (parts.COUNT) {
    const c = parseInt(parts.COUNT, 10);
    if (c > 0) rule.count = c;
  }
  if (parts.UNTIL) {
    const u = parseUntilMs(parts.UNTIL);
    if (u != null) rule.untilMs = u;
  }
  if (parts.BYDAY) {
    const byDay: ByDay[] = [];
    for (const tok of parts.BYDAY.split(",")) {
      const m = tok.trim().toUpperCase().match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
      if (!m) continue;
      byDay.push({ ord: m[1] ? parseInt(m[1], 10) : 0, day: WD[m[2]] });
    }
    if (byDay.length) rule.byDay = byDay;
  }
  return rule;
}

/** UNTIL is usually a UTC stamp (…Z) but may be date-only or floating. Returns
    epoch ms (date-only → end of that UTC day so the whole final day counts). */
function parseUntilMs(v: string): number | null {
  const dt = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
  if (dt) {
    const [, y, mo, d, h, mi, s] = dt;
    return Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  }
  const date = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (date) {
    const [, y, mo, d] = date;
    return Date.UTC(+y, +mo - 1, +d, 23, 59, 59);
  }
  return null;
}

/* ── the master event, in the shape the expander needs ───────────────── */
export type RecurMaster = {
  /** Wall-clock of DTSTART in `tz` (month 1-based). For all-day, time is 0. */
  y: number; mo: number; d: number; h: number; mi: number; s: number;
  /** IANA zone of DTSTART; "UTC" for Z / floating values. */
  tz: string;
  allDay: boolean;
  /** Event length in ms (timed). */
  durationMs: number;
  /** Event length in whole days (all-day, ≥1). */
  durationDays: number;
};

export type Occurrence = {
  /** timed → epoch ms; all-day → "YYYY-MM-DD". */
  start: number | string;
  end: number | string;
};

const keyOf = (y: number, mo: number, d: number) => y * 10000 + mo * 100 + d;
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, mo: number, d: number) => `${y}-${pad(mo)}-${pad(d)}`;

/** Last day of a (1-based) month. */
function daysInMonth(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/**
 * Expand a recurring master into the occurrences whose [start,end) overlap
 * [windowStartMs, windowEndMs). Pure + deterministic.
 *
 * Stop rule (uniform across FREQ): step candidate dates forward from DTSTART;
 * break once a candidate is past the window's far edge — dates only increase,
 * so nothing later can overlap. `emit()` is the single gate: it enforces COUNT
 * (counted pre-EXDATE per RFC 5545), UNTIL, EXDATE / RECURRENCE-ID drops, and
 * the precise window overlap, and returns false to end the series early.
 */
export function expandRecurrence(args: {
  master: RecurMaster;
  rule: RRule;
  windowStartMs: number;
  windowEndMs: number;
  exDateMs?: number[];
  exDateDates?: string[];
  overrideMs?: number[];
  overrideDates?: string[];
  cap?: number;
}): Occurrence[] {
  const { master, rule, windowStartMs, windowEndMs } = args;
  const { tz, allDay } = master;
  const cap = args.cap ?? 10000;

  // Window edges as date-keys in the comparison calendar (event tz for timed,
  // UTC for all-day), padded ±2 days so a near-midnight occurrence is never
  // pruned before the precise ms-overlap test runs.
  const wsp = zonedParts(windowStartMs, allDay ? "UTC" : tz);
  const wep = zonedParts(windowEndMs, allDay ? "UTC" : tz);
  const loKey = keyOf(wsp.year, wsp.month, wsp.day) - 2;
  const hiKey = keyOf(wep.year, wep.month, wep.day) + 2;

  const exMs = new Set(args.exDateMs ?? []);
  const exDates = new Set(args.exDateDates ?? []);
  const ovMs = new Set(args.overrideMs ?? []);
  const ovDates = new Set(args.overrideDates ?? []);

  const out: Occurrence[] = [];
  let produced = 0; // counts toward COUNT (pre-EXDATE, per RFC 5545)

  const emit = (y: number, mo: number, d: number): boolean => {
    if (rule.count != null && produced >= rule.count) return false;

    if (allDay) {
      const startMs = Date.UTC(y, mo - 1, d);
      if (rule.untilMs != null && startMs > rule.untilMs) return false;
      produced += 1;
      const date = ymd(y, mo, d);
      if (exDates.has(date) || ovDates.has(date)) return true;
      const endMs = startMs + master.durationDays * DAY_MS;
      if (endMs > windowStartMs && startMs < windowEndMs) {
        const ed = new Date(endMs);
        out.push({ start: date, end: ymd(ed.getUTCFullYear(), ed.getUTCMonth() + 1, ed.getUTCDate()) });
      }
      return true;
    }

    const startMs = zonedToMs(y, mo, d, master.h, master.mi, master.s, tz);
    if (rule.untilMs != null && startMs > rule.untilMs) return false;
    produced += 1;
    if (exMs.has(startMs) || ovMs.has(startMs)) return true;
    const endMs = startMs + master.durationMs;
    if (endMs > windowStartMs && startMs < windowEndMs) out.push({ start: startMs, end: endMs });
    return true;
  };

  const dtKey = keyOf(master.y, master.mo, master.d);
  const byWeekdays = rule.byDay?.map((b) => b.day) ?? [];

  if (rule.freq === "DAILY") {
    const cur = new Date(Date.UTC(master.y, master.mo - 1, master.d));
    // Fast-forward an unbounded series whose start is far before the window
    // (COUNT-bounded series must be walked from the start to count correctly).
    // The floor subtracts the event's DURATION too: a multi-day occurrence can
    // START before the window yet overlap into it, and emit()'s precise overlap
    // gate must still get the chance to keep it — so never jump past it.
    if (rule.count == null) {
      const loMs = Date.UTC(wsp.year, wsp.month - 1, wsp.day) - 2 * DAY_MS - master.durationMs;
      if (cur.getTime() < loMs) {
        const steps = Math.floor((loMs - cur.getTime()) / (rule.interval * DAY_MS));
        if (steps > 0) cur.setUTCDate(cur.getUTCDate() + steps * rule.interval);
      }
    }
    for (let i = 0; i < cap; i++) {
      const y = cur.getUTCFullYear(), mo = cur.getUTCMonth() + 1, d = cur.getUTCDate();
      if (keyOf(y, mo, d) > hiKey) break;
      if (!emit(y, mo, d)) break;
      cur.setUTCDate(cur.getUTCDate() + rule.interval);
    }
  } else if (rule.freq === "WEEKLY") {
    const days = byWeekdays.length
      ? [...new Set(byWeekdays)].sort((a, b) => a - b)
      : [new Date(Date.UTC(master.y, master.mo - 1, master.d)).getUTCDay()];
    // Anchor on the Monday (WKST=MO default) of DTSTART's week, then step in
    // interval-week blocks and fan out the BYDAY weekdays within each block.
    const anchor = new Date(Date.UTC(master.y, master.mo - 1, master.d));
    anchor.setUTCDate(anchor.getUTCDate() - ((anchor.getUTCDay() + 6) % 7));
    for (let block = 0; block < cap; block++) {
      const base = new Date(anchor);
      base.setUTCDate(base.getUTCDate() + block * 7 * rule.interval);
      if (keyOf(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate()) - 7 > hiKey) break;
      let done = false;
      for (let off = 0; off < 7; off++) {
        const day = new Date(base);
        day.setUTCDate(day.getUTCDate() + off);
        if (!days.includes(day.getUTCDay())) continue;
        const y = day.getUTCFullYear(), mo = day.getUTCMonth() + 1, d = day.getUTCDate();
        if (keyOf(y, mo, d) < dtKey) continue; // never before the series start
        if (keyOf(y, mo, d) > hiKey) { done = true; break; }
        if (!emit(y, mo, d)) { done = true; break; }
      }
      if (done) break;
    }
  } else if (rule.freq === "MONTHLY") {
    let y = master.y, mo = master.mo;
    for (let i = 0; i < cap; i++) {
      if (keyOf(y, mo, 1) > hiKey) break;
      let done = false;
      for (const d of monthlyDays(y, mo, rule, master.d)) {
        if (keyOf(y, mo, d) < dtKey) continue;
        if (!emit(y, mo, d)) { done = true; break; }
      }
      if (done) break;
      mo += rule.interval;
      while (mo > 12) { mo -= 12; y += 1; }
    }
  } else { // YEARLY
    for (let y = master.y, i = 0; i < cap; y += rule.interval, i++) {
      if (keyOf(y, 1, 1) > hiKey) break;
      if (master.d > daysInMonth(y, master.mo)) continue; // Feb 29 in a common year
      if (keyOf(y, master.mo, master.d) < dtKey) continue;
      if (!emit(y, master.mo, master.d)) break;
    }
  }

  return out;
}

/** Which day-of-month numbers a MONTHLY rule fires on in `y/mo`. */
function monthlyDays(y: number, mo: number, r: RRule, defaultDom: number): number[] {
  if (!r.byDay || !r.byDay.length) {
    return defaultDom <= daysInMonth(y, mo) ? [defaultDom] : []; // skip short months
  }
  const dim = daysInMonth(y, mo);
  const result = new Set<number>();
  for (const b of r.byDay) {
    const matches: number[] = [];
    for (let d = 1; d <= dim; d++) {
      if (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() === b.day) matches.push(d);
    }
    if (b.ord === 0) matches.forEach((d) => result.add(d));
    else if (b.ord > 0 && b.ord <= matches.length) result.add(matches[b.ord - 1]);
    else if (b.ord < 0 && -b.ord <= matches.length) result.add(matches[matches.length + b.ord]);
  }
  return [...result].sort((a, b) => a - b);
}
