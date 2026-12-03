"use client";

/* ═══ OrdersModes — Settings section for per-kind pipeline mode ═══
   Per brief §7. Toggle each inventory kind between "full 4-stage pipeline"
   and "simplified (skip to Stage 2 on invoice)".

   Defaults match the brief:
     Full:       single / parcel / gem / gem-parcel / jewel
     Simplified: mounting / finding / material / metal

   User overrides persist to localStorage via
   src/data/flow-pipeline-modes.ts. On change, a custom event fires so
   live components (AddButton, OrdersTab) re-read.
*/

import { useEffect, useState } from "react";
import { confirmDialog } from "@/ui/confirm";
import {
  getAllPipelineModes,
  setPipelineMode,
  resetPipelineModes,
  DEFAULT_PIPELINE_MODES,
  type PipelineMode,
} from "@/data/orders-modes";
import {
  getAiWatcherEnabled,
  setAiWatcherEnabled,
  getEntityFlags,
  setEntityFlag,
} from "@/logic/ai/OrdersAiWatcher";
import type { OrderIdentityKind } from "@/data/order-items";
import type { DocEntity } from "@/data/documents";

type KindRow = {
  kind: OrderIdentityKind;
  label: string;
  description: string;
  recommendation: PipelineMode;
};

const KIND_ROWS: KindRow[] = [
  {
    kind: "single",
    label: "Stones (singles)",
    description: "Identifiable stones with cert, partner history, chain of custody.",
    recommendation: "full",
  },
  {
    kind: "parcel",
    label: "Parcels",
    description: "Bulk diamonds with sub-lots, sort events, partner ledger.",
    recommendation: "full",
  },
  {
    kind: "lab-single",
    label: "Lab singles",
    description: "Lab-grown diamond singles. Priced per-carat, no Rap. CVD/HPHT growth method tracked.",
    recommendation: "full",
  },
  {
    kind: "lab-parcel",
    label: "Lab parcels",
    description: "Lab-grown diamond parcels. Usually melee size.",
    recommendation: "full",
  },
  {
    kind: "gem",
    label: "Gems (singles)",
    description: "Colored stones with origin, treatment, lab report.",
    recommendation: "full",
  },
  {
    kind: "gem-parcel",
    label: "Gem parcels",
    description: "Calibrated / mixed / matched gem lots.",
    recommendation: "full",
  },
  {
    kind: "jewel",
    label: "Jewels (finished)",
    description: "Completed pieces with model, SKU, market price.",
    recommendation: "full",
  },
  {
    kind: "mounting",
    label: "Mountings",
    description: "Counted inventory — heads, shanks, bezels. Replenishment order.",
    recommendation: "simplified",
  },
  {
    kind: "finding",
    label: "Findings",
    description: "Counted inventory — clasps, backs, bails, chain.",
    recommendation: "simplified",
  },
  {
    kind: "material",
    label: "Materials",
    description: "Consumables — solder, wax, acid, polishing compound.",
    recommendation: "simplified",
  },
  {
    kind: "metal",
    label: "Metals",
    description: "Precious metal alloys — event-ledger (transactions).",
    recommendation: "simplified",
  },
];

export function OrdersModes() {
  const [modes, setModes] = useState(getAllPipelineModes());
  const [aiEnabled, setAiEnabled] = useState(false);
  const [entityFlags, setEntityFlags] = useState<Record<DocEntity, boolean>>({
    br: true,
    oj: true,
    gd: true,
  });

  useEffect(() => {
    setAiEnabled(getAiWatcherEnabled());
    setEntityFlags(getEntityFlags());
    const onChange = () => setModes(getAllPipelineModes());
    const onAi = () => {
      setAiEnabled(getAiWatcherEnabled());
      setEntityFlags(getEntityFlags());
    };
    if (typeof window !== "undefined") {
      window.addEventListener("sprks:pipeline-modes-changed", onChange as EventListener);
      window.addEventListener("sprks:ai-watcher-toggled", onAi as EventListener);
      return () => {
        window.removeEventListener("sprks:pipeline-modes-changed", onChange as EventListener);
        window.removeEventListener("sprks:ai-watcher-toggled", onAi as EventListener);
      };
    }
  }, []);

  const set = (kind: OrderIdentityKind, mode: PipelineMode) => {
    const isDefault = DEFAULT_PIPELINE_MODES[kind] === mode;
    setPipelineMode(kind, isDefault ? null : mode);
  };

  const anyOverridden = KIND_ROWS.some((r) => modes[r.kind] !== DEFAULT_PIPELINE_MODES[r.kind]);

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Per-kind choice between the full 4-stage pipeline (Announced → Confirmed →
        Reconciled → In stock) and a simplified path that skips stages 0-1 for
        counted fungible inventory. Counted types default to simplified because
        ordering a box of jump rings doesn&apos;t warrant pipeline ceremony.
      </div>

      <div className="border border-gray-200 rounded-lg overflow-hidden bg-white">
        <div className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-4 py-2 bg-gray-50 border-b border-gray-200 text-[9px] uppercase tracking-wide text-gray-400 font-semibold">
          <div>Kind</div>
          <div>Mode</div>
          <div className="w-20 text-right">Default</div>
        </div>
        <div className="divide-y divide-gray-100">
          {KIND_ROWS.map((row) => {
            const current = modes[row.kind];
            const isDefault = current === row.recommendation;
            return (
              <div key={row.kind} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-gray-900">{row.label}</div>
                  <div className="text-[10px] text-gray-500 leading-snug mt-0.5">{row.description}</div>
                </div>
                <div className="inline-flex rounded-md border border-gray-200 overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => set(row.kind, "full")}
                    className={`px-3 py-1 text-[10px] font-medium ${
                      current === "full"
                        ? "bg-gray-900 text-white"
                        : "bg-white text-gray-600 hover:bg-gray-50"
                    }`}
                  >
                    Full (4-stage)
                  </button>
                  <button
                    type="button"
                    onClick={() => set(row.kind, "simplified")}
                    className={`px-3 py-1 text-[10px] font-medium border-l border-gray-200 ${
                      current === "simplified"
                        ? "bg-gray-900 text-white"
                        : "bg-white text-gray-600 hover:bg-gray-50"
                    }`}
                  >
                    Simplified
                  </button>
                </div>
                <div className="w-20 text-right shrink-0">
                  {isDefault ? (
                    <span className="text-[10px] text-gray-400">default</span>
                  ) : (
                    <span className="text-[10px] text-amber-600">override</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {anyOverridden && (
        <div className="flex items-center justify-between px-4 py-2 bg-amber-50/40 border border-amber-200 rounded">
          <div className="text-[11px] text-amber-700">
            Some modes are overridden from defaults. New intakes use the override until reset.
          </div>
          <button
            type="button"
            onClick={() => {
              confirmDialog({
                title: "Reset all pipeline modes to defaults?",
                confirmLabel: "Reset",
                onConfirm: () => resetPipelineModes(),
              });
            }}
            className="px-2 py-1 text-[10px] rounded border border-amber-300 bg-white hover:bg-amber-50 text-amber-700 font-medium shrink-0"
          >
            Reset defaults
          </button>
        </div>
      )}

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Changes apply to new intakes immediately. Existing Order items keep their
        current stage regardless of mode change.
      </div>

      {/* ─── AI watcher toggle (demo) — master + per-entity ─── */}
      <div className="border border-gray-200 rounded-lg overflow-hidden bg-white mt-4">
        <div className="px-4 py-3 border-b border-gray-100 flex items-center gap-3">
          <div className="flex-1">
            <div className="text-[12px] font-semibold text-gray-900">AI watcher (demo)</div>
            <div className="text-[10px] text-gray-500 leading-snug mt-0.5">
              Emits fake AI-proposed Order items every 45 seconds using real
              trade data (Volkov, Mumbai Gems, Schiffer, Ferrari Group, Stuller,
              Bhatt Diamond, Diamond Foundry, Lumière Labs) and confidence 60-95%.
              Proposals appear as inline cards in the Announced column of each
              entity&apos;s Orders tab with [Confirm] [Reject] actions.
            </div>
            <div className="text-[10px] text-amber-700 leading-snug mt-1">
              Production: Ife replaces the stub with real WhatsApp + email
              parsing + LLM mazal classifier. UI stays identical.
            </div>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={aiEnabled}
              onChange={(e) => setAiWatcherEnabled(e.target.checked)}
              className="h-3.5 w-3.5"
            />
            <span className="text-[11px] text-gray-700 font-medium">
              {aiEnabled ? "Master on" : "Master off"}
            </span>
          </label>
        </div>

        {/* Per-entity toggles — only effective when master is on */}
        <div className={`px-4 py-3 ${aiEnabled ? "" : "opacity-40"}`}>
          <div className="text-[10px] uppercase tracking-wide text-gray-400 font-semibold mb-2">
            Per-entity scope
          </div>
          <div className="text-[10px] text-gray-500 leading-snug mb-3">
            Scope which entity&apos;s WhatsApp / email the AI watches. Default all on.
            Turn off an entity if its chats are personal or out-of-scope.
          </div>
          <div className="space-y-1.5">
            {(
              [
                { id: "br" as DocEntity, label: "SampleTradingCo (BR)", color: "#10b981" },
                { id: "oj" as DocEntity, label: "SampleJewelryCo (OJ)", color: "#3b82f6" },
                { id: "gd" as DocEntity, label: "SampleRetailCo (GD)", color: "#f97316" },
              ] as const
            ).map((row) => (
              <label
                key={row.id}
                className="flex items-center gap-3 text-[11px] cursor-pointer hover:bg-gray-50 rounded px-2 py-1"
              >
                <input
                  type="checkbox"
                  checked={entityFlags[row.id]}
                  disabled={!aiEnabled}
                  onChange={(e) => setEntityFlag(row.id, e.target.checked)}
                  className="h-3.5 w-3.5"
                />
                <span
                  className="w-5 h-5 rounded flex items-center justify-center text-[9px] font-bold text-white shrink-0"
                  style={{ backgroundColor: row.color }}
                >
                  {row.id.toUpperCase()}
                </span>
                <span className="text-gray-700 flex-1">{row.label}</span>
                <span className={`text-[10px] font-medium ${entityFlags[row.id] ? "text-emerald-600" : "text-gray-400"}`}>
                  {entityFlags[row.id] ? "watching" : "skip"}
                </span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
