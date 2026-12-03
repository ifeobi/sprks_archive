"use client";

/* ═══════════════════════════════════════════════════════════════════
   Devices tab — RFID hardware adoption + status

   Lives at Settings → Systems → Devices.

   When a Pi powers on for the first time it POSTs to /api/rfid
   { type: "handshake", device: { id, kind, ipAddress, macAddress } }.
   That lands as a row in `rfid_devices` with status='pending'. This
   tab shows pending devices at the top (with a count badge) and the
   adopted devices below, grouped online / offline.

   Adoption: click [Adopt] on a pending row → drawer asks station + role
   + active hours + operator restrictions → on confirm, the device row
   flips to status='online' and starts flowing real events.

   Per the rfid-full-picture brief: this surface inherits canViewOperations.
   No new permission flag.
*/

import { useEffect, useMemo, useState } from "react";
import { Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import {
  fetchRfidDevices,
  adoptDevice,
  retireDevice,
  registerDevice,
  subscribeToRfidDevices,
  type RfidDevice,
  type RfidDeviceKind,
} from "@/lib/supabase/rfidRepo";
import { stations as allStations } from "@/data/stations";
import { getCurrentUser } from "@/data/users";

const KIND_LABEL: Record<RfidDeviceKind, string> = {
  "uhf-reader": "UHF Reader",
  "nfc-reader": "NFC Reader",
  scale: "Scale",
  "label-printer": "Label Printer",
};

function timeAgo(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.floor(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function DevicesTab({
  show = "all",
}: {
  /** Which device groups to render. RFID → Setup splits this:
      "queue" = the adoption queue (pending only), pinned at the top of
      Setup; "fleet" = adopted/retired hardware shown below the read
      points; "all" = every group (default, legacy/standalone). */
  show?: "queue" | "fleet" | "all";
} = {}) {
  const toast = useToast();
  const [devices, setDevices] = useState<RfidDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [adoptOpen, setAdoptOpen] = useState<RfidDevice | null>(null);
  const [retireOpen, setRetireOpen] = useState<RfidDevice | null>(null);
  const showQueue = show === "queue" || show === "all";
  const showFleet = show === "fleet" || show === "all";

  /* Initial load + realtime subscription */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await fetchRfidDevices();
        if (!cancelled) {
          setDevices(rows);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          console.warn("[devices] fetch failed", err);
          setLoading(false);
        }
      }
    })();
    const unsub = subscribeToRfidDevices(async () => {
      try {
        const rows = await fetchRfidDevices();
        if (!cancelled) setDevices(rows);
      } catch (err) {
        console.warn("[devices] realtime refresh failed", err);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const pending = devices.filter((d) => d.status === "pending");
  const online = devices.filter((d) => d.status === "online");
  const offline = devices.filter((d) => d.status === "offline");
  const retired = devices.filter((d) => d.status === "retired");

  const embedded = show !== "all";

  return (
    <div className={embedded ? "" : "h-full overflow-y-auto"}>
      {!embedded && (
        <div className="px-4 py-3 border-b border-gray-200">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-[14px] font-semibold text-gray-800">Devices</h2>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Pi-based RFID readers, NFC modules, scales, and label printers.
                Adopt new devices here when they come online.
              </p>
            </div>
            {devices.length === 0 && !loading && (
              <div className="px-2 py-1 rounded bg-amber-50 border border-amber-200 text-[10px] text-amber-700">
                No hardware connected yet — first Pi handshake will appear here
              </div>
            )}
          </div>
        </div>
      )}

      <div className={embedded ? "px-6 py-3 space-y-6" : "px-4 py-4 space-y-6"}>
        {loading && (
          <div className="text-center text-[11px] text-gray-400 py-8">Loading…</div>
        )}

        {showQueue && !loading && pending.length > 0 && (
          <Section
            title="Pending adoption"
            count={pending.length}
            tone="amber"
            description="New device wants to join. Click Adopt to assign it a read point and role."
          >
            {pending.map((d) => (
              <DeviceRow key={d.id} device={d} onAdopt={() => setAdoptOpen(d)} />
            ))}
          </Section>
        )}

        {showQueue && embedded && !loading && pending.length === 0 && (
          <div className="px-3 py-2 rounded border border-emerald-200 bg-emerald-50 text-[11px] text-emerald-700">
            No devices waiting to be assigned — every adopted reader is on a
            read point below.
          </div>
        )}

        {showFleet && !loading && online.length > 0 && (
          <Section title="Online" count={online.length} tone="green">
            {online.map((d) => (
              <DeviceRow key={d.id} device={d} onRetire={() => setRetireOpen(d)} />
            ))}
          </Section>
        )}

        {showFleet && !loading && offline.length > 0 && (
          <Section title="Offline" count={offline.length} tone="red">
            {offline.map((d) => (
              <DeviceRow key={d.id} device={d} onRetire={() => setRetireOpen(d)} />
            ))}
          </Section>
        )}

        {showFleet && !loading && retired.length > 0 && (
          <Section title="Retired" count={retired.length} tone="gray">
            {retired.map((d) => (
              <DeviceRow key={d.id} device={d} />
            ))}
          </Section>
        )}

        {showFleet && !loading && devices.length === 0 && (
          <div className="text-center py-12 text-[12px] text-gray-500">
            <div className="text-[20px] mb-1">📡</div>
            <div className="font-medium text-gray-700">No devices yet</div>
            <div className="mt-1 text-[11px] text-gray-400">
              When the first Pi-based reader, scale, NFC module, or label
              printer comes online, it appears here for adoption.
            </div>
            <button
              onClick={async () => {
                const id = `sim-pi-${Math.random().toString(36).slice(2, 6)}`;
                try {
                  await registerDevice({
                    id,
                    kind: "uhf-reader",
                    ipAddress: `192.168.1.${Math.floor(Math.random() * 200) + 50}`,
                    macAddress: `b8:27:eb:${Array.from({ length: 3 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, "0")).join(":")}`,
                  });
                  toast.show(`${id} registered — refresh in a sec to see it`, "success");
                } catch (err) {
                  toast.show(`Simulate failed: ${(err as Error).message}`, "error");
                }
              }}
              className="mt-4 px-3 py-1.5 text-[11px] border border-gray-300 text-gray-600 rounded hover:bg-gray-50"
              title="Register a fake pending device so you can test the adoption drawer without real hardware"
            >
              Simulate handshake →
            </button>
          </div>
        )}
      </div>

      {adoptOpen && (
        <AdoptDrawer
          device={adoptOpen}
          onClose={() => setAdoptOpen(null)}
          onAdopted={() => {
            toast.show(`${adoptOpen.id} adopted`, "success");
            setAdoptOpen(null);
          }}
        />
      )}

      {retireOpen && (
        <RetireDrawer
          device={retireOpen}
          onClose={() => setRetireOpen(null)}
          onRetired={() => {
            toast.show(`${retireOpen.id} retired`, "success");
            setRetireOpen(null);
          }}
        />
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   Section header
   ─────────────────────────────────────────────────────────────────── */

function Section({
  title,
  count,
  tone,
  description,
  children,
}: {
  title: string;
  count: number;
  tone: "amber" | "green" | "red" | "gray";
  description?: string;
  children: React.ReactNode;
}) {
  const toneClass =
    tone === "amber"
      ? "bg-amber-50 text-amber-700 border-amber-200"
      : tone === "green"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : tone === "red"
      ? "bg-red-50 text-red-700 border-red-200"
      : "bg-gray-50 text-gray-600 border-gray-200";
  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <h3 className="text-[12px] font-semibold text-gray-700 uppercase tracking-wider">
          {title}
        </h3>
        <span
          className={`inline-flex items-center justify-center min-w-[18px] h-[16px] px-1 rounded-full text-[10px] font-semibold tabular-nums border ${toneClass}`}
        >
          {count}
        </span>
      </div>
      {description && (
        <p className="text-[11px] text-gray-500 mb-2">{description}</p>
      )}
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   Device row
   ─────────────────────────────────────────────────────────────────── */

function DeviceRow({
  device,
  onAdopt,
  onRetire,
}: {
  device: RfidDevice;
  onAdopt?: () => void;
  onRetire?: () => void;
}) {
  const station = device.assignedStationId
    ? allStations.find((s) => s.id === device.assignedStationId)
    : null;
  return (
    <div className="flex items-center gap-3 px-3 py-2 border border-gray-200 rounded bg-white hover:bg-gray-50/60">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] text-gray-700">{device.id}</span>
          <Pill t="gray">{KIND_LABEL[device.kind]}</Pill>
          {device.status === "online" && <Pill t="green">online</Pill>}
          {device.status === "offline" && <Pill t="red">offline</Pill>}
          {device.status === "pending" && <Pill t="orange">pending</Pill>}
          {device.status === "retired" && <Pill t="gray">retired</Pill>}
        </div>
        <div className="text-[10px] text-gray-500 mt-0.5 flex items-center gap-2">
          {station && (
            <span>
              @ {station.id} · {station.label}
            </span>
          )}
          {device.ipAddress && <span>IP {device.ipAddress}</span>}
          {device.macAddress && <span>MAC {device.macAddress.slice(-8)}</span>}
          {device.lastSeenAt && <span>seen {timeAgo(device.lastSeenAt)}</span>}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        {onAdopt && (
          <button
            onClick={onAdopt}
            className="px-2 py-1 text-[10px] bg-gray-900 text-white rounded hover:bg-gray-800"
          >
            Adopt →
          </button>
        )}
        {onRetire && device.status !== "retired" && (
          <button
            onClick={onRetire}
            className="px-2 py-1 text-[10px] border border-gray-300 text-gray-600 rounded hover:border-red-300 hover:text-red-600"
          >
            Retire
          </button>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   Adopt drawer
   ─────────────────────────────────────────────────────────────────── */

function AdoptDrawer({
  device,
  onClose,
  onAdopted,
}: {
  device: RfidDevice;
  onClose: () => void;
  onAdopted: () => void;
}) {
  const user = getCurrentUser();
  const [stationId, setStationId] = useState<string>("");
  const [role, setRole] = useState<string>("");
  const [activeHours, setActiveHours] = useState<"24/7" | "working" | "custom">("24/7");
  const [customStart, setCustomStart] = useState<string>("08:00");
  const [customEnd, setCustomEnd] = useState<string>("19:00");
  const [submitting, setSubmitting] = useState(false);

  const stationOptions = useMemo(() => {
    return allStations
      .filter((s) => !s.isExternal || device.kind === "uhf-reader")
      .map((s) => ({ id: s.id, label: `${s.id} · ${s.label}` }));
  }, [device.kind]);

  async function handleAdopt() {
    if (!stationId) return;
    setSubmitting(true);
    try {
      const start =
        activeHours === "24/7"
          ? null
          : activeHours === "working"
          ? "08:00"
          : customStart;
      const end =
        activeHours === "24/7"
          ? null
          : activeHours === "working"
          ? "19:00"
          : customEnd;
      await adoptDevice({
        id: device.id,
        assignedStationId: stationId,
        assignedRole: role || `${KIND_LABEL[device.kind]} at ${stationId}`,
        activeHoursStart: start,
        activeHoursEnd: end,
        operatorRestrictions: [],
        adoptedBy: user.id ?? "unknown",
      });
      onAdopted();
    } catch (err) {
      console.error("[adopt] failed", err);
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/20" onClick={onClose} />
      <div className="absolute top-0 right-0 bottom-0 w-full sm:w-[420px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl overflow-y-auto">
        <div className="sticky top-0 z-10 bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between">
          <div>
            <div className="text-[13px] font-semibold text-gray-800">Adopt device</div>
            <div className="text-[10px] text-gray-500 mt-0.5 font-mono">{device.id}</div>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700 px-2">
            ✕
          </button>
        </div>

        <div className="px-4 py-4 space-y-4">
          <div className="text-[11px] text-gray-600 leading-relaxed">
            {KIND_LABEL[device.kind]} reported in from{" "}
            {device.ipAddress ?? "an unknown IP"}. Assign it to a station and
            role, then choose when it should be active.
          </div>

          {/* Station */}
          <div>
            <label className="block text-[10px] uppercase tracking-wider text-gray-400 mb-1">
              Which read point does this serve?
            </label>
            <select
              value={stationId}
              onChange={(e) => setStationId(e.target.value)}
              className="w-full px-2 py-1.5 border border-gray-300 rounded text-[12px] bg-white"
            >
              <option value="">— select station —</option>
              {stationOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          {/* Role */}
          <div>
            <label className="block text-[10px] uppercase tracking-wider text-gray-400 mb-1">
              Role
            </label>
            <input
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder={`${KIND_LABEL[device.kind]} at ${stationId || "station"}`}
              className="w-full px-2 py-1.5 border border-gray-300 rounded text-[12px] bg-white"
            />
            <div className="text-[10px] text-gray-400 mt-0.5">
              Free text — e.g. "Primary reader" or "Backup scale"
            </div>
          </div>

          {/* Active hours */}
          <div>
            <label className="block text-[10px] uppercase tracking-wider text-gray-400 mb-1">
              Active hours
            </label>
            <div className="flex gap-1.5">
              {(["24/7", "working", "custom"] as const).map((opt) => (
                <button
                  key={opt}
                  onClick={() => setActiveHours(opt)}
                  className={
                    "px-2 py-1 text-[10px] border rounded " +
                    (activeHours === opt
                      ? "bg-gray-900 text-white border-gray-900"
                      : "bg-white text-gray-600 border-gray-300 hover:border-gray-400")
                  }
                >
                  {opt === "24/7" ? "24/7" : opt === "working" ? "Working hours" : "Custom"}
                </button>
              ))}
            </div>
            {activeHours === "custom" && (
              <div className="flex items-center gap-2 mt-2">
                <input
                  type="time"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="px-2 py-1 border border-gray-300 rounded text-[11px]"
                />
                <span className="text-[10px] text-gray-400">to</span>
                <input
                  type="time"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2 py-1 border border-gray-300 rounded text-[11px]"
                />
              </div>
            )}
            <div className="text-[10px] text-gray-400 mt-1">
              Outside active hours, any read fires an after-hours anomaly.
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
            <button
              onClick={onClose}
              className="flex-1 px-3 py-2 text-[11px] border border-gray-300 text-gray-600 rounded hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={handleAdopt}
              disabled={!stationId || submitting}
              className={
                "flex-1 px-3 py-2 text-[11px] rounded " +
                (!stationId || submitting
                  ? "bg-gray-200 text-gray-400 cursor-not-allowed"
                  : "bg-gray-900 text-white hover:bg-gray-800")
              }
            >
              {submitting ? "Adopting…" : "Confirm adoption"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   Retire drawer
   ─────────────────────────────────────────────────────────────────── */

function RetireDrawer({
  device,
  onClose,
  onRetired,
}: {
  device: RfidDevice;
  onClose: () => void;
  onRetired: () => void;
}) {
  const [reason, setReason] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  async function handleRetire() {
    if (!reason) return;
    setSubmitting(true);
    try {
      await retireDevice({ id: device.id, reason });
      onRetired();
    } catch (err) {
      console.error("[retire] failed", err);
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/20" onClick={onClose} />
      <div className="absolute top-0 right-0 bottom-0 w-full sm:w-[420px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl overflow-y-auto">
        <div className="sticky top-0 z-10 bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between">
          <div>
            <div className="text-[13px] font-semibold text-gray-800">Retire device</div>
            <div className="text-[10px] text-gray-500 mt-0.5 font-mono">{device.id}</div>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700 px-2">
            ✕
          </button>
        </div>

        <div className="px-4 py-4 space-y-4">
          <div className="text-[11px] text-gray-600 leading-relaxed">
            Retiring this device removes it from active service. Its event
            history stays in the audit log. You can re-handshake the same
            device later if needed.
          </div>

          <div>
            <label className="block text-[10px] uppercase tracking-wider text-gray-400 mb-1">
              Reason
            </label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="e.g. Hardware failure, replaced by new unit, decommissioning Antwerp atelier"
              className="w-full px-2 py-1.5 border border-gray-300 rounded text-[12px] bg-white resize-none"
            />
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
            <button
              onClick={onClose}
              className="flex-1 px-3 py-2 text-[11px] border border-gray-300 text-gray-600 rounded hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={handleRetire}
              disabled={!reason || submitting}
              className={
                "flex-1 px-3 py-2 text-[11px] rounded " +
                (!reason || submitting
                  ? "bg-gray-200 text-gray-400 cursor-not-allowed"
                  : "bg-red-600 text-white hover:bg-red-700")
              }
            >
              {submitting ? "Retiring…" : "Confirm retire"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
