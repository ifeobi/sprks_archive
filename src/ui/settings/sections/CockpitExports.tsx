"use client";

import { useState, useEffect, useCallback } from "react";
import { useToast } from "@/ui/Toast";

/* ─── localStorage persistence helper ─── */

const SETTINGS_STORAGE_KEY = "sprks.cockpit-settings.v1";

function usePersistentState<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const storageKey = `${SETTINGS_STORAGE_KEY}.${key}`;

  const [value, setValueRaw] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      const stored = localStorage.getItem(storageKey);
      return stored !== null ? (JSON.parse(stored) as T) : initial;
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      /* quota exceeded — silently degrade */
    }
  }, [storageKey, value]);

  const setValue = useCallback(
    (v: T | ((prev: T) => T)) => setValueRaw(v),
    [],
  );

  return [value, setValue];
}

/* ─── Toggle row — reusable settings row with on/off switch ─── */

function ToggleRow({
  label,
  desc,
  value,
  onChange,
}: {
  label: string;
  desc: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="p-4 flex items-start gap-4">
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-medium text-gray-800">{label}</div>
        <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{desc}</div>
      </div>
      <button
        onClick={() => onChange(!value)}
        className={`shrink-0 w-8 h-[18px] rounded-full transition-colors relative ${
          value ? "bg-emerald-500" : "bg-gray-200"
        }`}
        aria-pressed={value}
        aria-label={label}
      >
        <span
          className={`absolute top-[2px] w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-all ${
            value ? "left-[16px]" : "left-[2px]"
          }`}
        />
      </button>
    </div>
  );
}

export function CockpitExports() {
  const toast = useToast();

  /* Export template state (persisted) */
  const [exportFormat, setExportFormat] = usePersistentState<"belgian" | "french">("exportFormat", "belgian");
  const [csvDelimiter, setCsvDelimiter] = usePersistentState<"semicolon" | "comma">("csvDelimiter", "semicolon");
  const [dateFormat, setDateFormat] = usePersistentState<"DD.MM.YY" | "YYYY-MM-DD">("dateFormat", "DD.MM.YY");
  const [includeVat, setIncludeVat] = usePersistentState("vatBreakdown", true);

  return (
    <>
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Format configuration for bookkeeper export packs. Belgian format for BR/OJ,
        French format for GD. Each entity&apos;s pack is generated separately.
      </div>
      <div className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100">
        <div className="p-4 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-gray-800">Chart of accounts standard</div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              Belgian PCMN for BR/OJ entities, French PCG for GD.
            </div>
          </div>
          <div className="flex items-center gap-1">
            {(["belgian", "french"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setExportFormat(f)}
                className={`px-3 py-1 text-[11px] rounded ${
                  exportFormat === f
                    ? "bg-gray-900 text-white"
                    : "text-gray-500 hover:bg-gray-100"
                }`}
              >
                {f === "belgian" ? "PCMN (Belgian)" : "PCG (French)"}
              </button>
            ))}
          </div>
        </div>
        <div className="p-4 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-gray-800">CSV delimiter</div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              Semicolon is standard for EU accounting software.
            </div>
          </div>
          <div className="flex items-center gap-1">
            {(["semicolon", "comma"] as const).map((d) => (
              <button
                key={d}
                onClick={() => setCsvDelimiter(d)}
                className={`px-3 py-1 text-[11px] rounded ${
                  csvDelimiter === d
                    ? "bg-gray-900 text-white"
                    : "text-gray-500 hover:bg-gray-100"
                }`}
              >
                {d === "semicolon" ? "; (semicolon)" : ", (comma)"}
              </button>
            ))}
          </div>
        </div>
        <div className="p-4 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-gray-800">Date format</div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              Format used in exported CSV and PDF documents.
            </div>
          </div>
          <div className="flex items-center gap-1">
            {(["DD.MM.YY", "YYYY-MM-DD"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setDateFormat(f)}
                className={`px-3 py-1 text-[11px] rounded ${
                  dateFormat === f
                    ? "bg-gray-900 text-white"
                    : "text-gray-500 hover:bg-gray-100"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        <ToggleRow
          label="Include VAT breakdown"
          desc="Add separate VAT lines per rate (21% Belgian, 20% French, 0% intra-EU/export)."
          value={includeVat}
          onChange={setIncludeVat}
        />
      </div>

      {/* Per-entity export profiles */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden mt-4">
        <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-100">
          <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Per-Entity Export Profiles</div>
        </div>
        <div className="divide-y divide-gray-50">
          {([
            { entity: "SampleTradingCo BV", code: "BR", framework: "PCMN (Belgian)", vat: "21% BTW", currency: "EUR + USD", schedule: "Monthly, 5th business day" },
            { entity: "SampleJewelryCo BV", code: "OJ", framework: "PCMN (Belgian)", vat: "21% BTW", currency: "EUR", schedule: "Monthly, 5th business day" },
            { entity: "Antwerp Ateliers BV", code: "AA", framework: "PCMN (Belgian)", vat: "21% BTW", currency: "EUR", schedule: "Quarterly" },
            { entity: "Ajediam", code: "AJ", framework: "PCMN (Belgian)", vat: "21% BTW", currency: "EUR", schedule: "Quarterly" },
            { entity: "SampleRetailCo", code: "GD", framework: "PCG (French)", vat: "20% TVA", currency: "EUR", schedule: "Monthly, 10th" },
          ] as const).map((e) => (
            <div key={e.code} className="group px-4 py-2.5 hover:bg-gray-50/50">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-[12px] font-semibold text-gray-800">{e.entity}</span>
                <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded">{e.code}</span>
                <div className="flex-1" />
                <button onClick={() => toast.show(`Edit ${e.code} export profile`)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500">Edit</button>
              </div>
              <div className="flex items-center gap-4 text-[10px] text-gray-500">
                <span>{e.framework}</span>
                <span>{e.vat}</span>
                <span>{e.currency}</span>
                <span>{e.schedule}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="text-[10px] text-gray-400 mt-2">
        Phase B: scheduled auto-export to bookkeeper email + FTP, with XBRL iXBRL output for Belgian filing.
      </div>
    </>
  );
}
