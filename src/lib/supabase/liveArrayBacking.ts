/* Shared live-mode backing for the four "save the whole array" config
   tables in Settings: notification_rules, ai_capture_rules,
   approval_thresholds, working_calendars.

   These four share the same Supabase row shape:
     { id uuid pk, legacy_id text unique, scope text,
       payload jsonb, active boolean, timestamps }

   The UI is "load array → user edits → save full array → done". When
   useOperations is hydrated, save() diffs new vs cached and upserts
   changed / deletes removed. When the hook is not hydrated (legacy
   localStorage), the data file's existing read / write paths run
   unchanged. */

"use client";

import { upsertRow, deleteByKey } from "@/lib/supabase/operationsRepo";

type ConfigTable =
  | "notification_rules"
  | "ai_capture_rules"
  | "approval_thresholds"
  | "working_calendars";

export type LiveArrayBacking<T extends { id: string }> = {
  isLive(): boolean;
  /** Cached array; null when the hook hasn't hydrated yet. */
  current(): T[] | null;
  /** Called by useOperations after fetching rows from Supabase. */
  hydrate(rows: Array<{ legacy_id?: string; payload?: unknown }>): void;
  /** Called when sign-out clears the live cache. */
  reset(): void;
  /** Save the new array. Returns true when handled in live mode (caller
   *  should skip its legacy path). Diff-based: upserts changed,
   *  deletes removed. */
  save(next: T[]): boolean;
  /** Reset = delete everything in Supabase + clear cache. Returns true
   *  when handled in live mode. */
  resetAll(): boolean;
};

export function createLiveArrayBacking<T extends { id: string }>(
  table: ConfigTable,
  eventName: string,
  options: {
    /** Map an item to its `scope` column (small denormalised filter). */
    toScope: (item: T) => string | null;
    /** Map an item to its `active` column. */
    isActive: (item: T) => boolean;
  },
): LiveArrayBacking<T> {
  let cache: T[] | null = null;

  const dispatch = () => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(eventName));
    }
  };

  const rowFor = (item: T): Record<string, unknown> => ({
    legacy_id: item.id,
    scope: options.toScope(item),
    payload: item,
    active: options.isActive(item),
  });

  return {
    isLive() {
      return cache !== null;
    },
    current() {
      return cache;
    },
    hydrate(rows) {
      const items: T[] = [];
      for (const row of rows) {
        if (!row || typeof row.legacy_id !== "string") continue;
        const d = (row.payload as T | undefined) ?? null;
        if (!d) continue;
        items.push({ ...d, id: row.legacy_id });
      }
      cache = items;
      dispatch();
    },
    reset() {
      cache = null;
      dispatch();
    },
    save(next) {
      if (cache === null) return false;
      const prev = cache;
      const prevById = new Map(prev.map((r) => [r.id, r]));
      const nextById = new Map(next.map((r) => [r.id, r]));

      for (const item of next) {
        const existing = prevById.get(item.id);
        if (!existing || JSON.stringify(existing) !== JSON.stringify(item)) {
          void upsertRow(table, rowFor(item), "legacy_id").catch((err) => {
            console.error(`[${table}] upsert failed for ${item.id}`, err);
          });
        }
      }
      for (const item of prev) {
        if (!nextById.has(item.id)) {
          void deleteByKey(table, "legacy_id", item.id).catch((err) => {
            console.error(`[${table}] delete failed for ${item.id}`, err);
          });
        }
      }

      cache = next.slice();
      dispatch();
      return true;
    },
    resetAll() {
      if (cache === null) return false;
      const keys = cache.map((r) => r.id);
      cache = [];
      dispatch();
      for (const key of keys) {
        void deleteByKey(table, "legacy_id", key).catch((err) => {
          console.error(`[${table}] resetAll delete failed for ${key}`, err);
        });
      }
      return true;
    },
  };
}
