/* ═══ Overdue clock — working-time engine ═══
   The inbox red "reply overdue" flag used to be a flat wall-clock count
   (16h on Date.now()). It now counts only the responsible person's actually-
   AVAILABLE working time: their open hours, in their timezone, skipping
   weekends, public holidays and vacations. So a Friday-evening message doesn't
   read overdue on Saturday, and a teammate on a public holiday isn't "late."

   Calendar resolution (see resolveWorkCalendar in InboxV2):
   - thread assigned to a person → that person's country calendar
   - unassigned → the conversation's entity working-calendar (fallback)

   The live "Hol-Abs" Apple-calendar absences plug in here: a person's full-day
   absences (sick day / day off) ride in as extra `holidays`, and partial-day
   ones (half day / leaving early) ride in as `closedIntervals` (absolute ms
   windows) — both freeze the clock for just that person. */

import type { DayOfWeek, DayHours, Holiday, Vacation } from "@/data/working-calendars";

export type WorkCalendar = {
  timezone: string;
  hours: Record<DayOfWeek, DayHours>;
  holidays: Holiday[];
  vacations?: Vacation[];
  /** Absolute ms windows the person is closed for — used by the live Hol-Abs
      feed to subtract partial-day absences (half day, leaving early) precisely. */
  closedIntervals?: { start: number; end: number }[];
};

const WEEKDAY_KEY: Record<string, DayOfWeek> = {
  Sun: "sun", Mon: "mon", Tue: "tue", Wed: "wed", Thu: "thu", Fri: "fri", Sat: "sat",
};

/* Local wall-clock parts for an instant in a given timezone. One Intl format
   call; no Date math that could drift across DST. */
function partsInZone(ms: number, timeZone: string): { ymd: string; dow: DayOfWeek; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
    weekday: "short",
  }).formatToParts(ms);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0; // some engines emit "24" at midnight
  return {
    ymd: `${get("year")}-${get("month")}-${get("day")}`,
    dow: WEEKDAY_KEY[get("weekday")] ?? "mon",
    minutes: hour * 60 + Number(get("minute")),
  };
}

function inVacation(ymd: string, vacations?: Vacation[]): boolean {
  if (!vacations?.length) return false;
  return vacations.some((v) => ymd >= v.start && ymd <= v.end);
}

/* Is this instant inside the person's open working time? Closed = weekend / a
   non-working day / a public holiday / a vacation / outside the day's hours. */
export function isOpenAt(ms: number, cal: WorkCalendar): boolean {
  const { ymd, dow, minutes } = partsInZone(ms, cal.timezone);
  const day = cal.hours[dow];
  if (!day?.open) return false;
  if (cal.holidays.some((h) => h.date === ymd)) return false;
  if (inVacation(ymd, cal.vacations)) return false;
  if (cal.closedIntervals?.some((iv) => ms >= iv.start && ms < iv.end)) return false;
  const from = toMinutes(day.from ?? "09:00");
  const to = toMinutes(day.to ?? "17:00");
  return minutes >= from && minutes < to;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

const STEP_MS = 30 * 60 * 1000; // 30-min granularity — plenty for an overdue boolean
const MAX_LOOKBACK_MS = 60 * 24 * 60 * 60 * 1000; // 60 days; older + awaiting reply is overdue, full stop

/* Working minutes elapsed between `sinceMs` and `nowMs` under `cal`, capped:
   stops early once `capMinutes` is reached (the only caller needs a threshold
   test, so we never walk further than we must). */
export function workingMinutesElapsed(
  sinceMs: number,
  nowMs: number,
  cal: WorkCalendar,
  capMinutes: number,
): number {
  if (nowMs <= sinceMs) return 0;
  // Anything older than the lookback cap that's still awaiting a reply is, by
  // definition, way past any sane SLA — treat as fully met without walking weeks.
  const start = Math.max(sinceMs, nowMs - MAX_LOOKBACK_MS);
  if (start > sinceMs) return capMinutes; // overflowed the cap window → overdue
  let acc = 0;
  for (let t = start; t < nowMs && acc < capMinutes; t += STEP_MS) {
    if (isOpenAt(t, cal)) acc += STEP_MS / 60000;
  }
  return acc;
}

/* The headline test: has the person had `slaMinutes` of available working time
   since the customer's message, and are they not currently away? */
export function isOverdueWorking(
  sinceMs: number,
  nowMs: number,
  cal: WorkCalendar,
  slaMinutes: number,
): boolean {
  return workingMinutesElapsed(sinceMs, nowMs, cal, slaMinutes) >= slaMinutes;
}

/* "Away today" = the person's whole current day is closed (weekend / public
   holiday / vacation) — the trigger for the "needs cover" reassign signal. NOT
   merely after-hours tonight (they're back in the morning). */
export function isAwayToday(nowMs: number, cal: WorkCalendar): boolean {
  const { ymd, dow } = partsInZone(nowMs, cal.timezone);
  if (!cal.hours[dow]?.open) return true;
  if (cal.holidays.some((h) => h.date === ymd)) return true;
  if (inVacation(ymd, cal.vacations)) return true;
  return false;
}
