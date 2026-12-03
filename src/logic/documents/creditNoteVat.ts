/* Credit-note VAT inheritance (audit 2026-07-26, round 2).
 *
 * A credit note reverses ONE specific invoice, so its VAT identity belongs to
 * that parent — never to the entity default. Before this helper, every CN/SCN
 * cut from an invoice was created with no vatRegime and no vatRate, and
 * useDraftMoneySync then materialised entityProfiles[entity].defaultVatRate
 * (BR 0 · OJ 0.21 · GD 0.20) onto it. Two concrete corruptions followed, both
 * of which the VAT reclassification leg turns into real GL rows:
 *
 *   • A BR sale invoiced at 21% (BR's default is 0), credited in full, posts a
 *     credit note carrying NO VAT — so the sale's VAT leg credited VAT-payable
 *     210 and nothing ever debits it back. The books owe 210 on a cancelled
 *     sale, forever.
 *   • An OJ export / intra-EU reverse-charge sale (0% by regime), credited at
 *     OJ's 21% default, posts a credit-note VAT leg that DEBITS the VAT-payable
 *     liability the sale never credited — a fabricated 210 refund claim against
 *     the tax authority.
 *
 * ROUND 2 — the regime alone is not the whole VAT identity. Copying only
 * regime + rate left two of the money kernel's inputs behind, and BOTH change
 * the number that posts:
 *
 *   • stoneSupplySubtotal — the Belgian jewelry split (Art. 44 §1 WBTW). On an
 *     OJ jewelry invoice, VAT applies to the declared STONE SUPPLY only;
 *     fabrication is exempt. A 10.000 invoice with a 6.000 stone base charges
 *     1.260. Its credit note inherited "standard 21%" but not the base, so it
 *     reversed 2.100 — an 840 over-credit of output VAT on every jewelry
 *     credit note.
 *   • marginBasis — under the margin scheme documentCommitErrors REQUIRES a
 *     cost basis (> 0, ≤ subtotal). Inheriting the regime without the basis
 *     made every margin-scheme credit note UNCOMMITTABLE ("Margin scheme:
 *     enter the cost basis") — a block introduced by the regime inheritance
 *     itself.
 *
 * Inherited: the REGIME, the RATE, the regime's printed legal note, and the
 * two base-shaping figures above (proportionally — see below).
 *
 * NOT inherited: the absolute vatAmount. Partial credits exist, so the amount
 * must be recomputed from the credit note's OWN total by the money kernel
 * (computeDocumentMoney), exactly as for any other draft. Copying the parent's
 * figure verbatim would over-credit VAT on every partial return. Also not
 * inherited: discount / shipping / bank charges — those are the credit note's
 * own, a credit note does not re-charge the invoice's freight.
 *
 * PROPORTIONALITY. stoneSupplySubtotal and marginBasis are absolute slices of
 * the subtotal, so a partial credit must carry a partial slice: crediting half
 * a 10.000 invoice credits half its 6.000 stone base, not all of it. Both are
 * operator-DECLARED document fields — nothing in the data model marks a LINE
 * as stone-supply (jewelryVatSplit reads the declared figure; the only writers
 * are the two number inputs in DocumentBuilder / DocumentWorkspace) — so
 * recomputing from the credit note's own lines is NOT possible and the ratio
 * of the two subtotals is the exact answer available.
 *
 * ROUND 3 — scale the base VAT was ACTUALLY CHARGED ON, not the declared one.
 * The declared stone supply is a ceiling, not the taxed base: the money kernel
 * charges on `min(declared, standardTaxableBase)`, and a DISCOUNT shrinks that
 * taxable base underneath the declaration. A 10.000 OJ jewelry invoice with a
 * 6.000 declared stone supply and a 6.000 discount charges 21% of 4.000 = 840,
 * not 1.260. Scaling the raw 6.000 handed a full credit note a 6.000 stone base
 * on its own (undiscounted) 10.000 of lines, so it reversed 1.260 — a 420
 * over-credit of output VAT on every discounted jewelry invoice, and the VAT
 * leg turns that into a real refund claim.
 *
 * The parent's EFFECTIVE taxed base is derived, in preference order:
 *   1. vatAmount ÷ vatRate — the kernel's OWN arithmetic read back. Exact and
 *      discount-proof by construction (the kernel computes vatAmount as
 *      vatBase × rate), so it can never drift from whatever shaped the base.
 *      Used only where the kernel actually multiplies by the stored rate — a
 *      standard / reduced regime with a positive rate and a positive stored
 *      amount. Under margin / export / intra-EU RC the effective rate is forced
 *      to 0, so the quotient would be a meaningless 0.
 *   2. Otherwise the kernel's standard taxable base is REBUILT from the
 *      parent's own fields (subtotal − discount + shipping + bank charges,
 *      percent discounts derived exactly as the kernel derives them). Needed
 *      because vatAmount is only guaranteed on a document an editor has synced
 *      or a commit has frozen — the intercompany reversal path in
 *      FulfillmentSurface reads parents straight out of the draft store.
 * The declared figure still caps the result: crediting cannot invent a stone
 * base larger than the operator declared, and a parent whose split never
 * activated (not OJ / not standard / no jewelry) keeps today's figure intact
 * because its full taxable base is at or above the declaration.
 *
 * marginBasis is deliberately NOT put through this: it is a COST basis that the
 * kernel subtracts from the subtotal, not a taxed base, and margin documents
 * always carry vatAmount 0. It keeps the plain declared × ratio scaling.
 *
 * ROUND 4 — the ratio must SURVIVE a line edit. Rounds 2 and 3 took the ratio
 * once, at CREATION, and called a later line edit an edge case the operator
 * maintains by hand ("HONEST CEILING", now deleted). That framing was wrong,
 * and it was wrong about the NORMAL flow, not an edge one:
 *
 *   • Every credit note is born holding ALL of the parent's lines — Documents'
 *     "Issue credit note" copies them all, and "Return this line" is the SAME
 *     handler. So at creation creditSubtotal === parentSubtotal, the ratio is
 *     always exactly 1, and the base is always stamped at the parent's FULL
 *     figure.
 *   • The operator then DELETES the lines they are not crediting. That deletion
 *     IS the partial credit — it is the only path the UI has to one.
 *   • Nothing re-derived the base afterwards, so a partial credit charged VAT
 *     on a full-invoice base, clamped only by the kernel's `min(base, this
 *     document's own taxable base)`. Crediting 5.000 of a 10.000 OJ jewelry
 *     invoice with a 6.000 stone base reversed 21% of 5.000 = 1.050 where the
 *     proportional reversal is 21% of 3.000 = 630. A 420 over-credit of output
 *     VAT per partial credit, posted as a real GL row feeding the VAT return —
 *     and vatLeg.test.ts already asserted 630 as the contract, from a fixture
 *     that handed inheritedVatFields the trimmed lines directly, which is not
 *     what the live UI can do.
 *
 * The fix is a stored ANCHOR (Document.creditVatAnchor): the parent's subtotal
 * and the full-credit bases cut from it. Every re-scale is then taken against
 * the ORIGINAL parent — never against whatever subtotal the credit note last
 * happened to hold — so trimming, restoring and re-trimming lines can neither
 * drift nor compound rounding. Three readers share the ONE piece of arithmetic
 * below (scaledVatBases): this helper at creation, the draft money sync on
 * every line change, and documentCommitErrors at the gate.
 *
 * The operator's own hand-typed base still wins where they set one — the sync
 * only re-derives when the LINES moved (creditNoteVatRescale) — and the commit
 * gate refuses only a base ABOVE the proportional maximum, which is the sole
 * direction that fabricates a refund claim.
 *
 * (The intercompany reversal path — createIntercompanyTransfer's moneySnapshot
 * — deliberately copies the WHOLE money block including vatAmount, because it
 * reverses the original in full by contract and must offset it exactly. That
 * path is correct as-is and does not use this helper.)
 */

import type { CreditNoteVatAnchor, Document } from "@/data/documents";

/** Only the one field the subtotal maths needs — deliberately loose so a
    half-built draft line (description + carats, no price yet) satisfies it. */
type AmountBearing = { amount?: number };

/** The VAT identity a credit note carries over from the document it reverses. */
export type InheritedVatFields = Partial<
  Pick<
    Document,
    | "vatRegime"
    | "vatRate"
    | "vatNote"
    | "stoneSupplySubtotal"
    | "marginBasis"
    | "creditVatAnchor"
  >
>;

/** The two base-shaping figures — the only part of the VAT identity that is a
    SLICE of a subtotal and therefore has to be re-scaled with the lines. */
export type ScaledVatBases = Partial<Pick<Document, "stoneSupplySubtotal" | "marginBasis">>;

/** The parent slice this reads — anything document-shaped satisfies it. The
    money fields (vatAmount + the discount / shipping / bank-charge inputs) are
    all optional on Document, so a caller holding only the VAT identity still
    satisfies this; they are what the effective-taxed-base derivation reads. */
export type VatParentLike =
  | Pick<
      Document,
      | "vatRegime"
      | "vatRate"
      | "vatNote"
      | "vatAmount"
      | "stoneSupplySubtotal"
      | "marginBasis"
      | "subtotal"
      | "lineItems"
      | "discountAmount"
      | "discountIsPct"
      | "discountPct"
      | "shippingCost"
      | "bankCharges"
    >
  | null
  | undefined;

/** The credit note's OWN size — whatever of it is known at creation time. */
export type CreditNoteSizeLike =
  | {
      subtotal?: number;
      lineItems?: ReadonlyArray<AmountBearing>;
    }
  | null
  | undefined;

/** Line sum first (that is what the money kernel bases VAT on), stored
    subtotal only as a fallback for a document whose lines aren't at hand. */
function subtotalOf(d: {
  subtotal?: number;
  lineItems?: ReadonlyArray<AmountBearing>;
}): number {
  const lines = d.lineItems ?? [];
  if (lines.length > 0) return lines.reduce((s, li) => s + (li.amount ?? 0), 0);
  return Number(d.subtotal ?? 0);
}

/**
 * The base the parent's VAT was ACTUALLY charged on — never the declared one.
 *
 * See ROUND 3 in the header. Preference 1 reads the money kernel's own
 * arithmetic back out (vatAmount ÷ vatRate); preference 2 rebuilds the kernel's
 * `standardTaxableBase` from the parent's fields, mirroring computeDocumentMoney
 * line for line (including its percent-discount rounding) so the two can't drift.
 */
function effectiveTaxedBase(parent: NonNullable<VatParentLike>): number {
  const regime = parent.vatRegime ?? "standard";
  const rate = Number(parent.vatRate ?? 0);
  const amount = Number(parent.vatAmount ?? 0);
  /* Only where the kernel multiplies the base by the STORED rate. Under
     margin / export / intra-EU RC it forces the effective rate to 0, so the
     quotient would read a genuinely-taxed base as zero. */
  const regimeChargesStoredRate = regime === "standard" || regime === "reduced";
  if (regimeChargesStoredRate && rate > 0 && Number.isFinite(amount) && amount > 0) {
    return amount / rate;
  }
  const subtotal = subtotalOf(parent);
  const discountAmount = parent.discountIsPct
    ? Math.round(subtotal * Number(parent.discountPct ?? 0)) / 100
    : Number(parent.discountAmount ?? 0);
  return (
    subtotal - discountAmount + Number(parent.shippingCost ?? 0) + Number(parent.bankCharges ?? 0)
  );
}

/**
 * THE one piece of arithmetic that turns a parent's VAT bases into the slice a
 * credit note of size `creditSubtotal` carries. Creation, every later line
 * change, and the commit gate all call THIS — so the figure a credit note is
 * born with and the figure it re-derives after a line is deleted can never be
 * produced by two different rules.
 *
 * `creditSubtotal` 0 (or an anchor with no positive parent subtotal) means the
 * size is not known — the reversal is treated as FULL and the parent's figures
 * come across intact. That is the safe direction: the money kernel clamps the
 * stone base to the credit note's own taxable base, and an over-large margin
 * basis is refused loudly by documentCommitErrors rather than posting quietly.
 */
export function scaledVatBases(
  anchor: CreditNoteVatAnchor,
  creditSubtotal: number,
): ScaledVatBases {
  const parentSubtotal = Number(anchor.parentSubtotal ?? 0);
  const size = Number.isFinite(creditSubtotal) ? creditSubtotal : 0;
  const known = size > 0 && parentSubtotal > 0;
  /* Capped at 1: an edited credit note whose subtotal has grown past its
     parent's (a corrected line, a re-added item) must never scale a base
     ABOVE what the invoice originally carried — that would manufacture VAT
     that was never charged, the same failure this whole anchor exists to
     stop. A ratio at or under 1 always reflects a genuine partial. */
  const ratio = known ? Math.min(size / parentSubtotal, 1) : 1;
  /* Round to cents like every other money figure, and never let a base exceed
     the credit note it sits on (belt-and-braces alongside the ratio cap above). */
  const scale = (v: number): number => {
    const scaled = Math.round(v * ratio * 100) / 100;
    return known ? Math.min(scaled, size) : scaled;
  };
  const out: ScaledVatBases = {};
  if (anchor.stoneSupplyBase != null) out.stoneSupplySubtotal = scale(anchor.stoneSupplyBase);
  if (anchor.marginBasis != null) out.marginBasis = scale(anchor.marginBasis);
  return out;
}

/**
 * VAT fields to copy onto a CN / SCN drafted from `parent`.
 *
 * Only keys the parent actually carries are returned: a parent with no stored
 * VAT identity leaves the child untouched (today's entity-default behaviour)
 * rather than writing `undefined` over fields the child may already hold.
 * A rate of exactly 0 IS an identity and is copied — that is the whole point
 * on a zero-rated sale.
 *
 * `credit` is the credit note's own size. Pass the lines it is being created
 * with; the base-shaping figures are then scaled by (credit ÷ parent). When it
 * is omitted — or the credit note has no priced lines yet, as on the
 * consolidation reversal paths that add a description-only line — the credit
 * is treated as a FULL reversal and the parent's figures copy across intact.
 * That is the safe direction: the kernel clamps the stone base to the credit
 * note's own taxable base, and an over-large margin basis is refused loudly by
 * documentCommitErrors instead of posting a wrong number quietly.
 */
export function inheritedVatFields(
  parent: VatParentLike,
  credit?: CreditNoteSizeLike,
): InheritedVatFields {
  if (!parent) return {};
  const out: InheritedVatFields = {};
  if (parent.vatRegime != null) out.vatRegime = parent.vatRegime;
  if (parent.vatRate != null) out.vatRate = parent.vatRate;
  if (parent.vatNote != null) out.vatNote = parent.vatNote;

  const parentSubtotal = subtotalOf(parent);
  const creditSubtotal = credit ? subtotalOf(credit) : 0;

  /* The FULL-credit bases — what a credit note holding every one of the
     parent's lines carries. Kept on the credit note as its anchor so a later
     line edit re-scales against the ORIGINAL invoice rather than against
     whatever this document last happened to hold (ROUND 4). */
  const anchor: CreditNoteVatAnchor = { parentSubtotal };
  /* A stored 0 is indistinguishable from "never filled in" — both editors
     persist 0 for an empty stone-supply field, and jewelryVatSplit itself
     treats 0 as no split at all (taxes the full base, single-rate). Anchoring
     a zero base here would lock maxCreditStoneSupply at 0 and hard-refuse an
     operator declaring a real split on the credit note. Only a POSITIVE
     declaration is a real split worth anchoring. */
  if (parent.stoneSupplySubtotal != null && parent.stoneSupplySubtotal > 0) {
    /* Scale the base VAT was CHARGED on, not the declared ceiling: the kernel
       taxes min(declared, taxable base), and a discount can pull that base
       below the declaration (ROUND 3). Both clamps mirror the kernel exactly —
       the declaration is first capped to the parent's subtotal, as
       jewelryVatSplit does, then to the effective taxed base. */
    const declared = Math.min(Math.max(0, parent.stoneSupplySubtotal), Math.max(0, parentSubtotal));
    anchor.stoneSupplyBase = Math.min(declared, Math.max(0, effectiveTaxedBase(parent)));
  }
  if (parent.marginBasis != null) anchor.marginBasis = parent.marginBasis;

  Object.assign(out, scaledVatBases(anchor, creditSubtotal));
  /* Only worth storing when there is something to re-scale AND a denominator
     to re-scale it against — a parent with no split and no margin basis leaves
     the credit note exactly as it is today (the inheritance invents nothing). */
  if (parentSubtotal > 0 && (anchor.stoneSupplyBase != null || anchor.marginBasis != null)) {
    out.creditVatAnchor = anchor;
  }
  return out;
}

/**
 * The bases this credit note should be carrying for the lines it holds RIGHT
 * NOW — or null when nothing needs re-deriving.
 *
 * Called by the draft money sync on every edit (useDraftMoneySync). The gate is
 * deliberately "did the LINES move?", read as `doc.subtotal !== currentSubtotal`
 * — that stored subtotal is the line sum as of the last sync, which is the
 * subtotal the current bases were derived against:
 *
 *   • Lines unchanged → null, so an operator who hand-typed a stone-supply
 *     figure keeps it. The number input on a credit note stays a real input
 *     rather than one that silently snaps back.
 *   • Lines changed → re-derive from the ANCHOR (the parent), never from the
 *     figure currently stored, so trim → restore → trim again lands on the same
 *     numbers and rounding never compounds. A hand-typed figure is deliberately
 *     superseded here: once the lines move it is stale by definition, and it is
 *     the stale-after-a-line-edit case that over-credits VAT.
 *
 * An empty credit note (no priced lines) re-derives nothing: the full-reversal
 * fallback inside scaledVatBases would stamp the parent's whole base onto a
 * document that credits nothing yet.
 */
export function creditNoteVatRescale(
  doc: {
    creditVatAnchor?: CreditNoteVatAnchor;
    subtotal?: number;
    stoneSupplySubtotal?: number;
    marginBasis?: number;
  },
  currentSubtotal: number,
): ScaledVatBases | null {
  const anchor = doc.creditVatAnchor;
  if (!anchor || !(Number(anchor.parentSubtotal ?? 0) > 0)) return null;
  if (!(currentSubtotal > 0)) return null;
  if (Number(doc.subtotal ?? NaN) === currentSubtotal) return null;
  const next = scaledVatBases(anchor, currentSubtotal);
  const changed =
    (next.stoneSupplySubtotal != null && next.stoneSupplySubtotal !== doc.stoneSupplySubtotal) ||
    (next.marginBasis != null && next.marginBasis !== doc.marginBasis);
  return changed ? next : null;
}

/**
 * The most stone supply this credit note may declare — the proportional slice
 * of the invoice it reverses. `null` when the document carries no anchor (an
 * invoice, or a credit note from before this existed), which is "no opinion",
 * never "zero".
 *
 * Read by documentCommitErrors. Only the ABOVE-maximum direction is refused:
 * over-declaring reverses output VAT that was never charged (a fabricated
 * refund claim against the tax authority), while under-declaring credits the
 * customer less VAT than they paid — wrong for them, but not money invented
 * against the state, and possibly a deliberate operator call.
 */
export function maxCreditStoneSupply(doc: {
  creditVatAnchor?: CreditNoteVatAnchor;
  lineItems?: ReadonlyArray<AmountBearing>;
  subtotal?: number;
}): number | null {
  const anchor = doc.creditVatAnchor;
  if (!anchor || anchor.stoneSupplyBase == null) return null;
  if (!(Number(anchor.parentSubtotal ?? 0) > 0)) return null;
  const own = subtotalOf(doc);
  if (!(own > 0)) return null;
  return scaledVatBases(anchor, own).stoneSupplySubtotal ?? null;
}

/**
 * Is this document's VAT treatment still UNDECIDED?
 *
 * A creation path that has no parent document to inherit from (the
 * consolidation short-count credit: a line records its origin supplier but not
 * the purchase document it arrived on) marks the draft `vatUnresolved`. Until
 * an operator states a regime, nothing may guess one: the entity default would
 * stamp 21% / 20% onto a credit for a possibly zero-rated or reverse-charge
 * supplier, and the VAT leg turns that guess into a real GL row claiming input
 * tax that was never charged.
 *
 * Resolution is the presence of an explicit `vatRegime`. That is the single
 * field the operator sets (the Charge VAT toggle + regime picker write it), so
 * the marker clears itself the moment the choice is made — no second flag to
 * keep in step, and no way to commit while the answer is still missing.
 *
 * Three readers share this ONE rule: the money kernel (charges no VAT while
 * unresolved), the draft money sync (never materialises the entity default onto
 * it), and documentCommitErrors (blocks the commit and names the choice).
 */
export function vatTreatmentUnresolved(d: {
  vatUnresolved?: boolean;
  vatRegime?: string;
}): boolean {
  return d.vatUnresolved === true && d.vatRegime == null;
}
