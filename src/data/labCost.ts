/* ═══ Lab cost kernel — pure, currency-agnostic ═══
   Per briefs/lab-pricing-price-book.md §5.

   A lab bill for one stone = base band fee (by carat weight, per report type)
   × speed surcharge + flat per-add-on fees. The speed surcharge applies to the
   base grading fee only (real labs: "+50% on exam fees"); add-ons are flat.

   Returns a number in the LAB'S OWN currency, or null when the price isn't
   knowable yet (quote-mode lab, or a band whose price the operator hasn't set
   — e.g. GIA's USD bands ship null). null → the UI shows "Quote / set rate",
   never a fabricated number. */

import { round2 } from "@/lib/money/round2";
import type {
  CaratBand,
  LabConfig,
  LabExtraKey,
  LabReportType,
  LabTier,
} from "@/data/labs-config";

// Half-up to 2 decimals, with a tiny epsilon so float noise just below a
// half-cent (e.g. 184.405 stored as 184.40499…) still rounds the intended way.

/** The band whose carat range contains `ct` (open-ended top band wins above its floor). */
export function bandForWeight(rt: LabReportType, ct: number): CaratBand | undefined {
  return rt.bands.find((b) => ct >= b.fromCt && (b.toCt == null || ct <= b.toCt));
}

/** Whole-stone base fee for a band at a given weight, honouring per-carat mode + minimum. */
export function priceForBand(band: CaratBand, ct: number, mode?: "flat" | "per_carat"): number | null {
  if (band.price == null) return null;
  if (mode === "per_carat") {
    return Math.max(band.minPrice ?? 0, band.price * ct);
  }
  return band.price;
}

function surchargePct(lab: LabConfig, tier: LabTier): number {
  if (tier === "SuperFast") return lab.surcharge.SuperFast ?? 0;
  if (tier === "Fast") return lab.surcharge.Fast ?? 0;
  return 0;
}

/** Per-stone fee for one add-on, size-split aware (HRD splits at 1.00ct). */
export function extraFee(lab: LabConfig, key: LabExtraKey, ct: number): number | null {
  const ex = lab.pricing.extraPrices[key];
  if (!ex) return null;
  const big = ex.priceLargeCt != null && ct >= (ex.splitCt ?? 1.0);
  return (big ? ex.priceLargeCt : ex.price) ?? null;
}

/** All-in cost for one stone, in the lab's currency. null = not knowable (quote / unset band). */
export function computeLabCost(
  lab: LabConfig,
  caratWeight: number,
  reportTypeKey: string,
  tier: LabTier,
  extraKeys: LabExtraKey[] = [],
): number | null {
  // Quote-only labs never produce a number — even if a report type carries an
  // indicative band (e.g. Gübelin), the all-in price is set by quotation.
  if (lab.pricing.mode === "quote") return null;
  const rt =
    lab.pricing.reportTypes.find((r) => r.key === reportTypeKey) ?? lab.pricing.reportTypes[0];
  if (!rt) return null;
  const band = bandForWeight(rt, caratWeight);
  if (!band) return null;
  const base = priceForBand(band, caratWeight, rt.priceMode);
  if (base == null) return null;
  let cost = base * (1 + surchargePct(lab, tier) / 100);
  for (const k of extraKeys) {
    // A selected add-on with no published price (e.g. HRD borderline feedback,
    // GIA inscription) makes the all-in cost unknowable — quote, not free.
    const fee = extraFee(lab, k, caratWeight);
    if (fee == null) return null;
    cost += fee;
  }
  return round2(cost);
}

export type LabCostFrom = {
  /** Lowest priced band of the default report type at Standard tier, or null. */
  amount: number | null;
  /** "quote" = no public list; "unset" = tiered but no band priced yet; "from" = real number. */
  state: "from" | "quote" | "unset";
  reportLabel: string;
};

/** Summary for the Labs table "Cost" column. */
export function labCostFrom(lab: LabConfig): LabCostFrom {
  const rt = lab.pricing.reportTypes[0];
  const reportLabel = rt?.label ?? "Grading report";
  if (lab.pricing.mode === "quote") {
    return { amount: null, state: "quote", reportLabel };
  }
  if (!rt) return { amount: null, state: "unset", reportLabel };
  const priced = rt.bands
    .map((b) => (rt.priceMode === "per_carat" ? (b.minPrice ?? b.price) : b.price))
    .filter((p): p is number => typeof p === "number");
  if (priced.length === 0) return { amount: null, state: "unset", reportLabel };
  return { amount: Math.min(...priced), state: "from", reportLabel };
}
