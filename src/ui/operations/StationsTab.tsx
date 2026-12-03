"use client";

/* Stations tab — cross-entity fleet view.
 *
 * Single table of every RFID station across BR/OJ/AA/GD, with status dot,
 * filters (entity, status, stage, search), KPI strip, and full CRUD via
 * EditStationDrawer.
 *
 * Backed by `useAllStations()` in src/data/stations.ts — seed + localStorage
 * overlay (overrides + created + soft-deleted).
 *
 * See src/docs/briefs/operations-stations.md.
 */

import { useMemo, useState } from "react";
import { HeaderSearch } from "@/ui/chrome/HeaderToolbar";
import {
  useAllStations,
  STAGE_LABELS,
  STAGE_COLORS,
  stationLiveStatus,
} from "@/data/stations";
import type { Station } from "@/data/rfid";
import {
  stationRole,
  stationFeedbackMode,
  STATION_FEEDBACK_LABEL,
} from "@/data/rfid";
import type { RfidDevice } from "@/lib/supabase/rfidRepo";
import { EditStationDrawer, type EditStationMode } from "./EditStationDrawer";
import { useOperations } from "@/lib/supabase/useOperations";

type EntityFilter = "ALL" | Station["entity"];
type StatusFilter = "all" | "online" | "degraded" | "offline" | "parked";

const ENTITY_COLOR: Record<Station["entity"], { bg: string; text: string; border: string }> = {
  BR: { bg: "#ECFDF5", text: "#047857", border: "#A7F3D0" },
  OJ: { bg: "#EFF6FF", text: "#1d4ed8", border: "#BFDBFE" },
  AA: { bg: "#F5F3FF", text: "#6d28d9", border: "#DDD6FE" },
  AJ: { bg: "#FDF2F8", text: "#be185d", border: "#FBCFE8" },
  GD: { bg: "#FFF7ED", text: "#c2410c", border: "#FED7AA" },
};

const HOUR_MS = 60 * 60 * 1000;

/* Station status comes from the shared canonical helper so this table
   and the RFID Flow KPI strip never report different "online" counts. */
const statusOf = stationLiveStatus;

/* Status visuals — pulsing for degraded + offline (per Ben's call,
 * 2026-05-02). Online stays calm-solid (good is quiet); parked stays
 * solid gray (intentional off, not an alert). Critical statuses
 * (offline) get a halo via animate-ping; degraded uses a slower
 * opacity pulse via animate-pulse. */
const STATUS_DOT_BG: Record<ReturnType<typeof statusOf>, string> = {
  online: "bg-emerald-500",
  degraded: "bg-amber-400",
  offline: "bg-red-500",
  parked: "bg-gray-300",
};

/** Returns true when the status warrants attention (renders a halo). */
function statusIsAlert(s: ReturnType<typeof statusOf>): boolean {
  return s === "offline";
}

/** Slow opacity pulse — for degraded ("watch this"). */
function statusPulses(s: ReturnType<typeof statusOf>): boolean {
  return s === "degraded";
}

/** Faint row tint when something needs attention — so the table tells
 * the story at a glance, not just the dot. */
const STATUS_ROW_TINT: Record<ReturnType<typeof statusOf>, string> = {
  online: "",
  degraded: "bg-amber-50/30",
  offline: "bg-red-50/40",
  parked: "",
};

const STATUS_LABEL: Record<ReturnType<typeof statusOf>, string> = {
  online: "Online",
  degraded: "Degraded — slow heartbeat",
  offline: "Offline — fix this",
  parked: "Parked",
};

function StatusDot({ status }: { status: ReturnType<typeof statusOf> }) {
  const bg = STATUS_DOT_BG[status];
  const isAlert = statusIsAlert(status);
  const pulses = statusPulses(status);
  return (
    <span className="relative inline-flex w-2 h-2" title={STATUS_LABEL[status]}>
      {isAlert && (
        <span
          className={`absolute inline-flex h-full w-full rounded-full ${bg} opacity-75 animate-ping`}
          aria-hidden="true"
        />
      )}
      <span
        className={`relative inline-flex w-2 h-2 rounded-full ${bg} ${pulses ? "animate-pulse" : ""}`}
      />
    </span>
  );
}

function formatRelative(iso: string | null): string {
  if (!iso) return "never";
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 0) return "in the future";
  if (ms < 60_000) return `${Math.round(ms / 1000)}s ago`;
  if (ms < HOUR_MS) return `${Math.round(ms / 60_000)}m ago`;
  if (ms < HOUR_MS * 24) return `${Math.round(ms / HOUR_MS)}h ago`;
  return `${Math.round(ms / (HOUR_MS * 24))}d ago`;
}

const ENTITY_ORDER: Record<Station["entity"], number> = {
  BR: 0,
  OJ: 1,
  AA: 2,
  AJ: 3,
  GD: 4,
};

const STAGE_ORDER: Record<Station["stage"], number> = {
  CARATS: 0,
  DSG: 1,
  PRT: 2,
  TRB: 3,
  CAS: 4,
  BNH: 5,
  QC: 6,
  SHOP: 7,
  OFFICE: 8,
};

export function StationsTab({
  devicesByStation,
}: {
  /** Adopted devices keyed by the read point they serve. Passed by
      RFID → Setup so each read-point row shows the hardware actually
      on it (the single source — RFID restructure 2026-05-18). When
      absent (legacy/standalone) rows just show the seed hardware. */
  devicesByStation?: Map<string, RfidDevice[]>;
} = {}) {
  const seedAll = useAllStations();
  /* Live Supabase data, courtesy of useOperations(). When live rows
     exist for a station id, prefer them over the seed (the bootstrap
     pushes seeds with their original id, so this overlay is by id).
     Seed shape and Supabase shape both carry the full Station record
     under `data` — we read from `row.data ?? row` so the rest of this
     component sees a normal Station regardless of source. */
  const { data: ops, source: opsSource } = useOperations();
  const all = useMemo(() => {
    if (opsSource !== "supabase" || ops.stations.length === 0) return seedAll;
    const liveById = new Map<string, Station>();
    for (const row of ops.stations) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r = row as any;
      const station: Station = (r.data && r.data.id) ? r.data : {
        id: r.id,
        label: r.label,
        stage: r.stage,
        entity: typeof r.entity === "string" ? r.entity.toUpperCase() : r.entity,
        readerId: r.reader_id ?? null,
        nfcReaderId: r.nfc_reader_id ?? null,
        scaleId: r.scale_id ?? null,
        isGate: Array.isArray(r.gate_flags) && r.gate_flags.includes("gate"),
        isExternal: Array.isArray(r.external_flags) && r.external_flags.includes("external"),
        mode: r.mode ?? "simulated",
        lastSeenAt: r.last_seen_at,
      };
      liveById.set(station.id, station);
    }
    /* Overlay live rows on the seed by id; seeds without a live counterpart
       stay so we don't lose any. */
    const merged: Station[] = [];
    const consumed = new Set<string>();
    for (const s of seedAll) {
      const live = liveById.get(s.id);
      if (live) { merged.push(live); consumed.add(s.id); } else { merged.push(s); }
    }
    /* Live rows that weren't in the seed (e.g. brand-new stations created
       on another device) get appended. */
    for (const [id, s] of liveById) {
      if (!consumed.has(id)) merged.push(s);
    }
    return merged;
  }, [seedAll, ops.stations, opsSource]);
  const [drawerMode, setDrawerMode] = useState<EditStationMode | null>(null);
  const [entityFilter, setEntityFilter] = useState<EntityFilter>("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");

  const annotated = useMemo(
    () => all.map((s) => ({ s, status: statusOf(s) })),
    [all],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return annotated
      .filter(({ s, status }) => {
        if (entityFilter !== "ALL" && s.entity !== entityFilter) return false;
        if (statusFilter !== "all" && status !== statusFilter) return false;
        if (q) {
          const hay = `${s.id} ${s.label} ${s.location} ${s.notes ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ea = ENTITY_ORDER[a.s.entity];
        const eb = ENTITY_ORDER[b.s.entity];
        if (ea !== eb) return ea - eb;
        const sa = STAGE_ORDER[a.s.stage];
        const sb = STAGE_ORDER[b.s.stage];
        if (sa !== sb) return sa - sb;
        return a.s.id.localeCompare(b.s.id);
      });
  }, [annotated, entityFilter, statusFilter, search]);

  const kpis = useMemo(() => {
    const total = annotated.length;
    const online = annotated.filter((x) => x.status === "online").length;
    const degraded = annotated.filter((x) => x.status === "degraded").length;
    const offline = annotated.filter((x) => x.status === "offline").length;
    const parked = annotated.filter((x) => x.status === "parked").length;
    return { total, online, degraded, offline, parked };
  }, [annotated]);

  return (
    <div className="px-6 py-6">
      {/* Header strip */}
      <div className="flex items-end justify-between mb-4 max-w-[1200px]">
        <div className="text-[12px] text-gray-500 leading-relaxed max-w-2xl">
          Every read point across BR / OJ / AA / GD. Click any row to edit
          identity, location, paired hardware (reader · scale · NFC card
          spot), what it <span className="text-gray-700 font-medium">is</span>{" "}
          (transactional or a continuous safe) and how it{" "}
          <span className="text-gray-700 font-medium">talks back</span>{" "}
          (screen · lights · silent). Use{" "}
          <span className="text-gray-700 font-medium">+ Add read point</span>{" "}
          for new hardware coming online.
        </div>
        <button
          onClick={() => setDrawerMode({ kind: "add" })}
          className="shrink-0 ml-4 px-3 py-1.5 text-[12px] font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 transition-colors"
        >
          + Add read point
        </button>
      </div>

      {/* KPI strip */}
      <div className="flex items-center gap-2 mb-4 max-w-[1200px]">
        <KpiTile label="Total" value={kpis.total} tone="gray" />
        <KpiTile label="Online" value={kpis.online} tone="emerald" />
        <KpiTile label="Degraded" value={kpis.degraded} tone="amber" />
        <KpiTile label="Offline" value={kpis.offline} tone="red" />
        <KpiTile label="Parked" value={kpis.parked} tone="gray-quiet" />
      </div>

      {/* Filters */}
      <div className="flex items-center gap-2 mb-3 max-w-[1200px]">
        <HeaderSearch
          value={search}
          onChange={setSearch}
          placeholder="Search id, label, location…"
        />
        <FilterGroup
          label="Entity"
          value={entityFilter}
          options={[
            { v: "ALL", l: "All" },
            { v: "BR", l: "BR" },
            { v: "OJ", l: "OJ" },
            { v: "AA", l: "AA" },
            { v: "GD", l: "GD" },
          ]}
          onChange={(v) => setEntityFilter(v as EntityFilter)}
        />
        <FilterGroup
          label="Status"
          value={statusFilter}
          options={[
            { v: "all", l: "All" },
            { v: "online", l: "Online" },
            { v: "degraded", l: "Degraded" },
            { v: "offline", l: "Offline" },
            { v: "parked", l: "Parked" },
          ]}
          onChange={(v) => setStatusFilter(v as StatusFilter)}
        />
      </div>

      {/* Table */}
      <div className="rounded-lg border border-gray-200 bg-white overflow-hidden max-w-[1200px]">
        <div className="grid grid-cols-[28px_1.3fr_110px_52px_60px_148px_1.3fr_1fr_84px] gap-3 px-3 py-2 bg-gray-50 border-b border-gray-200 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
          <div></div>
          <div>Label</div>
          <div>Read-point ID</div>
          <div>Entity</div>
          <div>Stage</div>
          <div>Type</div>
          <div>Location</div>
          <div>Hardware</div>
          <div className="text-right">Heartbeat</div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-[13px] text-gray-400">
            No stations match the current filters.
          </div>
        ) : (
          filtered.map(({ s, status }) => (
            <button
              key={s.id}
              onClick={() => setDrawerMode({ kind: "edit", station: s })}
              className={
                "w-full grid grid-cols-[28px_1.3fr_110px_52px_60px_148px_1.3fr_1fr_84px] gap-3 px-3 py-2 border-b border-gray-100 last:border-b-0 text-left hover:bg-gray-50/60 transition-colors items-center " +
                STATUS_ROW_TINT[status]
              }
            >
              {/* Status dot — pulses for degraded, halo-pings for offline */}
              <div className="flex justify-center">
                <StatusDot status={status} />
              </div>
              {/* Label — primary identifier (post Tag Reader rename) */}
              <div className="text-[12px] font-medium text-gray-900 truncate" title={s.label}>
                {s.label}
              </div>
              {/* Station ID — physical hardware code, secondary */}
              <div className="text-[10px] font-mono text-gray-400 truncate" title={s.id}>
                {s.id}
              </div>
              {/* Entity chip */}
              <div>
                <span
                  className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border"
                  style={{
                    backgroundColor: ENTITY_COLOR[s.entity].bg,
                    color: ENTITY_COLOR[s.entity].text,
                    borderColor: ENTITY_COLOR[s.entity].border,
                  }}
                >
                  {s.entity}
                </span>
              </div>
              {/* Stage chip */}
              <div>
                <span
                  className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium"
                  style={{
                    backgroundColor: STAGE_COLORS[s.stage].bg,
                    color: STAGE_COLORS[s.stage].text,
                  }}
                  title={STAGE_LABELS[s.stage]}
                >
                  {s.stage}
                </span>
              </div>
              {/* Type — role + feedback (RFID restructure 2026-05-18) */}
              <div className="flex items-center gap-1 min-w-0">
                {stationRole(s) === "continuous" && (
                  <span
                    className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-gray-100 text-gray-600 border border-gray-200 shrink-0"
                    title="Continuous — the safe. Always reading its boxes, so its contents are live stock."
                  >
                    Safe
                  </span>
                )}
                <span
                  className={
                    "inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium truncate " +
                    (stationFeedbackMode(s) === "screen"
                      ? "bg-sky-50 text-sky-700"
                      : stationFeedbackMode(s) === "lights"
                        ? "bg-amber-50 text-amber-700"
                        : "bg-gray-100 text-gray-500")
                  }
                  title={`Feedback: ${STATION_FEEDBACK_LABEL[stationFeedbackMode(s)]}`}
                >
                  {stationFeedbackMode(s) === "screen"
                    ? "Screen"
                    : stationFeedbackMode(s) === "lights"
                      ? "Lights"
                      : "Silent"}
                </span>
              </div>
              {/* Location */}
              <div className="text-[11px] text-gray-500 truncate" title={s.location}>
                {s.location}
              </div>
              {/* Hardware chips + the adopted devices actually on this
                  read point (single source — RFID restructure). */}
              <div className="flex items-center gap-1 flex-wrap">
                {s.readerId && <HwChip kind="reader" id={s.readerId} />}
                {s.scaleId && <HwChip kind="scale" id={s.scaleId} />}
                {s.nfcReaderId && <HwChip kind="nfc" id={s.nfcReaderId} />}
                {s.isGate && <HwChip kind="gate" id="gate" />}
                {s.isExternal && <HwChip kind="external" id="ext" />}
                {(devicesByStation?.get(s.id) ?? []).map((d) => (
                  <span
                    key={d.id}
                    className={
                      "inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono border " +
                      (d.status === "online"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : d.status === "offline"
                          ? "bg-red-50 text-red-700 border-red-200"
                          : "bg-gray-50 text-gray-500 border-gray-200")
                    }
                    title={`Adopted device ${d.id} — ${d.kind} — ${d.status}`}
                  >
                    <span aria-hidden>📡</span>
                    {d.id}
                  </span>
                ))}
                {!s.readerId &&
                  !s.scaleId &&
                  !s.nfcReaderId &&
                  !s.isGate &&
                  !s.isExternal &&
                  (devicesByStation?.get(s.id) ?? []).length === 0 && (
                    <span className="text-[10px] text-gray-300">—</span>
                  )}
              </div>
              {/* Heartbeat */}
              <div className="text-[11px] text-gray-500 text-right tabular-nums">
                {formatRelative(s.lastSeenAt)}
              </div>
            </button>
          ))
        )}
      </div>

      {drawerMode && (
        <EditStationDrawer
          mode={drawerMode}
          onClose={() => setDrawerMode(null)}
        />
      )}
    </div>
  );
}

function KpiTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "gray" | "gray-quiet" | "emerald" | "amber" | "red";
}) {
  const cls = {
    gray: "border-gray-200 bg-white text-gray-700",
    "gray-quiet": "border-gray-200 bg-gray-50 text-gray-500",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
    amber: "border-amber-200 bg-amber-50 text-amber-800",
    red: "border-red-200 bg-red-50 text-red-700",
  }[tone];
  return (
    <div className={`flex items-baseline gap-2 px-3 py-1.5 rounded-md border ${cls}`}>
      <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80">
        {label}
      </span>
      <span className="text-[14px] font-semibold tabular-nums">{value}</span>
    </div>
  );
}

function FilterGroup({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ v: string; l: string }>;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mr-1">
        {label}
      </span>
      <div className="flex items-center gap-0.5 rounded-md border border-gray-200 p-0.5 bg-white">
        {options.map((o) => (
          <button
            key={o.v}
            onClick={() => onChange(o.v)}
            className={
              "px-2 py-0.5 text-[11px] rounded transition-colors " +
              (value === o.v
                ? "bg-gray-900 text-white"
                : "text-gray-600 hover:bg-gray-50")
            }
          >
            {o.l}
          </button>
        ))}
      </div>
    </div>
  );
}

function HwChip({
  kind,
  id,
}: {
  kind: "reader" | "scale" | "nfc" | "gate" | "external";
  id: string;
}) {
  const config = {
    reader: { label: "RDR", bg: "bg-indigo-50", text: "text-indigo-700", border: "border-indigo-200" },
    scale: { label: "SCL", bg: "bg-sky-50", text: "text-sky-700", border: "border-sky-200" },
    nfc: { label: "NFC", bg: "bg-gray-100", text: "text-gray-600", border: "border-gray-200" },
    gate: { label: "GATE", bg: "bg-amber-50", text: "text-amber-800", border: "border-amber-200" },
    external: { label: "EXT", bg: "bg-rose-50", text: "text-rose-700", border: "border-rose-200" },
  }[kind];
  return (
    <span
      className={`inline-flex items-center px-1.5 py-[1px] rounded text-[9px] font-semibold border ${config.bg} ${config.text} ${config.border}`}
      title={kind === "gate" ? "Gate station" : kind === "external" ? "External (off-site)" : id}
    >
      {config.label}
    </span>
  );
}
