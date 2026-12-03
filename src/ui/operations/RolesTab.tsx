"use client";

/* Roles tab — promotes the existing RoleTypesPanel out of Desk → Team
 * settings into a top-level Operations admin surface.
 *
 * The same panel still renders inside Desk → Team settings; both read /
 * write the same store (`src/data/roles.ts`), so edits propagate across
 * surfaces without coordination.
 *
 * See src/docs/briefs/operations-roles-external-users.md.
 */

import { RoleTypesPanel } from "@/ui/settings/RoleTypesPanel";
import { useAllUsers } from "@/data/usersHooks";

export function RolesTab() {
  /* RoleTypesPanel needs the user list to display per-role assignment
   * counts and to block deletes while users still point at a role. */
  const users = useAllUsers();

  return (
    <div className="px-6 py-6 max-w-[900px]">
      <div className="text-[12px] text-gray-500 leading-relaxed mb-4">
        Role types are the labels you can assign to a team member —
        Owner, Sales, Atelier, Support, Accounting. Add a new role,
        rename one, change its pill colour, or soft-delete a role
        you no longer use. Owner is protected and can't be deleted.
      </div>
      <RoleTypesPanel users={users} />
      <div className="mt-4 text-[11px] text-gray-400 leading-relaxed">
        <span className="font-medium text-gray-500">Heads-up:</span> roles are
        also editable from{" "}
        <span className="font-medium text-gray-500">
          Desk → Sales overview settings → Team
        </span>{" "}
        — both surfaces read and write the same store, so a change on one shows up
        on the other immediately.
      </div>
    </div>
  );
}
