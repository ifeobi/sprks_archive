"use client";

/* RFID → Read points — the one place you manage where scanning happens.
 *
 * One screen, three closely-coupled sections read top to bottom the way
 * you actually work:
 *
 *   1. Waiting to be assigned  — the adoption queue, pinned on top.
 *      A new gadget that handshaked in but isn't on a read point yet
 *      is the most urgent thing, so it leads.
 *   2. Read points             — every post where scanning happens,
 *      each row showing the hardware actually on it (the adopted
 *      devices, inline — the single source of truth).
 *   3. Hardware fleet          — adopted / offline / retired devices
 *      for management (retire, status).
 *
 * Configuration that's NOT about physical placement (Operators, Tags,
 * Printers, Labels, Thresholds, Simulator, Walkthrough) lives on the
 * Tags & Operators / Hardware & Rules entries — see
 * briefs/rfid-ops-settings-split.md.
 */

import { useEffect, useMemo, useState } from "react";
import { StationsTab } from "./StationsTab";
import { DevicesTab } from "./DevicesTab";
import {
  fetchRfidDevices,
  subscribeToRfidDevices,
  type RfidDevice,
} from "@/lib/supabase/rfidRepo";

function SectionBand({
  title,
  subtitle,
  first,
}: {
  title: string;
  subtitle: string;
  first?: boolean;
}) {
  return (
    <div
      className={
        "px-6 pt-5 pb-2" + (first ? "" : " border-t border-gray-200 mt-2")
      }
    >
      <div className="text-[13px] font-semibold text-gray-900">{title}</div>
      <div className="text-[11px] text-gray-500 mt-0.5">{subtitle}</div>
    </div>
  );
}

export function RfidReadPointsTab() {
  /* One fetch + realtime subscription for the whole screen. The map is
     read by the read-point list (inline device chips); the two
     DevicesTab views keep their own copy for adopt/retire actions and
     stay in sync via the same realtime channel. */
  const [devices, setDevices] = useState<RfidDevice[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const rows = await fetchRfidDevices();
        if (!cancelled) setDevices(rows);
      } catch (err) {
        if (!cancelled) console.warn("[rfid-readpoints] device fetch failed", err);
      }
    };
    load();
    const unsub = subscribeToRfidDevices(load);
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const devicesByStation = useMemo(() => {
    const m = new Map<string, RfidDevice[]>();
    for (const d of devices) {
      if (!d.assignedStationId) continue;
      const list = m.get(d.assignedStationId) ?? [];
      list.push(d);
      m.set(d.assignedStationId, list);
    }
    return m;
  }, [devices]);

  const pendingCount = devices.filter((d) => d.status === "pending").length;

  return (
    <div className="h-full overflow-y-auto bg-white">
      <SectionBand
        first
        title={
          pendingCount > 0
            ? `Waiting to be assigned · ${pendingCount}`
            : "Waiting to be assigned"
        }
        subtitle="A gadget that joined the network but isn't on a read point yet. Adopt it to assign it a read point and role."
      />
      <DevicesTab show="queue" />

      <SectionBand
        title="Read points"
        subtitle="Every post where scanning happens — its location, stage, what it is (transactional or a continuous safe), how it talks back, and the hardware actually on it."
      />
      <StationsTab devicesByStation={devicesByStation} />

      <SectionBand
        title="Hardware fleet"
        subtitle="Every adopted device by status. Retire a unit here when it is replaced or decommissioned."
      />
      <DevicesTab show="fleet" />
    </div>
  );
}
