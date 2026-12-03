"use client";

import { useState } from "react";
import { Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";

/* ─── Types ─── */

type DocType = {
  code: string;
  label: string;
  group: "sales" | "purchase" | "consignment" | "production" | "shipping" | "other";
  direction: "in" | "out" | "internal";
  entities: string[];
  isSystem: boolean;
};

const SEED_DOC_TYPES: DocType[] = [
  { code: "PI", label: "Purchase Invoice", group: "purchase", direction: "in", entities: ["br", "oj", "gd"], isSystem: true },
  { code: "PS", label: "Purchase Statement", group: "purchase", direction: "in", entities: ["br"], isSystem: true },
  { code: "PF", label: "Pro Forma Invoice", group: "sales", direction: "out", entities: ["br", "oj", "gd"], isSystem: true },
  { code: "SI", label: "Sales Invoice", group: "sales", direction: "out", entities: ["br", "oj", "gd"], isSystem: true },
  { code: "CN", label: "Credit Note", group: "sales", direction: "out", entities: ["br", "oj", "gd"], isSystem: true },
  { code: "CI", label: "Consignment In", group: "consignment", direction: "in", entities: ["br", "oj", "gd"], isSystem: true },
  { code: "CO", label: "Consignment Out", group: "consignment", direction: "out", entities: ["br", "oj", "gd"], isSystem: true },
  { code: "WO", label: "Work Order", group: "production", direction: "internal", entities: ["oj"], isSystem: true },
  { code: "DN", label: "Delivery Note", group: "shipping", direction: "out", entities: ["br", "oj", "gd"], isSystem: true },
  { code: "RN", label: "Return Note", group: "shipping", direction: "in", entities: ["br", "oj", "gd"], isSystem: true },
  { code: "SS", label: "Shipping Slip", group: "shipping", direction: "out", entities: ["br", "oj"], isSystem: true },
  { code: "VR", label: "Valuation Report", group: "other", direction: "out", entities: ["br", "oj"], isSystem: false },
];

const ENTITY_LABELS: Record<string, string> = {
  br: "BR",
  oj: "OJ",
  gd: "GD",
};

const GROUP_LABELS: Record<string, string> = {
  sales: "Sales",
  purchase: "Purchase",
  consignment: "Consignment",
  production: "Production",
  shipping: "Shipping",
  other: "Other",
};

/* ─── Component ─── */

export function DeskDocTypes() {
  const toast = useToast();
  const [docTypes] = useState<DocType[]>(SEED_DOC_TYPES);

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Every financial or operational document in SPRKS has a type code. System types cannot be removed.
        Codes are used in document numbering (e.g., PI26-001).
      </div>

      {/* Group by group */}
      {(["sales", "purchase", "consignment", "production", "shipping", "other"] as const).map((group) => {
        const items = docTypes.filter((d) => d.group === group);
        if (items.length === 0) return null;
        return (
          <div key={group}>
            <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
              {GROUP_LABELS[group]}
            </div>
            <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
              {items.map((d) => (
                <div
                  key={d.code}
                  className="group flex items-center px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50"
                >
                  <span className="w-10 font-mono text-[11px] font-semibold text-gray-700">{d.code}</span>
                  <span className="flex-1 ml-2 text-[12px] text-gray-700">{d.label}</span>
                  <span className="w-14 text-center">
                    <Pill t={d.direction === "in" ? "green" : d.direction === "out" ? "blue" : "gray"}>
                      {d.direction === "in" ? "IN" : d.direction === "out" ? "OUT" : "INT"}
                    </Pill>
                  </span>
                  <span className="w-24 flex items-center gap-1 ml-2">
                    {d.entities.map((e) => (
                      <span key={e} className="text-[9px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">
                        {ENTITY_LABELS[e]}
                      </span>
                    ))}
                  </span>
                  <span className="w-14 text-center text-[9px] text-gray-400">
                    {d.isSystem ? "System" : "Custom"}
                  </span>
                  <span className="w-[60px] flex items-center justify-end shrink-0">
                    <button
                      onClick={() => toast.show(`Edit ${d.code}`)}
                      className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
                    >
                      Edit
                    </button>
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      })}

      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Numbering Format
        </div>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          Documents are numbered as <code className="bg-gray-100 px-1 py-0.5 rounded text-[10px]">{"{CODE}-{YEAR}-{SEQ}"}</code> per entity.
          Example: <code className="bg-gray-100 px-1 py-0.5 rounded text-[10px]">PI26-018</code>.
          Sequences reset annually. Each entity maintains independent counters.
        </div>
      </div>
    </div>
  );
}
