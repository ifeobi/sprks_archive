"use client";

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import {
  STONE_STATUSES,
  STATUS_GROUP_META,
  type StatusGroup,
  PARCEL_STATUSES,
  STONE_ACTIONS,
  STONE_FLAGS,
} from "@/data/carats-settings";

export function CaratsStatuses() {
  const toast = useToast();

  const [showAddForm, setShowAddForm] = useState<string | null>(null);

  /* ─── Stone status toggle state ─── */
  const [stoneStatusActive, setStoneStatusActive] = useState<Record<string, boolean>>(
    () => Object.fromEntries(STONE_STATUSES.map((s) => [s.code, s.isActive])),
  );
  const toggleStoneStatus = (code: string) => {
    setStoneStatusActive((prev) => {
      const next = { ...prev, [code]: !prev[code] };
      toast.show(`${next[code] ? "Enabled" : "Disabled"} ${code}`);
      return next;
    });
  };
  const [shipGroupExpanded, setShipGroupExpanded] = useState<Record<string, boolean>>({});

  /* ─── Parcel status toggle state ─── */
  const [parcelStatusActive, setParcelStatusActive] = useState<Record<string, boolean>>(
    () => Object.fromEntries(PARCEL_STATUSES.map((s) => [s.code, s.isActive])),
  );
  const toggleParcelStatus = (code: string) => {
    setParcelStatusActive((prev) => {
      const next = { ...prev, [code]: !prev[code] };
      toast.show(`${next[code] ? "Enabled" : "Disabled"} ${code}`);
      return next;
    });
  };

  /* ─── Add-row state for statuses ─── */
  const [newStatusCode, setNewStatusCode] = useState("");
  const [newStatusLabel, setNewStatusLabel] = useState("");
  const [newStatusGroup, setNewStatusGroup] = useState<StatusGroup>("AVL");
  const [newParcelStatusCode, setNewParcelStatusCode] = useState("");
  const [newParcelStatusLabel, setNewParcelStatusLabel] = useState("");

  const addStoneStatus = (group: StatusGroup) => {
    const code = newStatusCode.toUpperCase().trim();
    const label = newStatusLabel.trim();
    if (!code || !label) return;
    setStoneStatusActive((prev) => ({ ...prev, [code]: true }));
    toast.show(`Added status ${code} — ${label}`);
    setNewStatusCode(""); setNewStatusLabel(""); setShowAddForm(null);
  };

  const addParcelStatus = () => {
    const code = newParcelStatusCode.toUpperCase().trim();
    const label = newParcelStatusLabel.trim();
    if (!code || !label) return;
    setParcelStatusActive((prev) => ({ ...prev, [code]: true }));
    toast.show(`Added parcel status ${code} — ${label}`);
    setNewParcelStatusCode(""); setNewParcelStatusLabel(""); setShowAddForm(null);
  };

  /* Active vs deprecated split — taxonomy lock 2026-04-25.
     Deprecated codes are rendered in a "Legacy codes" section at the
     bottom so the migration target is visible alongside the old code. */
  const activeStoneStatuses = STONE_STATUSES.filter((s) => !s.deprecated);
  const deprecatedStoneStatuses = STONE_STATUSES.filter((s) => s.deprecated);

  return (
    <div className="max-w-4xl space-y-5">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">Stone lifecycle states for Singles and Parcels. The transition matrix shows which actions are valid from each status group.</div>

      {/* ── Taxonomy lock banner — 2026-04-25 ── */}
      <div className="bg-amber-50/40 border border-amber-200 rounded-lg p-3 text-[11px] leading-relaxed">
        <div className="flex items-start gap-2">
          <span className="inline-block w-1 self-stretch bg-amber-500 rounded-sm shrink-0" />
          <div>
            <span className="font-semibold text-amber-900">Taxonomy locked · 2026-04-25</span>
            <span className="text-amber-700"> — 24 codes across 5 groups (AVL · WRK · HLD · SLD · INC) + 4 stone-level flags.</span>
            <div className="mt-1 text-gray-600">
              PRT folded into WRK (location field handles partner-vs-inhouse). VRT became the <code className="text-[10px] bg-white px-1 rounded">isVirtual</code> flag.
              Shipping sub-states collapsed into <code className="text-[10px] bg-white px-1 rounded">AVL-TRN</code> / <code className="text-[10px] bg-white px-1 rounded">HLD-TRN</code> / <code className="text-[10px] bg-white px-1 rounded">SLD-TRN</code> with sub-chip showing the leg.
              <span className="text-gray-500"> Universal principle: every transition has a Manual fallback.</span>
            </div>
            <div className="mt-1.5 text-[10px] text-amber-800">
              <b>See the interactive Statuses × Documents board in the Knowledge Base</b> — press <code className="text-[9px] bg-white px-1 rounded border border-amber-100">⌘ ?</code> → Concepts → Stone statuses. Click any chip to cross-highlight its links.
            </div>
            <div className="mt-0.5 text-[10px] text-gray-400">
              Full lock: <code className="text-[9px] bg-white px-1 rounded">src/docs/STATUS_SEMANTICS.md §8</code>.
            </div>
          </div>
        </div>
      </div>

      {/* ── Transition Rules ── */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200">
          <span className="text-[12px] font-semibold text-gray-900">Status Transitions</span>
          <span className="text-[10px] text-gray-400 ml-2">Which actions are valid from each status group</span>
        </div>
        <div className="p-4">
          <table className="w-full text-[10px]">
            <thead>
              <tr className="text-[9px] text-gray-400 uppercase tracking-wider">
                <th className="text-left pb-2 font-semibold">From</th>
                {STONE_ACTIONS.filter(a => a.id !== "label").map((a) => (
                  <th key={a.id} className="text-center pb-2 font-semibold px-1">{a.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(["AVL", "WRK", "HLD", "SLD", "INC"] as StatusGroup[]).map((g) => {
                const meta = STATUS_GROUP_META[g];
                return (
                  <tr key={g} className="border-t border-gray-50">
                    <td className="py-2">
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm" style={{ background: meta.color }} />
                        <span className="font-medium text-gray-700">{meta.label}</span>
                      </span>
                    </td>
                    {STONE_ACTIONS.filter(a => a.id !== "label").map((a) => {
                      const valid = a.validFromGroups.includes(g);
                      /* Sub-state exceptions: cells in a valid group that still
                         block specific active sub-codes. Render "✓*" + tooltip
                         so the matrix is honest about fine-grained gating
                         (e.g. PF valid from HLD, but blocked on HLD-CO/TRN/PF). */
                      const blockedInGroup = valid
                        ? (a.blockedFrom || []).filter((code) => {
                            const s = STONE_STATUSES.find((x) => x.code === code);
                            return s && s.group === g && !s.deprecated;
                          })
                        : [];
                      const hasExceptions = blockedInGroup.length > 0;
                      const tip = hasExceptions
                        ? `Blocked on: ${blockedInGroup
                            .map((code) => {
                              const s = STONE_STATUSES.find((x) => x.code === code);
                              return s ? `${code} (${s.label})` : code;
                            })
                            .join(", ")}`
                        : undefined;
                      return (
                        <td key={a.id} className="text-center py-2 px-1">
                          {valid ? (
                            hasExceptions ? (
                              <span
                                className="inline-block w-4 h-4 rounded bg-amber-50 text-amber-600 leading-4 text-[10px] font-bold cursor-help"
                                title={tip}
                              >
                                ✓*
                              </span>
                            ) : (
                              <span className="inline-block w-4 h-4 rounded bg-emerald-50 text-emerald-600 leading-4 text-[10px] font-bold">✓</span>
                            )
                          ) : (
                            <span className="inline-block w-4 h-4 rounded bg-gray-50 text-gray-300 leading-4 text-[10px]">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="text-[9px] text-gray-400 mt-3 leading-relaxed space-y-1">
            <div>
              <span className="inline-block w-3 h-3 rounded bg-amber-50 text-amber-600 text-center font-bold align-middle mr-1">✓*</span>
              valid for the group, except specific sub-states — hover the cell to see which.
              <span className="mx-2">·</span>
              SLD and INC are terminal states — no outbound actions. Use credit notes or incident reports to reverse.
            </div>
            <div className="pt-1 border-t border-gray-100">
              <span className="font-semibold text-gray-500">Three menus, one rule each:</span>
              <span className="ml-1">
                <b className="text-gray-600">Status</b> = manual flag, no document
                <span className="mx-1.5">·</span>
                <b className="text-gray-600">Sell</b> = creates a commercial document (Sale / Pro Forma / Consign Out / Quote / Return) — including to one of our own companies, which is an ordinary sale or memo with them as the counterparty, not a separate &ldquo;transfer&rdquo;
                <span className="mx-1.5">·</span>
                <b className="text-gray-600">Work</b> = creates a Work Order (lab / polish / treatment / repair / …)
              </span>
              <div className="mt-0.5 text-gray-400">
                Doc-driven sub-states (HLD-PF · HLD-CO · HLD-TRN) are <em>results</em> of committing a doc — they cannot be set from the Status picker.
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Singles Statuses ── */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Singles (Diamond Stones)</div>

        {/* Color legend */}
        <div className="flex items-center gap-4 mb-3 px-1">
          {(["AVL", "WRK", "HLD", "SLD", "INC"] as StatusGroup[]).map((g) => {
            const meta = STATUS_GROUP_META[g];
            return (
              <span key={g} className="flex items-center gap-1.5 text-[10px] text-gray-500">
                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: meta.color }} />
                {meta.label}
              </span>
            );
          })}
        </div>

        {(["AVL", "WRK", "HLD", "SLD", "INC"] as StatusGroup[]).map((groupKey) => {
          const meta = STATUS_GROUP_META[groupKey];
          const groupStatuses = activeStoneStatuses.filter((s) => s.group === groupKey);
          /* Split into core statuses and shipping sub-states */
          const coreStatuses = groupStatuses.filter((s) => !s.code.match(/-(SP|ST|SD|SR|SO|DL|SC|SE|SDI|SDH|SDR)$/));
          const shipStatuses = groupStatuses.filter((s) => s.code.match(/-(SP|ST|SD|SR|SO|DL|SC|SE|SDI|SDH|SDR)$/));
          const shipExpanded = shipGroupExpanded[groupKey] ?? false;

          return (
            <div key={groupKey} className="bg-white border border-gray-200 rounded-lg overflow-hidden mb-2">
              <div className="px-4 py-2 bg-gray-50 border-b border-gray-200 flex items-center gap-2">
                <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: meta.color }} />
                <span className="text-[12px] font-semibold text-gray-900">{meta.label}</span>
                <span className="text-[10px] text-gray-400">{meta.desc}</span>
                <div className="flex-1" />
                <button onClick={() => { setNewStatusGroup(groupKey); setShowAddForm("status-" + groupKey); }} className="text-[10px] text-gray-400 hover:text-gray-600">+ Add</button>
              </div>
              <div className="divide-y divide-gray-50">
                {coreStatuses.map((s) => {
                  const isActive = stoneStatusActive[s.code] ?? s.isActive;
                  return (
                    <div key={s.code} className={"group flex items-center gap-3 px-4 " + (isActive ? "" : "opacity-40")} style={{ height: 34 }}>
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                      <span className="font-mono text-[10px] text-gray-500 w-16">{s.code}</span>
                      <span className="text-[11px] text-gray-800 font-medium flex-1">{s.label}</span>
                      {s.direction && (
                        <span className={"text-[8px] font-bold px-1.5 py-0.5 rounded " + (s.direction === "INB" ? "bg-emerald-50 text-emerald-600" : "bg-blue-50 text-blue-600")}>
                          {s.direction}
                        </span>
                      )}
                      <span className="text-[9px] text-gray-400 w-28 text-right truncate">{s.trigger}</span>
                      {s.isDefault && <span className="text-[8px] text-gray-300">default</span>}
                      <span className="flex items-center gap-1 shrink-0">
                        <button onClick={() => toast.show(`Edit ${s.code}`)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500">Edit</button>
                        {!s.isDefault && isActive && <button onClick={() => toggleStoneStatus(s.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Off</button>}
                        {!s.isDefault && !isActive && <button onClick={() => toggleStoneStatus(s.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-emerald-200 hover:bg-emerald-50 text-emerald-600">On</button>}
                      </span>
                    </div>
                  );
                })}
              </div>
              {/* Shipping sub-states — collapsible */}
              {shipStatuses.length > 0 && (
                <>
                  <button
                    onClick={() => setShipGroupExpanded((p) => ({ ...p, [groupKey]: !p[groupKey] }))}
                    className="w-full px-4 py-1.5 text-[10px] text-gray-400 hover:text-gray-600 hover:bg-gray-50 border-t border-gray-100 text-left flex items-center gap-1"
                  >
                    <svg className={`w-2.5 h-2.5 transition-transform ${shipExpanded ? "rotate-90" : ""}`} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 2l4 3-4 3"/></svg>
                    {shipStatuses.length} shipping states
                  </button>
                  {shipExpanded && (
                    <div className="divide-y divide-gray-50 bg-gray-50/30">
                      {shipStatuses.map((s) => {
                        const isActive = stoneStatusActive[s.code] ?? s.isActive;
                        return (
                          <div key={s.code} className={"group flex items-center gap-3 px-4 pl-8 " + (isActive ? "" : "opacity-40")} style={{ height: 30 }}>
                            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                            <span className="font-mono text-[9px] text-gray-400 w-16">{s.code}</span>
                            <span className="text-[10px] text-gray-600 flex-1">{s.label}</span>
                            {s.direction && (
                              <span className={"text-[8px] font-bold px-1.5 py-0.5 rounded " + (s.direction === "INB" ? "bg-emerald-50 text-emerald-600" : "bg-blue-50 text-blue-600")}>
                                {s.direction}
                              </span>
                            )}
                            <span className="text-[9px] text-gray-400 w-28 text-right truncate">{s.trigger}</span>
                            <span className="flex items-center gap-1 shrink-0">
                              <button onClick={() => toast.show(`Edit ${s.code}`)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500">Edit</button>
                              {isActive ? (
                                <button onClick={() => toggleStoneStatus(s.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Off</button>
                              ) : (
                                <button onClick={() => toggleStoneStatus(s.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-emerald-200 hover:bg-emerald-50 text-emerald-600">On</button>
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
              {/* Inline add form for this group */}
              {showAddForm === "status-" + groupKey && (
                <div className="px-4 py-2.5 bg-blue-50/30 border-t border-blue-100">
                  <div className="flex items-center gap-2">
                    <input autoFocus placeholder="Code" value={newStatusCode} onChange={(e) => setNewStatusCode(e.target.value.toUpperCase())} className="w-20 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none font-mono" />
                    <input placeholder="Label" value={newStatusLabel} onChange={(e) => setNewStatusLabel(e.target.value)} className="flex-1 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
                    <button onClick={() => addStoneStatus(groupKey)} disabled={!newStatusCode.trim() || !newStatusLabel.trim()} className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
                    <button onClick={() => { setShowAddForm(null); setNewStatusCode(""); setNewStatusLabel(""); }} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* ── Parcel Statuses ── */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Parcels</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
            <span className="text-[10px] text-gray-400">Lifecycle operations (split/merge/allocate) create new parcels rather than changing status</span>
            <button onClick={() => setShowAddForm("parcel-status")} className="text-[10px] text-gray-400 hover:text-gray-600">+ Add</button>
          </div>
          <div className="divide-y divide-gray-50">
            {PARCEL_STATUSES.map((s) => {
              const isActive = parcelStatusActive[s.code] ?? s.isActive;
              return (
                <div key={s.code} className={"group flex items-center gap-3 px-4 " + (isActive ? "" : "opacity-40")} style={{ height: 34 }}>
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: s.color }} />
                  <span className="font-mono text-[10px] text-gray-500 w-20">{s.code}</span>
                  <span className="text-[11px] text-gray-800 font-medium w-36">{s.label}</span>
                  <span className="text-[10px] text-gray-400 flex-1">{s.desc}</span>
                  {s.isDefault && <span className="text-[8px] text-gray-300">default</span>}
                  <span className="flex items-center gap-1 shrink-0">
                    <button onClick={() => toast.show(`Edit ${s.code}`)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500">Edit</button>
                    {!s.isDefault && isActive && <button onClick={() => toggleParcelStatus(s.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Off</button>}
                    {!s.isDefault && !isActive && <button onClick={() => toggleParcelStatus(s.code)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-emerald-200 hover:bg-emerald-50 text-emerald-600">On</button>}
                  </span>
                </div>
              );
            })}
          </div>
          {showAddForm === "parcel-status" && (
            <div className="px-4 py-2.5 bg-blue-50/30 border-t border-blue-100">
              <div className="flex items-center gap-2">
                <input autoFocus placeholder="Code" value={newParcelStatusCode} onChange={(e) => setNewParcelStatusCode(e.target.value.toUpperCase())} className="w-24 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none font-mono" />
                <input placeholder="Label" value={newParcelStatusLabel} onChange={(e) => setNewParcelStatusLabel(e.target.value)} className="flex-1 px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none" />
                <button onClick={addParcelStatus} disabled={!newParcelStatusCode.trim() || !newParcelStatusLabel.trim()} className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
                <button onClick={() => { setShowAddForm(null); setNewParcelStatusCode(""); setNewParcelStatusLabel(""); }} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
              </div>
            </div>
          )}
        </div>
      </div>
      {/* ── Transition Rules ── */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Transition Rules</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2 bg-gray-50 border-b border-gray-100">
            <span className="text-[10px] text-gray-400">Which status can follow which. System-enforced in Phase B — informational in Phase A.</span>
          </div>
          <div className="divide-y divide-gray-50">
            {([
              { from: "AVL-INS", to: ["HLD-US", "HLD-SN", "HLD-PF", "HLD-CO", "HLD-SP", "WRK", "SLD"], doc: null },
              { from: "HLD-SN", to: ["AVL-INS", "HLD-PF", "SLD"], doc: "PF (Pro Forma) to advance" },
              { from: "HLD-PF", to: ["AVL-INS", "SLD", "HLD-CO"], doc: "SI (Sales Invoice) to convert" },
              { from: "HLD-CO", to: ["AVL-INS", "SLD"], doc: "CO (Consignment Out) required" },
              { from: "SLD", to: ["SLD-AP"], doc: "SI must exist" },
              { from: "SLD-AP", to: [], doc: "Payment clears automatically" },
              { from: "WRK", to: ["AVL-INS", "INC-BR"], doc: "WO (Work Order) required to enter" },
            ] as const).map((r) => (
              <div key={r.from} className="flex items-center gap-3 px-4 text-[11px]" style={{ height: 34 }}>
                <span className="font-mono text-[10px] text-gray-700 w-16 font-semibold">{r.from}</span>
                <span className="text-gray-400">&rarr;</span>
                <span className="flex-1 text-[10px] text-gray-600">{r.to.length ? r.to.join(", ") : <span className="text-gray-300 italic">Terminal</span>}</span>
                {r.doc && <span className="text-[9px] text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded shrink-0">{r.doc}</span>}
              </div>
            ))}
          </div>
        </div>
        <div className="text-[10px] text-gray-400 mt-1.5 leading-relaxed">
          Document requirements are gate conditions — the system warns if the required document type
          doesn&apos;t exist when attempting the transition. Phase B enforces hard blocks.
        </div>
      </div>

      {/* ── Stone-level flags ── locked 2026-04-25 ── */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Stone-level flags</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2 bg-gray-50 border-b border-gray-200">
            <span className="text-[10px] text-gray-400">Orthogonal to status — a stone can carry zero, one, or many flags simultaneously. Flags don&apos;t fight with the lifecycle code.</span>
          </div>
          <div className="divide-y divide-gray-50">
            {STONE_FLAGS.map((f) => {
              const scopeLabel = f.scope === "singles" ? "Singles only" : "Singles + Parcels";
              const scopeColor = f.scope === "singles" ? "text-blue-600 bg-blue-50" : "text-emerald-600 bg-emerald-50";
              return (
                <div key={f.code} className="flex items-start gap-3 px-4 py-2.5">
                  <span className="font-mono text-[10px] text-gray-500 w-24 mt-0.5 shrink-0">{f.code}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-gray-800 font-medium">{f.label}</span>
                      <span className={`text-[8px] font-bold px-1.5 py-0.5 rounded ${scopeColor}`}>{scopeLabel}</span>
                    </div>
                    <div className="text-[10px] text-gray-500 mt-0.5 leading-relaxed">{f.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="text-[10px] text-gray-400 mt-1.5 leading-relaxed">
          DMDX and RapNet are per-cert markets — singles only. <code className="text-[9px] bg-gray-50 px-1 rounded">isVirtual</code> applies to lab-grown parcels too. <code className="text-[9px] bg-gray-50 px-1 rounded">forwardSold</code> auto-flips via AI cross-chat detection (see <code className="text-[9px] bg-gray-50 px-1 rounded">forward-sold</code> concept in the Knowledge Base).
        </div>
      </div>

      {/* ── Legacy codes (deprecated 2026-04-25) ── */}
      {deprecatedStoneStatuses.length > 0 && (
        <div>
          <div className="text-[11px] font-semibold text-gray-500 mb-2">Legacy codes <span className="font-normal text-gray-400">· deprecated 2026-04-25</span></div>
          <div className="bg-gray-50/40 border border-gray-200 rounded-lg overflow-hidden opacity-80">
            <div className="px-4 py-2 bg-white border-b border-gray-200">
              <span className="text-[10px] text-gray-400">{deprecatedStoneStatuses.length} codes superseded by the locked taxonomy. Each row shows the migration target so existing references can resolve to the new equivalents.</span>
            </div>
            <div className="divide-y divide-gray-100">
              {deprecatedStoneStatuses.map((s) => (
                <div key={s.code} className="group flex items-center gap-3 px-4" style={{ height: 32 }}>
                  <span className="font-mono text-[10px] text-gray-400 w-16 line-through">{s.code}</span>
                  <span className="text-[11px] text-gray-500 flex-1 line-through">{s.label}</span>
                  <span className="text-[10px] text-gray-400 shrink-0">→</span>
                  <span className="font-mono text-[10px] font-semibold text-emerald-700 w-16 shrink-0">{s.deprecated?.replacedBy ?? "(removed)"}</span>
                  <span className="text-[10px] text-gray-400 italic flex-1 max-w-md truncate" title={s.deprecated?.reason}>{s.deprecated?.reason}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
