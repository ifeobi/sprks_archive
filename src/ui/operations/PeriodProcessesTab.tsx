"use client";

/* ═══ Period Processes — manual cron triggers (Phase 13) ═══
 *
 * Two periodic jobs that fire entries without per-doc user action,
 * exposed as preview → confirm → commit buttons:
 *
 *   1. Interest accrual — per-contact: only contacts with interest
 *      enabled (Money tab → Payment Terms) accrue, at their own rate,
 *      past their own terms days. Preview shows which contacts, the
 *      rate, how much.
 *
 *   2. FX revaluation — non-USD balances mark-to-market against
 *      current rates. Preview shows unrealized gain/loss per currency.
 *
 * v1 = manual triggers. v2 = nightly Vercel scheduled function
 * (deferred per accounting-redesign.md §10 open question).
 */

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import { useFormat, formatMoney, formatNumber, readLocaleFromStorage } from "@/lib/format";
import {
  previewInterestAccrual,
  commitInterestAccrual,
  previewFxRevaluation,
  commitFxRevaluation,
  type CronPreview,
  type InterestRow,
  type FxRow,
} from "@/logic/cascade/cronCascade";

type AcctEntity = "br" | "oj" | "gd";

/* Locale-aware money formatter; falls back to "C amount" for non-EUR/USD
   currencies that formatMoney doesn't natively render. */
function fmtMoney(amount: number, currency: string): string {
  const cfg = readLocaleFromStorage();
  if (currency === "USD" || currency === "EUR") {
    return formatMoney(amount, currency, { decimals: 2, locale: cfg });
  }
  const symAfter =
    cfg.preset === "european" ||
    (cfg.preset === "custom" && cfg.custom?.currencyPosition === "after");
  const sym = currency === "GBP" ? "£" : currency;
  const num = formatNumber(amount, { decimals: 2, locale: cfg });
  return symAfter ? `${num} ${sym}` : `${sym}${currency === "GBP" ? "" : " "}${num}`;
}

export function PeriodProcessesTab() {
  const toast = useToast();
  const fmt = useFormat();
  const [entity, setEntity] = useState<AcctEntity>("br");
  const [interestPreview, setInterestPreview] = useState<CronPreview | null>(null);
  const [fxPreview, setFxPreview] = useState<CronPreview | null>(null);
  const [running, setRunning] = useState<"interest" | "fx" | null>(null);

  async function runInterestPreview() {
    setRunning("interest");
    try {
      const p = await previewInterestAccrual(entity);
      setInterestPreview(p);
      toast.show(`Preview ready: ${p.totalEntries} entries, ~${fmt.money(p.totalValueUsdEquiv, "USD", { decimals: 2 })} interest`, "info");
    } catch (err: unknown) {
      toast.show("Preview failed — see console", "error");
      console.error(err);
    }
    setRunning(null);
  }

  async function commitInterest() {
    if (!interestPreview) return;
    setRunning("interest");
    try {
      const result = await commitInterestAccrual(interestPreview);
      if (result.alreadyRanToday) {
        toast.show("Interest already posted today for this entity — nothing more to post", "info");
      } else if (result.fired < result.attempted) {
        toast.show(`Posted ${result.fired} of ${result.attempted} interest entries — some failed, see console`, "error");
      } else {
        toast.show(`Posted ${result.fired} interest entries`, "success");
      }
      setInterestPreview(null);
    } catch (err: unknown) {
      // The stale-preview guard throws a human message ("books changed since
      // this preview") — show it, don't bury it in the console.
      const msg = err instanceof Error && err.message ? err.message : "Commit failed — see console";
      toast.show(msg, "error");
      console.error(err);
      setInterestPreview(null);
    }
    setRunning(null);
  }

  async function runFxPreview() {
    setRunning("fx");
    try {
      const p = await previewFxRevaluation(entity);
      setFxPreview(p);
      const sign = p.totalValueUsdEquiv >= 0 ? "+" : "";
      toast.show(`Preview ready: ${p.totalEntries} currencies, ${sign}${fmt.money(p.totalValueUsdEquiv, "USD", { decimals: 2 })} net`, "info");
    } catch (err: unknown) {
      toast.show("Preview failed — see console", "error");
      console.error(err);
    }
    setRunning(null);
  }

  async function commitFx() {
    if (!fxPreview) return;
    setRunning("fx");
    try {
      const result = await commitFxRevaluation(fxPreview);
      if (result.alreadyRanToday) {
        toast.show("FX revaluation already posted today for this entity — nothing more to post", "info");
      } else if (result.fired < result.attempted) {
        toast.show(`Posted ${result.fired} of ${result.attempted} FX revaluation entries — some failed, see console`, "error");
      } else {
        toast.show(`Posted ${result.fired} FX revaluation entries`, "success");
      }
      setFxPreview(null);
    } catch (err: unknown) {
      toast.show("Commit failed — see console", "error");
      console.error(err);
    }
    setRunning(null);
  }

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
        <h2 className="text-[13px] font-semibold text-gray-900">Period Processes</h2>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-gray-500">Entity:</span>
          <select
            value={entity}
            onChange={(e) => {
              setEntity(e.target.value as AcctEntity);
              setInterestPreview(null);
              setFxPreview(null);
            }}
            className="text-[12px] border border-gray-200 rounded px-2 py-1"
          >
            <option value="br">BR — SampleTradingCo</option>
            <option value="oj">OJ — SampleJewelryCo</option>
            <option value="gd">GD — SampleRetailCo</option>
          </select>
        </div>
      </div>

      <div className="px-4 py-4 space-y-6">
        {/* Interest accrual section */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-[12px] font-semibold text-gray-900">Interest accrual</h3>
              <p className="text-[11px] text-gray-500 mt-1">
                Per contact: each contact&apos;s own monthly rate, per invoice from its due date —
                only for contacts with interest switched on (contact → Money → Payment Terms).
                Posts only what accrued since the last run, so re-running never double-charges,
                and the amounts match the contact&apos;s statement. Posts to{" "}
                <span className="font-mono">A-1450-AR-OVERDUE</span> /{" "}
                <span className="font-mono">I-4400-INTEREST-INC</span>.
              </p>
            </div>
            {!interestPreview && (
              <button
                type="button"
                onClick={runInterestPreview}
                disabled={running !== null}
                className="text-[12px] text-gray-700 hover:text-gray-900 bg-white border border-gray-200 rounded px-3 py-1.5 disabled:opacity-50"
              >
                {running === "interest" ? "Computing…" : "Run preview"}
              </button>
            )}
          </div>
          {interestPreview && (
            <div className="border border-gray-200 rounded-lg bg-white">
              <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
                <span className="text-[11px] text-gray-600">
                  {interestPreview.totalEntries} entries · ~{fmt.money(interestPreview.totalValueUsdEquiv, "USD", { decimals: 2 })} interest USD eq.
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setInterestPreview(null)}
                    className="text-[11px] text-gray-500 hover:text-gray-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={commitInterest}
                    disabled={running !== null || interestPreview.totalEntries === 0}
                    className="text-[11px] text-white bg-gray-900 hover:bg-gray-800 px-3 py-1 rounded disabled:opacity-50"
                  >
                    {running === "interest" ? "Posting…" : "Confirm + post"}
                  </button>
                </div>
              </div>
              {interestPreview.totalEntries === 0 ? (
                <div className="px-4 py-6 text-[12px] text-gray-400 italic">
                  Nothing to accrue — no interest-enabled contact has a balance past its terms.
                </div>
              ) : (
                <table className="w-full text-[12px]">
                  <thead className="text-[10px] text-gray-500 uppercase tracking-wider bg-gray-50/50">
                    <tr>
                      <th className="text-left font-normal px-3 py-1.5">Counterparty</th>
                      <th className="text-right font-normal px-3 py-1.5">Open principal</th>
                      <th className="text-right font-normal px-3 py-1.5">Days overdue</th>
                      <th className="text-right font-normal px-3 py-1.5">Rate / mo</th>
                      <th className="text-right font-normal px-3 py-1.5">Accrued to date</th>
                      <th className="text-right font-normal px-3 py-1.5">Already posted</th>
                      <th className="text-right font-normal px-3 py-1.5">To post now</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(interestPreview.rows as InterestRow[]).map((r, i) => (
                      <tr key={i} className="border-t border-gray-50">
                        <td className="px-3 py-2 text-gray-800">{r.contactName}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-700">{fmtMoney(r.openBalance, r.currency)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-amber-700">{r.daysOverdue}d</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-700">{fmt.number(r.monthlyRate * 100, { maxDecimals: 2 })}%</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-700">{fmtMoney(r.interestAccrued, r.currency)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-500">{fmtMoney(r.interestPosted, r.currency)}</td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium text-gray-900">{fmtMoney(r.interestAmount, r.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </section>

        {/* FX revaluation section */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-[12px] font-semibold text-gray-900">FX revaluation</h3>
              <p className="text-[11px] text-gray-500 mt-1">
                Marks non-USD balances to current rates. Posts unrealized gain to{" "}
                <span className="font-mono">I-4500-FX-GAIN</span> or loss to{" "}
                <span className="font-mono">E-5400-FX-LOSS</span>. Rates currently hardcoded;
                v2 will pull from ECB.
              </p>
            </div>
            {!fxPreview && (
              <button
                type="button"
                onClick={runFxPreview}
                disabled={running !== null}
                className="text-[12px] text-gray-700 hover:text-gray-900 bg-white border border-gray-200 rounded px-3 py-1.5 disabled:opacity-50"
              >
                {running === "fx" ? "Computing…" : "Run preview"}
              </button>
            )}
          </div>
          {fxPreview && (
            <div className="border border-gray-200 rounded-lg bg-white">
              <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
                <span className="text-[11px] text-gray-600">
                  {fxPreview.totalEntries} currencies · net{" "}
                  <span className={fxPreview.totalValueUsdEquiv >= 0 ? "text-emerald-700" : "text-rose-700"}>
                    {fxPreview.totalValueUsdEquiv >= 0 ? "+" : ""}
                    {fmt.money(fxPreview.totalValueUsdEquiv, "USD", { decimals: 2 })}
                  </span>
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setFxPreview(null)}
                    className="text-[11px] text-gray-500 hover:text-gray-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={commitFx}
                    disabled={running !== null || fxPreview.totalEntries === 0}
                    className="text-[11px] text-white bg-gray-900 hover:bg-gray-800 px-3 py-1 rounded disabled:opacity-50"
                  >
                    {running === "fx" ? "Posting…" : "Confirm + post"}
                  </button>
                </div>
              </div>
              {fxPreview.totalEntries === 0 ? (
                <div className="px-4 py-6 text-[12px] text-gray-400 italic">
                  No non-USD balances to revalue.
                </div>
              ) : (
                <table className="w-full text-[12px]">
                  <thead className="text-[10px] text-gray-500 uppercase tracking-wider bg-gray-50/50">
                    <tr>
                      <th className="text-left font-normal px-3 py-1.5">Currency</th>
                      <th className="text-right font-normal px-3 py-1.5">Native balance</th>
                      <th className="text-right font-normal px-3 py-1.5">Rate (posting → now)</th>
                      <th className="text-right font-normal px-3 py-1.5">USD eq. (now)</th>
                      <th className="text-right font-normal px-3 py-1.5">Unrealized</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(fxPreview.rows as FxRow[]).map((r, i) => (
                      <tr key={i} className="border-t border-gray-50">
                        <td className="px-3 py-2 text-gray-800 font-medium">{r.currency}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-700">{fmtMoney(r.nativeBalance, r.currency)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-500">
                          {fmt.number(r.postingRate, { decimals: 4 })} → {fmt.number(r.currentRate, { decimals: 4 })}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-700">{fmtMoney(r.usdEquivNow, "USD")}</td>
                        <td className={`px-3 py-2 text-right tabular-nums font-medium ${r.unrealizedDelta >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                          {r.unrealizedDelta >= 0 ? "+" : ""}
                          {fmtMoney(r.unrealizedDelta, "USD")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
