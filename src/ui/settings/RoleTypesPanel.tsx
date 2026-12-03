"use client";

/* ═══ RoleTypesPanel — CRUD for role types ════════════════════════════════
   Collapsible panel inside Settings → Team. Add a new role (e.g.
   "Broker"), rename an existing one, change its pill colour, or delete
   one. Seed roles are renameable + recolourable but not deletable when
   `protected` (protects "Owner"). Deleting a role that still has users
   assigned surfaces an inline warning — the admin must reassign first
   or the pill renders with a fallback tone after delete. */

import { useMemo, useState } from "react";
import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import {
  createRole,
  deleteRole,
  deriveRoleId,
  isRoleDeleted,
  patchRole,
  restoreRole,
  ROLE_TONES,
  seedRoles,
  useAllRoles,
  type RoleDef,
  type RoleDefaults,
} from "@/data/roles";
import type { EntityScope, OperatorBrand, User } from "@/data/users";

type Props = {
  /** Passed from DeskTeam so the panel can show a per-role assignment
   *  count and block deletes while users still point at a role. */
  users: User[];
};

export function RoleTypesPanel({ users }: Props) {
  const toast = useToast();
  /* Default open — when this panel is the entire content of Settings →
     Roles tab, a collapsed default forces the user to click before
     seeing anything, which made the tab look empty. Default-open keeps
     the accordion affordance (you can still collapse if rendered inside
     Desk → Sales overview settings → Team where it's one of many panels). */
  const [open, setOpen] = useState(true);
  const roles = useAllRoles();
  const [addOpen, setAddOpen] = useState(false);

  /* Soft-deleted seed roles that still need to be rendered in an
     "Inactive" panel so the admin can restore them. */
  const inactiveRoles = useMemo(
    () => seedRoles.filter((r) => isRoleDeleted(r.id)),
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
    [roles],
  );

  /* Lookup: how many active users are assigned to each role? */
  const assignments = useMemo(() => {
    const map: Record<string, number> = {};
    for (const u of users) {
      if (!u.active) continue;
      map[u.role] = (map[u.role] ?? 0) + 1;
    }
    return map;
    /* Re-count when the user list changes — DeskTeam passes a fresh
       reference on any mutation. */
  }, [users]);

  const seedIds = useMemo(() => new Set(seedRoles.map((r) => r.id)), []);

  return (
    <section className="bg-white border border-gray-200 rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-3 py-2 text-[12px] font-semibold text-gray-700 hover:bg-gray-50"
      >
        <span>
          Role types
          <span className="ml-2 text-[10px] text-gray-400 font-normal">
            {roles.length} active{inactiveRoles.length > 0 ? ` · ${inactiveRoles.length} inactive` : ""}
          </span>
        </span>
        <span className={`transition-transform text-gray-400 ${open ? "" : "-rotate-90"}`}>▾</span>
      </button>
      {open && (
        <div className="border-t border-gray-100 divide-y divide-gray-100">
          {roles.map((r) => (
            <RoleRow
              key={r.id}
              role={r}
              assignedCount={assignments[r.id] ?? 0}
              isSeed={seedIds.has(r.id)}
              onSave={(patch) => {
                patchRole(r.id, patch);
                toast.show(`${patch.label ?? r.label} saved.`);
              }}
              onDelete={() => {
                const count = assignments[r.id] ?? 0;
                if (count > 0) {
                  toast.show(
                    `Can't delete — ${count} user${count === 1 ? " is" : "s are"} still assigned. Reassign first.`,
                  );
                  return;
                }
                deleteRole(r.id);
                toast.show(`${r.label} deleted.`);
              }}
            />
          ))}

          {addOpen ? (
            <AddRoleRow
              existingIds={new Set(roles.map((r) => r.id))}
              onCancel={() => setAddOpen(false)}
              onSave={(def) => {
                try {
                  createRole(def);
                  toast.show(`Added role "${def.label}".`);
                  setAddOpen(false);
                } catch (err) {
                  toast.show((err as Error).message);
                }
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="w-full text-left px-3 py-2 text-[11px] text-gray-500 hover:bg-gray-50"
            >
              + Add role type
            </button>
          )}

          {inactiveRoles.length > 0 && (
            <div className="px-3 py-2 bg-gray-50/60 space-y-1.5">
              <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                Inactive
              </div>
              {inactiveRoles.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center gap-2 text-[11px] text-gray-500"
                >
                  <Pill t={r.tone}>{r.label}</Pill>
                  <span className="flex-1">Soft-deleted · {r.id}</span>
                  <button
                    type="button"
                    onClick={() => {
                      restoreRole(r.id);
                      toast.show(`${r.label} restored.`);
                    }}
                    className="text-[10.5px] px-2 py-0.5 rounded border border-gray-200 bg-white text-gray-600 hover:bg-gray-100"
                  >
                    Restore
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function RoleRow({
  role,
  assignedCount,
  isSeed,
  onSave,
  onDelete,
}: {
  role: RoleDef;
  assignedCount: number;
  isSeed: boolean;
  onSave: (patch: Partial<RoleDef>) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(role.label);
  const [tone, setTone] = useState<PillTone>(role.tone);
  const [description, setDescription] = useState(role.description ?? "");
  const [defaults, setDefaults] = useState<RoleDefaults>(role.defaults ?? {});

  if (!editing) {
    return (
      <div className="group flex items-center gap-3 px-3 py-2 hover:bg-gray-50/60">
        <Pill t={role.tone}>{role.label}</Pill>
        <div className="flex-1 min-w-0">
          <div className="text-[11px] text-gray-500 truncate">
            {role.description || <span className="italic text-gray-400">No description</span>}
          </div>
          <div className="text-[10px] text-gray-400 mt-0.5 flex items-center gap-1.5">
            <span>
              {assignedCount} user{assignedCount === 1 ? "" : "s"}
            </span>
            <span className="text-gray-300">·</span>
            <span className="font-mono">{role.id}</span>
            {isSeed && (
              <>
                <span className="text-gray-300">·</span>
                <span>seed</span>
              </>
            )}
            {role.protected && (
              <>
                <span className="text-gray-300">·</span>
                <span className="text-amber-600">protected</span>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={() => {
              setLabel(role.label);
              setTone(role.tone);
              setDescription(role.description ?? "");
              setDefaults(role.defaults ?? {});
              setEditing(true);
            }}
            className="text-[10px] px-1.5 py-0.5 rounded border border-gray-200 text-gray-600 hover:bg-white"
          >
            Edit
          </button>
          {!role.protected && (
            <button
              type="button"
              onClick={onDelete}
              disabled={assignedCount > 0}
              title={
                assignedCount > 0
                  ? `Reassign ${assignedCount} user${assignedCount === 1 ? "" : "s"} before deleting`
                  : "Delete role"
              }
              className="text-[10px] px-1.5 py-0.5 rounded border border-gray-200 text-red-600 hover:bg-red-50 disabled:text-gray-300 disabled:hover:bg-transparent disabled:cursor-not-allowed"
            >
              Delete
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-50/80 px-3 py-2.5 space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="flex-1 px-2 py-1 text-[12px] border border-gray-200 rounded bg-white focus:outline-none focus:border-gray-400"
          placeholder="Label (e.g. Broker)"
        />
        <span className="text-[10px] text-gray-400 font-mono shrink-0">{role.id}</span>
      </div>
      <input
        type="text"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white focus:outline-none focus:border-gray-400"
        placeholder="Short description (optional)"
      />
      <ToneSwatches tone={tone} onChange={setTone} />
      <RoleDefaultsFields defaults={defaults} onChange={setDefaults} />
      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="px-2.5 py-1 rounded border border-gray-200 text-[11px] text-gray-600 hover:bg-white"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            if (!label.trim()) return;
            onSave({
              label: label.trim(),
              tone,
              description: description.trim() || undefined,
              /* Materialize a COMPLETE ability template so an unchecked toggle
                 means "off" when the role is applied — not "leave as-is". An
                 undefined ability would let applyRoleDefaults keep the person's
                 existing value, contradicting the toggle shown as off. */
              defaults: materializeRoleDefaults(defaults),
            });
            setEditing(false);
          }}
          className="px-2.5 py-1 rounded bg-gray-900 text-white text-[11px] font-medium hover:bg-gray-800"
        >
          Save
        </button>
      </div>
    </div>
  );
}

/* ─── Access defaults editor — the role-as-dial template ──────────────────────
   Edits a role's `defaults` (RoleDefaults): the Companies / Brands / access tier
   / abilities a new person inherits, and that the person editor OFFERS to apply
   when this role is picked. A complete template (every ability defined) so
   applying it is predictable; entityScope empty = "admin picks at create",
   brandScope empty = all OJ brands. Collapsed by default to keep the row tidy. */

const ROLE_ENTITY_OPTS: Array<{ value: EntityScope; label: string; hex: string }> = [
  { value: "br", label: "BR", hex: "#10b981" },
  { value: "oj", label: "OJ", hex: "#3b82f6" },
  { value: "gd", label: "GD", hex: "#f97316" },
];

const ROLE_BRAND_OPTS: Array<{ value: OperatorBrand; label: string; hex: string }> = [
  { value: "AA", label: "AA", hex: "#8b5cf6" },
  { value: "AJ", label: "AJ", hex: "#ec4899" },
  { value: "HD", label: "HD", hex: "#64748b" },
];

/** The boolean-valued keys of RoleDefaults — the ability toggles. Typed narrowly
 *  so the computed-key write `{ ...defaults, [key]: boolean }` stays sound. */
type BoolRoleDefaultKey =
  | "hasOwnSellerLine"
  | "allowOutboundMessaging"
  | "canAnswerCalls"
  | "canSeeClientTrack"
  | "canSeeInternalTrack"
  | "canPostClientTrack"
  | "canPostInternalTrack"
  | "canRelease"
  | "canUsePins"
  | "canViewCockpit"
  | "canViewOperations"
  | "canCancelProduction";

const ROLE_ABILITY_OPTS: Array<{ key: BoolRoleDefaultKey; label: string }> = [
  { key: "hasOwnSellerLine", label: "Has own seller line" },
  { key: "allowOutboundMessaging", label: "Allow outbound messaging" },
  { key: "canAnswerCalls", label: "Answer brand phone lines" },
  { key: "canSeeClientTrack", label: "See client track" },
  { key: "canSeeInternalTrack", label: "See internal track" },
  { key: "canPostClientTrack", label: "Post client track" },
  { key: "canPostInternalTrack", label: "Post internal track" },
  { key: "canRelease", label: "Release messages" },
  { key: "canUsePins", label: "Use feedback pins" },
  { key: "canViewCockpit", label: "View Cockpit" },
  { key: "canViewOperations", label: "View Operations" },
  { key: "canCancelProduction", label: "Stop / cancel production" },
];

/** Fill every ability key with an explicit boolean (and accessTier with a
 *  concrete tier) so the saved template is COMPLETE — what the toggles show is
 *  exactly what applying the role does. entityScope / brandScope keep their
 *  as-is semantics (empty is a meaningful "all / admin-picks" state). */
/** The value an ability toggle should SHOW for a role. Everything is a plain
 *  boolean except phone duty, which falls back to the client track when it was
 *  never set explicitly — so an untouched role displays the rule that is actually
 *  in force rather than an unticked box that lies about it. */
export function effectiveRoleAbility(d: RoleDefaults, key: BoolRoleDefaultKey): boolean {
  if (key === "canAnswerCalls") return d.canAnswerCalls ?? Boolean(d.canSeeClientTrack);
  return Boolean(d[key]);
}

function materializeRoleDefaults(d: RoleDefaults): RoleDefaults {
  const out: RoleDefaults = { ...d };
  /* Uses the EFFECTIVE value, not Boolean(d[key]). Flattening an unset
     canAnswerCalls to false here would quietly strip phone duty from every
     future hire on a client-facing role the moment an admin saved that role for
     an unrelated reason — the saved false then beats the client-track fallback. */
  for (const { key } of ROLE_ABILITY_OPTS) out[key] = effectiveRoleAbility(d, key);
  out.accessTier = d.accessTier ?? "normal-user";
  return out;
}

function RoleDefaultsFields({
  defaults,
  onChange,
}: {
  defaults: RoleDefaults;
  onChange: (next: RoleDefaults) => void;
}) {
  const [open, setOpen] = useState(false);
  const entities = defaults.entityScope ?? [];
  const brands = defaults.brandScope ?? [];

  const toggleEntity = (e: EntityScope) =>
    onChange({
      ...defaults,
      entityScope: entities.includes(e)
        ? entities.filter((x) => x !== e)
        : [...entities, e],
    });
  const toggleBrand = (b: OperatorBrand) =>
    onChange({
      ...defaults,
      brandScope: brands.includes(b)
        ? brands.filter((x) => x !== b)
        : [...brands, b],
    });

  return (
    <div className="rounded border border-gray-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] font-medium text-gray-600 hover:bg-gray-50"
      >
        <span>Access defaults (what this role pre-fills)</span>
        <span className={`text-gray-400 transition-transform ${open ? "" : "-rotate-90"}`}>▾</span>
      </button>
      {open && (
        <div className="px-2.5 py-2 border-t border-gray-100 space-y-2.5">
          <div>
            <div className="text-[10px] font-semibold text-gray-500 mb-1">Companies</div>
            <div className="flex flex-wrap gap-1">
              {ROLE_ENTITY_OPTS.map((e) => {
                const active = entities.includes(e.value);
                return (
                  <button
                    key={e.value}
                    type="button"
                    onClick={() => toggleEntity(e.value)}
                    className={
                      "px-2 py-0.5 text-[10px] rounded border transition-colors " +
                      (active ? "font-medium" : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50")
                    }
                    style={active ? { borderColor: e.hex, color: e.hex, backgroundColor: `${e.hex}14` } : undefined}
                  >
                    {e.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[9px] text-gray-400 mt-0.5">Empty = admin picks at create.</p>
          </div>
          <div>
            <div className="text-[10px] font-semibold text-gray-500 mb-1">
              Brands <span className="font-normal text-amber-600">· not enforced yet</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {ROLE_BRAND_OPTS.map((b) => {
                const active = brands.includes(b.value);
                return (
                  <button
                    key={b.value}
                    type="button"
                    onClick={() => toggleBrand(b.value)}
                    className={
                      "px-2 py-0.5 text-[10px] rounded border transition-colors " +
                      (active ? "font-medium" : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50")
                    }
                    style={active ? { borderColor: b.hex, color: b.hex, backgroundColor: `${b.hex}14` } : undefined}
                  >
                    {b.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[9px] text-gray-400 mt-0.5">Empty = all SampleJewelryCo brands.</p>
          </div>
          <div>
            <div className="text-[10px] font-semibold text-gray-500 mb-1">Access tier</div>
            <select
              value={defaults.accessTier ?? "normal-user"}
              onChange={(e) =>
                onChange({ ...defaults, accessTier: e.target.value as RoleDefaults["accessTier"] })
              }
              className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white focus:outline-none focus:border-gray-400"
            >
              <option value="normal-user">Normal user</option>
              <option value="admin">Admin</option>
              <option value="super-admin">Super admin</option>
            </select>
          </div>
          <div>
            <div className="text-[10px] font-semibold text-gray-500 mb-1">Abilities</div>
            <div className="space-y-1">
              {ROLE_ABILITY_OPTS.map((a) => (
                <label key={a.key} className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-[11px] text-gray-600">{a.label}</span>
                  <input
                    type="checkbox"
                    checked={effectiveRoleAbility(defaults, a.key)}
                    onChange={(e) => onChange({ ...defaults, [a.key]: e.target.checked })}
                    className="accent-emerald-500"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AddRoleRow({
  existingIds,
  onCancel,
  onSave,
}: {
  existingIds: Set<string>;
  onCancel: () => void;
  onSave: (def: RoleDef) => void;
}) {
  const [label, setLabel] = useState("");
  const [tone, setTone] = useState<PillTone>("blue");
  const [description, setDescription] = useState("");
  const suggestedId = label.trim() ? deriveRoleId(label, existingIds) : "role-id";

  return (
    <div className="bg-blue-50/40 px-3 py-2.5 space-y-2 border-t border-blue-100">
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          autoFocus
          className="flex-1 px-2 py-1 text-[12px] border border-gray-200 rounded bg-white focus:outline-none focus:border-gray-400"
          placeholder="Role name (e.g. Broker)"
        />
        <span className="text-[10px] text-gray-400 font-mono shrink-0">{suggestedId}</span>
      </div>
      <input
        type="text"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        className="w-full px-2 py-1 text-[11px] border border-gray-200 rounded bg-white focus:outline-none focus:border-gray-400"
        placeholder="Short description (optional)"
      />
      <ToneSwatches tone={tone} onChange={setTone} />
      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="px-2.5 py-1 rounded border border-gray-200 text-[11px] text-gray-600 hover:bg-white"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() =>
            onSave({
              id: deriveRoleId(label, existingIds),
              label: label.trim(),
              tone,
              description: description.trim() || undefined,
            })
          }
          disabled={!label.trim()}
          className="px-2.5 py-1 rounded bg-gray-900 text-white text-[11px] font-medium hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Add role
        </button>
      </div>
    </div>
  );
}

function ToneSwatches({
  tone,
  onChange,
}: {
  tone: PillTone;
  onChange: (next: PillTone) => void;
}) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-[10px] text-gray-400 uppercase tracking-wider">Colour</span>
      {ROLE_TONES.map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onChange(t)}
          className={`transition-transform ${tone === t ? "scale-110" : "opacity-70 hover:opacity-100"}`}
          title={t}
          aria-label={`Use ${t}`}
        >
          <Pill t={t}>{tone === t ? "✓" : " "}</Pill>
        </button>
      ))}
    </div>
  );
}
