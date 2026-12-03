"use client";

/* ═══ OrdersStore — Orders primary state primary state ═══
   Per src/docs/briefs/flow-pipeline.md §4, §10.

   The flowStore is the primary state for the Goods In/Out pipeline.
   It wraps draftDocumentStore: when a OrderItem advances from Stage 2 to
   Stage 3, the flowStore delegates to the existing draftDocumentStore
   commit engine, which handles the actual inventory mutations (stone
   status flip, parcel qty change, jewel.status update, etc.).

   Mirrors accountingStore pattern: Context + useReducer + localStorage +
   BroadcastChannel. Cross-tab sync. Persistent.

   Usage:
     const { items, addItem, advanceStage, attachDoc, setLocation,
             confirmProposal, rejectProposal, linkOrphan,
             itemsForEntity, proposedInboxCount, ... } = useOrders();
*/

import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useEffect,
  useRef,
  useMemo,
  type ReactNode,
} from "react";

import {
  seedOrderItems,
  flowItemFromDraftDoc,
  canAdvanceStage,
  nextFlowId,
  sameIdentity,
  type OrderItem,
  type OrderStage,
  type OrderStageHistoryEntry,
  type OrderLocation,
  type OrderDirection,
  type OrderIdentityKind,
  type OrderCreatedBy,
  type OrderAiSource,
} from "@/data/order-items";
import type { DocEntity, DocSubtype, DocCurrency } from "@/data/documents";
import { useDraftDocuments } from "@/logic/stores/draftDocumentStore";
import { pushActivity } from "@/data/activity-log";

/* ─── Constants ─── */

/* Storage key v2 — bumped from "sprks.flow.v1" on 2026-04-19 to discard
   legacy data with the old FL-/OR- ID prefixes (the section was renamed
   Flow → Orders → Movements; data IDs renamed FL26 → OR26 → MV26).
   Bumping the version invalidates stale localStorage so the user sees
   the current MV-* IDs on next load. */
const STORAGE_KEY = "sprks.movements.v2";
const CHANNEL_NAME = "sprks-movements";

/* Seed-vs-live gate (2026-07-14). The MV26-* fixtures in
   @/data/order-items stay in code as the format spec live rows must
   match, but they no longer enter the store: initState starts empty and
   load() strips any seed ids a stale localStorage blob still carries
   (the persisted-blob re-leak is the same class of bug as the old
   readLegacyDraftBlob resurrection in draftDocumentStore). Flip to
   true locally to lay the board out with the fixtures again. */
const SHOW_SEED_MOVEMENTS = false;
const SEED_MOVEMENT_IDS: ReadonlySet<string> = new Set(seedOrderItems.map((i) => i.id));

/* ─── State shape ─── */

type OrdersState = {
  items: OrderItem[];
  seeded: boolean;
  migratedFromDrafts: boolean;   // one-shot migration guard
};

function initState(): OrdersState {
  return {
    items: SHOW_SEED_MOVEMENTS ? [...seedOrderItems] : [],
    seeded: true,
    migratedFromDrafts: false,
  };
}

/* ─── Actions ─── */

type OrdersAction =
  | { type: "HYDRATE"; state: OrdersState }
  | { type: "CREATE_ITEM"; item: OrderItem }
  | { type: "UPDATE_ITEM"; id: string; updates: Partial<OrderItem> }
  | { type: "ADVANCE_STAGE"; id: string; to: OrderStage; actor: string; reason?: string }
  | { type: "ATTACH_DOC"; id: string; docNo: string }
  | { type: "DETACH_DOC"; id: string; docNo: string }
  | { type: "ATTACH_EVENT"; id: string; eventId: string }
  | { type: "SET_LOCATION"; id: string; location: OrderLocation }
  | { type: "CONFIRM_PROPOSAL"; id: string; updates?: Partial<OrderItem> }
  | { type: "REJECT_PROPOSAL"; id: string }
  | { type: "LINK_PAIRED"; id: string; pairedId: string }
  | { type: "LINK_ORPHAN"; id: string; inboundId: string }
  | { type: "RESOLVE_ORPHAN"; id: string; resolution: "manual-link" | "confirmed-no-source" | "linked" }
  | { type: "DELETE_ITEM"; id: string }
  | { type: "MIGRATE_FROM_DRAFTS"; items: OrderItem[] }
  | { type: "RESET" };

/* ─── Reducer ─── */

function touch<T extends Partial<OrderItem>>(updates: T): T {
  return { ...updates, updatedAt: new Date().toISOString() } as T;
}

function reducer(state: OrdersState, action: OrdersAction): OrdersState {
  switch (action.type) {
    case "HYDRATE":
      return action.state;

    case "CREATE_ITEM":
      return { ...state, items: [action.item, ...state.items] };

    case "UPDATE_ITEM":
      return {
        ...state,
        items: state.items.map((it) =>
          it.id === action.id ? { ...it, ...touch(action.updates) } : it,
        ),
      };

    case "ADVANCE_STAGE": {
      const nowISO = new Date().toISOString();
      return {
        ...state,
        items: state.items.map((it) => {
          if (it.id !== action.id) return it;
          const entry: OrderStageHistoryEntry = {
            stage: action.to,
            at: nowISO,
            actor: action.actor,
            reason: action.reason,
          };
          return {
            ...it,
            stage: action.to,
            updatedAt: nowISO,
            stageHistory: [...it.stageHistory, entry],
          };
        }),
      };
    }

    case "ATTACH_DOC":
      return {
        ...state,
        items: state.items.map((it) =>
          it.id === action.id
            ? { ...it, docNumbers: Array.from(new Set([...it.docNumbers, action.docNo])), updatedAt: new Date().toISOString() }
            : it,
        ),
      };

    case "DETACH_DOC":
      return {
        ...state,
        items: state.items.map((it) =>
          it.id === action.id
            ? { ...it, docNumbers: it.docNumbers.filter((d) => d !== action.docNo), updatedAt: new Date().toISOString() }
            : it,
        ),
      };

    case "ATTACH_EVENT":
      return {
        ...state,
        items: state.items.map((it) =>
          it.id === action.id
            ? { ...it, eventIds: Array.from(new Set([...it.eventIds, action.eventId])), updatedAt: new Date().toISOString() }
            : it,
        ),
      };

    case "SET_LOCATION":
      return {
        ...state,
        items: state.items.map((it) =>
          it.id === action.id ? { ...it, location: action.location, updatedAt: new Date().toISOString() } : it,
        ),
      };

    case "CONFIRM_PROPOSAL": {
      const nowISO = new Date().toISOString();
      return {
        ...state,
        items: state.items.map((it) => {
          if (it.id !== action.id) return it;
          return {
            ...it,
            ...(action.updates ?? {}),
            aiProposed: false,
            updatedAt: nowISO,
            stageHistory: [
              ...it.stageHistory,
              { stage: it.stage, at: nowISO, actor: "Ben", reason: "confirmed AI proposal" },
            ],
          };
        }),
      };
    }

    case "REJECT_PROPOSAL":
      return { ...state, items: state.items.filter((it) => it.id !== action.id) };

    case "LINK_PAIRED":
      return {
        ...state,
        items: state.items.map((it) => {
          if (it.id === action.id) return { ...it, pairedFlowId: action.pairedId, updatedAt: new Date().toISOString() };
          if (it.id === action.pairedId) return { ...it, pairedFlowId: action.id, updatedAt: new Date().toISOString() };
          return it;
        }),
      };

    case "LINK_ORPHAN":
      return {
        ...state,
        items: state.items.map((it) => {
          if (it.id !== action.id) return it;
          return {
            ...it,
            pairedFlowId: action.inboundId,
            orphanResolution: "manual-link",
            orphanedInbound: false,
            updatedAt: new Date().toISOString(),
          };
        }),
      };

    case "RESOLVE_ORPHAN":
      return {
        ...state,
        items: state.items.map((it) =>
          it.id === action.id
            ? { ...it, orphanResolution: action.resolution, updatedAt: new Date().toISOString() }
            : it,
        ),
      };

    case "DELETE_ITEM":
      return { ...state, items: state.items.filter((it) => it.id !== action.id) };

    case "MIGRATE_FROM_DRAFTS": {
      // Dedupe: never add an item whose id already exists in state
      const existing = new Set(state.items.map((i) => i.id));
      const fresh = action.items.filter((i) => !existing.has(i.id));
      return { ...state, items: [...state.items, ...fresh], migratedFromDrafts: true };
    }

    case "RESET":
      return initState();

    default:
      return state;
  }
}

/* ─── Persistence ─── */

function persist(state: OrdersState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage full / private mode — ignore */
  }
}

function load(): OrdersState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OrdersState;
    if (!parsed.seeded) return null;
    /* Strip seed fixtures a pre-gate blob persisted — user-created items
       (MV ids minted past the seed range) survive untouched. */
    if (!SHOW_SEED_MOVEMENTS) {
      parsed.items = parsed.items.filter((it) => !SEED_MOVEMENT_IDS.has(it.id));
    }
    /* Prune archived items (kept as stage 3 completed for > 30 days) to bound growth */
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    parsed.items = parsed.items.filter((it) => {
      if (it.stage !== 3) return true;
      const ts = new Date(it.updatedAt || it.createdAt).getTime();
      return ts > cutoff;
    });
    return parsed;
  } catch {
    return null;
  }
}

/* ─── Context shape ─── */

export type CreateItemParams = {
  entity: DocEntity;
  direction: OrderDirection;
  kind: OrderIdentityKind;
  counterpartyName: string;
  counterpartyId?: number;
  description: string;
  stage?: OrderStage;                  // default 0
  createdBy?: OrderCreatedBy;          // default "manual"
  aiProposed?: boolean;               // default false
  aiSource?: OrderAiSource;
  simplifiedIntake?: boolean;
  /* optional identity / stone fields */
  stoneId?: string;
  parcelId?: string;
  gemSingleId?: string;
  gemParcelId?: string;
  jewelId?: string;
  mountingId?: string;
  findingId?: string;
  materialName?: string;
  metalId?: string;
  caratWeight?: number;
  color?: string;
  clarity?: string;
  shape?: string;
  lab?: string;
  reportNo?: string;
  price?: number;
  currency?: DocCurrency;
  quantity?: number;
  location?: OrderLocation;
};

type OrdersContextValue = {
  items: OrderItem[];

  /* Selectors */
  getItem: (id: string) => OrderItem | undefined;
  itemsForEntity: (entity: DocEntity) => OrderItem[];
  itemsForEntityAndKind: (entity: DocEntity, kind: OrderIdentityKind) => OrderItem[];
  itemsByStage: (entity: DocEntity, stage: OrderStage) => OrderItem[];
  proposedItems: (entity?: DocEntity) => OrderItem[];
  orphanItems: (entity?: DocEntity) => OrderItem[];
  itemsInTransit: () => OrderItem[];             // cross-entity IT radar
  proposedCount: (entity?: DocEntity) => number;
  orphanCount: (entity?: DocEntity) => number;
  stageDistribution: (entity: DocEntity) => Record<OrderStage, number>;
  pairedOf: (id: string) => OrderItem | undefined;
  showsInInventoryList: (entity: DocEntity, kind: OrderIdentityKind) => OrderItem[];

  /* Mutations */
  createItem: (params: CreateItemParams) => OrderItem;
  updateItem: (id: string, updates: Partial<OrderItem>) => void;
  advanceStage: (id: string, to: OrderStage, actor?: string, reason?: string) => void;
  attachDoc: (id: string, docNo: string) => void;
  detachDoc: (id: string, docNo: string) => void;
  attachEvent: (id: string, eventId: string) => void;
  setLocation: (id: string, location: OrderLocation) => void;
  confirmProposal: (id: string, updates?: Partial<OrderItem>) => void;
  rejectProposal: (id: string) => void;
  linkPaired: (id: string, pairedId: string) => void;
  linkOrphan: (id: string, inboundId: string) => void;
  resolveOrphan: (id: string, resolution: "manual-link" | "confirmed-no-source" | "linked") => void;
  deleteItem: (id: string) => void;
  resetAll: () => void;

  /* Integration with draftDocumentStore: Stage 2 → 3 finalize */
  finalize: (id: string) => { ok: true; doc?: string } | { ok: false; reason: string };

  /* AI-proposed advance on paired outbound (after inbound hits Stage 3) */
  acceptProposedAdvance: (id: string) => void;
  dismissProposedAdvance: (id: string) => void;
};

const Ctx = createContext<OrdersContextValue | null>(null);

/* ─── Provider ─── */

export function OrdersProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, () => {
    if (typeof window === "undefined") return initState();
    return load() ?? initState();
  });

  const channelRef = useRef<BroadcastChannel | null>(null);
  const isRemoteUpdate = useRef(false);

  /* Persist + cross-tab broadcast on every state change */
  useEffect(() => {
    if (isRemoteUpdate.current) {
      isRemoteUpdate.current = false;
      return;
    }
    persist(state);
    try { channelRef.current?.postMessage({ type: "sync", state }); } catch { /* channel closed mid-transition */ }
  }, [state]);

  /* Cross-tab channel */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = channel;
    channel.onmessage = (event) => {
      if (event.data?.type === "sync" && event.data.state) {
        isRemoteUpdate.current = true;
        dispatch({ type: "HYDRATE", state: event.data.state });
      }
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, []);

  /* One-shot migration from draftDocumentStore on first mount (or when
     new drafts are created after mount). We add items that don't already
     exist under an MV-MIG-<docNo> id. */
  const drafts = useDraftDocuments();
  useEffect(() => {
    if (!drafts?.drafts) return;
    const existingIds = new Set(state.items.map((i) => i.id));
    const seen = new Set<string>();
    const toAdd = drafts.drafts
      .filter((d) => {
        /* Drafts are negotiation paperwork, not physical motion — a
           movement record should only exist once the doc is committed
           and goods actually start moving. Skipping drafts here stops
           the migrator minting fake "Sold (mazal)" placeholders that
           leaked into the Documents drawer (flagged 2026-05-21). */
        if (d.lifecycle !== "committed") return false;
        /* A voided doc keeps lifecycle="committed" (only status flips), but
           its goods motion was reversed — don't mint/re-mint a movement for
           it, otherwise a deleted movement reappears on the next render and
           the row keeps a stale chip. */
        if (d.status === "Void") return false;
        const id = `MV-MIG-${d.doc}`;
        if (existingIds.has(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map((d, i) => flowItemFromDraftDoc(d, i));
    if (toAdd.length > 0) {
      dispatch({ type: "MIGRATE_FROM_DRAFTS", items: toAdd });
    }
  }, [drafts?.drafts, state.items]);

  /* ─── Selectors (memoized) ─── */

  const getItem = useCallback(
    (id: string) => state.items.find((i) => i.id === id),
    [state.items],
  );

  const itemsForEntity = useCallback(
    (entity: DocEntity) => state.items.filter((i) => i.entity === entity),
    [state.items],
  );

  const itemsForEntityAndKind = useCallback(
    (entity: DocEntity, kind: OrderIdentityKind) =>
      state.items.filter((i) => i.entity === entity && i.kind === kind),
    [state.items],
  );

  const itemsByStage = useCallback(
    (entity: DocEntity, stage: OrderStage) =>
      state.items.filter((i) => i.entity === entity && i.stage === stage),
    [state.items],
  );

  const proposedItems = useCallback(
    (entity?: DocEntity) =>
      state.items.filter((i) => i.aiProposed && (!entity || i.entity === entity)),
    [state.items],
  );

  const orphanItems = useCallback(
    (entity?: DocEntity) =>
      state.items.filter(
        (i) =>
          i.orphanedInbound &&
          i.orphanResolution === "pending" &&
          (!entity || i.entity === entity),
      ),
    [state.items],
  );

  const itemsInTransit = useCallback(
    () =>
      state.items.filter(
        (i) =>
          i.stage < 3 &&
          i.chainOfCustody.some((s) => s.partyEntity) &&
          !i.location.label.toLowerCase().includes("safe"),
      ),
    [state.items],
  );

  const proposedCount = useCallback(
    (entity?: DocEntity) => proposedItems(entity).length,
    [proposedItems],
  );

  const orphanCount = useCallback(
    (entity?: DocEntity) => orphanItems(entity).length,
    [orphanItems],
  );

  const stageDistribution = useCallback(
    (entity: DocEntity): Record<OrderStage, number> => {
      const dist: Record<OrderStage, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
      for (const it of state.items) {
        if (it.entity === entity) dist[it.stage]++;
      }
      return dist;
    },
    [state.items],
  );

  const pairedOf = useCallback(
    (id: string) => {
      const item = state.items.find((i) => i.id === id);
      if (!item?.pairedFlowId) return undefined;
      return state.items.find((i) => i.id === item.pairedFlowId);
    },
    [state.items],
  );

  const showsInInventoryList = useCallback(
    (entity: DocEntity, kind: OrderIdentityKind) =>
      state.items.filter(
        (i) => i.entity === entity && i.kind === kind && i.stage >= 1 && i.stage <= 2,
      ),
    [state.items],
  );

  /* ─── Mutations ─── */

  const createItem = useCallback(
    (params: CreateItemParams): OrderItem => {
      const nowISO = new Date().toISOString();
      const stage = params.stage ?? 0;
      const item: OrderItem = {
        id: nextFlowId(state.items),
        entity: params.entity,
        direction: params.direction,
        stage,
        kind: params.kind,
        counterpartyName: params.counterpartyName,
        counterpartyId: params.counterpartyId,
        chainOfCustody: [],
        description: params.description,
        caratWeight: params.caratWeight,
        color: params.color,
        clarity: params.clarity,
        shape: params.shape,
        lab: params.lab,
        reportNo: params.reportNo,
        price: params.price,
        currency: params.currency ?? (params.entity === "br" ? "USD" : "EUR"),
        quantity: params.quantity,
        stoneId: params.stoneId,
        parcelId: params.parcelId,
        gemSingleId: params.gemSingleId,
        gemParcelId: params.gemParcelId,
        jewelId: params.jewelId,
        mountingId: params.mountingId,
        findingId: params.findingId,
        materialName: params.materialName,
        metalId: params.metalId,
        location: params.location ?? {
          label: params.entity === "gd" ? "PAR showroom" : "ANR safe",
          since: nowISO,
          source: "manual",
        },
        docNumbers: [],
        eventIds: [],
        createdBy: params.createdBy ?? "manual",
        aiProposed: params.aiProposed ?? false,
        aiSource: params.aiSource,
        simplifiedIntake: params.simplifiedIntake,
        createdAt: nowISO,
        updatedAt: nowISO,
        stageHistory: [
          {
            stage,
            at: nowISO,
            actor: params.createdBy === "ai-whatsapp" || params.createdBy === "ai-email" ? "AI" : "Ben",
            reason: `created at stage ${stage}`,
          },
        ],
      };
      dispatch({ type: "CREATE_ITEM", item });
      pushActivity({
        actor: params.createdBy === "ai-whatsapp" || params.createdBy === "ai-email" ? "AI" : "Ben",
        action: "flow-created",
        target: item.id,
        targetType: "document",
        detail: `${item.direction === "in" ? "↓" : item.direction === "out" ? "↑" : "↔"} ${item.kind} · ${item.counterpartyName}`,
        entity: item.entity,
        navId: `${item.entity}-flow`,
      });

      /* Auto-pair outbound-inbound same identity */
      const candidates = state.items.filter(
        (i) =>
          i.entity === item.entity &&
          i.direction !== item.direction &&
          !i.pairedFlowId &&
          sameIdentity(item, i),
      );
      if (candidates.length > 0) {
        const match = candidates[0];
        dispatch({ type: "LINK_PAIRED", id: item.id, pairedId: match.id });
      } else if (item.direction === "out") {
        /* No match found → flag orphan */
        dispatch({
          type: "UPDATE_ITEM",
          id: item.id,
          updates: { orphanedInbound: true, orphanResolution: "pending" },
        });
      }
      return item;
    },
    [state.items],
  );

  const updateItem = useCallback(
    (id: string, updates: Partial<OrderItem>) => dispatch({ type: "UPDATE_ITEM", id, updates }),
    [],
  );

  const advanceStage = useCallback(
    (id: string, to: OrderStage, actor = "Ben", reason?: string) =>
      dispatch({ type: "ADVANCE_STAGE", id, to, actor, reason }),
    [],
  );

  const attachDoc = useCallback(
    (id: string, docNo: string) => dispatch({ type: "ATTACH_DOC", id, docNo }),
    [],
  );

  const detachDoc = useCallback(
    (id: string, docNo: string) => dispatch({ type: "DETACH_DOC", id, docNo }),
    [],
  );

  const attachEvent = useCallback(
    (id: string, eventId: string) => dispatch({ type: "ATTACH_EVENT", id, eventId }),
    [],
  );

  const setLocation = useCallback(
    (id: string, location: OrderLocation) => dispatch({ type: "SET_LOCATION", id, location }),
    [],
  );

  const confirmProposal = useCallback(
    (id: string, updates?: Partial<OrderItem>) => {
      dispatch({ type: "CONFIRM_PROPOSAL", id, updates });
      pushActivity({
        actor: "Ben",
        action: "flow-confirmed",
        target: id,
        targetType: "document",
        detail: "AI proposal confirmed",
        entity: state.items.find((i) => i.id === id)?.entity ?? "br",
      });
    },
    [state.items],
  );

  const rejectProposal = useCallback(
    (id: string) => dispatch({ type: "REJECT_PROPOSAL", id }),
    [],
  );

  const linkPaired = useCallback(
    (id: string, pairedId: string) => dispatch({ type: "LINK_PAIRED", id, pairedId }),
    [],
  );

  const linkOrphan = useCallback(
    (id: string, inboundId: string) => dispatch({ type: "LINK_ORPHAN", id, inboundId }),
    [],
  );

  const resolveOrphan = useCallback(
    (id: string, resolution: "manual-link" | "confirmed-no-source" | "linked") =>
      dispatch({ type: "RESOLVE_ORPHAN", id, resolution }),
    [],
  );

  const deleteItem = useCallback(
    (id: string) => dispatch({ type: "DELETE_ITEM", id }),
    [],
  );

  const resetAll = useCallback(() => {
    if (typeof window !== "undefined") localStorage.removeItem(STORAGE_KEY);
    dispatch({ type: "RESET" });
  }, []);

  /* ─── Finalize: Stage 2 → Stage 3 ───
     Delegates to draftDocumentStore for the actual inventory mutation if a
     draft doc is attached. If no draft doc is attached (rare — covers
     simplified intake path), we just advance the stage without engine
     mutation — caller is responsible for any inventory side-effect.

     Pair logic: when an INBOUND item reaches Stage 3 and has a paired
     OUTBOUND at Stage 1 (Sold/mazal'd), propose advancing the paired
     outbound to Stage 2 (Dispatched) — the stone just arrived, sale can
     now physically progress. User sees an inline chip on the paired
     card: "AI: advance to Dispatched?" [Advance] [Dismiss]. */
  const finalize = useCallback(
    (id: string): { ok: true; doc?: string } | { ok: false; reason: string } => {
      const item = state.items.find((i) => i.id === id);
      if (!item) return { ok: false, reason: "Order item not found" };
      if (item.stage !== 2) return { ok: false, reason: `Can only finalize from Stage 2 (is ${item.stage})` };

      const check = canAdvanceStage(item);
      if (!check.canAdvance) return { ok: false, reason: check.reason };

      /* Find the draft doc to commit. Prefer non-committed ones. */
      const draftDoc = item.docNumbers
        .map((dn) => drafts?.getDraft?.(dn))
        .find((d) => d && d.lifecycle === "draft");

      let committedDocNo: string | undefined;
      if (draftDoc && drafts?.commitDraft) {
        const committed = drafts.commitDraft(draftDoc.doc);
        committedDocNo = committed?.doc;
      }

      dispatch({
        type: "ADVANCE_STAGE",
        id,
        to: 3,
        actor: "Ben",
        reason: committedDocNo ? `finalized via ${committedDocNo}` : "finalized (simplified intake)",
      });

      pushActivity({
        actor: "Ben",
        action: "flow-finalized",
        target: id,
        targetType: "document",
        detail: `${item.kind} ${item.description} → Stage 3${committedDocNo ? ` (${committedDocNo})` : ""}`,
        entity: item.entity,
        navId: `${item.entity}-flow`,
      });

      /* Auto-pair advance: if this is inbound and has a paired outbound at
         Stage 1, propose advancing the outbound to Stage 2. */
      if (item.direction === "in" && item.pairedFlowId) {
        const paired = state.items.find((i) => i.id === item.pairedFlowId);
        if (paired && paired.direction === "out" && paired.stage === 1) {
          dispatch({
            type: "UPDATE_ITEM",
            id: paired.id,
            updates: {
              proposedStageAdvance: 2,
              proposedStageAdvanceReason: `Paired inbound ${item.id} just finalized — stone is in stock, ready to dispatch`,
            },
          });
          pushActivity({
            actor: "AI",
            action: "flow-advance-proposed",
            target: paired.id,
            targetType: "document",
            detail: `Paired inbound ${item.id} reached Stage 3 — proposed advancing ${paired.id} to Dispatched`,
            entity: paired.entity,
            navId: `${paired.entity}-flow`,
          });
        }
      }

      return { ok: true, doc: committedDocNo };
    },
    [state.items, drafts],
  );

  const acceptProposedAdvance = useCallback(
    (id: string) => {
      const item = state.items.find((i) => i.id === id);
      if (!item || item.proposedStageAdvance == null) return;
      const to = item.proposedStageAdvance;
      dispatch({ type: "ADVANCE_STAGE", id, to, actor: "Ben", reason: "accepted AI advance proposal" });
      dispatch({
        type: "UPDATE_ITEM",
        id,
        updates: { proposedStageAdvance: undefined, proposedStageAdvanceReason: undefined },
      });
    },
    [state.items],
  );

  const dismissProposedAdvance = useCallback((id: string) => {
    dispatch({
      type: "UPDATE_ITEM",
      id,
      updates: { proposedStageAdvance: undefined, proposedStageAdvanceReason: undefined },
    });
  }, []);

  const value = useMemo<OrdersContextValue>(
    () => ({
      items: state.items,
      getItem,
      itemsForEntity,
      itemsForEntityAndKind,
      itemsByStage,
      proposedItems,
      orphanItems,
      itemsInTransit,
      proposedCount,
      orphanCount,
      stageDistribution,
      pairedOf,
      showsInInventoryList,
      createItem,
      updateItem,
      advanceStage,
      attachDoc,
      detachDoc,
      attachEvent,
      setLocation,
      confirmProposal,
      rejectProposal,
      linkPaired,
      linkOrphan,
      resolveOrphan,
      deleteItem,
      resetAll,
      finalize,
      acceptProposedAdvance,
      dismissProposedAdvance,
    }),
    [
      state.items, getItem, itemsForEntity, itemsForEntityAndKind, itemsByStage,
      proposedItems, orphanItems, itemsInTransit, proposedCount, orphanCount,
      stageDistribution, pairedOf, showsInInventoryList,
      createItem, updateItem, advanceStage, attachDoc, detachDoc, attachEvent,
      setLocation, confirmProposal, rejectProposal, linkPaired, linkOrphan,
      resolveOrphan, deleteItem, resetAll, finalize,
      acceptProposedAdvance, dismissProposedAdvance,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/* ─── Hook ─── */

export function useOrders(): OrdersContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useOrders must be used inside <OrdersProvider>");
  return ctx;
}
