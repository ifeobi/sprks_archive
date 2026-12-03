"use client";

/* ═══ Shared LIVE metal ledger — ONE merged view for every reader ═══

   The Metals screen used to be the only surface that merged the code seed
   with the Supabase rows; Cockpit, OjDashboard, Spotlight and the DraftCard
   nudges computed from the STATIC seed import, so their numbers silently
   diverged from the Metals screen the moment a real transaction landed in
   the DB. This module is the single source both kinds of reader share:

   - `useMetalLedger()`  — React hook; re-renders on live changes (components).
   - `mergedMetalTxns()` — synchronous snapshot for PURE call sites (Spotlight
     answers/insights, DraftCard evaluate). Returns the seed until the first
     fetch lands, then the merged truth; kicks hydration on first use.

   Merge rule mirrors the Metals screen: DB rows override seed rows on id,
   result sorted date-asc (downstream replay order). Realtime + official-mode
   (dual-book) changes re-fetch via the existing repo subscription. */

import { useEffect, useState } from "react";
import { coalesceTrailing } from "@/lib/coalesce";
import {
  ledgerIsLive,
  mergeSeedAndDb,
  metalTransactions,
  subscribeToMetalTxnChanges,
  type MetalTransaction,
} from "@/data/metal-transactions";

/* Once the real book has been opened (an "opening" row exists), a fresh page
   load must NEVER flash the demo seed while the first fetch is in flight —
   real numbers replaced by fiction for two seconds is exactly the lie this
   section exists to kill. The flag only suppresses the seed BEFORE the first
   fetch; the merge itself re-derives live-ness from the rows every time. */
const LIVE_FLAG = "sprks-metals-live";
const bootedLive =
  typeof window !== "undefined" && window.localStorage?.getItem(LIVE_FLAG) === "1";

let liveRows: MetalTransaction[] = [];
let merged: MetalTransaction[] = bootedLive ? [] : metalTransactions;
/* Parallel ALL-BOOKS view — the same merged ledger sourced from the UNSCOPED
   fetch, so it carries both official (blue) and internal (red) rows regardless of
   the live mode. `merged` above stays scoped for DISPLAY; `mergedAllBooks` exists
   only for the reversal integrity guards (already-reversed? / would-go-negative?),
   which must see the whole physical metal pool across both books. */
let allBooksRows: MetalTransaction[] = [];
let mergedAllBooks: MetalTransaction[] = bootedLive ? [] : metalTransactions;
let version = 0;
let started = false;
const listeners = new Set<() => void>();

function rebuild(): void {
  merged = mergeSeedAndDb(metalTransactions, liveRows);
  mergedAllBooks = mergeSeedAndDb(metalTransactions, allBooksRows);
  if (typeof window !== "undefined") {
    try {
      /* Keep the boot flag in sync BOTH ways: set on live so a reload never
         flashes seed; CLEAR when the book is no longer live (an opening was
         removed) so the next boot doesn't flash empty instead. */
      if (ledgerIsLive(liveRows)) window.localStorage?.setItem(LIVE_FLAG, "1");
      else window.localStorage?.removeItem(LIVE_FLAG);
    } catch {
      /* private mode — flag is best-effort, the merge rule alone is correct */
    }
  }
  version++;
  for (const l of listeners) l();
}

async function refresh(): Promise<void> {
  /* KEEP the last good rows on any failure. fetchMetalTxnsFromSupabase returns
     [] for offline/no-config/error — indistinguishable from a genuinely empty
     table — so a transient fetch hiccup would silently snap every reader back
     to the SEED numbers (stock/available/allocations all lie until the next
     successful poll). Call the repo directly and only replace rows on a
     confirmed fetch; a throw leaves the previous merge untouched. */
  try {
    const { supabaseConfigured } = await import("@/lib/supabase/client");
    if (!supabaseConfigured()) return; // seed-only build — nothing to fetch
    const { fetchMetalTransactions, fetchAllMetalTransactions } = await import(
      "@/lib/supabase/metalTransactionsRepo"
    );
    /* Two reads in parallel: the scoped view for DISPLAY (unchanged) and the
       all-books view for the reversal guards. Both only replace on a confirmed
       fetch — a throw leaves the previous merge untouched. */
    const [scoped, all] = await Promise.all([
      fetchMetalTransactions(),
      fetchAllMetalTransactions(),
    ]);
    liveRows = scoped;
    allBooksRows = all;
    rebuild();
  } catch (err) {
    console.warn("[metal-ledger-live] refresh failed — keeping last good rows", err);
  }
}

/* Coalesced + single-flight realtime refresh via the shared helper: a metal
   write burst (a 16-row vault opening) used to fire one whole-table DOUBLE
   refetch per changed row (2026-07-07 perf audit). coalesceTrailing collapses
   a burst to one trailing refresh, guards overlap, AND — via its max-wait —
   keeps refreshing on a cadence during a LONG continuous write stream instead
   of postponing forever (the starvation the review caught). */
const ledgerRefresh = coalesceTrailing(() => refresh(), 1000);

function ensureStarted(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  void refresh();
  subscribeToMetalTxnChanges(() => {
    ledgerRefresh.trigger();
  });
}

/** Merged metal ledger RIGHT NOW — sync, for pure call sites. Seed until the
    first fetch resolves (empty instead, once the real book has been opened);
    never throws. */
export function mergedMetalTxns(): MetalTransaction[] {
  ensureStarted();
  return merged;
}

/** ALL-BOOKS merged ledger RIGHT NOW — sync, unscoped (official + internal).
    For the STOCK-DRAW guards (a sale must not drive the PHYSICAL vault negative)
    that must see the whole cross-book pool, never the blue-scoped display view.
    The sync sibling of useMetalLedgerAllBooks(), mirroring mergedMetalTxns().
    Seed until the first fetch resolves; never throws. NEVER use for display. */
export function mergedMetalTxnsAllBooks(): MetalTransaction[] {
  ensureStarted();
  return mergedAllBooks;
}

/** The PERSISTED rows only (no seed, no session-local) — the opening weigh-in
    computes its deltas against these, because they are what survives the
    seed drop the moment the opening posts. */
export function persistedMetalTxns(): MetalTransaction[] {
  ensureStarted();
  return liveRows;
}

/** Force a re-fetch now (returns when it settles). The vault-check wizard
    calls this right after a confirmed post so the seed drop / new rows reach
    every reader immediately instead of waiting for the realtime echo. */
export async function refreshMetalLedger(): Promise<void> {
  ensureStarted();
  await refresh();
}

/** React view of the merged ledger — components re-render on every change. */
export function useMetalLedger(): MetalTransaction[] {
  ensureStarted();
  const [, setV] = useState(version);
  useEffect(() => {
    const l = () => setV((x) => x + 1);
    listeners.add(l);
    setV(version); // catch a refresh that landed between render and mount
    return () => {
      listeners.delete(l);
    };
  }, []);
  return merged;
}

/** React view of the ALL-BOOKS ledger (both official + internal rows, unscoped) —
    for the reversal integrity guards only, NEVER for display. Re-renders on the
    same change signal as useMetalLedger. Pre-live it equals the seed; once the DB
    fetch lands it is the whole cross-book pool. */
export function useMetalLedgerAllBooks(): MetalTransaction[] {
  ensureStarted();
  const [, setV] = useState(version);
  useEffect(() => {
    const l = () => setV((x) => x + 1);
    listeners.add(l);
    setV(version);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return mergedAllBooks;
}

/** Change counter for MEMO DEPS in components that read `mergedMetalTxns()`
    (or alloy `priceG`) inside a useMemo/pure helper: bumps on every ledger
    change AND on a DMDX spot-price hydration ("sprks-metals-changed"), so a
    memoized metals read can never serve seed/manual numbers after the live
    data landed. Without this dep the memo only recomputes when an unrelated
    dependency happens to change. */
export function useMetalLedgerVersion(): number {
  ensureStarted();
  const [v, setV] = useState(version);
  useEffect(() => {
    const bump = () => setV((x) => x + 1);
    listeners.add(bump);
    window.addEventListener("sprks-metals-changed", bump);
    setV((x) => x + 1); // catch anything that landed between render and mount
    return () => {
      listeners.delete(bump);
      window.removeEventListener("sprks-metals-changed", bump);
    };
  }, []);
  return v;
}
