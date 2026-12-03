"use client";

/* useAppleSync — single browser hook for Apple Contacts sync.
   Returns:
     - credential: the connected iCloud account (or null)
     - pendingImports: the bulk-import review pile (status='pending')
     - decisionStream: counts of recently accepted / rejected (for the
       Settings tab to render a small stat strip)
     - actions: connect / disconnect / runImport / decide / push
       (each calls the matching /api/apple-sync/* route)

   Brief: src/docs/briefs/apple-contacts-sync-two-way.md */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/supabase/auth";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

export type AppleCredential = {
  id: string;
  apple_id: string;
  addressbook_url: string | null;
  connected_at: string;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_sync_message: string | null;
  last_sync_pulled_count: number;
  last_sync_pushed_count: number;
  paused: boolean;
};

/* One canonical manifest shape — the route writes these keys, the panel
   reads them. Partial because older/failed runs may omit some. */
export type AppleSyncManifest = Partial<
  Record<
    | "contacts"
    | "phones"
    | "emails"
    | "withCompany"
    | "withCountry"
    | "vip"
    | "newCount"
    | "skipped"
    | "skippedNoName"
    | "parseErrors"
    /* kind='accept' run buckets (see runAcceptAll.server.ts / acceptTally.ts) */
    | "accepted"
    | "linked"
    | "couldntCheck"
    | "alreadyDecided"
    | "failed",
    number
  >
>;

export type AppleSyncRun = {
  id: string;
  credential_id: string | null;
  kind: "pull" | "push" | "accept";
  status: "queued" | "counting" | "pulling" | "saving" | "done" | "failed";
  total_count: number | null;
  processed_count: number;
  pulled_count: number;
  new_count: number;
  skipped_count: number;
  skipped_no_name_count: number;
  error_count: number;
  message: string | null;
  last_error: string | null;
  manifest: AppleSyncManifest | null;
  started_at: string;
  completed_at: string | null;
  updated_at: string;
};

export const ACTIVE_RUN_STATUSES = [
  "queued",
  "counting",
  "pulling",
  "saving",
] as const;

/* Mirror the server's STALE_RUN_MS (appleSyncRepo.server.ts). A run whose
   heartbeat (updated_at) is older than this is treated as DEAD on the
   client too — so a crashed/abandoned run never disables the Import button
   (which would strand the user, since only a fresh POST triggers the
   server-side reclaim). Slightly looser than the server window to avoid a
   live run flickering as stale right before its next chunk write. */
const STALE_RUN_MS = 4 * 60 * 1000;

export function isRunActive(r: AppleSyncRun): boolean {
  return (ACTIVE_RUN_STATUSES as readonly string[]).includes(r.status);
}

/* A run that is BLOCKING — active AND its heartbeat is fresh. A stale
   active run is not blocking (the button stays live so the user can kick
   off a new import, which reclaims the dead one). */
export function isRunLive(r: AppleSyncRun, now: number): boolean {
  return isRunActive(r) && now - new Date(r.updated_at).getTime() < STALE_RUN_MS;
}

/* The honest connection state — disambiguates the cases the RLS-scoped
   read can't (never-connected vs connected-under-a-different-login vs a
   transient read error). Resolved via GET /api/apple-sync/status. */
export type AppleConnectionState =
  | "loading"
  | "connected"
  | "not_connected"
  | "hidden_other_login"
  | "error";

export type ApplePendingImport = {
  id: string;
  apple_uid: string;
  apple_etag: string | null;
  display_name: string;
  parsed_first_name: string | null;
  parsed_last_name: string | null;
  parsed_company_id: string | null;
  parsed_company_name: string | null;
  parsed_country_flag: string | null;
  parsed_vip: boolean;
  parsed_type_main: string | null;
  parsed_type_sub: string | null;
  phones: Array<{ type?: string; value: string }>;
  emails: Array<{ type?: string; value: string }>;
  addresses: Array<{
    type?: string;
    street?: string;
    city?: string;
    region?: string;
    postal?: string;
    country?: string;
  }>;
  confidence: number;
  rationale: string;
  status: "pending" | "accepted" | "rejected" | "merged";
  resolved_contact_id: number | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
};

type ApiCallOptions = {
  body?: unknown;
};

export type AppleSyncActions = {
  connect: (appleId: string, password: string) => Promise<{ ok: boolean; error?: string; detail?: string; addressbookUrl?: string }>;
  disconnect: () => Promise<{ ok: boolean; error?: string }>;
  runImport: () => Promise<{ ok: boolean; pulled?: number; inserted?: number; skipped?: number; error?: string; detail?: string }>;
  /* On accept, `linkedToExisting` is true when the card matched an existing
     contact and was LINKED to it (no duplicate created) rather than inserted. */
  decide: (pendingImportId: string, decision: "accept" | "reject", overrides?: Record<string, unknown>, keepPrivate?: boolean) => Promise<{ ok: boolean; contactId?: number; decision?: string; linkedToExisting?: boolean; error?: string; detail?: string }>;
  push: (body: {
    appleUid: string;
    formattedName: string;
    firstName?: string;
    lastName?: string;
    organization?: string;
    department?: string;
    phones?: Array<{ type?: string; value: string }>;
    emails?: Array<{ type?: string; value: string }>;
  }) => Promise<{ ok: boolean; action?: string; error?: string; detail?: string }>;
  /* Batch the rich display name of EVERY accepted (apple-linked) contact
     back to the caller's iCloud in one connection. Honest tally so the UI
     never reports a clean success for a write that didn't land. */
  pushAccepted: () => Promise<{
    ok: boolean;
    pushed?: number;
    skipped?: number;
    failed?: number;
    total?: number;
    error?: string;
    detail?: string;
  }>;
  setPaused: (paused: boolean) => Promise<{ ok: boolean; error?: string }>;
  /* Start a SERVER-SIDE background "accept all" over `ids` and return at once
     with the run id — the loop runs on the server (survives a tab close) and
     reports progress through the apple_sync_runs row (the live bar), NOT a
     client loop. See /api/apple-sync/accept-all + runAcceptAll.server.ts. */
  acceptAll: (
    ids: string[],
    opts?: { keepPrivate?: boolean },
  ) => Promise<{ ok: boolean; runId?: string; total?: number; error?: string; detail?: string }>;
};

/* PostgREST silently caps every response at 1000 rows regardless of how many
   pending imports exist, so a one-shot select truncates a big address book to
   its top 1000 by confidence. Page through with .range() — same proven pattern
   as accountingEntriesRepo / inboxRepo — up to a 5000-row ceiling. The `id`
   tiebreaker keeps the order stable across page boundaries so the windows
   neither overlap nor gap. Returns a {data,error} shape so the caller's
   existing consumer is unchanged. */
const PENDING_PAGE = 1000;
const PENDING_MAX = 5000;
/* Exactly the columns the review pile + "what's being synced" aggregate read —
   i.e. the ApplePendingImport shape. Deliberately NOT select("*"): the table
   also stores `raw_vcard` (the full vCard text, which can carry a base64 PHOTO
   blob tens of KB per contact). At up to 5000 rows refetched on every realtime
   tick that payload would balloon the transfer and freeze the tab; the UI never
   reads it. */
const PENDING_COLUMNS =
  "id, apple_uid, apple_etag, display_name, parsed_first_name, parsed_last_name, parsed_company_id, parsed_company_name, parsed_country_flag, parsed_vip, parsed_type_main, parsed_type_sub, phones, emails, addresses, confidence, rationale, status, resolved_contact_id, resolved_at, created_at, updated_at";
async function fetchAllPendingImports(
  client: ReturnType<typeof supabase>,
): Promise<{ data: ApplePendingImport[] | null; error: unknown }> {
  const all: ApplePendingImport[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await client
      .from("apple_pending_imports")
      .select(PENDING_COLUMNS)
      .eq("status", "pending")
      .order("confidence", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PENDING_PAGE - 1);
    /* Any page failing means we can't trust the set — return no data (not the
       partial prefix) so the caller keeps its prior pile instead of silently
       rendering a truncated list as if it were complete. */
    if (error) return { data: null, error };
    const batch = (data ?? []) as unknown as ApplePendingImport[];
    all.push(...batch);
    if (batch.length < PENDING_PAGE) break; // last (partial) page reached
    from += batch.length;
    if (from >= PENDING_MAX) break; // 5000-row ceiling
  }
  return { data: all, error: null };
}

/* Apple-sync mutations refresh the panel WITHOUT realtime on the pile /
   credentials tables (both are off realtime — raw-vCard payload storm /
   encrypted-password exposure, see migration 0129). A single debounced
   client-side bus fills that gap correctly:
   - cross-instance — AppleContactsTab, AppleSyncStatusPanel and
     AppleImportReview each call useAppleSync() separately; one mutation must
     refresh ALL of those instances, not only the caller's.
   - coalesced — "accept above threshold" / bulk accept-reject loop decide()
     over hundreds of rows; debounce so the whole-pile refetch fires ONCE after
     the burst, never once per row. */
const appleSyncRefreshListeners = new Set<() => void>();
let appleSyncRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let appleSyncInFlight = 0;

function fireAppleSyncRefresh() {
  appleSyncRefreshListeners.forEach((fn) => fn());
}
function scheduleAppleSyncRefresh() {
  if (appleSyncRefreshTimer) clearTimeout(appleSyncRefreshTimer);
  appleSyncRefreshTimer = setTimeout(() => {
    appleSyncRefreshTimer = null;
    /* Hold the refresh until the whole in-flight burst has settled, so a bulk
       accept/reject loop coalesces to ONE refetch even when each request takes
       longer than the debounce window. */
    if (appleSyncInFlight === 0) fireAppleSyncRefresh();
  }, 250);
}
/* Wrap a mutation so exactly one refresh fires once the burst settles.
   Sequential awaited loops coalesce too: the next iteration re-enters (and
   re-increments) before the prior iteration's scheduled timer can fire, so the
   refetch only runs 250ms after the LAST mutation resolves — not once per row. */
function trackAppleSyncMutation<T>(p: Promise<T>): Promise<T> {
  appleSyncInFlight += 1;
  if (appleSyncRefreshTimer) {
    clearTimeout(appleSyncRefreshTimer);
    appleSyncRefreshTimer = null;
  }
  return p.finally(() => {
    appleSyncInFlight -= 1;
    if (appleSyncInFlight === 0) scheduleAppleSyncRefresh();
  });
}

export function useAppleSync() {
  const auth = useAuth();
  const live = supabaseConfigured() && Boolean(auth.session);

  const [credential, setCredential] = useState<AppleCredential | null>(null);
  const [pendingImports, setPendingImports] = useState<ApplePendingImport[]>([]);
  /* True when the last pile read failed, so the UI can say "couldn't load"
     instead of rendering the empty pile as "no contacts waiting for review". */
  const [pendingError, setPendingError] = useState(false);
  const [runs, setRuns] = useState<AppleSyncRun[]>([]);
  const [connectionState, setConnectionState] =
    useState<AppleConnectionState>("loading");
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  /* True once the first load has completed. Tick-driven refetches (one per
     import chunk via the realtime sub) must NOT re-enter the loading state —
     that would unmount the panel + its live bar on every chunk, strobing the
     headline progress bar to a blank "Loading…" card. */
  const hasLoadedRef = useRef(false);

  /* Initial fetch + realtime subscriptions. */
  useEffect(() => {
    if (!live) {
      setCredential(null);
      setPendingImports([]);
      setPendingError(false);
      setRuns([]);
      setConnectionState("not_connected");
      setLoading(false);
      hasLoadedRef.current = false;
      return;
    }
    let cancelled = false;
    const client = supabase();
    /* Only show the full-panel loading state on the FIRST load. */
    if (!hasLoadedRef.current) setLoading(true);
    Promise.all([
      client
        .from("apple_sync_credentials")
        .select(
          "id, apple_id, addressbook_url, connected_at, last_sync_at, last_sync_status, last_sync_message, last_sync_pulled_count, last_sync_pushed_count, paused",
        )
        .order("connected_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      fetchAllPendingImports(client),
      client
        .from("apple_sync_runs")
        .select(
          "id, credential_id, kind, status, total_count, processed_count, pulled_count, new_count, skipped_count, skipped_no_name_count, error_count, message, last_error, manifest, started_at, completed_at, updated_at",
        )
        .order("started_at", { ascending: false })
        .limit(20),
    ])
      .then(([credRes, importsRes, runsRes]) => {
        if (cancelled) return;
        if (credRes.data) {
          setCredential(credRes.data as unknown as AppleCredential);
          setConnectionState("connected");
        } else if (credRes.error) {
          /* A READ error (RLS hiccup / transient / JWT-refresh race) — NOT a
             genuine absence. Don't destroy an already-known credential: that
             would yank the user out of the live panel mid-import. Keep the
             last-good state; it self-heals on the next tick. Only surface the
             error card when we never had a credential to begin with. */
          if (!credential) {
            setCredential(null);
            setConnectionState("error");
          }
        } else {
          /* Genuine absence (data null, no error) — never-connected OR
             connected under a different login. Ask the server which. */
          setCredential(null);
          void resolveConnectionState();
        }
        if (importsRes.data) {
          setPendingImports(importsRes.data as unknown as ApplePendingImport[]);
          setPendingError(false);
        } else if (importsRes.error) {
          /* The pile read failed — flag it so the UI says "couldn't load"
             instead of rendering an empty pile as "no contacts to review"
             (a failed load must never masquerade as a genuinely empty one). */
          setPendingError(true);
        }
        if (runsRes.data) setRuns(runsRes.data as unknown as AppleSyncRun[]);
        hasLoadedRef.current = true;
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        /* The whole read threw — surface an error state only if we have no
           prior credential (don't tear down a live panel on a transient blip). */
        if (!credential) setConnectionState("error");
        setPendingError(true);
        hasLoadedRef.current = true;
        setLoading(false);
      });
    /* Resolve the authoritative 4-state from the server when the client
       read came back empty (so cross-login shows a hint, not a blank form). */
    async function resolveConnectionState() {
      try {
        const sessionResult = await client.auth.getSession();
        const token = sessionResult.data.session?.access_token;
        if (!token) {
          if (!cancelled) setConnectionState("not_connected");
          return;
        }
        const res = await fetch("/api/apple-sync/status", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = (await res.json()) as { state?: AppleConnectionState };
        if (cancelled) return;
        setConnectionState(
          json.state === "connected" ||
            json.state === "not_connected" ||
            json.state === "hidden_other_login" ||
            json.state === "error"
            ? json.state
            : "not_connected",
        );
      } catch {
        if (!cancelled) setConnectionState("error");
      }
    }
    return () => {
      cancelled = true;
    };
  }, [live, tick]);

  /* Realtime sub — apple_sync_runs ONLY. The pile + credentials tables are
     deliberately off realtime (migration 0129 — raw-vCard payload storm /
     encrypted-password exposure), so they get NO subscription here: subscribing
     to a never-published table is a dead no-op and an invitation for a future
     "publish everything" sweep to re-broadcast the secret. Their freshness comes
     from the explicit mutation bus (trackAppleSyncMutation). Only the runs table
     (no secret, lean rows) is broadcast — it drives the live progress bar. */
  useEffect(() => {
    if (!live) return;
    // Routed through resilientChannel's subscribeTable so the live progress
    // bar reconnects + catches up after a self-hosted Realtime drop instead
    // of freezing until a reload. onReconnect (default) bumps the tick too.
    return subscribeTable("apple_sync_runs", () => setTick((t) => t + 1));
  }, [live]);

  /* Subscribe to the cross-instance refresh bus: any mutation (here or in a
     sibling useAppleSync instance) triggers one debounced refetch in EVERY
     mounted instance, so the header count, the stats card and the review pile
     stay in lock-step without realtime on the pile / credentials tables. */
  useEffect(() => {
    const onRefresh = () => setTick((t) => t + 1);
    appleSyncRefreshListeners.add(onRefresh);
    return () => {
      appleSyncRefreshListeners.delete(onRefresh);
    };
  }, []);

  /* Fetch the session's access token for Authorization. */
  const callApi = useCallback(
    async <T,>(path: string, opts: ApiCallOptions = {}): Promise<T> => {
      const client = supabase();
      const sessionResult = await client.auth.getSession();
      const token = sessionResult.data.session?.access_token;
      if (!token) {
        throw new Error("no_session — sign in first.");
      }
      const res = await fetch(path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
      const json = (await res.json()) as T & { ok?: boolean; error?: string; detail?: string };
      if (!res.ok && !json.ok) {
        return { ok: false, ...json } as T;
      }
      return json;
    },
    [],
  );

  /* Every mutation runs through trackAppleSyncMutation, which fires exactly one
     debounced, cross-instance refetch once the burst settles. The pile +
     credentials tables are deliberately OFF realtime (migration 0129 — raw-vCard
     payload storm / encrypted-password exposure), so these explicit re-pulls are
     what keep the panel current: connect → the connected card, disconnect → back
     to the Connect form, accept/reject → the row leaves the pile, pause → the
     toggle reflects, push → the pushed count updates. Only apple_sync_runs stays
     realtime (no secret; drives the live progress bar). */
  const actions = useMemo<AppleSyncActions>(
    () => ({
      connect: (appleId, password) =>
        trackAppleSyncMutation(
          callApi<{ ok: boolean; error?: string; detail?: string; addressbookUrl?: string }>(
            "/api/apple-sync/connect",
            { body: { appleId, password } },
          ),
        ),
      disconnect: () =>
        trackAppleSyncMutation(
          callApi<{ ok: boolean; error?: string }>("/api/apple-sync/disconnect"),
        ),
      runImport: () =>
        trackAppleSyncMutation(
          (async () => {
            const res = await callApi<{ ok: boolean; pulled?: number; inserted?: number; skipped?: number; error?: string; detail?: string }>(
              "/api/apple-sync/import",
            );
            /* The settle-refresh above carries the normal case; these extra
               re-pulls a few seconds out cover a transient read error or a run
               that finalises just after the POST returns — either of which can
               otherwise leave the card + pile on the pre-import view. */
            for (const ms of [1500, 4000]) setTimeout(scheduleAppleSyncRefresh, ms);
            return res;
          })(),
        ),
      decide: (pendingImportId, decision, overrides, keepPrivate) =>
        trackAppleSyncMutation(
          callApi<{ ok: boolean; contactId?: number; decision?: string; linkedToExisting?: boolean; error?: string; detail?: string }>(
            "/api/apple-sync/decide",
            { body: { pendingImportId, decision, overrides, keepPrivate } },
          ),
        ),
      push: (body) =>
        trackAppleSyncMutation(
          callApi<{ ok: boolean; action?: string; error?: string; detail?: string }>(
            "/api/apple-sync/push",
            { body },
          ),
        ),
      pushAccepted: () =>
        trackAppleSyncMutation(
          callApi<{ ok: boolean; pushed?: number; skipped?: number; failed?: number; total?: number; error?: string; detail?: string }>(
            "/api/apple-sync/push-accepted",
          ),
        ),
      setPaused: (paused) =>
        trackAppleSyncMutation(
          (async () => {
            const client = supabase();
            if (!credential) return { ok: false, error: "not_connected" };
            const { error } = await client
              .from("apple_sync_credentials")
              .update({ paused })
              .eq("id", credential.id);
            if (error) return { ok: false, error: error.message };
            return { ok: true };
          })(),
        ),
      acceptAll: (ids, opts) =>
        trackAppleSyncMutation(
          callApi<{ ok: boolean; runId?: string; total?: number; error?: string; detail?: string }>(
            "/api/apple-sync/accept-all",
            { body: { ids, keepPrivate: opts?.keepPrivate ?? false } },
          ),
        ),
    }),
    [callApi, credential],
  );

  /* Re-evaluate run staleness on a timer while any run is active, so a run
     that dies mid-flight (crash / restart) stops counting as live — and thus
     stops disabling the Import button — even if no realtime tick arrives to
     trigger a re-render. nowMs starts at 0 (hydration-safe) → a fresh active
     run reads as live until the mount effect sets the real clock. */
  const [nowMs, setNowMs] = useState(0);
  useEffect(() => {
    setNowMs(Date.now());
    if (!runs.some(isRunActive)) return;
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [runs]);

  /* The in-flight run (if any) drives the live progress bar AND gates the
     Import button. A STALE active run is excluded so it can never strand the
     user — the next import they trigger reclaims it server-side. */
  const activeRun = useMemo(
    () => runs.find((r) => isRunLive(r, nowMs)) ?? null,
    [runs, nowMs],
  );

  return {
    credential,
    pendingImports,
    pendingError,
    runs,
    activeRun,
    connectionState,
    loading,
    source: live ? ("supabase" as const) : ("seed" as const),
    actions,
    refresh: () => fireAppleSyncRefresh(),
  };
}
