"use client";

/* ═══ WorkOrderStore — shared mutable state for all work orders ═══
   Owns: work orders + their RFID trips. Every screen that reads or
   mutates work orders goes through this store.

   Phase A: In-memory + localStorage, initialized from workOrdersData
   fixtures on first mount. Mutations stay in session.
   Phase B: Backend wiring replaces this with API calls.

   Usage:
     const { workOrders, trips, createWorkOrder, receiveWorkOrder,
             completeWorkOrder, cancelWorkOrder } = useWorkOrderStore();
*/

import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";

import { evaluateApprovalRules, publishNotification, reconcileSituations } from "@/lib/rule-consumers";
import { supabaseConfigured } from "@/lib/supabase/client";
import { pushActivity } from "@/data/activity-log";
import {
  workOrdersData,
  rfidTripsData,
  generateWorkOrderId,
  reconcileWorkOrderIds,
  generateTripId,
  serviceByType,
  type WorkOrder,
  type WorkOrderStatus,
  type WorkServiceType,
  type WorkServiceCategory,
  type RfidTrip,
} from "@/data/workOrders";

/* Static demo fixtures. Their expectedReturnAt dates are frozen in the
   past, so the periodic scanner would flag every one as "overdue"
   forever and flood the bell with fake urgency that never reconciles
   with the Work Orders dashboard. Time-based notifications fire only
   for real operator-created / dispatched WOs — never for seed rows. */
const SEED_WO_IDS = new Set(workOrdersData.map((w) => w.id));
const SEED_TRIP_IDS = new Set(rfidTripsData.map((t) => t.id));

/* Seed-vs-live gate (2026-07-14). workOrdersData / rfidTripsData stay in
   code as the format spec live rows must match, but they no longer enter
   the store: the reducer starts empty, persisted localStorage blobs are
   stripped of seed ids on read (pre-gate blobs re-leak otherwise), and
   the Supabase hydrate is the sole data source. Flip to true locally to
   lay the dashboard out with the fixtures again. */
const SHOW_SEED_WORKORDERS = false;

/* In-flight statuses — a WO is genuinely "out" and can run past its
   expected return only in these. Single-sourced so the overdue selector
   and the notification scanner can never disagree about what's late. */
const WO_LIVE_STATUSES = new Set<WorkOrderStatus>([
  "dispatched",
  "at_partner",
  "in_house",
  "returning",
]);

/** True when a WO is a real, alertable overdue item: a non-seed, in-flight
    order whose expected return is in the past. Frozen demo fixtures are
    excluded (their dates are perpetually past — see SEED_WO_IDS) so the
    sidebar badge, the bell, and the dashboard stay in agreement. */
export function isOverdueWorkOrder(wo: WorkOrder, now: number): boolean {
  if (SEED_WO_IDS.has(wo.id)) return false;
  if (!WO_LIVE_STATUSES.has(wo.status)) return false;
  const due = Date.parse(wo.expectedReturnAt);
  return !Number.isNaN(due) && due - now < 0;
}

/* ═══ STATE + ACTIONS ═══ */

type State = {
  workOrders: WorkOrder[];
  trips: RfidTrip[];
};

type Action =
  | { type: "CREATE"; wo: WorkOrder; trip?: RfidTrip }
  | { type: "UPDATE_WO"; id: string; patch: Partial<WorkOrder> }
  | { type: "UPDATE_TRIP"; id: string; patch: Partial<RfidTrip> }
  | { type: "CANCEL"; id: string }
  /* Server-driven: merge fetched WOs (by id) into state. Server wins for
     any id present; seed/local rows survive when not in the fetched set. */
  | { type: "HYDRATE"; workOrders: WorkOrder[] };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "CREATE":
      return {
        workOrders: [action.wo, ...state.workOrders],
        trips: action.trip ? [action.trip, ...state.trips] : state.trips,
      };
    case "UPDATE_WO":
      return {
        ...state,
        workOrders: state.workOrders.map((w) =>
          w.id === action.id ? { ...w, ...action.patch } : w,
        ),
      };
    case "UPDATE_TRIP":
      return {
        ...state,
        trips: state.trips.map((t) => (t.id === action.id ? { ...t, ...action.patch } : t)),
      };
    case "CANCEL":
      return {
        ...state,
        workOrders: state.workOrders.map((w) =>
          w.id === action.id ? { ...w, status: "cancelled" as WorkOrderStatus } : w,
        ),
      };
    case "HYDRATE": {
      const byId = new Map<string, WorkOrder>();
      for (const w of state.workOrders) byId.set(w.id, w);
      for (const w of action.workOrders) byId.set(w.id, w);
      return { ...state, workOrders: Array.from(byId.values()) };
    }
    default:
      return state;
  }
}

/* Map a carats-domain WO to the LegacyWorkOrder shape expected by
   workOrdersRepo (which writes to the universal `work_orders` table).
   The repo's workOrderToRow further normalises into the schema CHECK. */
function carratsWoToLegacy(w: WorkOrder): Record<string, unknown> {
  /* The carats WorkServiceType uses "lab" for GIA/HRD/IGI re-cert. */
  const lab = w.serviceType === "lab";
  const entity = ((w.entity as string | undefined) ?? "br").toLowerCase();
  const kind = lab
    ? "lab-submission"
    : entity === "oj"
      ? "oj-production"
      : entity === "gd"
        ? "gd-service"
        : "br-internal";
  /* IMPORTANT — `linked_stone_ids` in Supabase is uuid[]; carats stones
     use a legacy short-code id ("PS26-DVBM"), not a UUID. Stuffing the
     short-code into the uuid[] column rejects the row (22P02). The full
     wo (including `stoneId`) is preserved inside the `data` jsonb, so
     read paths still see the stone link. Future: resolve the stone's
     uuid from stones.legacy_id and populate this properly. */
  return {
    ...w,
    woNo: w.id,
    entity,
    kind,
    status: w.status,
    stage: w.status,
    linkedStoneIds: [],
    linkedDocId: w.woDocId,
  };
}

/* ═══ CONTEXT ═══ */

type WorkOrderContextValue = {
  workOrders: WorkOrder[];
  trips: RfidTrip[];
  workOrderById: (id: string) => WorkOrder | undefined;
  tripById: (id: string) => RfidTrip | undefined;
  workOrdersForStone: (stoneId: string) => WorkOrder[];
  workOrdersForParcel: (parcelId: string) => WorkOrder[];
  activeWorkOrderForStone: (stoneId: string) => WorkOrder | undefined;
  /** Real overdue WOs (optionally entity-scoped) — drives the sidebar
      "overdue" badge. Empty until a real (non-seed) WO runs late. */
  overdueWorkOrders: (entity?: "br" | "oj" | "gd") => WorkOrder[];
  /** Retail WOs done and awaiting client pickup (optionally entity-scoped). */
  readyWorkOrders: (entity?: "br" | "oj" | "gd") => WorkOrder[];

  /* Actions — return the created/updated entity for chaining */
  createWorkOrder: (input: CreateWorkOrderInput) => { wo: WorkOrder; trip?: RfidTrip };
  dispatchWorkOrder: (id: string, exitAt?: string) => void;
  receiveWorkOrder: (
    id: string,
    input: { weightAfterCt?: number; qcPassed: boolean; qcNotes?: string; actualCostUsd?: number },
  ) => void;
  completeWorkOrder: (id: string) => void;
  cancelWorkOrder: (id: string) => void;
  updateWorkOrder: (id: string, patch: Partial<WorkOrder>) => void;
};

const WorkOrderContext = createContext<WorkOrderContextValue | null>(null);

/* ═══ INPUT SHAPES ═══ */

export type CreateWorkOrderInput = {
  serviceType: WorkServiceType;
  targetType: "stone" | "parcel";
  stoneId?: string;
  parcelId?: string;
  parcelCt?: number;             // for partial parcel work
  partnerContactId?: number;
  partnerName: string;
  partnerStationId?: string;
  expectedReturnAt: string;      // ISO
  instructions: string;
  targetSpecs?: string;
  costEstimateUsd: number;
  costModel: "per_carat" | "flat" | "quote";
  weightBeforeCt?: number;
  shipMethod?: "hand" | "courier" | "internal";
  /* Auto-link fields (the caller sets these up or passes existing IDs) */
  dealId?: string;
  woDocId?: string;
  dnDocId?: string;
  entity: "br" | "oj" | "gd";
  createdBy: string;
  /** If true, register an RFID trip at creation time (external only). */
  withRfidTrip?: boolean;
  labelTagIds?: string[];
};

/* ═══ PROVIDER ═══ */

/* localStorage persistence key. Bumped if the action union ever
   changes shape in an incompatible way. */
const STORAGE_KEY = "sprks.workOrders.v1";

type StoredShape = { workOrders: WorkOrder[]; trips: RfidTrip[] };

function readPersistedState(): StoredShape | null {
  if (typeof window === "undefined") return null;
  /* Live mode (2026-07-14): Supabase is the source of truth — never seed
     the store from a stale localStorage blob. The old read-then-merge let
     rows DELETED on the server survive forever in any browser that had
     cached them (the hydrate only merges rows in, it can't remove). The
     blob keeps being written as a debug trail; it's just never read while
     a backend is configured. */
  if (supabaseConfigured()) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      Array.isArray(parsed.workOrders) &&
      Array.isArray(parsed.trips)
    ) {
      const shape = parsed as StoredShape;
      if (!SHOW_SEED_WORKORDERS) {
        /* Strip seed fixtures a pre-gate blob persisted — operator-created
           WOs / trips survive untouched. */
        shape.workOrders = shape.workOrders.filter((w) => !SEED_WO_IDS.has(w.id));
        shape.trips = shape.trips.filter((t) => !SEED_TRIP_IDS.has(t.id));
      }
      return shape;
    }
    return null;
  } catch {
    return null;
  }
}

function writePersistedState(state: StoredShape) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* swallow quota / private-mode failures */
  }
}

export function WorkOrderProvider({ children }: { children: ReactNode }) {
  /* Hydrate from localStorage. The comment at the top of this file
     claimed Phase A used localStorage but the wire was never added —
     every WO create / cancel / receive was lost on reload. Now we
     persist on every state change. */
  const [state, dispatch] = useReducer(reducer, undefined, () => {
    const persisted = readPersistedState();
    if (persisted) {
      /* Seed the mint registry from restored localStorage too, so a reload
         that creates a WO before the Supabase hydrate lands still advances
         past locally-persisted ids. */
      reconcileWorkOrderIds(persisted.workOrders.map((w) => w.id));
      return persisted;
    }
    return {
      workOrders: SHOW_SEED_WORKORDERS ? workOrdersData : [],
      trips: SHOW_SEED_WORKORDERS ? rfidTripsData : [],
    };
  });

  /* Mirror state → localStorage on every change. Cheap (a few hundred
     KB at most) and avoids the silent-loss-on-refresh class of bugs. */
  useEffect(() => {
    writePersistedState({ workOrders: state.workOrders, trips: state.trips });
  }, [state.workOrders, state.trips]);

  /* ─── Supabase persistence (real backend) ─── localStorage covers a
     single browser; Supabase makes WOs survive refresh, work cross-device,
     and become visible to other operators. Mirrors each mutation through
     workOrdersRepo (universal work_orders table, kinds 'br-internal' +
     'lab-submission' for the carats domain). */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { fetchWorkOrders } = await import("@/lib/supabase/workOrdersRepo");
        const rows = (await fetchWorkOrders()) as unknown as Array<Record<string, unknown>>;
        if (cancelled) return;
        const carats: WorkOrder[] = [];
        for (const r of rows) {
          const entity = String(r.entity ?? "").toLowerCase();
          if (entity !== "br" && entity !== "oj" && entity !== "gd") continue;
          /* `rowToWorkOrder` spreads `data` first; the original WO blob we
             wrote to `data` is in there. Cast and accept the shape.
             Hydrate filter was BR-only until 2026-05-26 — silently dropped
             every OJ + GD row from any other device, breaking cross-device
             sync for the retail surfaces. */
          carats.push(r as unknown as WorkOrder);
        }
        if (carats.length > 0) {
          /* Fold the server ids into the data-module registry so the mint
             path can't re-issue a WOyy-### another device already used —
             even during the async-on-mount window before this dispatch
             flushes into state.workOrders. */
          reconcileWorkOrderIds(carats.map((w) => w.id));
          dispatch({ type: "HYDRATE", workOrders: carats });
        }
      } catch (e) {
        console.error("[workOrderStore] hydrate failed:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* Fire-and-forget mirror of a single WO to Supabase. Called after
     every user-driven mutation (create / dispatch / receive / complete /
     cancel / update). Failures are logged, not thrown — the local
     state + localStorage already reflect the change, so the operator
     UI stays responsive even when offline / RLS blocks the row. */
  const mirrorWo = useCallback(async (wo: WorkOrder, deleted = false) => {
    try {
      const repo = await import("@/lib/supabase/workOrdersRepo");
      if (deleted) {
        await repo.softDeleteWorkOrder(wo.id);
      } else {
        await repo.upsertWorkOrder(carratsWoToLegacy(wo));
      }
    } catch (e) {
      /* Surface the actual Supabase / Postgres error message — `Object`
         in the log is useless when triaging RLS / type-cast / FK failures. */
      const err = e as { message?: string; code?: string; details?: string; hint?: string };
      console.error(
        `[workOrderStore] mirror failed for WO ${wo.id}:`,
        err?.message ?? e,
        err?.code ? `(${err.code})` : "",
        err?.details ?? "",
        err?.hint ?? "",
      );
    }
  }, []);

  /* ─── Selectors ─── */
  const workOrderById = useCallback(
    (id: string) => state.workOrders.find((w) => w.id === id),
    [state.workOrders],
  );
  const tripById = useCallback(
    (id: string) => state.trips.find((t) => t.id === id),
    [state.trips],
  );
  const workOrdersForStone = useCallback(
    (stoneId: string) => state.workOrders.filter((w) => w.stoneId === stoneId),
    [state.workOrders],
  );
  const workOrdersForParcel = useCallback(
    (parcelId: string) => state.workOrders.filter((w) => w.parcelId === parcelId),
    [state.workOrders],
  );
  const activeWorkOrderForStone = useCallback(
    (stoneId: string) =>
      state.workOrders.find(
        (w) =>
          w.stoneId === stoneId &&
          w.status !== "completed" &&
          w.status !== "cancelled",
      ),
    [state.workOrders],
  );

  /* ─── Actions ─── */
  const createWorkOrder = useCallback(
    (input: CreateWorkOrderInput): { wo: WorkOrder; trip?: RfidTrip } => {
      const svc = serviceByType(input.serviceType);
      if (!svc) throw new Error(`Unknown service type: ${input.serviceType}`);

      const existingIds = state.workOrders.map((w) => w.id);
      const id = input.woDocId ?? generateWorkOrderId(existingIds);
      const now = new Date().toISOString();

      /* Initial status based on category + whether RFID is captured */
      const isExternal = svc.category === "external";
      const initialStatus: WorkOrderStatus = isExternal
        ? input.withRfidTrip
          ? "dispatched"
          : "draft"
        : "in_house";

      const wo: WorkOrder = {
        id,
        serviceType: input.serviceType,
        category: svc.category,
        status: initialStatus,
        targetType: input.targetType,
        stoneId: input.stoneId,
        parcelId: input.parcelId,
        parcelCt: input.parcelCt,
        parcelIsPartial:
          input.targetType === "parcel" &&
          input.parcelCt !== undefined &&
          input.parcelCt > 0,
        partnerContactId: input.partnerContactId,
        partnerName: input.partnerName,
        partnerStationId: input.partnerStationId,
        createdAt: now,
        dispatchedAt: isExternal && input.withRfidTrip ? now : undefined,
        expectedReturnAt: input.expectedReturnAt,
        instructions: input.instructions,
        targetSpecs: input.targetSpecs,
        costEstimateUsd: input.costEstimateUsd,
        costModel: input.costModel,
        weightBeforeCt: input.weightBeforeCt,
        shipMethod: input.shipMethod,
        dealId: input.dealId,
        woDocId: id,
        dnDocId: input.dnDocId,
        createdBy: input.createdBy,
        entity: input.entity,
      };

      let trip: RfidTrip | undefined;
      if (isExternal && input.withRfidTrip) {
        const tripId = generateTripId(state.trips.map((t) => t.id));
        trip = {
          id: tripId,
          workOrderId: wo.id,
          direction: "out",
          status: "out",
          stoneIds: input.stoneId ? [input.stoneId] : [],
          parcelId: input.parcelId,
          labelTagIds: input.labelTagIds ?? [],
          exitStationId: "W1",
          exitAt: now,
          weightBeforeG: input.weightBeforeCt ? input.weightBeforeCt / 5 : undefined,
          weightBeforeCt: input.weightBeforeCt,
          destStationId: input.partnerStationId,
          expectedReturnAt: input.expectedReturnAt,
          createdAt: now,
          createdBy: input.createdBy,
        };
        wo.rfidTripId = trip.id;
      }

      dispatch({ type: "CREATE", wo, trip });
      void mirrorWo(wo);
      return { wo, trip };
    },
    [state.workOrders, state.trips, mirrorWo],
  );

  const dispatchWorkOrder = useCallback(
    (id: string, exitAt: string = new Date().toISOString()) => {
      const wo = state.workOrders.find((w) => w.id === id);
      if (!wo) return;
      /* Approval gate — consult the live Settings → Approval
         Thresholds rules. If a rule fires for this WO's type + value,
         publish an "Approval request waiting" notification so the
         configured approver knows to act. v1 doesn't block the
         transition (would surprise existing UX); v2 will add an
         inline gate overlay once the approver-tap surface lands. */
      const rule = evaluateApprovalRules({
        woType: wo.serviceType,
        valueUsd: wo.costEstimateUsd,
      });
      if (rule) {
        publishNotification("Approval request waiting", {
          body: `WO ${wo.id} (${wo.serviceType}) dispatched — rule "${rule.name}" requires ${rule.approver} approval.`,
          jumpTo: `wo:${wo.entity}:${wo.id}`,
        });
      }
      dispatch({
        type: "UPDATE_WO",
        id,
        patch: { status: "dispatched", dispatchedAt: exitAt },
      });
      void mirrorWo({ ...wo, status: "dispatched", dispatchedAt: exitAt });
      if (wo.rfidTripId) {
        dispatch({
          type: "UPDATE_TRIP",
          id: wo.rfidTripId,
          patch: { status: "out", exitAt },
        });
      }
    },
    [state.workOrders, mirrorWo],
  );

  const receiveWorkOrder = useCallback(
    (
      id: string,
      input: {
        weightAfterCt?: number;
        qcPassed: boolean;
        qcNotes?: string;
        actualCostUsd?: number;
      },
    ) => {
      const wo = state.workOrders.find((w) => w.id === id);
      if (!wo) return;
      const now = new Date().toISOString();
      const weightAfterCt = input.weightAfterCt;
      const weightBeforeCt = wo.weightBeforeCt;
      const weightLossCt =
        weightAfterCt !== undefined && weightBeforeCt !== undefined
          ? Math.max(0, weightBeforeCt - weightAfterCt)
          : undefined;
      const weightLossPct =
        weightLossCt !== undefined && weightBeforeCt
          ? (weightLossCt / weightBeforeCt) * 100
          : undefined;

      const nextStatus: WorkOrderStatus = input.qcPassed
        ? wo.category === "external" && !input.actualCostUsd
          ? "awaiting_bill"
          : "completed"
        : "received";

      dispatch({
        type: "UPDATE_WO",
        id,
        patch: {
          status: nextStatus,
          actualReturnAt: now,
          completedAt: nextStatus === "completed" ? now : undefined,
          weightAfterCt,
          weightLossCt,
          weightLossPct,
          qcPassed: input.qcPassed,
          qcNotes: input.qcNotes,
          costActualUsd: input.actualCostUsd ?? wo.costActualUsd,
        },
      });
      void mirrorWo({
        ...wo,
        status: nextStatus,
        actualReturnAt: now,
        completedAt: nextStatus === "completed" ? now : undefined,
        weightAfterCt,
        weightLossCt,
        weightLossPct,
        qcPassed: input.qcPassed,
        qcNotes: input.qcNotes,
        costActualUsd: input.actualCostUsd ?? wo.costActualUsd,
      });

      if (wo.rfidTripId) {
        dispatch({
          type: "UPDATE_TRIP",
          id: wo.rfidTripId,
          patch: {
            status: input.qcPassed ? "closed" : "received",
            returnAt: now,
            returnStationId: "G1",
            weightAfterG: weightAfterCt ? weightAfterCt / 5 : undefined,
            weightAfterCt,
            weightDeltaCt: weightLossCt ? -weightLossCt : 0,
            weightDeltaPct: weightLossPct ? -weightLossPct : 0,
          },
        });
      }

      /* QC failure publishes a notification so the bell + audit log
         surface the rejection without the operator having to drill
         into the WO. The matching rule is "Service contact message
         awaiting review" — re-using its severity / channels for the
         in-bench QC-fail case. */
      if (!input.qcPassed) {
        publishNotification("Service contact message awaiting review", {
          body: `WO ${wo.id} QC failed${input.qcNotes ? ` — ${input.qcNotes.slice(0, 80)}` : ""}. Awaiting review.`,
          jumpTo: `wo:${wo.entity}:${wo.id}`,
        });
      }
    },
    [state.workOrders, mirrorWo],
  );

  const completeWorkOrder = useCallback((id: string) => {
    const now = new Date().toISOString();
    dispatch({ type: "UPDATE_WO", id, patch: { status: "completed", completedAt: now } });
    /* Phase 12 — fire the WO cascade if a cost was captured. Best-
       effort + fire-and-forget; dynamic import keeps SSR cold-start
       light. Idempotent via legacyWorkOrderId lookup. */
    const wo = state.workOrders.find((w) => w.id === id);
    if (wo) {
      const completedWo = { ...wo, status: "completed" as const, completedAt: now };
      void mirrorWo(completedWo);
      void import("@/logic/cascade/workOrderCascade").then(({ cascadeWorkOrderCompletion }) =>
        cascadeWorkOrderCompletion(completedWo as unknown as Parameters<typeof cascadeWorkOrderCompletion>[0])
          .then((result) => {
            if (result.status === "failed") {
              /* Pass-8 audit: cascade failure now surfaces to activity
                 log so the operator has a signal that the WO completed
                 but accounting didn't post. Mirrors the same pattern
                 wired in draftDocumentStore. */
              console.warn(`[workOrderStore] cascade failed for ${id}:`, result.error);
              pushActivity({
                actor: "System",
                action: "WO cascade failed",
                target: id,
                targetType: "production",
                detail: result.error.slice(0, 200),
                entity: completedWo.entity?.toLowerCase() ?? "br",
              });
            } else if (result.status === "fired") {
              console.log(`[workOrderStore] cascade fired for ${id}: ${result.transactionId}`);
            }
          })
          .catch((err) => {
            console.error("[workOrderStore] cascade module load failed:", err);
            const msg = err instanceof Error ? err.message : String(err);
            pushActivity({
              actor: "System",
              action: "WO cascade module load failed",
              target: id,
              targetType: "production",
              detail: msg.slice(0, 200),
              entity: completedWo.entity?.toLowerCase() ?? "br",
            });
          }),
      );

      /* Auto-paperwork (deep-audit item 7). A client-facing service WO
         completing means the client needs billing — draft a Pro Forma
         (operator reviews + converts to SI on collection). Internal /
         stock WOs need no external paper; the GL cascade already booked
         the cost. Skipped when the WO was already completed (re-fire)
         or there's no price yet. Fire-and-forget; the draft lands in
         the DB-backed Documents list. */
      if (
        wo.status !== "completed" &&
        wo.targetType === "client_item" &&
        (wo.actualPriceEur ?? wo.quotedPriceEur ?? 0) > 0
      ) {
        void (async () => {
          try {
            const { createDocument } = await import("@/data/documents");
            const { supabaseConfigured } = await import("@/lib/supabase/client");
            const closing = createDocument({
              subtype: "PF",
              entity: completedWo.entity,
              contact: wo.clientName ?? "Walk-in client",
              contactId: wo.clientContactId,
              items: `${wo.serviceType} — ${wo.clientItemDescription ?? "client item"}`,
              amount: wo.actualPriceEur ?? wo.quotedPriceEur,
              currency: "EUR",
              lifecycle: "draft",
              detail: `Closing invoice for completed work order ${wo.id} (${wo.serviceType}). Review the amount, then convert to a Sales Invoice on collection.`,
            });
            (closing as { parentDoc?: string }).parentDoc = wo.id;
            if (!supabaseConfigured()) return;
            const { upsertDocument } = await import("@/lib/supabase/documentsRepo");
            await upsertDocument({
              ...closing,
              id: closing.doc,
              docNo: closing.doc,
            }).catch(() => undefined);
            pushActivity({
              actor: "Ben",
              action: "auto-drafted",
              target: closing.doc,
              targetType: "document",
              detail: `Closing PF for completed WO ${wo.id}`,
              entity: completedWo.entity?.toLowerCase() ?? "br",
              navId: `${completedWo.entity}-documents`,
            });
          } catch {
            /* best-effort — the WO still completed */
          }
        })();
      }
    }
  }, [state.workOrders, mirrorWo]);

  const cancelWorkOrder = useCallback((id: string) => {
    const wo = state.workOrders.find((w) => w.id === id);
    dispatch({ type: "CANCEL", id });
    if (wo) void mirrorWo({ ...wo, status: "cancelled" as WorkOrderStatus });
    /* Cancelled WOs that had a stone in motion are the operator's
       canonical "lost stone" path. Fires the matching rule so the
       insurance-claim flow + admin notification fans out via the
       configured channels. */
    if (wo && (wo.stoneId || wo.parcelId)) {
      publishNotification("Lost-stone triggered", {
        body: `WO ${wo.id} cancelled — stone${wo.stoneId ? ` ${wo.stoneId}` : ""} flagged for insurance review.`,
        jumpTo: `wo:${wo.entity}:${wo.id}`,
      });
    }
  }, [state.workOrders, mirrorWo]);

  const updateWorkOrder = useCallback((id: string, patch: Partial<WorkOrder>) => {
    dispatch({ type: "UPDATE_WO", id, patch });
    const wo = state.workOrders.find((w) => w.id === id);
    if (wo) void mirrorWo({ ...wo, ...patch });
  }, [state.workOrders, mirrorWo]);

  /* Periodic notification scanner — keeps the bell in sync with the three
     time-based rules from Settings → Notification Rules:
       - "WO overdue"            (past expectedReturnAt, still in flight)
       - "WO SLA approaching"    (within 24h of expectedReturnAt)
       - "Drafted WO aging > 7 days"
     Each WO gets at most ONE time-alert slot keyed "wo-alert:<id>" (the
     three rules are mutually exclusive for a given WO at any instant).
     publishNotification upserts on that key, so a re-scan — including the
     one on every page reload — refreshes the existing row instead of
     appending a duplicate, and never re-alerts unless the situation
     escalated (e.g. "due soon" → "overdue").

     Auto-resolve has two safe sources, deliberately NOT "any WO I see that
     isn't firing" — this store has no realtime pull, so a second tab can
     hold a stale snapshot, and resolving from it would wipe an alert a
     fresher tab just raised:
       1. SETTLED status — a WO past the in-flight phase (received / ready /
          awaiting-bill / completed / cancelled). Status only moves forward,
          so seeing a settled state is authoritative across tabs; this also
          clears a stale alert left from a previous session on reload.
       2. DELTA — a key that was firing in THIS tab's previous scan and no
          longer is (e.g. a due date got extended while the tab was open).
          Scoped to what this tab itself watched clear, never a static
          snapshot, so it can't delete another tab's live alert. */
  const prevActiveRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const scan = () => {
      const now = Date.now();
      const oneDayMs = 24 * 60 * 60 * 1000;
      const sevenDaysMs = 7 * oneDayMs;
      /* Single-sourced with the overdue selector (WO_LIVE_STATUSES) so the
         badge and the bell agree on what counts as "in flight". */
      const liveStatuses = WO_LIVE_STATUSES;
      /* Past the in-flight phase — any time-alert is moot, safe to clear. */
      const settledStatuses = new Set<WorkOrderStatus>([
        "received",
        "ready",
        "awaiting_bill",
        "completed",
        "cancelled",
      ]);
      const activeKeys = new Set<string>();
      const resolvedKeys = new Set<string>();
      for (const wo of state.workOrders) {
        /* Never alert on frozen demo fixtures — see SEED_WO_IDS. */
        if (SEED_WO_IDS.has(wo.id)) continue;
        const key = `wo-alert:${wo.id}`;
        if (settledStatuses.has(wo.status)) {
          resolvedKeys.add(key);
          continue;
        }
        if (wo.status === "draft") {
          const ageMs = now - Date.parse(wo.createdAt);
          if (ageMs > sevenDaysMs) {
            activeKeys.add(key);
            publishNotification("Drafted WO aging > 7 days", {
              body: `WO ${wo.id} (${wo.serviceType}) drafted ${Math.floor(ageMs / oneDayMs)}d ago — abandon or dispatch.`,
              jumpTo: `wo:${wo.entity}:${wo.id}`,
              dedupeKey: key,
            });
          }
          continue;
        }
        if (!liveStatuses.has(wo.status)) continue;
        const due = Date.parse(wo.expectedReturnAt);
        if (Number.isNaN(due)) continue;
        const msUntilDue = due - now;
        if (msUntilDue < 0) {
          activeKeys.add(key);
          const daysLate = Math.floor(-msUntilDue / oneDayMs);
          publishNotification("WO overdue", {
            body: `WO ${wo.id} (${wo.serviceType}) past due${daysLate ? ` by ${daysLate}d` : ""} — partner ${wo.partnerName ?? "unknown"}.`,
            jumpTo: `wo:${wo.entity}:${wo.id}`,
            dedupeKey: key,
          });
        } else if (msUntilDue <= oneDayMs) {
          activeKeys.add(key);
          const hoursLeft = Math.max(1, Math.floor(msUntilDue / (60 * 60 * 1000)));
          publishNotification("WO SLA approaching", {
            body: `WO ${wo.id} (${wo.serviceType}) due in ~${hoursLeft}h — partner ${wo.partnerName ?? "unknown"}.`,
            jumpTo: `wo:${wo.entity}:${wo.id}`,
            dedupeKey: key,
          });
        }
      }
      /* Delta: situations THIS tab was tracking that stopped firing. */
      for (const key of prevActiveRef.current) {
        if (!activeKeys.has(key)) resolvedKeys.add(key);
      }
      reconcileSituations(resolvedKeys);
      prevActiveRef.current = activeKeys;
    };
    scan();
    const id = setInterval(scan, 10 * 60 * 1000);
    return () => clearInterval(id);
  }, [state.workOrders]);

  /* Memoised context value (productionStore pattern) — the fresh literal +
     inline closures re-rendered every consumer on every provider render
     (2026-07-07 perf audit). The two filter helpers move inside the memo so
     their identity is stable between real state changes. */
  const value: WorkOrderContextValue = useMemo(() => ({
    workOrders: state.workOrders,
    trips: state.trips,
    workOrderById,
    tripById,
    workOrdersForStone,
    workOrdersForParcel,
    activeWorkOrderForStone,
    overdueWorkOrders: (entity) => {
      const now = Date.now();
      return state.workOrders.filter(
        (w) => (!entity || w.entity === entity) && isOverdueWorkOrder(w, now),
      );
    },
    readyWorkOrders: (entity) =>
      state.workOrders.filter(
        (w) => (!entity || w.entity === entity) && w.status === "ready",
      ),
    createWorkOrder,
    dispatchWorkOrder,
    receiveWorkOrder,
    completeWorkOrder,
    cancelWorkOrder,
    updateWorkOrder,
  }), [
    state.workOrders, state.trips,
    workOrderById, tripById, workOrdersForStone, workOrdersForParcel,
    activeWorkOrderForStone,
    createWorkOrder, dispatchWorkOrder, receiveWorkOrder, completeWorkOrder,
    cancelWorkOrder, updateWorkOrder,
  ]);

  return <WorkOrderContext.Provider value={value}>{children}</WorkOrderContext.Provider>;
}

export function useWorkOrderStore(): WorkOrderContextValue {
  const ctx = useContext(WorkOrderContext);
  if (!ctx) {
    /* Graceful fallback — isolated component use doesn't crash.
       Mutations are no-ops in fallback mode. Fixture-backed only while
       the seed gate is on; live-mode fallback serves empty data so seed
       rows can't leak through a missing provider. */
    const fbWos = SHOW_SEED_WORKORDERS ? workOrdersData : [];
    const fbTrips = SHOW_SEED_WORKORDERS ? rfidTripsData : [];
    return {
      workOrders: fbWos,
      trips: fbTrips,
      workOrderById: (id: string) => fbWos.find((w) => w.id === id),
      tripById: (id: string) => fbTrips.find((t) => t.id === id),
      workOrdersForStone: (sid: string) => fbWos.filter((w) => w.stoneId === sid),
      workOrdersForParcel: (pid: string) => fbWos.filter((w) => w.parcelId === pid),
      activeWorkOrderForStone: (sid: string) =>
        fbWos.find(
          (w) =>
            w.stoneId === sid && w.status !== "completed" && w.status !== "cancelled",
        ),
      overdueWorkOrders: (entity?: "br" | "oj" | "gd") => {
        const now = Date.now();
        return fbWos.filter(
          (w) => (!entity || w.entity === entity) && isOverdueWorkOrder(w, now),
        );
      },
      readyWorkOrders: (entity?: "br" | "oj" | "gd") =>
        fbWos.filter(
          (w) => (!entity || w.entity === entity) && w.status === "ready",
        ),
      createWorkOrder: () => {
        throw new Error("WorkOrderProvider not mounted");
      },
      dispatchWorkOrder: () => {},
      receiveWorkOrder: () => {},
      completeWorkOrder: () => {},
      cancelWorkOrder: () => {},
      updateWorkOrder: () => {},
    };
  }
  return ctx;
}
