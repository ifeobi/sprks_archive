/* ═══ Carats Singles status → tone ════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Carats → Singles.

   Single diamonds / lab-grown use the STONE_STATUSES vocabulary (code +
   group) from carats-settings.ts. Groups are AVL / WRK / HLD / SLD /
   INC / VRT, with a handful of sub-codes that escape the group default
   for hard-hold semantics (HLD-CO, HLD-SC, etc.).

   This module wraps the existing `statusCodeToTone` helper for
   discoverability from the unified status/ directory. */

import type { StatusTone } from "@/ui/tokens";

export { statusCodeToTone as singleStatusCodeToTone } from "@/data/carats-settings";
export { statusGroupToTone as singleStatusGroupToTone } from "@/data/carats-settings";

export const SINGLE_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Available / sellable",
  amber: "In work (lab, polisher, treatment)",
  orange: "On soft hold or allocated",
  red: "Hard hold (consignment out, customs)",
  gray: "Sold or archived",
  incident: "Broken / lost / stolen",
  virtual: "Virtual / DMDX-aggregated (lab-grown)",
};
