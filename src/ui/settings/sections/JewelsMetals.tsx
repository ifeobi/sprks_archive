"use client";

import { useState, useRef, useEffect } from "react";
import { useToast } from "@/ui/Toast";
import {
  useMetalOptions,
  getMetalOptions,
  addMetalOption,
  updateMetalOption,
  deleteMetalOption,
  resetMetalOptions,
  suggestMetalCode,
  suggestMetalLabel,
  SEED_METALS,
  type MetalOption,
} from "@/data/jewels-metals";

const KARATS = ["18K", "14K", "9K", "Platinum", "Silver 925"];
const COLORS = ["White", "Yellow", "Rose"];

function isColorless(karat: string): boolean {
  return /platinum/i.test(karat) || /925|silver/i.test(karat);
}

/* Settings → Production → Metals.
   The editable list of metals selectable on a production card. The model
   enforces Ben's rule: a metal is ONE karat with one or two colours, so
   two-tone is always same-karat (18W/18Y) — 14 can never pair with 18. */
export function JewelsMetals() {
  const toast = useToast();
  const metals = useMetalOptions();

  const [showForm, setShowForm] = useState(false);
  const [editingCode, setEditingCode] = useState<string | null>(null); // null = adding
  const [karat, setKarat] = useState("18K");
  const [colors, setColors] = useState<string[]>(["White"]);
  const [code, setCode] = useState("18W");
  const [label, setLabel] = useState("18K White gold");

  const colorless = isColorless(karat);
  const isSeed = (c: string) => SEED_METALS.some((m) => m.code === c);

  /* Recompute suggestions when karat / colours change. */
  const applyKarat = (k: string) => {
    const nextColors = isColorless(k) ? [] : colors.length ? colors.slice(0, 2) : ["White"];
    setKarat(k);
    setColors(nextColors);
    setCode(suggestMetalCode(k, nextColors));
    setLabel(suggestMetalLabel(k, nextColors));
  };

  const toggleColor = (c: string) => {
    let next: string[];
    if (colors.includes(c)) next = colors.filter((x) => x !== c);
    else if (colors.length >= 2) next = [colors[1], c]; // keep last + new → max 2
    else next = [...colors, c];
    setColors(next);
    setCode(suggestMetalCode(karat, next));
    setLabel(suggestMetalLabel(karat, next));
  };

  const resetForm = () => {
    setShowForm(false);
    setEditingCode(null);
    setKarat("18K");
    setColors(["White"]);
    setCode("18W");
    setLabel("18K White gold");
  };

  const openAdd = () => {
    resetForm();
    setShowForm(true);
  };

  const openEdit = (m: MetalOption) => {
    setEditingCode(m.code);
    setKarat(m.karat);
    setColors(m.colors);
    setCode(m.code);
    setLabel(m.label);
    setShowForm(true);
  };

  const canSave = code.trim().length > 0 && label.trim().length > 0 && (colorless || colors.length >= 1);

  const save = () => {
    if (!canSave) return;
    const opt: MetalOption = { code: code.trim(), karat, colors: colorless ? [] : colors, label: label.trim() };
    if (editingCode) {
      if (opt.code !== editingCode) {
        /* Code changed — delete-old + add-new to avoid key/value mismatch corruption */
        if (getMetalOptions().some((m) => m.code === opt.code && m.code !== editingCode)) {
          toast.show(`Code "${opt.code}" already exists`, "error");
          return;
        }
        deleteMetalOption(editingCode);
        addMetalOption(opt);
        toast.show(`Renamed ${editingCode} → ${opt.code} — cards already created with ${editingCode} keep the old code`, "warn");
      } else {
        updateMetalOption(editingCode, opt);
        toast.show(`Updated "${opt.label}"`);
      }
    } else {
      const ok = addMetalOption(opt);
      if (!ok) {
        toast.show(`Code "${opt.code}" already exists`, "error");
        return;
      }
      toast.show(`Added "${opt.label}"`);
    }
    resetForm();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="text-[11px] text-gray-500 leading-relaxed">
          The metals you can pick on a production card. Two-tone is always the <strong>same karat</strong> in
          two colours (18 white + 18 yellow) — you can't mix 14 with 18.
        </div>
        <button
          onClick={openAdd}
          className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500 shrink-0"
        >
          + Add metal
        </button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
          <span className="w-6 text-center">#</span>
          <span className="w-20 ml-2">Code</span>
          <span className="flex-1 ml-2">Name</span>
          <span className="w-16 ml-2">Karat</span>
          <span className="w-24 ml-2">Colour</span>
          <span className="w-[70px]" />
        </div>
        {metals.map((m, i) => (
          <div key={m.code} className="group flex items-center px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
            <span className="w-6 text-center text-[10px] text-gray-400 tabular-nums">{i + 1}</span>
            <span className="w-20 ml-2 font-mono text-[10px] text-gray-700">{m.code}</span>
            <span className="flex-1 ml-2 text-[11px] text-gray-800">{m.label}</span>
            <span className="w-16 ml-2 text-[10px] text-gray-500">{m.karat}</span>
            <span className="w-24 ml-2 text-[10px] text-gray-500">
              {m.colors.length ? m.colors.join(" / ") : <span className="text-gray-300">—</span>}
              {m.colors.length === 2 && <span className="ml-1 text-[8px] text-gray-500 font-medium">two-tone</span>}
            </span>
            <span className="w-[70px] flex items-center gap-1 justify-end shrink-0">
              <button
                onClick={() => openEdit(m)}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
              <button
                onClick={() => { deleteMetalOption(m.code); toast.show(`Removed "${m.label}"`); }}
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
          <div className="text-[11px] font-semibold text-gray-700">{editingCode ? `Edit ${editingCode}` : "New metal"}</div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Karat</label>
              <select
                value={KARATS.includes(karat) ? karat : "18K"}
                onChange={(e) => applyKarat(e.target.value)}
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none"
              >
                {KARATS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">
                Colour {colorless ? "(none)" : "(1 or 2 — two-tone)"}
              </label>
              <div className="flex items-center gap-1.5 h-[28px]">
                {COLORS.map((c) => {
                  const on = colors.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      disabled={colorless}
                      onClick={() => toggleColor(c)}
                      className={
                        "px-2 py-1 text-[10px] rounded border transition-colors " +
                        (colorless
                          ? "border-gray-100 text-gray-300 cursor-not-allowed"
                          : on
                            ? "border-accent-ring bg-blue-50 text-accent-ink font-medium"
                            : "border-gray-200 text-gray-500 hover:bg-gray-50")
                      }
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Code (shown on cards)</label>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="18W"
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none font-mono"
              />
              {editingCode && code.trim() !== editingCode && (
                <div className="text-[9px] text-amber-600 mt-0.5">Existing cards keep {editingCode} — only new cards use the new code.</div>
              )}
            </div>
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Name</label>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="18K White gold"
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none"
              />
            </div>
          </div>
          <div className="text-[10px] text-gray-400">Picker shows: <span className="font-medium text-gray-600">{label || "—"} · {code || "—"}</span></div>
          <div className="flex items-center gap-2">
            <button
              onClick={save}
              disabled={!canSave}
              className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40"
            >
              {editingCode ? "Save changes" : "Add metal"}
            </button>
            <button onClick={resetForm} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
          </div>
        </div>
      )}

      <ResetFooter
        onReset={() => { resetMetalOptions(); toast.show("Metals reset to defaults"); }}
        note="Edits are saved on this device. The production card picker updates instantly."
        what="all Metals"
      />
    </div>
  );
}

function ResetFooter({ onReset, note, what }: { onReset: () => void; note: string; what: string }) {
  const [confirming, setConfirming] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const startConfirm = () => { setConfirming(true); timer.current = setTimeout(() => setConfirming(false), 4000); };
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
