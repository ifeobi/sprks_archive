"use client";

/* ═══ Jewels RFID Settings — stations, gates, anomaly thresholds ═══

   Renders in two modes (controlled by `mode` prop):
   - "page"   — full-width panel inside Settings page, 224px left rail nav
   - "drawer" — 420px right slide-in, sticky horizontal tab strip across top
*/

import { useState } from "react";
import { Toggle, Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { NumberField } from "@/ui/shared/NumberField";
import { stations, stationsByStage, STAGE_LABELS } from "@/data/stations";
import { operatorCards, readers, operatorNameFor } from "@/data/rfid";
import { StationChip } from "@/ui/shared/StationChip";
import { ReaderStatusDot } from "@/ui/shared/ReaderStatusDot";

type RfidSection =
  | "stations"
  | "gates"
  | "auto-advance"
  | "anomaly"
  | "lifecycle"
  | "external"
  | "operators";

const SECTIONS: Array<{ id: RfidSection; label: string; desc: string }> = [
  { id: "stations", label: "Stations", desc: "28 + external · reader + operator per station" },
  { id: "gates", label: "Gate rules", desc: "W1 + W2 mandatory weigh checks" },
  { id: "auto-advance", label: "Auto-advance", desc: "Next-station threshold per stage" },
  { id: "anomaly", label: "Anomaly thresholds", desc: "Tag lost / stale window" },
  { id: "lifecycle", label: "Tag lifecycle", desc: "Provision / bind / unbind / recycle" },
  { id: "external", label: "External stations", desc: "B3e / ST2e / ST3e connectivity" },
  { id: "operators", label: "Operator cards", desc: "NFC card → ASSIGNEES mapping" },
];

type JewelsRfidSettingsProps = {
  /** Layout mode. "page" uses the 224px left rail; "drawer" uses a sticky
      horizontal tab strip. Drawer mode also lets callers jump straight to a
      sub-section (useful for Cockpit's "Configure anomaly thresholds" link). */
  mode?: "page" | "drawer";
  /** Optional sub-section to pre-select on mount. */
  initialSubSection?: RfidSection;
};

export function JewelsRfidSettings({
  mode = "page",
  initialSubSection,
}: JewelsRfidSettingsProps) {
  const toast = useToast();
  const [section, setSection] = useState<RfidSection>(initialSubSection ?? "stations");

  const [w1Required, setW1Required] = useState(true);
  const [w2Required, setW2Required] = useState(true);
  const [w3Required, setW3Required] = useState(false);
  const [autoAdvanceEnabled, setAutoAdvanceEnabled] = useState(true);
  const [autoAdvanceMinutes, setAutoAdvanceMinutes] = useState(3);
  const [anomalyMinutes, setAnomalyMinutes] = useState(45);
  const [weightMismatchPct, setWeightMismatchPct] = useState(5);

  const grouped = stationsByStage();
  const isDrawer = mode === "drawer";

  const content = (
    <div className={isDrawer ? "p-3" : "p-4"}>
      {section === "stations" && (
        <div className={"space-y-4 " + (isDrawer ? "" : "max-w-4xl")}>
          <SectionHeader title="Station registry" description="28 Jewels production stations · reader + scale + default operator" />
          {(["DSG", "PRT", "TRB", "CAS", "BNH", "QC"] as const).map((stage) => {
            const rows = grouped[stage].filter((s) => s.entity === "OJ");
            if (rows.length === 0) return null;
            return (
              <div key={stage} className="rounded border border-gray-200 overflow-hidden">
                <div className="px-3 py-1.5 border-b border-gray-200 bg-gray-50">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                    {STAGE_LABELS[stage]} · {rows.length} stations
                  </div>
                </div>
                <table className="w-full">
                  <tbody>
                    {rows.map((st) => {
                      const r = st.readerId ? readers.find((re) => re.id === st.readerId) : null;
                      return (
                        <tr key={st.id} className="border-b border-gray-100 hover:bg-gray-50/60">
                          <td className="px-3 py-2 w-16"><StationChip stationId={st.id} size="sm" /></td>
                          <td className="px-3 py-2 text-[11px]">{st.label}</td>
                          <td className="px-3 py-2"><ReaderStatusDot reader={r ?? null} size="sm" /></td>
                          {!isDrawer && (
                            <td className="px-3 py-2 text-[10px] text-gray-500">
                              {st.expectedDefaultOperator ? operatorNameFor(st.expectedDefaultOperator) : "—"}
                            </td>
                          )}
                          <td className="px-3 py-2 text-right">
                            {st.isGate && <Pill t="red">GATE</Pill>}
                            {st.isExternal && <Pill t="blue">EXT</Pill>}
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
      )}

      {section === "gates" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Weigh gate rules" description="Which weigh stations are mandatory before advancing" />
          <NotWiredNote />
          <SettingRow label="W1 (initial weigh)" description="Triggers Estimated → Actual. Required before BNH ops.">
            <Toggle value={w1Required} onChange={() => { setW1Required(!w1Required); toast.show("Preview only — gate rules aren't saved until the RFID backend is live", "info"); }} />
          </SettingRow>
          <SettingRow label="W2 (pre-setting weigh)" description="Required before Setting ops. Drag from BNH → QBD blocks without it.">
            <Toggle value={w2Required} onChange={() => { setW2Required(!w2Required); toast.show("Preview only — gate rules aren't saved until the RFID backend is live", "info"); }} />
          </SettingRow>
          <SettingRow label="W3 (final weigh)" description="Optional final check at QC">
            <Toggle value={w3Required} onChange={() => { setW3Required(!w3Required); toast.show("Preview only — gate rules aren't saved until the RFID backend is live", "info"); }} />
          </SettingRow>
          <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800 mt-2">
            <div className="font-semibold mb-0.5">How drag-drop gates work</div>
            <div className="text-[10px]">
              Dragging a job card between lanes triggers a gate check. If the target lane requires a weigh
              that hasn&apos;t happened yet, the drop is rejected and the gate panel auto-opens to capture the weigh.
            </div>
          </div>
        </div>
      )}

      {section === "auto-advance" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Auto-advance threshold" description="When the next station sees a tag within X minutes, auto-advance the workflow" />
          <NotWiredNote />
          <SettingRow label="Enable auto-advance" description="RFID ENTER at next station auto-closes the current op">
            <Toggle value={autoAdvanceEnabled} onChange={() => setAutoAdvanceEnabled(!autoAdvanceEnabled)} />
          </SettingRow>
          <SettingRow label="Window (minutes)" description="Max time between EXIT and next-station ENTER">
            <NumberField
              kind="plain"
              decimals={0}
              value={autoAdvanceMinutes}
              onChange={(v) => setAutoAdvanceMinutes(v ?? 0)}
              className="w-14 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
            />
          </SettingRow>
        </div>
      )}

      {section === "anomaly" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Anomaly thresholds" description="When to fire notifications for tag loss or weight divergence" />
          <NotWiredNote />
          <SettingRow label="Tag not seen window (minutes)" description="Alert if piece/batch hasn't been scanned at any station in this window">
            <NumberField
              kind="plain"
              decimals={0}
              value={anomalyMinutes}
              onChange={(v) => setAnomalyMinutes(v ?? 0)}
              className="w-14 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
            />
          </SettingRow>
          <SettingRow label="Weight mismatch (% delta)" description="Alert when W1 and W2 diverge by more than this percentage">
            <NumberField
              kind="percent"
              decimals={0}
              value={weightMismatchPct}
              onChange={(v) => setWeightMismatchPct(v ?? 0)}
              className="w-14 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
            />
          </SettingRow>
        </div>
      )}

      {section === "lifecycle" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Tag lifecycle" description="Provision → bind → use → unbind → recycle" />
          <div className="rounded border border-gray-200 p-3 bg-white">
            <ol className="list-decimal list-inside space-y-2 text-[11px] text-gray-700">
              <li><span className="font-semibold">Provision</span> — encode EPC (piece:uuid or batch:uuid), print QR with same ID</li>
              <li><span className="font-semibold">Bind</span> — POST /rfid/bind {`{tag_id, owner_type, owner_id, is_on_metal}`}</li>
              <li><span className="font-semibold">Use</span> — reader publishes ENTER/EXIT → creates/updates step_executions</li>
              <li><span className="font-semibold">Unbind</span> — on shipping or unitization (batch → pieces)</li>
              <li><span className="font-semibold">Recycle</span> — tags where possible; keep tag history for audit</li>
            </ol>
            <div className="text-[10px] text-amber-700 mt-3 pt-2 border-t border-gray-100">
              ⭐ Jan Tarnovsky to review and comment on this lifecycle during the 6-week Antwerp window.
            </div>
          </div>
        </div>
      )}

      {section === "external" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-3xl")}>
          <SectionHeader title="External stations" description="B3e · ST2e · ST3e — third-party workshops with own readers" />
          <div className="rounded border border-gray-200 overflow-hidden">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-[9px] uppercase text-gray-400 tracking-wider">
                  <th className="px-3 py-2 text-left">Station</th>
                  <th className="px-3 py-2 text-left">Workshop</th>
                  {!isDrawer && <th className="px-3 py-2 text-left">Reader model</th>}
                  {!isDrawer && <th className="px-3 py-2 text-left">Transport</th>}
                  <th className="px-3 py-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {stations.filter((s) => s.isExternal).map((st) => {
                  const r = st.readerId ? readers.find((re) => re.id === st.readerId) : null;
                  return (
                    <tr key={st.id} className="border-b border-gray-100 hover:bg-gray-50/60">
                      <td className="px-3 py-2"><StationChip stationId={st.id} size="sm" /></td>
                      <td className="px-3 py-2">{st.label}</td>
                      {!isDrawer && <td className="px-3 py-2 text-[10px] font-mono text-gray-500">{r?.model ?? "—"}</td>}
                      {!isDrawer && <td className="px-3 py-2 uppercase text-[10px] text-gray-500">{r?.transport ?? "—"}</td>}
                      <td className="px-3 py-2">
                        <ReaderStatusDot reader={r ?? null} showLabel size="sm" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === "operators" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-3xl")}>
          <SectionHeader title="Operator NFC cards" description="Office access cards → ASSIGNEES mapping for sign-offs" />
          <div className="rounded border border-gray-200 overflow-hidden">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-[9px] uppercase text-gray-400 tracking-wider">
                  {!isDrawer && <th className="px-3 py-2 text-left">Card UID</th>}
                  <th className="px-3 py-2 text-left">Operator</th>
                  <th className="px-3 py-2 text-left">Label</th>
                  {!isDrawer && <th className="px-3 py-2 text-left">Permitted stations</th>}
                  <th className="px-3 py-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {operatorCards.map((c) => (
                  <tr key={c.id} className="border-b border-gray-100 hover:bg-gray-50/60">
                    {!isDrawer && <td className="px-3 py-2 font-mono text-[10px]">{c.id}</td>}
                    <td className="px-3 py-2 font-medium">{operatorNameFor(c.issuedTo)}</td>
                    <td className="px-3 py-2 text-[10px] text-gray-500">{c.label}</td>
                    {!isDrawer && (
                      <td className="px-3 py-2 text-[10px] text-gray-500">
                        {c.permittedStations === "*" ? "All stations" : `${c.permittedStations.length} stations`}
                      </td>
                    )}
                    <td className="px-3 py-2">
                      <Pill t={c.status === "active" ? "green" : c.status === "lost" ? "red" : "gray"}>{c.status}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );

  /* ── Drawer mode: sticky horizontal tab strip + scrollable content ── */
  if (isDrawer) {
    return (
      <div className="flex flex-col h-full">
        <div className="border-b border-gray-200 bg-gray-50 shrink-0 overflow-x-auto">
          <div className="flex gap-0.5 px-2 py-1.5 min-w-max">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                onClick={() => setSection(s.id)}
                className={`px-2.5 py-1 text-[10px] font-medium rounded transition-colors whitespace-nowrap ${
                  section === s.id
                    ? "bg-white text-gray-900 border border-gray-200 shadow-sm"
                    : "text-gray-500 hover:bg-white hover:text-gray-700"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">{content}</div>
      </div>
    );
  }

  /* ── Page mode: 224px left rail + content ── */
  return (
    <div className="flex h-full">
      <div className="w-56 border-r border-gray-200 bg-gray-50 p-2 shrink-0">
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
      </div>

      <div className="flex-1 overflow-y-auto">{content}</div>
    </div>
  );
}

/* Honest note for the config sub-sections: the readers aren't wired to these
   knobs yet, so a toggle here must never read as a live floor change (a weigh
   gate is a QC control going on-site — this is a safety-of-truth banner, not a
   nicety). Read-only registry sub-sections (stations / external / operators)
   show real data and deliberately do NOT carry this note. */
function NotWiredNote() {
  return (
    <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-800">
      <div className="font-semibold mb-0.5">Not connected to the readers yet</div>
      <div className="text-[10px] leading-relaxed">
        These rules are a preview. Changes here are{" "}
        <span className="font-semibold">not saved</span> and do not change how the on-floor gates or
        readers behave — the stations use their built-in defaults until the RFID backend goes live.
        Don&apos;t rely on a toggle here to arm or disarm a weigh gate on the floor.
      </div>
    </div>
  );
}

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
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between py-2.5 border-b border-gray-100 last:border-b-0">
      <div className="flex-1 min-w-0 pr-4">
        <div className="text-[12px] font-medium text-gray-700">{label}</div>
        {description && <div className="text-[10px] text-gray-400 mt-0.5">{description}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
