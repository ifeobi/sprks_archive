"use client";

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import { PhaseBBanner } from "./PhaseBBanner";

/* ─── Seed data ─── */

type PaymentTerm = {
  id: string;
  label: string;
  value: string;
};

const SEED_TERMS: PaymentTerm[] = [
  { id: "default-terms", label: "Default terms", value: "30 days net" },
  { id: "interest-rate", label: "Default interest rate", value: "1% per month" },
  { id: "bank-charges", label: "Bank charge responsibility", value: "All bank charges for account of buyer" },
  { id: "consignment-period", label: "Consignment memo period", value: "10 days" },
  { id: "max-extensions", label: "Max extensions", value: "2" },
];

/* ─── Component ─── */

export function DocumentsTerms() {
  const toast = useToast();
  const [terms] = useState<PaymentTerm[]>(SEED_TERMS);

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Default payment terms applied to new documents. These can be overridden per document.
      </div>
      <PhaseBBanner reason="Edit buttons on each row toast — no editor wired yet. Terms are hard-coded defaults from SEED_TERMS." />

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {terms.map((t) => (
          <div
            key={t.id}
            className="group flex items-center px-4 py-3 border-b border-gray-50 hover:bg-gray-50/50"
          >
            <span className="text-[11px] text-gray-500 w-48">{t.label}</span>
            <span className="flex-1 text-[12px] font-medium text-gray-700">{t.value}</span>
            <span className="w-[60px] flex items-center justify-end shrink-0">
              <button
                onClick={() => toast.show(`Template editor for "${t.label}" opens the document designer — available in Phase B`, "info")}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
            </span>
          </div>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Applied To</div>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          Default terms are printed on Sales Invoices (SI), Pro Forma Invoices (PF), and Consignment
          Out memos (CO). Consignment period applies to CI and CO documents. Interest rate is
          referenced in overdue reminders.
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Override Behavior</div>
        {[
          { label: "Per-document override", desc: "Any document can have custom terms that replace the defaults above." },
          { label: "Per-contact override", desc: "Contacts with negotiated terms use those instead of entity defaults." },
          { label: "Priority", desc: "Contact terms > Document terms > Entity defaults." },
        ].map((item) => (
          <div key={item.label} className="flex items-start gap-3 py-0.5">
            <div className="w-1 h-1 rounded-full bg-gray-300 mt-1.5 shrink-0" />
            <div>
              <div className="text-[11px] font-medium text-gray-700">{item.label}</div>
              <div className="text-[10px] text-gray-500 mt-0.5">{item.desc}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-[11px] text-blue-800">
        <strong>Phase B:</strong> Editable terms with backend persistence. Per-contact term presets
        and automatic overdue escalation workflows.
      </div>
    </div>
  );
}
