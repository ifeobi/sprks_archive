"use client";

/* ─── Dimmed original (getting-by tier) — shared clamp block ───
   language-tiers-onboarding decision 4: for a language the viewer only
   GETS BY in, the translation reads first and the original stays
   VISIBLE beneath a thin rule — dimmed, clamped to ~4 lines with a
   quiet expand. ONE component so message bodies, team notes and voice
   transcripts can never drift apart on threshold or copy. */

import { useState } from "react";

export function DimmedOriginal({ original }: { original: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = original.split("\n").length > 4 || original.trim().length > 320;
  return (
    <div className="mt-1.5 pt-1.5 border-t border-gray-200/70">
      <div
        dir="auto"
        className={`text-[12px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-gray-400 ${
          long && !expanded ? "line-clamp-4" : ""
        }`}
      >
        {original}
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-0.5 text-[10px] font-medium text-blue-600 hover:text-blue-700"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
