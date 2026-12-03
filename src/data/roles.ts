/* ═══ ROLES — editable role types for team members ═════════════════════

   SPRKS ships with five seed roles (Owner / Sales / Atelier / Support /
   Accounting). Settings → Team → Role types lets the admin rename a
   role, change its pill colour, add a brand-new role category, or
   soft-delete one. Created + edited roles persist in localStorage
   (sprks.role-defs.v1) under the same pattern as user-overrides.

   Design notes:
   - UserRole is `string` (not an enum) so new role IDs assign cleanly.
     Seed IDs ("owner", "seller", etc.) remain stable so existing
     `user.role === "owner"` checks in the code keep working.
   - `protected: true` on a seed role means Settings → Team won't offer
     a delete affordance (only rename + recolour). We protect "owner"
     so the admin can't accidentally strand the organisation without
     the top tier.
   - Soft-delete + restore: a deleted seed role is hidden from the
     "assign role" dropdown but still resolves for historical users so
     their pill still renders. Pick a replacement role on the affected
     users before deleting for real.
   - Reactive read via `useAllRoles()` — same useState + event
     subscription pattern as `useAllUsers()`. A simpler hook shape
     avoids the `useSyncExternalStore` snapshot-identity loop. */

import { useEffect, useState } from "react";
import type { PillTone } from "@/ui/Shared";
import { addAuditEntry } from "@/data/audit-log";
import { getCurrentActorInfo } from "@/data/users";
import { upsertRow, deleteByKey } from "@/lib/supabase/operationsRepo";
import type { OperatorBrand, User } from "@/data/users";

/** Default permission + scope template applied when creating a NEW
 *  user with this role. Mirrors the relevant subset of the User type
 *  (kept inline to avoid a circular import with users.ts). The
 *  EditPersonDrawer reads these and pre-fills the form so an admin
 *  doesn't tick the same 11 toggles every time they add a Sales rep. */
export type RoleDefaults = {
  accessTier?: "super-admin" | "admin" | "normal-user";
  hasOwnSellerLine?: boolean;
  allowOutboundMessaging?: boolean;
  /** Entity codes this role typically operates in. Empty = the admin
   *  has to pick at create time. */
  entityScope?: Array<"br" | "oj" | "gd">;
  /** OJ brand tags (AA/AJ/HD) this role is scoped to. Empty/undefined =
   *  every OJ brand area (default-open). Brand narrowing isn't enforced
   *  yet — carried so a role can preset it. */
  brandScope?: OperatorBrand[];
  /** Whether this role may be made responsible for a brand phone line. Unset
   *  falls back to canSeeClientTrack (the pre-flag rule) — see User. */
  canAnswerCalls?: boolean;
  canSeeClientTrack?: boolean;
  canSeeInternalTrack?: boolean;
  canPostClientTrack?: boolean;
  canPostInternalTrack?: boolean;
  canRelease?: boolean;
  canUsePins?: boolean;
  canViewCockpit?: boolean;
  canViewOperations?: boolean;
  canCancelProduction?: boolean;
};

export type RoleDef = {
  /** Stable identifier — also the value stored on `user.role`. */
  id: string;
  /** Display label. Editable. */
  label: string;
  /** Pill colour. */
  tone: PillTone;
  /** Short explanation shown in the role-types editor; optional. */
  description?: string;
  /** Seed roles keep `protected` true so the admin can rename + recolour
   *  but can't delete. Custom roles are always deletable. */
  protected?: boolean;
  /** Default permission + scope template — applied to a new user
   *  when this role is selected in the Add-person flow. Editable per
   *  role from the Roles tab. */
  defaults?: RoleDefaults;
};

/** Seed set — matches the original fixed `UserRole` enum so every
 *  existing seed user (`role: "owner" | "seller" | "atelier" | ...`)
 *  still resolves via `getRole(u.role)`. */
export const seedRoles: RoleDef[] = [
  {
    id: "owner",
    label: "Owner",
    tone: "red",
    description: "Full access — P&L, Cockpit, all entities, release authority.",
    protected: true,
    defaults: {
      accessTier: "super-admin",
      hasOwnSellerLine: true,
      allowOutboundMessaging: true,
      entityScope: ["br", "oj", "gd"],
      canSeeClientTrack: true,
      canSeeInternalTrack: true,
      canPostClientTrack: true,
      canPostInternalTrack: true,
      canRelease: true,
      canUsePins: true,
      canViewCockpit: true,
      canViewOperations: true,
      canCancelProduction: true,
    },
  },
  {
    id: "seller",
    label: "Sales",
    tone: "green",
    description: "Client-facing. Can post to client track and release internal notes.",
    defaults: {
      accessTier: "normal-user",
      hasOwnSellerLine: true,
      allowOutboundMessaging: true,
      entityScope: ["br", "oj"],
      canSeeClientTrack: true,
      canSeeInternalTrack: true,
      canPostClientTrack: true,
      canPostInternalTrack: true,
      canRelease: true,
      canUsePins: false,
      canViewCockpit: false,
      canViewOperations: false,
      canCancelProduction: false,
    },
  },
  {
    id: "atelier",
    label: "Atelier",
    tone: "orange",
    description: "Production floor. Internal posts only; client messages relay via a seller.",
    defaults: {
      accessTier: "normal-user",
      hasOwnSellerLine: false,
      allowOutboundMessaging: false,
      entityScope: ["oj"],
      canSeeClientTrack: false,
      canSeeInternalTrack: true,
      canPostClientTrack: false,
      canPostInternalTrack: true,
      canRelease: false,
      canUsePins: false,
      canViewCockpit: false,
      canViewOperations: false,
      canCancelProduction: true,
    },
  },
  {
    id: "designer",
    label: "Designer",
    tone: "teal",
    description: "Jewelry design — CAD, sketches, client previews. Internal-only by default.",
    defaults: {
      accessTier: "normal-user",
      hasOwnSellerLine: false,
      allowOutboundMessaging: false,
      entityScope: ["oj"],
      canSeeClientTrack: false,
      canSeeInternalTrack: true,
      canPostClientTrack: false,
      canPostInternalTrack: true,
      canRelease: false,
      canUsePins: false,
      canViewCockpit: false,
      canViewOperations: false,
      canCancelProduction: false,
    },
  },
  {
    id: "support",
    label: "Support",
    tone: "gray",
    description: "KYC, shipping, payments. Cross-entity visibility.",
    defaults: {
      accessTier: "normal-user",
      hasOwnSellerLine: false,
      allowOutboundMessaging: false,
      entityScope: ["br", "oj", "gd"],
      canSeeClientTrack: false,
      canSeeInternalTrack: true,
      canPostClientTrack: false,
      canPostInternalTrack: true,
      canRelease: false,
      canUsePins: false,
      canViewCockpit: false,
      canViewOperations: false,
      canCancelProduction: false,
    },
  },
  {
    id: "accounting",
    label: "Accounting",
    tone: "blue",
    description: "Ledger + reconciliation. No client messaging by default.",
    defaults: {
      accessTier: "normal-user",
      hasOwnSellerLine: false,
      allowOutboundMessaging: false,
      entityScope: ["br", "oj", "gd"],
      canSeeClientTrack: false,
      canSeeInternalTrack: true,
      canPostClientTrack: false,
      canPostInternalTrack: true,
      canRelease: false,
      canUsePins: false,
      canViewCockpit: true,
      canViewOperations: false,
      canCancelProduction: false,
    },
  },
];

const STORE_KEY = "sprks.role-defs.v1";
const EVENT = "sprks-role-defs-changed";

/* Live-mode cache populated by useOperations() after fetching the
   `roles` table. When set, getAllRoles() serves from here and mutations
   write through Supabase. When null, the localStorage diff-vs-seed
   store backs everything (legacy / offline / unconfigured). */
let liveRolesCache: Map<string, RoleDef> | null = null;

function dispatchRoleChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

export function hydrateRoles(
  rows: Array<{ legacy_id?: string; data?: unknown }>,
): void {
  const map = new Map<string, RoleDef>();
  for (const row of rows) {
    if (!row || typeof row.legacy_id !== "string") continue;
    const d = (row.data as RoleDef | undefined) ?? null;
    if (!d) continue;
    map.set(row.legacy_id, { ...d, id: row.legacy_id });
  }
  liveRolesCache = map;
  dispatchRoleChange();
}

export function resetRolesCache(): void {
  liveRolesCache = null;
  dispatchRoleChange();
}

/* Exported so useOperations can bootstrap the `roles` table from the seed
   (+ any pre-live localStorage edits) — without rows in that table,
   hydrateRoles never fires and role mutations stay per-device. */
export function roleToRowPayload(r: RoleDef): Record<string, unknown> {
  return {
    legacy_id: r.id,
    label: r.label,
    tone: r.tone ?? null,
    data: r,
    sort_order: 0,
  };
}

type RoleStore = {
  /** Field-level patches applied over a seed role. */
  overrides: Record<string, Partial<RoleDef>>;
  /** Brand-new roles added by the admin. */
  created: RoleDef[];
  /** Seed role IDs the admin soft-deleted. */
  deleted: string[];
};

const EMPTY_STORE: RoleStore = { overrides: {}, created: [], deleted: [] };

function readStore(): RoleStore {
  if (typeof window === "undefined") return EMPTY_STORE;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY_STORE;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        overrides: parsed.overrides ?? {},
        created: Array.isArray(parsed.created) ? parsed.created : [],
        deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [],
      };
    }
    return EMPTY_STORE;
  } catch {
    return EMPTY_STORE;
  }
}

function writeStore(next: RoleStore) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* quota / private mode — fail silent, UI keeps rendering seed */
  }
}

/** Every role, with soft-deleted seed roles excluded. Use this for the
 *  "assign role" dropdown. */
export function getAllRoles(): RoleDef[] {
  if (liveRolesCache) {
    return Array.from(liveRolesCache.values());
  }
  const s = readStore();
  const seeds = seedRoles
    .filter((r) => !s.deleted.includes(r.id))
    .map((r) => ({ ...r, ...(s.overrides[r.id] ?? {}) }));
  return [...seeds, ...s.created];
}

/** Every role, INCLUDING soft-deleted. Use this when a user is
 *  assigned to a deleted role so the pill can still render. */
export function getAllRolesInclDeleted(): RoleDef[] {
  const s = readStore();
  const seeds = seedRoles.map((r) => ({ ...r, ...(s.overrides[r.id] ?? {}) }));
  return [...seeds, ...s.created];
}

/** Look up a role by ID. Falls back to a synthetic "Unknown" role when
 *  the ID doesn't resolve — keeps the UI rendering instead of crashing
 *  when a user references a role that was hard-deleted elsewhere. */
export function getRole(id: string): RoleDef {
  const hit = getAllRolesInclDeleted().find((r) => r.id === id);
  if (hit) return hit;
  return {
    id,
    label: id.charAt(0).toUpperCase() + id.slice(1),
    tone: "gray",
  };
}

function roleTarget(id: string): string {
  const r = getRole(id);
  return r ? `${r.label} (${id})` : id;
}

/** Overlay a role's `defaults` template onto a user draft — returns a NEW user
 *  with ONLY the fields the template specifies changed (an undefined template
 *  field leaves the draft as-is). Pure + shared by the Add-person pre-fill and
 *  the edit-mode "apply role defaults" offer, so the two can never drift. Never
 *  touches identity (name / email / id); the caller sets `role` itself.
 *
 *  Scope rules differ on purpose: entityScope only overlays when the template
 *  names ≥1 entity (an empty template scope means "admin picks at create", not
 *  "wipe their entities" — and a person must keep ≥1 entity). brandScope DOES
 *  overlay an empty array, because empty brandScope is a valid, meaningful state
 *  ("all OJ brands"). */
export function applyRoleDefaults(draft: User, def: RoleDefaults | undefined): User {
  if (!def) return draft;
  return {
    ...draft,
    accessTier: def.accessTier ?? draft.accessTier,
    hasOwnSellerLine: def.hasOwnSellerLine ?? draft.hasOwnSellerLine,
    allowOutboundMessaging:
      def.allowOutboundMessaging ?? draft.allowOutboundMessaging,
    entityScope:
      def.entityScope && def.entityScope.length > 0
        ? [...def.entityScope]
        : draft.entityScope,
    brandScope: def.brandScope ? [...def.brandScope] : draft.brandScope,
    canAnswerCalls: def.canAnswerCalls ?? draft.canAnswerCalls,
    canSeeClientTrack: def.canSeeClientTrack ?? draft.canSeeClientTrack,
    canSeeInternalTrack: def.canSeeInternalTrack ?? draft.canSeeInternalTrack,
    canPostClientTrack: def.canPostClientTrack ?? draft.canPostClientTrack,
    canPostInternalTrack: def.canPostInternalTrack ?? draft.canPostInternalTrack,
    canRelease: def.canRelease ?? draft.canRelease,
    canUsePins: def.canUsePins ?? draft.canUsePins,
    canViewCockpit: def.canViewCockpit ?? draft.canViewCockpit,
    canViewOperations: def.canViewOperations ?? draft.canViewOperations,
    canCancelProduction: def.canCancelProduction ?? draft.canCancelProduction,
  };
}

export function patchRole(id: string, patch: Partial<RoleDef>) {
  const target = roleTarget(id);

  if (liveRolesCache) {
    const existing = liveRolesCache.get(id);
    if (!existing) return;
    const merged: RoleDef = { ...existing, ...patch, id };
    liveRolesCache.set(id, merged);
    dispatchRoleChange();
    void upsertRow("roles", roleToRowPayload(merged), "legacy_id").catch((err) => {
      console.error("[roles] upsert failed", err);
    });
    addAuditEntry({
      action: "Edited role",
      target,
      category: "roles",
      ...getCurrentActorInfo(),
    });
    return;
  }

  const s = readStore();
  const createdIdx = s.created.findIndex((r) => r.id === id);
  if (createdIdx >= 0) {
    s.created[createdIdx] = { ...s.created[createdIdx], ...patch, id };
    writeStore(s);
    addAuditEntry({
      action: "Edited role",
      target,
      category: "roles",
      ...getCurrentActorInfo(),
    });
    return;
  }
  if (!seedRoles.some((r) => r.id === id)) return;
  const existing = s.overrides[id] ?? {};
  const merged: Partial<RoleDef> = { ...existing };
  (Object.keys(patch) as Array<keyof RoleDef>).forEach((k) => {
    if (k === "id") return;
    const v = patch[k];
    const seedVal = seedRoles.find((r) => r.id === id)?.[k];
    if (v === seedVal) {
      delete (merged as Record<string, unknown>)[k];
    } else {
      (merged as Record<string, unknown>)[k] = v;
    }
  });
  if (Object.keys(merged).length === 0) {
    delete s.overrides[id];
  } else {
    s.overrides[id] = merged;
  }
  writeStore(s);
  addAuditEntry({
    action: "Edited role",
    target,
    category: "roles",
    ...getCurrentActorInfo(),
  });
}

export function createRole(role: RoleDef) {
  if (liveRolesCache) {
    if (liveRolesCache.has(role.id)) {
      throw new Error(`Role id already exists: ${role.id}`);
    }
    const next: RoleDef = { ...role, protected: false };
    liveRolesCache.set(role.id, next);
    dispatchRoleChange();
    void upsertRow("roles", roleToRowPayload(next), "legacy_id").catch((err) => {
      console.error("[roles] create failed", err);
    });
    addAuditEntry({
      action: "Added role",
      target: `${role.label} (${role.id})`,
      category: "roles",
      ...getCurrentActorInfo(),
    });
    return;
  }

  const s = readStore();
  if (s.created.some((r) => r.id === role.id) || seedRoles.some((r) => r.id === role.id)) {
    throw new Error(`Role id already exists: ${role.id}`);
  }
  s.created.push({ ...role, protected: false });
  s.deleted = s.deleted.filter((id) => id !== role.id);
  writeStore(s);
  addAuditEntry({
    action: "Added role",
    target: `${role.label} (${role.id})`,
    category: "roles",
    ...getCurrentActorInfo(),
  });
}

export function deleteRole(id: string) {
  const target = roleTarget(id);

  if (liveRolesCache) {
    const existing = liveRolesCache.get(id);
    if (!existing) return;
    if (existing.protected) return;
    liveRolesCache.delete(id);
    dispatchRoleChange();
    void deleteByKey("roles", "legacy_id", id).catch((err) => {
      console.error("[roles] delete failed", err);
    });
    addAuditEntry({
      action: "Removed role",
      target,
      category: "roles",
      ...getCurrentActorInfo(),
    });
    return;
  }

  const s = readStore();
  const createdIdx = s.created.findIndex((r) => r.id === id);
  if (createdIdx >= 0) {
    s.created.splice(createdIdx, 1);
    delete s.overrides[id];
  } else if (seedRoles.some((r) => r.id === id)) {
    const seed = seedRoles.find((r) => r.id === id)!;
    if (seed.protected) return;
    if (!s.deleted.includes(id)) s.deleted.push(id);
  }
  writeStore(s);
  addAuditEntry({
    action: "Removed role",
    target,
    category: "roles",
    ...getCurrentActorInfo(),
  });
}

export function restoreRole(id: string) {
  const s = readStore();
  s.deleted = s.deleted.filter((x) => x !== id);
  writeStore(s);
  addAuditEntry({
    action: "Restored role",
    target: roleTarget(id),
    category: "roles",
    ...getCurrentActorInfo(),
  });
}

export function isRoleDeleted(id: string): boolean {
  return readStore().deleted.includes(id);
}

/** Kebab + prefix-free a label into a candidate role ID. */
export function deriveRoleId(label: string, existing: Set<string>): string {
  const base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!base) return "role";
  if (!existing.has(base)) return base;
  let i = 2;
  while (existing.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

/** Reactive roles list — re-renders on any role-type mutation. */
export function useAllRoles(): RoleDef[] {
  const [roles, setRoles] = useState<RoleDef[]>(seedRoles);
  useEffect(() => {
    const sync = () => setRoles(getAllRoles());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return roles;
}

/** Pill tone palette available to custom roles. */
export const ROLE_TONES: PillTone[] = [
  "red",
  "orange",
  "softOrange",
  "green",
  "teal",
  "blue",
  "gray",
  "darkGray",
];
