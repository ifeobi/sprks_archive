"use client";

/* ═══ CollisionBanner — slim "also live with this company" strip ═══
   Two surfaces use this:
     1. ConversationPanel header — awareness signal on conversation open
     2. ConversationPanel composer ribbon — at-action signal at type time
        (variant="composer" tightens copy + adds a "Ping" CTA)
     3. CreateInquiryDialog — intra-dialog warning before creating

   Tone-coloured: coordinate (amber, same entity) vs fyi (grey, cross-
   entity only).
*/

import type { CollisionItem, CollisionTone } from "./useCollisions";

const TONE_BG: Record<CollisionTone, string> = {
  coordinate: "bg-amber-50/60 border-amber-200",
  fyi: "bg-gray-50/60 border-gray-200",
};

const TONE_TEXT: Record<CollisionTone, string> = {
  coordinate: "text-amber-900",
  fyi: "text-gray-700",
};

const TONE_CHIP: Record<CollisionTone, string> = {
  coordinate: "border-amber-300 hover:bg-amber-100 text-amber-800 bg-white",
  fyi: "border-gray-300 hover:bg-gray-100 text-gray-700 bg-white",
};

const TONE_CHIP_STRONG: Record<CollisionTone, string> = {
  coordinate: "border-amber-400 bg-amber-100 hover:bg-amber-200 text-amber-900 font-semibold",
  fyi: "border-gray-400 bg-gray-100 hover:bg-gray-200 text-gray-800 font-semibold",
};

const SOURCE_TAG: Record<string, string> = {
  deal: "INQ",
  lead: "LEAD",
  doc: "DOC",
};

const TITLE: Record<CollisionTone, Record<"header" | "composer" | "dialog", string>> = {
  coordinate: {
    header: "Also live with this company — same entity",
    composer: "Coordinate before sending — same entity is also live with this company",
    dialog: "Same entity is already live with this company",
  },
  fyi: {
    header: "Also live with this company — other entity",
    composer: "FYI — another entity is also live with this company",
    dialog: "Another entity is already live with this company",
  },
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
  /** Visual variant — "header" (top of conversation), "composer" (above
      ReplyBox, type-time signal), or "dialog" (inside CreateInquiryDialog). */
  variant?: "header" | "composer" | "dialog";
  onJump?: (item: CollisionItem) => void;
  onDismiss?: () => void;
  /* The old onCoordinate "Ping →" primary action was removed 2026-07-03:
     its last two call sites died with the do-nothing coordination placebo
     (2026-07-02 inbox audit — "a visible button that did nothing real"). */
};

export function CollisionBanner({
  items,
  tone,
  variant = "header",
  onJump,
  onDismiss,
}: Props) {
  if (items.length === 0) return null;
  const head = items.slice(0, 3);
  const extra = items.length - head.length;
  const title = TITLE[tone][variant];

  return (
    <div className={`shrink-0 px-4 py-1.5 border-b ${TONE_BG[tone]} flex items-center gap-2 flex-wrap`}>
      <span className={`text-[12px] font-bold shrink-0 ${TONE_TEXT[tone]}`}>↔</span>
      <span className={`text-[10.5px] font-semibold shrink-0 ${TONE_TEXT[tone]}`}>
        {title}
      </span>
      <span className="text-gray-400 shrink-0">·</span>
      {head.map((item) => (
        <button
          key={`${item.source}-${item.id}`}
          type="button"
          onClick={() => onJump?.(item)}
          className={`text-[10px] px-1.5 py-0.5 rounded border tabular-nums ${item.sameEntity ? TONE_CHIP_STRONG[tone] : TONE_CHIP[tone]}`}
          title={`${SOURCE_TAG[item.source]} ${item.id} · ${item.contactName} · ${item.stageLabel}`}
        >
          <span className="font-semibold">{item.ownerName}</span>
          {" · "}
          {item.entity.toUpperCase()}
          {" · "}
          {item.contactName}
          {" · "}
          {ageLabel(item.ageMs)}
        </button>
      ))}
      {extra > 0 && (
        <span className={`text-[10px] shrink-0 ${TONE_TEXT[tone]}`}>+{extra} more</span>
      )}
      <div className="ml-auto flex items-center gap-1.5 shrink-0">
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="text-[12px] text-gray-400 hover:text-gray-700 leading-none px-1"
            title="Dismiss for this session"
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}
