/* ═══ Timezone primitives — DST-safe instant ↔ wall-clock, zero deps ═══
   The canonical low-level home for "what wall-clock is this instant in zone X"
   and "what instant is this wall-clock in zone X". Pure + dependency-free so it
   runs in the browser, in API routes, and in unit tests. Built on Intl — no
   Date arithmetic that drifts across a DST boundary.

   Unifies two prior private copies of the same idea:
   - src/ui/desk/overdue-clock.ts → partsInZone (kept there; inbox-tested)
   - src/data/ics-parse.ts        → zonedToMs / tzOffsetMs (now re-imports here)
   New code should import from here. */

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0=Sun … 6=Sat */
  weekday: number;
  /** "YYYY-MM-DD" wall-clock date in the zone. */
  ymd: string;
};

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

/* Wall-clock parts for an instant in a given IANA zone. One Intl format call;
   no Date math that could drift across DST. */
export function zonedParts(ms: number, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false, weekday: "short",
  }).formatToParts(ms);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0; // some engines emit "24" at midnight
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour,
    minute: Number(get("minute")),
    second: Number(get("second")),
    weekday: WEEKDAY_INDEX[get("weekday")] ?? 1,
    ymd: `${get("year")}-${get("month")}-${get("day")}`,
  };
}

/* Short UTC-offset label for a zone at a given instant, e.g. "GMT+1", "GMT+3",
   "GMT+8". Live + DST-accurate (reads the offset in effect at `ms`), so a
   Brussels operator reads "GMT+1" in winter and "GMT+2" in summer. Used by the
   Team roster's location/timezone chip. Unknown zone or an engine without
   shortOffset support → "" (caller renders just the clock). */
export function zoneShortLabel(ms: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
      hour: "2-digit",
    }).formatToParts(ms);
    const name = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
    // Some engines emit a bare "GMT" at zero offset — normalise to "GMT+0".
    return name === "GMT" ? "GMT+0" : name;
  } catch {
    return "";
  }
}

/* Offset (ms) between wall-clock-read-as-UTC and the true instant, for a given
   instant in a zone. Used to convert a zoned wall-clock to epoch ms. Unknown
   zone → 0 (treat as UTC) rather than throw. */
export function tzOffsetMs(ms: number, tz: string): number {
  try {
    const p = zonedParts(ms, tz);
    const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return asUTC - ms;
  } catch {
    return 0;
  }
}

/* A wall-clock (y, mo, d, h, mi, s) interpreted in `tz` → epoch ms. Two-pass
   offset correction so it stays exact even right on a DST transition (the
   offset at the naive guess can differ from the offset at the true instant). */
export function zonedToMs(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const off1 = tzOffsetMs(guess, tz);
  const off2 = tzOffsetMs(guess - off1, tz);
  return guess - off2;
}
