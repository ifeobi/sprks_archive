"use client";

/* ═══════════════════════════════════════════════════════════════════
   RFID Flow — live system map + scenario player

   Single-page admin dashboard inside Settings → Systems group.
   Goal: give Ben + Jan + any new collaborator a visual answer to
   "how does RFID actually work end-to-end?" — using the actual live
   state, not a static diagram.

   What's in here:
     1. Top banner — honest "simulator vs live readers" status
     2. KPI strip — stations online / events / weighs / operators logged in
     3. Three entity columns (BR · OJ · GD) with all 31 stations,
        live reader-status dots, active operator badges, click-for-detail
     4. Recent events stream — newest first, ticks live via useRfidStore
     5. Scenario player — 5 scripted scenarios (intake, production, stock
        count, cross-entity transit, anomaly) with speed control + narration
     6. Station detail drawer — 420px overlay (per UI_STANDARDS) showing
        reader / scale / NFC / active operator / recent events for one station

   How scenarios work: each is an array of steps; each step calls a
   rfidStore method (emitRfidEvent / triggerBoxScan / postWeighReading /
   tapCard) with a delay and a narration line. The orchestrator walks
   the array with setTimeout, respecting the speed multiplier.

   Decisions captured here come from:
     - briefs/rfid-full-picture-2026-05-17.md (the parent brief)
     - briefs/rfid-section-integration.md (Phase 1–10 already shipped)
     - briefs/rfid-policy.md (Q1/Q5/Q7/Q10 ratifications)
     - briefs/rfid-visibility-finish.md (visibility audit)

   Permission: inherits canViewOperations (no separate flag).
*/

import { useEffect, useMemo, useRef, useState } from "react";
import { Pill, KPI } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { formatNumber, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import { useRfidStore, rfidStore } from "@/logic/rfidEventStore";
import {
  stationsForEntity,
  STAGE_LABELS,
  STAGE_COLORS,
  stationById,
  stationLiveStatus,
} from "@/data/stations";
import type { Station } from "@/data/rfid";
import {
  operatorNameFor,
  readerById,
  shortTagId,
} from "@/data/rfid";
import { useRfidAnomalies } from "@/logic/rfid/anomalyDetector";
import { LiveLocationPill } from "@/ui/shared/LiveLocationPill";
import { ReaderStatusDot } from "@/ui/shared/ReaderStatusDot";

/* ═══════════════════════════════════════════════════════════════════
   1. Scenario definitions
   ─────────────────────────────────────────────────────────────────── */

type ScenarioStep = {
  /** Plain-English narration shown to Ben during playback. */
  narration: string;
  /** Station to highlight while this step runs (visual pulse). */
  highlightStation?: string;
  /** Action to fire when this step executes. Each branch calls one
      rfidStore method; the orchestrator runs `run()` and waits
      `delayMs` (scaled by speed) before advancing. */
  run: () => void;
  /** Pause AFTER this step's run() completes, before next step. */
  delayMs: number;
};

type ScenarioId =
  | "intake-br"
  | "production-oj"
  | "stock-count-gd"
  | "cross-entity-transit"
  | "anomaly-fires";

type Scenario = {
  id: ScenarioId;
  label: string;
  description: string;
  /** Lazy builder — runs at Play time so each play uses fresh ids. */
  build: () => ScenarioStep[];
};

/* Deterministic demo-tag generator. Each scenario uses unique demo ids
   so consecutive replays don't conflict in the events list. */
let demoCounter = 0;
function nextDemoId(prefix: string): string {
  demoCounter += 1;
  return `${prefix}-DEMO-${Date.now().toString(36).slice(-5)}${demoCounter}`;
}

const SCENARIOS: Scenario[] = [
  /* ─── 1. Intake at BR ──────────────────────────────────────────── */
  {
    id: "intake-br",
    label: "Intake at BR Carats Box",
    description:
      "Parcel arrives at Asma's desk. She binds a fresh tag to the stone, " +
      "prints the label, the reader confirms the bind, status flips " +
      "Awaiting delivery → In inventory.",
    build: () => {
      const stoneId = nextDemoId("STONE");
      const station = "CARATS-BOX-01";
      return [
        {
          narration: `Parcel arrives at the Carats Box desk. Asma sees the row for ${stoneId} status "Awaiting delivery".`,
          highlightStation: station,
          run: () => {},
          delayMs: 1500,
        },
        {
          narration: "Asma clicks [Bind tag]. System allocates a fresh tag EPC from the pool and writes it to the stone record.",
          highlightStation: station,
          run: () => {},
          delayMs: 1200,
        },
        {
          narration: "Asma clicks [Print label]. ZPL goes to the Zebra ZD621R. The printed label is now physically on the parcel.",
          highlightStation: station,
          run: () => {},
          delayMs: 1500,
        },
        {
          narration: "Asma waves the parcel over the reader. The reader sends ENTER. autoReceipt listener fires.",
          highlightStation: station,
          run: () =>
            rfidStore.emitSimulatedEnter({
              ownerId: stoneId,
              ownerType: "PARCEL",
              stationId: station,
            }),
          delayMs: 1500,
        },
        {
          narration: `Status flips AVL-DL → AVL-INS. The tag pill [${shortTagId("SIMTAG-" + stoneId)}] is now bound to ${stoneId} everywhere it appears.`,
          highlightStation: station,
          run: () => {},
          delayMs: 1800,
        },
        {
          narration: "Cockpit anomaly panel sees the event — nothing flagged because everything is in order. Intake complete.",
          run: () => {},
          delayMs: 2000,
        },
      ];
    },
  },

  /* ─── 2. Production through OJ ────────────────────────────────── */
  {
    id: "production-oj",
    label: "Piece through OJ Production",
    description:
      "A finished casting moves through Bench A → W2 weigh gate → " +
      "ST1 setting → W3 final weigh → Q1 QC, with NFC operator " +
      "claims along the way.",
    build: () => {
      const pieceId = nextDemoId("PIECE");
      const tagId = `SIMTAG-${pieceId}`;
      return [
        {
          narration: `Piece ${pieceId} arrives at Bench A (B1). Maga taps his NFC card to claim the station.`,
          highlightStation: "B1",
          run: () => {
            rfidStore.tapCard({
              cardId: "04:B2:C3:D4:E5:F6:A7",
              stationId: "B1",
            });
            rfidStore.emitRfidEvent({
              tagId,
              stationId: "B1",
              direction: "ENTER",
              resolvedBoundId: pieceId,
              resolvedBoundType: "PIECE",
            });
          },
          delayMs: 1500,
        },
        {
          narration: "Maga finishes cleaning + assembly. Piece moves to the W2 pre-setting weigh gate.",
          highlightStation: "W2",
          run: () =>
            rfidStore.emitRfidEvent({
              tagId,
              stationId: "W2",
              direction: "ENTER",
              resolvedBoundId: pieceId,
              resolvedBoundType: "PIECE",
            }),
          delayMs: 1200,
        },
        {
          narration: "Scale captures gross 8.42g / tare 0.0g. Net 8.42g matches the estimated 8.40g (within 0.5%). Gate passes.",
          highlightStation: "W2",
          run: () =>
            rfidStore.postWeighReading({
              stationId: "W2",
              tagId,
              ownerType: "PIECE",
              ownerId: pieceId,
              grossG: 8.42,
              tareG: 0,
              mode: "loose-pour",
            }),
          delayMs: 1500,
        },
        {
          narration: "Piece routes to ST1 setting table. Ramzan taps his card to claim it.",
          highlightStation: "ST1",
          run: () => {
            rfidStore.tapCard({
              cardId: "04:D4:E5:F6:A7:B8:C9",
              stationId: "ST1",
            });
            rfidStore.emitRfidEvent({
              tagId,
              stationId: "ST1",
              direction: "ENTER",
              resolvedBoundId: pieceId,
              resolvedBoundType: "PIECE",
            });
          },
          delayMs: 1500,
        },
        {
          narration: "Setting complete. Piece moves to W3 final weigh.",
          highlightStation: "W3",
          run: () =>
            rfidStore.emitRfidEvent({
              tagId,
              stationId: "W3",
              direction: "ENTER",
              resolvedBoundId: pieceId,
              resolvedBoundType: "PIECE",
            }),
          delayMs: 1200,
        },
        {
          narration: "Final weigh: 8.61g (centre stone added). Net delta 0.19g matches the stone target. Last gate passes.",
          highlightStation: "W3",
          run: () =>
            rfidStore.postWeighReading({
              stationId: "W3",
              tagId,
              ownerType: "PIECE",
              ownerId: pieceId,
              grossG: 8.61,
              tareG: 0,
              mode: "loose-pour",
            }),
          delayMs: 1500,
        },
        {
          narration: "Piece lands at Q1 QC desk. Dima takes a final look.",
          highlightStation: "Q1",
          run: () => {
            rfidStore.tapCard({
              cardId: "04:A1:B2:C3:D4:E5:F6",
              stationId: "Q1",
            });
            rfidStore.emitRfidEvent({
              tagId,
              stationId: "Q1",
              direction: "ENTER",
              resolvedBoundId: pieceId,
              resolvedBoundType: "PIECE",
            });
          },
          delayMs: 2000,
        },
      ];
    },
  },

  /* ─── 3. Stock count at GD ────────────────────────────────────── */
  {
    id: "stock-count-gd",
    label: "Stock count at SampleRetailCo",
    description:
      "Laurent's monthly reconciliation — wave the reader over the " +
      "shelf, every tag present gets a snapshot. Counts vs expected " +
      "matched, no missing pieces.",
    build: () => {
      const station = "GD-BOX-01";
      /* Fake a basket of 5 tags physically present at GD */
      const tagsPresent = [
        nextDemoId("TAG"),
        nextDemoId("TAG"),
        nextDemoId("TAG"),
        nextDemoId("TAG"),
        nextDemoId("TAG"),
      ];
      return [
        {
          narration: `Laurent opens the safe. ${tagsPresent.length} pieces inside, all expected.`,
          highlightStation: station,
          run: () => {},
          delayMs: 1500,
        },
        {
          narration: "Laurent waves the reader over the shelf. Reader sweeps for 120ms.",
          highlightStation: station,
          run: () => {},
          delayMs: 1200,
        },
        {
          narration: `Reader reports ${tagsPresent.length} tags. Snapshot saved.`,
          highlightStation: station,
          run: () =>
            rfidStore.triggerBoxScan({
              stationId: station,
              overrideTagsPresent: tagsPresent,
              operatorCode: "LA",
            }),
          delayMs: 1800,
        },
        {
          narration: "All counts match expected. Reconciliation closes clean. Laurent moves on.",
          run: () => {},
          delayMs: 2000,
        },
      ];
    },
  },

  /* ─── 4. Cross-entity transit ─────────────────────────────────── */
  {
    id: "cross-entity-transit",
    label: "Cross-entity transit BR → OJ",
    description:
      "A bag ships from BR to OJ. Tag leaves BR Carats Box reader " +
      "range, transit detector marks it in-transit. OJ reader picks " +
      "it up on arrival; transit closes.",
    build: () => {
      const bagId = nextDemoId("BAG");
      const tagId = `SIMTAG-${bagId}`;
      return [
        {
          narration: `Bag ${bagId} is at BR Carats Box, ready to ship to Antwerp atelier.`,
          highlightStation: "CARATS-BOX-01",
          run: () =>
            rfidStore.emitRfidEvent({
              tagId,
              stationId: "CARATS-BOX-01",
              direction: "ENTER",
              resolvedBoundId: bagId,
              resolvedBoundType: "BAG",
            }),
          delayMs: 1500,
        },
        {
          narration: "Jun packs the bag. The reader sees it leave its range.",
          highlightStation: "CARATS-BOX-01",
          run: () =>
            rfidStore.emitRfidEvent({
              tagId,
              stationId: "CARATS-BOX-01",
              direction: "EXIT",
              resolvedBoundId: bagId,
              resolvedBoundType: "BAG",
            }),
          delayMs: 2000,
        },
        {
          narration: "Bag is in transit. LiveLocationPill switches to amber 'Transit'. Transit detector watching for an arrival.",
          run: () => {},
          delayMs: 2200,
        },
        {
          narration: "Arrival at Antwerp. The OJ Q1 reader picks the tag up.",
          highlightStation: "Q1",
          run: () =>
            rfidStore.emitRfidEvent({
              tagId,
              stationId: "Q1",
              direction: "ENTER",
              resolvedBoundId: bagId,
              resolvedBoundType: "BAG",
            }),
          delayMs: 1500,
        },
        {
          narration: "Transit closes. Bag is back to 'on-bench' green. Dima can claim it for production.",
          run: () => {},
          delayMs: 2000,
        },
      ];
    },
  },

  /* ─── 5. Anomaly fires ────────────────────────────────────────── */
  {
    id: "anomaly-fires",
    label: "Anomaly: piece stuck at W2",
    description:
      "A piece arrives at the W2 weigh gate, but the operator never " +
      "advances it. Stuck detector fires after the threshold. Cockpit " +
      "anomaly panel + Jan + assigned operator get notified.",
    build: () => {
      const pieceId = nextDemoId("PIECE");
      const tagId = `SIMTAG-${pieceId}`;
      return [
        {
          narration: `Piece ${pieceId} arrives at W2 pre-setting weigh gate.`,
          highlightStation: "W2",
          run: () =>
            rfidStore.emitRfidEvent({
              tagId,
              stationId: "W2",
              direction: "ENTER",
              resolvedBoundId: pieceId,
              resolvedBoundType: "PIECE",
            }),
          delayMs: 1500,
        },
        {
          narration: "Normally a weigh + advance follows within minutes. Today it doesn't — operator gets pulled away.",
          highlightStation: "W2",
          run: () => {},
          delayMs: 2000,
        },
        {
          narration: "Stuck-piece detector watches the W2 dwell time. Threshold for the bench stage is 120 minutes.",
          highlightStation: "W2",
          run: () => {},
          delayMs: 2000,
        },
        {
          narration: "Anomaly fires. Cockpit anomaly panel surfaces a new red row. Jan gets push: 'Piece stuck at W2 > threshold'. Operator on shift gets push too.",
          highlightStation: "W2",
          run: () => {},
          delayMs: 2200,
        },
        {
          narration: "In a real situation Ben opens Cockpit, clicks the row → deep-links to the piece → resolves. (Push to Ben only on critical class, not this one.)",
          run: () => {},
          delayMs: 2200,
        },
      ];
    },
  },
];

/* ═══════════════════════════════════════════════════════════════════
   2. Layout helpers — grouping stations within an entity column
   ─────────────────────────────────────────────────────────────────── */

/** Order in which stages render within the OJ column. Matches the
    actual workshop flow: design → print → tree → cast → bench (with
    weighs interleaved) → QC. Mirrors Production kanban lane order. */
const OJ_STAGE_ORDER: Station["stage"][] = [
  "DSG",
  "PRT",
  "TRB",
  "CAS",
  "BNH",
  "QC",
];

function groupOjStations(): { stage: Station["stage"]; stations: Station[] }[] {
  const all = stationsForEntity("OJ");
  const out: { stage: Station["stage"]; stations: Station[] }[] = [];
  for (const stage of OJ_STAGE_ORDER) {
    const inStage = all.filter((s) => s.stage === stage);
    if (inStage.length > 0) out.push({ stage, stations: inStage });
  }
  return out;
}

/* ═══════════════════════════════════════════════════════════════════
   3. Station card — single station tile in an entity column
   ─────────────────────────────────────────────────────────────────── */

function StationCard({
  station,
  highlighted,
  onClick,
}: {
  station: Station;
  highlighted: boolean;
  onClick: () => void;
}) {
  const reader = station.readerId ? readerById(station.readerId) ?? null : null;
  const activeOp = rfidStore.getActiveOperator(station.id);
  const opName = activeOp ? operatorNameFor(activeOp.operatorCode) : null;
  const stageColor = STAGE_COLORS[station.stage];

  return (
    <button
      onClick={onClick}
      className={
        "w-full text-left rounded border transition-all px-2 py-1.5 " +
        (highlighted
          ? "border-emerald-400 bg-emerald-50 ring-2 ring-emerald-200 animate-pulse"
          : "border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50")
      }
      title={`${station.label} · ${station.location ?? ""}`}
    >
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="inline-flex items-center justify-center min-w-[26px] h-[16px] px-1 rounded text-[10px] font-semibold tabular-nums"
            style={{ background: stageColor.bg, color: stageColor.text }}
          >
            {station.id}
          </span>
          <ReaderStatusDot reader={reader} size="sm" />
          {station.scaleId && (
            <span className="text-[9px] text-gray-400" title="Has scale">
              ⚖
            </span>
          )}
          {station.nfcReaderId && (
            <span className="text-[9px] text-gray-400" title="Has NFC reader">
              NFC
            </span>
          )}
          {station.isGate && (
            <Pill t="orange">GATE</Pill>
          )}
          {station.isExternal && (
            <Pill t="darkGray">EXT</Pill>
          )}
        </div>
      </div>
      <div className="mt-0.5 flex items-center justify-between">
        <div className="text-[11px] text-gray-700 truncate">{station.label}</div>
        {opName && (
          <div
            className="text-[9px] text-gray-500 truncate ml-1"
            title={`Active operator: ${opName}`}
          >
            ● {opName.split(" ")[0]}
          </div>
        )}
      </div>
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   4. Entity column — full station stack for one entity
   ─────────────────────────────────────────────────────────────────── */

function EntityColumn({
  entity,
  title,
  accentClass,
  highlightedStation,
  onPickStation,
}: {
  entity: Station["entity"];
  title: string;
  accentClass: string;
  highlightedStation: string | null;
  onPickStation: (id: string) => void;
}) {
  /* BR + GD render as a single flat list. OJ groups by stage. */
  if (entity === "OJ") {
    const groups = groupOjStations();
    return (
      <div className="flex-1 min-w-0">
        <div className={`mb-2 px-2 py-1 rounded-md text-[11px] font-semibold ${accentClass}`}>
          {title}
        </div>
        <div className="space-y-2.5">
          {groups.map((g) => (
            <div key={g.stage}>
              <div className="text-[9px] uppercase tracking-wider text-gray-400 mb-1 px-1">
                {STAGE_LABELS[g.stage]}
              </div>
              <div className="space-y-1">
                {g.stations.map((s) => (
                  <StationCard
                    key={s.id}
                    station={s}
                    highlighted={highlightedStation === s.id}
                    onClick={() => onPickStation(s.id)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const flat = stationsForEntity(entity);
  return (
    <div className="flex-1 min-w-0">
      <div className={`mb-2 px-2 py-1 rounded-md text-[11px] font-semibold ${accentClass}`}>
        {title}
      </div>
      <div className="space-y-1">
        {flat.map((s) => (
          <StationCard
            key={s.id}
            station={s}
            highlighted={highlightedStation === s.id}
            onClick={() => onPickStation(s.id)}
          />
        ))}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   5. Recent events stream — live ticking feed
   ─────────────────────────────────────────────────────────────────── */

function RecentEventsStream() {
  const rfid = useRfidStore();
  const events = rfid.events.slice(0, 40);

  if (events.length === 0) {
    return (
      <div className="text-center py-12 text-[11px] text-gray-400">
        No events yet. Play a scenario or wait for live reads.
      </div>
    );
  }

  return (
    <div className="space-y-0.5">
      {events.map((ev) => {
        const st = stationById(ev.stationId);
        const opName = ev.operatorCardId
          ? operatorNameFor(
              rfid.cardTaps.find((t) => t.cardId === ev.operatorCardId)?.operatorCode ?? null,
            )
          : null;
        const time = new Date(ev.ts).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        const entityColor =
          st?.entity === "BR"
            ? "border-l-emerald-400"
            : st?.entity === "OJ"
            ? "border-l-blue-400"
            : st?.entity === "GD"
            ? "border-l-orange-400"
            : "border-l-gray-300";
        return (
          <div
            key={ev.id}
            className={`px-2 py-1 border-l-2 ${entityColor} bg-gray-50/50 rounded-r text-[10px] tabular-nums`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-400 text-[9px]">{time}</span>
              <span className="font-mono text-gray-500 text-[9px]">{shortTagId(ev.tagId)}</span>
            </div>
            <div className="text-gray-700">
              <span className="font-medium">{ev.direction}</span>
              <span className="text-gray-400 mx-1">at</span>
              <span className="font-medium">{st?.label ?? ev.stationId}</span>
              {ev.resolvedBoundId && (
                <span className="text-gray-500"> · {ev.resolvedBoundId}</span>
              )}
            </div>
            {opName && (
              <div className="text-gray-400 text-[9px]">by {opName}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   6. Scenario player
   ─────────────────────────────────────────────────────────────────── */

type SpeedMultiplier = 0.5 | 1 | 2 | 5;

export function ScenarioPlayer({
  onHighlightChange,
}: {
  onHighlightChange: (stationId: string | null) => void;
}) {
  const toast = useToast();
  const [scenarioId, setScenarioId] = useState<ScenarioId>("intake-br");
  const [running, setRunning] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [narration, setNarration] = useState<string>("");
  const [speed, setSpeed] = useState<SpeedMultiplier>(1);
  const stepsRef = useRef<ScenarioStep[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  const scenario = SCENARIOS.find((s) => s.id === scenarioId)!;

  function stop() {
    cancelledRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    setRunning(false);
    onHighlightChange(null);
  }

  function play() {
    cancelledRef.current = false;
    const steps = scenario.build();
    stepsRef.current = steps;
    setRunning(true);
    setStepIdx(0);
    setNarration("");

    const runStep = (idx: number) => {
      if (cancelledRef.current) return;
      if (idx >= steps.length) {
        setRunning(false);
        setNarration("Scenario complete.");
        onHighlightChange(null);
        toast.show(`${scenario.label} complete`, "success");
        return;
      }
      const step = steps[idx];
      setStepIdx(idx);
      setNarration(step.narration);
      onHighlightChange(step.highlightStation ?? null);
      try {
        step.run();
      } catch (err) {
        // Step failures (e.g. station missing) shouldn't kill playback.
        console.error("[RfidFlow scenario step]", err);
      }
      const scaled = Math.max(150, Math.round(step.delayMs / speed));
      timerRef.current = setTimeout(() => runStep(idx + 1), scaled);
    };
    runStep(0);
  }

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <div className="border-t border-gray-200 bg-gray-50/60 px-4 py-3">
      <div className="flex flex-col md:flex-row items-stretch md:items-start gap-4">
        {/* Scenario picker + controls */}
        <div className="w-full md:w-[360px] md:shrink-0">
          <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1">
            Scenario player
          </div>
          <select
            value={scenarioId}
            onChange={(e) => {
              if (running) stop();
              setScenarioId(e.target.value as ScenarioId);
              setNarration("");
              setStepIdx(0);
            }}
            disabled={running}
            className="w-full px-2 py-1 border border-gray-300 rounded text-[12px] bg-white"
          >
            {SCENARIOS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <div className="text-[10px] text-gray-500 mt-1.5 leading-relaxed">
            {scenario.description}
          </div>
          <div className="flex items-center gap-2 mt-2">
            {!running ? (
              <button
                onClick={play}
                className="px-3 py-1 bg-gray-900 text-white text-[11px] rounded hover:bg-gray-800"
              >
                ▶ Play
              </button>
            ) : (
              <button
                onClick={stop}
                className="px-3 py-1 bg-red-600 text-white text-[11px] rounded hover:bg-red-700"
              >
                ■ Stop
              </button>
            )}
            <div className="flex items-center gap-1">
              <span className="text-[9px] text-gray-500">Speed</span>
              {([0.5, 1, 2, 5] as SpeedMultiplier[]).map((m) => (
                <button
                  key={m}
                  onClick={() => setSpeed(m)}
                  className={
                    "px-1.5 py-0.5 rounded text-[10px] border " +
                    (speed === m
                      ? "bg-gray-900 text-white border-gray-900"
                      : "bg-white text-gray-600 border-gray-300 hover:border-gray-400")
                  }
                >
                  {m}×
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Narration + step progress */}
        <div className="flex-1 min-w-0">
          <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1">
            {running
              ? `Step ${stepIdx + 1} of ${stepsRef.current.length}`
              : "Press ▶ Play to start"}
          </div>
          <div className="min-h-[60px] p-3 bg-white border border-gray-200 rounded text-[12px] text-gray-700 leading-relaxed">
            {narration || (
              <span className="text-gray-400 italic">
                The narration appears here, one beat at a time, as the
                scenario plays. Each beat names the affected station and
                what it reads; the station pulses while its step is active.
              </span>
            )}
          </div>
          {running && stepsRef.current.length > 0 && (
            <div className="mt-1.5 h-1 bg-gray-200 rounded overflow-hidden">
              <div
                className="h-full bg-gray-900 transition-all duration-300"
                style={{
                  width: `${((stepIdx + 1) / stepsRef.current.length) * 100}%`,
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   7. Station detail drawer (420px right overlay per UI_STANDARDS)
   ─────────────────────────────────────────────────────────────────── */

function StationDetailDrawer({
  stationId,
  onClose,
}: {
  stationId: string | null;
  onClose: () => void;
}) {
  const rfid = useRfidStore();
  const station = stationId ? stationById(stationId) : null;

  if (!stationId || !station) return null;

  const reader = station.readerId ? readerById(station.readerId) ?? null : null;
  const activeOp = rfid.activeOperators[station.id] ?? null;
  const opName = activeOp ? operatorNameFor(activeOp.operatorCode) : null;
  const stationEvents = rfid.events
    .filter((e) => e.stationId === station.id)
    .slice(0, 20);
  const stationWeighs = rfid.weighReadings
    .filter((w) => w.stationId === station.id)
    .slice(0, 5);
  const stationSnapshots = rfid.snapshots
    .filter((s) => s.stationId === station.id)
    .slice(0, 3);

  return (
    <div className="fixed inset-0 z-40 pointer-events-none">
      <div
        className="absolute inset-0 bg-black/20 pointer-events-auto"
        onClick={onClose}
      />
      <div className="absolute top-0 right-0 bottom-0 w-full sm:w-[420px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl pointer-events-auto overflow-y-auto">
        <div className="sticky top-0 z-10 bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span
                className="inline-flex items-center justify-center min-w-[28px] h-[18px] px-1 rounded text-[11px] font-semibold tabular-nums"
                style={{
                  background: STAGE_COLORS[station.stage].bg,
                  color: STAGE_COLORS[station.stage].text,
                }}
              >
                {station.id}
              </span>
              <span className="text-[13px] font-medium text-gray-800">
                {station.label}
              </span>
            </div>
            <div className="text-[10px] text-gray-500 mt-0.5">
              {station.location ?? "—"}
            </div>
          </div>
          <button
            onClick={onClose}
            className="px-2 py-1 text-[11px] text-gray-500 hover:text-gray-700"
          >
            ✕
          </button>
        </div>

        <div className="px-4 py-3 space-y-4">
          {/* Devices */}
          <div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">
              Devices
            </div>
            <div className="space-y-1.5 text-[11px]">
              {reader ? (
                <div className="flex items-center justify-between">
                  <span className="text-gray-600">
                    {reader.model}
                  </span>
                  <ReaderStatusDot reader={reader} showLabel size="sm" />
                </div>
              ) : (
                <div className="text-gray-400 italic">No reader</div>
              )}
              {station.scaleId && (
                <div className="flex items-center justify-between">
                  <span className="text-gray-600">Scale {station.scaleId}</span>
                  <span className="text-gray-400 text-[10px]">⚖ paired</span>
                </div>
              )}
              {station.nfcReaderId && (
                <div className="flex items-center justify-between">
                  <span className="text-gray-600">NFC {station.nfcReaderId}</span>
                  <span className="text-gray-400 text-[10px]">paired</span>
                </div>
              )}
            </div>
          </div>

          {/* Active operator */}
          <div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">
              Active operator
            </div>
            {opName ? (
              <div className="text-[12px] text-gray-700">
                {opName}
                <span className="text-[10px] text-gray-400 ml-2">
                  · since {new Date(activeOp!.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
            ) : (
              <div className="text-[11px] text-gray-400 italic">
                No operator claimed. Default: {operatorNameFor(station.expectedDefaultOperator ?? null)}
              </div>
            )}
          </div>

          {/* Recent events */}
          <div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">
              Recent events ({stationEvents.length})
            </div>
            {stationEvents.length === 0 ? (
              <div className="text-[11px] text-gray-400 italic">No events yet.</div>
            ) : (
              <div className="space-y-1">
                {stationEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="text-[10px] text-gray-600 flex items-center justify-between gap-2 py-0.5"
                  >
                    <span className="font-mono text-gray-500">
                      {shortTagId(ev.tagId)}
                    </span>
                    <span>{ev.direction}</span>
                    <span className="text-gray-400 text-[9px] tabular-nums">
                      {new Date(ev.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent weighs */}
          {station.scaleId && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">
                Recent weighs ({stationWeighs.length})
              </div>
              {stationWeighs.length === 0 ? (
                <div className="text-[11px] text-gray-400 italic">No weighs yet.</div>
              ) : (
                <div className="space-y-1">
                  {stationWeighs.map((w) => (
                    <div
                      key={w.id}
                      className="text-[10px] text-gray-600 flex items-center justify-between gap-2 py-0.5"
                    >
                      <span>{w.ownerId}</span>
                      <span className="tabular-nums">{formatNumber(w.netG, { decimals: 2, locale: readLocaleFromStorage() })}g</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Recent snapshots (box-reader stations only) */}
          {stationSnapshots.length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">
                Recent snapshots
              </div>
              <div className="space-y-1">
                {stationSnapshots.map((s) => (
                  <div
                    key={s.id}
                    className="text-[10px] text-gray-600 flex items-center justify-between"
                  >
                    <span>{s.tagsPresent.length} tags · {s.durationMs}ms</span>
                    <span className="text-gray-400 tabular-nums">
                      {new Date(s.takenAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live location pill for the station itself */}
          <div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">
              Latest tag presence
            </div>
            {stationEvents[0] ? (
              <LiveLocationPill
                tagId={stationEvents[0].tagId}
                boundId={stationEvents[0].resolvedBoundId ?? undefined}
              />
            ) : (
              <span className="text-[11px] text-gray-400 italic">No presence.</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   8. Main tab component
   ─────────────────────────────────────────────────────────────────── */

export function RfidFlowTab() {
  useLocaleConfig(); // re-render the tab (+ its station detail drawer) when the operator flips locale
  const rfid = useRfidStore();
  const { weightAnomalies, stuckPieces, offlineReaders } = useRfidAnomalies();
  const [highlightedStation, setHighlightedStation] = useState<string | null>(null);
  const [openStation, setOpenStation] = useState<string | null>(null);

  /* KPI calculations */
  const totalStations = useMemo(
    () => stationsForEntity("BR").length + stationsForEntity("OJ").length + stationsForEntity("GD").length,
    [],
  );
  /* Count online via the SAME canonical station-status helper the
     Stations table uses, so the two surfaces never disagree (the old
     reader-heartbeat map gave a different number → 27 here vs 26 there). */
  const onlineStations = useMemo(() => {
    void rfid.lastUpdate;
    return [
      ...stationsForEntity("BR"),
      ...stationsForEntity("OJ"),
      ...stationsForEntity("GD"),
    ].filter((s) => stationLiveStatus(s) === "online").length;
  }, [rfid.lastUpdate]);
  const activeOperators = Object.keys(rfid.activeOperators).length;
  const last24hEvents = useMemo(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return rfid.events.filter((e) => new Date(e.ts).getTime() >= cutoff).length;
  }, [rfid.events]);
  const totalAnomalies = weightAnomalies.length + stuckPieces.length + offlineReaders.length;

  return (
    <div className="h-full flex flex-col">
      {/* Header + KPI strip */}
      <div className="shrink-0 border-b border-gray-200 px-4 py-3">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-[14px] font-semibold text-gray-800">RFID Flow</h2>
            <p className="text-[11px] text-gray-500 mt-0.5">
              Live map of every station, device, and operator. Press Play below
              to walk through how the system works end-to-end.
            </p>
          </div>
          {/* Simulator banner lives at the top of RFID → Live (one
              singleton above the tab strip, per Phase 3 of
              briefs/rfid-live-redesign.md). Per-surface banners were
              removed 2026-05-21 so the honest signal isn't diluted. */}
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
          <KPI l="Stations" v={`${onlineStations}/${totalStations}`} />
          <KPI l="Events (24h)" v={last24hEvents} />
          <KPI l="Weighs" v={rfid.weighReadings.length} />
          <KPI l="Active operators" v={activeOperators} />
          <KPI l="Anomalies" v={totalAnomalies} />
        </div>
      </div>

      {/* Main canvas: 3 entity columns + recent events stream */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="flex gap-4">
            <EntityColumn
              entity="BR"
              title="BR · SampleTradingCo"
              accentClass="bg-emerald-50 text-emerald-700"
              highlightedStation={highlightedStation}
              onPickStation={setOpenStation}
            />
            <EntityColumn
              entity="OJ"
              title="OJ · SampleJewelryCo"
              accentClass="bg-blue-50 text-blue-700"
              highlightedStation={highlightedStation}
              onPickStation={setOpenStation}
            />
            <EntityColumn
              entity="GD"
              title="GD · SampleRetailCo"
              accentClass="bg-orange-50 text-orange-700"
              highlightedStation={highlightedStation}
              onPickStation={setOpenStation}
            />
          </div>
        </div>

        {/* Right rail: live events stream */}
        <div className="w-full md:w-[280px] md:shrink-0 border-t md:border-t-0 md:border-l border-gray-200 bg-gray-50/30 flex flex-col">
          <div className="shrink-0 px-3 py-2 border-b border-gray-200 bg-white">
            <div className="text-[10px] uppercase tracking-wider text-gray-400">
              Recent events
            </div>
            <div className="text-[9px] text-gray-400 mt-0.5">
              newest first · live · auto-syncs across tabs
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-2 py-2">
            <RecentEventsStream />
          </div>
        </div>
      </div>

      {/* Scenario player evicted 2026-05-21 — Phase 4 of
          briefs/rfid-live-redesign.md. It now lives in `RfidWalkthrough`
          (modal overlay), launched from RFID → Setup and from RFID →
          Live → System via a "▶ Walkthrough" button. Learning material
          shouldn't decorate the daily operational page. */}

      {/* Drawer overlay */}
      <StationDetailDrawer
        stationId={openStation}
        onClose={() => setOpenStation(null)}
      />
    </div>
  );
}
