"use client";

/* ═══ Jewels catalog persistence — React layer ═══
   The pure read / merge / write logic lives in jewels-catalog-store.ts (no
   "use client", so the data-file getters stay universal). This module is the
   React surface the inventory edit screens use:

     • usePersistedCatalog — load the section's created/overrides/deleted on
       mount, save on change, AND (new 2026-06-13) re-hydrate on the
       cross-writer change event. The re-hydrate is what stops the edit
       screen's whole-store save from clobbering a stock delta that a
       committed document wrote straight into localStorage while the screen
       was open (Codex catch).

     • useJewelsCatalogs — a ready-gate + re-render subscription for the
       static-seed consumers, mirroring carats-catalogs.ts's useCaratsCatalogs.

   Bug M12 history: the three inventory sections kept created / overrides /
   deleted in useState only, so OFFLINE edits were lost on reload. This
   persists + (now) live-rehydrates them. */

import { useState, useEffect, useRef } from "react";
import {
  loadCatalogStore,
  saveCatalogStore,
  JEWELS_CATALOGS_EVENT,
  type CatalogStore,
} from "./jewels-catalog-store";

/* Re-export the pure store helpers so existing importers keep one entry point. */
export { loadCatalogStore, saveCatalogStore };
export type { CatalogStore };

/** Persist a section's created/overrides/deleted to localStorage and rehydrate
    on mount (the M12 offline-edit fix). Wire it next to the section's useState
    declarations.

    NOTE (2026-06-13): a cross-writer "live-resync on the change event" was
    tried and removed. It couldn't fix the real clobber — the edit DIALOG holds
    its own `dialogForm` snapshot that the resync never reached, so a whole-
    record save after a concurrent commit still reverts the committed qty — and
    it introduced a race (an external write landing between a local edit's
    setState and its deferred save could swallow the local edit). The static-
    seed CONSUMERS live-update via `useJewelsCatalogs`; the edit screen itself
    reflects a concurrent commit on its next reload, the proven M12 behaviour.
    The remaining dialog-open-during-a-same-item commit clobber is a narrow,
    pre-existing edit-screen concurrency edge — see the build's audit report. */
export function usePersistedCatalog<TItem extends { id: string }, TOverride>(
  key: string,
  created: TItem[],
  setCreated: (v: TItem[]) => void,
  overrides: Record<string, TOverride>,
  setOverrides: (v: Record<string, TOverride>) => void,
  deleted: Set<string>,
  setDeleted: (v: Set<string>) => void,
): void {
  const [hydrated, setHydrated] = useState(false);
  /* The override map as we last loaded/saved it. The save effect ref-compares
     each entry against this to write ONLY what the operator actually changed —
     the edit screen mutates immutably ({...prev,[id]:next}), so an untouched id
     keeps the same object reference and is left alone. */
  const prevOverridesRef = useRef<Record<string, TOverride>>({});
  /* The created[] (id-keyed) and deleted (id set) as we last loaded/saved them —
     the same mount/last-save snapshot role as prevOverridesRef. The save effect
     diffs THIS screen's row adds/removes against these and applies just that diff
     onto the latest store, instead of writing this screen's stale arrays wholesale
     (which would clobber a second catalog-editor tab's concurrent create/delete). */
  const prevCreatedRef = useRef<TItem[]>([]);
  const prevDeletedRef = useRef<Set<string>>(new Set());

  /* Load once on mount (client-only → no hydration mismatch). */
  useEffect(() => {
    const s = loadCatalogStore<TItem, TOverride>(key);
    if (s) {
      setCreated(s.created);
      setOverrides(s.overrides);
      setDeleted(new Set(s.deleted));
      prevOverridesRef.current = s.overrides;
      prevCreatedRef.current = s.created;
      prevDeletedRef.current = new Set(s.deleted);
    }
    setHydrated(true);
    // setters are stable; only re-run if the storage key changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  /* Save on change — gated on `hydrated` so the initial empty render (render
     #1, hydrated=false) is skipped. Writes the operator's diff onto the LATEST
     persisted store, NOT a wholesale mount-time snapshot. All THREE parts merge
     the same way: start from the latest persisted value, then re-apply only what
     THIS screen changed (ref-/membership-compared against the mount/last-save
     snapshot), so a concurrent writer's change on a part this screen didn't touch
     survives:
       • overrides — latest map + the entries the operator added / changed /
         removed. A concurrent commit's stock delta (routed through
         adjustCatalogStock into the SAME map) survives, even on an item that
         already had an override at mount.
       • created — diffed onto latest: this screen's added rows + any row a SECOND
         editor tab created, minus a baseline row a concurrent writer removed (a
         cloud-confirmed twin stays dropped, not resurrected). An edit to a created
         row routes through overrides, so created is append-or-remove only here, and
         rows are emitted in this screen's order so its newest-first list survives a reload.
       • deleted — latest id set + the ids this screen newly deleted / restored.
     This closes the two-tab create/delete clobber (the audit's remaining edge). A
     same-item edit while the dialog is open still wins for that item (the dialog
     writes the whole record) — the documented pre-existing edit-screen edge, see
     the audit. saveCatalogStore's skip-if-identical guard makes the load's own
     re-save a no-op (no redundant broadcast). */
  useEffect(() => {
    if (!hydrated) return;
    const latest = loadCatalogStore<TItem, TOverride>(key);
    /* overrides: latest map + only the per-id entries this screen changed. */
    const prev = prevOverridesRef.current;
    const nextOverrides: Record<string, TOverride> = { ...(latest?.overrides ?? {}) };
    for (const id of Object.keys(overrides)) {
      if (prev[id] !== overrides[id]) nextOverrides[id] = overrides[id]; // operator added or changed
    }
    for (const id of Object.keys(prev)) {
      if (!(id in overrides)) delete nextOverrides[id]; // operator removed an override
    }
    /* created: diffed onto latest the same way overrides is. Emit this screen's rows
       in their on-screen order (so the operator's newest-first rows survive a reload),
       keeping a row only if this screen ADDED it or latest still has it — a baseline
       row a concurrent writer dropped (e.g. a cloud-confirmed twin filtered out of
       this screen's created) stays dropped. Then append rows only a second tab added. */
    const prevCreatedIds = new Set(prevCreatedRef.current.map((c) => c.id));
    const latestCreated = latest?.created ?? [];
    const latestCreatedIds = new Set(latestCreated.map((c) => c.id));
    const nextCreated: TItem[] = [];
    const emittedCreated = new Set<string>();
    for (const row of created) {
      if (!prevCreatedIds.has(row.id) || latestCreatedIds.has(row.id)) {
        nextCreated.push(row); // this screen added it, or latest still has it → keep
        emittedCreated.add(row.id);
      } // else: a baseline row latest dropped — respect the concurrent removal
    }
    for (const row of latestCreated) {
      if (!emittedCreated.has(row.id) && !prevCreatedIds.has(row.id)) nextCreated.push(row); // concurrent add
    }
    /* deleted: latest id set + this screen's new deletions / restorations. */
    const prevDeleted = prevDeletedRef.current;
    const nextDeleted = new Set<string>(latest?.deleted ?? []);
    for (const id of deleted) {
      if (!prevDeleted.has(id)) nextDeleted.add(id); // this screen deleted it
    }
    for (const id of prevDeleted) {
      if (!deleted.has(id)) nextDeleted.delete(id); // this screen restored it
    }
    saveCatalogStore(key, {
      created: nextCreated,
      overrides: nextOverrides,
      deleted: [...nextDeleted],
    });
    prevOverridesRef.current = overrides;
    prevCreatedRef.current = created;
    prevDeletedRef.current = deleted;
  }, [hydrated, key, created, overrides, deleted]);
}

/** Ready-gate + re-render subscription for the static-seed consumers
    (Cockpit cost/count, DraftCard low-stock, OjDashboard OOS, Spotlight
    search, OrderItemDrawer, the findings critical-stock badge). Returns:
      • `ready` — false on the server + first client render (so getMountings() /
        getFindings() callers fall back to the seed and match SSR), true after
        mount. Use it as the gate.
      • `version` — a monotonically increasing token that changes on EVERY
        catalog write. Consumers that read a getter inside a useMemo MUST put
        `version` in the dependency array (NOT `ready`, which is a stable `true`
        after mount and would leave the memo frozen on the first value).
    Re-renders on any catalog change (its own edit OR a committed document's
    stock delta). Mirrors carats-catalogs.ts's useCaratsCatalogs. */
export function useJewelsCatalogs(): { ready: boolean; version: number } {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    setVersion((v) => (v === 0 ? 1 : v)); // mark mounted
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener(JEWELS_CATALOGS_EVENT, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(JEWELS_CATALOGS_EVENT, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);
  return { ready: version > 0, version };
}
