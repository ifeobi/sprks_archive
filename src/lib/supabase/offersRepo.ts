"use client";

/* Offers repository — Supabase mirror for the Desk Inquiry detail
 * offer drafts. Replaces the localStorage-only fallback shipped on
 * 2026-05-17.
 *
 * Schema: supabase/migrations/0031_offers.sql.
 *
 * Wire-shape: the row's `data` JSONB carries everything that isn't
 * already a column. `rowToOffer` rehydrates it back into the legacy
 * Offer type. `offerToRow` flattens an Offer for write.
 */

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { withBlueScope } from "@/lib/mode/blueScope";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import { inheritMode, stampMode } from "@/lib/mode/stampMode";
import type { Offer } from "@/data/offers";

type OfferRow = {
  id: string;
  inquiry_id: string;
  drafted_by_user_id: string | null;
  direction: "sell" | "buy" | null;
  status: string;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

function rowToOffer(row: OfferRow): Offer {
  const data = (row.data ?? {}) as Partial<Offer>;
  return {
    id: row.id,
    inquiryId: row.inquiry_id,
    draftedByUserId: row.drafted_by_user_id ?? "",
    direction: row.direction ?? data.direction,
    status: (row.status as Offer["status"]) ?? "draft",
    options: data.options ?? [],
    text: data.text ?? "",
    eta: data.eta,
    paymentTerms: data.paymentTerms,
    shipping: data.shipping,
    insurance: data.insurance,
    currency: data.currency,
    candidateId: data.candidateId,
    supplierName: data.supplierName,
    sentViaMessageId: data.sentViaMessageId,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function offerToRow(o: Offer): Omit<OfferRow, "created_at" | "updated_at"> {
  return {
    id: o.id,
    inquiry_id: o.inquiryId,
    drafted_by_user_id: o.draftedByUserId || null,
    direction: o.direction ?? "sell",
    status: o.status,
    /* Everything that isn't a column. Keeping the body as JSONB means
       Offer-type evolutions (new fields, renamed fields) don't need a
       follow-up migration. */
    data: {
      options: o.options,
      text: o.text,
      eta: o.eta,
      paymentTerms: o.paymentTerms,
      shipping: o.shipping,
      insurance: o.insurance,
      currency: o.currency,
      candidateId: o.candidateId,
      supplierName: o.supplierName,
      sentViaMessageId: o.sentViaMessageId,
      direction: o.direction,
    },
  };
}

export async function fetchOffers(): Promise<Offer[]> {
  /* Page the whole table in 1000-row windows. Without this, the single
     unbounded select silently stopped at PostgREST's 1000-row default — so
     any offer past the newest 1000 vanished from every screen with NO error
     (a real data bug, not just slow). Same drain shape as fetchContacts /
     fetchAppointments. Order by (created_at desc, id) — `id` is the unique PK,
     making the sort a TOTAL order so successive windows can't overlap or gap
     even when several offers share a created_at. Dual-book read scope
     (official → blue only; red → everything) is reapplied per page. */
  const PAGE = 1000;
  const rows: OfferRow[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase().from("offers").select("*");
    q = withBlueScope(q, readOfficialMode());
    const { data, error } = await q
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const batch = (data ?? []) as OfferRow[];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  return rows.map(rowToOffer);
}

/* Dual-book colour is decided at birth and never re-coloured on edit:
   - existing offer → preserve its stored colour (is_blue omitted on UPDATE);
   - new offer → INHERIT the parent inquiry's colour. An offer flows from its
     inquiry, so the parent wins over the ambient mode (in red mode you can be
     viewing a blue inquiry — the offer must match the inquiry, not the view).
     Inquiry unresolved → stamp the LIVE mode (fail-closed: a red-mode offer must
     never silently land blue / in the official book on a parent-read miss). */
export async function upsertOffer(o: Offer): Promise<void> {
  const sb = supabase();
  const row = offerToRow(o);
  const { data: existing } = await sb
    .from("offers")
    .select("id")
    .eq("id", row.id)
    .maybeSingle();
  if (existing) {
    const { error } = await sb.from("offers").upsert(row, { onConflict: "id" });
    if (error) throw error;
    return;
  }
  const { data: parent } = await sb
    .from("inquiries")
    .select("is_blue")
    .eq("legacy_id", o.inquiryId)
    .maybeSingle();
  const payload = parent
    ? inheritMode(row, { is_blue: (parent as { is_blue: boolean | null }).is_blue !== false })
    : stampMode(row, readOfficialMode());
  const { error } = await sb.from("offers").upsert(payload, { onConflict: "id" });
  if (error) throw error;
}

export async function deleteOffer(id: string): Promise<void> {
  const { error } = await supabase().from("offers").delete().eq("id", id);
  if (error) throw error;
}

/** Realtime subscription — fires `onChange()` on any insert / update /
 *  delete to the offers table so the UI can refetch and merge. Routed through
 *  resilientChannel's subscribeTable — reconnects + re-fetches on self-hosted
 *  Realtime drops, unique channel name per call. Also re-fires on a dual-book
 *  mode flip so the consumer re-fetches with the new scope. */
export function subscribeToOffers(onChange: () => void): () => void {
  const unsubTable = subscribeTable("offers", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}
