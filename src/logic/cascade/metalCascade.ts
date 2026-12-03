/* Metal stock → books cascade (2026-07-06).
 *
 * Posts a balanced debit/credit journal pair for each value-bearing INTERNAL
 * metal-ledger event, so the metal stock's value and its casting loss flow into
 * the double-entry books + P&L. Mirrors workOrderCascade.ts exactly:
 * `createEntryPair` into `accounting_entries`, idempotent on a deterministic
 * `TMET-<metalTxnId>`, entity-scoped, best-effort (never blocks the metal write).
 *
 * PHASE 1 scope — only the events with NO document equivalent (so no double-count
 * with the PI/SI document cascade): waste (casting loss), consume (metal into a
 * piece), weigh-in adjust (±), scrap_return. Purchase + raw-sale are deliberately
 * NOT posted here (they can post via the document cascade). See the brief:
 * metals-books-integration-2026-07-06 §"#1 correctness risk".
 *
 * Cost basis: the metal txn's own `totalValue` (weightG × priceG at the time),
 * never spot — Ben's call. Metal is OJ / EUR only.
 */

"use client";

import { supabase } from "@/lib/supabase/client";
import { createEntryPair, type EntryDraft } from "@/lib/supabase/accountingEntriesRepo";
import { glForMetal, type MetalRole } from "@/logic/cascade/glAccountMap";
import { type MetalTransaction, TXN_TYPE_LABEL } from "@/data/metal-transactions";

export type MetalCascadeResult =
  | { status: "fired"; transactionId: string }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string };

/** Map a NON-reversal metal txn to its GL role (Phase 1 event set only).
 *  Everything not listed — purchase, sell, alloy_in/out, allocate, release,
 *  price_update — posts nothing in Phase 1 and returns null. Exported for tests. */
export function metalRoleFor(txn: Pick<MetalTransaction, "type" | "weightG" | "refType">): MetalRole | null {
  switch (txn.type) {
    case "waste":
      return "casting-loss";
    case "consume":
      return "consume-to-piece";
    case "scrap_return":
      return "scrap-return";
    case "adjust":
      /* An OPENING safe count (refType 'opening') SETS the book's starting
         position — an opening-balance EQUITY event, never income/expense. Only a
         non-opening adjust (monthly vault check, manual correction) is a real
         inventory variance gain/loss. Missing this split booked the whole opening
         inventory as day-one profit. */
      if (txn.refType === "opening")
        return txn.weightG < 0 ? "opening-shrink" : txn.weightG > 0 ? "opening-gain" : null;
      return txn.weightG < 0 ? "weigh-shrinkage" : txn.weightG > 0 ? "weigh-gain" : null;
    default:
      return null;
  }
}

/** Cascade one metal txn into the GL. `ledger` (the full metal txn list) is only
 *  needed to resolve the ORIGINAL when `txn` is a reversal counter — pass it when
 *  available so a reversed posting is reversed on the books too.
 *
 *  A reversal counter is stored as type "adjust" with refType "reversal"; posting
 *  it through the plain adjust map would misbook (e.g. a reversed casting loss as a
 *  weigh-gain). So for a reversal we look up the original, take ITS role, and post
 *  the SWAPPED pair — the exact reverse of the original's entry. If the original
 *  can't be resolved, we SKIP rather than post a wrong pair. */
export async function cascadeMetalTxn(
  txn: MetalTransaction,
  ledger?: MetalTransaction[],
): Promise<MetalCascadeResult> {
  const entity = "oj"; // metal is SampleJewelryCo-only

  const isReversal = txn.refType === "reversal" || Boolean(txn.reversesId);
  let role: MetalRole | null;
  let swap = false;
  if (isReversal) {
    let orig: Pick<MetalTransaction, "type" | "weightG" | "refType"> | undefined =
      ledger?.find((r) => r.id === txn.reversesId);
    if (!orig && txn.reversesId) {
      /* Resolve the original from the DB so a reversal reverses the books too,
         even when the caller didn't pass the full ledger (single-row mirror).
         ref_type rides along so a reversed OPENING balance reverses against
         equity, not the P&L variance accounts. */
      try {
        const { data } = await supabase()
          .from("metal_transactions")
          .select("type, weight_g, ref_type")
          .eq("id", txn.reversesId)
          .maybeSingle();
        if (data) orig = { type: data.type as MetalTransaction["type"], weightG: parseFloat(data.weight_g), refType: data.ref_type ?? undefined };
      } catch (err) {
        console.warn("[metalCascade] reversal-original fetch failed (non-fatal):", err);
      }
    }
    role = orig ? metalRoleFor(orig) : null;
    swap = true;
    if (!role) return { status: "skipped", reason: "reversal-original-unresolved" };
  } else {
    role = metalRoleFor(txn);
  }
  if (!role) return { status: "skipped", reason: `no-role-for-${txn.type}` };

  const basePair = glForMetal(role, entity);
  if (!basePair) return { status: "skipped", reason: "no-gl-mapping" };
  const pair = swap
    ? { debit: basePair.credit, credit: basePair.debit, reasoning: `reverse-${basePair.reasoning}` }
    : basePair;

  const amount = Math.abs(txn.totalValue);
  if (!(amount > 0)) return { status: "skipped", reason: "zero-value" };

  /* Idempotency fast-path: skip if a pair tagged with this metal txn id already
     exists (mirrors workOrderCascade). createEntryPair's claimFirst is the
     authoritative once-only guard; this just avoids the round-trip. */
  try {
    const { data } = await supabase()
      .from("accounting_entries")
      .select("id")
      .eq("entity", entity)
      .contains("data", { legacyMetalTxnId: txn.id })
      .limit(1);
    if (data && data.length > 0) return { status: "skipped", reason: "already-cascaded" };
  } catch (err) {
    console.warn("[metalCascade] idempotency check failed (non-fatal):", err);
  }

  const eventDate = (txn.date ?? new Date().toISOString()).slice(0, 10);
  const description =
    `Metal ${TXN_TYPE_LABEL[txn.type]} — ${txn.alloyId}` +
    (swap ? " (reversal)" : "") +
    (txn.note ? ` · ${txn.note}` : "") +
    ` [ref: ${txn.id}]`;

  const baseFields: Omit<EntryDraft, "direction" | "account_code"> = {
    entity,
    type: "journal_auto",
    amount,
    currency: "EUR",
    description,
    status: "posted",
    data: {
      cascadeReasoning: pair.reasoning,
      legacyMetalTxnId: txn.id,
      metalAlloyId: txn.alloyId,
      metalWeightG: txn.weightG,
      ...(txn.ref ? { metalRef: txn.ref } : {}),
    },
  };

  try {
    /* No length cap: metal txn ids double-prefix (`TMET-` + `TXN-castloss-<cardId>`),
       so a 32-char slice can truncate two sibling cards' ids to the SAME claim key —
       the 2nd card's casting loss would then silently return 'already-cascaded' and
       never book. accounting_journal_claims.transaction_id is unbounded `text`, and
       metal txn ids are already deterministic + unique, so the full id is the key. */
    const transactionId = `TMET-${txn.id}`;
    const inserted = await createEntryPair(
      { ...baseFields, direction: "debit", account_code: pair.debit },
      { ...baseFields, direction: "credit", account_code: pair.credit },
      /* Post into the SAME book (blue/red) as the source metal txn — not the
         operator's current view. Critical for reversals: a reversal counter
         copies the original's isBlue, so its GL reversal must land in the same
         book, else the official ledger keeps the un-reversed original. */
      { eventDate, transactionId, claimFirst: true, isBlue: txn.isBlue },
    );
    return { status: "fired", transactionId: inserted[0]?.transaction_id ?? "—" };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[metalCascade] create failed:", msg);
    return { status: "failed", error: msg };
  }
}

/** Cascade a batch of metal txns (e.g. a melt that draws several source legs, or a
 *  reversal that counters several rows). Passes the full batch as the ledger so
 *  reversal counters resolve their originals within the same batch. Best-effort:
 *  a single failure doesn't abort the rest; the caller flags booksOutOfSync. */
export async function cascadeMetalTxnBatch(
  txns: MetalTransaction[],
  ledger?: MetalTransaction[],
): Promise<MetalCascadeResult[]> {
  const full = ledger ?? txns;
  const out: MetalCascadeResult[] = [];
  for (const t of txns) {
    out.push(await cascadeMetalTxn(t, full));
  }
  return out;
}
