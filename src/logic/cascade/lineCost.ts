/* lineCost — resolve a document line's acquisition COST (not its sale price)
 * from the item it references, so the accounting cascade can book COGS and
 * relieve inventory / clear a memo position at cost on a sale.
 *
 * Design (locked 2026-06-15, Ben "go" on option A of the consignment-COGS
 * brief): cost is snapshotted onto the line at add-time (stable ERP basis —
 * survives a later edit of the item's cost). Where NO cost exists we return
 * null and the cascade no-ops — today's honest gap, never a fabricated COGS.
 *
 *   • Jewels  → JewelRecord.cost   (EUR; populated on every jewel)
 *   • Gems    → Gem.costUsd        (USD; populated on gem singles)
 *   • Diamonds→ no cost basis yet (stones.cost_basis is NULL on every seed) →
 *               null. Lights up automatically once cost_basis is fed.
 *
 * Currency matters: a cost is only summed into COGS when its currency matches
 * the entity's book currency (BR = USD, OJ/GD = EUR) — we never post a
 * wrong-currency COGS that would corrupt the profit metric. */

import { jewelsStock } from "@/data/jewels-stock";
import { gemsData } from "@/data/gems";
import type { DocumentLineItem, DocCurrency } from "@/data/documents";

export type CostCurrency = DocCurrency;

/** The currency each entity keeps its books in. Typed as the app-wide
    DocCurrency for consistency; the VALUES are still the seed-stage book
    currencies (BR → USD, OJ/GD → EUR) until the consolidation model is fixed. */
export function bookCurrencyForEntity(entity: "br" | "oj" | "gd"): DocCurrency {
  return entity === "br" ? "USD" : "EUR";
}

/** Resolve a single line's acquisition cost from the item it references.
 *  Returns null when no cost basis is known (diamonds today, parcels, bare
 *  description lines) — the caller must treat that as "no COGS", not zero. */
export function resolveLineCost(
  line: Pick<DocumentLineItem, "jewelId" | "gemSingleId" | "unitCost" | "costCurrency">,
): { unitCost: number; costCurrency: CostCurrency } | null {
  if (line.jewelId) {
    const j = jewelsStock.find((x) => x.id === line.jewelId);
    if (typeof j?.cost === "number" && j.cost > 0) {
      return { unitCost: j.cost, costCurrency: "EUR" };
    }
  }
  if (line.gemSingleId) {
    const g = gemsData.find((x) => x.id === line.gemSingleId);
    if (typeof g?.costUsd === "number" && g.costUsd > 0) {
      return { unitCost: g.costUsd, costCurrency: "USD" };
    }
  }
  /* Diamonds: stones.cost_basis is NULL on every seed today. No sync source,
     and a wrong basis (rapAtBuy) would corrupt margin — so deliberately no-op
     until cost_basis is populated. Parcels (gemParcelId / parcelId) are bulk;
     no per-line cost. */
  return null;
}

/** Stamp unitCost + costCurrency onto a line at add-time IF resolvable and not
 *  already set (preserve an existing snapshot — stability). Pure; returns a new
 *  line when it stamps, else the original reference. */
export function stampLineCost<T extends DocumentLineItem>(line: T): T {
  if (line.unitCost != null) return line; // already snapshotted — keep stable
  const cost = resolveLineCost(line);
  if (!cost) return line;
  return { ...line, unitCost: cost.unitCost, costCurrency: cost.costCurrency };
}

/** Total acquisition cost of a set of lines, counting ONLY lines whose cost is
 *  in the entity's book currency. A mismatched-currency cost is excluded (left
 *  as an honest gap) rather than posted on the wrong basis. Returns 0 when no
 *  line carries a usable cost — the cascade then books no COGS. */
export function costTotalForLines(
  lines: ReadonlyArray<DocumentLineItem> | undefined,
  bookCurrency: DocCurrency,
): number {
  if (!lines?.length) return 0;
  let total = 0;
  for (const li of lines) {
    if (li.unitCost == null) continue;
    if (li.costCurrency !== bookCurrency) continue; // never cross-currency
    const qty = typeof li.quantity === "number" && li.quantity > 0 ? li.quantity : 1;
    total += li.unitCost * qty;
  }
  return total;
}

/** True only when EVERY line carries a usable cost in the book currency — i.e.
 *  costTotalForLines covers the WHOLE document, nothing dropped. Used to decide
 *  whether a consignment may post its memo asset at cost (and be cleared exactly
 *  later): a mixed doc (some lines cost-less, e.g. a jewel + a diamond, or a
 *  foreign-currency cost) must keep the full consignment-value basis instead, so
 *  no goods fall off the books and the later sale leaves no residual. */
export function allLinesCostedInCurrency(
  lines: ReadonlyArray<DocumentLineItem> | undefined,
  bookCurrency: DocCurrency,
): boolean {
  if (!lines?.length) return false;
  return lines.every((li) => li.unitCost != null && li.costCurrency === bookCurrency);
}
