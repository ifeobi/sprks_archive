/* Counterparty Trust Tier engine — drives PF requirement, payment
   timing, credit limit, approval threshold, and insurance default
   across Sales / Buy-back / Consignments / Returns flows.

   Per src/docs/briefs/counterparty-trust-tiers.md.

   Resolution order (most specific wins):
     1. Per-contact override   (lives on the Contact record)
     2. Per-entity override    (per BR / OJ / GD per tier)
     3. Tier default           (the four-tier baseline)

   Trust tier itself is set on each Contact (a single field). The
   policy that the tier resolves to is what this file defines. */

export type TrustTier = "vip" | "established" | "new-strong" | "new-weak";

export const TRUST_TIER_LABELS: Record<TrustTier, string> = {
  "vip": "VIP / first-name basis",
  "established": "Established",
  "new-strong": "New, strong reference",
  "new-weak": "New, weak / no reference",
};

export const TRUST_TIER_BLURB: Record<TrustTier, string> = {
  "vip": "Long-term partner, multi-year relationship, first-name basis. Rules bend in their favor.",
  "established": "Known counterparty, several deals closed, no red flags. Standard rules.",
  "new-strong": "First or second deal, but introduced by a trusted referrer or carries strong references.",
  "new-weak": "Cold inbound or no usable references. Treat as untrusted until track record builds.",
};

/* ─── Policy shape ─── */

export type ProformaRequirement = "skip" | "optional" | "recommended" | "required";
export type PaymentTiming =
  | "ship-before-pay"     /* B2B credit, goods leave first */
  | "pay-on-delivery"     /* Goods + payment cross at delivery */
  | "pay-before-ship"     /* Wire / card before goods leave the vault */
  | "pay-up-front-full";  /* No exceptions, including deposits */

export type ApprovalThreshold =
  | "operator"            /* Any operator can approve */
  | "manager"             /* Manager-level required */
  | "admin";              /* Owner / admin only */

export type InsuranceRequirement = "default" | "uplift" | "mandatory-full";

export type TrustTierPolicy = {
  proforma: ProformaRequirement;
  paymentTiming: PaymentTiming;
  /** Max open exposure across all docs for this counterparty in EUR. */
  creditLimitEur: number;
  /** Above this single-deal value (EUR), approval is required. */
  approvalAboveEur: number;
  approvalLevel: ApprovalThreshold;
  insurance: InsuranceRequirement;
  /** Human-readable note shown in the policy resolver UI. */
  note?: string;
};

/* ─── Tier defaults (Layer 3) ─── */

export const TIER_DEFAULT_POLICIES: Record<TrustTier, TrustTierPolicy> = {
  "vip": {
    proforma: "skip",
    paymentTiming: "ship-before-pay",
    creditLimitEur: 250_000,
    approvalAboveEur: 500_000,
    approvalLevel: "manager",
    insurance: "default",
    note: "BR's ~95% case. Goods often ship before payment under verbal terms. Deals are sealed by relationship, not paperwork.",
  },
  "established": {
    proforma: "optional",
    paymentTiming: "ship-before-pay",
    creditLimitEur: 75_000,
    approvalAboveEur: 100_000,
    approvalLevel: "manager",
    insurance: "default",
    note: "Standard B2B. Pro forma issued on request; payment timing negotiable per deal. Credit available after a few clean cycles.",
  },
  "new-strong": {
    proforma: "recommended",
    paymentTiming: "pay-on-delivery",
    creditLimitEur: 25_000,
    approvalAboveEur: 50_000,
    approvalLevel: "manager",
    insurance: "uplift",
    note: "Trust the referrer + KYC docs. Goods + payment cross at delivery; small credit unlocked after 2-3 successful deals.",
  },
  "new-weak": {
    proforma: "required",
    paymentTiming: "pay-before-ship",
    creditLimitEur: 0,
    approvalAboveEur: 10_000,
    approvalLevel: "admin",
    insurance: "mandatory-full",
    note: "No track record + no references. Wire must clear before goods leave the vault. Owner approves anything material.",
  },
};

/* ─── Per-entity overrides (Layer 2) ───
   Sparse map: only set when the entity bends the tier default.
   Example: SampleRetailCo (retail boutique) doesn't extend B2B credit even
   to "Established" tier — walk-in retail is cash / card. */

export const ENTITY_TIER_OVERRIDES: Partial<Record<"br" | "oj" | "gd", Partial<Record<TrustTier, Partial<TrustTierPolicy>>>>> = {
  gd: {
    "vip": {
      paymentTiming: "pay-on-delivery",
      creditLimitEur: 5_000,
      note: "Paris boutique — even VIPs settle at the till. Boutique rhythm means deals close in person, not on terms.",
    },
    "established": {
      paymentTiming: "pay-on-delivery",
      creditLimitEur: 0,
      note: "Walk-in retail doesn't extend B2B credit. Card / cash on the spot.",
    },
  },
  br: {
    "vip": {
      creditLimitEur: 500_000,
      note: "Diamond trade VIPs run on extended credit lines. Big deal sizes + tight margins; trust is the working capital.",
    },
  },
};

/* ─── Resolver ─── */

import { getPolicyOverride } from "@/data/policy-overrides";
import { formatMoney, readLocaleFromStorage } from "@/lib/format";

export type PolicyLayer = "per-contact" | "per-entity" | "tier-default";

export type ResolvedTrustTierPolicy = {
  policy: TrustTierPolicy;
  layer: PolicyLayer;
  layerLabel: string;
  hasOverride: boolean;
};

/** Resolve the trust-tier policy for a counterparty at an entity.
    Per-contact override wins (when present), then per-entity override
    on top of the tier default, then the tier default itself. Each
    layer also consults sprks.policy-overrides.v1 (Settings →
    Policies edit affordances). */
export function resolveTrustTierPolicy(args: {
  entity: "br" | "oj" | "gd";
  tier: TrustTier;
  perContactOverride?: Partial<TrustTierPolicy> | null;
}): ResolvedTrustTierPolicy {
  const baseline = TIER_DEFAULT_POLICIES[args.tier];
  const tierStorageOverride = getPolicyOverride<TrustTierPolicy>(`trust-tier:tier:${args.tier}`);
  const baselineWithOverride: TrustTierPolicy = { ...baseline, ...(tierStorageOverride ?? {}) };

  const entityOverrideSeed = ENTITY_TIER_OVERRIDES[args.entity]?.[args.tier];
  const entityStorageOverride = getPolicyOverride<TrustTierPolicy>(`trust-tier:entity-on:${args.entity}:${args.tier}`);
  const entityOverride = { ...(entityOverrideSeed ?? {}), ...(entityStorageOverride ?? {}) };

  const merged: TrustTierPolicy = { ...baselineWithOverride, ...entityOverride, ...(args.perContactOverride ?? {}) };

  const tierEdited = !!tierStorageOverride && Object.keys(tierStorageOverride).length > 0;
  const entityEdited = !!entityStorageOverride && Object.keys(entityStorageOverride).length > 0;

  if (args.perContactOverride && Object.keys(args.perContactOverride).length > 0) {
    return { policy: merged, layer: "per-contact", layerLabel: "Per-contact override", hasOverride: true };
  }
  if (Object.keys(entityOverride).length > 0) {
    return {
      policy: merged,
      layer: "per-entity",
      layerLabel: `${args.entity.toUpperCase()} override on ${TRUST_TIER_LABELS[args.tier]}${entityEdited ? " · edited" : ""}`,
      hasOverride: tierEdited || entityEdited,
    };
  }
  return {
    policy: merged,
    layer: "tier-default",
    layerLabel: `Tier default — ${TRUST_TIER_LABELS[args.tier]}${tierEdited ? " · edited" : ""}`,
    hasOverride: tierEdited,
  };
}

/* ─── Trust tier inference ───
   Until Contacts carry an explicit `trustTier` field, derive the tier
   from existing signals. Operators can override later via the Contact
   card. The heuristic favors caution — better to call a borderline
   contact "Established" than over-grant VIP exposure. */

export type TrustTierInferenceInput = {
  trustTier?: TrustTier | null;       /* explicit override wins */
  vip?: boolean;
  stars?: number;                     /* 0–3 trust-rating */
  kyc?: string;                       /* "L1" / "L2" / "L0" / undefined */
  deals?: number;                     /* count of closed deals with us */
};

export function inferTrustTier(c: TrustTierInferenceInput | undefined | null): TrustTier {
  if (!c) return "new-weak";
  if (c.trustTier) return c.trustTier;
  if (c.vip === true) return "vip";
  /* "Established" — has KYC L2 or several closed deals + at least 2 stars. */
  if ((c.kyc === "L2" || (c.deals ?? 0) >= 5) && (c.stars ?? 0) >= 2) return "established";
  /* "New, strong" — has decent KYC OR a couple of stars. */
  if (c.kyc === "L2" || c.kyc === "L1" || (c.stars ?? 0) >= 2) return "new-strong";
  return "new-weak";
}

/** Tailwind class pair for the small tier chip on Inbox / kanban cards.
    Mirrors the Policies tab card colour scheme so the visual is
    consistent across surfaces. */
export const TRUST_TIER_CHIP_CLASS: Record<TrustTier, string> = {
  "vip": "bg-emerald-100 text-emerald-700",
  "established": "bg-blue-100 text-blue-700",
  "new-strong": "bg-orange-100 text-orange-700",
  "new-weak": "bg-rose-100 text-rose-700",
};

/** Short label for the chip (8 chars max so it slots into compact rows). */
export const TRUST_TIER_SHORT: Record<TrustTier, string> = {
  "vip": "VIP",
  "established": "Established",
  "new-strong": "New +",
  "new-weak": "New ?",
};

/** One-line summary line for a resolved policy. */
export function formatTrustTierSummary(p: TrustTierPolicy): string {
  const pf = p.proforma === "skip" ? "PF skipped"
    : p.proforma === "optional" ? "PF optional"
    : p.proforma === "recommended" ? "PF recommended"
    : "PF required";
  const pay = p.paymentTiming === "ship-before-pay" ? "ship-before-pay"
    : p.paymentTiming === "pay-on-delivery" ? "pay-on-delivery"
    : p.paymentTiming === "pay-before-ship" ? "pay-before-ship"
    : "pay-up-front";
  const credit = p.creditLimitEur > 0 ? `${formatMoney(p.creditLimitEur, "EUR", { locale: readLocaleFromStorage() })} credit` : "no credit";
  return `${pf} · ${pay} · ${credit}`;
}
