"use client";

/* === RFID Anomaly Detector ===

   Detects operational anomalies from the rfidEventStore:
   1. Weight anomaly: latest weigh reading at W1/W2/W3 diverges >5% from expected
   2. Stuck piece:   tag at a station longer than expected threshold
   3. Reader offline: reader heartbeat older than 10 minutes

   Exports:
     useRfidAnomalies() -> { weightAnomalies, stuckPieces, offlineReaders }
*/

import { useMemo } from "react";
import { useRfidStore } from "@/logic/rfidEventStore";
import { readers as allReaders, type Reader, stationRole } from "@/data/rfid";
import { stationById, stations as allStations } from "@/data/stations";
import { useAllStations } from "@/data/stations";

/* === Types === */

export type WeightAnomaly = {
  ownerId: string;
  stationId: string;
  expectedG: number;
  actualG: number;
  diffPct: number;
  ts: string;
};

export type StuckPiece = {
  tagId: string;
  stationId: string;
  stationLabel: string;
  enteredAt: string;
  elapsedMin: number;
  thresholdMin: number;
};

export type OfflineReader = {
  readerId: string;
  stationId: string;
  stationLabel: string;
  model: string;
  status: Reader["status"];
  lastHeartbeat: string | null;
  offlineMin: number;
};

/* Safe-vs-SPRKS divergence at a continuous (safe) read point.
   kind "missing"    — SPRKS expects this in the safe, the reader is
                        not currently reading it.
   kind "unexpected" — the reader sees it in the safe, SPRKS does not
                        expect it there. RFID restructure 2026-05-18 §4. */
export type SafeMismatch = {
  stationId: string;
  stationLabel: string;
  kind: "missing" | "unexpected";
  tagId: string;
};

/* === Threshold configuration === */

/** Maximum stuck time per station stage (minutes) */
const STUCK_THRESHOLDS: Record<string, number> = {
  BNH: 120,  // 2 hours for bench work
  QC: 30,    // 30 minutes for QC
  CAS: 240,  // 4 hours for casting
  TRB: 360,  // 6 hours for tree building (includes burnout oven)
  DSG: 180,  // 3 hours for design
  PRT: 120,  // 2 hours for print
  CARATS: 60, // 1 hour for carats box ops
  SHOP: 60,  // 1 hour for SampleRetailCo
  OFFICE: 60, // 1 hour for office
};

/** Default threshold if stage not in map */
const DEFAULT_STUCK_MIN = 120;

/** Weight mismatch threshold (percent) */
const WEIGHT_DIFF_PCT = 5;

/** Reader offline threshold (minutes) */
const READER_OFFLINE_MIN = 10;

/* === Configurable thresholds (persisted) ===
   The constants above are the defaults. Settings -> RFID ->
   Thresholds writes overrides to localStorage via saveAnomalyThresholds;
   the detectors read them through getAnomalyThresholds so a saved change
   actually affects detection. It was a placebo before — Save toasted but
   persisted nowhere and the detector only ever read the constants.
   Stored per-device; cross-device sync would need a settings table. */
/* `transitAlertMin` was on this type until 2026-05-21 but no detector ever
   read it — the input rendered, saved, and changed nothing. Removed rather
   than left as a lie; a real transit-stuck detector + anomaly category +
   issue-panel row would be a separate slice. */
export type AnomalyThresholds = {
  weightDiffPct: number;
  stuckBenchMin: number;
  stuckQcMin: number;
  stuckCastMin: number;
  readerOfflineMin: number;
};

export const DEFAULT_ANOMALY_THRESHOLDS: AnomalyThresholds = {
  weightDiffPct: WEIGHT_DIFF_PCT,
  stuckBenchMin: STUCK_THRESHOLDS.BNH,
  stuckQcMin: STUCK_THRESHOLDS.QC,
  stuckCastMin: STUCK_THRESHOLDS.CAS,
  readerOfflineMin: READER_OFFLINE_MIN,
};

const THRESHOLDS_STORAGE_KEY = "sprks.rfid.thresholds.v1";

export function getAnomalyThresholds(): AnomalyThresholds {
  if (typeof window === "undefined") return DEFAULT_ANOMALY_THRESHOLDS;
  try {
    const raw = window.localStorage.getItem(THRESHOLDS_STORAGE_KEY);
    if (!raw) return DEFAULT_ANOMALY_THRESHOLDS;
    return {
      ...DEFAULT_ANOMALY_THRESHOLDS,
      ...(JSON.parse(raw) as Partial<AnomalyThresholds>),
    };
  } catch {
    return DEFAULT_ANOMALY_THRESHOLDS;
  }
}

export function saveAnomalyThresholds(t: AnomalyThresholds): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THRESHOLDS_STORAGE_KEY, JSON.stringify(t));
  } catch {
    /* ignore quota / disabled storage */
  }
}

/* === Hook === */

export function useRfidAnomalies(): {
  weightAnomalies: WeightAnomaly[];
  stuckPieces: StuckPiece[];
  offlineReaders: OfflineReader[];
  safeMismatches: SafeMismatch[];
} {
  const rfid = useRfidStore();
  const liveStations = useAllStations();
  /* Persisted overrides (defaults if never saved). Read once per render;
     the detectors below use it. Applies on reload / next recompute. */
  const thresholds = getAnomalyThresholds();

  const weightAnomalies = useMemo<WeightAnomaly[]>(() => {
    const anomalies: WeightAnomaly[] = [];
    /* Group weigh readings by ownerId, then compare across stations (W1 vs W2 vs W3) */
    const byOwner: Record<string, Array<{ stationId: string; netG: number; ts: string }>> = {};
    for (const w of rfid.weighReadings) {
      if (!w.stationId?.startsWith("W")) continue; // only weigh stations (defensive against malformed reads)
      if (!byOwner[w.ownerId]) byOwner[w.ownerId] = [];
      byOwner[w.ownerId].push({ stationId: w.stationId, netG: w.netG, ts: w.ts });
    }
    /* For each owner with readings at multiple weigh stations, check for divergence */
    for (const [ownerId, readings] of Object.entries(byOwner)) {
      if (readings.length < 2) continue;
      const sorted = readings.sort((a, b) => (a.ts < b.ts ? -1 : 1));
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      if (first.netG === 0) continue; // skip zero-weight readings
      const diff = Math.abs(last.netG - first.netG);
      const pct = (diff / Math.abs(first.netG)) * 100;
      if (pct > thresholds.weightDiffPct) {
        anomalies.push({
          ownerId,
          stationId: last.stationId,
          expectedG: first.netG,
          actualG: last.netG,
          diffPct: Math.round(pct * 10) / 10,
          ts: last.ts,
        });
      }
    }
    return anomalies;
  }, [rfid.weighReadings]);

  const stuckPieces = useMemo<StuckPiece[]>(() => {
    const now = Date.now();
    const stuck: StuckPiece[] = [];

    /* Build a map of tagId -> latest ENTER event (that hasn't been followed by EXIT) */
    const latestEnter: Record<string, { stationId: string; ts: string }> = {};
    /* Process events oldest-first to get the actual latest state */
    const sorted = [...rfid.events].sort((a, b) => (a.ts < b.ts ? -1 : 1));
    for (const ev of sorted) {
      if (ev.direction === "ENTER") {
        latestEnter[ev.tagId] = { stationId: ev.stationId, ts: ev.ts };
      } else if (ev.direction === "EXIT") {
        /* EXIT clears the "present at station" state */
        if (latestEnter[ev.tagId]?.stationId === ev.stationId) {
          delete latestEnter[ev.tagId];
        }
      }
    }

    for (const [tagId, entry] of Object.entries(latestEnter)) {
      const elapsedMs = now - new Date(entry.ts).getTime();
      const elapsedMin = elapsedMs / 60000;
      const station = stationById(entry.stationId);
      const stage = station?.stage ?? "BNH";
      const threshold =
        (stage === "BNH"
          ? thresholds.stuckBenchMin
          : stage === "QC"
            ? thresholds.stuckQcMin
            : stage === "CAS"
              ? thresholds.stuckCastMin
              : STUCK_THRESHOLDS[stage]) ?? DEFAULT_STUCK_MIN;

      if (elapsedMin > threshold) {
        stuck.push({
          tagId,
          stationId: entry.stationId,
          stationLabel: station?.label ?? entry.stationId,
          enteredAt: entry.ts,
          elapsedMin: Math.round(elapsedMin),
          thresholdMin: threshold,
        });
      }
    }
    return stuck;
  }, [rfid.events]);

  const offlineReaders = useMemo<OfflineReader[]>(() => {
    const now = Date.now();
    const offline: OfflineReader[] = [];

    for (const reader of allReaders) {
      if (reader.status === "online") continue;

      /* Find the station this reader belongs to */
      const station = allStations.find((s) => s.readerId === reader.id);
      const heartbeatAge = reader.lastHeartbeatAt
        ? (now - new Date(reader.lastHeartbeatAt).getTime()) / 60000
        : Infinity;

      if (reader.status === "offline" || heartbeatAge > thresholds.readerOfflineMin) {
        offline.push({
          readerId: reader.id,
          stationId: station?.id ?? "unknown",
          stationLabel: station?.label ?? reader.location,
          model: reader.model,
          status: reader.status,
          lastHeartbeat: reader.lastHeartbeatAt,
          offlineMin: Math.round(heartbeatAge),
        });
      }
    }
    return offline;
  }, [/* readers are static fixtures, re-eval on mount */]);

  /* Safe-vs-SPRKS — continuous read points only. A safe reads its
     boxes at all times; SPRKS records what it believes is inside
     (`station.safeExpected`). We reduce the event stream to "what is
     currently present at this station" (ENTER not yet cleared by an
     EXIT), then diff against the expected set both ways. With no live
     reader (simulator), present is empty → every expected stone shows
     as "missing / not yet confirmed by a live read", which is the
     honest state under the simulator banner. */
  const safeMismatches = useMemo<SafeMismatch[]>(() => {
    const safes = liveStations.filter(
      (s) =>
        stationRole(s) === "continuous" &&
        Array.isArray(s.safeExpected) &&
        s.safeExpected.length > 0,
    );
    if (safes.length === 0) return [];

    /* Reduce events to current presence per station (same ENTER/EXIT
       model the stuck-piece detector uses). */
    const presentByStation: Record<string, Set<string>> = {};
    const sorted = [...rfid.events].sort((a, b) => (a.ts < b.ts ? -1 : 1));
    for (const ev of sorted) {
      const set =
        presentByStation[ev.stationId] ??
        (presentByStation[ev.stationId] = new Set<string>());
      if (ev.direction === "ENTER") set.add(ev.tagId);
      else if (ev.direction === "EXIT") set.delete(ev.tagId);
    }

    const out: SafeMismatch[] = [];
    for (const s of safes) {
      const expected = new Set(s.safeExpected ?? []);
      const present = presentByStation[s.id] ?? new Set<string>();
      for (const tagId of expected) {
        if (!present.has(tagId)) {
          out.push({
            stationId: s.id,
            stationLabel: s.label,
            kind: "missing",
            tagId,
          });
        }
      }
      for (const tagId of present) {
        if (!expected.has(tagId)) {
          out.push({
            stationId: s.id,
            stationLabel: s.label,
            kind: "unexpected",
            tagId,
          });
        }
      }
    }
    return out;
  }, [liveStations, rfid.events]);

  return { weightAnomalies, stuckPieces, offlineReaders, safeMismatches };
}

/* ═══ useAnomalousOwnerIds — cheap Set for per-row anomaly flags ═══
   Rolls up all items currently flagged as stuck or weight-anomalous into
   a Set of owner IDs. Each LiveLocationPill calls this once and checks
   membership to decide whether to render a red "priority" dot even when
   the row is otherwise "at home" — fixes the 2026-04-20 hide-green-dot
   regression in the case where the stone IS home but shouldn't be (e.g.
   missing, stuck upstream, flagged by the operator).

   Per rfid-visibility-finish.md Phase 1 Q A3. */

import { tagById } from "@/data/rfid";

export function useAnomalousOwnerIds(): Set<string> {
  const { weightAnomalies, stuckPieces, safeMismatches } = useRfidAnomalies();
  return useMemo(() => {
    const ids = new Set<string>();
    for (const w of weightAnomalies) ids.add(w.ownerId);
    for (const s of stuckPieces) {
      const tag = tagById(s.tagId);
      if (tag?.boundId) ids.add(tag.boundId);
    }
    /* Safe mismatches also flag the stone's row (was missing — a stone
       missing from / unexpected in a safe is exactly when the red dot
       should show). SafeMismatch carries the tagId; resolve to its owner. */
    for (const m of safeMismatches) {
      const tag = tagById(m.tagId);
      if (tag?.boundId) ids.add(tag.boundId);
    }
    return ids;
  }, [weightAnomalies, stuckPieces, safeMismatches]);
}

