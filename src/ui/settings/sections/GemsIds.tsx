"use client";

import { GEM_ID_PRESETS } from "@/data/gems-settings";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <div className="text-[14px] font-bold text-gray-800">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{desc}</div>
    </div>
  );
}

export function GemsIds() {
  return (
    <div className="space-y-3">
      <SectionHeader
        title="Stock ID Presets"
        desc="Per-variety stock ID prefixes — scannable dealer shorthand. Format: {prefix}{YY}-{NNNN}, e.g. GR25-0014 = Ruby 2025 #14."
      />
      <div className="grid grid-cols-2 gap-2">
        {GEM_ID_PRESETS.map((p) => (
          <div key={p.code} className="border border-gray-200 rounded-md p-2.5 bg-white">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[11px] font-mono font-bold text-gray-800 bg-gray-100 px-2 py-0.5 rounded">
                {p.prefix}
              </span>
              <span className="text-[12px] font-medium text-gray-700">{p.label}</span>
              <span className="text-[10px] text-gray-400 font-mono ml-auto">{p.example}</span>
            </div>
            <div className="text-[9px] text-gray-500 italic truncate">
              {p.appliesTo.slice(0, 5).join(", ")}
              {p.appliesTo.length > 5 && ` +${p.appliesTo.length - 5}`}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
