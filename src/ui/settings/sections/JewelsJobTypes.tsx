"use client";

import { useState, useRef, useEffect } from "react";
import { useToast } from "@/ui/Toast";
import {
  addJobTypeOption,
  updateJobTypeOption,
  deleteJobTypeOption,
  resetJobTypeOptions,
  SEED_JOB_TYPES,
  type JobTypeOption,
  type OpRecipeStep,
} from "@/data/jewels-job-types";
import { useJobTypeOptions } from "@/data/jewels-job-types-react";

/* Settings → Production → Job Types.
   The editable list of production-card templates. Each entry carries
   label, short label, SLA targets (base + rush days), batch default,
   casting flag, AND an editable operation recipe (ops). A type with
   zero ops can't be saved — cards created from it would have no
   workflow steps to walk. */
export function JewelsJobTypes() {
  const toast = useToast();
  const jobTypes = useJobTypeOptions();

  const [showForm, setShowForm] = useState(false);
  const [editingValue, setEditingValue] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [shortLabel, setShortLabel] = useState("");
  const [baseDays, setBaseDays] = useState(7);
  const [rushDays, setRushDays] = useState(3);
  const [defaultBatch, setDefaultBatch] = useState(false);
  const [involvesCasting, setInvolvesCasting] = useState(false);
  const [defaultBatchQty, setDefaultBatchQty] = useState<number | undefined>(undefined);
  const [family, setFamily] = useState<"build" | "service">("build");
  const [madeToOrder, setMadeToOrder] = useState(false);
  const [ops, setOps] = useState<OpRecipeStep[]>([]);

  const isSeed = (v: string) => SEED_JOB_TYPES.some((jt) => jt.value === v);

  const resetForm = () => {
    setShowForm(false);
    setEditingValue(null);
    setLabel("");
    setShortLabel("");
    setBaseDays(7);
    setRushDays(3);
    setDefaultBatch(false);
    setInvolvesCasting(false);
    setDefaultBatchQty(undefined);
    setFamily("build");
    setMadeToOrder(false);
    setOps([]);
  };

  const openAdd = () => {
    resetForm();
    /* Seed new types with a sensible starting recipe (Stock-build) so the
       user starts from something real instead of an empty list that would
       produce un-advanceable cards. Looked up by value — index positions
       shift as seeds grow. */
    setOps([...(SEED_JOB_TYPES.find((s) => s.value === "Stock-build") ?? SEED_JOB_TYPES[0]).ops]);
    setShowForm(true);
  };

  const openEdit = (jt: JobTypeOption) => {
    setEditingValue(jt.value);
    setLabel(jt.label);
    setShortLabel(jt.shortLabel);
    setBaseDays(jt.baseDays);
    setRushDays(jt.rushDays);
    setDefaultBatch(jt.defaultBatch);
    setInvolvesCasting(jt.involvesCasting);
    setDefaultBatchQty(jt.defaultBatchQty);
    setFamily(jt.family ?? "build");
    setMadeToOrder(jt.madeToOrder ?? false);
    setOps([...jt.ops]);
    setShowForm(true);
  };

  /* Ops row helpers */
  const addOp = () => setOps((prev) => [...prev, { code: "", label: "" }]);
  const removeOp = (i: number) => setOps((prev) => prev.filter((_, idx) => idx !== i));
  const updateOp = (i: number, field: "code" | "label", val: string) =>
    setOps((prev) => prev.map((o, idx) => (idx === i ? { ...o, [field]: val } : o)));
  const moveOp = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= ops.length) return;
    setOps((prev) => {
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  const opsValid = ops.length > 0 && ops.every((o) => o.code.trim().length > 0 && o.label.trim().length > 0);
  const canSave = label.trim().length > 0 && shortLabel.trim().length > 0 && baseDays > 0 && rushDays > 0 && opsValid;

  const save = () => {
    if (!canSave) return;
    const trimmedOps = ops.map((o) => ({ code: o.code.trim(), label: o.label.trim() }));
    if (editingValue) {
      updateJobTypeOption(editingValue, {
        label: label.trim(),
        shortLabel: shortLabel.trim(),
        ops: trimmedOps,
        baseDays,
        rushDays,
        defaultBatch,
        involvesCasting,
        defaultBatchQty: defaultBatch ? (defaultBatchQty ?? 20) : undefined,
        family,
        madeToOrder,
      });
      toast.show(`Updated "${label.trim()}"`);
    } else {
      const slug = label.trim();
      const ok = addJobTypeOption({
        value: slug,
        label: label.trim(),
        shortLabel: shortLabel.trim(),
        ops: trimmedOps,
        baseDays,
        rushDays,
        defaultBatch,
        involvesCasting,
        defaultBatchQty: defaultBatch ? (defaultBatchQty ?? 20) : undefined,
        family,
        madeToOrder,
      });
      if (!ok) {
        toast.show(`"${slug}" already exists`, "error");
        return;
      }
      toast.show(`Added "${label.trim()}"`);
    }
    resetForm();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 mb-1">
        <div className="text-[11px] text-gray-500 leading-relaxed">
          The production-card templates. Each type has an operation recipe, SLA targets, and costing flags. The dropdown on the New Card dialog pulls from this list.
        </div>
        <button
          onClick={openAdd}
          className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500 shrink-0"
        >
          + Add type
        </button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
          <span className="w-6 text-center">#</span>
          <span className="flex-1 ml-2">Name</span>
          <span className="w-16 ml-2">Chip</span>
          <span className="w-14 ml-2 text-center">Family</span>
          <span className="w-12 ml-2 text-right">Base</span>
          <span className="w-12 ml-2 text-right">Rush</span>
          <span className="w-12 ml-2 text-center">Batch</span>
          <span className="w-14 ml-2 text-center">Casting</span>
          <span className="w-[70px]" />
        </div>
        {jobTypes.map((jt, i) => (
          <div key={jt.value} className="group flex items-center px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
            <span className="w-6 text-center text-[10px] text-gray-400 tabular-nums">{i + 1}</span>
            <span className="flex-1 ml-2 text-[11px] text-gray-800">{jt.label}{jt.madeToOrder && <span className="ml-1.5 text-[8px] font-medium text-gray-600 bg-gray-100 border border-gray-200 px-1 py-px rounded uppercase tracking-wide" title="Made to order — carries the complexity pick">MTO</span>}</span>
            <span className="w-16 ml-2 font-mono text-[10px] text-gray-500">{jt.shortLabel}</span>
            <span className="w-14 ml-2 text-center text-[10px]">
              {(jt.family ?? "build") === "service" ? <span className="text-teal-600">Service</span> : <span className="text-gray-500">Build</span>}
            </span>
            <span className="w-12 ml-2 text-right text-[10px] text-gray-600 tabular-nums">{jt.baseDays}d</span>
            <span className="w-12 ml-2 text-right text-[10px] text-amber-600 tabular-nums">{jt.rushDays}d</span>
            <span className="w-12 ml-2 text-center text-[10px]">
              {jt.defaultBatch ? <span className="text-gray-600">Yes</span> : <span className="text-gray-300">—</span>}
            </span>
            <span className="w-14 ml-2 text-center text-[10px]">
              {jt.involvesCasting ? <span className="text-gray-600">Yes</span> : <span className="text-gray-300">—</span>}
            </span>
            <span className="w-[70px] flex items-center gap-1 justify-end shrink-0">
              <button
                onClick={() => openEdit(jt)}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
              <button
                onClick={() => { deleteJobTypeOption(jt.value); toast.show(`Removed "${jt.label}"`); }}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500"
              >
                Delete
              </button>
            </span>
          </div>
        ))}
      </div>

      {showForm && (
        <div className="bg-white border border-gray-200 rounded-lg px-4 py-3 space-y-3">
          <div className="text-[11px] font-semibold text-gray-700">{editingValue ? `Edit ${editingValue}` : "New job type"}</div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Name</label>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Custom new piece"
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Chip label (short)</label>
              <input
                value={shortLabel}
                onChange={(e) => setShortLabel(e.target.value)}
                placeholder="Custom"
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none font-mono"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Family</label>
              <select
                value={family}
                onChange={(e) => setFamily(e.target.value as "build" | "service")}
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none"
              >
                <option value="build">Build — makes a new piece</option>
                <option value="service">Service — works on the client&apos;s own piece</option>
              </select>
              <div className="text-[9px] text-gray-400 mt-0.5">Service types are always a single piece and never show a sales channel on the New Card form.</div>
            </div>
            <div className="flex items-end pb-5">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={madeToOrder}
                  onChange={(e) => setMadeToOrder(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-gray-300 accent-accent"
                />
                <span className="text-[10px] text-gray-600">Made to order — carries the complexity pick</span>
              </label>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Base days</label>
              <input
                type="number"
                min={1}
                value={baseDays}
                onChange={(e) => setBaseDays(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Rush days</label>
              <input
                type="number"
                min={1}
                value={rushDays}
                onChange={(e) => setRushDays(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none tabular-nums"
              />
            </div>
            <div className="flex items-end pb-0.5">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={defaultBatch}
                  onChange={(e) => setDefaultBatch(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-gray-300 accent-accent"
                />
                <span className="text-[10px] text-gray-600">Batch default</span>
              </label>
              {defaultBatch && (
                <input
                  type="number"
                  min={1}
                  value={defaultBatchQty ?? 20}
                  onChange={(e) => setDefaultBatchQty(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-12 ml-1.5 px-1.5 py-0.5 text-[10px] border border-gray-200 rounded focus:border-gray-400 outline-none tabular-nums"
                  title="Default batch quantity"
                />
              )}
            </div>
            <div className="flex items-end pb-0.5">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={involvesCasting}
                  onChange={(e) => setInvolvesCasting(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-[10px] text-gray-600">Involves casting</span>
              </label>
            </div>
          </div>
          {/* ── Operation recipe editor ── */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] font-medium text-gray-600">
                Operation steps ({ops.length})
                {ops.length === 0 && <span className="text-red-500 ml-1">— at least 1 step required</span>}
              </label>
              <button type="button" onClick={addOp} className="px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500">
                + Add step
              </button>
            </div>
            <div className="space-y-1 max-h-[200px] overflow-y-auto">
              {ops.map((o, i) => (
                <div key={i} className="flex items-center gap-1">
                  <span className="w-4 text-[9px] text-gray-400 text-center tabular-nums shrink-0">{i + 1}</span>
                  <input
                    value={o.code}
                    onChange={(e) => updateOp(i, "code", e.target.value)}
                    placeholder="DSG-CAD"
                    className="w-24 px-1.5 py-1 text-[10px] font-mono border border-gray-200 rounded focus:border-gray-400 outline-none"
                  />
                  <input
                    value={o.label}
                    onChange={(e) => updateOp(i, "label", e.target.value)}
                    placeholder="CAD Modeling"
                    className="flex-1 px-1.5 py-1 text-[10px] border border-gray-200 rounded focus:border-gray-400 outline-none"
                  />
                  <button type="button" onClick={() => moveOp(i, -1)} disabled={i === 0} className="px-1 py-0.5 text-[9px] text-gray-400 hover:text-gray-600 disabled:opacity-20">↑</button>
                  <button type="button" onClick={() => moveOp(i, 1)} disabled={i === ops.length - 1} className="px-1 py-0.5 text-[9px] text-gray-400 hover:text-gray-600 disabled:opacity-20">↓</button>
                  <button type="button" onClick={() => removeOp(i)} className="px-1 py-0.5 text-[9px] text-red-400 hover:text-red-600">×</button>
                </div>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={save}
              disabled={!canSave}
              className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40"
              title={!opsValid ? "At least 1 operation step with code + label is required" : undefined}
            >
              {editingValue ? "Save changes" : "Add type"}
            </button>
            <button onClick={resetForm} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
          </div>
        </div>
      )}

      <ResetFooter
        onReset={() => { resetJobTypeOptions(); toast.show("Job types reset to defaults"); }}
        note="Edits are saved on this device. The production card template dropdown updates instantly."
        what="all Job Types"
      />
    </div>
  );
}

/* ── Two-click reset footer — prevents accidental data loss ────────── */
function ResetFooter({ onReset, note, what }: { onReset: () => void; note: string; what: string }) {
  const [confirming, setConfirming] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const startConfirm = () => {
    setConfirming(true);
    timer.current = setTimeout(() => setConfirming(false), 4000);
  };
  const doReset = () => { setConfirming(false); if (timer.current) clearTimeout(timer.current); onReset(); };
  return (
    <div className="flex items-center justify-between text-[10px] text-gray-400 leading-relaxed">
      <span>{note}</span>
      {confirming ? (
        <span className="flex items-center gap-1.5 shrink-0">
          <span className="text-red-500 font-medium">Reset {what}?</span>
          <button onClick={doReset} className="px-2 py-1 rounded border border-red-300 bg-red-50 hover:bg-red-100 text-red-600 font-medium">Yes, reset</button>
          <button onClick={() => setConfirming(false)} className="px-2 py-1 rounded border border-gray-200 hover:bg-gray-50 text-gray-500">Cancel</button>
        </span>
      ) : (
        <button onClick={startConfirm} className="px-2 py-1 rounded border border-gray-200 hover:bg-gray-50 text-gray-500 shrink-0">Reset to defaults</button>
      )}
    </div>
  );
}
