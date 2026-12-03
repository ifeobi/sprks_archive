/* ─── Production costing kernel ──────────────────────────────────────────────

   THE single source of truth for what a production card costs. Extracted out
   of the ~180-line IIFE that used to live inline in Production.tsx's Costing
   tab (`prodDrawerTab==='costing'`). Four money bugs landed in that inline
   block in one day (2026-06-12) BECAUSE the math was tangled into JSX and the
   test re-implemented it by hand — test and screen could silently diverge.

   This module is PURE: no React, no locale, no formatting. It returns NUMERIC
   FACTS only. `.lines` carry numbers + a stable `id` — the render edge
   (Costing tab) turns them into euro/label strings via useFormat(). A formatter
   is NEVER passed in; if it were, this would degrade back into relocated display
   code (the Codex/refute condition that makes the extraction real, not cosmetic).

   The Costing tab is now a dumb table over `.lines`. The Metal-Allocation /
   QC line reads `.allocationGrams` (= the finished/net weight). There is NO
   casting-waste cost line: casting loss is covered by the per-client
   gold-account charge factor (18k 0.78 vs physical ~0.75) + crediting the
   returned sprues, so a separate waste markup would double-charge it (Dima
   2026-06-23 — see briefs/service-pricing-profiles.md).

   New atelier submissions persist the current SPRKS pricing inputs on the
   card. `computeFrozenProductionCost` then uses only that immutable snapshot
   plus the recorded finished weight, including captured setting-rate inputs.
   Historical margin and capitalization therefore cannot drift when Settings
   changes later. `computeProductionCost` remains the pure live-preview kernel
   and accepts an explicit pricing configuration.                              */

import { PRICING_DEFAULTS, opBenchHours, type PricingDefaults } from "@/data/jewels-settings";
import { resolvedPricing } from "@/data/jewels-pricing-resolved";
import {
  jobTypeInvolvesCasting,
  jobTypeFamily,
  jobTypeMadeToOrder,
  complexityFromLegacyEffort,
  type CardComplexity,
} from "@/data/jewels-job-types";
import { metalsAlloys as rawMetalsAlloys } from "@/data/metals";
import { parseStoredMoney } from "@/lib/format";

export type SettingTechnique = "prong" | "bezel" | "pave" | "channel" | "tension" | "invisible";
export type SettingSizeBand = "melee" | "small" | "mid" | "large" | "statement";
export type SettingRiskClass = "low" | "medium" | "high";

const SETTING_BENCH_MIN_PER_STONE: Record<SettingTechnique, number> = {
  prong: 12,
  bezel: 15,
  pave: 8,
  channel: 10,
  tension: 18,
  invisible: 25,
};

function settingBenchCost(input: {
  technique: SettingTechnique;
  count: number;
  laborRate: number;
}): number {
  const count = Math.max(1, Math.floor(input.count || 1));
  const minutes = SETTING_BENCH_MIN_PER_STONE[input.technique] ?? 12;
  return Math.round((count * minutes / 60) * input.laborRate + count * 1.5);
}

/* ── Metal lookup — production metal code → configured alloy lot and €/g. ── */
const alloysMap: Record<string, { name: string; priceG: number }> = {};
for (const a of rawMetalsAlloys as { id: string; name: string; priceG: number }[]) {
  alloysMap[a.id] = { name: a.name, priceG: a.priceG };
}
const metalCodeToAlloy: Record<string, string> = {
  "24K": "M-24K",
  "18W": "M-18W", "18Y": "M-18Y", "18R": "M-18R",
  "14Y": "M-14Y", "14W": "M-14W", "PT": "M-PT",
  "925 Ag": "M-AG", "SS/18Y": "M-18Y",
};

/** Configured alloy LOT id for a metal CODE ("18Y" → "M-18Y"), or null when it
    has NO stocked lot (e.g. 9Y / 14R — there's no M-9Y / M-14R alloy, so we
    return null and let the caller flag it, NEVER draw against a phantom lot). The
    single source of truth for the code→lot map — Production imports this, no dup.
    A two-tone code ("18W/18Y", "SS/18Y") draws against its gold leg (before "/"). */
export function alloyIdForMetalCode(metalCode: string): string | null {
  if (!metalCode) return null;
  const lead = metalCode.includes("/") ? metalCode.split("/")[0].trim() : metalCode.trim();
  const id = metalCodeToAlloy[lead] ?? metalCodeToAlloy[metalCode];
  return id && alloysMap[id] ? id : null;
}

/** Spot €/g for a metal CODE (e.g. "18Y"). 0 when the code maps to no
    stocked alloy — honestly UNPRICED, never a fabricated number (the old
    €80/g fallback invented value for whatever it didn't know). Callers show
    "no price set" on 0; ledger rows carry 0 €/g the same way an unpriced
    receive does. */
export function alloyPriceG(metalCode: string): number {
  const id = alloyIdForMetalCode(metalCode);
  return id ? alloysMap[id].priceG : 0;
}

/** Human alloy name for a metal CODE (e.g. "18Y" → "18k Yellow Gold"). Falls
    back to the raw code when it has no configured stock lot. */
export function alloyName(metalCode: string): string {
  const id = alloyIdForMetalCode(metalCode);
  return id ? alloysMap[id].name : metalCode;
}

/** Effective complexity of a card — new `complexity` field first, legacy
    `effort` mapped 1:1 (light→simple, medium→standard, heavy→complex),
    "standard" otherwise. Display/cost-time only; no data migration. */
export function cardComplexity(j: { complexity?: CardComplexity; effort?: "light" | "medium" | "heavy" }): CardComplexity {
  return j.complexity ?? complexityFromLegacyEffort(j.effort) ?? "standard";
}

/** Billing entity for rate-card resolution — GD counter bills GD prices,
    everything else (OJ / AA / AJ / no brand) books at the OJ atelier. */
export function entityForBrand(brand: string | null | undefined): "oj" | "gd" {
  return brand === "GD" ? "gd" : "oj";
}

/** Pieces a card represents — the batch count for a real batch, else 1. The
    PER-PIECE cost lines (labour, setting, plating, photo, hallmark) scale by
    this so a 20-ring run costs ~20× the bench work; PER-RUN lines (design,
    casting, complexity surcharge) and metal/waste (already a batch total via
    the total netG) do NOT scale. Floors at 1 so a malformed batchPcs is safe. */
export function cardPieces(card: { batch?: boolean; batchPcs?: number }): number {
  return card.batch && card.batchPcs && card.batchPcs > 1 ? Math.floor(card.batchPcs) : 1;
}

/* netG → number for weight arithmetic. Canonical cards carry netG as numeric
   grams, but legacy persisted / Supabase rows can hold a pre-formatted string
   ("5.1g" / "5,12g" / "6.411 g"). A gram weight never carries a thousands
   separator, so we deliberately do NOT route through parseNumberLoose (its
   "3 digits after a separator → thousands" rule misreads "6.411 g" as 6411):
   strip the unit and treat the LAST "." or "," as the decimal point. Returns 0
   when absent/unparseable, so a numeric netG is never `.replace`d AND a legacy
   string netG never poisons allocation / costing / delta with NaN or a
   10x / 1000x inflation. */
export function netGramsNum(netG: string | number | null | undefined): number {
  if (typeof netG === "number") return Number.isFinite(netG) ? netG : 0;
  if (netG == null) return 0;
  let s = String(netG).replace(/[^0-9.,]/g, "");
  const lastSep = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (lastSep >= 0) s = s.slice(0, lastSep).replace(/[.,]/g, "") + "." + s.slice(lastSep + 1).replace(/[.,]/g, "");
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

/* ── Input contract ───────────────────────────────────────────────────────
   The numeric pipeline depends ONLY on these fields of a production card. A
   structural subset of JewelsWorkOrder, declared locally so the kernel has no
   dependency on the store/UI layer (and tests can build minimal fixtures). ── */
export type CostingCard = {
  metal: string;
  netG: string | number | null;
  /** Operation recipe — only `.code` is read (opBenchHours keys off the code). */
  ops: Array<{ code: string }>;
  workflow: string;
  /** Brand/org tag — drives setting rate-card entity (GD vs OJ atelier). */
  org?: string | null;
  complexity?: CardComplexity;
  /** Legacy effort tier (carry-over → complexity). */
  effort?: "light" | "medium" | "heavy";
  stones?: string | null;
  /** Real material cost of the linked stone(s) in EUR — a BR single's cost
      basis, or a parcel carat allocation (pricePerCarat × carats). When set it
      REPLACES the client-price-minus-margin stone guess: a linked stone's cost
      is known, not imputed. Undefined → fall back to the derived estimate. */
  stoneCostEur?: number | null;
  /** Client price as a stored money string ("€1,250" / "1250"). For a batch
      card this is the LINE TOTAL (per-piece × qty), matching the board total. */
  value: string;
  /** Batch flag + piece count. When a real batch (batch && batchPcs > 1) the
      PER-PIECE cost lines (labour, setting, plating, photo, hallmark) scale by
      batchPcs. Per-RUN lines (design, casting, complexity surcharge) and
      metal/waste (already a batch TOTAL via the total netG) do NOT scale. */
  batch?: boolean;
  batchPcs?: number;
  /** Per-stone setting details — priced from the Services rate card. */
  setting?: {
    technique: SettingTechnique;
    count: number;
    sizeBand: SettingSizeBand;
    risk: SettingRiskClass;
    stoneValueEur?: number;
  } | null;
};

/** Immutable price-book evidence stored on every newly submitted production
    card. `costingConfig` is the executable configuration; the other fields are
    the atelier sell-price inputs retained for audit and AI/UI parity. */
export type ProductionPricingSnapshot = {
  version: 1;
  capturedAt: string;
  costingConfig: PricingDefaults;
  atelierPriceBook: {
    catalog: unknown;
    profile: unknown;
    workType: unknown;
    clientOverride: unknown | null;
  };
  executionRates: {
    /** Exact current SPRKS alloy rate used when the job was submitted. */
    metalPriceG: number;
    /** Whether the current service-rate resolver accepted this setting work
        in-house. This must not change when Settings is edited later. */
    settingRateAvailable: boolean | null;
  };
  submittedCost: ProductionCost;
};

type SnapshotCostingCard = CostingCard & {
  clientId?: string | number | null;
  /** Once QC records the finished weight, cost/capitalisation uses that actual
      quantity while keeping every submitted rate frozen. */
  recordedWeightG?: number | null;
  pricingSnapshot?: ProductionPricingSnapshot;
};

/** Capture once at submission. JSON cloning prevents later in-memory settings
    edits from mutating the evidence attached to an already-created card. */
/** Historical cards without a snapshot retain their legacy live calculation.
    New cards always recompute using the frozen configuration, so final weight
    can change the amount without a later Settings edit rewriting history. */
export function computeFrozenProductionCost(
  card: SnapshotCostingCard,
): ProductionCost {
  return computeProductionCost(
    card.recordedWeightG != null && card.recordedWeightG > 0
      ? { ...card, netG: card.recordedWeightG }
      : card,
    card.pricingSnapshot?.costingConfig,
    card.pricingSnapshot?.executionRates,
  );
}

/* ── Cost line — NUMERIC FACTS + a stable id ONLY. No locale strings, no labels
   beyond the stable id the render edge maps to copy. `amount` is the euro
   figure (a SETTING line with no resolvable rate carries amount 0 and
   `quoteRequired: true` so the edge can render "—"). The optional numeric
   fields feed the render edge's detail string (it formats them). ── */
export type CostLineId =
  | "design"
  | "metal"
  | "casting"
  | "stones"
  | "setting"
  | "labor"
  | "complexity"
  | "rhodium"
  | "photo"
  | "hallmark";

export type CostLine = {
  id: CostLineId;
  amount: number;
  /** Metal line: grams basis. */
  weightG?: number;
  /** Metal line: €/g spot used. */
  priceG?: number;
  /** Labor line: attended bench hours. */
  laborHrs?: number;
  /** Labor line: complexity multiplier applied (1 = none). */
  laborX?: number;
  /** Labor line: the complexity tier the multiplier came from. */
  complexityTier?: CardComplexity;
  /** Metal code (for the alloy line's name at the render edge). */
  metalCode?: string;
  /** Stones / setting line: the raw stones / setting context for the detail. */
  stonesText?: string | null;
  /** Setting line: present even with no resolvable rate (amount 0) — edge
      renders "—" + the reason. */
  quoteRequired?: boolean;
  /** Setting line: bench-cost detail context (count + technique). */
  settingCount?: number;
  settingTechnique?: SettingTechnique;
  /** True when this is a service job's stone line (client's own stone). */
  clientOwnStone?: boolean;
  /** Per-piece lines on a batch card: the piece count the amount was scaled by
      (>1 only). The render edge shows "× N pcs" so the total reads honestly. */
  pieces?: number;
};

export type ProductionCost = {
  lines: CostLine[];
  metalCost: number;
  /** True when the card names a metal we hold no price for (unmapped code or
      0 €/g alloy) — the metal line is shown as unpriced, never invented. */
  metalUnpriced: boolean;
  laborCost: number;
  settingCost: number;
  stoneCost: number;
  fixedCosts: number;
  totalCost: number;
  /** Client price parsed from the card's value string (EUR). */
  clientPrice: number;
  marginPct: number;
  /** prodCost(this tier) − prodCost(standard tier), stones held flat. */
  complexityDelta: number;
  /** Pre-cast metal estimate = the finished/net weight, rounded to 0.1g (0
      when no weight recorded). There is NO casting-waste buffer: casting loss
      is covered by the gold-account charge factor + the returned-sprue credit,
      and the real metal issued is captured by the actual tree weigh-in (Dima
      2026-06-23). Also the pro-rata basis for casting-tree pooling (a ratio, so
      unaffected by the buffer removal). */
  allocationGrams: number;
  /** Net (finished) grams — the metal-estimate basis. */
  netGrams: number;
  /** €/g spot used for the metal. */
  metalPriceG: number;
  /** Primary metal code (first of a "A/B" pair). */
  primaryMetal: string;
  /** Effective complexity tier (made-to-order only; "standard" otherwise). */
  complexityTier: CardComplexity;
  /** Pieces this card represents (batch count, else 1). The per-piece cost
      lines are ALREADY scaled into every amount/total below; exposed so the
      render edge can show the "× N pcs" note on those lines. */
  pieces: number;
};

/** THE production cost calculator. Pure: card in → numeric facts out. Pass an
    explicit `pricing` to compute against a fixed config (default = live
    Settings-driven resolvedPricing()). */
export function computeProductionCost(
  card: CostingCard,
  pricing?: PricingDefaults,
  frozenRates?: ProductionPricingSnapshot["executionRates"],
): ProductionCost {
  /* Live Settings, not the built-in table — as the contract above says and as
     this did before the atelier change. A card with no frozen snapshot (every
     card made before this feature) must still cost at the rates Ben actually
     set; falling back to PRICING_DEFAULTS silently priced its labour at the
     shipped default and minted its finished stock on that wrong basis. */
  const P = pricing ?? resolvedPricing();

  /* Batch scaling: per-piece bench/service lines are multiplied by `pieces`
     (one ring's labour × the run); per-run flat fees + metal/waste are not (a
     batch shares ONE CAD/cast and its metal is already the run total via netG). */
  const pieces = cardPieces(card);
  const primaryMetal = card.metal.includes("/") ? card.metal.split("/")[0] : card.metal;
  const weightG = netGramsNum(card.netG);
  const priceG = frozenRates?.metalPriceG ?? alloyPriceG(primaryMetal);
  const metalUnpriced = weightG > 0 && priceG <= 0;
  const metalCost = weightG > 0 ? Math.round(weightG * priceG) : 0;

  /* Pre-cast metal estimate = the finished/net weight (0.1g resolution). NO
     casting-waste buffer — casting loss is carried by the gold-account charge
     factor + the returned-sprue credit, and the real issued metal is captured
     at the tree weigh-in (Dima 2026-06-23). Doubles as the casting-tree pooling
     pro-rata basis (a ratio, so unaffected by dropping the buffer). */
  const allocationGrams = weightG > 0 ? Math.round(weightG * 10) / 10 : 0;

  const laborRate = P.laborRate;
  /* Attended bench labor only — opBenchHours keys off the op CODE and returns 0
     for machine/wait steps and ops already covered by a flat fee
     (design/cast/setting/plating/photo/hallmark), so we never double-count a
     fee or bill unattended printer/kiln time. */
  const laborHrs = card.ops.reduce((s, op) => s + opBenchHours(op.code), 0);
  /* Complexity (made-to-order types only) scales bench labor and adds a flat
     surcharge on "complex". Legacy effort reads through cardComplexity(). */
  const cplxTier: CardComplexity = jobTypeMadeToOrder(card.workflow) ? cardComplexity(card) : "standard";
  const laborX = cplxTier === "simple" ? P.complexitySimpleLaborX : cplxTier === "complex" ? P.complexityComplexLaborX : 1;
  /* Labour is per-piece bench work → scales with the run. */
  const laborCostStd = Math.round(laborHrs * laborRate) * pieces;
  const laborCost = Math.round(laborHrs * laborX * laborRate) * pieces;
  /* Complexity surcharge is a per-RUN flat (the design is complex once) → no scale. */
  const complexitySurcharge = cplxTier === "complex" ? P.complexityFee : 0;

  /* Casting fee = one full cast cycle for the run (one tree pour) → per-RUN. */
  const castingCost = jobTypeInvolvesCasting(card.workflow) ? P.castingFee : 0;
  /* Flat design fee = real CAD/render work only. Intake, approval, quote and
     consult steps are NOT design work — a "make from the client's own design"
     job (intake, no CAD) must not pay it. */
  const designCost = card.ops.some((o) => o.code.startsWith("DSG") && !["DSG-INTAKE", "DSG-APPROVAL", "DSG-QUOTE", "DSG-CONSULT"].includes(o.code)) ? P.designFee : 0;
  /* Rhodium plating is per-piece (each piece is plated) → scales. */
  const rhodiumCost = (card.ops.some((o) => o.code === "PLT-RHODIUM") ? P.rhodiumFee : 0) * pieces;

  /* Per-stone setting engine: a card carrying setting details prices technique
     × size × risk × count from the rate card (SELL price). The shop's COST is
     bench time per stone (computeSettingCost) — booking the sell price as cost
     is what made setting jobs read ~0 profit. When the rate is
     dispatched/unseeded (quote == null) the in-house cost is unknown, so cost
     is 0 and the line renders "—" (quote required). A card WITHOUT details that
     still has a SET step pays the flat settingFee floor. */
  /* With a frozen snapshot, the captured flag is the authority — that is the
     point of freezing. WITHOUT one (every card made before this feature),
     setting is in-house only for OJ: the service rate cards dispatch SampleRetailCo
     setting to OJ (`gd.setting.available: false`), which is why the pre-atelier
     code resolved a null quote for GD and rendered "quote required". Defaulting
     the flag to `true` instead booked a real bench cost on a GD card and made
     that warning unreachable.
     Deliberately expressed as a pure entity rule rather than by calling the rate
     resolver: that module reaches the policy-override store, and pulling it in
     here drags a browser-only module into the server bundle — the build gate
     fails the deploy on exactly that. The entity rule mirrors the rate card's
     own table; if a per-entity setting availability ever becomes editable, move
     the static table into its own pure module and read it here. */
  const settingInHouse = !!(
    card.setting &&
    (frozenRates ? frozenRates.settingRateAvailable : entityForBrand(card.org) === "oj")
  );
  const settingCostCalc = settingInHouse
    ? settingBenchCost({ technique: card.setting!.technique, count: card.setting!.count, laborRate: P.laborRate })
    : null;
  /* Setting is per-piece bench work (every piece's stones are set) → scales. */
  const settingCost = (card.setting ? (settingCostCalc ?? 0) : (card.ops.some((o) => o.code.startsWith("SET")) ? P.settingFee : 0)) * pieces;
  /* A setting line still appears when details exist but no rate resolves
     (dispatched/unseeded) — amount 0, quoteRequired true. */
  const settingQuoteRequired = !!(card.setting && !settingInHouse);

  /* Photo + hallmark are per-piece (each piece is shot / struck) → scale. */
  const photoCost = (card.ops.some((o) => o.code === "MED-PHOTO") ? P.photoFee : 0) * pieces;
  const hallmarkCost = (card.ops.some((o) => o.code.startsWith("HLM")) ? P.hallmarkFee : 0) * pieces;

  /* Stone cost — parsed from the value string minus production costs. Derived
     from the STANDARD-tier production cost so flipping complexity can't
     silently shrink the stone's share of a fixed value: complexity raises the
     QUOTE, it never re-slices it (grill lock 2026-06-12 Q4). */
  const totalVal = parseStoredMoney(card.value) ?? 0;
  const fixedCosts = metalCost + castingCost + designCost + settingCost + rhodiumCost + photoCost + hallmarkCost;
  const prodCostNoStonesStd = fixedCosts + laborCostStd;
  const prodCostNoStones = fixedCosts + laborCost + complexitySurcharge;
  /* A service job (repair / re-set / resize / restoration / setting service)
     works the CLIENT's own stone — never a shop cost. Only build jobs impute a
     stone cost from the piece value. */
  const isServiceFamily = jobTypeFamily(card.workflow) === "service";
  /* Prefer the LINKED stone's real cost (BR single cost basis / parcel carat
     allocation) — a known number. Only when no linked cost is present do we
     fall back to the old client-price-minus-margin estimate (and never for a
     service job, which works the client's own stone). */
  const stoneCost = isServiceFamily
    ? 0                                                  // client's own stone (or one released back to stock) — never our cost
    : (card.stoneCostEur != null
        ? Math.max(0, Math.round(card.stoneCostEur))
        : (card.stones ? Math.max(0, Math.round(totalVal - prodCostNoStonesStd - totalVal * 0.25)) : 0));
  const totalCost = prodCostNoStones + stoneCost;
  const marginPct = totalVal > 0 ? Math.round((totalVal - totalCost) / totalVal * 100) : 0;
  const complexityDelta = prodCostNoStones - prodCostNoStonesStd;

  /* Line items — NUMERIC facts + stable ids, in the same render order as the
     prior inline table. Money/labels are formatted at the render edge. */
  /* `pcsTag` rides the per-piece lines so the Costing tab can show "× N pcs"
     next to a batch total (undefined for a single piece → no note). */
  const pcsTag = pieces > 1 ? pieces : undefined;
  const lines: CostLine[] = [];
  if (designCost > 0) lines.push({ id: "design", amount: designCost });
  if (metalCost > 0 || metalUnpriced) lines.push({ id: "metal", amount: metalCost, weightG, priceG, metalCode: primaryMetal });
  if (castingCost > 0) lines.push({ id: "casting", amount: castingCost });
  if (card.stones) lines.push({ id: "stones", amount: stoneCost, stonesText: card.stones, clientOwnStone: isServiceFamily });
  if (settingCost > 0 || settingQuoteRequired) lines.push({ id: "setting", amount: settingCost, quoteRequired: settingQuoteRequired, settingCount: card.setting?.count, settingTechnique: card.setting?.technique, pieces: pcsTag });
  if (laborCost > 0) lines.push({ id: "labor", amount: laborCost, laborHrs, laborX, complexityTier: cplxTier, pieces: pcsTag });
  if (complexitySurcharge > 0) lines.push({ id: "complexity", amount: complexitySurcharge });
  if (rhodiumCost > 0) lines.push({ id: "rhodium", amount: rhodiumCost, pieces: pcsTag });
  if (photoCost > 0) lines.push({ id: "photo", amount: photoCost, pieces: pcsTag });
  if (hallmarkCost > 0) lines.push({ id: "hallmark", amount: hallmarkCost, pieces: pcsTag });

  return {
    lines,
    metalCost,
    metalUnpriced,
    laborCost,
    settingCost,
    stoneCost,
    fixedCosts,
    totalCost,
    clientPrice: totalVal,
    marginPct,
    complexityDelta,
    allocationGrams,
    netGrams: weightG,
    metalPriceG: priceG,
    primaryMetal,
    complexityTier: cplxTier,
    pieces,
  };
}

/* ─── Batch per-piece cost allocation ────────────────────────────────────────
   A batch build makes N identical pieces and mints one sellable stock row per
   piece. Splitting each money field with a plain Math.round(total / N) drifts:
   N rounded slices don't sum back to the batch total (up to N/2 lost or gained),
   and a per-piece breakdown rounded independently from the per-piece cost won't
   sum to it. Both funnel a real reconciliation gap into inventory value. */

/* Split `total` across `pieces` slices that sum EXACTLY to Math.round(total).
   Error-diffusion: each slice is the rounded running cumulative minus what's
   already been handed out, so rounding never accumulates — the leftover cent is
   spread across the run rather than dumped on the last piece, yet the parts
   still reconcile to the whole (Σ telescopes to round(total) − round(0)). */
export function splitRounded(total: number, pieces: number): number[] {
  const n = Math.max(1, Math.floor(pieces));
  const out: number[] = [];
  let allocated = 0;
  for (let i = 1; i <= n; i++) {
    const cumulative = Math.round((total * i) / n);
    out.push(cumulative - allocated);
    allocated = cumulative;
  }
  return out;
}

export type BatchPieceCost = {
  cost: number;
  market: number;
  breakdown: { metal: number; stones: number; labor: number; services: number };
};

/* Allocate a batch's costing across its N finished pieces so the minted stock
   rows reconcile to the batch to the cent:
     • Σ per-piece cost   == metal+stones+labor+services batch total (== totalCost)
     • Σ per-piece bucket == that bucket's batch total (per bucket)
     • each piece's cost  == its own metal+stones+labor+services (breakdown sums
       to the row cost — because cost is DERIVED from the summed buckets, not
       rounded independently of them)
     • Σ per-piece market == round(marketGuess)
   Every field is distributed with splitRounded; per-piece cost is the sum of
   that piece's four allocated buckets, which is what guarantees the
   breakdown-sums-to-cost identity regardless of how the remainder falls. */
export function allocateBatchStock(
  cost: Pick<ProductionCost, "metalCost" | "stoneCost" | "laborCost">,
  servicesCost: number,
  marketGuess: number,
  pieces: number,
): BatchPieceCost[] {
  const n = Math.max(1, Math.floor(pieces));
  const metal = splitRounded(cost.metalCost, n);
  const stones = splitRounded(cost.stoneCost, n);
  const labor = splitRounded(cost.laborCost, n);
  const services = splitRounded(servicesCost, n);
  const market = splitRounded(marketGuess, n);
  const out: BatchPieceCost[] = [];
  for (let k = 0; k < n; k++) {
    const breakdown = { metal: metal[k], stones: stones[k], labor: labor[k], services: services[k] };
    out.push({
      cost: breakdown.metal + breakdown.stones + breakdown.labor + breakdown.services,
      market: market[k],
      breakdown,
    });
  }
  return out;
}

/* ─── Gold-account math — per-client fine-gram (account) conversion ───────────
   The per-client gold account is denominated in CHARGEABLE / ACCOUNT fine grams
   at Dima's HOUSE karat factor (18k 0.78, 14k 0.615, 9k 0.405) — deliberately
   NOT physical-assay fine (textbook 0.75 / 0.585 / 0.375). The 0.78-vs-0.75
   spread is the casting-loss buffer the client pays invisibly (Codex spar
   2026-06-18). The factor is applied the SAME both directions (issue debits,
   support / broken / return credit at the same factor) so the account always
   reconciles against ITSELF and zeroes when gold comes back. This is a
   COMMERCIAL ledger — it does NOT reconcile against physical-assay fine or the
   company scrap pot (those are company-level, separate).

   PURE, like the rest of this kernel: numbers in → numbers out, no formatting,
   no overlay / localStorage. The operator-tunable copies live in
   src/data/gold-settings.ts and default to these constants; pass an explicit
   factor / multiplier / add-on to compute a what-if (or apply a per-client
   override). Tested in production-costing.test.ts. */

export type GoldKarat = 9 | 14 | 18 | 24;

/** House charge factor per karat — gross alloy grams → chargeable fine grams.
    24k (pure) = 1.0 (a fine deposit is already fine). Dima's numbers; the
    default — operator-overridable via gold-settings. */
export const KARAT_CHARGE_FACTOR: Record<GoldKarat, number> = {
  24: 1,
  18: 0.78,
  14: 0.615,
  9: 0.405,
};

/** Wax / resin tree weight → grams of metal to melt, per karat (Dima:
    ×15 for 18k, ×13 for 14k & 9k). Pure metal (24k) has no wax multiplier. */
export const CASTING_WAX_MULTIPLIER: Record<Exclude<GoldKarat, 24>, number> = {
  18: 15,
  14: 13,
  9: 13,
};

/** Default rate add-on over spot, €/g (Dima: spot + €1.5/g for ~90% of
    clients; premium clients +2 / +2.5, set per-client). */
export const GOLD_RATE_ADDON_DEFAULT = 1.5;

/** Parse the karat out of a metal CODE — "18W", "18W/18Y" (takes the first),
    "14Y", "9Y", "9K". Returns null for non-gold (PT / 925 Ag) or unparseable. */
export function karatFromMetalCode(metalCode: string | null | undefined): GoldKarat | null {
  if (!metalCode) return null;
  const first = String(metalCode).split("/")[0].trim();
  const m = first.match(/(\d{1,2})/);
  if (!m) return null;
  const k = parseInt(m[1], 10);
  return k === 9 || k === 14 || k === 18 || k === 24 ? (k as GoldKarat) : null;
}

/** Parse the gold COLOUR out of a metal CODE — "18W"→"W", "14Y"→"Y", "18R"→"R",
    "18W/18Y"→"W" (first of a two-tone pair, mirroring karatFromMetalCode), and
    "—" for fine / no-colour codes ("24", "9K") or non-gold ("PT", "925 Ag").
    Returns the GoldColour literal union so it drops straight into a gold txn. */
export function colourFromMetalCode(metalCode: string | null | undefined): "W" | "Y" | "R" | "—" {
  if (!metalCode) return "—";
  const first = String(metalCode).split("/")[0].trim().toUpperCase();
  if (first.includes("W")) return "W";
  if (first.includes("Y")) return "Y";
  if (first.includes("R")) return "R";
  return "—";
}

/** Chargeable fine grams for a gross alloy weight at a karat — the gold-account
    unit (account-fine, NOT physical-assay fine). Pass an explicit `factor` to
    override the house default (per-client / what-if). Rounded to mg (3 dp). */
export function fineGramsCharged(
  grossG: number,
  karat: GoldKarat,
  factor: number = KARAT_CHARGE_FACTOR[karat],
): number {
  if (!Number.isFinite(grossG) || !Number.isFinite(factor)) return 0;
  return Math.round(grossG * factor * 1000) / 1000;
}

/** Grams of metal to melt for a wax / resin tree weight at a karat (×15 / ×13).
    Pass an explicit `mult` to override the default. Rounded to 0.01 g. */
export function castingMetalFromWax(
  waxG: number,
  karat: Exclude<GoldKarat, 24>,
  mult: number = CASTING_WAX_MULTIPLIER[karat],
): number {
  if (!Number.isFinite(waxG) || !Number.isFinite(mult)) return 0;
  return Math.round(waxG * mult * 100) / 100;
}

/** Per-gram €/g charge rate = spot + add-on (default €1.5/g; per-client
    override e.g. +2 / +2.5). Rounded to the cent. */
export function goldRatePerGram(spotPerG: number, addOnPerG: number = GOLD_RATE_ADDON_DEFAULT): number {
  if (!Number.isFinite(spotPerG)) return 0;
  return Math.round((spotPerG + (Number.isFinite(addOnPerG) ? addOnPerG : 0)) * 100) / 100;
}

/* ─── Casting-tree pooling — split ONE weighed tree across its member pieces ──
   A casting tree pours many pieces at once, often for several clients. The
   operator weighs the poured tree ONCE; the cast gold is then split across the
   member pieces PRO-RATA by each piece's EXPECTED metal, so every client's gold
   account is debited only for its fair share. Pure + tested: numbers in →
   numbers out, no store / formatting. The UI feeds `expectedG` (best estimate,
   from computeProductionCost.allocationGrams / netG — 0 when a card has no
   estimate) and `pieces` (batch count) per member, then posts the resulting
   per-member grams through the SAME gold flow the single-card weigh uses.

   Shares are computed over the FULL physical member set (every piece on the
   tree — client, OJ-stock, even already-posted) so each piece always gets its
   true physical share and a re-run after a partial post can NEVER overcharge
   the rest (Codex spar 2026-06-18). Posting decisions (skip stock, skip
   already-posted) are the caller's, made AFTER the physical split. */

export type TreeMemberInput = {
  /** the member card id (PRD-###) */
  id: string;
  /** best expected metal-to-melt estimate in grams; 0 / non-finite when the
      card carries no estimate (then it's imputed — see below). */
  expectedG: number;
  /** piece count (batch) — the fallback weight when expectedG is unknown. */
  pieces: number;
};

export type TreeMemberShare = {
  id: string;
  /** the grams basis this member's share was computed from. */
  basisG: number;
  /** fraction of the whole tree, 0..1. The full-precision shares sum to 1. */
  share: number;
  /** true when basisG was imputed (the card had no own expectedG). */
  imputed: boolean;
};

/** Pro-rata SHARE of a casting tree for each member piece, by expected metal.
    Priority of basis, per member:
      1. its own `expectedG` (when > 0) — the truest signal;
      2. imputed = (avg grams-per-piece of the cards that DO have an estimate)
         × this card's piece count — keeps a MIXED tree fair;
      3. if NO card has an estimate, pure piece-count weighting (so a 3-piece
         batch carries 3× a single), degenerating to an equal split when every
         card is a single piece.
    Shares are full-precision (they sum to 1); round only for display. Feed the
    returned shares to `splitGramsByShares` to turn a weighed total into exact
    per-member grams. */
export function computeTreeShares(members: TreeMemberInput[]): TreeMemberShare[] {
  const list = (members ?? []).filter((m) => m && m.id);
  const n = list.length;
  if (n === 0) return [];

  const piecesOf = (m: TreeMemberInput) =>
    Number.isFinite(m.pieces) && m.pieces > 0 ? m.pieces : 1;
  const hasEst = (m: TreeMemberInput) => Number.isFinite(m.expectedG) && m.expectedG > 0;

  // average grams-per-piece across the cards that carry a real estimate
  const known = list.filter(hasEst);
  let avgPerPiece: number | null = null;
  if (known.length) {
    const sumG = known.reduce((a, m) => a + m.expectedG, 0);
    const sumPc = known.reduce((a, m) => a + piecesOf(m), 0);
    avgPerPiece = sumPc > 0 ? sumG / sumPc : null;
  }

  const basis = list.map((m) => {
    if (hasEst(m)) return { id: m.id, basisG: m.expectedG, imputed: false };
    const pcs = piecesOf(m);
    const g = avgPerPiece != null ? avgPerPiece * pcs : pcs; // imputed grams, else piece-count weight
    return { id: m.id, basisG: g, imputed: true };
  });

  const total = basis.reduce((a, b) => a + b.basisG, 0);
  if (!(total > 0)) {
    // fully degenerate (no estimates AND no piece counts) → equal split
    return basis.map((b) => ({ ...b, basisG: 0, share: 1 / n }));
  }
  return basis.map((b) => ({ ...b, share: b.basisG / total }));
}

/** Turn a single weighed total (grams) into EXACT per-member grams from the
    shares. Rounded to mg; the rounding remainder is given to the member with
    the largest share (ties → lowest id) so Σ per-member grams === the weighed
    total to the milligram — order-independent and re-run deterministic. */
export function splitGramsByShares(
  totalG: number,
  shares: { id: string; share: number }[],
): { id: string; grams: number }[] {
  const list = shares ?? [];
  if (list.length === 0) return [];
  if (!Number.isFinite(totalG) || totalG <= 0) return list.map((s) => ({ id: s.id, grams: 0 }));

  const mg = (x: number) => Math.round(x * 1000) / 1000;
  const rounded = list.map((s) => mg(totalG * (Number.isFinite(s.share) ? s.share : 0)));
  const diff = mg(totalG - rounded.reduce((a, g) => a + g, 0));

  if (diff !== 0) {
    // give the leftover mg to the biggest share (deterministic, lowest id on a tie)
    let idx = 0;
    for (let i = 1; i < list.length; i++) {
      const bigger = (list[i].share ?? 0) > (list[idx].share ?? 0);
      const tie = (list[i].share ?? 0) === (list[idx].share ?? 0) && list[i].id < list[idx].id;
      if (bigger || tie) idx = i;
    }
    rounded[idx] = mg(rounded[idx] + diff);
  }
  return list.map((s, i) => ({ id: s.id, grams: rounded[i] }));
}
