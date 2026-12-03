/* ═══ pricing-overrides.ts — persistence for the atelier service price book ═══
   The save/hydrate layer for the price book defined in service-pricing.ts. The
   code holds the Dima-calibrated SEED defaults (BASE_CATALOG / PRICE_PROFILES /
   WORK_TYPES); this module stores only the operator's SPARSE edits on top and
   merges them back over the seeds, so a resolver / UI reads the live value
   without per-consumer plumbing.

   Mirrors src/data/policy-overrides.ts VERBATIM in structure (synchronous
   getters so resolvers stay sync; Supabase `pricing_overrides` table when signed
   in + configured via hydratePricingOverrides(); localStorage fallback otherwise;
   fire-and-forget writes + an EVENT so the UI feels snappy; realtime re-hydrate
   from useOperations). Separate table from policy_overrides on purpose — see
   supabase/migrations/0156_pricing_profiles.sql.

   override_key is namespaced by kind (segment before the first colon):
     • "base:<step>"        — patch over BASE_CATALOG[step]      (Partial<StepRate>)
     • "profile:<id>"       — patch / NEW profile                (Partial<PriceProfile>)
     • "worktype:<id>"      — patch over WORK_TYPES[id]          (billable steps + label)
     • "client:<contactId>" — a contact's profile + work-type + step overrides
   The getEffective* helpers overlay these on the seeds; the UI + quote/WO consume
   them through computeLivePricingQuote(). */

"use client";

import { useEffect, useState } from "react";
import { upsertRow, deleteByKey, fetchAll } from "@/lib/supabase/operationsRepo";
import { supabase, rpcError } from "@/lib/supabase/client";
import { addAuditEntry } from "@/data/audit-log";
import { getCurrentActorInfo } from "@/data/users";
import { round2 } from "@/lib/money/round2";
import {
  BASE_CATALOG,
  PRICE_PROFILES,
  WORK_TYPES,
  STEP_ORDER,
  DEFAULT_PROFILE,
  DEFAULT_WORK_TYPE,
  resolveStep,
  type ProductionStep,
  type StepRate,
  type PriceProfile,
  type WorkType,
  type ClientPriceOverride,
  type StepInput,
  type ServiceQuote,
} from "@/data/service-pricing";

const STORE_KEY = "sprks.pricing-overrides.v1";
const EVENT = "sprks-pricing-overrides-changed";

/* eslint-disable @typescript-eslint/no-explicit-any */
type OverrideStore = Record<string, any>;
const EMPTY_STORE: OverrideStore = {};

/* Populated by useOperations after it fetches `pricing_overrides`; until then we
   fall through to localStorage (legacy behaviour, no Supabase env). */
let liveCache: OverrideStore | null = null;

/* Is the server the authority for this session? `liveCache === null` alone cannot
   answer that — it means BOTH "no Supabase at all" (legacy, localStorage is the
   real store) AND "signed in, but the fetch hasn't landed yet". Treating the second
   as the first is how a money setting gets written to localStorage, reported as
   saved, and then silently replaced when hydration arrives (review gate 2026-07-26).
   These two flags let callers tell the states apart. */
let backendIsAuthority = false;
let hydrationSettled = false;
/* The fetch answered and the answer was NO. Settled alone cannot carry this —
   a failed fetch leaves liveCache null, so every read would fall through to
   localStorage: exactly the stale margin/VAT a money snapshot must never see
   (ship gate 2026-07-27). */
let hydrationFailed = false;

/** Called by useOperations BEFORE it starts fetching, once it knows this session is
    Supabase-backed and signed in — so a write that lands mid-bootstrap can wait or
    fail instead of quietly going local. */
export function markPricingOverridesBackend(isBackend: boolean): void {
  backendIsAuthority = isBackend;
  if (!isBackend) hydrationSettled = true; // legacy mode is settled by definition
}

/** True once the server's rows have ACTUALLY ARRIVED. A definitive fetch
    failure is settled but NOT ready: ready-on-failure would hand money reads
    the localStorage fallback — stale margin/VAT presented as current. Callers
    that gate on this (the intercompany price snapshot) refuse while degraded,
    which is the behaviour a failed fetch earns. */
export function pricingOverridesReady(): boolean {
  return !backendIsAuthority || (hydrationSettled && !hydrationFailed);
}

/** True when the fetch DEFINITIVELY failed (backend mode only). Lets a surface
    say "couldn't load" instead of a forever-"still loading" — the two demand
    different operator action (wait vs reload/report). */
export function pricingOverridesHydrationFailed(): boolean {
  return backendIsAuthority && hydrationFailed;
}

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

/** Same write, but REPORTS whether it actually stored. The swallowing version above
    is right for the price book's optimistic edits; a money setting that claims to be
    saved when quota or private mode refused it is a lie (review gate 2026-07-26). */
function writeLocalStorageOrThrow(next: OverrideStore): void {
  if (typeof window === "undefined") {
    throw new Error("no window — nothing was stored");
  }
  window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(EVENT));
}

function dispatchChange() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(EVENT));
}

function readStore(): OverrideStore {
  if (liveCache) return liveCache;
  return readLocalStorage();
}

/* Called by useOperations after it fetches `pricing_overrides`. Row shape from
   the repo is `{ override_key, policy_kind, patch, ... }`; we key by override_key
   (already carries the kind prefix). */
export function hydratePricingOverrides(
  rows: Array<{ override_key?: string; policy_kind?: string; patch?: unknown }>,
): void {
  const next: OverrideStore = {};
  for (const row of rows) {
    if (!row || typeof row.override_key !== "string") continue;
    next[row.override_key] = row.patch ?? {};
  }
  liveCache = next;
  hydrationSettled = true;
  hydrationFailed = false;
  dispatchChange();
}

/** The fetch finished but FAILED — we are degraded, not still loading. Settled,
    so nothing keeps waiting for an answer that already came; NOT ready, so a
    money read refuses instead of quietly serving the localStorage fallback as
    if it were the server's word. A later successful hydration clears it. */
export function markPricingOverridesHydrationFailed(): void {
  hydrationSettled = true;
  hydrationFailed = true;
  dispatchChange();
}

/* Drop the live cache at sign-out so the next session bootstraps cleanly. */
export function resetPricingOverridesCache(): void {
  liveCache = null;
  hydrationSettled = false;
  hydrationFailed = false;
  dispatchChange();
}

/** Get the override patch for a key (undefined if none). */
export function getPricingOverride<T = unknown>(key: string): Partial<T> | undefined {
  const store = readStore();
  return store[key] as Partial<T> | undefined;
}

/** True when an override is set for this key — drives the "edited" chip. */
export function hasPricingOverride(key: string): boolean {
  return getPricingOverride(key) !== undefined;
}

function pricingKindFromKey(key: string): string {
  const i = key.indexOf(":");
  return i === -1 ? key : key.slice(0, i);
}

/** Set / replace the override for a key. Live mode updates the Map + fires EVENT
    immediately, then upserts to Supabase fire-and-forget; legacy writes to LS. */
export function setPricingOverride<T = unknown>(key: string, value: Partial<T>): void {
  addAuditEntry({
    action: "Edited atelier price book",
    target: pricingKindFromKey(key),
    category: "policy",
    ...getCurrentActorInfo(),
  });
  if (liveCache) {
    liveCache = { ...liveCache, [key]: value };
    dispatchChange();
    void upsertRow(
      "pricing_overrides",
      { policy_kind: pricingKindFromKey(key), override_key: key, patch: value },
      "policy_kind,override_key",
    ).catch((err) => {
      console.error("[pricing-overrides] upsert failed", err);
    });
    return;
  }
  const store = readLocalStorage();
  writeLocalStorage({ ...store, [key]: value });
}

/** Set an override and AWAIT the server's confirmation before the cache changes —
    the variant money settings must use (added 2026-07-26).

    `setPricingOverride` above is deliberately fire-and-forget: the atelier price
    book wants an instant-feeling edit and a failed write there costs a re-type. An
    INTERCOMPANY transfer price is different — a rejected write that still painted
    the new margin on screen is placebo success, and the operator would go on to
    issue invoices believing a rate that was never saved. So here the upsert lands
    first; only then does the cache move and the UI hear about it. On failure the
    cache is untouched and the error is thrown for the caller to show.

    Signed out / no Supabase → localStorage, which cannot half-succeed.

    `value` is MERGED server-side, field by field, into whatever the row
    already holds — never a full replace (adversarial review, 2026-07-27).
    The caller passes ONLY the fields it is actually changing, same as any
    other patch; do not pre-merge `{...current, ...value}` before calling
    this, or two operators editing different fields of the same override at
    nearly the same time can silently clobber one another (whichever
    full-object upsert lands last would overwrite the other's field). The
    merge_pricing_override RPC (void-reversing-entries-adjacent migration,
    2026-07-27) does `patch || excluded.patch` in the database, where
    "what's there right now" is authoritative — not a client snapshot that
    can be stale by the time the write lands. */
export async function setPricingOverrideConfirmed<T = unknown>(
  key: string,
  value: Partial<T>,
  auditAction: string,
): Promise<void> {
  /* Two independent reviews landed on this function the same day and each caught a
     different half; both are kept. The server-side RPC merge (2026-07-27) is the
     right answer to concurrent writers — the database decides what "already there"
     means, not a client snapshot. The hydration gate below is the answer to a write
     that arrives BEFORE the session knows its own saved values. */
  if (backendIsAuthority) {
    /* Signed in with Supabase: the server is the only place this counts. If the
       bootstrap fetch hasn't landed, REFUSE — writing to localStorage here would
       report success and then be wiped by hydration seconds later. */
    if (!hydrationSettled) {
      throw new Error("settings are still loading — try again in a moment");
    }
    const { error } = await supabase().rpc("merge_pricing_override", {
      p_policy_kind: pricingKindFromKey(key),
      p_override_key: key,
      p_patch: value as Record<string, unknown>,
    });
    if (error) throw rpcError(error);
    /* Mirror the server's own merge locally — a full replace here would
       make this tab's OWN screen momentarily forget a field it did not
       just touch, until the next hydrate quietly corrected it. */
    liveCache = { ...(liveCache ?? {}), [key]: { ...(liveCache?.[key] ?? {}), ...value } };
    dispatchChange();
  } else {
    const store = readLocalStorage();
    writeLocalStorageOrThrow({ ...store, [key]: { ...store[key], ...value } });
  }
  addAuditEntry({
    action: auditAction,
    target: pricingKindFromKey(key),
    category: "policy",
    ...getCurrentActorInfo(),
  });
}

/** The confirmed counterpart of `clearPricingOverride` — same reasoning: the row is
    deleted on the server BEFORE the UI claims the default is back. */
export async function clearPricingOverrideConfirmed(
  key: string,
  auditAction: string,
): Promise<void> {
  if (backendIsAuthority) {
    if (!hydrationSettled) {
      throw new Error("settings are still loading — try again in a moment");
    }
    if (liveCache && !(key in liveCache)) return;
    await deleteByKey("pricing_overrides", "override_key", key);
    if (liveCache) {
      const { [key]: _drop, ...rest } = liveCache;
      void _drop;
      liveCache = rest;
    }
    dispatchChange();
  } else {
    const store = readLocalStorage();
    if (!(key in store)) return;
    const { [key]: _drop, ...rest } = store;
    void _drop;
    writeLocalStorageOrThrow(rest);
  }
  addAuditEntry({
    action: auditAction,
    target: pricingKindFromKey(key),
    category: "policy",
    ...getCurrentActorInfo(),
  });
}

/** Remove the override for a key — resolver falls back to the seeded default. */
export function clearPricingOverride(key: string): void {
  addAuditEntry({
    action: "Reset atelier price to default",
    target: pricingKindFromKey(key),
    category: "policy",
    ...getCurrentActorInfo(),
  });
  if (liveCache) {
    if (!(key in liveCache)) return;
    const { [key]: _drop, ...rest } = liveCache;
    void _drop;
    liveCache = rest;
    dispatchChange();
    void deleteByKey("pricing_overrides", "override_key", key).catch((err) => {
      console.error("[pricing-overrides] delete failed", err);
    });
    return;
  }
  const store = readLocalStorage();
  if (!(key in store)) return;
  const { [key]: _drop, ...rest } = store;
  void _drop;
  writeLocalStorage(rest);
}

/** Subscribe to override changes. Returns an unsubscribe fn. */
export function subscribeToPricingOverrides(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

/** React hook — bumps a counter on every override change, for useEffect/useMemo deps. */
export function usePricingOverridesTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeToPricingOverrides(() => setTick((n) => n + 1)), []);
  return tick;
}

/* ─── Effective getters — seed + sparse override, merged ───────────────────── */

const BASE_KEY = (step: ProductionStep) => `base:${step}`;
const PROFILE_KEY = (id: string) => `profile:${id}`;
const WORKTYPE_KEY = (id: string) => `worktype:${id}`;
const CLIENT_KEY = (contactId: string | number) => `client:${contactId}`;

/** Live StepRate for one step — seed shallow-merged with its `base:<step>` patch. */
export function getEffectiveStepRate(step: ProductionStep): StepRate {
  const patch = getPricingOverride<StepRate>(BASE_KEY(step));
  return patch ? { ...BASE_CATALOG[step], ...patch } : BASE_CATALOG[step];
}

/** Full live base catalog (all steps merged). */
export function getEffectiveCatalog(): Record<ProductionStep, StepRate> {
  const out = {} as Record<ProductionStep, StepRate>;
  for (const step of STEP_ORDER) out[step] = getEffectiveStepRate(step);
  return out;
}

/** Live profile by id — seed merged with override, or a fully custom profile
    stored under `profile:<id>`. Falls back to a sane Standard-like default if an
    unknown id has no override (shouldn't happen via the UI). */
export function getEffectiveProfile(id: string): PriceProfile {
  const seed = (PRICE_PROFILES as Record<string, PriceProfile>)[id];
  const patch = getPricingOverride<PriceProfile>(PROFILE_KEY(id));
  if (seed) return patch ? { ...seed, ...patch } : seed;
  /* Custom profile — patch carries the whole object (id/label/multiplier/…). */
  if (patch && typeof patch.multiplier === "number") {
    return { id, label: patch.label ?? id, multiplier: patch.multiplier, targetMarginPct: patch.targetMarginPct ?? 0, stepOverrides: patch.stepOverrides, note: patch.note };
  }
  return { id, label: id, multiplier: 1, targetMarginPct: 0 };
}

/** Every live profile: the three seeds (merged) plus any custom `profile:*` keys. */
export function getEffectiveProfiles(): PriceProfile[] {
  const ids = new Set<string>(Object.keys(PRICE_PROFILES));
  const store = readStore();
  for (const key of Object.keys(store)) {
    if (key.startsWith("profile:")) ids.add(key.slice("profile:".length));
  }
  return Array.from(ids).map(getEffectiveProfile);
}

/** Live work type by id — seed merged with its `worktype:<id>` patch. */
export function getEffectiveWorkType(id: string): WorkType {
  const seed = (WORK_TYPES as Record<string, WorkType>)[id];
  const patch = getPricingOverride<WorkType>(WORKTYPE_KEY(id));
  if (seed) return patch ? { ...seed, ...patch } : seed;
  if (patch && Array.isArray(patch.billableSteps)) {
    return { id, label: patch.label ?? id, billableSteps: patch.billableSteps, note: patch.note };
  }
  return { id, label: id, billableSteps: [...STEP_ORDER] };
}

/** Every live work type (seeds merged + any custom). */
export function getEffectiveWorkTypes(): WorkType[] {
  const ids = new Set<string>(Object.keys(WORK_TYPES));
  const store = readStore();
  for (const key of Object.keys(store)) {
    if (key.startsWith("worktype:")) ids.add(key.slice("worktype:".length));
  }
  return Array.from(ids).map(getEffectiveWorkType);
}

/** A contact's assignment (profile + default work type + per-step overrides),
    or undefined if the contact has never been assigned one. */
export function getEffectiveClientOverride(
  contactId: string | number | null | undefined,
): ClientPriceOverride | undefined {
  if (contactId == null || contactId === "") return undefined;
  const patch = getPricingOverride<ClientPriceOverride>(CLIENT_KEY(contactId));
  return patch && Object.keys(patch).length > 0 ? (patch as ClientPriceOverride) : undefined;
}

/* ─── Live quote — composes the pure kernel resolver over effective values ───
   Mirrors computeServiceQuote() (service-pricing.ts) but reads the live catalog /
   profiles / work types / client assignment instead of the static seeds. The
   pure version stays the canonical seed-only reference for the kernel tests. */
export function computeLivePricingQuote(
  inputs: StepInput[],
  profileId: string = DEFAULT_PROFILE,
  workTypeId: string = DEFAULT_WORK_TYPE,
  contactId?: string | number | null,
): ServiceQuote {
  const clientOverride = getEffectiveClientOverride(contactId);
  const profile = getEffectiveProfile(clientOverride?.profileId ?? profileId);
  const workType = getEffectiveWorkType(clientOverride?.workTypeId ?? workTypeId);
  const catalog = getEffectiveCatalog();
  const lines = inputs.map((i) => resolveStep(i, profile, workType, clientOverride, catalog));
  const billable = lines.filter((l) => l.billable);
  return {
    lines,
    totalEur: round2(billable.reduce((s, l) => s + l.amountEur, 0)),
    anyProvisional: billable.some((l) => l.provisional),
    profile: profile.id,
    workType: workType.id,
  };
}

/* One-shot migration of localStorage pricing overrides to Supabase — called by
   useOperations on first sign-in so pre-Supabase edits aren't lost. Idempotent. */
export async function migrateLocalPricingOverrides(): Promise<void> {
  if (typeof window === "undefined") return;
  let parsed: Record<string, unknown>;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const candidate = JSON.parse(raw);
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return;
    parsed = candidate as Record<string, unknown>;
  } catch {
    return;
  }
  const keys = Object.keys(parsed);
  if (keys.length === 0) return;
  let existing: Array<{ override_key?: string }> = [];
  try {
    existing = await fetchAll("pricing_overrides");
  } catch (err) {
    console.error("[pricing-overrides] localStorage migration: fetchAll failed", err);
    return;
  }
  const existingKeys = new Set(existing.map((r) => r.override_key));
  for (const key of keys) {
    if (existingKeys.has(key)) continue;
    try {
      await upsertRow(
        "pricing_overrides",
        { policy_kind: pricingKindFromKey(key), override_key: key, patch: parsed[key] },
        "policy_kind,override_key",
      );
    } catch (err) {
      console.error("[pricing-overrides] localStorage migration failed for", key, err);
    }
  }
}
