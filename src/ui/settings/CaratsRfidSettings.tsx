"use client";

/* ═══ Carats RFID Settings — weigh modes, scales, Tag Reader config ═══

   Renders in two modes (controlled by `mode` prop):
   - "page"   — full-width panel inside Settings page, 224px left rail nav
   - "drawer" — 420px right slide-in, sticky horizontal tab strip across top

   Sub-sections:
   - Weigh defaults (bowl-tare primary, precision, preset tare, re-tare reminder)
   - Tag Reader config (station, tolerance, scan duration)
   - Scales (model, calibration, status)
   - Tag types (Xerafy, Dogbone)
   - Label defaults (Compact vs Full, QR payload version)
   - Device calibration log
*/

import { useState } from "react";
import { Toggle, Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { NumberField } from "@/ui/shared/NumberField";
import { scales, formatGrams } from "@/data/rfid";
import { stations } from "@/data/stations";

type RfidSection =
  | "weigh-defaults"
  | "tag-reader"
  | "scales"
  | "tag-types"
  | "label-defaults"
  | "calibration";

const SECTIONS: Array<{ id: RfidSection; label: string; desc: string }> = [
  { id: "weigh-defaults", label: "Weigh defaults", desc: "Bowl-tare primary, precision, preset tare" },
  { id: "tag-reader", label: "Tag Reader", desc: "Station config + scan tolerance" },
  { id: "scales", label: "Scales", desc: "Sartorius / A&D / Ohaus / Kern" },
  { id: "tag-types", label: "Tag types", desc: "Xerafy (on-metal) + Dogbone (paper)" },
  { id: "label-defaults", label: "Label defaults", desc: "Compact vs Full + QR payload" },
  { id: "calibration", label: "Calibration log", desc: "Last / next due per scale" },
];

type CaratsRfidSettingsProps = {
  /** Layout mode. "page" uses the 224px left rail; "drawer" uses a sticky
      horizontal tab strip. Defaults to "page" for backward compatibility. */
  mode?: "page" | "drawer";
};

export function CaratsRfidSettings({ mode = "page" }: CaratsRfidSettingsProps) {
  const toast = useToast();
  const [section, setSection] = useState<RfidSection>("weigh-defaults");

  /* Toggle states (persisted to localStorage in a real build) */
  const [bowlTarePrimary, setBowlTarePrimary] = useState(true);
  const [caratPrecision, setCaratPrecision] = useState<2 | 3>(3);
  const [presetTareEnabled, setPresetTareEnabled] = useState(false);
  const [retareReminder, setRetareReminder] = useState(true);
  const [retareMinutes, setRetareMinutes] = useState(60);
  const [tagReaderStationId, setTagReaderStationId] = useState("CARATS-BOX-01");
  const [minTagsForComplete, setMinTagsForComplete] = useState(1);
  const [scanDurationLimit, setScanDurationLimit] = useState(1500);
  const [defaultLabelMode, setDefaultLabelMode] = useState<"compact" | "full">("compact");

  const caratsScales = scales.filter((s) =>
    ["SCALE-BOX-BR-01", "SCALE-BOX-GD-01"].includes(s.id),
  );
  const caratsStations = stations.filter((s) => s.stage === "CARATS");

  const isDrawer = mode === "drawer";

  /* Mount-time timestamp for the calibration overdue check. Captured via
     a useState lazy initializer so it's called once when the component
     first renders, not on every render. Keeps the JSX render path pure
     per react-hooks/purity. */
  const [nowMs] = useState(() => Date.now());

  const content = (
    <div className={isDrawer ? "p-3" : "p-4"}>
      {section === "weigh-defaults" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Weighing defaults" description="Primary method and precision for all Carats weighings" />
          <SettingRow label="Bowl-tare as primary method" description="Recommended for Carats — bowl tared, bag placed inside, stored tare subtracted">
            <Toggle value={bowlTarePrimary} onChange={() => { setBowlTarePrimary(!bowlTarePrimary); toast.show("Default updated", "success"); }} />
          </SettingRow>
          <SettingRow label="Carat precision" description="Display decimals (storage is always 3+)">
            <div className="flex gap-1">
              {([2, 3] as const).map((n) => (
                <button
                  key={n}
                  onClick={() => { setCaratPrecision(n); toast.show(`Precision set to ${n} decimals`, "success"); }}
                  className={`px-3 py-1 text-[11px] rounded border font-medium ${
                    caratPrecision === n ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                  }`}
                >
                  {n} decimals
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow label="Preset numeric tare (scale-side)" description="Push stored tare to Sartorius. Falls back to UI-calculated NET if unreliable.">
            <Toggle value={presetTareEnabled} onChange={() => { setPresetTareEnabled(!presetTareEnabled); toast.show("Preset tare toggled", "success"); }} />
          </SettingRow>
          <SettingRow label="Re-tare reminder" description="Prompt to re-capture tare after X minutes idle">
            <div className="flex items-center gap-2">
              <Toggle value={retareReminder} onChange={() => setRetareReminder(!retareReminder)} />
              {retareReminder && (
                <NumberField
                  kind="plain"
                  decimals={0}
                  value={retareMinutes}
                  onChange={(v) => setRetareMinutes(v ?? 0)}
                  className="w-14 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
                />
              )}
              {retareReminder && <span className="text-[10px] text-gray-500">minutes</span>}
            </div>
          </SettingRow>
        </div>
      )}

      {section === "tag-reader" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Tag Reader configuration" description="Station-level settings for inventory verification" />
          <SettingRow label="Primary Tag Reader station" description="Station used for parcel verification by default">
            <select
              value={tagReaderStationId}
              onChange={(e) => setTagReaderStationId(e.target.value)}
              className="px-2 py-1 text-[11px] border border-gray-200 rounded bg-white"
            >
              {caratsStations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} · {s.label}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow label="Minimum tags for scan to complete" description="Scan considered complete after this many tags detected">
            <NumberField
              kind="plain"
              decimals={0}
              value={minTagsForComplete}
              onChange={(v) => setMinTagsForComplete(v ?? 1)}
              className="w-16 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
            />
          </SettingRow>
          <SettingRow label="Scan duration limit (ms)" description="Reader timeout if no additional tags found">
            <NumberField
              kind="plain"
              decimals={0}
              value={scanDurationLimit}
              onChange={(v) => setScanDurationLimit(v ?? 0)}
              className="w-20 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
            />
          </SettingRow>
        </div>
      )}

      {section === "scales" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-3xl")}>
          <SectionHeader title="Scales" description="Sartorius / A&D / Ohaus / Kern hardware assigned to Carats stations" />
          <div className="rounded border border-gray-200 overflow-hidden">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-[9px] uppercase text-gray-400 tracking-wider">
                  <th className="px-3 py-2 text-left">Scale ID</th>
                  <th className="px-3 py-2 text-left">Model</th>
                  {!isDrawer && <th className="px-3 py-2 text-left">Precision</th>}
                  {!isDrawer && <th className="px-3 py-2 text-left">Preset tare</th>}
                  {!isDrawer && <th className="px-3 py-2 text-left">Transport</th>}
                  <th className="px-3 py-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {caratsScales.map((s) => (
                  <tr key={s.id} className="border-b border-gray-100 hover:bg-gray-50/60">
                    <td className="px-3 py-2 font-mono text-[10px]">{s.id}</td>
                    <td className="px-3 py-2">{s.model}</td>
                    {!isDrawer && <td className="px-3 py-2 tabular-nums">{formatGrams(s.precision)}</td>}
                    {!isDrawer && <td className="px-3 py-2">{s.presetTareSupported ? "Yes" : "No"}</td>}
                    {!isDrawer && <td className="px-3 py-2 uppercase text-[10px] text-gray-500">{s.transport}</td>}
                    <td className="px-3 py-2">
                      <Pill t={s.status === "online" ? "green" : s.status === "needs_calibration" ? "orange" : "red"}>
                        {s.status === "needs_calibration" ? "Needs cal." : s.status}
                      </Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === "tag-types" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Tag types" description="Physical tag hardware used in the Carats workflow" />
          <div className="rounded border border-gray-200 p-3 bg-white">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12px] font-semibold text-gray-900">Xerafy Pico-On</div>
                <div className="text-[10px] text-gray-500 mt-0.5">On-metal mini hard tag · for jewelry pieces</div>
              </div>
              <Pill t="green">Active</Pill>
            </div>
            <div className="text-[10px] text-gray-400 mt-2">Usage: Jewels pieces, batch containers. Not used by Carats parcels.</div>
          </div>
          <div className="rounded border border-gray-200 p-3 bg-white">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12px] font-semibold text-gray-900">Dogbone-M730</div>
                <div className="text-[10px] text-gray-500 mt-0.5">UHF paper label · ETSI 865-868 MHz</div>
              </div>
              <Pill t="green">Active</Pill>
            </div>
            <div className="text-[10px] text-gray-400 mt-2">Usage: All Carats parcel bags. Printed on Zebra ZD621R.</div>
          </div>
        </div>
      )}

      {section === "label-defaults" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Label defaults" description="Default print mode and QR payload version" />
          <SettingRow label="Default label mode" description="Compact for small bags, Full for larger/shipping">
            <div className="flex gap-1">
              {(["compact", "full"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => { setDefaultLabelMode(m); toast.show(`Default label mode: ${m}`, "success"); }}
                  className={`px-3 py-1 text-[11px] rounded border font-medium capitalize ${
                    defaultLabelMode === m ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow label="QR payload version" description="Backward-compat marker — increment when fields change">
            <span className="px-2 py-1 text-[11px] font-mono bg-gray-100 rounded">v1</span>
          </SettingRow>
          <div className="rounded border border-gray-200 bg-gray-50 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-500 mb-1">QR payload fields</div>
            <div className="text-[11px] text-gray-600 font-mono break-words">
              type · parcelId · subparcelId · locationId · tareId · tareValue · labelVersion
            </div>
          </div>
        </div>
      )}

      {section === "calibration" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-3xl")}>
          <SectionHeader title="Calibration log" description="Last calibration + next due date per scale" />
          <div className="rounded border border-gray-200 overflow-hidden">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-[9px] uppercase text-gray-400 tracking-wider">
                  <th className="px-3 py-2 text-left">Scale</th>
                  {!isDrawer && <th className="px-3 py-2 text-left">Model</th>}
                  <th className="px-3 py-2 text-left">Last</th>
                  <th className="px-3 py-2 text-left">Next due</th>
                  <th className="px-3 py-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {scales.map((s) => {
                  const last = s.lastCalibrationAt ? new Date(s.lastCalibrationAt).toLocaleDateString() : "—";
                  const nextDue = s.nextCalibrationDueAt ? new Date(s.nextCalibrationDueAt) : null;
                  const overdue = nextDue ? nextDue.getTime() < nowMs : false;
                  return (
                    <tr key={s.id} className="border-b border-gray-100 hover:bg-gray-50/60">
                      <td className="px-3 py-2 font-mono text-[10px]">{s.id}</td>
                      {!isDrawer && <td className="px-3 py-2">{s.model}</td>}
                      <td className="px-3 py-2 tabular-nums">{last}</td>
                      <td className="px-3 py-2 tabular-nums">
                        {nextDue?.toLocaleDateString() ?? "—"}
                        {overdue && <span className="ml-1 text-red-600 font-semibold">!</span>}
                      </td>
                      <td className="px-3 py-2">
                        <Pill t={s.status === "online" ? "green" : s.status === "needs_calibration" ? "orange" : "red"}>
                          {s.status === "needs_calibration" ? "Cal." : s.status}
                        </Pill>
                      </td>
                    </tr>
                  );
                })}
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
      {/* Left: section nav */}
      <div className="w-56 border-r border-gray-200 bg-gray-50 p-2 shrink-0">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            className={`w-full text-left px-2 py-1.5 rounded mb-0.5 ${
              section === s.id
                ? "bg-white border border-gray-200 shadow-sm"
                : "hover:bg-white"
            }`}
          >
            <div className={`text-[11px] font-semibold ${section === s.id ? "text-gray-900" : "text-gray-700"}`}>
              {s.label}
            </div>
            <div className="text-[10px] text-gray-400 mt-0.5">{s.desc}</div>
          </button>
        ))}
      </div>

      {/* Right: section content */}
      <div className="flex-1 overflow-y-auto">{content}</div>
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
