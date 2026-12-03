"use client";

/* ═══ RFID Simulator / Setup Assistant ═══
   First-class Settings section (visible, not hidden). Purpose: testing +
   initial hardware setup + operator onboarding.

   Seven sub-sections:
   1. Setup Wizard — walk a station through initial config
   2. Tag Batch Provisioning — print N test labels at once
   3. Scenario Playback — pre-recorded event sequences at variable speed
   4. Operator Training Mode — guided walkthrough for Maga / Ramzan / Laurent
   5. Event Injection Panel — emit events manually (ENTER/EXIT/weigh/tap)
   6. Simulated Scale Control — dial grams, toggle stable
   7. Live Inspector — read-only view of rfidEventStore state
*/

import { useState, useEffect } from "react";
import { Pill, Toggle } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { formatNumber, readLocaleFromStorage, useLocaleConfig } from "@/lib/format";
import { useRfidStore, rfidStore } from "@/logic/rfidEventStore";
import { trainingAutoRouteEnabled, setTrainingAutoRoute } from "@/logic/rfid/productionAutoRouter";
import {
  rfidTags,
  readers,
  scales,
  operatorCards,
  operatorNameFor,
  parcelBags,
  shortTagId,
} from "@/data/rfid";
import { stations, stationById } from "@/data/stations";
import { StationChip } from "@/ui/shared/StationChip";
import { ReaderStatusDot } from "@/ui/shared/ReaderStatusDot";
import { RfidBadge } from "@/ui/shared/RfidBadge";
import { TagLifecycleBadge } from "@/ui/shared/TagLifecycleBadge";

type SimSection =
  | "wizard"
  | "provisioning"
  | "scenarios"
  | "training"
  | "injection"
  | "scale"
  | "inspector";

const SECTIONS: Array<{ id: SimSection; label: string; desc: string }> = [
  { id: "wizard", label: "Setup Wizard", desc: "Configure a new station step-by-step" },
  { id: "provisioning", label: "Batch Tag Print", desc: "Print N test labels at once" },
  { id: "scenarios", label: "Scenario Playback", desc: "Pre-recorded event sequences" },
  { id: "training", label: "Operator Training", desc: "Guided walkthrough for floor staff" },
  { id: "injection", label: "Event Injection", desc: "Emit events manually · DEV" },
  { id: "scale", label: "Simulated Scale", desc: "Dial grams · toggle stable · DEV" },
  { id: "inspector", label: "Live Inspector", desc: "Read-only view of rfidEventStore" },
];

type Scenario = {
  id: string;
  name: string;
  description: string;
  stepCount: number;
  durationS: number;
};

const SCENARIOS: Scenario[] = [
  {
    id: "full-piece-flow",
    name: "Full piece flow · RG-2025-041",
    description: "Halo pendant D1 → Q1 (simulated 45s at 25×)",
    stepCount: 16,
    durationS: 45,
  },
  {
    id: "batch-flow",
    name: "Batch flow · BATCH-NOVA-2026-03",
    description: "50-piece stackable batch through casting + bench",
    stepCount: 12,
    durationS: 40,
  },
  {
    id: "carats-box-verify-happy",
    name: "Carats box verify · 5/5 OK",
    description: "All 5 bags present, clean pass",
    stepCount: 1,
    durationS: 2,
  },
  {
    id: "carats-box-verify-missing",
    name: "Carats box verify · 4/5 missing",
    description: "One bag missing, amber banner",
    stepCount: 1,
    durationS: 2,
  },
  {
    id: "gdparis-receive",
    name: "SampleRetailCo receive · 7/7",
    description: "Incoming shipment from Antwerp verified",
    stepCount: 1,
    durationS: 2,
  },
  {
    id: "gdparis-stock-count",
    name: "SampleRetailCo stock count · 45/47",
    description: "2 items missing, investigable",
    stepCount: 1,
    durationS: 2,
  },
  {
    id: "anomaly-stuck",
    name: "Anomaly · stuck at B1 48m",
    description: "Piece not seen at B2 or ST1 — triggers alert",
    stepCount: 1,
    durationS: 2,
  },
];

type TrainingStep = {
  prompt: string;
  action: string;
  done: boolean;
};

const TRAINING_STEPS_MAGA: TrainingStep[] = [
  { prompt: "Tap your NFC card at W1", action: "Watches for NfcCardTap", done: false },
  { prompt: "Place the piece bag in the bowl", action: "Watches for WeighReading", done: false },
  { prompt: "Wait for STABLE indicator", action: "Watches stable=true", done: false },
  { prompt: "Click Post weight", action: "Watches WeighReading post", done: false },
  { prompt: "Scan your card at B1 to start bench work", action: "Watches NfcCardTap at B1", done: false },
];

const TRAINING_STEPS_LAURENT: TrainingStep[] = [
  { prompt: "Tap your NFC card at GD-BOX-01", action: "Watches tap", done: false },
  { prompt: "Place an incoming shipment bag set", action: "Watches box scan", done: false },
  { prompt: "Review 5/5 result", action: "Watches accept", done: false },
  { prompt: "Finalize receiving", action: "Watches verify event", done: false },
];

export function RfidSimulator() {
  useLocaleConfig(); // re-render the weight readout when the locale picker flips
  const toast = useToast();
  const store = useRfidStore();
  const [section, setSection] = useState<SimSection>("wizard");
  /* Training auto-route — the parked "movement = status" demo (C1 repealed
     it for real operation; the switch lives HERE, in the training corner,
     so arming it is a deliberate demo act, never a default). */
  const [autoRouteDemo, setAutoRouteDemo] = useState(trainingAutoRouteEnabled());

  return (
    <div className="flex h-full">
      <div className="w-60 border-r border-gray-200 bg-gray-50 p-2 shrink-0 overflow-y-auto">
        <div className="px-2 py-3 mb-1">
          <div className="text-[11px] font-semibold text-gray-900">RFID Simulator</div>
          <div className="text-[10px] text-gray-400 mt-0.5">Testing · setup · training</div>
        </div>
        <label
          className="flex items-start gap-2 px-2 py-2 mb-1 rounded border border-amber-200 bg-amber-50/60 cursor-pointer"
          title="Demo only: simulated reads move production cards while this is on. Real operation never routes on reads (locked production model C1) — the switch resets per browser."
        >
          <input
            type="checkbox"
            checked={autoRouteDemo}
            onChange={(e) => {
              setTrainingAutoRoute(e.target.checked);
              setAutoRouteDemo(e.target.checked);
              toast.show(
                e.target.checked
                  ? "Training auto-route ON — simulated reads move cards (demo only)"
                  : "Training auto-route off — reads never move cards",
                "info",
              );
            }}
            className="mt-0.5"
          />
          <span>
            <span className="text-[11px] font-semibold text-amber-800 block">Training auto-route</span>
            <span className="text-[10px] text-amber-700/80 block mt-0.5">
              Scenario reads move board cards — demo only, off in real operation
            </span>
          </span>
        </label>
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            className={`w-full text-left px-2 py-1.5 rounded mb-0.5 ${
              section === s.id ? "bg-white border border-gray-200 shadow-sm" : "hover:bg-white"
            }`}
          >
            <div className={`text-[11px] font-semibold ${section === s.id ? "text-gray-900" : "text-gray-700"}`}>
              {s.label}
            </div>
            <div className="text-[10px] text-gray-400 mt-0.5">{s.desc}</div>
          </button>
        ))}
        <button
          onClick={() => { rfidStore.reset(); toast.show("Store reset to seed data", "info"); }}
          className="w-full text-left px-2 py-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-medium mt-3"
        >
          ↻ Reset store to seed
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {section === "wizard" && <SetupWizard />}
        {section === "provisioning" && <BatchProvisioning />}
        {section === "scenarios" && <ScenarioPlayback />}
        {section === "training" && <OperatorTraining />}
        {section === "injection" && <EventInjection />}
        {section === "scale" && <SimulatedScale />}
        {section === "inspector" && <LiveInspector />}
      </div>
    </div>
  );
}

/* ─── 1. Setup Wizard ─── */

function SetupWizard() {
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [stationId, setStationId] = useState<string>("");
  const [readerIp, setReaderIp] = useState("");
  const [completed, setCompleted] = useState(false);

  const station = stationId ? stationById(stationId) : null;

  const steps = [
    "Select station",
    "Verify reader connection",
    "Bind scale (if applicable)",
    "Print + scan test label",
    "Assign operators",
    "Complete",
  ];

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <div className="text-[13px] font-semibold text-gray-900">Setup Wizard</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Walk a new station through initial configuration. Each step takes about 30 seconds.
        </div>
      </div>

      {/* Progress */}
      <div className="flex items-center gap-1">
        {steps.map((label, i) => (
          <div key={label} className="flex items-center gap-1 flex-1">
            <div
              className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-semibold shrink-0 ${
                step > i ? "bg-emerald-500 text-white" : step === i ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-400"
              }`}
            >
              {step > i ? "✓" : i + 1}
            </div>
            <div className={`text-[10px] font-medium truncate ${step >= i ? "text-gray-700" : "text-gray-400"}`}>
              {label}
            </div>
            {i < steps.length - 1 && <div className={`flex-1 h-px ${step > i ? "bg-emerald-400" : "bg-gray-200"}`} />}
          </div>
        ))}
      </div>

      {/* Step body */}
      <div className="rounded-lg border border-gray-200 p-4 bg-white">
        {step === 0 && (
          <div className="space-y-3">
            <div className="text-[12px] font-semibold">Select station</div>
            <select
              value={stationId}
              onChange={(e) => setStationId(e.target.value)}
              className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded bg-white"
            >
              <option value="">Choose a station…</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} · {s.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {step === 1 && station && (
          <div className="space-y-3">
            <div className="text-[12px] font-semibold">Verify reader connection</div>
            <div className="text-[11px] text-gray-600">
              Reader at <span className="font-mono">{station.readerId ?? "unknown"}</span>
            </div>
            <input
              value={readerIp}
              onChange={(e) => setReaderIp(e.target.value)}
              placeholder="Reader IP (e.g. 10.10.5.22)"
              className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded font-mono"
            />
            <button
              onClick={() => toast.show("Simulated test scan — no reader was contacted", "info")}
              className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800"
            >
              Run test scan
            </button>
          </div>
        )}
        {step === 2 && station && (
          <div className="space-y-3">
            <div className="text-[12px] font-semibold">Bind scale</div>
            {station.scaleId ? (
              <div className="text-[11px] text-gray-600">
                Scale assigned: <span className="font-mono">{station.scaleId}</span>
              </div>
            ) : (
              <div className="text-[11px] text-gray-500">No scale required for this station.</div>
            )}
            <button
              onClick={() => toast.show("Simulated scale read — no scale was contacted", "info")}
              className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800"
            >
              Test read
            </button>
          </div>
        )}
        {step === 3 && (
          <div className="space-y-3">
            <div className="text-[12px] font-semibold">Print + scan test label</div>
            <div className="text-[11px] text-gray-600">
              This prints a test label with an EPC, then scans it to verify round-trip.
            </div>
            <button
              onClick={() => toast.show("Simulated — no label was printed and nothing was sent to a printer", "info")}
              className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800"
            >
              Print + scan test label
            </button>
          </div>
        )}
        {step === 4 && station && (
          <div className="space-y-3">
            <div className="text-[12px] font-semibold">Assign operators</div>
            <div className="text-[11px] text-gray-600">
              Default: {station.expectedDefaultOperator ? operatorNameFor(station.expectedDefaultOperator) : "none set"}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {operatorCards.slice(0, 6).map((c) => (
                <div key={c.id} className="flex items-center gap-2 px-2 py-1 rounded border border-gray-200 bg-white text-[11px]">
                  <input type="checkbox" defaultChecked={c.permittedStations === "*" || (Array.isArray(c.permittedStations) && c.permittedStations.includes(station.id))} />
                  {operatorNameFor(c.issuedTo)}
                </div>
              ))}
            </div>
          </div>
        )}
        {step === 5 && !completed && (
          <div className="space-y-3 text-center py-6">
            <div className="w-12 h-12 mx-auto rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6L9 17l-5-5" />
              </svg>
            </div>
            <div className="text-[13px] font-semibold text-gray-900">Walkthrough complete</div>
            <div className="text-[11px] text-gray-500">
              Simulated walkthrough for station {stationId} — no device was configured and nothing was saved.
            </div>
            <button
              onClick={() => { setCompleted(true); toast.show("Simulated walkthrough complete — no device was configured", "info"); }}
              className="px-4 py-2 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800"
            >
              Finish
            </button>
          </div>
        )}
        {completed && (
          <div className="text-center text-[11px] text-gray-500 py-6">
            Setup complete. Select another station to configure another.
            <button
              onClick={() => { setStep(0); setStationId(""); setCompleted(false); }}
              className="block mx-auto mt-2 px-2 py-1 text-[10px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600"
            >
              Start over
            </button>
          </div>
        )}
      </div>

      {/* Nav */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => setStep(Math.max(0, step - 1))}
          disabled={step === 0}
          className="px-2 py-1 text-[10px] border border-gray-200 rounded text-gray-500 hover:bg-gray-50 disabled:opacity-30"
        >
          Back
        </button>
        <div className="flex-1" />
        <button
          onClick={() => setStep(Math.min(steps.length - 1, step + 1))}
          disabled={step === 0 && !stationId}
          className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800 disabled:opacity-30"
        >
          Next
        </button>
      </div>
    </div>
  );
}

/* ─── 2. Batch Tag Provisioning ─── */

function BatchProvisioning() {
  const toast = useToast();
  const [count, setCount] = useState(10);
  const [tagType, setTagType] = useState<"Xerafy Pico-On" | "Dogbone-M730">("Dogbone-M730");

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <div className="text-[13px] font-semibold text-gray-900">Batch Tag Provisioning</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Print a batch of test labels for initial rollout or quick replenishment.
        </div>
      </div>

      <div className="space-y-3 rounded-lg border border-gray-200 p-4 bg-white">
        <div>
          <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Tag type</div>
          <div className="flex gap-1">
            {(["Dogbone-M730", "Xerafy Pico-On"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTagType(t)}
                className={`px-3 py-1.5 text-[11px] rounded border font-medium ${
                  tagType === t ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Count</div>
          <div className="flex gap-1">
            {[5, 10, 25, 50, 100].map((n) => (
              <button
                key={n}
                onClick={() => setCount(n)}
                className={`w-10 h-8 text-[11px] rounded border font-medium ${
                  count === n ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className="text-[10px] text-gray-500">
          Will encode unique EPC IDs for each label. Tags start in <span className="font-semibold">provisioned</span> state,
          ready to be bound to parcels/bags when scanned in the appropriate workflow.
        </div>
        <button
          onClick={() => toast.show(`Simulated: ${count} × ${tagType} labels — nothing was encoded or sent to the Zebra ZD621R`, "info")}
          className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800"
        >
          Provision {count} labels
        </button>
      </div>
    </div>
  );
}

/* ─── 3. Scenario Playback ─── */

function ScenarioPlayback() {
  const toast = useToast();
  const [speed, setSpeed] = useState<1 | 5 | 25>(1);
  const [running, setRunning] = useState<string | null>(null);

  const handleRun = (s: Scenario) => {
    setRunning(s.id);
    toast.show(`▶ Running ${s.name} at ${speed}×`, "info");
    setTimeout(() => {
      /* Trigger a relevant event based on the scenario id */
      if (s.id === "carats-box-verify-happy") {
        rfidStore.triggerBoxScan({ stationId: "CARATS-BOX-01" });
      }
      if (s.id === "gdparis-receive") {
        rfidStore.triggerBoxScan({ stationId: "GD-BOX-01" });
      }
      setRunning(null);
      toast.show(`${s.name} complete`, "success");
    }, 1500);
  };

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <div className="text-[13px] font-semibold text-gray-900">Scenario Playback</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Pre-recorded event sequences. Perfect for testing interactions without real hardware.
        </div>
      </div>

      {/* Speed control */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Speed</span>
        {([1, 5, 25] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSpeed(s)}
            className={`px-2 py-1 text-[11px] rounded border font-medium ${
              speed === s ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
            }`}
          >
            {s}×
          </button>
        ))}
      </div>

      {/* Scenario list */}
      <div className="space-y-2">
        {SCENARIOS.map((s) => (
          <div key={s.id} className="rounded border border-gray-200 p-3 bg-white">
            <div className="flex items-center justify-between">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-semibold text-gray-900">{s.name}</div>
                <div className="text-[10px] text-gray-500 mt-0.5">{s.description}</div>
                <div className="text-[9px] text-gray-400 mt-0.5">
                  {s.stepCount} step{s.stepCount === 1 ? "" : "s"} · ~{Math.round(s.durationS / speed)}s at {speed}×
                </div>
              </div>
              <button
                onClick={() => handleRun(s)}
                disabled={running !== null}
                className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800 disabled:opacity-30"
              >
                {running === s.id ? "Running…" : "▶ Run"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─── 4. Operator Training ─── */

function OperatorTraining() {
  const toast = useToast();
  const [operator, setOperator] = useState<"MG" | "LA">("MG");
  const [steps, setSteps] = useState<TrainingStep[]>(TRAINING_STEPS_MAGA);
  const [currentStep, setCurrentStep] = useState(0);

  const handleOperatorChange = (op: "MG" | "LA") => {
    setOperator(op);
    setSteps(op === "MG" ? TRAINING_STEPS_MAGA : TRAINING_STEPS_LAURENT);
    setCurrentStep(0);
  };

  const handleCompleteStep = () => {
    setSteps(steps.map((s, i) => (i === currentStep ? { ...s, done: true } : s)));
    if (currentStep < steps.length - 1) {
      setCurrentStep(currentStep + 1);
      toast.show("Step complete · next task ready", "success");
    } else {
      toast.show("Training complete 🎉", "success");
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <div className="text-[13px] font-semibold text-gray-900">Operator Training Mode</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Guided walkthrough — talk operators through the RFID workflow step-by-step.
        </div>
      </div>

      {/* Operator selector */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Operator</span>
        <button
          onClick={() => handleOperatorChange("MG")}
          className={`px-3 py-1 text-[11px] rounded border font-medium ${
            operator === "MG" ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
          }`}
        >
          Maga (bench)
        </button>
        <button
          onClick={() => handleOperatorChange("LA")}
          className={`px-3 py-1 text-[11px] rounded border font-medium ${
            operator === "LA" ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
          }`}
        >
          Laurent (Paris)
        </button>
      </div>

      {/* Steps */}
      <div className="rounded-lg border border-gray-200 bg-white">
        {steps.map((s, i) => (
          <div
            key={i}
            className={`px-3 py-2 flex items-start gap-3 border-b border-gray-100 last:border-b-0 ${
              i === currentStep ? "bg-blue-50" : s.done ? "opacity-60" : ""
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-semibold shrink-0 mt-0.5 ${
                s.done ? "bg-emerald-500 text-white" : i === currentStep ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-400"
              }`}
            >
              {s.done ? "✓" : i + 1}
            </div>
            <div className="flex-1">
              <div className={`text-[12px] font-medium ${i === currentStep ? "text-gray-900" : "text-gray-700"}`}>
                {s.prompt}
              </div>
              <div className="text-[10px] text-gray-400 mt-0.5">{s.action}</div>
            </div>
            {i === currentStep && !s.done && (
              <button
                onClick={handleCompleteStep}
                className="px-2 py-1 text-[10px] rounded bg-gray-900 text-white hover:bg-gray-800 shrink-0"
              >
                Mark done
              </button>
            )}
          </div>
        ))}
      </div>

      {steps.every((s) => s.done) && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-[11px] text-emerald-700">
          <div className="font-semibold mb-0.5">Training complete 🎉</div>
          <div>{operatorNameFor(operator)} has run through all {steps.length} steps.</div>
        </div>
      )}
    </div>
  );
}

/* ─── 5. Event Injection ─── */

function EventInjection() {
  const toast = useToast();
  const [stationId, setStationId] = useState<string>(stations[0]?.id ?? "");
  const [tagId, setTagId] = useState<string>(rfidTags[0]?.tagId ?? "");
  const [direction, setDirection] = useState<"ENTER" | "EXIT">("ENTER");

  const handleEmit = () => {
    const ev = rfidStore.emitRfidEvent({ tagId, stationId, direction });
    toast.show(
      `${direction} event posted at ${stationId} · ${shortTagId(tagId)}`,
      "info",
    );
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <div className="text-[13px] font-semibold text-gray-900">Event Injection</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Emit RFID events manually. Useful for debugging, demo, and scenario building.
        </div>
        <div className="mt-2 px-2 py-1 rounded bg-red-50 border border-red-200 text-[10px] text-red-700">
          ⚠ DEV MODE · events posted here do not go to production
        </div>
      </div>

      <div className="rounded-lg border border-gray-200 p-4 bg-white space-y-3">
        <div>
          <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Station</div>
          <select
            value={stationId}
            onChange={(e) => setStationId(e.target.value)}
            className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded bg-white"
          >
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} · {s.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Tag</div>
          <select
            value={tagId}
            onChange={(e) => setTagId(e.target.value)}
            className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded bg-white font-mono"
          >
            {rfidTags.map((t) => (
              <option key={t.tagId} value={t.tagId}>
                {shortTagId(t.tagId)} · {t.boundType} · {t.boundId ?? "unbound"}
              </option>
            ))}
          </select>
        </div>
        <div>
          <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Direction</div>
          <div className="flex gap-1">
            {(["ENTER", "EXIT"] as const).map((d) => (
              <button
                key={d}
                onClick={() => setDirection(d)}
                className={`px-3 py-1.5 text-[11px] rounded border font-medium ${
                  direction === d ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleEmit}
            className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800"
          >
            Emit event
          </button>
          <button
            onClick={() => {
              const tap = operatorCards[0];
              rfidStore.tapCard({ cardId: tap.id, stationId });
              toast.show(`${operatorNameFor(tap.issuedTo)} tapped at ${stationId}`, "info");
            }}
            className="px-3 py-1.5 border border-gray-200 rounded-md text-[11px] text-gray-600 hover:bg-gray-50"
          >
            Tap first operator card
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── 6. Simulated Scale ─── */

function SimulatedScale() {
  const toast = useToast();
  const [stationId, setStationId] = useState<string>("W1");
  const [grams, setGrams] = useState(5.0);
  const [stable, setStable] = useState(true);

  const handlePost = () => {
    rfidStore.postWeighReading({
      stationId,
      tagId: null,
      ownerType: "PIECE",
      ownerId: `PIECE-SIM-${Date.now()}`,
      grossG: grams,
      tareG: 0,
      mode: "loose-pour",
    });
    toast.show(`Simulated: ${formatNumber(grams, { decimals: 3 })} g posted at ${stationId} (in-app demo only)`, "info");
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <div className="text-[13px] font-semibold text-gray-900">Simulated Scale</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Dial a weight, toggle stable, post a reading to the event store.
        </div>
      </div>

      <div className="rounded-lg border border-gray-200 p-4 bg-white space-y-4">
        <div>
          <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400 mb-1">Station</div>
          <select
            value={stationId}
            onChange={(e) => setStationId(e.target.value)}
            className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded bg-white"
          >
            {stations.filter((s) => s.scaleId).map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} · {s.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">Gross weight (g)</div>
            <div className="font-mono text-[13px] font-bold tabular-nums">
              {formatNumber(grams, { decimals: 3, locale: readLocaleFromStorage() })} g
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={20}
            step={0.001}
            value={grams}
            onChange={(e) => setGrams(e.currentTarget.valueAsNumber)}
            className="w-full"
          />
        </div>
        <div className="flex items-center justify-between">
          <div className="text-[11px] font-medium text-gray-700">Stable</div>
          <Toggle value={stable} onChange={() => setStable(!stable)} />
        </div>
        <button
          onClick={handlePost}
          disabled={!stable}
          className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800 disabled:opacity-30"
        >
          Post weigh reading
        </button>
      </div>
    </div>
  );
}

/* ─── 7. Live Inspector ─── */

function LiveInspector() {
  const store = useRfidStore();

  return (
    <div className="space-y-4">
      <div>
        <div className="text-[13px] font-semibold text-gray-900">Live Inspector</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Read-only view of the RFID event store. Updates in real time.
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <InspectorStat label="Tags" value={store.tags.length} />
        <InspectorStat label="Events" value={store.events.length} />
        <InspectorStat label="Weigh readings" value={store.weighReadings.length} />
        <InspectorStat label="Card taps" value={store.cardTaps.length} />
        <InspectorStat label="Bags" value={store.parcelBags.length} />
        <InspectorStat label="Bag tares" value={store.bagTares.length} />
        <InspectorStat label="Box snapshots" value={store.snapshots.length} />
        <InspectorStat label="Atelier picks" value={store.picks.length} />
      </div>

      <div className="rounded-lg border border-gray-200 p-3 bg-white">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
          Most recent events
        </div>
        <div className="space-y-1 max-h-64 overflow-y-auto">
          {store.events.slice(0, 20).map((e) => (
            <div key={e.id} className="flex items-center gap-2 text-[10px] border-b border-gray-50 pb-1">
              <span className="font-mono text-gray-400 w-24">{new Date(e.ts).toLocaleTimeString()}</span>
              <span className="font-semibold uppercase text-[9px] text-gray-500 w-10">{e.direction}</span>
              <StationChip stationId={e.stationId} size="xs" />
              <span className="font-mono text-gray-600">{shortTagId(e.tagId)}</span>
              <span className="text-gray-400 flex-1 truncate">{e.resolvedBoundType}</span>
              <span className="font-mono text-gray-400">{e.rssi} dBm</span>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-lg border border-gray-200 p-3 bg-white">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
          Active operators by station
        </div>
        <div className="space-y-1">
          {Object.entries(store.activeOperators).map(([sid, info]) => (
            <div key={sid} className="flex items-center gap-2 text-[11px]">
              <StationChip stationId={sid} size="xs" />
              <span className="font-medium">{operatorNameFor(info.operatorCode)}</span>
              <span className="text-gray-400 text-[10px]">{new Date(info.at).toLocaleTimeString()}</span>
            </div>
          ))}
          {Object.keys(store.activeOperators).length === 0 && (
            <div className="text-[10px] text-gray-400">No active operators</div>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-gray-200 p-3 bg-white">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-2">
          Reader heartbeat
        </div>
        <div className="space-y-1">
          {readers.slice(0, 10).map((r) => (
            <div key={r.id} className="flex items-center gap-2 text-[11px]">
              <ReaderStatusDot reader={r} size="sm" />
              <span className="font-mono text-gray-600">{r.id}</span>
              <span className="text-gray-500">{r.model}</span>
              <span className="text-gray-400 text-[10px] ml-auto">{r.location.slice(0, 30)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function InspectorStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-gray-200 p-3 bg-white">
      <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">{label}</div>
      <div className="text-[18px] font-bold tabular-nums">{value}</div>
    </div>
  );
}
