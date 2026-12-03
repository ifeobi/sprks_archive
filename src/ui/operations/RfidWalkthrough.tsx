"use client";

/* RFID Walkthrough modal — Phase 4 of briefs/rfid-live-redesign.md.
 *
 * The scenario player (5 scripted scenarios — intake at BR carats,
 * production through OJ, stock count at GD, cross-entity transit,
 * anomaly fires) used to live on RFID → Live as the bottom band of
 * the live map. It's a learning artefact, not operational, so it
 * shouldn't decorate the daily page. Phase 4 evicts it into a
 * full-screen modal launched from:
 *   - RFID → Setup (Configuration band button), and
 *   - RFID → Live → System (top-right button).
 *
 * Pure visual relocation — no new state. The map-highlight side effect
 * the scenario player used to drive on the live map is intentionally
 * a no-op here (the modal is self-contained; the map underneath is not
 * the focus).
 */

import { ScenarioPlayer } from "./RfidFlowTab";

export function RfidWalkthrough({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-gray-900/40 flex items-center justify-center p-4">
      <div className="w-full max-w-[1280px] max-h-[90vh] bg-white rounded-xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-3 border-b border-gray-200 bg-gray-50 shrink-0">
          <span className="text-[14px]">▶</span>
          <div>
            <div className="text-[13px] font-semibold text-gray-900">
              RFID Walkthrough
            </div>
            <div className="text-[10px] text-gray-500 mt-0.5">
              Five scripted scenarios that play out how the RFID system
              works end-to-end. Learning material — no real reads happen.
            </div>
          </div>
          <button
            onClick={onClose}
            className="ml-auto px-2 py-1 text-[11px] text-gray-500 hover:text-gray-800"
          >
            ✕ Close
          </button>
        </div>

        {/* Body: the existing scenario player UI, unchanged. */}
        <div className="flex-1 overflow-y-auto">
          <ScenarioPlayer onHighlightChange={() => undefined} />
        </div>
      </div>
    </div>
  );
}
