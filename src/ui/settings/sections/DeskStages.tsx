"use client";

import { useState } from "react";
import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";

/* ─── Types ─── */

type PipelineStage = {
  id: string;
  label: string;
  color: PillTone;
  gate: string | null;
  isSystem: boolean;
};

const SEED_STAGES: PipelineStage[] = [
  { id: "new", label: "New", color: "blue", gate: null, isSystem: true },
  { id: "quoted", label: "Quoted", color: "blue", gate: "Attach a value estimate or linked stone", isSystem: true },
  { id: "confirmed", label: "Confirmed", color: "green", gate: "Client confirmation (message or deposit)", isSystem: true },
  { id: "production", label: "In Production", color: "orange", gate: "Link or create a Work Order", isSystem: false },
  { id: "ready", label: "Ready", color: "green", gate: "WO completed or QC passed", isSystem: false },
  { id: "ship", label: "Shipped", color: "gray", gate: "Shipping slip created", isSystem: true },
];

/* ─── Component ─── */

export function DeskStages() {
  const toast = useToast();
  const [stages, setStages] = useState<PipelineStage[]>(SEED_STAGES);

  /* Add stage form */
  const [showAddStage, setShowAddStage] = useState(false);
  const [newStageId, setNewStageId] = useState("");
  const [newStageLabel, setNewStageLabel] = useState("");
  const [newStageGate, setNewStageGate] = useState("");

  const addStage = () => {
    if (!newStageId.trim() || !newStageLabel.trim()) return;
    setStages((prev) => [
      ...prev.slice(0, -1),
      { id: newStageId.toLowerCase().replace(/\s+/g, "_"), label: newStageLabel, color: "blue", gate: newStageGate || null, isSystem: false },
      prev[prev.length - 1],
    ]);
    toast.show(`Added stage "${newStageLabel}" before Shipped`);
    setNewStageId("");
    setNewStageLabel("");
    setNewStageGate("");
    setShowAddStage(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 mb-1">
        <div className="text-[11px] text-gray-500 leading-relaxed flex-1">
          Inquiry progression from intake to shipping. Stages are ordered — an inquiry moves left→right.
          Gate hints remind users what should exist before advancing.
        </div>
        <button
          onClick={() => setShowAddStage(true)}
          className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500"
        >
          + Add Stage
        </button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {/* Header row */}
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
          <span className="w-6 text-center">#</span>
          <span className="w-20 ml-2">ID</span>
          <span className="flex-1 ml-2">Label</span>
          <span className="w-[220px] ml-2">Gate Hint</span>
          <span className="w-16 text-center">Type</span>
        </div>
        {stages.map((s, i) => (
          <div
            key={s.id}
            className="group flex items-center px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50"
          >
            <span className="w-6 text-center text-[10px] text-gray-400 tabular-nums">{i + 1}</span>
            <span className="w-20 ml-2 font-mono text-[10px] text-gray-500">{s.id}</span>
            <span className="flex-1 ml-2 flex items-center gap-2">
              <Pill t={s.color}>{s.label}</Pill>
            </span>
            <span className="w-[220px] ml-2 text-[10px] text-gray-500 truncate">
              {s.gate || <span className="text-gray-300 italic">No gate</span>}
            </span>
            <span className="w-16 text-center">
              {s.isSystem ? (
                <span className="text-[9px] text-gray-400">System</span>
              ) : (
                <span className="text-[9px] text-blue-500">Custom</span>
              )}
            </span>
            <span className="w-[80px] flex items-center gap-1 justify-end shrink-0">
              <button
                onClick={() => toast.show(`Edit stage "${s.label}"`)}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
              {!s.isSystem && (
                <button
                  onClick={() => {
                    setStages((prev) => prev.filter((st) => st.id !== s.id));
                    toast.show(`Removed stage "${s.label}"`);
                  }}
                  className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500"
                >
                  Delete
                </button>
              )}
            </span>
          </div>
        ))}
      </div>

      {showAddStage && (
        <div className="bg-white border border-gray-200 rounded-lg px-4 py-3 space-y-2">
          <div className="flex items-center gap-2">
            <input
              autoFocus
              placeholder="Stage ID (e.g. review)"
              value={newStageId}
              onChange={(e) => setNewStageId(e.target.value)}
              className="w-32 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none font-mono"
            />
            <input
              placeholder="Display label (e.g. Under Review)"
              value={newStageLabel}
              onChange={(e) => setNewStageLabel(e.target.value)}
              className="flex-1 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none"
            />
          </div>
          <input
            placeholder="Gate hint — what should exist before advancing? (optional)"
            value={newStageGate}
            onChange={(e) => setNewStageGate(e.target.value)}
            className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none"
          />
          <div className="flex items-center gap-2">
            <button
              onClick={addStage}
              disabled={!newStageId.trim() || !newStageLabel.trim()}
              className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40"
            >
              Add before Shipped
            </button>
            <button
              onClick={() => { setShowAddStage(false); setNewStageId(""); setNewStageLabel(""); setNewStageGate(""); }}
              className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="text-[10px] text-gray-400 leading-relaxed">
        System stages (New, Quoted, Confirmed, Shipped) cannot be removed. Custom stages are inserted
        between Confirmed and Shipped. The pipeline board and deal detail view update automatically.
      </div>
    </div>
  );
}
