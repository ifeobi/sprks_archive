"use client";

import { useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import {
  SINGLES_ID_PRESETS,
  PARCELS_ID_PRESETS,
  type StockIdFormat,
} from "@/data/carats-settings";

export function CaratsStockIds() {
  /* ─── Stock ID format state ─── */
  const [singlesIdFormat, setSinglesIdFormat] = useState<StockIdFormat>(SINGLES_ID_PRESETS[0].format);
  const [parcelsIdFormat, setParcelsIdFormat] = useState<StockIdFormat>(PARCELS_ID_PRESETS[0].format);

  return (
    <div className="max-w-3xl space-y-5">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">How stock numbers are generated when adding new singles or parcels. Pick a preset and customize the prefix, year format, and suffix. IDs are auto-generated on creation — existing stones keep their current IDs.</div>

      {/* ── Singles ID Format ── */}
      {(() => {
        const IdFormatCard = ({ title, presets, active, onChange }: { title: string; presets: typeof SINGLES_ID_PRESETS; active: StockIdFormat; onChange: (f: StockIdFormat) => void }) => (
          <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200">
              <span className="text-[12px] font-semibold text-gray-900">{title}</span>
            </div>
            <div className="p-4 space-y-4">
              {/* Preset picker */}
              <div>
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">Preset</div>
                <div className="grid grid-cols-1 gap-1.5">
                  {presets.map((p) => {
                    const isActive = active.label === p.format.label;
                    return (
                      <button
                        key={p.id}
                        onClick={() => onChange(p.format)}
                        className={
                          "text-left px-3 py-2 rounded-lg border transition-all " +
                          (isActive
                            ? "border-gray-700 bg-gray-800 text-white"
                            : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")
                        }
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="text-[11px] font-medium">{p.label}</div>
                            <div className={"text-[10px] mt-0.5 " + (isActive ? "text-gray-400" : "text-gray-500")}>{p.desc}</div>
                          </div>
                          <span className={"font-mono text-[12px] font-bold " + (isActive ? "text-white" : "text-gray-900")}>{p.format.example}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Active format detail */}
              <div className="border border-gray-200 rounded-lg p-3 bg-gray-50/50">
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">Active Format</div>
                <div className="flex items-center gap-3">
                  <div className="font-mono text-[18px] font-bold text-gray-900">{active.example}</div>
                  <div className="text-[10px] text-gray-500">Pattern: <span className="font-mono">{active.label}</span></div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 mt-3">
                  <div>
                    <div className="text-[9px] text-gray-400 uppercase tracking-wider">Prefix</div>
                    <input
                      value={active.prefix}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
                        onChange({ ...active, prefix: val, example: val + (active.year !== "none" ? active.separator + "25" : "") + active.separator + (active.suffixType === "sequential" ? "0".repeat(Math.max(0, active.suffixLength - 1)) + "1" : "XXXX") });
                      }}
                      className="mt-1 w-full h-7 px-2 text-[11px] font-mono border border-gray-200 rounded bg-white outline-none focus:border-gray-400"
                      maxLength={6}
                      placeholder="DS"
                    />
                  </div>
                  <div>
                    <div className="text-[9px] text-gray-400 uppercase tracking-wider">Year</div>
                    <select
                      value={active.year}
                      onChange={(e) => onChange({ ...active, year: e.target.value as "YY" | "YYYY" | "none" })}
                      className="mt-1 w-full h-7 px-1 text-[11px] border border-gray-200 rounded bg-white outline-none focus:border-gray-400"
                    >
                      <option value="YY">YY (25)</option>
                      <option value="YYYY">YYYY (2025)</option>
                      <option value="none">None</option>
                    </select>
                  </div>
                  <div>
                    <div className="text-[9px] text-gray-400 uppercase tracking-wider">Separator</div>
                    <select
                      value={active.separator}
                      onChange={(e) => onChange({ ...active, separator: e.target.value })}
                      className="mt-1 w-full h-7 px-1 text-[11px] border border-gray-200 rounded bg-white outline-none focus:border-gray-400"
                    >
                      <option value="-">Dash (-)</option>
                      <option value=".">Dot (.)</option>
                      <option value="">None</option>
                    </select>
                  </div>
                  <div>
                    <div className="text-[9px] text-gray-400 uppercase tracking-wider">Suffix</div>
                    <select
                      value={active.suffixType}
                      onChange={(e) => onChange({ ...active, suffixType: e.target.value as "alphanum" | "sequential" | "cert" })}
                      className="mt-1 w-full h-7 px-1 text-[11px] border border-gray-200 rounded bg-white outline-none focus:border-gray-400"
                    >
                      <option value="alphanum">4 Alphanumeric</option>
                      <option value="sequential">Sequential</option>
                      <option value="cert">Cert Number</option>
                    </select>
                  </div>
                </div>
                {active.suffixType === "sequential" && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-[9px] text-gray-400">Next number:</span>
                    <NumberField
                      kind="plain"
                      decimals={0}
                      value={active.nextSequential ?? 1}
                      onChange={(v) => onChange({ ...active, nextSequential: v ?? 1 })}
                      className="w-20 h-6 px-2 text-[11px] font-mono border border-gray-200 rounded bg-white outline-none focus:border-gray-400 tabular-nums"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        );

        return (
          <>
            <IdFormatCard title="Singles (Diamond Stones)" presets={SINGLES_ID_PRESETS} active={singlesIdFormat} onChange={setSinglesIdFormat} />
            <IdFormatCard title="Parcels" presets={PARCELS_ID_PRESETS} active={parcelsIdFormat} onChange={setParcelsIdFormat} />
          </>
        );
      })()}
    </div>
  );
}
