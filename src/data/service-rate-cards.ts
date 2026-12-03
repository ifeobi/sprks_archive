/* Service Rate Cards — per-entity prices + turnaround for the
   bench-side service catalog: resize, polish, repair, restoration,
   engrave, appraise, recert. Per src/docs/briefs/service-workflow.md
   §9.3.

   Resolution order (most specific wins):
     1. Per-partner override   (when an external bench partner has
                               their own pricing — set on Contact)
     2. Per-entity rate card   (the seeded matrix below)
     3. System fallback        (conservative — quote required)

   Different entities run different scopes:
     • BR — diamond-side services: recert, polish.
     • OJ — full atelier: resize, repair, clean, restore, engrave,
       appraise. Lab + bench combined.
     • GD — boutique counter services + dispatch heavy work to OJ:
       resize, polish, engrave; repair / restore go through OJ
       partner pricing. */

export type ServiceCode =
  | "resize"
  | "polish"
  | "repair"
  | "restore"
  | "engrave"
  | "appraise"
  | "recert"
  | "setting";

export const SERVICE_LABELS: Record<ServiceCode, string> = {
  "resize":   "Resize",
  "polish":   "Polish + clean",
  "repair":   "Repair",
  "restore":  "Restoration",
  "engrave":  "Engraving",
  "appraise": "Appraisal",
  "recert":   "Recertification",
  "setting":  "Stone setting",
};

export const SERVICE_BLURB: Record<ServiceCode, string> = {
  "resize":   "Ring resize — up or down within tolerance.",
  "polish":   "Polish + ultrasonic clean. Pickup-ready next day.",
  "repair":   "Bench repair — clasp, prong re-tip, chain link, stone re-set.",
  "restore":  "Full restoration — antique pieces, multi-step rebuild.",
  "engrave":  "Inside-band engraving — names / dates / symbols.",
  "appraise": "Insurance appraisal report — replacement value, photo, signed.",
  "recert":   "Submit a stone for re-cert (GIA / IGI / HRD). Pass-through cost + handling.",
  "setting":  "Stone setting — per stone: technique × size × fragility risk.",
};

/* ─── Stone setting — per-stone pricing model (form-rethink 2026-06-12) ───
   Per-stone price = technique base × size-group factor × fragility-risk
   factor, plus a value premium when the stone is fragile AND expensive
   (the emerald case: brittle + costly = highest stakes on the bench).
   Size + risk auto-derive from a linked stone (carat → band; species via
   gems-settings gemSettingRisk — diamonds count as "low"); manual pick
   for free-text stones. The bench model is the COST source of truth;
   the e-shop configurator's per-technique upsell (collections.ts) is a
   customer-facing list price and stays deliberately separate. */

export type SettingTechnique = "prong" | "bezel" | "pave" | "channel" | "tension" | "invisible";

export const SETTING_TECHNIQUE_LABELS: Record<SettingTechnique, string> = {
  prong:     "Prong",
  bezel:     "Bezel",
  pave:      "Pavé",
  channel:   "Channel",
  tension:   "Tension",
  invisible: "Invisible (serti mystérieux)",
};

export type SettingSizeBand = "melee" | "small" | "mid" | "large" | "statement";

export const SETTING_SIZE_BANDS: { band: SettingSizeBand; label: string; maxCt: number | null }[] = [
  { band: "melee",     label: "Melee ≤ 0,10 ct",      maxCt: 0.10 },
  { band: "small",     label: "Small 0,11–0,49 ct",   maxCt: 0.49 },
  { band: "mid",       label: "Mid 0,50–0,99 ct",     maxCt: 0.99 },
  { band: "large",     label: "Large 1,00–2,99 ct",   maxCt: 2.99 },
  { band: "statement", label: "Statement ≥ 3 ct",     maxCt: null },
];

/** Size band from a per-stone carat weight. */
export function settingSizeBand(carat: number | null | undefined): SettingSizeBand {
  if (carat == null || !isFinite(carat) || carat <= 0) return "melee";
  for (const b of SETTING_SIZE_BANDS) {
    if (b.maxCt !== null && carat <= b.maxCt) return b.band;
  }
  return "statement";
}

export type SettingRiskClass = "low" | "medium" | "high";

export const SETTING_RISK_LABELS: Record<SettingRiskClass, string> = {
  low:    "Low — diamond, ruby/sapphire, spinel",
  medium: "Medium — most gems",
  high:   "High — emerald, tanzanite, opal…",
};

export type ServiceRate = {
  /** Base price in EUR (cents-precision not needed for the demo).
      For the "setting" line this is a per-JOB setup/handling floor
      (0 is fine) — the real money is the per-stone matrix below. */
  basePriceEur: number;
  /** Optional per-unit add-on (e.g. €15 per melee stone for re-set). */
  perUnitEur?: number;
  perUnitLabel?: string;
  /** Standard turnaround in working days. */
  turnaroundDays: number;
  /** Whether this entity actually offers the service in-house. When
      false, the row renders greyed-out + a note "Dispatched to OJ". */
  available: boolean;
  /** When dispatched, where the work goes (entity code). */
  dispatchTo?: "br" | "oj";
  note?: string;
  /* ── Setting-only sub-structure (the flat base+perUnit shape can't
        express a 6-technique matrix). Per-stone EUR by technique. ── */
  perTechniqueEur?: Record<SettingTechnique, number>;
  /** Multiplier by stone-size band (the melee rate IS the technique base). */
  sizeFactor?: Record<SettingSizeBand, number>;
  /** Multiplier by fragility-risk class (toughness, not Mohs). */
  riskFactor?: Record<SettingRiskClass, number>;
  /** Extra % of the stone's declared value charged when the stone is
      HIGH-risk and its value is known — the fragile-AND-expensive
      premium (emerald case). 1.5 = 1.5%. */
  fragileValuePremiumPct?: number;
};

/* ─── Entity rate cards (Layer 2) ─── */

type EntityRateCard = Partial<Record<ServiceCode, ServiceRate>>;

export const ENTITY_RATE_CARDS: Record<"br" | "oj" | "gd", EntityRateCard> = {
  br: {
    polish: {
      basePriceEur: 80,
      turnaroundDays: 1,
      available: true,
      note: "Loose-stone re-polish before resale.",
    },
    recert: {
      basePriceEur: 250,
      turnaroundDays: 21,
      available: true,
      note: "Pass-through to GIA Antwerp + €250 handling. Add €120 for express (7d).",
    },
    appraise: {
      basePriceEur: 150,
      turnaroundDays: 3,
      available: true,
      note: "Diamond-only insurance appraisal. Includes Rapaport reference + signed letter.",
    },
  },
  oj: {
    resize: {
      basePriceEur: 80,
      turnaroundDays: 5,
      available: true,
      note: "Up/down 2 sizes. ±0.5mm — anything wider needs a custom quote.",
    },
    polish: {
      basePriceEur: 40,
      turnaroundDays: 2,
      available: true,
      note: "Ultrasonic + buff + rhodium top-up if 18W.",
    },
    repair: {
      basePriceEur: 120,
      perUnitEur: 25,
      perUnitLabel: "per stone re-tip",
      turnaroundDays: 5,
      available: true,
      note: "Clasp, chain, single prong included in base. Per-stone re-tip add-on.",
    },
    restore: {
      basePriceEur: 450,
      turnaroundDays: 21,
      available: true,
      note: "Quote-driven for antique pieces — base covers 2-3 hours of bench work, additional billed at €85/hr.",
    },
    engrave: {
      basePriceEur: 35,
      perUnitEur: 5,
      perUnitLabel: "per character (>20)",
      turnaroundDays: 3,
      available: true,
    },
    appraise: {
      basePriceEur: 180,
      turnaroundDays: 5,
      available: true,
      note: "Jewelry insurance appraisal — photo, replacement value, signed report.",
    },
    setting: {
      basePriceEur: 0,
      perUnitLabel: "per stone",
      turnaroundDays: 4,
      available: true,
      note: "Per stone: technique base (melee rate) × size band × fragility risk. High-risk + valuable stones carry the value premium.",
      perTechniqueEur: { prong: 12, bezel: 18, pave: 9, channel: 14, tension: 45, invisible: 35 },
      sizeFactor: { melee: 1, small: 1.5, mid: 2.5, large: 4, statement: 6 },
      riskFactor: { low: 1, medium: 1.25, high: 1.6 },
      fragileValuePremiumPct: 1.5,
    },
  },
  gd: {
    resize: {
      basePriceEur: 120,
      turnaroundDays: 7,
      available: true,
      note: "Counter price — work dispatched to Antwerp atelier (OJ). Margin reflects shipping + handling.",
      dispatchTo: "oj",
    },
    polish: {
      basePriceEur: 60,
      turnaroundDays: 3,
      available: true,
      note: "On-premises — Laurent does most polish work in the back room.",
    },
    engrave: {
      basePriceEur: 50,
      perUnitEur: 5,
      perUnitLabel: "per character (>20)",
      turnaroundDays: 5,
      available: true,
      dispatchTo: "oj",
      note: "Dispatched to Antwerp atelier — Laurent doesn't do engraving on-premises.",
    },
    repair: {
      basePriceEur: 0,
      turnaroundDays: 0,
      available: false,
      dispatchTo: "oj",
      note: "Dispatched to OJ — quote follows from Antwerp.",
    },
    restore: {
      basePriceEur: 0,
      turnaroundDays: 0,
      available: false,
      dispatchTo: "oj",
      note: "Dispatched to OJ — full restoration is atelier-only.",
    },
    setting: {
      basePriceEur: 0,
      turnaroundDays: 0,
      available: false,
      dispatchTo: "oj",
      note: "Dispatched to OJ — stone setting is atelier-only.",
    },
  },
};

/* ─── Resolver ─── */

import { getPolicyOverride } from "@/data/policy-overrides";
import { formatMoney, readLocaleFromStorage } from "@/lib/format";

export type RateCardLayer = "per-partner" | "per-entity" | "fallback";

export type ResolvedServiceRate = {
  rate: ServiceRate | null;
  layer: RateCardLayer;
  layerLabel: string;
  hasOverride: boolean;
};

export function resolveServiceRate(args: {
  entity: "br" | "oj" | "gd";
  service: ServiceCode;
  perPartnerOverride?: ServiceRate | null;
}): ResolvedServiceRate {
  if (args.perPartnerOverride) {
    return { rate: args.perPartnerOverride, layer: "per-partner", layerLabel: "Per-partner override", hasOverride: true };
  }
  const entityRate = ENTITY_RATE_CARDS[args.entity]?.[args.service];
  const overrideKey = `service-rate:entity:${args.entity}:${args.service}`;
  const stored = getPolicyOverride<ServiceRate>(overrideKey);
  if (entityRate) {
    const merged: ServiceRate = stored ? { ...entityRate, ...stored } : entityRate;
    const edited = !!stored && Object.keys(stored).length > 0;
    return {
      rate: merged,
      layer: "per-entity",
      layerLabel: `${args.entity.toUpperCase()} rate card${edited ? " · edited" : ""}`,
      hasOverride: edited,
    };
  }
  if (stored) {
    return {
      rate: stored as ServiceRate,
      layer: "per-entity",
      layerLabel: `${args.entity.toUpperCase()} rate card · added`,
      hasOverride: true,
    };
  }
  return { rate: null, layer: "fallback", layerLabel: "Quote required (no rate seeded)", hasOverride: false };
}

/** One-line summary line for a resolved rate. */
export function formatServiceRateSummary(r: ServiceRate | null): string {
  if (!r) return "Quote required";
  if (!r.available) return `Dispatched${r.dispatchTo ? ` → ${r.dispatchTo.toUpperCase()}` : ""}`;
  /* Setting line carries a per-technique matrix instead of one flat price. */
  if (r.perTechniqueEur) {
    const loc = readLocaleFromStorage();
    const lo = Math.min(...Object.values(r.perTechniqueEur));
    const hi = Math.max(...Object.values(r.perTechniqueEur));
    const turn = r.turnaroundDays > 0 ? ` · ${r.turnaroundDays}d turnaround` : "";
    return `${formatMoney(lo, "EUR", { locale: loc })}–${formatMoney(hi, "EUR", { locale: loc })} per stone × size × risk${turn}`;
  }
  const eur = formatMoney(r.basePriceEur, "EUR", { locale: readLocaleFromStorage() });
  const addon = r.perUnitEur ? ` + ${formatMoney(r.perUnitEur, "EUR", { locale: readLocaleFromStorage() })} ${r.perUnitLabel ?? "per unit"}` : "";
  const turn = r.turnaroundDays > 0 ? ` · ${r.turnaroundDays}d turnaround` : "";
  return `${eur}${addon}${turn}`;
}

/* ─── Per-stone setting price kernel (pure — unit-testable) ─── */

export type SettingPriceInput = {
  entity: "br" | "oj" | "gd";
  technique: SettingTechnique;
  /** Number of stones set with this technique. */
  count: number;
  sizeBand: SettingSizeBand;
  risk: SettingRiskClass;
  /** Declared value (EUR) of the stones being set — drives the
      fragile-AND-expensive premium on high-risk stones. Optional. */
  stoneValueEur?: number | null;
  perPartnerOverride?: ServiceRate | null;
  /** Money formatter for the human `detail` string — pass the caller's
      locale-aware formatter (useFormat().money). Falls back to plain "N€". */
  fmtMoney?: (eur: number) => string;
};

export type SettingPriceResult = {
  /** null = no per-technique rate resolvable → quote required. */
  totalEur: number | null;
  perStoneEur: number | null;
  premiumEur: number;
  turnaroundDays: number | null;
  /** Human detail, e.g. "42 × €9 (pavé) × 1 (melee) × 1.25 (medium)". */
  detail: string;
  layerLabel: string;
};

export function computeSettingPrice(input: SettingPriceInput): SettingPriceResult {
  const resolved = resolveServiceRate({ entity: input.entity, service: "setting", perPartnerOverride: input.perPartnerOverride });
  const r = resolved.rate;
  if (!r || !r.available || !r.perTechniqueEur) {
    return { totalEur: null, perStoneEur: null, premiumEur: 0, turnaroundDays: r?.turnaroundDays ?? null, detail: r && !r.available ? `Dispatched${r.dispatchTo ? ` → ${r.dispatchTo.toUpperCase()}` : ""}` : "Quote required (no setting rate seeded)", layerLabel: resolved.layerLabel };
  }
  const base = r.perTechniqueEur[input.technique] ?? 0;
  const sizeX = r.sizeFactor?.[input.sizeBand] ?? 1;
  const riskX = r.riskFactor?.[input.risk] ?? 1;
  const count = Math.max(1, Math.floor(input.count || 1));
  const perStone = base * sizeX * riskX;
  /* Fragile-and-expensive premium: high-risk stones with a known value
     carry a % of that value (breakage exposure on the bench). */
  const premium = input.risk === "high" && (input.stoneValueEur ?? 0) > 0
    ? Math.round((input.stoneValueEur as number) * ((r.fragileValuePremiumPct ?? 0) / 100))
    : 0;
  const total = Math.round(r.basePriceEur + perStone * count + premium);
  const money = input.fmtMoney ?? ((n: number) => `${Math.round(n)}€`);
  const detail = `${count} × ${money(base)} (${SETTING_TECHNIQUE_LABELS[input.technique]}) × ${sizeX} (${input.sizeBand}) × ${riskX} (${input.risk} risk)`
    + (premium > 0 ? ` + ${money(premium)} fragile-value premium` : "")
    + (r.basePriceEur > 0 ? ` + ${money(r.basePriceEur)} setup` : "");
  return { totalEur: total, perStoneEur: Math.round(perStone), premiumEur: premium, turnaroundDays: r.turnaroundDays, detail, layerLabel: resolved.layerLabel };
}

/* ─── Per-stone setting COST (the shop's bench cost, NOT the sell price) ───

   computeSettingPrice above returns what the CUSTOMER pays. The shop's COST to
   do the setting is attended bench time per stone × the labor rate, plus a
   small consumables charge (prongs, bezel strip, solder). It excludes the
   fragile-value premium entirely — that premium is breakage-risk revenue, not
   a bench cost. Booking the sell price as the cost was the bug that made every
   setting job read ~0 profit. Bench minutes are seeded estimates — tune from
   real jobs. */
const SETTING_BENCH_MIN_PER_STONE: Record<SettingTechnique, number> = {
  prong: 12, bezel: 15, pave: 8, channel: 10, tension: 18, invisible: 25,
};
const SETTING_CONSUMABLES_PER_STONE_EUR = 1.5;

export type SettingCostResult = { totalEur: number; detail: string };

export function computeSettingCost(input: { technique: SettingTechnique; count: number; laborRate: number }): SettingCostResult {
  const count = Math.max(1, Math.floor(input.count || 1));
  const minPerStone = SETTING_BENCH_MIN_PER_STONE[input.technique] ?? 12;
  const laborEur = (count * minPerStone / 60) * input.laborRate;
  const consumablesEur = count * SETTING_CONSUMABLES_PER_STONE_EUR;
  const total = Math.round(laborEur + consumablesEur);
  const detail = `${count} × ${minPerStone}m bench (${SETTING_TECHNIQUE_LABELS[input.technique]}) + consumables`;
  return { totalEur: total, detail };
}
