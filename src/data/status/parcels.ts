/* ═══ Carats Parcels status → tone ═════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Carats → Parcels.

   Extracted from the inline stripeClass / statusColor dicts that used
   to live in src/ui/carats/Parcels.tsx. A parcel's status string is
   user-facing (uppercase, e.g. "ACTIVE", "ON MEMO"), so the mapping
   table is defensive against whitespace and casing drift.

   Tone per brief §5:
     emerald → ACTIVE (sellable)
     amber   → WORK (lab, polisher, boiling — in-progress)
     orange  → ON MEMO / ALLOCATED (soft hold)
     red     → BLOCKED (hard hold)
     gray    → SOLD / ARCHIVED */

import type { StatusTone } from "@/ui/tokens";

export type ParcelStatus =
  | "ACTIVE"
  | "WORK"
  | "ON MEMO"
  | "ALLOCATED"
  | "BLOCKED"
  | "SOLD"
  | "ARCHIVED";

const PARCEL_TONE: Record<string, StatusTone> = {
  ACTIVE: "emerald",
  WORK: "amber",
  "ON MEMO": "orange",
  ALLOCATED: "orange",
  BLOCKED: "red",
  SOLD: "gray",
  ARCHIVED: "gray",
};

export function parcelStatusToTone(status: string | null | undefined): StatusTone {
  if (!status) return "gray";
  const normalised = status.trim().toUpperCase();
  return PARCEL_TONE[normalised] ?? "gray";
}

export const PARCEL_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Active / sellable",
  amber: "In work",
  orange: "On memo or allocated",
  red: "Blocked",
  gray: "Sold / archived",
};
