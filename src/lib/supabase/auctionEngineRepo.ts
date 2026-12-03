/* Auction bidding ENGINE client (lane S4).

   The bid/close engine lives in Postgres functions that are service_role
   ONLY (migration 0145) — the browser must never call them directly. This
   module is the browser-facing wrapper: it forwards the operator's Supabase
   session token to the operator-gated server routes (/api/auctions/*), which
   call the engine with the service-role key.

   It also reads the editable increment ladder (auction_increment_tiers) for
   display + a client mirror of auction_min_increment() so the UI can show the
   minimum next bid without a round-trip. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import type { BidIncrementTier } from "@/data/auctions";

/* The jsonb place_bid()/close_lot() return. ok=false carries a code the UI
   surfaces (BID_TOO_LOW / ALREADY_HIGHEST / LOT_ENDED / ALREADY_CLOSED / …). */
export type EngineResult = {
  ok: boolean;
  code?: string;
  message?: string;
  lotId?: string;
  bidId?: string;
  currentBid?: number;
  nextMinBid?: number;
  finalLeader?: string;
  autoBidPlaced?: boolean;
  reserveMet?: boolean;
  reserveJustMet?: boolean;
  result?: string;
  antiSnipe?: { wasExtended: boolean; newEndAt?: string | null; extensionMinutes?: number | null };
  minNextBid?: number;
  currentBidValue?: number;
  startBid?: number | null;
  minIncrement?: number;
  error?: string;
  detail?: string;
};

async function authHeader(): Promise<Record<string, string>> {
  const session = await supabase().auth.getSession();
  const token = session.data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Place a bid through the engine (operator absentee/phone bid on behalf of a
    bidder Contact). Resolves the full ladder server-side under a row lock. */
export async function placeBidViaEngine(
  lotId: string,
  bidderContactId: string,
  amount: number,
  maxAuto?: number | null,
): Promise<EngineResult> {
  const res = await fetch("/api/auctions/place-bid", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeader()) },
    body: JSON.stringify({ lotId, bidderContactId, amount, maxAuto: maxAuto ?? null }),
  });
  const json = (await res.json().catch(() => ({}))) as EngineResult;
  if (!res.ok && json.ok === undefined) {
    return { ok: false, code: json.error || `HTTP_${res.status}`, message: json.detail || json.error };
  }
  return json;
}

/** Close a single lot now (status-guarded atomic transition + winner). */
export async function closeLotViaEngine(lotId: string): Promise<EngineResult> {
  const res = await fetch("/api/auctions/close-lot", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeader()) },
    body: JSON.stringify({ lotId }),
  });
  const json = (await res.json().catch(() => ({}))) as EngineResult;
  if (!res.ok && json.ok === undefined) {
    return { ok: false, code: json.error || `HTTP_${res.status}`, message: json.detail || json.error };
  }
  return json;
}

type IncrementTierRow = { id: string; auction_id: string | null; min_amount: number; increment: number };

/** Read the increment ladder — the global default rows plus, if given, the
    per-auction override rows for that auction. */
export async function fetchIncrementTiers(auctionId?: string | null): Promise<BidIncrementTier[]> {
  let q = supabase().from("auction_increment_tiers").select("*");
  q = auctionId
    ? q.or(`auction_id.is.null,auction_id.eq.${auctionId}`)
    : q.is("auction_id", null);
  const { data, error } = await q.order("min_amount", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r: unknown) => {
    const row = r as IncrementTierRow;
    return { id: row.id, auctionId: row.auction_id, minAmount: Number(row.min_amount), increment: Number(row.increment) };
  });
}

/** Client mirror of auction_min_increment(price, auctionId): a per-auction
    ladder REPLACES the global one (use the auction's own tiers if it has any,
    else the global tiers), then the highest minAmount <= price. Matches the SQL
    so the displayed "min next bid" never diverges from what the engine charges. */
export function minIncrementFor(price: number, tiers: BidIncrementTier[]): number {
  const scoped = tiers.filter((t) => t.auctionId != null);
  const pool = scoped.length > 0 ? scoped : tiers.filter((t) => t.auctionId == null);
  const chosen = pool.filter((t) => t.minAmount <= price).sort((a, b) => b.minAmount - a.minAmount)[0];
  return chosen ? chosen.increment : 100;
}

/** The lowest acceptable next bid for a lot at `currentBid`. */
export function nextMinBidFor(currentBid: number, startBid: number, tiers: BidIncrementTier[]): number {
  return Math.max(currentBid + minIncrementFor(currentBid, tiers), startBid || 0);
}

/** Re-subscribe to the increment-ladder table (config edits fan out live). */
export function subscribeToIncrementTiers(onChange: () => void): () => void {
  return subscribeTable("auction_increment_tiers", onChange);
}

/** Subscribe to bid changes for ONE lot only (server-side `lot_id` filter) so a
    busy auction's other lots don't wake this panel — it refetches only when a
    bid lands on the lot being viewed. */
export function subscribeToLotBids(lotId: string, onChange: () => void): () => void {
  return subscribeTable("auction_bids", onChange, { filter: `lot_id=eq.${lotId}` });
}
