"use client";

import { GEM_TREATMENTS } from "@/data/gems-settings";

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div>
      <div className="text-[14px] font-bold text-gray-800">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{desc}</div>
    </div>
  );
}

export function GemsTreatments() {
  return (
    <div className="space-y-3">
      <SectionHeader
        title="Treatments — CIBJO Disclosure Codes"
        desc="Standardised disclosure codes from AGTA / CIBJO / ICA. Every gem must declare at least one treatment code — N for untreated, or one or more explicit codes. Treatment severity drives the headline summary tier."
      />
      <div className="space-y-1.5">
        {GEM_TREATMENTS.map((t) => (
          <div key={t.code} className="border border-gray-200 rounded-md p-2.5 bg-white flex gap-3 items-start">
            <span
              className={
                "text-[11px] font-mono font-bold px-2 py-0.5 rounded shrink-0 " +
                (t.isUntreated
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-gray-100 text-gray-700")
              }
            >
              {t.code}
            </span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-gray-700">{t.label}</span>
                <span
                  className={
                    "text-[9px] font-semibold uppercase ml-auto " +
                    (t.defaultSeverity === "none"
                      ? "text-emerald-600"
                      : t.defaultSeverity === "minor"
                      ? "text-blue-600"
                      : t.defaultSeverity === "moderate"
                      ? "text-amber-600"
                      : "text-red-600")
                  }
                >
                  {t.defaultSeverity}
                </span>
              </div>
              <div className="text-[10px] text-gray-500 mt-0.5">{t.description}</div>
              {t.commonFor !== "all" && (t.commonFor as string[]).length > 0 && (
                <div className="text-[9px] text-gray-400 mt-1">
                  Common for: {(t.commonFor as string[]).slice(0, 5).join(", ")}
                  {(t.commonFor as string[]).length > 5 && ` +${(t.commonFor as string[]).length - 5}`}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="text-[10px] text-gray-400 italic">{GEM_TREATMENTS.length} treatment codes (CIBJO/AGTA standard).</div>
    </div>
  );
}
