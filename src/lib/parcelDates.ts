/* Parcel event dates — ONE writer + ONE parser.
   Parcel events historically carry mixed formats: seed rows DD.MM.YY,
   later writers DD.MM.YYYY (ISO-reverse), snapshot/memo en-GB DD.MM.YY.
   The old parser only matched 2-digit years, so a 4-digit event date
   parsed its year as "20" (DNA showed "Jul 202026"; memo aging broke).
   Every NEW event goes through eventDate(); the parser accepts both
   widths so legacy rows keep working. Local time, not toISOString —
   UTC conversion would stamp yesterday's date near midnight CET. */

export function eventDate(d: Date = new Date()): string {
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}.${mm}.${d.getFullYear()}`;
}

/* Same format, but in a FIXED business timezone — for SERVER-side writers
   (agent capabilities, API routes). In the browser, eventDate()'s local time
   IS the operator's time; on a UTC deployment serving Antwerp/Paris it isn't,
   and an event booked shortly after local midnight would carry yesterday's
   date. All three entities book Brussels/Paris time. en-GB formats
   DD/MM/YYYY, so a swap of the separator yields eventDate's exact shape. */
export function eventDateInTz(timeZone = "Europe/Brussels", d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
    .format(d)
    .replace(/\//g, ".");
}

/* Finds DD.MM.YY or DD.MM.YYYY anywhere in the string — memo comments
   carry "return by 15.07.26" style due dates. 2-digit years are
   2000-based. Rejects impossible dates instead of letting Date()
   silently roll them over (32.01 → Feb 1). */
export function parseDmy(s: string | undefined | null): Date | null {
  if (!s) return null;
  const m = s.match(/(\d{2})\.(\d{2})\.(\d{4}|\d{2})/);
  if (!m) return null;
  const y = m[3].length === 4 ? Number(m[3]) : 2000 + Number(m[3]);
  const mo = Number(m[2]) - 1;
  const day = Number(m[1]);
  const dt = new Date(y, mo, day);
  return dt.getFullYear() === y && dt.getMonth() === mo && dt.getDate() === day
    ? dt
    : null;
}

/* Today at local midnight — the anchor for memo aging / overdue math.
   Replaces the frozen TODAY_PARCELS constant (was pinned to 2026-05-19,
   drifting a day staler every day). */
export function todayStart(): Date {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
}

/* Month grouping key for the DNA ledger — normalized to MM.YYYY so the
   same month never splits into two groups when old (MM.YY) and new
   (MM.YYYY) event dates meet. Unparseable dates fall back to the raw
   tail so they still group deterministically. */
export function monthKeyOf(date: string): string {
  const m = date.match(/^(\d{2})\.(\d{2})\.(\d{4}|\d{2})/);
  if (!m) return date.slice(3);
  const y = m[3].length === 4 ? m[3] : `20${m[3]}`;
  return `${m[2]}.${y}`;
}
