"use client";

import { useState } from "react";
import { Toggle } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { entityProfiles } from "@/data/entity-profiles";
import type { DocEntity } from "@/data/documents";
import { formatNumber, readLocaleFromStorage } from "@/lib/format";

/* ─── Constants ─── */

const ENTITY_LABELS: Record<string, string> = {
  br: "BR",
  oj: "OJ",
  gd: "GD",
};

const ENTITY_COLORS: Record<string, string> = {
  br: "#10b981",
  oj: "#3b82f6",
  gd: "#f97316",
};

/* VAT config per entity */
type VatConfig = {
  entity: DocEntity;
  vatEnabled: boolean;
  defaultRate: number;
  autoCalculate: boolean;
  note: string;
};

const SEED_VAT: VatConfig[] = [
  { entity: "br", vatEnabled: false, defaultRate: 0, autoCalculate: false, note: "Diamond trade — often VAT-exempt under margin scheme" },
  { entity: "oj", vatEnabled: true, defaultRate: 21, autoCalculate: true, note: "Fabrication exempt under Art. 44 \u00A71 WBTW. Stone supply at 21% Belgian VAT." },
  { entity: "gd", vatEnabled: true, defaultRate: 20, autoCalculate: true, note: "French standard rate 20%" },
];

/* ─── Component ─── */

export function DocumentsVat() {
  const toast = useToast();
  const [vatConfigs, setVatConfigs] = useState<VatConfig[]>(SEED_VAT);

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Per-entity VAT configuration. Controls default rates and auto-calculation behavior on new documents.
      </div>

      {vatConfigs.map((vc, idx) => {
        const ep = entityProfiles[vc.entity];
        const color = ENTITY_COLORS[vc.entity];
        return (
          <div key={vc.entity} className="bg-white border border-gray-200 rounded-lg overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-bold text-white"
                  style={{ backgroundColor: color }}
                >
                  {ENTITY_LABELS[vc.entity]}
                </span>
                <span className="text-[13px] font-semibold text-gray-800">{ep.companyName}</span>
                <span className="text-[10px] text-gray-400">{ep.country}</span>
              </div>
            </div>

            <div className="px-4 py-3 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-gray-700">VAT enabled</div>
                  <div className="text-[10px] text-gray-400">Apply VAT to new documents by default</div>
                </div>
                <Toggle
                  value={vc.vatEnabled}
                  onChange={() => {
                    setVatConfigs((prev) =>
                      prev.map((v, i) => (i === idx ? { ...v, vatEnabled: !v.vatEnabled } : v)),
                    );
                    toast.show(`${ep.companyName}: VAT ${vc.vatEnabled ? "disabled" : "enabled"}`);
                  }}
                />
              </div>

              <div className="flex items-center gap-3 text-[11px]">
                <span className="text-gray-500 w-40">Default VAT rate</span>
                <span className="font-medium text-gray-700 font-mono tabular-nums">{formatNumber(vc.defaultRate, { maxDecimals: 2, locale: readLocaleFromStorage() })}%</span>
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-gray-700">Auto-calculate</div>
                  <div className="text-[10px] text-gray-400">Automatically compute VAT on line items</div>
                </div>
                <Toggle
                  value={vc.autoCalculate}
                  onChange={() => {
                    setVatConfigs((prev) =>
                      prev.map((v, i) => (i === idx ? { ...v, autoCalculate: !v.autoCalculate } : v)),
                    );
                    toast.show(`${ep.companyName}: auto-calculate ${vc.autoCalculate ? "off" : "on"}`);
                  }}
                />
              </div>

              <div className="bg-gray-50 rounded px-3 py-2 text-[10px] text-gray-500 leading-relaxed">
                {vc.note}
              </div>
            </div>
          </div>
        );
      })}

      {/* Special rules */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Special Rules</div>
        {[
          { label: "Intra-EU reverse charge", desc: "B2B sales within EU — VAT shifted to buyer. Applied when buyer has valid EU VAT number in a different member state." },
          { label: "Non-EU export 0%", desc: "Exports outside the EU are zero-rated. Requires proof of export (shipping documentation)." },
          { label: "Diamond margin scheme", desc: "Second-hand goods / margin scheme for diamonds. VAT applies only to the profit margin, not the full sale price." },
        ].map((rule) => (
          <div key={rule.label} className="flex items-start gap-3 py-1">
            <div className="w-1 h-1 rounded-full bg-gray-300 mt-1.5 shrink-0" />
            <div>
              <div className="text-[11px] font-medium text-gray-700">{rule.label}</div>
              <div className="text-[10px] text-gray-500 mt-0.5">{rule.desc}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
