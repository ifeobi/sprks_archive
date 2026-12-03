/* ═══ STATIONS — physical RFID scan points ═══
   28 Jewels production stations + 2 Carats Tag Readers + 1 SampleRetailCo Tag Reader
   = 31 total stations across OJ, BR, GD entities.

   Derived from Jewels Brief v2.1 §13.1 + RFID Integration Reference v0.01 §1.4, §8.17.

   CRUD overlay (§ at bottom of file): localStorage stores user edits over the
   seed. `stations` stays as the seed export (logic-side imports are stable);
   `getAllStations()` / `useAllStations()` fold the overlay in for the UI side.
   See src/docs/briefs/operations-stations.md.
*/
/* eslint-disable */

import { useEffect, useState } from "react";
import type { Station } from "@/data/rfid";
import { addAuditEntry } from "@/data/audit-log";
import { getCurrentActorInfo } from "@/data/users";
import { upsertRow, deleteByKey } from "@/lib/supabase/operationsRepo";

const HOUR_MS = 60 * 60 * 1000;
const tsAgo = (ms: number) => new Date(Date.now() - ms).toISOString();

/** Canonical station live-status. Single source of truth so the
 *  Stations table and the RFID Flow KPI strip never disagree.
 *  - mode "offline"   → parked (intentional off, not an alert)
 *  - mode "simulated" → online (no real hardware yet; treated healthy)
 *  - mode "live"      → online / degraded / offline by heartbeat age */
export function stationLiveStatus(
  s: Station,
): "online" | "degraded" | "offline" | "parked" {
  if (s.mode === "offline") return "parked";
  if (s.mode === "simulated") return "online";
  if (!s.lastSeenAt) return "offline";
  const ageMs = Date.now() - new Date(s.lastSeenAt).getTime();
  if (ageMs < HOUR_MS) return "online";
  if (ageMs < HOUR_MS * 6) return "degraded";
  return "offline";
}

export const stations: Station[] = [
  /* ═══ JEWELS PRODUCTION — 28 stations (OJ) ═══ */
  /* Design */
  {
    id: "D1",
    label: "Design desk",
    stage: "DSG",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Design",
    readerId: "RDR-D1-01",
    nfcReaderId: "NFC-D1-01",
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.05),
    expectedDefaultOperator: "DT",
    notes: "RFID label + plastic box created here after client approval + deposit",
  },
  /* Print */
  {
    id: "P1",
    label: "Layout computer",
    stage: "PRT",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Print",
    readerId: "RDR-P1-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.5),
    expectedDefaultOperator: "DT",
  },
  {
    id: "P2",
    label: "Printer",
    stage: "PRT",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Print",
    readerId: "RDR-P2-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 1.2),
  },
  {
    id: "P3",
    label: "Curing & washing",
    stage: "PRT",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Print",
    readerId: "RDR-P3-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 3),
  },
  /* Tree building */
  {
    id: "T1",
    label: "Tree building",
    stage: "TRB",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Tree",
    readerId: "RDR-T1-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 5),
    expectedDefaultOperator: "DT",
  },
  {
    id: "T2",
    label: "Gypsum moulding",
    stage: "TRB",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Tree",
    readerId: "RDR-T2-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 8),
  },
  {
    id: "T3",
    label: "Burnout oven",
    stage: "TRB",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Tree",
    readerId: "RDR-T3-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 18),
    notes: "12-hour burnout cycle — batch tag remains inside",
  },
  /* Casting */
  {
    id: "C1",
    label: "Casting (pouring gold)",
    stage: "CAS",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Cast",
    readerId: "RDR-C1-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 4),
    expectedDefaultOperator: "DT",
  },
  {
    id: "C2",
    label: "Cutting tree",
    stage: "CAS",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Cast",
    readerId: "RDR-C2-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 6),
  },
  {
    id: "C3",
    label: "Pre-cleaning (ultrasonic)",
    stage: "CAS",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Cast",
    readerId: "RDR-C3-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 7),
    notes: "Pieces go into bags AFTER this station (batch level before)",
  },
  /* Bench — weigh gate + benches + setting + finishing */
  {
    id: "W1",
    label: "W1 · Scale (initial weigh)",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-W1-01",
    nfcReaderId: "NFC-W1-01",
    scaleId: "SCALE-W1-01",
    isGate: true,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.1),
    notes: "GATE — weighing required before advancing to bench ops. Triggers Estimated→Actual.",
  },
  {
    id: "B1",
    label: "Bench A · Cleaning & assembly",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-B1-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.3),
    expectedDefaultOperator: "MG",
  },
  {
    id: "B2",
    label: "Bench B · Cleaning & assembly",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-B2-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.4),
    expectedDefaultOperator: "AC",
  },
  {
    id: "B3e",
    label: "Bench 3 · External (Gosha)",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · External · Gosha workshop",
    readerId: "RDR-B3e-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: true,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 1),
    expectedDefaultOperator: "GO",
    notes: "External goldsmith — own workshop, own RFID reader",
  },
  {
    id: "B4",
    label: "Bench 4 (reserved)",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-B4-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "offline",
    lastSeenAt: null,
    notes: "Reserved for future goldsmith bench",
  },
  {
    id: "B5",
    label: "Laser station",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-B5-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 2),
  },
  {
    id: "W2",
    label: "W2 · Scale (pre-setting weigh)",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-W2-01",
    nfcReaderId: "NFC-W2-01",
    scaleId: "SCALE-W2-01",
    isGate: true,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.15),
    notes: "GATE — required before Setting ops. Diverges from W1 should flag alert.",
  },
  {
    id: "ST1",
    label: "Setting table 1",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-ST1-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.2),
    expectedDefaultOperator: "RZ",
  },
  {
    id: "ST2e",
    label: "Setting · External (RAZ)",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · External · RAZ atelier",
    readerId: "RDR-ST2e-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: true,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 3),
    expectedDefaultOperator: "RA",
  },
  {
    id: "ST3e",
    label: "Setting · External 3",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · External · Setter 3",
    readerId: "RDR-ST3e-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: true,
    mode: "offline",
    lastSeenAt: tsAgo(HOUR_MS * 26),
    expectedDefaultOperator: "ST3",
    notes: "Reader reporting degraded — investigate",
  },
  {
    id: "F1",
    label: "Polishing",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-F1-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.8),
  },
  {
    id: "R1",
    label: "Rhodium plating",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-R1-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 1.5),
  },
  {
    id: "E1",
    label: "Engraving",
    stage: "BNH",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Bench",
    readerId: "RDR-E1-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 2),
  },
  {
    id: "W3",
    label: "W3 · Scale (final weigh)",
    stage: "QC",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · QC",
    readerId: "RDR-W3-01",
    nfcReaderId: "NFC-W3-01",
    scaleId: "SCALE-W3-01",
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 2),
    notes: "Optional final weight check — delta vs W2 should match stones added",
  },
  {
    id: "Q1",
    label: "QC desk",
    stage: "QC",
    entity: "OJ",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · QC",
    readerId: "RDR-Q1-01",
    nfcReaderId: "NFC-Q1-01",
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.5),
    expectedDefaultOperator: "DT",
    notes: "QC sign-off via NFC card tap",
  },

  /* ═══ CARATS — SampleTradingCo 1st floor ═══ */
  {
    id: "CARATS-BOX-01",
    label: "Parcels Tag Reader",
    stage: "CARATS",
    entity: "BR",
    location: "Antwerp · Hoveniersstraat 19 · 1st floor · SampleTradingCo",
    readerId: "RDR-BOX-BR-01",
    nfcReaderId: "NFC-CARATS-BOX-01-01",
    scaleId: "SCALE-BOX-BR-01",
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.03),
    expectedDefaultOperator: "DT",
    notes: "High-density Tag Reader — verifies up to 100+ tagged items simultaneously",
  },
  {
    id: "CARATS-SINGLES-BOX-01",
    label: "Singles Bulk Box",
    stage: "CARATS",
    entity: "BR",
    location: "Antwerp · Hoveniersstraat 19 · 1st floor · Singles desk",
    readerId: "RDR-BOX-SGL-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.04),
    notes: "Stock count + shipping verification",
  },

  /* ═══ GD — Rue Cadet ═══ */
  {
    id: "GD-BOX-01",
    label: "Paris Tag Reader",
    stage: "SHOP",
    entity: "GD",
    location: "Paris · Rue Cadet · SampleRetailCo",
    readerId: "RDR-BOX-GD-01",
    nfcReaderId: "NFC-GD-BOX-01-01",
    scaleId: "SCALE-BOX-GD-01",
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.08),
    expectedDefaultOperator: "LA",
    notes: "Receiving verification + stock count + walk-in scan",
  },

  /* ═══ BR — vault safe (continuous read point) ═══
     The safe reads its boxes at all times: its contents are live
     stock, and any safe-vs-SPRKS divergence is an instant anomaly.
     No operator stands at it → feedback "silent". safeExpected is
     what SPRKS believes is inside; in simulator mode (no real reader)
     these read as "expected, not yet confirmed by a live read". */
  {
    id: "BR-SAFE-1",
    label: "BR Vault Safe",
    stage: "CARATS",
    entity: "BR",
    location: "Antwerp · BR · vault",
    readerId: "RDR-SAFE-BR-01",
    nfcReaderId: null,
    scaleId: null,
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.01),
    role: "continuous",
    feedbackMode: "silent",
    safeExpected: [
      "GIA RBC 2,01 D VS2 3X N [3920]",
      "GIA RBC 1,52 E VVS2 3X N [8814]",
      "HRD OVL 3,07 F VS1 EX N [5521]",
      "GIA PER 1,18 D IF 3X N [7702]",
      "IGI EME 2,44 G VS2 EX F [3361]",
    ],
    notes: "Always-on vault reader — contents are live stock",
  },

  /* ═══ BR — diamond weigh point (screen feedback) ═══
     Few, high-value, deliberate weighing → worth a screen at the
     point. Transactional role, feedback "screen": the operator sees
     expected-vs-actual + pass/fail live at the bench. RFID
     restructure 2026-05-18 §5. */
  {
    id: "BR-CARATS-WEIGH-1",
    label: "BR Carats Weigh Point",
    stage: "CARATS",
    entity: "BR",
    location: "Antwerp · BR · carats bench",
    readerId: "RDR-WEIGH-BR-01",
    nfcReaderId: "NFC-WEIGH-BR-01",
    scaleId: "SCALE-WEIGH-BR-01",
    isGate: false,
    isExternal: false,
    mode: "simulated",
    lastSeenAt: tsAgo(HOUR_MS * 0.05),
    role: "transactional",
    feedbackMode: "screen",
    expectedDefaultOperator: "AS",
    notes: "Diamond weigh-screen — match vs SPRKS, operator, pass/fail",
  },
];

/* ─── Helpers ─── */

/* These lookups read through `getAllStations()` so user edits / created
 * stations / soft-deletes from the Settings → Stations CRUD surface
 * propagate to every consumer (UI + logic). On the server, `readStore()`
 * returns the empty overlay so seed values are returned unchanged. */

export function stationById(id: string): Station | undefined {
  return getAllStations().find((s) => s.id === id);
}

export function stationsForEntity(entity: Station["entity"]): Station[] {
  return getAllStations().filter((s) => s.entity === entity);
}

export function stationsForStage(stage: Station["stage"]): Station[] {
  return getAllStations().filter((s) => s.stage === stage);
}

export function externalStations(): Station[] {
  return getAllStations().filter((s) => s.isExternal);
}

export function gateStations(): Station[] {
  return getAllStations().filter((s) => s.isGate);
}

export const STAGE_LABELS: Record<Station["stage"], string> = {
  DSG: "Design",
  PRT: "Print",
  TRB: "Tree",
  CAS: "Cast",
  BNH: "Bench",
  QC: "QC",
  CARATS: "Carats",
  SHOP: "Shop",
  OFFICE: "Office",
};

export const STAGE_COLORS: Record<Station["stage"], { bg: string; text: string }> = {
  DSG: { bg: "#EEF2FF", text: "#4338ca" },
  PRT: { bg: "#FEF3C7", text: "#92400e" },
  TRB: { bg: "#FEF3C7", text: "#92400e" },
  CAS: { bg: "#FEF3C7", text: "#92400e" },
  BNH: { bg: "#CCFBF1", text: "#0f766e" },
  QC: { bg: "#F3F4F6", text: "#4b5563" },
  CARATS: { bg: "#ECFDF5", text: "#047857" },
  SHOP: { bg: "#FFF7ED", text: "#c2410c" },
  OFFICE: { bg: "#F3F4F6", text: "#4b5563" },
};

/** Group stations by stage for table-first station map. */
export function stationsByStage(): Record<Station["stage"], Station[]> {
  const result: Record<string, Station[]> = {
    DSG: [],
    PRT: [],
    TRB: [],
    CAS: [],
    BNH: [],
    QC: [],
    CARATS: [],
    SHOP: [],
    OFFICE: [],
  };
  for (const s of getAllStations()) {
    result[s.stage].push(s);
  }
  return result as Record<Station["stage"], Station[]>;
}

/* ─── CRUD overlay (Settings → Stations) ─────────────────────────────
   Three flavours of change land in this overlay:

   1. Overrides — patches applied over a seed station (any field).
      Editing the display label or moving a station to a new location
      both write here. Merged on read.
   2. Created — brand-new stations (no seed entry). Appended to the list
      after seed + overrides.
   3. Deleted — soft-delete marker. Seed station IDs listed here are
      hidden from `getAllStations()` but remain resolvable via
      `getStationIncludingDeleted(id)` so historical RfidEvent /
      TagReaderSnapshot references still resolve their station label.

   All three live under one key so restores / exports stay atomic.
   Mirrors the User CRUD pattern in `src/data/users.ts`.

   See src/docs/briefs/operations-stations.md. */

const STATIONS_STORE_KEY = "sprks.stations.v1";
const STATIONS_EVENT = "sprks-stations-changed";

/* Live-mode cache populated by useOperations(). When set, getAllStations()
   serves from here and mutations write through Supabase. */
let liveStationsCache: Map<string, Station> | null = null;

function dispatchStationsChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(STATIONS_EVENT));
}

export function hydrateStations(
  rows: Array<{ id?: string; data?: unknown }>,
): void {
  const map = new Map<string, Station>();
  for (const row of rows) {
    if (!row || typeof row.id !== "string") continue;
    const d = (row.data as Station | undefined) ?? null;
    if (!d) continue;
    map.set(row.id, { ...d, id: row.id });
  }
  liveStationsCache = map;
  dispatchStationsChange();
}

export function resetStationsCache(): void {
  liveStationsCache = null;
  dispatchStationsChange();
}

function stationToRowPayload(s: Station): Record<string, unknown> {
  return {
    id: s.id,
    label: s.label ?? s.id,
    stage: s.stage ?? null,
    entity: typeof s.entity === "string" ? s.entity.toLowerCase() : null,
    reader_id: s.readerId ?? null,
    nfc_reader_id: s.nfcReaderId ?? null,
    scale_id: s.scaleId ?? null,
    gate_flags: s.isGate ? ["gate"] : [],
    external_flags: s.isExternal ? ["external"] : [],
    mode: s.mode ?? "simulated",
    last_seen_at: s.lastSeenAt ?? null,
    data: s,
  };
}

/** Any patchable field. `id` is immutable — never patch through here. */
export type StationOverride = Partial<Omit<Station, "id">>;

type StationsStore = {
  overrides: Record<string, StationOverride>;
  created: Station[];
  deleted: string[];
};

const EMPTY_STATIONS_STORE: StationsStore = {
  overrides: {},
  created: [],
  deleted: [],
};

function readStationsStore(): StationsStore {
  if (typeof window === "undefined") return EMPTY_STATIONS_STORE;
  try {
    const raw = window.localStorage.getItem(STATIONS_STORE_KEY);
    if (!raw) return EMPTY_STATIONS_STORE;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return {
        overrides: parsed.overrides ?? {},
        created: Array.isArray(parsed.created) ? parsed.created : [],
        deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [],
      };
    }
    return EMPTY_STATIONS_STORE;
  } catch {
    return EMPTY_STATIONS_STORE;
  }
}

function writeStationsStore(next: StationsStore) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STATIONS_STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(STATIONS_EVENT));
  } catch {
    /* localStorage can fail in private mode / quota — swallow and keep UI alive */
  }
}

function applyStationOverride(s: Station): Station {
  const o = readStationsStore().overrides[s.id];
  if (!o) return s;
  return { ...s, ...o };
}

/** Every visible station — Supabase-backed when live, else seed +
 *  created with overrides applied, minus soft-deleted seeds. */
export function getAllStations(): Station[] {
  if (liveStationsCache) {
    /* Live (Supabase) path. The stations table is bootstrapped from
       the seed set ONCE; a seed read point added to the code AFTER
       that bootstrap (e.g. the BR vault safe / weigh point shipped
       2026-05-18) would otherwise never appear on the live site.
       Union in any seed whose id isn't in the live cache so newly
       shipped seed read points show without a manual DB insert or a
       localStorage clear. Live rows still win for ids that exist in
       both — this only ADDS missing seeds, never overrides. */
    const live = Array.from(liveStationsCache.values());
    const liveIds = new Set(live.map((st) => st.id));
    const s = readStationsStore();
    const missingSeeds = stations
      .filter((st) => !liveIds.has(st.id) && !s.deleted.includes(st.id))
      .map(applyStationOverride);
    return [...live, ...missingSeeds];
  }
  const s = readStationsStore();
  const seeds = stations
    .filter((st) => !s.deleted.includes(st.id))
    .map(applyStationOverride);
  return [...seeds, ...s.created];
}

/** Every station including soft-deleted seeds — for historical lookup
 *  (e.g. resolving an old TagReaderSnapshot's stationId to its label). */
export function getStationIncludingDeleted(id: string): Station | undefined {
  const created = readStationsStore().created.find((s) => s.id === id);
  if (created) return created;
  const seed = stations.find((s) => s.id === id);
  return seed ? applyStationOverride(seed) : undefined;
}

/** Resolve a station target string for audit entries. */
function stationTarget(stationId: string): string {
  const all = getAllStations();
  const st = all.find((x) => x.id === stationId);
  return st ? `${st.label} (${stationId})` : stationId;
}

/** Replace the entire override patch for a seed station, or replace a
 *  created station whole. */
export function patchStation(stationId: string, patch: StationOverride) {
  const target = stationTarget(stationId);

  if (liveStationsCache) {
    const existing = liveStationsCache.get(stationId);
    if (!existing) return;
    const merged: Station = { ...existing, ...patch, id: stationId };
    liveStationsCache.set(stationId, merged);
    dispatchStationsChange();
    void upsertRow("stations", stationToRowPayload(merged)).catch((err) => {
      console.error("[stations] upsert failed", err);
    });
    addAuditEntry({
      action: "Edited station",
      target,
      category: "stations",
      ...getCurrentActorInfo(),
    });
    return;
  }

  const s = readStationsStore();
  const createdIdx = s.created.findIndex((st) => st.id === stationId);
  if (createdIdx >= 0) {
    s.created[createdIdx] = { ...s.created[createdIdx], ...patch } as Station;
    writeStationsStore(s);
    addAuditEntry({
      action: "Edited station",
      target,
      category: "stations",
      ...getCurrentActorInfo(),
    });
    return;
  }
  if (Object.keys(patch).length === 0) {
    delete s.overrides[stationId];
  } else {
    s.overrides[stationId] = patch;
  }
  writeStationsStore(s);
  addAuditEntry({
    action: "Edited station",
    target,
    category: "stations",
    ...getCurrentActorInfo(),
  });
}

/** Append a brand-new station. */
export function createStation(station: Station) {
  if (liveStationsCache) {
    if (liveStationsCache.has(station.id)) {
      throw new Error(`Station id already exists: ${station.id}`);
    }
    liveStationsCache.set(station.id, station);
    dispatchStationsChange();
    void upsertRow("stations", stationToRowPayload(station)).catch((err) => {
      console.error("[stations] create failed", err);
    });
    addAuditEntry({
      action: "Added station",
      target: `${station.label} (${station.id})`,
      category: "stations",
      ...getCurrentActorInfo(),
    });
    return;
  }

  const s = readStationsStore();
  const dup =
    s.created.some((st) => st.id === station.id) ||
    stations.some((st) => st.id === station.id);
  if (dup) {
    throw new Error(`Station id already exists: ${station.id}`);
  }
  s.created.push(station);
  s.deleted = s.deleted.filter((id) => id !== station.id);
  writeStationsStore(s);
  addAuditEntry({
    action: "Added station",
    target: `${station.label} (${station.id})`,
    category: "stations",
    ...getCurrentActorInfo(),
  });
}

/** Remove a station. Live: hard delete from Supabase. Legacy: soft-delete
 *  seeds, hard-delete created. */
export function deleteStation(stationId: string) {
  const target = stationTarget(stationId);

  if (liveStationsCache) {
    if (!liveStationsCache.has(stationId)) return;
    liveStationsCache.delete(stationId);
    dispatchStationsChange();
    void deleteByKey("stations", "id", stationId).catch((err) => {
      console.error("[stations] delete failed", err);
    });
    addAuditEntry({
      action: "Removed station",
      target,
      category: "stations",
      ...getCurrentActorInfo(),
    });
    return;
  }

  const s = readStationsStore();
  const createdIdx = s.created.findIndex((st) => st.id === stationId);
  if (createdIdx >= 0) {
    s.created.splice(createdIdx, 1);
    delete s.overrides[stationId];
  } else if (stations.some((st) => st.id === stationId)) {
    if (!s.deleted.includes(stationId)) s.deleted.push(stationId);
  }
  writeStationsStore(s);
  addAuditEntry({
    action: "Removed station",
    target,
    category: "stations",
    ...getCurrentActorInfo(),
  });
}

/** Un-delete a soft-deleted seed station. Live mode: not supported —
 *  hard deletes are irreversible from the UI. */
export function restoreStation(stationId: string) {
  if (liveStationsCache) return;
  const s = readStationsStore();
  s.deleted = s.deleted.filter((id) => id !== stationId);
  writeStationsStore(s);
  addAuditEntry({
    action: "Restored station",
    target: stationTarget(stationId),
    category: "stations",
    ...getCurrentActorInfo(),
  });
}

export function isStationDeleted(stationId: string): boolean {
  return readStationsStore().deleted.includes(stationId);
}

/** Reactive station list — triggers re-render on any edit / create /
 *  delete / restore. Mirrors the `useAllUsers` pattern in users.ts:
 *  first render returns the seed (stable across SSR); useEffect
 *  subscribes on mount, hydrates from localStorage, listens for
 *  the change event. */
export function useAllStations(): Station[] {
  const [list, setList] = useState<Station[]>(stations);
  useEffect(() => {
    const sync = () => setList(getAllStations());
    sync();
    window.addEventListener(STATIONS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(STATIONS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return list;
}
