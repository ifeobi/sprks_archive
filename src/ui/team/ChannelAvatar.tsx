/* Channel avatar — squared hash tile for topic channels, ◈ for record rooms,
   round colored initial for DMs. Matches the inbox 36px avatar anatomy. */

"use client";

import React from "react";
import { personDisplay } from "@/ui/team/people";
import { useTeamOptional } from "@/logic/stores/teamStore";
import type { TeamChannel } from "@/data/teamChannels";

export function ChannelAvatar({ channel, size = 36 }: { channel: TeamChannel; size?: number }) {
  const team = useTeamOptional();
  const s = { width: size, height: size };
  if (channel.kind === "topic") {
    return (
      <span className="flex flex-none items-center justify-center rounded-lg bg-gray-100 text-[16px] font-semibold text-gray-600" style={s}>#</span>
    );
  }
  if (channel.kind === "record") {
    return (
      <span className="flex flex-none items-center justify-center rounded-lg bg-gray-100 text-[15px] text-gray-600" style={s}>◈</span>
    );
  }
  if (channel.kind === "desk") {
    // round accent-ring tile with the desk agent's glyph (∑ ◎ ⚡)
    return (
      <span className="flex flex-none items-center justify-center rounded-full bg-white" style={{ ...s, boxShadow: "0 0 0 1px var(--accent-ring,#b8d6f5)", color: "var(--accent-ink,#0071e3)", fontSize: Math.round(size * 0.45) }}>
        {(channel.data?.desk_glyph as string) || "#"}
      </span>
    );
  }
  // dm — round colored initial. A NATIVE DM resolves the peer per-viewer (both
  // sides see each other); a bridged DM uses its stored teammate.
  const nativePeer = team?.dmPeer(channel) ?? null;
  const p = nativePeer ?? personDisplay(channel.data?.dmOperatorId as string | undefined);
  const color = nativePeer?.color ?? ((channel.data?.dmColor as string) || p.color);
  const initials = (nativePeer?.name ?? channel.name ?? p.name ?? "?").trim().charAt(0).toUpperCase();
  return (
    <span className="flex flex-none items-center justify-center rounded-full text-[12px] font-semibold text-white" style={{ ...s, background: color }}>
      {initials}
    </span>
  );
}
