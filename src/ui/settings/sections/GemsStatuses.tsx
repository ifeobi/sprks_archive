"use client";

import {
  GEM_STATUSES,
  GEM_STATUS_GROUP_META,
  type GemStatusGroup,
} from "@/data/gems-settings";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <div className="text-[14px] font-bold text-gray-800">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{desc}</div>
    </div>
  );
}

export function GemsStatuses() {
  const grouped: Record<GemStatusGroup, typeof GEM_STATUSES> = {
    AVL: [],
    HLD: [],
    WRK: [],
    SLD: [],
    INC: [],
  };
  for (const s of GEM_STATUSES) grouped[s.group].push(s);

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Statuses"
        desc="Lifecycle states for both Singles and Parcels. Same status groups as Carats (AVL, HLD, WRK, SLD, INC) plus gem-specific codes for lab certification, internal entity transfers, and cross-entity ownership."
      />
      {(Object.keys(grouped) as GemStatusGroup[]).map((g) => {
        const meta = GEM_STATUS_GROUP_META[g];
        const list = grouped[g];
        return (
          <div key={g}>
            <div className="flex items-center gap-2 mb-2">
              <span className="w-2 h-2 rounded-full" style={{ background: meta.color }} />
              <div className="text-[11px] uppercase tracking-wider font-semibold text-gray-600">
                {meta.label} <span className="text-gray-400 ml-1">({list.length})</span>
              </div>
            </div>
            <div className="space-y-1">
              {list.map((s) => (
                <div key={s.code} className="border border-gray-200 rounded-md p-2 bg-white flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: s.color }} />
                  <span className="text-[10px] font-mono font-bold text-gray-700 shrink-0">{s.code}</span>
                  <span className="text-[11px] text-gray-700">{s.label}</span>
                  <span className="text-[10px] text-gray-500 italic ml-auto truncate">{s.description}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
