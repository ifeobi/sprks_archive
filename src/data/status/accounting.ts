/* ═══ Accounting transactions status → tone ═══════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Accounting.

   Converts the legacy PillTone-based TXN_STATUS_COLOR map in
   src/data/accounting.ts to the canonical 7-tone StatusTone palette
   so every ledger (bank, cash, crypto, journal) reads through the
   same primitive.

   Mapping per brief §5 → Accounting:
     matched / reconciled  → emerald
     pending               → amber
     unmatched             → orange (soft exception — needs review)
     exception             → red
     void / archived       → gray */

import type { StatusTone } from "@/ui/tokens";
import type { TxnStatus } from "@/data/accounting";

export function txnStatusToTone(status: TxnStatus): StatusTone {
  switch (status) {
    case "matched":
    case "reconciled":
      return "emerald";
    case "pending":
      return "amber";
    case "unmatched":
      return "orange";
    case "exception":
      return "red";
    default:
      return "gray";
  }
}

export const TXN_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Matched / reconciled",
  amber: "Pending review",
  orange: "Unmatched — ambiguous",
  red: "Exception",
  gray: "Void or archived",
};
