"use client";

/* ═══ SampleRetailCo RFID Settings ═══
   Station config, receiving rules, stock count schedule, walk-in integration.

   Renders in two modes (controlled by `mode` prop):
   - "page"   — full-width panel inside Settings page, 224px left rail nav
   - "drawer" — 420px right slide-in, sticky horizontal tab strip across top
   The section content is identical between modes. */

import { useState } from "react";
import { Toggle, Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { NumberField } from "@/ui/shared/NumberField";
import { stations } from "@/data/stations";
import { readers, scales, operatorCards, operatorNameFor } from "@/data/rfid";
import { ReaderStatusDot } from "@/ui/shared/ReaderStatusDot";

type RfidSection =
  | "station"
  | "receiving"
  | "stock-count"
  | "walk-in"
  | "operators";

const SECTIONS: Array<{ id: RfidSection; label: string; desc: string }> = [
  { id: "station", label: "Paris station", desc: "GD-BOX-01 configuration" },
  { id: "receiving", label: "Receiving rules", desc: "Auto-verify, tolerance, fallbacks" },
  { id: "stock-count", label: "Stock count", desc: "Reminder frequency + thresholds" },
  { id: "walk-in", label: "Walk-in integration", desc: "What opens on scan resolution" },
  { id: "operators", label: "Paris operators", desc: "Laurent + Charles Ziegler cards" },
];

type GdRfidSettingsProps = {
  /** Layout mode. "page" uses the 224px left rail; "drawer" uses a sticky
      horizontal tab strip. Defaults to "page" for backward compatibility. */
  mode?: "page" | "drawer";
};

export function GdRfidSettings({ mode = "page" }: GdRfidSettingsProps) {
  const toast = useToast();
  const [section, setSection] = useState<RfidSection>("station");
  const [autoVerifyOnArrival, setAutoVerifyOnArrival] = useState(true);
  const [missingTolerance, setMissingTolerance] = useState(0);
  const [stockCountReminder, setStockCountReminder] = useState<"weekly" | "monthly" | "manual">("monthly");
  const [walkinOpensStoneDetail, setWalkinOpensStoneDetail] = useState(true);
  const [walkinOpensClientHistory, setWalkinOpensClientHistory] = useState(true);

  const parisStation = stations.find((s) => s.id === "GD-BOX-01");
  const parisReader = parisStation?.readerId ? readers.find((r) => r.id === parisStation.readerId) : null;
  const parisScale = parisStation?.scaleId ? scales.find((s) => s.id === parisStation.scaleId) : null;
  const parisOperators = operatorCards.filter((c) =>
    c.permittedStations === "*" || (Array.isArray(c.permittedStations) && c.permittedStations.includes("GD-BOX-01")),
  );

  const isDrawer = mode === "drawer";

  const content = (
    <div className={isDrawer ? "p-3" : "p-4"}>
      {section === "station" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Paris station" description="GD-BOX-01 at Rue Cadet" />
          <div className="rounded border border-gray-200 p-3 bg-white">
            <div className="grid grid-cols-2 gap-3 text-[11px]">
              <div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">Station ID</div>
                <div className="font-mono text-gray-700 mt-0.5">GD-BOX-01</div>
              </div>
              <div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">Location</div>
                <div className="text-gray-700 mt-0.5">{parisStation?.location ?? "—"}</div>
              </div>
              <div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">Reader</div>
                <div className="text-gray-700 mt-0.5">
                  {parisReader?.model ?? "—"}
                  <span className="ml-2">
                    <ReaderStatusDot reader={parisReader ?? null} showLabel size="sm" />
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">Scale</div>
                <div className="text-gray-700 mt-0.5">{parisScale?.model ?? "None"}</div>
              </div>
              <div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">Transport</div>
                <div className="text-gray-700 mt-0.5">{parisReader?.transport ?? "—"}</div>
              </div>
              <div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-gray-400">Status</div>
                <div className="text-gray-700 mt-0.5">{parisStation?.mode ?? "—"}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {section === "receiving" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Receiving rules" description="How shipments from Antwerp are verified on arrival" />
          <NotWiredNote />
          <SettingRow label="Auto-verify on arrival" description="Automatically open the Tag Reader drawer when a shipment arrives">
            <Toggle value={autoVerifyOnArrival} onChange={() => { setAutoVerifyOnArrival(!autoVerifyOnArrival); toast.show("Preview only — RFID rules aren't saved until the backend is live", "info"); }} />
          </SettingRow>
          <SettingRow label="Missing bag tolerance" description="Max missing bags before verification fails (0 = strict)">
            <NumberField
              kind="plain"
              decimals={0}
              value={missingTolerance}
              onChange={(v) => setMissingTolerance(v ?? 0)}
              className="w-14 px-2 py-1 text-[11px] border border-gray-200 rounded tabular-nums"
            />
          </SettingRow>
        </div>
      )}

      {section === "stock-count" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Stock count schedule" description="Automated reminder for physical inventory verification" />
          <NotWiredNote />
          <SettingRow label="Reminder frequency" description="How often Laurent gets a prompt to run the count">
            <div className="flex gap-1">
              {(["weekly", "monthly", "manual"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setStockCountReminder(v)}
                  className={`px-3 py-1 text-[11px] rounded border font-medium capitalize ${
                    stockCountReminder === v ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </SettingRow>
        </div>
      )}

      {section === "walk-in" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-2xl")}>
          <SectionHeader title="Walk-in integration" description="What happens when Laurent scans a bag for a walk-in customer" />
          <NotWiredNote />
          <SettingRow label="Open stone / jewel detail" description="Show the item's spec, pricing, provenance immediately">
            <Toggle value={walkinOpensStoneDetail} onChange={() => setWalkinOpensStoneDetail(!walkinOpensStoneDetail)} />
          </SettingRow>
          <SettingRow label="Check for prior client history" description="If this bag was sold before, surface the original customer record">
            <Toggle value={walkinOpensClientHistory} onChange={() => setWalkinOpensClientHistory(!walkinOpensClientHistory)} />
          </SettingRow>
        </div>
      )}

      {section === "operators" && (
        <div className={"space-y-3 " + (isDrawer ? "" : "max-w-3xl")}>
          <SectionHeader title="Paris operators" description="NFC cards authorized for GD-BOX-01" />
          <div className="rounded border border-gray-200 overflow-hidden">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-[9px] uppercase text-gray-400 tracking-wider">
                  <th className="px-3 py-2 text-left">Operator</th>
                  {!isDrawer && <th className="px-3 py-2 text-left">Card UID</th>}
                  <th className="px-3 py-2 text-left">Label</th>
                  {!isDrawer && <th className="px-3 py-2 text-left">Scope</th>}
                  <th className="px-3 py-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {parisOperators.map((c) => (
                  <tr key={c.id} className="border-b border-gray-100 hover:bg-gray-50/60">
                    <td className="px-3 py-2 font-medium">{operatorNameFor(c.issuedTo)}</td>
                    {!isDrawer && <td className="px-3 py-2 font-mono text-[10px]">{c.id}</td>}
                    <td className="px-3 py-2 text-[10px] text-gray-500">{c.label}</td>
                    {!isDrawer && (
                      <td className="px-3 py-2 text-[10px] text-gray-500">
                        {c.permittedStations === "*" ? "All stations" : "Paris only"}
                      </td>
                    )}
                    <td className="px-3 py-2">
                      <Pill t={c.status === "active" ? "green" : "gray"}>{c.status}</Pill>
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

/* Honest note for the config sub-sections: the Paris reader isn't wired to
   these knobs yet, so a toggle here must never read as a saved, live change.
   Read-only registry sub-sections (station / operators) show real data and
   deliberately do NOT carry this note. */
function NotWiredNote() {
  return (
    <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-800">
      <div className="font-semibold mb-0.5">Not connected to the reader yet</div>
      <div className="text-[10px] leading-relaxed">
        These rules are a preview. Changes here are{" "}
        <span className="font-semibold">not saved</span> and do not change how the Paris reader or
        walk-in flow behaves until the RFID backend goes live.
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
