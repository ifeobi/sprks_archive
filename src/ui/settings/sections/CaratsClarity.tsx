"use client";

import {
  CLARITY_GRADES,
  CLARITY_SUBGRADE_MODIFIERS,
  EYE_CLEAN_OPTIONS,
  INCLUSION_TYPES,
  INCLUSION_SEVERITIES,
  TABLE_INCLUSION_POSITIONS,
} from "@/data/carats-settings";

function Toggle({
  value,
  onChange,
  small = false,
  readOnly = false,
}: {
  value: boolean;
  onChange?: () => void;
  small?: boolean;
  readOnly?: boolean;
}) {
  const track =
    "rounded-full transition-colors relative shrink-0 " +
    (small ? "w-7 h-3.5 " : "w-8 h-[18px] ") +
    (value ? "bg-emerald-500" : "bg-gray-200");
  const knob = (
    <span
      className={
        "absolute rounded-full bg-white shadow-sm transition-all " +
        (small
          ? "w-2.5 h-2.5 top-[2px] " + (value ? "left-[14px]" : "left-[2px]")
          : "w-3.5 h-3.5 top-[2px] " + (value ? "left-[16px]" : "left-[2px]"))
      }
    />
  );
  /* Read-only: a non-interactive indicator, not a button that looks clickable
     but can't flip (the placebo we're removing). */
  if (readOnly) {
    return (
      <span className={track + " inline-block align-middle opacity-70 cursor-default"} aria-readonly="true">
        {knob}
      </span>
    );
  }
  return (
    <button onClick={onChange} className={track}>
      {knob}
    </button>
  );
}

export function CaratsClarity() {

  return (
    <div className="max-w-4xl space-y-5">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">GIA clarity scale FL through I3, sub-grade modifiers (+/-), eye-clean assessment, and inclusion characterization. The clarity grade is universal across labs — but the sub-grading and inclusion mapping varies by trader.</div>

      {/* ── 1. Clarity Scale ── */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Clarity Scale</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {/* No group stripe — settings tables are configuration, not
              data (STATUS_SEMANTICS.md §3 Settings). Group header label
              alone is enough. 2026-04-23. */}
          {(["Flawless", "VVS", "VS", "SI", "Included"] as const).map((group) => {
            const grades = CLARITY_GRADES.filter((c) => c.group === group);
            return (
              <div key={group}>
                <div className="px-4 py-1.5 bg-gray-50/70 border-b border-gray-100">
                  <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">{group}</span>
                </div>
                <div className="divide-y divide-gray-50">
                  {grades.map((c) => (
                    <div key={c.code} className={"flex items-center px-4 hover:bg-gray-50/60 " + (c.isActive ? "" : "opacity-35")} style={{ height: 32 }}>
                      <span className="w-12 text-[12px] font-bold text-gray-900 tabular-nums">{c.code}</span>
                      <span className="w-[220px] text-[11px] text-gray-600">{c.label}</span>
                      <span className="flex-1 text-[10px] text-gray-400">{c.desc}</span>
                      {c.alias && <span className="text-[9px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-400 ml-2">= {c.alias}</span>}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── 2. Sub-grade Modifiers (+/-) ── */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Sub-grade Modifiers (+/-)</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4">
          <div className="text-[10px] text-gray-500 mb-3">Used in the Indian sightholder trade (KGK, SRK, Hari Krishna) to indicate where a stone falls within its clarity grade. A VS2- means "low VS2, borderline SI1". +/- notation in stone records isn't wired yet — this shows the current default.</div>
          <div className="flex items-center gap-3 mb-3">
            <Toggle value={CLARITY_SUBGRADE_MODIFIERS.enabled} readOnly />
            <span className="text-[11px] text-gray-700 font-medium">Enable +/- sub-grades</span>
          </div>
          <div className="flex gap-2">
            {CLARITY_SUBGRADE_MODIFIERS.options.map((opt) => (
              <div key={opt.code || "std"} className="flex-1 rounded-lg border border-gray-100 p-3 text-center">
                <div className="text-[14px] font-bold text-gray-800 font-mono">{opt.code || "—"}</div>
                <div className="text-[10px] text-gray-500 mt-0.5">{opt.label}</div>
                <div className="text-[9px] text-gray-400 mt-1">{opt.desc}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 bg-gray-50 rounded-md p-2.5 text-[10px] text-gray-500">
            <strong>Example:</strong> VS2+ = strong VS2 (closer to VS1) · VS2 = standard · VS2- = low VS2 (borderline SI1)
          </div>
        </div>
      </div>

      {/* ── 3. Eye Clean Assessment ── */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Eye Clean Assessment</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2 bg-gray-50 border-b border-gray-100 text-[10px] text-gray-500">
            RapNet 5-value standard. Assessed at 6-12 inches, face-up, 20/20 vision, daylight equivalent lighting.
          </div>
          <div className="divide-y divide-gray-50">
            {EYE_CLEAN_OPTIONS.map((e, i) => {
              const barWidth = [100, 75, 50, 25, 0][i] || 0;
              const barColor = ["bg-emerald-400", "bg-emerald-300", "bg-amber-300", "bg-orange-300", "bg-red-300"][i] || "";
              return (
                <div key={e.code} className="flex items-center px-4 gap-3 hover:bg-gray-50/60" style={{ height: 36 }}>
                  <span className="w-10 text-[12px] font-bold text-gray-800 font-mono">{e.code}</span>
                  <span className="w-20 text-[11px] font-medium text-gray-700">{e.label}</span>
                  <div className="w-20 shrink-0">
                    <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${barWidth}%` }} />
                    </div>
                  </div>
                  <span className="flex-1 text-[10px] text-gray-500">{e.desc}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── 4. Inclusion Types (Key to Symbols) — reference only ── */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Inclusion Types (GIA Key to Symbols)</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4">
          <div className="text-[10px] text-gray-500 mb-3">Reference chart — GIA standard abbreviations for inclusions and blemishes as they appear on certificates.</div>
          <div className="grid grid-cols-2 gap-4">
            {(["internal", "external"] as const).map((cat) => (
              <div key={cat}>
                <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">{cat === "internal" ? "Internal (inclusions)" : "External (blemishes)"}</div>
                <div className="space-y-0.5">
                  {INCLUSION_TYPES.filter((t) => t.category === cat).map((t) => (
                    <div key={t.code} className="flex items-center gap-2 px-2 py-1">
                      <span className="font-mono text-[10px] text-gray-500 w-10">{t.code}</span>
                      <span className="text-[11px] text-gray-700">{t.name}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── 5. Inclusion Position & Severity ── */}
      <div>
        <div className="text-[11px] font-semibold text-gray-700 mb-2">Inclusion Position & Severity</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-4">
          <div className="text-[10px] text-gray-500">RapNet standard for B2B listings. Black inclusions are more undesirable (higher contrast). Position + severity encoded as BT0–BT3, WT0–WT3, etc.</div>

          {/* Severity scale reference */}
          <div className="flex gap-2">
            {INCLUSION_SEVERITIES.map((s) => (
              <div key={s.code} className="flex-1 text-center rounded border border-gray-100 py-2">
                <div className="text-[13px] font-bold text-gray-700 font-mono">{s.code}</div>
                <div className="text-[9px] text-gray-400 mt-0.5">{s.label}</div>
              </div>
            ))}
          </div>

          {/* Position grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {(["Black", "White", "Open"] as const).map((type) => {
              const colors: Record<string, string> = { Black: "border-gray-800 bg-gray-900 text-white", White: "border-gray-300 bg-white text-gray-700", Open: "border-amber-300 bg-amber-50 text-amber-800" };
              const positions = type === "Open" ? ["Table", "Crown", "Pavilion", "Girdle"] : ["Table", "Crown"];
              return (
                <div key={type} className="rounded-lg border border-gray-200 overflow-hidden">
                  <div className={`px-3 py-1.5 text-[10px] font-bold text-center border-b ${colors[type]}`}>{type}</div>
                  <div className="p-2 space-y-1">
                    {positions.map((pos) => (
                      <div key={pos} className="flex items-center gap-2 text-[10px]">
                        <span className="text-gray-500 w-14">{pos}</span>
                        <span className="font-mono text-gray-400">{type[0]}{pos[0]}0–{type[0]}{pos[0]}3</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Table inclusion position (Gharenu DGS) */}
          <div>
            <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Table Inclusion Position (concentration)</div>
            <div className="flex gap-1">
              {TABLE_INCLUSION_POSITIONS.map((p) => (
                <div key={p.code} className="flex-1 rounded border border-gray-100 p-2 text-center hover:bg-gray-50 cursor-default" title={p.desc}>
                  <div className="text-[11px] font-bold text-gray-700 font-mono">{p.code}</div>
                  <div className="text-[9px] text-gray-400 mt-0.5">{p.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
