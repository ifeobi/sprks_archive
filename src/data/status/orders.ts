/* ═══ Order items / Orders kanban stage → tone ════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Desk → Orders / Kanban.

   The Orders kanban splits pipeline into N stages (negotiation, quoted,
   in-production, ready, shipped). This module exposes the canonical
   stage-→-tone mapper used by OrdersKanban card rendering. */

import type { StatusTone } from "@/ui/tokens";

export { stageTone as orderStageToTone } from "@/data/order-items";

export const ORDER_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Ready / shipped",
  amber: "In production or pre-sale",
  gray: "Draft or archived",
};
