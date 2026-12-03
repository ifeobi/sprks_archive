/* ═══ BR stone reservation for production cards ═════════════════════
   A production card can reserve a real BR diamond from Carats stock.
   "Real" = a status write to the stone in Supabase (status → HLD-PC,
   "Reserved · Production") plus a back-reference (`reservedForProdCardId`)
   that the Carats Singles list reads on load to show a chip. Freed back
   to its prior stock state when the card is cancelled/deleted; consumed
   (set into the finished jewel) when the card completes.

   Stones live in the Carats Singles screen's own state (no shared store),
   so this writes straight to the stones table via stonesRepo; an open
   Singles tab reflects it on its next load/refetch. When not signed in
   (no Supabase) these no-op gracefully — the card still records the spec
   the operator picked, just without the live hold. */

import { fetchStonesByKind, upsertStone, softDeleteStone, updateStoneIfUnchanged } from "@/lib/supabase/stonesRepo";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { getRate, type CurrencyCode } from "@/data/accounting";
import { parcelStatusFromStone } from "@/ui/carats/parcelStockStatus";
import type { TransferStone } from "@/logic/documents/createIntercompanyTransfer";

const STONE_KINDS = ["single-natural", "single-lab"];

/** EUR cost of a picked stone — converts its cost basis from the stone's own
    currency (BR books USD) into EUR via the accounting rate table, so the
    atelier card's stone cost is in the jewel's currency. Returns null when
    there is no usable cost (so costing falls back to its estimate rather than
    booking a wrong-currency number). */
export function stonePickEurCost(
  s: Pick<PickableStone, "costBasis" | "costCurrency">,
): number | null {
  if (typeof s.costBasis !== "number" || !Number.isFinite(s.costBasis) || s.costBasis < 0) return null;
  /* Default a currency-less cost to USD, NOT EUR — BR books USD, and the
     transfer spec (stoneTransferSpecById) defaults the same value to USD; if
     this treated it as EUR the card's stone cost and the transfer books would
     disagree on the same stone. */
  const cur = s.costCurrency ?? "USD";
  if (cur === "EUR") return Math.round(s.costBasis);
  /* getRate returns "1 unit of `cur` → EUR" (USD 0.92 …), so cost × rate = EUR. */
  const eur = s.costBasis * getRate(cur as CurrencyCode);
  return Number.isFinite(eur) && eur > 0 ? Math.round(eur) : null;
}

export type PickableStone = {
  id: string;
  sc?: string;
  ct?: number;
  shp?: string;
  shape?: string;
  color?: string;
  clar?: string;
  lab?: string;
  rep?: string;
  locationZone?: string;
  entity?: string;
  reservedForProdCardId?: string;
  /** Our cost basis for this stone — what BR holds it at, in `costCurrency`
      (BR books USD). Fed into the production card's stone cost so margin is
      real; the caller converts to EUR via the accounting rate table. */
  costBasis?: number;
  /** Currency of `costBasis` (e.g. "USD" for BR stock, "EUR"). */
  costCurrency?: string;
};

/** Human spec for a stone, e.g. "GIA Oval 1,20ct E VS1". */
export function stoneSpecLabel(s: PickableStone): string {
  const ct = typeof s.ct === "number" ? `${s.ct.toFixed(2).replace(".", ",")}ct` : "";
  return [s.lab, s.shape ?? s.shp, ct, s.color, s.clar].filter(Boolean).join(" ");
}

function isBr(s: { entity?: unknown }): boolean {
  return String(s.entity ?? "br").toLowerCase() === "br";
}

/** BR diamonds available to reserve: in stock or in-transit, not already
    reserved, sold, or at a workshop. */
export async function fetchPickableBrStones(): Promise<PickableStone[]> {
  let stones: PickableStone[] = [];
  try {
    stones = (await fetchStonesByKind(STONE_KINDS)) as PickableStone[];
  } catch {
    return [];
  }
  return stones.filter(
    (s) =>
      s &&
      typeof s.id === "string" &&
      isBr(s) &&
      (s.sc === "AVL-INS" || s.sc === "AVL-TRN") &&
      !s.reservedForProdCardId,
  );
}

/* ─── Parcel allocation (melee for pavé/halo) ──────────────────────────────
   A parcel is a POOL of tiny stones; a card draws N carats from it. Parcels
   have no `sc`/hold like singles — the physical draw-down happens later via
   the existing CO document-commit flow (draftDocumentStore). So picking a
   parcel here CAPTURES the allocation for COSTING only (parcel id + carats +
   EUR cost); it does NOT decrement the pool at pick time (that would double-
   count against the real CO draw). Over-pick surfaces at the physical draw,
   which is recoverable for a pool (unlike a one-off single). */
export const PARCEL_KINDS = ["parcel-natural", "parcel-lab"];

export type PickableParcel = {
  id: string;
  entity?: string;
  status?: string;
  /** Total carats in the parcel. */
  ct?: number;
  /** Free (available) carats. */
  avail?: number;
  /** Our cost per carat (BR books USD). */
  pctBuy?: number;
  costCurrency?: string;
  shape?: string;
  color?: string;
  clarity?: string;
  sieve?: string;
  mm?: string;
  locationZone?: string;
};

/** Human spec for a parcel allocation, e.g. "Round E-F VS 1,3mm · 0,30ct". */
export function parcelSpecLabel(p: PickableParcel, carats?: number): string {
  const size = p.mm ? `${p.mm}mm` : p.sieve ? `${p.sieve}` : "";
  const ctStr = typeof carats === "number" && carats > 0 ? `${carats.toFixed(2).replace(".", ",")}ct` : "";
  return [p.shape, p.color, p.clarity, size, ctStr].filter(Boolean).join(" ");
}

/** BR parcels a card can draw melee from: ACTIVE stock with free carats.
    NEVER a close-out bucket, whatever status that row happens to carry. */
export async function fetchPickableBrParcels(): Promise<PickableParcel[]> {
  let parcels: PickableParcel[] = [];
  try {
    parcels = (await fetchStonesByKind(PARCEL_KINDS)) as PickableParcel[];
  } catch {
    return [];
  }
  return parcels.filter(
    (p) =>
      p &&
      typeof p.id === "string" &&
      isBr(p) &&
      /* A close-out bucket is quarantine: broken/leftover melee that no longer
         matches any sellable grade. It is kept BLOCKED so the status check
         below already excludes it — but that made "not pickable" a property of
         one editable jsonb field. One hand-edited (or badly-restored) status
         word on the bucket row and the whole quarantine was handed straight
         back to the next card's pick list. The id is what actually defines
         these four rows, so gate on the id: a close-out bucket is never
         pickable, in any status, on either book. (Defence in depth — the
         database side refuses to credit a bucket that isn't BLOCKED at all.) */
      !isCloseoutParcelId(p.id) &&
      /* Resolve the parcel's REAL status word — fetchStonesByKind normalizes
         native "ACTIVE" into the queryable enum ("avl-ins"), so a raw
         `status === "ACTIVE"` compare rejects every active parcel. */
      parcelStatusFromStone(p as { uiStatus?: unknown; status?: unknown }) === "ACTIVE" &&
      typeof p.avail === "number" &&
      p.avail > 0,
  );
}

/** EUR cost of drawing `carats` from a parcel — our cost/ct (`pctBuy`, USD)
    × carats, converted to EUR via the accounting rate table. Null when there
    is no usable cost (so costing falls back to its estimate). */
export function parcelAllocEurCost(
  p: Pick<PickableParcel, "pctBuy" | "costCurrency">,
  carats: number,
): number | null {
  if (typeof p.pctBuy !== "number" || !Number.isFinite(p.pctBuy) || p.pctBuy < 0) return null;
  if (!Number.isFinite(carats) || carats <= 0) return null;
  const gross = p.pctBuy * carats;
  const cur = p.costCurrency ?? "USD"; // parcels book USD by default
  if (cur === "EUR") return Math.round(gross);
  const eur = gross * getRate(cur as CurrencyCode);
  return Number.isFinite(eur) && eur > 0 ? Math.round(eur) : null;
}

/** Reserve a stone for a card — status → HLD-PC + back-ref. Captures the
    stone's prior availability (`reservedFromSc`) so cancel/delete can restore
    the exact state (e.g. an in-transit stone returns to AVL-TRN, not AVL-INS).
    Returns FALSE — and writes nothing — when the stone can't be taken: not
    found, no longer available (sold / held / at a workshop), or already
    reserved by a DIFFERENT card. Re-checking against fresh data (not the
    picker's possibly-stale snapshot) rejects a stone that was taken since the
    picker loaded; it narrows but does not fully close a sub-second two-operator
    race (a DB-side conditional update is the eventual hardening). The caller
    MUST drop its typed link on false so no card claims a hold it doesn't own. */
export async function reserveStoneForCard(stoneId: string, cardId: string): Promise<boolean> {
  try {
    const stones = (await fetchStonesByKind(STONE_KINDS)) as Array<Record<string, unknown> & { id?: string }>;
    const stone = stones.find((s) => s.id === stoneId);
    if (!stone) return false;
    const sc = String(stone.sc ?? "");
    const heldBy = stone.reservedForProdCardId;
    const ownHold = heldBy === cardId;                          // already mine — re-confirm is idempotent
    const takeable = (sc === "AVL-INS" || sc === "AVL-TRN") && !heldBy;
    if (!ownHold && !takeable) return false;
    /* On re-confirm the current sc is already HLD-PC; never capture a held
       status as the restore value, or a later free would "restore" to HLD. */
    const reservedFromSc = ownHold ? (stone.reservedFromSc ?? (sc.startsWith("HLD") ? "AVL-INS" : sc)) : sc;
    await upsertStone({ ...stone, sc: "HLD-PC", status: "HLD-PC", reservedForProdCardId: cardId, reservedFromSc });
    return true;
  } catch {
    return false;
  }
}

/** Free a stone previously reserved by THIS card — restores its prior
    availability (the sc it had when reserved, e.g. an in-transit stone stays
    AVL-TRN rather than being forced to AVL-INS) and clears the back-ref. Never
    steals a hold owned by a DIFFERENT card. Returns true only when a release was
    actually written (so the caller can be honest about whether the stone is
    really back in stock); false on not-signed-in / stone-gone / not-our-hold /
    transient failure. Used by cancel/delete (stone was NOT consumed). */
export async function freeStoneFromCard(stoneId: string, cardId: string): Promise<boolean> {
  try {
    const stones = (await fetchStonesByKind(STONE_KINDS)) as Array<Record<string, unknown> & { id?: string }>;
    const stone = stones.find((s) => s.id === stoneId);
    if (!stone) return false;
    const heldBy = stone.reservedForProdCardId;
    /* Only release a hold THIS card actually owns. A missing/other-card hold
       means the stone isn't ours to touch (stale link, reserve that failed, or
       reassigned/sold since) — don't resurrect it to available. */
    if (heldBy !== cardId) return false;
    const restore = String(stone.reservedFromSc ?? "") || "AVL-INS";
    await upsertStone({ ...stone, sc: restore, status: restore, reservedForProdCardId: null, reservedFromSc: null });
    return true;
  } catch {
    /* not signed in / transient — the card's link still records intent */
    return false;
  }
}

/** Consume a reserved stone into the finished jewel on card COMPLETION — the
    BR diamond is now physically set in the OJ piece, so it leaves loose BR
    stock entirely (soft-deleted from the stones table). The JWL- jewel minted
    on completion is the inventory record from here on, so the loose diamond no
    longer shows in Carats Singles or the pick list and isn't double-counted.
    Only acts on a stone THIS card actually holds (positive ownership) — a stale
    link, an unheld stone, or a double-fire can't remove the wrong stone. Safe
    no-op when not signed in / stone gone. */
export async function consumeStoneIntoJewel(stoneId: string, cardId: string): Promise<boolean> {
  try {
    const stones = (await fetchStonesByKind(STONE_KINDS)) as Array<Record<string, unknown> & { id?: string }>;
    const stone = stones.find((s) => s.id === stoneId);
    if (!stone) return false;
    if (stone.reservedForProdCardId !== cardId) return false;         // only a hold THIS card owns
    await softDeleteStone(stoneId);
    return true;   // the loose BR stone physically left BR stock — decremented ONCE, here
  } catch {
    /* not signed in / transient — completion still proceeds */
    return false;
  }
}

/* ─── Parcel draw lifecycle (the pool-decrement Ife asked for) ──────────────
   A parcel is a pool with `ct` (total carats) + `avail` (free carats). A card
   draw is tracked in `prodCardDraws: [{cardId, carats}]` so it can be restored.
   Reserve → avail down (held). Free → avail up (cancel). Consume → ct down
   (the held carats physically left; avail already reflected the hold). This is
   the card-pick draw path, parallel to the Carats CO flow — a card-drawn
   parcel is not also drawn via CO, so the pool is decremented exactly once. */
type ParcelDraw = { cardId: string; carats: number };

function parcelDraws(p: Record<string, unknown>): ParcelDraw[] {
  const raw = p.prodCardDraws;
  return Array.isArray(raw)
    ? (raw as ParcelDraw[]).filter((d) => d && typeof d.cardId === "string" && typeof d.carats === "number")
    : [];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/* A parcel is a SHARED pool, so a read-modify-write of its carats must be
   atomic against a second operator drawing from the same parcel. Each mutation
   below is a compare-and-swap retry: re-read the parcel, re-check the guard on
   fresh data, and write only if `updated_at` is unchanged since the read
   (updateStoneIfUnchanged). A lost CAS re-reads + retries; a genuinely-changed
   guard (e.g. no longer enough free carats) fails cleanly. Bounded retries so a
   pathological contention storm can't spin forever. */
const PARCEL_CAS_ATTEMPTS = 5;

type ParcelCasResult = "written" | "noop-ok" | "reject";

async function parcelCas(
  parcelId: string,
  step: (p: Record<string, unknown>, draws: ParcelDraw[]) => { next?: Record<string, unknown>; result: ParcelCasResult },
): Promise<boolean> {
  for (let attempt = 0; attempt < PARCEL_CAS_ATTEMPTS; attempt++) {
    const parcels = (await fetchStonesByKind(PARCEL_KINDS)) as Array<Record<string, unknown> & { id?: string; updatedAt?: string }>;
    const p = parcels.find((x) => x.id === parcelId);
    if (!p) return false;
    const { next, result } = step(p, parcelDraws(p));
    if (result === "reject") return false;
    if (result === "noop-ok") return true;
    const expected = String(p.updatedAt ?? "");
    if (!expected) { await upsertStone(next!); return true; }          // no baseline → best-effort (documented residual race)
    if (await updateStoneIfUnchanged(next!, expected)) return true;     // CAS won
    // CAS lost to a concurrent writer → loop re-reads fresh and retries
  }
  return false;
}

/** Reserve (hold) `carats` from a BR parcel for a card — DECREMENTS the
    parcel's available carats and records the draw, ATOMICALLY (CAS). Idempotent
    for a re-confirm by the same card. Returns FALSE when the parcel is gone,
    not ACTIVE, has too few free carats, or CAS kept losing — caller drops the link. */
export async function reserveParcelForCard(parcelId: string, carats: number, cardId: string): Promise<boolean> {
  if (!Number.isFinite(carats) || carats <= 0) return false;
  try {
    return await parcelCas(parcelId, (p, draws) => {
      if (draws.some((d) => d.cardId === cardId)) return { result: "noop-ok" }; // already mine — idempotent
      const avail = typeof p.avail === "number" ? p.avail : 0;
      const active = parcelStatusFromStone(p as { uiStatus?: unknown; status?: unknown }) === "ACTIVE";
      if (!active || avail < carats) return { result: "reject" };
      return { next: { ...p, avail: round3(avail - carats), prodCardDraws: [...draws, { cardId, carats }] }, result: "written" };
    });
  } catch {
    return false;
  }
}

/** Restore a parcel draw made by THIS card (cancel/delete, not consumed) —
    returns the held carats to the available pool. CAS-safe. */
export async function freeParcelFromCard(parcelId: string, cardId: string): Promise<boolean> {
  try {
    return await parcelCas(parcelId, (p, draws) => {
      const mine = draws.find((d) => d.cardId === cardId);
      if (!mine) return { result: "reject" };
      const avail = typeof p.avail === "number" ? p.avail : 0;
      return { next: { ...p, avail: round3(avail + mine.carats), prodCardDraws: draws.filter((d) => d.cardId !== cardId) }, result: "written" };
    });
  } catch {
    return false;
  }
}

/** Consume a parcel draw on card COMPLETION — the melee is now set in the OJ
    piece, so its carats physically leave the parcel (total `ct` drops; `avail`
    was already reduced at reserve). Only acts on a draw THIS card owns. CAS-safe. */
export async function consumeParcelForCard(parcelId: string, cardId: string): Promise<boolean> {
  try {
    return await parcelCas(parcelId, (p, draws) => {
      const mine = draws.find((d) => d.cardId === cardId);
      if (!mine) return { result: "reject" };
      const ct = typeof p.ct === "number" ? p.ct : 0;
      const priorConsumptions = Array.isArray(p.prodCardConsumptions)
        ? p.prodCardConsumptions
        : [];
      return {
        next: {
          ...p,
          ct: Math.max(0, round3(ct - mine.carats)),
          prodCardDraws: draws.filter((d) => d.cardId !== cardId),
          prodCardConsumptions: [
            ...priorConsumptions,
            { cardId, carats: mine.carats, consumedAt: new Date().toISOString() },
          ],
        },
        result: "written",
      };
    });   // true iff the melee carats actually left the parcel (decremented ONCE, here)
  } catch {
    /* not signed in / transient — completion still proceeds */
    return false;
  }
}

/* ─── Close-out (broken/leftover) melee bucket — Ben, 2026-07-23 ───────────
   A repair/service job (no new OJ stock minted, but real physical melee was
   consumed doing the work) does NOT release its draw back to the source
   parcel's available pool like a single stone would (freeStoneFromCard) —
   once melee carats are physically drawn and used on a repair, they no
   longer match the source parcel's own grade/spec, so there's no clean
   individual-piece return. Ben's call: they go into a single, always-growing
   "close-out / broken" parcel instead — BR still holds the material (nothing
   silently vanishes from stock), just separated from the sellable pool it no
   longer belongs to. Same pattern as the Metals screen's quarantined scrap
   pot, for stones.

   Kept OUT of the sellable/pickable surface deliberately: status "BLOCKED"
   (not "ACTIVE") so fetchPickableBrParcels — which checks status === "ACTIVE"
   — never offers this bucket to a NEW card's parcel pick. Still a normal,
   visible row on the Parcels screen (BLOCKED is a real status in that
   screen's own vocabulary), just not draw-from-able.

   One bucket PER SOURCE KIND (natural vs lab) — melee drawn from a
   parcel-lab source must never comingle into a parcel-natural bucket
   (regulatory/business distinction, not cosmetic) — and PER BOOK, so a
   red/simulation draw can never credit official BR inventory. Four
   singletons, id-keyed by (kind × book); `legacy_id` is unique table-wide, so
   one id can never resolve to two books.

   ═══ THE MOVE IS ONE DATABASE TRANSACTION (rewritten 2026-07-25) ═══
   This move used to be simulated in the browser: three CAS phases (claim →
   credit → settle) across TWO jsonb rows, with a pending-transfer record, an
   applied-id ledger, settled stamps, an eviction rule, and a compensation
   path for cancel/delete. Three fix rounds and six review passes each closed
   their findings and produced a NEW set of the same class — cross-tab and
   two-operator interleavings that either lost carats or minted them (a cancel
   rollback double-subtracting 10ct → 8ct; the same 2ct counted as both
   sellable and quarantined; a lost HTTP response wedging a card forever; an
   eviction re-crediting a still-pending transfer). Two PostgREST round trips
   cannot be made one unit of work, so that whole machinery is DELETED, not
   patched, and the move is a single call to `closeout_move_parcel_draw`
   (migration 20260725130000):

     · the source parcel row is taken `for update`, so concurrent completions
       serialize instead of interleaving;
     · a row in the `closeout_transfers` ledger, UNIQUE on (source parcel ×
       card), is inserted `on conflict do nothing` — that insert IS the
       idempotency, so a retry can neither double-credit nor double-subtract,
       and nothing a stale whole-row save does to a stones row can undo it;
     · the destination book comes from the SOURCE ROW'S OWN `is_blue` column
       (NOT NULL in the schema, so "book unknown" is unrepresentable rather
       than merely guarded);
     · the source decrement and the bucket credit are in the SAME
       transaction — a half-applied move does not exist.

   What that buys the caller: there is no longer any mid-transfer state to
   unwind. A move either happened or it didn't. So cancel/delete is an
   ordinary draw release again (freeParcelFromCard), and completion is still
   gated — "failed" means nothing moved and the card stays open. */
/** Bucket legacy ids per kind × book. `legacy_id` is unique table-wide, so the
    official and simulation buckets are necessarily distinct rows. The DB
    function derives the destination itself; these ids exist here so the UI can
    recognise a bucket row (see isCloseoutParcelId). */
const CLOSEOUT_PARCEL_IDS: readonly string[] = [
  "CLOSEOUT-BR-NATURAL",
  "CLOSEOUT-BR-LAB",
  "CLOSEOUT-BR-NATURAL-RED",
  "CLOSEOUT-BR-LAB-RED",
];

/** Is this the (or a) close-out/broken bucket? BLOCKED status alone doesn't
    stop the Parcels screen's own action buttons (quick-add to a draft, sell,
    consign, move, send to work) — those gate on the terminal-status list
    (SOLD/ARCHIVED/SPLIT/MERGED), which BLOCKED isn't part of, deliberately —
    BLOCKED has other, non-terminal uses elsewhere in the app. The screen
    checks this id-based helper alongside its terminal check instead of
    folding close-out into the shared BLOCKED semantics. Covers BOTH books —
    the simulation buckets are just as un-sellable as the official ones. */
export function isCloseoutParcelId(id: string | null | undefined): boolean {
  return typeof id === "string" && CLOSEOUT_PARCEL_IDS.includes(id);
}

/** What a close-out move actually did. The caller MUST distinguish these:
    "moved" and "already-applied" both mean the carats are safely in the
    bucket (so the work order may complete), "nothing-to-move" means no draw
    of this card's ever existed on the parcel, "failed" means NOTHING was
    written — the work order must stay open and Complete can be pressed again —
    and "needs-review" means the parcel and the transfer ledger DISAGREE, so
    neither completing nor retrying is safe until a person looks. */
export type CloseoutMoveResult =
  | { status: "moved"; carats: number; bucketId: string }
  | { status: "already-applied"; carats: number; bucketId: string }
  | { status: "nothing-to-move" }
  /** The ledger says this card's melee already moved, but the parcel still
      carries a LIVE draw for it (a re-reserve, or a stale whole-row save that
      resurrected the draw). Moving again could double-count the carats;
      reporting it as done would strand them on the parcel forever — which is
      exactly what the old "already-applied" answer did here. Nothing was
      written and the card must NOT complete. */
  | { status: "needs-review"; reason: string }
  | { status: "failed"; reason: string };

function rpcCarats(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Move a parcel draw THIS card owns into the matching close-out bucket,
    instead of releasing it back to the source (service-job completion — see
    productionStore's completion handler; NOT called for Design Only /
    Casting Service B2B, which never physically touch BR melee at all).

    ONE database transaction (`closeout_move_parcel_draw`): the source's total
    carats drop, the draw is removed, and the (kind × book) bucket is credited
    together or not at all. Safe to call again — the transfer ledger's unique
    key makes a retry return "already-applied" and change nothing. */
export async function moveParcelDrawToCloseout(parcelId: string, cardId: string): Promise<CloseoutMoveResult> {
  /* Not signed in / no Supabase (localStorage-only session): there is no
     parcel row to move anything on, so this is genuinely a no-op — same
     graceful degradation as the rest of this module. */
  if (typeof window === "undefined" || !supabaseConfigured()) return { status: "nothing-to-move" };
  try {
    const { data, error } = await supabase().rpc("closeout_move_parcel_draw", {
      p_source_legacy_id: parcelId,
      p_card_id: cardId,
    });
    if (error) throw error;
    const r = (data ?? {}) as { status?: unknown; carats?: unknown; bucket_legacy_id?: unknown; reason?: unknown };
    const bucketId = typeof r.bucket_legacy_id === "string" ? r.bucket_legacy_id : "";
    switch (r.status) {
      case "moved":
        return { status: "moved", carats: rpcCarats(r.carats), bucketId };
      case "already-applied":
        /* An earlier attempt (this tab, another tab, a lost response) already
           committed the whole move, and the database re-checked that the
           parcel carries NO live draw for this card any more — so there is
           genuinely nothing to finish and nothing to repeat. */
        return { status: "already-applied", carats: rpcCarats(r.carats), bucketId };
      case "needs-review":
        /* Ledger and parcel disagree: the move is recorded, yet a live draw for
           this card is still sitting on the source. Nothing was written. This
           is NOT success (completing would strand the carats) and NOT a retry
           (pressing Complete again can only produce the same answer) — a person
           has to clear the stray draw or reverse the earlier transfer. */
        return {
          status: "needs-review",
          reason: typeof r.reason === "string" && r.reason
            ? r.reason
            : "the parcel and the close-out ledger disagree about this card's melee",
        };
      case "nothing-to-move":
        return { status: "nothing-to-move" };
      case "failed":
        return { status: "failed", reason: typeof r.reason === "string" ? r.reason : "the close-out move was refused" };
      default:
        /* An unrecognised answer is NOT treated as success — the whole point
           of the rewrite is that only a committed transaction counts. */
        return { status: "failed", reason: "the close-out move returned an unexpected result" };
    }
  } catch (err) {
    /* The transaction either committed or rolled back; a network/auth failure
       here means nothing moved, or that a committed move will be recognised as
       "already-applied" on the retry. Either way: never lost, never doubled. */
    console.warn(`[stoneReservation] close-out move failed for card ${cardId} on parcel ${parcelId}`, err);
    return { status: "failed", reason: err instanceof Error ? err.message : "the close-out move could not be reached" };
  }
}

/* ─── Intercompany transfer specs (BR→OJ SI/PI) ────────────────────────────
   A BR stone/parcel drawn into an OJ piece is a real inter-company SALE. These
   build the transfer LINE spec (full stone spec + cost basis in SOURCE currency
   — NOT the EUR costing figure) that createIntercompanyTransfer prices into the
   SI/PI pair. Re-fetch by id (finds the stone even at HLD-PC after reserve) so
   the spec is the DB record's truth, per the contract. */

/** Transfer-line spec for a reserved SINGLE (by id). unitCost = the stone's own
    cost basis in its source currency (BR = USD). Null when the stone is gone. */
export async function stoneTransferSpecById(stoneId: string): Promise<TransferStone | null> {
  try {
    const stones = (await fetchStonesByKind(STONE_KINDS)) as Array<PickableStone & Record<string, unknown>>;
    const s = stones.find((x) => x.id === stoneId);
    if (!s) return null;
    return {
      singleId: s.id,
      description: stoneSpecLabel(s),
      lab: s.lab,
      reportNo: typeof s.rep === "string" ? s.rep : undefined,
      shape: s.shape ?? s.shp,
      caratWeight: typeof s.ct === "number" ? s.ct : undefined,
      color: s.color,
      clarity: s.clar,
      cut: typeof s.cut === "string" ? s.cut : undefined,
      quantity: 1,
      unitCost: typeof s.costBasis === "number" ? s.costBasis : undefined,
      costCurrency: (s.costCurrency ?? "USD") as TransferStone["costCurrency"],
    } as TransferStone;
  } catch {
    return null;
  }
}

/** Transfer-line spec for a parcel draw (by id + carats). unitCost = the
    parcel's cost/ct (`pctBuy`, USD); quantity = carats drawn → amount = pctBuy ×
    carats. Null when the parcel is gone. */
export async function parcelTransferSpecById(parcelId: string, carats: number): Promise<TransferStone | null> {
  try {
    const parcels = (await fetchStonesByKind(PARCEL_KINDS)) as Array<PickableParcel & Record<string, unknown>>;
    const p = parcels.find((x) => x.id === parcelId);
    if (!p) return null;
    const ct = Number.isFinite(carats) && carats > 0 ? carats : undefined;
    return {
      parcelId: p.id,
      description: parcelSpecLabel(p, carats),
      shape: p.shape,
      caratWeight: ct,
      color: p.color,
      clarity: p.clarity,
      quantity: ct ?? 1,
      unitCost: typeof p.pctBuy === "number" ? p.pctBuy : undefined,
      costCurrency: (p.costCurrency ?? "USD") as TransferStone["costCurrency"],
    } as TransferStone;
  } catch {
    return null;
  }
}
