"use client";

import { Fragment, useEffect, useState } from "react";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import {
  getAiCaptureRules,
  saveAiCaptureRules,
  resetAiCaptureRules,
  type AiCaptureRule,
  type CaptureTrust,
} from "@/data/ai-capture-rules";

const TRUST_LEVELS: { key: CaptureTrust; label: string; blurb: string }[] = [
  { key: "silent", label: "Silent", blurb: "Auto-applied; logged in audit trail" },
  { key: "suggest-first", label: "Suggest", blurb: "Operator confirms before applying" },
  { key: "off", label: "Off", blurb: "AI captures don't fire this action" },
];

export function AiCaptureRulesTab() {
  const toast = useToast();
  const [rules, setRules] = useState<AiCaptureRule[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);

  /* Read on mount AND stay live (mirror PriceLadderTab) — a stale snapshot would
     clobber rows written by another tab/surface/the worker on the next edit. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setRules(getAiCaptureRules());
    onChange();
    window.addEventListener("br-ai-capture-rules-changed", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("br-ai-capture-rules-changed", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const update = (id: string, patch: Partial<AiCaptureRule>) => {
    const next = rules.map((r) => (r.id === id ? { ...r, ...patch } : r));
    setRules(next);
    saveAiCaptureRules(next);
  };

  const add = () => {
    const id = `cap-${Math.random().toString(36).slice(2, 6)}`;
    const newRule: AiCaptureRule = {
      id,
      action: "New action",
      description: "",
      trust: "suggest-first",
      undoBadge: false,
      auditLog: true,
      active: true,
    };
    const next = [...rules, newRule];
    setRules(next);
    saveAiCaptureRules(next);
    setEditingId(id);
  };

  const remove = (id: string) => {
    confirmDialog({
      title: "Delete this rule?",
      body: "Audit trail entries are preserved.",
      tone: "red",
      confirmLabel: "Delete",
      onConfirm: () => {
        const next = rules.filter((r) => r.id !== id);
        setRules(next);
        saveAiCaptureRules(next);
      },
    });
  };

  const handleReset = () => {
    confirmDialog({
      title: "Reset all AI capture rules to defaults?",
      confirmLabel: "Reset",
      onConfirm: () => {
        resetAiCaptureRules();
        setRules(getAiCaptureRules());
        toast.show("AI capture rules reset", "info");
      },
    });
  };

  return (
    <div className="p-6">
      <div className="text-[16px] font-semibold text-gray-900">AI Capture Rules</div>
      <div className="text-[12px] text-gray-500 mt-1">
        Per-action trust defaults for the Inbox AI. Silent actions auto-apply with an audit log
        entry. Suggest-first actions wait for operator approval. Per-contact overrides live on the
        contact card's Service Workspace tab.
      </div>

      <div className="mt-3 border border-amber-200 bg-amber-50 rounded px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
        <strong>Partially wired.</strong> The <code className="text-[10px] bg-amber-100 px-1 rounded">State advance</code> rule is consumed
        by the Inquiries AI watcher today — flipping it to <code className="text-[10px] bg-amber-100 px-1 rounded">Off</code> stops fabricated
        inquiries from being created. Other actions (Cert attach, Message-as-note,
        Weight capture, etc.) save correctly but their parsers don&apos;t read
        the trust level yet — they all default to <code className="text-[10px] bg-amber-100 px-1 rounded">suggest-first</code>. The shared
        consumer helper (<code className="text-[10px] bg-amber-100 px-1 rounded">resolveCaptureTrust</code>) is in place; wiring the
        remaining parsers is a per-parser follow-up.
      </div>

      <div className="flex items-center justify-between mt-4 mb-3">
        <div className="text-[11px] text-gray-500 tabular-nums">
          {rules.filter((r) => r.active).length} active · {rules.length} total
        </div>
        <div className="flex gap-1.5">
          <button onClick={handleReset} className="px-2.5 py-1 text-[12px] border border-gray-300 rounded hover:bg-gray-50 text-gray-600">Reset</button>
          <button onClick={add} className="px-2.5 py-1 text-[12px] border border-gray-700 bg-gray-900 text-white rounded hover:bg-gray-800">+ Add action</button>
        </div>
      </div>

      <div className="border border-gray-200 rounded overflow-hidden">
        <table className="w-full text-[12px] tabular-nums">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr className="text-left text-[10px] uppercase tracking-wide text-gray-500">
              <th className="px-3 py-2 font-normal">Action</th>
              <th className="px-3 py-2 font-normal">Trust</th>
              <th className="px-3 py-2 font-normal text-center">Undo badge</th>
              <th className="px-3 py-2 font-normal text-center">Audit log</th>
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
                        <input value={r.action} onChange={(e) => update(r.id, { action: e.target.value })} className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded" />
                      ) : (
                        <div>
                          <div className="text-gray-800 font-medium">{r.action}</div>
                          <div className="text-[10px] text-gray-500 mt-0.5">{r.description}</div>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1">
                        {TRUST_LEVELS.map((t) => (
                          <button
                            key={t.key}
                            onClick={() => update(r.id, { trust: t.key })}
                            className={`text-[10px] px-1.5 py-0.5 rounded border ${r.trust === t.key ? "border-gray-700 bg-gray-100 text-gray-800" : "border-gray-200 bg-gray-50 text-gray-500 hover:bg-gray-100"}`}
                            title={t.blurb}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input type="checkbox" checked={r.undoBadge} onChange={() => update(r.id, { undoBadge: !r.undoBadge })} />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input type="checkbox" checked={r.auditLog} onChange={() => update(r.id, { auditLog: !r.auditLog })} />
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
                      <td colSpan={6} className="px-3 py-2">
                        <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">Description</div>
                        <input value={r.description} onChange={(e) => update(r.id, { description: e.target.value })} className="w-full px-1.5 py-0.5 text-[12px] border border-gray-300 rounded" />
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
