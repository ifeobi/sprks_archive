/* Return Policy engine — 4-layer hierarchy per
   src/docs/briefs/return-policies.md.

   Resolution order (most specific wins):
     1. Per-item override     — set on the item itself
     2. Item-group policy     — by product category
     3. Entity default        — per BR / OJ / GD
     4. System fallback       — hard-coded "no return"

   This file owns the shape, the seed for entity+group policies, and
   the resolve() helper. Per-item overrides live on the item record
   when present; the storefront + Inquiry detail + Cockpit
   exception-review consume the resolved policy. */

export type ReturnableMode = "yes" | "no" | "faulty-only";

export type ReturnReason =
  | "change-of-mind"
  | "faulty"
  | "cert-mismatch"
  | "size-wrong"
  | "not-as-described"
  | "other";

export type RequiredProof =
  | "original-receipt"
  | "original-packaging"
  | "rfid-scan"
  | "cert"
  | "photo-of-defect";

export type ReturnPolicy = {
  returnable: ReturnableMode;
  /** null = unlimited window; only meaningful when returnable !== "no". */
  windowDays: number | null;
  /** Reasons accepted by the storefront "+ Return" portal. Empty = none. */
  acceptedReasons: ReturnReason[];
  /** Restocking fee — either % of sale value or flat amount. */
  restockingFee:
    | { kind: "percent"; pct: number }
    | { kind: "flat"; amount: number; currency: "EUR" | "USD" | "GBP" | "AED" }
    | { kind: "none" };
  /** Who covers return shipping. Resolved by shipping-policy.md when
      set to "policy" — we just reference it here. */
  shippingCoverage: "we-cover" | "customer-covers" | "split" | "policy";
  /** Proof types the operator/portal requires before accepting. */
  requiredProof: RequiredProof[];
  /** Operator override permitted at run-time? false = locked policy. */
  overrideAllowed: boolean;
  /** Human-readable label shown in the policy resolver UI. */
  note?: string;
};

/* ─── System fallback ─── */

export const SYSTEM_FALLBACK_POLICY: ReturnPolicy = {
  returnable: "no",
  windowDays: null,
  acceptedReasons: [],
  restockingFee: { kind: "none" },
  shippingCoverage: "customer-covers",
  requiredProof: [],
  overrideAllowed: false,
  note: "Final-sale default. Most jewelry / diamonds don't accept returns. Override at any higher layer to relax.",
};

/* ─── Entity defaults ─── */

export const ENTITY_DEFAULT_POLICIES: Record<"br" | "oj" | "gd", ReturnPolicy> = {
  br: {
    returnable: "faulty-only",
    windowDays: 7,
    acceptedReasons: ["cert-mismatch", "faulty"],
    restockingFee: { kind: "none" },
    shippingCoverage: "we-cover",
    requiredProof: ["cert", "rfid-scan"],
    overrideAllowed: true,
    note: "Trade wholesale. Returns only for cert mismatch or quality complaint. Insurance + RFID cover the round trip.",
  },
  oj: {
    returnable: "yes",
    windowDays: 14,
    acceptedReasons: ["change-of-mind", "size-wrong", "not-as-described", "faulty"],
    restockingFee: { kind: "percent", pct: 15 },
    shippingCoverage: "customer-covers",
    requiredProof: ["original-receipt", "original-packaging"],
    overrideAllowed: true,
    note: "Consumer-side e-commerce. 14-day cooling-off per EU consumer law. 15% restocking on change-of-mind.",
  },
  gd: {
    returnable: "yes",
    windowDays: 7,
    acceptedReasons: ["size-wrong", "faulty"],
    restockingFee: { kind: "percent", pct: 20 },
    shippingCoverage: "customer-covers",
    requiredProof: ["original-receipt"],
    overrideAllowed: true,
    note: "Paris boutique walk-in. 7-day exchange or refund; size-wrong is the dominant reason. 20% restocking after 3 days.",
  },
};

/* ─── Item-group policies (override entity default by item category) ─── */

export type ItemGroup =
  | "loose-diamond-natural"
  | "loose-diamond-lab"
  | "colored-gem"
  | "jewelry-bridal"
  | "jewelry-fashion"
  | "watch";

export const ITEM_GROUP_LABELS: Record<ItemGroup, string> = {
  "loose-diamond-natural": "Loose diamonds — natural",
  "loose-diamond-lab": "Loose diamonds — lab-grown",
  "colored-gem": "Colored gemstones",
  "jewelry-bridal": "Jewelry — bridal / engagement",
  "jewelry-fashion": "Jewelry — fashion",
  "watch": "Watches",
};

export const ITEM_GROUP_POLICIES: Partial<Record<ItemGroup, ReturnPolicy>> = {
  "jewelry-bridal": {
    returnable: "no",
    windowDays: null,
    acceptedReasons: [],
    restockingFee: { kind: "none" },
    shippingCoverage: "customer-covers",
    requiredProof: [],
    overrideAllowed: true,
    note: "Engagement / wedding pieces — final sale. Custom sizing + emotional context make exchange unworkable.",
  },
  "watch": {
    returnable: "faulty-only",
    windowDays: 30,
    acceptedReasons: ["faulty"],
    restockingFee: { kind: "none" },
    shippingCoverage: "we-cover",
    requiredProof: ["original-receipt", "photo-of-defect"],
    overrideAllowed: false,
    note: "Manufacturer warranty applies. 30-day return window on faults only; non-fault returns go through the brand.",
  },
  "loose-diamond-lab": {
    returnable: "yes",
    windowDays: 30,
    acceptedReasons: ["change-of-mind", "cert-mismatch", "not-as-described"],
    restockingFee: { kind: "percent", pct: 10 },
    shippingCoverage: "split",
    requiredProof: ["cert"],
    overrideAllowed: true,
    note: "Lab-grown stones depreciate faster + market is liquid. More forgiving return window than naturals.",
  },
};

/* ─── Resolver ─── */

import { getPolicyOverride } from "@/data/policy-overrides";

export type PolicyLayer = "per-item" | "item-group" | "entity-default" | "system-fallback";

export type ResolvedPolicy = {
  policy: ReturnPolicy;
  layer: PolicyLayer;
  layerLabel: string;
  /** True when ANY upstream layer in the resolved policy carries a
      localStorage override. Drives the "edited" badge in the resolver
      preview + on cards. */
  hasOverride: boolean;
};

/** Apply a localStorage override (if any) to a baseline policy. */
function withOverride(baseline: ReturnPolicy, key: string): { policy: ReturnPolicy; overridden: boolean } {
  const patch = getPolicyOverride<ReturnPolicy>(key);
  if (!patch || Object.keys(patch).length === 0) {
    return { policy: baseline, overridden: false };
  }
  return { policy: { ...baseline, ...patch }, overridden: true };
}

/** Resolve the return policy that applies to an item at a given
    entity, optionally with a per-item override.
    Most specific layer wins — per-item beats group beats entity
    beats system fallback. Each layer also consults
    sprks.policy-overrides.v1 (Settings → Policies edit affordances). */
export function resolveReturnPolicy(args: {
  entity: "br" | "oj" | "gd";
  itemGroup?: ItemGroup;
  perItemOverride?: ReturnPolicy | null;
}): ResolvedPolicy {
  if (args.perItemOverride) {
    return {
      policy: args.perItemOverride,
      layer: "per-item",
      layerLabel: "Per-item override",
      hasOverride: true,
    };
  }
  if (args.itemGroup) {
    /* Layer 2 — item-group policy. Three sub-cases:
         (a) Seed has a baseline + storage has a patch → merge.
         (b) Seed has a baseline + no patch → use baseline.
         (c) No seed baseline + storage has a full patch → operator
             added a brand-new item-group policy via Settings →
             Return Policies "+ Add policy". */
    const seeded = ITEM_GROUP_POLICIES[args.itemGroup];
    const stored = getPolicyOverride<ReturnPolicy>(`return:item-group:${args.itemGroup}`);
    if (seeded) {
      const { policy, overridden } = withOverride(seeded, `return:item-group:${args.itemGroup}`);
      return {
        policy,
        layer: "item-group",
        layerLabel: `Group: ${ITEM_GROUP_LABELS[args.itemGroup]}${overridden ? " · edited" : ""}`,
        hasOverride: overridden,
      };
    }
    if (stored && Object.keys(stored).length > 0) {
      return {
        policy: { ...SYSTEM_FALLBACK_POLICY, ...stored },
        layer: "item-group",
        layerLabel: `Group: ${ITEM_GROUP_LABELS[args.itemGroup]} · added`,
        hasOverride: true,
      };
    }
  }
  const entityBaseline = ENTITY_DEFAULT_POLICIES[args.entity];
  if (entityBaseline) {
    const { policy, overridden } = withOverride(entityBaseline, `return:entity:${args.entity}`);
    return {
      policy,
      layer: "entity-default",
      layerLabel: `${args.entity.toUpperCase()} default${overridden ? " · edited" : ""}`,
      hasOverride: overridden,
    };
  }
  const { policy, overridden } = withOverride(SYSTEM_FALLBACK_POLICY, "return:fallback");
  return {
    policy,
    layer: "system-fallback",
    layerLabel: `System fallback${overridden ? " · edited" : ""}`,
    hasOverride: overridden,
  };
}

/** Human-readable summary line for a resolved policy. */
export function formatReturnPolicySummary(p: ReturnPolicy): string {
  if (p.returnable === "no") return "No returns — final sale";
  const window = p.windowDays === null ? "Open-ended" : `${p.windowDays}d`;
  const fee =
    p.restockingFee.kind === "none" ? "no fee"
    : p.restockingFee.kind === "percent" ? `${p.restockingFee.pct}% restocking`
    : `${p.restockingFee.currency === "USD" ? "$" : "€"}${p.restockingFee.amount} flat fee`;
  const mode = p.returnable === "faulty-only" ? "Faulty only" : "Open returns";
  return `${mode} · ${window} · ${fee}`;
}
