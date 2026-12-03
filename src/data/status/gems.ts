/* ═══ Gems status → tone ═══════════════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Carats (Gems).

   Gems (coloured stones, parcels + singles) share the same 5-group
   status vocabulary as diamonds (AVL / WRK / HLD / SLD / INC) but with
   the gem-specific meta in src/data/gems-settings.ts. This helper
   maps a gem status code OR group to the canonical palette. */

import type { StatusTone } from "@/ui/tokens";
import { GEM_STATUS_BY_CODE, type GemStatusGroup } from "@/data/gems-settings";

export function gemStatusGroupToTone(group: GemStatusGroup): StatusTone {
  switch (group) {
    case "AVL":
      return "emerald";
    case "WRK":
      return "amber";
    case "HLD":
      return "orange";
    case "SLD":
      return "gray";
    case "INC":
      return "incident";
  }
}

/** Look up a gem status code (e.g. "AVL-IS", "HLD-CO", "WRK-LB") and
 *  resolve to a canonical StatusTone. Hard-hold codes escape the group
 *  default and return red. */
export function gemStatusCodeToTone(code: string | null | undefined): StatusTone {
  if (!code) return "gray";
  /* Hard-hold overrides — any "HLD-CO" / "HLD-SC" / "HLD-SE" counts as
     red instead of the orange group default. Matches the diamond-side
     convention so one gem in consignment-out reads as urgently as a
     diamond in the same state. */
  const hardHolds = new Set(["HLD-CO", "HLD-SC", "HLD-SE"]);
  if (hardHolds.has(code)) return "red";
  const def = GEM_STATUS_BY_CODE[code];
  if (!def) return "gray";
  return gemStatusGroupToTone(def.group);
}

export const GEM_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Available",
  amber: "In work",
  orange: "On hold",
  red: "Hard hold / consignment out",
  gray: "Sold or archived",
  incident: "Broken / lost / stolen",
};
