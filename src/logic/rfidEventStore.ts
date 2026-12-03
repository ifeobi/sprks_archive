"use client";

/* ═══ RFID Event Store — simulation engine + subscribe API ═══

   Single source of truth for RFID-related state in the frontend. In Phase A,
   events come from fixtures (seed) + manual injection via the RFID Simulator
   UI. In Phase B, the `subscribe` method will delegate to the real WebSocket /
   MQTT bridge bridged by the NestJS API.

   The store is intentionally NOT a React context — it's a plain module-level
   singleton with observable getters. React components subscribe via
   `useRfidStore()` hook (below) which triggers re-renders on change.

   Persistence: localStorage key "sprks.rfid.v1". BroadcastChannel "sprks-rfid"
   keeps multiple tabs in sync (same pattern as productionStore.tsx).

   Usage (inside a component):
     const { snapshots, triggerBoxScan, postWeighReading } = useRfidStore();
     triggerBoxScan("CARATS-BOX-01");

   Usage (imperative, outside React):
     rfidStore.emitRfidEvent({ tagId, stationId, direction: "ENTER", ... });
*/

import { useEffect, useSyncExternalStore } from "react";
import {
  rfidTags as seedTags,
  rfidEvents as seedEvents,
  weighReadings as seedWeighReadings,
  boxReaderSnapshots as seedSnapshots,
  cardTaps as seedCardTaps,
  parcelBags as seedParcelBags,
  bagTares as seedBagTares,
  atelierPicks as seedPicks,
  tagById,
  bagById,
  cardById,
  readerById,
  scaleById,
  type RfidTag,
  type RfidEvent,
  type WeighReading,
  type BoxReaderSnapshot,
  type NfcCardTap,
  type ParcelBag,
  type BagTare,
  type AtelierPick,
  type RfidDirection,
  type WeighMode,
  type WeighOwnerType,
  type TagBoundType,
} from "@/data/rfid";
import { stationById, stations as allStations } from "@/data/stations";

/* ═══ State shape ═══ */

type RfidState = {
  tags: RfidTag[];
  events: RfidEvent[];
  weighReadings: WeighReading[];
  snapshots: BoxReaderSnapshot[];
  cardTaps: NfcCardTap[];
  parcelBags: ParcelBag[];
  bagTares: BagTare[];
  picks: AtelierPick[];
  /** Transient UI state — which station is currently showing a live scale reading */
  liveScaleReadings: Record<string, LiveScaleReading>;
  /** Last known operator per station (from most recent NfcCardTap) */
  activeOperators: Record<string, { operatorCode: string; cardId: string; at: string }>;
  lastUpdate: number;
};

export type LiveScaleReading = {
  stationId: string;
  scaleId: string;
  grossG: number;
  stable: boolean;
  at: string;
};

const STORAGE_KEY = "sprks.rfid.v1";
const CHANNEL_NAME = "sprks-rfid";

/* ═══ Persistence ═══ */

function loadFromStorage(): RfidState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RfidState;
    if (!parsed || !parsed.tags) return null;
    /* Only `tags` was validated — the other seven arrays rode the cast, and
       the storage key was never version-bumped, so a blob written before a
       field existed still loads. Consumers read them raw (the GD dashboard
       filters `snapshots` during render), so normalize every array here. */
    const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
    return {
      ...parsed,
      tags: arr<RfidTag>(parsed.tags),
      events: arr<RfidEvent>(parsed.events),
      weighReadings: arr<WeighReading>(parsed.weighReadings),
      snapshots: arr<BoxReaderSnapshot>(parsed.snapshots),
      cardTaps: arr<NfcCardTap>(parsed.cardTaps),
      parcelBags: arr<ParcelBag>(parsed.parcelBags),
      bagTares: arr<BagTare>(parsed.bagTares),
      picks: arr<AtelierPick>(parsed.picks),
    };
  } catch {
    return null;
  }
}

function persistToStorage(state: RfidState): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* silent — quota / private mode */
  }
}

function initState(): RfidState {
  /* Seed from static fixtures. Compute activeOperators from latest taps. */
  const activeOperators = deriveActiveOperators(seedCardTaps);
  return {
    tags: [...seedTags],
    events: [...seedEvents],
    weighReadings: [...seedWeighReadings],
    snapshots: [...seedSnapshots],
    cardTaps: [...seedCardTaps],
    parcelBags: [...seedParcelBags],
    bagTares: [...seedBagTares],
    picks: [...seedPicks],
    liveScaleReadings: {},
    activeOperators,
    lastUpdate: Date.now(),
  };
}

/* ═══ Module-level singleton ═══ */

let state: RfidState = initState();
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;
let channelInited = false;
let isRemoteUpdate = false;

function ensureChannel(): void {
  if (channelInited || typeof window === "undefined") return;
  channelInited = true;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (ev) => {
      if (ev.data?.type === "reset" && ev.data.state) {
        /* Explicit reset propagates as a REPLACE — that's its meaning. */
        isRemoteUpdate = true;
        state = ev.data.state;
        notify();
        return;
      }
      if (ev.data?.type === "state" && ev.data.state) {
        /* UNION-merge, never replace: with the server bridge every tab is an
           independent writer, and two tabs broadcasting within one round-trip
           would otherwise last-writer-wins each other's fresh local rows out
           of existence (e.g. tab B's snapshot arriving right after tab A
           bound a tag would erase the bind from A's own screen). Merging by
           id keeps both sides' rows; scalar UI state takes the remote value. */
        const remote = ev.data.state as RfidState;
        isRemoteUpdate = true;
        state = {
          ...remote,
          events: mergeByKey(state.events, remote.events, (e) => e.id, (e) => e.ts),
          weighReadings: mergeByKey(state.weighReadings, remote.weighReadings, (w) => w.id, (w) => w.ts),
          cardTaps: mergeByKey(state.cardTaps, remote.cardTaps, (t) => t.id, (t) => t.ts),
          snapshots: mergeByKey(state.snapshots, remote.snapshots, (s) => s.id, (s) => s.takenAt),
          tags: mergeByKey(state.tags, remote.tags, (t) => t.tagId, (t) => t.createdAt, reconcileTagRow),
          parcelBags: mergeByKey(state.parcelBags, remote.parcelBags, (b) => b.id, (b) => b.createdAt),
          picks: mergeByKey(state.picks, remote.picks, (p) => p.id, (p) => p.pickedAt),
        };
        notify();
      }
    };
  } catch {
    /* broadcastchannel not supported, fall back to same-tab only */
  }

  /* Hydrate from localStorage on first access */
  const loaded = loadFromStorage();
  if (loaded) {
    state = loaded;
    notify();
  }
}

function notify(): void {
  for (const fn of listeners) fn();
  if (!isRemoteUpdate) {
    persistToStorage(state);
    channel?.postMessage({ type: "state", state });
  }
  isRemoteUpdate = false;
}

function update(updater: (s: RfidState) => RfidState): void {
  state = { ...updater(state), lastUpdate: Date.now() };
  notify();
}

/* ═══ ID generators ═══ */

function genId(prefix: string): string {
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rnd}`;
}

/* ═══ Server merge helpers (RfidServerBridge) ═══ */

/* The store must stay bounded: a hardware reader is a firehose the sim never
   was, every update re-serializes the whole state to localStorage, and the
   union merge never deletes. Caps keep months of one-reader traffic while
   guaranteeing the blob can't crawl toward the storage quota. */
const MERGE_CAPS = { events: 1500, weighReadings: 600, cardTaps: 600, snapshots: 300 } as const;

/** Union `incoming` into `existing`, deduped by key, sorted newest-first by
    `tsOf`. An incoming row WINS a same-key collision (server truth is fresher
    than a stale local copy) unless `reconcileRow` says otherwise; rows only
    present locally are kept — a merge can never erase sim seeds or
    hand-driven rows. `cap` trims the OLDEST rows past the bound. */
function mergeByKey<T>(
  existing: T[],
  incoming: T[] | undefined,
  keyOf: (row: T) => string,
  tsOf: (row: T) => string,
  reconcileRow?: (incoming: T, existing: T) => T,
  cap?: number,
): T[] {
  if (!incoming || incoming.length === 0) return existing;
  /* Fast path — the realtime streams deliver ONE row at a time; a full
     map-rebuild + resort of 1000+ rows per scan is wasted work when the new
     row is simply the newest (the overwhelmingly common case). */
  if (incoming.length === 1) {
    const row = incoming[0];
    const key = keyOf(row);
    const idx = existing.findIndex((r) => keyOf(r) === key);
    if (idx === -1 && (existing.length === 0 || tsOf(row) >= tsOf(existing[0]))) {
      const next = [row, ...existing];
      return cap && next.length > cap ? next.slice(0, cap) : next;
    }
    if (idx !== -1) {
      const next = existing.slice();
      next[idx] = reconcileRow ? reconcileRow(row, existing[idx]) : row;
      return next;
    }
    /* out-of-order single row — fall through to the full merge */
  }
  const map = new Map<string, T>();
  for (const row of existing) map.set(keyOf(row), row);
  for (const row of incoming) {
    const prev = map.get(keyOf(row));
    map.set(keyOf(row), prev && reconcileRow ? reconcileRow(row, prev) : row);
  }
  const merged = [...map.values()].sort((a, b) => (tsOf(a) < tsOf(b) ? 1 : -1));
  return cap && merged.length > cap ? merged.slice(0, cap) : merged;
}

/** Tag-row collision rule: the registry drives stock flips, so a FRESH local
    commissioning action must survive a stale refetch racing it. An incoming
    row that would REGRESS a locally bound/retired tag back to provisioned/
    unbound loses; anything else (server rebind to a new owner, server retire)
    wins as usual. Local history is preserved either way — rowToRfidTag ships
    history: [] and a wholesale replace would drop the rebind/retire trail. */
function reconcileTagRow(incoming: RfidTag, existing: RfidTag): RfidTag {
  const history = incoming.history.length > 0 ? incoming.history : existing.history;
  const localSettled = existing.lifecycle === "bound" || existing.lifecycle === "retired";
  const incomingRegresses = incoming.lifecycle === "provisioned" && incoming.boundType === "UNBOUND";
  if (localSettled && incomingRegresses) return { ...existing, history };
  return { ...incoming, history };
}

/** Newest tap with an operator code per station — same rule as initState. */
function deriveActiveOperators(taps: NfcCardTap[]): RfidState["activeOperators"] {
  const out: RfidState["activeOperators"] = {};
  for (const tap of taps) {
    if (!tap.operatorCode) continue;
    const existing = out[tap.stationId];
    if (!existing || new Date(tap.ts) > new Date(existing.at)) {
      out[tap.stationId] = { operatorCode: tap.operatorCode, cardId: tap.cardId, at: tap.ts };
    }
  }
  return out;
}

export type ServerRfidData = Partial<{
  events: RfidEvent[];
  weighReadings: WeighReading[];
  cardTaps: NfcCardTap[];
  snapshots: BoxReaderSnapshot[];
  tags: RfidTag[];
}>;

/* ═══ Action API ═══ */

export const rfidStore = {
  getState(): RfidState {
    return state;
  },

  subscribe(fn: () => void): () => void {
    ensureChannel();
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  /* ─── Reset / seed ─── */

  reset(): void {
    state = initState();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      /* Don't discard the error silently (RFID event store, going on-site). */
      console.warn("[rfid] failed to clear the RFID event store from localStorage", e);
    }
    /* Reset broadcasts as an explicit REPLACE (the union-merge in onmessage
       would otherwise resurrect every row in the other tabs). */
    for (const fn of listeners) fn();
    persistToStorage(state);
    channel?.postMessage({ type: "reset", state });
  },

  /* ─── Server merge (RfidServerBridge) ─── */

  /** Merge rows hydrated / streamed from Supabase into the local store.
      Dedupe by id (tags by tagId) — the same row arriving via fetch AND
      realtime echo lands once. Sim seeds + hand-driven rows coexist with
      server rows; a merge never deletes anything. activeOperators re-derives
      from the merged tap list so a hardware tap updates the operator pill. */
  mergeServerData(incoming: ServerRfidData): void {
    const hasAny =
      (incoming.events?.length ?? 0) +
        (incoming.weighReadings?.length ?? 0) +
        (incoming.cardTaps?.length ?? 0) +
        (incoming.snapshots?.length ?? 0) +
        (incoming.tags?.length ?? 0) >
      0;
    if (!hasAny) return; // empty fetch — keep local state untouched
    ensureChannel();
    update((s) => {
      const cardTaps = mergeByKey(s.cardTaps, incoming.cardTaps, (t) => t.id, (t) => t.ts, undefined, MERGE_CAPS.cardTaps);
      return {
        ...s,
        events: mergeByKey(s.events, incoming.events, (e) => e.id, (e) => e.ts, undefined, MERGE_CAPS.events),
        weighReadings: mergeByKey(s.weighReadings, incoming.weighReadings, (w) => w.id, (w) => w.ts, undefined, MERGE_CAPS.weighReadings),
        cardTaps,
        snapshots: mergeByKey(s.snapshots, incoming.snapshots, (sn) => sn.id, (sn) => sn.takenAt, undefined, MERGE_CAPS.snapshots),
        tags: mergeByKey(s.tags, incoming.tags, (t) => t.tagId, (t) => t.createdAt, reconcileTagRow),
        activeOperators: incoming.cardTaps?.length
          ? deriveActiveOperators(cardTaps)
          : s.activeOperators,
      };
    });
  },

  /* ─── RFID events ─── */

  emitRfidEvent(args: {
    tagId: string;
    stationId: string;
    direction: RfidDirection;
    operatorCardId?: string | null;
    rssi?: number;
    /** Override the resolved bound id — used for Q1-B first-read sim
        where the tag EPC is anonymous but the reader knows the owner. */
    resolvedBoundId?: string;
    resolvedBoundType?: TagBoundType;
  }): RfidEvent {
    const station = stationById(args.stationId);
    const tag = tagById(args.tagId);
    const ev: RfidEvent = {
      id: genId("EVT"),
      tagId: args.tagId,
      stationId: args.stationId,
      readerId: station?.readerId ?? "unknown",
      direction: args.direction,
      rssi: args.rssi ?? -40 - Math.floor(Math.random() * 15),
      ts: new Date().toISOString(),
      operatorCardId: args.operatorCardId ?? state.activeOperators[args.stationId]?.cardId ?? null,
      resolvedBoundType: args.resolvedBoundType ?? tag?.boundType,
      resolvedBoundId: args.resolvedBoundId ?? tag?.boundId ?? undefined,
      /* In-app origin (sim / hand-driven / bind) — a physical reader read
         never comes through here (it arrives via the server bridge). */
      synthetic: true,
    };
    update((s) => ({ ...s, events: [ev, ...s.events] }));
    return ev;
  },

  /** Phase-A helper: fire a simulated first-read ENTER for a given owner
      (stone id, piece id, etc.) at the given station. Used by the label
      print queue to demo Q1-B without a physical reader. */
  emitSimulatedEnter(args: {
    ownerId: string;
    ownerType?: TagBoundType;
    stationId: string;
  }): RfidEvent {
    return this.emitRfidEvent({
      tagId: `SIMTAG-${args.ownerId}`,
      stationId: args.stationId,
      direction: "ENTER",
      resolvedBoundId: args.ownerId,
      resolvedBoundType: args.ownerType ?? "PIECE",
    });
  },

  /* ─── Box reader scan ─── */

  triggerBoxScan(args: {
    stationId: string;
    expectedTagIds?: string[];
    /** Optional override set — used by simulator to inject missing / unexpected tags. */
    overrideTagsPresent?: string[];
    operatorCode?: string | null;
  }): BoxReaderSnapshot {
    const tagsPresent =
      args.overrideTagsPresent ??
      (args.expectedTagIds ??
        // default: last snapshot for this station, or all bags the station is "near"
        state.snapshots
          .filter((s) => s.stationId === args.stationId)
          .sort((a, b) => (a.takenAt < b.takenAt ? 1 : -1))[0]?.tagsPresent ??
        []);
    const snap: BoxReaderSnapshot = {
      id: genId("SNAP"),
      stationId: args.stationId,
      takenAt: new Date().toISOString(),
      tagsPresent,
      readerReportedCount: tagsPresent.length,
      durationMs: 120 + Math.floor(Math.random() * 80),
      triggeredByOperator:
        args.operatorCode ?? state.activeOperators[args.stationId]?.operatorCode ?? null,
    };
    /* Also emit ENTER events for each tag present */
    const newEvents: RfidEvent[] = tagsPresent.map((tagId) => ({
      id: genId("EVT"),
      tagId,
      stationId: args.stationId,
      readerId: stationById(args.stationId)?.readerId ?? "unknown",
      direction: "ENTER",
      rssi: -32 - Math.floor(Math.random() * 12),
      ts: new Date().toISOString(),
      operatorCardId: state.activeOperators[args.stationId]?.cardId ?? null,
      resolvedBoundType: tagById(tagId)?.boundType,
      resolvedBoundId: tagById(tagId)?.boundId ?? undefined,
    }));
    update((s) => ({
      ...s,
      snapshots: [snap, ...s.snapshots],
      events: [...newEvents, ...s.events],
    }));
    return snap;
  },

  /** Latest snapshot for a station. */
  getLatestSnapshot(stationId: string): BoxReaderSnapshot | null {
    const matching = state.snapshots
      .filter((s) => s.stationId === stationId)
      .sort((a, b) => (a.takenAt < b.takenAt ? 1 : -1));
    return matching[0] ?? null;
  },

  /* ─── Weigh readings ─── */

  postWeighReading(args: {
    stationId: string;
    tagId?: string | null;
    ownerType: WeighOwnerType;
    ownerId: string;
    grossG: number;
    tareG: number;
    mode: WeighMode;
    overrideReason?: string;
    notes?: string;
  }): WeighReading {
    const station = stationById(args.stationId);
    const scaleId = station?.scaleId ?? "unknown";
    const netG = args.grossG - args.tareG;
    const reading: WeighReading = {
      id: genId("WEIGH"),
      stationId: args.stationId,
      scaleId,
      tagId: args.tagId ?? null,
      ownerType: args.ownerType,
      ownerId: args.ownerId,
      grossG: args.grossG,
      grossCt: args.grossG * 5,
      tareG: args.tareG,
      netG,
      netCt: netG * 5,
      mode: args.mode,
      operatorCardId: state.activeOperators[args.stationId]?.cardId ?? null,
      ts: new Date().toISOString(),
      stable: true,
      notes: args.notes,
      overrideReason: args.overrideReason,
    };
    update((s) => ({ ...s, weighReadings: [reading, ...s.weighReadings] }));
    return reading;
  },

  getLatestWeighForOwner(ownerId: string): WeighReading | null {
    const matching = state.weighReadings
      .filter((w) => w.ownerId === ownerId)
      .sort((a, b) => (a.ts < b.ts ? 1 : -1));
    return matching[0] ?? null;
  },

  hasWeighAtStation(ownerId: string, stationId: string): boolean {
    return state.weighReadings.some((w) => w.ownerId === ownerId && w.stationId === stationId);
  },

  /** Transient live scale reading (not persisted — for ScaleReadout preview). */
  setLiveScaleReading(reading: LiveScaleReading): void {
    update((s) => ({
      ...s,
      liveScaleReadings: { ...s.liveScaleReadings, [reading.stationId]: reading },
    }));
  },

  clearLiveScaleReading(stationId: string): void {
    update((s) => {
      const next = { ...s.liveScaleReadings };
      delete next[stationId];
      return { ...s, liveScaleReadings: next };
    });
  },

  /* ─── NFC card taps ─── */

  tapCard(args: { cardId: string; stationId: string }): NfcCardTap {
    const card = cardById(args.cardId);
    const station = stationById(args.stationId);
    const tap: NfcCardTap = {
      id: genId("TAP"),
      cardId: args.cardId,
      stationId: args.stationId,
      readerId: station?.nfcReaderId ?? "unknown",
      operatorCode: card?.issuedTo ?? null,
      ts: new Date().toISOString(),
    };
    update((s) => ({
      ...s,
      cardTaps: [tap, ...s.cardTaps],
      activeOperators: card?.issuedTo
        ? { ...s.activeOperators, [args.stationId]: { operatorCode: card.issuedTo, cardId: args.cardId, at: tap.ts } }
        : s.activeOperators,
    }));
    return tap;
  },

  getActiveOperator(stationId: string): { operatorCode: string; cardId: string; at: string } | null {
    return state.activeOperators[stationId] ?? null;
  },

  /* ─── Bag tare workflow ─── */

  createBag(args: {
    parcelId: string;
    subParcelId?: string | null;
    rfidTagId: string;
    bagType: ParcelBag["bagType"];
    location: string;
    holdingEntity: ParcelBag["holdingEntity"];
    createdByOperator?: string | null;
  }): ParcelBag {
    const bagId = `BAG-${args.parcelId}-${String.fromCharCode(65 + Math.floor(Math.random() * 26))}${Math.floor(Math.random() * 100)}`;
    const tareId = `TARE-${bagId}`;
    const bag: ParcelBag = {
      id: bagId,
      parcelId: args.parcelId,
      subParcelId: args.subParcelId ?? null,
      rfidTagId: args.rfidTagId,
      qrText: args.rfidTagId,
      bagType: args.bagType,
      tareId,
      createdAt: new Date().toISOString(),
      createdByOperator: args.createdByOperator ?? null,
      location: args.location,
      holdingEntity: args.holdingEntity,
      status: "active",
      lastSeenAt: null,
      lastSeenStationId: null,
    };
    update((s) => ({ ...s, parcelBags: [bag, ...s.parcelBags] }));
    return bag;
  },

  saveBagTare(args: {
    bagId: string;
    rfidTagId: string;
    tareG: number;
    scaleId: string;
    byOperator?: string | null;
  }): BagTare {
    const existing = state.bagTares.find((t) => t.bagId === args.bagId);
    const tare: BagTare = {
      id: existing?.id ?? `TARE-${args.bagId}`,
      bagId: args.bagId,
      rfidTagId: args.rfidTagId,
      tareG: args.tareG,
      capturedAt: new Date().toISOString(),
      capturedOnScaleId: args.scaleId,
      capturedByOperator: args.byOperator ?? null,
      overrides: existing
        ? [
            ...existing.overrides,
            {
              at: new Date().toISOString(),
              reason: "Manual re-capture",
              previousTareG: existing.tareG,
              newTareG: args.tareG,
              byOperator: args.byOperator ?? "—",
            },
          ]
        : [],
      status: existing ? "recaptured" : "valid",
    };
    update((s) => ({
      ...s,
      bagTares: existing
        ? s.bagTares.map((t) => (t.id === existing.id ? tare : t))
        : [tare, ...s.bagTares],
    }));
    return tare;
  },

  /* ─── Atelier picks ─── */

  createPick(args: {
    parcelId: string;
    subParcelId?: string | null;
    bagId: string;
    pickedByOperator: string;
    pickedCt: number;
    pickedPcs: number | null;
    weighBeforeId: string;
    weighAfterId: string;
    jobId: string | null;
    jobLabel: string | null;
    purpose: AtelierPick["purpose"];
    note?: string;
  }): AtelierPick {
    const pick: AtelierPick = {
      id: genId("PICK"),
      parcelId: args.parcelId,
      subParcelId: args.subParcelId ?? null,
      bagId: args.bagId,
      pickedAt: new Date().toISOString(),
      pickedByOperator: args.pickedByOperator,
      pickedCt: args.pickedCt,
      pickedPcs: args.pickedPcs,
      weighReadingBeforeId: args.weighBeforeId,
      weighReadingAfterId: args.weighAfterId,
      jobId: args.jobId,
      jobLabel: args.jobLabel,
      purpose: args.purpose,
      status: "confirmed",
      reversedByPickId: null,
      note: args.note,
    };
    update((s) => ({ ...s, picks: [pick, ...s.picks] }));
    return pick;
  },

  /* ─── Recovery actions (Phase 10) ─── */

  /** Re-bind a tag: retire the old tag and bind a new one to the same owner.
      Used when a physical tag is damaged or lost and replaced. */
  rebindTag(oldTagId: string, newTagId: string, boundId: string): boolean {
    /* Returns whether the rebind was actually applied. The two fail-closed
       guards below (unknown old tag / would-steal an occupied replacement)
       no-op the state; the caller needs to know so it can keep its "Try again"
       affordance live and not report success on a refused rebind. */
    let applied = false;
    update((s) => {
      const oldTag = s.tags.find((t) => t.tagId === oldTagId);
      /* Fail closed on an unknown old tag — there's nothing to retire or rebind
         FROM, so fabricating a fresh binding would invent custody the reader never
         established (a stone marked tracked by a tag nobody has read). */
      if (!oldTag) return s;
      /* Never STEAL a replacement EPC that already belongs to a DIFFERENT active
         asset — rebinding onto it would silently reassign someone else's tag and
         orphan their stone. Refuse the whole rebind (retire nothing) so the operator
         picks a free replacement. A same-owner or unbound tag is fine to (re)bind. */
      const newTag = s.tags.find((t) => t.tagId === newTagId);
      if (newTag && newTag.lifecycle === "bound" && newTag.boundId && newTag.boundId !== boundId) {
        return s;
      }
      const updatedTags = s.tags.map((t) => {
        if (t.tagId === oldTagId) {
          return {
            ...t,
            status: "retired" as const,
            lifecycle: "retired" as const,
            boundType: "UNBOUND" as const,
            boundId: null,
            history: [
              ...t.history,
              {
                at: new Date().toISOString(),
                action: "unbind" as const,
                fromBoundId: t.boundId,
                toBoundId: null,
                note: `Unbound during rebind to ${newTagId}`,
              },
              {
                at: new Date().toISOString(),
                action: "retire" as const,
                fromBoundId: null,
                toBoundId: null,
                note: "Retired — replaced by new tag",
              },
            ],
          };
        }
        if (t.tagId === newTagId) {
          return {
            ...t,
            boundType: (oldTag?.boundType ?? "PIECE") as typeof t.boundType,
            boundId,
            lifecycle: "bound" as const,
            status: "active" as const,
            history: [
              ...t.history,
              {
                at: new Date().toISOString(),
                action: "rebind" as const,
                fromBoundId: t.boundId,
                toBoundId: boundId,
                note: `Rebound from retired tag ${oldTagId}`,
              },
            ],
          };
        }
        return t;
      });
      /* If the replacement EPC has never been read it isn't in the registry yet —
         a fresh sticker is the NORMAL recovery case. The map above can only re-map
         an EXISTING tag, so without this the old tag retires and NOTHING binds the
         new one: the owner is left untracked behind a green "rebound" toast. Append
         a bound tag record for it, inheriting the physical kind from the old tag. */
      if (!s.tags.some((t) => t.tagId === newTagId)) {
        const now = new Date().toISOString();
        updatedTags.push({
          tagId: newTagId,
          band: oldTag?.band ?? "ETSI",
          isOnMetal: oldTag?.isOnMetal ?? false,
          tagType: oldTag?.tagType ?? "Other",
          qrText: newTagId,
          boundType: (oldTag?.boundType ?? "PIECE") as RfidTag["boundType"],
          boundId,
          createdAt: now,
          status: "active",
          lifecycle: "bound",
          history: [
            {
              at: now,
              action: "rebind" as const,
              fromBoundId: null,
              toBoundId: boundId,
              note: `Bound as replacement for retired tag ${oldTagId}`,
            },
          ],
        });
      }
      applied = true;
      return { ...s, tags: updatedTags };
    });
    return applied;
  },

  /** Retire a tag and mark its owner as untracked.
      Used when a tag is lost and cannot be recovered. */
  retireTag(tagId: string, reason: string): void {
    update((s) => {
      const updatedTags = s.tags.map((t) => {
        if (t.tagId !== tagId) return t;
        return {
          ...t,
          status: "retired" as const,
          lifecycle: "retired" as const,
          boundType: "UNBOUND" as const,
          boundId: null,
          history: [
            ...t.history,
            {
              at: new Date().toISOString(),
              action: "retire" as const,
              fromBoundId: t.boundId,
              toBoundId: null,
              note: reason,
            },
          ],
        };
      });
      return { ...s, tags: updatedTags };
    });
  },

  /** Flag an event as disputed — adds a note but does not delete the reading. */
  disputeEvent(eventId: string, reason: string): void {
    /* In Phase B this would POST to the API. For Phase A we append a "dispute"
       synthetic event to the store to track the flag for UI display. */
    const original = state.events.find((e) => e.id === eventId);
    if (!original) return;
    const disputeEvent: RfidEvent = {
      id: genId("DISP"),
      tagId: original.tagId,
      stationId: original.stationId,
      readerId: original.readerId,
      direction: original.direction,
      rssi: original.rssi,
      ts: new Date().toISOString(),
      operatorCardId: original.operatorCardId,
      resolvedBoundType: original.resolvedBoundType,
      resolvedBoundId: original.resolvedBoundId,
    };
    update((s) => ({ ...s, events: [disputeEvent, ...s.events] }));
  },

  /* ─── Selectors ─── */

  eventsForStation(stationId: string, limit = 50): RfidEvent[] {
    return state.events
      .filter((e) => e.stationId === stationId)
      .sort((a, b) => (a.ts < b.ts ? 1 : -1))
      .slice(0, limit);
  },

  eventsForOwner(ownerId: string, limit = 100): RfidEvent[] {
    return state.events
      .filter((e) => e.resolvedBoundId === ownerId)
      .sort((a, b) => (a.ts < b.ts ? 1 : -1))
      .slice(0, limit);
  },

  eventsForBoundType(type: TagBoundType, limit = 100): RfidEvent[] {
    return state.events
      .filter((e) => e.resolvedBoundType === type)
      .sort((a, b) => (a.ts < b.ts ? 1 : -1))
      .slice(0, limit);
  },

  weighReadingsForOwner(ownerId: string): WeighReading[] {
    return state.weighReadings
      .filter((w) => w.ownerId === ownerId)
      .sort((a, b) => (a.ts < b.ts ? 1 : -1));
  },

  picksForParcel(parcelId: string): AtelierPick[] {
    return state.picks
      .filter((p) => p.parcelId === parcelId)
      .sort((a, b) => (a.pickedAt < b.pickedAt ? 1 : -1));
  },

  picksForJob(jobId: string): AtelierPick[] {
    return state.picks
      .filter((p) => p.jobId === jobId)
      .sort((a, b) => (a.pickedAt < b.pickedAt ? 1 : -1));
  },

  /** Live-last-seen map: station → array of tag IDs currently "present" (last ENTER more recent than last EXIT). */
  currentPresenceByStation(): Record<string, string[]> {
    const map: Record<string, { tagId: string; state: "in" | "out"; ts: string }[]> = {};
    for (const ev of [...state.events].sort((a, b) => (a.ts < b.ts ? -1 : 1))) {
      const key = ev.stationId;
      if (!map[key]) map[key] = [];
      const existing = map[key].find((r) => r.tagId === ev.tagId);
      if (existing) {
        existing.state = ev.direction === "ENTER" ? "in" : "out";
        existing.ts = ev.ts;
      } else {
        map[key].push({ tagId: ev.tagId, state: ev.direction === "ENTER" ? "in" : "out", ts: ev.ts });
      }
    }
    const out: Record<string, string[]> = {};
    for (const [k, arr] of Object.entries(map)) {
      out[k] = arr.filter((r) => r.state === "in").map((r) => r.tagId);
    }
    return out;
  },

  /** Total number of tags last seen in any station within the window (minutes). */
  anomaliesInWindow(windowMinutes: number): Array<{ tagId: string; stationId: string; lastSeenAt: string; elapsedMin: number }> {
    const now = Date.now();
    const map: Record<string, { stationId: string; at: string }> = {};
    for (const ev of [...state.events].sort((a, b) => (a.ts < b.ts ? -1 : 1))) {
      map[ev.tagId] = { stationId: ev.stationId, at: ev.ts };
    }
    const out: Array<{ tagId: string; stationId: string; lastSeenAt: string; elapsedMin: number }> = [];
    for (const [tagId, rec] of Object.entries(map)) {
      const elapsed = (now - new Date(rec.at).getTime()) / 60000;
      if (elapsed > windowMinutes) {
        out.push({ tagId, stationId: rec.stationId, lastSeenAt: rec.at, elapsedMin: elapsed });
      }
    }
    return out;
  },

  /** Reader heartbeat map — which readers are online/degraded/offline. */
  readerStatusByStation(): Record<string, "online" | "offline" | "degraded"> {
    const out: Record<string, "online" | "offline" | "degraded"> = {};
    for (const st of allStations) {
      if (!st.readerId) {
        out[st.id] = "offline";
        continue;
      }
      const r = readerById(st.readerId);
      out[st.id] = r?.status ?? "offline";
    }
    return out;
  },
};

/* ═══ React hook ═══ */

/** Subscribe to the RFID store and re-render on any state change. */
export function useRfidStore(): RfidState {
  /* Ensure BroadcastChannel + hydration fire once on client */
  const snap = useSyncExternalStore(
    (fn) => rfidStore.subscribe(fn),
    () => rfidStore.getState(),
    () => rfidStore.getState(),
  );
  useEffect(() => {
    /* First mount triggers channel init for hydration */
    // no-op — subscribe already did it
  }, []);
  return snap;
}
