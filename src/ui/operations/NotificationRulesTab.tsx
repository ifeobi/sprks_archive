"use client";

import { Fragment, useEffect, useState } from "react";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import { NumberField } from "@/ui/shared/NumberField";
import {
  getNotificationRules,
  saveNotificationRules,
  resetNotificationRules,
  type NotificationRule,
  type NotificationSeverity,
} from "@/data/notification-rules";

const SEVERITIES: NotificationSeverity[] = ["Routine", "Attention", "Urgent"];
const CHANNELS: { key: keyof NotificationRule["channels"]; label: string }[] = [
  { key: "inApp", label: "In-app" },
  { key: "push", label: "Push" },
  { key: "email", label: "Email" },
  { key: "whatsapp", label: "WhatsApp" },
];

export function NotificationRulesTab() {
  const toast = useToast();
  const [rules, setRules] = useState<NotificationRule[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);

  /* Read on mount AND stay live (mirror PriceLadderTab) — a stale snapshot would
     clobber rows written by another tab/surface/the worker on the next edit. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setRules(getNotificationRules());
    onChange();
    window.addEventListener("br-notification-rules-changed", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("br-notification-rules-changed", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const update = (id: string, patch: Partial<NotificationRule>) => {
    const next = rules.map((r) => (r.id === id ? { ...r, ...patch } : r));
    setRules(next);
    saveNotificationRules(next);
  };

  const updateChannel = (id: string, channel: keyof NotificationRule["channels"], on: boolean) => {
    const r = rules.find((x) => x.id === id);
    if (!r) return;
    update(id, { channels: { ...r.channels, [channel]: on } });
  };

  const add = () => {
    const id = `evt-${Math.random().toString(36).slice(2, 6)}`;
    const newRule: NotificationRule = {
      id,
      event: "New event",
      description: "",
      severity: "Routine",
      channels: { inApp: true, push: false, email: false, whatsapp: false },
      active: true,
    };
    const next = [...rules, newRule];
    setRules(next);
    saveNotificationRules(next);
    setEditingId(id);
  };

  const remove = (id: string) => {
    confirmDialog({
      title: "Delete this rule?",
      tone: "red",
      confirmLabel: "Delete",
      onConfirm: () => {
        const next = rules.filter((r) => r.id !== id);
        setRules(next);
        saveNotificationRules(next);
      },
    });
  };

  const handleReset = () => {
    confirmDialog({
      title: "Reset all notification rules to defaults?",
      confirmLabel: "Reset",
      onConfirm: () => {
        resetNotificationRules();
        setRules(getNotificationRules());
        toast.show("Notification rules reset", "info");
      },
    });
  };

  return (
    <div className="p-6">
      <div className="text-[16px] font-semibold text-gray-900">Notification Rules</div>
      <div className="text-[12px] text-gray-500 mt-1">
        Operations-level event catalogue. What fires + at what severity + which channels. Per-user
        channel preferences (browser push, email digest, WhatsApp opt-in) live in Account → Notifications.
      </div>

      <div className="mt-3 border border-amber-200 bg-amber-50 rounded px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
        <strong>Partially wired.</strong> A notification publisher
        (<code className="text-[10px] bg-amber-100 px-1 rounded">publishNotification</code>) now reads these rules — today it fires from
        the WO dispatch path when an approval rule matches (event:
        &ldquo;Approval request waiting&rdquo;). In-app channel queues to
        <code className="text-[10px] bg-amber-100 px-1 rounded">sprks.notification-queue.v1</code>; push / email / WhatsApp log a
        &ldquo;would dispatch&rdquo; intent until those transports land. Toggling
        a rule&apos;s <code className="text-[10px] bg-amber-100 px-1 rounded">active</code> or channels takes effect on the next dispatch.
        Wiring more call sites (WO overdue, lost-stone, etc.) is a per-event
        follow-up.
      </div>

      <div className="flex items-center justify-between mt-4 mb-3">
        <div className="text-[11px] text-gray-500 tabular-nums">
          {rules.filter((r) => r.active).length} active · {rules.length} total
        </div>
        <div className="flex gap-1.5">
          <button onClick={handleReset} className="px-2.5 py-1 text-[12px] border border-gray-300 rounded hover:bg-gray-50 text-gray-600">Reset</button>
          <button onClick={add} className="px-2.5 py-1 text-[12px] border border-gray-700 bg-gray-900 text-white rounded hover:bg-gray-800">+ Add event</button>
        </div>
      </div>

      <div className="border border-gray-200 rounded overflow-hidden">
        <table className="w-full text-[12px] tabular-nums">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr className="text-left text-[10px] uppercase tracking-wide text-gray-500">
              <th className="px-3 py-2 font-normal">Event</th>
              <th className="px-3 py-2 font-normal">Severity</th>
              <th className="px-3 py-2 font-normal">Channels</th>
              <th className="px-3 py-2 font-normal text-center">Active</th>
              <th className="px-3 py-2 font-normal w-[80px]" />
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => {
              const isEditing = editingId === r.id;
              return (
                <Fragment key={r.id}>
                  <tr className={`border-b border-gray-100 ${r.active ? "" : "opacity-50"}`}>
                    <td className="px-3 py-2">
                      {isEditing ? (
                        <input value={r.event} onChange={(e) => update(r.id, { event: e.target.value })} className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded" />
                      ) : (
                        <div>
                          <div className="text-gray-800 font-medium">{r.event}</div>
                          <div className="text-[10px] text-gray-500 mt-0.5">{r.description}</div>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {isEditing ? (
                        <select value={r.severity} onChange={(e) => update(r.id, { severity: e.target.value as NotificationSeverity })} className="px-1.5 py-0.5 text-[12px] border border-gray-300 rounded">
                          {SEVERITIES.map((s) => <option key={s}>{s}</option>)}
                        </select>
                      ) : (
                        <SeverityChip s={r.severity} />
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1 flex-wrap">
                        {CHANNELS.map((c) => {
                          const on = r.channels[c.key];
                          return (
                            <button
                              key={c.key}
                              onClick={() => updateChannel(r.id, c.key, !on)}
                              className={`text-[10px] px-1.5 py-0.5 rounded border tabular-nums ${on ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-gray-200 bg-gray-50 text-gray-400"}`}
                            >
                              {c.label}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input type="checkbox" checked={r.active} onChange={() => update(r.id, { active: !r.active })} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button onClick={() => setEditingId(isEditing ? null : r.id)} className="px-1.5 py-0.5 text-[11px] border border-gray-300 rounded hover:bg-gray-50 mr-1">{isEditing ? "Done" : "Edit"}</button>
                      <button onClick={() => remove(r.id)} className="px-1.5 py-0.5 text-[11px] border border-red-200 text-red-600 rounded hover:bg-red-50">Del</button>
                    </td>
                  </tr>
                  {isEditing && (
                    <tr className="border-b border-gray-200 bg-gray-50/40">
                      <td colSpan={5} className="px-3 py-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                          <div className="col-span-1 sm:col-span-2 md:col-span-2">
                            <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">Description</div>
                            <input value={r.description} onChange={(e) => update(r.id, { description: e.target.value })} className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded" />
                          </div>
                          <div>
                            <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">Lead hours</div>
                            <NumberField kind="plain" decimals={0} value={r.leadHours ?? 0} onChange={(n) => update(r.id, { leadHours: n ?? 0 })} className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded text-right" />
                          </div>
                          <div className="col-span-1 sm:col-span-2 md:col-span-3">
                            <label className="flex items-center gap-2 text-[12px] text-gray-700 cursor-pointer">
                              <input type="checkbox" checked={r.daily ?? false} onChange={(e) => update(r.id, { daily: e.target.checked })} />
                              Re-fire daily after the trigger
                            </label>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SeverityChip({ s }: { s: NotificationSeverity }) {
  const cls = s === "Urgent" ? "border-red-200 bg-red-50 text-red-700" : s === "Attention" ? "border-amber-200 bg-amber-50 text-amber-700" : "border-gray-200 bg-gray-50 text-gray-600";
  return <span className={`inline-block text-[11px] px-1.5 py-0.5 rounded border ${cls}`}>{s}</span>;
}
