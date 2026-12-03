/* ═══ Spec Norms — industry standards for "not optimal" warnings ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §2 #13 + §5.8.

   Declarative table of trade norms per (lotType, stoneType, field).
   Fields are NEVER blocked — out-of-norm values are accepted but
   render an inline warning chip and lower the line item's
   specQualityScore (0–100).

   Penalty severity:
     - low    → -5    "uncommon but fine"
     - med    → -15   "client may push back"
     - high   → -25   "rare; supplier likely to ignore"

   Read by:
     - src/ui/desk/ticket/lib/specQualityScore.ts (scoring)
     - SpecForm components (inline ⚠ chip + amber/red coloring)
     - AI ranking (§9.5) via score weight */

import type { LotType, StoneType, PairTolerance } from "@/data/inquiry-items";

export type NormSeverity = "low" | "med" | "high";

export type NormPenalty = {
  field: string;
  severity: NormSeverity;
  message: string;
};

const PENALTY_WEIGHT: Record<NormSeverity, number> = {
  low: 5,
  med: 15,
  high: 25,
};

export function penaltyValue(severity: NormSeverity): number {
  return PENALTY_WEIGHT[severity];
}

/* ─── Single diamond norms ─── */

export function checkSingleDiamond(d: {
  cert?: string[];
  caratMin?: number;
  caratMax?: number;
  sizingMode?: string;
  flourMin?: string;
  flourMax?: string;
}): NormPenalty[] {
  const out: NormPenalty[] = [];
  const carat = d.caratMin ?? d.caratMax ?? 0;

  /* Sizing — ct is standard for single, mm only for tiny calibrated */
  if (d.sizingMode === "mm" && carat >= 0.5) {
    out.push({
      field: "sizingMode",
      severity: "med",
      message: "Singles ≥0.5ct typically use carat sizing, not mm.",
    });
  }

  /* Cert lab vs carat class */
  const labs = d.cert ?? [];
  const hasGiaOrHrd = labs.includes("GIA") || labs.includes("HRD");
  if (carat >= 1 && labs.length > 0 && !hasGiaOrHrd) {
    out.push({
      field: "cert",
      severity: "high",
      message: ">1ct without GIA or HRD is uncommon — clients usually demand top labs.",
    });
  }

  /* No-cert on big stones */
  if (carat >= 0.5 && labs.includes("NoCert")) {
    out.push({
      field: "cert",
      severity: "high",
      message: "Stones ≥0.5ct without cert are rare in trade.",
    });
  }

  return out;
}

/* ─── Parcel diamond norms ─── */

export function checkParcelDiamond(d: {
  sizingMode?: string;
  pcs?: number;
  totalCarat?: number;
}): NormPenalty[] {
  const out: NormPenalty[] = [];

  /* Parcels typically use mm/sieve, not ct ranges */
  if (d.sizingMode === "ct") {
    out.push({
      field: "sizingMode",
      severity: "low",
      message: "Parcels usually sized by mm / sieve, not carat.",
    });
  }

  /* Sanity */
  if (d.pcs && d.totalCarat) {
    const avg = d.totalCarat / d.pcs;
    if (avg > 1 && d.pcs > 50) {
      out.push({
        field: "pcs",
        severity: "low",
        message: "Avg >1ct/stone with 50+ pcs is unusual — consider layout vs parcel.",
      });
    }
  }

  return out;
}

/* ─── Pair tolerance norms ─── */

const PAIR_TOLERANCE_TYPICAL: Required<Pick<
  PairTolerance,
  "colorSteps" | "clarityStepsMax" | "fluoSteps" | "caratPlusMinus" | "mmPlusMinus"
>> = {
  colorSteps: 1,
  clarityStepsMax: 3,
  fluoSteps: 1,
  caratPlusMinus: 0.05,
  mmPlusMinus: 0.05,
};

export function checkPairTolerance(t: PairTolerance): NormPenalty[] {
  const out: NormPenalty[] = [];

  if (t.colorSteps !== undefined && t.colorSteps > PAIR_TOLERANCE_TYPICAL.colorSteps) {
    out.push({
      field: "matchedWithin.colorSteps",
      severity: "med",
      message: `Color tol ±${t.colorSteps} wider than typical ±${PAIR_TOLERANCE_TYPICAL.colorSteps}.`,
    });
  }

  if (
    t.clarityStepsMax !== undefined &&
    t.clarityStepsMax > PAIR_TOLERANCE_TYPICAL.clarityStepsMax
  ) {
    out.push({
      field: "matchedWithin.clarityStepsMax",
      severity: "med",
      message: `Clarity tol ±${t.clarityStepsMax} wider than typical ±1–${PAIR_TOLERANCE_TYPICAL.clarityStepsMax}.`,
    });
  }

  if (t.fluoSteps !== undefined && t.fluoSteps > PAIR_TOLERANCE_TYPICAL.fluoSteps) {
    out.push({
      field: "matchedWithin.fluoSteps",
      severity: "med",
      message: "Pair fluo usually ±1, N/F only — wider tolerances make matching visible.",
    });
  }

  if (t.fluoNFOnly === false) {
    out.push({
      field: "matchedWithin.fluoNFOnly",
      severity: "low",
      message: "Pairs typically restrict fluo to N/F to avoid mismatched milkiness.",
    });
  }

  if (
    t.caratPlusMinus !== undefined &&
    t.caratPlusMinus > 0.1
  ) {
    out.push({
      field: "matchedWithin.caratPlusMinus",
      severity: "med",
      message: `Carat tol ±${t.caratPlusMinus}ct wider than typical ±0.05ct.`,
    });
  }

  if (t.certLabMustMatch === false) {
    out.push({
      field: "matchedWithin.certLabMustMatch",
      severity: "low",
      message: "Pairs nearly always have matching cert labs (99% in trade).",
    });
  }

  return out;
}

/* ─── Colored stone norms ─── */

export function checkColored(c: {
  species?: string;
  treatment?: string;
  cert?: string[];
  caratMin?: number;
  caratMax?: number;
}): NormPenalty[] {
  const out: NormPenalty[] = [];
  const carat = c.caratMin ?? c.caratMax ?? 0;

  /* High-value untreated stones need top labs */
  const isPremiumSpecies =
    c.species === "ruby" || c.species === "emerald" || c.species === "sapphire";
  /* Treatment: legacy 4-option values were "none" / "heated" / "minor"
     / "any". Picker now writes CIBJO codes ("N" / "H" / "H(a)" / …).
     Treat both forms as equivalent for the untreated check. */
  const isUntreated = c.treatment === "none" || c.treatment === "N";
  if (isPremiumSpecies && isUntreated && carat >= 1) {
    /* Lab codes: legacy free-form "Gübelin" + 2026-05-05 picker codes
       (GUB / GIA_GEM / LOTUS / AIGS) both qualify as a "top lab". */
    const hasTopLab =
      c.cert?.includes("GRS") ||
      c.cert?.includes("Gübelin") ||
      c.cert?.includes("GUB") ||
      c.cert?.includes("SSEF") ||
      c.cert?.includes("AGL") ||
      c.cert?.includes("GIA_GEM") ||
      c.cert?.includes("LOTUS");
    if (!hasTopLab) {
      out.push({
        field: "cert",
        severity: "high",
        message: "Untreated premium colored ≥1ct typically needs GRS/Gübelin/SSEF cert.",
      });
    }
  }

  return out;
}
