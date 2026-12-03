"use client";

import { useState } from "react";
import {
  GEM_SPECIES,
  GEM_SPECIES_VARIETIES,
} from "@/data/gems-settings";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <div className="text-[14px] font-bold text-gray-800">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{desc}</div>
    </div>
  );
}

export function GemsSpecies() {
  const [expanded, setExpanded] = useState<Set<string>>(new Set(["corundum", "beryl"]));
  const toggle = (s: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  };

  const grouped: Record<string, ReturnType<typeof GEM_SPECIES_VARIETIES.filter>> = {};
  for (const sv of GEM_SPECIES_VARIETIES) {
    if (!grouped[sv.species]) grouped[sv.species] = [];
    grouped[sv.species].push(sv);
  }

  return (
    <div className="space-y-3">
      <SectionHeader
        title="Species & Variety Catalogue"
        desc="Coloured-stone classification used everywhere a gem is described. Each variety carries its default clarity type (GIA), default cut style, possible phenomena, and the typical origin countries."
      />
      <div className="border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-[11px]">
          <thead className="bg-gray-50">
            <tr className="text-[9px] uppercase tracking-wider font-semibold text-gray-400">
              <th className="text-left px-3 py-2">Species</th>
              <th className="text-left px-2 py-2">Chemistry</th>
              <th className="text-left px-2 py-2">Mohs</th>
              <th className="text-left px-2 py-2">SG</th>
              <th className="text-right px-3 py-2">Varieties</th>
            </tr>
          </thead>
          <tbody>
            {GEM_SPECIES.filter((s) => grouped[s.species] && grouped[s.species].length > 0).map((s) => {
              const varieties = grouped[s.species] ?? [];
              const isExpanded = expanded.has(s.species);
              return (
                <>
                  <tr
                    key={s.species}
                    className="border-t border-gray-100 hover:bg-gray-50/60 cursor-pointer"
                    onClick={() => toggle(s.species)}
                  >
                    <td className="px-3 py-2 text-[11px] font-medium text-gray-700">
                      <span className="text-[9px] text-gray-400 mr-1.5">{isExpanded ? "▾" : "▸"}</span>
                      {s.label}
                    </td>
                    <td className="px-2 py-2 text-[10px] text-gray-500">{s.chemistry}</td>
                    <td className="px-2 py-2 text-[10px] text-gray-500">{s.moh}</td>
                    <td className="px-2 py-2 text-[10px] text-gray-500">{s.sg}</td>
                    <td className="px-3 py-2 text-right text-[10px] text-gray-600 tabular-nums">
                      {varieties.length}
                    </td>
                  </tr>
                  {isExpanded &&
                    varieties.map((v) => (
                      <tr key={v.variety} className="border-t border-gray-50 bg-gray-50/40">
                        <td className="pl-9 pr-3 py-1.5 text-[10px] text-gray-700">{v.label}</td>
                        <td className="px-2 py-1.5 text-[9px] text-gray-500">
                          Type {v.clarityType}
                        </td>
                        <td className="px-2 py-1.5 text-[9px] text-gray-500 capitalize">
                          {v.defaultCutStyle.replace(/-/g, " ")}
                        </td>
                        <td className="px-2 py-1.5 text-[9px] text-gray-500">
                          {(v.phenomenaPossible ?? []).map((p) => "★").join("")}
                        </td>
                        <td className="px-3 py-1.5 text-right text-[9px] text-gray-400">
                          {(v.defaultOriginCountries ?? []).slice(0, 4).join(" ")}
                          {v.defaultOriginCountries && v.defaultOriginCountries.length > 4 && " …"}
                        </td>
                      </tr>
                    ))}
                </>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="text-[10px] text-gray-400 italic">
        {GEM_SPECIES_VARIETIES.length} varieties across {GEM_SPECIES.filter((s) => grouped[s.species]).length} species.
      </div>
    </div>
  );
}
