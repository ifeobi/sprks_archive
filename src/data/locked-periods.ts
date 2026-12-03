"use client";

/* ═══ locked-periods.ts — registry of hard-locked fiscal periods ═══

   Per period-locking-and-corrections.md, a period (typically a month)
   moves through:  open → soft-locked → locked

   - "open" is implicit (current month for an entity)
   - "soft-locked" is implicit (past month, no entry in this registry)
   - "locked" is recorded HERE — one LockedPeriod entry per (entity, YYYY-MM)

   The "Close period & submit VAT" button in Cockpit / Settings
   writes an entry here. Once a period has an entry, all docs in that
   period read as `locked` via computePeriodState() in documents.ts —
   the UI blocks edits and offers Credit Note as the only correction
   path.

   DB-FIRST since the void-reversing-entries migration (2026-07-27), per
   §2b of the plan: lockPeriod()/unlockPeriod() now AWAIT the server's
   admin-gated lock_period()/unlock_period() RPCs — the real
   public.locked_periods table is authoritative (it's what the void RPC and
   the entries trigger suite actually check server-side), and it only
   writes localStorage + notifies subscribers ON SUCCESS. A failed RPC call
   (not admin, no entity access, or any other server refusal) throws and
   changes NOTHING locally — no more "closed locally, open on the server"
   drift. Local storage remains a fast READ cache for the many synchronous
   isDocPeriodLocked() call sites elsewhere in the app; it is refreshed
   from the server on hydrate() (best-effort merge, and — since the C7
   hardening pass — a confirmed prune of server-origin locks the server has
   REOPENED, so the sync is two-way) and again after every successful
   lock/unlock. The server is the final word regardless — the
   entries trigger suite refuses a closed-period post even if a stale local
   cache would have allowed it, so a lagging cache is a UX rough edge, not
   a correctness hole. */

import type { LockedPeriod, DocEntity } from "@/data/documents";
import { periodKeyFor } from "@/data/documents";
/* STATIC import, deliberately — not a lazy `await import(...)`. A dynamic
   import of a module a test intends to mock can race ahead of vi.mock's
   own interception on its very first reference in a test run (observed
   live: the first call resolved to the REAL, unmocked client and threw
   "Supabase env vars missing" even with the mock registered; a static
   import at module-eval time does not have this race). */
import { supabase, supabaseConfigured, rpcError } from "@/lib/supabase/client";

const STORAGE_KEY = "sprks.locked-periods.v1";
/* Which cached keys this browser learned FROM the server. Kept in its own
   storage slot rather than as a field on LockedPeriod so the shared document
   type (and every consumer of it) stays untouched. Only keys in here are
   eligible for the reopen-prune below — a staged local-only closure is never
   dropped by a hydrate. */
const ORIGIN_KEY = "sprks.locked-periods.server-origin.v1";

/* ─── Module-level state + listeners ─── */

let _state: LockedPeriod[] = [];
let _serverOrigin = new Set<string>();
let _hydrated = false;
const _listeners = new Set<() => void>();

/** Ask the server about EXACTLY the periods we are considering dropping —
    the union of the cached server-origin keys the broad read did not report
    as locked. PostgREST has no tuple-IN, so the two .in() filters describe a
    superset (the entity × month cross-product); that is harmless because
    membership is only ever consulted for the candidate keys themselves.
    Returns the subset the server still reports LOCKED, or null when the
    answer is inconclusive (query failed / unavailable) — a null must never
    prune anything. */
async function confirmServerLocks(candidates: LockedPeriod[]): Promise<Set<string> | null> {
  const entities = Array.from(new Set(candidates.map((p) => p.entity)));
  const months = Array.from(new Set(candidates.map((p) => p.yearMonth)));
  if (entities.length === 0 || months.length === 0) return null;
  const { data, error } = await supabase()
    .from("locked_periods")
    .select("entity,year_month,unlocked_at")
    .in("entity", entities)
    .in("year_month", months)
    .is("unlocked_at", null);
  if (error || !data) return null;
  return new Set(
    (data as Array<{ entity: string; year_month: string }>).map((r) => `${r.entity}-${r.year_month}`),
  );
}

/** Best-effort sync of the server's locked_periods rows into the local
    read cache — merges locks IN and prunes reopened ones OUT. Never throws —
    a failed/unavailable fetch just leaves the local cache as-is
    (localStorage-only, same as before this migration). Fire-and-forget from
    hydrate(); also callable directly after a successful lock/unlock to pick
    up exactly what the server now holds. */
async function hydrateFromServer(): Promise<void> {
  try {
    if (!supabaseConfigured()) return;
    /* `locked_by` on the row itself is a raw profiles(id) uuid — never shown
       directly (no-raw-machine-ids-in-operator-ui). Embed the profile's own
       name (profiles_read_authenticated allows any signed-in operator to
       read any profile's full_name/email, confirmed live) so the Periods
       tab can show WHO closed the period, not its database key (adversarial
       review, 2026-07-27 — this DB-first rewrite dropped the "Ben" the
       client passed in favor of the raw id the very next hydrate).

       `profiles!locked_by(...)` — NOT the bare `profiles(...)` this was first
       shipped with (second-pass review, same day). locked_periods carries TWO
       foreign keys into profiles (locked_by AND unlocked_by), so an
       unqualified embed is ambiguous and PostgREST refuses it with PGRST201
       — which landed in the SAME `if (error || !data) return` this comment
       already relies on to fail soft, so the very fix for the raw-UUID bug
       silently never ran at all; the column stayed exactly as broken as
       before, just with a more convincing-looking cause. */
    const { data, error } = await supabase()
      .from("locked_periods")
      .select("entity,year_month,locked_at,locked_by,unlocked_at,profiles!locked_by(full_name,email)")
      .is("unlocked_at", null);
    if (error || !data) return;
    const serverEntries: LockedPeriod[] = (
      data as Array<{
        entity: string;
        year_month: string;
        locked_at: string;
        locked_by: string | null;
        profiles: { full_name: string | null; email: string | null } | null;
      }>
    ).map((row) => ({
      key: `${row.entity}-${row.year_month}`,
      entity: row.entity as DocEntity,
      yearMonth: row.year_month,
      lockedAt: row.locked_at,
      lockedBy: row.profiles?.full_name || row.profiles?.email || (row.locked_by ? "unknown operator" : "server"),
    }));
    /* Merge by key — server rows win (they are authoritative), local-only
       rows (staged but not yet synced) are kept alongside them rather than
       dropped, since a local-only closure is real to the browser that set
       it even if the server hasn't recorded it yet. */
    const byKey = new Map(_state.map((p) => [p.key, p]));
    for (const row of serverEntries) {
      byKey.set(row.key, row);
      _serverOrigin.add(row.key);
    }

    /* PRUNE (void-reversing-entries hardening, 2026-07-27). Merging alone
       was one-way: a period this cache learned FROM the server and an admin
       has since REOPENED stayed locked here forever, so the UI kept refusing
       edits on an open month with no way back short of clearing storage.
       Eligible keys are server-origin ONLY — a staged local-only closure is
       real to the browser that set it and is never dropped by a hydrate.
       Before dropping anything the reopen is CONFIRMED by a second read
       scoped to exactly those periods: the broad read above is unfiltered and
       PostgREST caps a page at ~1000 rows, so a truncated response would
       otherwise read as "everything got reopened" and mass-unlock the cache.
       An inconclusive confirm prunes nothing — fail closed, stay locked.
       Honest residual: RLS invisibility is indistinguishable from absence on
       both reads, so a period the operator can no longer SEE is dropped here.
       That is the safe direction — the server refuses a closed-period post
       regardless of what this cache believes, so the cost is a stale-open UI
       affordance, never a posting into a filed month. */
    const candidates = Array.from(byKey.values()).filter(
      (p) => _serverOrigin.has(p.key) && !serverEntries.some((s) => s.key === p.key),
    );
    if (candidates.length > 0) {
      const stillLocked = await confirmServerLocks(candidates);
      if (stillLocked) {
        for (const p of candidates) {
          if (!stillLocked.has(p.key)) byKey.delete(p.key);
        }
      }
    }

    _state = Array.from(byKey.values());
    persist();
  } catch {
    /* Supabase optional / offline — the local cache is still valid. */
  }
}

/** Explicit, awaitable refresh of the local read cache from the server —
    the same merge + reopen-prune hydrate() fires and forgets. */
export async function refreshLockedPeriodsFromServer(): Promise<void> {
  await hydrateFromServer();
}

function hydrate(): void {
  if (_hydrated) return;
  _hydrated = true;
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LockedPeriod[];
      if (Array.isArray(parsed)) {
        _state = parsed.filter((x): x is LockedPeriod =>
          typeof x?.key === "string" &&
          typeof x?.entity === "string" &&
          typeof x?.yearMonth === "string" &&
          typeof x?.lockedAt === "string" &&
          typeof x?.lockedBy === "string"
        );
      }
    }
    const rawOrigin = window.localStorage.getItem(ORIGIN_KEY);
    if (rawOrigin) {
      const parsed = JSON.parse(rawOrigin) as unknown;
      if (Array.isArray(parsed)) {
        _serverOrigin = new Set(parsed.filter((k): k is string => typeof k === "string"));
      }
    }
  } catch {
    /* ignore — fall back to empty registry */
  }
  notify();
  void hydrateFromServer();
}

function persist(): void {
  /* Keep the server-origin set to keys that still exist — it is bookkeeping
     ABOUT the cache, never a second source of periods. */
  for (const key of _serverOrigin) {
    if (!_state.some((p) => p.key === key)) _serverOrigin.delete(key);
  }
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(_state));
    window.localStorage.setItem(ORIGIN_KEY, JSON.stringify(Array.from(_serverOrigin)));
  } catch {
    /* quota — ignore */
  }
  notify();
}

function notify(): void {
  _listeners.forEach((l) => l());
}

/* ─── Public API ─── */

/** Snapshot of all locked periods. Sorted newest first. */
export function getLockedPeriods(): LockedPeriod[] {
  hydrate();
  return [..._state].sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
}

/** Subscribe to changes. Returns an unsubscribe function. */
export function subscribeLockedPeriods(listener: () => void): () => void {
  hydrate();
  _listeners.add(listener);
  return () => _listeners.delete(listener);
}

/** Lock a specific (entity, YYYY-MM) period. DB-FIRST: awaits the
    admin-gated lock_period() RPC; only on success does it write the local
    cache + notify. Throws on any server refusal (not admin, no entity
    access, invalid input) — the caller must NOT toast success on a caught
    error. Idempotent server-side (an already-locked period just re-stamps
    locked_at/locked_by). */
export async function lockPeriod(args: { entity: DocEntity; yearMonth: string; by: string }): Promise<LockedPeriod> {
  hydrate();
  const { error } = await supabase().rpc("lock_period", {
    p_entity: args.entity,
    p_year_month: args.yearMonth,
  });
  if (error) throw rpcError(error);
  const key = `${args.entity}-${args.yearMonth}`;
  const entry: LockedPeriod = {
    key,
    entity: args.entity,
    yearMonth: args.yearMonth,
    lockedAt: new Date().toISOString(),
    lockedBy: args.by,
  };
  _state = [..._state.filter((p) => p.key !== key), entry];
  persist();
  void hydrateFromServer(); // pick up the server's own locked_at/locked_by
  return entry;
}

/** Unlock a period (admin override only — rare). DB-FIRST: awaits the
    admin-gated unlock_period() RPC; only on success does it clear the
    local cache + notify. Throws on any server refusal (not admin, no
    entity access, or the period was not currently locked server-side) —
    the caller must NOT toast success on a caught error. */
export async function unlockPeriod(args: { entity: DocEntity; yearMonth: string }): Promise<boolean> {
  hydrate();
  const { error } = await supabase().rpc("unlock_period", {
    p_entity: args.entity,
    p_year_month: args.yearMonth,
  });
  if (error) throw rpcError(error);
  const key = `${args.entity}-${args.yearMonth}`;
  const before = _state.length;
  _state = _state.filter((p) => p.key !== key);
  persist();
  void hydrateFromServer();
  return _state.length !== before;
}

/** Convenience: is this entity+period currently locked? */
export function isPeriodLocked(entity: DocEntity, yearMonth: string): boolean {
  hydrate();
  return _state.some((p) => p.key === `${entity}-${yearMonth}`);
}

/** Convenience: is the doc's period currently locked? */
export function isDocPeriodLocked(doc: { entity: DocEntity; dateISO?: string }): boolean {
  // Fail CLOSED on a missing/blank date: a dateless ledger-posting doc must NOT
  // slip past the closed-period gate (the cascade would otherwise stamp it with
  // today's date and post into a VAT-filed closed month). Treating it as locked
  // forces the operator to supply a real date before the commit can proceed.
  if (!doc.dateISO) return true;
  return isPeriodLocked(doc.entity, doc.dateISO.slice(0, 7));
}

/** React-friendly hook — re-renders the caller when the registry changes.
    Lazy import inside to keep this file React-free for non-React callers. */
export function useLockedPeriodsTick(): number {
  /* Importing React lazily so this file can be imported in pure-data
     contexts (PDF generation, server-side seed builds) without dragging
     in the React runtime. */
  const React = require("react") as typeof import("react");
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    return subscribeLockedPeriods(() => setTick((t) => t + 1));
  }, []);
  return tick;
}

/** Reset everything — debug / data-reset. */
export function clearLockedPeriods(): void {
  _state = [];
  _serverOrigin = new Set();
  persist();
}
