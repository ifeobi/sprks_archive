/* ═══ RFID — types + mock fixtures ═══
   Phase A mock data. Phase B: replace with API endpoint backed by Atlas tables
   (ParcelBag, BagTare, RfidLocation, RfidScanEvent).

   Design: frontend-first with a simulated event stream. Types named to match
   existing Atlas tables so the backend swap is drop-in.

   Scope:
   - RfidTag (EPC + binding + history)
   - Station (physical scan point — 28 Jewels + 2 Carats + 1 SampleRetailCo)
   - Reader (UHF + NFC hardware)
   - Scale (Sartorius / A&D / Ohaus / Kern)
   - RfidEvent (ENTER/EXIT presence change)
   - WeighReading (scale capture with tare math)
   - NfcCardTap (operator identification)
   - TagReaderSnapshot (one-shot tag inventory)
   - ParcelBag + BagTare (physical parcel container)
   - StepExecution (Jewels station history per piece/batch)
   - AtelierPick (Carats → Jewels internal movement)
   - OperatorCard (NFC card → ASSIGNEES code)
*/
/* eslint-disable */

import { ASSIGNEES } from "@/data/jewels-settings";
import { formatNumber as fmtNum, readLocaleFromStorage } from "@/lib/format";

/* ═══ CORE TYPES ═══ */

export type RfidBand = "ETSI" | "HF_13.56";

export type TagBoundType =
  | "PIECE"
  | "BATCH"
  | "JOB"
  | "STONE" // single loose stone (BR Carats intake) — was mislabelled PARCEL before 2026-07-02
  | "PARCEL"
  | "SUBPARCEL"
  | "BAG"
  | "OPERATOR"
  | "UNBOUND";

export type TagType = "Xerafy Pico-On" | "Dogbone-M730" | "Operator NFC Card" | "Other";

export type TagStatus = "active" | "retired" | "damaged" | "recycled";

export type TagLifecycleState =
  | "provisioned"
  | "bound"
  | "stale"
  | "retired"
  | "recycled";

export type TagBindingAction =
  | "provision"
  | "bind"
  | "unbind"
  | "rebind"
  | "retire"
  | "recycle";

export type TagBindingHistory = {
  at: string; // ISO
  action: TagBindingAction;
  fromBoundId?: string | null;
  toBoundId?: string | null;
  byOperator?: string; // ASSIGNEES code
  note?: string;
};

export type RfidTag = {
  tagId: string; // EPC as hex, e.g. "E200341CDC03011874300420"
  band: RfidBand;
  isOnMetal: boolean;
  tagType: TagType;
  qrText: string; // same ID dash-separated
  boundType: TagBoundType;
  boundId: string | null;
  /** Server-authoritative bind timestamp — present on registry rows that
      came through the server; absent on local-only/seed rows. */
  boundAt?: string | null;
  createdAt: string;
  status: TagStatus;
  lifecycle: TagLifecycleState;
  history: TagBindingHistory[];
};

/* ═══ STATION / READER / SCALE ═══ */

export type StationStage =
  | "DSG"
  | "PRT"
  | "TRB"
  | "CAS"
  | "BNH"
  | "QC"
  | "CARATS"
  | "SHOP"
  | "OFFICE";

export type StationEntity = "BR" | "OJ" | "AA" | "AJ" | "GD";

/* What a read point IS, behaviourally (RFID restructure 2026-05-18,
   briefs/rfid-section-restructure.md §5):
   - "transactional" — a weigh/scan event point (the default; almost
     every station). Fires discrete events when an operator works it.
   - "continuous"    — an always-reading point. The safe: it reads its
     boxes at all times so its contents are LIVE stock, and any
     safe-vs-SPRKS mismatch is an instant anomaly (Phase 4). */
export type StationRole = "transactional" | "continuous";

/* How a read point talks back to the person standing at it:
   - "screen" — a screen at the point (BR diamond weigh: few, high
     value, deliberate — worth a screen). Phase 5.
   - "lights" — light + beep only (the OJ atelier: ~20 readers, a
     screen per point isn't viable — see brief §10 open question).
   - "silent" — headless. The safe just reads; nobody stands at it. */
export type StationFeedbackMode = "screen" | "lights" | "silent";

export type Station = {
  id: string; // "D1", "W1", "B3e", "CARATS-BOX-01", "GD-BOX-01"
  label: string;
  stage: StationStage;
  entity: StationEntity;
  location: string;
  readerId: string | null;
  nfcReaderId: string | null; // separate NFC reader for operator ID (13.56 MHz)
  scaleId: string | null;
  isGate: boolean; // true for W1/W2
  isExternal: boolean; // true for B3e/ST2e/ST3e
  mode: "live" | "simulated" | "offline";
  lastSeenAt: string | null;
  expectedDefaultOperator?: string; // ASSIGNEES code for seed data display
  /* Optional — undefined means "not set yet". Resolve through
     stationRole() / stationFeedbackMode() so legacy/persisted rows
     without the fields still behave. Persist for free: stationToRow
     serialises the whole Station into the `data` jsonb (no migration). */
  role?: StationRole;
  feedbackMode?: StationFeedbackMode;
  /* Only meaningful for a continuous (safe) read point: the tag ids
     SPRKS believes are physically inside this safe. The safe reads its
     contents at all times; expected-but-not-read or read-but-not-
     expected becomes an instant safe-vs-SPRKS anomaly. RFID
     restructure 2026-05-18 §4. */
  safeExpected?: string[];
  notes?: string;
};

/** Role with the safe-default applied. Untagged read points are
    transactional — the overwhelming common case. */
export function stationRole(s: Pick<Station, "role">): StationRole {
  return s.role ?? "transactional";
}

/** Feedback mode with a sensible default that matches the brief: a
    continuous (safe) point nobody stands at is silent; every other
    untagged point defaults to "lights" (the atelier/bench floor is
    the common case — light + beep, no screen). "screen" is the
    deliberate exception for the few high-value BR diamond weigh
    points and must be set explicitly. Defaulting to "screen" would
    wrongly list ~every read point as a weigh-screen. */
export function stationFeedbackMode(
  s: Pick<Station, "role" | "feedbackMode">,
): StationFeedbackMode {
  if (s.feedbackMode) return s.feedbackMode;
  return stationRole(s) === "continuous" ? "silent" : "lights";
}

export const STATION_ROLE_LABEL: Record<StationRole, string> = {
  transactional: "Transactional",
  continuous: "Continuous (safe)",
};

export const STATION_FEEDBACK_LABEL: Record<StationFeedbackMode, string> = {
  screen: "Screen",
  lights: "Lights + beep",
  silent: "Silent (headless)",
};

export type ReaderModel =
  | "Impinj R700"
  | "Zebra FX9600"
  | "ThingMagic M6E-Nano"
  | "Pi+PN532 (NFC)"
  | "USB HID";

export type Reader = {
  id: string;
  model: ReaderModel;
  bandwidth: "UHF" | "NFC";
  band: RfidBand;
  transport: "PoE" | "WiFi" | "USB" | "GSM";
  ip?: string;
  apiType: "MQTT" | "HTTP" | "HID";
  powerDbm?: number;
  antennaPorts?: number;
  firmware?: string;
  location: string;
  status: "online" | "offline" | "degraded";
  lastHeartbeatAt: string | null;
};

export type ScaleModel =
  | "Sartorius GEM 1100 S"
  | "A&D FX-300i"
  | "Ohaus Adventurer"
  | "Kern EG 2200-2NM"
  | "Mettler Toledo XPE205";

export type Scale = {
  id: string;
  model: ScaleModel;
  unit: "g"; // all scales are gram-native
  precision: number; // 0.001 typical
  presetTareSupported: boolean;
  transport: "RS-232" | "USB" | "Bluetooth";
  connectedTo: string; // reader/edge box id
  lastCalibrationAt: string | null;
  nextCalibrationDueAt: string | null;
  status: "online" | "offline" | "needs_calibration";
};

/* ═══ EVENTS ═══ */

export type RfidDirection = "ENTER" | "EXIT";

export type RfidEvent = {
  id: string;
  tagId: string;
  stationId: string;
  readerId: string;
  direction: RfidDirection;
  rssi: number; // -30 to -80 typical
  ts: string;
  operatorCardId: string | null;
  resolvedBoundType?: TagBoundType;
  resolvedBoundId?: string;
  /** TRUE for events created in-app (simulator, hand-driven actions, bind
      commissioning) via `emitRfidEvent`; absent/false for PHYSICAL reads that
      arrive through the ingestion route → server bridge. Lets consumers key
      on provenance explicitly instead of sniffing tag text — e.g. training
      auto-route may move a card only for a synthetic read, never a physical
      one. Client-side only; does not round-trip the DB (a hydrated event
      reads as physical, which is the safe default for routing). */
  synthetic?: boolean;
};

export type WeighMode = "bowl-tare" | "bag-tare" | "loose-pour";

export type WeighOwnerType = "PIECE" | "BATCH" | "JOB" | "PARCEL" | "SUBPARCEL" | "BAG";

export type WeighReading = {
  id: string;
  stationId: string;
  scaleId: string;
  tagId: string | null;
  ownerType: WeighOwnerType;
  ownerId: string;
  grossG: number;
  grossCt: number; // grossG * 5
  tareG: number;
  netG: number;
  netCt: number; // netG * 5
  mode: WeighMode;
  operatorCardId: string | null;
  ts: string;
  stable: boolean;
  notes?: string;
  overrideReason?: string;
};

export type NfcCardTap = {
  id: string;
  cardId: string; // 7-byte UID, colon separated
  stationId: string;
  readerId: string;
  operatorCode: string | null; // resolved ASSIGNEES code
  ts: string;
};

export type TagReaderSnapshot = {
  id: string;
  stationId: string;
  takenAt: string;
  tagsPresent: string[]; // tagId[]
  readerReportedCount: number;
  durationMs: number;
  triggeredByOperator: string | null;
};

/** @deprecated Renamed to `TagReaderSnapshot` (2026-04-28). Alias kept so
 *  `src/logic/rfidEventStore.ts` keeps compiling until Ife migrates to the
 *  new name. See `src/docs/briefs/tag-reader-rename.md`. */
export type BoxReaderSnapshot = TagReaderSnapshot;

/* ═══ PARCEL BAGS + TARES ═══ */

export type ParcelBagType = "zip" | "paper" | "screw-top" | "envelope";

export type ParcelBag = {
  id: string;
  parcelId: string; // FK to parcels.ts
  subParcelId: string | null;
  rfidTagId: string;
  qrText: string;
  bagType: ParcelBagType;
  tareId: string;
  createdAt: string;
  createdByOperator: string | null;
  location: string; // "BR-AV-1-SAFE-3", "GD-PARIS-SAFE-A"
  holdingEntity: "BR" | "OJ" | "GD";
  status: "active" | "retired" | "damaged";
  lastSeenAt: string | null;
  lastSeenStationId: string | null;
};

export type BagTareOverride = {
  at: string;
  reason: string;
  previousTareG: number;
  newTareG: number;
  byOperator: string;
};

export type BagTare = {
  id: string;
  bagId: string;
  rfidTagId: string;
  tareG: number;
  capturedAt: string;
  capturedOnScaleId: string;
  capturedByOperator: string | null;
  overrides: BagTareOverride[];
  status: "valid" | "recaptured" | "invalidated";
};

/* ═══ PRODUCTION STEP EXECUTION ═══ */

export type StepStatus =
  | "pending"
  | "in_progress"
  | "done"
  | "blocked"
  | "pending_qc";

export type StepExecution = {
  id: string;
  jobId: string;
  ownerType: "PIECE" | "BATCH";
  ownerId: string;
  stepId: string;
  stationId: string;
  status: StepStatus;
  startTs: string | null;
  endTs: string | null;
  durationS: number | null;
  operatorCardId: string | null;
  operatorCode: string | null;
  rfidEventEnter: string | null;
  rfidEventExit: string | null;
  weighReadingId: string | null;
  notes: string | null;
};

export type WeightStatus = "Unknown" | "Estimated" | "Actual";

/* ═══ ATELIER PICK (Carats → Jewels) ═══ */

export type AtelierPickPurpose = "job" | "general" | "rework";
export type AtelierPickStatus = "draft" | "confirmed" | "reversed";

export type AtelierPick = {
  id: string;
  parcelId: string;
  subParcelId: string | null;
  bagId: string;
  pickedAt: string;
  pickedByOperator: string; // ASSIGNEES code
  pickedCt: number;
  pickedPcs: number | null;
  weighReadingBeforeId: string;
  weighReadingAfterId: string;
  jobId: string | null;
  jobLabel: string | null; // cached for display
  purpose: AtelierPickPurpose;
  status: AtelierPickStatus;
  reversedByPickId: string | null;
  note?: string;
};

/* ═══ OPERATOR CARDS ═══ */

export type OperatorCard = {
  id: string; // NFC UID 04:A1:B2:C3:D4:E5:F6
  issuedTo: string; // ASSIGNEES code
  issuedAt: string;
  status: "active" | "lost" | "retired";
  label: string;
  permittedStations: string[] | "*";
};

/* ═══ MOCK FIXTURES ═══ */

const nowIso = () => new Date().toISOString();
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const tsAgo = (ms: number) => new Date(Date.now() - ms).toISOString();

/* ─── Operator NFC cards ─── */

export const operatorCards: OperatorCard[] = [
  {
    id: "04:A1:B2:C3:D4:E5:F6",
    issuedTo: "DT",
    issuedAt: "2024-09-02T08:00:00.000Z",
    status: "active",
    label: "Dima · office door 2024",
    permittedStations: "*",
  },
  {
    id: "04:B2:C3:D4:E5:F6:A7",
    issuedTo: "MG",
    issuedAt: "2024-09-02T08:00:00.000Z",
    status: "active",
    label: "Maga · goldsmith",
    permittedStations: ["B1", "W1", "W2", "ST1", "F1", "R1", "E1"],
  },
  {
    id: "04:C3:D4:E5:F6:A7:B8",
    issuedTo: "AC",
    issuedAt: "2024-09-02T08:00:00.000Z",
    status: "active",
    label: "Achmet · goldsmith",
    permittedStations: ["B2", "W1", "W2", "ST1", "F1", "R1", "E1"],
  },
  {
    id: "04:D4:E5:F6:A7:B8:C9",
    issuedTo: "RZ",
    issuedAt: "2024-09-02T08:00:00.000Z",
    status: "active",
    label: "Ramzan · setter",
    permittedStations: ["ST1", "W2", "F1"],
  },
  {
    id: "04:E5:F6:A7:B8:C9:D0",
    issuedTo: "JN",
    issuedAt: "2025-02-14T08:00:00.000Z",
    status: "active",
    label: "Jun · shipping",
    permittedStations: ["OFFICE", "CARATS-BOX-01", "CARATS-SINGLES-BOX-01", "GD-BOX-01"],
  },
  {
    id: "04:F6:A7:B8:C9:D0:E1",
    issuedTo: "BA",
    issuedAt: "2024-09-02T08:00:00.000Z",
    status: "active",
    label: "Ben · cockpit",
    permittedStations: "*",
  },
  {
    id: "04:11:22:33:44:55:66",
    issuedTo: "GO", // Gosha — to be added to ASSIGNEES
    issuedAt: "2025-11-10T08:00:00.000Z",
    status: "active",
    label: "Gosha · external workshop",
    permittedStations: ["B3e"],
  },
  {
    id: "04:22:33:44:55:66:77",
    issuedTo: "LA", // Laurent — SampleRetailCo
    issuedAt: "2025-06-15T08:00:00.000Z",
    status: "active",
    label: "Laurent · SampleRetailCo",
    permittedStations: ["GD-BOX-01"],
  },
  {
    id: "04:33:44:55:66:77:88",
    issuedTo: "CZ", // Charles Ziegler — Paris agent
    issuedAt: "2025-09-01T08:00:00.000Z",
    status: "active",
    label: "Charles Ziegler · Paris agent",
    permittedStations: ["GD-BOX-01"],
  },
  {
    id: "04:44:55:66:77:88:99",
    issuedTo: "RA", // RAZ — external setter
    issuedAt: "2025-11-10T08:00:00.000Z",
    status: "active",
    label: "RAZ · external setter",
    permittedStations: ["ST2e"],
  },
];

/** ASSIGNEES registry extension — external operators not yet in jewels-settings.ts */
export const EXTENDED_ASSIGNEES: Record<string, string> = {
  ...ASSIGNEES,
  GO: "Gosha",
  LA: "Laurent",
  CZ: "Charles Ziegler",
  RA: "RAZ",
  ST3: "Setter 3 — external",
};

export function operatorNameFor(code: string | null | undefined): string {
  if (!code) return "—";
  return EXTENDED_ASSIGNEES[code] ?? code;
}

export function cardById(cardId: string): OperatorCard | undefined {
  return operatorCards.find((c) => c.id === cardId);
}

export function cardForOperator(operatorCode: string): OperatorCard | undefined {
  return operatorCards.find((c) => c.issuedTo === operatorCode);
}

/* ─── Readers ─── */

export const readers: Reader[] = [
  /* Jewels station UHF readers — enterprise Impinj R700 per §4.1 BOM */
  ...[
    "D1", "P1", "P2", "P3", "T1", "T2", "T3", "C1", "C2", "C3",
    "W1", "B1", "B2", "B4", "B5", "W2", "ST1", "F1", "R1", "E1", "W3", "Q1",
  ].map((st, i) => ({
    id: `RDR-${st}-01`,
    model: "Impinj R700" as ReaderModel,
    bandwidth: "UHF" as const,
    band: "ETSI" as RfidBand,
    transport: "PoE" as const,
    ip: `10.10.5.${20 + i}`,
    apiType: "MQTT" as const,
    powerDbm: 30,
    antennaPorts: 4,
    firmware: "r700-8.0.1",
    location: "Antwerp · Hoveniersstraat 19 · 2nd floor · Atelier",
    status: "online" as const,
    lastHeartbeatAt: tsAgo(HOUR_MS * 0.02),
  })),
  /* External stations — Pi-centric portable */
  {
    id: "RDR-B3e-01",
    model: "ThingMagic M6E-Nano",
    bandwidth: "UHF",
    band: "ETSI",
    transport: "WiFi",
    ip: "192.168.4.12",
    apiType: "HTTP",
    powerDbm: 27,
    antennaPorts: 1,
    firmware: "m6e-1.13.2",
    location: "Antwerp · External · Gosha workshop",
    status: "online",
    lastHeartbeatAt: tsAgo(HOUR_MS * 0.2),
  },
  {
    id: "RDR-ST2e-01",
    model: "ThingMagic M6E-Nano",
    bandwidth: "UHF",
    band: "ETSI",
    transport: "WiFi",
    ip: "192.168.4.14",
    apiType: "HTTP",
    powerDbm: 27,
    antennaPorts: 1,
    firmware: "m6e-1.13.2",
    location: "Antwerp · External · RAZ atelier",
    status: "online",
    lastHeartbeatAt: tsAgo(HOUR_MS * 0.5),
  },
  {
    id: "RDR-ST3e-01",
    model: "ThingMagic M6E-Nano",
    bandwidth: "UHF",
    band: "ETSI",
    transport: "WiFi",
    ip: "192.168.4.16",
    apiType: "HTTP",
    powerDbm: 27,
    antennaPorts: 1,
    firmware: "m6e-1.13.1",
    location: "Antwerp · External · Setter 3",
    status: "degraded",
    lastHeartbeatAt: tsAgo(HOUR_MS * 2),
  },
  /* Carats Parcels Tag Reader — high-density for 100+ simultaneous tags */
  {
    id: "RDR-BOX-BR-01",
    model: "Impinj R700",
    bandwidth: "UHF",
    band: "ETSI",
    transport: "PoE",
    ip: "10.10.4.10",
    apiType: "MQTT",
    powerDbm: 30,
    antennaPorts: 4,
    firmware: "r700-8.0.1",
    location: "Antwerp · Hoveniersstraat 19 · 1st floor · SampleTradingCo",
    status: "online",
    lastHeartbeatAt: tsAgo(HOUR_MS * 0.03),
  },
  /* Carats Singles bulk box — smaller Pi-centric */
  {
    id: "RDR-BOX-SGL-01",
    model: "ThingMagic M6E-Nano",
    bandwidth: "UHF",
    band: "ETSI",
    transport: "USB",
    apiType: "HTTP",
    powerDbm: 25,
    antennaPorts: 4,
    firmware: "m6e-1.13.2",
    location: "Antwerp · Hoveniersstraat 19 · 1st floor · Singles desk",
    status: "online",
    lastHeartbeatAt: tsAgo(HOUR_MS * 0.04),
  },
  /* SampleRetailCo Tag Reader — Pi-centric portable */
  {
    id: "RDR-BOX-GD-01",
    model: "ThingMagic M6E-Nano",
    bandwidth: "UHF",
    band: "ETSI",
    transport: "WiFi",
    ip: "192.168.10.12",
    apiType: "HTTP",
    powerDbm: 27,
    antennaPorts: 4,
    firmware: "m6e-1.13.2",
    location: "Paris · Rue Cadet · SampleRetailCo",
    status: "online",
    lastHeartbeatAt: tsAgo(HOUR_MS * 0.08),
  },
  /* NFC readers — separate PN532 modules for operator card taps */
  ...["D1", "W1", "W2", "W3", "Q1", "CARATS-BOX-01", "GD-BOX-01"].map((st, i) => ({
    id: `NFC-${st}-01`,
    model: "Pi+PN532 (NFC)" as ReaderModel,
    bandwidth: "NFC" as const,
    band: "HF_13.56" as RfidBand,
    transport: "USB" as const,
    apiType: "HTTP" as const,
    location:
      st === "GD-BOX-01"
        ? "Paris · Rue Cadet"
        : st.startsWith("CARATS")
        ? "Antwerp · Hoveniersstraat 19 · 1st floor"
        : "Antwerp · Hoveniersstraat 19 · 2nd floor",
    status: "online" as const,
    lastHeartbeatAt: tsAgo(HOUR_MS * (0.02 + i * 0.01)),
  })),
];

export function readerById(id: string): Reader | undefined {
  return readers.find((r) => r.id === id);
}

/* ─── Scales ─── */

export const scales: Scale[] = [
  {
    id: "SCALE-W1-01",
    model: "A&D FX-300i",
    unit: "g",
    precision: 0.001,
    presetTareSupported: true,
    transport: "RS-232",
    connectedTo: "RDR-W1-01",
    lastCalibrationAt: "2026-03-18T09:00:00.000Z",
    nextCalibrationDueAt: "2026-06-18T09:00:00.000Z",
    status: "online",
  },
  {
    id: "SCALE-W2-01",
    model: "Ohaus Adventurer",
    unit: "g",
    precision: 0.001,
    presetTareSupported: true,
    transport: "USB",
    connectedTo: "RDR-W2-01",
    lastCalibrationAt: "2026-03-22T09:00:00.000Z",
    nextCalibrationDueAt: "2026-06-22T09:00:00.000Z",
    status: "online",
  },
  {
    id: "SCALE-W3-01",
    model: "Kern EG 2200-2NM",
    unit: "g",
    precision: 0.001,
    presetTareSupported: false,
    transport: "USB",
    connectedTo: "RDR-W3-01",
    lastCalibrationAt: "2026-02-05T09:00:00.000Z",
    nextCalibrationDueAt: "2026-05-05T09:00:00.000Z",
    status: "needs_calibration",
  },
  {
    id: "SCALE-BOX-BR-01",
    model: "Sartorius GEM 1100 S",
    unit: "g",
    precision: 0.001,
    presetTareSupported: true,
    transport: "RS-232",
    connectedTo: "RDR-BOX-BR-01",
    lastCalibrationAt: "2026-04-01T09:00:00.000Z",
    nextCalibrationDueAt: "2026-07-01T09:00:00.000Z",
    status: "online",
  },
  {
    id: "SCALE-BOX-GD-01",
    model: "A&D FX-300i",
    unit: "g",
    precision: 0.001,
    presetTareSupported: true,
    transport: "USB",
    connectedTo: "RDR-BOX-GD-01",
    lastCalibrationAt: "2026-03-30T09:00:00.000Z",
    nextCalibrationDueAt: "2026-06-30T09:00:00.000Z",
    status: "online",
  },
];

export function scaleById(id: string): Scale | undefined {
  return scales.find((s) => s.id === id);
}

/* ─── Tags ─── */

/** Helper to make a clean EPC hex string dash-separated for QR */
const qrOf = (tagId: string): string =>
  tagId.replace(/(.{4})/g, "$1-").slice(0, -1).toUpperCase();

export const rfidTags: RfidTag[] = [
  /* ── 10 on-metal piece tags (Xerafy Pico-On) bound to Jewels jobs ── */
  {
    tagId: "E280112000000000A0010401",
    band: "ETSI",
    isOnMetal: true,
    tagType: "Xerafy Pico-On",
    qrText: qrOf("E280112000000000A0010401"),
    boundType: "PIECE",
    boundId: "PIECE-WO26-142",
    createdAt: "2026-04-08T08:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-04-08T08:00:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-04-08T08:02:11.000Z", action: "bind", toBoundId: "PIECE-WO26-142", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280112000000000A0010402",
    band: "ETSI",
    isOnMetal: true,
    tagType: "Xerafy Pico-On",
    qrText: qrOf("E280112000000000A0010402"),
    boundType: "PIECE",
    boundId: "PIECE-WO26-136",
    createdAt: "2026-03-22T09:10:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-03-22T09:10:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-03-22T09:12:03.000Z", action: "bind", toBoundId: "PIECE-WO26-136", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280112000000000A0010403",
    band: "ETSI",
    isOnMetal: true,
    tagType: "Xerafy Pico-On",
    qrText: qrOf("E280112000000000A0010403"),
    boundType: "PIECE",
    boundId: "PIECE-WO26-140",
    createdAt: "2026-04-02T11:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-04-02T11:00:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-04-02T11:01:12.000Z", action: "bind", toBoundId: "PIECE-WO26-140", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280112000000000A0010404",
    band: "ETSI",
    isOnMetal: true,
    tagType: "Xerafy Pico-On",
    qrText: qrOf("E280112000000000A0010404"),
    boundType: "PIECE",
    boundId: "PIECE-WO26-134",
    createdAt: "2026-03-20T13:45:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-03-20T13:45:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-03-20T13:46:24.000Z", action: "bind", toBoundId: "PIECE-WO26-134", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280112000000000A0010405",
    band: "ETSI",
    isOnMetal: true,
    tagType: "Xerafy Pico-On",
    qrText: qrOf("E280112000000000A0010405"),
    boundType: "PIECE",
    boundId: "PIECE-WO26-125",
    createdAt: "2026-03-12T14:20:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-03-12T14:20:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-03-12T14:22:01.000Z", action: "bind", toBoundId: "PIECE-WO26-125", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280112000000000A0010406",
    band: "ETSI",
    isOnMetal: true,
    tagType: "Xerafy Pico-On",
    qrText: qrOf("E280112000000000A0010406"),
    boundType: "PIECE",
    boundId: "PIECE-WO26-128",
    createdAt: "2026-04-04T10:30:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-04-04T10:30:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-04-04T10:31:52.000Z", action: "bind", toBoundId: "PIECE-WO26-128", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280112000000000A0010407",
    band: "ETSI",
    isOnMetal: true,
    tagType: "Xerafy Pico-On",
    qrText: qrOf("E280112000000000A0010407"),
    boundType: "PIECE",
    boundId: "PIECE-WO26-138",
    createdAt: "2026-04-11T09:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-04-11T09:00:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-04-11T09:01:07.000Z", action: "bind", toBoundId: "PIECE-WO26-138", byOperator: "DT" },
    ],
  },
  /* ── Batch container tag (WO26-130 is a casting batch) ── */
  {
    tagId: "E280112000000000A0020001",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280112000000000A0020001"),
    boundType: "BATCH",
    boundId: "BATCH-WO26-130",
    createdAt: "2026-04-05T09:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-04-05T09:00:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-04-05T09:02:12.000Z", action: "bind", toBoundId: "BATCH-WO26-130", byOperator: "DT" },
    ],
  },
  /* ── Unbound spare on-metal tag ── */
  {
    tagId: "E280112000000000A0010408",
    band: "ETSI",
    isOnMetal: true,
    tagType: "Xerafy Pico-On",
    qrText: qrOf("E280112000000000A0010408"),
    boundType: "UNBOUND",
    boundId: null,
    createdAt: "2026-04-12T10:00:00.000Z",
    status: "active",
    lifecycle: "provisioned",
    history: [
      { at: "2026-04-12T10:00:00.000Z", action: "provision", byOperator: "DT" },
    ],
  },
  /* ── Damaged tag (retired) ── */
  {
    tagId: "E280112000000000A0010409",
    band: "ETSI",
    isOnMetal: true,
    tagType: "Xerafy Pico-On",
    qrText: qrOf("E280112000000000A0010409"),
    boundType: "UNBOUND",
    boundId: null,
    createdAt: "2025-12-10T10:00:00.000Z",
    status: "damaged",
    lifecycle: "retired",
    history: [
      { at: "2025-12-10T10:00:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-01-18T14:30:00.000Z", action: "bind", toBoundId: "PIECE-WO26-098", byOperator: "DT" },
      { at: "2026-02-14T11:22:00.000Z", action: "unbind", fromBoundId: "PIECE-WO26-098", byOperator: "MG", note: "Piece completed, tag removed" },
      { at: "2026-02-14T11:23:00.000Z", action: "retire", byOperator: "MG", note: "Tag bent during polish — cannot be read reliably" },
    ],
  },

  /* ── 15 paper bag tags (Dogbone-M730) for BR parcels ── */
  {
    tagId: "E280682000000000B1010001",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B1010001"),
    boundType: "BAG",
    boundId: "BAG-DS26-QJB-A",
    createdAt: "2026-02-14T09:12:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-02-14T09:12:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-02-14T09:13:12.000Z", action: "bind", toBoundId: "BAG-DS26-QJB-A", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B1010002",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B1010002"),
    boundType: "BAG",
    boundId: "BAG-DS26-QJB-B",
    createdAt: "2026-02-14T09:14:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-02-14T09:14:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-02-14T09:15:03.000Z", action: "bind", toBoundId: "BAG-DS26-QJB-B", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B1010003",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B1010003"),
    boundType: "BAG",
    boundId: "BAG-DS26-QJB-C",
    createdAt: "2026-02-14T09:16:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-02-14T09:16:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-02-14T09:17:11.000Z", action: "bind", toBoundId: "BAG-DS26-QJB-C", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B1010004",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B1010004"),
    boundType: "BAG",
    boundId: "BAG-DS23-C7FL-A",
    createdAt: "2025-11-08T10:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2025-11-08T10:00:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2025-11-08T10:02:14.000Z", action: "bind", toBoundId: "BAG-DS23-C7FL-A", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B1010005",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B1010005"),
    boundType: "BAG",
    boundId: "BAG-DS23-C7FL-B",
    createdAt: "2025-11-08T10:05:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2025-11-08T10:05:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2025-11-08T10:06:44.000Z", action: "bind", toBoundId: "BAG-DS23-C7FL-B", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B1010006",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B1010006"),
    boundType: "BAG",
    boundId: "BAG-DS25-4JK-A",
    createdAt: "2025-09-01T10:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2025-09-01T10:00:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2025-09-01T10:02:00.000Z", action: "bind", toBoundId: "BAG-DS25-4JK-A", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B1010007",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B1010007"),
    boundType: "BAG",
    boundId: "BAG-DS25-4JK-B",
    createdAt: "2025-09-01T10:04:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2025-09-01T10:04:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2025-09-01T10:05:44.000Z", action: "bind", toBoundId: "BAG-DS25-4JK-B", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B1010008",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B1010008"),
    boundType: "BAG",
    boundId: "BAG-DS25-PF5-A",
    createdAt: "2025-09-15T10:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2025-09-15T10:00:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2025-09-15T10:01:30.000Z", action: "bind", toBoundId: "BAG-DS25-PF5-A", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B1010009",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B1010009"),
    boundType: "BAG",
    boundId: "BAG-DS24-MK8-A",
    createdAt: "2024-04-10T09:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2024-04-10T09:00:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2024-04-10T09:02:00.000Z", action: "bind", toBoundId: "BAG-DS24-MK8-A", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B101000A",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B101000A"),
    boundType: "BAG",
    boundId: "BAG-DS26-QJB-D",
    createdAt: "2026-02-14T09:18:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-02-14T09:18:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-02-14T09:19:22.000Z", action: "bind", toBoundId: "BAG-DS26-QJB-D", byOperator: "DT" },
    ],
  },
  {
    tagId: "E280682000000000B101000B",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000B101000B"),
    boundType: "BAG",
    boundId: "BAG-DS26-QJB-E",
    createdAt: "2026-02-14T09:20:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-02-14T09:20:00.000Z", action: "provision", byOperator: "DT" },
      { at: "2026-02-14T09:21:04.000Z", action: "bind", toBoundId: "BAG-DS26-QJB-E", byOperator: "DT" },
    ],
  },
  /* ── SampleRetailCo bag tags — 8 for Paris inventory ── */
  {
    tagId: "E280682000000000C1010001",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000C1010001"),
    boundType: "BAG",
    boundId: "BAG-GD-INV-01",
    createdAt: "2026-03-18T10:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-03-18T10:00:00.000Z", action: "provision", byOperator: "LA" },
      { at: "2026-03-18T10:02:11.000Z", action: "bind", toBoundId: "BAG-GD-INV-01", byOperator: "LA" },
    ],
  },
  {
    tagId: "E280682000000000C1010002",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000C1010002"),
    boundType: "BAG",
    boundId: "BAG-GD-INV-02",
    createdAt: "2026-03-18T10:04:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-03-18T10:04:00.000Z", action: "provision", byOperator: "LA" },
      { at: "2026-03-18T10:05:22.000Z", action: "bind", toBoundId: "BAG-GD-INV-02", byOperator: "LA" },
    ],
  },
  {
    tagId: "E280682000000000C1010003",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000C1010003"),
    boundType: "BAG",
    boundId: "BAG-GD-INV-03",
    createdAt: "2026-02-02T11:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-02-02T11:00:00.000Z", action: "provision", byOperator: "LA" },
      { at: "2026-02-02T11:01:44.000Z", action: "bind", toBoundId: "BAG-GD-INV-03", byOperator: "LA" },
    ],
  },
  {
    tagId: "E280682000000000C1010004",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000C1010004"),
    boundType: "BAG",
    boundId: "BAG-GD-INV-04",
    createdAt: "2026-03-29T10:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-03-29T10:00:00.000Z", action: "provision", byOperator: "LA" },
      { at: "2026-03-29T10:01:15.000Z", action: "bind", toBoundId: "BAG-GD-INV-04", byOperator: "LA" },
    ],
  },
  {
    tagId: "E280682000000000C1010005",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000C1010005"),
    boundType: "BAG",
    boundId: "BAG-GD-INV-06",
    createdAt: "2026-02-05T11:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-02-05T11:00:00.000Z", action: "provision", byOperator: "LA" },
      { at: "2026-02-05T11:02:11.000Z", action: "bind", toBoundId: "BAG-GD-INV-06", byOperator: "LA" },
    ],
  },
  {
    tagId: "E280682000000000C1010006",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000C1010006"),
    boundType: "BAG",
    boundId: "BAG-GD-INV-09",
    createdAt: "2026-03-14T10:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-03-14T10:00:00.000Z", action: "provision", byOperator: "LA" },
      { at: "2026-03-14T10:01:30.000Z", action: "bind", toBoundId: "BAG-GD-INV-09", byOperator: "LA" },
    ],
  },
  {
    tagId: "E280682000000000C1010007",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000C1010007"),
    boundType: "BAG",
    boundId: "BAG-GD-INV-19",
    createdAt: "2026-04-02T10:00:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-04-02T10:00:00.000Z", action: "provision", byOperator: "LA" },
      { at: "2026-04-02T10:01:09.000Z", action: "bind", toBoundId: "BAG-GD-INV-19", byOperator: "LA" },
    ],
  },
  {
    tagId: "E280682000000000C1010008",
    band: "ETSI",
    isOnMetal: false,
    tagType: "Dogbone-M730",
    qrText: qrOf("E280682000000000C1010008"),
    boundType: "BAG",
    boundId: "BAG-GD-INV-20",
    createdAt: "2026-04-02T10:04:00.000Z",
    status: "active",
    lifecycle: "bound",
    history: [
      { at: "2026-04-02T10:04:00.000Z", action: "provision", byOperator: "LA" },
      { at: "2026-04-02T10:05:20.000Z", action: "bind", toBoundId: "BAG-GD-INV-20", byOperator: "LA" },
    ],
  },
];

export function tagById(tagId: string): RfidTag | undefined {
  return rfidTags.find((t) => t.tagId === tagId);
}

export function tagByBoundId(boundId: string): RfidTag | undefined {
  return rfidTags.find((t) => t.boundId === boundId);
}

/* ─── Parcel bags + bag tares ─── */

export const parcelBags: ParcelBag[] = [
  {
    id: "BAG-DS26-QJB-A",
    parcelId: "DS26-QJB",
    subParcelId: ".1",
    rfidTagId: "E280682000000000B1010001",
    qrText: qrOf("E280682000000000B1010001"),
    bagType: "zip",
    tareId: "TARE-BAG-DS26-QJB-A",
    createdAt: "2026-02-14T09:13:12.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-3",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(HOUR_MS * 2),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS26-QJB-B",
    parcelId: "DS26-QJB",
    subParcelId: ".2",
    rfidTagId: "E280682000000000B1010002",
    qrText: qrOf("E280682000000000B1010002"),
    bagType: "zip",
    tareId: "TARE-BAG-DS26-QJB-B",
    createdAt: "2026-02-14T09:15:03.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-3",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(HOUR_MS * 2),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS26-QJB-C",
    parcelId: "DS26-QJB",
    subParcelId: ".3",
    rfidTagId: "E280682000000000B1010003",
    qrText: qrOf("E280682000000000B1010003"),
    bagType: "zip",
    tareId: "TARE-BAG-DS26-QJB-C",
    createdAt: "2026-02-14T09:17:11.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-3",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(HOUR_MS * 2),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS26-QJB-D",
    parcelId: "DS26-QJB",
    subParcelId: null,
    rfidTagId: "E280682000000000B101000A",
    qrText: qrOf("E280682000000000B101000A"),
    bagType: "paper",
    tareId: "TARE-BAG-DS26-QJB-D",
    createdAt: "2026-02-14T09:19:22.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-3",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(HOUR_MS * 2),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS26-QJB-E",
    parcelId: "DS26-QJB",
    subParcelId: null,
    rfidTagId: "E280682000000000B101000B",
    qrText: qrOf("E280682000000000B101000B"),
    bagType: "paper",
    tareId: "TARE-BAG-DS26-QJB-E",
    createdAt: "2026-02-14T09:21:04.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-3",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(HOUR_MS * 2),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS23-C7FL-A",
    parcelId: "DS23-C7FL",
    subParcelId: ".1",
    rfidTagId: "E280682000000000B1010004",
    qrText: qrOf("E280682000000000B1010004"),
    bagType: "zip",
    tareId: "TARE-BAG-DS23-C7FL-A",
    createdAt: "2025-11-08T10:02:14.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-1",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(DAY_MS * 3),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS23-C7FL-B",
    parcelId: "DS23-C7FL",
    subParcelId: ".2",
    rfidTagId: "E280682000000000B1010005",
    qrText: qrOf("E280682000000000B1010005"),
    bagType: "zip",
    tareId: "TARE-BAG-DS23-C7FL-B",
    createdAt: "2025-11-08T10:06:44.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-1",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(DAY_MS * 3),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS25-4JK-A",
    parcelId: "DS25-4JK",
    subParcelId: ".1",
    rfidTagId: "E280682000000000B1010006",
    qrText: qrOf("E280682000000000B1010006"),
    bagType: "zip",
    tareId: "TARE-BAG-DS25-4JK-A",
    createdAt: "2025-09-01T10:02:00.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-2",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(DAY_MS * 5),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS25-4JK-B",
    parcelId: "DS25-4JK",
    subParcelId: ".2",
    rfidTagId: "E280682000000000B1010007",
    qrText: qrOf("E280682000000000B1010007"),
    bagType: "zip",
    tareId: "TARE-BAG-DS25-4JK-B",
    createdAt: "2025-09-01T10:05:44.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-2",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(DAY_MS * 5),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS25-PF5-A",
    parcelId: "DS25-PF5",
    subParcelId: ".1",
    rfidTagId: "E280682000000000B1010008",
    qrText: qrOf("E280682000000000B1010008"),
    bagType: "screw-top",
    tareId: "TARE-BAG-DS25-PF5-A",
    createdAt: "2025-09-15T10:01:30.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-2",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(DAY_MS * 7),
    lastSeenStationId: "CARATS-BOX-01",
  },
  {
    id: "BAG-DS24-MK8-A",
    parcelId: "DS24-MK8",
    subParcelId: ".1",
    rfidTagId: "E280682000000000B1010009",
    qrText: qrOf("E280682000000000B1010009"),
    bagType: "paper",
    tareId: "TARE-BAG-DS24-MK8-A",
    createdAt: "2024-04-10T09:02:00.000Z",
    createdByOperator: "DT",
    location: "BR-AV-1-SAFE-3",
    holdingEntity: "BR",
    status: "active",
    lastSeenAt: tsAgo(DAY_MS * 14),
    lastSeenStationId: "CARATS-BOX-01",
  },
];

export const bagTares: BagTare[] = [
  {
    id: "TARE-BAG-DS26-QJB-A",
    bagId: "BAG-DS26-QJB-A",
    rfidTagId: "E280682000000000B1010001",
    tareG: 0.712,
    capturedAt: "2026-02-14T09:14:22.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
  {
    id: "TARE-BAG-DS26-QJB-B",
    bagId: "BAG-DS26-QJB-B",
    rfidTagId: "E280682000000000B1010002",
    tareG: 0.705,
    capturedAt: "2026-02-14T09:15:52.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
  {
    id: "TARE-BAG-DS26-QJB-C",
    bagId: "BAG-DS26-QJB-C",
    rfidTagId: "E280682000000000B1010003",
    tareG: 0.719,
    capturedAt: "2026-02-14T09:17:44.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
  {
    id: "TARE-BAG-DS26-QJB-D",
    bagId: "BAG-DS26-QJB-D",
    rfidTagId: "E280682000000000B101000A",
    tareG: 0.483, // paper bag — lighter
    capturedAt: "2026-02-14T09:20:00.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
  {
    id: "TARE-BAG-DS26-QJB-E",
    bagId: "BAG-DS26-QJB-E",
    rfidTagId: "E280682000000000B101000B",
    tareG: 0.491,
    capturedAt: "2026-02-14T09:21:33.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
  {
    id: "TARE-BAG-DS23-C7FL-A",
    bagId: "BAG-DS23-C7FL-A",
    rfidTagId: "E280682000000000B1010004",
    tareG: 0.698,
    capturedAt: "2025-11-08T10:03:11.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [
      {
        at: "2026-01-12T11:00:00.000Z",
        reason: "Bag was repaired with tape — re-captured tare",
        previousTareG: 0.692,
        newTareG: 0.698,
        byOperator: "DT",
      },
    ],
    status: "recaptured",
  },
  {
    id: "TARE-BAG-DS23-C7FL-B",
    bagId: "BAG-DS23-C7FL-B",
    rfidTagId: "E280682000000000B1010005",
    tareG: 0.703,
    capturedAt: "2025-11-08T10:07:22.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
  {
    id: "TARE-BAG-DS25-4JK-A",
    bagId: "BAG-DS25-4JK-A",
    rfidTagId: "E280682000000000B1010006",
    tareG: 0.721,
    capturedAt: "2025-09-01T10:02:44.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
  {
    id: "TARE-BAG-DS25-4JK-B",
    bagId: "BAG-DS25-4JK-B",
    rfidTagId: "E280682000000000B1010007",
    tareG: 0.715,
    capturedAt: "2025-09-01T10:06:20.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
  {
    id: "TARE-BAG-DS25-PF5-A",
    bagId: "BAG-DS25-PF5-A",
    rfidTagId: "E280682000000000B1010008",
    tareG: 1.082, // heavier screw-top
    capturedAt: "2025-09-15T10:02:11.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
  {
    id: "TARE-BAG-DS24-MK8-A",
    bagId: "BAG-DS24-MK8-A",
    rfidTagId: "E280682000000000B1010009",
    tareG: 0.471,
    capturedAt: "2024-04-10T09:02:33.000Z",
    capturedOnScaleId: "SCALE-BOX-BR-01",
    capturedByOperator: "DT",
    overrides: [],
    status: "valid",
  },
];

export function bagById(id: string): ParcelBag | undefined {
  return parcelBags.find((b) => b.id === id);
}
export function bagsForParcel(parcelId: string): ParcelBag[] {
  return parcelBags.filter((b) => b.parcelId === parcelId);
}
export function tareById(id: string): BagTare | undefined {
  return bagTares.find((t) => t.id === id);
}
export function tareForBag(bagId: string): BagTare | undefined {
  return bagTares.find((t) => t.bagId === bagId);
}

/* ─── Historical RFID events stream ─── */

export const rfidEvents: RfidEvent[] = [
  /* WO26-142 (Halo pendant) full pipeline — Ramzan currently setting */
  {
    id: "EVT-WO26-142-D1-ENTER",
    tagId: "E280112000000000A0010401",
    stationId: "D1",
    readerId: "RDR-D1-01",
    direction: "ENTER",
    rssi: -45,
    ts: tsAgo(DAY_MS * 14),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  {
    id: "EVT-WO26-142-D1-EXIT",
    tagId: "E280112000000000A0010401",
    stationId: "D1",
    readerId: "RDR-D1-01",
    direction: "EXIT",
    rssi: -47,
    ts: tsAgo(DAY_MS * 14 - 3 * HOUR_MS),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  {
    id: "EVT-WO26-142-P2-ENTER",
    tagId: "E280112000000000A0010401",
    stationId: "P2",
    readerId: "RDR-P2-01",
    direction: "ENTER",
    rssi: -52,
    ts: tsAgo(DAY_MS * 13),
    operatorCardId: null,
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  {
    id: "EVT-WO26-142-W1-ENTER",
    tagId: "E280112000000000A0010401",
    stationId: "W1",
    readerId: "RDR-W1-01",
    direction: "ENTER",
    rssi: -42,
    ts: tsAgo(DAY_MS * 10),
    operatorCardId: "04:B2:C3:D4:E5:F6:A7", // Maga
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  {
    id: "EVT-WO26-142-W1-EXIT",
    tagId: "E280112000000000A0010401",
    stationId: "W1",
    readerId: "RDR-W1-01",
    direction: "EXIT",
    rssi: -44,
    ts: tsAgo(DAY_MS * 10 - 0.2 * HOUR_MS),
    operatorCardId: "04:B2:C3:D4:E5:F6:A7",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  {
    id: "EVT-WO26-142-B1-ENTER",
    tagId: "E280112000000000A0010401",
    stationId: "B1",
    readerId: "RDR-B1-01",
    direction: "ENTER",
    rssi: -38,
    ts: tsAgo(DAY_MS * 10 - 0.3 * HOUR_MS),
    operatorCardId: "04:B2:C3:D4:E5:F6:A7",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  {
    id: "EVT-WO26-142-B1-EXIT",
    tagId: "E280112000000000A0010401",
    stationId: "B1",
    readerId: "RDR-B1-01",
    direction: "EXIT",
    rssi: -40,
    ts: tsAgo(DAY_MS * 9),
    operatorCardId: "04:B2:C3:D4:E5:F6:A7",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  {
    id: "EVT-WO26-142-W2-ENTER",
    tagId: "E280112000000000A0010401",
    stationId: "W2",
    readerId: "RDR-W2-01",
    direction: "ENTER",
    rssi: -44,
    ts: tsAgo(DAY_MS * 8),
    operatorCardId: "04:D4:E5:F6:A7:B8:C9", // Ramzan
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  {
    id: "EVT-WO26-142-W2-EXIT",
    tagId: "E280112000000000A0010401",
    stationId: "W2",
    readerId: "RDR-W2-01",
    direction: "EXIT",
    rssi: -46,
    ts: tsAgo(DAY_MS * 8 - 0.15 * HOUR_MS),
    operatorCardId: "04:D4:E5:F6:A7:B8:C9",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  {
    id: "EVT-WO26-142-ST1-ENTER",
    tagId: "E280112000000000A0010401",
    stationId: "ST1",
    readerId: "RDR-ST1-01",
    direction: "ENTER",
    rssi: -41,
    ts: tsAgo(DAY_MS * 8 - 0.2 * HOUR_MS),
    operatorCardId: "04:D4:E5:F6:A7:B8:C9",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-142",
  },
  /* WO26-140 (Tennis bracelet — Maga) at ST1 */
  {
    id: "EVT-WO26-140-W1-ENTER",
    tagId: "E280112000000000A0010403",
    stationId: "W1",
    readerId: "RDR-W1-01",
    direction: "ENTER",
    rssi: -43,
    ts: tsAgo(DAY_MS * 4),
    operatorCardId: "04:B2:C3:D4:E5:F6:A7",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-140",
  },
  {
    id: "EVT-WO26-140-ST1-ENTER",
    tagId: "E280112000000000A0010403",
    stationId: "ST1",
    readerId: "RDR-ST1-01",
    direction: "ENTER",
    rssi: -40,
    ts: tsAgo(DAY_MS * 2),
    operatorCardId: "04:B2:C3:D4:E5:F6:A7",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-140",
  },
  /* WO26-134 (Eternity band) at burnout */
  {
    id: "EVT-WO26-134-T3-ENTER",
    tagId: "E280112000000000A0010404",
    stationId: "T3",
    readerId: "RDR-T3-01",
    direction: "ENTER",
    rssi: -55,
    ts: tsAgo(HOUR_MS * 18),
    operatorCardId: null,
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-134",
  },
  /* WO26-136 (Signet) at engraving */
  {
    id: "EVT-WO26-136-E1-ENTER",
    tagId: "E280112000000000A0010402",
    stationId: "E1",
    readerId: "RDR-E1-01",
    direction: "ENTER",
    rssi: -44,
    ts: tsAgo(HOUR_MS * 3),
    operatorCardId: "04:C3:D4:E5:F6:A7:B8", // Achmet
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-136",
  },
  /* WO26-138 (custom solitaire) at design — Dima */
  {
    id: "EVT-WO26-138-D1-ENTER",
    tagId: "E280112000000000A0010407",
    stationId: "D1",
    readerId: "RDR-D1-01",
    direction: "ENTER",
    rssi: -48,
    ts: tsAgo(HOUR_MS * 2),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-138",
  },
  /* WO26-125 (Art Deco — photo with Charlotte) */
  {
    id: "EVT-WO26-125-Q1-ENTER",
    tagId: "E280112000000000A0010405",
    stationId: "Q1",
    readerId: "RDR-Q1-01",
    direction: "ENTER",
    rssi: -42,
    ts: tsAgo(HOUR_MS * 1),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-125",
  },
  /* WO26-128 (Repair) at QC */
  {
    id: "EVT-WO26-128-Q1-ENTER",
    tagId: "E280112000000000A0010406",
    stationId: "Q1",
    readerId: "RDR-Q1-01",
    direction: "ENTER",
    rssi: -43,
    ts: tsAgo(HOUR_MS * 0.5),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "PIECE",
    resolvedBoundId: "PIECE-WO26-128",
  },
  /* Batch WO26-130 through casting */
  {
    id: "EVT-WO26-130-C1-ENTER",
    tagId: "E280112000000000A0020001",
    stationId: "C1",
    readerId: "RDR-C1-01",
    direction: "ENTER",
    rssi: -39,
    ts: tsAgo(HOUR_MS * 6),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "BATCH",
    resolvedBoundId: "BATCH-WO26-130",
  },
  {
    id: "EVT-WO26-130-C1-EXIT",
    tagId: "E280112000000000A0020001",
    stationId: "C1",
    readerId: "RDR-C1-01",
    direction: "EXIT",
    rssi: -42,
    ts: tsAgo(HOUR_MS * 4),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "BATCH",
    resolvedBoundId: "BATCH-WO26-130",
  },
  /* Tag Reader scans in BR */
  {
    id: "EVT-BR-BOX-SCAN-001",
    tagId: "E280682000000000B1010001",
    stationId: "CARATS-BOX-01",
    readerId: "RDR-BOX-BR-01",
    direction: "ENTER",
    rssi: -35,
    ts: tsAgo(HOUR_MS * 2),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "BAG",
    resolvedBoundId: "BAG-DS26-QJB-A",
  },
  {
    id: "EVT-BR-BOX-SCAN-002",
    tagId: "E280682000000000B1010002",
    stationId: "CARATS-BOX-01",
    readerId: "RDR-BOX-BR-01",
    direction: "ENTER",
    rssi: -36,
    ts: tsAgo(HOUR_MS * 2),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "BAG",
    resolvedBoundId: "BAG-DS26-QJB-B",
  },
  {
    id: "EVT-BR-BOX-SCAN-003",
    tagId: "E280682000000000B1010003",
    stationId: "CARATS-BOX-01",
    readerId: "RDR-BOX-BR-01",
    direction: "ENTER",
    rssi: -37,
    ts: tsAgo(HOUR_MS * 2),
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    resolvedBoundType: "BAG",
    resolvedBoundId: "BAG-DS26-QJB-C",
  },
];

/* ─── Weigh readings ─── */

export const weighReadings: WeighReading[] = [
  {
    id: "WEIGH-WO26-142-W1",
    stationId: "W1",
    scaleId: "SCALE-W1-01",
    tagId: "E280112000000000A0010401",
    ownerType: "PIECE",
    ownerId: "PIECE-WO26-142",
    grossG: 6.411,
    grossCt: 32.055,
    tareG: 0.0,
    netG: 6.411,
    netCt: 32.055,
    mode: "loose-pour",
    operatorCardId: "04:B2:C3:D4:E5:F6:A7",
    ts: tsAgo(DAY_MS * 10 - 0.1 * HOUR_MS),
    stable: true,
  },
  {
    id: "WEIGH-WO26-142-W2",
    stationId: "W2",
    scaleId: "SCALE-W2-01",
    tagId: "E280112000000000A0010401",
    ownerType: "PIECE",
    ownerId: "PIECE-WO26-142",
    grossG: 6.482,
    grossCt: 32.41,
    tareG: 0.0,
    netG: 6.482,
    netCt: 32.41,
    mode: "loose-pour",
    operatorCardId: "04:D4:E5:F6:A7:B8:C9",
    ts: tsAgo(DAY_MS * 8 - 0.1 * HOUR_MS),
    stable: true,
  },
  {
    id: "WEIGH-DS26-QJB-A-01",
    stationId: "CARATS-BOX-01",
    scaleId: "SCALE-BOX-BR-01",
    tagId: "E280682000000000B1010001",
    ownerType: "BAG",
    ownerId: "BAG-DS26-QJB-A",
    grossG: 6.183,
    grossCt: 30.915,
    tareG: 0.712,
    netG: 5.471,
    netCt: 27.355,
    mode: "bowl-tare",
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    ts: tsAgo(HOUR_MS * 2),
    stable: true,
  },
  {
    id: "WEIGH-DS26-QJB-B-01",
    stationId: "CARATS-BOX-01",
    scaleId: "SCALE-BOX-BR-01",
    tagId: "E280682000000000B1010002",
    ownerType: "BAG",
    ownerId: "BAG-DS26-QJB-B",
    grossG: 5.198,
    grossCt: 25.99,
    tareG: 0.705,
    netG: 4.493,
    netCt: 22.465,
    mode: "bowl-tare",
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    ts: tsAgo(HOUR_MS * 2),
    stable: true,
  },
  {
    id: "WEIGH-WO26-130-W1",
    stationId: "W1",
    scaleId: "SCALE-W1-01",
    tagId: "E280112000000000A0020001",
    ownerType: "BATCH",
    ownerId: "BATCH-WO26-130",
    grossG: 55.204,
    grossCt: 276.02,
    tareG: 0.0,
    netG: 55.204,
    netCt: 276.02,
    mode: "loose-pour",
    operatorCardId: "04:A1:B2:C3:D4:E5:F6",
    ts: tsAgo(HOUR_MS * 3),
    stable: true,
    notes: "Batch weigh · 20 pcs · 14Y×8 + 18W×12",
  },
];

export function weighReadingById(id: string): WeighReading | undefined {
  return weighReadings.find((w) => w.id === id);
}

/* ─── Tag Reader snapshots ─── */

export const tagReaderSnapshots: TagReaderSnapshot[] = [
  {
    id: "SNAP-BR-20260414-001",
    stationId: "CARATS-BOX-01",
    takenAt: tsAgo(HOUR_MS * 2),
    tagsPresent: [
      "E280682000000000B1010001",
      "E280682000000000B1010002",
      "E280682000000000B1010003",
      "E280682000000000B101000A",
      "E280682000000000B101000B",
    ],
    readerReportedCount: 5,
    durationMs: 142,
    triggeredByOperator: "DT",
  },
  {
    id: "SNAP-BR-20260413-002",
    stationId: "CARATS-BOX-01",
    takenAt: tsAgo(DAY_MS * 1 + HOUR_MS * 2),
    tagsPresent: [
      "E280682000000000B1010004",
      "E280682000000000B1010005",
    ],
    readerReportedCount: 2,
    durationMs: 88,
    triggeredByOperator: "JN",
  },
  {
    id: "SNAP-GD-20260414-001",
    stationId: "GD-BOX-01",
    takenAt: tsAgo(HOUR_MS * 4),
    tagsPresent: [
      "E280682000000000C1010001",
      "E280682000000000C1010002",
      "E280682000000000C1010003",
      "E280682000000000C1010004",
      "E280682000000000C1010005",
      "E280682000000000C1010006",
      "E280682000000000C1010007",
      "E280682000000000C1010008",
    ],
    readerReportedCount: 8,
    durationMs: 218,
    triggeredByOperator: "LA",
  },
];

/** @deprecated Renamed to `tagReaderSnapshots` (2026-04-28). Alias kept so
 *  `src/logic/rfidEventStore.ts` keeps compiling until Ife migrates to the
 *  new name. See `src/docs/briefs/tag-reader-rename.md`. */
export const boxReaderSnapshots = tagReaderSnapshots;

/* ─── NFC card taps ─── */

export const cardTaps: NfcCardTap[] = [
  {
    id: "TAP-D1-20260414-001",
    cardId: "04:A1:B2:C3:D4:E5:F6",
    stationId: "D1",
    readerId: "NFC-D1-01",
    operatorCode: "DT",
    ts: tsAgo(HOUR_MS * 3),
  },
  {
    id: "TAP-W1-20260414-001",
    cardId: "04:B2:C3:D4:E5:F6:A7",
    stationId: "W1",
    readerId: "NFC-W1-01",
    operatorCode: "MG",
    ts: tsAgo(HOUR_MS * 4),
  },
  {
    id: "TAP-CARATS-BOX-01-20260414-001",
    cardId: "04:A1:B2:C3:D4:E5:F6",
    stationId: "CARATS-BOX-01",
    readerId: "NFC-CARATS-BOX-01-01",
    operatorCode: "DT",
    ts: tsAgo(HOUR_MS * 2),
  },
  {
    id: "TAP-GD-BOX-01-20260414-001",
    cardId: "04:22:33:44:55:66:77",
    stationId: "GD-BOX-01",
    readerId: "NFC-GD-BOX-01-01",
    operatorCode: "LA",
    ts: tsAgo(HOUR_MS * 4),
  },
];

/* ─── Atelier picks ─── */

export const atelierPicks: AtelierPick[] = [
  {
    id: "PICK-2026-0412-001",
    parcelId: "DS26-QJB",
    subParcelId: ".1",
    bagId: "BAG-DS26-QJB-A",
    pickedAt: tsAgo(DAY_MS * 2),
    pickedByOperator: "DT",
    pickedCt: 0.85,
    pickedPcs: 8,
    weighReadingBeforeId: "WEIGH-DS26-QJB-A-01",
    weighReadingAfterId: "WEIGH-DS26-QJB-A-01",
    jobId: "WO26-142",
    jobLabel: "Halo Pendant · onlyjewels.com",
    purpose: "job",
    status: "confirmed",
    reversedByPickId: null,
    note: "Center stone supplementation + pavé",
  },
];

/* ─── Global accessors / helpers ─── */

/** All tags currently bound to a given parcel. */
export function tagsForParcel(parcelId: string): RfidTag[] {
  const bagIds = bagsForParcel(parcelId).map((b) => b.id);
  return rfidTags.filter((t) => t.boundType === "BAG" && t.boundId && bagIds.includes(t.boundId));
}

/** Expected tags in the Tag Reader for a given parcel (for verification). */
export function expectedTagsForParcel(parcelId: string): string[] {
  return tagsForParcel(parcelId).map((t) => t.tagId);
}

/** Format net weight for display: grams → carat, in the operator's locale. */
export function formatNetCt(netG: number): string {
  return fmtNum(netG * 5, { decimals: 3, locale: readLocaleFromStorage() }) + " ct";
}

export function formatGrams(g: number): string {
  return fmtNum(g, { decimals: 3, locale: readLocaleFromStorage() }) + " g";
}

/** Short hex suffix — last 4 chars of a tag ID, uppercase. */
export function shortTagId(tagId: string): string {
  return tagId.slice(-4).toUpperCase();
}
