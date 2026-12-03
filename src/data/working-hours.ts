/* ═══ working-hours — pure types + default schedule (server-safe) ════════════
   Split out of users.ts so SERVER code (the DIDWW call webhook, the
   availability resolver, the working-hours API route) can use the default
   schedule + types WITHOUT importing users.ts — which is client-tainted (it
   pulls React hooks + the audit-log store). users.ts re-exports these, so every
   existing client import `from "@/data/users"` keeps working unchanged. */

/** Working hours slot for a single day (24h "HH:MM" format, local to
 *  the operator's timezone). */
export type WorkingHoursSlot = { start: string; end: string };

/** Per-operator working schedule. Each day is either a slot or null (off).
 *  `timezone` is an IANA zone string (e.g. "Europe/Paris"). Used by the
 *  live-call availability resolver — when a call arrives, the resolver
 *  checks whether the primary owner is within their hours before ringing
 *  them; outside hours the call falls to other eligible operators. */
export type WorkingHours = {
  mon: WorkingHoursSlot | null;
  tue: WorkingHoursSlot | null;
  wed: WorkingHoursSlot | null;
  thu: WorkingHoursSlot | null;
  fri: WorkingHoursSlot | null;
  sat: WorkingHoursSlot | null;
  sun: WorkingHoursSlot | null;
  timezone: string;
};

export const DEFAULT_WORKING_HOURS: WorkingHours = {
  mon: { start: "09:00", end: "18:00" },
  tue: { start: "09:00", end: "18:00" },
  wed: { start: "09:00", end: "18:00" },
  thu: { start: "09:00", end: "18:00" },
  fri: { start: "09:00", end: "18:00" },
  sat: null,
  sun: null,
  timezone: "Europe/Brussels",
};
