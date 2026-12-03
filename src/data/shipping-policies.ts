/* Shipping Policy engine — multi-dimensional rule list driving
   carrier choice, who-pays, insurance model, and consolidated-shipping
   pricing across sales / returns / memo / cross-entity flows.

   Per src/docs/briefs/shipping-policy.md.

   Resolution: rules are evaluated in priority order (lower
   `priority` number = checked first). The first rule whose conditions
   all match wins. The seeded list ends with three catch-all "default"
   rules (one per entity) so every input always resolves to something.

   Conditions are sparse — `undefined` means "don't care, matches
   anything". This keeps the rule list short + readable. */

import type { TrustTier } from "@/data/trust-tier-policies";

export type Destination = "domestic" | "eu" | "international";
export type Direction = "outbound" | "inbound";

export type ShipmentCoverage =
  | "we-cover"
  | "customer-covers"
  | "split-50-50"
  | "consolidated-service";

export type CarrierCode = "fedex" | "dhl" | "malca-amit" | "tnt" | "self";

export type InsuranceModel =
  | "default"
  | "uplift"
  | "full-replacement";

export type ShipmentConditions = {
  entity?: "br" | "oj" | "gd";
  destination?: Destination;
  /** Match when item value (EUR) >= this threshold. */
  itemValueAtLeastEur?: number;
  direction?: Direction;
  tier?: TrustTier;
};

export type ShipmentOutcome = {
  coverage: ShipmentCoverage;
  carrier: CarrierCode | "any";
  insurance: InsuranceModel;
  /** When coverage === "consolidated-service": % of declared value. */
  consolidatedFeePct?: number;
  /** When coverage === "consolidated-service": loss coverage included. */
  consolidatedLossCoverage?: boolean;
  note?: string;
};

export type ShippingRule = {
  id: string;
  /** Lower number = checked first. Defaults are 1000+ so any specific
      rule overrides them. */
  priority: number;
  label: string;
  conditions: ShipmentConditions;
  outcome: ShipmentOutcome;
};

/* ─── Seeded rules ─── */

export const SHIPPING_RULES: ShippingRule[] = [
  /* ─── Specific overrides — checked first ─── */
  {
    id: "br-intl-high-value",
    priority: 10,
    label: "BR international ≥ €50K → Malca-Amit + full replacement",
    conditions: { entity: "br", destination: "international", itemValueAtLeastEur: 50_000 },
    outcome: {
      coverage: "we-cover",
      carrier: "malca-amit",
      insurance: "full-replacement",
      note: "High-value diamond shipments use the secure courier we already have a frame agreement with. Full replacement insurance — Rapaport baseline + 10% uplift.",
    },
  },
  {
    id: "br-eu-high-value",
    priority: 20,
    label: "BR EU ≥ €25K → Malca-Amit + uplift",
    conditions: { entity: "br", destination: "eu", itemValueAtLeastEur: 25_000 },
    outcome: {
      coverage: "we-cover",
      carrier: "malca-amit",
      insurance: "uplift",
      note: "Cross-border diamond shipments need the chain-of-custody trail Malca-Amit provides. Uplift insurance covers the round trip.",
    },
  },
  {
    id: "vip-customer-pays-zero",
    priority: 30,
    label: "VIP outbound → we cover",
    conditions: { tier: "vip", direction: "outbound" },
    outcome: {
      coverage: "we-cover",
      carrier: "any",
      insurance: "default",
      note: "First-name-basis counterparties don't see a shipping line on their invoice. Cost lives in the deal margin.",
    },
  },
  {
    id: "new-weak-customer-pays-up-front",
    priority: 40,
    label: "New ? outbound → customer covers + full replacement",
    conditions: { tier: "new-weak", direction: "outbound" },
    outcome: {
      coverage: "customer-covers",
      carrier: "any",
      insurance: "full-replacement",
      note: "No track record yet — customer pays shipping + insurance is set to full replacement so a lost parcel doesn't strand a new relationship.",
    },
  },
  {
    id: "oj-eu-consumer-flat",
    priority: 50,
    label: "OJ EU outbound (consumer) → consolidated 2.5% / 100% loss",
    conditions: { entity: "oj", destination: "eu", direction: "outbound" },
    outcome: {
      coverage: "consolidated-service",
      carrier: "fedex",
      insurance: "full-replacement",
      consolidatedFeePct: 2.5,
      consolidatedLossCoverage: true,
      note: "Consumer-side e-commerce — flat 2.5% of declared value covers FedEx + insurance + lost-package replacement. Negotiable per-customer for repeat buyers.",
    },
  },
  {
    id: "gd-domestic-walkin",
    priority: 60,
    label: "GD domestic → no shipping (counter pickup)",
    conditions: { entity: "gd", destination: "domestic" },
    outcome: {
      coverage: "we-cover",
      carrier: "self",
      insurance: "default",
      note: "Boutique walk-in pickup. No shipping cost.",
    },
  },
  {
    id: "returns-inbound-customer-covers",
    priority: 70,
    label: "Inbound returns → customer covers",
    conditions: { direction: "inbound" },
    outcome: {
      coverage: "customer-covers",
      carrier: "any",
      insurance: "default",
      note: "Default for customer-initiated returns. Override per-Inquiry when a faulty / cert-mismatch return resolves it on us.",
    },
  },

  /* ─── Catch-all defaults per entity ─── */
  {
    id: "br-default",
    priority: 1000,
    label: "BR default",
    conditions: { entity: "br" },
    outcome: {
      coverage: "we-cover",
      carrier: "fedex",
      insurance: "default",
      note: "Trade-side default. FedEx Priority + standard insurance.",
    },
  },
  {
    id: "oj-default",
    priority: 1010,
    label: "OJ default",
    conditions: { entity: "oj" },
    outcome: {
      coverage: "split-50-50",
      carrier: "dhl",
      insurance: "default",
      note: "Atelier default. 50/50 split on shipping for B2B; DHL Express.",
    },
  },
  {
    id: "gd-default",
    priority: 1020,
    label: "GD default",
    conditions: { entity: "gd" },
    outcome: {
      coverage: "we-cover",
      carrier: "tnt",
      insurance: "default",
      note: "Boutique default for international shipments. TNT + standard insurance.",
    },
  },
];

/* ─── Resolver ─── */

import { getPolicyOverride, setPolicyOverride } from "@/data/policy-overrides";

export type ResolvedShippingRule = {
  rule: ShippingRule;
  matched: boolean;
  hasOverride: boolean;
  /** True when the winning rule was created by the operator (not seeded). */
  isUserRule: boolean;
};

function matches(conditions: ShipmentConditions, input: ShipmentConditions): boolean {
  if (conditions.entity && conditions.entity !== input.entity) return false;
  if (conditions.destination && conditions.destination !== input.destination) return false;
  if (conditions.direction && conditions.direction !== input.direction) return false;
  if (conditions.tier && conditions.tier !== input.tier) return false;
  if (conditions.itemValueAtLeastEur !== undefined) {
    if (input.itemValueAtLeastEur === undefined) return false;
    if (input.itemValueAtLeastEur < conditions.itemValueAtLeastEur) return false;
  }
  return true;
}

/** Merge a stored outcome override (if any) into the seeded rule. */
export function applyShippingRuleOverride(rule: ShippingRule): { rule: ShippingRule; edited: boolean } {
  const stored = getPolicyOverride<ShipmentOutcome>(`shipping:rule:${rule.id}`);
  if (!stored || Object.keys(stored).length === 0) return { rule, edited: false };
  return { rule: { ...rule, outcome: { ...rule.outcome, ...stored } }, edited: true };
}

/* ─── Operator-created rules (Layer 1.5) ─── */

const USER_RULES_KEY = "shipping:user-rules";

/** Operator-added rules persist as a list under sprks.policy-overrides.v1.
    Use the `user-` id prefix so the UI can distinguish them from seeded
    rules (gives delete affordance + lets conditions be edited freely). */
export function getUserShippingRules(): ShippingRule[] {
  const stored = getPolicyOverride<ShippingRule[]>(USER_RULES_KEY) as unknown as ShippingRule[] | undefined;
  return Array.isArray(stored) ? stored : [];
}

export function setUserShippingRules(rules: ShippingRule[]): void {
  setPolicyOverride<ShippingRule[]>(USER_RULES_KEY, rules as unknown as Partial<ShippingRule[]>);
}

export function isUserShippingRule(id: string): boolean {
  return id.startsWith("user-");
}

/** Combined seeded + user list, sorted by priority (first-match-wins). */
export function getAllShippingRules(): ShippingRule[] {
  return [...SHIPPING_RULES, ...getUserShippingRules()].sort((a, b) => a.priority - b.priority);
}

export function resolveShippingRule(input: ShipmentConditions): ResolvedShippingRule {
  for (const r of getAllShippingRules()) {
    if (matches(r.conditions, input)) {
      const { rule, edited } = applyShippingRuleOverride(r);
      return { rule, matched: true, hasOverride: edited, isUserRule: isUserShippingRule(r.id) };
    }
  }
  /* Should never reach here because of the catch-all entity defaults,
     but stay defensive. */
  return {
    rule: {
      id: "fallback",
      priority: 9999,
      label: "Unmatched fallback",
      conditions: {},
      outcome: { coverage: "customer-covers", carrier: "any", insurance: "default" },
    },
    matched: false,
    hasOverride: false,
    isUserRule: false,
  };
}

/* ─── Display helpers ─── */

export const COVERAGE_LABEL: Record<ShipmentCoverage, string> = {
  "we-cover": "We cover",
  "customer-covers": "Customer covers",
  "split-50-50": "Split 50/50",
  "consolidated-service": "Consolidated service",
};

export const CARRIER_LABEL: Record<CarrierCode | "any", string> = {
  "fedex": "FedEx",
  "dhl": "DHL",
  "malca-amit": "Malca-Amit",
  "tnt": "TNT",
  "self": "Self / pickup",
  "any": "Any carrier",
};

export const INSURANCE_LABEL: Record<InsuranceModel, string> = {
  "default": "Default",
  "uplift": "Uplift",
  "full-replacement": "Full replacement",
};

export function formatShipmentSummary(o: ShipmentOutcome): string {
  if (o.coverage === "consolidated-service") {
    const pct = o.consolidatedFeePct !== undefined ? `${o.consolidatedFeePct}%` : "";
    const loss = o.consolidatedLossCoverage ? " · 100% loss covered" : "";
    return `Consolidated ${pct}${loss} · ${CARRIER_LABEL[o.carrier]}`;
  }
  return `${COVERAGE_LABEL[o.coverage]} · ${CARRIER_LABEL[o.carrier]} · ${INSURANCE_LABEL[o.insurance]} insurance`;
}
