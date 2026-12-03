"use client";

/* PayRunDrawer — 420px per-person review for one pay-run line.
 *
 * Per brief: src/docs/briefs/hr-salaries-and-payments.md §4 +
 *            src/docs/briefs/payroll-via-ag-board-api.md §4
 *
 *  - Freelance line: invoice amount (+ optional ref) reviewed next to
 *    tracked hours (honest "not connected" state until AG Board's API
 *    is wired). No git column — that belongs to AG Board now.
 *  - Salaried line: the fixed amount, editable only for a bonus/one-off
 *    with a note. No tracker, no hours.
 *
 * Approving a line posts a balanced journal entry through the accounting
 * store (debit Wages & Salaries / credit the bearing entity's cash, via
 * glForPayroll in the single GL source) and locks the line. Nothing is
 * fabricated — if hours aren't connected the UI says so plainly.
 */

import { useEffect, useState } from "react";
import type { PayLine, PayRun } from "@/data/payroll";
import { formatMoney, getContract, effectiveRate } from "@/data/payroll";
import { formatNumber, formatPercent, readLocaleFromStorage } from "@/lib/format";
import { useAccounting } from "@/logic/stores/accountingStore";
import { glForPayroll } from "@/logic/cascade/glAccountMap";
import { fetchMemberHours } from "@/lib/agBoard/client";
import { NumberField } from "@/ui/shared/NumberField";

const ENTITY_LABEL: Record<string, string> = {
  br: "SampleTradingCo",
  oj: "SampleJewelryCo",
  gd: "SampleRetailCo",
};

export function PayRunDrawer({
  run,
  line,
  onClose,
  onApply,
}: {
  run: PayRun;
  line: PayLine;
  onClose: () => void;
  /** Called with the updated line (status / amount / refs / journalRef). */
  onApply: (updated: PayLine) => void;
}) {
  const { addJournalEntry, genJournalEntryId } = useAccounting();

  const [amount, setAmount] = useState<number>(line.amount);
  const [invoiceRef, setInvoiceRef] = useState<string>(line.invoiceRef ?? "");
  const [note, setNote] = useState<string>(line.note ?? "");
  const [hours, setHours] = useState<number | null>(line.trackedHours);
  const [activityPct, setActivityPct] = useState<number | null>(line.activityPct);
  const [hoursLoading, setHoursLoading] = useState(false);

  const locked = line.status === "posted";
  const isFreelance = line.payType === "freelance";

  /* Fetch this person's hours for the run's period from AG Board. The
     client returns null when AG Board isn't connected (drawer shows
     the honest "not connected" line). Replaces the old per-line
     Hubstaff path; AG Board now owns the connection. */
  useEffect(() => {
    if (!isFreelance) return;
    if (locked) return;
    const [y, m] = run.period.split("-").map(Number);
    if (!y || !m) return;
    const from = `${run.period}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const to = `${run.period}-${String(lastDay).padStart(2, "0")}`;
    let alive = true;
    setHoursLoading(true);
    fetchMemberHours([line.personId], from, to)
      .then((rows) => {
        if (!alive) return;
        const row = rows?.find((r) => r.personId === line.personId);
        if (row) {
          setHours(row.hours);
          setActivityPct(row.activityPct);
        } else {
          /* AG Board not connected or returned no row — honest empty
             state, don't overwrite an existing manual value. */
          setHours((prev) => prev);
          setActivityPct((prev) => prev);
        }
      })
      .catch(() => {
        /* Swallow — same UX as "not connected". */
      })
      .finally(() => {
        if (alive) setHoursLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [isFreelance, locked, line.personId, run.period]);

  /* Variance hint — compare the invoice (above) against
     hours × in-force rate from the contract. Amber when |variance| >
     15%. Computes only when AG Board returned hours; otherwise empty. */
  const contract = isFreelance ? getContract(line.profileId) : null;
  const inForce = contract ? effectiveRate(contract, `${run.period}-15`) : null;
  const computedFromHours =
    inForce && hours != null && contract?.rateType === "hourly"
      ? Math.round(hours * inForce.amount * 100) / 100
      : null;
  const variancePct =
    computedFromHours != null && amount > 0 && computedFromHours > 0
      ? Math.round(((amount - computedFromHours) / computedFromHours) * 1000) / 10
      : null;
  const showVarianceAmber = variancePct != null && Math.abs(variancePct) > 15;

  const pair = glForPayroll(run.bearingEntity, line.currency);

  function persistOnly(status: PayLine["status"]) {
    onApply({
      ...line,
      amount,
      invoiceRef: invoiceRef.trim() || null,
      note: note.trim(),
      trackedHours: hours,
      activityPct,
      status,
    });
  }

  function approveAndPost() {
    if (amount <= 0) return;
    const jeId = genJournalEntryId();
    const todayISO = new Date().toISOString().slice(0, 10);
    const d = new Date();
    const dateStr = `${String(d.getDate()).padStart(2, "0")}.${String(
      d.getMonth() + 1,
    ).padStart(2, "0")}.${String(d.getFullYear()).slice(2)}`;
    addJournalEntry({
      id: jeId,
      entity: run.bearingEntity,
      date: dateStr,
      dateISO: todayISO,
      ref: jeId,
      debitAccount: "Wages & Salaries",
      debitAccountCode: pair.debit,
      creditAccount: "Cash",
      creditAccountCode: pair.credit,
      amount,
      currency: line.currency,
      description: `Payroll ${run.period} — ${line.name}${
        invoiceRef.trim() ? ` (inv ${invoiceRef.trim()})` : ""
      }`,
      source: "auto",
      locked: true,
      isBlue: true,
      period: run.period,
    });
    onApply({
      ...line,
      amount,
      invoiceRef: invoiceRef.trim() || null,
      note: note.trim(),
      trackedHours: hours,
      activityPct,
      status: "posted",
      journalRef: jeId,
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex">
      <div
        className="flex-1 bg-black/20"
        onClick={onClose}
        aria-label="Close"
      />
      <div className="w-full sm:w-[420px] max-w-[95vw] h-full bg-white border-l border-gray-200 shadow-xl flex flex-col animate-[slideIn_.18s_ease-out]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
          <div>
            <div className="text-[13px] font-semibold text-gray-900">
              {line.name}
            </div>
            <div className="text-[11px] text-gray-500 tabular-nums">
              {run.period} · {ENTITY_LABEL[run.bearingEntity]} ·{" "}
              {isFreelance ? "Freelance" : "Salaried"}
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-[16px] leading-none px-1"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {/* Pay basis */}
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
              {isFreelance ? "Invoice" : "Salary"}
            </div>
            {isFreelance && (
              <label className="block mb-2">
                <span className="text-[11px] text-gray-500">
                  Invoice number
                </span>
                <input
                  value={invoiceRef}
                  disabled={locked}
                  onChange={(e) => setInvoiceRef(e.target.value)}
                  placeholder="e.g. IFE-2026-05"
                  className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1 text-[13px] disabled:bg-gray-50 disabled:text-gray-500"
                />
              </label>
            )}
            <label className="block">
              <span className="text-[11px] text-gray-500">
                {isFreelance
                  ? "Amount to pay (from the invoice)"
                  : "Amount this run"}
              </span>
              <div className="mt-0.5 flex items-center gap-1.5">
                <span className="text-[13px] text-gray-500">
                  {line.currency === "USD" ? "$" : "€"}
                </span>
                <NumberField
                  kind="money"
                  value={amount}
                  disabled={locked}
                  onChange={(n) => setAmount(n ?? 0)}
                  className="w-full border border-gray-300 rounded px-2 py-1 text-[13px] tabular-nums disabled:bg-gray-50 disabled:text-gray-500"
                />
              </div>
              {!isFreelance && (
                <span className="text-[11px] text-gray-400">
                  Pre-filled from the fixed salary. Edit only for a
                  bonus or one-off — say why in the note.
                </span>
              )}
            </label>
          </div>

          {/* Cross-check — freelance only. Hours + activity come from
              AG Board (the builder cockpit). Honest "not connected"
              line until AG Board's API is live. */}
          {isFreelance && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                Cross-check
              </div>
              <div className="space-y-1.5 text-[12px]">
                <div className="flex justify-between">
                  <span className="text-gray-500">Hours (AG Board)</span>
                  <span
                    className={
                      hours == null
                        ? "text-gray-400 italic"
                        : "text-gray-700 tabular-nums"
                    }
                  >
                    {hoursLoading
                      ? "checking…"
                      : hours == null
                        ? "AG Board not connected"
                        : `${formatNumber(hours, { decimals: 2, locale: readLocaleFromStorage() })} h`}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Activity %</span>
                  <span
                    className={
                      activityPct == null
                        ? "text-gray-400 italic"
                        : "text-gray-700 tabular-nums"
                    }
                  >
                    {hoursLoading
                      ? "checking…"
                      : activityPct == null
                        ? "—"
                        : `${formatNumber(activityPct, { maxDecimals: 2, locale: readLocaleFromStorage() })}%`}
                  </span>
                </div>
                {computedFromHours != null && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">
                      Hours × rate ({formatMoney(inForce?.amount ?? 0, line.currency)}/h)
                    </span>
                    <span className="text-gray-700 tabular-nums">
                      {formatMoney(computedFromHours, line.currency)}
                    </span>
                  </div>
                )}
                {variancePct != null && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Variance vs invoice</span>
                    <span
                      className={
                        showVarianceAmber
                          ? "text-amber-700 tabular-nums font-medium"
                          : "text-gray-700 tabular-nums"
                      }
                    >
                      {formatPercent(variancePct, {
                        decimals: 1,
                        sign: "explicit",
                        locale: readLocaleFromStorage(),
                      })}
                    </span>
                  </div>
                )}
              </div>
              {hours == null && !hoursLoading && (
                <div className="mt-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
                  Hours come from AG Board (the builder cockpit). The
                  AG Board API isn&apos;t live yet — pay against the
                  invoice amount above for now.
                </div>
              )}
              {showVarianceAmber && (
                <div className="mt-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
                  Invoice differs from hours × rate by{" "}
                  {formatPercent(Math.abs(variancePct ?? 0), {
                    decimals: 1,
                    locale: readLocaleFromStorage(),
                  })}. Worth checking before
                  approving.
                </div>
              )}
            </div>
          )}

          {/* Note */}
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
              Note
            </div>
            <textarea
              value={note}
              disabled={locked}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder={
                isFreelance
                  ? "Optional — anything worth recording about this payment"
                  : "Required if the amount differs from the fixed salary"
              }
              className="w-full border border-gray-300 rounded px-2 py-1 text-[12px] disabled:bg-gray-50 disabled:text-gray-500"
            />
          </div>

          {/* Posting preview */}
          <div className="bg-gray-50 border border-gray-200 rounded px-3 py-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">
              {locked ? "Posted" : "Will post"}
            </div>
            <div className="text-[12px] text-gray-700">
              Debit <span className="font-medium">Wages &amp; Salaries</span>{" "}
              / credit <span className="font-medium">Cash</span>
            </div>
            <div className="text-[12px] text-gray-700 tabular-nums">
              {ENTITY_LABEL[run.bearingEntity]} ·{" "}
              {formatMoney(amount, line.currency)}
            </div>
            {locked && line.journalRef && (
              <div className="text-[11px] text-emerald-700 mt-1">
                Journal entry {line.journalRef} created.
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-gray-200 flex items-center justify-between gap-2">
          {locked ? (
            <div className="text-[12px] text-gray-500">
              Locked — posted to the books.
            </div>
          ) : (
            <>
              <button
                onClick={() => {
                  persistOnly("held");
                  onClose();
                }}
                className="text-[12px] px-3 py-1.5 border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
              >
                Hold
              </button>
              <button
                onClick={() => {
                  approveAndPost();
                  onClose();
                }}
                disabled={amount <= 0}
                className="text-[12px] px-3 py-1.5 border border-emerald-600 bg-emerald-600 text-white rounded hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Approve &amp; lock
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
