"use client";

/* ═══ StationChip — station code badge with entity color + stage tint ═══
   Uses entity color for the left bar and stage color for the background tint.
   Clickable variant opens a StationMap detail drawer (wired in Phase 2).
*/

import { stationById, STAGE_COLORS } from "@/data/stations";
import { entityColors } from "@/ui/tokens";

type Props = {
  stationId: string;
  showLabel?: boolean;
  showStage?: boolean;
  size?: "xs" | "sm" | "md";
  onClick?: () => void;
};

const ENTITY_TO_COLOR_KEY: Record<string, "br" | "oj" | "gd"> = {
  BR: "br",
  OJ: "oj",
  GD: "gd",
  AA: "oj", // fall back to OJ blue — Antwerp Ateliers inherits production
  AJ: "gd",
};

export function StationChip({ stationId, showLabel = false, showStage = false, size = "sm", onClick }: Props) {
  const station = stationById(stationId);
  if (!station) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[9px] font-mono text-gray-400">
        [{stationId}]
      </span>
    );
  }
  const entityKey = ENTITY_TO_COLOR_KEY[station.entity] ?? "br";
  const entityColor = entityColors[entityKey];
  const stageColor = STAGE_COLORS[station.stage];
  const pad = size === "md" ? "px-2 py-1 text-[11px]" : size === "sm" ? "px-1.5 py-0.5 text-[10px]" : "px-1 py-0.5 text-[9px]";
  const interactive = onClick ? "hover:ring-1 hover:ring-gray-300 cursor-pointer" : "";
  const Tag = onClick ? "button" : "span";
  const label = station.label.replace(/^(\w+·? ?)/, "").trim();

  return (
    <Tag
      onClick={onClick}
      title={`${station.id} · ${station.label} · ${station.location}`}
      className={`inline-flex items-center gap-1.5 rounded ${pad} font-mono tabular-nums transition-all ${interactive}`}
      style={{ backgroundColor: stageColor.bg, color: stageColor.text, borderLeft: `2px solid ${entityColor}` }}
    >
      <span className="font-semibold">{station.id}</span>
      {showLabel && <span className="text-[9px] font-normal opacity-80">{label}</span>}
      {showStage && <span className="text-[8px] uppercase opacity-60">{station.stage}</span>}
      {station.isExternal && <span className="text-[8px] uppercase opacity-70">EXT</span>}
      {station.isGate && <span className="text-[8px] uppercase font-semibold opacity-90">GATE</span>}
    </Tag>
  );
}
