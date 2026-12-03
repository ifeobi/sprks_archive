/* ═══ Metal Transactions — event-ledger model for precious metals ═══
   Every gram of metal is tracked through transactions. Stock/allocated/available
   are COMPUTED from the transaction ledger, not stored as static values.
   Same pattern as Parcels where avail = ct - allocated subs.

   Gold = money. Every transaction is auditable.

   Phase A mock data. Phase B: replace with API endpoint. */
/* eslint-disable */

/* ─── Transaction type definitions ─── */

export type MetalTxnType =
  | "purchase"       // Buy from supplier → +stock
  | "alloy_in"       // Created by alloying (target side) → +stock
  | "alloy_out"      // Consumed in alloying (source side) → -stock
  | "allocate"       // Reserve for WO → +allocated
  | "consume"        // WO completed, metal in the piece → -stock, -allocated
  | "release"        // WO cancelled, metal returned → -allocated
  | "waste"          // Casting/finishing loss → -stock, -allocated
  | "scrap_return"   // Scrap recovered from production → +stock
  | "sell"           // Sell excess metal → -stock
  | "adjust"         // Inventory correction (weigh & reconcile) → ±stock
  | "price_update";  // Spot price changed (no weight effect)

export type MetalTransaction = {
  id: string;
  alloyId: string;
  date: string;
  type: MetalTxnType;
  weightG: number;       // positive = in, negative = out (0 for price_update)
  priceG: number;        // price/gram at time of transaction
  totalValue: number;    // |weightG| × priceG — always positive
  ref?: string;          // linked entity: WO26-xxx, PO-xxx, SO-xxx
  refType?: string;      // wo, purchase_order, sale_order, alloy_batch
  note?: string;         // human description
  actor: string;         // who did this (DT, BA, System, etc.)
  locked: boolean;       // reconciled = can't edit
  /* Owning entity for the metal motion. Gold is SampleJewelryCo-only TODAY, so writes
     stamp "oj"; the column exists from Stage 1 so Stage 3's VAT wall (BR holds no
     gold) has something to gate on. NOT enforced yet — additive only. */
  entity?: string;
  /* Reversal link (append-only take-back — RED tier per UNDO_STANDARD): when this
     row is a COUNTER-posting that undoes another, `reversesId` is the id of the row
     it reverses. A row is "reversed" iff the ledger contains a row whose reversesId
     equals its id — DERIVED, never back-stamped, so the original stays immutable and
     the state is reproducible from the stream alone. Round-trips via the repo's data
     blob. Reversing NEVER deletes: gold is money, every motion stays on the book. */
  reversesId?: string;
  /* Dual-book flag (official/blue vs internal/red). Mirrors the DB `is_blue` column;
     populated by the repo on read. A REVERSAL must land in the SAME book as the row
     it undoes (else the official ledger keeps the mistake), so buildOneCounter copies
     it and the repo stamps it explicitly rather than using the live write-time mode.
     Undefined on a seed/unstamped row → the repo defaults it to the current mode. */
  isBlue?: boolean;
};

/* ─── Transaction type metadata ─── */

export const TXN_TYPE_LABEL: Record<MetalTxnType, string> = {
  purchase: "Purchase",
  alloy_in: "Alloy In",
  alloy_out: "Alloy Out",
  allocate: "Allocate",
  consume: "Consumed",
  release: "Released",
  waste: "Waste",
  scrap_return: "Scrap Return",
  sell: "Sell",
  adjust: "Adjustment",
  price_update: "Price Update",
};

export type TxnPillTone = "green" | "orange" | "red" | "blue" | "gray";

export const TXN_TYPE_TONE: Record<MetalTxnType, TxnPillTone> = {
  purchase: "green",
  alloy_in: "green",
  alloy_out: "orange",
  allocate: "orange",
  consume: "red",
  release: "blue",
  waste: "red",
  scrap_return: "green",
  sell: "gray",
  adjust: "blue",
  price_update: "gray",
};

/* ─── Cast → stock draw (production CAST consumes physical metal) ───────────
   A piece's cast DRAWS its gross grams out of the matching alloy's physical
   stock as a `consume` txn. The id is DETERMINISTIC on the card id, so the
   repo's upsert(onConflict:"id") makes a re-post write the SAME row — never a
   double-draw. The LEDGER ROW is the source of truth for idempotency; the
   card's metalConsumedTxnId is a convenience marker, not the gate. A `consume`
   reduces stock directly (computeAlloyState clamps the unreserved allocated
   leg to 0), so no prior `allocate` is needed. */

export function castConsumeTxnId(cardId: string): string {
  return `TXN-cast-${cardId}`;
}

export function buildCastConsumeTxn(args: {
  cardId: string;
  alloyId: string;
  grossG: number;
  priceG: number;
  date: string;
  actor: string;
  refType?: string; // "wo" (single piece) | "tree" (poured tree share)
  note?: string;
  entity?: string;
}): MetalTransaction {
  const w = Math.abs(args.grossG);
  return {
    id: castConsumeTxnId(args.cardId),
    alloyId: args.alloyId,
    date: args.date,
    type: "consume",
    weightG: -w, // out of stock
    priceG: args.priceG,
    totalValue: Math.round(w * args.priceG * 100) / 100,
    ref: args.cardId,
    refType: args.refType ?? "wo",
    note: args.note,
    actor: args.actor,
    locked: false,
    entity: args.entity ?? "oj",
  };
}

/* ─── Cast → casting LOSS (the metal that vaporised / wasn't recovered) ─────────
   When a poured tree is weighed, the metal that LEFT the lot (the piece's poured
   share) becomes the finished piece + the recovered sprue + a real LOSS. The piece
   draws as `consume` (above); this posts the LOSS as a `waste` — so the loss reduces
   the fine-gold backbone instead of hiding inside the consume, and the recovered
   sprue stays in stock. Deterministic id on the card, separate from the consume id,
   so re-posting it (the retry path, after a failed/offline weigh) re-writes the SAME
   loss row (onConflict:"id") — never double-counts. The loss grams come from
   castingLossGrams(poured − piece − recovered). */

export function castWasteTxnId(cardId: string): string {
  return `TXN-castloss-${cardId}`;
}

export function buildCastWasteTxn(args: {
  cardId: string;
  alloyId: string;
  lossG: number;
  priceG: number;
  date: string;
  actor: string;
  refType?: string; // "wo" | "tree"
  note?: string;
  entity?: string;
}): MetalTransaction {
  const w = Math.abs(args.lossG);
  return {
    id: castWasteTxnId(args.cardId),
    alloyId: args.alloyId,
    date: args.date,
    type: "waste",
    weightG: -w, // loss out of stock — reduces the fine-gold backbone
    priceG: args.priceG,
    totalValue: Math.round(w * args.priceG * 100) / 100,
    ref: args.cardId,
    refType: args.refType ?? "tree",
    note: args.note,
    actor: args.actor,
    locked: false,
    entity: args.entity ?? "oj",
  };
}

/* ─── Goods-in receive → purchase (order finalize posts the metal) ───────────
   Receiving a metal order used to be paper-only: the order reached "In stock"
   while the metal ledger never heard about it — two systems, one silently
   stale. Finalizing a metal order item now posts ONE purchase row, weighed at
   receive (the atelier weighs what actually arrived, not what the paper says).
   The id is DETERMINISTIC on the order item (one item = one metal line), so a
   re-finalize / retry upserts the SAME row — never a double-receive. */

export function receivePurchaseTxnId(orderItemId: string): string {
  return `TXN-po-${orderItemId}`;
}

export function buildReceivePurchaseTxn(args: {
  orderItemId: string;
  alloyId: string;
  grams: number;
  priceG: number; // €/g at receive; 0 = honestly unpriced
  date: string;
  actor: string;
  docNo?: string;
  description?: string;
  entity?: string;
}): MetalTransaction {
  const w = Math.abs(args.grams);
  return {
    id: receivePurchaseTxnId(args.orderItemId),
    alloyId: args.alloyId,
    date: args.date,
    type: "purchase",
    weightG: w,
    priceG: args.priceG,
    totalValue: Math.round(w * args.priceG * 100) / 100,
    ref: args.orderItemId,
    refType: "purchase_order",
    note:
      `Received${args.description ? ` ${args.description}` : ""}` +
      (args.docNo ? ` (${args.docNo})` : "") +
      ` — weighed ${w}g at receive`,
    actor: args.actor,
    locked: false,
    entity: args.entity ?? "oj",
  };
}

/* Should finalizing this metal order post a +stock `purchase` row? ONLY an
   inbound buy: a `purchase` ADDS stock (buildReceivePurchaseTxn → +weightG), so
   firing it on an OUTBOUND order (a sale) would grow stock by the sold grams —
   sell 100g and the vault reads +100g. The sale-side draw isn't built, so an
   outbound metal order finalizes on paper with stock untouched rather than
   posting the wrong sign. Also needs a mapped alloy and a single metal line
   (a multi-metal document collapses to one item that only carries the first
   alloy — booking it would silently skip the rest). Pure so the money rule is
   unit-tested, and the drawer calls it as the single source of truth. */
export function shouldBookMetalReceive(args: {
  kind: string;
  direction: "in" | "out" | string;
  metalId?: string | null;
  metalLineCount: number;
}): boolean {
  return (
    args.kind === "metal" &&
    args.direction === "in" &&
    !!args.metalId &&
    args.metalLineCount <= 1
  );
}

/* ─── Goods-out ship → sell (the OUTBOUND twin — a sale DRAWS stock) ──────────
   The inbound path books a `purchase` (+stock). An outbound metal order is a
   SALE: finalizing it must REMOVE the shipped grams, never leave stock inflated.
   `buildShipSellTxn` posts a `sell` (−stock) with a deterministic id on a DISTINCT
   `TXN-so-` prefix (never collides with the inbound `TXN-po-` row), so a
   re-finalize / retry upserts the SAME sell — never a double-draw. Same guardrails
   as the receive side: only an OUTBOUND, mapped-alloy, single-metal-line order draws
   (a multi-metal collapse or an unmapped alloy must not silently draw the wrong
   thing). */

export function shipSellTxnId(orderItemId: string): string {
  return `TXN-so-${orderItemId}`;
}

export function buildShipSellTxn(args: {
  orderItemId: string;
  alloyId: string;
  grams: number;
  priceG: number; // €/g of sale proceeds; 0 = honestly unpriced
  date: string;
  actor: string;
  docNo?: string;
  description?: string;
  entity?: string;
}): MetalTransaction {
  const w = Math.abs(args.grams);
  return {
    id: shipSellTxnId(args.orderItemId),
    alloyId: args.alloyId,
    date: args.date,
    type: "sell",
    weightG: -w, // out of stock — selling metal REDUCES the book
    priceG: args.priceG,
    totalValue: Math.round(w * args.priceG * 100) / 100,
    ref: args.orderItemId,
    refType: "sale_order",
    note:
      `Shipped${args.description ? ` ${args.description}` : ""}` +
      (args.docNo ? ` (${args.docNo})` : "") +
      ` — weighed ${w}g at ship`,
    actor: args.actor,
    locked: false,
    entity: args.entity ?? "oj",
  };
}

/* Should finalizing this metal order post a −stock `sell` row? The mirror of
   shouldBookMetalReceive for the OUTBOUND side: only an outbound, mapped-alloy,
   single-metal-line order draws stock. Everything else (an inbound buy, an unmapped
   alloy, a multi-metal collapse) must NOT auto-draw. Pure so the money rule is
   unit-tested; the drawer is the single caller. */
export function shouldDrawMetalShip(args: {
  kind: string;
  direction: "in" | "out" | string;
  metalId?: string | null;
  metalLineCount: number;
}): boolean {
  return (
    args.kind === "metal" &&
    args.direction === "out" &&
    !!args.metalId &&
    args.metalLineCount <= 1
  );
}

/* ─── Alloy-build attempt idempotency ─────────────────────────────────────────
   An alloy BUILD persists a batch (one alloy_in + its alloy_out source legs) in a
   single atomic upsert. If that upsert COMMITS but the response is lost (timeout /
   dropped connection), the caller sees only a rejected promise — it cannot tell
   "committed" from "never written". A naive retry that mints fresh ids would
   DOUBLE-POST the batch: stock built AND drawn twice = ledger/inventory corruption
   on the one thing that's literally money.

   So a retry of the SAME build attempt must reuse the SAME transaction ids. The
   repo's upsert(onConflict:"id") then re-writes the SAME rows — a no-op — instead
   of new ones. `resolveAlloyBuildIds` is the per-attempt id allocator: it returns
   the prior attempt's ids+batchId when the build SIGNATURE matches (a retry), and
   mints a fresh set otherwise (a genuinely new build). The caller KEEPS the pending
   attempt across an uncertain failure (so the retry reuses ids) and CLEARS it after
   a CONFIRMED save (so a deliberate identical repeat build mints fresh ids — not a
   silent no-op).

   Why per-attempt ids and NOT a deterministic content-hash id: a content hash keyed
   on (alloy, grams, date) would collapse a legitimate second identical build into
   the first and silently lose it. Per-attempt reuse only ever collapses an actual
   retry of a not-yet-confirmed attempt; once a save is confirmed the slate is
   cleared, so real repeat builds always get new ids. Same idempotency principle as
   castConsumeTxnId above, but keyed on the live attempt rather than a stable card. */

export type AlloyBuildAttempt = {
  /** The build spec this id-set belongs to — a retry matches; a changed spec doesn't. */
  sig: string;
  /** Transaction ids, in leg order: [alloy_in, alloy_out 24K, (alloy_out Ag)]. */
  ids: string[];
  /** The batch ref shared by every leg (ties the legs together in the ledger). */
  batchId: string;
  /** Dual-book flag captured on the FIRST attempt and reused on every retry. A
      batch's rows are rebuilt from form state each attempt, so without a captured
      book a retry after a mode flip would re-stamp them — and because the row now
      carries an explicit is_blue, the idempotent ON-CONFLICT UPDATE would overwrite
      the already-committed row's book. Set by the caller once the mode is sampled. */
  isBlue?: boolean;
};

/** Stable signature for an alloy-build attempt. A retry of the same Confirm (same
    alloy, target, date and recipe legs) produces the same string; any change — a
    different target, a different leg gram, or a leg appearing/disappearing — makes a
    new one, so a changed build is treated as a fresh intent (fresh ids). The legs are
    the melt's real draws (24K + Ag + Cu/Pd from planMelt), so the base-metal legs are
    part of the identity now, not just fine + silver. */
export function alloyBuildSignature(parts: {
  alloyId: string;
  targetG: number;
  date: string;
  legs: { alloyId: string; grossG: number }[];
}): string {
  const legSig = parts.legs.map((l) => `${l.alloyId}:${l.grossG}`).join(",");
  return [parts.alloyId, parts.targetG, parts.date, legSig].join("|");
}

/** Decide the transaction ids for an alloy-build attempt. Reuses `pending` when its
    signature + leg count match (a retry → upsert no-ops on identical ids); mints a
    fresh set otherwise. Pure: id minting is injected so it's deterministic to test. */
export function resolveAlloyBuildIds(
  pending: AlloyBuildAttempt | null,
  sig: string,
  legCount: number,
  mintId: () => string,
  mintBatchId: () => string,
): AlloyBuildAttempt {
  if (pending && pending.sig === sig && pending.ids.length === legCount) {
    return pending; // same attempt retried — keep ids so the commit-then-lost-response retry is a no-op
  }
  const ids = Array.from({ length: legCount }, () => mintId());
  return { sig, ids, batchId: mintBatchId() };
}

/* ─── Reversal — the append-only take-back (RED tier per UNDO_STANDARD) ────────
   A wrong metal posting is NEVER deleted (gold = money; the audit story must
   survive). It is undone by posting a COUNTER row whose ledger effect is the exact
   inverse of the original, linked back via `reversesId`. computeAlloyState replays
   both, so stock/allocated/available land back where they were before the mistake.

   Ownership boundary: `consume`/`waste` come from PRODUCTION (a cast draw), so they
   are reversed by un-posting the cast in the work order, NOT from the Metals ledger.
   `price_update` has no weight effect. Those, plus locked rows, rows already
   reversed, and reversal rows themselves, are ineligible here. */

export function reverseTxnId(origId: string): string {
  return `TXN-rev-${origId}`;
}

/** A row is reversed iff the ledger carries its counter (reversesId === id). */
export function isReversed(id: string, txns: MetalTransaction[]): boolean {
  return txns.some((t) => t.reversesId === id);
}

export type ReversalEligibility =
  | { ok: true; kind: "single" | "batch" }
  | { ok: false; reason: "production" | "noeffect" | "locked" | "isReversal" | "already" };

/** Can this row be reversed from the Metals ledger, and is it a single row or a
    whole melt batch? Pure — decides both the button's enabled state and its tooltip. */
export function reversalEligibility(t: MetalTransaction, txns: MetalTransaction[]): ReversalEligibility {
  if (t.type === "consume" || t.type === "waste") return { ok: false, reason: "production" };
  if (t.type === "price_update") return { ok: false, reason: "noeffect" };
  if (t.locked) return { ok: false, reason: "locked" };
  if (t.refType === "reversal" || t.reversesId) return { ok: false, reason: "isReversal" };
  if (isReversed(t.id, txns)) return { ok: false, reason: "already" };
  return { ok: true, kind: t.refType === "alloy_batch" ? "batch" : "single" };
}

export const REVERSAL_INELIGIBLE_MSG: Record<
  Exclude<ReversalEligibility, { ok: true }>["reason"],
  string
> = {
  production: "This came from production — reverse it in the work order.",
  noeffect: "A price update moves no metal — nothing to reverse.",
  locked: "This row is reconciled (locked) — it can't be reversed.",
  isReversal: "This row is already a reversal.",
  already: "This row has already been reversed.",
};

/** Raw running stock for one alloy — the SAME math as computeAlloyState but WITHOUT
    the max(0) clamp, so a reversal that would drive true stock below zero is caught
    (the clamp would otherwise hide it). */
export function rawStockG(alloyId: string, txns: MetalTransaction[]): number {
  let s = 0;
  for (const t of txns) {
    if (t.alloyId !== alloyId) continue;
    switch (t.type) {
      case "purchase":
      case "alloy_in":
      case "scrap_return":
        s += Math.abs(t.weightG);
        break;
      case "alloy_out":
      case "sell":
      case "consume":
      case "waste":
        s -= Math.abs(t.weightG);
        break;
      case "adjust":
        s += t.weightG;
        break;
    }
  }
  return Math.round(s * 1000) / 1000;
}

/** The counter row that inverts ONE original row's ledger effect. Stock-moving
    types invert via a signed `adjust`; allocate/release invert into each other
    (keeping the original ref + refType so the WO/Allocations view stays coherent). */
function buildOneCounter(orig: MetalTransaction, actor: string, date: string): MetalTransaction {
  const w = Math.abs(orig.weightG);
  const base = {
    id: reverseTxnId(orig.id),
    alloyId: orig.alloyId,
    date,
    priceG: orig.priceG,
    /* Mirror the ORIGINAL's money figure (the sale proceeds / purchase cost it
       undoes), not a re-derivation at the current metal price — so a sell posted
       at a price different from spot reverses to the exact euros it booked and the
       audit story ties out one-to-one. Grams are the ledger's real invariant and
       are inverted separately below; allocate/release carry no value (set to 0). */
    totalValue: orig.totalValue,
    actor,
    locked: false,
    entity: orig.entity ?? "oj",
    /* Land the counter in the SAME book as the row it reverses — never the live
       write-time mode — so reversing an official row while in internal mode can't
       leave the official ledger with the mistake still on it. A seed/legacy row
       carries no explicit book (isBlue undefined) → default to official (blue):
       seed postings are the opening official position, and this stops the counter
       from silently falling to the live write-time mode (which, being red, would
       vanish from the scoped official view and let the row reverse twice). */
    isBlue: orig.isBlue ?? true,
    reversesId: orig.id,
    note: `Reversal of ${orig.id}${orig.note ? ` — ${orig.note}` : ""}`,
  };
  if (orig.type === "allocate") {
    return { ...base, type: "release", weightG: w, ref: orig.ref, refType: orig.refType, totalValue: 0 };
  }
  if (orig.type === "release") {
    return { ...base, type: "allocate", weightG: w, ref: orig.ref, refType: orig.refType, totalValue: 0 };
  }
  /* purchase/scrap_return/alloy_in added stock → remove it; sell/alloy_out removed
     stock → add it back; adjust → the exact negation of its signed weight. */
  let counterWeight: number;
  switch (orig.type) {
    case "purchase":
    case "scrap_return":
    case "alloy_in":
      counterWeight = -w;
      break;
    case "sell":
    case "alloy_out":
      counterWeight = w;
      break;
    case "adjust":
      counterWeight = -orig.weightG;
      break;
    default:
      counterWeight = -orig.weightG;
  }
  return { ...base, type: "adjust", weightG: counterWeight, ref: reverseTxnId(orig.id), refType: "reversal" };
}

export type ReversalPlan =
  | { ok: true; counters: MetalTransaction[] }
  | { ok: false; reason: string };

/** Plan the counter-posting(s) that reverse a ledger row. For a melt batch (any
    leg of an alloy_batch), reverses the WHOLE batch atomically — the alloy_in and
    every alloy_out leg — so the fine-gold backbone returns to its pre-melt value
    exactly. Blocks (never partial) when the reversal would drive any alloy's true
    stock negative (e.g. the built metal was already sold/used). Deterministic ids
    make a re-post idempotent (upsert no-ops). */
export function planReversal(
  orig: MetalTransaction,
  txns: MetalTransaction[],
  opts: { actor: string; date: string },
): ReversalPlan {
  const elig = reversalEligibility(orig, txns);
  if (!elig.ok) return { ok: false, reason: REVERSAL_INELIGIBLE_MSG[elig.reason] };

  const rows: MetalTransaction[] =
    elig.kind === "batch" && orig.ref
      ? txns.filter((t) => t.ref === orig.ref && t.refType === "alloy_batch" && !t.reversesId)
      : [orig];

  /* Every leg must itself be eligible — a batch is reversed as a WHOLE or not at
     all. The triggering leg passed reversalEligibility, but a SIBLING leg could be
     locked (reconciled) or already reversed on its own; counter-posting the rest
     would half-reverse the melt and desync the fine-gold backbone. Reject the whole
     batch (never partial) if any leg is locked or already reversed. */
  if (!rows.length) return { ok: false, reason: "Nothing to reverse." };
  for (const r of rows) {
    if (r.locked) {
      return { ok: false, reason: "Part of this batch is reconciled (locked) — it can't be reversed." };
    }
    if (isReversed(r.id, txns)) {
      return { ok: false, reason: "Part of this batch is already reversed." };
    }
  }

  const counters = rows.map((r) => buildOneCounter(r, opts.actor, opts.date));

  /* Negative-stock guard: simulate the full ledger + counters and reject if any
     touched alloy would go below zero (money can't un-exist metal that's gone). */
  const projected = [...txns, ...counters];
  const touched = new Set(counters.map((c) => c.alloyId));
  for (const alloyId of touched) {
    if (rawStockG(alloyId, projected) < -1e-6) {
      return {
        ok: false,
        reason:
          elig.kind === "batch"
            ? "Some of this batch's output has already been used or sold — it can't be reversed."
            : "This metal has already left stock — reversing would drive it negative.",
      };
    }
    /* Stranded-reservation guard (Codex review, 2026-07-05): raw stock alone
       lets a reversal pull metal out from UNDER an outstanding reservation —
       purchase 100 g, reserve 80 g, reverse the purchase → stock 0 with 80 g
       still "Allocated" (a reservation backed by no metal; Available clamps so
       the lie is silent). A stock-REDUCING counter must also leave
       stock − allocated ≥ 0; release the reservations first. */
    const after = computeAlloyState(alloyId, projected, 0);
    if (after.stockG - after.allocatedG < -1e-6) {
      return {
        ok: false,
        reason:
          "Reserved grams depend on this metal — release the reservation(s) first, then reverse.",
      };
    }
  }
  return { ok: true, counters };
}

/* ─── Live mode — the demo-off switch ──────────────────────────────────────────
   The ledger runs on DEMO SEED rows until the real book is opened. The go-live
   act is the OPENING weigh-in: it posts real rows with refType "opening". From
   the moment any opening row exists in the persisted ledger, EVERY reader must
   drop the seed entirely — real bookings never mix with fiction. The rule is
   presence-of-opening-rows (self-evident, atomic with the go-live act itself),
   not a separate flag someone can forget. */

/** Is the persisted ledger live (real book opened)? */
export function ledgerIsLive(dbRows: MetalTransaction[]): boolean {
  return dbRows.some((t) => t.refType === "opening");
}

/** Merge the demo seed with persisted rows. Pre-live: union (DB overrides seed
    by id — the historical behavior). Live: the seed is DROPPED — the merged
    view is the real book only. Sorted date-asc for downstream replay. */
export function mergeSeedAndDb(
  seed: MetalTransaction[],
  dbRows: MetalTransaction[],
): MetalTransaction[] {
  const byId = new Map<string, MetalTransaction>();
  if (!ledgerIsLive(dbRows)) for (const t of seed) byId.set(t.id, t);
  for (const t of dbRows) byId.set(t.id, t);
  return Array.from(byId.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/* ─── Computed state from transactions ─── */

export type AlloyComputedState = {
  stockG: number;
  allocatedG: number;
  availableG: number;
  totalStockValue: number;
  totalAllocValue: number;
};

export function computeAlloyState(
  alloyId: string,
  txns: MetalTransaction[],
  currentPriceG: number,
): AlloyComputedState {
  const mine = txns.filter((t) => t.alloyId === alloyId);

  let stockG = 0;
  /* Allocated is tracked PER REFERENCE (WO / batch): a consume or waste nets
     against ITS OWN ref's outstanding allocation only — never someone else's.
     Before this, allocated was one global pool, so a production cast (which
     posts `consume` with NO prior allocate) silently ATE other work orders'
     reserved grams and Allocated/Available lied after every real cast. Rows
     without a ref share the "" bucket (legacy manual flows net there), and a
     consume exceeding its own allocation clamps at zero instead of leaking
     into other reservations. */
  const allocByRef = new Map<string, number>();
  const bumpAlloc = (ref: string | undefined, delta: number) => {
    const key = ref ?? "";
    allocByRef.set(key, (allocByRef.get(key) ?? 0) + delta);
  };

  for (const t of mine) {
    switch (t.type) {
      case "purchase":
      case "alloy_in":
      case "scrap_return":
        stockG += Math.abs(t.weightG);
        break;
      case "alloy_out":
      case "sell":
        stockG -= Math.abs(t.weightG);
        break;
      case "consume":
      case "waste":
        stockG -= Math.abs(t.weightG);
        bumpAlloc(t.ref, -Math.abs(t.weightG));
        break;
      case "allocate":
        bumpAlloc(t.ref, Math.abs(t.weightG));
        break;
      case "release":
        bumpAlloc(t.ref, -Math.abs(t.weightG));
        break;
      case "adjust":
        stockG += t.weightG; // can be + or -
        break;
      // price_update: no weight effect
    }
  }

  /* Outstanding allocation = Σ per-ref max(0, allocated − consumed − wasted −
     released). An unmatched consume (no allocation under its ref) contributes
     nothing here — it already reduced stock above. */
  let allocatedG = 0;
  for (const v of allocByRef.values()) allocatedG += Math.max(0, v);

  // Clamp to prevent floating-point negatives
  stockG = Math.max(0, Math.round(stockG * 10) / 10);
  allocatedG = Math.max(0, Math.round(allocatedG * 10) / 10);

  return {
    stockG,
    allocatedG,
    availableG: Math.max(0, Math.round((stockG - allocatedG) * 10) / 10),
    totalStockValue: Math.round(stockG * currentPriceG),
    totalAllocValue: Math.round(allocatedG * currentPriceG),
  };
}

/* Running balance for ledger display (cumulative stock after each txn) */
export function computeRunningBalances(
  alloyId: string,
  txns: MetalTransaction[],
): number[] {
  const mine = txns
    .filter((t) => t.alloyId === alloyId)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  let balance = 0;
  return mine.map((t) => {
    switch (t.type) {
      case "purchase":
      case "alloy_in":
      case "scrap_return":
        balance += Math.abs(t.weightG);
        break;
      case "alloy_out":
      case "consume":
      case "waste":
      case "sell":
        balance -= Math.abs(t.weightG);
        break;
      case "adjust":
        balance += t.weightG;
        break;
    }
    return Math.round(balance * 10) / 10;
  });
}

/* Get allocations grouped by WO for allocations tab */
export type WoAllocation = {
  woId: string;
  product: string;
  allocatedG: number;
  consumedG: number;
  wasteG: number;
  status: "reserved" | "in_progress" | "consumed" | "released";
  /** "wo" = production work order · "manual" = operator reservation from
      Metals · "tree" = a poured casting tree's per-piece draw. */
  refType: "wo" | "manual" | "tree";
};

export function getWoAllocations(
  alloyId: string,
  txns: MetalTransaction[],
): WoAllocation[] {
  const mine = txns.filter(
    (t) =>
      t.alloyId === alloyId &&
      t.ref &&
      (t.refType === "wo" || t.refType === "manual" || t.refType === "tree"),
  );

  const woMap = new Map<string, WoAllocation>();
  const released = new Set<string>();

  for (const t of mine) {
    const woId = t.ref!;
    if (!woMap.has(woId)) {
      woMap.set(woId, {
        woId,
        product: t.note?.replace(/^(Allocated|Consumed|Waste|Released).*?for\s+/, "").replace(/^WO-\d+-\d+\s+/, "") || woId,
        allocatedG: 0,
        consumedG: 0,
        wasteG: 0,
        status: "reserved",
        refType: t.refType === "manual" ? "manual" : t.refType === "tree" ? "tree" : "wo",
      });
    }
    const wo = woMap.get(woId)!;

    switch (t.type) {
      case "allocate":
        wo.allocatedG += Math.abs(t.weightG);
        break;
      case "consume":
        wo.consumedG += Math.abs(t.weightG);
        break;
      case "waste":
        wo.wasteG += Math.abs(t.weightG);
        break;
      case "release":
        released.add(woId);
        break;
    }
  }

  /* Status derives from the FINAL numbers, not the row order — the old
     transitional version stamped "consumed" on the first consume row, so a
     partial consumption could never read "in_progress" and its outstanding
     reservation had no Release affordance while still reducing Available.
     released > fully-used (consume+waste cover the allocation) > partially
     used > reserved. A no-allocation bucket (production cast draw) with any
     usage reads "consumed" (0 allocated is trivially covered). */
  for (const wo of woMap.values()) {
    const used = wo.consumedG + wo.wasteG;
    wo.status = released.has(wo.woId)
      ? "released"
      : used > 0 && used >= wo.allocatedG - 0.05
        ? "consumed"
        : used > 0
          ? "in_progress"
          : "reserved";
  }

  return [...woMap.values()];
}

/* ─── Ledger filter types ─── */
export const LEDGER_FILTERS: Array<{ id: string; label: string; types: MetalTxnType[] }> = [
  { id: "all", label: "All", types: [] },
  { id: "purchases", label: "Purchases", types: ["purchase", "sell"] },
  { id: "alloying", label: "Alloying", types: ["alloy_in", "alloy_out"] },
  { id: "production", label: "Production", types: ["allocate", "consume", "release", "waste", "scrap_return"] },
  { id: "adjustments", label: "Adjustments", types: ["adjust", "price_update"] },
];

/* ═══ MOCK TRANSACTION DATA ═══
   Realistic demo history for the seeded metals (replaced by the real GOLD-tab
   import at Stage 4). Transactions are ordered chronologically per alloy.

   CONSERVATION CONTRACT (2026-07-02 overhaul): this seed OBEYS the engine's two
   balances — every alloy_in batch (AB-xxx) has matching alloy_out source legs
   (fine 24K + the era's elemental Cu/Ag/Pd) whose grams sum to the batch gross,
   and the 24K legs carry the exact ×1000/999 gross so the fine-gold backbone
   nets to ZERO across each melt. metal-conservation.test.ts asserts this on the
   REAL seed — if you edit rows here, keep melts conserving or that test fails.
   (Historical batches draw elemental Cu/Ag/Pd — the pre-master era; new builds
   via the bench draw fine 24K + the karat's AGOSI master instead.) */

export const metalTransactions: MetalTransaction[] = [
  /* ═══ FINE GOLD 24K — raw material, source for alloying ═══ */
  // Opening stock: purchased over time from Umicore (sized so every melt below
  // draws real fine gold and ~30g remains on hand today)
  { id: "TXN-001", alloyId: "M-24K", date: "2025-06-01", type: "purchase", weightG: 300, priceG: 128.50, totalValue: 38550, ref: "PO-2025-001", refType: "purchase_order", note: "Initial 24K gold purchase from Umicore", actor: "BA", locked: true },
  { id: "TXN-002", alloyId: "M-24K", date: "2025-09-15", type: "purchase", weightG: 120, priceG: 132.10, totalValue: 15852, ref: "PO-2025-012", refType: "purchase_order", note: "Restocking 24K from Umicore", actor: "BA", locked: true },
  // Alloying out: fine gold drawn into every karat batch (gross = pure ÷ 0.999)
  { id: "TXN-003", alloyId: "M-24K", date: "2025-09-20", type: "alloy_out", weightG: -37.538, priceG: 132.10, totalValue: 4959, note: "Fine gold for 18K Yellow batch (50g target)", actor: "DT", ref: "AB-001", refType: "alloy_batch", locked: true },
  { id: "TXN-004", alloyId: "M-24K", date: "2025-10-05", type: "alloy_out", weightG: -60.060, priceG: 132.10, totalValue: 7934, note: "Fine gold for 18K White batch (80g target)", actor: "DT", ref: "AB-002", refType: "alloy_batch", locked: true },
  { id: "TXN-141", alloyId: "M-24K", date: "2025-11-01", type: "alloy_out", weightG: -60.060, priceG: 132.10, totalValue: 7934, note: "Fine gold for 18K Yellow batch (80g target)", actor: "DT", ref: "AB-007", refType: "alloy_batch", locked: true },
  { id: "TXN-147", alloyId: "M-24K", date: "2025-11-01", type: "alloy_out", weightG: -20.495, priceG: 132.10, totalValue: 2707, note: "Fine gold for 14K White batch (35g target)", actor: "DT", ref: "AB-013", refType: "alloy_batch", locked: true },
  { id: "TXN-005", alloyId: "M-24K", date: "2025-12-10", type: "alloy_out", weightG: -18.769, priceG: 136.20, totalValue: 2556, note: "Fine gold for 18K Rose batch (25g target)", actor: "DT", ref: "AB-003", refType: "alloy_batch", locked: true },
  { id: "TXN-142", alloyId: "M-24K", date: "2025-12-15", type: "alloy_out", weightG: -45.045, priceG: 136.20, totalValue: 6135, note: "Fine gold for 18K White batch (60g target)", actor: "DT", ref: "AB-008", refType: "alloy_batch", locked: true },
  { id: "TXN-006", alloyId: "M-24K", date: "2026-02-01", type: "price_update", weightG: 0, priceG: 139.89, totalValue: 0, note: "Spot price updated €136.20 → €139.89/g", actor: "System", locked: false },
  { id: "TXN-148", alloyId: "M-24K", date: "2026-02-20", type: "alloy_out", weightG: -20.495, priceG: 139.89, totalValue: 2867, note: "Fine gold for 14K White batch (35g target)", actor: "DT", ref: "AB-014", refType: "alloy_batch", locked: true },
  { id: "TXN-007", alloyId: "M-24K", date: "2026-03-05", type: "alloy_out", weightG: -23.423, priceG: 139.89, totalValue: 3277, note: "Fine gold for 14K Yellow batch (40g target)", actor: "DT", ref: "AB-004", refType: "alloy_batch", locked: true },
  { id: "TXN-143", alloyId: "M-24K", date: "2026-03-10", type: "alloy_out", weightG: -37.538, priceG: 139.89, totalValue: 5251, note: "Fine gold for 18K White batch (50g target)", actor: "DT", ref: "AB-009", refType: "alloy_batch", locked: false },
  { id: "TXN-145", alloyId: "M-24K", date: "2026-03-10", type: "alloy_out", weightG: -18.769, priceG: 139.89, totalValue: 2626, note: "Fine gold for 18K Rose batch (25g target)", actor: "DT", ref: "AB-011", refType: "alloy_batch", locked: false },
  { id: "TXN-146", alloyId: "M-24K", date: "2026-03-15", type: "alloy_out", weightG: -32.207, priceG: 139.89, totalValue: 4505, note: "Fine gold for 14K Yellow batch (55g target)", actor: "DT", ref: "AB-012", refType: "alloy_batch", locked: false },
  { id: "TXN-008", alloyId: "M-24K", date: "2026-03-15", type: "purchase", weightG: 52.4, priceG: 139.89, totalValue: 7330, ref: "PO26-004", refType: "purchase_order", note: "Restocking 24K from Umicore", actor: "BA", locked: false },
  { id: "TXN-140", alloyId: "M-24K", date: "2026-03-20", type: "alloy_out", weightG: -37.538, priceG: 139.89, totalValue: 5251, note: "Fine gold for 18K Yellow batch (50g target)", actor: "DT", ref: "AB-005", refType: "alloy_batch", locked: false },
  { id: "TXN-144", alloyId: "M-24K", date: "2026-03-25", type: "alloy_out", weightG: -30.030, priceG: 139.89, totalValue: 4201, note: "Fine gold for 18K White batch (40g target)", actor: "DT", ref: "AB-010", refType: "alloy_batch", locked: false },
  { id: "TXN-009", alloyId: "M-24K", date: "2026-04-01", type: "allocate", weightG: 5.2, priceG: 139.89, totalValue: 727, ref: "AB-015", refType: "alloy_batch", note: "Reserved for the next 18K Yellow alloying batch", actor: "DT", locked: false },
  { id: "TXN-010", alloyId: "M-24K", date: "2026-04-05", type: "allocate", weightG: 7.1, priceG: 139.89, totalValue: 993, ref: "AB-016", refType: "alloy_batch", note: "Reserved for the next 18K White alloying batch", actor: "DT", locked: false },

  /* ═══ 18K YELLOW — production alloy ═══ */
  { id: "TXN-020", alloyId: "M-18Y", date: "2025-09-20", type: "alloy_in", weightG: 50, priceG: 101.50, totalValue: 5075, ref: "AB-001", refType: "alloy_batch", note: "Alloyed from 37.54g 24K + 6.23g Cu + 6.23g Ag", actor: "DT", locked: true },
  { id: "TXN-021", alloyId: "M-18Y", date: "2025-11-01", type: "alloy_in", weightG: 80, priceG: 101.50, totalValue: 8120, ref: "AB-007", refType: "alloy_batch", note: "Alloyed from 60.06g 24K + 9.97g Cu + 9.97g Ag", actor: "DT", locked: true },
  { id: "TXN-022", alloyId: "M-18Y", date: "2026-02-01", type: "price_update", weightG: 0, priceG: 104.91, totalValue: 0, note: "Price updated €101.50 → €104.91/g", actor: "System", locked: false },
  { id: "TXN-023", alloyId: "M-18Y", date: "2026-03-20", type: "alloy_in", weightG: 50, priceG: 104.91, totalValue: 5246, ref: "AB-005", refType: "alloy_batch", note: "Alloyed from 37.54g 24K + 6.23g Cu + 6.23g Ag", actor: "DT", locked: false },
  // Production allocations
  { id: "TXN-024", alloyId: "M-18Y", date: "2026-03-28", type: "allocate", weightG: 1.2, priceG: 104.91, totalValue: 126, ref: "WO26-128", refType: "wo", note: "Resize + Polish", actor: "DT", locked: false },
  { id: "TXN-025", alloyId: "M-18Y", date: "2026-04-02", type: "allocate", weightG: 3.2, priceG: 104.91, totalValue: 336, ref: "WO26-139", refType: "wo", note: "Pendant Design", actor: "DT", locked: false },
  { id: "TXN-026", alloyId: "M-18Y", date: "2026-04-10", type: "allocate", weightG: 14.8, priceG: 104.91, totalValue: 1553, ref: "WO26-136", refType: "wo", note: "Signet Ring", actor: "DT", locked: false },
  // Consumption (completed WOs)
  { id: "TXN-027", alloyId: "M-18Y", date: "2026-04-08", type: "consume", weightG: -1.1, priceG: 104.91, totalValue: 115, ref: "WO26-128", refType: "wo", note: "Resize + Polish — final piece 1.1g", actor: "DT", locked: false },
  { id: "TXN-028", alloyId: "M-18Y", date: "2026-04-08", type: "waste", weightG: -0.1, priceG: 104.91, totalValue: 10, ref: "WO26-128", refType: "wo", note: "Filing waste from resize", actor: "DT", locked: false },
  // Scrap return
  { id: "TXN-029", alloyId: "M-18Y", date: "2026-04-09", type: "scrap_return", weightG: 0.8, priceG: 104.91, totalValue: 84, note: "Sweepings from bench — 18K Yellow recovered", actor: "DT", locked: false },

  /* ═══ 18K WHITE — most-used production alloy ═══ */
  { id: "TXN-040", alloyId: "M-18W", date: "2025-10-05", type: "alloy_in", weightG: 80, priceG: 101.50, totalValue: 8120, ref: "AB-002", refType: "alloy_batch", note: "Alloyed from 60.06g 24K + 11.96g Pd + 7.98g Ag", actor: "DT", locked: true },
  { id: "TXN-041", alloyId: "M-18W", date: "2025-12-15", type: "alloy_in", weightG: 60, priceG: 101.50, totalValue: 6090, ref: "AB-008", refType: "alloy_batch", note: "Alloyed from 45.05g 24K + 8.97g Pd + 5.98g Ag", actor: "DT", locked: true },
  { id: "TXN-042", alloyId: "M-18W", date: "2026-02-01", type: "price_update", weightG: 0, priceG: 104.91, totalValue: 0, note: "Price updated €101.50 → €104.91/g", actor: "System", locked: false },
  { id: "TXN-043", alloyId: "M-18W", date: "2026-03-10", type: "alloy_in", weightG: 50, priceG: 104.91, totalValue: 5246, ref: "AB-009", refType: "alloy_batch", note: "Alloyed from 37.54g 24K + 7.48g Pd + 4.99g Ag", actor: "DT", locked: false },
  { id: "TXN-044", alloyId: "M-18W", date: "2026-03-25", type: "alloy_in", weightG: 40, priceG: 104.91, totalValue: 4196, ref: "AB-010", refType: "alloy_batch", note: "Alloyed from 30.03g 24K + 5.98g Pd + 3.99g Ag", actor: "DT", locked: false },
  // Production allocations (matching woAllocations map)
  { id: "TXN-045", alloyId: "M-18W", date: "2026-03-15", type: "allocate", weightG: 7.2, priceG: 104.91, totalValue: 755, ref: "WO26-125", refType: "wo", note: "Art Deco Ring", actor: "DT", locked: false },
  { id: "TXN-046", alloyId: "M-18W", date: "2026-03-20", type: "allocate", weightG: 6.1, priceG: 104.91, totalValue: 640, ref: "WO26-134", refType: "wo", note: "Eternity Band", actor: "RZ", locked: false },
  { id: "TXN-047", alloyId: "M-18W", date: "2026-04-01", type: "allocate", weightG: 12.4, priceG: 104.91, totalValue: 1301, ref: "WO26-140", refType: "wo", note: "Tennis Bracelet", actor: "DT", locked: false },
  { id: "TXN-048", alloyId: "M-18W", date: "2026-04-07", type: "allocate", weightG: 5.2, priceG: 104.91, totalValue: 546, ref: "WO26-142", refType: "wo", note: "Halo Pendant", actor: "DT", locked: false },
  { id: "TXN-049", alloyId: "M-18W", date: "2026-04-09", type: "allocate", weightG: 4.8, priceG: 104.91, totalValue: 504, ref: "WO26-138", refType: "wo", note: "Solitaire Ring", actor: "DT", locked: false },
  // Consumption from completed WOs
  { id: "TXN-050", alloyId: "M-18W", date: "2026-04-11", type: "consume", weightG: -6.8, priceG: 104.91, totalValue: 713, ref: "WO26-125", refType: "wo", note: "Art Deco Ring — final piece 6.8g", actor: "DT", locked: false },
  { id: "TXN-051", alloyId: "M-18W", date: "2026-04-11", type: "waste", weightG: -0.4, priceG: 104.91, totalValue: 42, ref: "WO26-125", refType: "wo", note: "Casting sprues + filing waste", actor: "DT", locked: false },
  // Scrap recovered
  { id: "TXN-052", alloyId: "M-18W", date: "2026-04-12", type: "scrap_return", weightG: 1.2, priceG: 104.91, totalValue: 126, note: "Sweepings + sprue recovery — 18K White", actor: "DT", locked: false },

  /* ═══ 18K ROSE ═══ */
  { id: "TXN-060", alloyId: "M-18R", date: "2025-12-10", type: "alloy_in", weightG: 25, priceG: 101.50, totalValue: 2538, ref: "AB-003", refType: "alloy_batch", note: "Alloyed from 18.77g 24K + 5.61g Cu + 0.62g Ag", actor: "DT", locked: true },
  { id: "TXN-061", alloyId: "M-18R", date: "2026-03-10", type: "alloy_in", weightG: 25, priceG: 104.91, totalValue: 2623, ref: "AB-011", refType: "alloy_batch", note: "Alloyed from 18.77g 24K + 5.61g Cu + 0.62g Ag", actor: "DT", locked: false },
  { id: "TXN-062", alloyId: "M-18R", date: "2026-04-04", type: "allocate", weightG: 8.1, priceG: 104.91, totalValue: 850, ref: "WO26-130", refType: "wo", note: "Batch rose items", actor: "AC", locked: false },
  { id: "TXN-063", alloyId: "M-18R", date: "2026-04-10", type: "consume", weightG: -4.2, priceG: 104.91, totalValue: 441, ref: "WO26-130", refType: "wo", note: "Batch rose — 4 pcs consumed, 4.2g total", actor: "AC", locked: false },
  { id: "TXN-064", alloyId: "M-18R", date: "2026-04-10", type: "waste", weightG: -0.6, priceG: 104.91, totalValue: 63, ref: "WO26-130", refType: "wo", note: "Batch rose casting waste", actor: "AC", locked: false },

  /* ═══ 14K YELLOW ═══ */
  { id: "TXN-070", alloyId: "M-14Y", date: "2026-03-05", type: "alloy_in", weightG: 40, priceG: 81.55, totalValue: 3262, ref: "AB-004", refType: "alloy_batch", note: "Alloyed from 23.42g 24K + 9.99g Cu + 6.59g Ag", actor: "DT", locked: true },
  { id: "TXN-071", alloyId: "M-14Y", date: "2026-03-15", type: "alloy_in", weightG: 55, priceG: 81.55, totalValue: 4485, ref: "AB-012", refType: "alloy_batch", note: "Alloyed from 32.21g 24K + 13.73g Cu + 9.06g Ag", actor: "DT", locked: false },
  { id: "TXN-072", alloyId: "M-14Y", date: "2026-04-04", type: "allocate", weightG: 15.6, priceG: 81.55, totalValue: 1272, ref: "WO26-130", refType: "wo", note: "Batch · 14kY×8", actor: "AC", locked: false },
  { id: "TXN-073", alloyId: "M-14Y", date: "2026-04-10", type: "consume", weightG: -12.8, priceG: 81.55, totalValue: 1044, ref: "WO26-130", refType: "wo", note: "Batch 14K — 8 pcs consumed, 12.8g total", actor: "AC", locked: false },
  { id: "TXN-074", alloyId: "M-14Y", date: "2026-04-10", type: "waste", weightG: -1.8, priceG: 81.55, totalValue: 147, ref: "WO26-130", refType: "wo", note: "Batch casting waste", actor: "AC", locked: false },
  { id: "TXN-075", alloyId: "M-14Y", date: "2026-04-11", type: "scrap_return", weightG: 1.6, priceG: 81.55, totalValue: 130, note: "Sprues recovered from batch casting", actor: "AC", locked: false },

  /* ═══ 14K WHITE ═══ */
  { id: "TXN-080", alloyId: "M-14W", date: "2025-11-01", type: "alloy_in", weightG: 35, priceG: 78.20, totalValue: 2737, ref: "AB-013", refType: "alloy_batch", note: "Alloyed from 20.50g 24K + 4.20g Pd + 5.94g Cu + 4.37g Ag", actor: "DT", locked: true },
  { id: "TXN-081", alloyId: "M-14W", date: "2026-02-20", type: "alloy_in", weightG: 35, priceG: 81.55, totalValue: 2854, ref: "AB-014", refType: "alloy_batch", note: "Alloyed from 20.50g 24K + 4.20g Pd + 5.94g Cu + 4.37g Ag", actor: "DT", locked: true },
  { id: "TXN-082", alloyId: "M-14W", date: "2026-03-18", type: "allocate", weightG: 22.1, priceG: 81.55, totalValue: 1802, note: "Allocated for batch production", actor: "DT", locked: false },
  { id: "TXN-083", alloyId: "M-14W", date: "2026-04-05", type: "consume", weightG: -18.4, priceG: 81.55, totalValue: 1501, note: "Batch consumed — 18.4g final", actor: "DT", locked: false },
  { id: "TXN-084", alloyId: "M-14W", date: "2026-04-05", type: "waste", weightG: -2.8, priceG: 81.55, totalValue: 228, note: "Batch casting waste", actor: "DT", locked: false },
  { id: "TXN-085", alloyId: "M-14W", date: "2026-04-06", type: "scrap_return", weightG: 2.5, priceG: 81.55, totalValue: 204, note: "Sprue recovery + sweepings", actor: "DT", locked: false },

  /* ═══ PLATINUM 950 ═══ */
  { id: "TXN-090", alloyId: "M-PT", date: "2025-09-01", type: "purchase", weightG: 30, priceG: 52.40, totalValue: 1572, ref: "PO-2025-008", refType: "purchase_order", note: "Platinum grain from Umicore", actor: "BA", locked: true },
  { id: "TXN-091", alloyId: "M-PT", date: "2026-02-01", type: "price_update", weightG: 0, priceG: 59.16, totalValue: 0, note: "Spot updated €56.80 → €59.16/g", actor: "System", locked: false },
  { id: "TXN-092", alloyId: "M-PT", date: "2026-03-01", type: "purchase", weightG: 15, priceG: 59.16, totalValue: 887, ref: "PO26-002", refType: "purchase_order", note: "Restocking Pt from Umicore", actor: "BA", locked: false },
  { id: "TXN-093", alloyId: "M-PT", date: "2026-03-28", type: "allocate", weightG: 7.1, priceG: 59.16, totalValue: 420, ref: "WO26-125", refType: "wo", note: "Art Deco Ring (PT shank)", actor: "DT", locked: false },
  { id: "TXN-094", alloyId: "M-PT", date: "2026-04-10", type: "allocate", weightG: 8.4, priceG: 59.16, totalValue: 497, ref: "WO26-134", refType: "wo", note: "Eternity Band", actor: "RZ", locked: false },
  // Partial consumption
  { id: "TXN-095", alloyId: "M-PT", date: "2026-04-12", type: "consume", weightG: -6.6, priceG: 59.16, totalValue: 390, ref: "WO26-125", refType: "wo", note: "Art Deco Ring — final piece PT portion 6.6g", actor: "DT", locked: false },
  { id: "TXN-096", alloyId: "M-PT", date: "2026-04-12", type: "waste", weightG: -0.5, priceG: 59.16, totalValue: 30, ref: "WO26-125", refType: "wo", note: "PT filing waste", actor: "DT", locked: false },

  /* ═══ SILVER 925 ═══ */
  { id: "TXN-100", alloyId: "M-AG", date: "2025-06-01", type: "purchase", weightG: 1000, priceG: 2.10, totalValue: 2100, ref: "PO-2025-002", refType: "purchase_order", note: "Sterling silver grain from Umicore", actor: "BA", locked: true },
  { id: "TXN-101", alloyId: "M-AG", date: "2026-02-01", type: "price_update", weightG: 0, priceG: 2.26, totalValue: 0, note: "Spot updated €2.18 → €2.26/g", actor: "System", locked: false },
  { id: "TXN-102", alloyId: "M-AG", date: "2026-03-10", type: "purchase", weightG: 500, priceG: 2.26, totalValue: 1130, ref: "PO26-003", refType: "purchase_order", note: "Restocking silver from Umicore", actor: "BA", locked: false },
  { id: "TXN-103", alloyId: "M-AG", date: "2026-04-01", type: "adjust", weightG: -8.2, priceG: 2.26, totalValue: 19, note: "Inventory correction — weighed safe, 8.2g short vs computed", actor: "DT", locked: false },
  // Used for alloying — the Ag leg of every karat batch
  { id: "TXN-104", alloyId: "M-AG", date: "2025-09-20", type: "alloy_out", weightG: -6.231, priceG: 2.10, totalValue: 13, ref: "AB-001", refType: "alloy_batch", note: "Ag component for 18K Yellow batch", actor: "DT", locked: true },
  { id: "TXN-105", alloyId: "M-AG", date: "2025-10-05", type: "alloy_out", weightG: -7.976, priceG: 2.10, totalValue: 17, ref: "AB-002", refType: "alloy_batch", note: "Ag component for 18K White batch", actor: "DT", locked: true },
  { id: "TXN-153", alloyId: "M-AG", date: "2025-11-01", type: "alloy_out", weightG: -9.970, priceG: 2.10, totalValue: 21, ref: "AB-007", refType: "alloy_batch", note: "Ag component for 18K Yellow batch", actor: "DT", locked: true },
  { id: "TXN-159", alloyId: "M-AG", date: "2025-11-01", type: "alloy_out", weightG: -4.368, priceG: 2.10, totalValue: 9, ref: "AB-013", refType: "alloy_batch", note: "Ag component for 14K White batch", actor: "DT", locked: true },
  { id: "TXN-150", alloyId: "M-AG", date: "2025-12-10", type: "alloy_out", weightG: -0.623, priceG: 2.10, totalValue: 1, ref: "AB-003", refType: "alloy_batch", note: "Ag component for 18K Rose batch", actor: "DT", locked: true },
  { id: "TXN-154", alloyId: "M-AG", date: "2025-12-15", type: "alloy_out", weightG: -5.982, priceG: 2.10, totalValue: 13, ref: "AB-008", refType: "alloy_batch", note: "Ag component for 18K White batch", actor: "DT", locked: true },
  { id: "TXN-160", alloyId: "M-AG", date: "2026-02-20", type: "alloy_out", weightG: -4.368, priceG: 2.26, totalValue: 10, ref: "AB-014", refType: "alloy_batch", note: "Ag component for 14K White batch", actor: "DT", locked: true },
  { id: "TXN-151", alloyId: "M-AG", date: "2026-03-05", type: "alloy_out", weightG: -6.591, priceG: 2.26, totalValue: 15, ref: "AB-004", refType: "alloy_batch", note: "Ag component for 14K Yellow batch", actor: "DT", locked: true },
  { id: "TXN-155", alloyId: "M-AG", date: "2026-03-10", type: "alloy_out", weightG: -4.985, priceG: 2.26, totalValue: 11, ref: "AB-009", refType: "alloy_batch", note: "Ag component for 18K White batch", actor: "DT", locked: false },
  { id: "TXN-157", alloyId: "M-AG", date: "2026-03-10", type: "alloy_out", weightG: -0.623, priceG: 2.26, totalValue: 1, ref: "AB-011", refType: "alloy_batch", note: "Ag component for 18K Rose batch", actor: "DT", locked: false },
  { id: "TXN-158", alloyId: "M-AG", date: "2026-03-15", type: "alloy_out", weightG: -9.063, priceG: 2.26, totalValue: 20, ref: "AB-012", refType: "alloy_batch", note: "Ag component for 14K Yellow batch", actor: "DT", locked: false },
  { id: "TXN-152", alloyId: "M-AG", date: "2026-03-20", type: "alloy_out", weightG: -6.231, priceG: 2.26, totalValue: 14, ref: "AB-005", refType: "alloy_batch", note: "Ag component for 18K Yellow batch", actor: "DT", locked: false },
  { id: "TXN-156", alloyId: "M-AG", date: "2026-03-25", type: "alloy_out", weightG: -3.988, priceG: 2.26, totalValue: 9, ref: "AB-010", refType: "alloy_batch", note: "Ag component for 18K White batch", actor: "DT", locked: false },
  { id: "TXN-106", alloyId: "M-AG", date: "2026-04-02", type: "sell", weightG: -240, priceG: 2.30, totalValue: 552, ref: "SO26-001", refType: "sale_order", note: "Sold excess silver to Recyclage Metaux SA", actor: "BA", locked: false },

  /* ═══ COPPER — base alloying metal, drawn by every yellow/rose batch ═══ */
  { id: "TXN-110", alloyId: "M-CU", date: "2025-06-01", type: "purchase", weightG: 500, priceG: 0.0095, totalValue: 5, ref: "PO-2025-003", refType: "purchase_order", note: "Copper grain from Umicore (alloying base)", actor: "BA", locked: true, entity: "oj" },
  { id: "TXN-170", alloyId: "M-CU", date: "2025-09-20", type: "alloy_out", weightG: -6.231, priceG: 0.0095, totalValue: 0, ref: "AB-001", refType: "alloy_batch", note: "Cu component for 18K Yellow batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-171", alloyId: "M-CU", date: "2025-11-01", type: "alloy_out", weightG: -9.970, priceG: 0.0095, totalValue: 0, ref: "AB-007", refType: "alloy_batch", note: "Cu component for 18K Yellow batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-172", alloyId: "M-CU", date: "2025-11-01", type: "alloy_out", weightG: -5.943, priceG: 0.0095, totalValue: 0, ref: "AB-013", refType: "alloy_batch", note: "Cu component for 14K White batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-173", alloyId: "M-CU", date: "2025-12-10", type: "alloy_out", weightG: -5.608, priceG: 0.0095, totalValue: 0, ref: "AB-003", refType: "alloy_batch", note: "Cu component for 18K Rose batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-174", alloyId: "M-CU", date: "2026-02-20", type: "alloy_out", weightG: -5.943, priceG: 0.01, totalValue: 0, ref: "AB-014", refType: "alloy_batch", note: "Cu component for 14K White batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-175", alloyId: "M-CU", date: "2026-03-05", type: "alloy_out", weightG: -9.986, priceG: 0.01, totalValue: 0, ref: "AB-004", refType: "alloy_batch", note: "Cu component for 14K Yellow batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-176", alloyId: "M-CU", date: "2026-03-10", type: "alloy_out", weightG: -5.608, priceG: 0.01, totalValue: 0, ref: "AB-011", refType: "alloy_batch", note: "Cu component for 18K Rose batch", actor: "DT", locked: false, entity: "oj" },
  { id: "TXN-111", alloyId: "M-CU", date: "2026-03-10", type: "purchase", weightG: 200, priceG: 0.01, totalValue: 2, ref: "PO26-005", refType: "purchase_order", note: "Restocking copper from Umicore", actor: "BA", locked: false, entity: "oj" },
  { id: "TXN-177", alloyId: "M-CU", date: "2026-03-15", type: "alloy_out", weightG: -13.730, priceG: 0.01, totalValue: 0, ref: "AB-012", refType: "alloy_batch", note: "Cu component for 14K Yellow batch", actor: "DT", locked: false, entity: "oj" },
  { id: "TXN-178", alloyId: "M-CU", date: "2026-03-20", type: "alloy_out", weightG: -6.231, priceG: 0.01, totalValue: 0, ref: "AB-005", refType: "alloy_batch", note: "Cu component for 18K Yellow batch", actor: "DT", locked: false, entity: "oj" },

  /* ═══ PALLADIUM — base alloying metal, drawn by every white batch ═══ */
  { id: "TXN-120", alloyId: "M-PD", date: "2025-06-01", type: "purchase", weightG: 250, priceG: 31.50, totalValue: 7875, ref: "PO-2025-004", refType: "purchase_order", note: "Palladium grain from Umicore (white-gold base)", actor: "BA", locked: true, entity: "oj" },
  { id: "TXN-180", alloyId: "M-PD", date: "2025-10-05", type: "alloy_out", weightG: -11.964, priceG: 31.50, totalValue: 377, ref: "AB-002", refType: "alloy_batch", note: "Pd component for 18K White batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-181", alloyId: "M-PD", date: "2025-11-01", type: "alloy_out", weightG: -4.195, priceG: 31.50, totalValue: 132, ref: "AB-013", refType: "alloy_batch", note: "Pd component for 14K White batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-182", alloyId: "M-PD", date: "2025-12-15", type: "alloy_out", weightG: -8.973, priceG: 31.50, totalValue: 283, ref: "AB-008", refType: "alloy_batch", note: "Pd component for 18K White batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-183", alloyId: "M-PD", date: "2026-02-20", type: "alloy_out", weightG: -4.195, priceG: 33.00, totalValue: 138, ref: "AB-014", refType: "alloy_batch", note: "Pd component for 14K White batch", actor: "DT", locked: true, entity: "oj" },
  { id: "TXN-184", alloyId: "M-PD", date: "2026-03-10", type: "alloy_out", weightG: -7.477, priceG: 33.00, totalValue: 247, ref: "AB-009", refType: "alloy_batch", note: "Pd component for 18K White batch", actor: "DT", locked: false, entity: "oj" },
  { id: "TXN-121", alloyId: "M-PD", date: "2026-03-10", type: "purchase", weightG: 100, priceG: 33.00, totalValue: 3300, ref: "PO26-006", refType: "purchase_order", note: "Restocking palladium from Umicore", actor: "BA", locked: false, entity: "oj" },
  { id: "TXN-185", alloyId: "M-PD", date: "2026-03-25", type: "alloy_out", weightG: -5.982, priceG: 33.00, totalValue: 197, ref: "AB-010", refType: "alloy_batch", note: "Pd component for 18K White batch", actor: "DT", locked: false, entity: "oj" },

  /* ═══ MASTER ALLOYS — opening stock from AGOSI (the atelier's real supplier) ═══
     Demo opening balances (Phase A seed, like every other metal here) — replaced by
     the real GOLD-tab history at the sheet import (Stage 4). */
  { id: "TXN-130", alloyId: "M-MA18Y", date: "2025-06-15", type: "purchase", weightG: 300, priceG: 1.15, totalValue: 345, ref: "AGOSI-IN-01", refType: "purchase_order", note: "18K Yellow master alloy from AGOSI", actor: "BA", locked: true, entity: "oj" },
  { id: "TXN-131", alloyId: "M-MA18W", date: "2025-06-15", type: "purchase", weightG: 150, priceG: 9.50, totalValue: 1425, ref: "AGOSI-IN-01", refType: "purchase_order", note: "18K White (Pd) master alloy from AGOSI", actor: "BA", locked: true, entity: "oj" },
  { id: "TXN-132", alloyId: "M-MA18R", date: "2025-06-15", type: "purchase", weightG: 100, priceG: 0.15, totalValue: 15, ref: "AGOSI-IN-01", refType: "purchase_order", note: "18K Rose master alloy from AGOSI", actor: "BA", locked: true, entity: "oj" },
  { id: "TXN-133", alloyId: "M-MA14Y", date: "2025-06-15", type: "purchase", weightG: 200, priceG: 1.40, totalValue: 280, ref: "AGOSI-IN-01", refType: "purchase_order", note: "14K Yellow master alloy from AGOSI", actor: "BA", locked: true, entity: "oj" },
  { id: "TXN-134", alloyId: "M-MA14W", date: "2025-06-15", type: "purchase", weightG: 100, priceG: 11.50, totalValue: 1150, ref: "AGOSI-IN-01", refType: "purchase_order", note: "14K White (Pd) master alloy from AGOSI", actor: "BA", locked: true, entity: "oj" },
];

/* ─── Supabase mirror layer (metal_transactions table) ───
   New transactions added through the Metals UI fire-and-forget into
   Supabase so the next session in any browser sees the same ledger.
   Migration: 0022_metal_transactions.sql. Alloy definitions stay
   static (low churn) and aren't mirrored in v1. */

export function mirrorMetalTxnUpsert(t: MetalTransaction, onError?: (err: unknown) => void): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { upsertMetalTransaction } = await import("@/lib/supabase/metalTransactionsRepo");
      await upsertMetalTransaction(t);
      /* Post the value to the double-entry books (Phase-1 internal events only —
         the cascade self-filters by type + is idempotent). Fully isolated: a GL
         failure never fails or retries the metal write. */
      try {
        const { cascadeMetalTxn } = await import("@/logic/cascade/metalCascade");
        const res = await cascadeMetalTxn(t);
        if (res.status === "failed") {
          console.error("[metal-transactions] books cascade FAILED — flagging out-of-sync", t.id, res.error);
          const { markMetalBooksOutOfSync } = await import("@/lib/supabase/metalTransactionsRepo");
          await markMetalBooksOutOfSync(t.id, res.error);
        }
      } catch (bookErr) {
        console.warn("[metal-transactions] books cascade (upsert) failed — non-fatal", bookErr);
      }
    } catch (err) {
      console.warn("[metal-transactions] mirror upsert failed", err);
      onError?.(err);
    }
  })();
}

/** Awaitable ATOMIC batch mirror — persists a whole batch in one request.
    Returns true only on CONFIRMED persistence; false when it couldn't (offline /
    no Supabase / error) so the caller shows honest failure rather than a fake
    build (an alloy_in must never survive without its alloy_out source legs). */
export async function mirrorMetalTxnBatch(txns: MetalTransaction[]): Promise<boolean> {
  if (typeof window === "undefined" || !txns.length) return false;
  try {
    const { supabaseConfigured } = await import("@/lib/supabase/client");
    if (!supabaseConfigured()) return false;
    const { upsertMetalTransactions } = await import("@/lib/supabase/metalTransactionsRepo");
    await upsertMetalTransactions(txns);
    /* Post the batch to the double-entry books (Phase-1 internal events only —
       self-filtering + idempotent). Pass the batch as ledger context so an
       in-batch reversal resolves its original. Best-effort — never flips the
       confirmed-persistence result the caller relies on. */
    try {
      const { cascadeMetalTxnBatch } = await import("@/logic/cascade/metalCascade");
      const results = await cascadeMetalTxnBatch(txns, txns);
      if (results.some((r) => r.status === "failed")) {
        const { markMetalBooksOutOfSync } = await import("@/lib/supabase/metalTransactionsRepo");
        await Promise.all(
          results.map((res, i) => {
            if (res.status !== "failed") return Promise.resolve();
            console.error("[metal-transactions] books cascade FAILED — flagging out-of-sync", txns[i]?.id, res.error);
            return markMetalBooksOutOfSync(txns[i].id, res.error);
          }),
        );
      }
    } catch (bookErr) {
      console.warn("[metal-transactions] books cascade (batch) failed — non-fatal", bookErr);
    }
    return true;
  } catch (err) {
    console.warn("[metal-transactions] batch mirror failed", err);
    return false;
  }
}

export function mirrorMetalTxnDelete(id: string, onError?: (err: unknown) => void): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { softDeleteMetalTransaction } = await import("@/lib/supabase/metalTransactionsRepo");
      await softDeleteMetalTransaction(id);
    } catch (err) {
      console.warn("[metal-transactions] mirror delete failed", err);
      onError?.(err);
    }
  })();
}

export async function fetchMetalTxnsFromSupabase(): Promise<MetalTransaction[]> {
  try {
    const { supabaseConfigured } = await import("@/lib/supabase/client");
    if (!supabaseConfigured()) return [];
    const { fetchMetalTransactions } = await import("@/lib/supabase/metalTransactionsRepo");
    return await fetchMetalTransactions();
  } catch (err) {
    console.warn("[metal-transactions] fetch failed", err);
    return [];
  }
}

export function subscribeToMetalTxnChanges(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  let unsub: (() => void) | undefined;
  void (async () => {
    try {
      const { supabaseConfigured } = await import("@/lib/supabase/client");
      if (!supabaseConfigured()) return;
      const { subscribeToMetalTransactions } = await import("@/lib/supabase/metalTransactionsRepo");
      unsub = subscribeToMetalTransactions(onChange);
    } catch {
      /* silent */
    }
  })();
  return () => { if (unsub) unsub(); };
}
