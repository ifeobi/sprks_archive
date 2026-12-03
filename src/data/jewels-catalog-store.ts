/* ═══ Jewels catalog store — pure (non-React) override layer ═══
   The Mountings / Findings inventory sections persist their CRUD as a
   created[] / overrides{} / deleted[] store in localStorage (see
   `usePersistedCatalog` in jewels-overrides.ts — the React layer that wraps
   these helpers). This module holds the PURE read / merge / write logic so
   the static-seed consumers (Cockpit, DraftCard, OjDashboard, Spotlight,
   OrderItemDrawer, signals-compute, draftDocumentStore) can read the
   *effective* catalog — seed + the operator's persisted edits — instead of
   the raw seed array that goes stale on a catalog edit. Mirrors the proven
   carats-catalogs.ts getter pattern (`getActiveShadeOptions`); SSR-safe
   (returns the seed on the server so the first render matches, then the
   `useJewelsCatalogs` hook re-reads after mount).

   No React imports here on purpose — keeps the data-file getters universal,
   so they can be imported from a server OR client graph without an RSC
   "client function called on the server" boundary error. The hooks that DO
   need React live in jewels-overrides.ts. */

export type CatalogStore<TItem, TOverride> = {
  created: TItem[];
  overrides: Record<string, TOverride>;
  deleted: string[];
};

/** Dispatched on every persisted catalog write so the render consumers
    (`useJewelsCatalogs`) and the edit screens (`usePersistedCatalog`) re-read
    the store. Same role as carats-catalogs.ts's `sprks-carats-catalogs-changed`. */
export const JEWELS_CATALOGS_EVENT = "sprks-jewels-catalogs-changed";

/** Read a section's persisted override store. SSR-safe (returns null on the
    server). Exported for unit tests + the merge/adjust helpers below. */
export function loadCatalogStore<TItem, TOverride>(
  key: string,
): CatalogStore<TItem, TOverride> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const p = JSON.parse(raw);
    return {
      created: Array.isArray(p.created) ? p.created : [],
      overrides: p.overrides && typeof p.overrides === "object" ? p.overrides : {},
      deleted: Array.isArray(p.deleted) ? p.deleted : [],
    };
  } catch {
    return null;
  }
}

/** Write a section's override store. SSR-safe. Broadcasts
    JEWELS_CATALOGS_EVENT so consumers + edit screens re-read. Returns whether
    the change is now persisted (true on a successful write OR a no-op when the
    bytes already match), false when the write was dropped (server / quota /
    private mode) — so a stock-delta caller can avoid reporting a change that
    didn't actually land. */
export function saveCatalogStore<TItem, TOverride>(
  key: string,
  store: CatalogStore<TItem, TOverride>,
): boolean {
  if (typeof window === "undefined") return false;
  try {
    const serialized = JSON.stringify(store);
    /* Skip a no-op write (and its broadcast). The edit screen re-saves its
       whole in-memory store on change AND re-hydrates from this same store on
       the change event; without this guard that round-trip (write → event →
       re-hydrate → write → …) could re-broadcast forever. Identical bytes ⇒
       nothing changed ⇒ no one needs telling, and it's already persisted. */
    if (window.localStorage.getItem(key) === serialized) return true;
    window.localStorage.setItem(key, serialized);
    window.dispatchEvent(new Event(JEWELS_CATALOGS_EVENT));
    return true;
  } catch {
    /* quota / private mode — keep the UI alive, but DON'T stay silent: a
       swallowed failure here would let a commit report stock as moved while
       the catalog reverts on the next reload. */
    if (typeof console !== "undefined") {
      console.warn("[jewels-catalog-store] persist failed (quota/private mode) — change not saved:", key);
    }
    return false;
  }
}

/** Effective catalog for a section: seed + the operator's persisted edits
    (created rows, per-id field overrides, deletions) — the exact id-keyed
    merge the edit screen runs, MINUS the signed-in Supabase `liveExtras` (a
    separate data layer owned by the backend, out of scope here: this is the
    demo / offline coherence path). SSR-safe: returns the seed untouched on
    the server and before the override store has been read, so the first
    render matches. */
export function mergeCatalog<TItem extends { id: string }>(
  key: string,
  seed: TItem[],
): TItem[] {
  const store = loadCatalogStore<TItem, Partial<TItem>>(key);
  if (!store) return seed;
  const byId = new Map<string, TItem>();
  for (const m of seed) byId.set(m.id, m);
  /* created rows win over a seed id collision (mirrors Mountings.tsx). */
  for (const m of store.created) byId.set(m.id, m);
  const deleted = new Set(store.deleted);
  const applied: TItem[] = [];
  for (const [id, m] of byId) {
    if (deleted.has(id)) continue;
    const o = store.overrides[id];
    applied.push(o ? { ...m, ...o } : m);
  }
  return applied;
}

/** Once-only marks for void stock restores, keyed by `<docNo>#<lineNo>`.
    A counted-inventory qty change is a DELTA, so re-running a void's restore
    would move the same quantity twice; the mark says "this exact line of this
    exact document already had its delta applied here". It rides the record
    itself, so it round-trips to Supabase through the same `data` blob the
    record already uses (stoneToRow spreads the whole record into `data`) and
    survives a reload on this machine. */
export type CatalogVoidRestores = Record<string, boolean>;

/** Has this exact void-restore already been applied to this catalog record?
    Read-only twin of the `voidMarker` write below — the caller asks FIRST so
    it can report the line as "already restored" rather than "restored again",
    then calls adjustCatalogStock, which refuses the duplicate delta anyway.
    Two independent guards on purpose: the caller can forget the question, but
    the writer can never be talked into applying the same delta twice. */
export function catalogRestoreApplied<TItem extends { id: string }>(
  key: string,
  seed: TItem[],
  id: string,
  marker: string,
): boolean {
  if (!marker) return false;
  const store = loadCatalogStore<TItem, Partial<TItem>>(key);
  const base =
    store?.created.find((c) => c.id === id) ?? seed.find((s) => s.id === id);
  if (!base) return false;
  const merged = {
    ...(base as unknown as Record<string, unknown>),
    ...((store?.overrides[id] ?? {}) as Record<string, unknown>),
  };
  const marks = merged.voidRestores as CatalogVoidRestores | undefined;
  return marks?.[marker] === true;
}

/** Route a counted-inventory qty change (+receive / −sell / ±reversal) and an
    optional history event into the persisted override store INSTEAD of
    mutating the shared seed const. This is the demo-mode propagation
    mechanism after this build: the seed array is never touched (so the
    canonical fixture can't drift and freeze), the delta lands in localStorage
    (so it survives reload AND every getter-routed reader sees it), and the
    returned merged clone feeds the existing Supabase mirror — never the raw
    seed reference. Returns null (no-op) on the server or when the id is
    unknown, so callers gate on the result the way they used to gate on
    `idx >= 0`.

    `voidMarker` makes ONE caller idempotent: a void's stock restore. When it is
    given and the record already carries that mark, the qty delta is NOT applied
    a second time — the merged record comes back unchanged, so the caller still
    sees "this record exists" but the stock does not move again. When the mark
    is new it is written in the SAME store write as the qty, so there is no
    window where the quantity moved but the mark did not. */
export function adjustCatalogStock<
  TItem extends { id: string; qty: number; events?: unknown[] },
>(
  key: string,
  seed: TItem[],
  id: string,
  qtyDelta: number,
  event?: unknown,
  voidMarker?: string,
): TItem | null {
  if (typeof window === "undefined") return null;
  const store =
    loadCatalogStore<TItem, Partial<TItem>>(key) ?? {
      created: [] as TItem[],
      overrides: {} as Record<string, Partial<TItem>>,
      deleted: [] as string[],
    };
  /* A catalog-deleted item can't take a stock delta. The seed const still
     holds the row (delete only appends to `deleted[]`), so without this guard
     a commit/void line still referencing the deleted id would write a phantom
     override + return non-null + push the row to the Supabase mirror — while
     mergeCatalog hides it from every getter reader (it honours `deleted`).
     Treat a deleted id like an unknown one. */
  if (store.deleted.includes(id)) return null;
  /* Base = the operator's created row if any, else the seed row. Never the
     raw seed object we then mutate — we read it, then write a clone-delta. */
  const base =
    store.created.find((c) => c.id === id) ?? seed.find((s) => s.id === id);
  if (!base) return null;
  const current = (store.overrides[id] ?? {}) as Partial<TItem>;
  const merged = { ...base, ...current } as TItem;
  const priorRestores =
    ((merged as unknown as Record<string, unknown>).voidRestores as
      | CatalogVoidRestores
      | undefined) ?? undefined;
  /* IDEMPOTENCY for the void restore, enforced by the WRITER, not just asked
     of the caller. A qty change is a delta, so replaying a void's restore
     moves the same quantity a second time; the mark below says this exact
     document line already had its delta applied to this record. Returning the
     merged record (rather than null) is deliberate — null means "no such
     record", which is a different answer and would make the caller report a
     line as missing when it is in fact already done. */
  if (voidMarker && priorRestores?.[voidMarker] === true) {
    return {
      ...merged,
      events: Array.isArray(merged.events) ? [...merged.events] : merged.events,
    } as TItem;
  }
  const currentQty = typeof merged.qty === "number" ? merged.qty : 0;
  const wantedQty = currentQty + qtyDelta;
  const newQty = Math.max(0, wantedQty);
  /* CLAMPED means the delta does NOT fully fit — a −5 against a stock of 4
     cannot happen, because quantity has a floor of 0.
     A REPLAYABLE delta (one carrying a voidMarker — every void restore and
     roll-back) is then ALL-OR-NOTHING: it writes NOTHING — no quantity, no
     event, no once-only mark — and the record comes back untouched with the
     two read-side flags below.
     It used to write the PARTIAL move (stock to 0, 4 of the 5 taken) and,
     correctly, no mark — so the line stayed claimable and a later Retry ran
     the delta AGAIN, in full, against the restocked record: 9 units gone for
     a 5-unit return (review 2026-07-27). Half-applying a delta whose whole
     point is that it can be replayed is the bug; refusing it outright keeps
     the retry exact. The caller reports the line as not-restored either way,
     names the gap, and holds the document's stock claim open.
     A COMMIT delta carries no marker and is never replayed, so it keeps the
     old floor-at-zero behavior: selling 3 of a component that shows 2 leaves
     0 in stock, which is the truth, rather than refusing to move at all.
     `voidRestoreClamped` / `voidRestoreShortfall` are transient read-side
     flags, never persisted. */
  const clamped = newQty !== wantedQty;
  if (clamped && voidMarker) {
    return {
      ...merged,
      voidRestoreClamped: true,
      voidRestoreShortfall: wantedQty - newQty,
      events: Array.isArray(merged.events) ? [...merged.events] : merged.events,
    } as TItem;
  }
  const newEvents =
    event !== undefined && Array.isArray(merged.events)
      ? [event, ...merged.events]
      : merged.events;
  const nextOverride = { ...current, qty: newQty } as Partial<TItem> & {
    events?: unknown[];
    voidRestores?: CatalogVoidRestores;
  };
  if (event !== undefined) nextOverride.events = newEvents;
  /* Same store write as the qty — there is no window in which the quantity
     moved but the once-only mark did not. (A delta that did not fit returned
     above, having written nothing at all, so it stays repeatable.) */
  const nextRestores: CatalogVoidRestores | undefined = voidMarker
    ? { ...(priorRestores ?? {}), [voidMarker]: true }
    : priorRestores;
  if (nextRestores) nextOverride.voidRestores = nextRestores;
  const persisted = saveCatalogStore(key, {
    created: store.created,
    overrides: { ...store.overrides, [id]: nextOverride as Partial<TItem> },
    deleted: store.deleted,
  });
  /* If the write was dropped (quota/private mode), the qty did NOT actually
     move — return null so the commit/void path doesn't push a phantom delta to
     the Supabase mirror or count a revert that won't survive reload. */
  if (!persisted) return null;
  /* Clone the events array on the way out: when no event was passed `newEvents`
     aliases the seed item's array by reference, and the returned clone feeds
     the Supabase mirror — never hand back a live reference to the seed const. */
  return {
    ...merged,
    qty: newQty,
    ...(nextRestores ? { voidRestores: nextRestores } : {}),
    /* Transient, read-side only — a markerless commit delta that hit the floor
       still says so, even though it did apply as far as it could. */
    ...(clamped ? { voidRestoreClamped: true, voidRestoreShortfall: wantedQty - newQty } : {}),
    events: Array.isArray(newEvents) ? [...newEvents] : newEvents,
  } as TItem;
}
