/* ═══ service-pricing.ts — Antwerp Ateliers production price book + profiles ═══
   The configurable price book for atelier PRODUCTION work. Three pieces:
     • BASE_CATALOG  — one source of truth: each production step's price + rule.
     • PRICE_PROFILES — named money tiers (Standard / Trade / Premium): sparse
       deltas over the base (a global multiplier + optional per-step override).
     • WORK_TYPES    — which steps are billable (full-build / casting-service /
       façon). This is the "which lines appear" dial, orthogonal to price.
   A quote COMPOSES them: work-type picks the billable lines, profile prices each
   line, an optional per-client override sits on top.

   Scope: SampleJewelryCo / Antwerp Ateliers atelier only.
   GOLD is NOT here — gold/karat cost lives in production-costing.ts (already
   Dima-correct). This module is the labour/service price book.

   NUMBERS ARE DIMA-CONFIRMED (2026-06-20 questionnaire) — see brief §4. The four
   steps Dima said have NO fixed price (design / clean / polish / engrave) carry
   `provisional: true`, now meaning "quote per job — the € shown is an estimate";
   the other seven carry his firm figures. Edit BASE_CATALOG in ONE place.

   Pure data + logic — no React, no persistence (store/repo + UI come in later
   phases). Mirrors the resolver discipline of service-rate-cards.ts. */

import { round2 } from "@/lib/money/round2";
import {
  type SettingTechnique,
  type SettingSizeBand,
  type SettingRiskClass,
  settingSizeBand,
} from "@/data/setting-types";

/* ─── Production steps ─── */

export type ProductionStep =
  | "design"
  | "print"
  | "tree"
  | "cast"
  | "clean"
  | "setting"
  | "polish"
  | "rhodium"
  | "stamp"
  | "qc"
  | "engrave";

export const STEP_LABELS: Record<ProductionStep, string> = {
  design: "Design / CAD",
  print: "Printing",
  tree: "Tree / sprue setup",
  cast: "Casting",
  clean: "Cleaning / devest",
  setting: "Stone setting",
  polish: "Polishing",
  rhodium: "Rhodium plating",
  stamp: "Stamp / hallmark",
  qc: "QC / final check",
  engrave: "Engraving",
};

export const STEP_ORDER: ProductionStep[] = [
  "design", "print", "tree", "cast", "clean",
  "setting", "polish", "rhodium", "stamp", "qc", "engrave",
];

export type PolishTier = "simple" | "medium" | "complex";
export type EngraveKind = "laser" | "hand";

/* A step's pricing rule. Components are additive — a step can be per-piece AND
   per-gram (the tree: €3/piece + €1/g). The resolver sums whatever applies. */
export type StepRate = {
  /** Flat per-JOB fee. */
  flatEur?: number;
  /** € per piece × piece count. */
  perPieceEur?: number;
  /** € per gram × total grams. */
  perGramEur?: number;
  /** price += grams × factor (the print rule: grams × 13.5). */
  perGramFactor?: number;
  /** € per stone × stone count (setting base, before the matrix). */
  perStoneEur?: number;
  /** When true, the per-stone price is scaled by the technique×size×risk matrix. */
  usesSettingMatrix?: boolean;
  /** Tiered flat price chosen by polishTier. */
  tiers?: Record<PolishTier, number>;
  /** Volume break: at/above minPieces, perPieceEur is replaced by this rate.
      An explicit `null` override removes a seeded break (the editor writes null
      when the operator clears it, since a sparse merge can't drop a seed field). */
  volumeBreak?: { minPieces: number; perPieceEur: number } | null;
  /** Per-piece price chosen by a named variant (engraving laser/hand). */
  variants?: Record<string, number>;
  /** Best-guess pending Dima's confirmation. */
  provisional?: boolean;
  note?: string;
};

/* ─── BASE catalog (Dima-confirmed 2026-06-20 — see brief §4) ─── */

/* `provisional` now flags "no fixed price — quote per job": Dima confirmed these
   four steps vary by complexity, so the shown € is a starting estimate the
   operator adjusts. The other seven carry his firm figures. */
export const BASE_CATALOG: Record<ProductionStep, StepRate> = {
  design: { flatEur: 40, provisional: true, note: "Dima: no fixed CAD price — €30–250 by complexity. Estimate; quote per model." },
  print: { perGramFactor: 30 / 13.5, note: "Dima: print grams = piece weight ÷ 13.5, then × €30/g." },
  tree: { perPieceEur: 3, note: "Dima: €3/piece to attach to the tree (casting prep)." },
  cast: { perGramEur: 1, note: "Dima: €1/gram. Tree + cast for a 5g piece = €3 + €5 = €8." },
  clean: { flatEur: 40, provisional: true, note: "Dima: no fixed price — by complexity; by weight for large collections. Estimate." },
  setting: { perStoneEur: 1.5, usesSettingMatrix: true, note: "Dima: small from €1,50/stone (confirmed). Large from €10/carat; complex quoted." },
  polish: { tiers: { simple: 25, medium: 40, complex: 65 }, provisional: true, note: "Dima: no fixed price — by complexity/finish (rhodium included). Tiers are estimates." },
  rhodium: { flatEur: 0, note: "Dima: bundled into polishing — not charged separately." },
  stamp: { perPieceEur: 5, note: "Dima: €5/piece purity hallmark (750 & 585 stamps both €5)." },
  qc: { flatEur: 0, note: "Dima: no separate charge — mandatory final inspection." },
  engrave: { variants: { laser: 50, hand: 75 }, provisional: true, note: "Dima: priced individually by complexity (laser + hand). Estimates; quote per job." },
};

/* ─── PRICE PROFILES (money tier — sparse deltas over base) ─── */

export type PriceProfileId = "standard" | "trade" | "premium";

export type PriceProfile = {
  /** Seed ids are PriceProfileId; operators may also add custom profiles
      (brief §5 "add/rename profiles"), so the live id is a free string. */
  id: PriceProfileId | string;
  label: string;
  /** Applied to every resolved base price unless a per-step override wins. */
  multiplier: number;
  /** Target margin % — reporting / suggestion, from Ife's tiers. */
  targetMarginPct: number;
  /** Sparse per-step overrides: an absolute € wins over a multiplier. */
  stepOverrides?: Partial<Record<ProductionStep, { multiplier?: number; absoluteEur?: number }>>;
  note?: string;
};

export const PRICE_PROFILES: Record<PriceProfileId, PriceProfile> = {
  standard: { id: "standard", label: "Standard", multiplier: 1.0, targetMarginPct: 35 },
  trade: { id: "trade", label: "Trade", multiplier: 0.9, targetMarginPct: 15, note: "Volume / professional client." },
  premium: { id: "premium", label: "Premium", multiplier: 1.2, targetMarginPct: 25, note: "Premium client (Dima picks)." },
};

export const DEFAULT_PROFILE: PriceProfileId = "standard";

/* ─── WORK TYPES (which steps are billable — orthogonal to price) ─── */

export type WorkTypeId = "full_build" | "casting_service" | "facon";

export type WorkType = {
  /** Seed ids are WorkTypeId; operators may add custom work types too. */
  id: WorkTypeId | string;
  label: string;
  billableSteps: ProductionStep[];
  note?: string;
};

export const WORK_TYPES: Record<WorkTypeId, WorkType> = {
  full_build: {
    id: "full_build",
    label: "Full build",
    billableSteps: [...STEP_ORDER],
    note: "Dima category 3 — full service start to finish. OJ designs, builds, sets + finishes.",
  },
  casting_service: {
    id: "casting_service",
    label: "Printing + casting + cleaning",
    billableSteps: ["print", "tree", "cast", "clean"],
    note: "Dima category 2 — client's own design; OJ prints, casts + cleans (no CAD, no finishing).",
  },
  facon: {
    id: "facon",
    label: "Printing + casting",
    billableSteps: ["print", "tree", "cast"],
    note: "Dima category 1 — client sends STL; OJ prints + casts, pieces returned (client's property).",
  },
};

export const DEFAULT_WORK_TYPE: WorkTypeId = "full_build";

/* ─── Stone-setting matrix (Ife structure × Dima €1,50 base) ─── */

export const SETTING_TECHNIQUE_FACTOR: Record<SettingTechnique, number> = {
  prong: 1.0,
  bezel: 1.2,
  channel: 1.3,
  pave: 1.5,
  tension: 1.8,
  invisible: 2.5,
};

export const SETTING_SIZE_FACTOR: Record<SettingSizeBand, number> = {
  melee: 0.3,
  small: 0.6,
  mid: 1.0,
  large: 2.0,
  statement: 3.5,
};

export const SETTING_RISK_FACTOR: Record<SettingRiskClass, number> = {
  low: 1.0,
  medium: 1.2,
  high: 1.5,
};

/* ─── Per-client override (highest precedence) ─── */

export type ClientPriceOverride = {
  /** A client may be pinned to a profile + default work type (seed or custom). */
  profileId?: PriceProfileId | string;
  workTypeId?: WorkTypeId | string;
  /** Absolute or multiplier override per step, beating the profile. */
  stepOverrides?: Partial<Record<ProductionStep, { multiplier?: number; absoluteEur?: number }>>;
};

/* ─── Resolver ─── */

export type StepInput = {
  step: ProductionStep;
  pieces?: number; // default 1
  grams?: number; // total grams (per-gram rules)
  stones?: number; // setting
  polishTier?: PolishTier; // polish
  setting?: {
    technique: SettingTechnique;
    carat?: number; // → size band when sizeBand omitted
    sizeBand?: SettingSizeBand;
    risk?: SettingRiskClass; // default "low"
  };
  engraveKind?: EngraveKind; // default "laser"
};

export type ResolvedStep = {
  step: ProductionStep;
  label: string;
  billable: boolean;
  /** Price before the profile/override multiplier. */
  baseEur: number;
  /** Final price after profile + client override. */
  amountEur: number;
  provisional: boolean;
  detail: string;
};


/** Raw base price for a step from the catalog + inputs (before profile). */
function baseStepPrice(input: StepInput, rate: StepRate): { eur: number; detail: string } {
  const pieces = input.pieces && input.pieces > 0 ? input.pieces : 1;
  const grams = input.grams && input.grams > 0 ? input.grams : 0;
  const stones = input.stones && input.stones > 0 ? input.stones : 0;
  let eur = 0;
  const parts: string[] = [];

  if (rate.flatEur != null) {
    eur += rate.flatEur;
    if (rate.flatEur > 0) parts.push(`€${rate.flatEur} flat`);
  }
  if (rate.tiers) {
    const tier = input.polishTier ?? "simple";
    eur += rate.tiers[tier];
    parts.push(`${tier} €${rate.tiers[tier]}`);
  }
  if (rate.variants) {
    const kind = input.engraveKind ?? "laser";
    const v = rate.variants[kind] ?? Object.values(rate.variants)[0];
    eur += v * pieces;
    parts.push(`${kind} €${v} × ${pieces}`);
  }
  if (rate.perPieceEur != null || rate.volumeBreak) {
    const per =
      rate.volumeBreak && pieces >= rate.volumeBreak.minPieces
        ? rate.volumeBreak.perPieceEur
        : rate.perPieceEur ?? 0;
    if (per > 0) {
      eur += per * pieces;
      parts.push(`€${per}/pc × ${pieces}`);
    }
  }
  if (rate.perGramEur != null && grams > 0) {
    eur += rate.perGramEur * grams;
    parts.push(`€${rate.perGramEur}/g × ${grams}`);
  }
  if (rate.perGramFactor != null && grams > 0) {
    eur += grams * rate.perGramFactor;
    parts.push(`${grams}g × ${round2(rate.perGramFactor)}`);
  }
  if (rate.perStoneEur != null && stones > 0) {
    let per = rate.perStoneEur;
    if (rate.usesSettingMatrix && input.setting) {
      const tech = SETTING_TECHNIQUE_FACTOR[input.setting.technique] ?? 1;
      const band = input.setting.sizeBand ?? settingSizeBand(input.setting.carat);
      const size = SETTING_SIZE_FACTOR[band] ?? 1;
      const risk = SETTING_RISK_FACTOR[input.setting.risk ?? "low"] ?? 1;
      per = per * tech * size * risk;
      parts.push(`€${rate.perStoneEur}×${input.setting.technique}/${band}/${input.setting.risk ?? "low"} × ${stones} stones`);
    } else {
      parts.push(`€${per}/stone × ${stones}`);
    }
    eur += per * stones;
  }

  return { eur: round2(eur), detail: parts.join(" + ") || "—" };
}

/** Resolve ONE step: base price → profile delta → client override, gated by work type. */
export function resolveStep(
  input: StepInput,
  profile: PriceProfile,
  workType: WorkType,
  clientOverride?: ClientPriceOverride,
  /* Live base catalog (operator edits merged over the seed). Defaults to the
     seed so the pure kernel + tests stay seed-only; the live path passes the
     effective catalog from pricing-overrides.getEffectiveCatalog(). */
  catalog: Record<ProductionStep, StepRate> = BASE_CATALOG,
): ResolvedStep {
  const rate = catalog[input.step];
  const billable = workType.billableSteps.includes(input.step);
  const { eur: baseEur, detail } = baseStepPrice(input, rate);

  if (!billable) {
    return {
      step: input.step,
      label: STEP_LABELS[input.step],
      billable: false,
      baseEur,
      amountEur: 0,
      provisional: Boolean(rate.provisional),
      detail: `not billed for ${workType.label}`,
    };
  }

  // Precedence: client override → profile override → profile multiplier.
  const co = clientOverride?.stepOverrides?.[input.step];
  const po = profile.stepOverrides?.[input.step];
  let amountEur: number;
  if (co?.absoluteEur != null) amountEur = co.absoluteEur;
  else if (co?.multiplier != null) amountEur = baseEur * co.multiplier;
  else if (po?.absoluteEur != null) amountEur = po.absoluteEur;
  else amountEur = baseEur * (po?.multiplier ?? profile.multiplier);

  return {
    step: input.step,
    label: STEP_LABELS[input.step],
    billable: true,
    baseEur,
    amountEur: round2(amountEur),
    provisional: Boolean(rate.provisional),
    detail,
  };
}

export type ServiceQuote = {
  lines: ResolvedStep[];
  /** Only billable lines summed. */
  totalEur: number;
  /** Any billable line whose number is still provisional. */
  anyProvisional: boolean;
  /** Resolved profile / work-type id — string to allow custom profiles. */
  profile: PriceProfileId | string;
  workType: WorkTypeId | string;
};

/** Compose a full quote: work-type picks billable lines, profile prices each. */
export function computeServiceQuote(
  inputs: StepInput[],
  profileId: PriceProfileId = DEFAULT_PROFILE,
  workTypeId: WorkTypeId = DEFAULT_WORK_TYPE,
  clientOverride?: ClientPriceOverride,
): ServiceQuote {
  /* Seed-only resolver — a custom id (live path) falls back to the default here;
     custom profiles resolve through computeLivePricingQuote (pricing-overrides). */
  const profile = PRICE_PROFILES[(clientOverride?.profileId ?? profileId) as PriceProfileId] ?? PRICE_PROFILES[DEFAULT_PROFILE];
  const workType = WORK_TYPES[(clientOverride?.workTypeId ?? workTypeId) as WorkTypeId] ?? WORK_TYPES[DEFAULT_WORK_TYPE];
  const lines = inputs.map((i) => resolveStep(i, profile, workType, clientOverride));
  const billable = lines.filter((l) => l.billable);
  return {
    lines,
    totalEur: round2(billable.reduce((s, l) => s + l.amountEur, 0)),
    anyProvisional: billable.some((l) => l.provisional),
    profile: profile.id,
    workType: workType.id,
  };
}
