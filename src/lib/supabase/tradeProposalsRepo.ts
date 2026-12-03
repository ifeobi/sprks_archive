/* ═══ tradeProposalsRepo — the ai_trade_proposals feed the copilot rail reads ═══
   Brief: src/docs/briefs/trade-cards.md (the four agent card kinds).

   The trading agent writes want / stock_match / sighting_match / relay rows to
   `ai_trade_proposals`; the copilot rail renders the OPEN ones (status
   'proposed') for the conversation on screen. This module is the read side plus
   the accept/dismiss write — nothing here sends, queues, or mints a
   conversation (2026-07-17 rule); every mutation goes through the spine's
   SECURITY-DEFINER `trade_proposal_set_status` RPC.

   conversation_id on a proposal row is the conversation's PUBLIC id — it can be
   the display id (CV-…) OR, for worker-imported threads, the row uuid. So a
   fetch matches BOTH keys the open conversation carries.

   Read runs under the operator's anon JWT: RLS scopes proposals to the
   operator's own conversations/entities server-side, so an over-broad `in`
   filter still only returns rows the operator may see. */

"use client";

import { supabase } from "@/lib/supabase/client";

export type TradeProposalKind = "want" | "stock_match" | "sighting_match" | "relay";
export type TradeProposalStatus = "proposed" | "accepted" | "dismissed";

/** One ai_trade_proposals row, payload kept as raw jsonb — each card owns its
    own parsing (payload numbers are RAW; formatting happens at render). */
export interface TradeProposalRow {
  id: string;
  kind: TradeProposalKind;
  conversationId: string;
  inquiryId: string | null;
  ticketId: string | null;
  candidateId: string | null;
  payload: Record<string, unknown>;
  status: TradeProposalStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

type ProposalRow = {
  id: string;
  kind: string;
  conversation_id: string | null;
  inquiry_id: string | null;
  ticket_id: string | null;
  candidate_id: string | null;
  payload: Record<string, unknown> | null;
  status: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

const KNOWN_KINDS = new Set<TradeProposalKind>([
  "want",
  "stock_match",
  "sighting_match",
  "relay",
]);

function rowToProposal(r: ProposalRow): TradeProposalRow | null {
  if (!KNOWN_KINDS.has(r.kind as TradeProposalKind)) return null;
  return {
    id: r.id,
    kind: r.kind as TradeProposalKind,
    conversationId: r.conversation_id ?? "",
    inquiryId: r.inquiry_id,
    ticketId: r.ticket_id,
    candidateId: r.candidate_id,
    payload: (r.payload ?? {}) as Record<string, unknown>,
    status: (r.status as TradeProposalStatus) ?? "proposed",
    createdBy: r.created_by ?? "agent",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** OPEN proposals for the conversation on screen. `ids` are every public key
    the conversation carries (its display id + its uuid, when it has one). Rows
    of a kind this client doesn't know are dropped — a newer worker can feed
    kinds an older client hasn't shipped cards for without breaking the rail. */
export async function fetchTradeProposalsForConversation(
  ids: readonly (string | null | undefined)[],
): Promise<TradeProposalRow[]> {
  const keys = [...new Set(ids.filter((k): k is string => !!k && k.trim() !== ""))];
  if (keys.length === 0) return [];
  const { data, error } = await supabase()
    .from("ai_trade_proposals")
    .select("*")
    .in("conversation_id", keys)
    .eq("status", "proposed")
    .order("created_at", { ascending: true });
  if (error) {
    /* A missing table (spine not applied) or an RLS reject must not crash the
       rail — an empty feed reads as "no agent suggestions", the honest state. */
    if (typeof console !== "undefined")
      console.warn("[tradeProposalsRepo] fetch failed", error.message);
    return [];
  }
  return ((data ?? []) as ProposalRow[])
    .map(rowToProposal)
    .filter((p): p is TradeProposalRow => p !== null);
}

/** Accept / dismiss a proposal through the spine RPC. Returns whether the write
    committed so the caller can hold its optimistic UI + take-back honestly. The
    relay ASK card must NOT call this to accept — its accept is the RPC-internal
    one inside the confirm-sent flow (trade-cards contract §Proposal mechanics). */
export async function setTradeProposalStatus(
  id: string,
  status: TradeProposalStatus,
): Promise<{ ok: boolean; reason: string | null }> {
  const { error } = await supabase().rpc("trade_proposal_set_status", {
    p_id: id,
    p_status: status,
  });
  if (error) return { ok: false, reason: error.message };
  return { ok: true, reason: null };
}
