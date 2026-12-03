/* ═══ MESSAGES STORE — Supabase-backed state for conversation MESSAGES ═══
 *
 * Extracted from DeskStore (desk-store-sectioning-plan.md — "MESSAGES STORE"
 * design). Owns the `conversationMessages` state + the READ/LOAD pipeline (the
 * thread-open fetch that was Ife's original slowness complaint) + the live
 * open-thread subscription + basic state ops. Modelled on teamStore /
 * appointmentsStore.
 *
 * ⚠️ COUPLING (why the API is uuid-centric, not conversation-aware):
 *  - `getConversationMessages` must resolve a conversation's uuid to match
 *    messages keyed by legacy-id OR uuid. Conversations live in DeskStore, so
 *    this store CANNOT look them up — callers pass the resolved `convUuid`.
 *  - The loaders need the conv's uuid + last-message stamp (for the
 *    already-current short-circuit) — passed in, not read.
 *  - The OUTBOUND send/persist pipeline stays in DeskStore (it needs
 *    conversations/contacts/attachments); it will read messages via the bridge
 *    and write signed-body back via `updateMessage`.
 *
 * MIGRATED — <MessagesProvider> is the sole owner of conversationMessages as
 * of the desk-store split (mounted in page.tsx; DeskStore reads messages via
 * the bridge described above, its own hydrate/subscription was removed, not
 * duplicated).
 */

"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { supabaseConfigured } from "@/lib/supabase/client";
import { useAuth as useSupabaseAuth } from "@/lib/supabase/auth";
import {
  fetchMessagesForConversation as fetchMessagesForConv,
  fetchOlderMessagesForConversation as fetchOlderMessagesForConv,
  fetchMessagesAroundMessage as fetchMessagesAround,
  subscribeToMessages as subscribeToMessagesRealtime,
} from "@/lib/supabase/inboxRepo";
import {
  messagesData as conversationMessagesSeed,
  type Message as ConversationMessage,
} from "@/data/conversations";
import { fetchThreadWithRetry } from "@/logic/stores/threadFetchRetry";

export type MsgLoadState = "idle" | "loading" | "loaded" | "error";

/* Thread open fetches the newest FULL_PAGE in ONE round-trip. (Was a two-phase
   30-then-100: paint 30, then a fire-and-forget 100 that RE-downloaded the same
   30 + 70 more — two heavy round-trips per open, for the identical history a
   single 100-row fetch yields. There is no load-older-on-scroll in the thread
   — SingleStreamChat's scroll handler only remembers scroll position — so 100
   is the full depth a user can see; fetching it once neither reduces history
   nor leaves a "loaded"-but-truncated thread on a partial failure.) A forced
   load (Combine preview / deep-link) already fetched the full window in one go. */
const MESSAGES_FULL_PAGE = 100;

/* Thread-open fetch resilience (inbox-speed sweep). A stalled wifi used to hang
   the skeleton forever — no timeout, no retry. Now: each attempt aborts after
   12s, and a failure retries with a short backoff before finally showing the
   error state (SingleStreamChat then offers a one-click Retry). */
const THREAD_FETCH_TIMEOUT_MS = 12_000;
/* Backoff BEFORE retry attempts 2 and 3 (attempt 1 fires immediately). */
const THREAD_FETCH_BACKOFFS_MS = [1500, 4000];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type MessagesStoreValue = {
  conversationMessages: ConversationMessage[];
  /** Messages for a conversation. `convUuid` (resolved by the caller from the
      conversations it holds) lets us match rows keyed by legacy-id OR uuid. */
  getConversationMessages: (
    conversationId: string,
    convUuid?: string,
  ) => ConversationMessage[];
  getConversationMsgLoadState: (
    conversationId: string,
    convUuid?: string,
  ) => MsgLoadState;
  /** DeskStore (which owns conversations) installs a legacy-id→uuid resolver so
      the getters keep their worker-imported-thread tolerance without callers
      having to plumb the uuid through. Ref-backed → no re-render. */
  setConvUuidResolver: (fn: (conversationId: string) => string | undefined) => void;
  /** Point the live subscription at the open thread's uuid (null = none). */
  setActiveConversation: (uuid: string | null) => void;
  /** Fetch + hydrate a thread. Caller resolves `uuid` + `lastMessageAt` from the
      conversation. `opts.aroundMessageId` fetches a window centered on a message
      (deep-links). `opts.force` bypasses the already-current short-circuit. */
  loadConversationMessages: (
    conversationId: string,
    uuid: string,
    lastMessageAt: string | undefined,
    opts?: { aroundMessageId?: string; force?: boolean },
  ) => Promise<void>;
  /** Load the next page already stored in Supabase. `databaseExhausted` tells
      WhatsApp callers to request another remote ON_DEMAND page. `loaded` counts
      NEW rows only (boundary re-arrivals excluded). `oldestKey` identifies the
      thread's current oldest loaded row in cursor order — remote-crawl callers
      compare it across polls to detect progress, because a realtime-delivered
      page arrives BEFORE the poll and would otherwise read as `loaded: 0` and
      be misfiled as "phone has no more" (Codex review). */
  loadOlderMessages: (
    conversationId: string,
    uuid: string,
  ) => Promise<{
    loaded: number;
    databaseExhausted: boolean;
    oldestKey: string | null;
  }>;
  /** Append a message that ALREADY carries its id (DeskStore mints ids via its
      own mintConvMsgId authority). Advances the counter past it; does NOT mark
      it server-sourced, so the DeskStore outbound persist effect still mirrors +
      sends it. Replaces the old `dispatch(CREATE_CONV_MESSAGE)`. */
  addBuiltMessage: (msg: ConversationMessage) => void;
  updateMessage: (id: string, patch: Partial<ConversationMessage>) => void;
  markRead: (id: string) => void;
  /** Batch mark-read: flips `read` on every id in ONE state update (was one
      dispatch per message — each remapping the whole array — on every open). */
  markReadBatch: (ids: string[]) => void;
  /** Merge a fetched batch (id-keyed; server rows win). */
  hydrateMessages: (msgs: ConversationMessage[]) => void;
  /** Mark an id as already-in-Supabase so the persist effect won't mirror it
      back (locally-built messages that another path persists/sends). */
  noteServerSourced: (id: string) => void;
  /** Consume the server-sourced marker: true = was server-sourced (skip persist)
      and the marker is cleared so a later genuine edit of the id still persists. */
  takeServerSourced: (id: string) => boolean;
};

const MessagesContext = createContext<MessagesStoreValue | null>(null);

/** id-keyed merge — server rows replace local by id; advances the CM counter
    past every hydrated id so a locally-minted id never collides. */
function mergeById(
  existing: ConversationMessage[],
  incoming: ConversationMessage[],
): ConversationMessage[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<string, ConversationMessage>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return Array.from(byId.values());
}

function maxCmNum(msgs: ConversationMessage[], floor: number): number {
  let mx = floor;
  for (const m of msgs) {
    const match = /^CM-(\d+)$/.exec(m.id);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > mx) mx = n;
    }
  }
  return mx;
}

export function MessagesProvider({ children }: { children: React.ReactNode }) {
  const supaAuth = useSupabaseAuth();

  /* Seed parity with the old DeskStore initState (it seeded from messagesData);
     live rows overlay by id on hydrate. */
  const [conversationMessages, setConversationMessages] = useState<
    ConversationMessage[]
  >(() => [...conversationMessagesSeed]);
  const [convMsgLoad, setConvMsgLoad] = useState<
    Record<string, "loading" | "loaded" | "error">
  >({});
  const [activeConvUuid, setActiveConvUuid] = useState<string | null>(null);

  /* Local CM-id counter, advanced past every id seen from hydrate/addBuiltMessage
     (real rows are server-sourced; DeskStore mints ids via its own authority —
     see addBuiltMessage). Kept in a ref so it never drives a re-render. */
  const nextConvMsgNum = useRef(conversationMessagesSeed.length + 1);
  /* Ids brought in FROM the server (lazy fetch + realtime echo) that the future
     DeskStore persist effect must NOT mirror back. Exposed conceptually via the
     bridge later; for now it dedupes the store's own hydrate vs subscription. */
  const serverSourcedMsgIds = useRef<Set<string>>(new Set());

  /* legacy-id→uuid resolver installed by DeskStore (ref → no re-render). */
  const convUuidResolverRef = useRef<(id: string) => string | undefined>(
    () => undefined,
  );
  const setConvUuidResolver = useCallback(
    (fn: (conversationId: string) => string | undefined) => {
      convUuidResolverRef.current = fn;
    },
    [],
  );

  /* Per-(conversationId,uuid) sorted-slice cache with STABLE identity. Keyed by
     the caller's exact lookup pair; each entry remembers the array VERSION it was
     built at. On a call, if the version is unchanged we hand back the same slice
     reference; if it advanced we recompute and, when the slice is
     element-for-element identical, KEEP the old reference so an unrelated
     conversation's message change never forces a fresh array here.

     Why this matters: the old getter filtered+sorted the whole array with a fresh
     identity per call AND changed identity on every message, so every
     `[messages]`-dep memo/effect downstream (ConversationPanel, InboxV2 rowVMs,
     the mark-read effect) re-ran on every tick — pure client-render storm. Keying
     on a version INT (not the source array object) is what keeps this honest: an
     entry for a conversation never queried again holds only an int + its own
     slice, never a retained snapshot of the whole past global array (Codex
     ship-review P2, 2026-07-24 — the array-ref key pinned one full past array per
     inactive conversation). */
  const convMsgsCacheRef = useRef<
    Map<string, { version: number; arr: ConversationMessage[] }>
  >(new Map());

  /* Stable identity ([] deps, reads the live array through convMsgsRef) so this
     getter never re-triggers a downstream memo just by existing. */
  const getConversationMessages = useCallback(
    (conversationId: string, convUuid?: string): ConversationMessage[] => {
      const uuid = convUuid ?? convUuidResolverRef.current(conversationId);
      const source = convMsgsRef.current;
      const version = convMsgsVersionRef.current;
      const cacheKey = `${conversationId}\u0000${uuid ?? ""}`;
      const cache = convMsgsCacheRef.current;
      const cached = cache.get(cacheKey);
      if (cached && cached.version === version) return cached.arr;
      const next = source
        .filter((m) => {
          const mm = m as {
            conversationId?: string;
            conversationUuid?: string;
          };
          return (
            mm.conversationId === conversationId ||
            (uuid != null &&
              (mm.conversationId === uuid || mm.conversationUuid === uuid))
          );
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      /* Same members, same order → reuse the prior reference (only the source
         pointer moves forward), so downstream identity checks keep skipping. */
      if (
        cached &&
        cached.arr.length === next.length &&
        cached.arr.every((m, i) => m === next[i])
      ) {
        cache.set(cacheKey, { version, arr: cached.arr });
        return cached.arr;
      }
      cache.set(cacheKey, { version, arr: next });
      return next;
    },
    [],
  );

  const getConversationMsgLoadState = useCallback(
    (conversationId: string, convUuid?: string): MsgLoadState => {
      const uuid = convUuid ?? convUuidResolverRef.current(conversationId);
      const st =
        convMsgLoad[conversationId] ??
        (uuid ? convMsgLoad[uuid] : undefined);
      return st ?? "idle";
    },
    [convMsgLoad],
  );

  const hydrateMessages = useCallback((msgs: ConversationMessage[]) => {
    if (msgs.length === 0) return;
    for (const sm of msgs) {
      const id = (sm as { id?: string }).id;
      if (id) serverSourcedMsgIds.current.add(id);
    }
    setConversationMessages((prev) => {
      const merged = mergeById(prev, msgs);
      nextConvMsgNum.current = maxCmNum(merged, nextConvMsgNum.current - 1) + 1;
      return merged;
    });
  }, []);

  const setActiveConversation = useCallback((uuid: string | null) => {
    setActiveConvUuid(uuid);
  }, []);

  /* Live mirror of the message array for callbacks that must have a STABLE
     identity (loadConversationMessages is held in DeskStore's ctx — if its
     identity changed on every message it would recompute the whole DeskStore
     ctx and re-render all ~64 desk consumers, the exact churn we're removing).
     Reading the ref instead of `conversationMessages` keeps the callback stable
     while still seeing the current messages for the already-current check. */
  const convMsgsRef = useRef<ConversationMessage[]>(conversationMessages);
  /* Monotonic version bumped ONLY when the array identity actually advances, so
     the slice cache above keys on a cheap int instead of retaining the array
     object (an old source ref pinned a full past global snapshot per inactive
     conversation — Codex ship-review 2026-07-24). */
  const convMsgsVersionRef = useRef(0);
  if (convMsgsRef.current !== conversationMessages) {
    convMsgsRef.current = conversationMessages;
    convMsgsVersionRef.current += 1;
  }

  /* Thread-open load supersession (fetch-resilience sweep). Each load bumps its
     thread's token; the retry loop bails the instant a NEWER load for the SAME
     thread starts (a force reload). A superseded attempt stops retrying, never
     writes load-state, and its in-flight fetch is aborted so a dead-wifi socket
     is released. Merge-by-id (hydrateMessages) means even a straggler that lands
     late can only ADD rows, never clobber the thread now shown.

     SUPERSESSION IS PER-THREAD, DELIBERATELY. It used to also key off a single
     global "latest thread" ref plus one shared abort controller, which meant
     concurrent loads of DIFFERENT threads killed each other: the panel hydrates
     every folded-in sub-thread in a loop, and the Combine preview prefetches
     every candidate in a loop, so all but the last became stale instantly and
     never hydrated — folded-in messages went missing and the preview card showed
     a fabricated zero count. Threads load independently; only a newer request for
     the SAME thread supersedes. Each thread therefore gets its own controller. */
  const loadTokenRef = useRef<Map<string, number>>(new Map());
  const activeFetchAbortRef = useRef<Map<string, AbortController>>(new Map());

  const loadConversationMessages = useCallback(
    async (
      conversationId: string,
      uuid: string,
      lastMessageAt: string | undefined,
      opts?: { aroundMessageId?: string; force?: boolean },
    ): Promise<void> => {
      if (!supabaseConfigured() || !supaAuth.session) return;
      if (uuid.startsWith("demo-")) {
        setConvMsgLoad((s) => ({ ...s, [conversationId]: "loaded" }));
        return;
      }
      /* Register this load as the latest FOR THIS THREAD. Set BEFORE the
         already-current short-circuit so a re-open of an already-hydrated thread
         still supersedes that thread's own still-running retry loop. Loads of
         OTHER threads run untouched — the panel and the Combine preview both
         hydrate several threads at once on purpose. */
      const myToken = (loadTokenRef.current.get(conversationId) ?? 0) + 1;
      loadTokenRef.current.set(conversationId, myToken);
      const isStale = () =>
        loadTokenRef.current.get(conversationId) !== myToken;
      /* Release this thread's own still-running fetch (re-open OR force
         re-request) so a stalled socket is dropped, not left hanging. Other
         threads' fetches are none of this load's business. */
      activeFetchAbortRef.current.get(conversationId)?.abort();
      activeFetchAbortRef.current.delete(conversationId);
      const forced = opts?.force || !!opts?.aroundMessageId;
      /* Already-current short-circuit: skip the network when we hold messages
         for this thread AND none is older than the conversation's last-message
         stamp (the live subscription delta-appends while open). */
      if (!forced) {
        try {
          const convLastAt = lastMessageAt
            ? new Date(lastMessageAt).getTime()
            : 0;
          const loadedForConv = convMsgsRef.current.filter((m) => {
            const mm = m as {
              conversationId?: string;
              conversationUuid?: string;
            };
            return (
              mm.conversationId === conversationId ||
              mm.conversationId === uuid ||
              mm.conversationUuid === uuid
            );
          });
          if (loadedForConv.length > 0 && convLastAt > 0) {
            const newestLoaded = loadedForConv.reduce((mx, m) => {
              const mm = m as { sentAt?: string; createdAt?: string };
              const t = new Date(mm.sentAt ?? mm.createdAt ?? 0).getTime();
              return t > mx ? t : mx;
            }, 0);
            if (newestLoaded >= convLastAt) return;
          }
        } catch {
          /* any doubt → fall through to the fetch (correctness over savings) */
        }
      }
      setConvMsgLoad((s) => ({ ...s, [conversationId]: "loading" }));
      const runFetch = async (signal: AbortSignal): Promise<ConversationMessage[]> =>
        opts?.aroundMessageId
          ? /* Deep-link: fetch the window CENTERED on the target. */
            ((await fetchMessagesAround(
              uuid,
              opts.aroundMessageId,
              undefined,
              signal,
            )) as unknown as ConversationMessage[])
          : /* ONE fetch of the newest full window — no 30-then-100 double
               round-trip. Same history depth as before; the id-keyed merge just
               extends the thread. */
            ((await fetchMessagesForConv(
              uuid,
              MESSAGES_FULL_PAGE,
              signal,
            )) as unknown as ConversationMessage[]);

      /* attempt 0 immediate, then one per backoff. A 12s stall aborts the
         attempt and the loop retries; a newer request for THIS thread makes
         isStale() true and the loop drops out silently. Each attempt's controller
         is stashed under this thread's id so the next open of the SAME thread can
         release a stalled socket without touching any other thread's fetch. */
      const outcome = await fetchThreadWithRetry<ConversationMessage[]>({
        runFetch,
        isStale,
        backoffsMs: THREAD_FETCH_BACKOFFS_MS,
        timeoutMs: THREAD_FETCH_TIMEOUT_MS,
        sleep,
        registerController: (c) => {
          activeFetchAbortRef.current.set(conversationId, c);
        },
      });
      /* Whoever is still the current load for this thread owns the cleanup. */
      if (!isStale()) activeFetchAbortRef.current.delete(conversationId);
      if (outcome.kind === "stale") return;
      if (outcome.kind === "ok") {
        /* Merge-by-id (no clobber). A newer request for this thread that landed
           during the fetch was already caught inside the kernel (→ stale), so
           reaching here means this is still the live load for the thread. */
        hydrateMessages(outcome.value);
        setConvMsgLoad((s) => ({ ...s, [conversationId]: "loaded" }));
        return;
      }
      console.error(
        "[MessagesStore] hydrate conv messages failed after retries:",
        outcome.error,
      );
      /* A network/RLS/server failure must NOT read as "loaded" — loaded + empty
         is how SingleStreamChat shows "No messages yet", which would mask a real
         failure as a genuine empty thread (audit finding #9). The error state now
         carries a one-click Retry in the panel. */
      if (!isStale()) setConvMsgLoad((s) => ({ ...s, [conversationId]: "error" }));
    },
    /* convMsgsRef (not conversationMessages) keeps this callback STABLE — see
       the ref comment above. */
    [supaAuth.session, hydrateMessages],
  );

  const olderLoadInFlightRef = useRef<Set<string>>(new Set());
  const loadOlderMessages = useCallback(
    async (
      conversationId: string,
      uuid: string,
    ): Promise<{
      loaded: number;
      databaseExhausted: boolean;
      oldestKey: string | null;
    }> => {
      if (!supabaseConfigured() || !supaAuth.session) {
        return { loaded: 0, databaseExhausted: false, oldestKey: null };
      }
      if (olderLoadInFlightRef.current.has(uuid)) {
        return { loaded: 0, databaseExhausted: false, oldestKey: null };
      }
      /* Oldest loaded row BY THE CURSOR'S OWN KEY (sentAt, uuid) — sorting by
         any other field could pick a non-minimal cursor, and a too-new cursor
         re-fetches only already-known rows: loaded stays 0 with exhausted
         false, and every further top-scroll repeats the same no-progress
         fetch. */
      const loadedForConv = convMsgsRef.current
        .filter((m) => {
          const mm = m as { conversationId?: string; conversationUuid?: string };
          return (
            mm.conversationId === conversationId ||
            mm.conversationId === uuid ||
            mm.conversationUuid === uuid
          );
        })
        .sort((a, b) => {
          const am = a as { sentAt?: string; uuid?: string };
          const bm = b as { sentAt?: string; uuid?: string };
          const at = am.sentAt ?? a.createdAt;
          const bt = bm.sentAt ?? b.createdAt;
          if (at !== bt) return at < bt ? -1 : 1;
          const au = am.uuid ?? "";
          const bu = bm.uuid ?? "";
          return au < bu ? -1 : au > bu ? 1 : 0;
        });
      const oldest = loadedForConv[0] as
        | (ConversationMessage & { sentAt?: string; createdAt: string; uuid?: string })
        | undefined;
      if (!oldest) return { loaded: 0, databaseExhausted: true, oldestKey: null };
      const keyOf = (m: { sentAt?: string; createdAt: string; uuid?: string; id: string }) =>
        `${m.sentAt ?? m.createdAt}|${m.uuid ?? m.id}`;

      olderLoadInFlightRef.current.add(uuid);
      try {
        const result = await fetchOlderMessagesForConv(
          uuid,
          oldest.sentAt ?? oldest.createdAt,
          oldest.uuid,
          MESSAGES_FULL_PAGE,
        );
        /* Report NEW rows, not raw page size — boundary rows that tie on the
           cursor timestamp can re-arrive, and callers use `loaded` to decide
           whether the crawl made progress. */
        const known = new Set(loadedForConv.map((m) => m.id));
        const fresh = result.messages.filter(
          (m) => !known.has((m as { id?: string }).id ?? ""),
        );
        hydrateMessages(result.messages as unknown as ConversationMessage[]);
        /* Cursor-ordered identity of the oldest row AFTER this call's own
           merge (the page returns oldest→newest, so row 0 is the new oldest
           when anything came back). Remote-crawl callers compare later polls
           against THIS — baselining on the pre-fetch oldest would let a final
           partial LOCAL page read as phone-delivered progress and stop the
           poll after one round (Codex round 2). */
        const first = result.messages[0] as
          | { sentAt?: string; createdAt: string; uuid?: string; id: string }
          | undefined;
        return {
          loaded: fresh.length,
          databaseExhausted: result.exhausted,
          oldestKey: first ? keyOf(first) : keyOf(oldest),
        };
      } finally {
        olderLoadInFlightRef.current.delete(uuid);
      }
    },
    [supaAuth.session, hydrateMessages],
  );

  const addBuiltMessage = useCallback((msg: ConversationMessage) => {
    setConversationMessages((prev) => {
      const next = [...prev, msg];
      nextConvMsgNum.current = maxCmNum(next, nextConvMsgNum.current - 1) + 1;
      return next;
    });
  }, []);

  const noteServerSourced = useCallback((id: string) => {
    serverSourcedMsgIds.current.add(id);
  }, []);

  const takeServerSourced = useCallback((id: string): boolean => {
    if (serverSourcedMsgIds.current.has(id)) {
      serverSourcedMsgIds.current.delete(id);
      return true;
    }
    return false;
  }, []);

  const updateMessage = useCallback(
    (id: string, patch: Partial<ConversationMessage>) => {
      setConversationMessages((prev) =>
        prev.map((m) => (m.id === id ? { ...m, ...patch } : m)),
      );
    },
    [],
  );

  const markRead = useCallback(
    (id: string) => {
      updateMessage(id, { read: true } as Partial<ConversationMessage>);
    },
    [updateMessage],
  );

  /* Flip `read` on a whole batch in ONE state update. Returns `prev` untouched
     when nothing actually changed, so a converged re-run is a no-op (no render).
     Replaces the per-message markRead loop that remapped the entire array N
     times on every thread open. */
  const markReadBatch = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setConversationMessages((prev) => {
      let changed = false;
      const next = prev.map((m) => {
        if (idSet.has(m.id) && !(m as { read?: boolean }).read) {
          changed = true;
          return { ...m, read: true } as ConversationMessage;
        }
        return m;
      });
      return changed ? next : prev;
    });
  }, []);

  /* Live message stream for the OPEN thread — delta-appends inbound + the echo
     of the operator's own outbound; re-fetches on reconnect so a drop never
     loses a message. */
  const loadRef = useRef(loadConversationMessages);
  loadRef.current = loadConversationMessages;
  const activeLastAtRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!supabaseConfigured() || !supaAuth.session || !activeConvUuid) return;
    const unsub = subscribeToMessagesRealtime(
      activeConvUuid,
      (msg) => {
        hydrateMessages([msg as unknown as ConversationMessage]);
      },
      () => {
        void loadRef.current(
          activeConvUuid,
          activeConvUuid,
          activeLastAtRef.current,
          { force: true },
        );
      },
    );
    return () => unsub();
  }, [activeConvUuid, supaAuth.session, hydrateMessages]);

  const value = useMemo<MessagesStoreValue>(
    () => ({
      conversationMessages,
      getConversationMessages,
      getConversationMsgLoadState,
      setConvUuidResolver,
      setActiveConversation,
      loadConversationMessages,
      loadOlderMessages,
      addBuiltMessage,
      updateMessage,
      markRead,
      markReadBatch,
      hydrateMessages,
      noteServerSourced,
      takeServerSourced,
    }),
    [
      conversationMessages,
      getConversationMessages,
      getConversationMsgLoadState,
      setConvUuidResolver,
      setActiveConversation,
      loadConversationMessages,
      loadOlderMessages,
      addBuiltMessage,
      updateMessage,
      markRead,
      markReadBatch,
      hydrateMessages,
      noteServerSourced,
      takeServerSourced,
    ],
  );

  return (
    <MessagesContext.Provider value={value}>
      {children}
    </MessagesContext.Provider>
  );
}

export function useMessages(): MessagesStoreValue {
  const ctx = useContext(MessagesContext);
  if (!ctx) throw new Error("useMessages must be used within MessagesProvider");
  return ctx;
}

/** Non-throwing variant for surfaces that may render outside the provider. */
export function useMessagesOptional(): MessagesStoreValue | null {
  return useContext(MessagesContext);
}
