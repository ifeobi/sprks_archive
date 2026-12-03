/* ═══ Opportunities status → tone ═════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Desk → Opportunities.

   Mapping per brief §3 decision #14:
     amber   → pending admin review (default)
     emerald → approved (converted to deal)
     red     → rejected
     gray    → expired / archived */

import type { StatusTone } from "@/ui/tokens";

export type OpportunityStatus =
  | "pending"
  | "approved"
  | "converted"
  | "rejected"
  | "expired"
  | "archived";

export function opportunityStatusToTone(
  status: OpportunityStatus | string | null | undefined,
): StatusTone {
  switch (status) {
    case "approved":
    case "converted":
      return "emerald";
    case "rejected":
      return "red";
    case "expired":
    case "archived":
      return "gray";
    case "pending":
    default:
      return "amber";
  }
}

export const OPPORTUNITY_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Approved",
  amber: "Pending review",
  red: "Rejected",
  gray: "Expired or archived",
};
