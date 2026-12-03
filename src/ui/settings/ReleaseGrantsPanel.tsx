"use client";

/* ═══ Release grants — Settings → Team ═══════════════════════════════════
   Who may APPROVE outbound AI drafts, and who may BOOK confirmed payments.
   Server-authoritative: the toggles call the SECURITY DEFINER RPCs
   (grant_release / revoke_release), which re-check that the CALLER holds
   'manage-grants' and audit every change. This panel just reflects the live
   operator_release_grants table — the DB is the authority, not this UI.

   Ben (u-ben) is the only default grant. A non-manager's toggle returns a
   friendly "only a grants manager can change this" (fail-closed), so it's safe
   to render for anyone who reaches this admin surface. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import type { User } from "@/data/users";
import {
  fetchActiveGrants,
  grantRelease,
  revokeRelease,
  subscribeToGrants,
  grantStatusMessage,
  type ReleaseGrantKind,
} from "@/lib/supabase/teamGrantsRepo";
import { useToast } from "@/ui/Toast";

const KINDS: { kind: ReleaseGrantKind; label: string; hint: string }[] = [
  { kind: "approve-messages", label: "Approve messages", hint: "release AI-drafted outbound" },
  { kind: "book-payments", label: "Book payments", hint: "post a confirmed receipt to the ledger" },
];

export function ReleaseGrantsPanel({ users }: { users: User[] }) {
  const toast = useToast();
  const [active, setActive] = useState<Set<string>>(new Set()); // `${op}:${kind}`
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const grants = await fetchActiveGrants();
      setActive(new Set(grants.map((g) => `${g.operatorId}:${g.grantKind}`)));
    } catch {
      /* offline — keep whatever we have */
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void load();
    let t: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribeToGrants(() => {
      if (t) clearTimeout(t);
      t = setTimeout(() => void load(), 250);
    });
    return () => { if (t) clearTimeout(t); unsub(); };
  }, [load]);

  /* Only operators with a real id (u-…) can hold a grant. */
  const roster = useMemo(() => users.filter((u) => u.id.startsWith("u-")), [users]);

  const toggle = useCallback(
    async (operatorId: string, kind: ReleaseGrantKind, on: boolean) => {
      const key = `${operatorId}:${kind}`;
      setBusy(key);
      const res = on ? await grantRelease(operatorId, kind) : await revokeRelease(operatorId, kind);
      setBusy(null);
      if (res.status === "ok") {
        await load();
      } else {
        toast.show(grantStatusMessage(res.status), "error");
      }
    },
    [load, toast],
  );

  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
      <div className="flex items-start gap-3 px-3 py-2.5 border-b border-gray-100">
        <div className="flex-1">
          <div className="text-[12px] font-semibold text-gray-800">Release grants</div>
          <div className="text-[10.5px] text-gray-400 leading-relaxed">
            Who may approve outbound AI drafts, and who may book a confirmed payment. Changes are
            server-checked and audited — only a grants manager can flip them.
          </div>
        </div>
      </div>
      <table className="w-full" style={{ borderCollapse: "collapse" }}>
        <thead>
          <tr className="bg-gray-50 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
            <th className="px-3 py-2 border-b border-gray-100 text-left">Operator</th>
            {KINDS.map((k) => (
              <th key={k.kind} className="w-32 px-2 py-2 border-b border-gray-100 text-center" title={k.hint}>
                {k.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {roster.map((u) => (
            <tr key={u.id} className="text-[11px]" style={{ borderBottom: "1px solid var(--row-b,#f3f4f6)", height: 40 }}>
              <td className="px-3">
                <div className="flex items-center gap-2">
                  <UserAvatar id={u.id} initials={u.initials} color={u.avatarColor} name={u.name} size="sm" />
                  <span className="text-[12px] font-medium text-gray-800 truncate">{u.name}</span>
                </div>
              </td>
              {KINDS.map((k) => {
                const key = `${u.id}:${k.kind}`;
                const on = active.has(key);
                return (
                  <td key={k.kind} className="px-2 text-center">
                    <GrantToggle checked={on} busy={busy === key} disabled={!ready} onChange={(next) => void toggle(u.id, k.kind, next)} />
                  </td>
                );
              })}
            </tr>
          ))}
          {roster.length === 0 && (
            <tr><td colSpan={3} className="px-3 py-6 text-center text-[11px] italic text-gray-400">No operators.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function GrantToggle({ checked, busy, disabled, onChange }: { checked: boolean; busy: boolean; disabled: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      disabled={busy || disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center justify-center w-12 h-5 rounded-full text-[9px] font-semibold uppercase tracking-wider transition-colors disabled:opacity-50 ${
        checked
          ? "bg-emerald-100 text-emerald-700 border border-emerald-200"
          : "bg-gray-100 text-gray-400 border border-gray-200 hover:bg-gray-200/70"
      }`}
      aria-pressed={checked}
    >
      {busy ? "…" : checked ? "Yes" : "No"}
    </button>
  );
}
