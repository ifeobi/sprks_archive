"use client";

/* ═══ LiveLocationPill — real-time RFID location indicator ═══
   Color-coded pill showing where an item was last read by an RFID reader.
   Subscribes to rfidEventStore so it updates live as events stream in.

   Colors (match SPRKS status convention):
     emerald  = in BR Box / Carats area
     amber    = in transit / on atelier bench (OJ)
     blue     = at OJ station (non-bench: design, QC, etc.)
     orange   = at SampleRetailCo
     purple   = at external station (B3e, ST2e, ST3e)
     red      = sold / dispatched
     gray     = unknown / no RFID data

   Usage:
     <LiveLocationPill boundId="BAG-DS26-QJB-A" />
     <LiveLocationPill tagId="E280682000000000B1010001" />
     <LiveLocationPill boundId="PIECE-WO26-142" compact />
*/

import { useMemo } from "react";
import { useRfidStore } from "@/logic/rfidEventStore";
import { stationById } from "@/data/stations";
import { tagByBoundId, tagById as rfidTagById } from "@/data/rfid";
import type { RfidEvent, TagBoundType } from "@/data/rfid";
import { useAnomalousOwnerIds } from "@/logic/rfid/anomalyDetector";

/* Bag-ish bound types render a rounded-square indicator to distinguish
   them from single-piece tags — per rfid-policy.md §Bag-vs-Single.
   PIECE + STONE + JOB + OPERATOR render as the default round dot —
   a hand-bound single stone is a single piece, not a container (it
   only ever LOOKED like one while stone binds mislabelled as PARCEL). */
const BAG_LIKE: ReadonlySet<TagBoundType> = new Set<TagBoundType>([
  "BAG",
  "PARCEL",
  "SUBPARCEL",
  "BATCH",
]);

/* ═══ Location status derivation ═══ */

export type RfidLocationStatus =
  | "in-br-box"
  | "on-bench"
  | "at-station"
  | "at-gd"
  | "at-external"
  | "in-transit"
  | "unknown";

type ResolvedLocation = {
  status: RfidLocationStatus;
  stationId: string | null;
  stationLabel: string | null;
  entity: string | null;
  ts: string | null;
  agoLabel: string;
};

function timeAgo(ts: string): string {
  const diff = Date.now() - new Date(ts).getTime();
  if (diff < 0) return "just now";
  const min = Math.floor(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/** Resolve live location from RFID events for a given boundId or tagId. */
export function resolveLocation(
  events: RfidEvent[],
  boundId?: string,
  tagId?: string,
): ResolvedLocation {
  if (!boundId && !tagId) {
    return { status: "unknown", stationId: null, stationLabel: null, entity: null, ts: null, agoLabel: "—" };
  }

  /* Find latest ENTER event matching this entity */
  let latest: RfidEvent | null = null;
  for (const ev of events) {
    if (ev.direction !== "ENTER") continue;
    const match = boundId
      ? ev.resolvedBoundId === boundId
      : ev.tagId === tagId;
    if (!match) continue;
    if (!latest || ev.ts > latest.ts) latest = ev;
  }

  if (!latest) {
    return { status: "unknown", stationId: null, stationLabel: null, entity: null, ts: null, agoLabel: "—" };
  }

  const station = stationById(latest.stationId);
  const ago = timeAgo(latest.ts);

  let status: RfidLocationStatus = "unknown";
  if (station) {
    if (station.stage === "CARATS") status = "in-br-box";
    else if (station.stage === "SHOP") status = "at-gd";
    else if (station.isExternal) status = "at-external";
    else if (station.stage === "BNH") status = "on-bench";
    else status = "at-station";
  }

  /* Transit detection: if the very latest event (including EXITs) for this entity is an EXIT,
     and it's been more than 60 seconds, treat as "in-transit". */
  let latestAny: RfidEvent | null = null;
  for (const ev of events) {
    const match = boundId
      ? ev.resolvedBoundId === boundId
      : ev.tagId === tagId;
    if (!match) continue;
    if (!latestAny || ev.ts > latestAny.ts) latestAny = ev;
  }
  if (latestAny && latestAny.direction === "EXIT") {
    const elapsed = Date.now() - new Date(latestAny.ts).getTime();
    if (elapsed > 60_000) status = "in-transit";
  }

  return {
    status,
    stationId: latest.stationId,
    stationLabel: station?.label ?? latest.stationId,
    entity: station?.entity ?? null,
    ts: latest.ts,
    agoLabel: ago,
  };
}

/* ═══ Style config per status ═══ */

const STYLE: Record<RfidLocationStatus, { bg: string; tx: string; dot: string; short: string }> = {
  "in-br-box":    { bg: "bg-emerald-50",  tx: "text-emerald-700", dot: "bg-emerald-500", short: "BR Box" },
  "on-bench":     { bg: "bg-amber-50",    tx: "text-amber-700",   dot: "bg-amber-500",   short: "Bench" },
  "at-station":   { bg: "bg-blue-50",     tx: "text-blue-700",    dot: "bg-accent",    short: "OJ" },
  "at-gd":       { bg: "bg-orange-50",   tx: "text-orange-700",  dot: "bg-orange-500",  short: "SampleRetailCo" },
  "at-external":  { bg: "bg-gray-50",   tx: "text-gray-700",  dot: "bg-gray-500",  short: "External" },
  "in-transit":   { bg: "bg-amber-50",    tx: "text-amber-600",   dot: "bg-amber-400",   short: "Transit" },
  "unknown":      { bg: "bg-gray-100",    tx: "text-gray-400",    dot: "bg-gray-300",    short: "—" },
};

/* ═══ Component ═══ */

type Props = {
  /** Resolved bound ID (e.g. "BAG-DS26-QJB-A" or "PIECE-WO26-142") */
  boundId?: string;
  /** Direct EPC tag ID */
  tagId?: string;
  /** Compact = tiny dot only (for dense table rows) */
  compact?: boolean;
};

export function LiveLocationPill({ boundId, tagId, compact }: Props) {
  const rfid = useRfidStore();
  const anomalousOwners = useAnomalousOwnerIds();

  const loc = useMemo(
    () => resolveLocation(rfid.events, boundId, tagId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rfid.lastUpdate, boundId, tagId],
  );

  /* No identifier → nothing to show */
  if (!boundId && !tagId) return null;

  const s = STYLE[loc.status];
  const isAnomalous = !!boundId && anomalousOwners.has(boundId);

  /* Resolve the bound type — either directly from the tag record, or by
     looking up the bound-id across the tag index. Used to pick a bag vs
     single indicator so reconciliation can't confuse them. */
  const boundType: TagBoundType | undefined = useMemo(() => {
    if (tagId) return rfidTagById(tagId)?.boundType;
    if (boundId) return tagByBoundId(boundId)?.boundType;
    return undefined;
  }, [tagId, boundId]);
  const isBag = !!boundType && BAG_LIKE.has(boundType);

  const typeLabel = isBag ? "bag" : boundType === "PIECE" ? "piece" : "item";
  const tooltip = isAnomalous
    ? `⚠ Flagged ${typeLabel} · ${loc.stationLabel ?? "location unknown"}${loc.ts ? " · " + loc.agoLabel : ""}`
    : loc.ts
    ? `${isBag ? "Bag · " : ""}${loc.stationLabel} · ${loc.agoLabel}`
    : "No RFID data";

  /* ─── Compact: colored dot ───
     Only render when location is INTERESTING:
     - "unknown"     → hidden (no data, pure noise)
     - "in-br-box"   → hidden unless anomalous (stone at BR vault = the
                       expected default; a green dot on 80% of rows teaches
                       users to ignore all dots). Per 2026-04-20 UX review.
     - Anomalous     → always render a red dot (stuck, weight drift, flagged)
                       so flagged rows break through the at-home noise
                       suppression. Per rfid-visibility-finish.md Phase 1 Q A3.
     All other states (bench, SampleRetailCo, external, transit) render a
     colored dot so the rare interesting rows actually stand out. */
  if (compact) {
    /* Shape convention: round = single piece, rounded-square = bag-like
       (parcel/bag/batch/subparcel). Lets Jun + Asma distinguish a bag
       row from a single-stone row at a glance during reconciliation. */
    const shapeClass = isBag ? "rounded-sm w-2 h-1.5" : "rounded-full w-1.5 h-1.5";
    if (isAnomalous) {
      return (
        <span
          className={`inline-block bg-red-500 shrink-0 animate-pulse ${shapeClass}`}
          title={tooltip}
        />
      );
    }
    if (loc.status === "unknown" || loc.status === "in-br-box") return null;
    return (
      <span
        className={`inline-block ${s.dot} shrink-0 ${shapeClass}`}
        title={tooltip}
      />
    );
  }

  /* ─── Full pill ─── */
  const label = loc.stationLabel && loc.status !== "unknown"
    ? (loc.status === "in-br-box" ? "BR Box"
      : loc.status === "at-gd" ? "SampleRetailCo"
      : loc.status === "in-transit" ? "Transit"
      : loc.status === "at-external" ? `EXT · ${loc.stationLabel}`
      : loc.stationLabel)
    : s.short;

  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-px rounded-full text-[10px] font-medium leading-tight ${s.bg} ${s.tx} whitespace-nowrap cursor-default`}
      title={tooltip}
    >
      <span className={`w-1 h-1 rounded-full ${s.dot} shrink-0`} />
      {label}
      {loc.ts && (
        <span className="opacity-60 text-[9px]">{loc.agoLabel}</span>
      )}
    </span>
  );
}

/* ═══ Filter helper for screens ═══
   Realigned per Q9 (2026-04-16 intake brainstorm) — filter is by-SITE,
   not by-status. Four sites + Shipping + Untagged. Matches Ben's mental
   model: "where is the item physically right now?"

   Deeper breadcrumb (customs, flight legs, DO-BE, etc.) appears in the
   stone detail panel, not in this dropdown. */

export type RfidLocationFilter =
  | "all"
  | "in-br"
  | "in-gd"
  | "in-oj"
  | "in-transit"
  | "untagged";

export const RFID_FILTER_OPTIONS: { value: RfidLocationFilter; label: string }[] = [
  { value: "all",        label: "All locations" },
  { value: "in-br",      label: "BR 🇧🇪" },
  { value: "in-gd",      label: "GD 🇫🇷" },
  { value: "in-oj",      label: "OJ 🇧🇪" },
  { value: "in-transit", label: "Shipping" },
  { value: "untagged",   label: "Untagged" },
];

/** Resolve an item to its site filter bucket — used to evaluate the
    dropdown against a stone/parcel's last-known reader hit. */
export function resolveFilterBucket(
  events: RfidEvent[],
  boundId?: string,
  tagId?: string,
): RfidLocationFilter {
  const loc = resolveLocation(events, boundId, tagId);
  if (loc.status === "unknown") return "untagged";
  if (loc.status === "in-transit") return "in-transit";
  switch (loc.entity) {
    case "BR": return "in-br";
    case "GD": return "in-gd";
    case "OJ":
    case "AA":
    case "AJ":
      return "in-oj";
    default:
      return "untagged";
  }
}
