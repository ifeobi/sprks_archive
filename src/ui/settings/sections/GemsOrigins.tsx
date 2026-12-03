"use client";

import {
  GEM_ORIGINS,
  COUNTRY_BY_CODE,
  GEM_COUNTRIES,
} from "@/data/gems-settings";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <div className="text-[14px] font-bold text-gray-800">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{desc}</div>
    </div>
  );
}

export function GemsOrigins() {
  /* Group by country */
  const grouped: Record<string, typeof GEM_ORIGINS> = {};
  for (const o of GEM_ORIGINS) {
    if (!grouped[o.country]) grouped[o.country] = [];
    grouped[o.country].push(o);
  }
  const sortedCountries = Object.keys(grouped).sort((a, b) => {
    const ca = COUNTRY_BY_CODE[a]?.name ?? a;
    const cb = COUNTRY_BY_CODE[b]?.name ?? b;
    return ca.localeCompare(cb);
  });

  return (
    <div className="space-y-3">
      <SectionHeader
        title="Origins"
        desc="Country → region → mine catalogue. Premium tier reflects market reputation: benchmark sources (Burma ruby, Kashmir sapphire, Colombian emerald) command 3–5× over equivalent quality from secondary sources."
      />
      <div className="border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-[11px]">
          <thead className="bg-gray-50">
            <tr className="text-[9px] uppercase tracking-wider font-semibold text-gray-400">
              <th className="text-left px-3 py-2">Country</th>
              <th className="text-left px-2 py-2">Region</th>
              <th className="text-left px-2 py-2">Premium</th>
              <th className="text-left px-2 py-2">Mines</th>
              <th className="text-left px-3 py-2">Varieties</th>
            </tr>
          </thead>
          <tbody>
            {sortedCountries.flatMap((country) =>
              grouped[country].map((o, i) => (
                <tr key={`${country}-${o.region}`} className="border-t border-gray-100 hover:bg-gray-50/60">
                  <td className="px-3 py-1.5 text-[10px] text-gray-700">
                    {i === 0 && (
                      <>
                        <span className="mr-1">{COUNTRY_BY_CODE[country]?.flag}</span>
                        {COUNTRY_BY_CODE[country]?.name}
                      </>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-[10px] text-gray-700 font-medium">{o.region}</td>
                  <td className="px-2 py-1.5">
                    <span
                      className={
                        "text-[9px] font-semibold uppercase px-1.5 py-px rounded " +
                        (o.premium === "benchmark"
                          ? "bg-orange-50 text-orange-700"
                          : o.premium === "premium"
                          ? "bg-blue-50 text-blue-700"
                          : "bg-gray-100 text-gray-600")
                      }
                    >
                      {o.premium}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-[10px] text-gray-500">
                    {(o.mines ?? []).slice(0, 2).join(", ")}
                    {o.mines && o.mines.length > 2 && ` +${o.mines.length - 2}`}
                  </td>
                  <td className="px-3 py-1.5 text-[10px] text-gray-500 italic">
                    {o.varieties.slice(0, 4).join(", ")}
                    {o.varieties.length > 4 && ` +${o.varieties.length - 4}`}
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
      <div className="text-[10px] text-gray-400 italic">
        {GEM_ORIGINS.length} regions across {sortedCountries.length} countries · {GEM_COUNTRIES.length}{" "}
        countries available in the picker.
      </div>
    </div>
  );
}
