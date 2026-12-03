"use client";

/* ═══ TagLifecycleBadge — lifecycle state chip ═══
   provisioned · bound · stale · retired · recycled
*/

import type { TagLifecycleState } from "@/data/rfid";

type Props = {
  state: TagLifecycleState;
  size?: "xs" | "sm";
};

const STATE_LABELS: Record<TagLifecycleState, string> = {
  provisioned: "Provisioned",
  bound: "Bound",
  stale: "Stale",
  retired: "Retired",
  recycled: "Recycled",
};

const STATE_STYLES: Record<TagLifecycleState, string> = {
  provisioned: "bg-blue-50 text-blue-700 border-blue-200",
  bound: "bg-emerald-50 text-emerald-700 border-emerald-200",
  stale: "bg-amber-50 text-amber-700 border-amber-200",
  retired: "bg-gray-100 text-gray-500 border-gray-200",
  recycled: "bg-gray-50 text-gray-700 border-gray-200",
};

export function TagLifecycleBadge({ state, size = "sm" }: Props) {
  const pad = size === "sm" ? "px-1.5 py-0.5 text-[10px]" : "px-1 py-0.5 text-[9px]";
  return (
    <span className={`inline-flex items-center rounded border font-medium uppercase tracking-wide ${pad} ${STATE_STYLES[state]}`}>
      {STATE_LABELS[state]}
    </span>
  );
}
