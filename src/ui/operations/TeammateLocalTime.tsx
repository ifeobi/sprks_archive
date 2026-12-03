"use client";

/* ═══ TeammateLocalTime — live "their local clock" chip ═══
   Shows a teammate's current wall-clock in their home-country zone (e.g.
   "14:32 local"), re-rendering each minute. The data already exists — every
   operator has a homeCountry and getCountryCalendar maps it to a real IANA
   zone — so this is purely a render of what we already know.

   Guards (per the timezone brief):
   - No homeCountry → render "—", never a defaulted (and therefore wrong)
     Brussels clock.
   - Hydration-safe: the time is gated behind a client-set value so the server
     (which has no business knowing the viewer's clock) and the first client
     paint can't mismatch. */

import { useEffect, useState } from "react";
import { getCountryCalendar, type CountryCode } from "@/data/country-calendars";
import { zonedParts, zoneShortLabel } from "@/lib/time";

export function TeammateLocalTime({
  homeCountry,
  className = "",
  suffix = " local",
  showZone = false,
}: {
  homeCountry?: CountryCode;
  className?: string;
  /** Trailing text after the time. Default " local"; pass "" for a bare clock.
   *  Ignored when showZone is true (the zone label takes the trailing slot). */
  suffix?: string;
  /** Append the live UTC-offset label, e.g. "14:32 · GMT+1". Used by the Team
   *  roster's location column where the timezone itself matters. */
  showZone?: boolean;
}) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  if (!homeCountry) {
    return <span className={className}>—</span>;
  }
  // Pre-mount: render nothing time-based so SSR and first client paint agree.
  if (now === null) {
    return <span className={className} suppressHydrationWarning />;
  }
  const tz = getCountryCalendar(homeCountry).timezone;
  const { hour, minute } = zonedParts(now, tz);
  const hhmm = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const zone = showZone ? zoneShortLabel(now, tz) : "";
  return (
    <span className={className} title={tz} suppressHydrationWarning>
      {hhmm}{zone ? ` · ${zone}` : suffix}
    </span>
  );
}
