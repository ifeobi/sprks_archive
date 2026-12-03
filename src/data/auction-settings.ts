/* ═══ Auction HOUSE DEFAULTS ═══
   The values every NEW auction starts from — buyer's premium ladder, VAT,
   payment terms, invoice prefix, and the default consignor commission rates.

   Stored through the shared policy-override store (Supabase-backed when signed
   in, localStorage fallback otherwise), one key per field under the
   `auction-settings` kind, so each can be reset to default independently and
   show its own "edited" badge.

   IMPORTANT — these are DEFAULTS only. Each auction carries its OWN settings
   jsonb once it exists (auctions.data.settings); the bidding/settlement engine
   reads that per-auction copy, never this. Editing here changes what a freshly
   created auction inherits — the create-auction flow seeds an auction's
   settings from getAuctionDefaults(). Matches the SEED_AUCTIONS sample so an
   un-edited house behaves exactly like the sample auction. */

import {
  getPolicyOverride,
  setPolicyOverride,
  clearPolicyOverride,
} from "@/data/policy-overrides";
import type { BuyerPremiumTier } from "@/data/auctions";

export type AuctionHouseDefaults = {
  buyerPremiumTiers: BuyerPremiumTier[];
  vatPercentage: number;
  paymentDueDays: number;
  invoicePrefix: string;
  consignorRateIndividual: number;
  consignorRateCompany: number;
};

export const DEFAULT_AUCTION_DEFAULTS: AuctionHouseDefaults = {
  buyerPremiumTiers: [{ upTo: null, rate: 20 }],
  vatPercentage: 21,
  paymentDueDays: 7,
  invoicePrefix: "OJ",
  consignorRateIndividual: 15,
  consignorRateCompany: 12,
};

export type AuctionScalarField = Exclude<keyof AuctionHouseDefaults, "buyerPremiumTiers">;
type Field = keyof AuctionHouseDefaults;

const KEY: Record<Field, string> = {
  buyerPremiumTiers: "auction-settings:premium-tiers",
  vatPercentage: "auction-settings:vat",
  paymentDueDays: "auction-settings:payment-due-days",
  invoicePrefix: "auction-settings:invoice-prefix",
  consignorRateIndividual: "auction-settings:consignor-rate-individual",
  consignorRateCompany: "auction-settings:consignor-rate-company",
};

/** Resolve the live house defaults (override merged over the seeded baseline). */
export function getAuctionDefaults(): AuctionHouseDefaults {
  const tiers = getPolicyOverride<{ tiers: BuyerPremiumTier[] }>(KEY.buyerPremiumTiers)?.tiers;
  const num = (f: AuctionScalarField, base: number): number => {
    const v = getPolicyOverride<{ v: number }>(KEY[f])?.v;
    return typeof v === "number" && Number.isFinite(v) ? v : base;
  };
  const str = (f: AuctionScalarField, base: string): string => {
    const v = getPolicyOverride<{ v: string }>(KEY[f])?.v;
    return typeof v === "string" && v.trim() ? v : base;
  };
  return {
    buyerPremiumTiers: tiers && tiers.length > 0 ? tiers : DEFAULT_AUCTION_DEFAULTS.buyerPremiumTiers,
    vatPercentage: num("vatPercentage", DEFAULT_AUCTION_DEFAULTS.vatPercentage),
    paymentDueDays: num("paymentDueDays", DEFAULT_AUCTION_DEFAULTS.paymentDueDays),
    invoicePrefix: str("invoicePrefix", DEFAULT_AUCTION_DEFAULTS.invoicePrefix),
    consignorRateIndividual: num("consignorRateIndividual", DEFAULT_AUCTION_DEFAULTS.consignorRateIndividual),
    consignorRateCompany: num("consignorRateCompany", DEFAULT_AUCTION_DEFAULTS.consignorRateCompany),
  };
}

/** True when this field has been edited away from the seeded default. */
export function isAuctionDefaultEdited(field: Field): boolean {
  return getPolicyOverride(KEY[field]) !== undefined;
}

export function setAuctionPremiumTiers(tiers: BuyerPremiumTier[]): void {
  setPolicyOverride(KEY.buyerPremiumTiers, { tiers });
}

export function setAuctionScalar(field: AuctionScalarField, v: number | string): void {
  setPolicyOverride(KEY[field], { v });
}

export function resetAuctionDefault(field: Field): void {
  clearPolicyOverride(KEY[field]);
}
