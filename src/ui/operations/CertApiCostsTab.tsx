"use client";

/* API costs — Settings → Systems → API costs
 *
 * Live month-to-date spend on paid cert lookups, per-lab breakdown,
 * audit list of the last 50 paid calls, and a configurable monthly
 * cap (default $50). Realtime — new paid calls show up without a
 * refresh.
 *
 * Cost model: paid calls (GIA Report Results plan, future HRD MyHRD)
 * write a row to cert_api_calls with the per-source cost from
 * cert_api_pricing. Free + cached calls do NOT write here — paid is
 * what the operator cares about, and zero-cost rows would bloat the
 * table.
 *
 * Per briefs/cert-extraction-alternatives-and-costs.md §4.
 */

import { useEffect, useState, useCallback } from "react";
import { useToast } from "@/ui/Toast";
import { NumberField } from "@/ui/shared/NumberField";
import { formatMoney, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import {
  fetchMonthSpend,
  fetchRecentPaidCalls,
  fetchCertApiPricing,
  fetchExtractionHealth,
  fetchMigrationStatus,
  updateCertApiCap,
  subscribeToCertApiCalls,
  subscribeToCertApiCap,
  type CertApiSpend,
  type CertApiCall,
  type CertApiPricing,
  type ExtractionHealth,
  type MigrationStatus,
} from "@/lib/supabase/certApiCostsRepo";

function fmtUsd(n: number): string {
  return formatMoney(n, "USD", { decimals: 2, locale: readLocaleFromStorage() });
}

function fmtTs(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (sameDay(d, today)) return `Today ${time}`;
  if (sameDay(d, yesterday)) return `Yesterday ${time}`;
  return d.toLocaleDateString() + " " + time;
}

export function CertApiCostsTab() {
  useLocaleConfig(); // live-flip money when the operator changes locale
  const toast = useToast();
  const [spend, setSpend] = useState<CertApiSpend | null>(null);
  const [calls, setCalls] = useState<CertApiCall[]>([]);
  const [pricing, setPricing] = useState<CertApiPricing | null>(null);
  const [health, setHealth] = useState<ExtractionHealth | null>(null);
  const [migrations, setMigrations] = useState<MigrationStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingCap, setEditingCap] = useState(false);
  const [draftCap, setDraftCap] = useState("");

  const refresh = useCallback(async () => {
    const [s, c, p, h, m] = await Promise.all([
      fetchMonthSpend(),
      fetchRecentPaidCalls(50),
      fetchCertApiPricing(),
      fetchExtractionHealth(24),
      fetchMigrationStatus(),
    ]);
    setSpend(s);
    setCalls(c);
    setPricing(p);
    setHealth(h);
    setMigrations(m);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const unsubCalls = subscribeToCertApiCalls(() => void refresh());
    const unsubCap = subscribeToCertApiCap(() => void refresh());
    return () => {
      unsubCalls();
      unsubCap();
    };
  }, [refresh]);

  async function saveCap() {
    const num = parseFloat(draftCap);
    if (!Number.isFinite(num) || num < 0) {
      toast.show("Cap must be a positive number.", "error");
      return;
    }
    const ok = await updateCertApiCap(num);
    if (ok) {
      toast.show(`Monthly cap updated to ${fmtUsd(num)}.`, "success");
      setEditingCap(false);
      void refresh();
    } else {
      toast.show("Couldn't save cap. Try again.", "error");
    }
  }

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="text-[12px] text-gray-500">Loading…</div>
      </div>
    );
  }

  if (!spend) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="text-[12px] text-red-700">Couldn't load API cost data.</div>
      </div>
    );
  }

  const pct = Math.min(1, spend.capPct);
  const barColor =
    spend.capPct >= 1 ? "bg-red-500" : spend.capPct >= 0.8 ? "bg-amber-500" : "bg-emerald-500";

  return (
    <div className="p-6 space-y-6 max-w-5xl">
      <header>
        <h1 className="text-base font-semibold text-gray-900">API costs (cert lookup)</h1>
        <p className="text-[12px] text-gray-600 mt-1 max-w-3xl">
          What we've spent this month on paid cert lookups (GIA Report Results plan). Free paths
          (HRD public endpoint · GIA + IGI headless via the worker · cached results) cost $0 and
          aren't listed here.
        </p>
      </header>

      {/* Migration-missing banner — shows when a table isn't applied to live */}
      {migrations && (() => {
        const missing: Array<{ file: string; what: string }> = [];
        if (migrations.certApiCalls === "missing") missing.push({ file: "0069_cert_api_costs.sql", what: "cost ledger + pricing + cap" });
        if (migrations.certResults === "missing") missing.push({ file: "0070_cert_results.sql", what: "persistent cert cache" });
        if (migrations.certSelfTestLog === "missing") missing.push({ file: "0071_cert_self_test_log.sql", what: "self-test history across restarts" });
        if (missing.length === 0) return null;

        const applyAll = async () => {
          let okCount = 0;
          let failCount = 0;
          for (const m of missing) {
            try {
              /* Same-origin proxy → worker. The worker now reads the
                 migration from its OWN disk by filename — the browser no
                 longer ships SQL — so we send only the filename. */
              const applyRes = await fetch(`/api/worker/cert/apply-migration`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ file: m.file }),
              });
              const applyJson = (await applyRes.json().catch(() => ({}))) as { ok?: boolean; error?: string };
              if (applyRes.ok && applyJson.ok) {
                okCount++;
              } else {
                failCount++;
                toast.show(`${m.file}: ${applyJson.error ?? `HTTP ${applyRes.status}`}`, "error");
              }
            } catch (e) {
              failCount++;
              toast.show(`${m.file}: ${e instanceof Error ? e.message : String(e)}`, "error");
            }
          }
          if (okCount > 0) {
            toast.show(`${okCount} migration${okCount === 1 ? "" : "s"} applied. Refresh to confirm.`, "success");
            void refresh();
          }
          if (failCount > 0 && okCount === 0) {
            toast.show("All migrations failed — the worker needs POSTGRES_URL set in Coolify env vars.", "error");
          }
        };

        return (
          <section className="border border-amber-300 rounded-md bg-amber-50 p-4">
            <h2 className="text-[12px] font-semibold text-amber-900 mb-1">
              {missing.length} migration{missing.length === 1 ? "" : "s"} not yet applied
            </h2>
            <p className="text-[12px] text-amber-800 mb-3">
              Without these, parts of this tab stay empty + the persistent cache won&apos;t work.
              Click <strong>Apply all</strong> — the worker runs each migration from its own
              bundled copy by name, directly against the database (only works if POSTGRES_URL is
              set in the worker&apos;s Coolify env vars). Otherwise click Copy SQL per migration
              and paste into your self-hosted Supabase Studio SQL editor.
            </p>
            <div className="flex items-center gap-2 mb-3">
              <button
                type="button"
                onClick={() => void applyAll()}
                className="px-3 py-1 text-[11px] bg-emerald-700 text-white rounded hover:bg-emerald-800 font-medium"
              >
                Apply all ({missing.length})
              </button>
              <span className="text-[11px] text-amber-700">— or copy each one individually below</span>
            </div>
            <ul className="space-y-2">
              {missing.map((m) => (
                <li key={m.file} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await fetch(`/api/migrations/${m.file}`);
                        if (!res.ok) {
                          toast.show(`Couldn't fetch ${m.file}: HTTP ${res.status}`, "error");
                          return;
                        }
                        const sql = await res.text();
                        await navigator.clipboard.writeText(sql);
                        toast.show(`SQL copied — paste into Supabase SQL editor.`, "success");
                      } catch (e) {
                        toast.show(`Copy failed: ${e instanceof Error ? e.message : String(e)}`, "error");
                      }
                    }}
                    className="px-2 py-1 text-[11px] bg-white text-amber-900 border border-amber-300 rounded hover:bg-amber-100"
                  >
                    Copy SQL
                  </button>
                  <span className="text-[11px] text-amber-900">
                    <span className="font-mono">{m.file}</span>
                    <span className="text-amber-700"> — {m.what}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })()}

      {/* Month-to-date summary */}
      <section className="border border-gray-200 rounded-md bg-white">
        <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-[12px] font-medium text-gray-900">This month</h2>
          <span className="text-[11px] text-gray-500">
            Resets on the 1st (UTC) · {spend.monthToDateCalls} paid call{spend.monthToDateCalls === 1 ? "" : "s"}
          </span>
        </div>
        <div className="p-4">
          <div className="flex items-baseline gap-3">
            <div className="text-2xl font-semibold text-gray-900 tabular-nums">
              {fmtUsd(spend.monthToDateUsd)}
            </div>
            <div className="text-[12px] text-gray-600">
              of {fmtUsd(spend.capUsd)} cap ({Math.round(spend.capPct * 100)}%)
            </div>
            <div className="ml-auto">
              {editingCap ? (
                <div className="flex items-center gap-1">
                  <NumberField
                    kind="money"
                    decimals={0}
                    min="0"
                    value={draftCap === "" ? null : Number(draftCap)}
                    onChange={(n) => setDraftCap(n == null ? "" : String(n))}
                    className="w-24 border border-gray-300 rounded px-2 py-1 text-[12px] tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => void saveCap()}
                    className="px-3 py-1 text-[12px] bg-gray-900 text-white rounded hover:bg-gray-800"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingCap(false)}
                    className="px-2 py-1 text-[12px] text-gray-600 hover:text-gray-900"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDraftCap(String(spend.capUsd));
                    setEditingCap(true);
                  }}
                  className="text-[11px] text-gray-600 hover:text-gray-900 underline-offset-2 hover:underline"
                >
                  Adjust cap
                </button>
              )}
            </div>
          </div>
          <div className="mt-3 h-2 bg-gray-100 rounded overflow-hidden">
            <div className={`h-full ${barColor} transition-all`} style={{ width: `${pct * 100}%` }} />
          </div>
          {spend.capPct >= 0.8 && spend.capPct < 1 && (
            <div className="mt-2 text-[11px] text-amber-700">
              Approaching cap. New paid calls still allowed, but check spend before authorising big batches.
            </div>
          )}
          {spend.capPct >= 1 && (
            <div className="mt-2 text-[11px] text-red-700">
              Cap reached. Paid calls are blocked until next month — or raise the cap.
            </div>
          )}
        </div>
      </section>

      {/* Health (last 24h) — success rate + recent failure reasons */}
      {health && (
        <section className="border border-gray-200 rounded-md bg-white">
          <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
            <h2 className="text-[12px] font-medium text-gray-900">Extraction health (last 24h)</h2>
            <span className="text-[11px] text-gray-500">
              {health.totalCalls} call{health.totalCalls === 1 ? "" : "s"} ·{" "}
              <span
                className={
                  health.successRate >= 0.9
                    ? "text-emerald-700"
                    : health.successRate >= 0.7
                      ? "text-amber-700"
                      : "text-red-700"
                }
              >
                {Math.round(health.successRate * 100)}% success
              </span>
            </span>
          </div>
          <div className="p-4 space-y-3">
            {Object.keys(health.byLab).length === 0 ? (
              <div className="text-[12px] text-gray-500">No calls in the last 24h.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {Object.entries(health.byLab).map(([lab, v]) => {
                  const color =
                    v.rate >= 0.9
                      ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                      : v.rate >= 0.7
                        ? "text-amber-700 bg-amber-50 border-amber-200"
                        : "text-red-700 bg-red-50 border-red-200";
                  return (
                    <div key={lab} className={`border rounded p-3 ${color}`}>
                      <div className="text-[11px] font-medium mb-1">{lab}</div>
                      <div className="text-lg font-semibold tabular-nums">
                        {Math.round(v.rate * 100)}%
                      </div>
                      <div className="text-[10px] opacity-80 tabular-nums">
                        {v.ok} ok / {v.failed} failed
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {health.topErrors.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-gray-700 mb-1">Top failure reasons</div>
                <table className="w-full text-[11px] tabular-nums">
                  <thead className="text-gray-600">
                    <tr>
                      <th className="text-left px-2 py-1 font-medium w-12">Count</th>
                      <th className="text-left px-2 py-1 font-medium w-12">Lab</th>
                      <th className="text-left px-2 py-1 font-medium">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {health.topErrors.map((e, i) => (
                      <tr key={i} className="border-t border-gray-100">
                        <td className="px-2 py-1 text-gray-900">{e.count}×</td>
                        <td className="px-2 py-1 text-gray-700">{e.lastLab}</td>
                        <td className="px-2 py-1 text-amber-800">{e.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Per-lab breakdown */}
      <section className="border border-gray-200 rounded-md bg-white">
        <div className="px-4 py-2 border-b border-gray-100">
          <h2 className="text-[12px] font-medium text-gray-900">By lab (this month)</h2>
        </div>
        <div className="p-4">
          {Object.keys(spend.byLab).length === 0 ? (
            <div className="text-[12px] text-gray-500">
              No paid calls yet this month. HRD + GIA-via-worker are working for free.
            </div>
          ) : (
            <table className="w-full text-[12px] tabular-nums">
              <thead className="text-gray-600 border-b border-gray-100">
                <tr>
                  <th className="text-left px-2 py-1.5 font-medium">Lab</th>
                  <th className="text-right px-2 py-1.5 font-medium">Calls</th>
                  <th className="text-right px-2 py-1.5 font-medium">Spent</th>
                  <th className="text-right px-2 py-1.5 font-medium">Avg / call</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(spend.byLab).map(([lab, v]) => (
                  <tr key={lab} className="border-b border-gray-50">
                    <td className="px-2 py-1.5 text-gray-900">{lab}</td>
                    <td className="px-2 py-1.5 text-right text-gray-900">{v.calls}</td>
                    <td className="px-2 py-1.5 text-right text-gray-900">{fmtUsd(v.usd)}</td>
                    <td className="px-2 py-1.5 text-right text-gray-600">
                      {v.calls > 0 ? fmtUsd(v.usd / v.calls) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Recent paid calls */}
      <section className="border border-gray-200 rounded-md bg-white">
        <div className="px-4 py-2 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-[12px] font-medium text-gray-900">Recent paid calls</h2>
          <span className="text-[11px] text-gray-500">Last {calls.length}</span>
        </div>
        {calls.length === 0 ? (
          <div className="p-4 text-[12px] text-gray-500">
            No paid calls in the audit log yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] tabular-nums">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left px-3 py-1.5 font-medium">When</th>
                  <th className="text-left px-3 py-1.5 font-medium">Lab</th>
                  <th className="text-left px-3 py-1.5 font-medium">Cert no.</th>
                  <th className="text-left px-3 py-1.5 font-medium">Source</th>
                  <th className="text-right px-3 py-1.5 font-medium">Cost</th>
                  <th className="text-left px-3 py-1.5 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {calls.map((c) => (
                  <tr key={c.id} className="border-t border-gray-100 hover:bg-gray-50/60">
                    <td className="px-3 py-1.5 text-gray-700">{fmtTs(c.calledAt)}</td>
                    <td className="px-3 py-1.5 text-gray-900">{c.lab}</td>
                    <td className="px-3 py-1.5 text-gray-900 font-mono">{c.reportNo}</td>
                    <td className="px-3 py-1.5 text-gray-600">{c.source}</td>
                    <td className="px-3 py-1.5 text-right text-gray-900">{fmtUsd(c.costUsd)}</td>
                    <td className="px-3 py-1.5">
                      {c.resultOk ? (
                        <span className="text-emerald-700">✓ ok</span>
                      ) : (
                        <span className="text-amber-700">⚠ {c.error?.slice(0, 60) ?? "failed"}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Pricing reference */}
      <section className="border border-gray-200 rounded-md bg-gray-50">
        <div className="px-4 py-2 border-b border-gray-100">
          <h2 className="text-[12px] font-medium text-gray-700">Pricing reference</h2>
        </div>
        <div className="p-4">
          {pricing && Object.keys(pricing).length > 0 ? (
            <table className="w-full text-[11px] tabular-nums">
              <thead className="text-gray-600">
                <tr>
                  <th className="text-left px-2 py-1 font-medium">Source</th>
                  <th className="text-right px-2 py-1 font-medium">Cost / call</th>
                  <th className="text-left px-2 py-1 font-medium">Note</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(pricing).map(([source, info]) => (
                  <tr key={source} className="border-t border-gray-100">
                    <td className="px-2 py-1 text-gray-900">{source}</td>
                    <td className="px-2 py-1 text-right text-gray-900">
                      {info.costUsd === 0 ? "FREE" : fmtUsd(info.costUsd)}
                    </td>
                    <td className="px-2 py-1 text-gray-600">{info.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="text-[11px] text-gray-500">No pricing rows loaded.</div>
          )}
        </div>
      </section>
    </div>
  );
}
