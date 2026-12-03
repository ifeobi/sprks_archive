"use client";

import { useToast } from "@/ui/Toast";
import {
  SHADE_OPTIONS,
  MILKY_OPTIONS,
  LUSTER_OPTIONS,
} from "@/data/carats-settings";
import {
  catalogActiveHydrated,
  toggleCatalogActive,
  useCaratsCatalogs,
} from "@/data/carats-catalogs";

function GradeChip({
  code,
  label,
  isActive,
  onToggle,
  wide = false,
}: {
  code: string;
  label: string;
  isActive: boolean;
  onToggle: () => void;
  wide?: boolean;
}) {
  return (
    <button
      onClick={onToggle}
      className={
        "px-2.5 py-1.5 rounded-md border text-[11px] font-medium transition-all " +
        (wide ? "min-w-[80px] " : "min-w-[40px] ") +
        (isActive
          ? "border-gray-300 bg-white text-gray-900 hover:bg-gray-50 shadow-sm"
          : "border-gray-100 bg-gray-50 text-gray-400 hover:bg-gray-100")
      }
      title={label}
    >
      {code}
    </button>
  );
}

export function CaratsBgm() {
  const toast = useToast();
  /* Persisted toggles — gate reads behind `ready` for hydration safety. */
  const ready = useCaratsCatalogs();

  /* Shade + Milky are CLOSED RapNet enums (they export straight to RapNet),
     so "Add" can't invent values — toggle which of the standard values you
     use. Luster is an internal dealer assessment; custom entries need the
     catalog editor (not wired yet), so its Add is honest, not a placebo. */
  const shadeClosed = () =>
    toast.show("Shade is a fixed RapNet field — toggle which standard values you use; new ones can't be added.", "info");
  const milkyClosed = () =>
    toast.show("Milky is a fixed RapNet field — toggle which standard values you use; new ones can't be added.", "info");
  const lusterAdd = () =>
    toast.show("Custom luster grades need the catalog editor (coming soon). You can toggle the standard grades now.", "info");

  return (
    <div className="max-w-3xl space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">Shade/tinge, milky, and luster. 'No BGM' shorthand = Shade:None + Milky:None. Shade is the body color undertone (brown, green, blue, etc.) — separate from the D-Z grade which measures amount of color.</div>

      {/* ── Shade / Tinge ── */}
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Shade / Tinge</span>
          <span className="text-[10px] text-gray-400 flex-1">RapNet field: Shade</span>
          <button onClick={shadeClosed} className="text-[10px] text-gray-400 hover:text-gray-600">+ Add</button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SHADE_OPTIONS.map((item) => {
            const key = `shade:${item.code}`;
            const active = catalogActiveHydrated(ready, key, item.isActive);
            return <GradeChip key={item.code} code={item.label} label={item.label} isActive={active} onToggle={() => toggleCatalogActive(key, active)} wide />;
          })}
        </div>
      </div>

      {/* ── Milky ── */}
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider flex-1">Milky</span>
          <button onClick={milkyClosed} className="text-[10px] text-gray-400 hover:text-gray-600">+ Add</button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {MILKY_OPTIONS.map((item) => {
            const key = `milky:${item.code}`;
            const active = catalogActiveHydrated(ready, key, item.isActive);
            return <GradeChip key={item.code} code={item.code} label={item.label} isActive={active} onToggle={() => toggleCatalogActive(key, active)} />;
          })}
        </div>
      </div>

      {/* ── Luster ── */}
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Luster</span>
          <span className="text-[10px] text-gray-400 flex-1">Dealer assessment — not on cert, not a RapNet field</span>
          <button onClick={lusterAdd} className="text-[10px] text-gray-400 hover:text-gray-600">+ Add</button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {LUSTER_OPTIONS.map((item) => {
            const key = `luster:${item.code}`;
            const active = catalogActiveHydrated(ready, key, item.isActive);
            return <GradeChip key={item.code} code={item.code} label={item.label} isActive={active} onToggle={() => toggleCatalogActive(key, active)} />;
          })}
        </div>
      </div>
    </div>
  );
}
