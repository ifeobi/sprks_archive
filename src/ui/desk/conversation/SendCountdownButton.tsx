"use client";

/* ═══ Send-countdown button — the on-button "undo-send" window ═══
   Shows in the composer action bar (where Send was) while a client send is
   held for THIS conversation. The Send button morphs into "↶ Undo · Ns" with a
   depleting border draining around it; a compact "Send now" sits beside it. The
   composer stays visible behind it (no full-width takeover).

   The held send itself lives in the app-level PendingSend provider (keyed by
   conversation), NOT in this button — so it survives switching conversations
   and the provider's timer is what actually fires it. This button is pure UI:
   it reads `firesAt` (a wall-clock epoch-ms stamp) so reopening a conversation
   mid-window shows the correct remaining time, and offers Undo / Send now.

   AMBER tier of Back & Undo (brief: back-undo-global.md, send-button-countdown-
   and-personal-pref.md). */

import { useEffect, useState } from "react";

type Props = {
  /** Wall-clock epoch ms when the send fires (from the PendingSend provider). */
  firesAt: number;
  /** Total window length in ms — drives the depleting border. */
  durationMs: number;
  /** Operator pressed Undo — cancel + restore the draft. */
  onUndo: () => void;
  /** Operator pressed Send now — fire immediately. */
  onSendNow: () => void;
};

export function SendCountdownButton({ firesAt, durationMs, onUndo, onSendNow }: Props) {
  /* remaining ticks down via rAF off the wall clock. Seeded from firesAt so the
     first paint (before the first frame) is already close — no Date.now() in
     render keeps SSR / hydration clean. */
  const [now, setNow] = useState<number>(() => firesAt - durationMs);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setNow(Date.now());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const remainingMs = Math.max(0, firesAt - now);
  const pct = durationMs > 0 ? Math.max(0, Math.min(1, remainingMs / durationMs)) : 0;
  const secsLeft = Math.ceil(remainingMs / 1000);
  /* Border depletes: dashoffset 0 (full ring) → 100 (empty) as time runs out. */
  const dashOffset = (1 - pct) * 100;

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={onUndo}
        title="Undo — pull the message back into the composer"
        className="relative h-7 px-3 rounded-md bg-amber-500 text-white text-[11px] font-semibold hover:bg-amber-600 transition-colors inline-flex items-center gap-1.5 tabular-nums"
      >
        {/* Depleting border — reuses the DangerActionButton border-countdown
            idiom. White stroke over the amber fill; the colored portion shrinks
            clockwise as the window runs out. */}
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 w-full h-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <rect
            x="1"
            y="1"
            width="98"
            height="98"
            rx="5.5"
            ry="5.5"
            fill="none"
            stroke="#ffffff"
            strokeWidth={2}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            pathLength={100}
            strokeDasharray={100}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <svg
          className="relative w-[13px] h-[13px]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.1}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 3v5h5" />
          <path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" />
        </svg>
        <span className="relative">Undo · {secsLeft}s</span>
      </button>
      <button
        type="button"
        onClick={onSendNow}
        className="h-7 px-2.5 rounded-md border border-amber-300 bg-white text-amber-700 text-[11px] font-semibold hover:bg-amber-50 transition-colors"
      >
        Send now
      </button>
    </div>
  );
}
