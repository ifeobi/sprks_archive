/* ═══ createIntercompanyTransfer — the ONE SI/PI transfer creator ═══
   Contract: src/docs/briefs/intercompany-stone-transfer-contract.md §4.

   Both hook points call THIS (not hand-rolled rows) so every internal transfer
   has the same rich shape the monitor (intercompanyMonitor) trusts:
     - movements Consolidation (FulfillmentSurface.rowAction)
     - atelier stone pick (Production.tsx onCreate, AtelierPickDrawer)

   Store mutators are INJECTED (createDraft/addLineItem/updateDraft come from
   useDraftDocuments in the calling component) so this stays a pure logic unit —
   no store import, testable, callable from any surface. Territory: accounting =
   Ben + Claude; parked + Ben-flagged until the SI/PI rail + VAT default sign-off. */

import {
  type Document,
  type DocumentLineItem,
  type DocEntity,
  type DocCurrency,
  counterpartyNameForEntity,
} from "@/data/documents";
import {
  configForPair,
  priceAndVat,
  stoneToTransferLine,
  type IntercompanyPairConfig,
} from "./intercompanyPricing";

/** §5b decrement ownership (Ben, 2026-07-22 — "subtract stock once").
    An ATELIER intercompany transfer (a BR stone/parcel drawn into an OJ jewel)
    posts its paired SI/PI for the MONEY, but must NOT move stock when those
    commit: the atelier production card's own reserve→consume lifecycle already
    owns the single physical BR decrement (the stone is soft-deleted / the
    parcel's carats drop when the card completes). If the SI ALSO ran its outtake
    it would flip the still-reserved stone to SOLD and re-draw the parcel on top
    of consume — a double count. A movements-CONSOLIDATION transfer has no such
    competing mechanism, so its SI keeps the outtake (that IS its single
    decrement). draftDocumentStore.commitDraft consults this to gate the stock
    side-effect pass. Origin is stamped by createIntercompanyTransfer below
    (atelier ⟺ a linkedJobId is present). */
export function intercoTransferSkipsStockOuttake(
  source: { channel?: string; origin?: string } | null | undefined,
): boolean {
  return source?.channel === "intercompany" && source?.origin === "atelier";
}

/** The money↔stock coupling rule at card completion, in one tested place. From
    whether the build mints stock and whether BR stock ACTUALLY moved (consume
    succeeded), decide what to do with the atelier transfer's held SI/PI:
      • "discard" — service / no-stock job: the stone was released, no transfer.
      • "post"    — stock build AND stock left BR: book the paired sale now.
      • "hold"    — stock build but consume no-opped (reserved stone changed
                    hands): do NOT book — that would post money with no stock.
                    Leave the drafts linked + visible so nothing silently
                    diverges and it stays recoverable.
    The Production completion listener drives commit/discard from this. */
export function intercoCompletionAction(o: {
  createsStock?: boolean;
  stockMoved?: boolean;
}): "discard" | "post" | "hold" {
  if (!o.createsStock) return "discard";
  return o.stockMoved ? "post" : "hold";
}

/** The store mutators the creator needs, injected by the calling component. */
export interface IntercompanyDeps {
  createDraft: (params: {
    subtype: "SI" | "PI";
    entity: DocEntity;
    contact?: string;
    contactId?: number;
    counterpartyEntity?: DocEntity;
    linkedJobId?: string;
    currency?: DocCurrency;
  }) => Document;
  addLineItem: (docNo: string, line: Omit<DocumentLineItem, "lineNo"> & { lineNo?: number }) => void;
  updateDraft: (docNo: string, updates: Partial<Document>) => void;
}

/** A source stone/parcel to transfer — the full spec + its cost basis. Pass what
    the pick/consolidation surface already has; the creator copies it verbatim
    (never invents) and prices via the pair config. */
export type TransferStone = Partial<DocumentLineItem> & {
  unitCost?: number;
  costCurrency?: DocCurrency;
};

export interface CreateTransferArgs {
  stones: TransferStone[];
  /** the entity that OWNS the stones and books the SALE (BR for a BR stone). */
  sourceEntity: DocEntity;
  /** the entity buying them (OJ for a piece being made there). */
  destEntity: DocEntity;
  /** the atelier job / work-order this transfer feeds — traceability (§3). */
  linkedJobId?: string;
  /** operator's saved per-pair Settings (§6); falls back to the default table. */
  configOverrides?: Record<string, IntercompanyPairConfig>;
}

export interface CreatedTransfer {
  si: Document;
  pi: Document;
  config: IntercompanyPairConfig;
  subtotal: number;
}

/** Create the paired SI (at source) + PI (at dest) for an intercompany stone
    transfer, fully priced + VAT'd + cross-linked. Returns both drafts. The
    caller commits them (and, on cancel, reverses via paired Credit Notes). */
export function createIntercompanyTransfer(
  deps: IntercompanyDeps,
  args: CreateTransferArgs,
): CreatedTransfer {
  const { stones, sourceEntity, destEntity, linkedJobId, configOverrides } = args;
  const cfg = configForPair(sourceEntity, destEntity, configOverrides);

  /* Build lines once (source currency), compute subtotal. */
  const lines = stones.map((s, i) => stoneToTransferLine(cfg, i + 1, s));
  const subtotal = Math.round(lines.reduce((sum, l) => sum + (l.amount ?? 0), 0) * 100) / 100;
  const currency: DocCurrency = (lines[0]?.currency ?? "USD") as DocCurrency;
  /* Source entity passed so an intra-EU supply prints ITS legal mention in the
     right language (BR/OJ Dutch-English, GD French) from the live VAT-rate table. */
  const money = priceAndVat(cfg, subtotal, currency, sourceEntity);

  /* SI at the source entity (BR sells) — counterparty = the DEST entity. */
  const si = deps.createDraft({
    subtype: "SI",
    entity: sourceEntity,
    contact: counterpartyNameForEntity(destEntity),
    /* The other side is OUR OWN company — a record, not a typed name. */
    counterpartyEntity: destEntity,
    linkedJobId,
    currency,
  });
  for (const l of lines) deps.addLineItem(si.doc, l);

  /* PI at the dest entity (buyer books cost) — counterparty = the SOURCE entity. */
  const pi = deps.createDraft({
    subtype: "PI",
    entity: destEntity,
    contact: counterpartyNameForEntity(sourceEntity),
    counterpartyEntity: sourceEntity,
    linkedJobId,
    currency,
  });
  for (const l of lines) deps.addLineItem(pi.doc, l);

  /* Cross-link + money + intercompany channel + traceability on BOTH sides. */
  const shared: Partial<Document> = {
    subtotal: money.subtotal,
    vatRegime: money.vatRegime,
    vatRate: money.vatRate,
    vatAmount: money.vatAmount,
    vatNote: money.vatNote,
    amountNum: money.amountNum,
    amountCurrency: money.amountCurrency,
    /* origin: an atelier transfer carries a linkedJobId (job traceability); a
       movements-consolidation transfer does not. Stamp it independently so the
       monitor doesn't have to infer provenance from the field it validates. */
    source: { channel: "intercompany", origin: linkedJobId ? "atelier" : "consolidation" } as Document["source"],
    linkedJobId,
  };
  deps.updateDraft(si.doc, { ...shared, pairedDoc: pi.doc, detail: `Intercompany sale to ${counterpartyNameForEntity(destEntity)} — paired PI ${pi.doc}.` });
  deps.updateDraft(pi.doc, { ...shared, pairedDoc: si.doc, detail: `Intercompany purchase from ${counterpartyNameForEntity(sourceEntity)} — paired SI ${si.doc}.` });

  return { si, pi, config: cfg, subtotal };
}

export interface ReverseTransferArgs {
  /** The ORIGINAL posted SI (at source) + PI (at dest). The reversal copies
      their exact line items + money verbatim so it offsets the posted pair to
      the cent — immune to any pair-config, margin, VAT or stone-cost change
      since they posted. Passing stones + recomputing (the old shape) let a
      later config/cost edit produce a reversal that no longer exactly cancels
      the original — corrupting the books. Always reverse from the snapshot. */
  si: Document;
  pi: Document;
  reason?: string;
}

export interface ReversedTransfer {
  /** CN at the source — reverses the SI (a SALE): Dr Sales / Cr AR. */
  siCn: Document;
  /** SCN at the dest — reverses the PI (a PURCHASE): Dr AP / Cr Inventory.
      NOT a CN: a CN would post the sales credit-note pair (Dr Sales / Cr AR)
      at the dest, fabricating revenue/AR the purchase never created and never
      unwinding the PI's Dr Inventory / Cr AP. `SCN` is the purchases-side
      reversal (see glAccountMap "purchase-credit-note"). */
  piScn: Document;
}

/** Deps for the reversal — a `createDraft` that can mint a CN (source) or an
    SCN (dest). The atelier passes its store's `createDraft` verbatim. */
export interface ReverseDeps {
  createDraft: (params: {
    subtype: "CN" | "SCN";
    entity: DocEntity;
    contact?: string;
    counterpartyEntity?: DocEntity;
    linkedJobId?: string;
    currency?: DocCurrency;
  }) => Document;
  addLineItem: IntercompanyDeps["addLineItem"];
  updateDraft: IntercompanyDeps["updateDraft"];
}

/** The money snapshot the reversal copies from an original doc so it offsets
    exactly (no recompute). */
function moneySnapshot(src: Document): Partial<Document> {
  return {
    subtotal: src.subtotal,
    vatRegime: src.vatRegime,
    vatRate: src.vatRate,
    vatAmount: src.vatAmount,
    vatNote: src.vatNote,
    amountNum: src.amountNum,
    amountCurrency: src.amountCurrency,
  };
}

/** Reverse an intercompany transfer via a paired reversal — a CN at the source
    (reverses the SI, a sale) + an SCN at the dest (reverses the PI, a purchase),
    each copied VERBATIM from its original posted document so it fully offsets,
    both `parentDoc`-linked to their originals and cross-linked to each other.
    The caller commits both. Contract §5(b): the atelier cancel path calls this
    instead of hand-rolling reversal rows.

    Two correctness rules baked in here:
      1. Lines + totals come from the ORIGINAL docs (`args.si`/`args.pi`), never
         recomputed — so a config/cost change after the transfer posted can't
         make the reversal miss.
      2. The dest reversal is an `SCN` (purchase-credit-note), never a `CN`, so
         the cascade posts Dr AP / Cr Inventory — the true reverse of the PI —
         instead of the sales credit-note pair.

    NOTE (Ben's call, contract §5b): the STOCK side-effect of the reversal
    (which entity's inventory the returned stone lands back in) rides on the
    unresolved BR decrement-ownership question and is deliberately NOT decided
    here — this function only makes the accounting documents correct. */
export function reverseIntercompanyTransfer(deps: ReverseDeps, args: ReverseTransferArgs): ReversedTransfer {
  const { si, pi, reason } = args;
  const sourceEntity = si.entity;
  const destEntity = pi.entity;
  const linkedJobId = si.linkedJobId ?? pi.linkedJobId;
  const siCurrency = (si.amountCurrency ?? "USD") as DocCurrency;
  const piCurrency = (pi.amountCurrency ?? siCurrency) as DocCurrency;

  /* CN at the source entity — reverses the SI (BR credits OJ back). Copy the
     SI's own lines verbatim (deep copies so the originals aren't mutated). */
  const siCn = deps.createDraft({ subtype: "CN", entity: sourceEntity, contact: counterpartyNameForEntity(destEntity), counterpartyEntity: destEntity, linkedJobId, currency: siCurrency });
  for (const l of si.lineItems ?? []) deps.addLineItem(siCn.doc, { ...l });

  /* SCN at the dest entity — reverses the PI (OJ reverses the cost). Copy the
     PI's own lines verbatim. */
  const piScn = deps.createDraft({ subtype: "SCN", entity: destEntity, contact: counterpartyNameForEntity(sourceEntity), counterpartyEntity: sourceEntity, linkedJobId, currency: piCurrency });
  for (const l of pi.lineItems ?? []) deps.addLineItem(piScn.doc, { ...l });

  const sharedSource: Partial<Document> = {
    ...moneySnapshot(si),
    source: { channel: "intercompany" } as Document["source"],
    linkedJobId,
  };
  const sharedDest: Partial<Document> = {
    ...moneySnapshot(pi),
    source: { channel: "intercompany" } as Document["source"],
    linkedJobId,
  };
  const why = reason ? ` (${reason})` : "";
  deps.updateDraft(siCn.doc, { ...sharedSource, parentDoc: si.doc, pairedDoc: piScn.doc, detail: `Credit Note — reverses intercompany SI ${si.doc}${why}. Sale + receivable cancelled at ${sourceEntity.toUpperCase()}.` });
  deps.updateDraft(piScn.doc, { ...sharedDest, parentDoc: pi.doc, pairedDoc: siCn.doc, detail: `Supplier Credit Note — reverses intercompany PI ${pi.doc}${why}. Cost + payable reversed at ${destEntity.toUpperCase()}.` });

  return { siCn, piScn };
}
