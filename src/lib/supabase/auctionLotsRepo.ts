/* Auction lots repository — wires src/ui/auctions/Auctions.tsx (the
   Auctions module's Lots surface) to Supabase. Lots aren't tracked
   inventory units (they're commercial engagements with bids +
   settlement), so they live in their own table rather than `stones`.

   Schema: supabase/migrations/0027_auction_lots.sql, extended by
   0144_auctions_foundation.sql (parent auction_id, three distinct
   lot↔source link columns, bid-engine-critical columns hoisted out of
   the data blob, result/winner lifecycle, legacy_id import bridge).

   IMPORTANT — no split-brain: the bid-engine columns (current_bid,
   reserve_price, start_bid, end_at, …) are written here on EVERY save so
   S4's place_bid()/close_lot() always lock a fresh value, never a stale
   one left only inside the `data` blob. Column wins over data on read.

   Soft delete via deleted_at. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { stampOnCreate } from "@/lib/mode/stampMode";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { withBlueScope } from "@/lib/mode/blueScope";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import type { AuctionLot, AuctionLotResult } from "@/data/auctions";

const num = (v: unknown): number | undefined =>
  v === null || v === undefined ? undefined : Number(v);

type AuctionLotRow = {
  id: string;
  uuid: string;
  title: string;
  status: string;
  source: string;
  platform: string | null;
  start_date: string | null;
  end_date: string | null;
  // 0144 additions
  legacy_id: string | null;
  auction_id: string | null;
  lot_no: number | null;
  sku: string | null;
  slug: string | null;
  stock_stone_id: string | null;
  catalog_piece_id: string | null;
  consignor_submission_id: string | null;
  start_bid: number | null;
  current_bid: number | null;
  reserve_price: number | null;
  min_gap_between_bids: number | null;
  estimated_min: number | null;
  estimated_max: number | null;
  start_at: string | null;
  end_at: string | null;
  original_end_at: string | null;
  last_extended_at: string | null;
  extended_count: number | null;
  closed_at: string | null;
  winner_bid_id: string | null;
  winner_contact_id: string | null;
  winner_bid_amount: number | null;
  result: string | null;
  withdrawn_at: string | null;
  withdrawn_reason: string | null;
  consigner_rate: number | null;
  extra_fees: number | null;
  total_bids: number | null;
  view_count: number | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

function rowToLot(row: AuctionLotRow): AuctionLot {
  const base = (row.data ?? {}) as Partial<AuctionLot>;
  /* Promoted columns win over the data blob (the data blob can hold a
     stale copy after a server-side bid; the column is authoritative). */
  return {
    ...base,
    id: row.id,
    title: row.title,
    /* Bid history lives in the data blob, and a live lot created by the
       engine can arrive without it. `bids` is a REQUIRED field on
       AuctionLot, so every consumer maps/reads it unguarded — a missing
       array crashed the whole Auctions Overview ("Cannot read properties
       of undefined (reading 'map')"). Default at the hydration source so
       the shape the type promises is the shape callers actually get. */
    bids: Array.isArray(base.bids) ? base.bids : [],
    status: row.status as AuctionLot["status"],
    source: row.source as AuctionLot["source"],
    platform: row.platform ?? base.platform ?? "",
    startDate: row.start_date ?? base.startDate ?? "",
    endDate: row.end_date ?? base.endDate ?? "",
    // Money / bid engine — column authoritative, fall back to data, then 0.
    reserve: num(row.reserve_price) ?? base.reserve ?? 0,
    startingBid: num(row.start_bid) ?? base.startingBid ?? 0,
    currentBid: num(row.current_bid) ?? base.currentBid ?? 0,
    bidCount: num(row.total_bids) ?? base.bidCount ?? 0,
    // Foundation linkage / lifecycle (0144)
    legacyId: row.legacy_id ?? base.legacyId,
    auctionId: row.auction_id ?? base.auctionId,
    lotNo: row.lot_no ?? base.lotNo,
    sku: row.sku ?? base.sku,
    slug: row.slug ?? base.slug,
    stockStoneId: row.stock_stone_id ?? base.stockStoneId,
    catalogPieceId: row.catalog_piece_id ?? base.catalogPieceId,
    consignorSubmissionId: row.consignor_submission_id ?? base.consignorSubmissionId,
    minGapBetweenBids: num(row.min_gap_between_bids) ?? base.minGapBetweenBids,
    estimatedMin: num(row.estimated_min) ?? base.estimatedMin,
    estimatedMax: num(row.estimated_max) ?? base.estimatedMax,
    startAt: row.start_at ?? base.startAt,
    endAt: row.end_at ?? base.endAt,
    originalEndAt: row.original_end_at ?? base.originalEndAt,
    lastExtendedAt: row.last_extended_at ?? base.lastExtendedAt,
    extendedCount: num(row.extended_count) ?? base.extendedCount,
    closedAt: row.closed_at ?? base.closedAt,
    winnerBidId: row.winner_bid_id ?? base.winnerBidId,
    winnerContactId: row.winner_contact_id ?? base.winnerContactId,
    winnerBidAmount: num(row.winner_bid_amount) ?? base.winnerBidAmount,
    result: (row.result as AuctionLotResult) ?? base.result,
    withdrawnAt: row.withdrawn_at ?? base.withdrawnAt,
    withdrawnReason: row.withdrawn_reason ?? base.withdrawnReason,
    consignerRate: num(row.consigner_rate) ?? base.consignerRate,
    extraFees: num(row.extra_fees) ?? base.extraFees,
    viewCount: num(row.view_count) ?? base.viewCount,
  } as AuctionLot;
}

function lotToRow(l: AuctionLot): Record<string, unknown> {
  return {
    id: l.id,
    title: l.title,
    status: l.status,
    source: l.source,
    platform: l.platform || null,
    start_date: l.startDate || null,
    end_date: l.endDate || null,
    // Bid-engine columns kept in lock-step with the data blob (no split-brain).
    current_bid: l.currentBid ?? 0,
    start_bid: l.startingBid ?? null,
    reserve_price: l.reserve ?? null,
    total_bids: l.bidCount ?? 0,
    start_at: l.startAt || l.startDate || null,
    end_at: l.endAt || l.endDate || null,
    min_gap_between_bids: l.minGapBetweenBids ?? null,
    estimated_min: l.estimatedMin ?? null,
    estimated_max: l.estimatedMax ?? null,
    // Foundation linkage. The DB CHECK (auction_lots_source_link_ck) keeps a
    // populated link aligned with `source`; seed lots leave all three null.
    legacy_id: l.legacyId || null,
    auction_id: l.auctionId || null,
    lot_no: l.lotNo ?? null,
    sku: l.sku || null,
    slug: l.slug || null,
    stock_stone_id: l.stockStoneId || null,
    catalog_piece_id: l.catalogPieceId || null,
    consignor_submission_id: l.consignorSubmissionId || null,
    // Lifecycle / result
    original_end_at: l.originalEndAt || null,
    last_extended_at: l.lastExtendedAt || null,
    extended_count: l.extendedCount ?? 0,
    closed_at: l.closedAt || null,
    winner_bid_id: l.winnerBidId || null,
    winner_contact_id: l.winnerContactId || null,
    winner_bid_amount: l.winnerBidAmount ?? null,
    result: l.result || null,
    withdrawn_at: l.withdrawnAt || null,
    withdrawn_reason: l.withdrawnReason || null,
    consigner_rate: l.consignerRate ?? null,
    extra_fees: l.extraFees ?? 0,
    view_count: l.viewCount ?? 0,
    data: l,
  };
}

export async function fetchAuctionLots(): Promise<AuctionLot[]> {
  /* Dual-book read scope: official → blue rows only; red → everything.
     This is the INTERNAL Auctions module view; the public storefront read
     (storefrontRead.server.ts) is a separate server-side path and is NOT
     governed by the operator's per-tab mode. */
  let q = supabase().from("auction_lots").select("*").is("deleted_at", null);
  q = withBlueScope(q, readOfficialMode());
  const { data, error } = await q.order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r: unknown) => rowToLot(r as AuctionLotRow));
}

export async function upsertAuctionLot(l: AuctionLot): Promise<void> {
  const row = lotToRow(l);
  const sb = supabase();
  /* Dual-book colour set at birth, preserved on edit. */
  let exists = false;
  if (row.id) {
    const { data } = await sb
      .from("auction_lots")
      .select("id")
      .eq("id", row.id)
      .maybeSingle();
    exists = !!data;
  }
  const { error } = await sb
    .from("auction_lots")
    .upsert(stampOnCreate(row, exists, readOfficialMode()), { onConflict: "id" });
  if (error) throw error;
}

export async function softDeleteAuctionLot(id: string): Promise<void> {
  const { error } = await supabase()
    .from("auction_lots")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/* Routed through resilientChannel's subscribeTable — reconnects + re-fetches
   on self-hosted Realtime drops, unique channel name per call. */
export function subscribeToAuctionLots(onChange: () => void): () => void {
  const unsubTable = subscribeTable("auction_lots", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}
