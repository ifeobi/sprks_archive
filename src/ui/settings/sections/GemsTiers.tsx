"use client";

import { PRICE_TIERS } from "@/data/gems-settings";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <div className="text-[14px] font-bold text-gray-800">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{desc}</div>
    </div>
  );
}

export function GemsTiers() {
  return (
    <div className="space-y-3">
      <SectionHeader
        title="Wholesale Price Tiers"
        desc="Quality bands used in dealer pricing. There is no Rapaport equivalent for coloured stones — pricing is by tier × variety × origin × size × treatment."
      />
      <div className="space-y-2">
        {PRICE_TIERS.map((t) => (
          <div key={t.code} className="border border-gray-200 rounded-md p-3 bg-white">
            <div className="flex items-center gap-2 mb-1">
              <span
                className="w-3 h-3 rounded-full border border-gray-300 shrink-0"
                style={{
                  background:
                    t.tone === "green"
                      ? "#10b981"
                      : t.tone === "orange"
                      ? "#f97316"
                      : t.tone === "blue"
                      ? "#3b82f6"
                      : "#9ca3af",
                }}
              />
              <span className="text-[13px] font-semibold text-gray-800">{t.label}</span>
              <span className="text-[9px] font-mono text-gray-400 ml-auto">{t.code}</span>
            </div>
            <div className="text-[11px] text-gray-500">{t.description}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
