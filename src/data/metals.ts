/* Metals — alloy definitions with static properties.
   Stock/allocated/available are COMPUTED from metal-transactions.ts.
   This file only holds the alloy identity, spot price, formula, and reorder threshold.
   Phase A. Phase B: alloy defs from API, prices from live feed. */
/* eslint-disable */

import { alloyMetalCode, alloyPricePerGram } from "@/lib/dmdx/metalDerive";
import type { DmdxMetalCode } from "@/lib/dmdx/types";

export type MetalAlloy = {
  id: string;
  name: string;
  karat: string;
  color: string;
  priceG: number;        // current spot price per gram (EUR)
  /* PURE-GOLD content of this material, millesimal (0–999). The "fine backbone":
     24K=999, 18K=750, 14K=585. Silver/platinum/base-metal alloys hold NO gold → 0.
     Distinct from `karat` (which for Ag/Pt is the Ag/Pt grade, NOT a gold figure).
     The conserved fine-gold scalar is Σ(signed grams × auFineness ÷ 1000). */
  auFineness: number;
  formula: string;       // alloy composition (documentation)
  reorder: number;       // reorder threshold in grams (on available, not stock)
  supplier: string;      // primary supplier
  /* The master alloy (AGOSI Vorlegierung) this karat gold is MIXED from: fine 24K +
     this master → karat. Only the in-house karat golds set it. The build bench draws
     fine + this master (nominally 750:250 for 18K, 585:415 for 14K). */
  masterAlloyId?: string;
};

export const metalsAlloys: MetalAlloy[] = [
  { id: "M-24K", name: "Fine Gold 24K", karat: "999", color: "Yellow", priceG: 139.89, auFineness: 999, formula: "Pure", reorder: 20, supplier: "Umicore" },
  { id: "M-18Y", name: "18K Yellow", karat: "750", color: "Yellow", priceG: 104.91, auFineness: 750, formula: "Au 75% + Cu 12.5% + Ag 12.5%", reorder: 80, supplier: "In-house alloy", masterAlloyId: "M-MA18Y" },
  { id: "M-18W", name: "18K White", karat: "750", color: "White", priceG: 104.91, auFineness: 750, formula: "Au 75% + Pd 15% + Ag 10%", reorder: 80, supplier: "In-house alloy", masterAlloyId: "M-MA18W" },
  { id: "M-18R", name: "18K Rose", karat: "750", color: "Rose", priceG: 104.91, auFineness: 750, formula: "Au 75% + Cu 22.5% + Ag 2.5%", reorder: 30, supplier: "In-house alloy", masterAlloyId: "M-MA18R" },
  { id: "M-14Y", name: "14K Yellow", karat: "585", color: "Yellow", priceG: 81.55, auFineness: 585, formula: "Au 58.5% + Cu 25% + Ag 16.5%", reorder: 40, supplier: "In-house alloy", masterAlloyId: "M-MA14Y" },
  { id: "M-14W", name: "14K White", karat: "585", color: "White", priceG: 81.55, auFineness: 585, formula: "Au 58.5% + Pd 12% + Cu 17% + Ag 12.5%", reorder: 30, supplier: "In-house alloy", masterAlloyId: "M-MA14W" },
  { id: "M-PT", name: "Platinum 950", karat: "950", color: "—", priceG: 59.16, auFineness: 0, formula: "Pt 95% + Ru 5%", reorder: 20, supplier: "Umicore" },
  { id: "M-AG", name: "Silver 925", karat: "925", color: "—", priceG: 2.26, auFineness: 0, formula: "Ag 92.5% + Cu 7.5%", reorder: 500, supplier: "Umicore" },
  /* ─── Base alloying metals (ZERO gold) — the legs a melt DRAWS, no longer conjured.
     A karat alloy's non-gold mass (Cu in yellow/rose, Pd in white) now comes out of
     real stock so the mass balance closes. auFineness 0 → they never touch the
     fine-gold backbone. Source metals (purchased, not in-house alloyed), like M-24K. */
  { id: "M-CU", name: "Copper", karat: "—", color: "—", priceG: 0.01, auFineness: 0, formula: "Pure", reorder: 200, supplier: "Umicore" },
  { id: "M-PD", name: "Palladium", karat: "—", color: "—", priceG: 33.00, auFineness: 0, formula: "Pure", reorder: 50, supplier: "Umicore" },
  /* ─── Master alloys (AGOSI, Pforzheim — the atelier's real metal supplier) ───
     The pre-mixed NON-GOLD "Vorlegierung" you buy by colour + karat and blend with
     fine 24K to cast: 18K = 750 g fine + 250 g master per kg · 14K = 585 g fine + 415 g
     master per kg. Zero gold (auFineness 0 → never counted in the gold backbone or the
     whole-gold total); their value is the silver + palladium they carry. White is
     PALLADIUM-based — the EU Nickel Directive (EN 1811) restricts nickel-release for
     skin-contact jewellery, so AGOSI's "weiß Pd" grades are the EU default. Compositions
     are the industry-standard splits (Legor NF508/NF509, United 720) the EU refiners
     track to ~1-2%; AGOSI's exact per-element datasheet ships with each alloy on request. */
  { id: "M-MA18Y", name: "18K Yellow master", karat: "—", color: "Yellow", priceG: 1.15, auFineness: 0, formula: "Cu 46% + Ag 50% + Zn 4% (AGOSI 750/130)", reorder: 80, supplier: "AGOSI" },
  { id: "M-MA18W", name: "18K White master (Pd)", karat: "—", color: "White", priceG: 9.50, auFineness: 0, formula: "Ag 42% + Pd 25.8% + Cu 22.2% + Zn 10% (AGOSI 750 M · Legor NF509)", reorder: 60, supplier: "AGOSI" },
  { id: "M-MA18R", name: "18K Rose master", karat: "—", color: "Rose", priceG: 0.15, auFineness: 0, formula: "Cu 92% + Ag 6% + Zn 2% (AGOSI 750/90)", reorder: 40, supplier: "AGOSI" },
  { id: "M-MA14Y", name: "14K Yellow master", karat: "—", color: "Yellow", priceG: 1.40, auFineness: 0, formula: "Ag 62% + Cu 30% + Zn 8% (AGOSI 585/260)", reorder: 60, supplier: "AGOSI" },
  { id: "M-MA14W", name: "14K White master (Pd)", karat: "—", color: "White", priceG: 11.50, auFineness: 0, formula: "Ag 62% + Pd 31% + Zn 4% + Cu 3% (AGOSI 585 M · Legor NF508)", reorder: 40, supplier: "AGOSI" },
];

/* ─── Supplier metal-label → stocked alloy (EXACT, never a fuzzy guess) ──────────
   A metal supplier invoice names its metal in free text ("18K White Gold", "Au18Y",
   "950 Platinum") rather than a stocked-alloy id. This resolves that label to ONE
   stocked alloy — but ONLY when it lands on exactly one catalog row with certainty.
   Anything ambiguous or unrecognised returns null so the operator still maps it by
   hand: a WRONG auto-map would book gold against the wrong alloy (a money error),
   so the rule is "map only what's certain, defer the rest." Deterministic + exact.

   Karat + colour together pin a unique GOLD alloy: the master alloys carry no gold
   (auFineness 0), so a gold label (which sets a fineness of 585/750/999) can never
   resolve to a master. Platinum/silver match their family AND grade (Pt 950, Ag 925) —
   an off-grade or base-metal look-alike (Pt 900, brass, nickel silver) defers. */
export function resolveMetalTypeToAlloyId(
  metalType: string | null | undefined,
  alloys: MetalAlloy[] = metalsAlloys,
): string | null {
  if (!metalType) return null;
  const s = metalType.toLowerCase();
  const only = (matches: MetalAlloy[]): string | null => (matches.length === 1 ? matches[0].id : null);

  /* A master / mixing alloy ("Vorlegierung") holds NO gold — a supplier line for one
     must never resolve to the karat-gold row (that would inject phantom gold). Defer. */
  if (/master|vorlegierung/.test(s)) return null;

  /* Physically MORE than one alloy on the line (two-tone, bi-colour, mixed lot) — a
     single colour word doesn't make it one alloy, so pinning one karat row would
     mis-book gold. Defer any such line to a manual pick. */
  if (/two[\s-]?tone|two[\s-]?colou?r|bi[\s-]?tone|bi[\s-]?colou?r|tri[\s-]?colou?r|multi[\s-]?tone|\bmixed\b|assorted|various/.test(s)) return null;

  /* NOT solid metal (gold-filled / plated / vermeil / rolled / clad) — a surface
     layer over a base metal, not the karat alloy. Defer; never book it as solid gold. */
  if (/filled|plated|vermeil|rolled[\s-]?gold|\bclad\b|doubl[eé]|\bgf\b|\bgp\b/.test(s)) return null;

  /* Base-metal alloys that BORROW a fine-metal word but hold none of it: brass / bronze
     (copper alloys, not the pure Copper stock row) and nickel / German / Tibetan "silver"
     (copper-nickel-zinc, ZERO silver). They must never book against fine Copper or the
     Silver 925 row — defer to a manual pick. */
  if (/\bbrass\b|\bbronze\b|nickel[\s-]?silver|german[\s-]?silver|tibet\w*[\s-]?silver|\bpewter\b/.test(s)) return null;

  /* Which metal FAMILIES does the label name? A clean single-alloy line names exactly
     ONE. Two or more (silver solder, rhodium/other plating named as a metal, two-tone,
     bimetal) is ambiguous → defer, never guess: a wrong map mis-books gold. */
  const fam = new Set<string>();
  if (/gold|\bau\b|au ?\d|\b\d\d?\s?k(t|arat)?\b|\d\d?[ywr]\b|\b(375|585|750|916|999)\b/.test(s)) fam.add("gold");
  if (/silver|sterling|\bag\b|\b925\b/.test(s)) fam.add("silver");
  if (/platin|\bpt\b/.test(s)) fam.add("platinum");
  if (/palladium|\bpd\b/.test(s)) fam.add("palladium");
  if (/\bcopper\b|\bcu\b/.test(s)) fam.add("copper");
  if (fam.size !== 1) return null;

  /* Platinum / silver: exactly ONE grade stocked each (Pt 950, Ag 925). If the stocked
     grade is NAMED in the label → map. If a DIFFERENT grade is named (and ours absent) →
     off-grade line ("Platinum 900", "Silver 800") DEFERS, it must never book against the
     950 / 925 row. No grade named → the sole stocked row. Fine / coin silver is 999, not
     sterling → defer. Grade tokens matched with \bNNN\b so a lot/ref number that contains
     our grade still maps, and a stray number defers-safe rather than mis-booking. */
  if (fam.has("platinum") || fam.has("silver")) {
    const kw = fam.has("platinum") ? "platinum" : "silver";
    const rowId = only(alloys.filter((a) => a.name.toLowerCase().includes(kw)));
    if (!rowId) return null;
    if (kw === "silver" && /fine[\s-]*silver|coin[\s-]*silver/.test(s)) return null;
    const stockedGrade = alloys.find((a) => a.id === rowId)?.karat ?? "";
    if (stockedGrade && new RegExp(`\\b${stockedGrade}\\b`).test(s)) return rowId;
    if (/\b\d{3}\b/.test(s)) return null;
    return rowId;
  }
  /* Palladium / copper stock is PURE (gradeless). A named grade (Pd 500 casting alloy,
     "Copper 655" silicon-bronze) is a DIFFERENT alloy → defer, the same off-grade guard
     the plat/silver branch applies, so it never books as pure Pd / Cu. */
  if (fam.has("palladium")) {
    if (/\b\d{3}\b/.test(s)) return null;
    return only(alloys.filter((a) => a.name.toLowerCase() === "palladium"));
  }
  if (fam.has("copper")) {
    if (/\b\d{3}\b/.test(s)) return null;
    return only(alloys.filter((a) => a.name.toLowerCase() === "copper"));
  }

  // Gold — needs EXACTLY ONE karat AND (except 24K) exactly one colour. Count the
  // karats named (not first-match): a line naming two ("18K/14K white gold") is two
  // physical alloys and must defer, never book both against one karat row.
  const fine = new Set<number>();
  if (/\b24\s?k|24[ywr]\b|\b999\b/.test(s)) fine.add(999);
  if (/\b18\s?k|18[ywr]\b|\b750\b/.test(s)) fine.add(750);
  if (/\b14\s?k|14[ywr]\b|\b585\b/.test(s)) fine.add(585);
  if (fine.size !== 1) return null;
  const fineness = [...fine][0];
  if (fineness === 999) {
    /* 24K is pure gold — it has no alloy colour. A "24K white / rose / red" label is
       contradictory (colour needs an alloying metal), so defer rather than silently
       book it as the Yellow fine-gold row. */
    if (/white|rose|red[\s-]?gold|pink/.test(s)) return null;
    return only(alloys.filter((a) => a.auFineness === 999));
  }

  const colors = new Set<string>();
  if (/yellow|1[48]y\b/.test(s)) colors.add("yellow");
  if (/white|1[48]w\b/.test(s)) colors.add("white");
  /* "red gold" is a real rose synonym, but a BARE "red" is usually a lot/tag word
     ("red tag lot") — require it adjacent to "gold" so a stray "red" can't force Rose. */
  if (/rose|red[\s-]?gold|pink|1[48]r\b/.test(s)) colors.add("rose");
  if (colors.size !== 1) return null;

  return only(alloys.filter((a) => a.auFineness === fineness && a.color.toLowerCase() === [...colors][0]));
}

/* ─── DMDX live spot hydration (per-gram EUR) ──────────────────────────
   DMDX quotes PURE metal; an alloy's €/g = pure spot × purity. On first
   import in the browser we fetch /api/dmdx/metals and update each alloy's
   priceG IN PLACE — the file's stated Phase-B intent ("prices from live
   feed"). Sync readers (Metals / Production / Cockpit / Spotlight) read
   .priceG and pick up the live value on their next render. No DMDX key →
   the fetch no-ops and the manual prices stay.

   NOTE: in-place mutation is the no-UI-change path. For instant reactivity
   the consumers would later read these via a hook + the change event below
   (a Ben-coordinated step) — until then live prices land on next render. */
let metalsHydrateStarted = false;

/* When (if ever) live spot landed this session — the UI chip reads this so it
   can say "live · DMDX" instead of lying "manual" after a successful hydrate. */
let metalsSpotHydratedAtIso: string | null = null;
export function metalsSpotHydratedAt(): string | null {
  return metalsSpotHydratedAtIso;
}

/** Update every alloy's priceG from a {XAU,XAG,XPT} pure €/g map. Exported
 *  so a future bootstrap/hook can drive it too. */
export function hydrateMetalSpot(
  pureEurPerGram: Partial<Record<DmdxMetalCode, number>>,
): void {
  for (const a of metalsAlloys) {
    const code = alloyMetalCode(a.id);
    if (code == null) continue; // masters + copper stay at cost — never spot-guessed
    const pure = pureEurPerGram[code];
    if (typeof pure !== "number" || !Number.isFinite(pure) || pure <= 0) continue;
    if (a.masterAlloyId && a.auFineness > 0) {
      /* Karat gold = gold content at live spot + the NON-gold balance at the
         master alloy's own €/g (its cost). The old gold-content-only formula
         valued a white gold's palladium at €0 — a silent value leak on every
         Pd-white gram (metals go-live, decision 10). */
      const master = metalsAlloys.find((m) => m.id === a.masterAlloyId);
      const auShare = a.auFineness / 1000;
      const masterPart = (master?.priceG ?? 0) * (1 - auShare);
      a.priceG = Math.round((pure * auShare + masterPart) * 100) / 100;
      continue;
    }
    if (a.id === "M-PD") {
      a.priceG = Math.round(pure * 100) / 100; // pure palladium grain at XPD spot
      continue;
    }
    const next = alloyPricePerGram(pure, a.karat);
    if (next != null) a.priceG = next;
  }
  metalsSpotHydratedAtIso = new Date().toISOString();
}

function ensureMetalsHydrated(): void {
  if (metalsHydrateStarted || typeof window === "undefined") return;
  metalsHydrateStarted = true;
  void fetch("/api/dmdx/metals", { headers: { Accept: "application/json" } })
    .then((r) => (r.ok ? r.json() : null))
    .then(
      (d: { ok?: boolean; eurPerGram?: Partial<Record<DmdxMetalCode, number>> } | null) => {
        if (d?.ok && d.eurPerGram) {
          hydrateMetalSpot(d.eurPerGram);
          window.dispatchEvent(new Event("sprks-metals-changed"));
        }
      },
    )
    .catch(() => {
      /* leave manual prices in place */
    });
}

if (typeof window !== "undefined") {
  void ensureMetalsHydrated();
}
