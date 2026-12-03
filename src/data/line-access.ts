/* Per-person, per-WhatsApp-line access.
 *
 * The Desk inbox narrows by ENTITY (User.entityScope). That is too coarse:
 * AA/AJ/HD are brands INSIDE SampleJewelryCo, so anyone scoped to `oj` sees every
 * OJ line. This module adds a finer, LINE-level grant: which WhatsApp lines a
 * teammate may see + operate. A line they're not granted is completely absent
 * for them (no chip, no conversations, no contacts).
 *
 * WHY A RULE, NOT A LIST OF LINE IDS.
 * Lines are born at pairing time (runtime) — there are zero integration_connections
 * in any migration. So a grant cannot reference line ids at seed time. Instead a
 * RESTRICTED operator carries a RULE over STABLE attributes — entity / brand /
 * purpose — plus explicit per-line allow/deny overrides for exceptions. This is
 * the locked "role sets defaults; manual overrides for exceptions" model
 * (channels-users-messaging.md). The rule resolves against whatever lines exist.
 *
 * ENFORCEMENT. This module is the CLIENT resolver (inbox gate, pickers, the
 * management UI). The SERVER mirrors the SAME logic in SQL:
 *   public.operator_can_see_line(credential_id)  — migration 0118
 * used by the worker proxy gate and (when activated) conversations RLS. Keep the
 * two in lockstep, exactly as src/lib/auth/adminOperators.ts mirrors its SQL set.
 *
 * Persistence mirrors src/data/integrations.ts: a live Supabase cache of the
 * `operator_line_access` table (server-readable — the proxy/RLS need it) with a
 * localStorage fallback for signed-out / pre-migration. The static seed below is
 * the same intent the migration seeds into the DB, so the intended defaults show
 * even before the table exists.
 *
 * Build on integration_connections — NOT the dead src/data/seller-lines.ts.
 */

import { useEffect, useState } from "react";
import { fetchAll, upsertRow } from "@/lib/supabase/operationsRepo";
import { effectiveBrand, type IntegrationConnection } from "@/data/integrations";
import type { ChannelPurpose } from "@/data/channel-purposes";

export type LineAccessMode = "all" | "restricted";

/** One operator's line-access policy.
 *  - mode 'all' (or no rule)  → every line in their entityScope (today's behavior).
 *  - mode 'restricted'        → a line is visible iff it is explicitly allowed,
 *    OR (not explicitly denied AND it matches one of the entity / brand / purpose
 *    rule sets). */
export type LineAccessRule = {
  operatorId: string;
  mode: LineAccessMode;
  /** Legal entity ids (br/oj/gd) a restricted operator may reach. */
  entities: string[];
  /** OJ brand tags (AA/AJ/HD) — matches a line via effectiveBrand. */
  brands: string[];
  /** Line purposes (atelier/sales/…) — matches if the line's purposes overlap. */
  purposes: ChannelPurpose[];
  /** Explicit per-line GRANT (wins over a rule miss). connection ids. */
  allowIds: string[];
  /** Explicit per-line REVOKE (wins over a rule hit). connection ids. */
  denyIds: string[];
};

/* ── Seed: Ben's intended initial access. Mirrors migration 0118's INSERTs.
   Operators NOT listed have no rule → mode 'all' → all lines in their
   entityScope (preserves every other roster member's current access). ── */
export const LINE_ACCESS_SEED: Readonly<Record<string, LineAccessRule>> = {
  // Laurent — SampleRetailCo line(s) + the AJ-branded OJ line(s) only (not the rest of OJ).
  "u-laurent": {
    operatorId: "u-laurent",
    mode: "restricted",
    entities: ["gd"],
    brands: ["AJ"],
    purposes: [],
    allowIds: [],
    denyIds: [],
  },
  // Dima — the atelier line only.
  "u-dima": {
    operatorId: "u-dima",
    mode: "restricted",
    entities: [],
    brands: [],
    purposes: ["atelier"],
    allowIds: [],
    denyIds: [],
  },
  // Mira — the atelier line only.
  "u-mira": {
    operatorId: "u-mira",
    mode: "restricted",
    entities: [],
    brands: [],
    purposes: ["atelier"],
    allowIds: [],
    denyIds: [],
  },
};

export function emptyRule(operatorId: string): LineAccessRule {
  return {
    operatorId,
    mode: "all",
    entities: [],
    brands: [],
    purposes: [],
    allowIds: [],
    denyIds: [],
  };
}

/* ─────────────────────────── pure resolvers ─────────────────────────── */

type LineConn = Pick<
  IntegrationConnection,
  "id" | "catalogId" | "entityId" | "brand" | "purposes"
>;

/** Does a RULE grant access to one line? Pure, no admin handling (callers fold
 *  admin in via userMayAccessLine). A null / 'all' rule grants everything. */
export function mayAccessLine(
  rule: LineAccessRule | undefined,
  conn: LineConn,
): boolean {
  if (!rule || rule.mode === "all") return true;
  if (rule.allowIds.includes(conn.id)) return true;
  if (rule.denyIds.includes(conn.id)) return false;
  if (conn.entityId && rule.entities.includes(conn.entityId)) return true;
  const brand = effectiveBrand(conn);
  if (brand && rule.brands.includes(brand)) return true;
  const purposes = conn.purposes ?? [];
  if (purposes.some((p) => rule.purposes.includes(p))) return true;
  return false;
}

/** The set of WhatsApp connection ids a RULE grants, from a candidate list.
 *  Returns undefined when unconstrained (no rule / mode 'all') — mirrors
 *  inboxAllowedEntities' `undefined = see everything` convention so the inbox
 *  plumbing treats it identically. An empty array means "granted nothing"
 *  (fail-closed), distinct from undefined. */
export function accessibleLineIds(
  rule: LineAccessRule | undefined,
  conns: IntegrationConnection[],
): string[] | undefined {
  if (!rule || rule.mode === "all") return undefined;
  return conns
    .filter((c) => c.catalogId === "whatsapp" && mayAccessLine(rule, c))
    .map((c) => c.id);
}

/* ── admin-aware wrappers (super-admin / admin always unconstrained, matching
   the worker proxy's ADMIN_OPERATOR_IDS bypass) ── */

type LineAccessActor = { id: string; accessTier?: string } | undefined;

export function isUnconstrainedActor(user: LineAccessActor): boolean {
  return user?.accessTier === "super-admin" || user?.accessTier === "admin";
}

/** Whole-user gate: admins → always true; pre-auth (no user) → true (never
 *  black out the inbox before the operator resolves); else apply the rule. */
export function userMayAccessLine(
  user: LineAccessActor,
  rule: LineAccessRule | undefined,
  conn: LineConn,
): boolean {
  if (!user || isUnconstrainedActor(user)) return true;
  return mayAccessLine(rule, conn);
}

/** Whole-user accessible id set for the inbox query. undefined = no narrowing
 *  (admins / pre-auth / mode 'all'); a string[] (possibly empty) = the only
 *  WhatsApp lines this user may load. */
export function userAccessibleLineIds(
  user: LineAccessActor,
  rule: LineAccessRule | undefined,
  conns: IntegrationConnection[],
): string[] | undefined {
  if (!user || isUnconstrainedActor(user)) return undefined;
  return accessibleLineIds(rule, conns);
}

/** CLIENT mirror of the SQL public.operator_can_see_line() (migration 0118 + the
 *  0176 voice carve-out): does the WhatsApp-line grant HIDE this conversation from
 *  the current operator? The grant governs ONLY WhatsApp lines. A thread on any
 *  OTHER channel carries its own line id (a call's conn-voice-<ext>, migration
 *  0176; an email mailbox) yet is governed by ENTITY scope, never the WhatsApp
 *  grant — so it is EXEMPT here.
 *
 *  We key off the CONNECTION's catalog (resolved from connectionId), exactly like
 *  operator_can_see_line keys off integration_connections.catalog_id — NOT off the
 *  conversation's primaryChannel, which can be stale on a reused / cross-channel
 *  thread (a voice-first thread later re-stamped to a WhatsApp line would keep
 *  primaryChannel "voice"). Trusting catalog closes that hole.
 *
 *  Returns false (never hides) for admins / unconstrained (undefined allow-set)
 *  and for an unstamped null-line thread. A line that is CONFIRMED non-WhatsApp is
 *  exempt; a WhatsApp line — or an unknown/not-yet-hydrated line — falls through to
 *  the membership check (fail-closed: an ungranted / unknown line stays hidden). */
export function lineGateHidesConversation(
  allowedLineIds: readonly string[] | undefined,
  conv: { connectionId?: string | null },
  connections: ReadonlyArray<{ id: string; catalogId?: string | null }>,
): boolean {
  if (!allowedLineIds) return false; // admins / pre-auth / mode 'all' — no narrowing
  const cid = conv.connectionId;
  if (!cid) return false; // unstamped / legacy null-line thread passes
  const conn = connections.find((c) => c.id === cid);
  if (conn && conn.catalogId !== "whatsapp") return false; // voice / email / chat — entity scope governs
  return !allowedLineIds.includes(cid); // WhatsApp (or unknown) line — must be granted
}

/* ─────────────────────── store (Supabase + localStorage) ─────────────────── */

const STORE_KEY = "sprks.line-access.v1";
const EVENT = "sprks-line-access-changed";
const TABLE = "operator_line_access";

/* Live Supabase cache (mirrors integrations.ts). Populated lazily from the
   operator_line_access table; null until the first fetch resolves. On a DB
   without the table yet (pre-migration) the fetch errors and we degrade to
   localStorage + the static seed. */
let liveCache: Map<string, LineAccessRule> | null = null;
let hydrateInFlight = false;

function rowToRule(row: Record<string, unknown>): LineAccessRule {
  const asArr = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => String(x)) : [];
  return {
    operatorId: String(row.operator_id ?? ""),
    mode: row.mode === "restricted" ? "restricted" : "all",
    entities: asArr(row.entities),
    brands: asArr(row.brands),
    purposes: asArr(row.purposes) as ChannelPurpose[],
    allowIds: asArr(row.allow_ids),
    denyIds: asArr(row.deny_ids),
  };
}

function ruleToRow(r: LineAccessRule): Record<string, unknown> {
  return {
    operator_id: r.operatorId,
    mode: r.mode,
    entities: r.entities,
    brands: r.brands,
    purposes: r.purposes,
    allow_ids: r.allowIds,
    deny_ids: r.denyIds,
    updated_at: new Date().toISOString(),
  };
}

function dispatchChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

function ensureHydrated(): void {
  if (liveCache !== null || hydrateInFlight) return;
  hydrateInFlight = true;
  void fetchAll(TABLE)
    .then((rows) => {
      const map = new Map<string, LineAccessRule>();
      for (const row of rows as Array<Record<string, unknown>>) {
        if (row && typeof row.operator_id === "string") {
          map.set(String(row.operator_id), rowToRule(row));
        }
      }
      liveCache = map;
      persistOverrides(map);
      dispatchChange();
    })
    .catch(() => {
      /* table missing (pre-migration) or offline — stay on localStorage + seed */
    })
    .finally(() => {
      hydrateInFlight = false;
    });
}

/** Operator → override rule map, from the live cache when hydrated, else
 *  localStorage. Does NOT include the static seed (that's the fallback in
 *  getLineRule). */
function readOverrides(): Record<string, LineAccessRule> {
  if (liveCache) {
    const out: Record<string, LineAccessRule> = {};
    for (const [k, v] of liveCache) out[k] = v;
    return out;
  }
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { overrides?: Record<string, LineAccessRule> };
    return parsed?.overrides ?? {};
  } catch {
    return {};
  }
}

/* Mirror the authoritative rules to localStorage so they're available
   SYNCHRONOUSLY on the next cold load — before ensureHydrated's async fetch
   resolves. Without it a restricted operator whose rule lives only in the DB
   (not the static seed) briefly loads EVERY line on a fresh page load, because
   getLineRule falls through to `undefined` (= unconstrained) until the fetch
   lands. With it, returning devices start restricted from first paint; the
   static seed covers the rest, and server RLS (0118/0120) is the ultimate
   backstop for the first-ever load on a brand-new device. */
function persistOverrides(map: Map<string, LineAccessRule>): void {
  if (typeof window === "undefined") return;
  try {
    const overrides: Record<string, LineAccessRule> = {};
    for (const [k, v] of map) overrides[k] = v;
    window.localStorage.setItem(STORE_KEY, JSON.stringify({ overrides }));
  } catch {
    /* swallow quota / private-mode failures */
  }
}

async function writeOverride(rule: LineAccessRule): Promise<void> {
  // Live: write to Supabase FIRST, reflect locally only on success — so the UI
  // never reports a saved restriction the server actually rejected (RLS today
  // only lets u-ben write operator_line_access; an offline / RLS-denied write
  // must surface, not silently no-op). Throws on failure for the caller to catch.
  if (liveCache) {
    await upsertRow(TABLE, ruleToRow(rule), "operator_id");
    liveCache.set(rule.operatorId, rule);
    persistOverrides(liveCache);
    dispatchChange();
    return;
  }
  // Signed-out / pre-migration fallback: localStorage (no server to reject).
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { overrides?: Record<string, LineAccessRule> }) : {};
    const overrides = { ...(parsed.overrides ?? {}), [rule.operatorId]: rule };
    window.localStorage.setItem(STORE_KEY, JSON.stringify({ overrides }));
    dispatchChange();
  } catch {
    /* swallow quota / private-mode failures */
  }
}

/** The effective rule for an operator: explicit override first, else the static
 *  seed, else undefined (= unconstrained, mode 'all'). */
export function getLineRule(operatorId: string): LineAccessRule | undefined {
  const ov = readOverrides()[operatorId];
  if (ov) return ov;
  return LINE_ACCESS_SEED[operatorId];
}

/** Set (or replace) an operator's rule. To unrestrict, pass mode 'all'
 *  (we never delete — an explicit 'all' row is the clean "no restriction"
 *  state and keeps the server table authoritative). */
export function setLineRule(rule: LineAccessRule): Promise<void> {
  return writeOverride(rule);
}

/* ─────────────────────────────── hooks ──────────────────────────────── */

/** Reactive single-operator rule. Re-reads on store change + storage events. */
export function useLineRule(operatorId: string | undefined): LineAccessRule | undefined {
  const [, force] = useState(0);
  useEffect(() => {
    ensureHydrated();
    const sync = () => force((n) => n + 1);
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return operatorId ? getLineRule(operatorId) : undefined;
}

/** Reactive map of every operator that carries a rule (seed ∪ overrides) —
 *  for a management overview. */
export function useAllLineRules(): Record<string, LineAccessRule> {
  const [rules, setRules] = useState<Record<string, LineAccessRule>>({});
  useEffect(() => {
    ensureHydrated();
    const sync = () =>
      setRules({ ...LINE_ACCESS_SEED, ...readOverrides() });
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return rules;
}
