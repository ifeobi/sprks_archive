"use client";

/* ═══ TradeCardActions — the panel capabilities the agent cards call ═══
   Brief: src/docs/briefs/trade-cards.md.

   The four agent cards (want / stock_match / sighting_match / relay) render in
   the copilot rail but their side-effects live in ConversationPanel (the real
   composer, the CreateInquiry + Forward dialogs, the spine RPCs). Rather than
   drill a dozen props through the rail, the panel builds ONE actions object and
   provides it here; a card pulls it with useTradeCardActions().

   Every action is PREPARE-ONLY: it drafts, prefills, or writes a Ticket/
   Candidate row — never a send. The relay ask's accept is deliberately absent
   from the generic accept path (it advances only on the forward dialog's
   send-complete, through the confirm RPC — see the relay contract). */

import { createContext, useContext } from "react";

/* Actions take the proposal id (a string) and re-find the full row + re-parse
   its payload panel-side — the card owns rendering, the panel owns effects, and
   neither has to hand the other a reconstructed row. */
export interface TradeCardActions {
  /** GREEN dismiss — proposal status → dismissed, undoable, rail refetches.
      A dismissed card never resurfaces (the status write persists). */
  dismiss: (proposalId: string) => void;

  /** want on a ✦ ai_suggested draft — accept it (status → accepted) and open
      the draft inquiry so the operator confirms; the ticket already exists. */
  acceptWantDraft: (proposalId: string) => void;

  /** want on an operator-owned inquiry with NO ticket yet
      (payload.requiresTicketAccept) — materialize the ticket via ticket_upsert,
      then mark the proposal accepted. Undo removes the ticket. */
  materializeWantTicket: (proposalId: string) => void;

  /** want Edit — open CreateInquiryDialog prefilled with the parsed spec so the
      operator can adjust the fields before confirming. */
  editWant: (proposalId: string) => void;

  /** stock_match Accept — prefill the REAL composer with the offer draft (real
      stone lines, no invented price), confirm the stock candidates on the
      ticket, mark accepted. Operator sends from the composer. */
  draftStockOffer: (proposalId: string) => void;

  /** sighting_match Accept — add/confirm the candidate on the ticket (shows in
      the inquiry's candidates grid), mark accepted. */
  confirmSighting: (proposalId: string) => void;

  /** sighting_match secondary — draft an availability ask into the composer. */
  draftSightingAsk: (proposalId: string) => void;

  /** relay approve. `pickedSellerContactId` is the seller the operator chose in
      an ambiguous ask (null for return / unambiguous). Preps (createOnAccept /
      bind) then opens the forward dialog toward the recipient with
      onSendComplete wired to confirmRelaySent — NO send, NO status write here. */
  relayApprove: (proposalId: string, pickedSellerContactId: string | null) => void;

  /** The proposal id whose action is mid-flight (async prep) — the card renders
      its button busy. Null when idle. */
  busyProposalId: string | null;
}

const noop = () => undefined;

/** Safe default so a card can never crash if it somehow renders outside the
    provider (e.g. a stray Storybook mount) — every action is inert. */
const DEFAULT_ACTIONS: TradeCardActions = {
  dismiss: noop,
  acceptWantDraft: noop,
  materializeWantTicket: noop,
  editWant: noop,
  draftStockOffer: noop,
  confirmSighting: noop,
  draftSightingAsk: noop,
  relayApprove: noop,
  busyProposalId: null,
};

const TradeCardActionsContext = createContext<TradeCardActions>(DEFAULT_ACTIONS);

export const TradeCardActionsProvider = TradeCardActionsContext.Provider;

export function useTradeCardActions(): TradeCardActions {
  return useContext(TradeCardActionsContext);
}
