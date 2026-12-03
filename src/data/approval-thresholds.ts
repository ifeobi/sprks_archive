/* ═══ Approval Thresholds — Operations admin source of truth ═══
   Per briefs/work-orders-br.md §5.13 + briefs/settings-operations-wo.md §5.

   Rules fire when a Drafted WO advances to Dispatched / In House. v1
   stores all rules locally; full server-side approval workflow ships
   with operational primitives. */

export type ApprovalRuleTrigger = "value" | "first-time-contact" | "subtype" | "value-adjustment";

export type ApprovalRule = {
  id: string;
  name: string;
  /** Which WO type this rule applies to. "*" matches any type. */
  woType: string;
  trigger: ApprovalRuleTrigger;
  /** Threshold in USD for value triggers. */
  valueUsd?: number;
  /** Sub-type pattern for subtype triggers (e.g. "hpht-colour"). */
  subtype?: string;
  /** Default approver — user code (e.g. "BEN", "ASM"). */
  approver: string;
  /** Auto-escalate after N hours if approver hasn't responded. */
  escalateHours?: number;
  active: boolean;
};

const DEFAULT_RULES: ApprovalRule[] = [
  {
    id: "rule-1",
    name: "Lab Submission ≥ €100K declared",
    woType: "lab",
    trigger: "value",
    valueUsd: 100_000,
    approver: "BEN",
    escalateHours: 24,
    active: true,
  },
  {
    id: "rule-2",
    name: "Polisher first-time contact",
    woType: "polisher",
    trigger: "first-time-contact",
    approver: "BEN",
    escalateHours: 48,
    active: true,
  },
  {
    id: "rule-3",
    name: "Treatment HPHT colour batch",
    woType: "treatment",
    trigger: "subtype",
    subtype: "hpht-colour",
    approver: "BEN",
    escalateHours: 72,
    active: true,
  },
  {
    id: "rule-4",
    name: "Polisher value ≥ $50K",
    woType: "polisher",
    trigger: "value",
    valueUsd: 50_000,
    approver: "BEN",
    escalateHours: 24,
    active: true,
  },
  {
    id: "rule-5",
    name: "Shipping insurance ≥ €200K",
    woType: "shipping",
    trigger: "value",
    valueUsd: 200_000,
    approver: "BEN",
    escalateHours: 12,
    active: true,
  },
  {
    id: "rule-6",
    name: "Cost adjustment > 25% over estimate",
    woType: "*",
    trigger: "value-adjustment",
    valueUsd: 25,
    approver: "BEN",
    escalateHours: 24,
    active: true,
  },
];

const KEY = "br-approval-thresholds-v1";
const EVENT = "br-approval-thresholds-changed";

import { createLiveArrayBacking } from "@/lib/supabase/liveArrayBacking";

const live = createLiveArrayBacking<ApprovalRule>("approval_thresholds", EVENT, {
  toScope: (r) => r.woType ?? null,
  isActive: (r) => r.active !== false,
});

export const hydrateApprovalRules = live.hydrate;
export const resetApprovalRulesCache = live.reset;

export function getApprovalRules(): ApprovalRule[] {
  const cached = live.current();
  if (cached) return cached.length > 0 ? cached : DEFAULT_RULES;
  if (typeof window === "undefined") return DEFAULT_RULES;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_RULES;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_RULES;
  } catch {
    return DEFAULT_RULES;
  }
}

export function saveApprovalRules(rules: ApprovalRule[]) {
  if (live.save(rules)) return;
  if (typeof window === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(rules));
  window.dispatchEvent(new Event(EVENT));
}

export function resetApprovalRules() {
  if (live.resetAll()) return;
  if (typeof window === "undefined") return;
  localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(EVENT));
}
