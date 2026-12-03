"use client";

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import {
  type GradingLabCode,
  type GradingLab,
  type GemGradingLab,
  GRADING_LABS,
  GEM_GRADING_LABS,
} from "@/data/carats-settings";
import { PhaseBBanner } from "./PhaseBBanner";

export function CaratsLabs() {
  const toast = useToast();

  /* ─── CRUD shared state ─── */
  const [showAddForm, setShowAddForm] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  /* ─── Lab toggle + CRUD state ─── */
  const [customLabs, setCustomLabs] = useState<GradingLab[]>([]);
  const [labActive, setLabActive] = useState<Record<string, boolean>>(
    () => Object.fromEntries(GRADING_LABS.map((l) => [l.code, l.isActive])),
  );
  const [newLabCode, setNewLabCode] = useState("");
  const [newLabName, setNewLabName] = useState("");
  const allDiamondLabs = [...GRADING_LABS, ...customLabs];
  const standardLabCodes = new Set(GRADING_LABS.map((l) => l.code));
  const toggleLab = (code: string) => {
    setLabActive((prev) => {
      const next = { ...prev, [code]: !prev[code] };
      return next;
    });
  };
  const addLab = () => {
    const code = newLabCode.trim().toUpperCase();
    const name = newLabName.trim();
    if (!code || !name) return;
    if (allDiamondLabs.some((l) => l.code === code)) { toast.show(`${code} already exists`, "error"); return; }
    setCustomLabs((prev) => [...prev, { code: code as GradingLabCode, name, isActive: true, hasCustomScales: false }]);
    setLabActive((prev) => ({ ...prev, [code]: true }));    setNewLabCode(""); setNewLabName(""); setShowAddForm(null);
  };
  const deleteLab = (code: string) => {
    setCustomLabs((prev) => prev.filter((l) => l.code !== code));
    setLabActive((prev) => { const n = { ...prev }; delete n[code]; return n; });    setConfirmDelete(null);
  };
  const [showDisabledLabs, setShowDisabledLabs] = useState(false);
  const activeLabs = allDiamondLabs.filter((l) => labActive[l.code]);
  const disabledLabs = allDiamondLabs.filter((l) => !labActive[l.code]);

  /* ─── Gem lab toggle + CRUD state ─── */
  const [customGemLabs, setCustomGemLabs] = useState<GemGradingLab[]>([]);
  const [gemLabActive, setGemLabActive] = useState<Record<string, boolean>>(
    () => Object.fromEntries(GEM_GRADING_LABS.map((l) => [l.code, l.isActive])),
  );
  const [newGemCode, setNewGemCode] = useState("");
  const [newGemName, setNewGemName] = useState("");
  const [newGemCountry, setNewGemCountry] = useState("");
  const allGemLabs = [...GEM_GRADING_LABS, ...customGemLabs];
  const standardGemCodes = new Set(GEM_GRADING_LABS.map((l) => l.code));
  const toggleGemLab = (code: string) => {
    setGemLabActive((prev) => {
      const next = { ...prev, [code]: !prev[code] };
      return next;
    });
  };
  const addGemLab = () => {
    const code = newGemCode.trim().toUpperCase();
    const name = newGemName.trim();
    if (!code || !name) return;
    if (allGemLabs.some((l) => l.code === code)) { toast.show(`${code} already exists`, "error"); return; }
    setCustomGemLabs((prev) => [...prev, { code, name, country: newGemCountry.trim() || "—", specialty: "Custom lab", isActive: true }]);
    setGemLabActive((prev) => ({ ...prev, [code]: true }));    setNewGemCode(""); setNewGemName(""); setNewGemCountry(""); setShowAddForm(null);
  };
  const deleteGemLab = (code: string) => {
    setCustomGemLabs((prev) => prev.filter((l) => l.code !== code));
    setGemLabActive((prev) => { const n = { ...prev }; delete n[code]; return n; });    setConfirmDelete(null);
  };
  const [showDisabledGemLabs, setShowDisabledGemLabs] = useState(false);
  const activeGemLabs = allGemLabs.filter((l) => gemLabActive[l.code]);
  const disabledGemLabs = allGemLabs.filter((l) => !gemLabActive[l.code]);

  return (
    <div className="max-w-3xl space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">Reference list of diamond cert issuers and colored-gem labs. Labs with ★ have custom per-lab grading scales in the Finish & FL section.</div>

      <PhaseBBanner reason="These lab lists aren't wired to the live pickers yet, and edits here are a working draft that isn't saved on reload. The gem labs that actually appear in colored-stone forms are managed in Settings → Gems → Labs; the diamond cert lab on a stone or parcel is chosen on its own form. A single source of truth for grading labs lands in a later pass." />

      {/* ── Diamond Grading Labs ── */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-gray-900">Diamond Labs</span>
            <span className="text-[10px] text-gray-400 ml-2">{activeLabs.length} active</span>
          </div>
          <button onClick={() => setShowAddForm("lab")} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500">+ Add</button>
        </div>
        <div className="divide-y divide-gray-100">
          {activeLabs.map((lab) => {
            const isCustom = !standardLabCodes.has(lab.code);
            return (
              <div key={lab.code} className="group flex items-center gap-3 px-4 py-2">
                <span className="text-[11px] font-semibold text-gray-900 w-16">{lab.code}</span>
                <span className="text-[11px] text-gray-600 flex-1">{lab.name}</span>
                {isCustom && <span className="text-[8px] bg-blue-50 text-blue-500 px-1.5 py-0 rounded font-medium">custom</span>}
                {lab.hasCustomScales && <span className="text-[10px] text-amber-600">★ custom scales</span>}
                {confirmDelete === lab.code ? (
                  <span className="flex items-center gap-1.5 text-[10px] shrink-0">
                    <span className="text-red-500">Delete?</span>
                    <button onClick={() => deleteLab(lab.code)} className="text-red-600 font-semibold hover:underline">Yes</button>
                    <button onClick={() => setConfirmDelete(null)} className="text-gray-400 hover:text-gray-600">No</button>
                  </span>
                ) : (
                  <span className="flex items-center gap-1 shrink-0">
                    <button onClick={() => toggleLab(lab.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Off</button>
                    {isCustom && <button onClick={() => setConfirmDelete(lab.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Delete</button>}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {/* Show/hide disabled labs */}
        {disabledLabs.length > 0 && (
          <>
            <button
              onClick={() => setShowDisabledLabs(!showDisabledLabs)}
              className="w-full px-4 py-1.5 text-[10px] text-gray-400 hover:text-gray-600 hover:bg-gray-50 border-t border-gray-100 text-left"
            >
              {showDisabledLabs ? "Hide" : "Show"} {disabledLabs.length} disabled lab{disabledLabs.length !== 1 ? "s" : ""}
            </button>
            {showDisabledLabs && (
              <div className="divide-y divide-gray-50 bg-gray-50/50">
                {disabledLabs.map((lab) => {
                  const isCustom = !standardLabCodes.has(lab.code);
                  return (
                    <div key={lab.code} className="group flex items-center gap-3 px-4 py-2 opacity-60">
                      <span className="text-[11px] font-semibold text-gray-600 w-16">{lab.code}</span>
                      <span className="text-[11px] text-gray-500 flex-1">{lab.name}</span>
                      {isCustom && <span className="text-[8px] bg-blue-50 text-blue-500 px-1.5 py-0 rounded font-medium">custom</span>}
                      {confirmDelete === lab.code ? (
                        <span className="flex items-center gap-1.5 text-[10px] shrink-0">
                          <span className="text-red-500">Delete?</span>
                          <button onClick={() => deleteLab(lab.code)} className="text-red-600 font-semibold hover:underline">Yes</button>
                          <button onClick={() => setConfirmDelete(null)} className="text-gray-400 hover:text-gray-600">No</button>
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 shrink-0">
                                <button onClick={() => toggleLab(lab.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-emerald-200 hover:bg-emerald-50 text-emerald-600">On</button>
                          {isCustom && <button onClick={() => setConfirmDelete(lab.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Delete</button>}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
        {/* Add lab form */}
        {showAddForm === "lab" && (
          <div className="px-4 py-3 bg-blue-50/30 border-t border-blue-100">
            <div className="flex items-center gap-2">
              <input autoFocus placeholder="Code" value={newLabCode} onChange={(e) => setNewLabCode(e.target.value.toUpperCase())} className="w-20 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none font-mono" />
              <input placeholder="Full name" value={newLabName} onChange={(e) => setNewLabName(e.target.value)} className="flex-1 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
              <button onClick={addLab} disabled={!newLabCode.trim() || !newLabName.trim()} className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
              <button onClick={() => { setShowAddForm(null); setNewLabCode(""); setNewLabName(""); }} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
            </div>
          </div>
        )}
      </div>

      {/* ── Gem Grading Labs ── */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-gray-900">Gem Labs</span>
            <span className="text-[10px] text-gray-400 ml-2">{activeGemLabs.length} active — colored gemstone certification</span>
          </div>
          <button onClick={() => setShowAddForm("gemlab")} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500">+ Add</button>
        </div>
        <div className="divide-y divide-gray-100">
          {activeGemLabs.map((lab) => {
            const isCustom = !standardGemCodes.has(lab.code);
            return (
              <div key={lab.code} className="group flex items-center gap-3 px-4 py-2">
                <span className="text-[11px] font-semibold text-gray-900 w-16">{lab.code}</span>
                <div className="flex-1 min-w-0">
                  <span className="text-[11px] text-gray-600">{lab.name}</span>
                  <span className="text-[10px] text-gray-400 ml-1.5">{lab.country}</span>
                </div>
                {isCustom && <span className="text-[8px] bg-blue-50 text-blue-500 px-1.5 py-0 rounded font-medium">custom</span>}
                {confirmDelete === lab.code ? (
                  <span className="flex items-center gap-1.5 text-[10px] shrink-0">
                    <span className="text-red-500">Delete?</span>
                    <button onClick={() => deleteGemLab(lab.code)} className="text-red-600 font-semibold hover:underline">Yes</button>
                    <button onClick={() => setConfirmDelete(null)} className="text-gray-400 hover:text-gray-600">No</button>
                  </span>
                ) : (
                  <span className="flex items-center gap-1 shrink-0">
                    <button onClick={() => toggleGemLab(lab.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Off</button>
                    {isCustom && <button onClick={() => setConfirmDelete(lab.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Delete</button>}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {disabledGemLabs.length > 0 && (
          <>
            <button
              onClick={() => setShowDisabledGemLabs(!showDisabledGemLabs)}
              className="w-full px-4 py-2 text-[10px] text-gray-400 hover:text-gray-600 hover:bg-gray-50 border-t border-gray-100 text-left"
            >
              {showDisabledGemLabs ? "Hide" : "Show"} {disabledGemLabs.length} disabled lab{disabledGemLabs.length !== 1 ? "s" : ""}
            </button>
            {showDisabledGemLabs && (
              <div className="divide-y divide-gray-50 bg-gray-50/50">
                {disabledGemLabs.map((lab) => {
                  const isCustom = !standardGemCodes.has(lab.code);
                  return (
                    <div key={lab.code} className="group flex items-center gap-3 px-4 py-2 opacity-60">
                      <span className="text-[11px] font-semibold text-gray-600 w-16">{lab.code}</span>
                      <div className="flex-1 min-w-0">
                        <span className="text-[11px] text-gray-500">{lab.name}</span>
                        <span className="text-[10px] text-gray-400 ml-1.5">{lab.country}</span>
                      </div>
                      {isCustom && <span className="text-[8px] bg-blue-50 text-blue-500 px-1.5 py-0 rounded font-medium">custom</span>}
                      {confirmDelete === lab.code ? (
                        <span className="flex items-center gap-1.5 text-[10px] shrink-0">
                          <span className="text-red-500">Delete?</span>
                          <button onClick={() => deleteGemLab(lab.code)} className="text-red-600 font-semibold hover:underline">Yes</button>
                          <button onClick={() => setConfirmDelete(null)} className="text-gray-400 hover:text-gray-600">No</button>
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 shrink-0">
                                <button onClick={() => toggleGemLab(lab.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-emerald-200 hover:bg-emerald-50 text-emerald-600">On</button>
                          {isCustom && <button onClick={() => setConfirmDelete(lab.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Delete</button>}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
        {/* Add gem lab form */}
        {showAddForm === "gemlab" && (
          <div className="px-4 py-3 bg-blue-50/30 border-t border-blue-100">
            <div className="flex items-center gap-2">
              <input autoFocus placeholder="Code" value={newGemCode} onChange={(e) => setNewGemCode(e.target.value.toUpperCase())} className="w-20 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none font-mono" />
              <input placeholder="Full name" value={newGemName} onChange={(e) => setNewGemName(e.target.value)} className="flex-1 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
              <input placeholder="Country" value={newGemCountry} onChange={(e) => setNewGemCountry(e.target.value)} className="w-24 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
              <button onClick={addGemLab} disabled={!newGemCode.trim() || !newGemName.trim()} className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
              <button onClick={() => { setShowAddForm(null); setNewGemCode(""); setNewGemName(""); setNewGemCountry(""); }} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
