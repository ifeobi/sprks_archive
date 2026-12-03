"use client";

import { Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { exchangeRates } from "@/data/accounting";
import { useFormat } from "@/lib/format";

/* ═══ CockpitCurrency — FX rates & currency policy ═══

   Surfaces the exchange rate table, refresh cadence, and entity currency
   defaults. All monetary KPIs across SPRKS depend on these numbers —
   Cockpit is the right home (group-wide config). */

export function CockpitCurrency() {
  const toast = useToast();
  const fmt = useFormat();
  const latest = exchangeRates[0];
  const prev = exchangeRates[1];
  const delta = (cur: keyof typeof latest.rates) => {
    const d = latest.rates[cur] - prev.rates[cur];
    const pct = (d / prev.rates[cur]) * 100;
    return { abs: d, pct };
  };

  return (
    <div className="space-y-4">
      <div>
        <div className="text-[11px] text-gray-500 leading-relaxed">
          Exchange rates to EUR. Used by every Cockpit KPI, bank ledger, and BR USD → EUR conversion.
        </div>
        <div className="mt-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
          <span className="font-medium">Manual rate table.</span> Rates are entered by hand —
          there is no live ECB or DMDX feed yet. The market-data hub will replace this table
          once it connects.
        </div>
      </div>

      {/* ── Live rates ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Latest rates · {latest.date}</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <table className="w-full" style={{ borderCollapse: "collapse" }}>
            <thead>
              <tr className="bg-gray-50 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
                <th className="px-3 py-2 text-left border-b border-gray-100">Currency</th>
                <th className="px-3 py-2 text-right border-b border-gray-100">Rate to EUR</th>
                <th className="px-3 py-2 text-right border-b border-gray-100">24h change</th>
                <th className="px-3 py-2 text-right border-b border-gray-100">Used by</th>
              </tr>
            </thead>
            <tbody>
              {([
                { code: "USD", name: "US Dollar",    using: "BR, crypto" },
                { code: "GBP", name: "Pound",        using: "UK clients" },
                { code: "AED", name: "UAE Dirham",   using: "Dubai deals" },
                { code: "USDT", name: "USDT",        using: "Crypto wallet" },
              ] as const).map((c) => {
                const d = delta(c.code);
                const up = d.abs > 0;
                const flat = Math.abs(d.pct) < 0.05;
                return (
                  <tr key={c.code} className="border-b border-gray-50 hover:bg-gray-50/50">
                    <td className="px-3 py-2">
                      <div className="text-[12px] font-medium text-gray-800">{c.code}</div>
                      <div className="text-[10px] text-gray-400">{c.name}</div>
                    </td>
                    <td className="px-3 py-2 text-right text-[12px] font-medium tabular-nums text-gray-800">
                      {fmt.number(latest.rates[c.code], { decimals: 4 })}
                    </td>
                    <td className={`px-3 py-2 text-right text-[10px] tabular-nums ${flat ? "text-gray-400" : up ? "text-emerald-600" : "text-red-500"}`}>
                      {flat ? "—" : `${up ? "↑" : "↓"} ${fmt.percent(Math.abs(d.pct), { decimals: 2 })}`}
                    </td>
                    <td className="px-3 py-2 text-right text-[10px] text-gray-500">{c.using}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Refresh policy ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Refresh policy</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          {([
            { label: "Source",              value: "Manual table",   desc: "Maintained by hand — no live feed yet",                            wired: false },
            { label: "Refresh frequency",   value: "On demand",      desc: "Rates change only when manually edited",                            wired: false },
            { label: "Live feed (planned)", value: "DMDX hub",       desc: "Pulls ECB + AWDC + metals + RAP once the market-data hub connects", wired: false },
            { label: "Book rate strategy",  value: "Day-of-invoice", desc: "Invoices post at the rate on their issue date",                     wired: true  },
            { label: "Revaluation cadence", value: "Monthly close",  desc: "FX gain/loss booked to P&L on month-end",                           wired: true  },
          ] as const).map((r) => (
            <div key={r.label} className="flex items-center gap-3 py-0.5">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
                <div className="text-[10px] text-gray-400">{r.desc}</div>
              </div>
              <span className="text-[11px] font-medium text-gray-700 text-right">{r.value}</span>
              {r.wired ? (
                <button
                  onClick={() => toast.show(`Edit ${r.label}`)}
                  className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0"
                >
                  Edit
                </button>
              ) : (
                <span
                  className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-100 text-gray-400 italic shrink-0"
                  title="Not editable yet — depends on the live feed landing"
                >
                  Pending
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* ── Entity currency defaults ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Entity defaults</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {([
            { code: "BR", name: "SampleTradingCo",    book: "USD", report: "EUR", desc: "Trade in USD, report in EUR" },
            { code: "OJ", name: "SampleJewelryCo",     book: "EUR", report: "EUR", desc: "Single-currency operation" },
            { code: "AA", name: "Antwerp Ateliers", book: "EUR", report: "EUR", desc: "EUR-only workshop" },
            { code: "AJ", name: "Ajediam",         book: "EUR", report: "EUR", desc: "EUR retail brand" },
            { code: "GD", name: "SampleRetailCo",         book: "EUR", report: "EUR", desc: "Paris boutique, TVA 20%" },
          ] as const).map((e) => (
            <div key={e.code} className="flex items-center gap-3 px-4 py-2 border-b border-gray-50 text-[11px]">
              <span className="text-[9px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded w-8 text-center shrink-0">{e.code}</span>
              <span className="font-medium text-gray-800 flex-1 truncate">{e.name}</span>
              <Pill t={e.book === "USD" ? "blue" : "gray"}>{e.book}</Pill>
              <span className="text-gray-400">→</span>
              <Pill t="gray">{e.report}</Pill>
              <span className="text-[10px] text-gray-400 w-48 text-right truncate hidden sm:inline">{e.desc}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ── Rate history ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">7-day USD history</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4">
          <div className="flex items-end gap-1 h-16">
            {[...exchangeRates].reverse().map((r, i, arr) => {
              const min = Math.min(...arr.map((x) => x.rates.USD));
              const max = Math.max(...arr.map((x) => x.rates.USD));
              const range = max - min || 1;
              const h = ((r.rates.USD - min) / range) * 100;
              return (
                <div key={r.dateISO} className="flex-1 flex flex-col items-center gap-1">
                  <div
                    className="w-full bg-gray-200 rounded-t"
                    style={{ height: `${Math.max(10, h)}%` }}
                    title={`${r.date}: ${fmt.number(r.rates.USD, { decimals: 4 })}`}
                  />
                  <span className="text-[9px] text-gray-400 tabular-nums">{r.date.slice(0, 5)}</span>
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between mt-2 text-[10px] text-gray-400 tabular-nums">
            <span>Low {fmt.number(Math.min(...exchangeRates.map((r) => r.rates.USD)), { decimals: 4 })}</span>
            <span>Avg {fmt.number(exchangeRates.reduce((s, r) => s + r.rates.USD, 0) / exchangeRates.length, { decimals: 4 })}</span>
            <span>High {fmt.number(Math.max(...exchangeRates.map((r) => r.rates.USD)), { decimals: 4 })}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
