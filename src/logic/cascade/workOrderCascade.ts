/* Work Order completion cascade — Phase 12 of accounting-redesign.
 *
 * When a Work Order moves to status="completed" AND has a captured
 * cost (costActualUsd > 0), fire a paired debit/credit entry per the
 * service-type trigger map.
 *
 *   Capitalize to inventory (cost basis) — for production services
 *   that add value to the stone (polishing, lab cert, treatment,
 *   inscription, boiling, study):
 *     Dr A-1500-INV-SINGLES   Cr L-2100-AP-TRADE
 *
 *   Expense — for retail bench services performed on a client item
 *   or after a sale (resize, repair, clean, engrave, appraise,
 *   restring, custom):
 *     Dr E-5500-INSURANCE     Cr L-2100-AP-TRADE
 *
 * Best-effort + idempotent (skip if entries already exist for this WO).
 * Document_id slot left null (WOs aren't documents); the WO id goes
 * into data.legacyWorkOrderId for traceability.
 */

"use client";

import { supabase } from "@/lib/supabase/client";
import {
  createEntryPair,
  type EntryDraft,
} from "@/lib/supabase/accountingEntriesRepo";
import {
  lookupContactUuid,
  lookupStoneUuid,
  lookupParcelUuid,
} from "@/lib/supabase/legacyIdLookup";
import { glForWorkOrder } from "@/logic/cascade/glAccountMap";

type WorkOrderLike = {
  id: string;
  serviceType: string;
  entity: string; // "BR" | "OJ" | "GD"
  status: string;
  costActualUsd?: number;
  stoneId?: string;
  parcelId?: string;
  partnerName: string;
  completedAt?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
};

/* Fix #1 (audit 2026-05-17): GL pair lookup moved to glAccountMap.ts.
   Previously this file used BR's GL codes for all three entities.
   The new helper returns entity-specific codes. */

export type CascadeResult =
  | { status: "fired"; transactionId: string }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string };

function entityToCode(e: string): "br" | "oj" | "gd" | null {
  const lower = e.toLowerCase();
  if (lower === "br" || lower === "oj" || lower === "gd") return lower;
  return null;
}

/* Fire the cascade for a completed WO with captured cost.
   Idempotent — skips if entries with `data.legacyWorkOrderId = wo.id`
   already exist. */
export async function cascadeWorkOrderCompletion(wo: WorkOrderLike): Promise<CascadeResult> {
  if (wo.status !== "completed") {
    return { status: "skipped", reason: "not-completed" };
  }
  if (!wo.costActualUsd || wo.costActualUsd <= 0) {
    return { status: "skipped", reason: "no-captured-cost" };
  }
  const entity = entityToCode(wo.entity);
  if (!entity) {
    return { status: "skipped", reason: `unknown-entity-${wo.entity}` };
  }
  const pair = glForWorkOrder(wo.serviceType, entity);
  if (!pair) {
    console.warn(`[workOrderCascade] unknown serviceType: ${wo.serviceType}`);
    return { status: "skipped", reason: `no-mapping-for-${wo.serviceType}` };
  }

  /* Idempotency — look up entries tagged with this WO id. Migration
     0036 added a GIN index on `data` so the .contains() containment
     query is O(log n) instead of the previous O(N) full-entity scan.

     Fix #6 (audit 2026-05-17): use a deterministic transactionId
     derived from wo.id below so concurrent fires (e.g. two tabs
     completing the same WO) collide on the createEntryPair
     idempotency check. This pre-flight check is the fast path. */
  try {
    const { data } = await supabase()
      .from("accounting_entries")
      .select("id")
      .eq("entity", entity)
      .contains("data", { legacyWorkOrderId: wo.id })
      .limit(1);
    if (data && data.length > 0) {
      return { status: "skipped", reason: "already-cascaded" };
    }
  } catch (err) {
    console.warn("[workOrderCascade] idempotency check failed (non-fatal):", err);
  }

  const eventDate = (wo.completedAt ?? new Date().toISOString()).slice(0, 10);
  const description =
    `WO ${wo.id} complete — ${wo.serviceType}` +
    (wo.partnerName ? ` (counterparty: ${wo.partnerName})` : "") +
    ` [ref: ${wo.id}]`;

  /* Resolve uuid links from legacy ids. */
  const stoneUuid = wo.stoneId ? await lookupStoneUuid(wo.stoneId) : null;
  const parcelUuid = wo.parcelId ? await lookupParcelUuid(wo.parcelId) : null;
  const partnerContactUuid = wo.partnerContactId ? await lookupContactUuid(wo.partnerContactId) : null;

  const baseFields: Omit<EntryDraft, "direction" | "account_code"> = {
    entity,
    type: "journal_auto",
    amount: wo.costActualUsd,
    currency: "USD",
    description,
    stone_id: stoneUuid,
    parcel_id: parcelUuid,
    counterparty_contact_id: partnerContactUuid,
    status: "posted",
    data: {
      cascadeReasoning: pair.reasoning,
      legacyWorkOrderId: wo.id,
      legacyStoneId: wo.stoneId,
      legacyParcelId: wo.parcelId,
      partnerName: wo.partnerName,
    },
  };

  try {
    /* Fix #6: deterministic transactionId — concurrent fires for the
       same WO share this id, so the second hits the createEntryPair
       idempotency short-circuit instead of writing a duplicate pair. */
    const transactionId = `TWO-${wo.id}`.slice(0, 32);
    const inserted = await createEntryPair(
      { ...baseFields, direction: "debit", account_code: pair.debit },
      { ...baseFields, direction: "credit", account_code: pair.credit },
      { eventDate, transactionId },
    );
    return { status: "fired", transactionId: inserted[0]?.transaction_id ?? "—" };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[workOrderCascade] create failed:", msg);
    return { status: "failed", error: msg };
  }
}
