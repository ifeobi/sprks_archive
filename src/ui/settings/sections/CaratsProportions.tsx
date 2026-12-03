"use client";

import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";

/* ═══ CaratsProportions — GIA proportion & finish tolerances ═══

   Defines acceptable ranges for depth %, table %, polish and symmetry
   grades, plus per-shape proportion targets. Feeds the intake validator
   and the Singles detail pane's "Excellent / Very Good / Good / Fair"
   banding. */

type Range = { label: string; min: string; max: string; target: string; tone: PillTone };

const ROUND_BANDS: Range[] = [
  { label: "Excellent",  min: "59.0",  max: "62.9",  target: "61.0–62.0", tone: "green" },
  { label: "Very Good",  min: "57.5",  max: "64.0",  target: "—",          tone: "blue" },
  { label: "Good",       min: "56.0",  max: "65.5",  target: "—",          tone: "orange" },
  { label: "Fair/Poor",  min: "< 56.0", max: "> 65.5", target: "—",         tone: "red" },
];

const TABLE_BANDS: Range[] = [
  { label: "Excellent",  min: "53.0",  max: "58.0",  target: "54–57",  tone: "green" },
  { label: "Very Good",  min: "51.0",  max: "60.0",  target: "—",       tone: "blue" },
  { label: "Good",       min: "50.0",  max: "62.0",  target: "—",       tone: "orange" },
  { label: "Fair/Poor",  min: "< 50.0", max: "> 62.0", target: "—",      tone: "red" },
];

export function CaratsProportions() {
  const toast = useToast();
  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Tolerance bands for depth %, table %, polish and symmetry that feed the intake
        validator. Stones outside "Very Good" bands surface an intake warning; outside
        "Good" bands block save until manager override.
      </div>

      {/* ── Depth % (Round) ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Depth % — Round brilliant</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
            <span className="w-24">Band</span>
            <span className="w-20 text-right">Min</span>
            <span className="w-20 text-right">Max</span>
            <span className="flex-1 text-left pl-6">Target</span>
            <span className="w-14" />
          </div>
          {ROUND_BANDS.map((b) => (
            <div key={b.label} className="group px-4 py-2 border-b border-gray-50 hover:bg-gray-50/50 flex items-center gap-3">
              <div className="w-24"><Pill t={b.tone}>{b.label}</Pill></div>
              <div className="w-20 text-right text-[11px] tabular-nums text-gray-700">{b.min}</div>
              <div className="w-20 text-right text-[11px] tabular-nums text-gray-700">{b.max}</div>
              <div className="flex-1 pl-6 text-[11px] tabular-nums text-gray-500">{b.target}</div>
              <button
                onClick={() => toast.show(`Edit depth ${b.label}`)}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* ── Table % (Round) ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Table % — Round brilliant</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
            <span className="w-24">Band</span>
            <span className="w-20 text-right">Min</span>
            <span className="w-20 text-right">Max</span>
            <span className="flex-1 text-left pl-6">Target</span>
            <span className="w-14" />
          </div>
          {TABLE_BANDS.map((b) => (
            <div key={b.label} className="group px-4 py-2 border-b border-gray-50 hover:bg-gray-50/50 flex items-center gap-3">
              <div className="w-24"><Pill t={b.tone}>{b.label}</Pill></div>
              <div className="w-20 text-right text-[11px] tabular-nums text-gray-700">{b.min}</div>
              <div className="w-20 text-right text-[11px] tabular-nums text-gray-700">{b.max}</div>
              <div className="flex-1 pl-6 text-[11px] tabular-nums text-gray-500">{b.target}</div>
              <button
                onClick={() => toast.show(`Edit table ${b.label}`)}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* ── Polish & Symmetry ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Polish &amp; symmetry</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          {([
            { label: "Min. polish for publish", value: "Very Good", tone: "blue" as PillTone, desc: "Below this, stone is hold-only; cannot list on storefronts" },
            { label: "Min. symmetry for publish", value: "Very Good", tone: "blue" as PillTone, desc: "Same as polish — stricter than GIA floor of Good" },
            { label: "Hearts & Arrows premium", value: "+12%", tone: "green" as PillTone, desc: "Auto-flag and markup when symmetry = EX and triple-0 Ideal" },
            { label: "Fancy shape override", value: "On (shape-specific targets)", tone: "gray" as PillTone, desc: "Apply per-shape proportion targets instead of round bands" },
          ] as const).map((r) => (
            <div key={r.label} className="flex items-center gap-3 py-0.5">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
                <div className="text-[10px] text-gray-400">{r.desc}</div>
              </div>
              <Pill t={r.tone}>{r.value}</Pill>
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

      {/* ── Per-shape targets ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Per-shape depth targets</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {([
            { shape: "Oval",     depthTarget: "58–62%",  ratio: "1.35–1.50" },
            { shape: "Pear",     depthTarget: "58–63%",  ratio: "1.45–1.70" },
            { shape: "Marquise", depthTarget: "58–63%",  ratio: "1.85–2.10" },
            { shape: "Emerald",  depthTarget: "61–68%",  ratio: "1.30–1.50" },
            { shape: "Cushion",  depthTarget: "61–68%",  ratio: "1.00–1.10" },
            { shape: "Radiant",  depthTarget: "61–67%",  ratio: "1.00–1.05" },
            { shape: "Princess", depthTarget: "68–75%",  ratio: "1.00–1.05" },
            { shape: "Asscher",  depthTarget: "61–68%",  ratio: "1.00–1.05" },
            { shape: "Heart",    depthTarget: "58–63%",  ratio: "0.95–1.05" },
          ] as const).map((s) => (
            <div key={s.shape} className="flex items-center gap-3 px-4 py-2 border-b border-gray-50 text-[11px]">
              <span className="font-medium text-gray-800 w-24 truncate">{s.shape}</span>
              <div className="flex-1 flex items-center gap-4">
                <span className="text-gray-500">
                  Depth <span className="font-mono tabular-nums text-gray-800">{s.depthTarget}</span>
                </span>
                <span className="text-gray-500">
                  L/W ratio <span className="font-mono tabular-nums text-gray-800">{s.ratio}</span>
                </span>
              </div>
              <button
                onClick={() => toast.show(`Edit ${s.shape}`)}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50"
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
