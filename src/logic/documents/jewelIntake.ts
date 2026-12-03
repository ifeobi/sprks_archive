/* ═══ Jewel intake kernel — build a JewelRecord from an inbound document line ═══
   Pure + side-effect-free (SPRKS "kernel" pattern, mirrors parcelOuttake /
   jewel-sell.buildJewelSellLine): the draft-document commit path calls this to
   stock a RECEIVED finished piece.

   Why it exists: a jewel-shaped intake line (jewelryType / metalType /
   settingType) on an inbound PI/CI/CN is not a loose stone (the stone-intake
   mint deliberately excludes it) and has no `jewelId` yet (that would be an
   EXISTING piece). Before this, committing such a line posted the GL purchase
   pair (Dr Inventory / Cr AP) but stocked NOTHING — the received jewel silently
   never entered Jewels inventory. This kernel + its commit-path call fix that.

   `id` + `nowIso` are injected (not generated here) so the builder stays pure
   and unit-testable; the commit path mints the id + timestamp and passes them. */

import type { DocumentLineItem, DocEntity } from "@/data/documents";
import type { JewelRecord } from "@/data/jewels-stock";

/** A draft line that must mint a NEW jewel on inbound commit: it names an actual
    finished-piece TYPE (`jewelryType` — Ring / Pendant / Earrings / …) and does
    NOT already reference an existing jewel.

    Deliberately NARROW — `jewelryType` is the positive "this is a finished piece"
    signal. A `metalType`-only line is RAW METAL (belongs in Metals inventory, not
    Jewels); a `settingType`-only line is a mounting component (Mountings) — minting
    a jewel for either would stock a phantom piece from a casting-alloy or
    mounting purchase. Requiring `jewelryType` also makes this mutually exclusive
    with the stone-intake mint (which requires `!jewelryType`), so one line can
    never mint both a stone and a jewel. */
export function isJewelIntakeLine(line: Pick<DocumentLineItem, "jewelryType" | "jewelId">): boolean {
  return !!line.jewelryType && !line.jewelId;
}

export interface JewelIntakeContext {
  /** the freshly-minted jewel id (caller generates — keeps this pure). */
  id: string;
  /** ISO timestamp for created/updated + event date (caller supplies). */
  nowIso: string;
  entity: DocEntity;
  /** committed doc number (e.g. "PI26-310") — the intake provenance. */
  docNo: string;
  /** human doc type label (e.g. "Purchase Invoice") for the event detail. */
  docType: string;
  /** doc subtype (e.g. "PI") — lower-cased onto the event refType. */
  subtype: string;
}

/** Build the JewelRecord for a received piece. Cost basis = the line's own
    `unitCost` (its acquisition cost), falling back to the line `amount`; the
    breakdown is left at zero (unknown split) — the total lives on `cost`. */
export function buildJewelIntakeRecord(line: DocumentLineItem, ctx: JewelIntakeContext): JewelRecord {
  const loc = ctx.entity === "gd" ? "PAR" : "ANR";
  const cost = line.unitCost ?? line.amount ?? 0;
  const day = ctx.nowIso.slice(0, 10);
  return {
    id: ctx.id,
    cat: line.jewelryType ?? "Jewel",
    product: line.description ?? line.jewelryType ?? "Received piece",
    metal: line.metalType ?? "—",
    size: line.settingType ?? "—",
    wt: "—",
    stones: null,
    cost,
    market: line.amount ?? 0,
    status: "In Stock",
    loc,
    dmdx: "",
    wo: null,
    img: "",
    createdAt: ctx.nowIso,
    updatedAt: ctx.nowIso,
    events: [
      {
        date: day,
        type: "created",
        detail: `Received via ${ctx.docType} ${ctx.docNo}`,
        actor: "Ben",
        ref: ctx.docNo,
        refType: ctx.subtype.toLowerCase(),
      },
    ],
    locationHistory: [{ loc, note: `Intake ${ctx.docNo}`, date: day }],
    costBreakdown: { metal: 0, stones: 0, labor: 0, services: 0 },
    /* Paper trail (goods-intake-outtake.md §3.4) */
    fromDoc: ctx.docNo,
    pendingOutOn: undefined,
    lockedByDraft: false,
  };
}
