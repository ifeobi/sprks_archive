"use client";

/* ═══ AskChecklist — ONE ask list, two anchors ═══
   Per brief copilot-adaptive-panel decisions 6/7.

   The client's open questions used to render twice (rail summary +
   composer strip) — two lists, one canonical set, "two AIs" feel. This
   component is now the ONLY render: the Copilot rail hosts it as the
   "To answer" card, and the composer's "n of m answered" counter opens
   the SAME component in a popover for narrow screens / mid-typing
   glances (the spar fold — a bare counter can't name the missing
   asks).

   Coverage ticks follow the LIVE draft via draftBodyStore (ReplyBox
   publishes on change; only this component re-renders per keystroke,
   debounced). A team note answers nobody, so coverage claims pause
   outside client mode (brief §4C). Ticks stay hints, never gates
   (INV-2 wording), and send never depends on them. */

import { useEffect, useMemo, useState } from "react";
import { askCoverage, type OutstandingAsk } from "@/logic/desk/outstandingAsks";
import type { AskFacts } from "@/logic/desk/askFacts";
import { useDraftBody } from "@/ui/desk/conversation/draftBodyStore";
import { TranslatedText } from "@/ui/desk/conversation/TranslatedText";

const FOLD_AT = 5;
const COVERAGE_DEBOUNCE_MS = 200;

export type AskChecklistProps = {
  conversationId: string;
  asks: readonly OutstandingAsk[];
  askFacts?: ReadonlyMap<string, AskFacts>;
  /** Drops a grounded snippet into the REAL composer (nothing sends). */
  onInsert?: (text: string) => void;
  /** Tally hook — a chip insert IS a suggestion consumed, so the
      accuracy meter that gates future autonomy must count it (hardening,
      2026-07-11). Both anchors (rail card + composer popover) pass the
      same recorder; measurement only, no behavior change. */
  onFactInserted?: (askKey: string) => void;
};

export function AskChecklist({
  conversationId,
  asks,
  askFacts,
  onInsert,
  onFactInserted,
}: AskChecklistProps) {
  const draft = useDraftBody();
  const clientMode =
    draft.conversationId === conversationId && draft.mode === "client";
  const liveBody = clientMode ? draft.body : "";

  /* Debounce the body for the per-row tick pass — a 20-ask thread runs
     askCoverage × 20; at every keystroke that's wasted work the eye
     can't follow anyway. */
  const [debounced, setDebounced] = useState(liveBody);
  /* On a CONVERSATION SWITCH the debounced value must reset SYNCHRONOUSLY
     — otherwise conv A's draft text keeps driving conv B's coverage ticks
     until the 200ms timer fires, showing a ✓ on B computed from A's draft
     (break-it test, 2026-07-10; the "storing info from previous renders"
     pattern React sanctions for exactly this). Debouncing only smooths
     typing WITHIN one conversation. */
  const [lastConv, setLastConv] = useState(conversationId);
  if (conversationId !== lastConv) {
    setLastConv(conversationId);
    setDebounced(liveBody);
  }
  useEffect(() => {
    const t = window.setTimeout(
      () => setDebounced(liveBody),
      COVERAGE_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(t);
  }, [liveBody]);

  const coveredByKey = useMemo(() => {
    const m = new Map<string, boolean>();
    if (!debounced.trim()) return m;
    for (const a of asks) m.set(a.key, askCoverage(debounced, a));
    return m;
  }, [debounced, asks]);

  const [showAll, setShowAll] = useState(false);
  useEffect(() => setShowAll(false), [conversationId]);

  const shown = showAll ? asks : asks.slice(-FOLD_AT);
  const hidden = asks.length - shown.length;

  if (asks.length === 0) return null;

  return (
    <div>
      <ul className="space-y-0.5">
        {shown.map((a) => {
          const covered = clientMode && coveredByKey.get(a.key) === true;
          const facts = askFacts?.get(a.key);
          return (
            <li key={a.key} className="py-0.5">
              <div className="flex items-start gap-1.5 text-[10.5px] leading-snug">
                <span
                  className={`shrink-0 ${covered ? "text-emerald-600" : "text-gray-300"}`}
                  title={
                    !clientMode
                      ? "Coverage paused — the composer is on a team note"
                      : covered
                        ? "Your draft seems to touch this — your call"
                        : "Not in your draft yet"
                  }
                  aria-hidden="true"
                >
                  {covered ? "✓" : "○"}
                </span>
                <span
                  className={`flex-1 min-w-0 ${covered ? "text-gray-400" : "text-gray-700"}`}
                >
                  <TranslatedText text={a.text} />
                </span>
              </div>
              {/* Grounded facts — REAL stock + the linked inquiry's stated
                  value, nothing invented. A stone chip drops the snippet
                  into the draft; the inquiry value is read-only. */}
              {facts && (facts.stones.length > 0 || facts.inquiryPrice) && (
                <div className="flex items-center gap-1 flex-wrap mt-0.5 ml-[18px]">
                  {facts.stones.map((f) => (
                    <button
                      key={f.stoneId}
                      type="button"
                      onClick={
                        onInsert
                          ? () => {
                              onInsert(f.snippet);
                              onFactInserted?.(a.key);
                            }
                          : undefined
                      }
                      disabled={!onInsert}
                      className="inline-flex items-center gap-1 text-[9.5px] px-1.5 py-0.5 rounded border border-gray-200 bg-white text-gray-600 hover:border-blue-300 hover:bg-gray-50 tabular-nums disabled:cursor-default"
                      title={`In stock — click to insert into your reply\n${f.snippet}`}
                    >
                      <span aria-hidden="true">◆</span>
                      <span>{f.label}</span>
                      {f.priceLabel && (
                        <span className="font-medium text-gray-700">
                          {f.priceLabel}
                        </span>
                      )}
                    </button>
                  ))}
                  {facts.inquiryPrice && (
                    <span
                      className="text-[9.5px] px-1.5 py-0.5 rounded border border-gray-100 bg-gray-50 text-gray-500 tabular-nums"
                      title="The linked inquiry's stated value — reference only"
                    >
                      {facts.inquiryPrice.inquiryId} ·{" "}
                      {facts.inquiryPrice.valueLabel}
                    </span>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-1 text-[10px] text-gray-400 hover:text-gray-600"
          title="Show every open question"
        >
          +{hidden} more · show all
        </button>
      )}
      {showAll && asks.length > FOLD_AT && (
        <button
          type="button"
          onClick={() => setShowAll(false)}
          className="mt-1 text-[10px] text-gray-400 hover:text-gray-600"
          title="Fold the list back down"
        >
          show fewer
        </button>
      )}
    </div>
  );
}
