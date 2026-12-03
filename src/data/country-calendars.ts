/* ═══ Country calendars — built-in per-country working baseline ═══
   Each SPRKS operator has a home country (src/data/users.ts → homeCountry).
   That country supplies the timezone, the standard working week, and the
   public-holiday set the inbox overdue clock freezes on — so Jun's Philippine
   bank holidays pause his threads while Asma's Belgian ones pause hers.

   This is the "built-in list, nothing paid" baseline Ben approved (brainstorm
   2026-06-09). It is a STARTING POINT — fully editable in Settings →
   Working Calendars, and any live entry in the shared "Hol-Abs" Apple calendar
   overrides it once that feed is connected. 2026 public holidays seeded for the
   four countries the team actually works from; extend as the roster grows.

   Shapes are reused from working-calendars.ts so the overdue clock treats a
   country calendar and an entity calendar identically. */

import type { DayOfWeek, DayHours, Holiday } from "./working-calendars";

export type CountryCode = "BE" | "FR" | "DE" | "PH" | "RU";

export type CountryCalendar = {
  code: CountryCode;
  label: string;
  timezone: string;
  /** Standard working week — open days + hours; Sat/Sun closed by default. */
  hours: Record<DayOfWeek, DayHours>;
  /** Public holidays (full-day closures). */
  holidays: Holiday[];
};

/* 09:00–17:00 Mon–Fri, weekend closed — the SPRKS standard, mirrors the
   per-entity working-calendar default so the two stay consistent. */
const STD_WEEK: Record<DayOfWeek, DayHours> = {
  mon: { open: true, from: "09:00", to: "17:00" },
  tue: { open: true, from: "09:00", to: "17:00" },
  wed: { open: true, from: "09:00", to: "17:00" },
  thu: { open: true, from: "09:00", to: "17:00" },
  fri: { open: true, from: "09:00", to: "17:00" },
  sat: { open: false },
  sun: { open: false },
};

export const COUNTRY_CALENDARS: Record<CountryCode, CountryCalendar> = {
  BE: {
    code: "BE",
    label: "Belgium",
    timezone: "Europe/Brussels",
    hours: STD_WEEK,
    holidays: [
      { date: "2026-01-01", label: "New Year" },
      { date: "2026-04-06", label: "Easter Monday" },
      { date: "2026-05-01", label: "Labour Day" },
      { date: "2026-05-14", label: "Ascension Day" },
      { date: "2026-05-25", label: "Whit Monday" },
      { date: "2026-07-21", label: "Belgian National Day" },
      { date: "2026-08-15", label: "Assumption" },
      { date: "2026-11-01", label: "All Saints" },
      { date: "2026-11-11", label: "Armistice Day" },
      { date: "2026-12-25", label: "Christmas" },
    ],
  },
  FR: {
    code: "FR",
    label: "France",
    timezone: "Europe/Paris",
    hours: STD_WEEK,
    holidays: [
      { date: "2026-01-01", label: "Jour de l'An" },
      { date: "2026-04-06", label: "Lundi de Pâques" },
      { date: "2026-05-01", label: "Fête du Travail" },
      { date: "2026-05-08", label: "Victoire 1945" },
      { date: "2026-05-14", label: "Ascension" },
      { date: "2026-05-25", label: "Lundi de Pentecôte" },
      { date: "2026-07-14", label: "Fête Nationale" },
      { date: "2026-08-15", label: "Assomption" },
      { date: "2026-11-01", label: "Toussaint" },
      { date: "2026-11-11", label: "Armistice" },
      { date: "2026-12-25", label: "Noël" },
    ],
  },
  DE: {
    code: "DE",
    label: "Germany",
    timezone: "Europe/Berlin",
    hours: STD_WEEK,
    holidays: [
      { date: "2026-01-01", label: "Neujahr" },
      { date: "2026-04-03", label: "Karfreitag" },
      { date: "2026-04-06", label: "Ostermontag" },
      { date: "2026-05-01", label: "Tag der Arbeit" },
      { date: "2026-05-14", label: "Christi Himmelfahrt" },
      { date: "2026-05-25", label: "Pfingstmontag" },
      { date: "2026-10-03", label: "Tag der Deutschen Einheit" },
      { date: "2026-12-25", label: "1. Weihnachtstag" },
      { date: "2026-12-26", label: "2. Weihnachtstag" },
    ],
  },
  PH: {
    code: "PH",
    label: "Philippines",
    timezone: "Asia/Manila",
    hours: STD_WEEK,
    holidays: [
      { date: "2026-01-01", label: "New Year's Day" },
      { date: "2026-04-02", label: "Maundy Thursday" },
      { date: "2026-04-03", label: "Good Friday" },
      { date: "2026-04-09", label: "Araw ng Kagitingan" },
      { date: "2026-05-01", label: "Labor Day" },
      { date: "2026-06-12", label: "Independence Day" },
      { date: "2026-08-31", label: "National Heroes Day" },
      { date: "2026-11-30", label: "Bonifacio Day" },
      { date: "2026-12-25", label: "Christmas Day" },
      { date: "2026-12-30", label: "Rizal Day" },
    ],
  },
  /* Eastern Europe (GMT+3) — Denis Sluchanko works from here (Russian
     numbers). Europe/Moscow is a fixed GMT+3 zone (Russia abolished DST), so
     the clock is steady year-round. Holidays = the Russian federal 2026 set —
     the realistic public-holiday calendar for this zone. Label kept as
     "Eastern Europe" to match the term used across the Team roster. */
  RU: {
    code: "RU",
    label: "Eastern Europe",
    timezone: "Europe/Moscow",
    hours: STD_WEEK,
    holidays: [
      { date: "2026-01-01", label: "New Year" },
      { date: "2026-01-07", label: "Orthodox Christmas" },
      { date: "2026-02-23", label: "Defender of the Fatherland Day" },
      { date: "2026-03-08", label: "International Women's Day" },
      { date: "2026-05-01", label: "Spring and Labour Day" },
      { date: "2026-05-09", label: "Victory Day" },
      { date: "2026-06-12", label: "Russia Day" },
      { date: "2026-11-04", label: "Unity Day" },
    ],
  },
};

export const COUNTRY_OPTIONS: { code: CountryCode; label: string }[] = (
  Object.keys(COUNTRY_CALENDARS) as CountryCode[]
).map((c) => ({ code: c, label: COUNTRY_CALENDARS[c].label }));

export function getCountryCalendar(code: CountryCode | undefined): CountryCalendar {
  return COUNTRY_CALENDARS[code ?? "BE"] ?? COUNTRY_CALENDARS.BE;
}
