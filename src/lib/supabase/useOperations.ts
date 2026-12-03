/* Operations hook — fetches policy/persona/station/etc config from
   Supabase with seed fallback. Runs a first-sign-in bootstrap that
   pushes the in-repo seed up so the config tables are populated.

   IMPORTANT bootstrap invariant: the seed `id` is the primary key.
   Personas, routines, flows, notification_rules, ai_capture_rules,
   approval_thresholds, working_calendars all have a `legacy_id`
   column (text, unique) — we upsert with onConflict: "legacy_id" and
   carry the seed's string id verbatim. Stations use `id text primary
   key` directly. Policies are written under a (kind, scope_kind,
   scope_key) shape derived from the seed's structure.

   Cross-section references rely on this invariant. Personas referenced
   by an Inquiry, Stations referenced by a Movement / WO, Routines
   triggered by a Flow — they all carry the seed's string id, so the
   bootstrap MUST preserve it. Generating fresh uuids on bootstrap
   silently breaks those references. */

"use client";

import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/lib/supabase/auth";
import { supabaseConfigured } from "@/lib/supabase/client";
import {
  fetchAll,
  tableHasRows,
  upsertRow,
  subscribeToTable,
} from "@/lib/supabase/operationsRepo";

import { personas as personasSeed } from "@/data/personas";
import { stations as stationsSeed } from "@/data/stations";
import { getNotificationRules } from "@/data/notification-rules";
import { getAiCaptureRules } from "@/data/ai-capture-rules";
import { getApprovalRules } from "@/data/approval-thresholds";
import { getWorkingCalendars } from "@/data/working-calendars";
import { TIER_DEFAULT_POLICIES, ENTITY_TIER_OVERRIDES } from "@/data/trust-tier-policies";
import { ENTITY_MEMO_POLICIES, SYSTEM_FALLBACK_MEMO_POLICY } from "@/data/memo-policies";
import { ENTITY_BUYBACK_POLICIES, SYSTEM_FALLBACK_BUYBACK_POLICY } from "@/data/buy-back-policies";
import { SHIPPING_RULES } from "@/data/shipping-policies";
import { ENTITY_DEFAULT_POLICIES, ITEM_GROUP_POLICIES, SYSTEM_FALLBACK_POLICY } from "@/data/return-policies";
import { hydratePolicyOverrides, resetPolicyOverridesCache } from "@/data/policy-overrides";
import { hydratePricingOverrides, resetPricingOverridesCache, migrateLocalPricingOverrides, markPricingOverridesBackend, markPricingOverridesHydrationFailed } from "@/data/pricing-overrides";
import { hydratePersonas, resetPersonasCache } from "@/data/personas";
import { hydrateStations, resetStationsCache } from "@/data/stations";
import { hydrateNotificationRules, resetNotificationRulesCache } from "@/data/notification-rules";
import { hydrateAiCaptureRules, resetAiCaptureRulesCache } from "@/data/ai-capture-rules";
import { hydrateApprovalRules, resetApprovalRulesCache } from "@/data/approval-thresholds";
import { hydrateWorkingCalendars, resetWorkingCalendarsCache } from "@/data/working-calendars";
import { hydrateIntegrations, resetIntegrationsCache } from "@/data/integrations";
import { hydrateRoles, resetRolesCache, getAllRoles, roleToRowPayload } from "@/data/roles";
import {
  hydrateTeamUsers,
  resetTeamUsersCache,
  migrateLocalTeamUsers,
} from "@/lib/supabase/teamDirectoryRepo";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

export type OperationsData = {
  personas: Row[];
  stations: Row[];
  routines: Row[];
  flows: Row[];
  notificationRules: Row[];
  aiCaptureRules: Row[];
  approvalThresholds: Row[];
  workingCalendars: Row[];
  policies: Row[];
  policyOverrides: Row[];
  pricingOverrides: Row[];
  integrationConnections: Row[];
};

const EMPTY: OperationsData = {
  personas: [],
  stations: [],
  routines: [],
  flows: [],
  notificationRules: [],
  aiCaptureRules: [],
  approvalThresholds: [],
  workingCalendars: [],
  policies: [],
  policyOverrides: [],
  pricingOverrides: [],
  integrationConnections: [],
};

/* ── Seed → Supabase row mappers ───────────────────────────────── */

function personaToRow(p: any): Row {
  return {
    legacy_id: p.id,
    role: p.role ?? null,
    label: p.displayName ?? p.label ?? p.id,
    data: p,
    sort_order: typeof p.sortOrder === "number" ? p.sortOrder : 0,
  };
}

function stationToRow(s: any): Row {
  return {
    id: s.id,
    label: s.label ?? s.id,
    stage: s.stage ?? null,
    entity: typeof s.entity === "string" ? s.entity.toLowerCase() : null,
    reader_id: s.readerId ?? null,
    nfc_reader_id: s.nfcReaderId ?? null,
    scale_id: s.scaleId ?? null,
    gate_flags: s.isGate ? ["gate"] : [],
    external_flags: s.isExternal ? ["external"] : [],
    mode: s.mode ?? "simulated",
    last_seen_at: s.lastSeenAt ?? null,
    data: s,
  };
}

function ruleToRow(table: string, r: any): Row {
  return {
    legacy_id: r.id,
    /* All four config tables share the same flat shape (scope+payload+active). */
    scope: r.scope ?? r.entity ?? null,
    payload: r,
    active: r.active === false ? false : true,
  };
}

/* Compose the canonical policy rows from the in-repo seeds. Each engine
   maps onto rows under `policies` with (kind, scope_kind, scope_key). */
function buildPolicyRows(): Row[] {
  const rows: Row[] = [];
  /* return engine */
  rows.push({ kind: "return", scope_kind: "default", scope_key: "system", payload: SYSTEM_FALLBACK_POLICY, priority: 100, active: true });
  for (const [ent, pol] of Object.entries(ENTITY_DEFAULT_POLICIES)) {
    rows.push({ kind: "return", scope_kind: "entity", scope_key: ent, payload: pol, priority: 80, active: true });
  }
  for (const [group, pol] of Object.entries(ITEM_GROUP_POLICIES)) {
    rows.push({ kind: "return", scope_kind: "item-group", scope_key: group, payload: pol, priority: 60, active: true });
  }
  /* trust-tier engine */
  for (const [tier, pol] of Object.entries(TIER_DEFAULT_POLICIES)) {
    rows.push({ kind: "trust-tier", scope_kind: "tier", scope_key: tier, payload: pol, priority: 100, active: true });
  }
  for (const [ent, byTier] of Object.entries(ENTITY_TIER_OVERRIDES)) {
    for (const [tier, patch] of Object.entries(byTier ?? {})) {
      rows.push({ kind: "trust-tier", scope_kind: "entity-tier", scope_key: `${ent}:${tier}`, payload: patch, priority: 80, active: true });
    }
  }
  /* memo engine */
  rows.push({ kind: "memo", scope_kind: "default", scope_key: "system", payload: SYSTEM_FALLBACK_MEMO_POLICY, priority: 100, active: true });
  for (const [ent, byDir] of Object.entries(ENTITY_MEMO_POLICIES)) {
    for (const [dir, pol] of Object.entries(byDir)) {
      rows.push({ kind: "memo", scope_kind: "entity-direction", scope_key: `${ent}:${dir}`, payload: pol, priority: 80, active: true });
    }
  }
  /* shipping engine */
  for (const rule of SHIPPING_RULES) {
    rows.push({ kind: "shipping", scope_kind: "rule", scope_key: rule.id, payload: rule, priority: rule.priority, active: true });
  }
  /* buy-back engine */
  rows.push({ kind: "buy-back", scope_kind: "default", scope_key: "system", payload: SYSTEM_FALLBACK_BUYBACK_POLICY, priority: 100, active: true });
  for (const [ent, pol] of Object.entries(ENTITY_BUYBACK_POLICIES)) {
    rows.push({ kind: "buy-back", scope_kind: "entity", scope_key: ent, payload: pol, priority: 80, active: true });
  }
  return rows;
}

/* ── Bootstrap effect (one-shot per sign-in if the tables are empty) ── */

async function bootstrapIfEmpty(table: string, seedRows: Row[], onConflict?: string) {
  try {
    /* Head-count probe (no rows transferred) — the old fetchAll-to-count
       downloaded 7 full config tables at every boot just to learn "not
       empty" (2026-07-07 perf audit). The seeding path below only runs on a
       genuinely empty table (first-ever sign-in), where the saved fetch was
       empty anyway. */
    if (await tableHasRows(table as any)) return { table, pushed: 0, kept: 1 };
    for (const row of seedRows) {
      try {
        await upsertRow(table as any, row, onConflict);
      } catch (err) {
        /* Log and continue — single-row failures don't block the rest. */
        console.error(`[useOperations] bootstrap ${table} row failed`, row.id ?? row.legacy_id ?? row, err);
      }
    }
    return { table, pushed: seedRows.length, kept: 0 };
  } catch (err) {
    console.error(`[useOperations] bootstrap ${table} fetch failed`, err);
    return { table, pushed: 0, kept: 0, error: String(err) };
  }
}

async function runFullBootstrap() {
  /* Sequential — parallel bootstrapIfEmpty each fire a fetchAll, which
     overwhelms the 5-connection PostgREST pool at startup. */
  await bootstrapIfEmpty("personas", personasSeed.map(personaToRow), "legacy_id");
  await bootstrapIfEmpty("stations", stationsSeed.map(stationToRow));
  await bootstrapIfEmpty("notification_rules", getNotificationRules().map((r) => ruleToRow("notification_rules", r)), "legacy_id");
  await bootstrapIfEmpty("ai_capture_rules", getAiCaptureRules().map((r) => ruleToRow("ai_capture_rules", r)), "legacy_id");
  await bootstrapIfEmpty("approval_thresholds", getApprovalRules().map((r) => ruleToRow("approval_thresholds", r)), "legacy_id");
  await bootstrapIfEmpty("working_calendars", getWorkingCalendars().map((r) => ruleToRow("working_calendars", r)), "legacy_id");
  /* Policies' unique index is partial (where active = true), so it
     can't back an ON CONFLICT target. The bootstrap only fires on an
     empty table though, so a straight insert is safe — pass undefined
     and operationsRepo will skip the upsert constraint. */
  await bootstrapIfEmpty("policies", buildPolicyRows());
  /* Roles (migration 0057) — without rows in the table, hydrateRoles
     never fires (guarded on rolesRows.length > 0 below) and role
     mutations stay on the per-device localStorage path forever.
     getAllRoles() reads the legacy store at this point (cache not yet
     hydrated), so any pre-live local role edits ride along with the
     seed. A not-yet-applied table just logs inside bootstrapIfEmpty. */
  await bootstrapIfEmpty("roles", getAllRoles().map(roleToRowPayload), "legacy_id");
}

/* One-shot migration of localStorage policy overrides to Supabase. If
   the user has been editing Policies / Trust Tier / etc. before the
   Supabase backing was wired, their edits live in localStorage under
   `sprks.policy-overrides.v1`. We push any unsynced keys up so the
   first live load preserves their work. Idempotent: rows already in
   Supabase are not overwritten. */
async function migrateLocalPolicyOverrides(): Promise<void> {
  if (typeof window === "undefined") return;
  let parsed: Record<string, unknown>;
  try {
    const raw = window.localStorage.getItem("sprks.policy-overrides.v1");
    if (!raw) return;
    const candidate = JSON.parse(raw);
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return;
    parsed = candidate as Record<string, unknown>;
  } catch {
    return;
  }
  const keys = Object.keys(parsed);
  if (keys.length === 0) return;
  let existing: Row[] = [];
  try {
    existing = await fetchAll("policy_overrides");
  } catch (err) {
    console.error("[useOperations] localStorage override migration: fetchAll failed", err);
    return;
  }
  const existingKeys = new Set(existing.map((r: Row) => r.override_key));
  for (const key of keys) {
    if (existingKeys.has(key)) continue;
    const i = key.indexOf(":");
    const policyKind = i === -1 ? key : key.slice(0, i);
    try {
      await upsertRow(
        "policy_overrides",
        { policy_kind: policyKind, override_key: key, patch: parsed[key] },
        "policy_kind,override_key",
      );
    } catch (err) {
      console.error("[useOperations] localStorage override migration failed for", key, err);
    }
  }
}

/* ── Hook ───────────────────────────────────────────────────────── */

export function useOperations(): { data: OperationsData; loading: boolean; source: "seed" | "supabase" } {
  const auth = useAuth();
  const live = supabaseConfigured() && !!auth.session;
  const [data, setData] = useState<OperationsData>(EMPTY);
  const [loading, setLoading] = useState<boolean>(live);
  const [source, setSource] = useState<"seed" | "supabase">(live ? "seed" : "seed");
  const bootstrappedRef = useRef(false);

  /* Tell the pricing-override store WHICH world this session is in, before any
     fetch starts — so a money setting written during the bootstrap window can wait
     for the server instead of silently writing to localStorage and reporting
     success (review gate 2026-07-26). Runs during render on purpose: a card can be
     created before effects flush, and it must not price against a stale default. */
  markPricingOverridesBackend(live);

  useEffect(() => {
    if (!live) {
      setData(EMPTY);
      setLoading(false);
      setSource("seed");
      resetPolicyOverridesCache();
      resetPricingOverridesCache();
      resetPersonasCache();
      resetStationsCache();
      resetNotificationRulesCache();
      resetAiCaptureRulesCache();
      resetApprovalRulesCache();
      resetWorkingCalendarsCache();
      resetIntegrationsCache();
      resetRolesCache();
      resetTeamUsersCache();
      return;
    }
    let cancelled = false;
    setLoading(true);

    const refetch = async () => {
      try {
        /* Roles fetch may fail if the `roles` table isn't applied to
           the live Supabase yet (migration 0043 ships in this commit
           but db:push may not have been run). Catching here keeps the
           rest of the hook working; on table-missing, roles falls back
           to the legacy localStorage store. */
        let rolesRows: Row[] = [];
        try {
          rolesRows = await fetchAll("roles");
        } catch (err) {
          console.warn("[useOperations] roles fetch failed (table may not exist yet); using legacy store", err);
        }

        /* pricing_overrides (migration 0156) — guarded like roles so a not-yet-
           applied table can't break the whole operations fetch. On failure we do
           NOT hydrate, so the pricing-overrides module stays on its localStorage
           fallback instead of being forced into an empty live cache. */
        let pricingOverridesRows: Row[] = [];
        let pricingOverridesOk = false;
        try {
          pricingOverridesRows = await fetchAll("pricing_overrides");
          pricingOverridesOk = true;
        } catch (err) {
          console.warn("[useOperations] pricing_overrides fetch failed (table may not exist yet); using localStorage", err);
        }

        /* team_users (migration 20260707140000) — guarded like roles /
           pricing_overrides above. On failure we do NOT hydrate, so Settings →
           Team keeps running on the localStorage overlay instead of having its
           store replaced with nothing. */
        let teamUserRows: Row[] = [];
        let teamUsersOk = false;
        try {
          teamUserRows = await fetchAll("team_users");
          teamUsersOk = true;
        } catch (err) {
          console.warn("[useOperations] team_users fetch failed (table may not exist yet); using localStorage", err);
        }

        /* Chunked concurrency (4 at a time): strictly-serial paid ~13 network
           round-trips back-to-back — 1-2.5s of pure latency on every boot —
           while a full 13-way Promise.all would exhaust the 5-connection
           PostgREST pool. Chunks of ≤4 stay inside the pool and cut the
           serial latency ~3×. These are tiny config tables; the cost is
           round-trips, not payload. */
        const [personas, stations, routines, flows] = await Promise.all([
          fetchAll("personas"),
          fetchAll("stations"),
          fetchAll("routines"),
          fetchAll("flows"),
        ]);
        const [notificationRules, aiCaptureRules, approvalThresholds, workingCalendars] =
          await Promise.all([
            fetchAll("notification_rules"),
            fetchAll("ai_capture_rules"),
            fetchAll("approval_thresholds"),
            fetchAll("working_calendars"),
          ]);
        const [policies, policyOverrides, integrationConnections] = await Promise.all([
          fetchAll("policies"),
          fetchAll("policy_overrides"),
          fetchAll("integration_connections"),
        ]);
        if (cancelled) return;
        setData({
          personas, stations, routines, flows,
          notificationRules, aiCaptureRules, approvalThresholds, workingCalendars,
          policies, policyOverrides, pricingOverrides: pricingOverridesRows, integrationConnections,
        });
        setLoading(false);
        setSource("supabase");
        /* Push the fetched rows into the synchronous module-level caches
           in each data file so resolvers + hooks across the codebase can
           read live values without going async. Realtime updates re-fetch
           and re-hydrate. */
        hydratePolicyOverrides(policyOverrides);
        /* Settle the pricing-override cache either way. A FAILED fetch has to be
           distinguishable from "still loading", or a money setting written during
           the bootstrap window silently lands in localStorage and is then wiped by
           the hydrate that follows (review gate 2026-07-26). */
        if (pricingOverridesOk) hydratePricingOverrides(pricingOverridesRows);
        else markPricingOverridesHydrationFailed();
        hydratePersonas(personas);
        hydrateStations(stations);
        hydrateNotificationRules(notificationRules);
        hydrateAiCaptureRules(aiCaptureRules);
        hydrateApprovalRules(approvalThresholds);
        hydrateWorkingCalendars(workingCalendars);
        hydrateIntegrations(integrationConnections);
        /* Roles cache is only hydrated when the fetch succeeded —
           otherwise the legacy localStorage store handles it. */
        if (rolesRows.length > 0) hydrateRoles(rolesRows);
        /* Team overlay — hydrate whenever the table is reachable, even
           empty (an empty table after migration IS the truth: no edits
           anywhere yet; pre-live local edits were already pushed up by
           migrateLocalTeamUsers before this first refetch). Also flips
           user mutations into Supabase write-through mode. */
        if (teamUsersOk) hydrateTeamUsers(teamUserRows);
      } catch (err) {
        console.error("[useOperations] fetchAll failed", err);
        if (!cancelled) {
          setLoading(false);
          setSource("seed");
        }
      }
    };

    (async () => {
      if (!bootstrappedRef.current) {
        bootstrappedRef.current = true;
        try {
          await runFullBootstrap();
        } catch (err) {
          console.error("[useOperations] bootstrap failed", err);
        }
        try {
          await migrateLocalPolicyOverrides();
        } catch (err) {
          console.error("[useOperations] localStorage migration failed", err);
        }
        try {
          await migrateLocalPricingOverrides();
        } catch (err) {
          console.error("[useOperations] pricing localStorage migration failed", err);
        }
        try {
          await migrateLocalTeamUsers();
        } catch (err) {
          console.error("[useOperations] team localStorage migration failed", err);
        }
      }
      await refetch();
    })();

    /* Debounce realtime triggers — rapid-fire events from 12 subs collapse
       into one refetch rather than each firing 11 concurrent fetchAll calls.
       10s (was 2s): config tables rarely change by hand, but the worker's
       WhatsApp token refresh rewrites integration_connections continuously —
       at 2s that fired the ALL-tables refetch about every 17 seconds all day
       (25,600 reads in 5 days — 2026-07-07 perf audit). A 10s lag on a
       settings edit is invisible; the follow-up fix (refetch only the changed
       table) is noted in the audit report. */
    let realtimeTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedRefetch = () => {
      if (realtimeTimer) clearTimeout(realtimeTimer);
      realtimeTimer = setTimeout(() => { realtimeTimer = null; void refetch(); }, 10_000);
    };

    const unsubs = (
      [
        "personas", "stations", "routines", "flows",
        "notification_rules", "ai_capture_rules",
        "approval_thresholds", "working_calendars",
        "policies", "policy_overrides", "pricing_overrides", "integration_connections",
        "team_users", "roles",
      ] as const
    ).map((t) => subscribeToTable(t, debouncedRefetch));

    return () => {
      cancelled = true;
      if (realtimeTimer) clearTimeout(realtimeTimer);
      for (const u of unsubs) u();
    };
  }, [live]);

  return { data, loading, source };
}
