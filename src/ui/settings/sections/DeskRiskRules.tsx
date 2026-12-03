"use client";

import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";

/* ═══ DeskRiskRules — how contacts get classified ═══

   The Contacts page shows Low/Medium/High/Blocked risk pills, but the
   rules that decide the tier had no UI until now. This section surfaces
   the rule engine: each risk tier has a set of conditions, ORed together.
   Rules evaluate on every contact action (new deal, overdue invoice,
   sanctions-list refresh). */

type Rule = {
  label: string;
  tone: PillTone;
  conditions: string[];
  action: string;
  active: boolean;
};

const TIERS: Rule[] = [
  {
    label: "Low",
    tone: "green",
    conditions: [
      "no overdue invoices in the last 12 months",
      "all KYC docs valid and not expiring < 90 days",
      "credit utilization < 60%",
    ],
    action: "Full credit limit, self-serve quotes, no approval gates",
    active: true,
  },
  {
    label: "Medium",
    tone: "blue",
    conditions: [
      "any overdue invoice > 7 days OR",
      "KYC doc expiring within 90 days OR",
      "credit utilization 60–85%",
    ],
    action: "Standard credit, manager notified on deals > €50K",
    active: true,
  },
  {
    label: "High",
    tone: "orange",
    conditions: [
      "overdue invoice > 30 days OR",
      "KYC doc expired OR",
      "credit utilization > 85% OR",
      "3+ chargebacks in 12 months",
    ],
    action: "Credit reduced to 25% of limit, all deals need manager approval",
    active: true,
  },
  {
    label: "Blocked",
    tone: "red",
    conditions: [
      "overdue > 90 days OR",
      "sanctions list match OR",
      "fraud dispute unresolved OR",
      "manual block by admin",
    ],
    action: "No credit, all inquiries blocked, read-only in Contacts list",
    active: true,
  },
];

export function DeskRiskRules() {
  const toast = useToast();
  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        How the Low / Medium / High / Blocked pills on Contacts get computed.
        Rules are OR-ed within a tier, and a contact always picks the highest matching tier.
      </div>

      <div className="space-y-3">
        {TIERS.map((t) => (
          <div key={t.label} className="bg-white border border-gray-200 rounded-lg overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-2.5 border-b border-gray-100">
              <Pill t={t.tone}>{t.label}</Pill>
              <span className="text-[11px] text-gray-500 flex-1 truncate">{t.action}</span>
              <button
                onClick={() => toast.show(`Toggle ${t.label}`)}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-600 hover:bg-gray-50"
              >
                {t.active ? "On" : "Off"}
              </button>
            </div>
            <div className="px-4 py-2.5 space-y-1">
              {t.conditions.map((c, i) => (
                <div key={i} className="flex items-start gap-2 text-[11px] text-gray-600">
                  <span className="text-gray-300 mt-0.5">•</span>
                  <span>{c}</span>
                </div>
              ))}
              <button
                onClick={() => toast.show(`Edit ${t.label} conditions`)}
                className="mt-1.5 text-[10px] font-medium text-gray-500 hover:text-gray-800"
              >
                Edit conditions →
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* ── Global policy ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Global policy</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          {([
            { label: "Evaluation cadence", value: "On change + daily 04:00 CET", desc: "Every write to a contact plus a nightly full-table sweep" },
            { label: "Manual override", value: "Admin only", desc: "Ben and Managers can pin a tier regardless of rules" },
            { label: "Tier escalation notification", value: "Manager + salesperson", desc: "Email + Desk inbox ticket when a contact escalates" },
            { label: "De-escalation delay", value: "14 days", desc: "A contact must satisfy the lower tier for 14 days before dropping" },
          ] as const).map((r) => (
            <div key={r.label} className="flex items-center gap-3 py-0.5">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
                <div className="text-[10px] text-gray-400">{r.desc}</div>
              </div>
              <span className="text-[11px] font-medium text-gray-700 text-right">{r.value}</span>
              <button
                onClick={() => toast.show(`Edit ${r.label}`)}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
