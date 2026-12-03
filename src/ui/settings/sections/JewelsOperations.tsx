"use client";

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import {
  OPERATION_REGISTRY,
  ASSIGNEES,
  type OperationDef,
} from "@/data/jewels-settings";
import { PhaseBBanner } from "./PhaseBBanner";

/* Lane color lookup — matches laneVars() in Production.tsx */
const LANE_COLORS: Record<string, { bg: string; text: string }> = {
  DSG:  { bg: "#EEF2FF", text: "#4338ca" },
  PTBC: { bg: "#FEF3C7", text: "#92400e" },
  BNH:  { bg: "#CCFBF1", text: "#0f766e" },
  QBD:  { bg: "#ECFDF5", text: "#047857" },
};

const LANE_LABELS: Record<string, string> = {
  DSG: "Design", PTBC: "Print/Tree/Cast", BNH: "Bench", QBD: "QC/Bill/Deliver",
};

export function JewelsOperations() {
  const toast = useToast();

  /* ─── CRUD shared state ─── */
  const [showAddForm, setShowAddForm] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  /* ─── Operations CRUD ─── */
  const [customOps, setCustomOps] = useState<OperationDef[]>([]);
  const [newOpCode, setNewOpCode] = useState("");
  const [newOpLabel, setNewOpLabel] = useState("");
  const [newOpLane, setNewOpLane] = useState("DSG");
  const [newOpDur, setNewOpDur] = useState("1h");
  const allOps = [...OPERATION_REGISTRY, ...customOps];
  const standardOpCodes = new Set(OPERATION_REGISTRY.map((o) => o.code));
  const addOp = () => {
    const code = newOpCode.trim().toUpperCase();
    const label = newOpLabel.trim();
    if (!code || !label) return;
    if (allOps.some((o) => o.code === code)) { toast.show(`${code} already exists`, "error"); return; }
    setCustomOps((prev) => [...prev, { code, label, lane: newOpLane as "DSG" | "PTBC" | "BNH" | "QBD", defaultDur: newOpDur, defaultAssignee: null, billable: false, rate: 0, rateUnit: "hour" as const }]);
    setNewOpCode(""); setNewOpLabel(""); setNewOpLane("DSG"); setNewOpDur("1h"); setShowAddForm(null);
  };
  const deleteOp = (code: string) => {
    setCustomOps((prev) => prev.filter((o) => o.code !== code));
    setConfirmDelete(null);
  };

  return (
    <div className="max-w-4xl space-y-3">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Reference list of operation codes used across workflow templates. Each operation belongs to a kanban lane and has a default duration, assignee, and billing setting.
      </div>
      <PhaseBBanner reason="This registry is read-only for now — the billable, rate and per-operation edits here aren't wired to the workflow templates or production costing yet, and added/removed operations aren't saved on reload. Editable operations land in a later production pass." />
      {(["DSG", "PTBC", "BNH", "QBD"] as const).map((lane) => {
        const ops = allOps.filter((o) => o.lane === lane);
        const lc = LANE_COLORS[lane] || { bg: "#f3f4f6", text: "#374151" };
        return (
          <div key={lane} className="space-y-1">
            <div className="flex items-center gap-2 mt-3 mb-1">
              <span className="text-[10px] font-bold px-2 py-0.5 rounded" style={{ background: lc.bg, color: lc.text }}>{lane}</span>
              <span className="text-[11px] font-medium text-gray-600">{LANE_LABELS[lane]}</span>
              <span className="text-[10px] text-gray-400">{ops.length} ops</span>
              <div className="flex-1" />
              {showAddForm !== `op-${lane}` && (
                <button onClick={() => { setNewOpLane(lane); setShowAddForm(`op-${lane}`); }} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500">+ Add</button>
              )}
            </div>
            <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
              <table className="w-full" style={{ borderCollapse: "collapse" }}>
                <thead>
                  <tr className="bg-gray-50 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
                    <th className="px-3 py-1.5 text-left">Code</th>
                    <th className="px-3 py-1.5 text-left">Label</th>
                    <th className="px-3 py-1.5 text-right">Duration</th>
                    <th className="px-3 py-1.5 text-left">Assignee</th>
                    <th className="px-3 py-1.5 text-center">Billable</th>
                    <th className="px-3 py-1.5 text-right">Rate</th>
                    <th className="px-3 py-1.5 w-24"></th>
                  </tr>
                </thead>
                <tbody>
                  {ops.map((op) => {
                    const isCustom = !standardOpCodes.has(op.code);
                    return (
                      <tr key={op.code} className="group text-[11px] border-t border-gray-100 hover:bg-gray-50/60" style={{ height: 34 }}>
                        <td className="px-3 font-mono text-[10px] text-gray-500">{op.code}</td>
                        <td className="px-3 font-medium text-gray-800">
                          {op.label}
                          {isCustom && <span className="text-[8px] bg-blue-50 text-blue-500 px-1.5 py-0 rounded font-medium ml-2">custom</span>}
                        </td>
                        <td className="px-3 text-right tabular-nums text-gray-600">{op.defaultDur}</td>
                        <td className="px-3 text-gray-500">{op.defaultAssignee ? `${op.defaultAssignee} (${ASSIGNEES[op.defaultAssignee] || "\u2014"})` : "\u2014"}</td>
                        <td className="px-3 text-center"><Toggle value={op.billable} readOnly small /></td>
                        <td className="px-3 text-right tabular-nums font-medium">{op.rate > 0 ? `\u20AC${op.rate}` : "\u2014"}</td>
                        <td className="px-3">
                          <div className="flex items-center justify-end gap-1">
                            {isCustom && confirmDelete !== op.code && (
                              <button onClick={() => setConfirmDelete(op.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Delete</button>
                            )}
                            {isCustom && confirmDelete === op.code && (
                              <span className="flex items-center gap-1 text-[10px]">
                                <button onClick={() => deleteOp(op.code)} className="text-red-600 font-semibold hover:underline">Del</button>
                                <button onClick={() => setConfirmDelete(null)} className="text-gray-400">No</button>
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {/* Add op form -- scoped to this lane */}
              {showAddForm === `op-${lane}` && (
                <div className="px-4 py-3 bg-blue-50/30 border-t border-blue-100">
                  <div className="flex items-center gap-2">
                    <input autoFocus placeholder="Code" value={newOpCode} onChange={(e) => setNewOpCode(e.target.value.toUpperCase())} className="w-16 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none font-mono" />
                    <input placeholder="Label" value={newOpLabel} onChange={(e) => setNewOpLabel(e.target.value)} className="flex-1 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
                    <input placeholder="Duration" value={newOpDur} onChange={(e) => setNewOpDur(e.target.value)} className="w-16 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
                    <button onClick={() => { setNewOpLane(lane); addOp(); }} disabled={!newOpCode.trim() || !newOpLabel.trim()} className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
                    <button onClick={() => { setShowAddForm(null); setNewOpCode(""); setNewOpLabel(""); }} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ─── Helpers ─── */

function Toggle({
  value,
  onChange,
  small = false,
  readOnly = false,
}: {
  value: boolean;
  onChange?: () => void;
  small?: boolean;
  readOnly?: boolean;
}) {
  const track =
    "shrink-0 rounded-full transition-colors relative " +
    (small ? "w-7 h-3.5 " : "w-8 h-[18px] ") +
    (value ? "bg-emerald-500" : "bg-gray-200");
  const knob = (
    <span
      className={
        "absolute rounded-full bg-white shadow-sm transition-all " +
        (small
          ? "w-2.5 h-2.5 top-[2px] " + (value ? "left-[14px]" : "left-[2px]")
          : "w-3.5 h-3.5 top-[2px] " + (value ? "left-[16px]" : "left-[2px]"))
      }
    />
  );
  /* Read-only: render a non-interactive indicator (not a button that looks
     clickable but can't flip — the placebo we're removing). */
  if (readOnly) {
    return (
      <span className={track + " inline-block align-middle opacity-70 cursor-default"} aria-readonly="true">
        {knob}
      </span>
    );
  }
  return (
    <button onClick={onChange} className={track}>
      {knob}
    </button>
  );
}
