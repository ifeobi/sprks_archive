/* ═══ Work Orders status → tone ═══════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Jewels → Production / Work Orders.

   Wrapper around the existing `workOrderStatusTone` helper in
   src/data/workOrders.ts for discoverability. */

import type { WorkOrderStatus } from "@/data/workOrders";
import type { StatusTone } from "@/ui/tokens";

export { workOrderStatusTone } from "@/data/workOrders";
export type { WorkOrderStatus };

export const WO_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Ready or completed",
  amber: "Dispatched / at partner / returning",
  orange: "Received — awaiting bill",
  red: "Late or blocked",
  gray: "Draft or cancelled",
};
