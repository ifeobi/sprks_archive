/* Resilient realtime subscription wrapper.

   Why this exists: a bare `supabase.channel(...).subscribe()` with no status
   callback dies silently on CHANNEL_ERROR / TIMED_OUT / CLOSED and never
   recovers — only a full page reload re-establishes it. On self-hosted
   Realtime (Coolify) those drops are routine: container restarts, idle
   disconnects, network blips, laptop sleep/wake. That silent death is why
   the inbox "needs a refresh" — the socket is gone but nothing reconnects.

   This wrapper, used by every inbox subscription:
   - attaches a status callback and reconnects with capped backoff on failure
   - re-establishes when the tab becomes visible again or the network returns
     (the cases the status callback alone can miss)
   - runs an optional onReconnect() after recovering so the caller can re-fetch
     anything that changed while the socket was down (catch-up — the FE
     equivalent of the worker's poll fallback)

   Usage:
     const stop = resilientSubscribe({
       name: "conversations",
       build: (ch) =>
         ch.on("postgres_changes",
           { event: "*", schema: "public", table: "conversations" },
           () => onChange()),
       onReconnect: () => refresh(),   // optional catch-up
     });
     // later: stop();
*/

"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";

/** Why the catch-up is running — lets a fan-out (subscribeTable's shared
    registry) apply per-listener semantics without guessing from its own
    bookkeeping. 'first-subscribe' = the FIRST join succeeded cleanly (no
    failed attempt before it); 'recovery' = a join after a drop/failed attempt;
    'wake' = tab became visible / network returned (fires even pre-join). */
export type ReconnectReason = "first-subscribe" | "recovery" | "wake";

export interface ResilientSubscribeOptions {
  /** Stable label — used for logs and as the channel-name prefix. */
  name: string;
  /** Attach your `.on(...)` handlers to the freshly-created channel. Called
      again with a NEW channel on every reconnect, so keep it pure. */
  build: (channel: RealtimeChannel) => RealtimeChannel;
  /** Optional — runs after a (re)connect that followed a drop or a tab/
      network wake, so you can reconcile state missed while disconnected.
      Receives the reason; existing zero-arg callers just ignore it. */
  onReconnect?: (info?: { reason: ReconnectReason }) => void;
  /** Optional — also run `onReconnect` on the FIRST successful SUBSCRIBED, not
      only after a later drop. Set this when there's a fetch↔subscribe race the
      caller must close: a row that lands between the caller's initial fetch and
      the channel reaching SUBSCRIBED is never delivered by Realtime, so the
      caller needs one reconcile once the subscription is actually live. (The
      inbox pending-status map relies on this — its old bare `.subscribe()`
      refetched on the initial SUBSCRIBED.) Default false. */
  reconcileOnSubscribe?: boolean;
}

export function resilientSubscribe(opts: ResilientSubscribeOptions): () => void {
  const { name, build, onReconnect, reconcileOnSubscribe = false } = opts;
  let channel: RealtimeChannel | null = null;
  let disposed = false;
  let attempt = 0;
  let everDropped = false;
  let everSubscribed = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const clearRetry = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const teardown = () => {
    if (channel) {
      // removeChannel unsubscribes AND drops it from the client's registry,
      // so a reconnect doesn't leak dead channels onto the shared socket.
      try {
        void supabase().removeChannel(channel);
      } catch {
        /* ignore — client may be tearing down */
      }
      channel = null;
    }
  };

  let warnCount = 0;
  const scheduleReconnect = (rateLimited: boolean) => {
    if (disposed) return;
    clearRetry();
    everDropped = true;
    /* Rate-limited ("Too many channels") retries CANNOT succeed until other
       channels leave — a fast retry just burns another join against the cap
       and keeps the whole socket storming. Sit out 45–75s instead of the
       normal 1–15s ladder. */
    const delay = rateLimited
      ? 45000 + Math.random() * 30000
      : Math.min(1000 * 2 ** attempt, 15000) + Math.random() * 500;
    attempt += 1;
    retryTimer = setTimeout(connect, delay);
  };

  function connect() {
    if (disposed) return;
    teardown();
    const channelName = `${name}-rt-${Math.random().toString(36).slice(2, 10)}`;
    channel = build(supabase().channel(channelName)).subscribe((status, err) => {
      if (disposed) return;
      if (status === "SUBSCRIBED") {
        attempt = 0;
        clearRetry();
        // Run the catch-up after a drop OR — when the caller opts in — on the
        // very first subscribe, to close the fetch↔subscribe race. The reason
        // distinguishes a CLEAN first join from a join that follows a failed
        // attempt/drop — a fan-out must treat the latter as a recovery (all
        // listeners refetch), never as a first-subscribe (opt-in only).
        const firstSubscribe = !everSubscribed;
        const wasDropped = everDropped;
        everSubscribed = true;
        if (wasDropped || (reconcileOnSubscribe && firstSubscribe)) {
          everDropped = false;
          try {
            onReconnect?.({ reason: wasDropped ? "recovery" : "first-subscribe" });
          } catch {
            /* caller's problem, don't kill the socket */
          }
        }
      } else if (
        status === "CHANNEL_ERROR" ||
        status === "TIMED_OUT" ||
        status === "CLOSED"
      ) {
        /* Cap the console noise: a flapping self-hosted Realtime across ~40
           subscriptions produced ~20k warn lines in minutes (2026-07-02
           audit). First few per subscription, then every 20th. */
        warnCount += 1;
        if (
          process.env.NODE_ENV !== "production" &&
          (warnCount <= 3 || warnCount % 20 === 0)
        ) {
          console.warn(`[realtime:${name}] ${status} (#${warnCount})`, err ?? "");
        }
        const rateLimited = /too many channels|ratelimit/i.test(String(err ?? ""));
        scheduleReconnect(rateLimited);
      }
    });
  }

  /* Tab returns to foreground or the network comes back — the two silent-drop
     cases. The catch-up refetch is GATED: firing it unconditionally made EVERY
     tab-flick re-download every subscribed table across ~40 subscriptions at
     once (a near-boot-sized pull per glance — 2026-07-07 perf audit). So we
     skip the catch-up ONLY for a genuinely brief glance-away (< WAKE_SKIP_MS)
     on a healthy channel. A longer hide always catches up, because a websocket
     silently killed while the tab slept (laptop sleep, dropped wifi with no
     `online` event) still REPORTS `joined` until the next heartbeat times out
     — so hide-duration, not the stale `joined` flag, is what we trust past the
     glance window (review 2026-07-07). Sleep/drops are ~always longer than the
     window; only the sub-glance flick is skipped. Catch-ups stagger 0-2s so 40
     subscriptions don't refetch in the same instant. */
  const WAKE_SKIP_MS = 12_000;
  let hiddenAt = 0;
  let wakeTimer: ReturnType<typeof setTimeout> | null = null;
  const catchUp = (force: boolean) => {
    const unhealthy = !channel || (channel.state as string) !== "joined";
    if (!force && !unhealthy) return;
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeTimer = setTimeout(() => {
      wakeTimer = null;
      if (disposed) return;
      try {
        onReconnect?.({ reason: "wake" });
      } catch {
        /* ignore */
      }
      if (!channel || (channel.state as string) !== "joined") {
        attempt = 0;
        connect();
      }
    }, Math.random() * 2000);
  };
  const onVisibility = () => {
    if (typeof document === "undefined") return;
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    const hiddenFor = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    catchUp(hiddenFor >= WAKE_SKIP_MS);
  };
  const onOnline = () => {
    /* Network came back — the socket definitely dropped; always catch up. */
    catchUp(true);
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
  }

  connect();

  return () => {
    disposed = true;
    clearRetry();
    if (wakeTimer) clearTimeout(wakeTimer);
    teardown();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("online", onOnline);
    }
  };
}

/* ─── subscribeTable — the narrow refetch helper ──────────────────────

   A one-liner over resilientSubscribe for the UNIFORM repos whose realtime
   subscription is exactly "fire onChange() on any row change to ONE table,
   so the caller re-fetches" — appointments, work-orders, documents, stones,
   inquiries, and the dozen accounting / catalog tables shaped the same way.
   Those callers all want: listen on `event: "*"` for one table, re-fetch on
   every change, AND re-fetch again after a reconnect/tab-wake catch-up. That
   is precisely what resilientSubscribe gives once you hand it the right
   `build` + `onReconnect` — subscribeTable just removes the boilerplate.

   It is DELIBERATELY narrow — a refetch helper, NOT a realtime DSL:
   - NO event-selector: it is always `event: "*"`. A site that needs only
     INSERT / UPDATE / DELETE keeps its own resilientSubscribe `build`.
   - NO payload mapper: the callback is `() => void`. A site that reads
     `payload.new` / `payload.old` keeps its own resilientSubscribe `build`.
   - At most ONE table and ONE optional row filter. Multi-table / multi-`.on`
     channels keep their own resilientSubscribe `build`.

   Anything beyond that belongs in resilientSubscribe directly (the
   `build:(channel)=>channel` escape hatch — contactsRepo / productionCardsRepo
   are the template). Do NOT grow this function to "cover everything"; that
   re-leaks exactly the complexity this split exists to contain.

   Naming note: this is `subscribeTable`, intentionally distinct from
   operationsRepo's pre-existing `subscribeToTable` (a non-resilient helper).
*/
export interface SubscribeTableOptions {
  /** Restrict to rows matching a single PostgREST filter, e.g.
      `entity=eq.OJ`. Omit to receive every row change on the table. */
  filter?: string;
  /** Override the catch-up run on reconnect / tab-wake. Defaults to
      `onChange` (re-fetch) — the right behaviour for almost every caller. */
  onReconnect?: () => void;
  /** Also run the catch-up on the FIRST subscribe (not only after a drop), to
      close a fetch↔subscribe race. Set this when the caller does its own
      initial fetch and a row could land before the channel reaches SUBSCRIBED
      (e.g. the inbox pending-status map). Default false. */
  reconcileOnSubscribe?: boolean;
}

/* ─── Shared-channel registry ────────────────────────────────────────
   ONE realtime channel per (table, filter), fanned out to every subscriber.
   Before this, every subscribeTable call opened its OWN channel — with ~40
   repo subscription sites (some mounted several times, e.g. the contacts
   hook), the client held 50-100 channels; any transport blip made them ALL
   rejoin on independent backoff schedules, tripping the server's channel
   rate limit ("ChannelRateLimitReached: Too many channels") and storming
   the shared dev Supabase (2026-07-02 audit: contacts alone re-subscribed
   222× in one session, ~20k warn lines). Sharing collapses duplicates and
   makes a reconnect one join per TABLE, not one per subscriber. */
type SharedListener = {
  onChange: () => void;
  onReconnect: () => void;
  reconcileOnSubscribe: boolean;
};

type SharedEntry = {
  stop: () => void;
  listeners: Set<SharedListener>;
  everSubscribed: boolean;
};

const sharedChannels = new Map<string, SharedEntry>();

export function subscribeTable(
  table: string,
  onChange: () => void,
  options: SubscribeTableOptions = {},
): () => void {
  const { filter, onReconnect, reconcileOnSubscribe = false } = options;
  const key = `${table}|${filter ?? ""}`;

  const listener: SharedListener = {
    onChange,
    // Re-run the caller's re-fetch after a dropped socket or tab/network wake
    // so the list catches up on rows that changed while it was dark.
    onReconnect: onReconnect ?? onChange,
    reconcileOnSubscribe,
  };

  let entry = sharedChannels.get(key);
  if (!entry) {
    const created: SharedEntry = {
      stop: () => {},
      listeners: new Set<SharedListener>(),
      everSubscribed: false,
    };
    created.stop = resilientSubscribe({
      name: table,
      build: (ch) =>
        ch.on(
          "postgres_changes",
          filter
            ? { event: "*", schema: "public", table, filter }
            : { event: "*", schema: "public", table },
          () => {
            for (const l of created.listeners) {
              try {
                l.onChange();
              } catch {
                /* one listener's error must not starve the others */
              }
            }
          },
        ),
      onReconnect: (info) => {
        /* Per-listener semantics, driven by the wrapper's own classification
           (guessing from entry-side bookkeeping misread a first-join-AFTER-A-
           FAILED-ATTEMPT as a clean first subscribe and skipped every plain
           listener's catch-up — review find, 2026-07-03):
           - clean 'first-subscribe' → only listeners that opted into the
             first-subscribe catch-up run, exactly like their own channel
             would have behaved;
           - 'recovery' (join after a drop/failed attempt) and 'wake' → EVERY
             listener catches up (the old per-caller wrapper ran onReconnect
             unconditionally in both cases). */
        const reason = info?.reason ?? "recovery";
        if (reason !== "wake") created.everSubscribed = true;
        for (const l of created.listeners) {
          if (reason === "first-subscribe" && !l.reconcileOnSubscribe) continue;
          try {
            l.onReconnect();
          } catch {
            /* ignore */
          }
        }
      },
      /* The shared channel always opts in; whether each LISTENER gets the
         first-subscribe catch-up stays a per-listener choice (handled in
         onReconnect fan-out + the late-attach call below). */
      reconcileOnSubscribe: true,
    });
    entry = created;
    sharedChannels.set(key, entry);
  } else if (entry.everSubscribed && reconcileOnSubscribe) {
    /* Late attach to an already-live channel: this subscriber's own
       fetch↔subscribe race is already closed by the channel being up, but
       run its catch-up once so semantics match a fresh reconcileOnSubscribe
       subscription (a row that landed before THIS caller's initial fetch
       resolves is still reconciled). */
    try {
      listener.onReconnect();
    } catch {
      /* ignore */
    }
  }

  entry.listeners.add(listener);

  return () => {
    const e = sharedChannels.get(key);
    if (!e) return;
    e.listeners.delete(listener);
    if (e.listeners.size === 0) {
      sharedChannels.delete(key);
      e.stop();
    }
  };
}
