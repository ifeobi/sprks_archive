"use client";

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import {
  WORKFLOW_TEMPLATES,
  QC_CHECKLIST_DEFAULTS,
  type QcCheckDef,
} from "@/data/jewels-settings";

export function JewelsQc() {
  const toast = useToast();

  /* ─── CRUD shared state ─── */
  const [showAddForm, setShowAddForm] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  /* ─── QC Checklists CRUD ─── */
  const [customChecks, setCustomChecks] = useState<QcCheckDef[]>([]);
  const [newCheckLabel, setNewCheckLabel] = useState("");
  const [newCheckDesc, setNewCheckDesc] = useState("");
  const allChecks = [...QC_CHECKLIST_DEFAULTS, ...customChecks];
  const standardCheckIds = new Set(QC_CHECKLIST_DEFAULTS.map((c) => c.id));
  const addCheck = () => {
    const label = newCheckLabel.trim();
    if (!label) return;
    const id = "custom-" + label.toLowerCase().replace(/\s+/g, "-");
    setCustomChecks((prev) => [...prev, { id, label, description: newCheckDesc.trim() || label, appliesTo: [], required: false }]);
    toast.show(`Added ${label}`);
    setNewCheckLabel(""); setNewCheckDesc(""); setShowAddForm(null);
  };
  const deleteCheck = (id: string) => {
    setCustomChecks((prev) => prev.filter((c) => c.id !== id));
    toast.show("Check deleted");
    setConfirmDelete(null);
  };

  /* Workflow name lookup for appliesTo badges */
  const allWorkflows = WORKFLOW_TEMPLATES;

  return (
    <div className="max-w-3xl space-y-3">
      <div className="flex items-start gap-2 mb-3">
        <div className="flex-1 text-[11px] text-gray-500 leading-relaxed">
          Default quality control checks applied per workflow. Required checks must pass before QC can be signed off. Optional checks are informational.
        </div>
        {showAddForm !== "qc" && <button onClick={() => setShowAddForm("qc")} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500 shrink-0">+ Add</button>}
      </div>
      <div className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100 overflow-hidden">
        {allChecks.map((check) => {
          const isCustom = !standardCheckIds.has(check.id);
          return (
            <div key={check.id} className="group flex items-start gap-3 px-4 py-2.5">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-gray-900">{check.label}</span>
                  <span className={"text-[9px] font-medium px-1.5 py-0.5 rounded " + (check.required ? "bg-red-50 text-red-600" : "bg-gray-100 text-gray-500")}>
                    {check.required ? "Required" : "Optional"}
                  </span>
                  {isCustom && <span className="text-[8px] bg-blue-50 text-blue-500 px-1.5 py-0 rounded font-medium">custom</span>}
                </div>
                <div className="text-[11px] text-gray-500 mt-0.5">{check.description}</div>
                {check.appliesTo.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {check.appliesTo.map((wfId) => {
                      const wf = allWorkflows.find((w) => w.id === wfId);
                      return <span key={wfId} className="text-[9px] px-1.5 py-0.5 rounded bg-gray-50 text-gray-500 border border-gray-100">{wf?.name || wfId}</span>;
                    })}
                  </div>
                )}
              </div>
              {/* Hover action buttons */}
              <div className="flex items-center gap-1 shrink-0 mt-0.5">
                <button onClick={() => toast.show(`Edit ${check.label}`)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500">Edit</button>
                {check.required ? (
                  <button onClick={() => toast.show(`Toggle ${check.label}: optional`)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Off</button>
                ) : (
                  <button onClick={() => toast.show(`Toggle ${check.label}: required`)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-emerald-200 hover:bg-emerald-50 text-emerald-600">On</button>
                )}
                {isCustom && confirmDelete !== check.id && (
                  <button onClick={() => setConfirmDelete(check.id)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Delete</button>
                )}
                {isCustom && confirmDelete === check.id && (
                  <span className="flex items-center gap-1.5 text-[10px] shrink-0">
                    <span className="text-red-500">Delete?</span>
                    <button onClick={() => deleteCheck(check.id)} className="text-red-600 font-semibold hover:underline">Yes</button>
                    <button onClick={() => setConfirmDelete(null)} className="text-gray-400 hover:text-gray-600">No</button>
                  </span>
                )}
              </div>
            </div>
          );
        })}
        {/* Add QC check form */}
        {showAddForm === "qc" && (
          <div className="px-4 py-3 bg-blue-50/30 border-t border-blue-100">
            <div className="flex items-center gap-2">
              <input autoFocus placeholder="Check label" value={newCheckLabel} onChange={(e) => setNewCheckLabel(e.target.value)} className="flex-1 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
              <button onClick={addCheck} disabled={!newCheckLabel.trim()} className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
              <button onClick={() => { setShowAddForm(null); setNewCheckLabel(""); setNewCheckDesc(""); }} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
            </div>
            <input placeholder="Description (optional)" value={newCheckDesc} onChange={(e) => setNewCheckDesc(e.target.value)} className="w-full mt-1.5 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
          </div>
        )}
      </div>
    </div>
  );
}
