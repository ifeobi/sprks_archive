/* Live-events repository — the durable "someone is waiting right now" queue.

   Mirrors the pattern of notificationsRepo.ts / inboxRepo.ts: queryable columns
   up top, a rowToX rehydration, thin RPC wrappers, one subscribe function.
   Schema: supabase/migrations/20260802210000_live_events.sql

   TWO RULES THIS FILE IS BUILT AROUND.
   1. It NEVER throws into the band. The live band is the most visible row in
      the app; a transient PostgREST hiccup must degrade it to "nothing waiting",
      never to a crashed chrome. Every reader returns [] / null and warns.
   2. It never invents a transition. Claim / end / resolve go through SECURITY
      DEFINER RPCs, and the RETURNED ROW is the only proof one happened — an
      empty result means the caller lost the race, was not entitled, or the
      event had already moved on, and the UI must show that rather than a
      hopeful success. */

"use client";

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";

export type LiveEventKind = "call" | "chat";

/** ringing|waiting → claimed | ai_holding | disconnected → ended.
 *  `ai_holding` and `disconnected` are NON-terminal: the clock keeps running. */
export type LiveEventState =
  | "ringing"
  | "waiting"
  | "claimed"
  | "ai_holding"
  | "disconnected"
  | "ended";

/** `timed_out` = the sweep closed an unanswered chat (nobody replied for an
 *  hour). `abandoned` means the visitor's session actually ENDED — silence
 *  never proves that, so only an explicit signal may write it. */
export type LiveEventOutcome =
  | "answered"
  | "resolved_by_ai"
  | "missed"
  | "abandoned"
  | "timed_out";

export type LiveEvent = {
  id: string;
  kind: LiveEventKind;
  state: LiveEventState;
  outcome: LiveEventOutcome | null;
  conversationId: string | null;
  entity: string | null;
  lineExt: string | null;
  /** Caller number (call) / visitor name (chat) — what the band prints. */
  fromLabel: string | null;
  dedupeKey: string;
  ownerUserId: string | null;
  /** started_at + 30s — when the event escalates from its owner to everyone. */
  escalateAt: string | null;
  claimedBy: string | null;
  claimedAt: string | null;
  /** Claim lease. Past ⇒ the claimant is gone and the sweep reclaims it. */
  claimExpiresAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  lastActivityAt: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  waitedMs: number | null;
  payload: Record<string, unknown>;
};

type LiveEventRow = {
  id: string;
  kind: string;
  state: string;
  outcome: string | null;
  conversation_id: string | null;
  entity: string | null;
  line_ext: string | null;
  from_label: string | null;
  dedupe_key: string;
  owner_user_id: string | null;
  escalate_at: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  claim_expires_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  last_activity_at: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  waited_ms: number | string | null;
  payload: Record<string, unknown> | null;
};

/* Explicit projection rather than `select('*')` — the browser anon client
   should never pull columns the UI has no use for (scripts/check-select-star).
   created_at / updated_at are bookkeeping and deliberately absent. */
const LIVE_EVENT_COLUMNS =
  "id,kind,state,outcome,conversation_id,entity,line_ext,from_label,dedupe_key," +
  "owner_user_id,escalate_at,claimed_by,claimed_at,claim_expires_at,started_at," +
  "ended_at,last_activity_at,resolved_at,resolved_by,waited_ms,payload";

const KINDS: readonly string[] = ["call", "chat"];
const STATES: readonly string[] = [
  "ringing",
  "waiting",
  "claimed",
  "ai_holding",
  "disconnected",
  "ended",
];
const OUTCOMES: readonly string[] = [
  "answered",
  "resolved_by_ai",
  "missed",
  "abandoned",
  "timed_out",
];

/** Timestamps stay STRINGS end to end — the band re-derives its clocks from
 *  them every second, and a Date built here would silently freeze a row that
 *  was mapped once and re-rendered a hundred times. */
function timestamp(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** bigint arrives as a JSON number from PostgREST, but a driver/version that
 *  hands back the string form must not turn a real wait into NaN. */
function toMs(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Defensive by design: an unknown kind/state/outcome (a row written by a
 *  newer migration than this bundle) must not crash the band. Unknown states
 *  fall back to `ended`, which simply means "don't render me" — the quiet
 *  direction, since the alternative is a permanently stuck live row. */
export function rowToLiveEvent(row: LiveEventRow): LiveEvent {
  const outcome = row.outcome && OUTCOMES.includes(row.outcome) ? (row.outcome as LiveEventOutcome) : null;
  return {
    id: row.id,
    kind: KINDS.includes(row.kind) ? (row.kind as LiveEventKind) : "chat",
    state: STATES.includes(row.state) ? (row.state as LiveEventState) : "ended",
    outcome,
    conversationId: row.conversation_id ?? null,
    entity: row.entity ?? null,
    lineExt: row.line_ext ?? null,
    fromLabel: row.from_label ?? null,
    dedupeKey: row.dedupe_key,
    ownerUserId: row.owner_user_id ?? null,
    escalateAt: timestamp(row.escalate_at),
    claimedBy: row.claimed_by ?? null,
    claimedAt: timestamp(row.claimed_at),
    claimExpiresAt: timestamp(row.claim_expires_at),
    startedAt: timestamp(row.started_at),
    endedAt: timestamp(row.ended_at),
    lastActivityAt: timestamp(row.last_activity_at),
    resolvedAt: timestamp(row.resolved_at),
    resolvedBy: row.resolved_by ?? null,
    waitedMs: toMs(row.waited_ms),
    payload:
      row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
        ? row.payload
        : {},
  };
}

function mapRows(rows: unknown): LiveEvent[] {
  return Array.isArray(rows) ? (rows as LiveEventRow[]).map(rowToLiveEvent) : [];
}

/* ─── reads ──────────────────────────────────────────────────────────────── */

/** Everything still open, newest last. Runs the sweep FIRST so a tab waking up
 *  after an hour can never be greeted by a zombie ring: the stale rows are
 *  closed in the same round trip that fetches them.
 *
 *  The sweep is best-effort — if it fails (offline, permission, mid-deploy) we
 *  still want the open list. A missed sweep costs one stale row until the next
 *  fetch; a thrown sweep would cost the whole band. */
export async function fetchOpenLiveEvents(): Promise<LiveEvent[]> {
  if (!supabaseConfigured()) return [];
  try {
    const { error: sweepError } = await supabase().rpc("close_stale_live_events");
    if (sweepError) console.warn("[liveEvents] sweep skipped:", sweepError.message);
  } catch (err) {
    console.warn("[liveEvents] sweep skipped:", err);
  }
  try {
    const { data, error } = await supabase()
      .from("live_events")
      .select(LIVE_EVENT_COLUMNS)
      .neq("state", "ended")
      .order("started_at", { ascending: true });
    if (error) throw error;
    return mapRows(data);
  } catch (err) {
    console.warn("[liveEvents] fetchOpenLiveEvents failed:", err);
    return [];
  }
}

/** Missed calls nobody has ticked off — the inbox's call-back rows. */
export async function fetchUnresolvedCallbacks(): Promise<LiveEvent[]> {
  if (!supabaseConfigured()) return [];
  try {
    const { data, error } = await supabase()
      .from("live_events")
      .select(LIVE_EVENT_COLUMNS)
      .eq("kind", "call")
      .eq("state", "ended")
      .eq("outcome", "missed")
      .is("resolved_at", null)
      .order("ended_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    return mapRows(data);
  } catch (err) {
    console.warn("[liveEvents] fetchUnresolvedCallbacks failed:", err);
    return [];
  }
}

/** Chat episodes that ended with nobody answering — the inbox row stamps
 *  ("Chat went unanswered — visitor waited 4m 12s"). Seven days is the window
 *  the inbox list itself renders; older stamps are history, not attention. */
export async function fetchRecentChatDecay(): Promise<LiveEvent[]> {
  if (!supabaseConfigured()) return [];
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  try {
    const { data, error } = await supabase()
      .from("live_events")
      .select(LIVE_EVENT_COLUMNS)
      .eq("kind", "chat")
      .eq("state", "ended")
      .in("outcome", ["timed_out", "abandoned"])
      .gte("ended_at", since)
      .order("ended_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    return mapRows(data);
  } catch (err) {
    console.warn("[liveEvents] fetchRecentChatDecay failed:", err);
    return [];
  }
}

/* ─── transitions (all server-side, all conditional) ─────────────────────── */

/** Take the event. NULL means it was NOT taken — lost race, already claimed,
 *  already ended, not entitled, or still owner-only before escalate_at. The
 *  caller must treat null as a refusal and show the real state, never proceed
 *  as if it had won. */
export async function claimLiveEvent(id: string): Promise<LiveEvent | null> {
  if (!supabaseConfigured()) return null;
  try {
    const { data, error } = await supabase().rpc("claim_live_event", { p_id: id });
    if (error) throw error;
    const rows = mapRows(data);
    return rows[0] ?? null;
  } catch (err) {
    console.warn("[liveEvents] claim failed:", err);
    return null;
  }
}

/** Extend this operator's lease (+120s). False = somebody else holds it, it
 *  already expired, or the event moved on — the caller should stop renewing. */
export async function renewLiveClaim(id: string): Promise<boolean> {
  if (!supabaseConfigured()) return false;
  try {
    const { data, error } = await supabase().rpc("renew_live_claim", { p_id: id });
    if (error) throw error;
    return data === true;
  } catch (err) {
    console.warn("[liveEvents] renew failed:", err);
    return false;
  }
}

/** Close the event. Idempotent server-side: ending an already-ended event
 *  returns it untouched and never rewrites its outcome. */
export async function endLiveEvent(
  id: string,
  outcome: LiveEventOutcome,
): Promise<LiveEvent | null> {
  if (!supabaseConfigured()) return null;
  try {
    const { data, error } = await supabase().rpc("end_live_event", {
      p_id: id,
      p_outcome: outcome,
    });
    if (error) throw error;
    const rows = mapRows(data);
    return rows[0] ?? null;
  } catch (err) {
    console.warn("[liveEvents] end failed:", err);
    return null;
  }
}

/** Close the OPEN event for a provider call id, without the caller having to
 *  know the event's uuid.
 *
 *  The ring bridge only ever holds a callId: it hears `voice:ring`, later hears
 *  `end`, and must close the row it opened — but it has no hook context and no
 *  memory that survives a reload. The dedupe key is the bridge between the two
 *  worlds, so the lookup happens here, once, next to the key that defines it.
 *
 *  THE OUTCOME IS READ, NOT ASSUMED. A claimed call was answered by whoever
 *  claimed it, whatever ended the ring; only an unclaimed one is `missed`. The
 *  caller passes the fallback for that second case, so a backstop timeout and a
 *  provider `end` can differ if they ever need to.
 *
 *  Null = there was nothing open to close (already ended, never written, or not
 *  visible to this session). Not an error, and never a retry. */
export async function endCallLiveEventByCallId(
  callId: string,
  fallbackOutcome: LiveEventOutcome = "missed",
): Promise<LiveEvent | null> {
  if (!supabaseConfigured() || !callId) return null;
  try {
    const { data, error } = await supabase()
      .from("live_events")
      .select("id,state,claimed_by")
      .eq("dedupe_key", `call:${callId}`)
      .neq("state", "ended")
      .limit(1);
    if (error) throw error;
    const row = Array.isArray(data)
      ? (data[0] as { id?: string; claimed_by?: string | null } | undefined)
      : undefined;
    if (!row?.id) return null;
    return await endLiveEvent(row.id, row.claimed_by ? "answered" : fallbackOutcome);
  } catch (err) {
    console.warn("[liveEvents] endCallLiveEventByCallId failed:", err);
    return null;
  }
}

/** Tick off a missed call as called back. */
export async function resolveLiveCallback(id: string): Promise<boolean> {
  if (!supabaseConfigured()) return false;
  try {
    const { data, error } = await supabase().rpc("resolve_live_callback", { p_id: id });
    if (error) throw error;
    return data === true;
  } catch (err) {
    console.warn("[liveEvents] resolve callback failed:", err);
    return false;
  }
}

/** Undo the tick-off (the GREEN take-back on the call-back row). */
export async function unresolveLiveCallback(id: string): Promise<boolean> {
  if (!supabaseConfigured()) return false;
  try {
    const { data, error } = await supabase().rpc("unresolve_live_callback", { p_id: id });
    if (error) throw error;
    return data === true;
  } catch (err) {
    console.warn("[liveEvents] unresolve callback failed:", err);
    return false;
  }
}

/* ─── writes ─────────────────────────────────────────────────────────────── */

export type CallLiveEventInsert = {
  /** The provider's call id — the dedupe key's payload. */
  callId: string;
  fromNumber?: string | null;
  lineExt?: string | null;
  entity?: string | null;
  ownerUserId?: string | null;
  conversationId?: string | null;
};

/** Record an inbound ring as a durable event. Written by the ring-lock LEADER
 *  tab only, but safe anywhere: `dedupe_key` is unique and the write ignores
 *  duplicates, so a redelivered broadcast can never twin the band.
 *
 *  Deliberately sends NO clocks. started_at, escalate_at and last_activity_at
 *  are stamped by the database (INV-2) — a tab with a wrong clock must not be
 *  able to decide when a call escalates to the whole team.
 *
 *  Returns the inserted row, or null when the ring was already recorded (or the
 *  write was refused). Null is NOT an error the caller should retry. */
export async function insertCallLiveEvent(
  args: CallLiveEventInsert,
): Promise<LiveEvent | null> {
  if (!supabaseConfigured()) return null;
  try {
    const { data, error } = await supabase()
      .from("live_events")
      .upsert(
        {
          dedupe_key: `call:${args.callId}`,
          kind: "call",
          state: "ringing",
          conversation_id: args.conversationId ?? null,
          entity: args.entity ?? null,
          line_ext: args.lineExt ?? null,
          from_label: args.fromNumber ?? null,
          owner_user_id: args.ownerUserId ?? null,
          payload: { callId: args.callId },
        },
        { onConflict: "dedupe_key", ignoreDuplicates: true },
      )
      .select(LIVE_EVENT_COLUMNS);
    if (error) throw error;
    const rows = mapRows(data);
    return rows[0] ?? null;
  } catch (err) {
    console.warn("[liveEvents] insertCallLiveEvent failed:", err);
    return null;
  }
}

/** The provider call id behind a call event. The payload carries it, and the
 *  dedupe key is the fallback — a row written by an older bundle (or by a
 *  future server-side writer that only sets the key) still resolves, so the
 *  band's Answer / Decline never go dead on a row it can read but not name. */
export function callIdOfLiveEvent(event: Pick<LiveEvent, "kind" | "payload" | "dedupeKey">): string | null {
  if (event.kind !== "call") return null;
  const fromPayload = event.payload?.callId;
  if (typeof fromPayload === "string" && fromPayload !== "") return fromPayload;
  if (event.dedupeKey.startsWith("call:")) {
    const rest = event.dedupeKey.slice("call:".length);
    return rest === "" ? null : rest;
  }
  return null;
}

/* ─── realtime ───────────────────────────────────────────────────────────── */

/** Debounce window — a claim writes one UPDATE that every open tab hears, and
 *  a burst of visitor messages bumps last_activity_at repeatedly. Coalescing
 *  them into one refetch keeps the band from re-querying per keystroke. */
const CHANGE_DEBOUNCE_MS = 250;

/** Fire `onChange` on any insert/update of the queue (the caller re-fetches —
 *  the set is small and a refetch is the only merge that cannot go stale).
 *  DELETE is not subscribed: rows are never deleted, they end.
 *
 *  Uses resilientSubscribe so a dropped socket reconnects and catches up — a
 *  band that silently stopped listening is exactly the failure this whole layer
 *  exists to remove. Returns an unsubscribe. */
export function subscribeToLiveEvents(onChange: () => void): () => void {
  if (!supabaseConfigured()) return () => {};

  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const fire = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      onChange();
    }, CHANGE_DEBOUNCE_MS);
  };

  const stop = resilientSubscribe({
    name: "live-events",
    build: (ch) =>
      ch
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "live_events" }, fire)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "live_events" }, fire),
    // Reconnect / tab-wake: re-read rather than trust what we may have missed.
    onReconnect: () => fire(),
  });

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    stop();
  };
}
