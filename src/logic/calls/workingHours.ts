/* ═══ workingHours — pure availability resolver ════════════════════════════════
   No I/O. Tests welcome. Consumed by availabilityResolver.ts which wraps the
   DB fetch; consumed directly in unit tests with fake data.

   All time comparisons are done in the operator's declared IANA timezone
   (WorkingHours.timezone). We parse "HH:MM" start/end as local time on the
   given date, then check whether `now` falls within that window.

   KNOWN LIMITATION: this does NOT account for DST transitions within a window
   (e.g. if a call arrives at exactly the moment clocks change). That edge case
   is negligible for a call-routing gate; the hol-abs absence check covers
   planned holidays anyway. */

import type { WorkingHours, WorkingHoursSlot } from "@/data/working-hours";

export { DEFAULT_WORKING_HOURS } from "@/data/working-hours";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
type DayKey = (typeof DAYS)[number];

/** Parse "HH:MM" into { h, m }. Returns null for malformed input. */
function parseHHMM(s: string): { h: number; m: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return { h, m: min };
}

/** Total minutes since midnight for a "HH:MM" string. */
function toMinutes(s: string): number | null {
  const p = parseHHMM(s);
  return p ? p.h * 60 + p.m : null;
}

/** Current local time in an IANA timezone as { dayKey, minutesSinceMidnight }. */
function localTimeIn(timezone: string, now: Date): { day: DayKey; minutes: number } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    }).formatToParts(now);
    const wd = parts.find((p) => p.type === "weekday")?.value?.toLowerCase().slice(0, 3);
    const hr = parts.find((p) => p.type === "hour")?.value;
    const mn = parts.find((p) => p.type === "minute")?.value;
    if (!wd || !hr || !mn) return null;
    // Intl weekday "short" gives "Sun", "Mon" etc — lowercase+slice = "sun","mon"…
    const day = wd as DayKey;
    const minutes = Number(hr) * 60 + Number(mn);
    return { day, minutes };
  } catch {
    return null;
  }
}

/** True when `now` falls within the operator's working hours for that day.
 *  @param hours  WorkingHours (or null/undefined → defaults to Mon–Fri 09–18 Brussels)
 *  @param now    The moment to test — defaults to the current time
 */
export function isWithinWorkingHours(
  hours: WorkingHours | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!hours) {
    // No schedule set — default: Mon–Fri 09:00–18:00 Europe/Brussels
    const local = localTimeIn("Europe/Brussels", now);
    if (!local) return true; // can't resolve → assume available (fail-open)
    if (local.day === "sat" || local.day === "sun") return false;
    return local.minutes >= 9 * 60 && local.minutes < 18 * 60;
  }

  const local = localTimeIn(hours.timezone, now);
  if (!local) return true; // can't resolve timezone → fail-open

  const slot: WorkingHoursSlot | null = hours[local.day];
  if (!slot) return false; // day marked off

  const start = toMinutes(slot.start);
  const end = toMinutes(slot.end);
  if (start === null || end === null) return true; // malformed slot → fail-open

  return local.minutes >= start && local.minutes < end;
}

/** Describe availability status for display. */
export function availabilityLabel(
  hours: WorkingHours | null | undefined,
  now: Date = new Date(),
): "available" | "after-hours" | "day-off" {
  if (!hours) return isWithinWorkingHours(null, now) ? "available" : "after-hours";
  const local = localTimeIn(hours.timezone, now);
  if (!local) return "available";
  const slot: WorkingHoursSlot | null = hours[local.day];
  if (!slot) return "day-off";
  return isWithinWorkingHours(hours, now) ? "available" : "after-hours";
}
