"use client";

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import { PRICING_DEFAULTS, type PricingDefaults } from "@/data/jewels-settings";
import { resolvedPricing } from "@/data/jewels-pricing-resolved";
import { setPolicyOverride, clearPolicyOverride, hasPolicyOverride, usePolicyOverridesTick } from "@/data/policy-overrides";
import { parseNumberLoose, useFormat } from "@/lib/format";

export function JewelsPricing() {
  const toast = useToast();
  const fmt = useFormat();

  /* ─── Pricing edit-in-place — writes through to the policy-overrides
     store so the Costing tab (resolvedPricing) really uses the edits. ─── */
  usePolicyOverridesTick();
  const live = resolvedPricing();
  const [editingPrice, setEditingPrice] = useState<string | null>(null);
  const [editPriceVal, setEditPriceVal] = useState("");

  /* materialMarkup is stored as a fraction but edited as %. */
  const PCT_KEYS = new Set<string>(["materialMarkup"]);

  const pricingItems: Array<{ key: string; label: string; defaultVal: number; unit: string; prefix: string; suffix: string; group: string }> = [
    { key: "laborRate", label: "Labor Rate", defaultVal: PRICING_DEFAULTS.laborRate, unit: "per hour", prefix: "\u20AC", suffix: "", group: "labor" },
    { key: "materialMarkup", label: "Material Markup", defaultVal: PRICING_DEFAULTS.materialMarkup * 100, unit: "on raw materials", prefix: "", suffix: "%", group: "labor" },
    { key: "designFee", label: "Design & CAD", defaultVal: PRICING_DEFAULTS.designFee, unit: "flat", prefix: "\u20AC", suffix: "", group: "service" },
    { key: "castingFee", label: "Casting", defaultVal: PRICING_DEFAULTS.castingFee, unit: "flat (full cycle)", prefix: "\u20AC", suffix: "", group: "service" },
    { key: "settingFee", label: "Stone Setting", defaultVal: PRICING_DEFAULTS.settingFee, unit: "flat (base)", prefix: "\u20AC", suffix: "", group: "service" },
    { key: "rhodiumFee", label: "Rhodium Plating", defaultVal: PRICING_DEFAULTS.rhodiumFee, unit: "per piece", prefix: "\u20AC", suffix: "", group: "service" },
    { key: "photoFee", label: "Photography", defaultVal: PRICING_DEFAULTS.photoFee, unit: "per piece", prefix: "\u20AC", suffix: "", group: "service" },
    { key: "hallmarkFee", label: "Hallmark", defaultVal: PRICING_DEFAULTS.hallmarkFee, unit: "per piece", prefix: "\u20AC", suffix: "", group: "service" },
    { key: "engravingFeeText", label: "Text Engraving", defaultVal: PRICING_DEFAULTS.engravingFeeText, unit: "per piece", prefix: "\u20AC", suffix: "", group: "service" },
    { key: "engravingFeePattern", label: "Pattern Engraving", defaultVal: PRICING_DEFAULTS.engravingFeePattern, unit: "per piece", prefix: "\u20AC", suffix: "", group: "service" },
    { key: "rushSurcharge", label: "Rush Surcharge", defaultVal: PRICING_DEFAULTS.rushSurcharge, unit: "48h service", prefix: "\u20AC", suffix: "", group: "service" },
    { key: "complexityFee", label: "Complexity Surcharge", defaultVal: PRICING_DEFAULTS.complexityFee, unit: "complex made-to-order builds", prefix: "\u20AC", suffix: "", group: "complexity" },
    { key: "complexitySimpleLaborX", label: "Simple \u2014 Labor Factor", defaultVal: PRICING_DEFAULTS.complexitySimpleLaborX, unit: "on bench hours", prefix: "", suffix: "\u00D7", group: "complexity" },
    { key: "complexityComplexLaborX", label: "Complex \u2014 Labor Factor", defaultVal: PRICING_DEFAULTS.complexityComplexLaborX, unit: "on bench hours", prefix: "", suffix: "\u00D7", group: "complexity" },
  ];
  const laborItems = pricingItems.filter((p) => p.group === "labor");
  const serviceItems = pricingItems.filter((p) => p.group === "service");
  const complexityItems = pricingItems.filter((p) => p.group === "complexity");
  const getVal = (item: typeof pricingItems[0]) => {
    const raw = live[item.key as keyof PricingDefaults];
    return PCT_KEYS.has(item.key) ? Math.round(raw * 1000) / 10 : raw;
  };
  const fmtVal = (item: typeof pricingItems[0]) => {
    const v = getVal(item);
    /* Locale-formatted display so a value reads in the operator's regional
       format: a €1000 fee shows "1.000,00 €" (EU) / "€1,000.00" (US), not a
       bare "€1000". Percent + factor keep their suffix with comma decimals. */
    if (item.suffix === "%") return `${fmt.number(v, { maxDecimals: 2 })}%`;
    if (item.suffix === "×") return `${fmt.number(v, { maxDecimals: 2 })}×`;
    return fmt.money(v, "EUR", { decimals: 2 });
  };
  const isEdited = (key: string) => hasPolicyOverride(`jewels-pricing:${key}`);
  const startEdit = (key: string) => {
    const item = pricingItems.find((p) => p.key === key);
    if (!item) return;
    setEditingPrice(key);
    setEditPriceVal(String(getVal(item)));
  };
  const saveEdit = () => {
    if (!editingPrice) return;
    /* Locale-aware parse: thread the active regional format so a US
       grouped "1,000" saves as 1000 (not 1) and a European "0,7" saves
       as 0.7 (not 0). Without fmt.locale the parser falls back to the
       comma-as-decimal default and underflows US grouped values. */
    const n = parseNumberLoose(editPriceVal, fmt.locale);
    if (n === null) { toast.show("Invalid number", "error"); return; }
    const stored = PCT_KEYS.has(editingPrice) ? n / 100 : n;
    if (stored === PRICING_DEFAULTS[editingPrice as keyof PricingDefaults]) {
      clearPolicyOverride(`jewels-pricing:${editingPrice}`);
    } else {
      setPolicyOverride<{ v: number }>(`jewels-pricing:${editingPrice}`, { v: stored });
    }
    toast.show("Updated — Costing tab uses this now");
    setEditingPrice(null);
  };
  const resetEdit = (key: string) => {
    clearPolicyOverride(`jewels-pricing:${key}`);
    toast.show("Reset to default");
    setEditingPrice(null);
  };

  return (
    <div className="max-w-3xl space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">Rates and fees that drive the Costing tab. Click any value to edit — edits persist on this device and apply to every card's costing immediately.</div>
      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">LABOR & MATERIAL</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
        {laborItems.map((item) => (
          <PricingCard key={item.key} label={item.label} value={fmtVal(item)} unit={item.unit}
            editing={editingPrice === item.key} editValue={editPriceVal}
            edited={isEdited(item.key)}
            onStartEdit={() => startEdit(item.key)} onEditChange={setEditPriceVal}
            onSaveEdit={saveEdit} onCancelEdit={() => setEditingPrice(null)}
            onResetEdit={() => resetEdit(item.key)}
          />
        ))}
      </div>
      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mt-3">SERVICE FEES</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
        {serviceItems.map((item) => (
          <PricingCard key={item.key} label={item.label} value={fmtVal(item)} unit={item.unit}
            editing={editingPrice === item.key} editValue={editPriceVal}
            edited={isEdited(item.key)}
            onStartEdit={() => startEdit(item.key)} onEditChange={setEditPriceVal}
            onSaveEdit={saveEdit} onCancelEdit={() => setEditingPrice(null)}
            onResetEdit={() => resetEdit(item.key)}
          />
        ))}
      </div>
      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mt-3">COMPLEXITY — MADE-TO-ORDER BUILDS</div>
      <div className="text-[10px] text-gray-400 -mt-2">Applies only to Custom / Design Only / Make-from-client-design cards. Simple/complex scales bench hours; complex adds the surcharge. The complexity pick also scales the suggested deadline (0.6× / 1× / 1.6×).</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
        {complexityItems.map((item) => (
          <PricingCard key={item.key} label={item.label} value={fmtVal(item)} unit={item.unit}
            editing={editingPrice === item.key} editValue={editPriceVal}
            edited={isEdited(item.key)}
            onStartEdit={() => startEdit(item.key)} onEditChange={setEditPriceVal}
            onSaveEdit={saveEdit} onCancelEdit={() => setEditingPrice(null)}
            onResetEdit={() => resetEdit(item.key)}
          />
        ))}
      </div>
    </div>
  );
}

/* ─── Helpers ─── */

function PricingCard({
  label,
  value,
  unit,
  editing,
  editValue,
  edited,
  onStartEdit,
  onEditChange,
  onSaveEdit,
  onCancelEdit,
  onResetEdit,
}: {
  label: string;
  value: string;
  unit: string;
  editing?: boolean;
  editValue?: string;
  edited?: boolean;
  onStartEdit?: () => void;
  onEditChange?: (v: string) => void;
  onSaveEdit?: () => void;
  onCancelEdit?: () => void;
  onResetEdit?: () => void;
}) {
  return (
    <div className="bg-gray-50 rounded-lg p-3 group cursor-pointer hover:bg-gray-100/80 transition-colors" onClick={!editing ? onStartEdit : undefined}>
      <div className="text-[9px] text-gray-400 uppercase font-semibold flex items-center gap-1">
        {label}
        {edited && <span className="px-1 py-px rounded text-[8px] font-semibold bg-amber-100 text-amber-700 normal-case tracking-normal">edited</span>}
      </div>
      {editing ? (
        <div className="mt-1 flex items-center gap-1 flex-wrap">
          <input
            autoFocus
            value={editValue ?? ""}
            onChange={(e) => onEditChange?.(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") onSaveEdit?.(); if (e.key === "Escape") onCancelEdit?.(); }}
            className="w-20 px-1.5 py-1 text-[13px] font-bold tabular-nums border border-gray-300 rounded focus:border-gray-500 outline-none"
            onClick={(e) => e.stopPropagation()}
          />
          <button onClick={(e) => { e.stopPropagation(); onSaveEdit?.(); }} className="px-2 py-1 text-[9px] font-medium rounded bg-gray-900 text-white">Save</button>
          <button onClick={(e) => { e.stopPropagation(); onCancelEdit?.(); }} className="px-1.5 py-1 text-[9px] text-gray-400">Cancel</button>
          {edited && <button onClick={(e) => { e.stopPropagation(); onResetEdit?.(); }} className="px-1.5 py-1 text-[9px] text-amber-600 hover:text-amber-700">Reset</button>}
        </div>
      ) : (
        <div className="text-[14px] font-bold tabular-nums mt-0.5">{value}</div>
      )}
      <div className="text-[10px] text-gray-400">{unit}</div>
    </div>
  );
}
