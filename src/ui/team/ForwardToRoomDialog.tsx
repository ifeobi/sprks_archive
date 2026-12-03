/* ═══ FORWARD TO TEAM ROOM — pipe an inbox message into a channel ═══
 *
 * From an inbox message's actions ("Send to Team room →"). Writes a team_message
 * of kind 'forward' carrying a back-link to the original conversation; the room
 * renders it as a pinned quote card (built in TeamThread). The forward engine's
 * media handling is reused via the message's own channel/kind — text, email,
 * voice, video all carry through as the preview + media kind. */

"use client";

import React, { useMemo, useState } from "react";
import { useTeam } from "@/logic/stores/teamStore";
import { channelDisplayName, type TeamForwardSource } from "@/data/teamChannels";
import { ChannelAvatar } from "@/ui/team/ChannelAvatar";

export type ForwardToRoomSource = TeamForwardSource;

export function ForwardToRoomDialog({ source, onClose }: { source: ForwardToRoomSource; onClose: () => void }) {
  const team = useTeam();
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState<string | null>(null);

  const rooms = useMemo(
    () =>
      team.channels
        .filter((c) => !c.archivedAt)
        .filter((c) => !q || channelDisplayName(c).toLowerCase().includes(q.toLowerCase())),
    [team.channels, q],
  );

  const forward = async (channelId: string, channelLabel: string) => {
    if (busy) return;
    setBusy(true);
    await team.postMessage(channelId, {
      body: note.trim(),
      kind: "forward",
      forwardSource: source,
    });
    setBusy(false);
    setPosted(channelLabel);
    setTimeout(onClose, 900);
  };

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/20" onClick={onClose} />
      <div className="fixed left-1/2 top-1/2 z-50 w-[440px] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-gray-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <div className="text-[14px] font-semibold text-gray-900">Send to a Team room</div>
          <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-gray-100">✕</button>
        </div>

        {posted ? (
          <div className="px-4 py-8 text-center">
            <div className="text-[13px] font-semibold text-gray-900">Sent to {posted}</div>
            <div className="mt-1 text-[12px] text-gray-500">The team + SPRKS AI can pick it up there.</div>
          </div>
        ) : (
          <div className="p-4">
            {/* the message being forwarded */}
            <div className="mb-3 rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2">
              <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-gray-400">
                ↩ forwarding {source.channel ? `· ${source.channel}` : ""} {source.contactName ? `· ${source.contactName}` : ""}
              </div>
              <div className="mt-1 truncate text-[12.5px] text-gray-700">{source.preview || "(media)"}</div>
            </div>

            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note (optional)…" className="mb-3 w-full rounded border border-gray-200 px-2.5 py-1.5 text-[13px] text-gray-800 outline-none focus:border-accent" />

            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rooms…" className="mb-2 w-full rounded border border-gray-200 px-2.5 py-1.5 text-[13px] text-gray-800 outline-none focus:border-accent" />
            <div className="max-h-64 space-y-0.5 overflow-y-auto">
              {rooms.length === 0 && <div className="px-2 py-6 text-center text-[12px] text-gray-400">No rooms. Create one in Team first.</div>}
              {rooms.map((c) => (
                <button key={c.id} onClick={() => forward(c.id, channelDisplayName(c))} disabled={busy} className="flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left hover:bg-gray-50 disabled:opacity-50">
                  <ChannelAvatar channel={c} size={28} />
                  <span className="flex-1 truncate text-[13px] text-gray-800">{channelDisplayName(c)}</span>
                  <span className="text-[11px] text-gray-400">Send →</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
