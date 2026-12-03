/* ═══ Spec Quality Score — 0–100 from norm penalties ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §5.8.

   Compute a single score per Ticket (sub-item). Render colors:
     - score >= 75 → green   (within norms)
     - score 50–74 → amber   (some out-of-norm fields)
     - score < 50  → red     (heavily off-spec)

   Pure function — UI components call it on render; never mutates. */

import type { Ticket } from "@/data/inquiry-items";
import {
  checkSingleDiamond,
  checkParcelDiamond,
  checkPairTolerance,
  checkColored,
  penaltyValue,
  type NormPenalty,
} from "@/data/spec-norms";

export type SpecScoreResult = {
  score: number;
  penalties: NormPenalty[];
  tier: "green" | "amber" | "red";
};

export function computeSpecScore(item: Ticket): SpecScoreResult {
  const penalties: NormPenalty[] = [];
  const s = item.spec;
  // Stone-only kernel: jewel/repair/watch tickets carry no stone spec.
  if (!s) return { score: 0, penalties: [], tier: "red" };

  if (s.lotType === "single" && s.stoneType !== "colored") {
    penalties.push(...checkSingleDiamond({
      cert: s.diamond.cert as string[] | undefined,
      caratMin: s.diamond.caratMin,
      caratMax: s.diamond.caratMax,
      sizingMode: s.diamond.sizingMode,
      flourMin: s.diamond.flourMin,
      flourMax: s.diamond.flourMax,
    }));
  }

  if (s.lotType === "parcel" && s.stoneType !== "colored") {
    penalties.push(...checkParcelDiamond({
      sizingMode: s.diamond.sizingMode,
      pcs: s.pcs,
      totalCarat: s.totalCarat,
    }));
  }

  if (s.lotType === "pair") {
    penalties.push(...checkPairTolerance(s.matchedWithin));
    if (s.stoneType !== "colored") {
      penalties.push(...checkSingleDiamond({
        cert: s.diamond.cert as string[] | undefined,
        caratMin: s.diamond.caratMin,
        caratMax: s.diamond.caratMax,
        sizingMode: s.diamond.sizingMode,
        flourMin: s.diamond.flourMin,
        flourMax: s.diamond.flourMax,
      }));
    }
  }

  if (s.stoneType === "colored" && (s.lotType === "single" || s.lotType === "pair" || s.lotType === "parcel")) {
    penalties.push(...checkColored({
      species: s.colored.species,
      treatment: s.colored.treatment,
      cert: s.colored.cert as string[] | undefined,
      caratMin: s.colored.caratMin,
      caratMax: s.colored.caratMax,
    }));
  }

  let score = 100;
  for (const p of penalties) score -= penaltyValue(p.severity);
  if (score < 0) score = 0;

  const tier: SpecScoreResult["tier"] =
    score >= 75 ? "green" : score >= 50 ? "amber" : "red";

  return { score, penalties, tier };
}

export function tierBgColor(tier: SpecScoreResult["tier"]): string {
  switch (tier) {
    case "green": return "bg-emerald-50 text-emerald-700 ring-emerald-200";
    case "amber": return "bg-amber-50 text-amber-700 ring-amber-200";
    case "red": return "bg-red-50 text-red-700 ring-red-200";
  }
}

/* ═══ Core-field completeness ═══
   Separate from specQualityScore. Score tells you whether the chosen
   fields are inside industry norms; completeness tells you whether
   the MUST-HAVE fields are filled at all. A spec can be "complete"
   (all core fields set) but still "off-norm" (cert = NoCert on a
   3ct stone), and vice-versa.

   Per-kind core fields:
     single diamond   — cert + shape + carat + color + clarity
     parcel diamond   — cert + (sieve-from or sieve-to) + (total ct or pcs)
     pair diamond     — cert + shape + carat + color + clarity
     colored          — species + (cert or origin) + carat
     layout           — shape + dimensions
     designer (custom) — always "empty" (designer briefs go through
                          the Jewel inquiry detail, not the spec form)

   Returns one of:
     "empty"   — no core fields filled (just placed)
     "partial" — some core fields filled
     "ready"   — all core fields filled

   2026-04-20 next-inquiry. */
export type SpecReadiness = {
  status: "empty" | "partial" | "ready";
  /** Human-friendly list of the fields still missing; [] when ready. */
  missing: string[];
};

export function computeReadiness(item: Ticket): SpecReadiness {
  const s = item.spec;
  // Stone-only: jewel/repair/watch tickets carry no stone spec.
  if (!s) return { status: "empty", missing: [] };

  const single = (
    requirements: Array<[string, boolean]>,
  ): SpecReadiness => {
    const filled = requirements.filter(([, ok]) => ok).length;
    const missing = requirements.filter(([, ok]) => !ok).map(([name]) => name);
    if (filled === 0) return { status: "empty", missing };
    if (filled === requirements.length) return { status: "ready", missing: [] };
    return { status: "partial", missing };
  };

  if (s.lotType === "single" && s.stoneType !== "colored") {
    const d = s.diamond;
    const colorFilled = d.colorMode === "fancy"
      ? (d.fancyPrimaries?.length ?? 0) > 0 || !!d.fancyExact
      : !!d.colorMin || !!d.colorMax;
    return single([
      ["cert", (d.cert?.length ?? 0) > 0],
      ["shape", (d.shape?.length ?? 0) > 0],
      ["carat", !!d.caratMin || !!d.caratMax],
      ["color", colorFilled],
      ["clarity", !!d.clarityMin || !!d.clarityMax],
    ]);
  }
  if (s.lotType === "parcel" && s.stoneType !== "colored") {
    const d = s.diamond;
    return single([
      ["cert", (d.cert?.length ?? 0) > 0],
      ["sieve", !!s.sieveFrom || !!s.sieveTo],
      ["weight", !!s.totalCarat || !!s.pcs],
    ]);
  }
  if (s.lotType === "pair" && s.stoneType !== "colored") {
    const d = s.diamond;
    const colorFilled = d.colorMode === "fancy"
      ? (d.fancyPrimaries?.length ?? 0) > 0 || !!d.fancyExact
      : !!d.colorMin || !!d.colorMax;
    return single([
      ["cert", (d.cert?.length ?? 0) > 0],
      ["shape", (d.shape?.length ?? 0) > 0],
      ["carat", !!d.caratMin || !!d.caratMax],
      ["color", colorFilled],
      ["clarity", !!d.clarityMin || !!d.clarityMax],
    ]);
  }
  if (s.stoneType === "colored") {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const c = (s as any).colored as { species?: string; cert?: string[]; origin?: string[]; caratMin?: number; caratMax?: number };
    return single([
      ["species", !!c?.species],
      ["cert/origin", (c?.cert?.length ?? 0) > 0 || (c?.origin?.length ?? 0) > 0],
      ["carat", !!c?.caratMin || !!c?.caratMax],
    ]);
  }
  if (s.lotType === "layout") {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const l = s as any as { shape?: string; mmLong?: number; mmWide?: number };
    return single([
      ["shape", !!l.shape],
      ["dimensions", !!l.mmLong || !!l.mmWide],
    ]);
  }
  return { status: "empty", missing: [] };
}
