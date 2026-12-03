"use client";

import type { DocEntity } from "@/data/documents";

/* ─── Constants ─── */

const ENTITY_LABELS: Record<string, string> = {
  br: "BR",
  oj: "OJ",
  gd: "GD",
};

const ENTITY_COLORS: Record<string, string> = {
  br: "#10b981",
  oj: "#3b82f6",
  gd: "#f97316",
};

/* Numbering preview samples */
const NUMBERING_SAMPLES: Array<{ entity: DocEntity; type: string; seq: number }> = [
  { entity: "br", type: "SI", seq: 42 },
  { entity: "br", type: "CO", seq: 15 },
  { entity: "br", type: "PI", seq: 89 },
  { entity: "oj", type: "SI", seq: 27 },
  { entity: "oj", type: "WO", seq: 134 },
  /* CWR row removed 2026-05-05 — client-owned work uses unified WO. */
  { entity: "gd", type: "SI", seq: 19 },
  { entity: "gd", type: "PF", seq: 56 },
];

/* ─── Component ─── */

export function DocumentsNumbering() {
  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Document numbering format and current sequence counters per entity per type.
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Format</div>
        <div className="text-[11px] text-gray-600 leading-relaxed">
          Documents are numbered as{" "}
          <code className="bg-gray-100 px-1 py-0.5 rounded text-[10px]">{"{TYPE}{YY}-{SEQ}"}</code>{" "}
          per entity. Example:{" "}
          <code className="bg-gray-100 px-1 py-0.5 rounded text-[10px]">PI26-001</code>,{" "}
          <code className="bg-gray-100 px-1 py-0.5 rounded text-[10px]">SI26-042</code>.
        </div>
        <div className="space-y-1 mt-2">
          {[
            "Sequential for all types",
            "3-digit zero-padded sequence",
            "Resets annually per entity per type",
            "Each entity maintains independent counters",
            "No entity prefix — entities have independent counters internally",
          ].map((rule) => (
            <div key={rule} className="flex items-center gap-2 text-[10px] text-gray-500">
              <span className="w-1 h-1 rounded-full bg-gray-300 shrink-0" />
              {rule}
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
          <span className="w-16">Entity</span>
          <span className="w-14 ml-2">Type</span>
          <span className="w-28 ml-2">Current Seq</span>
          <span className="flex-1 ml-2">Next Number</span>
        </div>
        {NUMBERING_SAMPLES.map((s) => {
          const year = new Date().getFullYear().toString().slice(-2);
          const next = `${s.type}${year}-${String(s.seq + 1).padStart(3, "0")}`;
          return (
            <div
              key={`${s.entity}-${s.type}`}
              className="flex items-center px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50"
            >
              <span className="w-16">
                <span
                  className="px-1.5 py-0.5 rounded text-[9px] font-bold text-white"
                  style={{ backgroundColor: ENTITY_COLORS[s.entity] }}
                >
                  {ENTITY_LABELS[s.entity]}
                </span>
              </span>
              <span className="w-14 ml-2 font-mono text-[11px] font-semibold text-gray-700">{s.type}</span>
              <span className="w-28 ml-2 text-[11px] text-gray-500 tabular-nums">{s.seq}</span>
              <span className="flex-1 ml-2">
                <code className="bg-gray-100 px-1.5 py-0.5 rounded text-[10px] font-mono text-gray-700">{next}</code>
              </span>
            </div>
          );
        })}
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Sequence counters are maintained server-side. The preview above shows the next number that would
        be assigned. Counters auto-reset to 001 on January 1st each year.
      </div>
    </div>
  );
}
