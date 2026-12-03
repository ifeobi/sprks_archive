"use client";

/* === RFID Settings Panel — cross-entity RFID configuration hub ===

   Five sub-tabs:
   1. Stations  — all 31 stations with reader status, scale, default operator
   2. Operators — NFC card holders list with status + permitted stations
   3. Tags      — tag inventory summary by type, binding status
   4. Thresholds — anomaly config: weight diff %, stuck time, offline timeout
   5. Simulator — promotes the existing RfidSimulator to a sub-tab

   Consolidates what CaratsRfidSettings / JewelsRfidSettings / GdRfidSettings
   expose per-entity into a single cross-entity overview. The per-entity panels
   continue to exist for entity-scoped Configure tabs.
*/

import { useEffect, useState } from "react";
import { Pill, Toggle } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { formatNumber } from "@/lib/format";
import { stations, stationsByStage, STAGE_LABELS } from "@/data/stations";
import {
  readers,
  scales,
  rfidTags,
  operatorCards,
  operatorNameFor,
  shortTagId,
  type TagType,
  type TagLifecycleState,
} from "@/data/rfid";
import { rfidStore, useRfidStore } from "@/logic/rfidEventStore";
import {
  DEFAULT_ANOMALY_THRESHOLDS,
  getAnomalyThresholds,
  saveAnomalyThresholds,
} from "@/logic/rfid/anomalyDetector";
import { rebindTagRows, retireTagRow, rfidRepoConfigured } from "@/lib/supabase/rfidRepo";
import { StationChip } from "@/ui/shared/StationChip";
import { ReaderStatusDot } from "@/ui/shared/ReaderStatusDot";
import { NumberField } from "@/ui/shared/NumberField";
import { RfidSimulator } from "@/ui/settings/RfidSimulator";
import { printers as printerList } from "@/data/printers";
import { labelPrintQueue, useLabelPrintQueue } from "@/logic/rfid/labelPrintQueue";
import {
  generateZpl,
  formatStoneDescription,
  formatCertNumber,
  type StonePrintInput,
  type LabelSettings,
} from "@/logic/rfid/zplGenerator";

/* === Types === */

type RfidTab = "stations" | "operators" | "tags" | "printers" | "labels" | "thresholds" | "simulator";

const TABS: Array<{ id: RfidTab; label: string; desc: string }> = [
  { id: "stations", label: "Stations", desc: "31 stations across OJ, BR, GD" },
  { id: "operators", label: "Operators", desc: "NFC card holders + permissions" },
  { id: "tags", label: "Tags", desc: "Tag inventory by type + binding" },
  { id: "printers", label: "Printers", desc: "3× Zebra RZ400 — BR, OJ, GD" },
  { id: "labels", label: "Label templates", desc: "Sticker + slim jewelry preview" },
  { id: "thresholds", label: "Thresholds", desc: "Anomaly detection config" },
  { id: "simulator", label: "Simulator", desc: "Testing + setup + training" },
];

/* === Component === */

export function RfidSettingsPanel({
  embedded = false,
}: {
  /** Embedded inside RFID → Setup (RFID restructure 2026-05-18). Drops
      the "Stations" sub-tab — Read points is the canonical surface in
      Setup now — and defaults to Operators. Standalone use unchanged. */
  embedded?: boolean;
} = {}) {
  const toast = useToast();
  const visibleTabs = embedded ? TABS.filter((t) => t.id !== "stations") : TABS;
  const [tab, setTab] = useState<RfidTab>(embedded ? "operators" : "stations");

  /* Threshold states — defaults render first (SSR-safe), then the
     persisted values load on mount (avoids a hydration mismatch). */
  const [weightDiffPct, setWeightDiffPct] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.weightDiffPct,
  );
  const [stuckBenchMin, setStuckBenchMin] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.stuckBenchMin,
  );
  const [stuckQcMin, setStuckQcMin] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.stuckQcMin,
  );
  const [stuckCastMin, setStuckCastMin] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.stuckCastMin,
  );
  const [offlineTimeoutMin, setOfflineTimeoutMin] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.readerOfflineMin,
  );
  useEffect(() => {
    const t = getAnomalyThresholds();
    setWeightDiffPct(t.weightDiffPct);
    setStuckBenchMin(t.stuckBenchMin);
    setStuckQcMin(t.stuckQcMin);
    setStuckCastMin(t.stuckCastMin);
    setOfflineTimeoutMin(t.readerOfflineMin);
  }, []);

  const resetThresholdsToDefaults = () => {
    setWeightDiffPct(DEFAULT_ANOMALY_THRESHOLDS.weightDiffPct);
    setStuckBenchMin(DEFAULT_ANOMALY_THRESHOLDS.stuckBenchMin);
    setStuckQcMin(DEFAULT_ANOMALY_THRESHOLDS.stuckQcMin);
    setStuckCastMin(DEFAULT_ANOMALY_THRESHOLDS.stuckCastMin);
    setOfflineTimeoutMin(DEFAULT_ANOMALY_THRESHOLDS.readerOfflineMin);
    saveAnomalyThresholds(DEFAULT_ANOMALY_THRESHOLDS);
    toast.show("Thresholds reset to defaults", "success");
  };

  return (
    <div className="flex h-full">
      {/* Left nav */}
      <div className="w-56 border-r border-gray-200 bg-gray-50 p-2 shrink-0 overflow-y-auto">
        <div className="px-2 py-3 mb-1">
          <div className="text-[11px] font-semibold text-gray-900">RFID Hub</div>
          <div className="text-[10px] text-gray-400 mt-0.5">Cross-entity configuration</div>
        </div>
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`w-full text-left px-2 py-1.5 rounded mb-0.5 ${
              tab === t.id ? "bg-white border border-gray-200 shadow-sm" : "hover:bg-white"
            }`}
          >
            <div className={`text-[11px] font-semibold ${tab === t.id ? "text-gray-900" : "text-gray-700"}`}>
              {t.label}
            </div>
            <div className="text-[10px] text-gray-400 mt-0.5">{t.desc}</div>
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {tab === "stations" && <StationsTab />}
        {tab === "operators" && <OperatorsTab />}
        {tab === "tags" && <TagsTab />}
        {tab === "printers" && <PrintersTab />}
        {tab === "labels" && <LabelTemplatesTab />}
        {tab === "thresholds" && (
          <ThresholdsTab
            weightDiffPct={weightDiffPct} setWeightDiffPct={setWeightDiffPct}
            stuckBenchMin={stuckBenchMin} setStuckBenchMin={setStuckBenchMin}
            stuckQcMin={stuckQcMin} setStuckQcMin={setStuckQcMin}
            stuckCastMin={stuckCastMin} setStuckCastMin={setStuckCastMin}
            offlineTimeoutMin={offlineTimeoutMin} setOfflineTimeoutMin={setOfflineTimeoutMin}
            onSave={() => {
              saveAnomalyThresholds({
                weightDiffPct,
                stuckBenchMin,
                stuckQcMin,
                stuckCastMin,
                readerOfflineMin: offlineTimeoutMin,
              });
              toast.show("Thresholds saved", "success");
            }}
            onReset={resetThresholdsToDefaults}
          />
        )}
        {tab === "simulator" && (
          <div className="h-full -m-0">
            <RfidSimulator />
          </div>
        )}
      </div>
    </div>
  );
}

/* === Sub-tabs === */

function StationsTab() {
  const grouped = stationsByStage();
  const readerStatus = (stationId: string) => {
    const st = stations.find((s) => s.id === stationId);
    if (!st?.readerId) return null;
    return readers.find((r) => r.id === st.readerId) ?? null;
  };

  return (
    <div className="p-4 space-y-4 max-w-5xl">
      <SectionHeader
        title="Station registry"
        description="All 31 stations across OJ (Jewels), BR (Carats), and GD (Paris)"
      />
      {(["DSG", "PRT", "TRB", "CAS", "BNH", "QC", "CARATS", "SHOP"] as const).map((stage) => {
        const rows = grouped[stage];
        if (!rows || rows.length === 0) return null;
        return (
          <div key={stage} className="rounded border border-gray-200 overflow-hidden">
            <div className="px-3 py-1.5 border-b border-gray-200 bg-gray-50 flex items-center gap-2">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                {STAGE_LABELS[stage]}
              </div>
              <span className="text-[9px] font-medium text-gray-400">{rows.length} station{rows.length !== 1 ? "s" : ""}</span>
            </div>
            <table className="w-full">
              <thead>
                <tr className="text-[9px] uppercase text-gray-400 tracking-wider bg-gray-50/50">
                  <th className="px-3 py-1.5 text-left">Station</th>
                  <th className="px-3 py-1.5 text-left">Label</th>
                  <th className="px-3 py-1.5 text-left">Entity</th>
                  <th className="px-3 py-1.5 text-left">Reader</th>
                  <th className="px-3 py-1.5 text-left">Scale</th>
                  <th className="px-3 py-1.5 text-left">Operator</th>
                  <th className="px-3 py-1.5 text-left">Mode</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((st) => {
                  const r = readerStatus(st.id);
                  const scale = st.scaleId ? scales.find((s) => s.id === st.scaleId) : null;
                  return (
                    <tr key={st.id} className="border-b border-gray-100 hover:bg-gray-50/60 text-[11px]">
                      <td className="px-3 py-2"><StationChip stationId={st.id} size="sm" /></td>
                      <td className="px-3 py-2 text-gray-700">{st.label}</td>
                      <td className="px-3 py-2">
                        <span className={`text-[9px] font-bold ${
                          st.entity === "OJ" ? "text-blue-600" : st.entity === "BR" ? "text-emerald-600" : "text-orange-600"
                        }`}>{st.entity}</span>
                      </td>
                      <td className="px-3 py-2"><ReaderStatusDot reader={r} size="sm" /></td>
                      <td className="px-3 py-2 text-[10px] text-gray-500">{scale?.model ?? "---"}</td>
                      <td className="px-3 py-2 text-[10px] text-gray-600">
                        {st.expectedDefaultOperator ? operatorNameFor(st.expectedDefaultOperator) : "---"}
                      </td>
                      <td className="px-3 py-2">
                        <Pill t={st.mode === "live" ? "green" : st.mode === "simulated" ? "blue" : "gray"}>
                          {st.mode}
                        </Pill>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

function OperatorsTab() {
  return (
    <div className="p-4 space-y-4 max-w-4xl">
      <SectionHeader
        title="Operator NFC cards"
        description="All NFC card holders with status and permitted stations"
      />
      <div className="rounded border border-gray-200 overflow-hidden">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200 text-[9px] uppercase text-gray-400 tracking-wider">
              <th className="px-3 py-2 text-left">Card UID</th>
              <th className="px-3 py-2 text-left">Operator</th>
              <th className="px-3 py-2 text-left">Label</th>
              <th className="px-3 py-2 text-left">Permitted stations</th>
              <th className="px-3 py-2 text-left">Issued</th>
              <th className="px-3 py-2 text-left">Status</th>
            </tr>
          </thead>
          <tbody>
            {operatorCards.map((c) => (
              <tr key={c.id} className="border-b border-gray-100 hover:bg-gray-50/60">
                <td className="px-3 py-2 font-mono text-[10px] text-gray-500">{c.id}</td>
                <td className="px-3 py-2 font-medium text-gray-800">{operatorNameFor(c.issuedTo)}</td>
                <td className="px-3 py-2 text-[10px] text-gray-500">{c.label}</td>
                <td className="px-3 py-2 text-[10px] text-gray-600">
                  {c.permittedStations === "*" ? (
                    <span className="text-emerald-600 font-medium">All stations</span>
                  ) : (
                    <span className="font-mono">{c.permittedStations.join(", ")}</span>
                  )}
                </td>
                <td className="px-3 py-2 text-[10px] text-gray-400 tabular-nums">
                  {new Date(c.issuedAt).toLocaleDateString()}
                </td>
                <td className="px-3 py-2">
                  <Pill t={c.status === "active" ? "green" : c.status === "lost" ? "red" : "gray"}>
                    {c.status}
                  </Pill>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TagsTab() {
  const toast = useToast();

  /* Live tags via store — stats re-render after rebind/retire actions,
     unlike the static `rfidTags` import which would go stale. */
  const live = useRfidStore();
  const tags = live.tags;

  /* Aggregate tag stats */
  const byType: Record<string, number> = {};
  const byLifecycle: Record<string, number> = {};
  const byBound: { bound: number; unbound: number } = { bound: 0, unbound: 0 };

  for (const t of tags) {
    byType[t.tagType] = (byType[t.tagType] ?? 0) + 1;
    byLifecycle[t.lifecycle] = (byLifecycle[t.lifecycle] ?? 0) + 1;
    if (t.boundType === "UNBOUND") byBound.unbound++;
    else byBound.bound++;
  }

  const typeLabels: Record<TagType, string> = {
    "Xerafy Pico-On": "Xerafy (on-metal)",
    "Dogbone-M730": "Dogbone (paper)",
    "Operator NFC Card": "NFC Card",
    "Other": "Other",
  };

  const lifecycleLabels: Record<TagLifecycleState, string> = {
    provisioned: "Provisioned",
    bound: "Bound",
    stale: "Stale",
    retired: "Retired",
    recycled: "Recycled",
  };

  /* Recovery form state (Phase 10 — exposes rfidStore.rebindTag + retireTag
     so Carats / SampleRetailCo users aren't dependent on the Production Recovery
     Dialog for lost-label scenarios). */
  const [rebindOld, setRebindOld] = useState("");
  const [rebindNew, setRebindNew] = useState("");
  const [retireId, setRetireId] = useState("");
  const [retireReason, setRetireReason] = useState("");

  const rebindOldTag = rebindOld.trim()
    ? tags.find((t) => t.tagId === rebindOld.trim().toUpperCase())
    : undefined;
  const rebindNewTag = rebindNew.trim()
    ? tags.find((t) => t.tagId === rebindNew.trim().toUpperCase())
    : undefined;
  const retireTagEntry = retireId.trim()
    ? tags.find((t) => t.tagId === retireId.trim())
    : undefined;

  /* The store refuses to STEAL a replacement EPC that's already bound to a
     DIFFERENT owner (single-custody guard). Mirror that refusal in the button
     state so the operator can't fire a rebind the store will silently reject —
     which would leave the server bound but the register unchanged. */
  const rebindWouldSteal =
    !!rebindNewTag &&
    rebindNewTag.lifecycle === "bound" &&
    !!rebindNewTag.boundId &&
    rebindNewTag.boundId !== rebindOldTag?.boundId;
  const canRebind =
    !!rebindOldTag &&
    !!rebindOldTag.boundId &&
    !!rebindNew.trim() &&
    /* case-insensitive: EPCs are canonically uppercase — 'e2…' IS 'E2…' */
    rebindNew.trim().toUpperCase() !== rebindOld.trim().toUpperCase() &&
    rebindOldTag.lifecycle !== "retired" &&
    (!rebindNewTag || rebindNewTag.lifecycle !== "retired") &&
    !rebindWouldSteal;
  const canRetire =
    !!retireTagEntry &&
    !!retireReason.trim() &&
    retireTagEntry.lifecycle !== "retired";

  const doRebind = async () => {
    if (!rebindOldTag || !rebindOldTag.boundId || !canRebind) return;
    /* EPCs are canonically uppercase (the server enforces it) — mutate the
       LOCAL store with the same canonical id the server stores, or a
       lowercase-typed entry creates a phantom-cased register row. */
    const oldId = rebindOld.trim().toUpperCase();
    const newId = rebindNew.trim().toUpperCase();
    const boundId = rebindOldTag.boundId;
    const boundType = rebindOldTag.boundType;
    /* Server FIRST, atomically: rfid_bind_tag retires the old tag and binds
       the replacement in ONE server transaction under row + advisory locks —
       the half-done states (new bound + old live, old retired + new unbound)
       and the sub-await steal window are gone; the server REFUSES instead of
       overwriting. Local state mutates only after the server applied. The
       store re-check below stays as a fast-path refusal for obviously-taken
       replacements (saves a round-trip); the server is the authority.
       No tagType is sent — the server keeps an already-registered
       replacement's own physical type instead of inheriting the old tag's. */
    const liveNew = rfidStore.getState().tags.find((t) => t.tagId === newId);
    if (liveNew && liveNew.lifecycle === "bound" && liveNew.boundId && liveNew.boundId !== boundId) {
      toast.show(`Couldn't rebind ${oldId} — the replacement tag ${newId} was just taken. Pick a free tag.`, "error");
      return;
    }
    try {
      const outcome = await rebindTagRows({ oldTagId: oldId, newTagId: newId, boundType, boundId });
      if (outcome === null) {
        /* Supabase not configured (offline dev) — the register is local-only
           here; keep the local swap but say so honestly. */
        const localApplied = rfidStore.rebindTag(oldId, newId, boundId);
        if (!localApplied) {
          toast.show(`Couldn't rebind ${oldId} — the replacement tag was just taken. Pick a free tag.`, "error");
          return;
        }
        toast.show(`Rebound ${oldId} → ${newId} on this screen only — no server configured.`, "warn");
        setRebindOld("");
        setRebindNew("");
        return;
      }
      if (!outcome.applied) {
        toast.show(
          outcome.reason === "stale_old"
            ? `Couldn't rebind ${oldId} — it was rebound or retired by someone else meanwhile. Refresh and retry.`
            : outcome.reason === "retired"
            ? `Couldn't rebind — the replacement tag ${newId} is retired. Pick a different tag.`
            : outcome.reason === "owner_taken"
            ? `This item was already re-tagged — it now carries ${shortTagId(outcome.holdingTagId ?? "")}. Nothing changed.`
            : `Couldn't rebind ${oldId} — the replacement tag ${newId} was just taken. Pick a free tag.`,
          "error",
        );
        return;
      }
    } catch (e) {
      console.warn("[rfid] rebind bind-new mirror failed:", e);
      toast.show(`Couldn't save the new tag ${newId} to the server — nothing changed. Try again.`, "error");
      return;
    }
    const applied = rfidStore.rebindTag(oldId, newId, boundId);
    if (!applied) {
      /* The store's single-custody guard refused on state the server hasn't
         pushed here yet. The server ALREADY holds the rebind (it applied) —
         don't claim failure and don't fake success: this screen converges on
         the next realtime registry refetch. */
      toast.show(`Rebind saved — this screen catches up on the next refresh.`, "warn");
      setRebindOld("");
      setRebindNew("");
      return;
    }
    toast.show(`Rebound ${oldId} → ${newId}`, "success");
    setRebindOld("");
    setRebindNew("");
  };

  const doRetire = async () => {
    if (!retireTagEntry) return;
    const id = retireId.trim();
    const reason = retireReason.trim();
    /* Server FIRST (same honesty bar as rebind): a retire the server never
       accepted used to show as retired here while every other screen (and
       the reader door) kept resolving the tag — then the next refetch
       resurrected it. Only exception: a tag the server never had (legacy
       browser-local row) — there's nothing server-side to retire; clean it
       up locally. */
    if (rfidRepoConfigured()) {
      try {
        await retireTagRow({ tagId: id, reason });
      } catch (e) {
        const code = (e as { code?: string })?.code;
        if (code !== "PGRST116") {
          console.warn("[rfid] retire mirror failed:", e);
          toast.show(`Couldn't retire ${id} on the server — nothing changed. Try again.`, "error");
          return;
        }
        /* PGRST116 = no row on the server: local-only ghost — retire it here. */
      }
    }
    rfidStore.retireTag(id, reason);
    toast.show(`Retired tag ${id}`, "success");
    setRetireId("");
    setRetireReason("");
  };

  return (
    <div className="p-4 space-y-4 max-w-3xl">
      <SectionHeader
        title="Tag inventory"
        description={`${tags.length} tags total across all entities`}
      />

      {/* Summary grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Total tags" value={tags.length} />
        <StatCard label="Bound" value={byBound.bound} />
        <StatCard label="Unbound" value={byBound.unbound} />
        <StatCard label="Active readers" value={readers.filter((r) => r.status === "online").length} />
      </div>

      {/* By type */}
      <div className="rounded border border-gray-200 p-3 bg-white">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">By tag type</div>
        <div className="space-y-1.5">
          {Object.entries(byType).map(([type, count]) => (
            <div key={type} className="flex items-center justify-between text-[11px]">
              <span className="text-gray-700">{typeLabels[type as TagType] ?? type}</span>
              <span className="font-semibold tabular-nums text-gray-900">{count}</span>
            </div>
          ))}
        </div>
      </div>

      {/* By lifecycle */}
      <div className="rounded border border-gray-200 p-3 bg-white">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">By lifecycle state</div>
        <div className="space-y-1.5">
          {Object.entries(byLifecycle).map(([state, count]) => (
            <div key={state} className="flex items-center justify-between text-[11px]">
              <span className="text-gray-700 flex items-center gap-2">
                {lifecycleLabels[state as TagLifecycleState] ?? state}
                <Pill t={state === "bound" ? "green" : state === "provisioned" ? "blue" : state === "stale" ? "orange" : "gray"}>
                  {state}
                </Pill>
              </span>
              <span className="font-semibold tabular-nums text-gray-900">{count}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Recovery — rebind + retire. Unblocks the FAQ "use Settings \u2192 RFID
          \u2192 Tags to rebind" promise. Previously recovery was Production-only
          via the Jewels Recovery Dialog; now Asma / Jun / Laurent can do it
          from any entity. */}
      <div className="rounded border border-gray-200 p-3 bg-white">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
          Recovery
        </div>
        <div className="text-[10.5px] text-gray-500 leading-relaxed mb-3">
          Use these when a physical tag is damaged or lost. <span className="font-medium text-gray-700">Rebind</span> keeps the stone / piece / bag identity and moves it onto a new tag. <span className="font-medium text-gray-700">Retire</span> marks a tag out-of-service without replacement. Both write a history entry on the tag and fire through <span className="font-mono text-[10px] text-gray-600">rfidStore</span>; the Cockpit Anomaly Panel, stone history, and audit feeds pick them up automatically.
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Rebind form */}
          <div className="rounded border border-gray-200 p-3 bg-gray-50/60 space-y-2">
            <div className="text-[11px] font-semibold text-gray-900">Rebind a tag</div>
            <label className="block">
              <span className="text-[10px] text-gray-500">Old tag EPC</span>
              <input
                value={rebindOld}
                onChange={(e) => setRebindOld(e.target.value)}
                placeholder="E200..."
                className="mt-0.5 w-full text-[11px] font-mono border border-gray-200 rounded px-2 py-1 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-300"
              />
            </label>
            {rebindOldTag && rebindOldTag.boundId && (
              <div className="text-[10px] text-gray-600">
                Currently bound: <span className="font-mono text-gray-900">{rebindOldTag.boundId}</span>{" "}
                <span className="text-gray-400">({rebindOldTag.boundType})</span>
              </div>
            )}
            {rebindOld.trim() && !rebindOldTag && (
              <div className="text-[10px] text-red-600">Tag not found.</div>
            )}
            {rebindOldTag && !rebindOldTag.boundId && (
              <div className="text-[10px] text-amber-600">
                Tag exists but is unbound \u2014 nothing to carry over.
              </div>
            )}
            {rebindOldTag && rebindOldTag.lifecycle === "retired" && (
              <div className="text-[10px] text-red-600">
                Tag is already retired.
              </div>
            )}
            <label className="block">
              <span className="text-[10px] text-gray-500">New tag EPC</span>
              <input
                value={rebindNew}
                onChange={(e) => setRebindNew(e.target.value)}
                placeholder="E200..."
                className="mt-0.5 w-full text-[11px] font-mono border border-gray-200 rounded px-2 py-1 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-300"
              />
            </label>
            {rebindNewTag && rebindNewTag.lifecycle === "retired" && (
              <div className="text-[10px] text-red-600">
                New tag is retired \u2014 pick an active one.
              </div>
            )}
            {rebindWouldSteal && (
              <div className="text-[10px] text-red-600">
                New tag is already assigned to another item — pick a free tag.
              </div>
            )}
            {rebindNewTag && rebindNewTag.boundId && !rebindWouldSteal && (
              <div className="text-[10px] text-amber-600">
                Heads up: new tag is already bound to{" "}
                <span className="font-mono text-gray-900">{rebindNewTag.boundId}</span>. Rebinding will overwrite.
              </div>
            )}
            <button
              type="button"
              disabled={!canRebind}
              onClick={doRebind}
              className="w-full text-[11px] font-medium px-2 py-1.5 rounded border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Rebind tag
            </button>
          </div>

          {/* Retire form */}
          <div className="rounded border border-gray-200 p-3 bg-gray-50/60 space-y-2">
            <div className="text-[11px] font-semibold text-gray-900">Retire a tag</div>
            <label className="block">
              <span className="text-[10px] text-gray-500">Tag EPC</span>
              <input
                value={retireId}
                onChange={(e) => setRetireId(e.target.value)}
                placeholder="E200..."
                className="mt-0.5 w-full text-[11px] font-mono border border-gray-200 rounded px-2 py-1 bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
              />
            </label>
            {retireTagEntry && (
              <div className="text-[10px] text-gray-600">
                {retireTagEntry.boundId ? (
                  <>
                    Currently bound: <span className="font-mono text-gray-900">{retireTagEntry.boundId}</span>{" "}
                    <span className="text-gray-400">({retireTagEntry.boundType})</span>
                  </>
                ) : (
                  <>Unbound \u00b7 lifecycle: {retireTagEntry.lifecycle}</>
                )}
              </div>
            )}
            {retireId.trim() && !retireTagEntry && (
              <div className="text-[10px] text-red-600">Tag not found.</div>
            )}
            {retireTagEntry && retireTagEntry.lifecycle === "retired" && (
              <div className="text-[10px] text-red-600">Tag is already retired.</div>
            )}
            <label className="block">
              <span className="text-[10px] text-gray-500">Reason</span>
              <input
                value={retireReason}
                onChange={(e) => setRetireReason(e.target.value)}
                placeholder="Damaged at the bench"
                className="mt-0.5 w-full text-[11px] border border-gray-200 rounded px-2 py-1 bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
              />
            </label>
            <button
              type="button"
              disabled={!canRetire}
              onClick={doRetire}
              className="w-full text-[11px] font-medium px-2 py-1.5 rounded border border-gray-300 text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Retire tag
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ThresholdsTab({
  weightDiffPct, setWeightDiffPct,
  stuckBenchMin, setStuckBenchMin,
  stuckQcMin, setStuckQcMin,
  stuckCastMin, setStuckCastMin,
  offlineTimeoutMin, setOfflineTimeoutMin,
  onSave,
  onReset,
}: {
  weightDiffPct: number; setWeightDiffPct: (v: number) => void;
  stuckBenchMin: number; setStuckBenchMin: (v: number) => void;
  stuckQcMin: number; setStuckQcMin: (v: number) => void;
  stuckCastMin: number; setStuckCastMin: (v: number) => void;
  offlineTimeoutMin: number; setOfflineTimeoutMin: (v: number) => void;
  onSave: () => void;
  onReset: () => void;
}) {
  /* "Modified from default" indicator — a small gray dot next to the
     label when the current value differs from the shipped default.
     Quiet signal so a user with custom values can tell what they've
     overridden without changing the visual weight of each row. */
  const D = DEFAULT_ANOMALY_THRESHOLDS;
  const modifiedCount =
    Number(weightDiffPct !== D.weightDiffPct) +
    Number(stuckBenchMin !== D.stuckBenchMin) +
    Number(stuckQcMin !== D.stuckQcMin) +
    Number(stuckCastMin !== D.stuckCastMin) +
    Number(offlineTimeoutMin !== D.readerOfflineMin);

  return (
    <div className="p-4 space-y-4 max-w-2xl">
      <SectionHeader
        title="Anomaly thresholds"
        description="Configure when anomaly detection triggers notifications"
      />

      <div className="space-y-0.5 rounded-lg border border-gray-200 bg-white">
        <SettingRow
          label="Weight mismatch threshold (%)"
          description="Alert when W1 and W2 (or W3) net weight diverges by more than this percentage"
          modified={weightDiffPct !== D.weightDiffPct}
        >
          <NumberField
            kind="percent"
            decimals={0}
            value={weightDiffPct}
            onChange={(v) => setWeightDiffPct(v ?? 0)}
            className="w-16 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
          />
        </SettingRow>
        <SettingRow
          label="Stuck at bench (minutes)"
          description="Alert if a piece/batch is at a bench station longer than this"
          modified={stuckBenchMin !== D.stuckBenchMin}
        >
          <NumberField
            kind="plain"
            decimals={0}
            value={stuckBenchMin}
            onChange={(v) => setStuckBenchMin(v ?? 0)}
            className="w-16 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
          />
        </SettingRow>
        <SettingRow
          label="Stuck at QC (minutes)"
          description="QC should be fast -- alert if a piece is stuck here"
          modified={stuckQcMin !== D.stuckQcMin}
        >
          <NumberField
            kind="plain"
            decimals={0}
            value={stuckQcMin}
            onChange={(v) => setStuckQcMin(v ?? 0)}
            className="w-16 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
          />
        </SettingRow>
        <SettingRow
          label="Stuck at casting (minutes)"
          description="Casting includes burnout oven cycle -- set higher"
          modified={stuckCastMin !== D.stuckCastMin}
        >
          <NumberField
            kind="plain"
            decimals={0}
            value={stuckCastMin}
            onChange={(v) => setStuckCastMin(v ?? 0)}
            className="w-16 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
          />
        </SettingRow>
        <SettingRow
          label="Reader offline timeout (minutes)"
          description="Alert when a reader heartbeat is older than this"
          modified={offlineTimeoutMin !== D.readerOfflineMin}
        >
          <NumberField
            kind="plain"
            decimals={0}
            value={offlineTimeoutMin}
            onChange={(v) => setOfflineTimeoutMin(v ?? 0)}
            className="w-16 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
          />
        </SettingRow>
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={onSave}
          className="px-4 py-2 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800"
        >
          Save thresholds
        </button>
        <button
          type="button"
          onClick={onReset}
          disabled={modifiedCount === 0}
          className="text-[11px] text-gray-500 hover:text-gray-800 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-gray-500"
        >
          Reset to defaults
        </button>
        {modifiedCount > 0 && (
          <span className="text-[10px] text-gray-400 ml-auto">
            {modifiedCount} value{modifiedCount === 1 ? "" : "s"} customised
          </span>
        )}
      </div>
    </div>
  );
}

/* === Shared UI === */

function SectionHeader({ title, description }: { title: string; description: string }) {
  return (
    <div className="pb-2 border-b border-gray-100">
      <div className="text-[13px] font-semibold text-gray-900">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{description}</div>
    </div>
  );
}

function SettingRow({
  label,
  description,
  modified,
  children,
}: {
  label: string;
  description?: string;
  /** When true, renders a small gray dot next to the label to mark the
      row as differing from the shipped default. Quiet signal. */
  modified?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between py-2.5 px-4 border-b border-gray-100 last:border-b-0">
      <div className="flex-1 min-w-0 pr-4">
        <div className="text-[12px] font-medium text-gray-700 flex items-center gap-1.5">
          {label}
          {modified && (
            <span
              className="inline-block w-1.5 h-1.5 rounded-full bg-gray-400"
              title="Modified from default"
              aria-label="Modified from default"
            />
          )}
        </div>
        {description && <div className="text-[10px] text-gray-400 mt-0.5">{description}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-gray-200 p-3 bg-white">
      <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">{label}</div>
      <div className="text-[18px] font-bold tabular-nums">{value}</div>
    </div>
  );
}

/* ═══ Printers sub-tab ═══ */

function PrintersTab() {
  const toast = useToast();
  const queue = useLabelPrintQueue();

  const handleTestPrint = (printerId: string) => {
    try {
      labelPrintQueue.enqueueStone({
        stone: {
          id: "TEST-001",
          lab: "GIA",
          shape: "Round",
          ct: 1.0,
          color: "G",
          clar: "VS1",
          make: "EX-EX-EX",
          fl: "N",
        },
        entity: printerList.find((p) => p.id === printerId)?.entity ?? "BR",
        printerId,
      });
      toast.show(`Test label sent to ${printerId}`, "success");
    } catch (e) {
      toast.show((e as Error).message, "error");
    }
  };

  return (
    <div className="p-4 space-y-4 max-w-5xl">
      <SectionHeader
        title="Printers (3× Zebra RZ400)"
        description="One printer per entity (BR · OJ · GD). All labels are interchangeable between printers as long as the destination has the right label roll loaded."
      />
      <div className="rounded border border-gray-200 overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="text-[9px] uppercase text-gray-400 tracking-wider bg-gray-50">
              <th className="px-3 py-1.5 text-left">Printer</th>
              <th className="px-3 py-1.5 text-left">Entity</th>
              <th className="px-3 py-1.5 text-left">Location</th>
              <th className="px-3 py-1.5 text-left">Labels loaded</th>
              <th className="px-3 py-1.5 text-right">Remaining</th>
              <th className="px-3 py-1.5 text-left">Status</th>
              <th className="px-3 py-1.5 text-right"></th>
            </tr>
          </thead>
          <tbody>
            {printerList.map((p) => (
              <tr key={p.id} className="border-b border-gray-100 hover:bg-gray-50/60 text-[11px]">
                <td className="px-3 py-2 font-medium text-gray-800">
                  {p.label}
                  {p.isDefaultForEntity && (
                    <span className="ml-1.5 text-[9px] px-1 py-px rounded bg-gray-100 text-gray-500">default</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <span className={`text-[9px] font-bold ${p.entity === "OJ" ? "text-blue-600" : p.entity === "BR" ? "text-emerald-600" : "text-orange-600"}`}>
                    {p.entity}
                  </span>
                </td>
                <td className="px-3 py-2 text-gray-600">{p.location}</td>
                <td className="px-3 py-2">
                  <div className="flex gap-1">
                    {p.labelTypesLoaded.map((lt) => (
                      <span key={lt} className="text-[9px] px-1.5 py-px rounded bg-gray-100 text-gray-700">{lt}</span>
                    ))}
                  </div>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{formatNumber(p.labelsRemaining)}</td>
                <td className="px-3 py-2">
                  <span className={`text-[10px] ${p.status === "online" ? "text-emerald-700" : "text-red-700"}`}>{p.status}</span>
                </td>
                <td className="px-3 py-2 text-right">
                  <button
                    onClick={() => handleTestPrint(p.id)}
                    className="px-2 py-0.5 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-700"
                  >
                    Test print
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SectionHeader
        title="Auto-print on commit"
        description="When a PI is committed, stock labels auto-print at the entity's default printer. Sell-through PIs are always skipped."
      />
      <div className="rounded border border-gray-200 bg-white p-3 space-y-2">
        {(["BR", "OJ", "GD"] as const).map((ent) => (
          <SettingRow key={ent} label={`Entity ${ent}`} description={ent === "BR" ? "Asma's desk · ~95% of volume" : ent === "OJ" ? "Dima + OJ operators" : "Laurent · SampleRetailCo"}>
            <Toggle
              value={queue.autoPrintOnCommit[ent]}
              onChange={() => labelPrintQueue.setAutoPrintOnCommit(ent, !queue.autoPrintOnCommit[ent])}
            />
          </SettingRow>
        ))}
      </div>

      <SectionHeader
        title="Sell-through weight tolerance"
        description="Global default — ±carats absolute. Per-PI override available on each PI draft."
      />
      <div className="rounded border border-gray-200 bg-white p-3">
        <SettingRow label="Default tolerance" description="±ct (absolute, not percentage). Default 0,01ct per Ben's spec.">
          <NumberField
            kind="carat"
            value={queue.sellThroughWeightToleranceCt}
            onChange={(v) => labelPrintQueue.setSellThroughToleranceCt(v ?? 0)}
            className="w-20 h-6 px-2 border border-gray-200 rounded text-[11px] tabular-nums text-right"
          />
        </SettingRow>
      </div>

      <SectionHeader title="Recent print jobs" description={`${queue.jobs.length} jobs in queue`} />
      <div className="rounded border border-gray-200 overflow-hidden">
        {queue.jobs.length === 0 ? (
          <div className="p-6 text-center text-[11px] text-gray-400">No jobs yet. Click [Print] anywhere to enqueue one.</div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="text-[9px] uppercase text-gray-400 tracking-wider bg-gray-50">
                <th className="px-3 py-1.5 text-left">Job</th>
                <th className="px-3 py-1.5 text-left">Owner</th>
                <th className="px-3 py-1.5 text-left">Printer</th>
                <th className="px-3 py-1.5 text-left">Status</th>
                <th className="px-3 py-1.5 text-left">At</th>
              </tr>
            </thead>
            <tbody>
              {queue.jobs.slice(0, 30).map((j) => (
                <tr key={j.id} className="border-b border-gray-100 text-[11px]">
                  <td className="px-3 py-2 font-mono text-[10px] text-gray-500">{j.id.slice(0, 14)}</td>
                  <td className="px-3 py-2 font-medium text-gray-800">{j.ownerLabel}</td>
                  <td className="px-3 py-2">{j.printerId}</td>
                  <td className="px-3 py-2">
                    <span className={`text-[10px] ${
                      j.status === "printed" ? "text-emerald-700"
                      : j.status === "queued" ? "text-blue-700"
                      : j.status === "voided" ? "text-gray-400 line-through"
                      : "text-red-700"
                    }`}>{j.status}</span>
                  </td>
                  <td className="px-3 py-2 text-gray-500 text-[10px]">{new Date(j.enqueuedAt).toLocaleTimeString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/* ═══ Label Templates sub-tab ═══ */

function LabelTemplatesTab() {
  const queue = useLabelPrintQueue();
  const settings = queue.settings;
  const sample: StonePrintInput = {
    id: "DS26-XYZ",
    lab: "GIA",
    rep: "3505169166",
    shape: "Round",
    ct: 3.01,
    color: "G",
    clar: "VS1",
    make: "EX-EX-EX",
    fl: "N",
  };

  return (
    <div className="p-4 space-y-4 max-w-5xl">
      <SectionHeader
        title="ZIPRD3016013 — stone sticker"
        description="Primary label for singles, parcels, gems. ~67×13mm · QR + text + RFID embedded."
      />
      <div className="rounded border border-gray-200 bg-gray-50 p-6 flex justify-center">
        <LazyStickerPreview stone={sample} settings={settings} />
      </div>
      <div className="rounded border border-gray-200 bg-white p-3 space-y-2">
        <SettingRow label="Show cert number" description="e.g. GIA3505169166 under the description line.">
          <Toggle
            value={settings.includeCertNumber}
            onChange={() => labelPrintQueue.updateSettings({ includeCertNumber: !settings.includeCertNumber })}
          />
        </SettingRow>
        <SettingRow label="Include 1D barcode" description="Code128 next to the QR — for bourse / lab pickup interop (Q8).">
          <Toggle
            value={settings.include1dBarcode}
            onChange={() => labelPrintQueue.updateSettings({ include1dBarcode: !settings.include1dBarcode })}
          />
        </SettingRow>
      </div>

      <SectionHeader
        title="SLIM_JEWELRY — piece tag"
        description="Hardware still being researched. Slim strip with thread hole, tied or glued to ring/pendant."
      />
      <div className="rounded border border-gray-200 bg-gray-50 p-6 flex justify-center">
        <LazySlimPreview piece={{ workOrderId: "WO26-200", spec: "18k RG ring" }} />
      </div>

      <SectionHeader title="ZPL preview (live)" description="The exact payload the printer would receive for the sample stone." />
      <pre className="rounded border border-gray-200 bg-gray-900 text-gray-200 p-3 text-[10px] font-mono overflow-x-auto">
        {generateZpl("ZIPRD3016013", sample, settings)}
      </pre>
    </div>
  );
}

function LazyStickerPreview({ stone, settings }: { stone: StonePrintInput; settings: LabelSettings }) {
  const desc = formatStoneDescription(stone);
  const cert = settings.includeCertNumber ? formatCertNumber(stone) : null;
  const include1d = settings.include1dBarcode;
  const id = stone.id;
  const rep = stone.rep;
  return (
    <div className="bg-white rounded-sm shadow-md" style={{ padding: 4 }}>
      <svg width={335} height={65} viewBox="0 0 335 65">
        <g transform="translate(4,4)">
          <rect width="55" height="55" fill="#fff" stroke="#000" strokeWidth="0.5" />
          <text x="27.5" y="31" fontSize="7" textAnchor="middle" fontFamily="monospace" fill="#666">QR</text>
        </g>
        <g transform="translate(70,10)" fontFamily="monospace">
          <text x="0" y="10" fontSize="10" fontWeight="700" fill="#111">ID: {id}</text>
          <text x="0" y="26" fontSize="10" fill="#111">{desc}</text>
          {cert && <text x="0" y="42" fontSize="9" fill="#111">{cert}</text>}
        </g>
        {include1d && rep && (
          <g transform="translate(245,10)">
            <rect width="85" height="40" fill="#fff" stroke="#000" strokeWidth="0.3" />
            <text x="42.5" y="24" fontSize="7" textAnchor="middle" fontFamily="monospace" fill="#666">||| ||| ||</text>
            <text x="42.5" y="54" fontSize="7" textAnchor="middle" fontFamily="monospace" fill="#111">{rep}</text>
          </g>
        )}
      </svg>
    </div>
  );
}

function LazySlimPreview({ piece }: { piece: { workOrderId: string; spec?: string } }) {
  return (
    <div className="bg-white rounded-sm shadow-md" style={{ padding: 4 }}>
      <svg width={260} height={50} viewBox="0 0 260 50">
        <g transform="translate(4,4)">
          <rect width="42" height="42" fill="#fff" stroke="#000" strokeWidth="0.5" />
          <text x="21" y="24" fontSize="6" textAnchor="middle" fontFamily="monospace" fill="#666">QR</text>
        </g>
        <g transform="translate(55,10)" fontFamily="monospace">
          <text x="0" y="14" fontSize="13" fontWeight="700" fill="#111">{piece.workOrderId}</text>
          {piece.spec && <text x="0" y="30" fontSize="9" fill="#111">{piece.spec}</text>}
        </g>
        <circle cx={250} cy={25} r={3} fill="#fff" stroke="#000" strokeWidth="0.6" />
      </svg>
    </div>
  );
}

/* === Public sub-panel exports ===
   The RFID 4-entry split (briefs/rfid-ops-settings-split.md, 2026-05-21)
   composes these panels directly into Tags & Operators + Hardware & Rules
   instead of embedding the whole RfidSettingsPanel inside Setup. Each
   alias is self-contained — no props for Operators/Tags/Printers/Labels;
   Thresholds gets a stateful wrapper below. */

export { OperatorsTab as RfidOperatorsPanel };
export { TagsTab as RfidTagsPanel };
export { PrintersTab as RfidPrintersPanel };
export { LabelTemplatesTab as RfidLabelTemplatesPanel };

export function RfidThresholdsPanel() {
  const toast = useToast();
  const [weightDiffPct, setWeightDiffPct] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.weightDiffPct,
  );
  const [stuckBenchMin, setStuckBenchMin] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.stuckBenchMin,
  );
  const [stuckQcMin, setStuckQcMin] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.stuckQcMin,
  );
  const [stuckCastMin, setStuckCastMin] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.stuckCastMin,
  );
  const [offlineTimeoutMin, setOfflineTimeoutMin] = useState(
    DEFAULT_ANOMALY_THRESHOLDS.readerOfflineMin,
  );
  useEffect(() => {
    const t = getAnomalyThresholds();
    setWeightDiffPct(t.weightDiffPct);
    setStuckBenchMin(t.stuckBenchMin);
    setStuckQcMin(t.stuckQcMin);
    setStuckCastMin(t.stuckCastMin);
    setOfflineTimeoutMin(t.readerOfflineMin);
  }, []);
  const reset = () => {
    setWeightDiffPct(DEFAULT_ANOMALY_THRESHOLDS.weightDiffPct);
    setStuckBenchMin(DEFAULT_ANOMALY_THRESHOLDS.stuckBenchMin);
    setStuckQcMin(DEFAULT_ANOMALY_THRESHOLDS.stuckQcMin);
    setStuckCastMin(DEFAULT_ANOMALY_THRESHOLDS.stuckCastMin);
    setOfflineTimeoutMin(DEFAULT_ANOMALY_THRESHOLDS.readerOfflineMin);
    saveAnomalyThresholds(DEFAULT_ANOMALY_THRESHOLDS);
    toast.show("Thresholds reset to defaults", "success");
  };
  return (
    <ThresholdsTab
      weightDiffPct={weightDiffPct} setWeightDiffPct={setWeightDiffPct}
      stuckBenchMin={stuckBenchMin} setStuckBenchMin={setStuckBenchMin}
      stuckQcMin={stuckQcMin} setStuckQcMin={setStuckQcMin}
      stuckCastMin={stuckCastMin} setStuckCastMin={setStuckCastMin}
      offlineTimeoutMin={offlineTimeoutMin} setOfflineTimeoutMin={setOfflineTimeoutMin}
      onSave={() => {
        saveAnomalyThresholds({
          weightDiffPct,
          stuckBenchMin,
          stuckQcMin,
          stuckCastMin,
          readerOfflineMin: offlineTimeoutMin,
        });
        toast.show("Thresholds saved", "success");
      }}
      onReset={reset}
    />
  );
}
