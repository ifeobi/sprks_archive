"use client";

/* Data & reset tab — danger zone.
 *
 * Functional CRUD where it can be (clearing localStorage stores is
 * just a localStorage.removeItem + a custom event dispatch). Imports
 * the actual store keys from each module so resets propagate cleanly
 * via the same event bus that drives reactive hooks.
 *
 * Per the section build standard — this one is partly real because
 * the underlying actions ARE in scope today (no Ife dependency).
 *
 * Spec: src/docs/briefs/settings-architecture-rebrainstorm.md §20.
 */

import { useState } from "react";
import { useToast } from "@/ui/Toast";
import { addAuditEntry } from "@/data/audit-log";
import { getCurrentActorInfo } from "@/data/users";

type ResetTarget = {
  id: string;
  label: string;
  description: string;
  /** localStorage keys to remove. */
  keys: string[];
  /** Event names to dispatch after clearing so reactive consumers reload. */
  events: string[];
  severity: "low" | "medium" | "high";
};

const TARGETS: ResetTarget[] = [
  {
    id: "users",
    label: "Reset Team (users)",
    description:
      "Clear all user edits, additions, and soft-deletes. Reverts to the seed — just the owner (Ben). Real team members are added back via Team, not re-seeded as mock data.",
    keys: ["sprks.user-overrides.v1"],
    events: ["sprks-users-changed"],
    severity: "medium",
  },
  {
    id: "personas",
    label: "Reset Personas",
    description:
      "Clear all persona dossier edits. Reverts to the seed dossiers (owner drafted; the rest as stubs).",
    keys: ["sprks-persona-overrides"],
    events: ["sprks-personas-changed"],
    severity: "medium",
  },
  {
    id: "stations",
    label: "Reset Stations",
    description:
      "Clear all station overrides + additions. Reverts the cross-entity fleet view to its seed (28 RFID stations across BR / OJ / GD).",
    keys: ["sprks-station-overrides"],
    events: ["sprks-stations-changed"],
    severity: "medium",
  },
  {
    id: "roles",
    label: "Reset Roles",
    description:
      "Clear all role edits + custom roles. Reverts to the 6 seed roles (Owner / Sales / Atelier / Designer / Support / Accounting) with their default permission templates.",
    keys: ["sprks.role-defs.v1"],
    events: ["sprks-role-defs-changed"],
    severity: "medium",
  },
  {
    id: "entities",
    label: "Reset Entities",
    description:
      "Clear all entity edits + additions. Reverts to the seed list (BR / OJ / GD / AA / AJ / GD-Paris).",
    keys: ["sprks-entity-overrides"],
    events: ["sprks-entities-changed"],
    severity: "medium",
  },
  {
    id: "audit-log",
    label: "Clear audit log",
    description:
      "Wipe the system-wide event history. Useful after testing flows that produced noise. Future events still log.",
    keys: ["sprks-audit-log"],
    events: ["sprks-audit-log-changed"],
    severity: "low",
  },
  {
    id: "all-operations",
    label: "Reset ALL Operations data",
    description:
      "Clear users + personas + stations + roles + entities + audit log in one shot. Use when you want a clean slate for Operations without nuking the whole app.",
    keys: [
      "sprks.user-overrides.v1",
      "sprks-persona-overrides",
      "sprks-station-overrides",
      "sprks.role-defs.v1",
      "sprks-entity-overrides",
      "sprks-audit-log",
    ],
    events: [
      "sprks-users-changed",
      "sprks-personas-changed",
      "sprks-stations-changed",
      "sprks-role-defs-changed",
      "sprks-entities-changed",
      "sprks-audit-log-changed",
    ],
    severity: "high",
  },
  {
    id: "all-storage",
    label: "Nuke EVERYTHING (full localStorage clear)",
    description:
      "Clear EVERY SPRKS-related localStorage key. Includes UI preferences (dark mode, sidebar collapse, starred items, settings), all overrides, all created records. Use when something is genuinely broken and you want a true fresh start. Page reloads after.",
    keys: [], // special — wipes everything sprks*
    events: [],
    severity: "high",
  },
];

export function DataResetTab() {
  const toast = useToast();
  const [confirming, setConfirming] = useState<string | null>(null);

  function performReset(target: ResetTarget) {
    if (target.id === "all-storage") {
      /* Wipe every key with sprks prefix, then full reload. */
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && (k.startsWith("sprks") || k.startsWith("sf-"))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => window.localStorage.removeItem(k));
      toast.show(`Cleared ${keysToRemove.length} keys. Reloading…`);
      setTimeout(() => window.location.reload(), 800);
      return;
    }

    /* Audit the reset BEFORE clearing — except when the reset itself is
       the audit log (otherwise the entry would appear then disappear).
       For a "reset all operations" the entry is written first then the
       audit-log key is among those cleared, so the entry is purged
       intentionally as part of the slate-cleaner. That's fine. */
    const isAuditLogOnly =
      target.keys.length === 1 && target.keys[0] === "sprks-audit-log";
    if (!isAuditLogOnly) {
      addAuditEntry({
        action: "Data reset",
        target: target.label,
        category: "data",
        ...getCurrentActorInfo(),
      });
    }

    target.keys.forEach((k) => window.localStorage.removeItem(k));
    target.events.forEach((evt) => window.dispatchEvent(new Event(evt)));
    toast.show(`${target.label}: cleared.`);
    setConfirming(null);
  }

  return (
    <div className="px-6 py-6 max-w-3xl">
      <div className="text-[12px] text-gray-500 leading-relaxed mb-5">
        Reset SPRKS data back to seed defaults. Each reset is{" "}
        <span className="font-medium text-gray-700">irreversible</span>{" "}
        — your edits are gone. These actions only clear local browser
        storage (no server state today). Click once to confirm, click
        Confirm to execute.
      </div>

      <div className="space-y-2.5">
        {TARGETS.map((t) => {
          const isConfirming = confirming === t.id;
          const danger = t.severity === "high";
          return (
            <div
              key={t.id}
              className={
                "border rounded-lg p-4 " +
                (danger ? "border-red-200 bg-red-50/30" : "border-gray-200 bg-white")
              }
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div
                    className={
                      "text-[13px] font-semibold mb-1 " +
                      (danger ? "text-red-700" : "text-gray-900")
                    }
                  >
                    {t.label}
                  </div>
                  <div className="text-[11px] text-gray-600 leading-relaxed">
                    {t.description}
                  </div>
                </div>
                <div className="shrink-0">
                  {isConfirming ? (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => performReset(t)}
                        className="px-3 py-1.5 text-[11px] font-medium text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors"
                      >
                        Confirm reset
                      </button>
                      <button
                        onClick={() => setConfirming(null)}
                        className="px-2 py-1.5 text-[11px] text-gray-500 hover:text-gray-800"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirming(t.id)}
                      className={
                        "px-3 py-1.5 text-[11px] font-medium rounded-md transition-colors border " +
                        (danger
                          ? "text-red-700 bg-white border-red-300 hover:bg-red-50"
                          : "text-gray-700 bg-white border-gray-300 hover:bg-gray-50")
                      }
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-6 text-[10px] text-gray-400 leading-relaxed">
        Backend reset (server state, real database wipes) wires up when
        the API ships. Today these only touch your local browser&apos;s
        localStorage.
      </div>
    </div>
  );
}
