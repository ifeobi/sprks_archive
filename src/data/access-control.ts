/* Whole-app access & visibility — the CLIENT resolver.
 *
 * Generalizes src/data/line-access.ts (per-WhatsApp-line access) into the
 * three-layer "who sees what" model that spans Inbox, Contacts, Inquiries and
 * Documents (brief: src/docs/briefs/access-visibility-model.md, LOCKED 2026-06-16).
 *
 * THREE LAYERS, AND-composed — a person sees a record iff it passes all three:
 *   A · SCOPE      — entity / brand / purpose (the hard floor; same rule shape as
 *                    line-access). For CONTACTS this is entity-only (contacts carry
 *                    ents[] but no brand/purpose field) — brand/purpose narrowing
 *                    is enforced on Documents/Inquiries in a later slice.
 *   B · OWNERSHIP  — the per-record owner stamp (contacts gain owners[]). A
 *                    restricted person sees an OWNED record only if they own it; an
 *                    UNOWNED record falls back to scope (never hidden — decisions
 *                    #3/#7).
 *   C · CAPABILITY — sales-vs-purchase, cost mode, see-vs-act. CARRIED on the rule
 *                    here; ENFORCED on Documents/Inquiries in a later slice.
 *
 * ENFORCEMENT. This module is the CLIENT resolver (the Contacts list filter, the
 * management UI). The SERVER mirrors the SAME logic in SQL —
 *   public.operator_can_see_contact(owners, ents)  — migration 0124
 * used by the contacts RLS policy. Keep the two in LOCKSTEP, exactly as
 * src/data/line-access.ts mirrors public.operator_can_see_line, and
 * src/lib/auth/adminOperators.ts mirrors its SQL admin set.
 *
 * Persistence mirrors line-access.ts: a live Supabase cache of the
 * `operator_access` table (server-readable — the RLS policy needs it) with a
 * localStorage fallback for signed-out / pre-migration. The static seed below is
 * the same intent migration 0124 seeds into the DB, so the intended defaults show
 * even before the table is reachable.
 */

import { useEffect, useState } from "react";
import { fetchAll, upsertRow } from "@/lib/supabase/operationsRepo";
import { supabaseConfigured } from "@/lib/supabase/client";
import { isUnconstrainedActor } from "@/data/line-access";

export type ScopeMode = "all" | "restricted";
export type OwnershipMode = "all-in-scope" | "my-records-only" | "assigned-subset";
/** Cost visibility — locked 3-mode model (decision #6). `none` = sales only, no
 *  cost; `company-markup` = a PROTECTED cost (true cost + a company markup — a
 *  working floor that hides the real buy price + true margin); `full` = true
 *  buying price + margin. Carried here; masking is applied on Documents later. */
export type CostMode = "none" | "company-markup" | "full";

/** One operator's whole-app access record. Mirrors public.operator_access.
 *  - scopeMode 'all' (or no rule) → every record in their entity scope (today's
 *    behavior). 'restricted' → only records matching the entity/brand/purpose rule.
 *  - ownershipMode layers on top of scope (Layer B).
 *  - the capability fields (Layer C) are carried for the Documents/Inquiries
 *    slices — they do NOT affect contact visibility. */
export type OperatorAccessRule = {
  operatorId: string;
  /* Layer A — scope */
  scopeMode: ScopeMode;
  /** Legal entity ids (br/oj/gd) a restricted operator may reach. */
  entities: string[];
  /** OJ brand tags (AA/AJ/HD) — used on Documents/Inquiries (contacts carry no brand). */
  brands: string[];
  /** Record purposes (atelier/sales/…) — used on Documents/Inquiries. */
  purposes: string[];
  /** Explicit per-record GRANT (wins over a rule miss). */
  allowIds: string[];
  /** Explicit per-record REVOKE (wins over a rule hit). */
  denyIds: string[];
  /* Layer B — ownership */
  ownershipMode: OwnershipMode;
  /* Layer C — capability (carried; enforced on docs/inquiries later) */
  salesAccess: boolean;
  purchaseAccess: boolean;
  costMode: CostMode;
  /** see-vs-act: false = read-only (can view, can't reply/edit/send/release). */
  canAct: boolean;
};

/* ── Seed: Ben's intended initial access. Mirrors migration 0124's INSERTs.
   Operators NOT listed have no rule → unconstrained (all-in-scope, full
   capability) → today's behavior preserved for every other roster member. ── */
export const OPERATOR_ACCESS_SEED: Readonly<Record<string, OperatorAccessRule>> = {
  // Laurent — SampleRetailCo + the AJ-branded OJ work. Sees everything in his scope.
  "u-laurent": {
    operatorId: "u-laurent",
    scopeMode: "restricted",
    entities: ["oj", "gd"],
    brands: ["AJ"],
    purposes: [],
    allowIds: [],
    denyIds: [],
    ownershipMode: "all-in-scope",
    salesAccess: true,
    purchaseAccess: true,
    costMode: "full",
    canAct: true,
  },
  // Dima — atelier manager. Sees all OJ/atelier; delegation power is the later UI.
  "u-dima": {
    operatorId: "u-dima",
    scopeMode: "restricted",
    entities: ["oj"],
    brands: [],
    purposes: ["atelier"],
    allowIds: [],
    denyIds: [],
    ownershipMode: "all-in-scope",
    salesAccess: true,
    purchaseAccess: true,
    costMode: "full",
    canAct: true,
  },
  // Mira — atelier. Sees the subset Dima assigns her (+ unowned-in-scope fallback).
  "u-mira": {
    operatorId: "u-mira",
    scopeMode: "restricted",
    entities: ["oj"],
    brands: [],
    purposes: ["atelier"],
    allowIds: [],
    denyIds: [],
    ownershipMode: "assigned-subset",
    salesAccess: true,
    purchaseAccess: true,
    costMode: "full",
    canAct: true,
  },
  // Alexandra — BR seller. Only HER clients; sales side only; protected cost.
  "u-alexandra": {
    operatorId: "u-alexandra",
    scopeMode: "restricted",
    entities: ["br"],
    brands: [],
    purposes: [],
    allowIds: [],
    denyIds: [],
    ownershipMode: "my-records-only",
    salesAccess: true,
    purchaseAccess: false,
    costMode: "company-markup",
    canAct: true,
  },
};

/** The unconstrained default rule — scope 'all', all-in-scope, full capability.
 *  Equivalent to having no rule at all; handy for editor "reset to open". */
export function emptyAccessRule(operatorId: string): OperatorAccessRule {
  return {
    operatorId,
    scopeMode: "all",
    entities: [],
    brands: [],
    purposes: [],
    allowIds: [],
    denyIds: [],
    ownershipMode: "all-in-scope",
    salesAccess: true,
    purchaseAccess: true,
    costMode: "full",
    canAct: true,
  };
}

/* ─────────────────────────── pure resolvers ─────────────────────────── */

/** The access-relevant shape of a contact (or any owned, entity-scoped record). */
export type AccessRecord = {
  /** operator ids that own this record (co-owners). Empty/undefined = unowned. */
  owners?: string[] | null;
  /** legal-entity ids the record belongs to. Empty/undefined = unscoped. */
  ents?: string[] | null;
};

/** Does a RULE grant SCOPE (Layer A, entity) to a record? Pure; no admin
 *  handling (callers fold admin in via the user* wrappers). A null / 'all' rule
 *  is always in scope. An unscoped record (no ents) is never out of scope
 *  (decision #3 — never hidden). */
export function inEntityScope(
  rule: OperatorAccessRule | undefined,
  record: AccessRecord,
): boolean {
  if (!rule || rule.scopeMode === "all") return true;
  const ents = record.ents ?? [];
  if (ents.length === 0) return true; // unscoped record — never hidden
  return ents.some((e) => rule.entities.includes(legalEntityOf(e)));
}

/** Does a RULE grant VISIBILITY (Layer A + B) of a contact-like record? Pure,
 *  no admin handling. Mirrors public.operator_can_see_contact exactly:
 *  scope first, then ownership — where an UNOWNED record in scope is visible to
 *  everyone (scope fallback), and an OWNED record requires membership under the
 *  restricted ownership modes. my-records-only and assigned-subset share this
 *  read predicate (they differ only in who may assign owners). */
export function mayAccessContact(
  rule: OperatorAccessRule | undefined,
  record: AccessRecord,
): boolean {
  if (!rule) return true;
  if (!inEntityScope(rule, record)) return false;
  if (rule.ownershipMode === "all-in-scope") return true;
  const owners = record.owners ?? [];
  if (owners.length === 0) return true; // unowned → scope fallback → visible
  return owners.includes(rule.operatorId);
}

/* ── admin-aware wrappers (super-admin / admin always unconstrained, matching
   the server's u-ben bypass and the line resolver's pattern) ── */

type AccessActor = { id: string; accessTier?: string } | undefined;

/** Whole-user gate for one contact: admins → always true; pre-auth (no user) →
 *  true (never black out the list before the operator resolves); else apply the
 *  rule. Mirrors line-access.ts userMayAccessLine. */
export function userMayAccessContact(
  user: AccessActor,
  rule: OperatorAccessRule | undefined,
  record: AccessRecord,
): boolean {
  if (!user || isUnconstrainedActor(user)) return true;
  return mayAccessContact(rule, record);
}

/** Filter a contact list to what a user may see. undefined/admin user → no
 *  narrowing (returns the list as-is). The SERVER RLS is the real wall; this is
 *  the UX mirror (so a restricted operator's list matches the server, and "Mine
 *  only" is effectively forced-on for them) + defense-in-depth, exactly like the
 *  inbox filters by accessible lines even though conversations RLS exists. */
export function filterAccessibleContacts<T extends AccessRecord>(
  user: AccessActor,
  rule: OperatorAccessRule | undefined,
  contacts: T[],
): T[] {
  if (!user || isUnconstrainedActor(user)) return contacts;
  if (!rule || (rule.scopeMode === "all" && rule.ownershipMode === "all-in-scope")) {
    return contacts;
  }
  return contacts.filter((c) => mayAccessContact(rule, c));
}

/** Is this operator's contact view RESTRICTED (an actual wall, not just the
 *  open default)? Drives whether "Mine only" is forced-on / locked in the UI. */
export function hasRestrictedContactView(
  user: AccessActor,
  rule: OperatorAccessRule | undefined,
): boolean {
  if (!user || isUnconstrainedActor(user)) return false;
  if (!rule) return false;
  return rule.scopeMode === "restricted" || rule.ownershipMode !== "all-in-scope";
}

/** The owners to STAMP on a new record created against a contact (decision #7 —
 *  ownership defaults from the client at creation, then lives on the record).
 *  The seam the Documents/Inquiries slices call so a new conversation / inquiry /
 *  document inherits the client's owners. A contact with no owners yields [] →
 *  the new record is unowned → scope fallback. */
export function defaultOwnersFromContact(
  contact: { owners?: string[] | null } | null | undefined,
): string[] {
  return contact?.owners ?? [];
}

/* ───────────────────── inquiries surface (step 3 of §10) ─────────────────────
 * The inquiry-side of the wall. Inquiries carry a single lead `owner` (operator
 * id) + per-Ticket `ownerUserId` (line owner) + a single `entity` (br/oj/gd or a
 * brand aa/aj/hd). This adapts that shape into the generic AccessRecord so the
 * SAME resolver (mayAccessContact) enforces it — keep LOCKSTEP with the SQL
 * predicate public.operator_can_see_inquiry + the trigger inquiries_sync_owners
 * (migration 0128). Brand/purpose narrowing is deferred (entity-only scope), same
 * posture as the contacts foundation. */

/** Map a brand-or-entity code to its LEGAL booking entity (br/oj/gd). LOCKSTEP
 *  with ENTITY_META.acctEntity (src/ui/tokens.ts) + the CASE in
 *  operator_can_see_inquiry. AA/AJ/HD book at OJ. Unknown/empty → ''
 *  (treated as unscoped → never hidden, decision #3).
 *  `sd` (LegacyPartner) was removed from the UI 2026-06-18, but its sd→br fold is
 *  kept here on purpose: the applied SQL (migrations 0138/0140/0141/0143) still
 *  folds sd→br server-side, so any legacy row carrying `sd` must resolve the same
 *  way on the client. Drop this only when a migration removes the SQL fold too. */
const INQUIRY_ENTITY_TO_LEGAL: Readonly<Record<string, string>> = {
  br: "br", oj: "oj", gd: "gd", aa: "oj", aj: "oj", hd: "oj", sd: "br", au: "oj", rg: "oj", ad: "oj", vh: "oj",
};
export function legalEntityOf(entity: string | null | undefined): string {
  const e = (entity ?? "").toLowerCase();
  return INQUIRY_ENTITY_TO_LEGAL[e] ?? e;
}

/** operator-id shape guard. Legacy inquiries may carry a DISPLAY-NAME owner
 *  ("Ben") rather than a canonical id ("u-ben"); those are dropped so the row
 *  derives to UNOWNED → scope fallback → stays visible (fail-open), never locking
 *  the real owner out. Mirror of the SQL `like 'u-%'` filter (Codex spar). */
const isOperatorId = (v: unknown): v is string =>
  typeof v === "string" && v.startsWith("u-");

export type InquiryAccessInput = {
  /** lead owner — operator id, or a legacy display name (dropped). */
  owner?: string | null;
  /** brand-or-entity code: br/oj/gd/aa/aj/hd/sd. */
  entity?: string | null;
  /** per-Ticket ownerUserId values (the line owners). */
  lineOwners?: Array<string | null | undefined>;
};

/** Derive an inquiry's AccessRecord — owners = distinct operator-id-shaped
 *  { lead owner } ∪ { line owners }; scope = the inquiry's legal booking entity.
 *  The client mirror of inquiries_sync_owners() + the entity CASE (migration 0128). */
export function inquiryAccessRecord(inq: InquiryAccessInput): AccessRecord {
  const owners = Array.from(
    new Set([inq.owner, ...(inq.lineOwners ?? [])].filter(isOperatorId)),
  );
  const legal = legalEntityOf(inq.entity);
  return { owners, ents: legal ? [legal] : [] };
}

/** Pure predicate: does a RULE grant visibility of an inquiry? Mirrors
 *  public.operator_can_see_inquiry — keep in lockstep. */
export function mayAccessInquiry(
  rule: OperatorAccessRule | undefined,
  inq: InquiryAccessInput,
): boolean {
  return mayAccessContact(rule, inquiryAccessRecord(inq));
}

/** Whole-user gate for one inquiry: admins / pre-auth → always true; else apply
 *  the rule. Mirrors userMayAccessContact. */
export function userMayAccessInquiry(
  user: AccessActor,
  rule: OperatorAccessRule | undefined,
  inq: InquiryAccessInput,
): boolean {
  if (!user || isUnconstrainedActor(user)) return true;
  return mayAccessInquiry(rule, inq);
}

/** Surface-agnostic: is this operator's view RESTRICTED (a real wall, not the
 *  open default)? Same predicate as hasRestrictedContactView — drives whether the
 *  Inquiries "Mine only" toggle is forced-on + locked for a restricted operator. */
export function hasRestrictedView(
  user: AccessActor,
  rule: OperatorAccessRule | undefined,
): boolean {
  return hasRestrictedContactView(user, rule);
}

/** The legal entities (br/oj/gd) a SCOPE-restricted operator is limited to —
 *  drives the access-aware entity switcher's visible chips so they MATCH the
 *  data wall on Inquiries/Contacts (which is rule-based, NOT entityScope-based).
 *  Returns undefined when the entity view is OPEN: unconstrained actor (admin /
 *  pre-auth), no rule, scope 'all', or an empty entity list (record-level
 *  grants, not entity-scoped — don't hide everything). Ownership restriction
 *  narrows RECORDS, not entities, so it never returns a set here. Lockstep with
 *  filterAccessibleContacts / mayAccessInquiry. */
export function scopeRestrictedLegalEntities(
  user: AccessActor,
  rule: OperatorAccessRule | undefined,
): string[] | undefined {
  if (!user || isUnconstrainedActor(user)) return undefined;
  if (!rule || rule.scopeMode !== "restricted") return undefined;
  return rule.entities.length > 0 ? rule.entities : undefined;
}

/* ─────────────────────── store (Supabase + localStorage) ─────────────────── */

const STORE_KEY = "sprks.operator-access.v1";
const EVENT = "sprks-operator-access-changed";
const TABLE = "operator_access";

/* Live Supabase cache (mirrors line-access.ts). Populated lazily from the
   operator_access table; null until the first fetch resolves. On a DB without
   the table yet (pre-migration) the fetch errors and we degrade to localStorage
   + the static seed. */
let liveCache: Map<string, OperatorAccessRule> | null = null;
let hydrateInFlight = false;

const asArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x)) : [];
const asBool = (v: unknown, dflt: boolean): boolean =>
  typeof v === "boolean" ? v : dflt;

function rowToRule(row: Record<string, unknown>): OperatorAccessRule {
  return {
    operatorId: String(row.operator_id ?? ""),
    scopeMode: row.scope_mode === "restricted" ? "restricted" : "all",
    entities: asArr(row.entities),
    brands: asArr(row.brands),
    purposes: asArr(row.purposes),
    allowIds: asArr(row.allow_ids),
    denyIds: asArr(row.deny_ids),
    ownershipMode:
      row.ownership_mode === "my-records-only"
        ? "my-records-only"
        : row.ownership_mode === "assigned-subset"
          ? "assigned-subset"
          : "all-in-scope",
    salesAccess: asBool(row.sales_access, true),
    purchaseAccess: asBool(row.purchase_access, true),
    costMode:
      row.cost_mode === "none"
        ? "none"
        : row.cost_mode === "company-markup"
          ? "company-markup"
          : "full",
    canAct: asBool(row.can_act, true),
  };
}

function ruleToRow(r: OperatorAccessRule): Record<string, unknown> {
  return {
    operator_id: r.operatorId,
    scope_mode: r.scopeMode,
    entities: r.entities,
    brands: r.brands,
    purposes: r.purposes,
    allow_ids: r.allowIds,
    deny_ids: r.denyIds,
    ownership_mode: r.ownershipMode,
    sales_access: r.salesAccess,
    purchase_access: r.purchaseAccess,
    cost_mode: r.costMode,
    can_act: r.canAct,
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
      const map = new Map<string, OperatorAccessRule>();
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

/* Mirror the authoritative rules to localStorage so getAccessRule() returns the
   REAL row SYNCHRONOUSLY on the next cold load — before ensureHydrated's async
   fetch resolves. Without it, a person whose rule lives only in the DB (not the
   static seed) reads as unconstrained on a fresh device until the fetch lands,
   so an editor seeded from getAccessRule could overwrite the whole row with the
   wrong base. Mirrors line-access.ts persistOverrides; server RLS (0124) is the
   ultimate backstop on a brand-new device's first-ever load. */
function persistOverrides(map: Map<string, OperatorAccessRule>): void {
  if (typeof window === "undefined") return;
  try {
    const overrides: Record<string, OperatorAccessRule> = {};
    for (const [k, v] of map) overrides[k] = v;
    window.localStorage.setItem(STORE_KEY, JSON.stringify({ overrides }));
  } catch {
    /* swallow quota / private-mode failures */
  }
}

/** Operator → override rule map, from the live cache when hydrated, else
 *  localStorage. Does NOT include the static seed (that's the fallback in
 *  getAccessRule). */
function readOverrides(): Record<string, OperatorAccessRule> {
  if (liveCache) {
    const out: Record<string, OperatorAccessRule> = {};
    for (const [k, v] of liveCache) out[k] = v;
    return out;
  }
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { overrides?: Record<string, OperatorAccessRule> };
    return parsed?.overrides ?? {};
  } catch {
    return {};
  }
}

async function writeOverride(rule: OperatorAccessRule): Promise<void> {
  /* Live: write to Supabase FIRST, reflect locally only on success — an access
     rule is security-sensitive, so the UI must NEVER report a saved restriction
     the server actually rejected (RLS today only lets u-ben write operator_access;
     an offline / RLS-denied write must SURFACE, not silently no-op). Throws on
     failure for the caller (the editor) to catch + keep the drawer open. This
     replaces the earlier optimistic+rollback shape (2026-06-16): server-first +
     awaited is the honest contract the editor needs, and matches line-access.ts. */
  if (liveCache) {
    await upsertRow(TABLE, ruleToRow(rule), "operator_id");
    liveCache.set(rule.operatorId, rule);
    persistOverrides(liveCache);
    dispatchChange();
    return;
  }
  /* Configured session but the cache hasn't hydrated yet (the admin saved before
     the first fetch resolved): write STRAIGHT THROUGH to the server so we never
     report a local-only "saved" in a real Supabase session — and mirror the one
     row to localStorage for the next cold load. Throws on reject for the caller
     to surface, exactly like the hydrated path. */
  if (supabaseConfigured()) {
    await upsertRow(TABLE, ruleToRow(rule), "operator_id");
    persistSingleOverride(rule);
    dispatchChange();
    return;
  }
  // Signed-out / unconfigured fallback: localStorage only (no server to reject).
  persistSingleOverride(rule);
  dispatchChange();
}

/** Merge one rule into the localStorage overrides blob (best-effort). */
function persistSingleOverride(rule: OperatorAccessRule): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const parsed = raw
      ? (JSON.parse(raw) as { overrides?: Record<string, OperatorAccessRule> })
      : {};
    const overrides = { ...(parsed.overrides ?? {}), [rule.operatorId]: rule };
    window.localStorage.setItem(STORE_KEY, JSON.stringify({ overrides }));
  } catch {
    /* swallow quota / private-mode failures */
  }
}

/** The effective rule for an operator: explicit override first, else the static
 *  seed, else undefined (= unconstrained). */
export function getAccessRule(operatorId: string): OperatorAccessRule | undefined {
  const ov = readOverrides()[operatorId];
  if (ov) return ov;
  return OPERATOR_ACCESS_SEED[operatorId];
}

/** Set (or replace) an operator's rule. Server-first + awaited: resolves only
 *  after the authoritative write lands, throws if it's rejected — so the editor
 *  can report success honestly. To unrestrict, pass an emptyAccessRule (scope
 *  'all' + all-in-scope); we never delete — an explicit open row is the clean
 *  "no restriction" state and keeps the server table authoritative. */
export function setAccessRule(rule: OperatorAccessRule): Promise<void> {
  return writeOverride(rule);
}

/* ─────────────────────────────── hooks ──────────────────────────────── */

/** Reactive single-operator rule. Re-reads on store change + storage events. */
export function useAccessRule(operatorId: string | undefined): OperatorAccessRule | undefined {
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
  return operatorId ? getAccessRule(operatorId) : undefined;
}

/** Reactive map of every operator that carries a rule (seed ∪ overrides) — for a
 *  management overview. */
export function useAllAccessRules(): Record<string, OperatorAccessRule> {
  const [rules, setRules] = useState<Record<string, OperatorAccessRule>>({});
  useEffect(() => {
    ensureHydrated();
    const sync = () => setRules({ ...OPERATOR_ACCESS_SEED, ...readOverrides() });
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
