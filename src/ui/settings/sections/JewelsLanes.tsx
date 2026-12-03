"use client";

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import { PhaseBBanner } from "./PhaseBBanner";
import {
  OPERATION_REGISTRY,
  LANE_PRESETS,
  LANE_COLOR_PALETTE,
  MAX_LANES,
  type LaneDef,
} from "@/data/jewels-settings";

export function JewelsLanes() {
  const toast = useToast();

  /* ─── Lane CRUD state ─── */
  const [lanes, setLanes] = useState<LaneDef[]>(() => [...LANE_PRESETS[4].lanes]);
  const [opToLane, setOpToLane] = useState<Record<string, string>>(() => ({ ...LANE_PRESETS[4].opToLane }));
  const [activeLanePreset, setActiveLanePreset] = useState<number>(4);
  const [editingLane, setEditingLane] = useState<string | null>(null);
  const [editLaneName, setEditLaneName] = useState("");
  const [editLaneCode, setEditLaneCode] = useState("");
  const [expandedLane, setExpandedLane] = useState<string | null>(null);
  const [showAddLane, setShowAddLane] = useState(false);
  const [newLaneName, setNewLaneName] = useState("");
  const [newLaneCode, setNewLaneCode] = useState("");
  const [confirmDeleteLane, setConfirmDeleteLane] = useState<string | null>(null);

  const applyPreset = (n: number) => {
    const preset = LANE_PRESETS[n];
    if (!preset) return;
    setLanes([...preset.lanes]);
    setOpToLane({ ...preset.opToLane });
    setActiveLanePreset(n);
    setEditingLane(null);
    setExpandedLane(null);
    setShowAddLane(false);
    toast.show(`Applied ${n}-lane preset`);
  };

  const addLane = () => {
    const name = newLaneName.trim();
    const code = newLaneCode.trim().toUpperCase() || name.slice(0, 3).toUpperCase();
    if (!name) return;
    if (lanes.length >= MAX_LANES) { toast.show(`Maximum ${MAX_LANES} lanes`, "error"); return; }
    if (lanes.some((l) => l.code === code)) { toast.show(`Code ${code} already exists`, "error"); return; }
    /* Pick a color not yet used */
    const usedColors = new Set(lanes.map((l) => l.color));
    const available = LANE_COLOR_PALETTE.find((c) => !usedColors.has(c.color)) ?? LANE_COLOR_PALETTE[0];
    setLanes((prev) => [...prev, { code, name, color: available.color, border: available.border, text: available.text }]);
    toast.show(`Added lane ${name}`);
    setNewLaneName(""); setNewLaneCode(""); setShowAddLane(false);
  };

  const deleteLane = (code: string) => {
    if (lanes.length <= 2) { toast.show("Minimum 2 lanes required", "error"); return; }
    const firstOther = lanes.find((l) => l.code !== code)!;
    /* Reassign orphaned operations to the first remaining lane */
    setOpToLane((prev) => {
      const next = { ...prev };
      for (const [op, lane] of Object.entries(next)) {
        if (lane === code) next[op] = firstOther.code;
      }
      return next;
    });
    setLanes((prev) => prev.filter((l) => l.code !== code));
    toast.show(`Deleted lane, operations moved to ${firstOther.name}`);
    setConfirmDeleteLane(null);
    setExpandedLane(null);
  };

  const moveLane = (code: string, dir: -1 | 1) => {
    setLanes((prev) => {
      const idx = prev.findIndex((l) => l.code === code);
      if (idx < 0) return prev;
      const tgt = idx + dir;
      if (tgt < 0 || tgt >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[tgt]] = [next[tgt], next[idx]];
      return next;
    });
  };

  const startEditLane = (lane: LaneDef) => {
    setEditingLane(lane.code);
    setEditLaneName(lane.name);
    setEditLaneCode(lane.code);
  };

  const saveEditLane = () => {
    if (!editingLane) return;
    const name = editLaneName.trim();
    const newCode = editLaneCode.trim().toUpperCase();
    if (!name || !newCode) return;
    const codeChanged = newCode !== editingLane;
    if (codeChanged && lanes.some((l) => l.code === newCode)) { toast.show(`Code ${newCode} exists`, "error"); return; }
    setLanes((prev) => prev.map((l) => l.code === editingLane ? { ...l, name, code: newCode } : l));
    if (codeChanged) {
      setOpToLane((prev) => {
        const next: Record<string, string> = {};
        for (const [op, lane] of Object.entries(prev)) {
          next[op] = lane === editingLane ? newCode : lane;
        }
        return next;
      });
    }
    toast.show(`Updated ${name}`);
    setEditingLane(null);
  };

  const setLaneColor = (laneCode: string, paletteIdx: number) => {
    const c = LANE_COLOR_PALETTE[paletteIdx];
    if (!c) return;
    setLanes((prev) => prev.map((l) => l.code === laneCode ? { ...l, color: c.color, border: c.border, text: c.text } : l));
  };

  const moveOpToLane = (opCode: string, targetLane: string) => {
    setOpToLane((prev) => ({ ...prev, [opCode]: targetLane }));
  };

  const opsForLane = (laneCode: string) =>
    OPERATION_REGISTRY.filter((o) => (opToLane[o.code] ?? o.lane) === laneCode);

  return (
    <div className="max-w-3xl space-y-4">
      <PhaseBBanner reason="Lane edits here are a working draft — the live production board still uses the fixed 4-lane layout and doesn't read these changes yet, and they aren't saved on reload. Operator-customizable lanes land in a later production pass." />
      <div className="flex items-start gap-2 mb-3">
        <div className="flex-1 text-[11px] text-gray-500 leading-relaxed">
          {`Customize the production kanban board. Start from a preset, then add, remove, rename, reorder, and recolor lanes. Reassign operations between lanes. Maximum ${MAX_LANES} lanes.`}
        </div>
        {!showAddLane && <button onClick={() => setShowAddLane(true)} disabled={lanes.length >= MAX_LANES} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500 disabled:opacity-40 disabled:cursor-not-allowed shrink-0">+ Add lane</button>}
      </div>
      {/* Preset selector */}
      <div className="flex items-center gap-2 mb-1">
        <span className="text-[10px] text-gray-400 mr-1">Start from:</span>
        {([4, 5, 7] as const).map((n) => (
          <button
            key={n}
            onClick={() => applyPreset(n)}
            className={
              "px-3 py-1.5 text-[11px] font-medium rounded-md border transition-colors " +
              (activeLanePreset === n && lanes.length === n
                ? "border-gray-400 bg-gray-100 text-gray-900"
                : "border-gray-200 text-gray-500 hover:bg-gray-50")
            }
          >
            {n} lanes
          </button>
        ))}
        <div className="flex-1" />
        <span className="text-[10px] text-gray-400">{lanes.length} / {MAX_LANES} lanes</span>
      </div>

      {/* Lane cards -- fully editable */}
      <div className="space-y-2">
        {lanes.map((lane, i) => {
          const laneOps = opsForLane(lane.code);
          const isEditing = editingLane === lane.code;
          const isExpanded = expandedLane === lane.code;
          const isDeleting = confirmDeleteLane === lane.code;
          return (
            <div key={lane.code} className="group rounded-lg border overflow-hidden" style={{ borderColor: lane.border }}>
              {/* Lane header row */}
              <div className="flex items-center gap-2 px-3 py-2" style={{ background: lane.color }}>
                {/* Reorder arrows */}
                <div className="flex flex-col gap-0.5 shrink-0">
                  <button onClick={() => moveLane(lane.code, -1)} disabled={i === 0} className="text-gray-400 hover:text-gray-600 disabled:opacity-20 disabled:cursor-default" title="Move up">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 6.5L5 3.5L8 6.5" /></svg>
                  </button>
                  <button onClick={() => moveLane(lane.code, 1)} disabled={i === lanes.length - 1} className="text-gray-400 hover:text-gray-600 disabled:opacity-20 disabled:cursor-default" title="Move down">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3.5L5 6.5L8 3.5" /></svg>
                  </button>
                </div>
                {/* Lane number */}
                <span className="text-[10px] font-bold text-gray-400 tabular-nums w-4">{i + 1}</span>
                {/* Name -- inline edit or display */}
                {isEditing ? (
                  <div className="flex items-center gap-1.5 flex-1">
                    <input autoFocus value={editLaneName} onChange={(e) => setEditLaneName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") saveEditLane(); if (e.key === "Escape") setEditingLane(null); }} className="flex-1 px-2 py-1 text-[11px] font-semibold border border-gray-300 rounded outline-none" />
                    <input value={editLaneCode} onChange={(e) => setEditLaneCode(e.target.value.toUpperCase().slice(0, 5))} className="w-14 px-2 py-1 text-[10px] font-mono border border-gray-300 rounded outline-none" placeholder="CODE" />
                    <button onClick={saveEditLane} className="px-2 py-1 text-[9px] font-medium rounded bg-gray-900 text-white">Save</button>
                    <button onClick={() => setEditingLane(null)} className="px-1.5 py-1 text-[9px] text-gray-400">Cancel</button>
                  </div>
                ) : (
                  <span className="text-[11px] font-bold flex-1 cursor-pointer hover:underline" style={{ color: lane.text }} onClick={() => startEditLane(lane)} title="Click to rename">
                    {lane.name}
                  </span>
                )}
                {/* Code badge */}
                {!isEditing && (
                  <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: lane.border, color: lane.text }}>{lane.code}</span>
                )}
                {/* Op count */}
                <span className="text-[10px] text-gray-500 tabular-nums">{laneOps.length} ops</span>
                {/* Expand to show ops */}
                <button onClick={() => setExpandedLane(isExpanded ? null : lane.code)} className="text-gray-400 hover:text-gray-600 p-0.5" title="Show operations">
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" className={"transition-transform " + (isExpanded ? "" : "rotate-[-90deg]")}><path d="M2.5 3.5L5 6l2.5-2.5" /></svg>
                </button>
                {/* Delete */}
                {!isDeleting ? (
                  <button onClick={() => setConfirmDeleteLane(lane.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500" title="Delete lane">Delete</button>
                ) : (
                  <span className="flex items-center gap-1 text-[9px] shrink-0">
                    <span className="text-red-500">Delete?</span>
                    <button onClick={() => deleteLane(lane.code)} className="text-red-600 font-semibold hover:underline">Yes</button>
                    <button onClick={() => setConfirmDeleteLane(null)} className="text-gray-400">No</button>
                  </span>
                )}
              </div>
              {/* Color palette -- shown when editing */}
              {isEditing && (
                <div className="flex items-center gap-1 px-3 py-2 bg-white border-t border-gray-100">
                  <span className="text-[9px] text-gray-400 mr-1">Color:</span>
                  {LANE_COLOR_PALETTE.map((c, ci) => (
                    <button key={ci} onClick={() => setLaneColor(lane.code, ci)} className={"w-5 h-5 rounded-full border-2 transition-all " + (lane.color === c.color ? "border-gray-600 scale-110" : "border-transparent hover:border-gray-300")} style={{ background: c.color }} title={c.label} />
                  ))}
                </div>
              )}
              {/* Expanded: operations in this lane */}
              {isExpanded && (
                <div className="bg-white border-t border-gray-100">
                  {laneOps.length === 0 ? (
                    <div className="px-4 py-3 text-[10px] text-gray-400 text-center">No operations assigned to this lane</div>
                  ) : (
                    <table className="w-full" style={{ borderCollapse: "collapse" }}>
                      <thead>
                        <tr className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
                          <th className="px-3 py-1.5 text-left">Code</th>
                          <th className="px-3 py-1.5 text-left">Operation</th>
                          <th className="px-3 py-1.5 text-right">Move to</th>
                        </tr>
                      </thead>
                      <tbody>
                        {laneOps.map((op) => (
                          <tr key={op.code} className="text-[11px] border-t border-gray-50 hover:bg-gray-50/60" style={{ height: 30 }}>
                            <td className="px-3 font-mono text-[9px] text-gray-400">{op.code}</td>
                            <td className="px-3 text-gray-700">{op.label}</td>
                            <td className="px-3 text-right">
                              <select
                                value={lane.code}
                                onChange={(e) => { moveOpToLane(op.code, e.target.value); toast.show(`Moved ${op.code} \u2192 ${e.target.value}`); }}
                                className="text-[10px] border border-gray-200 rounded px-1.5 py-0.5 bg-white outline-none"
                              >
                                {lanes.map((l) => (
                                  <option key={l.code} value={l.code}>{l.name}</option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {/* Add lane form */}
      {showAddLane && (
        <div className="bg-white border border-gray-200 rounded-lg px-4 py-3">
          <div className="flex items-center gap-2">
            <input autoFocus placeholder="Lane name" value={newLaneName} onChange={(e) => setNewLaneName(e.target.value)} className="flex-1 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
            <input placeholder="Code" value={newLaneCode} onChange={(e) => setNewLaneCode(e.target.value.toUpperCase().slice(0, 5))} className="w-16 px-2 py-1.5 text-[10px] font-mono border border-gray-200 rounded focus:border-gray-400 outline-none" />
            <button onClick={addLane} disabled={!newLaneName.trim() || lanes.length >= MAX_LANES} className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
            <button onClick={() => { setShowAddLane(false); setNewLaneName(""); setNewLaneCode(""); }} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
