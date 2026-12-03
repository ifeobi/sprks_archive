/* useLiveEvents — the app's single connection to the durable queue.

   The live band is a THIN RENDERER. Everything it shows comes from
   public.live_events, and every catch-up is a SELECT of what is open right now
   — never a replayed broadcast, which cannot be replayed honestly after a tab
   has been asleep. This hook is that connection, and nothing else in the app
   should read the queue directly.

   ONE ENGINE, NOT ONE PER CALLER. Two surfaces consume the queue at once — the
   band in the chrome and the Inbox list (missed-call rows, chat decay stamps).
   Two hook instances used to mean two realtime channels and two poll loops for
   the same rows. This app runs ~40 realtime subscriptions and has already been
   rate-limited into a reconnect storm by the channel cap, so the fetch loop and
   the subscription live at MODULE scope, refcounted: the first mount starts
   them, the last unmount stops them, and every mounted caller reads the same
   state. Behaviour per caller is unchanged; the socket cost is halved.

   Four things wake it, all funnelling into ONE debounced refresh path so a
   claim heard on realtime while the tab is also coming back into focus costs
   one round trip, not three:
     • mount,
     • the tab becoming visible again,
     • the network returning,
     • a realtime insert/update on the queue.

   The 30s poll is a FALLBACK, not the mechanism — it exists because the
   server-side sweep (which closes zombie rings and expired claims) only runs
   when a client asks it to. It re-reads the OPEN list only, and only while
   there is something open or somebody is looking. */

"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseConfigured } from "@/lib/supabase/client";
import {
  claimLiveEvent,
  endLiveEvent,
  fetchOpenLiveEvents,
  fetchRecentChatDecay,
  fetchUnresolvedCallbacks,
  renewLiveClaim,
  resolveLiveCallback,
  subscribeToLiveEvents,
  unresolveLiveCallback,
  type LiveEvent,
  type LiveEventOutcome,
} from "@/lib/supabase/liveEventsRepo";

const POLL_MS = 30_000;

export type UseLiveEventsResult = {
  /** Everything still open — the band's rows. Ordered oldest first. */
  events: LiveEvent[];
  /** Missed calls nobody has ticked off — the inbox's call-back rows. */
  callbacks: LiveEvent[];
  /** Chat episodes that ended unanswered in the last 7 days — row stamps. */
  chatDecay: LiveEvent[];
  /** Take an event. Resolves to the claimed row, or null when refused/lost. */
  claim: (id: string) => Promise<LiveEvent | null>;
  /** Extend this operator's claim lease. False = stop renewing. */
  renew: (id: string) => Promise<boolean>;
  /** Close an event. Resolves to the ended row (idempotent server-side). */
  end: (id: string, outcome: LiveEventOutcome) => Promise<LiveEvent | null>;
  resolveCallback: (id: string) => Promise<boolean>;
  unresolveCallback: (id: string) => Promise<boolean>;
  /** Force a re-read of all three lists. */
  refresh: () => void;
};

/** Keep the local order identical to what the server hands back (started_at
    ascending) so an optimistic splice never re-shuffles the band. Display
    priority (call before chat) is the band's own concern — liveEventPriority. */
function byStartedAt(a: LiveEvent, b: LiveEvent): number {
  const at = a.startedAt ? Date.parse(a.startedAt) : Number.POSITIVE_INFINITY;
  const bt = b.startedAt ? Date.parse(b.startedAt) : Number.POSITIVE_INFINITY;
  if (at === bt) return 0;
  return at < bt ? -1 : 1;
}

/* ═══ the shared engine ═══════════════════════════════════════════════════ */

type Snapshot = {
  events: LiveEvent[];
  callbacks: LiveEvent[];
  chatDecay: LiveEvent[];
};

/* The empty snapshot is a CONSTANT, not a fresh object: it is what every
   caller renders before the first fetch lands, and a new array each time would
   re-run every consumer's memo on every unrelated render. */
const EMPTY: Snapshot = { events: [], callbacks: [], chatDecay: [] };

let snapshot: Snapshot = EMPTY;
const listeners = new Set<(s: Snapshot) => void>();

let refCount = 0;
let stopRealtime: (() => void) | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let detachWindow: (() => void) | null = null;
let inFlight = false;
let queued = false;
/* Default true so the first server render and the first client render agree;
   the engine corrects it from the real document the moment it starts. */
let tabVisible = true;

function emit(next: Snapshot): void {
  snapshot = next;
  for (const l of listeners) l(next);
}

/** One fetch at a time. A second request arriving mid-flight is remembered and
 *  replayed once, so a burst of wake signals costs two round trips at most
 *  instead of stacking. */
async function runFetch(openOnly: boolean): Promise<void> {
  if (!supabaseConfigured()) return;
  if (inFlight) {
    queued = true;
    return;
  }
  inFlight = true;
  try {
    if (openOnly) {
      const open = await fetchOpenLiveEvents();
      if (refCount > 0) emit({ ...snapshot, events: open });
    } else {
      const [open, cbs, decay] = await Promise.all([
        fetchOpenLiveEvents(),
        fetchUnresolvedCallbacks(),
        fetchRecentChatDecay(),
      ]);
      if (refCount > 0) emit({ events: open, callbacks: cbs, chatDecay: decay });
    }
  } finally {
    inFlight = false;
    if (queued && refCount > 0) {
      queued = false;
      void runFetch(false);
    }
  }
}

function refreshAll(): void {
  void runFetch(false);
}

/* Splice a row the server just handed back into the open list — the band
   reacts in the same frame the RPC resolves, without waiting for realtime to
   come back around. An ended row simply leaves. */
function applyRow(row: LiveEvent): void {
  const without = snapshot.events.filter((e) => e.id !== row.id);
  const events = row.state === "ended" ? without : [...without, row].sort(byStartedAt);
  emit({ ...snapshot, events });
}

/** The fallback tick. Deliberately narrow: it re-reads the OPEN list (which is
 *  what runs the server sweep), and it does not run at all on a hidden tab with
 *  an empty queue — an idle background tab should cost nothing. */
function retimePoll(): void {
  const wanted = snapshot.events.length > 0 || tabVisible;
  if (!wanted || refCount === 0) {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    return;
  }
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    void runFetch(true);
  }, POLL_MS);
}

function startEngine(): void {
  if (!supabaseConfigured()) return;

  void runFetch(false);
  stopRealtime = subscribeToLiveEvents(refreshAll);

  const onVisibility = () => {
    tabVisible = document.visibilityState === "visible";
    /* A tab that was asleep may have missed a whole ring. Re-read rather than
       trust what realtime did or did not deliver while it was dark. */
    if (tabVisible) refreshAll();
    retimePoll();
  };
  const onOnline = () => refreshAll();

  tabVisible = document.visibilityState === "visible";
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  detachWindow = () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
  };
  retimePoll();
}

function stopEngine(): void {
  stopRealtime?.();
  stopRealtime = null;
  detachWindow?.();
  detachWindow = null;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  queued = false;
  /* Drop the rows too: the next mount re-reads. Keeping them would paint a
     stale ring — possibly one that ended while nothing was listening — as if
     somebody were still on the line, which is the one thing this layer must
     never do. */
  snapshot = EMPTY;
}

/* ═══ the hook ════════════════════════════════════════════════════════════ */

export function useLiveEvents(): UseLiveEventsResult {
  const [state, setState] = useState<Snapshot>(EMPTY);

  useEffect(() => {
    const onChange = (s: Snapshot) => setState(s);
    listeners.add(onChange);
    refCount += 1;
    if (refCount === 1) startEngine();
    /* A second (or later) mount adopts whatever the engine already has, so a
       surface opening mid-ring paints the band immediately instead of waiting
       for the next tick. */
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mount-time adoption of an already-running engine's state
    else if (snapshot !== EMPTY) setState(snapshot);
    return () => {
      listeners.delete(onChange);
      refCount -= 1;
      if (refCount === 0) stopEngine();
    };
  }, []);

  /* The poll's own appetite depends on whether anything is open — re-evaluated
     whenever that changes, from whichever caller noticed first. */
  const openCount = state.events.length;
  useEffect(() => {
    retimePoll();
  }, [openCount]);

  const claim = useCallback(async (id: string): Promise<LiveEvent | null> => {
    const row = await claimLiveEvent(id);
    /* Null is a refusal, not a hiccup — lost race, not entitled, or still the
       owner's head start. Re-read so the operator sees the real state instead
       of a stale "available" row they cannot actually take. */
    if (row) applyRow(row);
    else refreshAll();
    return row;
  }, []);

  const renew = useCallback(async (id: string): Promise<boolean> => {
    return renewLiveClaim(id);
  }, []);

  const end = useCallback(
    async (id: string, outcome: LiveEventOutcome): Promise<LiveEvent | null> => {
      const row = await endLiveEvent(id, outcome);
      if (row) applyRow(row);
      /* Either way the derived lists move: an ended missed call becomes a
         call-back row, an unanswered chat becomes a decay stamp. */
      refreshAll();
      return row;
    },
    [],
  );

  const resolveCallback = useCallback(async (id: string): Promise<boolean> => {
    const ok = await resolveLiveCallback(id);
    if (ok) {
      emit({ ...snapshot, callbacks: snapshot.callbacks.filter((e) => e.id !== id) });
    } else refreshAll();
    return ok;
  }, []);

  const unresolveCallback = useCallback(async (id: string): Promise<boolean> => {
    const ok = await unresolveLiveCallback(id);
    /* The row has to come BACK, and the local copy was dropped on tick-off —
       so this one re-reads rather than guesses at what it looked like. */
    refreshAll();
    return ok;
  }, []);

  const refresh = useCallback(() => refreshAll(), []);

  return {
    events: state.events,
    callbacks: state.callbacks,
    chatDecay: state.chatDecay,
    claim,
    renew,
    end,
    resolveCallback,
    unresolveCallback,
    refresh,
  };
}
