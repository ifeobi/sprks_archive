/* Memo Policy engine — drives default memo term + extension rules +
   force-close authorization + sell-through margin transparency.

   Per src/docs/briefs/consignments-workflow.md §9.1–§9.4.

   Two directions:
     • out — CO (Consignment Out) — we lend goods to a counterparty.
     • in  — CI (Consignment In) — counterparty lends goods to us.

   Resolution order (most specific wins):
     1. Per-counterparty override   (lives on the Contact record)
     2. Per-entity per-direction    (the seeded matrix below)
     3. System fallback             (conservative floor) */

export type MemoDirection = "out" | "in";

export type ApprovalLevel = "operator" | "manager" | "admin";

export type MemoPolicy = {
  /** Default term in days when an operator issues a CO/CI without
      specifying memoExpiry. */
  defaultTermDays: number;
  /** Days an extension adds to the current expiry. */
  extensionDays: number;
  /** How many extensions an operator can grant before approval. */
  maxExtensions: number;
  /** Who can force-close (recall before expiry, declare loss, etc.). */
  forceCloseLevel: ApprovalLevel;
  /** Lower bound on counterparty trust tier eligible for memo at all.
      Empty / undefined = no tier gate (memo allowed for any tier). */
  minTier?: "vip" | "established" | "new-strong";
  /** For CO out: do we share the sell-through margin back to the
      consignor in a downstream invoice? Most consignors get aggregate
      sell-through reports, not per-deal margin. */
  shareSellThroughMargin: boolean;
  /** Does the memo's value count against the counterparty's trust-tier
      credit limit? Usually yes for CO out, no for CI in (since CI in
      means THEY took the risk). */
  countsAgainstCredit: boolean;
  /** Insurance default — same enum as trust-tier policies. */
  insurance: "default" | "uplift" | "mandatory-full";
  /** Human-readable note shown in the policy resolver UI. */
  note?: string;
};

/* ─── System fallback ─── */

export const SYSTEM_FALLBACK_MEMO_POLICY: MemoPolicy = {
  defaultTermDays: 7,
  extensionDays: 7,
  maxExtensions: 1,
  forceCloseLevel: "manager",
  minTier: "established",
  shareSellThroughMargin: false,
  countsAgainstCredit: true,
  insurance: "default",
  note: "Conservative floor. Applies when no entity policy exists for the direction. 7-day term + one 7-day extension; manager force-close.",
};

/* ─── Entity × direction defaults (Layer 2) ─── */

export const ENTITY_MEMO_POLICIES: Record<"br" | "oj" | "gd", Record<MemoDirection, MemoPolicy>> = {
  br: {
    out: {
      defaultTermDays: 7,
      extensionDays: 7,
      maxExtensions: 2,
      forceCloseLevel: "manager",
      minTier: "established",
      shareSellThroughMargin: false,
      countsAgainstCredit: true,
      insurance: "default",
      note: "Diamond trade — short memo for client viewing. VIPs get extensions on the phone; new counterparties don't qualify until they're Established.",
    },
    in: {
      defaultTermDays: 14,
      extensionDays: 14,
      maxExtensions: 2,
      forceCloseLevel: "manager",
      minTier: "vip",
      shareSellThroughMargin: false,
      countsAgainstCredit: false,
      insurance: "uplift",
      note: "Supplier sends BR stones on memo. Restricted to VIP suppliers (we're holding their goods); insurance uplift mandatory. CI doesn't tap our credit line.",
    },
  },
  oj: {
    out: {
      defaultTermDays: 14,
      extensionDays: 7,
      maxExtensions: 2,
      forceCloseLevel: "operator",
      minTier: "established",
      shareSellThroughMargin: false,
      countsAgainstCredit: true,
      insurance: "default",
      note: "Atelier customer review window — 14d default lets clients try a piece against their mood / partner / Mother's Day plan. Operator can recall.",
    },
    in: {
      defaultTermDays: 30,
      extensionDays: 14,
      maxExtensions: 3,
      forceCloseLevel: "manager",
      minTier: "established",
      shareSellThroughMargin: true,
      countsAgainstCredit: false,
      insurance: "default",
      note: "Lab-grown / hartenstein-diamonds.com 50-50 split — share sell-through transparency by default since the supplier shares the upside.",
    },
  },
  gd: {
    out: {
      defaultTermDays: 30,
      extensionDays: 14,
      maxExtensions: 1,
      forceCloseLevel: "operator",
      minTier: "established",
      shareSellThroughMargin: false,
      countsAgainstCredit: true,
      insurance: "default",
      note: "Paris boutique — Bertrand-takes-it-home rhythm. 30d gives space for the surprise dinner without becoming a parked stone.",
    },
    in: {
      defaultTermDays: 30,
      extensionDays: 14,
      maxExtensions: 2,
      forceCloseLevel: "manager",
      minTier: "established",
      shareSellThroughMargin: false,
      countsAgainstCredit: false,
      insurance: "default",
      note: "Estate / Antwerp Ateliers consignment for boutique window display. Long term + extensions for slow-moving rare pieces.",
    },
  },
};

/* ─── Resolver ─── */

import { getPolicyOverride } from "@/data/policy-overrides";

export type MemoPolicyLayer = "per-counterparty" | "per-entity" | "system-fallback";

export type ResolvedMemoPolicy = {
  policy: MemoPolicy;
  layer: MemoPolicyLayer;
  layerLabel: string;
  hasOverride: boolean;
};

/** Resolve the memo policy for an entity + direction (+ optional
    per-counterparty override). Per-counterparty wins, then per-entity,
    then system fallback. Each layer also consults
    sprks.policy-overrides.v1 (Settings → Memo Policies). */
export function resolveMemoPolicy(args: {
  entity: "br" | "oj" | "gd";
  direction: MemoDirection;
  perCounterpartyOverride?: Partial<MemoPolicy> | null;
}): ResolvedMemoPolicy {
  const entitySeed = ENTITY_MEMO_POLICIES[args.entity]?.[args.direction];
  const entityKey = `memo:entity-direction:${args.entity}:${args.direction}`;
  const entityStorageOverride = getPolicyOverride<MemoPolicy>(entityKey);
  const fallbackStorageOverride = getPolicyOverride<MemoPolicy>("memo:fallback");

  const fallback = { ...SYSTEM_FALLBACK_MEMO_POLICY, ...(fallbackStorageOverride ?? {}) };
  const baseline = entitySeed ? { ...entitySeed, ...(entityStorageOverride ?? {}) } : fallback;
  const merged: MemoPolicy = { ...baseline, ...(args.perCounterpartyOverride ?? {}) };

  const entityEdited = !!entityStorageOverride && Object.keys(entityStorageOverride).length > 0;
  const fallbackEdited = !!fallbackStorageOverride && Object.keys(fallbackStorageOverride).length > 0;

  if (args.perCounterpartyOverride && Object.keys(args.perCounterpartyOverride).length > 0) {
    return { policy: merged, layer: "per-counterparty", layerLabel: "Per-counterparty override", hasOverride: true };
  }
  if (entitySeed) {
    return {
      policy: merged,
      layer: "per-entity",
      layerLabel: `${args.entity.toUpperCase()} ${args.direction === "out" ? "CO out" : "CI in"} default${entityEdited ? " · edited" : ""}`,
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

/** One-line summary for a resolved policy. */
export function formatMemoPolicySummary(p: MemoPolicy): string {
  const ext = p.maxExtensions === 0 ? "no extensions" : `${p.maxExtensions} × ${p.extensionDays}d ext`;
  return `${p.defaultTermDays}d default · ${ext} · ${p.forceCloseLevel} force-close`;
}
