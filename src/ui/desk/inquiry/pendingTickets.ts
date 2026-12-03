/* ═══ pendingTickets — dialog → inquiry detail handoff ═══
   When the CreateInquiryDialog creates an Inquiry with MULTIPLE Tickets
   (sub-items), only the first Ticket's spec ends up on the v1 Deal's
   `inquiry` field. The rest are parked here, keyed by the new Deal id.

   The inquiry detail (Inquiry.tsx) drains this queue on first mount — right
   after it lazily creates the v2 Inquiry — and calls `addItem` once per
   pending entry. That's why an inbound like "I want 3 stones" results
   in one Inquiry with three Tickets instead of three separate Inquiries.

   Module-level Map (not React state) because the dialog closes before
   the inquiry detail mounts; we need a pass-through channel that survives
   the unmount. No persistence — queue is memory-only, cleared on drain.

   Phase B replaces this with the backend creating all N Tickets in one
   transaction when the Prisma layer lands. */

import type { LotType, StoneType, TicketKind } from "@/data/inquiry-items";

export type PendingTicketDraft = {
  kind: TicketKind;
  lotType: LotType;
  stoneType: StoneType;
  /** Optional position / slot label — used on jewel tickets
      (e.g. "Center", "Side 1"). Plain stone tickets leave it blank. */
  label?: string;
};

const queue = new Map<string, PendingTicketDraft[]>();

/** Park N additional Tickets on the Deal that was just created, to be
    materialised in the inquiry detail on mount. No-op if `drafts` is empty. */
export function enqueuePendingTickets(dealId: string, drafts: PendingTicketDraft[]): void {
  if (drafts.length === 0) return;
  queue.set(dealId, drafts);
}

/** Fetch + clear the pending drafts for a Deal. Returns an empty array
    if nothing is queued, so the caller can always do `.forEach` without
    a guard. */
export function drainPendingTickets(dealId: string): PendingTicketDraft[] {
  const drafts = queue.get(dealId) ?? [];
  queue.delete(dealId);
  return drafts;
}

/** Peek at the queue without draining — used for diagnostics / tests. */
export function peekPendingTickets(dealId: string): PendingTicketDraft[] {
  return queue.get(dealId) ?? [];
}
