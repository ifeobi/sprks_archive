/* ═══ DMDX pure-metal spot → SPRKS alloy €/g ═══
   DMDX quotes PURE metal (XAU/XAG/XPT/XPD). SPRKS prices ALLOYS (18K =
   75% gold, 14K = 58.5%, Pt 950 = 95%, Ag 925 = 92.5%), so an alloy's
   per-gram price = pure-metal €/g × purity. `karat` is the millesimal
   fineness string off the alloy def ("999","750","585","950","925").
   Pure + unit-tested. */

import type { DmdxMetalCode } from "./types";

/** Alloy €/g from a pure-metal €/g spot and the alloy's millesimal karat.
 *  Returns null for bad input so the caller keeps the manual price. */
export function alloyPricePerGram(
  pureEurPerGram: number | null | undefined,
  karat: string,
): number | null {
  if (typeof pureEurPerGram !== "number" || !Number.isFinite(pureEurPerGram) || pureEurPerGram <= 0) {
    return null;
  }
  const purity = parseInt(karat, 10) / 1000;
  if (!Number.isFinite(purity) || purity <= 0 || purity > 1) return null;
  return Math.round(pureEurPerGram * purity * 100) / 100;
}

/** Which pure metal an alloy id hydrates from — EXPLICIT map, no substring
 *  guessing (the old heuristic would have priced palladium off the GOLD spot
 *  the moment M-PD ever got a numeric karat). null = never hydrate (masters
 *  are composites priced at cost; copper has no hub spot). */
export function alloyMetalCode(alloyId: string): DmdxMetalCode | null {
  const id = alloyId.toUpperCase();
  if (id.startsWith("M-MA")) return null; // AGOSI master alloys — priced at cost
  if (id === "M-CU") return null;         // no copper spot on the hub
  if (id === "M-PD") return "XPD";
  if (id.includes("PT")) return "XPT";
  if (id.includes("AG")) return "XAG";
  return "XAU";
}
