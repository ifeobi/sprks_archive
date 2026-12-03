"use client";

/* AI incident strip — the app-level alarm row, mounted ONCE in the chrome.
 *
 * Why it exists (2026-07-30): SPRKS AI was dead for 21 hours and the screens
 * that depend on it looked completely normal. 225 inbound messages sat
 * unclassified behind an inbox that rendered exactly as it always does, and the
 * outage was found only because someone opened the chat and read an error.
 *
 * Why it is CHROME and not a per-screen banner (2026-08-02, brief
 * `briefs/ai-health-strip.md`): the outage lesson applies to every AI-dependent
 * screen, not only the two that happened to get banners. One mount above the
 * whole layout covers every screen for free, and it ends the double-red-slab
 * stack when a screen's own alerts banner fires at the same time. It replaces
 * the old per-screen health banner, which was a dead-end (nothing clickable)
 * and collapsed into a four-line slab inside the inbox's 282px list pane.
 *
 * Four tiers, in strict priority — there is only ever ONE strip:
 *   down       (red)     · AI is not running
 *   degraded   (amber)   · calls are being rejected RIGHT NOW
 *   recovered  (emerald) · they WERE being rejected; SPRKS moved the wallet
 *                          itself and work is running again
 *   pre-warning(amber)   · nothing is broken yet, but the plan window is about
 *                          to empty at the pace it is actually burning
 * A real failure always outranks a prediction: if calls are already being
 * rejected, saying "running out" would be describing the wrong problem.
 *
 * `recovered` outranks the pre-warning for the same reason (added 2026-08-03).
 * The automatic switch happens BECAUSE a plan window emptied — so at that exact
 * moment both tiers are true, and "the plan is running out" would be narrating
 * the problem SPRKS just solved while saying nothing about the solution. It is
 * also the only non-alarm tier: green, no consequence line, and it retires by
 * itself when the notice window lapses (deriveHealth's RECOVERY_NOTICE_SECONDS).
 * It exists because an automatic fix nobody is told about is indistinguishable
 * from no fix at all — the 2026-08-03 report was exactly that.
 *
 * VISUAL LAYER — the `recovered` tier's pixels are flagged for Ben re-home
 * (display bar). Its trigger, priority and copy are logic; the emerald palette
 * mirrors the existing tiers so the re-home is a straight swap.
 *
 * Renders NOTHING while healthy — deliberately. A green bar across every screen
 * is noise, and noise is what gets an alarm ignored. This is silent until it
 * matters, then it is unmissable and it goes somewhere: the whole strip is the
 * click target, landing on System status.
 */

import { useMemo } from "react";
import { useAiHealth } from "@/lib/supabase/aiHealthRepo";
import { useAiWindowBuckets } from "@/lib/supabase/aiBillingRepo";
import { deriveWindowPreWarning, formatResetMoment } from "@/logic/ai/aiWindowProjection";
import { useFormat } from "@/lib/format";

/** Minutes up to an hour and a half, then hours — an outage that has run all
 *  night reads wrong as "1284 min", and the exact minute stopped mattering
 *  long before that. Null (no reading at all) prints no duration. */
function outageDuration(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return null;
  return minutes >= 90 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
}

export function AiHealthStrip({ onOpen }: { onOpen: () => void }) {
  const { health } = useAiHealth();
  const { buckets } = useAiWindowBuckets();
  const fmt = useFormat();

  /* The pre-warning tier. Both halves are required and both come from the
     worker: a reading fresh enough to still be true, and a measured burn that
     crosses the ceiling before the window resets. The rules live in one pure
     module so the settings pill and the Cockpit entry can never drift from
     what this strip claims. */
  const preWarning = useMemo(() => deriveWindowPreWarning(buckets), [buckets]);

  const level = health?.level ?? null;
  const failing = level === "down" || level === "degraded";

  /* SPRKS fixed it itself. Not an alarm — a receipt — so it is green, carries no
     "what you are losing" line, and disappears on its own once deriveHealth
     stops reporting the level. Placed before the pre-warning branch because the
     switch is CAUSED by a window emptying: both would be true at once, and the
     receipt is the one that answers "so what is happening about it?". */
  if (!failing && level === "recovered") {
    return (
      <button
        type="button"
        onClick={onOpen}
        title={health?.summary}
        className="shrink-0 w-full h-8 border-b flex items-center gap-2 px-3 sm:px-4 text-left cursor-pointer bg-emerald-50 border-emerald-200 hover:bg-emerald-100"
      >
        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-emerald-500" />
        <span className="text-[11px] font-semibold shrink-0 text-emerald-800">
          Sprks AI fixed itself
        </span>
        <span className="text-[11px] truncate min-w-0 text-emerald-700/80">{health?.summary}</span>
        <div className="flex-1" />
        <span className="text-[10px] shrink-0 hidden lg:inline text-emerald-700/70">
          work is running again — nothing to do
        </span>
        <span className="hidden sm:inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded border bg-white/70 shrink-0 border-emerald-300 text-emerald-700">
          View status →
        </span>
      </button>
    );
  }

  // Healthy, unknown, or not yet read → the plan window is the only thing left
  // that could be worth saying, and usually it is not.
  if (!failing) {
    // Never claim "running out" before we know whether AI is even alive — a
    // one-frame amber that flips to red reads as two different incidents.
    if (!preWarning || health === null) return null;
    return (
      <button
        type="button"
        onClick={onOpen}
        title={`${preWarning.bucketLabel} window — empty before ${formatResetMoment(preWarning.resetIso)} at the current pace`}
        className="shrink-0 w-full h-8 border-b flex items-center gap-2 px-3 sm:px-4 text-left cursor-pointer bg-amber-50 border-amber-200 hover:bg-amber-100"
      >
        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-amber-500" />
        <span className="text-[11px] font-semibold shrink-0 text-amber-800">
          Sprks AI is running out
        </span>
        <span className="text-[11px] truncate min-w-0 text-amber-700/80">
          {preWarning.bucketLabel} window{" "}
          <span className="tabular-nums">{fmt.percent(preWarning.pct, { decimals: 0 })}</span> — empty
          before {formatResetMoment(preWarning.resetIso)} at the current pace
        </span>
        <div className="flex-1" />
        {/* The consequence, not the diagnosis — the same slot the failure tiers
            use for what an operator is actually losing. */}
        <span className="text-[10px] shrink-0 hidden lg:inline text-amber-700/70">
          new AI work pauses until the reset
        </span>
        <span className="hidden sm:inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded border bg-white/70 shrink-0 border-amber-300 text-amber-700">
          View status →
        </span>
      </button>
    );
  }

  const down = level === "down";
  const duration = outageDuration(health?.secondsSinceSuccess ?? null);

  return (
    <button
      type="button"
      onClick={onOpen}
      title={health?.summary}
      className={`shrink-0 w-full h-8 border-b flex items-center gap-2 px-3 sm:px-4 text-left cursor-pointer ${
        down
          ? "bg-red-50 border-red-200 hover:bg-red-100"
          : "bg-amber-50 border-amber-200 hover:bg-amber-100"
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${down ? "bg-red-500" : "bg-amber-500"}`} />
      <span
        className={`text-[11px] font-semibold shrink-0 ${down ? "text-red-800" : "text-amber-800"}`}
      >
        {down ? "Sprks AI is not running" : "Sprks AI is degraded"}
        {duration && <span className="tabular-nums"> · {duration}</span>}
      </span>
      <span
        className={`text-[11px] truncate min-w-0 ${down ? "text-red-700/80" : "text-amber-700/80"}`}
      >
        {health?.summary}
      </span>
      <div className="flex-1" />
      {/* The consequence, not the diagnosis — what an operator is actually
          losing while this is up. Desktop only; the phone keeps the summary. */}
      <span
        className={`text-[10px] shrink-0 hidden lg:inline ${down ? "text-red-700/70" : "text-amber-700/70"}`}
      >
        {down ? "Inbound messages are not being triaged" : "Some calls are being rejected"}
      </span>
      {/* A SPAN, not a nested button — the whole strip already carries the
          click, and on a phone this is hidden so the strip is the tap target. */}
      <span
        className={`hidden sm:inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded border bg-white/70 shrink-0 ${
          down ? "border-red-300 text-red-700" : "border-amber-300 text-amber-700"
        }`}
      >
        View status →
      </span>
    </button>
  );
}
