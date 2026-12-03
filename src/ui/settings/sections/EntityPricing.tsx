"use client";

/* ═══ EntityPricing — Pricing rules / costing section ═══

   Renders entity-specific pricing configuration:
   - BR: Rapaport feed, margin floors, auto-match tolerance, supplier tiers
   - OJ: Atelier hourly rates, gem-setting fees, markup, metal cost feed

   Used by: BR, OJ */

import { useState } from "react";
import { normalizeLegacyMoney } from "@/lib/format";
import { Toggle } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { NumberField } from "@/ui/shared/NumberField";

/* ─── Props ─── */

type EntityPricingProps = {
  entity: "br" | "oj";
};

/* ─── Component ─── */

export function EntityPricing({ entity }: EntityPricingProps) {
  if (entity === "br") return <BrPricingPanel />;
  return <OjPricingPanel />;
}

/* ═══ BR Pricing rules ═══
   SampleTradingCo-specific defaults: Rapaport sub feed, supplier markup tiers,
   sell-side margin floors. These are the rules that prevent under-margin
   sales by inexperienced salespeople. */

function BrPricingPanel() {
  const toast = useToast();
  const [rapaportSub, setRapaportSub] = useState(true);
  const [defaultMarginFloorPct, setDefaultMarginFloorPct] = useState(8);
  const [hardStopMarginPct, setHardStopMarginPct] = useState(3);
  const [autoMatchTolerance, setAutoMatchTolerance] = useState(2);

  return (
    <div className="max-w-2xl space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Default margins, market data feeds, and matching tolerances for the diamond
        trading floor. Per-stone pricing always overrides these defaults.
      </div>

      <div className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100">
        <SettingRow
          label="Rapaport price feed"
          desc="Pulls weekly Rapaport list pricing. Powers the Rap-disc% display on Singles and Parcels."
        >
          <Toggle value={rapaportSub} onChange={() => { setRapaportSub(!rapaportSub); toast.show("Rapaport feed setting changed — local only, not saved yet", "info"); }} />
        </SettingRow>
        <NumberRow
          label="Default margin floor"
          desc="Minimum margin allowed without manager approval. Sales below this trigger a soft warning."
          value={defaultMarginFloorPct}
          unit="%"
          onChange={setDefaultMarginFloorPct}
          min={0}
          max={50}
        />
        <NumberRow
          label="Hard-stop margin"
          desc="Sales below this percentage are blocked entirely. Only Ben can override."
          value={hardStopMarginPct}
          unit="%"
          onChange={setHardStopMarginPct}
          min={0}
          max={20}
        />
        <NumberRow
          label="AI auto-match tolerance"
          desc="Carat weight tolerance for AI to suggest a stone match against a request. Higher = more candidates."
          value={autoMatchTolerance}
          unit="%"
          onChange={setAutoMatchTolerance}
          min={1}
          max={10}
        />
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">Supplier markup tiers</div>
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-[9px] uppercase text-gray-400">
              <th className="text-left py-1">Tier</th>
              <th className="text-left py-1">Suppliers</th>
              <th className="text-right py-1">Default markup</th>
            </tr>
          </thead>
          <tbody>
            {[
              { tier: "Direct cutter", suppliers: "Antwerp Cuts BV, Mumbai Diamond Co", markup: "8%" },
              { tier: "Authorized dealer", suppliers: "Ohrenstein & Fr\u00e8res, R. Steinmetz Sons", markup: "12%" },
              { tier: "Bourse trader", suppliers: "AWDC member trades", markup: "5%" },
              { tier: "Memo-in / Consignment", suppliers: "Returns to consignor at agreed price", markup: "0%" },
            ].map((row) => (
              <tr key={row.tier} className="border-t border-gray-50">
                <td className="py-1.5 font-medium text-gray-700">{row.tier}</td>
                <td className="py-1.5 text-[10px] text-gray-500">{row.suppliers}</td>
                <td className="py-1.5 text-right tabular-nums font-semibold">{row.markup}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Pricing rules apply to all BR users. Individual deal overrides are tracked in the
        document audit log and visible to Ben in <span className="font-medium">Cockpit → Margins</span>.
      </div>
    </div>
  );
}

/* ═══ OJ Pricing & costing ═══
   Atelier costing defaults: hourly rates per role, gem-setting fees,
   alloy markup tiers, mounting setup fees. Drives the cost-of-goods on
   work orders. */

function OjPricingPanel() {
  const toast = useToast();
  const [defaultMarkupPct, setDefaultMarkupPct] = useState(180);
  const [autoUpdateMetalCost, setAutoUpdateMetalCost] = useState(true);

  return (
    <div className="max-w-2xl space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Atelier hourly rates, setting fees, and markup tiers used to calculate
        work order costs and sell prices. These flow through every WO.
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">Atelier hourly rates</div>
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-[9px] uppercase text-gray-400">
              <th className="text-left py-1">Role</th>
              <th className="text-left py-1">Internal cost / hr</th>
              <th className="text-right py-1">Billed rate / hr</th>
            </tr>
          </thead>
          <tbody>
            {[
              { role: "Designer (Dima)",  cost: "\u20ac42", billed: "\u20ac95" },
              { role: "Master goldsmith (Maga)", cost: "\u20ac38", billed: "\u20ac85" },
              { role: "Goldsmith (Achmet)", cost: "\u20ac32", billed: "\u20ac72" },
              { role: "In-house setter (Ramzan)", cost: "\u20ac36", billed: "\u20ac80" },
              { role: "External goldsmith (Gosha)", cost: "\u20ac55", billed: "\u20ac110" },
              { role: "External setter (RAZ)", cost: "\u20ac60", billed: "\u20ac125" },
            ].map((row) => (
              <tr key={row.role} className="border-t border-gray-50">
                <td className="py-1.5 font-medium text-gray-700">{row.role}</td>
                <td className="py-1.5 tabular-nums text-gray-600">{normalizeLegacyMoney(row.cost)}</td>
                <td className="py-1.5 text-right tabular-nums font-semibold">{normalizeLegacyMoney(row.billed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">Gem-setting fees (per stone)</div>
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-[9px] uppercase text-gray-400">
              <th className="text-left py-1">Setting style</th>
              <th className="text-left py-1">Carat range</th>
              <th className="text-right py-1">Fee</th>
            </tr>
          </thead>
          <tbody>
            {[
              { style: "Prong (4 or 6)", range: "0.10 \u2013 0.50 ct", fee: "\u20ac18" },
              { style: "Prong (4 or 6)", range: "0.50 \u2013 1.50 ct", fee: "\u20ac32" },
              { style: "Prong (4 or 6)", range: "1.50 \u2013 3.00 ct", fee: "\u20ac55" },
              { style: "Bezel",          range: "Any",            fee: "\u20ac42" },
              { style: "Pav\u00e9 / micro",   range: "< 0.05 ct",      fee: "\u20ac8" },
              { style: "Channel",        range: "Per linear cm",  fee: "\u20ac28" },
              { style: "Tension",        range: "Any",            fee: "\u20ac95" },
            ].map((row) => (
              <tr key={`${row.style}-${row.range}`} className="border-t border-gray-50">
                <td className="py-1.5 font-medium text-gray-700">{row.style}</td>
                <td className="py-1.5 text-[10px] text-gray-500">{row.range}</td>
                <td className="py-1.5 text-right tabular-nums font-semibold">{row.fee}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100">
        <NumberRow
          label="Default sell-side markup"
          desc="Applied to total cost (materials + labor + setting) when calculating retail price."
          value={defaultMarkupPct}
          unit="%"
          onChange={setDefaultMarkupPct}
          min={50}
          max={500}
          step={10}
        />
        <SettingRow
          label="Auto-update metal cost from London Fix"
          desc="Recalculate WIP gold/platinum cost using LBMA AM fix at 10:30 London time."
        >
          <Toggle value={autoUpdateMetalCost} onChange={() => { setAutoUpdateMetalCost(!autoUpdateMetalCost); toast.show("Setting changed — local only, not saved yet", "info"); }} />
        </SettingRow>
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Detailed lane operation pricing lives in <span className="font-medium">Settings → Jewels → Pricing</span>.
        This panel covers entity-level defaults that aren&apos;t lane-specific.
      </div>
    </div>
  );
}

/* ─── Reusable rows ─── */

function SettingRow({
  label,
  desc,
  children,
}: {
  label: string;
  desc: string;
  children: React.ReactNode;
}) {
  return (
    <div className="p-4 flex items-start gap-4">
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-medium text-gray-800">{label}</div>
        <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{desc}</div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function NumberRow({
  label,
  desc,
  value,
  unit,
  onChange,
  min,
  max,
  step = 1,
}: {
  label: string;
  desc: string;
  value: number;
  unit: string;
  onChange: (n: number) => void;
  min: number;
  max: number;
  step?: number;
}) {
  return (
    <div className="p-4 flex items-start gap-4">
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-medium text-gray-800">{label}</div>
        <div className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{desc}</div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <NumberField
          kind="percent"
          decimals={0}
          value={value}
          onChange={(v) => {
            const n = Math.max(min, Math.min(max, v ?? min));
            onChange(n);
          }}
          className="w-16 h-8 text-center border border-gray-200 rounded text-[12px] font-medium tabular-nums outline-none focus:border-gray-400"
        />
        <span className="text-[11px] text-gray-500">{unit}</span>
      </div>
    </div>
  );
}
