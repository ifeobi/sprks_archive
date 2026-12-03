/* ═══ Tickets v2 stage → tone ═══════════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Desk → Tickets.

   Ticket stage maps to a tone via the shared `stageTone` helper in
   src/ui/tokens.ts. This module re-exports it under a ticket-specific
   name so Ticket code can import from the unified status/ directory
   without reaching into tokens for a generic primitive. */

import type { StatusTone } from "@/ui/tokens";

export { stageTone as ticketStageToTone } from "@/ui/tokens";

/** Due-date urgency — the dimension that sits alongside stage.
 *  Red = overdue. Amber = within 48h. Gray = comfortable. */
export function dueDateToTone(iso: string | null | undefined): StatusTone {
  if (!iso) return "gray";
  const diffDays = (new Date(iso).getTime() - Date.now()) / 86_400_000;
  if (diffDays < 0) return "red";
  if (diffDays < 2) return "amber";
  return "gray";
}

export const TICKET_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Confirmed or won",
  amber: "Open / in pre-sale",
  red: "Blocked or lost",
  gray: "Dormant or done",
};
