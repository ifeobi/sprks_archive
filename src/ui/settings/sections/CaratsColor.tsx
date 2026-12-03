"use client";

import { FancyColorPicker } from "@/ui/shared/FancyColorPicker";
import {
  WHITE_COLOR_GRADES,
} from "@/data/carats-settings";

export function CaratsColor() {
  return (
    <div className="max-w-4xl space-y-6">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">Two systems: White (D-Z letter grades for colorless-to-light-yellow) and Fancy (intensity + hue for colored diamonds). The builder below validates combinations against the GIA standard.</div>

      {/* ━━━ 1. WHITE (D-Z) ━━━ */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">White Diamond Scale (D-Z)</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {/* Column headers */}
          <div className="flex items-center px-4 py-1.5 bg-gray-50 border-b border-gray-200 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
            <span className="w-8 text-center">GIA</span>
            <span className="w-[180px] pl-4">CIBJO / IDC Name</span>
            <span className="flex-1">Trade Name (Scan D.N.)</span>
          </div>
          {/* Group by GIA descriptive category. No left-edge stripe —
              settings tables are configuration, not data (per the
              unification brief §5 + STATUS_SEMANTICS.md §3 Settings).
              Group header carries the label on its own. */}
          {(["Colorless", "Near Colorless", "Faint", "Very Light", "Light"] as const).map((group) => {
            const grades = WHITE_COLOR_GRADES.filter((c) => c.giaDesc === group);
            return (
              <div key={group}>
                <div className="px-4 py-1.5 bg-gray-50/70 border-b border-gray-100 flex items-center gap-3">
                  <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">{group}</span>
                  <span className="text-[10px] text-gray-400">({grades.map((g) => g.code).join(", ")})</span>
                </div>
                <div className="divide-y divide-gray-50">
                  {grades.map((c) => (
                    <div key={c.code} className="flex items-center px-4 hover:bg-gray-50/60" style={{ height: 28 }}>
                      <span className="w-8 text-[13px] font-bold text-gray-900 tabular-nums text-center">{c.code}</span>
                      <span className="w-[180px] text-[11px] text-gray-500 pl-4">{c.cibjo}</span>
                      <span className="flex-1 text-[11px] text-gray-500">{c.tradeName}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ━━━ 2. FANCY COLOR BUILDER + MATRIX + REFERENCE (shared component) ━━━ */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Fancy Color Builder</div>
        <FancyColorPicker mode="full" />
      </div>
    </div>
  );
}
