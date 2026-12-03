"use client";

import { getPolicyOverride } from "@/data/policy-overrides";
import { PRICING_DEFAULTS, type PricingDefaults } from "@/data/jewels-settings";

/** Browser resolver for the current operator-edited SPRKS production prices. */
export function resolvedPricing(): PricingDefaults {
  const out: PricingDefaults = { ...PRICING_DEFAULTS };
  for (const key of Object.keys(out) as Array<keyof PricingDefaults>) {
    const override = getPolicyOverride<{ v: number }>(`jewels-pricing:${key}`);
    if (override && typeof override.v === "number" && Number.isFinite(override.v)) {
      out[key] = override.v;
    }
  }
  return out;
}
