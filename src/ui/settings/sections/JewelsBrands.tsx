"use client";

import { useState, useRef, useEffect } from "react";
import { useToast } from "@/ui/Toast";
import {
  useBrandOptions,
  getBrandOptions,
  addBrandOption,
  updateBrandOption,
  deleteBrandOption,
  resetBrandOptions,
  SEED_BRANDS,
  type BrandOption,
} from "@/data/jewels-brands";

/* Settings → Production → Brands.
   The brand a piece is made / sold under, chosen on a production card.
   Brand / source = the storefront a card is filed under (hallmark brand, or referring site). */
export function JewelsBrands() {
  const toast = useToast();
  const brands = useBrandOptions();

  const [showForm, setShowForm] = useState(false);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");

  const resetForm = () => { setShowForm(false); setEditingCode(null); setCode(""); setLabel(""); };
  const openAdd = () => { resetForm(); setShowForm(true); };
  const openEdit = (b: BrandOption) => { setEditingCode(b.code); setCode(b.code); setLabel(b.label); setShowForm(true); };

  const canSave = code.trim().length > 0 && label.trim().length > 0;

  const save = () => {
    if (!canSave) return;
    const opt: BrandOption = { code: code.trim().toUpperCase(), label: label.trim() };
    if (editingCode) {
      if (opt.code !== editingCode) {
        /* Code changed — delete-old + add-new to avoid key/value mismatch corruption */
        if (getBrandOptions().some((b) => b.code === opt.code && b.code !== editingCode)) {
          toast.show(`Code "${opt.code}" already exists`, "error");
          return;
        }
        deleteBrandOption(editingCode);
        addBrandOption(opt);
        toast.show(`Renamed ${editingCode} → ${opt.code} — cards already created with ${editingCode} keep the old code`, "warn");
      } else {
        updateBrandOption(editingCode, opt);
        toast.show(`Updated "${opt.label}"`);
      }
    } else {
      const ok = addBrandOption(opt);
      if (!ok) { toast.show(`Code "${opt.code}" already exists`, "error"); return; }
      toast.show(`Added "${opt.label}"`);
    }
    resetForm();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="text-[11px] text-gray-500 mb-1 leading-relaxed">
          The brand / source a production card is filed under — the name on the piece for your jewelry
          brands, or the storefront a client came from for the diamond sites. "No brand / white-label" is
          for clients who bring their own brand.
        </div>
        <button
          onClick={openAdd}
          className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500 shrink-0"
        >
          + Add brand
        </button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
          <span className="w-6 text-center">#</span>
          <span className="w-20 ml-2">Code</span>
          <span className="flex-1 ml-2">Name</span>
          <span className="w-[70px]" />
        </div>
        {brands.map((b, i) => (
          <div key={b.code} className="group flex items-center px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
            <span className="w-6 text-center text-[10px] text-gray-400 tabular-nums">{i + 1}</span>
            <span className="w-20 ml-2 font-mono text-[10px] text-gray-700">{b.code}</span>
            <span className="flex-1 ml-2 text-[11px] text-gray-800">{b.label}</span>
            <span className="w-[70px] flex items-center gap-1 justify-end shrink-0">
              <button
                onClick={() => openEdit(b)}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
              <button
                onClick={() => { deleteBrandOption(b.code); toast.show(`Removed "${b.label}"`); }}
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
          <div className="text-[11px] font-semibold text-gray-700">{editingCode ? `Edit ${editingCode}` : "New brand"}</div>
          <div className="grid grid-cols-[100px_1fr] gap-2">
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Code</label>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="HD"
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none font-mono uppercase"
              />
              {editingCode && code.trim().toUpperCase() !== editingCode && (
                <div className="text-[9px] text-amber-600 mt-0.5">Existing cards keep {editingCode} — only new cards use the new code.</div>
              )}
            </div>
            <div>
              <label className="block text-[10px] font-medium text-gray-600 mb-0.5">Name</label>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="HD — Hartenstein"
                className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded focus:border-gray-400 outline-none"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={save}
              disabled={!canSave}
              className="px-3 py-1.5 text-[10px] font-medium rounded bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-40"
            >
              {editingCode ? "Save changes" : "Add brand"}
            </button>
            <button onClick={resetForm} className="px-2 py-1.5 text-[10px] text-gray-400 hover:text-gray-600">Cancel</button>
          </div>
        </div>
      )}

      <ResetFooter
        onReset={() => { resetBrandOptions(); toast.show("Brands reset to defaults"); }}
        note="Edits are saved on this device. The production card picker updates instantly."
        what="all Brands"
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
