"use client";

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import { SHAPES } from "@/data/carats-settings";
import {
  catalogActiveHydrated,
  toggleCatalogActive,
  useCaratsCatalogs,
} from "@/data/carats-catalogs";

export function CaratsShapes() {
  const toast = useToast();
  /* Persisted toggles — gate reads behind `ready` for hydration safety. */
  const ready = useCaratsCatalogs();
  const [showDisabledShapes, setShowDisabledShapes] = useState(false);

  const isActive = (code: string, seed: boolean) =>
    catalogActiveHydrated(ready, `shape:${code}`, seed);
  const activeShapes = SHAPES.filter((s) => isActive(s.code, s.isActive));
  const disabledShapes = SHAPES.filter((s) => !isActive(s.code, s.isActive));

  /* Shapes are a CLOSED RapNet / GIA enum — the RapNet name exports straight to
     listings and cert formatting reads the code, so an operator may switch which
     standard shapes are in use but can't invent new ones. "Add" is honest. */
  const shapeClosed = () =>
    toast.show("Shape is a fixed RapNet/GIA field — toggle which standard shapes you use; new ones can't be added.", "info");

  return (
    <div className="max-w-4xl space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">Standard shape catalog. Round Brilliant is the only shape with a CUT grade. GIA name is the cert name, RapNet name is what gets uploaded to RapNet listings. Toggle which shapes you trade in.</div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-gray-900">Active Shapes</span>
            <span className="text-[10px] text-gray-400 ml-2">{activeShapes.length} active</span>
          </div>
          <button onClick={shapeClosed} className="px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-500">+ Add</button>
        </div>
        <table className="w-full text-[11px]">
          <thead>
            <tr className="bg-gray-50/50 text-[9px] text-gray-400 uppercase tracking-wider">
              <th className="px-3 py-1.5 text-left font-semibold w-16">Code</th>
              <th className="px-3 py-1.5 text-left font-semibold">GIA Name</th>
              <th className="px-3 py-1.5 text-left font-semibold">RapNet Name</th>
              <th className="px-3 py-1.5 text-center font-semibold w-16">CUT</th>
              <th className="px-3 py-1.5 text-left font-semibold w-20">Measure</th>
              <th className="px-3 py-1.5 w-24"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {activeShapes.map((s) => (
              <tr key={s.code} className="group hover:bg-gray-50/60" style={{ height: 30 }}>
                <td className="px-3 font-mono text-[10px] text-gray-500">{s.code}</td>
                <td className="px-3 text-gray-800 font-medium">{s.name}</td>
                <td className="px-3 text-gray-600">{s.rapnetName}</td>
                <td className="px-3 text-center">
                  {s.hasCutGrade ? (
                    <span className="text-[9px] font-semibold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded">YES</span>
                  ) : (
                    <span className="text-[9px] text-gray-400">—</span>
                  )}
                </td>
                <td className="px-3 text-[10px] text-gray-500">{s.measurementFormat}</td>
                <td className="px-3">
                  <span className="flex items-center justify-end">
                    <button onClick={() => toggleCatalogActive(`shape:${s.code}`, true)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-red-200 hover:bg-red-50 text-red-500">Off</button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {/* Disabled shapes */}
        {disabledShapes.length > 0 && (
          <>
            <button
              onClick={() => setShowDisabledShapes(!showDisabledShapes)}
              className="w-full px-4 py-1.5 text-[10px] text-gray-400 hover:text-gray-600 hover:bg-gray-50 border-t border-gray-100 text-left"
            >
              {showDisabledShapes ? "Hide" : "Show"} {disabledShapes.length} disabled shape{disabledShapes.length !== 1 ? "s" : ""}
            </button>
            {showDisabledShapes && (
              <table className="w-full text-[11px] bg-gray-50/50">
                <tbody className="divide-y divide-gray-100">
                  {disabledShapes.map((s) => (
                    <tr key={s.code} className="group opacity-60" style={{ height: 30 }}>
                      <td className="px-3 font-mono text-[10px] text-gray-400 w-16">{s.code}</td>
                      <td className="px-3 text-gray-500">{s.name}</td>
                      <td className="px-3 text-gray-400">{s.rapnetName}</td>
                      <td className="px-3 text-center w-16"><span className="text-[9px] text-gray-400">—</span></td>
                      <td className="px-3 text-[10px] text-gray-400 w-20">{s.measurementFormat}</td>
                      <td className="px-3 w-24">
                        <span className="flex items-center justify-end">
                          <button onClick={() => toggleCatalogActive(`shape:${s.code}`, false)} className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-emerald-200 hover:bg-emerald-50 text-emerald-600">On</button>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>
    </div>
  );
}
