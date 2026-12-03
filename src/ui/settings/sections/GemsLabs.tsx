"use client";

import { GEM_LABS } from "@/data/gems-settings";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <div className="text-[14px] font-bold text-gray-800">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{desc}</div>
    </div>
  );
}

function LabRow({ lab }: { lab: (typeof GEM_LABS)[number] }) {
  return (
    <div className="border border-gray-200 rounded-md p-2.5 bg-white flex items-center gap-3">
      <span className="text-[11px] font-mono font-bold text-gray-800 bg-gray-100 px-2 py-0.5 rounded shrink-0">
        {lab.code}
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-medium text-gray-700 truncate">{lab.name}</div>
        <div className="text-[10px] text-gray-500 italic truncate">{lab.specialty}</div>
      </div>
      <span className="text-[10px] text-gray-400 shrink-0">{lab.country}</span>
    </div>
  );
}

export function GemsLabs() {
  const active = GEM_LABS.filter((l) => l.isActive);
  const inactive = GEM_LABS.filter((l) => !l.isActive);
  return (
    <div className="space-y-3">
      <SectionHeader
        title="Gem Grading Labs"
        desc="Coloured-stone identification, treatment, origin and grading labs. SSEF + Gübelin + GRS form the 'Swiss triangle' for auction-grade stones. GIA, AIGS, Lotus, and AGL also issue origin reports."
      />
      <div>
        <div className="text-[10px] uppercase tracking-wider font-semibold text-gray-500 mb-2">
          Active ({active.length})
        </div>
        <div className="space-y-1.5">
          {active.map((l) => (
            <LabRow key={l.code} lab={l} />
          ))}
        </div>
      </div>
      {inactive.length > 0 && (
        <div>
          <div className="text-[10px] uppercase tracking-wider font-semibold text-gray-500 mb-2 mt-4">
            Inactive ({inactive.length})
          </div>
          <div className="space-y-1.5 opacity-60">
            {inactive.map((l) => (
              <LabRow key={l.code} lab={l} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
