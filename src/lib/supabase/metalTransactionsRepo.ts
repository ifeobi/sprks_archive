/* Metal transactions repository — event ledger for precious-metal
   stock motion. Per-alloy stock / allocated / available are computed
   by replaying transactions in date order. Mirrors the in-memory
   model in src/data/metal-transactions.ts.

   Schema: supabase/migrations/0022_metal_transactions.sql.
   Soft delete via deleted_at. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";
import { fetchAllRows } from "@/lib/supabase/paged";
import { withBlueScope } from "@/lib/mode/blueScope";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import { stampOnCreate } from "@/lib/mode/stampMode";
import type { MetalTransaction } from "@/data/metal-transactions";

type MetalTransactionRow = {
  id: string;
  uuid: string;
  alloy_id: string;
  txn_date: string;
  type: string;
  weight_g: string;
  price_g: string;
  total_value: string;
  ref: string | null;
  ref_type: string | null;
  note: string | null;
  actor: string;
  locked: boolean;
  entity: string;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

function rowToTxn(row: MetalTransactionRow): MetalTransaction {
  const base = (row.data ?? {}) as Partial<MetalTransaction>;
  return {
    ...base,
    id: row.id,
    alloyId: row.alloy_id,
    date: row.txn_date,
    type: row.type as MetalTransaction["type"],
    weightG: parseFloat(row.weight_g),
    priceG: parseFloat(row.price_g),
    totalValue: parseFloat(row.total_value),
    ref: row.ref ?? undefined,
    refType: row.ref_type ?? undefined,
    note: row.note ?? undefined,
    actor: row.actor,
    locked: row.locked,
    /* Owning entity — the dedicated column wins; fall back to the data blob (for
       rows written before the column existed) then to "oj" (gold = SampleJewelryCo). */
    entity: row.entity ?? (base.entity as string | undefined) ?? "oj",
    /* Book (blue/red) from the DB column, so a REVERSAL lands in the same book as
       the row it undoes rather than the live write-time mode. */
    isBlue: (row as { is_blue?: boolean }).is_blue,
  } as MetalTransaction;
}

function txnToRow(t: MetalTransaction): Record<string, unknown> {
  return {
    id: t.id,
    alloy_id: t.alloyId,
    txn_date: t.date,
    type: t.type,
    weight_g: t.weightG.toFixed(4),
    price_g: t.priceG.toFixed(4),
    total_value: t.totalValue.toFixed(2),
    ref: t.ref ?? null,
    ref_type: t.refType ?? null,
    note: t.note ?? null,
    actor: t.actor,
    locked: !!t.locked,
    entity: t.entity ?? "oj", // gold is SampleJewelryCo-only today; Stage 3 gates the VAT wall on this
    /* Only send is_blue when the txn carries an explicit book (a reversal inheriting
       its original's) — stampOnCreate lets an explicit is_blue win, so the counter
       lands in the right book. A normal new row omits it → stamped to the live mode. */
    ...(typeof t.isBlue === "boolean" ? { is_blue: t.isBlue } : {}),
    data: t,
  };
}

export async function fetchMetalTransactions(): Promise<MetalTransaction[]> {
  /* Dual-book read scope: official → blue rows only; red → everything.
     Paged to drain past PostgREST's ~1000-row cap — a single query silently
     dropped ledger rows past 1000, corrupting displayed balances. Secondary
     order by id for stable page boundaries. */
  const official = readOfficialMode(); // sample the book scope ONCE — never re-read per page
  const raw = await fetchAllRows<MetalTransactionRow>(
    (from, to) =>
      withBlueScope(supabase().from("metal_transactions").select("*").is("deleted_at", null), official)
        .order("txn_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    { label: "metal transactions" },
  );
  return raw.map((r) => rowToTxn(r as MetalTransactionRow));
}

/** ALL books, regardless of the live official/internal mode — never blue-scoped.
    The reversal safety checks (already-reversed? would this drive true stock
    negative?) MUST see the whole ledger: the physical metal is one pool shared
    across both books, so a counter posted in one book would be invisible to the
    scoped view of the other — letting the same posting reverse twice, or a
    cross-book draw hide a negative. Display stays scoped via fetchMetalTransactions;
    only the integrity guards read this. Mirrors the client-gold ledger, which is
    unscoped for exactly this reason. */
export async function fetchAllMetalTransactions(): Promise<MetalTransaction[]> {
  /* Unscoped integrity read — MUST see the whole ledger, so paging past the
     ~1000-row cap is critical here (a truncated pool lets the same posting
     reverse twice or hides a cross-book negative). Secondary order by id. */
  const raw = await fetchAllRows<MetalTransactionRow>(
    (from, to) =>
      supabase()
        .from("metal_transactions")
        .select("*")
        .is("deleted_at", null)
        .order("txn_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    { label: "metal transactions (integrity)" },
  );
  return raw.map((r) => rowToTxn(r as MetalTransactionRow));
}

export async function upsertMetalTransaction(t: MetalTransaction): Promise<void> {
  const row = txnToRow(t);
  const sb = supabase();
  /* Dual-book colour set at birth, preserved on edit. */
  let exists = false;
  if (row.id) {
    const { data } = await sb
      .from("metal_transactions")
      .select("id")
      .eq("id", row.id)
      .maybeSingle();
    exists = !!data;
  }
  const { error } = await sb
    .from("metal_transactions")
    .upsert(stampOnCreate(row, exists, readOfficialMode()), { onConflict: "id" });
  if (error) throw error;
}

/** Atomic batch upsert — a SINGLE request so a multi-row batch (e.g. an alloy
    build's alloy_in + its alloy_out source legs) can't half-persist and leave
    fake stock. New ids are colour-stamped on create; existing ids keep their
    book. Throws on error so the caller can await + gate success on no-throw. */
export async function upsertMetalTransactions(txns: MetalTransaction[]): Promise<void> {
  if (!txns.length) return;
  const sb = supabase();
  const mode = readOfficialMode();
  const ids = txns.map((t) => t.id).filter(Boolean);
  const existing = new Set<string>();
  if (ids.length) {
    const { data } = await sb.from("metal_transactions").select("id").in("id", ids);
    for (const r of (data ?? []) as { id: string }[]) existing.add(r.id);
  }
  const rows = txns.map((t) => stampOnCreate(txnToRow(t), existing.has(t.id), mode));
  const { error } = await sb.from("metal_transactions").upsert(rows, { onConflict: "id" });
  if (error) throw error;
}

export async function softDeleteMetalTransaction(id: string): Promise<void> {
  const { error } = await supabase()
    .from("metal_transactions")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/* Routed through resilientChannel's subscribeTable — reconnects + re-fetches
   on self-hosted Realtime drops, unique channel name per call. */
export function subscribeToMetalTransactions(onChange: () => void): () => void {
  const unsubTable = subscribeTable("metal_transactions", onChange);
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubTable();
    unsubMode();
  };
}

/** Durably flag a metal txn whose GL (books) cascade FAILED, so the divergence
 *  is recorded + findable (a retry sweep can act on it) instead of being silently
 *  swallowed while the caller shows success. Stamps the flag into the txn's data
 *  blob; best-effort — a failed flag only forfeits the marker, never throws. */
export async function markMetalBooksOutOfSync(id: string, reason: string): Promise<void> {
  try {
    const sb = supabase();
    const { data } = await sb.from("metal_transactions").select("data").eq("id", id).maybeSingle();
    const prev = ((data?.data as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
    await sb
      .from("metal_transactions")
      .update({
        data: {
          ...prev,
          metalBooksOutOfSync: true,
          metalBooksSyncError: reason.slice(0, 300),
          metalBooksSyncAt: new Date().toISOString(),
        },
      })
      .eq("id", id);
  } catch (err) {
    console.warn("[metalTransactionsRepo] mark-books-out-of-sync failed (non-fatal):", err);
  }
}
