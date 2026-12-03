/* ═══ TicketV2Store — provider for v2 tickets, items, outreach, BQ ═══
   Per brief: src/docs/briefs/inquiries-offers-v2.md §2 #11+#12.

   Frontend-only in-memory store for the v2 multi-item tickets system.
   Adapter interface ready to swap to Prisma once Ife's migration is
   live.

   Coexists with the v1 DeskStore (Deal/ticketsData) — they aren't
   merged; v2 owns the new shape and v1 will be migrated later via
   specMigration.ts. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  type Inquiry,
  type InquiryKind,
  type InquiryEntity,
  newInquiry,
  inquiriesSeed,
} from "@/data/tickets-v2";
import { mergeInquirySnapshot, dropFailedCreate, settleInFlightWrite } from "./inquiryMerge";
import { useAuth } from "@/lib/supabase/auth";
import {
  fetchInquiries,
  fetchInquiriesShared,
  upsertInquiry,
  softDeleteInquiry,
  subscribeToInquiries,
} from "@/lib/supabase/inquiriesRepo";
import {
  fetchTicketsOverlay,
  invalidateTicketsOverlay,
  pushTicketUpsert,
  pushTicketSortOrder,
  pushTicketDelete,
  pushCandidateUpsert,
  pushCandidateTransition,
  pushCandidateDelete,
  type TicketsOverlayMap,
} from "@/lib/supabase/inquiryTicketsRepo";

/* Overlay reads NEVER take the inquiries board down: on any failure (the
   spine tables not migrated yet — prod schema trails dev; a transient) we
   keep the last known overlay and let dual-read render the embedded items.
   Only the inquiries fetch itself may trigger the seed fallback. */
async function fetchTicketsOverlaySoft(prev: TicketsOverlayMap): Promise<TicketsOverlayMap> {
  try {
    return await fetchTicketsOverlay();
  } catch (err) {
    console.warn("tickets overlay unavailable — dual-read fallback", err);
    return prev;
  }
}
import {
  type Ticket,
  type LotType,
  type StoneType,
  type TicketKind,
  type Candidate,
  type CandidateSource,
  type CandidateInit,
  type CandidateCommEntry,
  newTicket,
  newCandidate,
  nextCandidateLabel,
} from "@/data/inquiry-items";
import {
  type Outreach,
  type OutreachRecipient,
  newOutreach,
} from "@/data/outreach";
import {
  type SupplierResponse,
  newSupplierResponse,
  type ResponseChannel,
} from "@/data/supplier-responses";
import { type BuyQuote, newBuyQuote } from "@/data/buy-quotes";
import { computeSpecScore } from "./lib/specQualityScore";

type Ctx = {
  tickets: Inquiry[];
  /* false until the first server snapshot SETTLES (success or fallback).
     The boot pull is staggered ~1s, so consumers (the pairing desk's demand
     rail) must be able to tell "still loading" from "genuinely none" instead
     of asserting an empty book during the boot window. */
  ticketsHydrated: boolean;
  outreach: Outreach[];
  responses: SupplierResponse[];
  quotes: BuyQuote[];

  /* Tickets */
  createInquiry: (kind: InquiryKind, entity: InquiryEntity, contactId: number | string, conversationId?: string, dealId?: string) => Inquiry;
  getInquiry: (id: string) => Inquiry | undefined;
  updateInquiry: (id: string, patch: Partial<Inquiry>) => void;
  /** Local-only patch — never persists (review-desk single-writer rule). */
  patchInquiryLocal: (id: string, patch: Partial<Inquiry>) => void;
  /** Delete an Inquiry. Cascades to its `items` (Tickets) since they
      live inside `Inquiry.items`, and prunes any outreach / responses /
      quotes that reference this Inquiry id. Called from the inquiry detail
      Delete action alongside the v1 DeskStore.deleteDeal so both halves
      of the hybrid v1↔v2 layer stay in sync. */
  deleteInquiry: (id: string) => void;
  /** Same cascade, addressed by the v1 Deal the Inquiry mirrors. For
      imperative callers that only know the deal id — the create-undo
      closures — where the v2 record may have materialised AFTER the
      closure was captured (it appears when the detail first mounts), so
      the lookup must happen at run time, not capture time. No-op when no
      v2 record exists for the deal. */
  deleteInquiryByDealId: (dealId: string) => void;

  /* Line items */
  addItem: (
    ticketId: string,
    lotType: LotType,
    stoneType: StoneType,
    /** Optional position/slot label — used on jewel tickets
        (e.g. "Center", "Side 1"). Plain tickets leave it blank. */
    label?: string,
    /** Line-item kind. Defaults to "stone" for back-compat. When "jewel"
        or "repair", lotType/stoneType still default (single/diamond_nat)
        but are ignored by the per-kind spec forms. */
    kind?: TicketKind,
  ) => Ticket | undefined;
  updateItem: (ticketId: string, itemId: string, patch: Partial<Ticket>) => void;
  removeItem: (ticketId: string, itemId: string) => void;
  /** Reorder line items in-place. Indices are array positions in
      `ticket.items`. Noop if indices are out of range or equal. */
  reorderItems: (ticketId: string, fromIndex: number, toIndex: number) => void;

  /* Candidates — one line item holds many. */
  /** Add a candidate. `init` seeds the found stone's real attributes at
      creation so persistence is ONE candidate_upsert (Find/Attach doors) —
      no blank-then-fill pair. Omitted by the legacy hand-add path. */
  addCandidate: (ticketId: string, itemId: string, source: CandidateSource, init?: CandidateInit) => Candidate | undefined;
  updateCandidate: (ticketId: string, itemId: string, candidateId: string, patch: Partial<Candidate>) => void;
  removeCandidate: (ticketId: string, itemId: string, candidateId: string) => void;
  appendCandidateComm: (
    ticketId: string,
    itemId: string,
    candidateId: string,
    target: "source" | "client",
    entry: CandidateCommEntry,
  ) => void;

  /* Outreach + responses */
  createOutreach: (ticketId: string, sentByUserId: string, inquiryItemId?: string) => Outreach;
  updateOutreach: (id: string, patch: Partial<Outreach>) => void;
  setOutreachRecipients: (outreachId: string, recipients: OutreachRecipient[]) => void;
  recordResponse: (outreachId: string, supplierContactId: number | string, channel: ResponseChannel, rawPayload: string) => SupplierResponse;
  updateResponse: (id: string, patch: Partial<SupplierResponse>) => void;

  /* Buy quotes */
  createQuote: (ticketId: string, draftedByUserId: string) => BuyQuote;
  updateQuote: (id: string, patch: Partial<BuyQuote>) => void;
};

const InquiryCtx = createContext<Ctx | null>(null);

export function InquiryStoreProvider({ children }: { children: ReactNode }) {
  /* Supabase auth state — when configured + signed in, Inquiries live in
     Postgres (table `public.inquiries`) and sync across tabs/devices via
     the realtime channel. When not configured (no .env keys) the store
     keeps the static seed for local-dev. */
  const { configured, session } = useAuth();
  const supabaseLive = configured && Boolean(session);

  const [tickets, setTickets] = useState<Inquiry[]>(
    supabaseLive ? [] : inquiriesSeed,
  );
  /* Seed mode has its data synchronously; live mode hydrates on the boot pull. */
  const [ticketsHydrated, setTicketsHydrated] = useState(!supabaseLive);
  const [outreach, setOutreach] = useState<Outreach[]>([]);
  const [responses, setResponses] = useState<SupplierResponse[]>([]);
  const [quotes, setQuotes] = useState<BuyQuote[]>([]);

  /* Diff-based persistence: each setTickets() coming from a user
     mutation is compared against the prior snapshot — added / changed
     inquiries are upserted, removed ones are soft-deleted. The
     skipNextPersist flag short-circuits the effect for state changes
     that came FROM the server (hydration + realtime refetches) so we
     don't echo them back. */
  const prevTicketsRef = useRef<Inquiry[]>(tickets);
  const skipNextPersist = useRef(true);
  /* Ids of inquiries created locally that the server hasn't confirmed yet.
     The hydrate is staggered (~1s, below) so the board can be interactive
     before its first snapshot lands. A create in that window is persisted
     fire-and-forget; if the snapshot predates the write, replacing the whole
     array would drop the new card from view — and lose it outright if the
     write failed. We keep such pending creates until the server returns them.
     (2026-06-25) */
  const pendingCreatesRef = useRef<Set<string>>(new Set());
  /* Per-id count of upsert writes still in flight. Creates persist
     fire-and-forget and every write is an UPSERT, so a later edit's write can
     still land the row even after the initial create's write rejected. We only
     reap a failed create once NO write for its id remains in flight — otherwise
     an immediate reconcile could race ahead of a newer write that's about to
     land the row and briefly drop the just-created card. */
  const inFlightWritesRef = useRef<Map<string, number>>(new Map());

  /* ── Table-backed items overlay (trade spine, 2026-07-18) ──
     Tickets + Candidates live in real tables now (src/docs/briefs/
     trade-spine.md). The overlay maps each inquiry's LEGACY id to its
     table state; a PROMOTED inquiry (tickets_promoted_at set) renders its
     items from rows — including an intentional zero-ticket state — while a
     never-promoted one keeps its embedded data.items[] (dual-read: worker
     drafts + repair-at-create stay jsonb until their first table write).
     The overlay is refreshed alongside every inquiries fetch; RPC writes
     touch the parent row server-side, so the existing inquiries realtime
     subscription already re-fires the refetch after every child write. */
  const overlayRef = useRef<TicketsOverlayMap>(new Map());

  const applyItemsOverlay = (rows: Inquiry[]): Inquiry[] =>
    rows.map((inq) => {
      const entry = overlayRef.current.get(inq.id);
      if (!entry || !entry.promotedAt) return inq;
      return { ...inq, items: entry.items };
    });

  /* Apply a server snapshot without clobbering a not-yet-confirmed local
     create. An id leaves the pending set the moment the server snapshot
     includes it (the write landed); any still-pending local-only ticket is
     kept, newest-first, so the delayed hydrate / a realtime refetch can't
     make a just-created card vanish. The common case (nothing pending) is a
     straight replace — identical to the prior behavior. */
  const applyServerTickets = (rows: Inquiry[]) => {
    /* An id leaves the pending set the moment the server confirms it by
       returning it in the snapshot — the write has landed. */
    const serverIds = new Set(rows.map((r) => r.id));
    for (const id of [...pendingCreatesRef.current]) {
      if (serverIds.has(id)) pendingCreatesRef.current.delete(id);
    }
    const overlaid = applyItemsOverlay(rows);
    setTickets((local) => mergeInquirySnapshot(local, overlaid, pendingCreatesRef.current));
  };

  /* Reconcile against the server after a create's write FAILED. The persist
     effect's catch drops the failed id from the pending set, which un-protects
     the local-only card; this refetch then lets server truth decide its fate —
     a row a transient error actually committed is kept, one that never landed
     is reaped. Without it the ghost could linger in this tab until some
     unrelated write triggers the next snapshot (a failed create writes nothing,
     so it fires no realtime event of its own). Read-only, so it can never
     destroy a maybe-committed row — unlike a blind local splice. */
  const reconcileFromServer = async () => {
    try {
      const [rows, overlay] = await Promise.all([
        fetchInquiries(),
        fetchTicketsOverlaySoft(overlayRef.current),
      ]);
      overlayRef.current = overlay;
      skipNextPersist.current = true;
      applyServerTickets(rows);
    } catch (err) {
      /* Server still unreachable — often the very reason the create failed.
         The id is already out of the pending set, so the next snapshot that
         does land reaps the ghost; it can no longer survive every snapshot. */
      console.error("reconcile inquiries after failed create", err);
    }
  };

  /* Hydrate from Supabase whenever we transition into a live session.
     First run with an empty table → push the seed up so the kanban
     renders the canonical sample data. */
  useEffect(() => {
    if (!supabaseLive) {
      skipNextPersist.current = true;
      setTickets(inquiriesSeed);
      return;
    }

    let cancelled = false;
    /* Delay 1000ms — InquiryStore is non-critical vs. DeskStore at mount;
       staggering prevents PGRST003 pool exhaustion on first load. */
    const bootTimer = setTimeout(() => {
      if (cancelled) return;
      (async () => {
        try {
          /* Shared boot read — DeskStore fetched the same table at t≈0; this
             +1s boot joins/reuses that read instead of pulling it again. The
             tickets overlay rides the same boot pull. */
          const [rows, overlay] = await Promise.all([
            fetchInquiriesShared(),
            fetchTicketsOverlaySoft(overlayRef.current),
          ]);
          if (cancelled) return;
          overlayRef.current = overlay;
          /* Bootstrap-on-empty was removed 2026-05-17. If `inquiriesSeed`
             ever became non-empty again (a regression in src/data/tickets-v2.ts)
             the old code would silently upsert mock inquiries into the real
             Supabase table on a fresh signup. Now we just render whatever
             the table holds — empty means empty, the kanban shows its empty
             state, no mock data sneaks in. */
          skipNextPersist.current = true;
          applyServerTickets(rows);
          setTicketsHydrated(true);
        } catch (err) {
          if (!cancelled) {
            console.error("fetch inquiries", err);
            setTicketsHydrated(true);
            /* Graceful degrade: fall back to the seed so the UI still
               renders. The mutation effect below skips persistence when
               supabaseLive is false (which it still is here in this
               branch's expectations). */
            skipNextPersist.current = true;
            setTickets(inquiriesSeed);
          }
        }
      })();
    }, 1000);

    let burstTimer: ReturnType<typeof setTimeout> | null = null;
    const doRefetch = async () => {
      try {
        /* Shared read: DeskStore's inquiries runner (1.5s, the cache owner)
           invalidates + refetches first; firing at 1.8s here means we JOIN
           that in-flight read or reuse its fresh result — one network pull
           serves both stores per burst instead of two full-table fetches.
           Child-table writes bump the parent row server-side, so this same
           burst path also refreshes the tickets overlay. */
        /* Drop the overlay's TTL cache first (2026-07-19). A realtime event
           means the server changed — but the overlay's 10s share-cache only
           clears on OUR OWN writes, so a change made by another tab or the
           worker was served from the pre-change snapshot. Worse, if no further
           event arrived after the TTL lapsed, nothing refetched and the stale
           tickets could sit on screen indefinitely. Invalidating here (not
           bypassing the cache) keeps the load protection the cache exists for:
           the burst timer already collapses a burst into ONE doRefetch, and the
           in-flight join still lets the other readers share this single pull. */
        invalidateTicketsOverlay();
        const [rows, overlay] = await Promise.all([
          fetchInquiriesShared(),
          fetchTicketsOverlaySoft(overlayRef.current),
        ]);
        if (cancelled) return;
        overlayRef.current = overlay;
        skipNextPersist.current = true;
        applyServerTickets(rows);
      } catch (err) {
        if (!cancelled) console.error("inquiries realtime refetch", err);
      }
    };
    const unsub = subscribeToInquiries(() => {
      if (burstTimer) clearTimeout(burstTimer);
      burstTimer = setTimeout(() => { burstTimer = null; void doRefetch(); }, 1800);
    });

    return () => {
      cancelled = true;
      clearTimeout(bootTimer);
      if (burstTimer) clearTimeout(burstTimer);
      unsub();
    };
  }, [supabaseLive]);

  /* Persist user mutations. Runs after every render where `tickets`
     identity changed; skips the first one after a server-driven
     update via the ref flag. */
  useEffect(() => {
    if (skipNextPersist.current) {
      skipNextPersist.current = false;
      prevTicketsRef.current = tickets;
      return;
    }
    if (!supabaseLive) {
      prevTicketsRef.current = tickets;
      return;
    }

    const prev = prevTicketsRef.current;
    const prevMap = new Map(prev.map((t) => [t.id, t]));
    const nextMap = new Map(tickets.map((t) => [t.id, t]));

    for (const t of tickets) {
      const old = prevMap.get(t.id);
      if (old !== t) {
        const id = t.id;
        /* Promoted inquiries: the server pins data.items (frozen legacy copy)
           and recomputes tickets_count from rows, so shipping the full items
           array (tens of KB with comms/attachments) is dead upload — strip it.
           Never-promoted inquiries keep the full payload (jsonb-mode). */
        const entry = overlayRef.current.get(t.id);
        const payload = entry?.promotedAt ? { ...t, items: undefined } : t;
        const inFlight = inFlightWritesRef.current;
        inFlight.set(id, (inFlight.get(id) ?? 0) + 1);
        /* Settle this write, then reap a failed create ONLY once it was the
           last write for this id still in flight (none can still land the row)
           AND it's still an unconfirmed pending create. Then it genuinely never
           reached the server: drop the pending marker so it stops masquerading
           as saved, and reconcile against server truth. A failed UPDATE to an
           already-confirmed inquiry isn't pending, so dropFailedCreate is a
           no-op and nothing is reaped. Waiting for the in-flight tally to
           empty is what prevents an immediate reconcile from racing ahead of a
           newer upsert that's about to save the just-created card. */
        const settle = (failed: boolean, err?: unknown) => {
          if (failed) console.error("upsert inquiry", id, err);
          if (
            settleInFlightWrite(inFlight, id, failed) &&
            dropFailedCreate(pendingCreatesRef.current, id)
          ) {
            void reconcileFromServer();
          }
        };
        upsertInquiry(payload as Inquiry).then(() => settle(false), (err) => settle(true, err));
      }
    }
    for (const t of prev) {
      if (!nextMap.has(t.id)) {
        softDeleteInquiry(t.id).catch((err) =>
          console.error("delete inquiry", t.id, err),
        );
      }
    }

    prevTicketsRef.current = tickets;
  }, [tickets, supabaseLive]);

  const createInquiry = useCallback<Ctx["createInquiry"]>(
    (kind, entity, contactId, conversationId, dealId) => {
      const t = newInquiry(kind, entity, contactId, conversationId, dealId);
      /* Mark pending so a snapshot that predates this create's write can't
         drop the card — cleared once the server returns it. Eager ref update
         (not plain setTickets): the workbench drain + Consignments batch
         create-then-addItem in the SAME tick — addItem precomputes from the
         ref, so a lagging ref would silently drop every drafted ticket. */
      pendingCreatesRef.current.add(t.id);
      ticketsRef.current = [t, ...ticketsRef.current];
      setTickets((arr) => (arr.some((x) => x.id === t.id) ? arr : [t, ...arr]));
      return t;
    },
    [],
  );

  const getInquiry = useCallback<Ctx["getInquiry"]>(
    (id) => tickets.find((t) => t.id === id),
    [tickets],
  );

  const updateInquiry = useCallback<Ctx["updateInquiry"]>((id, patch) => {
    setTickets((arr) =>
      arr.map((t) =>
        t.id === id
          ? { ...t, ...patch, updatedAt: new Date().toISOString() }
          : t,
      ),
    );
  }, []);

  /* LOCAL-ONLY patch — updates the in-memory copy WITHOUT triggering the
     diff-effect upsert above. Used by the review-desk decisions: the server
     write for `ai_suggested` goes through the targeted single-column helper
     (setInquiryAiSuggested), and stage/proposal go through the deal store —
     a full-row v2 upsert here would ride a STALE `stage` along and revert
     the deal-side move (the two stores are deliberately un-synced). Same
     skip mechanism the server hydrations use. */
  const patchInquiryLocal = useCallback<Ctx["patchInquiryLocal"]>(
    (id, patch) => {
      skipNextPersist.current = true;
      setTickets((arr) =>
        arr.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      );
    },
    [],
  );

  /* Cascade delete:
     - Remove the Inquiry from the `tickets` array. Its `items` (the new
       sub-item meaning of "Ticket") live inside and are gone with it.
     - Prune outreach records that target the Inquiry — they're
       meaningless without a target.
     - Prune supplier responses that point at a pruned outreach.
     - Prune buy quotes that reference this Inquiry. */
  const deleteInquiry = useCallback<Ctx["deleteInquiry"]>((id) => {
    /* Drop any pending-create flag so a deleted-before-sync inquiry isn't
       resurrected by the merge on the next snapshot. Ref mirrored eagerly
       (same-tick undo flows delete then recreate). */
    pendingCreatesRef.current.delete(id);
    ticketsRef.current = ticketsRef.current.filter((t) => t.id !== id);
    setTickets((arr) => arr.filter((t) => t.id !== id));
    setOutreach((arr) => {
      const doomed = arr.filter((o) => o.inquiryId === id).map((o) => o.id);
      if (doomed.length === 0) return arr;
      setResponses((rarr) => rarr.filter((r) => !doomed.includes(r.outreachId)));
      return arr.filter((o) => o.inquiryId !== id);
    });
    setQuotes((arr) => arr.filter((q) => q.inquiryId !== id));
  }, []);

  /* Live tickets mirror so long-lived imperative callers (the create-undo
     closures in the journal) can resolve dealId → v2 inquiry at RUN time.
     The v2 record often materialises AFTER the closure was captured (when
     the inquiry detail first mounts and drains its parked drafts), so a
     captured `tickets` array would miss it. */
  const ticketsRef = useRef<Inquiry[]>(tickets);
  ticketsRef.current = tickets;

  /* Ref mirror of the live flag so the []-dep mutation callbacks below can
     gate their table writes without re-binding. */
  const supabaseLiveRef = useRef(supabaseLive);
  supabaseLiveRef.current = supabaseLive;

  /* Apply a pure by-id transform to BOTH the live ref (eagerly — so a
     same-tick follow-up mutation sees its predecessor, e.g. the drain's
     addItem→updateItem pair) and React state. The transform must be pure
     and by-id so applying it to either base converges to the same result. */
  const applyLocal = (transform: (arr: Inquiry[]) => Inquiry[]) => {
    ticketsRef.current = transform(ticketsRef.current);
    setTickets(transform);
  };

  const deleteInquiryByDealId = useCallback<Ctx["deleteInquiryByDealId"]>(
    (dealId) => {
      const t = ticketsRef.current.find((x) => x.dealId === dealId);
      if (t) deleteInquiry(t.id);
    },
    [deleteInquiry],
  );

  /* Mutations below PRECOMPUTE their result from ticketsRef (the live
     mirror) instead of capturing values inside the setTickets updater —
     React may run updaters lazily/batched, and a table write decided
     inside one can silently never fire (found live: a status transition
     that stayed optimistic-only). The updater then applies the prebuilt
     object, which keeps it pure under strict-mode double-invoke. */
  const addItem = useCallback<Ctx["addItem"]>((ticketId, lotType, stoneType, label, kind) => {
    const inq = ticketsRef.current.find((t) => t.id === ticketId);
    if (!inq) return undefined;
    const items = inq.items ?? [];
    const item = newTicket(ticketId, items.length + 1, lotType, stoneType, label, kind);
    /* Spec score only meaningful for stone kind — jewel/repair skip. */
    if ((item.kind ?? "stone") === "stone") {
      item.specQualityScore = computeSpecScore(item).score;
    }
    const createdIndex = items.length;
    applyLocal((arr) =>
      arr.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              items: [...(t.items ?? []).filter((it) => it.id !== item.id), item],
              updatedAt: new Date().toISOString(),
            }
          : t,
      ),
    );
    /* Table write (trade spine): the row is the truth; local state above is
       the optimistic mirror. Retries internally while the inquiry's own
       create-upsert is still in flight. */
    if (supabaseLiveRef.current) {
      pushTicketUpsert(ticketId, item, createdIndex).catch((err) =>
        console.error("ticket upsert", ticketId, item.id, err),
      );
    }
    return item;
  }, []);

  const updateItem = useCallback<Ctx["updateItem"]>((ticketId, itemId, patch) => {
    const inq = ticketsRef.current.find((t) => t.id === ticketId);
    const current = (inq?.items ?? []).find((it) => it.id === itemId);
    if (!current) return;
    const merged: Ticket = { ...current, ...patch, updatedAt: new Date().toISOString() };
    /* Spec score only meaningful for stone kind — jewel/repair/watch
       carry no stone spec, so skip (mirrors addItem above). */
    if ((merged.kind ?? "stone") === "stone") {
      merged.specQualityScore = computeSpecScore(merged).score;
    }
    applyLocal((arr) =>
      arr.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              items: (t.items ?? []).map((it) => (it.id === itemId ? merged : it)),
              updatedAt: new Date().toISOString(),
            }
          : t,
      ),
    );
    if (supabaseLiveRef.current) {
      pushTicketUpsert(ticketId, merged).catch((err) =>
        console.error("ticket upsert", ticketId, itemId, err),
      );
      /* Defensive: a patch that swaps the whole candidates array (no current
         caller does) re-syncs each row — upserts converge idempotently. */
      if (Array.isArray((patch as Partial<Ticket>).candidates)) {
        for (const c of (patch as Partial<Ticket>).candidates ?? []) {
          pushCandidateUpsert(ticketId, itemId, c).catch((err) =>
            console.error("candidate upsert", ticketId, itemId, c.id, err),
          );
        }
      }
    }
  }, []);

  const removeItem = useCallback<Ctx["removeItem"]>((ticketId, itemId) => {
    applyLocal((arr) =>
      arr.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              items: (t.items ?? []).filter((it) => it.id !== itemId),
              updatedAt: new Date().toISOString(),
            }
          : t,
      ),
    );
    if (supabaseLiveRef.current) {
      pushTicketDelete(ticketId, itemId).catch((err) =>
        console.error("ticket delete", ticketId, itemId, err),
      );
    }
  }, []);

  /* Reorder line items. Out-of-range or equal indices are a no-op so
     the caller doesn't have to bounds-check. The `position` fields on
     the Tickets aren't rewritten — row labels derive from array
     index at render time (TicketNav numbers rows `{idx + 1}`), so
     the persistent `.position` stays tied to item identity. */
  const reorderItems = useCallback<Ctx["reorderItems"]>((ticketId, fromIndex, toIndex) => {
    if (fromIndex === toIndex) return;
    const inq = ticketsRef.current.find((t) => t.id === ticketId);
    const items = inq?.items ?? [];
    if (fromIndex < 0 || fromIndex >= items.length) return;
    if (toIndex < 0 || toIndex >= items.length) return;
    const next = items.slice();
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    applyLocal((arr) =>
      arr.map((t) =>
        t.id === ticketId
          ? { ...t, items: next, updatedAt: new Date().toISOString() }
          : t,
      ),
    );
    if (supabaseLiveRef.current) {
      pushTicketSortOrder(ticketId, next).catch((err) =>
        console.error("ticket reorder", ticketId, err),
      );
    }
  }, []);

  const addCandidate = useCallback<Ctx["addCandidate"]>((ticketId, itemId, source, init) => {
    const inq = ticketsRef.current.find((t) => t.id === ticketId);
    const item = (inq?.items ?? []).find((it) => it.id === itemId);
    if (!item) return undefined;
    const cand = newCandidate(source, nextCandidateLabel(item.candidates ?? []), init);
    applyLocal((arr) =>
      arr.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              items: (t.items ?? []).map((it) =>
                it.id === itemId
                  ? {
                      ...it,
                      candidates: [
                        ...(it.candidates ?? []).filter((c) => c.id !== cand.id),
                        cand,
                      ],
                      updatedAt: new Date().toISOString(),
                    }
                  : it,
              ),
              updatedAt: new Date().toISOString(),
            }
          : t,
      ),
    );
    if (supabaseLiveRef.current) {
      pushCandidateUpsert(ticketId, itemId, cand).catch((err) =>
        console.error("candidate upsert", ticketId, itemId, cand.id, err),
      );
    }
    return cand;
  }, []);

  const updateCandidate = useCallback<Ctx["updateCandidate"]>(
    (ticketId, itemId, candidateId, patch) => {
      const inq = ticketsRef.current.find((t) => t.id === ticketId);
      const item = (inq?.items ?? []).find((it) => it.id === itemId);
      const current = (item?.candidates ?? []).find((c) => c.id === candidateId);
      if (!current) return;
      const prevStatus = current.status;
      const merged: Candidate = { ...current, ...patch, updatedAt: new Date().toISOString() };
      applyLocal((arr) =>
        arr.map((t) =>
          t.id === ticketId
            ? {
                ...t,
                items: (t.items ?? []).map((it) =>
                  it.id === itemId
                    ? {
                        ...it,
                        candidates: (it.candidates ?? []).map((c) =>
                          c.id === candidateId ? merged : c,
                        ),
                        updatedAt: new Date().toISOString(),
                      }
                    : it,
                ),
                updatedAt: new Date().toISOString(),
              }
            : t,
        ),
      );
      if (supabaseLiveRef.current) {
        /* Status moves ONLY through the transition RPC (edge-guarded,
           event-logged). Leaving the terminal 'pick' carries the explicit
           un-pick flag — the operator's status click IS the explicit act,
           and the decision log records the reversal as its own event. */
        const statusChanged = "status" in patch && merged.status !== prevStatus;
        const otherKeys = Object.keys(patch).filter((k) => k !== "status");
        if (otherKeys.length > 0) {
          pushCandidateUpsert(ticketId, itemId, merged).catch((err) =>
            console.error("candidate upsert", ticketId, itemId, candidateId, err),
          );
        }
        if (statusChanged) {
          pushCandidateTransition(ticketId, itemId, candidateId, merged.status, {
            unpick: prevStatus === "pick",
          }).catch((err) =>
            console.error("candidate transition", ticketId, itemId, candidateId, err),
          );
        }
      }
    },
    [],
  );

  const removeCandidate = useCallback<Ctx["removeCandidate"]>(
    (ticketId, itemId, candidateId) => {
      applyLocal((arr) =>
        arr.map((t) => {
          if (t.id !== ticketId) return t;
          const items = (t.items ?? []).map((it) => {
            if (it.id !== itemId) return it;
            return {
              ...it,
              candidates: (it.candidates ?? []).filter((c) => c.id !== candidateId),
              updatedAt: new Date().toISOString(),
            };
          });
          return { ...t, items, updatedAt: new Date().toISOString() };
        }),
      );
      if (supabaseLiveRef.current) {
        pushCandidateDelete(ticketId, itemId, candidateId).catch((err) =>
          console.error("candidate delete", ticketId, itemId, candidateId, err),
        );
      }
    },
    [],
  );

  const appendCandidateComm = useCallback<Ctx["appendCandidateComm"]>(
    (ticketId, itemId, candidateId, target, entry) => {
      const inq = ticketsRef.current.find((t) => t.id === ticketId);
      const item = (inq?.items ?? []).find((it) => it.id === itemId);
      const current = (item?.candidates ?? []).find((c) => c.id === candidateId);
      if (!current) return;
      const key = target === "source" ? "commsWithSource" : "commsWithClient";
      const prior = current[key] ?? [];
      /* Idempotent under any double-apply: the entry id can only appear once. */
      const merged: Candidate = {
        ...current,
        [key]: [...prior.filter((e) => e.id !== entry.id), entry],
        updatedAt: new Date().toISOString(),
      };
      applyLocal((arr) =>
        arr.map((t) =>
          t.id === ticketId
            ? {
                ...t,
                items: (t.items ?? []).map((it) =>
                  it.id === itemId
                    ? {
                        ...it,
                        candidates: (it.candidates ?? []).map((c) =>
                          c.id === candidateId ? merged : c,
                        ),
                        updatedAt: new Date().toISOString(),
                      }
                    : it,
                ),
                updatedAt: new Date().toISOString(),
              }
            : t,
        ),
      );
      if (supabaseLiveRef.current) {
        pushCandidateUpsert(ticketId, itemId, merged).catch((err) =>
          console.error("candidate comm upsert", ticketId, itemId, candidateId, err),
        );
      }
    },
    [],
  );

  const createOutreach = useCallback<Ctx["createOutreach"]>(
    (ticketId, sentByUserId, inquiryItemId) => {
      const o = newOutreach(ticketId, sentByUserId, inquiryItemId);
      setOutreach((arr) => [o, ...arr]);
      return o;
    },
    [],
  );

  const updateOutreach = useCallback<Ctx["updateOutreach"]>((id, patch) => {
    setOutreach((arr) =>
      arr.map((o) =>
        o.id === id
          ? { ...o, ...patch, updatedAt: new Date().toISOString() }
          : o,
      ),
    );
  }, []);

  const setOutreachRecipients = useCallback<Ctx["setOutreachRecipients"]>(
    (outreachId, recipients) => {
      updateOutreach(outreachId, { recipients });
    },
    [updateOutreach],
  );

  const recordResponse = useCallback<Ctx["recordResponse"]>(
    (outreachId, supplierContactId, channel, rawPayload) => {
      const r = newSupplierResponse(outreachId, supplierContactId, channel, rawPayload);
      setResponses((arr) => [r, ...arr]);
      return r;
    },
    [],
  );

  const updateResponse = useCallback<Ctx["updateResponse"]>((id, patch) => {
    setResponses((arr) => arr.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }, []);

  const createQuote = useCallback<Ctx["createQuote"]>((ticketId, draftedByUserId) => {
    const q = newBuyQuote(ticketId, draftedByUserId);
    setQuotes((arr) => [q, ...arr]);
    return q;
  }, []);

  const updateQuote = useCallback<Ctx["updateQuote"]>((id, patch) => {
    setQuotes((arr) =>
      arr.map((q) =>
        q.id === id
          ? { ...q, ...patch, updatedAt: new Date().toISOString() }
          : q,
      ),
    );
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      tickets,
      ticketsHydrated,
      outreach,
      responses,
      quotes,
      createInquiry,
      getInquiry,
      updateInquiry,
      patchInquiryLocal,
      deleteInquiry,
      deleteInquiryByDealId,
      addItem,
      updateItem,
      removeItem,
      reorderItems,
      addCandidate,
      updateCandidate,
      removeCandidate,
      appendCandidateComm,
      createOutreach,
      updateOutreach,
      setOutreachRecipients,
      recordResponse,
      updateResponse,
      createQuote,
      updateQuote,
    }),
    [
      tickets,
      ticketsHydrated,
      outreach,
      responses,
      quotes,
      createInquiry,
      getInquiry,
      updateInquiry,
      patchInquiryLocal,
      deleteInquiry,
      deleteInquiryByDealId,
      addItem,
      updateItem,
      removeItem,
      reorderItems,
      addCandidate,
      updateCandidate,
      removeCandidate,
      appendCandidateComm,
      createOutreach,
      updateOutreach,
      setOutreachRecipients,
      recordResponse,
      updateResponse,
      createQuote,
      updateQuote,
    ],
  );

  return <InquiryCtx.Provider value={value}>{children}</InquiryCtx.Provider>;
}

export function useInquiryStore(): Ctx {
  const ctx = useContext(InquiryCtx);
  if (!ctx) throw new Error("useInquiryStore must be inside InquiryStoreProvider");
  return ctx;
}

/** Like useInquiryStore but tolerant of a missing provider (isolated preview /
    harness routes render desk components without the full store tree) —
    returns null instead of throwing. For optional integrations only, e.g. the
    create-undo closures that clean up the v2 copy when one exists. */
export function useInquiryStoreOptional(): Ctx | null {
  return useContext(InquiryCtx);
}
