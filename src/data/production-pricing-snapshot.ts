"use client";

import { resolvedPricing } from "@/data/jewels-pricing-resolved";
import {
  getEffectiveCatalog,
  getEffectiveClientOverride,
  getEffectiveProfile,
  getEffectiveWorkType,
} from "@/data/pricing-overrides";
import { computeSettingPrice } from "@/data/service-rate-cards";
import {
  alloyPriceG,
  computeProductionCost,
  entityForBrand,
  type CostingCard,
  type ProductionPricingSnapshot,
} from "@/data/production-costing";

type SnapshotCard = CostingCard & { clientId?: string | number | null };

/** Browser adapter for the current SPRKS settings stores. It captures their
    resolved values once, then the pure costing kernel owns all later reads. */
export function captureProductionPricingSnapshot(
  card: SnapshotCard,
): ProductionPricingSnapshot {
  const costingConfig = structuredClone(resolvedPricing());
  const clientOverride = getEffectiveClientOverride(card.clientId);
  const profileId = clientOverride?.profileId ?? "standard";
  const workTypeId = clientOverride?.workTypeId ?? "full_build";
  const settingQuote = card.setting
    ? computeSettingPrice({
        entity: entityForBrand(card.org),
        technique: card.setting.technique,
        count: card.setting.count,
        sizeBand: card.setting.sizeBand,
        risk: card.setting.risk,
        stoneValueEur: card.setting.stoneValueEur ?? null,
      })
    : null;
  const executionRates = {
    metalPriceG: alloyPriceG(card.metal.includes("/") ? card.metal.split("/")[0] : card.metal),
    settingRateAvailable: settingQuote ? settingQuote.totalEur != null : null,
  };
  return {
    version: 1,
    capturedAt: new Date().toISOString(),
    costingConfig,
    atelierPriceBook: structuredClone({
      catalog: getEffectiveCatalog(),
      profile: getEffectiveProfile(profileId),
      workType: getEffectiveWorkType(workTypeId),
      clientOverride: clientOverride ?? null,
    }),
    executionRates,
    submittedCost: computeProductionCost(card, costingConfig, executionRates),
  };
}
