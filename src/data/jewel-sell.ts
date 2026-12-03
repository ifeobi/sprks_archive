/* jewel-sell — pure kernel for the JewelsStock "Sell" flow.
 *
 * The two Sell buttons in src/ui/jewels/JewelsStock.tsx route a finished
 * jewel/watch out of stock through the SAME shared DocumentBuilder every
 * other sell entry path uses (Carats Singles popover, GD walk-in, Documents
 * "+ New"). This file holds the side-effect-free pieces of that flow so they
 * have ONE home and can be unit-tested in isolation:
 *
 *   • JEWEL_STATUS_BY_SUBTYPE — the doc-subtype → post-commit jewel status
 *     map. SINGLE SOURCE OF TRUTH: draftDocumentStore's commit side-effect
 *     imports this, and JewelsStock's commit listener reads it, so the two
 *     can never drift (a divergent copy was the bug this kernel prevents).
 *   • jewelStatusForSubtype — the lookup, returning null for any subtype that
 *     does not move a jewel (so the commit listener skips it instead of
 *     defaulting to "In Stock").
 *   • buildJewelSellLine — the DocumentLineItem payload for one jewel,
 *     including the EUR cost basis snapshot so the accounting cascade can book
 *     COGS + relieve inventory on commit (lineCost.ts).
 *
 * Pure: no React, no Supabase, no window. Money is EUR (SampleJewelryCo books in
 * EUR). Verified by jewel-sell.test.ts. */

import type { DocSubtype, DocumentLineItem } from "@/data/documents";
import type { JewelRecord } from "@/data/jewels-stock";

/* Doc subtype → the status a jewel takes once that document COMMITS.
 *
 * OUTTAKE (a piece leaves stock):
 *   SI (Sale)        → "Sold"
 *   PF (Pro Forma)   → "Reserved"   (a quote/hold; stock is soft-held)
 *   CO (Consign Out) → "On Memo"
 * INTAKE / reversal (a piece returns to stock):
 *   CN (Credit Note) → "In Stock"
 *   PI / PS / CI     → "In Stock"
 *
 * Mirrors the OUTTAKE jewel side-effect in draftDocumentStore.tsx. Any subtype
 * NOT listed here does not touch a jewel's status (reports, logistics, work
 * orders) — jewelStatusForSubtype returns null for those. */
export const JEWEL_STATUS_BY_SUBTYPE: Partial<Record<DocSubtype, string>> = {
  /* OUTTAKE */
  SI: "Sold",
  PF: "Reserved",
  CO: "On Memo",
  /* INTAKE / reversal — a returned/credited jewel re-enters stock */
  CN: "In Stock",
  PI: "In Stock",
  PS: "In Stock",
  CI: "In Stock",
};

/** The status a jewel takes when a document of `subtype` commits, or null when
 *  the subtype does not move a jewel. Null is meaningful: the JewelsStock
 *  commit listener uses it to SKIP unrelated commits rather than blindly
 *  flipping a row to "In Stock". */
export function jewelStatusForSubtype(subtype: DocSubtype): string | null {
  return JEWEL_STATUS_BY_SUBTYPE[subtype] ?? null;
}

/* The subtypes whose commit moves a jewel's stock status — exactly what
 * draftDocumentStore's commit side-effect acts on for a jewel:
 *   • SI / CO are outtake and NOT quote-only → the store flips the jewel to
 *     Sold / On Memo (its OUTTAKE jewel branch).
 *   • CN is a RETURN: the store's CN branch puts the jewel back to "In Stock"
 *     — but only for SEED pieces (it searches the static jewelsStock array). A
 *     Supabase-only jewel returned via credit note would otherwise stay stuck
 *     out of stock, because neither the store (seed-only) nor the listener
 *     handled it. Including CN here lets the listener restore those cloud-only
 *     pieces, and harmlessly re-confirms the seed ones the store already moved.
 *   • PF (and BQ) are quote-only: "a pro forma is just a quote; stock should
 *     only move on a real Sale or Consign Out" (Ben, 2026-05-21) — the store
 *     skips ALL inventory moves for them, so the listener must too (selling via
 *     Pro Forma still creates a real quote document, it just doesn't reserve
 *     the piece).
 *   • PI / PS / CI have no jewel branch in the store, so they never move a
 *     shown jewel — only CN returns one.
 * Keeping this set in lock-step with the store is what stops a stray commit
 * elsewhere from silently flipping a stock row. */
export const JEWEL_STOCK_MOVING_SUBTYPES: ReadonlySet<DocSubtype> = new Set<DocSubtype>(["SI", "CO", "CN"]);

/* The three ways to sell a jewel from stock — the "Sell ▾" menu options, in
 * the order they appear. `menuLabel` is the dropdown row; `typeLabel` is the
 * heading the shared DocumentBuilder shows. Matches the Carats Singles
 * subtype labels so both entry paths read identically. */
export const JEWEL_SELL_SUBTYPES = [
  { subtype: "SI", menuLabel: "Sale (Invoice)", typeLabel: "Sales Invoice" },
  { subtype: "PF", menuLabel: "Pro Forma", typeLabel: "Pro Forma" },
  { subtype: "CO", menuLabel: "Consign Out / Memo", typeLabel: "Consignment Out / Memo" },
] as const satisfies ReadonlyArray<{ subtype: DocSubtype; menuLabel: string; typeLabel: string }>;

/* Statuses a piece can NOT be sold FROM. A piece already "Sold" cannot be
 * re-sold; a piece still "In Production" is not finished goods yet; an
 * "Archived" or "Written Off" piece has left sellable inventory entirely and
 * must never raise an invoice. Every other status (In Stock, Reserved, On Memo,
 * With Client, In for Service, Intake) is sellable — e.g. converting a
 * reservation or a memo into a real sale.
 *
 * Matched case-insensitively AND against the lossy stones-table CODES a piece
 * carries once hydrated from Supabase (a code like "wo-out" for In Production;
 * "sold"/"archived"/"written-off" for the terminal states). The decode layer
 * surfaces "Archived"/"Written Off" as display words, so both the word and the
 * raw code are listed. Without this, a sold/archived piece would read the bare
 * column value — not in the set — and its Sell button would wrongly re-enable,
 * allowing a double-sale or a sale of written-off goods. */
const NON_SELLABLE_STATUSES = new Set<string>([
  "sold", "in production", "wo-out",
  "archived", "written off", "written-off",
]);

/** Whether a jewel in `status` may be sold (ignoring draft-lock, which is a
 *  separate runtime check against open outbound drafts). */
export function isJewelSellableStatus(status: string): boolean {
  return !NON_SELLABLE_STATUSES.has((status ?? "").trim().toLowerCase());
}

/** Human spec line for a jewel on a sell document — "Product · Metal · Size",
 *  dropping the metal/size segments when absent or the placeholder "—". */
export function jewelSellDescription(jewel: Pick<JewelRecord, "product" | "metal" | "size">): string {
  const parts = [jewel.product?.trim() || "Jewel"];
  if (jewel.metal && jewel.metal.trim() && jewel.metal !== "—") parts.push(jewel.metal.trim());
  if (jewel.size && jewel.size.trim() && jewel.size !== "—") parts.push(jewel.size.trim());
  return parts.join(" · ");
}

/** Decide which jewels a just-committed document debits, and to what status.
 *
 *  This is the pure core of JewelsStock's `sprks:document-committed` listener:
 *  given the committed doc and the set of jewel ids the screen currently shows,
 *  return the target status + the de-duplicated ids to flip — or null when the
 *  commit does not touch any visible jewel. Null cases (the listener does
 *  nothing): missing subtype, a subtype that doesn't move a jewel (returns null
 *  from jewelStatusForSubtype, so e.g. a report or work order is ignored — not
 *  defaulted to "In Stock"), no line items, or no line referencing a shown
 *  jewel. Idempotent: duplicate event delivery yields the same ids + status. */
export function jewelSaleDebit(
  doc: { subtype?: string; lineItems?: ReadonlyArray<{ jewelId?: string }> } | undefined | null,
  knownIds: ReadonlySet<string>,
): { status: string; ids: string[] } | null {
  if (!doc?.subtype || !doc.lineItems?.length) return null;
  const subtype = doc.subtype as DocSubtype;
  /* SI / CO debit a jewel out of stock; CN returns one to stock. A quote-only
     PF or an unrelated intake (PI/PS/CI) must NOT flip a shown row — matches
     the store, which moves a jewel only on those three. */
  if (!JEWEL_STOCK_MOVING_SUBTYPES.has(subtype)) return null;
  const status = jewelStatusForSubtype(subtype);
  if (!status) return null;
  const ids = Array.from(
    new Set(
      doc.lineItems
        .map((li) => li.jewelId)
        .filter((id): id is string => typeof id === "string" && knownIds.has(id)),
    ),
  );
  if (ids.length === 0) return null;
  return { status, ids };
}

/** Build the single DocumentLineItem for selling one jewel.
 *
 *  - sale price = the piece's asking price (jewel.commercial.ask) when set,
 *    else jewel.market — the SAME figure the stock list's ASK column shows
 *    (watches carry a distinct ask; plain jewels fall back to market), so the
 *    default sale price always matches what the operator sees. In EUR, qty 1.
 *  - jewelId carries the inventory id so the commit side-effect + draft-lock
 *    (getPendingOutOnForItem) resolve the row. NEVER singleId (that's diamonds)
 *    and never a fabricated id.
 *  - unitCost snapshots the EUR cost basis ONLY when the jewel actually has a
 *    positive cost (owned goods). A consigned-in piece (cost 0) is left without
 *    a basis so the accounting cascade books no fabricated COGS — an honest
 *    gap, per lineCost.ts. The snapshot is taken at add-time so a later edit of
 *    the jewel's cost can't move an already-booked sale.
 *
 *  Pure — the lineNo is assigned by the store's addLineItem. */
export function buildJewelSellLine(jewel: JewelRecord): Omit<DocumentLineItem, "lineNo"> {
  /* Asking price when the piece carries one (watches), else market — the same
     value the stock list shows in its ASK column, so the sale can't default to
     a different number than the operator just read. */
  const sellPrice = jewel.commercial?.ask ?? jewel.market;
  const line: Omit<DocumentLineItem, "lineNo"> = {
    description: jewelSellDescription(jewel),
    amount: sellPrice,
    currency: "EUR",
    quantity: 1,
    unitPrice: sellPrice,
    jewelId: jewel.id,
    jewelryType: jewel.cat,
    metalType: jewel.metal,
  };
  if (typeof jewel.cost === "number" && jewel.cost > 0) {
    line.unitCost = jewel.cost;
    line.costCurrency = "EUR";
  }
  return line;
}
