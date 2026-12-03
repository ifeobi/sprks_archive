"use client";

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import {
  WORKFLOW_TEMPLATES,
  OPERATION_REGISTRY,
  type WorkflowTemplate,
} from "@/data/jewels-settings";
import { PhaseBBanner } from "./PhaseBBanner";

/* Lane color lookup — matches laneVars() in Production.tsx */
const LANE_COLORS: Record<string, { bg: string; text: string }> = {
  DSG:  { bg: "#EEF2FF", text: "#4338ca" },
  PTBC: { bg: "#FEF3C7", text: "#92400e" },
  BNH:  { bg: "#CCFBF1", text: "#0f766e" },
  QBD:  { bg: "#ECFDF5", text: "#047857" },
};

export function JewelsWorkflows() {
  const [expandedWf, setExpandedWf] = useState<string | null>(null);
  const toast = useToast();

  /* ─── CRUD shared state ─── */
  const [showAddForm, setShowAddForm] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  /* ─── Workflows CRUD ─── */
  const [customWorkflows, setCustomWorkflows] = useState<WorkflowTemplate[]>([]);
  const [newWfName, setNewWfName] = useState("");
  const [newWfDesc, setNewWfDesc] = useState("");
  const allWorkflows = [...WORKFLOW_TEMPLATES, ...customWorkflows];
  const standardWfIds = new Set(WORKFLOW_TEMPLATES.map((w) => w.id));
  const addWorkflow = () => {
    const name = newWfName.trim();
    if (!name) return;
    const id = "custom-" + name.toLowerCase().replace(/\s+/g, "-");
    setCustomWorkflows((prev) => [...prev, { id, name, description: newWfDesc.trim() || name, opCodes: [], isActive: true }]);
    setNewWfName(""); setNewWfDesc(""); setShowAddForm(null);
  };
  const deleteWorkflow = (id: string) => {
    setCustomWorkflows((prev) => prev.filter((w) => w.id !== id));
    setConfirmDelete(null);
  };

  return (
    <div className="max-w-3xl space-y-3">
      <div className="flex items-center gap-2 mb-3">
        <div className="text-[11px] text-gray-500 leading-relaxed">
          Reference list of operation sequences for each type of production job.
        </div>
        <div className="flex-1" />
        {showAddForm !== "workflow" && <button onClick={() => setShowAddForm("workflow")} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500">+ Add</button>}
      </div>
      <PhaseBBanner reason="These templates aren't wired to the New Work Order picker yet (production derives its steps from the job type), and edits — activate/deactivate, rename, added/removed templates — are a working draft that isn't saved on reload. Editable, board-driving templates land in a later production pass." />
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[10px] text-gray-400">
          {allWorkflows.filter((w) => w.isActive).length} active of{" "}
          {allWorkflows.length}
        </span>
      </div>
      <div className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100 overflow-hidden">
        {allWorkflows.map((wf) => {
          const isCustom = !standardWfIds.has(wf.id);
          return (
            <div key={wf.id} className="group">
              <WorkflowRow
                wf={wf}
                expanded={expandedWf === wf.id}
                isCustom={isCustom}
                onToggleExpand={() =>
                  setExpandedWf(expandedWf === wf.id ? null : wf.id)
                }
                onToggleActive={() =>
                  toast.show("Activating/deactivating templates isn't wired yet — production reads its steps from the job type. Editable templates ship in a later pass.", "info")
                }
                onEdit={() => toast.show("Editing workflow templates ships in a later production pass.", "info")}
                onDelete={isCustom ? (confirmDelete === wf.id ? () => deleteWorkflow(wf.id) : () => setConfirmDelete(wf.id)) : undefined}
                confirmingDelete={confirmDelete === wf.id}
                onCancelDelete={() => setConfirmDelete(null)}
              />
            </div>
          );
        })}
        {/* Add workflow form */}
        {showAddForm === "workflow" && (
          <div className="px-4 py-3 bg-blue-50/30 border-t border-blue-100">
            <div className="flex items-center gap-2">
              <input autoFocus placeholder="Workflow name" value={newWfName} onChange={(e) => setNewWfName(e.target.value)} className="flex-1 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
              <button onClick={addWorkflow} disabled={!newWfName.trim()} className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
              <button onClick={() => { setShowAddForm(null); setNewWfName(""); setNewWfDesc(""); }} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
            </div>
            <input placeholder="Description (optional)" value={newWfDesc} onChange={(e) => setNewWfDesc(e.target.value)} className="w-full mt-1.5 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── Sub-components ─── */

function WorkflowRow({
  wf,
  expanded,
  isCustom,
  onToggleExpand,
  onToggleActive,
  onEdit,
  onDelete,
  confirmingDelete,
  onCancelDelete,
}: {
  wf: WorkflowTemplate;
  expanded: boolean;
  isCustom: boolean;
  onToggleExpand: () => void;
  onToggleActive: () => void;
  onEdit: () => void;
  onDelete?: () => void;
  confirmingDelete?: boolean;
  onCancelDelete?: () => void;
}) {
  return (
    <div>
      <div className="flex items-center gap-3 px-4 py-2.5">
        <button
          onClick={onToggleExpand}
          className="flex-1 min-w-0 text-left"
        >
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-semibold text-gray-900">
              {wf.name}
            </span>
            <span className="text-[9px] text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded">
              {wf.opCodes.length} ops
            </span>
            {!wf.isActive && (
              <span className="text-[9px] text-gray-400">inactive</span>
            )}
            {isCustom && <span className="text-[8px] bg-blue-50 text-blue-500 px-1.5 py-0 rounded font-medium">custom</span>}
          </div>
          <div className="text-[11px] text-gray-500 mt-0.5">
            {wf.description}
          </div>
        </button>
        {/* Hover action buttons */}
        <div className="flex items-center gap-1 shrink-0">
          <button onClick={(e) => { e.stopPropagation(); onEdit(); }} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500">Edit</button>
          {wf.isActive ? (
            <button onClick={(e) => { e.stopPropagation(); onToggleActive(); }} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Off</button>
          ) : (
            <button onClick={(e) => { e.stopPropagation(); onToggleActive(); }} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-emerald-200 hover:bg-emerald-50 text-emerald-600">On</button>
          )}
          {isCustom && !confirmingDelete && (
            <button onClick={(e) => { e.stopPropagation(); onDelete?.(); }} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Delete</button>
          )}
          {isCustom && confirmingDelete && (
            <span className="flex items-center gap-1.5 text-[10px]">
              <span className="text-red-500">Delete?</span>
              <button onClick={(e) => { e.stopPropagation(); onDelete?.(); }} className="text-red-600 font-semibold hover:underline">Yes</button>
              <button onClick={(e) => { e.stopPropagation(); onCancelDelete?.(); }} className="text-gray-400 hover:text-gray-600">No</button>
            </span>
          )}
        </div>
        <button
          onClick={onToggleExpand}
          aria-label={expanded ? "Collapse" : "Expand"}
          className="text-gray-300 hover:text-gray-500 shrink-0"
        >
          <svg
            width="10"
            height="10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className={
              "transition-transform " + (expanded ? "" : "rotate-[-90deg]")
            }
            viewBox="0 0 10 10"
          >
            <path d="M2.5 3.5L5 6l2.5-2.5" />
          </svg>
        </button>
      </div>
      {expanded && (
        <div className="px-4 pb-3 pt-1 border-t border-gray-50">
          <div className="flex flex-wrap gap-1">
            {wf.opCodes.map((code, i) => {
              const op = OPERATION_REGISTRY.find((o) => o.code === code);
              const lc = LANE_COLORS[op?.lane || ""] || {
                bg: "#f3f4f6",
                text: "#374151",
              };
              return (
                <div key={i} className="flex items-center gap-0.5">
                  <span
                    className="text-[9px] font-mono px-1.5 py-0.5 rounded"
                    style={{ background: lc.bg, color: lc.text }}
                  >
                    {code}
                  </span>
                  {i < wf.opCodes.length - 1 && (
                    <span className="text-[9px] text-gray-300">{"\u2192"}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
