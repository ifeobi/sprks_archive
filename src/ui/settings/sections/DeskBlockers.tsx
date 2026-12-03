"use client";

import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";

/* ═══ DeskBlockers — Pipeline blocker definitions ═══

   Pipeline cards show red/amber blocker chips like "Cert mismatch",
   "Gold wire low", "Awaiting KYC". The types were hard-coded. This
   section lets admins edit them — name, severity, auto-resolve
   conditions, SLA before escalation. */

type Blocker = {
  code: string;
  label: string;
  severity: "red" | "amber";
  category: "document" | "inventory" | "kyc" | "payment" | "production";
  autoResolve: string;
  escalateAfter: string;
  active: boolean;
};

const BLOCKERS: Blocker[] = [
  {
    code: "CERT_MISMATCH",
    label: "Cert mismatch",
    severity: "red",
    category: "document",
    autoResolve: "When GIA number matches stone attributes",
    escalateAfter: "4 hours",
    active: true,
  },
  {
    code: "AWAITING_KYC",
    label: "Awaiting KYC",
    severity: "amber",
    category: "kyc",
    autoResolve: "When all required docs uploaded + valid",
    escalateAfter: "48 hours",
    active: true,
  },
  {
    code: "GOLD_WIRE_LOW",
    label: "Gold wire low",
    severity: "amber",
    category: "inventory",
    autoResolve: "When Findings stock > 50% reorder threshold",
    escalateAfter: "24 hours",
    active: true,
  },
  {
    code: "PAYMENT_OVERDUE",
    label: "Payment overdue",
    severity: "red",
    category: "payment",
    autoResolve: "When bank transaction matched + posted",
    escalateAfter: "24 hours",
    active: true,
  },
  {
    code: "CAD_APPROVAL",
    label: "CAD approval pending",
    severity: "amber",
    category: "production",
    autoResolve: "When client approves CAD in Desk reply",
    escalateAfter: "72 hours",
    active: true,
  },
  {
    code: "QC_FAIL",
    label: "QC fail",
    severity: "red",
    category: "production",
    autoResolve: "When re-work completed + QC passes",
    escalateAfter: "8 hours",
    active: true,
  },
  {
    code: "STONE_UNAVAILABLE",
    label: "Stone unavailable",
    severity: "red",
    category: "inventory",
    autoResolve: "When substitute stone assigned + confirmed",
    escalateAfter: "4 hours",
    active: true,
  },
  {
    code: "VAT_UNCONFIRMED",
    label: "VAT number unconfirmed",
    severity: "amber",
    category: "kyc",
    autoResolve: "When VIES validation returns valid",
    escalateAfter: "24 hours",
    active: false,
  },
];

const CATEGORY_TONES: Record<Blocker["category"], PillTone> = {
  document: "blue",
  inventory: "softOrange",
  kyc: "teal",
  payment: "red",
  production: "orange",
};

export function DeskBlockers() {
  const toast = useToast();
  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Blocker chips shown on inquiry cards. Red = blocks stage advancement, Amber = warns
        but advancement allowed. Auto-resolve conditions evaluate on every state change.
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
          <span className="flex-1">Blocker</span>
          <span className="w-20 text-center">Severity</span>
          <span className="w-24 text-left">Category</span>
          <span className="w-24 text-right">Escalate</span>
          <span className="w-16 text-center">Status</span>
        </div>
        {BLOCKERS.map((b) => (
          <div key={b.code} className="group px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-medium text-gray-800">{b.label}</span>
                  <span className="text-[9px] font-mono text-gray-400">{b.code}</span>
                </div>
                <div className="text-[10px] text-gray-500 mt-0.5 truncate">Auto-resolve: {b.autoResolve}</div>
              </div>
              <div className="w-20 text-center">
                <span className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded ${b.severity === "red" ? "bg-red-50 text-red-600" : "bg-amber-50 text-amber-700"}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${b.severity === "red" ? "bg-red-500" : "bg-amber-500"}`} />
                  {b.severity === "red" ? "Blocks" : "Warns"}
                </span>
              </div>
              <div className="w-24"><Pill t={CATEGORY_TONES[b.category]}>{b.category}</Pill></div>
              <div className="w-24 text-right text-[11px] tabular-nums text-gray-600">{b.escalateAfter}</div>
              <div className="w-16 text-center">
                <span className={`inline-block w-2 h-2 rounded-full ${b.active ? "bg-emerald-400" : "bg-gray-300"}`} />
              </div>
              <button
                onClick={() => toast.show(`Edit ${b.label}`)}
                className="opacity-0 group-hover:opacity-100 transition-opacity ml-2 px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500 shrink-0"
              >
                Edit
              </button>
            </div>
          </div>
        ))}
        <div className="px-4 py-2 bg-gray-50/30">
          <button
            onClick={() => toast.show("Add blocker type")}
            className="text-[11px] font-medium text-gray-600 hover:text-gray-900"
          >
            + Add blocker type
          </button>
        </div>
      </div>

      {/* ── Escalation policy ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Escalation policy</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          {([
            { label: "Notify", value: "Assigned salesperson", desc: "First notification recipient" },
            { label: "Escalate to", value: "Sales manager", desc: "After the escalation timer above expires" },
            { label: "Final escalation", value: "Ben + Charlotte", desc: "If blocker persists > 2× escalation window" },
            { label: "Inbox promotion", value: "On red after 4h", desc: "Red blockers become inbox tickets if unresolved" },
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
