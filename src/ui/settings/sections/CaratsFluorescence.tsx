"use client";

import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";

/* ═══ CaratsFluorescence — GIA fluorescence grades ═══

   Fluorescence is the visible glow a diamond emits under UV light.
   GIA grades: None, Faint, Medium, Strong, Very Strong. Affects price:
   Strong/Very Strong can discount 5–15% on D-H colors but has no effect
   (or positive) on lower colors. This section defines the grade table,
   trade synonyms, and per-entity price adjustment factors. */

type Grade = {
  code: "None" | "Faint" | "Medium" | "Strong" | "Very Strong";
  synonyms: string[];
  desc: string;
  tone: PillTone;
  adjDGH: string;       // price adjustment for D-G/H colors
  adjIMore: string;     // price adjustment for I+ colors
};

const GRADES: Grade[] = [
  {
    code: "None",
    synonyms: ["Nil", "Nil Fluo", "Negl"],
    desc: "No visible reaction under long-wave UV. Preferred for high-color investment stones.",
    tone: "green",
    adjDGH: "±0%",
    adjIMore: "±0%",
  },
  {
    code: "Faint",
    synonyms: ["Very Slight", "VSL"],
    desc: "Barely visible glow, undetectable without UV lamp. No price impact in any color.",
    tone: "green",
    adjDGH: "±0%",
    adjIMore: "±0%",
  },
  {
    code: "Medium",
    synonyms: ["MED", "Med Blue"],
    desc: "Visible blue glow under UV. Minor discount on top colors; neutral mid-range.",
    tone: "blue",
    adjDGH: "−3% to −5%",
    adjIMore: "±0%",
  },
  {
    code: "Strong",
    synonyms: ["STR", "ST", "Strong Blue"],
    desc: "Clearly visible blue glow. 5–10% discount on D-F, can mask color positively on I+.",
    tone: "orange",
    adjDGH: "−5% to −10%",
    adjIMore: "+1% to +3%",
  },
  {
    code: "Very Strong",
    synonyms: ["VST", "VS Flu"],
    desc: "Intense glow, sometimes milky under UV (rare). Heavy discount on top colors.",
    tone: "red",
    adjDGH: "−10% to −15%",
    adjIMore: "±0% to +2%",
  },
];

export function CaratsFluorescence() {
  const toast = useToast();
  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        GIA fluorescence grades for white diamonds. Stored per singles stone under <code className="font-mono text-[10px] bg-gray-100 px-1 py-0.5 rounded">Single.fluorescence</code>.
        Price adjustment factors feed the Singles price engine.
      </div>

      {/* ── Grade table ── */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
          <span className="w-24">Grade</span>
          <span className="flex-1">Trade synonyms</span>
          <span className="w-28 text-right">D–G/H adj.</span>
          <span className="w-28 text-right">I and below</span>
          <span className="w-14" />
        </div>
        {GRADES.map((g) => (
          <div key={g.code} className="group px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
            <div className="flex items-center gap-3">
              <div className="w-24">
                <Pill t={g.tone}>{g.code}</Pill>
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[11px] text-gray-700 truncate">
                  {g.synonyms.join(" · ")}
                </div>
                <div className="text-[10px] text-gray-400 mt-0.5 truncate">{g.desc}</div>
              </div>
              <div className="w-28 text-right text-[11px] tabular-nums font-medium text-gray-700">{g.adjDGH}</div>
              <div className="w-28 text-right text-[11px] tabular-nums text-gray-600">{g.adjIMore}</div>
              <span className="w-14 flex items-center justify-end shrink-0">
                <button
                  onClick={() => toast.show(`Edit ${g.code}`)}
                  className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
                >
                  Edit
                </button>
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* ── Policy ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Fluorescence policy</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          {([
            { label: "Required on every singles stone", value: "Yes",  desc: "Field is mandatory at intake; cannot save stone without a grade" },
            { label: "Allow UNKNOWN grade",              value: "No",   desc: "If lab cert doesn't state, request re-cert rather than default" },
            { label: "Apply discount automatically",     value: "On",   desc: "Price engine reads this table and multiplies base price" },
            { label: "Buyer notice threshold",           value: "Strong + D-F", desc: "Trigger a disclaimer on quotes when stone meets this threshold" },
          ] as const).map((r) => (
            <div key={r.label} className="flex items-center gap-3 py-0.5">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
                <div className="text-[10px] text-gray-400">{r.desc}</div>
              </div>
              <span className="text-[11px] font-medium text-gray-700 text-right">{r.value}</span>
              <button
                onClick={() => toast.show(`Edit ${r.label}`)}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
