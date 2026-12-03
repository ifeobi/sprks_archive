"use client";

import { Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";

/* ─── Component ─── */

export function DeskShipping() {
  const toast = useToast();

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Carriers, Incoterms defaults, and insurance. The diamond industry uses specialised
        secure transport (Malca-Amit, Brink&apos;s, Ferrari) alongside standard couriers.
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
          <span className="flex-1">Carrier</span>
          <span className="w-24">Type</span>
          <span className="w-24">Insurance</span>
          <span className="w-16 text-center">Status</span>
        </div>
        {([
          { name: "Malca-Amit", type: "Secure", insurance: "Full value", active: true, desc: "Primary diamond transport \u2014 vault to vault" },
          { name: "Brink\u2019s", type: "Secure", insurance: "Full value", active: true, desc: "Secondary secure \u2014 US + Asia routes" },
          { name: "Ferrari Group", type: "Secure", insurance: "Full value", active: true, desc: "EU secure logistics \u2014 Belgium, France, Germany" },
          { name: "IDB", type: "Secure", insurance: "Declared", active: false, desc: "Israel Diamond Bourse courier \u2014 Tel Aviv route" },
          { name: "FedEx Priority", type: "Express", insurance: "Declared", active: true, desc: "Non-diamond parcels, documents, samples" },
          { name: "DHL Express", type: "Express", insurance: "Declared", active: true, desc: "International express \u2014 EU + worldwide" },
          { name: "Bpost", type: "Standard", insurance: "Limited", active: false, desc: "Belgian domestic \u2014 low-value returns only" },
        ] as const).map((c) => (
          <div key={c.name} className="group flex items-center px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-gray-800">{c.name}</div>
              <div className="text-[10px] text-gray-400 mt-0.5">{c.desc}</div>
            </div>
            <div className="w-24">
              <Pill t={c.type === "Secure" ? "green" : c.type === "Express" ? "blue" : "gray"}>{c.type}</Pill>
            </div>
            <div className="w-24 text-[10px] text-gray-600">{c.insurance}</div>
            <div className="w-16 text-center">
              <span className={`inline-block w-2 h-2 rounded-full ${c.active ? "bg-emerald-400" : "bg-gray-300"}`} />
            </div>
            <span className="w-[60px] flex items-center justify-end shrink-0">
              <button
                onClick={() => toast.show(`Configure ${c.name}`)}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
            </span>
          </div>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Defaults</div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-40">Default Incoterms</span>
          <span className="font-medium text-gray-700">EXW Antwerp</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-40">Insurance requirement</span>
          <span className="font-medium text-gray-700">Always for value &gt; &euro;5,000</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-40">Customs declaration</span>
          <span className="font-medium text-gray-700">Auto-generate for non-EU</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-40">Packing slip</span>
          <span className="font-medium text-gray-700">Auto-print with label</span>
        </div>
      </div>
    </div>
  );
}
