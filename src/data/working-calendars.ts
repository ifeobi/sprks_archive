/* ═══ Working Calendars — per-entity admin source of truth ═══
   Per briefs/work-orders-br.md §5.30 + briefs/settings-operations-wo.md §7. */

export type DayOfWeek = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export type DayHours = {
  open: boolean;
  /** "HH:MM" format. */
  from?: string;
  to?: string;
};

export type Holiday = { date: string; label: string };
export type Vacation = { start: string; end: string; label: string };

export type EntityCalendar = {
  entity: "br" | "oj" | "gd";
  label: string;
  timezone: string;
  hours: Record<DayOfWeek, DayHours>;
  holidays: Holiday[];
  vacations: Vacation[];
  /** Reply-overdue SLA in WORKING hours — how much of the responsible person's
      available working time may pass before a thread reads "overdue" (red in the
      inbox). Default 8 ≈ one business day. Adjustable in Settings → Working
      Calendars. Optional — unset falls back to DEFAULT_REPLY_SLA_HOURS. */
  replySlaHours?: number;
};

/** Default reply-overdue SLA in working hours (≈ one business day) used when an
    entity calendar doesn't set its own. */
export const DEFAULT_REPLY_SLA_HOURS = 8;

/** Reply-overdue SLA for a LIVE website chat, in WALL-CLOCK minutes.

    Deliberately not a working-hours number, and deliberately not hours. Every
    other channel is asynchronous — an email at 20:00 is answered in the morning
    and nobody is kept waiting. A website chat is a person standing on the page
    with the window open: they are waiting at 20:00 exactly as much as at 11:00,
    and they leave in minutes, not business days. Measuring their wait against
    the office calendar reported "on time" for someone who had already given up
    and closed the tab.

    Five minutes is the whole budget. Not adjustable per entity: this is the
    property of the medium, not of a company's opening hours. */
export const LIVECHAT_REPLY_SLA_MINUTES = 5;

const STD_WEEK = (open: boolean): Record<DayOfWeek, DayHours> => ({
  mon: { open, from: "09:00", to: "17:00" },
  tue: { open, from: "09:00", to: "17:00" },
  wed: { open, from: "09:00", to: "17:00" },
  thu: { open, from: "09:00", to: "17:00" },
  fri: { open, from: "09:00", to: "17:00" },
  sat: { open: false },
  sun: { open: false },
});

const DEFAULTS: EntityCalendar[] = [
  {
    entity: "br",
    label: "SampleTradingCo (Antwerp)",
    timezone: "Europe/Brussels",
    replySlaHours: 8,
    hours: STD_WEEK(true),
    holidays: [
      { date: "2026-01-01", label: "New Year" },
      { date: "2026-04-06", label: "Easter Monday" },
      { date: "2026-05-01", label: "Labour Day" },
      { date: "2026-07-21", label: "Belgian National Day" },
      { date: "2026-12-25", label: "Christmas" },
    ],
    vacations: [
      { start: "2026-08-01", end: "2026-08-15", label: "Summer break" },
    ],
  },
  {
    entity: "oj",
    label: "SampleJewelryCo (Antwerp)",
    timezone: "Europe/Brussels",
    replySlaHours: 8,
    hours: STD_WEEK(true),
    holidays: [],
    vacations: [],
  },
  {
    entity: "gd",
    label: "SampleRetailCo (Paris)",
    timezone: "Europe/Paris",
    replySlaHours: 8,
    hours: { ...STD_WEEK(true), mon: { open: false } },
    holidays: [
      { date: "2026-01-01", label: "Jour de l'an" },
      { date: "2026-05-01", label: "Fête du Travail" },
      { date: "2026-07-14", label: "Bastille Day" },
      { date: "2026-08-15", label: "Assumption" },
      { date: "2026-12-25", label: "Noël" },
    ],
    vacations: [{ start: "2026-08-01", end: "2026-08-22", label: "Summer break" }],
  },
];

const KEY = "br-working-calendars-v1";
const EVENT = "br-working-calendars-changed";

import { createLiveArrayBacking } from "@/lib/supabase/liveArrayBacking";

/* EntityCalendar has no `id` — its natural key is `entity`. We tag each
   item with id=entity on its way through the live-array wiring, and
   strip on return so the public API stays stable. */
type CalendarWithId = EntityCalendar & { id: string };

const live = createLiveArrayBacking<CalendarWithId>("working_calendars", EVENT, {
  toScope: (c) => c.entity,
  isActive: () => true,
});

export const hydrateWorkingCalendars = live.hydrate;
export const resetWorkingCalendarsCache = live.reset;

function stripId(c: CalendarWithId): EntityCalendar {
  const { id: _unused, ...rest } = c;
  void _unused;
  return rest;
}

function withId(c: EntityCalendar): CalendarWithId {
  return { ...c, id: c.entity };
}

/* `holidays` / `vacations` are required on EntityCalendar and the Operations
   tab reads them raw (.length, .map) during render, but a calendar can reach
   us from an untyped source — the live `payload` jsonb or a localStorage blob
   written before a field existed. Normalize on every read path so a legacy
   row can't blank the section. */
function withCalendarArrays(c: EntityCalendar): EntityCalendar {
  const holidays = Array.isArray(c?.holidays) ? c.holidays : [];
  const vacations = Array.isArray(c?.vacations) ? c.vacations : [];
  return c && c.holidays === holidays && c.vacations === vacations
    ? c
    : { ...c, holidays, vacations };
}

export function getWorkingCalendars(): EntityCalendar[] {
  const cached = live.current();
  if (cached) return (cached.length > 0 ? cached.map(stripId) : DEFAULTS).map(withCalendarArrays);
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0
      ? (parsed as EntityCalendar[]).map(withCalendarArrays)
      : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export function saveWorkingCalendars(cals: EntityCalendar[]) {
  if (live.save(cals.map(withId))) return;
  if (typeof window === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(cals));
  window.dispatchEvent(new Event(EVENT));
}

export function resetWorkingCalendars() {
  if (live.resetAll()) return;
  if (typeof window === "undefined") return;
  localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(EVENT));
}
