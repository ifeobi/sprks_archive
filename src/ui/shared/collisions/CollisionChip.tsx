"use client";

/* ═══ CollisionChip — small ↔N pill on Movement card headers ═══
   Click opens a popover listing the other live items at the same
   COMPANY (joining across people / entities). stopPropagation keeps
   the parent card's onClick from firing on chip clicks.

   Two tones:
     coordinate (amber) — at least one same-entity collision exists.
                          Real merge / pricing-alignment opportunity.
     fyi        (grey)  — only cross-entity overlap. Awareness only;
                          separate commercial logic per entity.
*/

import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import type { CollisionItem, CollisionTone } from "./useCollisions";

const TONE_CHIP: Record<CollisionTone, string> = {
  coordinate: "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100",
  fyi: "border-gray-300 bg-gray-50 text-gray-600 hover:bg-gray-100",
};

const TONE_HEADER_BG: Record<CollisionTone, string> = {
  coordinate: "bg-amber-500",
  fyi: "bg-gray-500",
};

const TONE_TITLE: Record<CollisionTone, string> = {
  coordinate: "Same entity · coordinate",
  fyi: "Cross-entity · FYI",
};

const SOURCE_TAG: Record<string, string> = {
  deal: "INQ",
  lead: "LEAD",
  doc: "DOC",
};

function ageLabel(ms: number): string {
  const m = Math.max(1, Math.floor(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

type Props = {
  items: CollisionItem[];
  tone: CollisionTone;
  /** Verbose form shows first owner inline ("↔ Laurent · OJ live") instead of just count. */
  verbose?: boolean;
  /** Called when the user picks an item from the popover. */
  onJump?: (item: CollisionItem) => void;
  className?: string;
};

export function CollisionChip({ items, tone, verbose = false, onJump, className }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const chipRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      const target = e.target as HTMLElement;
      if (target.closest("[data-collision-popover]")) return;
      if (target.closest("[data-collision-chip]")) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  if (items.length === 0) return null;

  const first = items[0];
  const label = verbose
    ? items.length === 1
      ? `↔ ${first.ownerName} · ${first.entity.toUpperCase()} live`
      : `↔ ${first.ownerName} · ${first.entity.toUpperCase()} +${items.length - 1}`
    : `↔ ${items.length}`;

  function toggle(e: React.MouseEvent) {
    e.stopPropagation();
    e.preventDefault();
    if (!open && chipRef.current) {
      const r = chipRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, left: Math.max(8, r.right - 280) });
    }
    setOpen((p) => !p);
  }

  return (
    <>
      <button
        ref={chipRef}
        type="button"
        data-collision-chip
        onClick={toggle}
        onMouseDown={(e) => e.stopPropagation()}
        className={[
          "inline-flex items-center text-[9px] font-mono px-1.5 py-0.5 border rounded font-medium tabular-nums whitespace-nowrap transition-colors",
          TONE_CHIP[tone],
          className ?? "",
        ].join(" ")}
        title={TONE_TITLE[tone]}
      >
        {label}
      </button>
      {open && pos && typeof window !== "undefined" &&
        createPortal(
          <div
            data-collision-popover
            className="fixed z-50 w-[300px] bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden"
            style={{ top: pos.top, left: pos.left }}
          >
            <div className={`px-3 py-1.5 text-[10px] font-semibold text-white flex items-center gap-1.5 ${TONE_HEADER_BG[tone]}`}>
              <span>↔</span>
              <span>{TONE_TITLE[tone]} · {items.length}</span>
            </div>
            <div className="max-h-[280px] overflow-y-auto">
              {items.map((item) => (
                <button
                  key={`${item.source}-${item.id}`}
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onJump?.(item);
                    setOpen(false);
                  }}
                  className={[
                    "w-full text-left px-3 py-2 border-b border-gray-100 last:border-b-0 hover:bg-gray-50 flex items-center gap-2",
                    item.sameEntity ? "bg-amber-50/40" : "",
                  ].join(" ")}
                >
                  <span className={[
                    "text-[8px] font-mono px-1 py-0.5 rounded shrink-0",
                    item.sameEntity ? "bg-amber-100 text-amber-700" : "bg-gray-100 text-gray-600",
                  ].join(" ")}>
                    {SOURCE_TAG[item.source]}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[11px] font-medium text-gray-800 truncate">
                      {item.ownerName} · {item.entity.toUpperCase()}
                      {item.samePerson && (
                        <span className="ml-1 text-[8px] font-mono px-1 rounded bg-amber-200 text-amber-900">SAME PERSON</span>
                      )}
                    </div>
                    <div className="text-[10px] text-gray-500 truncate tabular-nums">
                      {item.contactName} · {item.id} · {item.stageLabel} · {ageLabel(item.ageMs)} ago
                    </div>
                  </div>
                  <span className="text-gray-300 text-[12px] shrink-0">›</span>
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
