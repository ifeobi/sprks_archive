"use client";

import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { teamTargets, teamMembers } from "@/data/team";
import { formatMoney, formatNumber, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";

/* ═══ DeskTargets — Sales targets & goals ═══

   Configures the Group Revenue / Deals Closed / WOs Delivered / New
   Clients headers on the Desk Overview, plus per-team-member targets
   used in the Team grid. */

export function DeskTargets() {
  useLocaleConfig(); // re-render every number when the locale picker flips
  const toast = useToast();
  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Targets drive the four KPI bars at the top of the Overview and the per-person
        target numbers on Team cards. Set per period — monthly / quarterly / annual.
      </div>

      {/* ── Group targets ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Group targets · April 2026</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <table className="w-full" style={{ borderCollapse: "collapse" }}>
            <thead>
              <tr className="bg-gray-50 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
                <th className="px-3 py-2 text-left border-b border-gray-100">KPI</th>
                <th className="px-3 py-2 text-right border-b border-gray-100 w-24">Current</th>
                <th className="px-3 py-2 text-right border-b border-gray-100 w-24">Target</th>
                <th className="px-3 py-2 text-right border-b border-gray-100 w-20">%</th>
                <th className="px-3 py-2 text-center border-b border-gray-100 w-20">Status</th>
                <th className="px-3 py-2 w-14 border-b border-gray-100" />
              </tr>
            </thead>
            <tbody>
              {teamTargets.map((t) => {
                const pct = Math.min(100, Math.round((t.current / t.target) * 100));
                const tone: PillTone = pct >= 95 ? "green" : pct >= 75 ? "blue" : pct >= 50 ? "orange" : "red";
                const label = pct >= 95 ? "On track" : pct >= 75 ? "Close" : pct >= 50 ? "At risk" : "Behind";
                return (
                  <tr key={t.label} className="group border-b border-gray-50 hover:bg-gray-50/50">
                    <td className="px-3 py-2">
                      <div className="text-[12px] font-medium text-gray-800">{t.label}</div>
                      <div className="text-[10px] text-gray-400">Monthly · reset 1st of month</div>
                    </td>
                    <td className="px-3 py-2 text-right text-[12px] tabular-nums text-gray-700">
                      {t.unit === "€" ? formatMoney(t.current, "EUR", { decimals: 0, locale: readLocaleFromStorage() }) : `${formatNumber(t.current, { locale: readLocaleFromStorage() })} ${t.unit}`}
                    </td>
                    <td className="px-3 py-2 text-right text-[12px] font-medium tabular-nums text-gray-900">
                      {t.unit === "€" ? formatMoney(t.target, "EUR", { decimals: 0, locale: readLocaleFromStorage() }) : `${formatNumber(t.target, { locale: readLocaleFromStorage() })} ${t.unit}`}
                    </td>
                    <td className="px-3 py-2 text-right text-[11px] tabular-nums text-gray-600">{pct}%</td>
                    <td className="px-3 py-2 text-center"><Pill t={tone}>{label}</Pill></td>
                    <td className="px-3 py-2 text-right">
                      <button
                        onClick={() => toast.show(`Edit ${t.label}`)}
                        className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Period settings ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Period &amp; pacing</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          {([
            { label: "Period", value: "Monthly", desc: "Targets reset on the 1st. Quarterly & annual rollups computed automatically" },
            { label: "At-risk threshold", value: "75% at 80% of period", desc: "Dashboard KPI turns amber when pace falls below this" },
            { label: "Behind threshold", value: "50% at 80% of period", desc: "Dashboard KPI turns red and surfaces to Your Focus" },
            { label: "Stretch targets", value: "Off", desc: "Display a second bar at 110% for the teams that like stretch goals" },
            { label: "Show historical", value: "3 months", desc: "Team cards show trailing 3-month avg next to current" },
          ] as const).map((r) => (
            <div key={r.label} className="flex items-center gap-3 py-0.5">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
                <div className="text-[10px] text-gray-400">{r.desc}</div>
              </div>
              <span className="text-[11px] font-medium text-gray-700 text-right">{r.value}</span>
              <button
                onClick={() => toast.show(`Edit ${r.label}`)}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* ── Per-person targets ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Per-person targets</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <table className="w-full" style={{ borderCollapse: "collapse" }}>
            <thead>
              <tr className="bg-gray-50 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
                <th className="w-10 px-3 py-2 border-b border-gray-100" />
                <th className="px-3 py-2 text-left border-b border-gray-100">Name</th>
                <th className="px-3 py-2 text-left border-b border-gray-100 w-16">Entity</th>
                <th className="px-3 py-2 text-right border-b border-gray-100 w-28">Monthly target</th>
                <th className="px-3 py-2 text-right border-b border-gray-100 w-20">Margin min.</th>
                <th className="px-3 py-2 w-14 border-b border-gray-100" />
              </tr>
            </thead>
            <tbody>
              {teamMembers.slice(0, 8).map((m) => {
                const target =
                  m.role === "owner" ? 60_000 :
                  m.role === "sales_mgr" ? 55_000 :
                  m.role === "sales" ? 40_000 :
                  m.role === "shop_mgr" ? 28_000 :
                  m.role === "atelier_mgr" ? 0 :
                  m.role === "goldsmith" ? 0 :
                  20_000;
                const marginMin = m.role === "owner" ? 35 : m.role === "sales_mgr" ? 30 : m.role === "sales" ? 28 : m.role === "shop_mgr" ? 32 : 0;
                const displayTarget = target > 0 ? formatMoney(target, "EUR", { decimals: 0, locale: readLocaleFromStorage() }) : "—";
                const displayMargin = marginMin > 0 ? `${formatNumber(marginMin, { maxDecimals: 2, locale: readLocaleFromStorage() })}%` : "—";
                return (
                  <tr key={m.id} className="group border-b border-gray-50 hover:bg-gray-50/50">
                    <td className="px-3 py-2">
                      <div className="w-7 h-7 rounded-full flex items-center justify-center text-white text-[10px] font-bold" style={{ backgroundColor: m.color }}>
                        {m.initials}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="text-[12px] font-medium text-gray-800">{m.name}</div>
                      <div className="text-[10px] text-gray-400">{m.roleLabel}</div>
                    </td>
                    <td className="px-3 py-2">
                      <span className="text-[9px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">{m.entity.toUpperCase()}</span>
                    </td>
                    <td className="px-3 py-2 text-right text-[11px] tabular-nums text-gray-700">{displayTarget}</td>
                    <td className="px-3 py-2 text-right text-[11px] tabular-nums text-gray-600">{displayMargin}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        onClick={() => toast.show(`Edit ${m.name}`)}
                        className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
