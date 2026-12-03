"use client";

import { Pill, type PillTone } from "@/ui/Shared";

/* ─── Component ─── */

export function DeskOpps() {
  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Controls how SPRKS AI matches stones to contacts and surfaces them in Trade.
        Score thresholds determine which matches surface to the team and which auto-dismiss.
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Score Thresholds</div>
        {[
          { tier: "Strong", range: "\u2265 80", tone: "green" as PillTone, desc: "Auto-surfaces to assigned salesperson with notification" },
          { tier: "Warm", range: "60\u201379", tone: "orange" as PillTone, desc: "Visible in Trade list, no push notification" },
          { tier: "Cold", range: "< 60", tone: "gray" as PillTone, desc: "Auto-dismissed unless manually reviewed within 48h" },
        ].map((t) => (
          <div key={t.tier} className="flex items-center gap-3 py-1.5">
            <Pill t={t.tone}>{t.tier}</Pill>
            <span className="w-14 text-[11px] font-mono text-gray-600 tabular-nums">{t.range}</span>
            <span className="flex-1 text-[11px] text-gray-500">{t.desc}</span>
          </div>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Matching Criteria Weights</div>
        {[
          { label: "Carat weight match", weight: "25%" },
          { label: "Shape preference", weight: "20%" },
          { label: "Budget / price range fit", weight: "20%" },
          { label: "Purchase history similarity", weight: "15%" },
          { label: "Color / clarity preference", weight: "10%" },
          { label: "Response speed / win rate", weight: "10%" },
        ].map((w) => (
          <div key={w.label} className="flex items-center gap-3 text-[11px]">
            <span className="flex-1 text-gray-700">{w.label}</span>
            <span className="font-mono font-semibold text-gray-600 tabular-nums w-10 text-right">{w.weight}</span>
          </div>
        ))}
        <div className="text-[10px] text-gray-400 mt-1">
          Phase B: weights become adjustable sliders. Phase A uses fixed defaults.
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Limits</div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-52">Max Trade pitches per new stone</span>
          <span className="font-medium text-gray-700">5</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-52">Auto-dismiss window (suggested)</span>
          <span className="font-medium text-gray-700">7 days</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-52">Inbound offer match window</span>
          <span className="font-medium text-gray-700">24 hours</span>
        </div>
      </div>
    </div>
  );
}
