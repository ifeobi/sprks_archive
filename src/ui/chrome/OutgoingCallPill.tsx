"use client";

/* ═══ OutgoingCallPill — the docked live OUTBOUND call card (Lane B) ══════════
   When the operator places a call-back (from a voice thread, a missed-call
   bubble, or a contact number), this card docks bottom-right at the app shell —
   chrome-level, so it PERSISTS across section switches while Ben keeps working
   (brief §4). It mirrors CallerPop's visual language (the inbound card), but for
   a call WE placed: callee + linked-contact name, which brand line it's going
   out ON, the live state (Calling… → Ringing… → Connected + timer → Ended /
   Failed), Mute, and a red Hang up.

   Hang up is the TAKE-BACK for placing a call (UNDO_STANDARD): a call has no
   send-window to cancel — it is interruptible, and ending it IS the reversal.
   So there is a reachable Hang up the whole time the call is live.

   Reads ONLY the softphone's outgoing state (no store coupling); the durable
   record is the attempt-then-promote message row written by SoftphoneProvider.
   Renders nothing when idle. Var-flip dark mode (globals.css) — NO dark: variants. */

import { useEffect, useState } from "react";
import { useSoftphoneOptional } from "@/ui/chrome/softphone/SoftphoneProvider";
import { lineForExt } from "@/data/phone-lines";
import { channelMeta } from "@/ui/Icons";
import { entityColors, BRAND_COLORS } from "@/ui/tokens";

function MicIcon() {
  return (
    <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 16 16">
      <rect x="6" y="2" width="4" height="8" rx="2" />
      <path d="M4 8a4 4 0 0 0 8 0M8 12v2" />
    </svg>
  );
}

function MicMutedIcon() {
  return (
    <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 16 16">
      <rect x="6" y="2" width="4" height="8" rx="2" />
      <path d="M4 8a4 4 0 0 0 8 0M8 12v2M2 2l12 12" />
    </svg>
  );
}

function HangupIcon() {
  return (
    <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 16 16">
      <path d="M2.5 9.5c3-3 8-3 11 0 .8.8.3 1.6-.5 1.8l-2 .4c-.6.1-1-.2-1.1-.7l-.2-1c-1-.4-2.2-.4-3.2 0l-.2 1c-.1.5-.5.8-1.1.7l-2-.4c-.8-.2-1.3-1-.5-1.8Z" />
    </svg>
  );
}

/** Live call-duration clock — m:ss, ticking each second from answeredAt (the
    real media-established moment). "0:00" until answered. */
function useOutgoingTimer(answeredAt?: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!answeredAt) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [answeredAt]);
  if (!answeredAt) return "0:00";
  const s = Math.max(0, Math.floor((now - answeredAt) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function OutgoingCallPill() {
  const softphone = useSoftphoneOptional();
  const call = softphone?.outgoing;
  const elapsed = useOutgoingTimer(call?.answeredAt);

  if (!softphone || !call || call.status === "idle") return null;

  const line = call.ext ? lineForExt(call.ext) : undefined;
  const accent = line ? entityColors[line.entity] : "#3b82f6";
  const brandColor = line?.brand ? BRAND_COLORS[line.brand] : accent;

  const connected = call.status === "connected";
  const live = call.status === "dialing" || call.status === "ringing" || connected;
  const failed = call.status === "failed";

  // Honest live-state line — one dot + one label, no fake "Connected" before
  // media. The END copy follows the real outcome (finding 5): a call that never
  // connected reads "Call failed"; a call that rang unanswered reads "No answer".
  const state: { dot: string; text: string; label: string } = (() => {
    switch (call.status) {
      case "dialing":
        return { dot: "bg-gray-400", text: "text-gray-600", label: "Calling…" };
      case "ringing":
        // Neutral (not blue) per the de-slop one-accent law; the pulsing dot +
        // label carry the "reaching them now" nuance.
        return { dot: "bg-gray-500", text: "text-gray-700", label: "Ringing…" };
      case "connected":
        return { dot: "bg-emerald-500", text: "text-emerald-600", label: "Connected" };
      case "ended":
        return call.outcome === "no_answer"
          ? { dot: "bg-gray-400", text: "text-gray-600", label: "No answer" }
          : { dot: "bg-gray-400", text: "text-gray-500", label: "Ended" };
      case "failed":
        return { dot: "bg-red-500", text: "text-red-600", label: "Call failed" };
      default:
        return { dot: "bg-gray-400", text: "text-gray-500", label: "" };
    }
  })();

  const calleeTitle = call.contactName?.trim() || call.toNumber || "Call";
  const showNumberSub = !!call.contactName?.trim() && !!call.toNumber;

  return (
    <div
      className="fixed bottom-4 right-4 z-[57] w-[320px] bg-white rounded-lg shadow-xl border border-gray-200 border-l-4 overflow-hidden"
      style={{ borderLeftColor: accent, animation: "ocIn .22s ease-out" }}
      role="dialog"
      aria-label="Outgoing call"
    >
      <style>{`
@keyframes ocIn{from{transform:translateY(10px);opacity:0}to{transform:translateY(0);opacity:1}}
@keyframes ocPulse{0%,100%{opacity:1}50%{opacity:.35}}
      `}</style>

      {/* Header — "Calling out" + which brand line it's going out ON */}
      <div className="flex items-center gap-2 px-4 pt-3 pb-1.5">
        <span
          className="shrink-0"
          style={{ color: channelMeta.voice.hex, animation: live ? "ocPulse 1.1s ease-in-out infinite" : undefined }}
        >
          {channelMeta.voice.icon}
        </span>
        <span className="text-[11px] font-semibold text-gray-700 uppercase tracking-wider">
          {connected ? "On call" : "Calling out"}
        </span>
        <span className="flex-1" />
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium" style={{ color: brandColor }}>
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: brandColor }} />
          {line?.label ?? "line"}
        </span>
      </div>

      {/* Which line the call goes out FROM (attribution — never guessed) */}
      {line && (
        <div className="px-4 pb-1 text-[10.5px] text-gray-400">
          from your <span className="text-gray-500">{line.label}</span> line{" "}
          <span className="text-gray-300">·</span>{" "}
          <span className="tabular-nums">{line.display}</span>
        </div>
      )}

      {/* Callee identity */}
      <div className="px-4 py-1.5">
        <div className="text-[15px] font-semibold text-gray-900 leading-tight truncate">{calleeTitle}</div>
        {showNumberSub && (
          <div className="text-[11.5px] text-gray-500 mt-0.5 tabular-nums">{call.toNumber}</div>
        )}
        {/* The call itself is over but its LOG didn't save — an honest, subtle
            amber note (not a red call failure), so Ben knows the thread record is
            missing and can be retried (EDGE-4/FORB-3). */}
        {call.persistError ? (
          /* Stays until acknowledged — the pill's auto-clear used to erase this
             after 2.5s, sometimes before the terminal write had even reported. */
          <div className="text-[10.5px] text-amber-700 mt-1 leading-snug break-words flex items-start gap-2">
            <span className="flex-1">Call log didn&rsquo;t save — it may not show in the thread.</span>
            <button
              type="button"
              onClick={() => softphone.dismissOutgoing()}
              className="shrink-0 px-1.5 py-0.5 rounded border border-amber-200 text-amber-700 hover:bg-amber-50"
            >
              Got it
            </button>
          </div>
        ) : (
          failed &&
          call.endedReason && (
            <div className="text-[10.5px] text-red-600 mt-1 leading-snug break-words">{call.endedReason}</div>
          )
        )}
      </div>

      {/* Live state + controls */}
      <div className="flex items-center gap-2 px-4 pb-2.5 pt-1">
        <span className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${state.dot}`}
            style={{ animation: live && !connected ? "ocPulse 1.1s ease-in-out infinite" : undefined }}
          />
          {connected ? (
            <span className="flex items-baseline gap-1.5">
              <span className="text-[10px] font-medium text-emerald-600 uppercase tracking-wide">On call</span>
              <span className="text-[16px] font-medium text-gray-800 tabular-nums leading-none">{elapsed}</span>
            </span>
          ) : (
            <span className={`text-[12px] font-medium ${state.text}`}>{state.label}</span>
          )}
        </span>
        <span className="flex-1" />

        {/* Mute — meaningful only once media is established */}
        {connected && (
          <button
            onClick={() => softphone.toggleOutgoingMute()}
            aria-pressed={call.muted}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-lg border transition-colors ${
              call.muted
                ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100"
                : "border-gray-200 text-gray-600 hover:bg-gray-50"
            }`}
          >
            {call.muted ? <MicMutedIcon /> : <MicIcon />}
            {call.muted ? "Unmute" : "Mute"}
          </button>
        )}

        {/* Hang up — the take-back for placing a call (UNDO_STANDARD). Shown the
            whole time the call is live; ending it is the reversal. */}
        {live && (
          <button
            onClick={() => void softphone.hangupOutgoing()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 transition-colors"
          >
            <HangupIcon />
            Hang up
          </button>
        )}
      </div>

      {/* Hang up didn't go through — the call is still live; the Hang up button
          above is the retry (finding 8). Never a silent swallow. */}
      {live && call.hangupError && (
        <div className="px-4 pb-2.5 -mt-1 text-[10.5px] text-amber-700 leading-snug">
          Couldn&rsquo;t hang up — tap Hang up again to retry.
        </div>
      )}
    </div>
  );
}
