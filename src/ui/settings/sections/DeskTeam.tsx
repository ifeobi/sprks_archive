"use client";

/* ═══ DeskTeam — Settings → Team ═══════════════════════════════════════
   Full CRUD for team users. Add, edit, delete (soft for seed users,
   hard for created ones), flip permissions. When signed in, the overlay
   persists to Supabase (team_users via teamDirectoryRepo) and syncs
   across devices; localStorage is the offline cache.

   Reads through `useAllUsers()` so add / edit / delete propagate
   immediately without a page reload — the hook subscribes to the
   same `sprks-user-overrides-changed` event that write helpers
   dispatch on every mutation.

   Caveats that still require a reload:
   - Sidebar / route guards read `getCurrentUser()` once at mount, so
     flipping a current-user flag (Cockpit, pins) needs a reload before
     the sidebar picks it up. The amber banner explains this inline.
   - Soft-deleted seed users still resolve via `getUser(id)` so history
     (messages, tickets, pins) keeps its author attribution. They just
     disappear from the active table; restore from the "Inactive" list
     to bring them back. */

import { useMemo, useState } from "react";
import { Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import {
  getUserOverride,
  isUserDeleted,
  restoreUser,
  setUserOverride,
  usersData,
  type User,
} from "@/data/users";
import { useAllUsers } from "@/data/usersHooks";
import {
  getRole,
  useAllRoles,
} from "@/data/roles";
import {
  useAllPersonas,
  emptyPersona,
  createPersona,
} from "@/data/personas";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import {
  EditPersonDrawer,
  type EditPersonMode,
} from "@/ui/operations/EditPersonDrawer";
import { RoleTypesPanel } from "@/ui/settings/RoleTypesPanel";
import { ReleaseGrantsPanel } from "@/ui/settings/ReleaseGrantsPanel";
import { TeamLadderPanel } from "@/ui/settings/TeamLadderPanel";
import { useTeamLanguagePrefs } from "@/lib/lang/useTeamLanguagePrefs";
import { LanguageBadges } from "@/ui/shared/LanguageBadges";
import type { UserLanguagesV2 } from "@/lib/lang/userLanguages";

const ENTITY_LABELS: Record<string, string> = {
  br: "BR",
  oj: "OJ",
  gd: "GD",
};

export function DeskTeam() {
  const toast = useToast();
  const allUsers = useAllUsers();
  const allPersonas = useAllPersonas();
  const teamLangs = useTeamLanguagePrefs();
  /* Subscribe to role changes too — any rename / recolour re-renders
     the table pills via `getRole(u.role)` below. */
  useAllRoles();
  const [dirty, setDirty] = useState(false);
  const [editor, setEditor] = useState<EditPersonMode | null>(null);

  /* Open the ONE canonical person editor (Operations' EditPersonDrawer) in edit
     mode — pair the user with its dossier. A user with no dossier (e.g. created
     by the old settings drawer, which never made one) gets a REAL persona row
     created on the spot, so the editor's persona save lands somewhere instead of
     silently no-op'ing against an empty id. */
  function openEdit(u: User) {
    const existing = allPersonas.find((p) => p.userId === u.id);
    if (existing) {
      setEditor({ kind: "edit", user: u, persona: existing });
      return;
    }
    const taken = new Set(allPersonas.map((p) => p.id));
    const stem =
      u.name.trim().toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, "") ||
      u.id.replace(/^u-/, "");
    let id = stem;
    let n = 2;
    while (taken.has(id)) id = `${stem}-${n++}`;
    const persona = {
      ...emptyPersona(),
      id,
      userId: u.id,
      displayName: u.name,
      entityScope: [...u.entityScope],
      primaryEntity: u.entityScope[0] ?? "br",
    };
    createPersona(persona);
    setEditor({ kind: "edit", user: u, persona });
  }

  /* Split the list into active + inactive (soft-deleted seed users or
     users with active=false). Created users get rendered inline with
     the active list and marked via a tiny "new" chip. */
  const { active, inactive } = useMemo(() => {
    const a: User[] = [];
    const i: User[] = [];
    for (const u of allUsers) {
      if (isUserDeleted(u.id) || !u.active) i.push(u);
      else a.push(u);
    }
    return { active: a, inactive: i };
  }, [allUsers]);

  const seedIds = useMemo(() => new Set(usersData.map((u) => u.id)), []);

  function toggle(
    userId: string,
    key: "canViewCockpit" | "canUsePins" | "active",
    next: boolean,
    seed: boolean,
  ) {
    /* For seed users: if new value matches the seed, clear the
       override (keeps localStorage tidy). Otherwise write it. For
       created users `setUserOverride` edits in place. */
    const isSeed = seedIds.has(userId);
    setUserOverride(userId, key, isSeed && next === seed ? undefined : next);
    setDirty(true);
    toast.show(`${key} flipped — reload to apply across the app`);
  }

  const reload = () => {
    if (typeof window !== "undefined") window.location.reload();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <div className="text-[11px] text-gray-500 leading-relaxed">
            Add, edit, or deactivate users. Flip per-user access inline
            for Cockpit (margin / P&amp;L portfolio) and Feedback pins.
            Role + entity scope changes live on the Edit drawer.
          </div>
        </div>
        <button
          type="button"
          onClick={() => setEditor({ kind: "add" })}
          className="shrink-0 px-2.5 py-1 text-[11px] font-medium rounded border border-gray-200 bg-white hover:bg-gray-50 text-gray-700"
        >
          + Add user
        </button>
      </div>

      {dirty && (
        <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
          <span className="flex-1">
            Permission flips saved. The sidebar and route guards read these
            once at mount — reload to apply everywhere.
          </span>
          <button
            type="button"
            onClick={reload}
            className="shrink-0 px-2.5 py-1 text-[11px] rounded border border-amber-400 bg-white hover:bg-amber-100 text-amber-900 font-medium"
          >
            Reload now
          </button>
        </div>
      )}

      {/* Active users */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full" style={{ borderCollapse: "collapse" }}>
          <thead>
            <tr className="bg-gray-50 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
              <th className="w-10 px-3 py-2 border-b border-gray-100" />
              <th className="px-2 py-2 border-b border-gray-100 text-left">
                Name
              </th>
              <th className="w-24 px-2 py-2 border-b border-gray-100 text-left">
                Role
              </th>
              <th className="w-28 px-2 py-2 border-b border-gray-100 text-left">
                Entities
              </th>
              <th className="w-20 px-2 py-2 border-b border-gray-100 text-center">
                Cockpit
              </th>
              <th className="w-20 px-2 py-2 border-b border-gray-100 text-center">
                Pins
              </th>
              <th className="w-16 px-2 py-2 border-b border-gray-100 text-center">
                Active
              </th>
              <th className="w-16 px-2 py-2 border-b border-gray-100" />
            </tr>
          </thead>
          <tbody>
            {active.map((u) => {
              const isSeed = seedIds.has(u.id);
              const override = isSeed ? getUserOverride(u.id) : {};
              const hasOverride = Object.keys(override).length > 0;
              return (
                <MemberRow
                  key={u.id}
                  user={u}
                  isSeed={isSeed}
                  hasOverride={hasOverride}
                  languagePrefs={teamLangs.byUserId.get(u.id)}
                  onToggleCockpit={(next) =>
                    toggle(u.id, "canViewCockpit", next, u.canViewCockpit)
                  }
                  onTogglePins={(next) =>
                    toggle(u.id, "canUsePins", next, u.canUsePins)
                  }
                  onToggleActive={(next) =>
                    toggle(u.id, "active", next, u.active)
                  }
                  onEdit={() => openEdit(u)}
                />
              );
            })}
            {active.length === 0 && (
              <tr>
                <td
                  colSpan={9}
                  className="px-3 py-8 text-center text-[11px] text-gray-400 italic"
                >
                  No active users. Click &ldquo;+ Add user&rdquo; to get started.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Inactive / soft-deleted */}
      {inactive.length > 0 && (
        <InactiveList
          users={inactive}
          seedIds={seedIds}
          onEdit={(u) => openEdit(u)}
          onRestore={(u) => {
            if (seedIds.has(u.id)) {
              restoreUser(u.id);
              setUserOverride(u.id, "active", undefined);
              toast.show(`${u.name} restored.`);
            } else {
              setUserOverride(u.id, "active", true);
              toast.show(`${u.name} re-activated.`);
            }
          }}
        />
      )}

      <RoleTypesPanel users={allUsers} />

      <ReleaseGrantsPanel users={allUsers} />

      <TeamLadderPanel />

      {/* ** FLAG FOR BEN: copy-only update below — the old text said team +
          role edits were localStorage-only ("Phase B replaces this"). They now
          persist to Supabase (team_users + roles tables) and sync across
          devices; localStorage is just the offline cache. Reword as you like. */}
      <div className="text-[10px] text-gray-400 leading-relaxed">
        Team and role edits are saved to the server (
        <code className="bg-gray-100 px-1 rounded text-[10px]">
          team_users
        </code>{" "}
        and{" "}
        <code className="bg-gray-100 px-1 rounded text-[10px]">
          roles
        </code>
        ) and sync across devices when signed in. The old localStorage keys
        remain as this browser&rsquo;s offline cache — deleting them in
        DevTools no longer wipes anything durable.
      </div>

      <EditPersonDrawer
        open={editor !== null}
        mode={editor}
        onClose={() => setEditor(null)}
      />
    </div>
  );
}

function MemberRow({
  user,
  isSeed,
  hasOverride,
  languagePrefs,
  onToggleCockpit,
  onTogglePins,
  onToggleActive,
  onEdit,
}: {
  user: User;
  isSeed: boolean;
  hasOverride: boolean;
  languagePrefs: UserLanguagesV2 | undefined;
  onToggleCockpit: (next: boolean) => void;
  onTogglePins: (next: boolean) => void;
  onToggleActive: (next: boolean) => void;
  onEdit: () => void;
}) {
  return (
    <tr
      className="group hover:bg-gray-50/50 text-[11px]"
      style={{ borderBottom: "1px solid var(--row-b,#f3f4f6)", height: 42 }}
    >
      <td className="px-3">
        <UserAvatar
          id={user.id}
          initials={user.initials}
          color={user.avatarColor}
          name={user.name}
          size="md"
        />
      </td>
      <td className="px-2">
        <div className="flex items-center gap-1.5">
          <div className="text-[12px] font-medium text-gray-800 truncate">
            {user.name}
          </div>
          {hasOverride && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
              title="Has an override (differs from seed)"
            />
          )}
          {!isSeed && (
            <span className="text-[8px] font-semibold uppercase tracking-wide px-1 py-0.5 rounded bg-blue-50 text-blue-700 shrink-0">
              new
            </span>
          )}
        </div>
        <div className="text-[10px] text-gray-400 truncate">
          {user.title}
          {/* Language tiers — self-chosen, read-only roster info
              (language-tiers decision 9). */}
          <span className="mx-1 text-gray-300">·</span>
          <LanguageBadges prefs={languagePrefs} />
        </div>
      </td>
      <td className="px-2">
        {(() => {
          const r = getRole(user.role);
          return <Pill t={r.tone}>{r.label}</Pill>;
        })()}
      </td>
      <td className="px-2">
        <div className="flex items-center gap-1 flex-wrap">
          {user.entityScope.map((e) => (
            <span
              key={e}
              className="text-[9px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded"
            >
              {ENTITY_LABELS[e] ?? e}
            </span>
          ))}
        </div>
      </td>
      <td className="px-2 text-center">
        <Toggle checked={user.canViewCockpit} onChange={onToggleCockpit} />
      </td>
      <td className="px-2 text-center">
        <Toggle checked={user.canUsePins} onChange={onTogglePins} />
      </td>
      <td className="px-2 text-center">
        <Toggle checked={user.active} onChange={onToggleActive} />
      </td>
      <td className="px-2 text-right">
        <button
          type="button"
          onClick={onEdit}
          className="opacity-0 group-hover:opacity-100 transition-opacity text-[10px] px-1.5 py-0.5 rounded border border-gray-200 text-gray-600 hover:bg-white"
        >
          Edit
        </button>
      </td>
    </tr>
  );
}

function InactiveList({
  users,
  seedIds,
  onEdit,
  onRestore,
}: {
  users: User[];
  seedIds: Set<string>;
  onEdit: (u: User) => void;
  onRestore: (u: User) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-semibold text-gray-600 hover:bg-gray-50"
      >
        <span>Inactive ({users.length})</span>
        <span className={`transition-transform ${open ? "" : "-rotate-90"}`}>
          ▾
        </span>
      </button>
      {open && (
        <ul className="divide-y divide-gray-100">
          {users.map((u) => (
            <li
              key={u.id}
              className="flex items-center gap-2.5 px-3 py-2 group"
            >
              <UserAvatar
                id={u.id}
                initials={u.initials}
                color={u.avatarColor}
                name={u.name}
                size="sm"
                className="opacity-60"
              />
              <div className="flex-1 min-w-0">
                <div className="text-[11.5px] font-medium text-gray-500 truncate">
                  {u.name}
                </div>
                <div className="text-[10px] text-gray-400 truncate">
                  {seedIds.has(u.id) ? "Seed · soft-deleted" : "Created · deactivated"} · {u.title}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onRestore(u)}
                className="text-[10.5px] px-2 py-0.5 rounded border border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
              >
                Restore
              </button>
              <button
                type="button"
                onClick={() => onEdit(u)}
                className="opacity-0 group-hover:opacity-100 transition-opacity text-[10.5px] px-2 py-0.5 rounded border border-gray-200 text-gray-600 hover:bg-gray-50"
              >
                Edit
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* Small binary toggle. Styled as a pill so on/off state is readable at
   a glance across the column without an explicit label. */
function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center justify-center w-12 h-5 rounded-full text-[9px] font-semibold uppercase tracking-wider transition-colors ${
        checked
          ? "bg-emerald-100 text-emerald-700 border border-emerald-200"
          : "bg-gray-100 text-gray-400 border border-gray-200 hover:bg-gray-200/70"
      }`}
      aria-pressed={checked}
    >
      {checked ? "On" : "Off"}
    </button>
  );
}
