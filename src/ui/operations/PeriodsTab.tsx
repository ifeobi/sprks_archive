"use client";

/* ═══ PeriodsTab — fiscal-period close + lock UI ═══

   Per period-locking-and-corrections.md: every doc belongs to a fiscal
   period (typically a month). Operators move a period through:
     open  → soft-locked  → locked

   "Locked" is the operator-confirmed state — once locked, edits to docs
   in that period are blocked and only Credit Notes can correct them.

   This tab lists the last 12 months per entity with their current state
   + doc count + value at risk + a "Close period" button on soft-locked
   rows. Confirm-twice modal prevents accidental locks. Admin-only
   "Reopen period" button on locked rows for the rare correction case.

   Data sources:
   - `getLockedPeriods()` from src/data/locked-periods.ts — the registry
     of locked (entity, YYYY-MM) tuples.
   - `documentsData` from src/data/documents.ts — for doc-count + value
     summaries per period.

   No backend round-trip. Storage is localStorage; mirrors to Supabase
   later. */

import { useEffect, useState, useMemo } from "react";
import { useToast } from "@/ui/Toast";
import { formatMoney, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import {
  getLockedPeriods,
  lockPeriod,
  unlockPeriod,
  subscribeLockedPeriods,
} from "@/data/locked-periods";
import {
  documentsData,
  type DocEntity,
  type LockedPeriod,
} from "@/data/documents";

type Row = {
  yearMonth: string;          // "2026-04"
  monthLabel: string;         // "April 2026"
  state: "open" | "soft-locked" | "locked";
  docCount: number;
  valueEur: number;
  lockedAt?: string;
  lockedBy?: string;
};

const ENTITIES: Array<{ code: DocEntity; label: string }> = [
  { code: "br", label: "SampleTradingCo (BR)" },
  { code: "oj", label: "SampleJewelryCo (OJ)" },
  { code: "gd", label: "SampleRetailCo (GD)" },
];

/* USD → EUR rough conversion for value-at-risk display. Real FX
   conversion lives in a util — for the period summary an indicative
   number is fine. */
const USD_TO_EUR = 0.92;

function monthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split("-");
  const monthName = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][parseInt(m) - 1];
  return `${monthName} ${y}`;
}

function buildRows(entity: DocEntity, locked: LockedPeriod[]): Row[] {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const rows: Row[] = [];
  /* Last 12 months — newest first */
  for (let i = 0; i < 12; i++) {
    const dt = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    const docs = documentsData.filter((d) => d.entity === entity && d.dateISO?.slice(0, 7) === ym);
    const valueEur = docs.reduce((acc, d) => {
      if (!d.amountNum) return acc;
      const eur = d.amountCurrency === "USD" ? d.amountNum * USD_TO_EUR : d.amountNum;
      return acc + eur;
    }, 0);
    const lockedEntry = locked.find((p) => p.entity === entity && p.yearMonth === ym);
    const state: Row["state"] = ym === todayKey ? "open" : lockedEntry ? "locked" : "soft-locked";
    rows.push({
      yearMonth: ym,
      monthLabel: monthLabel(ym),
      state,
      docCount: docs.length,
      valueEur,
      lockedAt: lockedEntry?.lockedAt,
      lockedBy: lockedEntry?.lockedBy,
    });
  }
  return rows;
}

export function PeriodsTab() {
  useLocaleConfig(); // live-flip money when the operator changes locale
  const toast = useToast();
  const [activeEntity, setActiveEntity] = useState<DocEntity>("br");
  const [locked, setLocked] = useState<LockedPeriod[]>([]);
  const [confirmRow, setConfirmRow] = useState<{ ym: string; entity: DocEntity; docCount: number; valueEur: number; reopen?: boolean } | null>(null);

  /* Hydrate + subscribe to registry changes. */
  useEffect(() => {
    setLocked(getLockedPeriods());
    return subscribeLockedPeriods(() => setLocked(getLockedPeriods()));
  }, []);

  const rows = useMemo(() => buildRows(activeEntity, locked), [activeEntity, locked]);

  function handleClose(row: Row) {
    setConfirmRow({ ym: row.yearMonth, entity: activeEntity, docCount: row.docCount, valueEur: row.valueEur });
  }

  function handleReopen(row: Row) {
    setConfirmRow({ ym: row.yearMonth, entity: activeEntity, docCount: row.docCount, valueEur: row.valueEur, reopen: true });
  }

  /* DB-first (void-reversing-entries, 2026-07-27): lockPeriod/unlockPeriod
     now await the server's admin-gated RPCs and THROW on refusal — never
     toast success on a caught error, or the UI would claim a period closed
     when the server actually refused it (e.g. the operator isn't admin). */
  async function confirmClose() {
    if (!confirmRow) return;
    const row = confirmRow;
    setConfirmRow(null);
    try {
      if (row.reopen) {
        await unlockPeriod({ entity: row.entity, yearMonth: row.ym });
        toast.show(`Period reopened: ${row.entity.toUpperCase()} ${monthLabel(row.ym)}.`);
      } else {
        await lockPeriod({ entity: row.entity, yearMonth: row.ym, by: "Ben" });
        toast.show(`Period closed: ${row.entity.toUpperCase()} ${monthLabel(row.ym)} (${row.docCount} docs locked).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.show(
        `Couldn't ${row.reopen ? "reopen" : "close"} ${row.entity.toUpperCase()} ${monthLabel(row.ym)} — ${msg}. Nothing changed.`,
        "error",
      );
    }
  }

  return (
    <div className="p-6">
      <div className="mb-4">
        <h2 className="text-[15px] font-semibold text-gray-900">Fiscal periods</h2>
        <p className="text-[12px] text-gray-500 mt-1 max-w-2xl">
          Close a period when its books are submitted to the accountant. Locked periods can't be edited — corrections require a Credit Note. Soft-locked periods (past months not yet closed) accept edits with a warning.
        </p>
      </div>

      {/* Entity tabs */}
      <div className="flex items-center gap-1 mb-4 border-b border-gray-200">
        {ENTITIES.map((e) => (
          <button
            key={e.code}
            type="button"
            onClick={() => setActiveEntity(e.code)}
            className={`px-3 py-1.5 text-[12px] font-medium border-b-2 -mb-px ${
              activeEntity === e.code
                ? "border-gray-900 text-gray-900"
                : "border-transparent text-gray-500 hover:text-gray-800"
            }`}
          >
            {e.label}
          </button>
        ))}
      </div>

      {/* Period table */}
      <div className="border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-[12px]">
          <thead className="bg-gray-50 text-[10px] font-semibold text-gray-500 uppercase tracking-wide">
            <tr>
              <th className="text-left px-3 py-2">Period</th>
              <th className="text-left px-3 py-2">State</th>
              <th className="text-right px-3 py-2">Docs</th>
              <th className="text-right px-3 py-2">Value at risk (€)</th>
              <th className="text-left px-3 py-2">Locked</th>
              <th className="text-right px-3 py-2">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((row) => {
              const toneClass: Record<Row["state"], string> = {
                "open":         "border-emerald-200 text-emerald-700 bg-emerald-50",
                "soft-locked":  "border-amber-200 text-amber-700 bg-amber-50",
                "locked":       "border-gray-300 text-gray-700 bg-gray-100",
              };
              const stateLabel: Record<Row["state"], string> = {
                "open": "Open",
                "soft-locked": "Soft-locked",
                "locked": "Locked",
              };
              return (
                <tr key={row.yearMonth} className="hover:bg-gray-50/60">
                  <td className="px-3 py-2 text-gray-800 tabular-nums">{row.monthLabel}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border ${toneClass[row.state]}`}>
                      {stateLabel[row.state]}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right text-gray-700 tabular-nums">{row.docCount}</td>
                  <td className="px-3 py-2 text-right text-gray-700 tabular-nums">
                    {row.valueEur > 0 ? formatMoney(Math.round(row.valueEur), "EUR", { decimals: 0, locale: readLocaleFromStorage() }) : "—"}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-gray-500">
                    {row.lockedAt
                      ? `${row.lockedAt.slice(0, 10)} · ${row.lockedBy ?? "—"}`
                      : "—"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {row.state === "soft-locked" && (
                      <button
                        type="button"
                        onClick={() => handleClose(row)}
                        className="px-2 py-1 text-[11px] font-medium border border-amber-300 bg-amber-50 text-amber-700 rounded hover:bg-amber-100"
                      >
                        Close & submit VAT
                      </button>
                    )}
                    {row.state === "locked" && (
                      <button
                        type="button"
                        onClick={() => handleReopen(row)}
                        className="px-2 py-1 text-[11px] font-medium border border-gray-300 bg-white text-gray-600 rounded hover:bg-gray-50"
                        title="Admin override — rare. Use for accountant correction requests before VAT is filed."
                      >
                        Reopen (admin)
                      </button>
                    )}
                    {row.state === "open" && (
                      <span className="text-[10px] text-gray-400 italic">Current period</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-3 text-[11px] text-gray-500 max-w-2xl">
        Per <a href="src/docs/briefs/period-locking-and-corrections.md" className="text-gray-700 hover:underline">period-locking-and-corrections.md</a>: Belgium VAT defaults to monthly (Intervat by the 20th); GD France defaults to monthly (CA3 by the 19th). Quarterly is possible per entity — switch in <em>Settings → Entities → Accounting</em> when that surface ships.
      </div>

      {/* Confirm modal */}
      {confirmRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="bg-white rounded-lg shadow-xl border border-gray-200 max-w-md w-full p-5">
            <h3 className="text-[14px] font-semibold text-gray-900 mb-2">
              {confirmRow.reopen
                ? `Reopen ${confirmRow.entity.toUpperCase()} ${monthLabel(confirmRow.ym)}?`
                : `Close ${confirmRow.entity.toUpperCase()} ${monthLabel(confirmRow.ym)} & submit VAT?`}
            </h3>
            <p className="text-[12px] text-gray-600 mb-4">
              {confirmRow.reopen
                ? `This unlocks ${confirmRow.docCount} document${confirmRow.docCount === 1 ? "" : "s"} for editing. Use only when the accountant explicitly requests a correction before VAT filing.`
                : `This locks ${confirmRow.docCount} document${confirmRow.docCount === 1 ? "" : "s"} (${formatMoney(Math.round(confirmRow.valueEur), "EUR", { decimals: 0, locale: readLocaleFromStorage() })} value). After this point, edits to these documents are blocked — corrections require a Credit Note. The period can only be reopened by admin override (rare).`}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRow(null)}
                className="px-3 py-1.5 text-[12px] text-gray-600 border border-gray-200 rounded hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmClose}
                className={`px-3 py-1.5 text-[12px] font-medium rounded text-white ${
                  confirmRow.reopen ? "bg-gray-700 hover:bg-gray-800" : "bg-amber-600 hover:bg-amber-700"
                }`}
              >
                {confirmRow.reopen ? "Reopen period" : "Close period"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
