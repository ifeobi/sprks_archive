/* ═══ Appointment start instant — wall-clock + zone → the real moment ═══
   An appointment stores its date + time as a wall-clock in ITS OWN zone
   (e.g. a Paris 10:00 viewing). The naive `new Date(\`${date}T${time}\`)` reads
   that string in the VIEWER's browser zone, so the same appointment resolves to
   a different real instant for Ben (Brussels) than for Jun (Manila) — reminders
   then fire at the wrong moment. Resolve the instant through the appointment's
   own zone instead. */

import { zonedToMs } from "./zone";
import { BOOKS_TZ } from "./localDay";

/** The real instant (epoch ms) an appointment starts, from its wall-clock
    {date,time} read in its own IANA zone. Returns NaN if the date is unparseable
    so callers can guard rather than silently treat it as the epoch. */
export function apptStartInstant(a: { date?: string | null; time?: string | null; tz?: string | null }): number {
  const tz = a.tz || BOOKS_TZ;
  const [y, mo, d] = String(a.date ?? "").split("-").map(Number);
  const [h, mi] = String(a.time ?? "00:00").split(":").map(Number);
  if (!y || !mo || !d) return NaN;
  return zonedToMs(y, mo, d, h || 0, mi || 0, 0, tz);
}

/** Default IANA zone for a NEW appointment, inferred from its entity (the best
    location proxy we have): SampleRetailCo retail → Europe/Paris, BR / OJ / brand work
    → Brussels. Editable on phone / video calls where the counterparty drives the
    zone. */
export function defaultApptTz(entity?: string | null): string {
  // Entity is stored lowercase ("br" | "oj" | "gd"); match case-insensitively so
  // a SampleRetailCo booking actually gets Paris (a "GD" check silently never fired).
  if (entity?.toLowerCase() === "gd") return "Europe/Paris";
  return BOOKS_TZ;
}
