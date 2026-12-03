"use client";

/* ═══ LeadStore — pre-paper placeholder state (pipeline-br.md v1.1) ═══
   v1.1 adds:
   - assignedTo resolver (team-inbox sentinel for shared sources)
   - linkedConversationId + linkedDealId
   - claimLead
   - selectors by Deal, by Conversation, and teamInboxLeads
*/

import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useEffect,
  useRef,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  seedLeads,
  nextLeadId,
  TEAM_INBOX,
  type Lead,
  type LeadId,
  type LeadDirection,
  type LeadSource,
} from "@/data/leads";
import type { DocEntity, DocSubtype, DocCurrency } from "@/data/documents";
import { useDraftDocuments } from "@/logic/stores/draftDocumentStore";
import { pushActivity } from "@/data/activity-log";
import {
  fetchLeads,
  upsertLead,
  upsertLeads,
  softDeleteLead,
  subscribeToLeads,
} from "@/lib/supabase/leadsRepo";
import { emitToast } from "@/ui/Toast";

/* Leads are DB-ONLY (2026-06-29, Ife) — no localStorage. Same rule as drafts:
   business data lives in Supabase, the DB is authoritative, and we evict the
   legacy cached blob on mount. */
const LEGACY_STORAGE_KEY = "sprks.leads.v1";
const CHANNEL_NAME = "sprks-leads";

/* ─── Assignment rules (pipeline-br.md v1.1 §1) ─────────────────── */
function resolveInitialAssignee(params: {
  source: LeadSource;
  sharedSource?: boolean;
  createdBy?: string;
  dealOwnerId?: string;
  ticketOwnerId?: string;
  loggedInUserId?: string;
  fallbackUserId: string;
}): string {
  if (params.dealOwnerId) return params.dealOwnerId;
  if (params.ticketOwnerId) return params.ticketOwnerId;
  if (params.source === "ai-whatsapp" || params.source === "ai-email") {
    if (params.sharedSource) return TEAM_INBOX;
    return params.createdBy || params.fallbackUserId;
  }
  if (params.source === "walk-in" || params.source === "voice" || params.source === "manual") {
    return params.loggedInUserId || params.createdBy || params.fallbackUserId;
  }
  return params.fallbackUserId;
}

type LeadState = { leads: Lead[]; seeded: boolean };

function initState(): LeadState {
  /* Boot EMPTY — leads are DB-only and hydrate from Supabase on mount (mirrors
     draftDocumentStore). The hardcoded demo seedLeads must NOT paint on mount:
     they were flashing in the Announced lane for ~1s before the DB hydrate
     replaced them (the "dummy data on load" bug). The board now shows a loading
     skeleton, then the real DB leads (an honest empty Announced lane when there
     are none — no dummy fallback). seedLeads stays imported only as the migrate
     /dedup reference below; it is never rendered. */
  return { leads: [], seeded: true };
}

type LeadAction =
  | { type: "HYDRATE"; state: LeadState }
  | { type: "CREATE"; lead: Lead }
  | { type: "UPDATE"; id: LeadId; updates: Partial<Lead> }
  | { type: "CLAIM"; id: LeadId; userId: string }
  | { type: "CONVERT"; id: LeadId; draftDocNo: string }
  | { type: "REJECT"; id: LeadId; reason?: string }
  | { type: "DELETE"; id: LeadId }
  | { type: "RESET" };

function reducer(state: LeadState, action: LeadAction): LeadState {
  switch (action.type) {
    case "HYDRATE":
      return action.state;
    case "CREATE":
      return { ...state, leads: [action.lead, ...state.leads] };
    case "UPDATE":
      return {
        ...state,
        leads: state.leads.map((l) => (l.id === action.id ? { ...l, ...action.updates } : l)),
      };
    case "CLAIM":
      return {
        ...state,
        leads: state.leads.map((l) => (l.id === action.id ? { ...l, assignedTo: action.userId } : l)),
      };
    case "CONVERT": {
      const now = new Date().toISOString();
      return {
        ...state,
        leads: state.leads.map((l) =>
          l.id === action.id
            ? { ...l, status: "converted", convertedToDraft: action.draftDocNo, convertedAt: now }
            : l,
        ),
      };
    }
    case "REJECT": {
      const now = new Date().toISOString();
      return {
        ...state,
        leads: state.leads.map((l) =>
          l.id === action.id
            ? { ...l, status: "rejected", rejectedAt: now, rejectedReason: action.reason }
            : l,
        ),
      };
    }
    case "DELETE":
      return { ...state, leads: state.leads.filter((l) => l.id !== action.id) };
    case "RESET":
      return initState();
    default:
      return state;
  }
}


export type CreateLeadParams = {
  entity: DocEntity;
  direction: LeadDirection;
  counterpartyName: string;
  counterpartyId?: number;
  description: string;
  estimatedPrice?: number;
  estimatedWeight?: number;
  currency?: DocCurrency;
  location?: string;
  notes?: string;
  source?: LeadSource;
  aiConfidence?: number;
  aiSnippet?: string;
  aiMessageId?: string;
  linkedConversationId?: string;
  linkedDealId?: string;
  assignedTo?: string;
  sharedSource?: boolean;
  dealOwnerId?: string;
  ticketOwnerId?: string;
  loggedInUserId?: string;
  createdBy?: string;
};

type LeadsCtx = {
  leads: Lead[];
  /** True until the first DB hydrate resolves — drives the board's loading
      skeleton so the Announced lane never flashes seed/empty while leads load. */
  hydrating: boolean;
  getLead: (id: LeadId) => Lead | undefined;
  leadsForEntity: (entity: DocEntity) => Lead[];
  leadsByDirection: (entity: DocEntity, direction: LeadDirection | "all") => Lead[];
  openLeads: (entity?: DocEntity) => Lead[];
  openLeadsCount: (entity?: DocEntity) => number;
  leadsByCounterparty: (contactId: number) => Lead[];
  leadsByDeal: (dealId: string) => Lead[];
  leadsByConversation: (conversationId: string) => Lead[];
  teamInboxLeads: (entity?: DocEntity) => Lead[];

  createLead: (params: CreateLeadParams) => Lead;
  updateLead: (id: LeadId, updates: Partial<Lead>) => void;
  claimLead: (id: LeadId, userId: string) => void;
  convertLead: (id: LeadId, subtype: DocSubtype) => { doc: string } | undefined;
  /* Receive an Announced incoming-goods lead into real stock — its stones land in
     the universal stones inventory (Natural/Lab bucket) and the lead is marked
     converted. Server-side via /api/movement/receive (parses the supplier sheet /
     uses extracted specs). Resolves with the count or an error message. */
  receiveToStock: (id: LeadId) => Promise<{ ok: boolean; count?: number; source?: string; error?: string }>;
  rejectLead: (id: LeadId, reason?: string) => void;
  deleteLead: (id: LeadId) => void;
  resetAll: () => void;
};

const Ctx = createContext<LeadsCtx | null>(null);

export function LeadsProvider({ children }: { children: ReactNode }) {
  /* Always start empty; the DB-hydrate effect below fills from Supabase on
     mount. No localStorage read — the DB is the source of truth. */
  const [state, dispatch] = useReducer(reducer, undefined, initState);

  /* True until the first DB hydrate resolves — lets the board show a loading
     skeleton in the Announced lane instead of an empty flash. */
  const [hydrating, setHydrating] = useState(true);

  const channelRef = useRef<BroadcastChannel | null>(null);
  const isRemoteUpdate = useRef(false);

  /* ─── Supabase-backed DB mirror state (2026-06-25) ────────────────────────
     mirrorReady flips true once the DB is confirmed reachable (hydrate effect
     below); until then every mirror is a no-op so offline mode never pushes
     demo data up. leadsRef/mirrorRef are refs so the lead methods can stay
     dependency-free (refs are exempt from exhaustive-deps). */
  const mirrorReady = useRef(false);
  const leadsRef = useRef(state.leads);
  leadsRef.current = state.leads;
  const mirrorRef = useRef<(run: () => Promise<void>, failMsg?: string) => void>(() => {});
  mirrorRef.current = (run, failMsg) => {
    if (!mirrorReady.current) return;
    void run().catch((err: unknown) => {
      console.warn("[leads mirror]", err instanceof Error ? err.message : String(err));
      /* The optimistic local change already showed as success, but the shared
         row never persisted — the next realtime hydrate will REVERT it. Surface
         that to the user (via the global toast bus; this provider renders above
         the ToastProvider) so the silent revert isn't a mystery. */
      emitToast(
        failMsg ??
          "Couldn't save that movement change to the shared workspace — it may not stick. Check your connection.",
        "error",
      );
    });
  };

  useEffect(() => {
    if (isRemoteUpdate.current) {
      isRemoteUpdate.current = false;
      return;
    }
    /* Cross-tab echo via BroadcastChannel (NOT localStorage). The DB mirror is
       done per-mutation by the lead methods; nothing is persisted to LS. */
    try { channelRef.current?.postMessage({ type: "sync", state }); } catch { /* channel closed mid-transition */ }
  }, [state]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const ch = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = ch;
    ch.onmessage = (ev) => {
      if (ev.data?.type === "sync" && ev.data.state) {
        isRemoteUpdate.current = true;
        dispatch({ type: "HYDRATE", state: ev.data.state });
      }
    };
    return () => {
      ch.close();
      channelRef.current = null;
    };
  }, []);

  /* ─── Hydrate from Supabase, then mirror writes back (2026-06-25) ──────────
     Leads moved off browser localStorage into Supabase (public.leads) so they're
     durable, cross-device, and reachable by server-side Sprks AI / the inbox
     worker (which can't touch localStorage). Ben (CEO) gave the go-ahead.

     Non-breaking by design:
     - localStorage stays an offline cache (the persist effect above is untouched),
       so the board paints instantly from cache on mount.
     - On mount we fetch the DB. If reachable, the DB is authoritative: HYDRATE
       from it (an empty DB → an honest empty board — no demo seed shown). Any REAL
       local lead created before the table existed is migrated up first so no work
       is lost; the hardcoded demo seedLeads are deliberately NOT pushed to shared
       staging.
     - If the DB is unreachable / not yet migrated, we keep the localStorage seed
       exactly as before — nothing breaks. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    /* Drafts/leads are DB-only — purge any legacy cached blob from the browser. */
    try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch { /* private mode */ }
    let cancelled = false;
    void (async () => {
      try {
        const dbLeads = await fetchLeads();
        if (cancelled) return;
        const dbIds = new Set(dbLeads.map((l) => l.id));
        const seedIds = new Set(seedLeads.map((l) => l.id));
        const migrateUp = leadsRef.current.filter(
          (l) => !dbIds.has(l.id) && !seedIds.has(l.id),
        );
        if (migrateUp.length) {
          try {
            await upsertLeads(migrateUp);
          } catch {
            /* best-effort; still show them locally below */
          }
        }
        if (cancelled) return;
        isRemoteUpdate.current = true; // skip persist+broadcast for the hydrate
        dispatch({
          type: "HYDRATE",
          state: { leads: [...migrateUp, ...dbLeads], seeded: true },
        });
        mirrorReady.current = true;
      } catch {
        /* DB unreachable / table not yet migrated → stay EMPTY (no localStorage
           seed fallback anymore). Live edits still try to mirror up. */
        mirrorReady.current = false;
      } finally {
        /* Loading done either way — clear the skeleton. */
        if (!cancelled) setHydrating(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Live board: the inbox worker writes Announced leads server-side, so refetch
     on any leads change and re-hydrate. No-op until the DB is confirmed live. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const unsub = subscribeToLeads(() => {
      if (!mirrorReady.current) return;
      void (async () => {
        try {
          const dbLeads = await fetchLeads();
          isRemoteUpdate.current = true;
          dispatch({ type: "HYDRATE", state: { leads: dbLeads, seeded: true } });
        } catch {
          /* transient; the next change or reconnect retries */
        }
      })();
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const drafts = useDraftDocuments();

  const getLead = useCallback((id: LeadId) => state.leads.find((l) => l.id === id), [state.leads]);
  const leadsForEntity = useCallback(
    (entity: DocEntity) => state.leads.filter((l) => l.entity === entity),
    [state.leads],
  );
  const leadsByDirection = useCallback(
    (entity: DocEntity, direction: LeadDirection | "all") =>
      direction === "all"
        ? state.leads.filter((l) => l.entity === entity)
        : state.leads.filter((l) => l.entity === entity && l.direction === direction),
    [state.leads],
  );
  const openLeads = useCallback(
    (entity?: DocEntity) =>
      state.leads.filter((l) => l.status === "open" && (!entity || l.entity === entity)),
    [state.leads],
  );
  const openLeadsCount = useCallback(
    (entity?: DocEntity) => openLeads(entity).length,
    [openLeads],
  );
  const leadsByCounterparty = useCallback(
    (contactId: number) => state.leads.filter((l) => l.counterpartyId === contactId),
    [state.leads],
  );
  const leadsByDeal = useCallback(
    (dealId: string) => state.leads.filter((l) => l.linkedDealId === dealId),
    [state.leads],
  );
  const leadsByConversation = useCallback(
    (conversationId: string) =>
      state.leads.filter((l) => l.linkedConversationId === conversationId),
    [state.leads],
  );
  const teamInboxLeads = useCallback(
    (entity?: DocEntity) =>
      state.leads.filter(
        (l) =>
          l.assignedTo === TEAM_INBOX && l.status === "open" && (!entity || l.entity === entity),
      ),
    [state.leads],
  );

  const createLead = useCallback(
    (params: CreateLeadParams): Lead => {
      const nowISO = new Date().toISOString();
      const source = params.source ?? "manual";
      const assignedTo =
        params.assignedTo ??
        resolveInitialAssignee({
          source,
          sharedSource: params.sharedSource,
          createdBy: params.createdBy,
          dealOwnerId: params.dealOwnerId,
          ticketOwnerId: params.ticketOwnerId,
          loggedInUserId: params.loggedInUserId,
          fallbackUserId: params.entity === "gd" ? "laurent" : "ben",
        });
      const lead: Lead = {
        id: nextLeadId(state.leads),
        entity: params.entity,
        direction: params.direction,
        counterpartyName: params.counterpartyName,
        counterpartyId: params.counterpartyId,
        description: params.description,
        estimatedPrice: params.estimatedPrice,
        estimatedWeight: params.estimatedWeight,
        currency: params.currency ?? (params.entity === "br" ? "USD" : "EUR"),
        location: params.location,
        notes: params.notes,
        source,
        aiConfidence: params.aiConfidence,
        aiSnippet: params.aiSnippet,
        aiMessageId: params.aiMessageId,
        linkedConversationId: params.linkedConversationId,
        linkedDealId: params.linkedDealId,
        assignedTo,
        status: "open",
        createdAt: nowISO,
        createdBy:
          params.createdBy ?? (source === "ai-whatsapp" || source === "ai-email" ? "AI" : "Ben"),
      };
      dispatch({ type: "CREATE", lead });
      mirrorRef.current(() => upsertLead(lead));
      pushActivity({
        actor: lead.createdBy,
        action: "lead-created",
        target: lead.id,
        targetType: "document",
        detail: `${lead.direction === "in" ? "↓" : "↑"} ${lead.counterpartyName} · ${lead.description}`,
        entity: lead.entity,
        navId: `${lead.entity}-movements`,
      });
      return lead;
    },
    [state.leads],
  );

  const updateLead = useCallback((id: LeadId, updates: Partial<Lead>) => {
    dispatch({ type: "UPDATE", id, updates });
    const prev = leadsRef.current.find((l) => l.id === id);
    if (prev) mirrorRef.current(() => upsertLead({ ...prev, ...updates }));
  }, []);

  const claimLead = useCallback(
    (id: LeadId, userId: string) => {
      dispatch({ type: "CLAIM", id, userId });
      const lead = state.leads.find((l) => l.id === id);
      if (lead) {
        mirrorRef.current(() => upsertLead({ ...lead, assignedTo: userId }));
        pushActivity({
          actor: userId,
          action: "lead-claimed",
          target: lead.id,
          targetType: "document",
          detail: `Claimed by ${userId}`,
          entity: lead.entity,
          navId: `${lead.entity}-movements`,
        });
      }
    },
    [state.leads],
  );

  const convertLead = useCallback(
    (id: LeadId, subtype: DocSubtype): { doc: string } | undefined => {
      const lead = state.leads.find((l) => l.id === id);
      if (!lead || lead.status !== "open") return undefined;
      const draft = drafts.createDraft({
        subtype,
        entity: lead.entity,
        contact: lead.counterpartyName,
        contactId: lead.counterpartyId,
      });
      drafts.updateDraft(draft.doc, {
        originLeadId: lead.id,
        linkedDealId: lead.linkedDealId,
        assignedTo: lead.assignedTo,
        note: lead.notes ?? lead.description,
        detail: `From Lead ${lead.id} · ${lead.description}`,
      });
      dispatch({ type: "CONVERT", id, draftDocNo: draft.doc });
      mirrorRef.current(
        () =>
          upsertLead({
            ...lead,
            status: "converted",
            convertedToDraft: draft.doc,
            convertedAt: new Date().toISOString(),
          }),
        `Draft ${draft.doc} was created, but saving the conversion of ${lead.id} to the shared workspace failed — it may reappear as open for your team. Check your connection.`,
      );
      pushActivity({
        actor: lead.assignedTo,
        action: "lead-converted",
        target: lead.id,
        targetType: "document",
        detail: `Lead ${lead.id} → ${subtype} ${draft.doc}`,
        entity: lead.entity,
        navId: `${lead.entity}-movements`,
      });
      return { doc: draft.doc };
    },
    [state.leads, drafts],
  );

  const rejectLead = useCallback(
    (id: LeadId, reason?: string) => {
      dispatch({ type: "REJECT", id, reason });
      const lead = state.leads.find((l) => l.id === id);
      if (lead) {
        mirrorRef.current(() =>
          upsertLead({
            ...lead,
            status: "rejected",
            rejectedAt: new Date().toISOString(),
            rejectedReason: reason,
          }),
        );
        pushActivity({
          actor: "Ben",
          action: "lead-rejected",
          target: lead.id,
          targetType: "document",
          detail: `Rejected: ${reason ?? "no reason given"}`,
          entity: lead.entity,
          navId: `${lead.entity}-movements`,
        });
      }
    },
    [state.leads],
  );

  const receiveToStock = useCallback(
    async (id: LeadId): Promise<{ ok: boolean; count?: number; source?: string; error?: string }> => {
      try {
        const res = await fetch("/api/movement/receive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leadId: id }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          count?: number;
          source?: string;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          return { ok: false, error: json.error ?? `Receive failed (${res.status})` };
        }
        /* Optimistically reflect the conversion; the realtime sub also refreshes
           from the DB row the route just updated. */
        dispatch({
          type: "UPDATE",
          id,
          updates: { status: "converted", convertedAt: new Date().toISOString() },
        });
        return { ok: true, count: json.count, source: json.source };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    [],
  );

  const deleteLead = useCallback((id: LeadId) => {
    dispatch({ type: "DELETE", id });
    mirrorRef.current(() => softDeleteLead(id));
  }, []);

  const resetAll = useCallback(() => {
    if (typeof window !== "undefined") {
      try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch { /* private mode */ }
    }
    dispatch({ type: "RESET" });
  }, []);

  const value = useMemo<LeadsCtx>(
    () => ({
      leads: state.leads,
      hydrating,
      getLead,
      leadsForEntity,
      leadsByDirection,
      openLeads,
      openLeadsCount,
      leadsByCounterparty,
      leadsByDeal,
      leadsByConversation,
      teamInboxLeads,
      createLead,
      updateLead,
      claimLead,
      convertLead,
      receiveToStock,
      rejectLead,
      deleteLead,
      resetAll,
    }),
    [
      state.leads,
      hydrating,
      getLead,
      leadsForEntity,
      leadsByDirection,
      openLeads,
      openLeadsCount,
      leadsByCounterparty,
      leadsByDeal,
      leadsByConversation,
      teamInboxLeads,
      createLead,
      updateLead,
      claimLead,
      convertLead,
      receiveToStock,
      rejectLead,
      deleteLead,
      resetAll,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLeads(): LeadsCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useLeads must be used inside <LeadsProvider>");
  return ctx;
}
