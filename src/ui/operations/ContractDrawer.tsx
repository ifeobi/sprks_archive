"use client";

/* ContractDrawer — the engagement record behind a Payroll roster person.
 *
 * Per brief: src/docs/briefs/hr-contracts-rates-billing.md +
 *            src/docs/briefs/payroll-via-ag-board-api.md
 *
 * Holds: engagement terms · an effective-dated RATE HISTORY (a raise =
 * a new row; past billing periods compute at the rate in force then) ·
 * and — for freelancers — the monitoring-consent record that is the
 * lawful basis for time-tracking on the AG Board side. SPRKS owns the
 * rate; AG Board reads it from SPRKS when it needs to compute burn
 * (single direction, single owner). No Hubstaff fields here anymore —
 * that connection lives in AG Board, not in SPRKS.
 */

import { useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import {
  getContract,
  upsertContract,
  effectiveRate,
  formatMoney,
  type PayProfile,
  type Contract,
  type RateRow,
  type RateType,
  type ContractType,
  type PayEntity,
} from "@/data/payroll";

const ENTITY_LABEL: Record<PayEntity, string> = {
  br: "SampleTradingCo (USD)",
  oj: "SampleJewelryCo (EUR)",
  gd: "SampleRetailCo (EUR)",
};

function defaultContract(p: PayProfile): Contract {
  const today = new Date().toISOString().slice(0, 10);
  const freelance = p.payType === "freelance";
  return {
    profileId: p.id,
    personId: p.personId,
    name: p.name,
    contractType: freelance ? "freelance" : "employment",
    rateType: freelance ? "hourly" : "monthly",
    rates: p.monthlyAmount
      ? [{ amount: p.monthlyAmount, currency: p.currency, effectiveFrom: today }]
      : [],
    startDate: today,
    endDate: null,
    noticeDays: freelance ? 14 : 30,
    paymentTermsDays: freelance ? 14 : 0,
    bearingEntity: p.bearingEntity,
    monitoringConsent:
      freelance && p.monitorLevel !== "none"
        ? { clause: "", acceptedAt: null, docKey: null }
        : null,
  };
}

export function ContractDrawer({
  profile,
  onClose,
}: {
  profile: PayProfile;
  onClose: () => void;
}) {
  const existing = getContract(profile.id);
  const [c, setC] = useState<Contract>(existing ?? defaultContract(profile));
  const [newAmt, setNewAmt] = useState<number>(0);
  const [newFrom, setNewFrom] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );

  const inForce = effectiveRate(c);
  const monitored =
    c.contractType === "freelance" && profile.monitorLevel !== "none";
  const consentMissing = monitored && !c.monitoringConsent?.acceptedAt;

  function set<K extends keyof Contract>(k: K, v: Contract[K]) {
    setC((p) => ({ ...p, [k]: v }));
  }
  function setConsent(patch: Partial<NonNullable<Contract["monitoringConsent"]>>) {
    setC((p) => ({
      ...p,
      monitoringConsent: {
        clause: p.monitoringConsent?.clause ?? "",
        acceptedAt: p.monitoringConsent?.acceptedAt ?? null,
        docKey: p.monitoringConsent?.docKey ?? null,
        ...patch,
      },
    }));
  }
  function addRate() {
    if (newAmt <= 0) return;
    const row: RateRow = {
      amount: newAmt,
      currency: profile.currency,
      effectiveFrom: newFrom,
    };
    setC((p) => ({
      ...p,
      rates: [...p.rates, row].sort((a, b) =>
        b.effectiveFrom.localeCompare(a.effectiveFrom),
      ),
    }));
    setNewAmt(0);
  }
  function save() {
    upsertContract(c);
    onClose();
  }

  const ratesSorted = [...c.rates].sort((a, b) =>
    b.effectiveFrom.localeCompare(a.effectiveFrom),
  );

  return (
    <div className="fixed inset-0 z-50 flex">
      <div className="flex-1 bg-black/20" onClick={onClose} aria-label="Close" />
      <div className="w-full sm:w-[420px] max-w-[95vw] h-full bg-white border-l border-gray-200 shadow-xl flex flex-col">
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
          <div>
            <div className="text-[13px] font-semibold text-gray-900">
              {profile.name} — contract
            </div>
            <div className="text-[11px] text-gray-500">
              {c.contractType === "freelance" ? "Freelance" : "Employment"} ·{" "}
              {c.rateType}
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
          {consentMissing && (
            <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5">
              ⚠ Monitoring not consented. This person is tracked on AG
              Board but has no accepted consent on file — record it
              below before monitoring them (legal basis: BE CCT 81 / FR
              CNIL).
            </div>
          )}

          {/* Engagement */}
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
              Engagement
            </div>
            <div className="grid grid-cols-2 gap-2 text-[12px]">
              <label>
                <span className="text-gray-500">Type</span>
                <select
                  value={c.contractType}
                  onChange={(e) =>
                    set("contractType", e.target.value as ContractType)
                  }
                  className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1"
                >
                  <option value="freelance">Freelance</option>
                  <option value="employment">Employment</option>
                </select>
              </label>
              <label>
                <span className="text-gray-500">Rate type</span>
                <select
                  value={c.rateType}
                  onChange={(e) =>
                    set("rateType", e.target.value as RateType)
                  }
                  className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1"
                >
                  <option value="hourly">Hourly</option>
                  <option value="monthly">Monthly</option>
                  <option value="retainer">Retainer</option>
                </select>
              </label>
              <label>
                <span className="text-gray-500">Start</span>
                <input
                  type="date"
                  value={c.startDate}
                  onChange={(e) => set("startDate", e.target.value)}
                  className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1"
                />
              </label>
              <label>
                <span className="text-gray-500">End (optional)</span>
                <input
                  type="date"
                  value={c.endDate ?? ""}
                  onChange={(e) => set("endDate", e.target.value || null)}
                  className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1"
                />
              </label>
              <label>
                <span className="text-gray-500">Notice (days)</span>
                <NumberField
                  kind="plain"
                  decimals={0}
                  value={c.noticeDays ?? 0}
                  onChange={(n) => set("noticeDays", n ?? 0)}
                  className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1 tabular-nums"
                />
              </label>
              <label>
                <span className="text-gray-500">Payment terms (days)</span>
                <NumberField
                  kind="plain"
                  decimals={0}
                  value={c.paymentTermsDays}
                  onChange={(n) => set("paymentTermsDays", n ?? 0)}
                  className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1 tabular-nums"
                />
              </label>
            </div>
            <div className="mt-2 text-[12px]">
              <span className="text-gray-500">Books / cost: </span>
              <span className="text-gray-700">
                {ENTITY_LABEL[c.bearingEntity]}
              </span>
            </div>
          </div>

          {/* Rate history */}
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
              Rate history
            </div>
            {ratesSorted.length === 0 && (
              <div className="text-[12px] text-gray-400 mb-2">
                No rate yet — add the first one below.
              </div>
            )}
            <div className="space-y-1">
              {ratesSorted.map((r, i) => {
                const isInForce =
                  inForce &&
                  r.effectiveFrom === inForce.effectiveFrom &&
                  r.amount === inForce.amount;
                return (
                  <div
                    key={`${r.effectiveFrom}-${i}`}
                    className={
                      "flex items-center justify-between text-[12px] px-2 py-1 rounded border " +
                      (isInForce
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-gray-200 text-gray-600")
                    }
                  >
                    <span className="tabular-nums">
                      {formatMoney(r.amount, r.currency)}
                      {c.rateType === "hourly" ? "/h" : ""}
                    </span>
                    <span className="tabular-nums text-gray-500">
                      from {r.effectiveFrom}
                      {isInForce ? " · in force" : ""}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex items-end gap-2">
              <label className="flex-1">
                <span className="text-[11px] text-gray-500">New rate</span>
                <NumberField
                  kind="money"
                  value={newAmt || null}
                  onChange={(n) => setNewAmt(n ?? 0)}
                  placeholder={profile.currency === "USD" ? "$" : "€"}
                  className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1 text-[12px] tabular-nums"
                />
              </label>
              <label className="flex-1">
                <span className="text-[11px] text-gray-500">From</span>
                <input
                  type="date"
                  value={newFrom}
                  onChange={(e) => setNewFrom(e.target.value)}
                  className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1 text-[12px]"
                />
              </label>
              <button
                onClick={addRate}
                disabled={newAmt <= 0}
                className="text-[12px] px-3 py-1.5 border border-gray-300 rounded text-gray-700 hover:bg-gray-50 disabled:opacity-40"
              >
                ＋ Add
              </button>
            </div>
            <div className="mt-1 text-[11px] text-gray-400">
              A raise is a new row — past billing periods keep the rate
              that was in force then.
            </div>
          </div>

          {/* Monitoring consent — freelance + monitored only */}
          {c.contractType === "freelance" && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                Monitoring consent
              </div>
              <textarea
                value={c.monitoringConsent?.clause ?? ""}
                onChange={(e) => setConsent({ clause: e.target.value })}
                rows={3}
                placeholder="The clause the contractor accepted (what is tracked and why)…"
                className="w-full border border-gray-300 rounded px-2 py-1 text-[12px]"
              />
              <div className="mt-2 flex items-center gap-2 text-[12px]">
                <label className="flex-1">
                  <span className="text-gray-500">Accepted on</span>
                  <input
                    type="date"
                    value={c.monitoringConsent?.acceptedAt ?? ""}
                    onChange={(e) =>
                      setConsent({ acceptedAt: e.target.value || null })
                    }
                    className="mt-0.5 w-full border border-gray-300 rounded px-2 py-1"
                  />
                </label>
                <div className="flex-1 text-[11px] text-gray-400 self-end pb-1">
                  Attach signed doc — coming when AG Board ships
                  document storage.
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-gray-200 flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="text-[12px] px-3 py-1.5 border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={save}
            className="text-[12px] px-3 py-1.5 border border-emerald-600 bg-emerald-600 text-white rounded hover:bg-emerald-700"
          >
            Save contract
          </button>
        </div>
      </div>
    </div>
  );
}
