"use client";

/* ═══ FancyColorPicker — shared GIA fancy color selection component ═══
   Two modes:
   1. Settings → Carats → Color: mode="full" with educational descriptions
   2. Singles detail panel: mode="compact" for quick selection

   Two clean override modes:
   - GIA Strict (default): impossible combos + non-adjacent modifiers blocked
   - Override: everything clickable, result badge shows GIA / Non-standard / Not GIA

   Blocking in strict mode covers:
   - Intensity × primary impossibility (e.g., Fancy Vivid Brown)
   - Modifier × primary non-adjacency on the GIA hue wheel (e.g., Violetish Green)
   - Same color as modifier + primary (Brownish + Brown = nonsense, always blocked) */

import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import {
  FANCY_INTENSITIES,
  FANCY_COLOR_COMPONENTS,
  GIA_27_HUES,
  OVERTONES,
  ARGYLE_BROWN_SCALE,
  buildFancyAbbrev,
  buildFancyFullName,
  validateFancyColor,
  checkIntensityPrimary,
  checkModifierPrimaryPair,
  type FancyColorValidation,
} from "@/data/carats-settings";

/* ─── Types ─── */

type PickerMode = "full" | "compact";

type FancyColorPickerProps = {
  mode: PickerMode;
  value?: string;
  onChange?: (abbrev: string, fullName: string, validation: FancyColorValidation) => void;
  strictMode?: boolean;
  onStrictModeChange?: (v: boolean) => void;
};

/* ─── Constants ─── */

const ACTIVE_INTENSITIES = FANCY_INTENSITIES.filter((i) => i.isActive);
const ACTIVE_PRIMARIES = FANCY_COLOR_COMPONENTS.filter((c) => c.isActive && c.asPrimary);
const ACTIVE_MODIFIERS = FANCY_COLOR_COMPONENTS.filter((c) => c.isActive && c.asModifier && c.modifierName);
const MATRIX_PRIMARIES = ACTIVE_PRIMARIES.filter((c) => c.abbrev !== "Chm");

const INTENSITY_GROUPS = [
  { label: "Below Fancy", desc: "No \"Fancy\" prefix on cert", codes: ["Fnt", "VL", "Lt"] },
  { label: "Standard", desc: "The \"Fancy\" prefix begins here", codes: ["FL", "F"] },
  { label: "High Saturation", desc: "Strong color presence", codes: ["FI", "FV"] },
  { label: "Dark Tone", desc: "Dark-toned variants", codes: ["FDp", "FDk"] },
];

/* ─── Parse abbreviation back into selections ─── */
function parseAbbrev(code: string): { intensity: string | null; modifiers: string[]; primaries: string[] } {
  if (!code) return { intensity: null, modifiers: [], primaries: [] };
  const intensityCodes = ACTIVE_INTENSITIES.map((i) => i.code).sort((a, b) => b.length - a.length);
  let rest = code;
  let intensity: string | null = null;
  for (const ic of intensityCodes) {
    if (rest.startsWith(ic)) {
      intensity = ic;
      rest = rest.slice(ic.length);
      break;
    }
  }
  if (!intensity) return { intensity: null, modifiers: [], primaries: [] };

  const allTokens = [
    ...ACTIVE_MODIFIERS.filter((m) => m.modifierAbbrev).map((m) => ({ token: m.modifierAbbrev!, type: "mod" as const })),
    ...ACTIVE_PRIMARIES.map((p) => ({ token: p.abbrev, type: "pri" as const })),
  ].sort((a, b) => b.token.length - a.token.length);

  const modifiers: string[] = [];
  const primaries: string[] = [];
  while (rest.length > 0) {
    let matched = false;
    for (const { token, type } of allTokens) {
      if (rest.startsWith(token)) {
        if (type === "mod") modifiers.push(token);
        else primaries.push(token);
        rest = rest.slice(token.length);
        matched = true;
        break;
      }
    }
    if (!matched) break;
  }
  return { intensity, modifiers, primaries };
}

/* ─── Component ─── */

export function FancyColorPicker({
  mode,
  value,
  onChange,
  strictMode: strictModeProp,
  onStrictModeChange,
}: FancyColorPickerProps) {
  const [internalStrict, setInternalStrict] = useState(true);
  const strict = strictModeProp ?? internalStrict;
  const setStrict = onStrictModeChange ?? setInternalStrict;

  const [selectedIntensity, setSelectedIntensity] = useState<string | null>(null);
  const [selectedModifiers, setSelectedModifiers] = useState<string[]>([]);
  const [selectedPrimaries, setSelectedPrimaries] = useState<string[]>([]);

  /* ── Parse value prop whenever it changes ──
     Uses a ref to track the last parsed value so we re-parse when the parent
     passes in a different stone's color (e.g., user clicks a different row
     and reopens the picker). Empty / undefined values do NOT clear current
     selections — they only trigger a parse when a real abbreviation arrives. */
  const lastParsedRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (value && value !== lastParsedRef.current) {
      const parsed = parseAbbrev(value);
      lastParsedRef.current = value;
      if (parsed.intensity) {
        setSelectedIntensity(parsed.intensity);
        setSelectedModifiers(parsed.modifiers);
        setSelectedPrimaries(parsed.primaries);
      }
    }
  }, [value]);

  const toggleModifier = useCallback((abbrev: string) => {
    setSelectedModifiers((prev) =>
      prev.includes(abbrev) ? prev.filter((m) => m !== abbrev) : prev.length < 2 ? [...prev, abbrev] : prev
    );
  }, []);

  const togglePrimary = useCallback((abbrev: string) => {
    setSelectedPrimaries((prev) =>
      prev.includes(abbrev) ? prev.filter((p) => p !== abbrev) : prev.length < 2 ? [...prev, abbrev] : prev
    );
  }, []);

  const reset = useCallback(() => {
    setSelectedIntensity(null);
    setSelectedModifiers([]);
    setSelectedPrimaries([]);
  }, []);

  /* ── Derived ── */
  const intObj = useMemo(() => ACTIVE_INTENSITIES.find((i) => i.code === selectedIntensity), [selectedIntensity]);
  const modObjs = useMemo(
    () => selectedModifiers.map((a) => ACTIVE_MODIFIERS.find((m) => m.modifierAbbrev === a)!).filter(Boolean),
    [selectedModifiers],
  );
  const priObjs = useMemo(
    () => selectedPrimaries.map((a) => ACTIVE_PRIMARIES.find((p) => p.abbrev === a)!).filter(Boolean),
    [selectedPrimaries],
  );

  const hasResult = !!(intObj && priObjs.length > 0);
  const abbrevResult = hasResult && intObj
    ? buildFancyAbbrev(intObj.code, modObjs.map((m) => m.modifierAbbrev!), ...priObjs.map((p) => p.abbrev))
    : "";
  const fullResult = hasResult && intObj
    ? buildFancyFullName(intObj.label, modObjs.map((m) => m.modifierName!), ...priObjs.map((p) => p.name))
    : "";
  const validation = useMemo(
    () => validateFancyColor(selectedIntensity, selectedModifiers, selectedPrimaries),
    [selectedIntensity, selectedModifiers, selectedPrimaries],
  );
  const isNonGia = !!(hasResult && validation.status === "non-standard");
  const isImpossible = !!(hasResult && validation.status === "impossible");
  const isChampagne = selectedPrimaries.includes("Chm");

  const handleConfirm = useCallback(() => {
    if (hasResult && onChange) onChange(abbrevResult, fullResult, validation);
  }, [hasResult, onChange, abbrevResult, fullResult, validation]);

  /* ── Blocking — ONLY in strict mode. Override = everything clickable. ── */
  const isIntensityBlocked = useCallback((code: string): boolean => {
    if (!strict) return false;
    return selectedPrimaries.some((pa) => checkIntensityPrimary(code, pa) === "impossible");
  }, [selectedPrimaries, strict]);

  const isModifierBlocked = useCallback((modAbbrev: string): boolean => {
    // Always block: same color as modifier + primary (Brownish + Brown)
    const comp = ACTIVE_MODIFIERS.find((m) => m.modifierAbbrev === modAbbrev);
    if (comp && selectedPrimaries.includes(comp.abbrev)) return true;
    // Strict mode: also block non-adjacent modifier+primary pairs
    if (strict && selectedPrimaries.length > 0) {
      return selectedPrimaries.every((pa) => checkModifierPrimaryPair(modAbbrev, pa) !== "gia");
    }
    return false;
  }, [selectedPrimaries, strict]);

  const isPrimaryBlocked = useCallback((priAbbrev: string): boolean => {
    // Always block: same color as modifier + primary
    const comp = ACTIVE_PRIMARIES.find((p) => p.abbrev === priAbbrev);
    if (comp && comp.modifierAbbrev && selectedModifiers.includes(comp.modifierAbbrev)) return true;
    if (!strict) return false;
    // Strict: block impossible intensity+primary
    if (selectedIntensity && checkIntensityPrimary(selectedIntensity, priAbbrev) === "impossible") return true;
    // Strict: block non-adjacent modifiers with this primary
    if (selectedModifiers.length > 0) {
      return selectedModifiers.some((ma) => checkModifierPrimaryPair(ma, priAbbrev) !== "gia");
    }
    return false;
  }, [selectedIntensity, selectedModifiers, strict]);

  const handleMatrixClick = useCallback((intensityCode: string, priAbbrev: string) => {
    if (strict && checkIntensityPrimary(intensityCode, priAbbrev) === "impossible") return;
    setSelectedIntensity(intensityCode);
    setSelectedModifiers([]);
    setSelectedPrimaries([priAbbrev]);
  }, [strict]);

  /* ── Swatch ── */
  const rawColors = [...modObjs.map((m) => m.cssColor), ...priObjs.map((p) => p.cssColor)];
  const swatchGradient = rawColors.length > 1 ? `linear-gradient(135deg, ${rawColors.join(", ")})` : rawColors[0] || "#f3f4f6";
  /* Intensity-aware filter for realistic stone preview */
  const swatchFilter = (() => {
    if (!intObj) return "saturate(1)";
    const map: Record<string, string> = {
      Fnt: "brightness(1.45) saturate(0.40)", VL: "brightness(1.30) saturate(0.55)",
      Lt: "brightness(1.18) saturate(0.75)", FL: "brightness(1.08) saturate(0.90)",
      F: "saturate(1)", FI: "saturate(1.25) brightness(0.95)",
      FV: "saturate(1.55) brightness(0.92)", FDp: "saturate(1.30) brightness(0.65)",
      FDk: "saturate(0.85) brightness(0.50)",
    };
    return map[intObj.code] || "saturate(1)";
  })();

  /* ═══ RENDER ═══ */
  const full = mode === "full";
  const chipPad = full ? "px-2.5 py-1.5" : "px-1.5 py-1";
  const chipText = full ? "text-[11px]" : "text-[10px]";

  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
      {/* ── Header ── */}
      <div className="px-4 py-2 bg-gray-50 border-b border-gray-100 flex items-center gap-3">
        <span className={"font-medium " + (full ? "text-[11px] text-gray-700" : "text-[10px] text-gray-500")}>
          Fancy Color
        </span>
        <div className="flex-1" />
        {/* Mode toggle — segmented control, both states always visible.
            Labeled GIA / Non-GIA so the choice reads unambiguously even
            for new users who don't know what the picker can do. */}
        <div
          className="inline-flex items-center bg-gray-100 border border-gray-200 rounded-md p-0.5 shrink-0"
          role="radiogroup"
          aria-label="Color standard"
        >
          <button
            onClick={() => setStrict(true)}
            role="radio"
            aria-checked={strict}
            title="GIA Strict — blocks impossible combinations"
            className={"px-2.5 py-1 rounded text-[10px] font-bold uppercase tracking-wide transition-all " +
              (strict ? "bg-emerald-500 text-white shadow-sm" : "text-gray-500 hover:text-gray-700")}
          >
            GIA
          </button>
          <button
            onClick={() => setStrict(false)}
            role="radio"
            aria-checked={!strict}
            title="Non-GIA — allow any combination (HRD, IGI, in-house grading)"
            className={"px-2.5 py-1 rounded text-[10px] font-bold uppercase tracking-wide transition-all " +
              (!strict ? "bg-amber-500 text-white shadow-sm" : "text-gray-500 hover:text-gray-700")}
          >
            Non-GIA
          </button>
        </div>
        {(selectedIntensity || selectedModifiers.length > 0 || selectedPrimaries.length > 0) && (
          <button onClick={reset} className="px-2 py-0.5 text-[10px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500 shrink-0">Reset</button>
        )}
      </div>
      {/* Mode helper text — one short sentence per mode. */}
      <div className={"px-4 py-1 border-b border-gray-100 text-[10px] " +
        (strict ? "bg-emerald-50/50 text-emerald-700" : "bg-amber-50/60 text-amber-700")}>
        {strict
          ? "Only valid GIA combinations are clickable. Switch to Non-GIA for HRD, IGI, or in-house colors."
          : "Any combination is clickable — the result badge shows whether it matches a GIA standard."}
      </div>

      <div className={"space-y-3 " + (full ? "p-4" : "p-3")}>
        {/* ━━━ Step 1: Intensity ━━━ */}
        <div>
          <StepLabel n={1} label="Intensity" hint={full ? "first 3 have no \"Fancy\" prefix on cert" : undefined} />
          {full ? (
            <div className="space-y-2">
              {INTENSITY_GROUPS.map((g) => {
                const items = g.codes.map((c) => ACTIVE_INTENSITIES.find((i) => i.code === c)!).filter(Boolean);
                return (
                  <div key={g.label}>
                    <div className="text-[9px] text-gray-400 mb-1">{g.label} <span className="text-gray-300">{g.desc}</span></div>
                    <div className="flex flex-wrap gap-1.5">
                      {items.map((i) => {
                        const sel = selectedIntensity === i.code;
                        const blk = isIntensityBlocked(i.code);
                        return (
                          <button key={i.code} onClick={() => !blk && setSelectedIntensity(sel ? null : i.code)} disabled={blk}
                            className={`rounded-md border ${chipText} font-medium transition-all text-left ${chipPad} ` +
                              (sel ? "border-gray-700 bg-gray-800 text-white shadow-sm"
                                : blk ? "border-gray-100 bg-gray-50 text-gray-300 cursor-not-allowed"
                                : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")}>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[10px] font-bold">{i.code}</span>
                              {!i.hasFancyPrefix && !blk && (
                                <span className={"text-[8px] px-1 py-0 rounded " + (sel ? "bg-white/20 text-gray-300" : "bg-amber-100 text-amber-600")}>no prefix</span>
                              )}
                            </div>
                            <div className={"text-[9px] mt-0.5 " + (sel ? "text-gray-300" : blk ? "text-gray-300" : "text-gray-500")}>{i.label}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1">
              {ACTIVE_INTENSITIES.map((i) => {
                const sel = selectedIntensity === i.code;
                const blk = isIntensityBlocked(i.code);
                return (
                  <button key={i.code} onClick={() => !blk && setSelectedIntensity(sel ? null : i.code)} disabled={blk}
                    className={`rounded-md border ${chipText} font-medium transition-all ${chipPad} ` +
                      (sel ? "border-gray-700 bg-gray-800 text-white shadow-sm"
                        : blk ? "border-gray-100 bg-gray-50 text-gray-300 cursor-not-allowed"
                        : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")}>
                    <span className="font-mono font-bold">{i.code}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* ━━━ Step 2: Modifier(s) — full color bars ━━━ */}
        <div>
          <StepLabel n={2} label="Modifier(s)" hint={full ? "optional, max 2 — secondary color influence" : "optional, max 2"} />
          <div className="flex flex-wrap gap-1.5">
            {ACTIVE_MODIFIERS.map((m) => {
              const sel = selectedModifiers.includes(m.modifierAbbrev!);
              const blk = !sel && isModifierBlocked(m.modifierAbbrev!);
              const atMax = !sel && selectedModifiers.length >= 2;
              const dis = blk || atMax;
              return (
                <button key={m.modifierAbbrev} onClick={() => !dis && toggleModifier(m.modifierAbbrev!)} disabled={dis}
                  className={"rounded-md border font-medium transition-all flex items-center gap-0 overflow-hidden " + chipText + " " +
                    (sel ? "border-gray-700 bg-gray-800 text-white shadow-sm"
                      : dis ? "border-gray-100 bg-gray-50 text-gray-300 cursor-not-allowed"
                      : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")}>
                  <span className={"shrink-0 self-stretch " + (full ? "w-3" : "w-2.5")}
                    style={{ backgroundColor: dis ? "#e5e7eb" : m.cssColor }} />
                  <div className={full ? "px-2 py-1.5" : "px-1.5 py-1"}>
                    <div className="font-mono text-[10px] font-bold leading-tight">{m.modifierAbbrev}</div>
                    {full && <div className={"text-[9px] leading-tight " + (dis ? "text-gray-300" : sel ? "text-gray-300" : "text-gray-400")}>{m.modifierName}</div>}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* ━━━ Step 3: Primary Color(s) — full color bars ━━━ */}
        <div>
          <StepLabel n={3} label="Primary Color" hint={full ? "select 1, or 2 for hyphenated (last = dominant)" : "1 or 2"} />
          <div className="flex flex-wrap gap-1.5">
            {ACTIVE_PRIMARIES.map((p) => {
              const sel = selectedPrimaries.includes(p.abbrev);
              const blk = !sel && isPrimaryBlocked(p.abbrev);
              const atMax = !sel && selectedPrimaries.length >= 2;
              const dis = blk || atMax;
              const isHrd = p.abbrev === "Chm";
              const isWhite = p.abbrev === "W";
              return (
                <button key={p.abbrev} onClick={() => !dis && togglePrimary(p.abbrev)} disabled={dis}
                  className={"rounded-md border font-medium transition-all flex items-center gap-0 overflow-hidden " + chipText + " " +
                    (sel ? "border-gray-700 bg-gray-800 text-white shadow-sm"
                      : dis ? "border-gray-100 bg-gray-50 text-gray-300 cursor-not-allowed"
                      : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50")}>
                  <span
                    className={"shrink-0 self-stretch " + (full ? "w-3" : "w-2.5") + (isWhite && !dis ? " border-r border-gray-200" : "")}
                    style={{
                      backgroundColor: dis ? "#e5e7eb" : p.cssColor,
                      ...(isWhite && !dis ? { background: "repeating-linear-gradient(45deg, #f9fafb, #f9fafb 2px, #e5e7eb 2px, #e5e7eb 4px)" } : {}),
                    }}
                  />
                  <div className={full ? "px-2 py-1.5" : "px-1.5 py-1"}>
                    <div className="font-mono text-[10px] font-bold leading-tight flex items-center gap-1">
                      {p.abbrev}
                      {isHrd && !sel && <span className="text-[7px] px-1 py-0 rounded bg-amber-100 text-amber-500 font-sans">HRD</span>}
                    </div>
                    {full && <div className={"text-[9px] leading-tight " + (dis ? "text-gray-300" : sel ? "text-gray-300" : "text-gray-400")}>{p.name}</div>}
                  </div>
                </button>
              );
            })}
          </div>
          {priObjs.length === 2 && (
            <div className="mt-1.5 ml-1 text-[9px] text-gray-400">
              Hyphenated: {priObjs.map((p) => p.name).join("-")} (last = dominant)
            </div>
          )}
        </div>

        {/* ━━━ Result Panel ━━━ */}
        <div className="rounded-xl border-2 overflow-hidden transition-all"
          style={{ borderColor: hasResult ? (isImpossible ? "#fca5a5" : isNonGia || isChampagne ? "#fcd34d" : "#e5e7eb") : "#e5e7eb" }}>
          <div className="flex items-stretch" style={{ minHeight: full ? 72 : 56 }}>
            <div className={"shrink-0 relative " + (full ? "w-20" : "w-14")} style={{ background: swatchGradient, filter: swatchFilter }}>
              {intObj && <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-white/90 text-[9px] font-bold text-gray-700 shadow-sm">{intObj.code}</div>}
            </div>
            <div className="flex-1 p-3 bg-white flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className={"font-mono font-bold tracking-wide text-gray-900 " + (full ? "text-[20px]" : "text-[16px]")}>
                  {hasResult ? abbrevResult : "\u2014"}
                </div>
                <div className={"text-gray-600 mt-0.5 " + (full ? "text-[12px]" : "text-[10px]")}>
                  {hasResult ? fullResult : "Select intensity + primary color"}
                </div>
                {hasResult && full && intObj && (
                  <div className="flex items-center gap-1.5 mt-1.5">
                    <span className="text-[9px] text-gray-400 uppercase">Formula:</span>
                    <span className="font-mono text-[11px]">
                      <span className="text-gray-800 font-bold">{intObj.code}</span>
                      {modObjs.map((m) => <span key={m.modifierAbbrev} className="text-blue-600">{m.modifierAbbrev}</span>)}
                      {priObjs.map((p, i) => <span key={p.abbrev}>{i > 0 && <span className="text-gray-400">-</span>}<span className="text-amber-600 font-bold">{p.abbrev}</span></span>)}
                    </span>
                  </div>
                )}
              </div>
              {hasResult && (
                <div className="shrink-0">
                  {isImpossible
                    ? <span className="text-[9px] px-2 py-1 rounded-md bg-red-50 text-red-600 font-semibold border border-red-200">Not GIA</span>
                    : isNonGia || isChampagne
                    ? <span className="text-[9px] px-2 py-1 rounded-md bg-amber-50 text-amber-600 font-semibold border border-amber-200">Non-standard</span>
                    : <span className="text-[9px] px-2 py-1 rounded-md bg-emerald-50 text-emerald-600 font-semibold border border-emerald-200">GIA</span>}
                </div>
              )}
              {hasResult && !full && onChange && (
                <button onClick={handleConfirm} className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium shrink-0">Set</button>
              )}
            </div>
          </div>
          {hasResult && isImpossible && (
            <div className="px-4 py-2 border-t border-red-200 bg-red-50">
              <div className="text-[10px] text-red-700"><span className="font-semibold">Not GIA</span> <span className="text-red-600">{validation.reason}</span></div>
              {full && validation.educationalNote && <div className="text-[9px] text-red-500 mt-1">{validation.educationalNote}</div>}
            </div>
          )}
          {hasResult && isNonGia && !isImpossible && (
            <div className="px-4 py-2 border-t border-amber-200 bg-amber-50">
              <div className="text-[10px] text-amber-700"><span className="font-semibold">Non-GIA</span> <span className="text-amber-600">{validation.reason}. Some labs (HRD) may use this.</span></div>
              {full && validation.educationalNote && <div className="text-[9px] text-amber-500 mt-1">{validation.educationalNote}</div>}
            </div>
          )}
          {hasResult && isChampagne && !isNonGia && !isImpossible && (
            <div className="px-4 py-2 border-t border-amber-200 bg-amber-50">
              <div className="text-[10px] text-amber-700"><span className="font-semibold">Trade name</span> <span className="text-amber-600">Champagne is Argyle / HRD, not GIA. GIA grades this as Brown.</span></div>
            </div>
          )}
        </div>
      </div>

      {/* ━━━ Interactive Matrix (full only) ━━━ */}
      {full && (
        <div className="border-t border-gray-200">
          <div className="px-4 py-2 bg-gray-50 border-b border-gray-100">
            <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Intensity x Primary Matrix</span>
            <span className="text-[10px] text-gray-400 ml-2">Click a cell to select</span>
          </div>
          <div className="p-4 overflow-x-auto">
            <table className="text-[10px] border-collapse">
              <thead>
                <tr>
                  <th className="px-1.5 py-1 text-left text-[9px] text-gray-400 font-semibold uppercase w-10 sticky left-0 bg-white" />
                  {MATRIX_PRIMARIES.map((p) => (
                    <th key={p.abbrev} className="px-1 py-1 text-center w-8">
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.cssColor }} />
                        <span className="text-[8px] font-bold text-gray-500">{p.abbrev}</span>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ACTIVE_INTENSITIES.map((intensity) => (
                  <tr key={intensity.code}>
                    <td className="px-1.5 py-0.5 text-[9px] font-bold text-gray-600 whitespace-nowrap sticky left-0 bg-white">{intensity.code}</td>
                    {MATRIX_PRIMARIES.map((primary) => {
                      const valid = checkIntensityPrimary(intensity.code, primary.abbrev) === "gia";
                      const isCurrent = selectedIntensity === intensity.code && selectedPrimaries.length === 1 && selectedPrimaries[0] === primary.abbrev && selectedModifiers.length === 0;
                      return (
                        <td key={primary.abbrev} className="px-1 py-0.5 text-center">
                          <button onClick={() => handleMatrixClick(intensity.code, primary.abbrev)} disabled={!valid && strict}
                            className={"w-6 h-6 rounded-md flex items-center justify-center transition-all " +
                              (isCurrent ? "bg-gray-800 ring-2 ring-gray-600 ring-offset-1"
                                : valid ? "hover:bg-gray-100 cursor-pointer"
                                : strict ? "cursor-not-allowed"
                                : "hover:bg-gray-100 cursor-pointer")}
                            title={`${intensity.label} ${primary.name}` + (valid ? "" : " (not GIA)")}>
                            {isCurrent ? <span className="w-2.5 h-2.5 rounded-full bg-white" />
                              : valid ? <span className="w-2 h-2 rounded-full bg-emerald-400" />
                              : !strict ? <span className="w-1.5 h-1.5 rounded-full bg-gray-300" />
                              : <span className="w-1 h-1 rounded-full bg-gray-200" />}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ━━━ Reference Tables (full only) ━━━ */}
      {full && (
        <div className="border-t border-gray-200">
          <details className="group">
            <summary className="px-4 py-2.5 bg-gray-50 text-[10px] font-semibold text-gray-500 cursor-pointer hover:text-gray-700 flex items-center gap-2 select-none">
              <svg className="w-3 h-3 transition-transform group-open:rotate-90 text-gray-400" viewBox="0 0 12 12" fill="currentColor"><path d="M4.5 2l4 4-4 4" stroke="currentColor" strokeWidth="1.5" fill="none"/></svg>
              Reference Tables
              <span className="text-[10px] font-normal text-gray-400">27-hue, adjacency, Argyle, overtones</span>
            </summary>
            <div className="p-4 space-y-4 border-t border-gray-100">
              <div className="bg-white border border-gray-200 rounded-lg p-3">
                <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mb-2">GIA 27-Hue Positions</div>
                <div className="flex flex-wrap gap-0.5">
                  {GIA_27_HUES.map((h) => (
                    <div key={h.name} className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-gray-50 cursor-default">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: h.cssColor }} />
                      <span className="text-[9px] text-gray-600">{h.name}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">Color Components + Abbreviations</div>
                <div className="grid grid-cols-2 gap-px bg-gray-100">
                  {FANCY_COLOR_COMPONENTS.filter((c) => c.isActive).map((c) => (
                    <div key={c.name} className="bg-white flex items-center gap-2 px-3 py-1.5">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: c.cssColor }} />
                      <span className="text-[11px] font-medium text-gray-800 w-16">{c.name}</span>
                      <span className="font-mono text-[10px] text-gray-500 w-8">{c.abbrev}</span>
                      {c.modifierName && <span className="text-[10px] text-gray-400">{c.modifierName} <span className="font-mono">{c.modifierAbbrev}</span></span>}
                      {c.abbrev === "Chm" && <span className="text-[7px] px-1 py-0 rounded bg-amber-100 text-amber-500 ml-1">non-GIA</span>}
                    </div>
                  ))}
                </div>
              </div>
              <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">Modifier Adjacency (valid primaries per GIA hue wheel)</div>
                <div className="divide-y divide-gray-50">
                  {ACTIVE_MODIFIERS.map((m) => (
                    <div key={m.modifierAbbrev} className="flex items-center gap-3 px-3 py-1.5 hover:bg-gray-50/60">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: m.cssColor }} />
                      <span className="text-[10px] font-medium text-gray-700 w-20">{m.modifierName}</span>
                      <span className="font-mono text-[9px] text-gray-400 w-8">{m.modifierAbbrev}</span>
                      <div className="flex flex-wrap gap-1">
                        {ACTIVE_PRIMARIES.filter((p) => checkModifierPrimaryPair(m.modifierAbbrev!, p.abbrev) === "gia").map((p) => (
                          <span key={p.abbrev} className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 font-mono">
                            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: p.cssColor }} />
                            {p.abbrev}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="bg-white border border-gray-200 rounded-lg p-3">
                <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mb-2">
                  Overtones
                  <span className="text-[8px] ml-2 px-1.5 py-0.5 rounded bg-gray-100 text-gray-400 font-normal normal-case">Trade term — NOT on GIA reports</span>
                </div>
                <div className="text-[10px] text-gray-500 mb-2">GIA captures all secondary color info in the modifier system. Overtones are dealer observations tracked as a separate field.</div>
                <div className="flex flex-wrap gap-1">
                  {OVERTONES.map((o) => (<span key={o.name} className="px-2 py-0.5 text-[10px] rounded border border-gray-100 text-gray-600">{o.name}</span>))}
                </div>
              </div>
              <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-center gap-2">
                  <span className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider">Argyle Brown Scale (C1-C7)</span>
                  <span className="text-[8px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-600">Trade names - NOT GIA</span>
                </div>
                <div className="divide-y divide-gray-50">
                  {ARGYLE_BROWN_SCALE.map((c) => (
                    <div key={c.code} className="flex items-center px-3 gap-3 hover:bg-gray-50/60" style={{ height: 28 }}>
                      <span className="w-6 text-[11px] font-bold text-gray-800 font-mono">{c.code}</span>
                      <span className="w-28 text-[10px] font-medium text-amber-700">{c.tradeName}</span>
                      <span className="flex-1 text-[10px] text-gray-500">GIA: {c.giaEquiv}</span>
                    </div>
                  ))}
                </div>
                <div className="px-3 py-2 bg-gray-50 border-t border-gray-100 text-[9px] text-gray-400">
                  From Rio Tinto&apos;s Argyle Mine (closed 2020). GIA never uses &quot;Champagne&quot; or &quot;Cognac&quot;.
                </div>
              </div>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

function StepLabel({ n, label, hint }: { n: number; label: string; hint?: string }) {
  return (
    <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">
      <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-gray-300 text-gray-600 text-[8px] font-bold mr-1.5">{n}</span>
      {label}
      {hint && <span className="font-normal"> — {hint}</span>}
    </div>
  );
}
