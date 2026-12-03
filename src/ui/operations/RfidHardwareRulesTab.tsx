"use client";

/* RFID → Hardware & Rules — set-once configuration for the surface.
 *
 * Four sub-tabs read left to right by how often Jan or Ben touches them:
 *
 *   Printers       — the three Zebra RZ400s + auto-print toggle +
 *                    sell-through weight tolerance + recent jobs.
 *   Labels         — sticker + slim previews + ZPL payload.
 *   Thresholds     — five anomaly tuning inputs + Save / Reset.
 *   Simulator      — the headless event simulator for testing.
 *
 * A Walkthrough launcher button (the existing 5-scenario modal) sits
 * top-right so the learning material is reachable without leaving the
 * configuration screen.
 *
 * Lifted out of the old single-screen RFID Setup so each entry opens
 * to one focused panel — see briefs/rfid-ops-settings-split.md.
 */

import { useState } from "react";
import {
  RfidPrintersPanel,
  RfidLabelTemplatesPanel,
  RfidThresholdsPanel,
} from "@/ui/settings/RfidSettingsPanel";
import { RfidSimulator } from "@/ui/settings/RfidSimulator";
import { RfidWalkthrough } from "./RfidWalkthrough";

type SubTab = "printers" | "labels" | "thresholds" | "simulator";

const SUBTABS: Array<{ id: SubTab; label: string; desc: string }> = [
  { id: "printers", label: "Printers", desc: "3× Zebra RZ400 + auto-print + tolerance" },
  { id: "labels", label: "Label templates", desc: "Sticker + slim previews + ZPL" },
  { id: "thresholds", label: "Thresholds", desc: "Anomaly detection tuning" },
  { id: "simulator", label: "Simulator", desc: "Headless event generator for testing" },
];

export function RfidHardwareRulesTab() {
  const [tab, setTab] = useState<SubTab>("printers");
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);

  return (
    <div className="h-full overflow-hidden bg-white flex flex-col">
      {/* Header band — sub-tab strip + Walkthrough launcher on the right */}
      <div className="border-b border-gray-200 px-4 pt-3 pb-0 flex items-end justify-between gap-3">
        <div className="flex items-end gap-1">
          {SUBTABS.map((s) => (
            <button
              key={s.id}
              onClick={() => setTab(s.id)}
              className={
                "px-3 py-1.5 text-[12px] rounded-t border-b-2 transition-colors " +
                (tab === s.id
                  ? "border-gray-900 text-gray-900 font-medium"
                  : "border-transparent text-gray-500 hover:text-gray-800")
              }
              title={s.desc}
            >
              {s.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => setWalkthroughOpen(true)}
          className="mb-1.5 px-2.5 py-1 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
          title="Open the RFID walkthrough — five scripted scenarios showing how the system works end-to-end"
        >
          ▶ Walkthrough
        </button>
      </div>

      {/* Sub-panel */}
      <div className="flex-1 overflow-y-auto">
        {tab === "printers" && <RfidPrintersPanel />}
        {tab === "labels" && <RfidLabelTemplatesPanel />}
        {tab === "thresholds" && <RfidThresholdsPanel />}
        {tab === "simulator" && <RfidSimulator />}
      </div>

      {walkthroughOpen && (
        <RfidWalkthrough onClose={() => setWalkthroughOpen(false)} />
      )}
    </div>
  );
}
