/* Shared persistence layer for policy overrides across the seven
   Settings → Policies tabs. Public API preserved verbatim from
   the v1 (localStorage) backing: synchronous getPolicyOverride() so
   the resolvers across the codebase (return / trust-tier / memo /
   service-rate / shipping / fraud / buy-back) stay sync.

   Backing 2026-05-15: Supabase `policy_overrides` table when signed
   in + configured (via hydratePolicyOverrides()); localStorage as a
   legacy fallback when not configured. Mutations in live mode update
   the in-memory Map immediately AND fire the EVENT so the UI feels
   snappy; the Supabase write is fire-and-forget. Realtime updates
   from other tabs / devices flow back through useOperations →
   hydratePolicyOverrides() and dispatch the EVENT again so subscribers
   re-read.

   Override keys are namespaced by policy kind. Examples:
     • "return:entity:br"              — overrides the BR Return defaults
     • "return:item-group:watch"       — overrides the Watch group policy
     • "trust-tier:tier:vip"           — overrides the VIP tier baseline
     • "trust-tier:entity-on:gd:vip"   — overrides GD's VIP override
     • "memo:entity-direction:oj:in"   — overrides OJ memo CI in
     • "service-rate:entity:oj:resize" — overrides OJ Resize rate
     • "shipping:rule:br-intl-high-value" — patches a shipping rule
     • "fraud:rule:tier1-very-high"    — patches a fraud rule
     • "buy-back:entity:br"            — overrides BR Buy-back defaults

   Resolvers in each policy file consult getPolicyOverride() before
   returning their baseline, so an edited value flows through every
   consumer (inquiry detail banner / doc detail banner / Cockpit tile)
   without any per-consumer plumbing. */

import { useEffect, useState } from "react";
import { upsertRow, deleteByKey } from "@/lib/supabase/operationsRepo";
import { addAuditEntry } from "@/data/audit-log";
import { getCurrentActorInfo } from "@/data/users";

/* Human-readable policy-kind labels for the audit log target. */
const POLICY_KIND_LABEL: Record<string, string> = {
  "return-policies": "Return policy",
  "trust-tier": "Trust tier policy",
  "memo-policies": "Memo policy",
  "service-rate-cards": "Service rate card",
  "shipping-policies": "Shipping policy",
  "fraud-rules": "Fraud rule",
  "buy-back": "Buy-back policy",
};

const STORE_KEY = "sprks.policy-overrides.v1";
const EVENT = "sprks-policy-overrides-changed";

/* eslint-disable @typescript-eslint/no-explicit-any */
type OverrideStore = Record<string, any>;
const EMPTY_STORE: OverrideStore = {};

/* When the Operations hook hydrates from Supabase, it calls
   hydratePolicyOverrides(rows) which sets liveCache to a populated
   object. Reads + writes route through Supabase from that point on.
   Until then we fall through to localStorage (legacy behaviour). */
let liveCache: OverrideStore | null = null;

function readLocalStorage(): OverrideStore {
  if (typeof window === "undefined") return EMPTY_STORE;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY_STORE;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as OverrideStore;
    }
    return EMPTY_STORE;
  } catch {
    return EMPTY_STORE;
  }
}

function writeLocalStorage(next: OverrideStore) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode / quota — swallow and keep UI alive */
  }
}

function dispatchChange() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(EVENT));
}

function readStore(): OverrideStore {
  if (liveCache) return liveCache;
  return readLocalStorage();
}

/* Called by useOperations after it fetches `policy_overrides`. The
   shape of each row from the repo is `{ policy_kind, override_key,
   patch, ... }`. We key the Map by override_key (which already carries
   the kind prefix). */
export function hydratePolicyOverrides(
  rows: Array<{ override_key?: string; policy_kind?: string; patch?: unknown }>,
): void {
  const next: OverrideStore = {};
  for (const row of rows) {
    if (!row || typeof row.override_key !== "string") continue;
    next[row.override_key] = row.patch ?? {};
  }
  liveCache = next;
  dispatchChange();
}

/* Used at sign-out: drop the live cache so the next session bootstraps
   cleanly. The Map stays in memory across HMR otherwise. */
export function resetPolicyOverridesCache(): void {
  liveCache = null;
  dispatchChange();
}

/** Get the override patch for a key (undefined if none). Resolvers
    spread the result into their baseline: `{ ...baseline, ...override }`. */
export function getPolicyOverride<T = unknown>(key: string): Partial<T> | undefined {
  const store = readStore();
  return store[key] as Partial<T> | undefined;
}

/** True when ANY override is set for this key. Drives the "modified"
    indicator on cards in the Policy tabs. */
export function hasPolicyOverride(key: string): boolean {
  return getPolicyOverride(key) !== undefined;
}

function policyKindFromKey(key: string): string {
  /* override_key is `<kind>:<rest>` — kind is always the first segment.
     Both 'trust-tier' and 'buy-back' contain hyphens but no colons. */
  const i = key.indexOf(":");
  return i === -1 ? key : key.slice(0, i);
}

/** Set / replace the override for a key. In live mode the local Map
    updates immediately + fires EVENT, then a Supabase upsert runs
    fire-and-forget. In legacy mode this writes to localStorage. */
export function setPolicyOverride<T = unknown>(key: string, value: Partial<T>): void {
  const kind = policyKindFromKey(key);
  addAuditEntry({
    action: "Edited policy",
    target: POLICY_KIND_LABEL[kind] ?? kind,
    category: "policy",
    ...getCurrentActorInfo(),
  });
  if (liveCache) {
    liveCache = { ...liveCache, [key]: value };
    dispatchChange();
    void upsertRow(
      "policy_overrides",
      { policy_kind: policyKindFromKey(key), override_key: key, patch: value },
      "policy_kind,override_key",
    ).catch((err) => {
      console.error("[policy-overrides] upsert failed", err);
    });
    return;
  }
  const store = readLocalStorage();
  writeLocalStorage({ ...store, [key]: value });
}

/** Remove the override for a key — resolver falls back to the seeded
    spec default. In live mode the Supabase row is deleted by override_key. */
export function clearPolicyOverride(key: string): void {
  const kind = policyKindFromKey(key);
  addAuditEntry({
    action: "Reset policy to default",
    target: POLICY_KIND_LABEL[kind] ?? kind,
    category: "policy",
    ...getCurrentActorInfo(),
  });
  if (liveCache) {
    if (!(key in liveCache)) return;
    const { [key]: _drop, ...rest } = liveCache;
    void _drop;
    liveCache = rest;
    dispatchChange();
    void deleteByKey("policy_overrides", "override_key", key).catch((err) => {
      console.error("[policy-overrides] delete failed", err);
    });
    return;
  }
  const store = readLocalStorage();
  if (!(key in store)) return;
  const { [key]: _drop, ...rest } = store;
  void _drop;
  writeLocalStorage(rest);
}

/** Bulk reset — used by the Data & reset tab. */
export function clearAllPolicyOverrides(): void {
  if (liveCache) {
    const keys = Object.keys(liveCache);
    liveCache = {};
    dispatchChange();
    /* Fire-and-forget per-row deletes. The single delete-where-true
       statement would be cleaner but the repo helper takes column +
       value pairs; iterating keeps the API surface minimal. */
    for (const key of keys) {
      void deleteByKey("policy_overrides", "override_key", key).catch((err) => {
        console.error("[policy-overrides] bulk delete failed", err);
      });
    }
    return;
  }
  writeLocalStorage(EMPTY_STORE);
}

/** Subscribe to override changes. Returns an unsubscribe fn. */
export function subscribeToPolicyOverrides(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

/** React hook — returns a counter that bumps every time an override
    changes. Components use it as a useEffect / useMemo dep to re-read
    overrides from the store. */
export function usePolicyOverridesTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeToPolicyOverrides(() => setTick((n) => n + 1)), []);
  return tick;
}
