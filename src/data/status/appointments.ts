/* ═══ Appointments status → tone ═════════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Desk → Appointments.

   4-tone time-urgency mapping:
     red     → missed or scheduling conflict
     amber   → today
     emerald → future confirmed
     gray    → past (done) */

import type { StatusTone } from "@/ui/tokens";

/** Duck-typed Appointment shape — the fields the tone mapper touches.
 *  Consumers pass their full Appointment record and only these keys
 *  matter. */
export type AppointmentLike = {
  date?: string; // DD.MM.YY
  conflict?: boolean;
  missed?: boolean;
};

export function appointmentToTone(a: AppointmentLike): StatusTone {
  if (a.conflict || a.missed) return "red";
  const apptDate = a.date;
  if (!apptDate) return "emerald";

  const now = new Date();
  /* Appointment dates are ISO (YYYY-MM-DD). The DD.MM.YY string below never
     matched an ISO date, so today/past appointments never tinted — handle ISO
     first (lexicographic compare), keeping the DD.MM.YY path as a legacy fallback. */
  if (/^\d{4}-\d{2}-\d{2}/.test(apptDate)) {
    const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const apptIso = apptDate.slice(0, 10);
    if (apptIso === todayIso) return "amber";
    if (apptIso < todayIso) return "gray";
    return "emerald";
  }
  const today = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now
    .getFullYear()
    .toString()
    .slice(2)}`;
  if (apptDate === today) return "amber";

  const parts = apptDate.split(".");
  if (parts.length === 3) {
    const [d, m, y] = parts.map(Number);
    const dt = new Date(2000 + y, m - 1, d);
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    if (dt.getTime() < startOfToday.getTime()) return "gray";
  }
  return "emerald";
}

export const APPOINTMENT_TONE_HINT: Partial<Record<StatusTone, string>> = {
  red: "Missed or conflict",
  amber: "Today",
  emerald: "Upcoming",
  gray: "Past",
};

function pad(n: number) {
  return n.toString().padStart(2, "0");
}
