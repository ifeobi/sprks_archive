"use client";

import { useEffect, useState } from "react";
import { NumberField } from "@/ui/shared/NumberField";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import { formatMoney, formatNumber, readLocaleFromStorage } from "@/lib/format";
import {
  getApprovalRules,
  saveApprovalRules,
  resetApprovalRules,
  type ApprovalRule,
  type ApprovalRuleTrigger,
} from "@/data/approval-thresholds";

const WO_TYPES = ["*", "lab", "polisher", "treatment", "inscription", "boiling", "study", "consignment-out", "shipping", "other"];
const TRIGGERS: { key: ApprovalRuleTrigger; label: string }[] = [
  { key: "value", label: "Value threshold" },
  { key: "first-time-contact", label: "First-time contact" },
  { key: "subtype", label: "Sub-type match" },
  { key: "value-adjustment", label: "Value adjustment %" },
];

export function ApprovalThresholdsTab() {
  const toast = useToast();
  const [rules, setRules] = useState<ApprovalRule[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);

  /* Read on mount AND stay live: other tabs/surfaces + the worker can write the
     same store, and a stale snapshot here would silently clobber their rows on
     the next edit. Mirror PriceLadderTab — subscribe to the change event + storage. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setRules(getApprovalRules());
    onChange();
    window.addEventListener("br-approval-thresholds-changed", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("br-approval-thresholds-changed", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const update = (id: string, patch: Partial<ApprovalRule>) => {
    const next = rules.map((r) => (r.id === id ? { ...r, ...patch } : r));
    setRules(next);
    saveApprovalRules(next);
  };

  const add = () => {
    const id = `rule-${Math.random().toString(36).slice(2, 6)}`;
    const newRule: ApprovalRule = {
      id,
      name: "New rule",
      woType: "*",
      trigger: "value",
      valueUsd: 50_000,
      approver: "BEN",
      escalateHours: 24,
      active: true,
    };
    const next = [...rules, newRule];
    setRules(next);
    saveApprovalRules(next);
    setEditingId(id);
  };

  const remove = (id: string) => {
    confirmDialog({
      title: "Delete this rule?",
      body: "Closed WOs that triggered it keep their audit trail.",
      tone: "red",
      confirmLabel: "Delete",
      onConfirm: () => {
        const next = rules.filter((r) => r.id !== id);
        setRules(next);
        saveApprovalRules(next);
      },
    });
  };

  const handleReset = () => {
    confirmDialog({
      title: "Reset all rules to defaults?",
      confirmLabel: "Reset",
      onConfirm: () => {
        resetApprovalRules();
        setRules(getApprovalRules());
        toast.show("Approval thresholds reset", "info");
      },
    });
  };

  return (
    <div className="p-6">
      <div className="text-[16px] font-semibold text-gray-900">Approval Thresholds</div>
      <div className="text-[12px] text-gray-500 mt-1">
        Per-type, per-value rules that gate WO dispatch. When triggered, the WO can't advance from
        Drafted to Dispatched without the approver's tap. Audit trail records every approval.
      </div>

      <div className="mt-3 border border-amber-200 bg-amber-50 rounded px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
        <strong>Partially wired.</strong> The WO dispatch path now evaluates
        these rules — when one matches, the &ldquo;Approval request waiting&rdquo;
        notification fires with the approver in the body. The Drafted →
        Dispatched transition itself does NOT block yet; that needs the
        approver-tap surface (separate follow-up). Configuration changes
        take effect immediately on subsequent dispatches.
      </div>

      <div className="flex items-center justify-between mt-4 mb-3">
        <div className="text-[11px] text-gray-500 tabular-nums">
          {rules.filter((r) => r.active).length} active · {rules.length} total
        </div>
        <div className="flex gap-1.5">
          <button onClick={handleReset} className="px-2.5 py-1 text-[12px] border border-gray-300 rounded hover:bg-gray-50 text-gray-600">Reset</button>
          <button onClick={add} className="px-2.5 py-1 text-[12px] border border-gray-700 bg-gray-900 text-white rounded hover:bg-gray-800">+ Add rule</button>
        </div>
      </div>

      <div className="border border-gray-200 rounded overflow-hidden">
        <table className="w-full text-[12px] tabular-nums">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr className="text-left text-[10px] uppercase tracking-wide text-gray-500">
              <th className="px-3 py-2 font-normal">Rule</th>
              <th className="px-3 py-2 font-normal">WO type</th>
              <th className="px-3 py-2 font-normal">Trigger</th>
              <th className="px-3 py-2 font-normal text-right">Threshold</th>
              <th className="px-3 py-2 font-normal">Approver</th>
              <th className="px-3 py-2 font-normal text-right">Escalate (h)</th>
              <th className="px-3 py-2 font-normal text-center">Active</th>
              <th className="px-3 py-2 font-normal w-[80px]" />
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => {
              const isEditing = editingId === r.id;
              return (
                <tr key={r.id} className={`border-b border-gray-100 ${r.active ? "" : "opacity-50"}`}>
                  <td className="px-3 py-2 text-gray-800">
                    {isEditing ? (
                      <input value={r.name} onChange={(e) => update(r.id, { name: e.target.value })} className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded" />
                    ) : (
                      r.name
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {isEditing ? (
                      <select value={r.woType} onChange={(e) => update(r.id, { woType: e.target.value })} className="px-1.5 py-0.5 text-[12px] border border-gray-300 rounded">
                        {WO_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    ) : (
                      <span className="text-gray-700 capitalize">{r.woType === "*" ? "all" : r.woType}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {isEditing ? (
                      <select value={r.trigger} onChange={(e) => update(r.id, { trigger: e.target.value as ApprovalRuleTrigger })} className="px-1.5 py-0.5 text-[12px] border border-gray-300 rounded">
                        {TRIGGERS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                      </select>
                    ) : (
                      <span className="text-gray-600">{TRIGGERS.find((t) => t.key === r.trigger)?.label}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-700">
                    {isEditing ? (
                      r.trigger === "subtype" ? (
                        <input type="text" value={r.subtype ?? ""} onChange={(e) => update(r.id, { subtype: e.target.value })} placeholder="e.g. hpht-colour" className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded" />
                      ) : r.trigger === "first-time-contact" ? (
                        <span className="text-gray-400 italic">—</span>
                      ) : (
                        <NumberField kind="money" decimals={0} value={r.valueUsd ?? 0} onChange={(n) => update(r.id, { valueUsd: n ?? 0 })} className="w-[100px] px-1.5 py-0.5 text-[12px] border border-gray-300 rounded text-right" />
                      )
                    ) : r.trigger === "subtype" ? (
                      r.subtype ?? "—"
                    ) : r.trigger === "first-time-contact" ? (
                      "—"
                    ) : r.trigger === "value-adjustment" ? (
                      `${formatNumber(r.valueUsd, { maxDecimals: 2, locale: readLocaleFromStorage() })}%`
                    ) : (
                      formatMoney(r.valueUsd ?? 0, "USD", { decimals: 0, locale: readLocaleFromStorage() })
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {isEditing ? (
                      <input value={r.approver} onChange={(e) => update(r.id, { approver: e.target.value.toUpperCase() })} className="w-[70px] px-1.5 py-0.5 text-[12px] border border-gray-300 rounded uppercase" />
                    ) : (
                      <span className="text-gray-700 uppercase">{r.approver}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {isEditing ? (
                      <NumberField value={r.escalateHours ?? 24} onChange={(n) => update(r.id, { escalateHours: n ?? 0 })} className="w-[60px] px-1.5 py-0.5 text-[12px] border border-gray-300 rounded text-right" />
                    ) : (
                      <span className="text-gray-700">{r.escalateHours ?? "—"}h</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <input type="checkbox" checked={r.active} onChange={() => update(r.id, { active: !r.active })} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => setEditingId(isEditing ? null : r.id)} className="px-1.5 py-0.5 text-[11px] border border-gray-300 rounded hover:bg-gray-50 mr-1">{isEditing ? "Done" : "Edit"}</button>
                    <button onClick={() => remove(r.id)} className="px-1.5 py-0.5 text-[11px] border border-red-200 text-red-600 rounded hover:bg-red-50">Del</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
