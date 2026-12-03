"use client";

/* ═══ RfidBadge — tag pill with presence dot ═══
   Used across Carats, Jewels, SampleRetailCo wherever a tag needs to be visually
   identified. Shows the last 4 hex chars of the tag ID in monospace, with a
   colored presence dot indicating last-seen status.
*/

import type { RfidTag } from "@/data/rfid";
import { shortTagId } from "@/data/rfid";

export type RfidBadgePresence = "seen" | "stale" | "unseen";
export type RfidBadgeSize = "sm" | "md";

type Props = {
  tag: RfidTag | { tagId: string; isOnMetal?: boolean; tagType?: RfidTag["tagType"] } | null;
  presence?: RfidBadgePresence;
  size?: RfidBadgeSize;
  onClick?: () => void;
  title?: string;
};

const DOT_COLORS: Record<RfidBadgePresence, string> = {
  seen: "bg-emerald-500",
  stale: "bg-amber-500",
  unseen: "bg-gray-300",
};

export function RfidBadge({ tag, presence = "unseen", size = "sm", onClick, title }: Props) {
  if (!tag) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-gray-400">
        <span className="inline-block w-1.5 h-1.5 rounded-full bg-gray-300" />
        —
      </span>
    );
  }
  const short = shortTagId(tag.tagId);
  const isOnMetal = (tag as RfidTag).isOnMetal ?? false;
  const tooltip = title ?? `${(tag as RfidTag).tagType ?? "RFID"} · ${tag.tagId}`;
  const pad = size === "md" ? "px-2 py-0.5 text-[11px]" : "px-1.5 py-0.5 text-[10px]";
  const interactive = onClick ? "hover:bg-gray-100 cursor-pointer" : "";
  const Tag = onClick ? "button" : "span";
  return (
    <Tag
      onClick={onClick}
      title={tooltip}
      className={`inline-flex items-center gap-1 rounded border border-gray-200 bg-white font-mono tabular-nums text-gray-600 ${pad} ${interactive}`}
    >
      <span className={`inline-block w-1.5 h-1.5 rounded-full ${DOT_COLORS[presence]}`} />
      <span className="text-[9px] text-gray-400 uppercase">
        {isOnMetal ? "M" : "P"}
      </span>
      {short}
    </Tag>
  );
}
