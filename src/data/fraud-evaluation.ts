/* Fraud evaluation glue — bridges the Tier-2 Fraud Rules engine
   (src/data/fraud-rules.ts) into the actual point of decision: every
   new Inquiry creation. Per src/docs/briefs/fraud-signals.md.

   Two consumers today:
     • DeskStore.createDeal — manual / Inbox-spawned Inquiries
     • DeskStore.ingestStorefrontOrder — Shopify / configurator / auction

   Both pass through evaluateFraudOnDraft() which:
     1. Computes FraudConditions from the draft + the existing deals list
        (first-time-buyer detection needs the contact's deal history)
     2. Runs resolveFraudRule() (which already merges localStorage edits)
     3. Returns a Block to attach to the new Deal — or undefined if the
        Inquiry passes Tier-2 cleanly

   The Block uses the same {color, label} shape rendered everywhere else
   (Inquiry detail warning banner, Pipeline kanban tone). */

import { resolveFraudRule, ACTION_LABEL, type FraudConditions } from "@/data/fraud-rules";

export type FraudBlock = { color: "red" | "amber"; label: string };

/** Strip "$1,040" / "€2.740" / " 50K " etc. → numeric EUR-equivalent.
    USD/EUR treated as roughly equivalent for the purpose of fraud
    threshold matching (the rules are order-of-magnitude). When the
    real FX layer lands this becomes proper conversion. */
function parseValueToEur(value: string): number | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/[^0-9.,KkMm]/g, "");
  if (!cleaned) return undefined;
  // Handle K / M suffixes
  const lower = cleaned.toLowerCase();
  if (lower.endsWith("k")) {
    const n = parseFloat(lower.replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) ? n * 1_000 : undefined;
  }
  if (lower.endsWith("m")) {
    const n = parseFloat(lower.replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) ? n * 1_000_000 : undefined;
  }
  // Otherwise: drop separators, parse as integer cents-ignored
  const n = parseFloat(cleaned.replace(/[,]/g, ""));
  return Number.isFinite(n) ? n : undefined;
}

export function evaluateFraudOnDraft(args: {
  contactId?: number;
  value: string;
  existingDealsForContact: number;
  /** Tier-1 score from storefront platform when available (Shopify Radar
      / Stripe Radar / Adyen RevenueProtect). Undefined for manual
      Inquiries. */
  storefrontRiskScore?: number;
  /** When the draft has a known shipping country mismatch (storefront
      orders that include both addresses). Undefined when unknown. */
  shippingCountryDifferent?: boolean;
  /** Customer's prior chargeback rate (0–100). Undefined when not yet
      tracked on the Contact record. */
  customerChargebackRatePct?: number;
}): { block: FraudBlock | undefined; matchedRuleId: string | null } {
  const conditions: FraudConditions = {
    firstTimeBuyer: args.contactId !== undefined ? args.existingDealsForContact === 0 : undefined,
    valueAtLeastEur: parseValueToEur(args.value),
    shippingCountryDifferent: args.shippingCountryDifferent,
    customerChargebackRatePctAtLeast: args.customerChargebackRatePct,
    storefrontRiskScoreAtLeast: args.storefrontRiskScore,
  };

  const resolved = resolveFraudRule(conditions);
  if (!resolved.rule) return { block: undefined, matchedRuleId: null };

  const action = resolved.rule.outcome.action;
  const ruleLabel = resolved.rule.label;

  if (action === "auto-hold") {
    return {
      block: { color: "red", label: `Auto-held — ${ruleLabel}` },
      matchedRuleId: resolved.rule.id,
    };
  }
  if (action === "flag-for-review") {
    return {
      block: { color: "amber", label: `Flagged — ${ruleLabel}` },
      matchedRuleId: resolved.rule.id,
    };
  }
  // log-only — no visible block, but we surface the matched rule id so
  // the caller can write an audit-log entry.
  return { block: undefined, matchedRuleId: resolved.rule.id };
}

/** Re-export for convenience so callers don't have to import twice. */
export { ACTION_LABEL };
