"use client";

import { useToast } from "@/ui/Toast";
import {
  LAB_FINISH_SCALES,
  LAB_FLUORESCENCE_SCALES,
  DISPLAY_CONVENTIONS,
} from "@/data/carats-settings";
import {
  catalogActiveHydrated,
  toggleCatalogActive,
  useCaratsCatalogs,
} from "@/data/carats-catalogs";

function GradeChip({
  code,
  label,
  isActive,
  onToggle,
  wide = false,
}: {
  code: string;
  label: string;
  isActive: boolean;
  onToggle: () => void;
  wide?: boolean;
}) {
  return (
    <button
      onClick={onToggle}
      className={
        "px-2.5 py-1.5 rounded-md border text-[11px] font-medium transition-all " +
        (wide ? "min-w-[80px] " : "min-w-[40px] ") +
        (isActive
          ? "border-gray-300 bg-white text-gray-900 hover:bg-gray-50 shadow-sm"
          : "border-gray-100 bg-gray-50 text-gray-400 hover:bg-gray-100")
      }
      title={label}
    >
      {code}
    </button>
  );
}

export function CaratsGrades() {
  const toast = useToast();
  /* Persisted grade toggles — gate reads behind `ready` for hydration safety. */
  const ready = useCaratsCatalogs();

  /* Lab grading scales (GIA/HRD/IGI cut/polish/symmetry/fluorescence) are
     defined by the labs — an operator chooses WHICH grades to display, but
     can't invent grades (that would diverge from cert data). So "Add" is
     honest, and the chips are real persisted toggles. */
  const gradesClosed = () =>
    toast.show("Lab grading scales are set by the labs (GIA/HRD/IGI) — toggle which grades you display; new ones can't be added.", "info");

  return (
    <div className="max-w-3xl space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">Per-lab grading scales for Cut (rounds only), Polish, Symmetry, and Fluorescence. Abbreviation rules: finish = always 2 letters (G → GD), fluorescence = always 3 letters (N → NON).</div>

      {/* Display conventions reminder */}
      <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 text-[11px] text-gray-600 leading-relaxed">
        <strong>Display rules:</strong> Finish grades use <strong>{DISPLAY_CONVENTIONS.finishGradeLetters}-letter</strong> abbreviations.
        Fluorescence uses <strong>{DISPLAY_CONVENTIONS.fluorescenceLetters}-letter</strong> abbreviations.
        Make column shows <strong>CUT{DISPLAY_CONVENTIONS.makeSeparator}POL{DISPLAY_CONVENTIONS.makeSeparator}SYM</strong> — fancies show <strong>{DISPLAY_CONVENTIONS.makeMissingCut}{DISPLAY_CONVENTIONS.makeSeparator}POL{DISPLAY_CONVENTIONS.makeSeparator}SYM</strong> (missing CUT).
      </div>

      {/* Per-lab tabs */}
      {["GIA", "HRD", "IGI"].map((labCode) => {
        const finishScales = LAB_FINISH_SCALES.filter((s) => s.lab === labCode);
        const flScale = LAB_FLUORESCENCE_SCALES.find((s) => s.lab === labCode);
        return (
          <div key={labCode} className="bg-white border border-gray-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200">
              <span className="text-[12px] font-semibold text-gray-900">{labCode}</span>
            </div>
            <div className="p-4 space-y-3">
              {/* Finish: Cut / Polish / Symmetry */}
              {(["cut", "polish", "symmetry"] as const).map((field) => {
                const scale = finishScales.find((s) => s.field === field);
                if (!scale) return null;
                return (
                  <div key={field}>
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider flex-1">
                        {field === "cut" ? "Cut / Proportions (Round only)" : field.charAt(0).toUpperCase() + field.slice(1)}
                      </span>
                      <button onClick={gradesClosed} className="text-[10px] text-gray-400 hover:text-gray-600">+ Add</button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {scale.grades.map((g) => {
                        const key = `grade:${labCode}:${field}:${g.code}`;
                        const active = catalogActiveHydrated(ready, key, g.isActive);
                        return <GradeChip key={g.code} code={g.code} label={g.label} isActive={active} onToggle={() => toggleCatalogActive(key, active)} />;
                      })}
                    </div>
                  </div>
                );
              })}
              {/* Fluorescence */}
              {flScale && (
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider flex-1">Fluorescence</span>
                    <button onClick={gradesClosed} className="text-[10px] text-gray-400 hover:text-gray-600">+ Add</button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {flScale.grades.map((g) => {
                      const key = `fl:${labCode}:${g.code}`;
                      const active = catalogActiveHydrated(ready, key, g.isActive);
                      return <GradeChip key={g.code} code={g.code} label={g.label} isActive={active} onToggle={() => toggleCatalogActive(key, active)} />;
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
