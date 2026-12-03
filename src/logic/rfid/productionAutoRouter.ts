"use client";

/* === Production Auto-Router -- RFID-driven kanban lane moves ===
   ⚠️ PARKED AS TRAINING/DEMO (2026-07-12) — dormant by default.

   This is the April "movement = status" concept: a reader ENTER event moves
   the kanban card. The locked production model REPEALED that rule (deep-dive
   2026-07-04 C1: zone/RF reads are presence HINTS that suggest, never post —
   signed events are the books). Since the server bridge now feeds REAL
   hardware events into the same store, an active auto-router would let a
   physical read silently move production cards — exactly what C1 forbids.

   So the hook is inert unless the operator explicitly arms TRAINING mode
   (the Simulator corner in Settings → RFID sets the flag below). The code
   stays: it is the demo/training showpiece, and bench zones may return as
   optional "last seen" hints (never books) when hardware lands.

   Stage -> Lane mapping:
     DSG          -> "DSG"
     PRT          -> "PTBC"
     TRB          -> "PTBC"
     CAS          -> "PTBC"
     BNH          -> "BNH"   (W1, W2, benches, setting, finishing)
     QC           -> "QBD"

   Exports:
     useProductionAutoRouter()      -- hook to activate auto-routing (training-gated)
     getAutoRoutedStation(woId)     -- get the last auto-routed station for a work order
     trainingAutoRouteEnabled() / setTrainingAutoRoute(on) -- the demo switch
*/

import { useEffect, useRef, useCallback } from "react";
import { rfidStore } from "@/logic/rfidEventStore";
import { stationById } from "@/data/stations";
import type { StationStage } from "@/data/rfid";

/* === Training/demo gate (C1 guard) === */

const TRAINING_KEY = "sprks.rfid.trainingAutoRoute";

export function trainingAutoRouteEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(TRAINING_KEY) === "1";
  } catch {
    return false;
  }
}

export function setTrainingAutoRoute(on: boolean): void {
  try {
    if (on) localStorage.setItem(TRAINING_KEY, "1");
    else localStorage.removeItem(TRAINING_KEY);
  } catch {
    /* storage unavailable — the gate simply stays off */
  }
}

/* === Stage -> Lane mapping === */

const STAGE_TO_LANE: Partial<Record<StationStage, string>> = {
  DSG: "DSG",
  PRT: "PTBC",
  TRB: "PTBC",
  CAS: "PTBC",
  BNH: "BNH",
  QC: "QBD",
};

/**
 * Resolve kanban lane code from a station stage.
 * Returns null for stages outside the Jewels production lanes (CARATS, SHOP, OFFICE).
 */
export function laneForStage(stage: StationStage): string | null {
  return STAGE_TO_LANE[stage] ?? null;
}

/* === Auto-routed station cache (module-level) ===
   Maps woId -> { stationId, lane, ts } for the most recent auto-route. */

type AutoRouteEntry = {
  stationId: string;
  lane: string;
  ts: string;
};

const autoRouteCache = new Map<string, AutoRouteEntry>();

/**
 * Get the last station that was auto-routed for a work order (if any).
 */
export function getAutoRoutedStation(
  woId: string,
): AutoRouteEntry | undefined {
  return autoRouteCache.get(woId);
}

/**
 * React hook that subscribes to rfidEventStore and auto-routes work orders to
 * kanban lanes when ENTER events fire.
 *
 * `moveWorkOrder` should come from useProduction().moveWorkOrder.
 * `hasWeighAtStation` should come from rfidStore.hasWeighAtStation.
 */
export function useProductionAutoRouter(
  moveWorkOrder: (
    woId: string,
    targetLane: string,
    hasWeighAtStation: (ownerId: string, stationId: string) => boolean,
  ) => { ok: boolean },
): void {
  /* Track how many events we have already processed so we only act on new
     ones (avoid re-processing the full seed list on every render). */
  const processedCountRef = useRef<number>(0);

  const processNewEvents = useCallback(() => {
    const state = rfidStore.getState();
    const events = state.events;

    /* Events are stored newest-first. We process from the last-seen index
       to the current length. On first call, we seed processedCount to the
       current length so we skip all seed events. */
    if (processedCountRef.current === 0) {
      processedCountRef.current = events.length;
      return;
    }

    /* New events are prepended, so the new ones are at indices
       0..(events.length - processedCountRef.current - 1). */
    const newCount = events.length - processedCountRef.current;
    if (newCount <= 0) {
      processedCountRef.current = events.length;
      return;
    }

    const newEvents = events.slice(0, newCount);
    processedCountRef.current = events.length;

    for (const ev of newEvents) {
      /* Only process ENTER events on tags bound to PIECE or BATCH */
      if (ev.direction !== "ENTER") continue;
      if (ev.resolvedBoundType !== "PIECE" && ev.resolvedBoundType !== "BATCH")
        continue;
      if (!ev.resolvedBoundId) continue;

      /* Extract the woId from the bound ID ("PIECE-WO26-142" -> "WO26-142") */
      const woId = ev.resolvedBoundId.replace(/^(PIECE-|BATCH-)/, "");

      /* Resolve the station and its stage */
      const station = stationById(ev.stationId);
      if (!station) continue;

      const lane = laneForStage(station.stage);
      if (!lane) continue;

      /* Update the auto-route cache */
      autoRouteCache.set(woId, {
        stationId: ev.stationId,
        lane,
        ts: ev.ts,
      });

      /* TRAINING GATE (C1): only an explicitly-armed demo session may move a
         card off a read. Checked per-event (not just at subscribe) so turning
         the demo off mid-session stops routing immediately. The cache above
         still updates — "last auto-routed station" is a hint, and hints are
         allowed; the LANE MOVE is a post, and posts are not. */
      if (!trainingAutoRouteEnabled()) continue;

      /* And even when armed, ONLY a SYNTHETIC read (simulator / hand-driven
         demo action, incl. the "already-bound real tag" drawer control) may
         move a card — provenance is read from the event's own `synthetic`
         flag, NOT sniffed from the tag text, so a demo using a real EPC still
         routes while a PHYSICAL reader read never does (physical reads arrive
         via the server bridge with no synthetic flag). Once real hardware is
         live, leaving the demo armed can't let real reads auto-route — they
         only ever hint, never post. */
      if (!ev.synthetic) continue;

      /* Dispatch the lane move. Gate enforcement is handled by moveWorkOrder itself. */
      moveWorkOrder(woId, lane, rfidStore.hasWeighAtStation);
    }
  }, [moveWorkOrder]);

  useEffect(() => {
    /* Subscribe to the rfid store -- fires on every state change. */
    const unsub = rfidStore.subscribe(processNewEvents);
    return unsub;
  }, [processNewEvents]);
}
