/* ═══ makeStoneKindRepo — one Supabase mirror layer per stone-kind module ═══
   Mountings, findings (and the bespoke materials) each mirror their localStorage
   stock into the shared `public.stones` table through FOUR thin wrappers over
   stonesRepo — mirror-upsert, mirror-delete, fetch-by-kind, subscribe — that
   differ only by a `kind` literal + a field map, yet each re-hand-rolls the same
   SSR guard + supabaseConfigured() check + lazy import + try/catch envelope. A
   round-trip change was a 3-file edit with no single test point.

   This factory owns that envelope once; a module supplies only its `kind`,
   `toRow` (record → stones row) and `fromRows` (rows → records). The lazy
   `import("…stonesRepo")` is preserved (SSR-safety + bundle splitting).

   Scope (Codex review refinement): persistence MIRRORING only. Domain concerns
   — nextId / empty / seed / applyStockDelta — stay in each data module. Materials
   keeps its bespoke upsert (composite category+name identity), so it does NOT
   adopt this factory; only mountings + findings, which genuinely share the
   shape, do. */

import type { LegacyStone } from "@/lib/supabase/stonesRepo";

export interface StoneKindRepo<T> {
  /** Mirror one record into public.stones (fire-and-forget, SSR-safe). */
  mirrorUpsert(record: T, onError?: (err: unknown) => void): void;
  /** Soft-delete one row by its legacy id (kind-agnostic). */
  mirrorDelete(id: string, onError?: (err: unknown) => void): void;
  /** Fetch this kind's rows back, mapped to records ([] when not configured). */
  fetchAll(): Promise<T[]>;
  /** Subscribe to stone changes; returns an unsubscribe (kind-agnostic). */
  subscribe(onChange: () => void): () => void;
}

export function makeStoneKindRepo<T>(opts: {
  kind: string;
  /** Console-log label, e.g. "mountings". */
  label: string;
  /** Map a record to its stones-table row (kind/entity/status/price fields). */
  toRow: (record: T) => LegacyStone;
  /** Map fetched stones rows back to records (filter + cast). */
  fromRows: (rows: LegacyStone[]) => T[];
}): StoneKindRepo<T> {
  const { kind, label, toRow, fromRows } = opts;

  return {
    mirrorUpsert(record, onError) {
      if (typeof window === "undefined") return;
      void (async () => {
        try {
          const { supabaseConfigured } = await import("@/lib/supabase/client");
          if (!supabaseConfigured()) return;
          const { upsertStone } = await import("@/lib/supabase/stonesRepo");
          await upsertStone(toRow(record));
        } catch (err) {
          console.warn(`[${label}] mirror upsert failed`, err);
          onError?.(err);
        }
      })();
    },

    mirrorDelete(id, onError) {
      if (typeof window === "undefined") return;
      void (async () => {
        try {
          const { supabaseConfigured } = await import("@/lib/supabase/client");
          if (!supabaseConfigured()) return;
          const { softDeleteStone } = await import("@/lib/supabase/stonesRepo");
          await softDeleteStone(id);
        } catch (err) {
          console.warn(`[${label}] mirror delete failed`, err);
          onError?.(err);
        }
      })();
    },

    async fetchAll() {
      try {
        const { supabaseConfigured } = await import("@/lib/supabase/client");
        if (!supabaseConfigured()) return [];
        const { fetchStonesByKind } = await import("@/lib/supabase/stonesRepo");
        const rows = await fetchStonesByKind(kind);
        return fromRows(rows);
      } catch (err) {
        console.warn(`[${label}] fetch failed`, err);
        return [];
      }
    },

    subscribe(onChange) {
      if (typeof window === "undefined") return () => undefined;
      let unsub: (() => void) | undefined;
      void (async () => {
        try {
          const { supabaseConfigured } = await import("@/lib/supabase/client");
          if (!supabaseConfigured()) return;
          const { subscribeToStones } = await import("@/lib/supabase/stonesRepo");
          unsub = subscribeToStones(onChange);
        } catch {
          /* silent */
        }
      })();
      return () => {
        if (unsub) unsub();
      };
    },
  };
}
