/* ═══ Books-local day boundaries — the single source of "today / this period" ═══
   Every "today", "days until due", "this fiscal period", "overdue by N days"
   computation MUST anchor to the BOOKS timezone, not the viewer's browser. The
   old pattern — `new Date().toISOString().slice(0,10)` (UTC) or
   `(msA - msB) / 86_400_000` (raw epoch division) — silently miscounts: after
   ~22:00 CET, UTC "today" has already rolled to tomorrow, so a 23:00 cash
   entry vanishes from "today's flow"; a teammate viewing from Manila sees the
   wrong fiscal day entirely. Route every day-boundary check through here. */

import { zonedParts, zonedToMs } from "./zone";

/** The books timezone. All three SPRKS entities (BR / OJ / GD) are CET/CEST
    today, so one constant is correct. Revisit ONLY if an entity ever books
    outside the EU (then this becomes a per-entity lookup). */
export const BOOKS_TZ = "Europe/Brussels";

/** Today as "YYYY-MM-DD" in the books timezone (default) or any IANA zone. */
export function localTodayISO(tz: string = BOOKS_TZ): string {
  return zonedParts(Date.now(), tz).ymd;
}

/** Epoch ms at 00:00 of the books-local (or given-zone) calendar day that
    contains `d`. Accepts an instant (epoch ms or Date) or a "YYYY-MM-DD"
    date label. DST-safe — midnight is resolved through the zone, not by
    zeroing browser-local hours. */
export function startOfLocalDay(d: number | Date | string = Date.now(), tz: string = BOOKS_TZ): number {
  let ymd: string;
  if (typeof d === "string") {
    ymd = d.slice(0, 10);
  } else {
    const ms = typeof d === "number" ? d : d.getTime();
    ymd = zonedParts(ms, tz).ymd;
  }
  const [y, mo, day] = ymd.split("-").map(Number);
  return zonedToMs(y, mo, day, 0, 0, 0, tz);
}

/** Parse a books-style short date label ("dd.mm.yy" or "dd.mm.yyyy") to
    "YYYY-MM-DD". Two-digit years land in 20xx (the books' own era). Returns
    null on anything malformed or out of range — callers fall back to today
    rather than silently posting to a wrong period. (The old manual-entry
    path hardcoded the month: a typed "05.07.26" posted to 2026-04-05, so
    July's books were missing the entry and April's were mis-stated.) */
export function parseDdMmYyToISO(label: string): string | null {
  const m = label.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Today as the books-style short label ("dd.mm.yy") — the display twin of
    localTodayISO for entry-grid defaults. */
export function localTodayLabel(tz: string = BOOKS_TZ): string {
  const [y, m, d] = localTodayISO(tz).split("-");
  return `${d}.${m}.${y.slice(-2)}`;
}

/** Whole calendar days between two "YYYY-MM-DD" labels (to − from). Pure: it
    operates on the date labels directly, so it's immune to DST and to whatever
    zone the viewer's browser is in. Negative = `toISO` is in the past. */
export function daysBetweenISO(fromISO: string, toISO: string): number {
  const a = Date.parse(`${fromISO.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toISO.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** Whole calendar days from books-today until `toISO` (negative = overdue,
    0 = due today). The books-local replacement for
    `Math.ceil((new Date(due) - Date.now()) / 86_400_000)`. */
export function daysUntilISO(toISO: string, tz: string = BOOKS_TZ): number {
  return daysBetweenISO(localTodayISO(tz), toISO);
}

/** Calendar days between two instants, measured in the books zone (to − from).
    Use when the inputs are epoch ms / Dates rather than date labels. */
export function localDaysBetween(fromMs: number, toMs: number, tz: string = BOOKS_TZ): number {
  return daysBetweenISO(zonedParts(fromMs, tz).ymd, zonedParts(toMs, tz).ymd);
}
