/* ═══ Jewels (OJ inventory) status → tone ═════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Jewels.

   All Jewels inventory tables (Mountings, Findings, Materials, Metals,
   Auctions, JewelsStock, Catalog) share the same 3-level stock
   vocabulary: ok / low / critical. The existing `stockLevelToTone`
   lives in src/data/jewels-shared.ts — this module re-exports it
   alongside the DMDX Not-Listed override and supplementary hints. */

import type { StatusTone } from "@/ui/tokens";
import type { StockLevel } from "@/data/jewels-shared";
export { stockLevelToTone } from "@/data/jewels-shared";

/** Resolve a Jewels row's tone when the row may ALSO carry a DMDX
 *  listing state. "Not Listed" outranks the stock level (if we're not
 *  selling it anywhere, the stock level is academic). */
export function jewelsRowToTone(
  level: StockLevel,
  dmdx?: string | null,
): StatusTone {
  if (dmdx && dmdx.trim().toLowerCase() === "not listed") return "gray";
  switch (level) {
    case "ok":
      return "emerald";
    case "low":
      return "amber";
    case "critical":
      return "red";
  }
}

export const JEWELS_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "In stock",
  amber: "Low stock — reorder soon",
  red: "Critical / out of stock",
  gray: "Not listed / archived",
};
