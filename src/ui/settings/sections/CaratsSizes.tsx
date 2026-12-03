"use client";

import { useToast } from "@/ui/Toast";
import { formatNumber, formatMoney, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import {
  SIEVE_TAXONOMY,
  SINGLES_CARAT_RANGES,
  SIZE_CATEGORIES,
} from "@/data/carats-settings";
import {
  catalogActiveHydrated,
  toggleCatalogActive,
  useCaratsCatalogs,
} from "@/data/carats-catalogs";

function Toggle({
  value,
  onChange,
  small = false,
}: {
  value: boolean;
  onChange: () => void;
  small?: boolean;
}) {
  return (
    <button
      onClick={onChange}
      className={
        "rounded-full transition-colors relative shrink-0 " +
        (small ? "w-7 h-3.5 " : "w-8 h-[18px] ") +
        (value ? "bg-emerald-500" : "bg-gray-200")
      }
    >
      <span
        className={
          "absolute rounded-full bg-white shadow-sm transition-all " +
          (small
            ? "w-2.5 h-2.5 top-[2px] " + (value ? "left-[14px]" : "left-[2px]")
            : "w-3.5 h-3.5 top-[2px] " + (value ? "left-[16px]" : "left-[2px]"))
        }
      />
    </button>
  );
}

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

export function CaratsSizes() {
  useLocaleConfig(); // re-render the USD price cells when the locale picker flips
  const toast = useToast();
  /* Persisted size/range toggles — gate reads behind `ready` for hydration safety. */
  const ready = useCaratsCatalogs();

  return (
    <div className="max-w-4xl space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">Diamond size categories (Micro → Specials+), sieve-to-mm-to-carat mapping for parcels, and carat ranges for singles. From the SPRKS Size Taxonomy reference chart.</div>

      {/* ── Size Categories ── */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200">
          <span className="text-[12px] font-semibold text-gray-900">Size Categories</span>
          <span className="text-[10px] text-gray-400 ml-2">{SIZE_CATEGORIES.length} categories across {[...new Set(SIZE_CATEGORIES.map((s) => s.umbrella))].length} umbrella groups</span>
        </div>
        <table className="w-full text-[11px]">
          <thead>
            <tr className="bg-gray-50/50 text-[9px] text-gray-400 uppercase tracking-wider">
              <th className="px-3 py-1.5 w-8"></th>
              <th className="px-3 py-1.5 text-left font-semibold w-16">Code</th>
              <th className="px-3 py-1.5 text-left font-semibold">Category</th>
              <th className="px-3 py-1.5 text-left font-semibold w-20">Group</th>
              <th className="px-3 py-1.5 text-right font-semibold w-20">CT From</th>
              <th className="px-3 py-1.5 text-right font-semibold w-20">CT To</th>
              <th className="px-3 py-1.5 text-center font-semibold w-24">Sieve</th>
              <th className="px-3 py-1.5 text-center font-semibold w-24">MM</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {SIZE_CATEGORIES.map((s) => {
              /* Umbrella group = category identity, not status — neutral per the color law. */
              const umbrellaColors: Record<string, string> = { SML: "bg-gray-100 text-gray-600", DOS: "bg-gray-100 text-gray-600", CNT: "bg-gray-100 text-gray-600", LRG: "bg-gray-100 text-gray-600", SPC: "bg-gray-100 text-gray-600" };
              const sizeKey = `size:${s.code}`;
              const active = catalogActiveHydrated(ready, sizeKey, s.isActive);
              return (
                <tr key={s.code} className={active ? "hover:bg-gray-50/60" : "opacity-35"} style={{ height: 30 }}>
                  <td className="px-3"><Toggle value={active} onChange={() => toggleCatalogActive(sizeKey, active)} small /></td>
                  <td className="px-3 font-mono text-[10px] text-gray-600">{s.code}</td>
                  <td className="px-3 font-medium text-gray-900">{s.name}</td>
                  <td className="px-3"><span className={`text-[9px] px-1.5 py-0.5 rounded font-semibold ${umbrellaColors[s.umbrella] || ""}`}>{s.umbrellaName}</span></td>
                  <td className="px-3 text-right tabular-nums text-gray-700">{formatNumber(s.ctFrom, { decimals: s.ctFrom < 1 ? 4 : 3, locale: readLocaleFromStorage() })}</td>
                  <td className="px-3 text-right tabular-nums text-gray-700">{s.ctTo >= 999 ? "\u221E" : formatNumber(s.ctTo, { decimals: s.ctTo < 1 ? 4 : 3, locale: readLocaleFromStorage() })}</td>
                  <td className="px-3 text-center text-[10px] text-gray-500">{s.sieveFrom && s.sieveTo ? `${s.sieveFrom} \u2192 ${s.sieveTo}` : "\u2014"}</td>
                  <td className="px-3 text-center text-[10px] text-gray-500">{s.mmFrom && s.mmTo ? `${s.mmFrom}\u2013${s.mmTo}` : "\u2014"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Singles carat ranges */}
      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">Singles — Carat ranges (for filters + search chips)</div>
        <div className="flex flex-wrap gap-1.5">
          {SINGLES_CARAT_RANGES.map((r) => {
            const rangeKey = `range:${r.label}`;
            const active = catalogActiveHydrated(ready, rangeKey, r.isActive);
            return <GradeChip key={r.label} code={r.label} label={r.label} isActive={active} onToggle={() => toggleCatalogActive(rangeKey, active)} wide />;
          })}
        </div>
      </div>

      {/* Parcel sieve taxonomy */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200 flex items-center gap-2">
          <span className="text-[12px] font-semibold text-gray-900">Parcels — Sieve Taxonomy</span>
          <span className="text-[10px] text-gray-400">{SIEVE_TAXONOMY.length} entries</span>
          <div className="flex-1" />
          <button onClick={() => toast.show("Excel import parses .xlsx files and creates records via the AI import pipeline", "info")} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-white text-gray-600">Import</button>
          <button onClick={() => toast.show("Excel export ships in a later pass.", "info")} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-white text-gray-600">Export</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[10px]" style={{ minWidth: 800 }}>
            <thead>
              <tr className="bg-gray-50 text-[9px] text-gray-400 uppercase tracking-wider">
                <th className="px-2 py-2 text-center font-semibold w-10">Rat</th>
                <th className="px-2 py-2 text-center font-semibold w-14">PCS</th>
                <th className="px-2 py-2 text-right font-semibold w-16">CT</th>
                <th className="px-2 py-2 text-left font-semibold w-24">MM</th>
                <th className="px-2 py-2 text-center font-semibold w-16">Sieve ↓</th>
                <th className="px-2 py-2 text-center font-semibold w-16">Sieve ↑</th>
                <th className="px-2 py-2 text-right font-semibold">DEF VVS</th>
                <th className="px-2 py-2 text-right font-semibold">FGH VS+</th>
                <th className="px-2 py-2 text-right font-semibold">FGH SI+</th>
                <th className="px-2 py-2 text-right font-semibold">FGH SI/P1+</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {SIEVE_TAXONOMY.map((row, i) => (
                <tr key={i} className="hover:bg-gray-50/60" style={{ height: 28 }}>
                  <td className="px-2 text-center font-semibold text-gray-500">{row.rating}</td>
                  <td className="px-2 text-center text-gray-500 tabular-nums">{row.pcsPerCarat}</td>
                  <td className="px-2 text-right font-semibold tabular-nums text-gray-800">{row.caratWeight}</td>
                  <td className="px-2 text-gray-700 tabular-nums">{row.mmRange}</td>
                  <td className="px-2 text-center font-mono text-[9px] text-gray-500">{row.sieveFrom || "\u2014"}</td>
                  <td className="px-2 text-center font-mono text-[9px] text-gray-500">{row.sieveTo || "\u2014"}</td>
                  <td className="px-2 text-right tabular-nums font-medium text-gray-800">
                    {row.priceDefVvs != null ? formatMoney(row.priceDefVvs, "USD", { decimals: 0, locale: readLocaleFromStorage() }) : <span className="text-gray-300">\u2014</span>}
                  </td>
                  <td className="px-2 text-right tabular-nums text-gray-700">
                    {row.priceFghVs != null ? formatMoney(row.priceFghVs, "USD", { decimals: 0, locale: readLocaleFromStorage() }) : <span className="text-gray-300">\u2014</span>}
                  </td>
                  <td className="px-2 text-right tabular-nums text-gray-700">
                    {row.priceFghSi != null ? formatMoney(row.priceFghSi, "USD", { decimals: 0, locale: readLocaleFromStorage() }) : <span className="text-gray-300">\u2014</span>}
                  </td>
                  <td className="px-2 text-right tabular-nums text-gray-600">
                    {row.priceFghSiP1 != null ? formatMoney(row.priceFghSiP1, "USD", { decimals: 0, locale: readLocaleFromStorage() }) : <span className="text-gray-300">\u2014</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2 bg-gray-50 border-t border-gray-200 text-[9px] text-gray-400">
          Click any price cell to edit. Prices are $/ct per quality tier. Quality tiers are defined in Quality (Parcels) tab.
          Sieve sizes are industry-standard — customize only if your market uses a different scale.
        </div>
      </div>
    </div>
  );
}
