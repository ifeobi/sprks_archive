/* ═══ Minimal iCalendar (.ics) parser — Hol-Abs feed + Apple ghost pull ═══
   Pure + dependency-light so it unit-tests in isolation and runs in the API
   route. Handles the shapes a shared iCloud calendar actually emits:
   - VEVENT blocks with SUMMARY / DTSTART / DTEND
   - all-day events  (DTSTART;VALUE=DATE:20260612)
   - UTC timed events (DTSTART:20260612T080000Z)
   - zoned timed events (DTSTART;TZID=Europe/Brussels:20260612T100000)
   - folded long lines (continuation lines begin with a space or tab)

   RECURRENCE: by default RRULE is IGNORED (the Hol-Abs absence feed is one-off,
   and callers that don't pass `expandWindow` keep the original single-event
   behaviour byte-for-byte). When a caller passes `expandWindow` — the Apple
   ghost pull does — a VEVENT carrying an RRULE is expanded CLIENT-SIDE into one
   event per occurrence inside that window (see rrule-expand.ts). This is the
   fallback for iCloud's inconsistent server-side <C:expand>: a weekly standup
   still lands on every week of the grid even when iCloud returns only the
   master. EXDATE exclusions and RECURRENCE-ID overrides are honoured.
   Unknown timezones fall back to UTC rather than throw. */

import { zonedToMs, zonedParts } from "@/lib/time/zone";
import { parseRRule, expandRecurrence, type RecurMaster } from "@/data/rrule-expand";

export type IcsEvent = {
  summary: string;
  allDay: boolean;
  /** all-day → "YYYY-MM-DD" (inclusive start). timed → epoch ms. */
  start: string | number;
  /** all-day → "YYYY-MM-DD" (EXCLUSIVE end per the iCal spec). timed → epoch ms. */
  end: string | number;
  /** VEVENT UID — a stable per-object id. Optional + additive: the Hol-Abs
      absence feed never reads it; the Apple two-way appointment sync uses it
      as the ghost-block id and to recognise an event SPRKS itself pushed. */
  uid?: string;
  /** VEVENT DESCRIPTION (unescaped). Optional + additive. Carries the SPRKS
      deep-link marker that flags a SPRKS-pushed event so it is NOT re-imported
      as a ghost block (see isFromSprks in src/lib/apple/vevent.ts). */
  description?: string;
};

/** Pass `expandWindow` (epoch-ms bounds) to expand RRULE masters into per-
    occurrence events inside the window. Omit it (Hol-Abs) to keep the original
    behaviour where each VEVENT yields exactly one event and RRULE is ignored. */
export type ParseIcsOpts = { expandWindow?: { startMs: number; endMs: number } };

/* Unescape an RFC-5545 TEXT value in ONE pass: \\ → \, \, → ',', \; → ';',
   \n / \N → newline. Single-pass avoids the double-processing bug a chain of
   .replace()s has on an escaped backslash. Used for DESCRIPTION (SUMMARY keeps
   its original transform to leave the shipped Hol-Abs name-match untouched). */
function unescapeIcsText(v: string): string {
  return v.replace(/\\([\\,;nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));
}

/* Unfold RFC-5545 folded lines: a CRLF followed by a space or tab continues
   the previous line. */
function unfold(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n");
}

type DtParts = { allDay: boolean; val: string | number };

/* Parse one DTSTART/DTEND value + its params into either a date string
   (all-day) or epoch ms (timed). */
function parseDt(rawKey: string, value: string): DtParts {
  const isDateOnly = /VALUE=DATE\b/i.test(rawKey) || /^\d{8}$/.test(value);
  if (isDateOnly) {
    const y = value.slice(0, 4), mo = value.slice(4, 6), d = value.slice(6, 8);
    return { allDay: true, val: `${y}-${mo}-${d}` };
  }
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!m) return { allDay: false, val: Date.parse(value) || 0 };
  const [, y, mo, d, h, mi, s, z] = m;
  if (z === "Z") {
    return { allDay: false, val: Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) };
  }
  const tzMatch = rawKey.match(/TZID=([^;:]+)/i);
  const tz = tzMatch ? tzMatch[1] : "UTC";
  return { allDay: false, val: zonedToMs(+y, +mo, +d, +h, +mi, +s, tz) };
}

/** The IANA zone implied by a DTSTART key+value: explicit TZID, else UTC for a
    Z / date-only / floating value. Needed to re-derive each occurrence's local
    wall-clock when expanding a recurrence. */
function tzOf(rawKey: string, value: string): string {
  if (/^\d{8}$/.test(value) || /VALUE=DATE\b/i.test(rawKey) || /Z$/.test(value)) return "UTC";
  const tzMatch = rawKey.match(/TZID=([^;:]+)/i);
  return tzMatch ? tzMatch[1] : "UTC";
}

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

type Raw = {
  summary?: string;
  start?: DtParts;
  end?: DtParts;
  uid?: string;
  description?: string;
  rrule?: string;
  tz?: string;
  exMs: number[];
  exDates: string[];
  recurrenceId?: DtParts;
};

/* The original single-event finalisation: missing DTEND → all-day next day
   (exclusive) / timed same-as-start. Unchanged from the pre-recurrence parser
   so the no-window path is identical. */
function finalizeSingle(cur: Raw): IcsEvent | null {
  if (!cur.start) return null;
  const allDay = cur.start.allDay;
  const start = cur.start.val;
  let end: string | number;
  if (cur.end) end = cur.end.val;
  else if (allDay) {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    end = d.toISOString().slice(0, 10);
  } else end = start;
  return {
    summary: (cur.summary ?? "").trim(),
    allDay,
    start,
    end,
    ...(cur.uid ? { uid: cur.uid } : {}),
    ...(cur.description !== undefined ? { description: cur.description } : {}),
  };
}

/* Build the expander's master view of a recurring VEVENT. */
function toMaster(cur: Raw): RecurMaster | null {
  if (!cur.start) return null;
  if (cur.start.allDay) {
    const [y, mo, d] = (cur.start.val as string).split("-").map(Number);
    let durationDays = 1;
    if (cur.end && cur.end.allDay) {
      const s = Date.parse(`${cur.start.val}T00:00:00Z`);
      const e = Date.parse(`${cur.end.val}T00:00:00Z`);
      if (e > s) durationDays = Math.round((e - s) / DAY_MS);
    }
    return { y, mo, d, h: 0, mi: 0, s: 0, tz: "UTC", allDay: true, durationMs: 0, durationDays };
  }
  const startMs = cur.start.val as number;
  const tz = cur.tz ?? "UTC";
  const p = zonedParts(startMs, tz);
  const durationMs = cur.end && typeof cur.end.val === "number" ? Math.max(0, cur.end.val - startMs) : 0;
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second, tz, allDay: false, durationMs, durationDays: 1 };
}

export function parseIcs(text: string, opts?: ParseIcsOpts): IcsEvent[] {
  const lines = unfold(text);
  const raws: Raw[] = [];
  let cur: Raw | null = null;

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { cur = { exMs: [], exDates: [] }; continue; }
    if (line === "END:VEVENT") {
      if (cur) raws.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const name = key.split(";")[0].toUpperCase();
    if (name === "SUMMARY") cur.summary = value.replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\n/gi, " ");
    else if (name === "DTSTART") { cur.start = parseDt(key, value); cur.tz = tzOf(key, value); }
    else if (name === "DTEND") cur.end = parseDt(key, value);
    else if (name === "UID") cur.uid = value.trim();
    else if (name === "DESCRIPTION") cur.description = unescapeIcsText(value);
    else if (name === "RRULE") cur.rrule = value.trim();
    else if (name === "RECURRENCE-ID") cur.recurrenceId = parseDt(key, value);
    else if (name === "EXDATE") {
      for (const v of value.split(",")) {
        const dp = parseDt(key, v.trim());
        if (dp.allDay) cur.exDates.push(dp.val as string);
        else cur.exMs.push(dp.val as number);
      }
    }
  }

  const win = opts?.expandWindow;
  // No window → original behaviour: one event per VEVENT, RRULE ignored.
  if (!win) return raws.map(finalizeSingle).filter((e): e is IcsEvent => e !== null);

  // Gather RECURRENCE-ID overrides per UID so a master skips the slots that a
  // standalone override VEVENT already represents.
  const overrides = new Map<string, { ms: number[]; dates: string[] }>();
  for (const r of raws) {
    if (!r.recurrenceId || !r.uid) continue;
    const o = overrides.get(r.uid) ?? { ms: [], dates: [] };
    if (r.recurrenceId.allDay) o.dates.push(r.recurrenceId.val as string);
    else o.ms.push(r.recurrenceId.val as number);
    overrides.set(r.uid, o);
  }

  const out: IcsEvent[] = [];
  for (const r of raws) {
    const rule = r.rrule && !r.recurrenceId ? parseRRule(r.rrule) : null;
    const master = rule ? toMaster(r) : null;
    if (rule && master) {
      const ov = overrides.get(r.uid ?? "") ?? { ms: [], dates: [] };
      const occ = expandRecurrence({
        master,
        rule,
        windowStartMs: win.startMs,
        windowEndMs: win.endMs,
        exDateMs: r.exMs,
        exDateDates: r.exDates,
        overrideMs: ov.ms,
        overrideDates: ov.dates,
      });
      for (const o of occ) {
        out.push({
          summary: (r.summary ?? "").trim(),
          allDay: master.allDay,
          start: o.start,
          end: o.end,
          ...(r.uid ? { uid: r.uid } : {}),
          ...(r.description !== undefined ? { description: r.description } : {}),
        });
      }
      continue;
    }
    const single = finalizeSingle(r);
    if (single) out.push(single);
  }
  return out;
}

/* Exposed only for the rare caller that wants a date string from epoch ms in
   the all-day convention; kept local-free. */
export const _ymdUTC = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
