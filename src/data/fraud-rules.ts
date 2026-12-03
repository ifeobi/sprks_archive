/* Fraud Rules engine — Tier-2 of the four-tier fraud-signal model.
   Per src/docs/briefs/fraud-signals.md.

   The four tiers in full:
     • Tier 1 — Storefront platform / payment processor (webhook-fed).
       Shopify Radar, Stripe Radar, Adyen RevenueProtect etc. push a
       fraudRiskScore (0–100) into the Inquiry. We don't compute this
       — we react to it.
     • Tier 2 — SPRKS-side configurable rules (this file). Operator-
       owned conditions evaluated on every new Inquiry from the
       storefront / Inbox.
     • Tier 3 — Operator manual flag. Staff sees a pattern, clicks
       "Flag for review" on the Inquiry. Lives in the Inquiry UI,
       not here.
     • Tier 4 — Post-fact chargeback. Bank pushes a chargeback weeks
       later; the original Inquiry retroactively flags. Lives in the
       payments webhook, not here.

   Any tier trips → Inquiry goes On hold (visible, not hidden) per
   the brief. */

export type FraudAction = "auto-hold" | "flag-for-review" | "log-only";

export type FraudConditions = {
  /** True = customer's first interaction (no prior closed deals). */
  firstTimeBuyer?: boolean;
  /** Inquiry value EUR — match when input value >= this. */
  valueAtLeastEur?: number;
  /** Inquiry value EUR — match when input value <= this. */
  valueAtMostEur?: number;
  /** True = ship-to country !== bill-to country. */
  shippingCountryDifferent?: boolean;
  /** Match when customer's prior chargeback rate (0–100) >= this. */
  customerChargebackRatePctAtLeast?: number;
  /** Match when Tier-1 fraudRiskScore (0–100) >= this. */
  storefrontRiskScoreAtLeast?: number;
};

export type FraudRule = {
  id: string;
  priority: number;
  label: string;
  conditions: FraudConditions;
  outcome: { action: FraudAction; note?: string };
};

/* ─── Seeded rules ─── */

export const FRAUD_RULES: FraudRule[] = [
  {
    id: "tier1-very-high",
    priority: 10,
    label: "Tier-1 risk score ≥ 80 → auto-hold",
    conditions: { storefrontRiskScoreAtLeast: 80 },
    outcome: {
      action: "auto-hold",
      note: "Shopify / Stripe / Adyen Radar already saw enough to flag this red. We don't second-guess the platform.",
    },
  },
  {
    id: "first-time-high-value",
    priority: 20,
    label: "First-time buyer + ≥ €50K → auto-hold",
    conditions: { firstTimeBuyer: true, valueAtLeastEur: 50_000 },
    outcome: {
      action: "auto-hold",
      note: "No prior history + diamond-trade size. Always operator-verify before SI commit.",
    },
  },
  {
    id: "shipping-mismatch-high-value",
    priority: 30,
    label: "Ship-to ≠ bill-to + ≥ €25K → auto-hold",
    conditions: { shippingCountryDifferent: true, valueAtLeastEur: 25_000 },
    outcome: {
      action: "auto-hold",
      note: "Cross-border address mismatch on a high-value order is the classic chargeback pattern. Verify both addresses + identity.",
    },
  },
  {
    id: "tier1-medium",
    priority: 40,
    label: "Tier-1 risk score ≥ 50 → flag for review",
    conditions: { storefrontRiskScoreAtLeast: 50 },
    outcome: {
      action: "flag-for-review",
      note: "Mid-tier platform signal — surface for operator eyes-on but don't auto-block.",
    },
  },
  {
    id: "prior-chargeback",
    priority: 50,
    label: "Prior chargeback rate ≥ 5% → flag for review",
    conditions: { customerChargebackRatePctAtLeast: 5 },
    outcome: {
      action: "flag-for-review",
      note: "Customer has a history of disputes. Doesn't auto-block (could be legitimate) but operator should look.",
    },
  },
  {
    id: "first-time-medium-value",
    priority: 60,
    label: "First-time buyer + €5K–50K → flag for review",
    conditions: { firstTimeBuyer: true, valueAtLeastEur: 5_000, valueAtMostEur: 50_000 },
    outcome: {
      action: "flag-for-review",
      note: "Mid-value first order — KYC + payment-method check before fulfillment.",
    },
  },
  {
    id: "shipping-mismatch-low-value",
    priority: 70,
    label: "Ship-to ≠ bill-to (any value) → log only",
    conditions: { shippingCountryDifferent: true },
    outcome: {
      action: "log-only",
      note: "Address mismatch alone isn't suspicious (gifts, business shipments). Logged for pattern-detection only.",
    },
  },
];

/* ─── Resolver ─── */

import { getPolicyOverride, setPolicyOverride } from "@/data/policy-overrides";
import { registerUndoApplier } from "@/ui/chrome/undoPersistence";

export type ResolvedFraudRule = {
  rule: FraudRule | null;
  matched: boolean;
  hasOverride: boolean;
  /** True when the winning rule was created by the operator (not seeded). */
  isUserRule: boolean;
};

function matches(c: FraudConditions, input: FraudConditions): boolean {
  if (c.firstTimeBuyer !== undefined && c.firstTimeBuyer !== input.firstTimeBuyer) return false;
  if (c.shippingCountryDifferent !== undefined && c.shippingCountryDifferent !== input.shippingCountryDifferent) return false;
  if (c.valueAtLeastEur !== undefined) {
    if (input.valueAtLeastEur === undefined) return false;
    if (input.valueAtLeastEur < c.valueAtLeastEur) return false;
  }
  if (c.valueAtMostEur !== undefined) {
    if (input.valueAtLeastEur === undefined) return false;
    if (input.valueAtLeastEur > c.valueAtMostEur) return false;
  }
  if (c.customerChargebackRatePctAtLeast !== undefined) {
    if (input.customerChargebackRatePctAtLeast === undefined) return false;
    if (input.customerChargebackRatePctAtLeast < c.customerChargebackRatePctAtLeast) return false;
  }
  if (c.storefrontRiskScoreAtLeast !== undefined) {
    if (input.storefrontRiskScoreAtLeast === undefined) return false;
    if (input.storefrontRiskScoreAtLeast < c.storefrontRiskScoreAtLeast) return false;
  }
  return true;
}

/** Merge a stored outcome override (if any) into the seeded rule. */
export function applyFraudRuleOverride(rule: FraudRule): { rule: FraudRule; edited: boolean } {
  const stored = getPolicyOverride<FraudRule["outcome"]>(`fraud:rule:${rule.id}`);
  if (!stored || Object.keys(stored).length === 0) return { rule, edited: false };
  return { rule: { ...rule, outcome: { ...rule.outcome, ...stored } }, edited: true };
}

/* ─── Operator-created rules (Layer 1.5) ─── */

const USER_RULES_KEY = "fraud:user-rules";

export function getUserFraudRules(): FraudRule[] {
  const stored = getPolicyOverride<FraudRule[]>(USER_RULES_KEY) as unknown as FraudRule[] | undefined;
  return Array.isArray(stored) ? stored : [];
}

export function setUserFraudRules(rules: FraudRule[]): void {
  setPolicyOverride<FraudRule[]>(USER_RULES_KEY, rules as unknown as Partial<FraudRule[]>);
}

export function isUserFraudRule(id: string): boolean {
  return id.startsWith("user-");
}

/* Cross-reload applier — after a refresh, an undone rule-delete replays here
   from its persisted { kind: "restore-fraud-rule", payload: rule }. Guards a
   double-run so it can't duplicate a rule that already came back. */
registerUndoApplier("restore-fraud-rule", (payload) => {
  const rule = payload as FraudRule;
  const current = getUserFraudRules();
  if (!current.some((r) => r.id === rule.id)) {
    setUserFraudRules([rule, ...current]);
  }
});

/** Combined seeded + user list, sorted by priority (first-match-wins). */
export function getAllFraudRules(): FraudRule[] {
  return [...FRAUD_RULES, ...getUserFraudRules()].sort((a, b) => a.priority - b.priority);
}

export function resolveFraudRule(input: FraudConditions): ResolvedFraudRule {
  for (const r of getAllFraudRules()) {
    if (matches(r.conditions, input)) {
      const { rule, edited } = applyFraudRuleOverride(r);
      return { rule, matched: true, hasOverride: edited, isUserRule: isUserFraudRule(r.id) };
    }
  }
  return { rule: null, matched: false, hasOverride: false, isUserRule: false };
}

/* ─── Display helpers ─── */

export const ACTION_LABEL: Record<FraudAction, string> = {
  "auto-hold": "Auto-hold",
  "flag-for-review": "Flag for review",
  "log-only": "Log only",
};

export const ACTION_TONE: Record<FraudAction, string> = {
  "auto-hold": "bg-red-100 text-red-700",
  "flag-for-review": "bg-orange-100 text-orange-700",
  "log-only": "bg-gray-100 text-gray-700",
};
