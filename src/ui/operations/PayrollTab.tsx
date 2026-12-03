"use client";

/* Payroll tab — Settings → People → Payroll.
 *
 * Per brief: src/docs/briefs/hr-salaries-and-payments.md
 *
 * Two unequal halves on one surface (decision #11, freelancers-first):
 *   ROSTER    — one pay profile per person, full CRUD.
 *   PAY RUNS  — Freelance: review each person (invoice + Hubstaff hours
 *               + git signal) → approve → posts. Salaried: one button
 *               posts every fixed amount, the same entry Ben hand-types
 *               today.
 *
 * Money posts through the accounting store (debit Wages & Salaries /
 * credit the bearing entity's cash, via glForPayroll). Nothing is
 * fabricated — unconnected Hubstaff says so plainly.
 *
 * Admin-only-only-Ben — gated by canRunPayroll (Operations.tsx filters
 * the People rail + defends the render branch).
 */

import { useMemo, useState } from "react";
import { confirmDialog } from "@/ui/confirm";
import { NumberField } from "@/ui/shared/NumberField";
import {
  useAllPayProfiles,
  usePayRuns,
  usePayrollSyncErrors,
  retryAllPayrollSync,
  createPayProfile,
  patchPayProfile,
  deletePayProfile,
  upsertPayRun,
  buildDraftRun,
  currentPeriod,
  entityCurrency,
  formatMoney,
  type PayProfile,
  type PayRun,
  type PayLine,
  type PayType,
  type PayEntity,
  type MonitorLevel,
} from "@/data/payroll";
import { getCurrentUser } from "@/data/users";
import { useAccounting } from "@/logic/stores/accountingStore";
import { glForPayroll } from "@/logic/cascade/glAccountMap";
import { PayRunDrawer } from "./PayRunDrawer";
import { ContractDrawer } from "./ContractDrawer";

const ENTITY_LABEL: Record<PayEntity, string> = {
  br: "SampleTradingCo",
  oj: "SampleJewelryCo",
  gd: "SampleRetailCo",
};
const ENTITY_DOT: Record<PayEntity, string> = {
  br: "#10b981",
  oj: "#3b82f6",
  gd: "#f97316",
};
const MONITOR_LABEL: Record<MonitorLevel, string> = {
  none: "—",
  hours: "Hours only",
  full: "Full",
};
const MONITOR_TONE: Record<MonitorLevel, string> = {
  none: "text-gray-400",
  hours: "text-blue-700 bg-blue-50 border-blue-200",
  full: "text-amber-700 bg-amber-50 border-amber-200",
};

function runTotal(r: PayRun): number {
  return r.lines
    .filter((l) => l.status !== "held")
    .reduce((n, l) => n + l.amount, 0);
}

export function PayrollTab() {
  const profiles = useAllPayProfiles(true);
  const runs = usePayRuns();
  const syncErrors = usePayrollSyncErrors();
  const me = getCurrentUser();
  const { addJournalEntry, genJournalEntryId } = useAccounting();

  const [sub, setSub] = useState<"roster" | "runs">("runs");
  const [editProfile, setEditProfile] = useState<PayProfile | null>(null);
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [contractProfile, setContractProfile] = useState<PayProfile | null>(
    null,
  );
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [openLine, setOpenLine] = useState<{ run: PayRun; line: PayLine } | null>(
    null,
  );
  const [newRun, setNewRun] = useState<{
    kind: PayType;
    entity: PayEntity;
    period: string;
  } | null>(null);

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? null,
    [runs, selectedRunId],
  );

  /* ── Pay-run line apply (from the drawer) ── */
  function applyLine(run: PayRun, updated: PayLine) {
    const lines = run.lines.map((l) =>
      l.profileId === updated.profileId ? updated : l,
    );
    const allDone = lines.every(
      (l) => l.status === "posted" || l.status === "held",
    );
    upsertPayRun({
      ...run,
      lines,
      status: allDone ? "posted" : "draft",
      locked: allDone,
      postedAt: allDone ? new Date().toISOString() : run.postedAt,
    });
  }

  /* ── Salaried one-button: post every draft line at its fixed amount ── */
  function postSalariedRun(run: PayRun) {
    const lines = run.lines.map((l) => {
      if (l.status === "posted" || l.status === "held") return l;
      if (l.amount <= 0) return l;
      const jeId = genJournalEntryId();
      const d = new Date();
      const dateStr = `${String(d.getDate()).padStart(2, "0")}.${String(
        d.getMonth() + 1,
      ).padStart(2, "0")}.${String(d.getFullYear()).slice(2)}`;
      const pair = glForPayroll(run.bearingEntity, l.currency);
      addJournalEntry({
        id: jeId,
        entity: run.bearingEntity,
        date: dateStr,
        dateISO: d.toISOString().slice(0, 10),
        ref: jeId,
        debitAccount: "Wages & Salaries",
        debitAccountCode: pair.debit,
        creditAccount: "Cash",
        creditAccountCode: pair.credit,
        amount: l.amount,
        currency: l.currency,
        description: `Payroll ${run.period} — ${l.name}`,
        source: "auto",
        locked: true,
        isBlue: true,
        period: run.period,
      });
      return { ...l, status: "posted" as const, journalRef: jeId };
    });
    const allDone = lines.every(
      (l) => l.status === "posted" || l.status === "held",
    );
    upsertPayRun({
      ...run,
      lines,
      status: allDone ? "posted" : "draft",
      locked: allDone,
      postedAt: allDone ? new Date().toISOString() : run.postedAt,
    });
  }

  function startRun() {
    if (!newRun) return;
    const run = buildDraftRun(
      newRun.period,
      newRun.entity,
      newRun.kind,
      me.id,
    );
    upsertPayRun(run);
    setSelectedRunId(run.id);
    setNewRun(null);
  }

  /* ─────────────────────────  RENDER  ───────────────────────── */

  return (
    <div className="h-full flex flex-col">
      {/* Sub-tab bar */}
      <div className="px-4 pt-3 pb-2 border-b border-gray-200 flex items-center gap-1">
        {(["runs", "roster"] as const).map((k) => (
          <button
            key={k}
            onClick={() => {
              setSub(k);
              setSelectedRunId(null);
            }}
            className={
              "text-[13px] px-3 py-1 rounded-md " +
              (sub === k
                ? "bg-gray-900 text-white font-medium"
                : "text-gray-600 hover:bg-gray-100")
            }
          >
            {k === "runs" ? "Pay runs" : "Roster"}
          </button>
        ))}
        <div className="flex-1" />
        {sub === "roster" && (
          <button
            onClick={() => setCreatingProfile(true)}
            className="text-[12px] px-3 py-1 border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
          >
            + Add person
          </button>
        )}
        {sub === "runs" && !selectedRun && (
          <button
            onClick={() =>
              setNewRun({
                kind: "freelance",
                entity: "oj",
                period: currentPeriod(),
              })
            }
            className="text-[12px] px-3 py-1 border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
          >
            + New run
          </button>
        )}
        {sub === "runs" && selectedRun && (
          <button
            onClick={() => setSelectedRunId(null)}
            className="text-[12px] px-3 py-1 border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
          >
            ← All runs
          </button>
        )}
      </div>

      {/* Honest sync-failure surface — a payroll write that never reached the
          server must not read as saved (money path). */}
      {syncErrors.length > 0 && (
        <div className="mx-4 mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-[12px] text-red-800">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="font-medium">
                {syncErrors.length} payroll{" "}
                {syncErrors.length === 1 ? "change" : "changes"} saved on this
                device only — not confirmed on the server.
              </span>{" "}
              <span className="text-red-700">
                {syncErrors
                  .slice(0, 3)
                  .map((e) => e.label)
                  .join(" · ")}
                {syncErrors.length > 3 ? " · …" : ""}
              </span>
            </div>
            <button
              onClick={() => retryAllPayrollSync()}
              className="shrink-0 text-[11px] px-2.5 py-1 border border-red-400 rounded text-red-800 hover:bg-red-100"
            >
              Retry sync
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        {/* ─────────── ROSTER ─────────── */}
        {sub === "roster" && (
          <div className="border border-gray-200 rounded-md overflow-hidden">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="bg-gray-50 text-left text-gray-500 text-[11px] uppercase tracking-wider">
                  <th className="px-3 py-2 font-medium">Person</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium text-right">Rate</th>
                  <th className="px-3 py-2 font-medium">Books</th>
                  <th className="px-3 py-2 font-medium">Monitoring</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {profiles.map((p) => (
                  <tr
                    key={p.id}
                    className={
                      "border-t border-gray-100 hover:bg-gray-50/60 " +
                      (p.active ? "" : "opacity-50")
                    }
                  >
                    <td className="px-3 py-2">
                      <div className="font-medium text-gray-900">
                        {p.name}
                      </div>
                      {p.note && (
                        <div className="text-[11px] text-gray-400">
                          {p.note}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={
                          "text-[11px] px-1.5 py-0.5 rounded border " +
                          (p.payType === "freelance"
                            ? "text-gray-700 bg-gray-100 border-gray-200"
                            : "text-gray-600 bg-gray-50 border-gray-200")
                        }
                      >
                        {p.payType === "freelance" ? "Freelance" : "Salaried"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-700">
                      {p.payType === "salaried" && p.monthlyAmount != null
                        ? `${formatMoney(p.monthlyAmount, p.currency)}/mo`
                        : "per invoice"}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] text-gray-600">
                        <span
                          className="inline-block w-2 h-2 rounded-full"
                          style={{ background: ENTITY_DOT[p.bearingEntity] }}
                        />
                        {ENTITY_LABEL[p.bearingEntity]}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {p.payType === "freelance" ? (
                        <span
                          className={
                            "text-[11px] px-1.5 py-0.5 rounded border " +
                            MONITOR_TONE[p.monitorLevel]
                          }
                        >
                          {MONITOR_LABEL[p.monitorLevel]}
                        </span>
                      ) : (
                        <span className="text-[12px] text-gray-400">
                          no tracker
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button
                        onClick={() => setContractProfile(p)}
                        className="text-[12px] px-2 py-0.5 border border-gray-300 rounded text-gray-700 hover:bg-gray-50 mr-1"
                      >
                        Contract
                      </button>
                      <button
                        onClick={() => setEditProfile(p)}
                        className="text-[12px] px-2 py-0.5 border border-gray-300 rounded text-gray-700 hover:bg-gray-50 mr-1"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => {
                          confirmDialog({
                            title: `Remove ${p.name} from payroll?`,
                            body: "Their history stays.",
                            tone: "red",
                            confirmLabel: "Remove",
                            onConfirm: () => deletePayProfile(p.id),
                          });
                        }}
                        className="text-[12px] px-2 py-0.5 border border-gray-300 rounded text-gray-500 hover:bg-gray-50"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {profiles.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-3 py-8 text-center text-gray-400 text-[13px]"
                    >
                      No one on payroll yet. Add a person to start.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* ─────────── PAY RUNS — list ─────────── */}
        {sub === "runs" && !selectedRun && (
          <div className="border border-gray-200 rounded-md overflow-hidden">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="bg-gray-50 text-left text-gray-500 text-[11px] uppercase tracking-wider">
                  <th className="px-3 py-2 font-medium">Period</th>
                  <th className="px-3 py-2 font-medium">Kind</th>
                  <th className="px-3 py-2 font-medium">Books</th>
                  <th className="px-3 py-2 font-medium text-right">Total</th>
                  <th className="px-3 py-2 font-medium">People</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedRunId(r.id)}
                    className="border-t border-gray-100 hover:bg-gray-50/60 cursor-pointer"
                  >
                    <td className="px-3 py-2 tabular-nums font-medium text-gray-900">
                      {r.period}
                    </td>
                    <td className="px-3 py-2 text-gray-600">
                      {r.kind === "freelance" ? "Freelance" : "Salaried"}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] text-gray-600">
                        <span
                          className="inline-block w-2 h-2 rounded-full"
                          style={{ background: ENTITY_DOT[r.bearingEntity] }}
                        />
                        {ENTITY_LABEL[r.bearingEntity]}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-700">
                      {formatMoney(
                        runTotal(r),
                        entityCurrency(r.bearingEntity),
                      )}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-gray-500">
                      {r.lines.length}
                    </td>
                    <td className="px-3 py-2">
                      {r.status === "posted" ? (
                        <span className="text-[11px] px-1.5 py-0.5 rounded border text-emerald-700 bg-emerald-50 border-emerald-200">
                          Posted 🔒
                        </span>
                      ) : (
                        <span className="text-[11px] px-1.5 py-0.5 rounded border text-gray-600 bg-gray-50 border-gray-200">
                          Draft ·{" "}
                          {
                            r.lines.filter((l) => l.status === "posted")
                              .length
                          }
                          /{r.lines.length} posted
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {runs.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-3 py-8 text-center text-gray-400 text-[13px]"
                    >
                      No pay runs yet. Start one with “+ New run”.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* ─────────── PAY RUN — detail ─────────── */}
        {sub === "runs" && selectedRun && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <div>
                <div className="text-[15px] font-semibold text-gray-900">
                  {selectedRun.period} ·{" "}
                  {selectedRun.kind === "freelance"
                    ? "Freelance"
                    : "Salaried"}{" "}
                  · {ENTITY_LABEL[selectedRun.bearingEntity]}
                </div>
                <div className="text-[12px] text-gray-500 tabular-nums">
                  {formatMoney(
                    runTotal(selectedRun),
                    entityCurrency(selectedRun.bearingEntity),
                  )}{" "}
                  · {selectedRun.lines.length} people
                </div>
              </div>
              {selectedRun.kind === "salaried" &&
                !selectedRun.locked &&
                selectedRun.lines.some((l) => l.status === "draft") && (
                  <button
                    onClick={() => {
                      confirmDialog({
                        title: `Post ${
                          selectedRun.lines.filter(
                            (l) => l.status === "draft",
                          ).length
                        } salary payment(s) to ${
                          ENTITY_LABEL[selectedRun.bearingEntity]
                        }'s books?`,
                        tone: "emerald",
                        confirmLabel: "Post",
                        onConfirm: () => postSalariedRun(selectedRun),
                      });
                    }}
                    className="text-[13px] px-4 py-1.5 border border-emerald-600 bg-emerald-600 text-white rounded hover:bg-emerald-700"
                  >
                    Approve &amp; post all
                  </button>
                )}
            </div>

            <div className="border border-gray-200 rounded-md overflow-hidden">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="bg-gray-50 text-left text-gray-500 text-[11px] uppercase tracking-wider">
                    <th className="px-3 py-2 font-medium">Person</th>
                    <th className="px-3 py-2 font-medium text-right">
                      Amount
                    </th>
                    {selectedRun.kind === "freelance" && (
                      <th className="px-3 py-2 font-medium">Invoice</th>
                    )}
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {selectedRun.lines.map((l) => (
                    <tr
                      key={l.profileId}
                      className="border-t border-gray-100 hover:bg-gray-50/60"
                    >
                      <td className="px-3 py-2 font-medium text-gray-900">
                        {l.name}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-700">
                        {l.amount > 0
                          ? formatMoney(l.amount, l.currency)
                          : "—"}
                      </td>
                      {selectedRun.kind === "freelance" && (
                        <td className="px-3 py-2 text-gray-500 text-[12px]">
                          {l.invoiceRef ?? "—"}
                        </td>
                      )}
                      <td className="px-3 py-2">
                        <span
                          className={
                            "text-[11px] px-1.5 py-0.5 rounded border " +
                            (l.status === "posted"
                              ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                              : l.status === "held"
                                ? "text-blue-700 bg-blue-50 border-blue-200"
                                : l.status === "approved"
                                  ? "text-amber-700 bg-amber-50 border-amber-200"
                                  : "text-gray-600 bg-gray-50 border-gray-200")
                          }
                        >
                          {l.status === "posted"
                            ? `Posted ${l.journalRef ?? ""}`
                            : l.status === "held"
                              ? "Held"
                              : l.status === "approved"
                                ? "Approved"
                                : "Draft"}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          onClick={() =>
                            setOpenLine({ run: selectedRun, line: l })
                          }
                          className="text-[12px] px-2 py-0.5 border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
                        >
                          {l.status === "posted" ? "View" : "Review"}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {selectedRun.lines.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-3 py-8 text-center text-gray-400 text-[13px]"
                      >
                        No one matches this run (no active{" "}
                        {selectedRun.kind} profiles on{" "}
                        {ENTITY_LABEL[selectedRun.bearingEntity]}).
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* New-run config drawer */}
      {newRun && (
        <ConfigDrawer title="New pay run" onClose={() => setNewRun(null)}>
          <FieldRow label="Kind">
            <select
              value={newRun.kind}
              onChange={(e) =>
                setNewRun({ ...newRun, kind: e.target.value as PayType })
              }
              className="w-full border border-gray-300 rounded px-2 py-1 text-[13px]"
            >
              <option value="freelance">Freelance</option>
              <option value="salaried">Salaried</option>
            </select>
          </FieldRow>
          <FieldRow label="Books (entity)">
            <select
              value={newRun.entity}
              onChange={(e) =>
                setNewRun({ ...newRun, entity: e.target.value as PayEntity })
              }
              className="w-full border border-gray-300 rounded px-2 py-1 text-[13px]"
            >
              <option value="oj">SampleJewelryCo (EUR)</option>
              <option value="gd">SampleRetailCo (EUR)</option>
              <option value="br">SampleTradingCo (USD)</option>
            </select>
          </FieldRow>
          <FieldRow label="Period">
            <input
              type="month"
              value={newRun.period}
              onChange={(e) =>
                setNewRun({ ...newRun, period: e.target.value })
              }
              className="w-full border border-gray-300 rounded px-2 py-1 text-[13px]"
            />
          </FieldRow>
          <button
            onClick={startRun}
            className="mt-2 w-full text-[13px] px-3 py-1.5 border border-emerald-600 bg-emerald-600 text-white rounded hover:bg-emerald-700"
          >
            Start run
          </button>
        </ConfigDrawer>
      )}

      {/* Contract drawer (terms · rate history · monitoring consent) */}
      {contractProfile && (
        <ContractDrawer
          profile={contractProfile}
          onClose={() => setContractProfile(null)}
        />
      )}

      {/* Profile create / edit drawer */}
      {(creatingProfile || editProfile) && (
        <ProfileEditor
          profile={editProfile}
          onClose={() => {
            setCreatingProfile(false);
            setEditProfile(null);
          }}
        />
      )}

      {/* Per-line review drawer */}
      {openLine && (
        <PayRunDrawer
          run={openLine.run}
          line={openLine.line}
          onClose={() => setOpenLine(null)}
          onApply={(updated) => applyLine(openLine.run, updated)}
        />
      )}
    </div>
  );
}

/* ─── Small shared drawer shell ────────────────────────────────────── */

function ConfigDrawer({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex">
      <div className="flex-1 bg-black/20" onClick={onClose} />
      <div className="w-full sm:w-[420px] max-w-[95vw] h-full bg-white border-l border-gray-200 shadow-xl flex flex-col">
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
          <div className="text-[13px] font-semibold text-gray-900">
            {title}
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-[16px] leading-none px-1"
          >
            ✕
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
          {children}
        </div>
      </div>
    </div>
  );
}

function FieldRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-[11px] text-gray-500">{label}</span>
      <div className="mt-0.5">{children}</div>
    </label>
  );
}

/* ─── Profile create / edit ────────────────────────────────────────── */

function ProfileEditor({
  profile,
  onClose,
}: {
  profile: PayProfile | null;
  onClose: () => void;
}) {
  const editing = !!profile;
  const [name, setName] = useState(profile?.name ?? "");
  const [personId, setPersonId] = useState(profile?.personId ?? "");
  const [payType, setPayType] = useState<PayType>(
    profile?.payType ?? "salaried",
  );
  const [monthlyAmount, setMonthlyAmount] = useState<number>(
    profile?.monthlyAmount ?? 0,
  );
  const [bearingEntity, setBearingEntity] = useState<PayEntity>(
    profile?.bearingEntity ?? "oj",
  );
  const [monitorLevel, setMonitorLevel] = useState<MonitorLevel>(
    profile?.monitorLevel ?? "none",
  );
  const [note, setNote] = useState(profile?.note ?? "");
  const [active, setActive] = useState(profile?.active ?? true);

  function save() {
    if (!name.trim()) return;
    const currency = entityCurrency(bearingEntity);
    if (editing && profile) {
      patchPayProfile(profile.id, {
        name: name.trim(),
        personId: personId.trim() || profile.personId,
        payType,
        monthlyAmount: payType === "salaried" ? monthlyAmount : null,
        currency,
        bearingEntity,
        monitorLevel: payType === "freelance" ? monitorLevel : "none",
        note: note.trim(),
        active,
      });
    } else {
      const slug = (personId.trim() || name.trim())
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
      createPayProfile({
        id: `pp-${slug}-${Math.random().toString(36).slice(2, 6)}`,
        personId: personId.trim() || `p-${slug}`,
        name: name.trim(),
        payType,
        monthlyAmount: payType === "salaried" ? monthlyAmount : null,
        currency,
        bearingEntity,
        monitorLevel: payType === "freelance" ? monitorLevel : "none",
        active,
        note: note.trim(),
      });
    }
    onClose();
  }

  return (
    <ConfigDrawer
      title={editing ? `Edit — ${profile?.name}` : "Add person to payroll"}
      onClose={onClose}
    >
      <FieldRow label="Name">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full border border-gray-300 rounded px-2 py-1 text-[13px]"
        />
      </FieldRow>
      <FieldRow label="Pay type">
        <select
          value={payType}
          onChange={(e) => setPayType(e.target.value as PayType)}
          className="w-full border border-gray-300 rounded px-2 py-1 text-[13px]"
        >
          <option value="salaried">Salaried (fixed monthly)</option>
          <option value="freelance">Freelance (paid per invoice)</option>
        </select>
      </FieldRow>
      {payType === "salaried" && (
        <FieldRow label="Monthly amount">
          <NumberField
            kind="money"
            value={monthlyAmount}
            onChange={(n) => setMonthlyAmount(n ?? 0)}
            className="w-full border border-gray-300 rounded px-2 py-1 text-[13px] tabular-nums"
          />
        </FieldRow>
      )}
      <FieldRow label="Books (entity)">
        <select
          value={bearingEntity}
          onChange={(e) => setBearingEntity(e.target.value as PayEntity)}
          className="w-full border border-gray-300 rounded px-2 py-1 text-[13px]"
        >
          <option value="oj">SampleJewelryCo (EUR)</option>
          <option value="gd">SampleRetailCo (EUR)</option>
          <option value="br">SampleTradingCo (USD)</option>
        </select>
      </FieldRow>
      {payType === "freelance" && (
        <>
          <FieldRow label="Monitoring (legal — staff are never monitored)">
            <select
              value={monitorLevel}
              onChange={(e) =>
                setMonitorLevel(e.target.value as MonitorLevel)
              }
              className="w-full border border-gray-300 rounded px-2 py-1 text-[13px]"
            >
              <option value="hours">Hours only (no screenshots)</option>
              <option value="full">Full (screenshots + activity)</option>
              <option value="none">None</option>
            </select>
          </FieldRow>
          <FieldRow label="Contributor id (links the git signal)">
            <input
              value={personId}
              onChange={(e) => setPersonId(e.target.value)}
              placeholder="e.g. c-ife"
              className="w-full border border-gray-300 rounded px-2 py-1 text-[13px]"
            />
          </FieldRow>
        </>
      )}
      <FieldRow label="Note">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          className="w-full border border-gray-300 rounded px-2 py-1 text-[12px]"
        />
      </FieldRow>
      <label className="flex items-center gap-2 text-[12px] text-gray-600">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        Active (included in new runs)
      </label>
      <button
        onClick={save}
        disabled={!name.trim()}
        className="mt-2 w-full text-[13px] px-3 py-1.5 border border-emerald-600 bg-emerald-600 text-white rounded hover:bg-emerald-700 disabled:opacity-40"
      >
        {editing ? "Save changes" : "Add to payroll"}
      </button>
    </ConfigDrawer>
  );
}
