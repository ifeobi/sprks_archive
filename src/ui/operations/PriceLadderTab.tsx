"use client";

/* Price ladder — Settings → Records → Price ladder.
   M2 from the 2026-05-25 Diamonds Parcels audit + brief parcels-rebuild
   §4 C1 remainder. Editor was previously inline in src/ui/carats/Parcels.tsx
   under a "More ⋯" → "Edit ladder" affordance; promoted here so any
   future surface that needs the same per-band $/ct table reads from
   the same source. Parcels still reads the ladder via the shared module
   and applies it from its own More menu (Apply ladder to subs); only
   the editor moved. */

import { useEffect, useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import {
  type LadderRow,
  DEFAULT_PRICE_LADDER,
  PARCEL_LADDER_EVENT,
  loadLadder,
  saveLadder,
} from "@/lib/priceLadder";

export function PriceLadderTab() {
  const [rows, setRows] = useState<LadderRow[]>(() => loadLadder());

  /* Keep this editor in sync with other tabs / surfaces that may write
     to the same localStorage key. The shared module fires a CustomEvent
     after every save; storage events already cover the cross-tab case. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setRows(loadLadder());
    window.addEventListener(PARCEL_LADDER_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(PARCEL_LADDER_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const persist = (next: LadderRow[]) => {
    setRows(next);
    saveLadder(next);
  };
  const setBand = (ri: number, value: string) => {
    persist(rows.map((r, i) => (i === ri ? { ...r, band: value } : r)));
  };
  const setNum = (ri: number, field: "lo" | "hi" | "+" | "++" | "+++", value: number | null) => {
    persist(rows.map((r, i) => (i === ri ? { ...r, [field]: value ?? 0 } : r)));
  };

  const totalCustomised = rows.length !== DEFAULT_PRICE_LADDER.length
    ? rows.length
    : rows.reduce((n, r, i) => {
        const d = DEFAULT_PRICE_LADDER[i];
        if (!d) return n + 1;
        if (r.band !== d.band || r.lo !== d.lo || r.hi !== d.hi
          || r["+"] !== d["+"] || r["++"] !== d["++"] || r["+++"] !== d["+++"]) return n + 1;
        return n;
      }, 0);

  const isDirty = totalCustomised > 0;

  return (
    <div className="p-4 space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[13px] font-semibold text-gray-800">Price ladder</h2>
          <p className="text-[11px] text-gray-500 mt-0.5 max-w-2xl">
            Default $/ct prices for parcel sub-bands, keyed by sieve range × demand
            rank. Parcels reads these as the "Market ↪" suggestion next to each sub's
            sell price, and as the source for "Apply ladder to subs" on the parcel
            More menu. Edits save on this device. DMDX live pricing replaces the
            manual numbers once the market-data hub ships.
          </p>
        </div>
        <div className="flex items-center gap-2 whitespace-nowrap pt-0.5">
          {isDirty && (
            <span className="text-[10px] text-gray-400" title="At least one band differs from the seed default.">
              {totalCustomised} band{totalCustomised === 1 ? "" : "s"} customised
            </span>
          )}
          <button
            type="button"
            onClick={() => persist(DEFAULT_PRICE_LADDER)}
            className="px-2 py-1 text-[10px] rounded border border-gray-200 text-gray-500 hover:bg-gray-50"
            title="Restore the seed defaults. Local edits are overwritten."
          >Reset to defaults</button>
          <button
            type="button"
            onClick={() => persist([...rows, { band: "New band", lo: 0, hi: 0, "+": 0, "++": 0, "+++": 0 }])}
            className="px-2 py-1 text-[10px] rounded border border-gray-200 text-gray-600 hover:bg-gray-50"
          >+ Band</button>
        </div>
      </div>

      <div className="border border-gray-200 rounded-lg bg-white overflow-hidden">
        <table className="w-full" style={{ borderCollapse: "collapse" }}>
          <thead>
            <tr className="text-[9px] text-gray-400 uppercase tracking-wider bg-gray-50">
              <th className="text-left px-3 py-2 w-40">Band label</th>
              <th className="text-right px-2 py-2 w-20">Sieve from</th>
              <th className="text-right px-2 py-2 w-20">Sieve to</th>
              <th className="text-right px-3 py-2 w-24">+ $/ct</th>
              <th className="text-right px-3 py-2 w-24">++ $/ct</th>
              <th className="text-right px-3 py-2 w-24">+++ $/ct</th>
              <th className="px-2 py-2 w-12"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={ri} className="text-[11px]" style={{ borderTop: "1px solid var(--row-b,#f3f4f6)", height: 32 }}>
                <td className="px-3">
                  <input
                    value={row.band}
                    onChange={(e) => setBand(ri, e.target.value)}
                    className="w-full h-6 px-1.5 text-[11px] border border-gray-200 rounded outline-none focus:border-blue-400"
                  />
                </td>
                <td className="px-2">
                  <NumberField
                    kind="plain"
                    value={row.lo}
                    onChange={(n) => setNum(ri, "lo", n)}
                    className="w-full h-6 px-1.5 text-[11px] text-right tabular-nums border border-gray-200 rounded outline-none focus:border-blue-400"
                  />
                </td>
                <td className="px-2">
                  <NumberField
                    kind="plain"
                    value={row.hi}
                    onChange={(n) => setNum(ri, "hi", n)}
                    className="w-full h-6 px-1.5 text-[11px] text-right tabular-nums border border-gray-200 rounded outline-none focus:border-blue-400"
                  />
                </td>
                {(["+", "++", "+++"] as const).map((rk) => (
                  <td key={rk} className="px-3">
                    <div className="relative">
                      <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-gray-300 text-[10px]">$</span>
                      <NumberField
                        kind="money"
                        decimals={0}
                        value={row[rk]}
                        onChange={(n) => setNum(ri, rk, n)}
                        className="w-full h-6 pl-4 pr-1.5 text-[11px] text-right tabular-nums border border-gray-200 rounded outline-none focus:border-blue-400"
                      />
                    </div>
                  </td>
                ))}
                <td className="px-2 text-right">
                  <button
                    type="button"
                    onClick={() => persist(rows.filter((_, i) => i !== ri))}
                    className="text-[10px] text-red-400 hover:text-red-600"
                    title="Remove this band. Sub-parcels whose sieve falls in the gap will lose their market suggestion."
                  >remove</button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-4 text-[11px] text-gray-400 italic text-center">
                  No bands configured. Use Reset to defaults to restore the seed.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="text-[10px] text-gray-400 max-w-2xl">
        How it works: a sub-band's sieve label (e.g. "+11.50") is parsed to a number
        and matched against the first band whose range covers it. The sub's demand
        rank (+ / ++ / +++) picks the column. Saved bands feed the "↪ Market" chip
        in the Parcels sub-row popover and the "Apply ladder to subs" sweep on the
        Parcels More menu. Sub-bands stored in Total mode are skipped by
        the sweep — that's intentional, the operator set a fixed total there.
      </div>
    </div>
  );
}
