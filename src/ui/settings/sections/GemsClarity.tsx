"use client";

import {
  GEM_SPECIES_VARIETIES,
  CLARITY_TYPE_LABELS,
  CLARITY_TYPE_DESCRIPTIONS,
  PHENOMENA_LABELS,
  TREATMENT_SUMMARY_LABELS,
} from "@/data/gems-settings";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <div className="text-[14px] font-bold text-gray-800">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{desc}</div>
    </div>
  );
}

export function GemsClarity() {
  return (
    <div className="space-y-3">
      <SectionHeader
        title="GIA Clarity Types"
        desc="Coloured-stone clarity is graded relative to species expectation. The same SI grade means very different things on a Type I vs Type III stone."
      />
      <div className="space-y-2">
        {([1, 2, 3] as const).map((t) => (
          <div key={t} className="border border-gray-200 rounded-lg p-3 bg-white">
            <div className="flex items-center gap-2 mb-1">
              <span
                className={
                  "text-[10px] font-bold px-2 py-0.5 rounded uppercase " +
                  (t === 1 ? "bg-emerald-100 text-emerald-700" : t === 2 ? "bg-blue-100 text-blue-700" : "bg-amber-100 text-amber-700")
                }
              >
                Type {t}
              </span>
              <span className="text-[12px] font-semibold text-gray-700">{CLARITY_TYPE_LABELS[t]}</span>
            </div>
            <div className="text-[11px] text-gray-500">{CLARITY_TYPE_DESCRIPTIONS[t]}</div>
            <div className="mt-2 text-[10px] text-gray-400 italic">
              Examples:{" "}
              {GEM_SPECIES_VARIETIES.filter((v) => v.clarityType === t)
                .slice(0, 6)
                .map((v) => v.label)
                .join(", ")}
              …
            </div>
          </div>
        ))}
      </div>

      <SectionHeader
        title="Treatment Summary Tiers"
        desc="Headline category derived from the disclosed treatment codes. Used in list views and for legal disclosure."
      />
      <div className="grid grid-cols-2 gap-2">
        {(["none", "minor", "moderate", "significant"] as const).map((t) => (
          <div key={t} className="border border-gray-200 rounded-md p-2.5 bg-white">
            <div className="flex items-center gap-2">
              <span
                className={
                  "w-2 h-2 rounded-full " +
                  (t === "none"
                    ? "bg-emerald-500"
                    : t === "minor"
                    ? "bg-accent"
                    : t === "moderate"
                    ? "bg-amber-500"
                    : "bg-red-500")
                }
              />
              <span className="text-[11px] font-medium text-gray-700">{TREATMENT_SUMMARY_LABELS[t]}</span>
            </div>
          </div>
        ))}
      </div>

      <SectionHeader
        title="Phenomena"
        desc="Optical effects exhibited by some stones. When a stone has a phenomenon, it gets the ★ badge in the list and a dedicated section in the detail panel."
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
        {(Object.keys(PHENOMENA_LABELS) as Array<keyof typeof PHENOMENA_LABELS>).map((p) => (
          <div key={p} className="border border-gray-200 rounded-md p-2 bg-white text-[10px] text-gray-700">
            ★ {PHENOMENA_LABELS[p]}
          </div>
        ))}
      </div>
    </div>
  );
}
