/* Buy-back Policy engine — drives eligibility, offer-time reference
   defaults, pre-committed-clause templates, and approval thresholds
   for buy-back inquiries.

   Per src/docs/briefs/buy-back-workflow.md.

   Important per the brief: buy-back is rare (~1% of sales). The
   policy does NOT auto-fill a default offer percentage — operators
   decide each price with reference data (original SI price + market
   feeds + inventory position + cash context). The policy here holds
   the REFERENCE STARTING POINTS + workflow + clause templates, not
   commitment numbers.

   Resolution order (most specific wins):
     1. Per-counterparty override
     2. Per-entity defaults
     3. System fallback */

import type { TrustTier } from "@/data/trust-tier-policies";

export type ApprovalLevel = "operator" | "manager" | "admin";
export type InsuranceModel = "default" | "uplift" | "full-replacement";

export type BuyBackPolicy = {
  /** Lowest counterparty trust tier eligible for buy-back at all.
      Below this tier the inquiry kind is blocked at intake. */
  minTier: TrustTier;
  /** Reference: typical Rapaport discount the operator starts at when
      quoting a stone buy-back. NOT a default offer — just a sanity
      anchor next to the live market data. Negative = below Rap. */
  rapDiscountReferencePct: number;
  /** Reference: typical depreciation per year from original SI for
      finished jewelry (non-stone). NOT a default — operator overrides
      based on condition + market. */
  jewelryDepreciationPctPerYear: number;
  /** How many days an offered buy-back stays valid for the customer
      to accept. */
  offerValidityDays: number;
  /** Approval threshold — buy-back commitments above this EUR
      amount need the named approval level. */
  approvalAboveEur: number;
  approvalLevel: ApprovalLevel;
  /** Pre-committed clause defaults (the rare <5% case where the
      original SI carries a buy-back clause). */
  preCommittedClause: {
    /** Default % of SI value for the pre-commit. */
    defaultPct: number;
    /** Window in months from SI date during which the customer can
        invoke the clause. */
    defaultWindowMonths: number;
    /** Standard clause text inserted on the SI when the operator
        flags "buy-back clause offered". */
    defaultText: string;
  };
  insurance: InsuranceModel;
  note?: string;
};

/* ─── System fallback ─── */

export const SYSTEM_FALLBACK_BUYBACK_POLICY: BuyBackPolicy = {
  minTier: "established",
  rapDiscountReferencePct: -30,
  jewelryDepreciationPctPerYear: 25,
  offerValidityDays: 14,
  approvalAboveEur: 25_000,
  approvalLevel: "manager",
  preCommittedClause: {
    defaultPct: 60,
    defaultWindowMonths: 24,
    defaultText: "Seller offers a buy-back option at {pct}% of the original sale price for {months} months from invoice date, subject to original condition and original packaging.",
  },
  insurance: "default",
  note: "Conservative floor. Apply when no entity policy exists. Buy-back rare across the board — defer to manager judgement at any meaningful value.",
};

/* ─── Per-entity defaults (Layer 2) ─── */

export const ENTITY_BUYBACK_POLICIES: Record<"br" | "oj" | "gd", BuyBackPolicy> = {
  br: {
    minTier: "established",
    rapDiscountReferencePct: -25,
    jewelryDepreciationPctPerYear: 0,
    offerValidityDays: 7,
    approvalAboveEur: 50_000,
    approvalLevel: "manager",
    preCommittedClause: {
      defaultPct: 70,
      defaultWindowMonths: 12,
      defaultText: "SampleTradingCo offers a 70% buy-back of the original invoice price for 12 months, contingent on the stone returning in original cert + original Malca-Amit packaging.",
    },
    insurance: "uplift",
    note: "Trade-side. Stones move fast + cert-graded — anchored to Rap −25% as a starting reference. Pre-committed clauses rare; reserved for repeat clients placing big orders.",
  },
  oj: {
    minTier: "established",
    rapDiscountReferencePct: -30,
    jewelryDepreciationPctPerYear: 30,
    offerValidityDays: 14,
    approvalAboveEur: 15_000,
    approvalLevel: "manager",
    preCommittedClause: {
      defaultPct: 50,
      defaultWindowMonths: 24,
      defaultText: "SampleJewelryCo offers a 50% buy-back of the original sale price for 24 months on this piece, subject to original condition + cert.",
    },
    insurance: "default",
    note: "Atelier finished pieces depreciate faster than loose stones — bench labour doesn't return value on resale. 50% floor for pre-committed clauses (bridal pieces still win at this rate).",
  },
  gd: {
    minTier: "vip",
    rapDiscountReferencePct: -35,
    jewelryDepreciationPctPerYear: 35,
    offerValidityDays: 7,
    approvalAboveEur: 5_000,
    approvalLevel: "admin",
    preCommittedClause: {
      defaultPct: 40,
      defaultWindowMonths: 12,
      defaultText: "SampleRetailCo offers a courtesy buy-back of the original sale price at 40% for 12 months from purchase date, subject to original condition. Walk-in only.",
    },
    insurance: "default",
    note: "Boutique consumers rarely sell back. Reserved for VIP clients only — Laurent decides on the spot for low-ticket items, owner approves anything >€5K.",
  },
};

/* ─── Resolver ─── */

import { getPolicyOverride } from "@/data/policy-overrides";
import { formatMoney, readLocaleFromStorage } from "@/lib/format";

export type BuyBackLayer = "per-counterparty" | "per-entity" | "system-fallback";

export type ResolvedBuyBackPolicy = {
  policy: BuyBackPolicy;
  layer: BuyBackLayer;
  layerLabel: string;
  hasOverride: boolean;
};

export function resolveBuyBackPolicy(args: {
  entity: "br" | "oj" | "gd";
  perCounterpartyOverride?: Partial<BuyBackPolicy> | null;
}): ResolvedBuyBackPolicy {
  const entitySeed = ENTITY_BUYBACK_POLICIES[args.entity];
  const entityKey = `buy-back:entity:${args.entity}`;
  const entityStorageOverride = getPolicyOverride<BuyBackPolicy>(entityKey);
  const fallbackStorageOverride = getPolicyOverride<BuyBackPolicy>("buy-back:fallback");

  const fallback = { ...SYSTEM_FALLBACK_BUYBACK_POLICY, ...(fallbackStorageOverride ?? {}) };
  const baseline = entitySeed ? { ...entitySeed, ...(entityStorageOverride ?? {}) } : fallback;
  const merged: BuyBackPolicy = { ...baseline, ...(args.perCounterpartyOverride ?? {}) };

  const entityEdited = !!entityStorageOverride && Object.keys(entityStorageOverride).length > 0;
  const fallbackEdited = !!fallbackStorageOverride && Object.keys(fallbackStorageOverride).length > 0;

  if (args.perCounterpartyOverride && Object.keys(args.perCounterpartyOverride).length > 0) {
    return { policy: merged, layer: "per-counterparty", layerLabel: "Per-counterparty override", hasOverride: true };
  }
  if (entitySeed) {
    return {
      policy: merged,
      layer: "per-entity",
      layerLabel: `${args.entity.toUpperCase()} default${entityEdited ? " · edited" : ""}`,
      hasOverride: entityEdited,
    };
  }
  return {
    policy: fallback,
    layer: "system-fallback",
    layerLabel: `System fallback${fallbackEdited ? " · edited" : ""}`,
    hasOverride: fallbackEdited,
  };
}

/** One-line summary line for a resolved policy. */
export function formatBuyBackPolicySummary(p: BuyBackPolicy): string {
  return `Rap ${p.rapDiscountReferencePct}% reference · ${p.offerValidityDays}d offer validity · approval ≥ ${formatMoney(p.approvalAboveEur, "EUR", { locale: readLocaleFromStorage() })} (${p.approvalLevel})`;
}
