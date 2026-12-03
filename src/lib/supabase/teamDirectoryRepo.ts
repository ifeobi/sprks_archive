/* Team-directory repository — Supabase backing for the Settings → Team
   user overlay (src/data/users.ts, localStorage key sprks.user-overrides.v1).
   Schema: supabase/migrations/20260707140000_team_directory.sql.

   One row per touched user in `team_users`:
     seed user edits  → { user_id, patch }   (diff-vs-seed)
     created users    → { user_id, record }  (the whole User)
     soft-deletes     → { user_id, deleted: true }
   patch + deleted can coexist on a seed user; patch and record can't.

   Flow — adapted from roles.ts' live-cache pattern to users.ts' design,
   where localStorage IS the synchronous source of truth (getCurrentUser()
   must never go async):
   1. useOperations fetches all rows on sign-in and calls hydrateTeamUsers(),
      which rebuilds the overlay store and REPLACES localStorage with it
      (DB wins; localStorage becomes the offline cache), firing the existing
      sprks-user-overrides-changed event so every hook re-renders.
   2. hydrate also registers a write-through via setUserStoreSync(): every
      subsequent mutation (create / patch / toggle / delete / restore) lands
      here, gets diffed against the last-pushed snapshot, and upserts /
      deletes just the changed rows. Before hydrate (offline / signed-out /
      table not applied yet) the callback is unregistered and everything
      behaves exactly as before — localStorage only.
   3. migrateLocalTeamUsers() is the one-shot push of pre-Supabase local
      edits (same idea as migrateLocalPolicyOverrides). It runs at most once
      per browser — guarded by a localStorage flag — so a row another device
      deleted from the DB can't be resurrected by this device's stale cache
      on a later sign-in. */

"use client";

import {
  fetchAll,
  upsertRow,
  deleteByKey,
  type LegacyConfigRow,
} from "@/lib/supabase/operationsRepo";
import {
  getUserStoreSnapshot,
  replaceUserStore,
  setUserStoreSync,
  type User,
  type UserOverride,
  type UserStore,
} from "@/data/users";

/* Set once migrateLocalTeamUsers has pushed this browser's pre-Supabase
   edits up. After that the DB is authoritative — never re-push the cache. */
const MIGRATED_FLAG = "sprks.team-users.migrated.v1";

export type TeamUserRow = {
  user_id: string;
  patch: UserOverride | null;
  record: User | null;
  deleted: boolean;
};

/* ─── Pure store ⇄ rows mapping (the unit-testable kernel) ─────────────── */

/** Flatten the overlay store into one row per touched user. */
export function storeToRows(s: UserStore): TeamUserRow[] {
  const byId = new Map<string, TeamUserRow>();
  const ensure = (userId: string): TeamUserRow => {
    let row = byId.get(userId);
    if (!row) {
      row = { user_id: userId, patch: null, record: null, deleted: false };
      byId.set(userId, row);
    }
    return row;
  };
  for (const [userId, patch] of Object.entries(s.overrides)) {
    if (Object.keys(patch).length === 0) continue;
    ensure(userId).patch = patch;
  }
  for (const u of s.created) ensure(u.id).record = u;
  for (const userId of s.deleted) ensure(userId).deleted = true;
  return Array.from(byId.values());
}

/** Rebuild the overlay store from fetched rows — inverse of storeToRows.
 *  Tolerant of junk rows (missing user_id, empty patch) so one bad row
 *  can't take the roster down. */
export function rowsToStore(rows: LegacyConfigRow[]): UserStore {
  const store: UserStore = { overrides: {}, created: [], deleted: [] };
  for (const row of rows) {
    if (!row || typeof row.user_id !== "string") continue;
    if (row.record && typeof row.record === "object") {
      /* user_id column wins over any drifted id inside the json. */
      const rec = row.record as User;
      store.created.push({
        ...rec,
        id: row.user_id,
        /* `entityScope` is required on User, but the record is an untyped
           jsonb blob — a row saved before the field existed comes back
           without it. Several readers sit ABOVE the per-section error
           boundary (the sidebar / nav reachability), so a missing scope
           takes the whole app down, not one section. Default at the source;
           an empty scope simply grants no extra entities. */
        entityScope: Array.isArray(rec?.entityScope) ? rec.entityScope : [],
      });
    } else if (
      row.patch &&
      typeof row.patch === "object" &&
      Object.keys(row.patch).length > 0
    ) {
      store.overrides[row.user_id] = row.patch as UserOverride;
    }
    if (row.deleted === true) store.deleted.push(row.user_id);
  }
  return store;
}

/* ─── Write-through sync ───────────────────────────────────────────────── */

/* user_id → serialized row, as last pushed to (or fetched from) Supabase.
   null = not hydrated → sync disabled (localStorage-only mode). */
let lastPushed: Map<string, string> | null = null;

function rowKeyMap(rows: TeamUserRow[]): Map<string, string> {
  return new Map(rows.map((r) => [r.user_id, JSON.stringify(r)]));
}

/* Sentinel that never equals a JSON serialization — a failed persist sets it
   as the row's lastPushed entry, so the NEXT sync sees the row as changed and
   retries instead of believing Supabase already has the edit (which would
   let the next hydrate silently revert it). For a failed DELETE the sentinel
   re-adds the key, so the vanished-row loop retries the delete too. */
const DIRTY = "\u0000dirty";

function markDirty(userId: string) {
  lastPushed?.set(userId, DIRTY);
}

function syncStore(next: UserStore) {
  if (!lastPushed) return;
  const nextRows = storeToRows(next);
  const nextMap = rowKeyMap(nextRows);
  for (const row of nextRows) {
    if (lastPushed.get(row.user_id) === nextMap.get(row.user_id)) continue;
    void upsertRow("team_users", row, "user_id").catch((err) => {
      console.error("[teamDirectory] upsert failed", row.user_id, err);
      markDirty(row.user_id);
    });
  }
  /* Rows that vanished from the store (override fully cleared, created
     user hard-deleted) get their DB row removed too. */
  for (const userId of lastPushed.keys()) {
    if (nextMap.has(userId)) continue;
    void deleteByKey("team_users", "user_id", userId).catch((err) => {
      console.error("[teamDirectory] delete failed", userId, err);
      markDirty(userId);
    });
  }
  lastPushed = nextMap;
}

/* ─── Hydrate / reset (called by useOperations) ────────────────────────── */

export async function fetchTeamUsers(): Promise<LegacyConfigRow[]> {
  return fetchAll("team_users");
}

/** Replace the local overlay with the fetched rows and switch mutations to
 *  write-through mode. The replaceUserStore call re-enters syncStore via
 *  writeStore, but lastPushed already matches — a no-op diff. */
export function hydrateTeamUsers(rows: LegacyConfigRow[]): void {
  const store = rowsToStore(rows);
  lastPushed = rowKeyMap(storeToRows(store));
  setUserStoreSync(syncStore);
  replaceUserStore(store);
}

/** Back to localStorage-only mode (sign-out / env unconfigured). The local
 *  store keeps its last-hydrated contents as an offline cache. */
export function resetTeamUsersCache(): void {
  lastPushed = null;
  setUserStoreSync(null);
}

/* ─── One-shot localStorage → Supabase migration ───────────────────────── */

/** Push pre-Supabase local team edits up on this browser's first live
 *  sign-in. Idempotent per row (rows already in Supabase win) and one-shot
 *  per browser (flag) — see the deletion-resurrection note in the header. */
export async function migrateLocalTeamUsers(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(MIGRATED_FLAG)) return;
  } catch {
    return;
  }
  const local = storeToRows(getUserStoreSnapshot());
  if (local.length === 0) {
    /* Nothing to push — still mark migrated so future local caches of
       OTHER devices' rows never get re-pushed as if they were this
       browser's own edits. */
    try { window.localStorage.setItem(MIGRATED_FLAG, "1"); } catch { /* quota */ }
    return;
  }
  let existing: LegacyConfigRow[] = [];
  try {
    existing = await fetchAll("team_users");
  } catch (err) {
    /* Table not applied yet — keep the flag unset so we retry next sign-in. */
    console.warn("[teamDirectory] migration fetch failed (table may not exist yet)", err);
    return;
  }
  const existingIds = new Set(existing.map((r: LegacyConfigRow) => r.user_id));
  let allPushed = true;
  for (const row of local) {
    if (existingIds.has(row.user_id)) continue;
    try {
      await upsertRow("team_users", row, "user_id");
    } catch (err) {
      console.error("[teamDirectory] migration failed for", row.user_id, err);
      allPushed = false;
    }
  }
  /* Flag only when EVERY row landed — a partial failure keeps the flag unset
     so the next sign-in retries the leftovers instead of letting refetch()
     hydrate over (and wipe) the unsynced browser-only edits. Idempotent:
     already-pushed rows are skipped by the existingIds guard on retry. */
  if (allPushed) {
    try { window.localStorage.setItem(MIGRATED_FLAG, "1"); } catch { /* quota */ }
  } else {
    console.warn("[teamDirectory] migration incomplete — will retry on next sign-in");
  }
}
