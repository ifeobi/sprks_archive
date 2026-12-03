"use client";

import {
  TRADE_COLOR_CALLS,
  GEM_SPECIES_VARIETIES,
} from "@/data/gems-settings";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <div className="text-[14px] font-bold text-gray-800">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{desc}</div>
    </div>
  );
}

export function GemsTradeColours() {
  return (
    <div className="space-y-3">
      <SectionHeader
        title="Trade Colour Calls"
        desc="Lab-issued colour names that drive premiums. A stone earns the call when it meets the issuing lab's criteria. Multiple labs can issue the same call independently."
      />
      <div className="grid grid-cols-2 gap-3">
        {TRADE_COLOR_CALLS.map((c) => (
          <div key={c.code} className="border border-gray-200 rounded-lg p-3 bg-white">
            <div className="flex items-center gap-2 mb-1">
              <span
                className="w-3.5 h-3.5 rounded-full border border-gray-300 shrink-0"
                style={{ background: c.swatchColor }}
              />
              <span className="text-[12px] font-semibold text-gray-800">{c.label}</span>
              <span className="text-[9px] text-gray-400 font-mono ml-auto">{c.code}</span>
            </div>
            <div className="text-[10px] text-gray-500 italic mb-2">{c.description}</div>
            <div className="flex flex-wrap items-center gap-1 text-[9px]">
              <span className="text-gray-400 uppercase font-semibold tracking-wider">Issued by:</span>
              {c.issuedBy.map((lab) => (
                <span key={lab} className="px-1.5 py-px rounded bg-gray-100 text-gray-600 font-mono">
                  {lab}
                </span>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1 text-[9px] mt-1">
              <span className="text-gray-400 uppercase font-semibold tracking-wider">Applies to:</span>
              {c.appliesTo.map((v) => {
                const def = GEM_SPECIES_VARIETIES.find((sv) => sv.variety === v);
                return (
                  <span key={v} className="px-1.5 py-px rounded bg-gray-50 text-gray-600">
                    {def?.label ?? v}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="text-[10px] text-gray-400 italic">{TRADE_COLOR_CALLS.length} trade calls configured.</div>
    </div>
  );
}
