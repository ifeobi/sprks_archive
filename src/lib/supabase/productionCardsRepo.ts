/* Production cards repository — the OJ Production board (JewelsWorkOrder).
   Schema: supabase/migrations/0093_production_cards.sql.

   `data` holds the FULL card; the queryable columns (lane/status/org/…)
   are denormalised copies for filtering and are NOT the read truth — a
   round-trip rehydrates from `data` so nothing the UI wrote is lost. */

"use client";

import { supabase, rpcError } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";
import { withBlueScope } from "@/lib/mode/blueScope";
import { readOfficialMode, subscribeOfficialModeChange } from "@/lib/mode/officialMode";
import type { JewelsWorkOrder } from "@/logic/stores/productionStore";

type ProductionCardRow = {
  id: string;
  card_id: string;
  lane: string;
  status: string;
  org: string | null;
  product: string | null;
  client: string | null;
  assignee_full: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  revision: number;
  deleted_at: string | null;
  submission_key?: string | null;
};

const cardVersions = new Map<string, number>();
const cardUpdateQueues = new Map<string, Promise<void>>();

function rowToCard(row: ProductionCardRow): JewelsWorkOrder {
  cardVersions.set(row.card_id, row.revision);
  const base = (row.data ?? {}) as unknown as JewelsWorkOrder;
  return {
    ...base,
    id: row.card_id,
    uuid: row.id,
    /* Columns are denormalised copies; `data` wins. Fall back to the
       columns only when a legacy row's data blob lacks the field. */
    lane: base.lane ?? row.lane,
    status: (base.status as JewelsWorkOrder["status"]) ?? (row.status as JewelsWorkOrder["status"]),
  };
}

export async function fetchProductionCards(): Promise<JewelsWorkOrder[]> {
  /* Dual-book read scope: official → blue rows only; red → everything.
     Paged to drain past PostgREST's ~1000-row cap (silent truncation otherwise);
     secondary order by id for stable page boundaries. */
  const PAGE = 1000;
  const official = readOfficialMode();
  const out: JewelsWorkOrder[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase()
      .from("production_cards")
      .select("id,card_id,lane,status,org,product,client,assignee_full,data,created_at,updated_at,deleted_at,submission_key,revision")
      .is("deleted_at", null);
    q = withBlueScope(q, official);
    const { data, error } = await q
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw rpcError(error);
    const rows = data ?? [];
    for (const r of rows) out.push(rowToCard(r as ProductionCardRow));
    if (rows.length < PAGE) break;
  }
  return out;
}

export async function upsertProductionCard(c: JewelsWorkOrder): Promise<void> {
  const prior = cardUpdateQueues.get(c.id) ?? Promise.resolve();
  const run = prior.catch(() => undefined).then(async () => {
    const expectedVersion = cardVersions.get(c.id);
    /* A freshly submitted card is revision 0 (the bump trigger is BEFORE UPDATE,
       so an insert never fires it). Only an ABSENT entry means "never seen from
       the server" — `!expectedVersion` would also reject the legitimate 0 and
       freeze every new card out of the board. */
    if (expectedVersion == null) {
      throw new Error(`production card ${c.id} has no server version; refresh before editing`);
    }
    const payload: Record<string, unknown> = { ...c };
    delete payload.uuid;
    const { data, error } = await supabase().rpc("update_production_card_cas", {
      p_card_id: c.id,
      p_card: payload,
      p_expected_revision: expectedVersion,
    });
    if (error) throw rpcError(error);
    if (!data) throw new Error("update_production_card_cas returned no receipt");
    rowToCard(data as ProductionCardRow);
  });
  cardUpdateQueues.set(c.id, run);
  try {
    await run;
  } finally {
    if (cardUpdateQueues.get(c.id) === run) cardUpdateQueues.delete(c.id);
  }
}

/** Submit the complete atelier unit of work. The database allocates the card
 * id, freezes the supplied current-pricing snapshot, reserves BR material, and
 * creates the paired documents in one idempotent transaction. */
export async function createProductionCard(card: JewelsWorkOrder): Promise<JewelsWorkOrder> {
  if (!card.submissionId) {
    throw new Error("createProductionCard: submissionId is required");
  }
  const { data: submittedRow, error: submitError } = await supabase().rpc(
    "submit_production_card",
    {
      p_card: card,
      p_submission_key: card.submissionId,
      p_is_blue: readOfficialMode(),
    },
  );
  if (!submitError && submittedRow) {
    return rowToCard(submittedRow as ProductionCardRow);
  }
  /* Atomic submission is the production contract. A missing migration or any
     business/database refusal is a failed create, never an old-path insert. */
  throw rpcError(submitError, "submit_production_card returned no receipt");

}

/** Cancel/delete one submitted atelier card together with its BR hold/draw and
 *  unbooked intercompany pair. The returned row is the database receipt; no
 *  optimistic local success is allowed for this material/document mutation. */
export async function cancelProductionCard(
  cardId: string,
  options: { hardDelete?: boolean; reason?: string } = {},
): Promise<JewelsWorkOrder> {
  const { data, error } = await supabase().rpc("cancel_production_card", {
    p_card_id: cardId,
    p_hard_delete: options.hardDelete === true,
    p_reason: options.reason ?? "Production cancelled",
  });
  if (error) throw rpcError(error);
  if (!data) throw new Error("cancelProductionCard: database returned no receipt");
  return rowToCard(data as ProductionCardRow);
}

/** Atomically consume, close out, or release the card's BR material according
 * to its frozen submission contract, and return the durable card receipt. */
export async function finalizeProductionMaterial(cardId: string): Promise<JewelsWorkOrder> {
  const { data, error } = await supabase().rpc("finalize_atelier_material", {
    p_card_id: cardId,
  });
  if (error) throw rpcError(error);
  if (!data) throw new Error("finalize_atelier_material returned no receipt");
  return rowToCard(data as ProductionCardRow);
}

/** Durably cancel the unused paired transfer drafts for a service/no-stock
 * atelier card. The database scopes both rows to this card and returns an
 * idempotent receipt. */
export async function settleAtelierServiceDocuments(cardId: string): Promise<JewelsWorkOrder> {
  const { data, error } = await supabase().rpc("settle_atelier_service_documents", {
    p_card_id: cardId,
  });
  if (error) throw rpcError(error);
  if (!data) throw new Error("settle_atelier_service_documents returned no receipt");
  return rowToCard(data as ProductionCardRow);
}

/** Merge completion receipts, or atomically finalize the card, under a
 * database row lock. This intentionally cannot overwrite the full card. */
export async function checkpointProductionCard(
  cardId: string,
  /* Kept in lockstep with the receipt whitelist in
     20260728130000_atelier_completion_checkpoint.sql — a key the database does
     not accept is refused outright, so this type IS the contract. */
  receipts: Pick<JewelsWorkOrder, "finishedStockMintedAt" | "intercoPostedAt">,
  complete = false,
): Promise<JewelsWorkOrder> {
  /* commitDraft/discardDraft acknowledge after their durable write has been
     scheduled, but this checkpoint can reach Postgres a few milliseconds
     before the document mirror. Retry only that narrowly identified visibility
     race. Every other refusal returns immediately, and the database still owns
     the final success boundary. */
  const maxAttempts = complete ? 6 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const { data, error } = await supabase().rpc("checkpoint_production_card", {
      p_card_id: cardId,
      p_receipts: receipts,
      p_complete: complete,
    });
    if (!error) {
      if (!data) throw new Error("checkpointProductionCard: database returned no receipt");
      return rowToCard(data as ProductionCardRow);
    }
    const message = String(error.message ?? error);
    const documentMirrorPending =
      message.includes("durably committed") ||
      message.includes("drafts must be cancelled");
    if (!documentMirrorPending || attempt === maxAttempts) throw rpcError(error);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("checkpointProductionCard: completion retry loop exhausted");
}

export async function softDeleteProductionCard(cardId: string): Promise<void> {
  const { error } = await supabase()
    .from("production_cards")
    .update({ deleted_at: new Date().toISOString() })
    .eq("card_id", cardId);
  if (error) throw rpcError(error);
}

/** Subscribe to realtime changes on the production_cards table. Routed through
 *  resilientSubscribe (same wrapper inbox/contacts use): a bare
 *  `.channel().subscribe()` dies silently on the self-hosted Realtime drops that
 *  are routine on Coolify (container restarts, idle disconnects, laptop
 *  sleep/wake), so the shared board would stop updating until a full page reload.
 *  This reconnects on drop AND re-runs the caller's refetch on tab/network wake
 *  (onReconnect), so the board catches up on cards that landed while the socket
 *  was dark. The wrapper also assigns a unique channel name per call, so a
 *  remount / second subscriber never collides on a fixed name. */
export function subscribeToProductionCards(onChange: () => void): () => void {
  const unsubChannel = resilientSubscribe({
    name: "production_cards",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "production_cards" },
        () => onChange(),
      ),
    onReconnect: () => onChange(),
  });
  const unsubMode = subscribeOfficialModeChange(onChange);
  return () => {
    unsubChannel();
    unsubMode();
  };
}
