"use client";

import { useToast } from "@/ui/Toast";
import {
  QUALITY_CATEGORIES,
} from "@/data/carats-settings";

export function CaratsQuality() {
  const toast = useToast();
  /* Quality categories are an INTERNAL classification with rich rules
     (color/clarity/make/BGM ranges + notes), so adding or editing one needs
     the full category editor — not wired yet. These are honest stubs, NOT
     placebos: no fake "added"/"saved" success. The list is read-only for now. */
  const editorPending = () =>
    toast.show("The quality-category editor (color / clarity / make / BGM rules) isn't wired yet — categories are read-only for now.", "info");

  return (
    <div className="max-w-3xl space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">Business classification for parcels. Each category defines which color + clarity + make + BGM ranges qualify. Stones are auto-assigned the highest matching category. Evaluation order: A → B+ → B- → C → R (first match wins). Not used for singles — singles will use DMDX specification categories.</div>
        <button onClick={editorPending} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500 shrink-0 self-start mt-1">+ Add</button>
      </div>

      <div className="space-y-2">
        {QUALITY_CATEGORIES.map((cat) => (
          <div key={cat.code} className="group bg-white border border-gray-200 rounded-lg overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-2.5 bg-gray-50 border-b border-gray-100">
              <span className="text-[14px] font-bold text-gray-900 w-8">{cat.code}</span>
              <span className="text-[12px] font-medium text-gray-700">{cat.label}</span>
              <div className="flex-1" />
              <button onClick={editorPending} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500">Edit</button>
            </div>
            <div className="px-4 py-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-[11px]">
              <div>
                <span className="text-gray-400 text-[10px] uppercase font-semibold">Color</span>
                <div className="flex gap-1 mt-0.5">
                  {cat.colorRange.length > 0 ? cat.colorRange.map((c) => (
                    <span key={c} className="px-1.5 py-0.5 bg-gray-100 rounded text-[10px] font-semibold text-gray-700">{c}</span>
                  )) : <span className="text-gray-400 text-[10px]">Any</span>}
                </div>
              </div>
              <div>
                <span className="text-gray-400 text-[10px] uppercase font-semibold">Clarity</span>
                <div className="text-gray-700 mt-0.5">{cat.clarityDesc}</div>
              </div>
              <div>
                <span className="text-gray-400 text-[10px] uppercase font-semibold">Make</span>
                <div className="text-gray-700 mt-0.5">{cat.makeDesc}</div>
              </div>
              <div>
                <span className="text-gray-400 text-[10px] uppercase font-semibold">BGM</span>
                <div className="text-gray-700 mt-0.5">{cat.bgmAllowed ? "Accepted" : "Not allowed"}</div>
              </div>
              <div className="col-span-2">
                <span className="text-gray-400 text-[10px] uppercase font-semibold">Notes</span>
                <div className="text-gray-500 mt-0.5">{cat.notes}</div>
              </div>
            </div>
          </div>
        ))}
      </div>

    </div>
  );
}
