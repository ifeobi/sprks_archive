"use client";

/* ═══ DeskDrafts — Inbox AI draft behavior ═══

   The Inbox shows AI-drafted replies under the copilot rail's "Drafts"
   section. Chrome's SprksSettings owns the cross-module AI state
   (model, budget, pulse line). This section configures the per-inbox
   behavior — which triggers drafts, tone presets, guard rails, review
   policy.

   v3 phase 7: trigger toggles now persist to localStorage via
   `draftTriggers.ts`. Tone + review-policy rows remain UI-only stubs
   until a backend exists for them. */

import { useEffect, useState } from "react";
import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import {
  TRIGGER_DEFS,
  isTriggerActive,
  setTriggerActive,
  type TriggerId,
} from "@/logic/ai/draftTriggers";

/* Per-trigger pill tone — derived from the category, keeps the legacy
   color coding. */
const TONE_BY_ID: Record<TriggerId, PillTone> = {
  repeat_client: "green",
  simple_price: "blue",
  stock_availability: "blue",
  appointment_request: "orange",
  after_hours: "gray",
  vip_never_autosend: "teal",
};

export function DeskDrafts() {
  const toast = useToast();
  /* Mirror the persisted state into React state so toggle clicks
     re-render immediately without a reload. Initialised on mount to
     avoid SSR hydration mismatch (localStorage isn't available on
     the server). */
  const [activeMap, setActiveMap] = useState<Record<TriggerId, boolean>>(() =>
    /* SSR: fall back to defaults. */
    TRIGGER_DEFS.reduce(
      (acc, t) => ({ ...acc, [t.id]: t.defaultActive }),
      {} as Record<TriggerId, boolean>,
    ),
  );
  useEffect(() => {
    const next = TRIGGER_DEFS.reduce(
      (acc, t) => ({ ...acc, [t.id]: isTriggerActive(t.id) }),
      {} as Record<TriggerId, boolean>,
    );
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mount-time hydration from localStorage
    setActiveMap(next);
  }, []);

  const toggle = (id: TriggerId) => {
    const next = !activeMap[id];
    setTriggerActive(id, next);
    setActiveMap((prev) => ({ ...prev, [id]: next }));
    const def = TRIGGER_DEFS.find((t) => t.id === id);
    toast.show(`${def?.label}: ${next ? "On" : "Off"}`, "success");
  };

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Configures which inbound messages trigger an AI-drafted reply, the tone preset,
        and whether the draft is auto-sent or staged for review. Cross-module AI (model,
        budget) is owned by the global AI settings in Cockpit.
      </div>

      {/* ── Triggers ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Draft triggers</div>
        {/* Honest-UI (2026-07-07): the in-inbox surface these toggles fed (the
            demo "Suggested triggers" module) was removed — nothing fires from
            them live yet. Keep the toggles (the preference persists for the
            live wiring) but say plainly they don't act yet, so an On toggle
            isn't read as working behavior. */}
        <div className="mb-1.5 text-[10px] text-gray-500 bg-gray-50 border border-gray-200 rounded-md px-2.5 py-1.5 leading-relaxed">
          Not live yet — these save your preference for when auto-draft triggers
          are wired. No draft fires from them today.
        </div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {TRIGGER_DEFS.map((t) => {
            const active = activeMap[t.id];
            return (
              <div key={t.id} className="group px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50 last:border-b-0">
                <div className="flex items-center gap-3">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${active ? "bg-emerald-400" : "bg-gray-300"}`} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-medium text-gray-800">{t.label}</span>
                      <Pill t={TONE_BY_ID[t.id]}>trigger</Pill>
                    </div>
                    <div className="text-[10px] text-gray-400 mt-0.5">{t.description}</div>
                  </div>
                  <button
                    onClick={() => toggle(t.id)}
                    className={`text-[10px] font-medium px-2 py-0.5 rounded border shrink-0 transition-colors ${
                      active
                        ? "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        : "border-gray-200 text-gray-600 hover:bg-gray-50"
                    }`}
                  >
                    {active ? "On" : "Off"}
                  </button>
                  <button
                    onClick={() => toast.show(`Edit ${t.label} — pattern editor ships in backend phase`, "info")}
                    className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500 shrink-0"
                  >
                    Edit
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Tone presets ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Tone per entity</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
          {([
            { code: "BR", name: "SampleTradingCo",  tone: "Concise, trade-professional",         sample: "Available. $2,800/ct. 47.32ct F VS1. Ship via Malca-Amit?" },
            { code: "OJ", name: "SampleJewelryCo",   tone: "Warm, enthusiastic, emoji OK",         sample: "Hi Sarah! The Adelaide band is still available in 18k rose 💖" },
            { code: "GD", name: "SampleRetailCo",      tone: "Formal French, vouvoiement",           sample: "Bonjour Madame, votre bague est prête pour l'essayage mardi." },
          ] as const).map((e) => (
            <div key={e.code} className="flex items-start gap-3 py-1.5">
              <span className="text-[9px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded w-8 text-center shrink-0 mt-0.5">{e.code}</span>
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{e.name} — {e.tone}</div>
                <div className="text-[10px] text-gray-400 italic mt-0.5 truncate">&ldquo;{e.sample}&rdquo;</div>
              </div>
              <button
                onClick={() => toast.show(`Edit ${e.code} tone — tone editor ships in backend phase`, "info")}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* ── Review policy ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Review policy</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          {([
            { label: "Auto-send threshold", value: "0.90 confidence", desc: "Drafts above this send automatically; below require human click" },
            { label: "Review window",       value: "3 min",           desc: "After the timer, unreviewed drafts fall back to auto-send or cancel per below" },
            { label: "On timeout",          value: "Cancel",          desc: "Safer default — message stays in Needs You" },
            { label: "Blocked phrases",     value: "12 phrases",      desc: "Guaranteed stoppers (price promises, delivery dates, legal claims)" },
            { label: "Required disclaimer", value: "Off",             desc: "Append \"Prices subject to availability\" to every price quote" },
            { label: "Link to source",      value: "On",              desc: "Every draft shows which inbound message it's replying to" },
          ] as const).map((r) => (
            <div key={r.label} className="flex items-center gap-3 py-0.5">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
                <div className="text-[10px] text-gray-400">{r.desc}</div>
              </div>
              <span className="text-[11px] tabular-nums font-medium text-gray-700 text-right">{r.value}</span>
              <button
                onClick={() => toast.show(`Edit ${r.label} — review policy editor ships in backend phase`, "info")}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
