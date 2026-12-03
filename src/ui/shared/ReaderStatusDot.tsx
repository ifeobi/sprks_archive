"use client";

/* ═══ ReaderStatusDot — connectivity dot for a reader ═══
   online (emerald) · degraded (amber) · offline (red) + optional label.
*/

import type { Reader } from "@/data/rfid";

type Props = {
  reader: Reader | null;
  showLabel?: boolean;
  size?: "xs" | "sm";
};

const DOT: Record<Reader["status"], string> = {
  online: "bg-emerald-500",
  degraded: "bg-amber-500 animate-pulse",
  offline: "bg-red-500",
};

const LABEL: Record<Reader["status"], string> = {
  online: "Online",
  degraded: "Degraded",
  offline: "Offline",
};

function elapsedSince(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.now() - new Date(iso).getTime();
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function ReaderStatusDot({ reader, showLabel = false, size = "sm" }: Props) {
  if (!reader) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-gray-400">
        <span className="inline-block w-1.5 h-1.5 rounded-full bg-gray-300" />
        {showLabel && <span>No reader</span>}
      </span>
    );
  }
  const dotSize = size === "sm" ? "w-1.5 h-1.5" : "w-1 h-1";
  const text = size === "sm" ? "text-[10px]" : "text-[9px]";
  return (
    <span className={`inline-flex items-center gap-1 ${text} text-gray-600`} title={`${reader.model} · ${reader.location}`}>
      <span className={`inline-block rounded-full ${dotSize} ${DOT[reader.status]}`} />
      {showLabel && (
        <span>
          <span className="font-medium">{LABEL[reader.status]}</span>
          <span className="text-gray-400 ml-1">· {elapsedSince(reader.lastHeartbeatAt)}</span>
        </span>
      )}
    </span>
  );
}
