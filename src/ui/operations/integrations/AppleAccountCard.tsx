"use client";

/* AppleAccountCard — the unified "one Apple account" card (Phase 2A).
 *
 * Collapses the two old Apple cards (Contacts + Calendar) into ONE card per
 * connected iCloud login, grouped by Apple ID, with a per-service on/off switch
 * (Contacts · Calendar · Mail). It is a PRESENTATION layer over the existing two
 * credential stores — no new table, no credential moved. Each service's own
 * stored credential stays authoritative; the card just shows them as one account
 * and drives the existing actions.
 *
 * SAFEGUARD (load-bearing): only the signed-in user's PERSONAL connections
 * (calendar ownerEntity == null) are folded into the personal account card.
 * SHARED entity calendars (BR/OJ/GD) render as their OWN separate rows below —
 * never under a personal login — because an entity calendar must carry its own
 * explicit credential, never a personal one. Brief: apple-unified-account-2026-06-18.md §Phase 2A.
 *
 * Split: `AppleAccountView` is a PURE, props-driven render (so it can be
 * screenshot-verified headless with constructed data); `AppleAccountCard` is the
 * live wrapper that reads the hooks, groups by Apple ID, and wires the actions.
 */

import { useEffect, useState } from "react";
import { defaultEntities } from "@/data/entity-config";
import { useToast } from "@/ui/Toast";
import { supabase } from "@/lib/supabase/client";
import { useAppleSync } from "@/lib/supabase/useAppleSync";
import { useAppleCalendarConnections } from "./useAppleCalendarConnections";
import {
  setAppleCalendarStatus,
  type AppleCalendarConnection,
} from "@/lib/supabase/appleCalendarRepo";
import { AppleCalendarLoginDrawer } from "./AppleCalendarLoginDrawer";

function entityName(code: string | null): string | null {
  if (!code) return null;
  const e = defaultEntities.find((x) => x.id.toLowerCase() === code.toLowerCase());
  return e?.name ?? code.toUpperCase();
}

function Switch({
  on,
  busy,
  disabled,
  onClick,
  title,
}: {
  on: boolean;
  busy?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={on}
      disabled={disabled || busy}
      onClick={onClick}
      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
        on ? "bg-emerald-500" : "bg-gray-300"
      } ${disabled ? "opacity-40 cursor-not-allowed" : busy ? "opacity-60" : "hover:opacity-90"}`}
    >
      <span
        className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-sm transition-transform ${
          on ? "translate-x-3.5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

function ServiceRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 px-3 py-2 border-t border-gray-100 first:border-t-0">
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-medium text-gray-900">{label}</div>
        {hint && <div className="text-[10.5px] text-gray-500 truncate mt-0.5">{hint}</div>}
      </div>
      <div className="flex items-center gap-2 shrink-0">{children}</div>
    </div>
  );
}

const miniBtn =
  "px-2 py-0.5 text-[11px] rounded border border-gray-200 bg-white hover:bg-gray-50 text-gray-700";

/* ── View model: one card per Apple account ───────────────────────────── */
export type AppleAccountVM = {
  appleId: string;
  /** The Contacts service on this account, or null if Contacts is on a
   *  different login (or not connected). */
  contacts: { paused: boolean; hint: string } | null;
  /** The user's PERSONAL calendar connections on this account. */
  cals: AppleCalendarConnection[];
};

export function AppleAccountView({
  loading,
  contactsError,
  accounts,
  entityCals,
  busy,
  onAddAccount,
  onOpenContacts,
  onToggleContacts,
  onToggleCalendar,
  onEditCalendar,
}: {
  loading: boolean;
  contactsError?: boolean;
  accounts: AppleAccountVM[];
  entityCals: AppleCalendarConnection[];
  busy: string | null;
  onAddAccount: () => void;
  onOpenContacts: () => void;
  onToggleContacts: (appleId: string) => void;
  onToggleCalendar: (c: AppleCalendarConnection) => void;
  onEditCalendar: (c: AppleCalendarConnection | null) => void;
}) {
  const hasAnyAccount = accounts.length > 0;
  return (
    <div className="border border-gray-200 rounded-lg bg-white">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 p-4 pb-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-gray-900">Apple account</div>
          <div className="text-[11px] text-gray-600 leading-relaxed mt-0.5">
            Connect Apple once, then switch each service on or off — Contacts, Calendar
            (and Mail soon) all run on the same login. No need to enter your password twice.
          </div>
        </div>
        <button
          type="button"
          onClick={onAddAccount}
          className="shrink-0 px-2.5 py-1 text-[11px] rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 font-medium"
        >
          + Add Apple account
        </button>
      </div>

      {/* Honest: a failed Contacts status read must NOT read as "not connected". */}
      {contactsError && (
        <div className="mx-4 mb-3 px-3 py-2 rounded border border-amber-200 bg-amber-50 text-[11px] text-amber-800 leading-relaxed">
          Couldn&apos;t check your Apple Contacts status just now — reopen Integrations to
          retry. (Your connection isn&apos;t lost; this is only the status read.)
        </div>
      )}

      {loading && !hasAnyAccount ? (
        <div className="px-4 pb-4 text-[11px] text-gray-400 italic">Loading…</div>
      ) : !hasAnyAccount ? (
        <div className="px-4 pb-4">
          <div className="px-3 py-4 rounded border border-dashed border-gray-200 bg-gray-50/40 text-[11.5px] text-gray-600 leading-relaxed">
            No Apple account connected yet. Click <strong>+ Add Apple account</strong> to
            connect your iCloud login once and turn on the services you want.
          </div>
        </div>
      ) : (
        <div className="px-4 pb-4 space-y-3">
          {accounts.map((acct) => {
            const anyOn =
              (acct.contacts && !acct.contacts.paused) ||
              acct.cals.some((c) => c.status === "connected");
            return (
              <div key={acct.appleId} className="border border-gray-200 rounded-md overflow-hidden">
                <div className="flex items-center gap-2 px-3 py-2 bg-gray-50/60">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      anyOn ? "bg-emerald-500" : "bg-gray-300"
                    }`}
                  />
                  <div className="text-[12px] font-semibold text-gray-900 truncate">{acct.appleId}</div>
                </div>

                {/* Contacts */}
                <ServiceRow
                  label="Contacts"
                  hint={acct.contacts ? acct.contacts.hint : "Not connected on this account"}
                >
                  {acct.contacts ? (
                    <>
                      <button type="button" className={miniBtn} onClick={onOpenContacts}>
                        Review imports
                      </button>
                      <Switch
                        on={!acct.contacts.paused}
                        busy={busy === "contacts"}
                        onClick={() => onToggleContacts(acct.appleId)}
                        title={acct.contacts.paused ? "Resume Contacts sync" : "Pause Contacts sync"}
                      />
                    </>
                  ) : (
                    <button type="button" className={miniBtn} onClick={onOpenContacts}>
                      Connect
                    </button>
                  )}
                </ServiceRow>

                {/* Calendar */}
                {acct.cals.length === 0 ? (
                  <ServiceRow label="Calendar" hint="Not connected on this account">
                    <button type="button" className={miniBtn} onClick={() => onEditCalendar(null)}>
                      Connect
                    </button>
                  </ServiceRow>
                ) : (
                  acct.cals.map((c) => {
                    const cal = c.calendars.find((x) => x.url === c.selectedCalendarUrl);
                    return (
                      <ServiceRow
                        key={c.id}
                        label="Calendar"
                        hint={
                          c.status === "error" && c.lastTestError
                            ? c.lastTestError
                            : c.status === "connected"
                              ? cal
                                ? `Syncing · ${cal.displayName}`
                                : "Connected"
                              : "Paused"
                        }
                      >
                        <button type="button" className={miniBtn} onClick={() => onEditCalendar(c)}>
                          Edit
                        </button>
                        <Switch
                          on={c.status === "connected"}
                          busy={busy === `cal:${c.id}`}
                          onClick={() => onToggleCalendar(c)}
                          title={c.status === "connected" ? "Pause Calendar sync" : "Reconnect Calendar"}
                        />
                      </ServiceRow>
                    );
                  })
                )}

                {/* Mail (coming soon) */}
                <ServiceRow label="Mail" hint="Coming soon">
                  <Switch on={false} disabled title="Mail isn't available yet" />
                </ServiceRow>
              </div>
            );
          })}
        </div>
      )}

      {/* Shared entity calendars — kept SEPARATE from any personal account (safeguard). */}
      {entityCals.length > 0 && (
        <div className="px-4 pb-4">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1.5">
            Shared entity calendars
          </div>
          <div className="text-[10.5px] text-gray-500 mb-2 leading-relaxed">
            These run on each entity&apos;s own Apple login — never a personal one.
          </div>
          <ul className="space-y-1.5">
            {entityCals.map((c) => {
              const cal = c.calendars.find((x) => x.url === c.selectedCalendarUrl);
              return (
                <li
                  key={c.id}
                  className="border border-gray-200 rounded px-3 py-2 flex items-center gap-3"
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      c.status === "connected"
                        ? "bg-emerald-500"
                        : c.status === "error"
                          ? "bg-red-500"
                          : "bg-gray-300"
                    }`}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-[12px] font-medium text-gray-900 truncate">{c.label}</div>
                    <div className="text-[10.5px] text-gray-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span className="px-1.5 py-[1px] rounded bg-gray-100 text-gray-700 font-medium">
                        {entityName(c.ownerEntity)}
                      </span>
                      {c.appleId && <span className="truncate">{c.appleId}</span>}
                      {cal && (
                        <>
                          <span className="text-gray-300">·</span>
                          <span>📆 {cal.displayName}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <button type="button" onClick={() => onEditCalendar(c)} className={miniBtn}>
                    Edit
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ── Live wrapper: hooks → group by Apple ID → drive the real actions ──── */
export function AppleAccountCard({ onOpenContacts }: { onOpenContacts?: () => void }) {
  const sync = useAppleSync();
  const { connections, reload, loading } = useAppleCalendarConnections();
  const toast = useToast();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<AppleCalendarConnection | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  /* The current operator's auth id. integration_connections is readable by
     EVERY operator (RLS using(true)), so "no entity" alone does NOT mean this
     user's personal calendar — another operator's personal row is also
     entity-less. Resolve who I am and only fold MY OWN personal calendars into
     the account card (entity calendars stay shared). */
  const [identity, setIdentity] = useState<{ id: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    void supabase()
      .auth.getUser()
      .then((res: { data: { user: { id: string } | null } }) => {
        if (alive) setIdentity({ id: res.data.user?.id ?? null });
      });
    return () => {
      alive = false;
    };
  }, []);
  const myUserId = identity?.id ?? null;
  const identityResolved = identity !== null;

  const ownsRow = (c: AppleCalendarConnection) =>
    myUserId != null &&
    ((c.ownershipUserId != null && c.ownershipUserId === myUserId) ||
      (c.ownershipUserId == null && c.createdBy === myUserId));

  const contactsLoading = sync.connectionState === "loading";
  const contactsErrored = sync.connectionState === "error";

  const contactsAppleId = sync.credential?.apple_id ?? null;
  const personalCals = connections.filter((c) => !c.ownerEntity && ownsRow(c));
  const entityCals = connections.filter((c) => !!c.ownerEntity);

  const accountIds = Array.from(
    new Set(
      [...(contactsAppleId ? [contactsAppleId] : []), ...personalCals.map((c) => c.appleId ?? "")]
        .filter(Boolean)
        .map((id) => id.toLowerCase()),
    ),
  );

  const accounts: AppleAccountVM[] = accountIds.map((acct) => {
    const isContacts = contactsAppleId?.toLowerCase() === acct;
    const cals = personalCals.filter((c) => (c.appleId ?? "").toLowerCase() === acct);
    return {
      appleId: isContacts ? contactsAppleId! : cals[0]?.appleId ?? acct,
      contacts:
        isContacts && sync.credential
          ? {
              paused: sync.credential.paused,
              hint: sync.credential.paused
                ? "Paused"
                : sync.credential.last_sync_status === "success"
                  ? "Syncing · last import OK"
                  : "Connected",
            }
          : null,
      cals,
    };
  });

  /* A personal calendar saved before its Apple ID was captured matches no
     account bucket — show it as its own card (titled by its nickname) so it's
     never silently dropped; the operator can open it to finish the login. */
  const matchedCalIds = new Set(accounts.flatMap((a) => a.cals.map((c) => c.id)));
  for (const c of personalCals) {
    if (!matchedCalIds.has(c.id)) {
      accounts.push({ appleId: c.label || "Apple calendar", contacts: null, cals: [c] });
    }
  }

  const openCalendarDrawer = (conn: AppleCalendarConnection | null) => {
    setEditing(conn);
    setDrawerOpen(true);
  };

  const toggleContacts = async () => {
    if (!sync.credential) {
      onOpenContacts?.();
      return;
    }
    setBusy("contacts");
    try {
      const res = await sync.actions.setPaused(!sync.credential.paused);
      if (!res.ok) toast.show(res.error ?? "Couldn't change Contacts sync", "error");
    } finally {
      setBusy(null);
    }
  };

  const toggleCalendar = async (c: AppleCalendarConnection) => {
    setBusy(`cal:${c.id}`);
    try {
      if (c.status === "connected") {
        await setAppleCalendarStatus(c.id, "disconnected");
        toast.show("Calendar sync paused", "success");
      } else {
        const r = await fetch("/api/integration-connections/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: c.id }),
        });
        const j = (await r.json().catch(() => ({}))) as {
          status?: string;
          reason?: string;
          persistError?: string;
        };
        /* The test route can return 200 with persistError when CalDAV login
           passed but the status write failed — don't claim "reconnected" then. */
        if (r.ok && j.status === "connected" && !j.persistError)
          toast.show("Calendar reconnected", "success");
        else
          toast.show(
            j.persistError ?? j.reason ?? "Couldn't reconnect — open it to re-check the login",
            "error",
          );
      }
      reload();
    } catch (e) {
      toast.show(`Failed: ${e instanceof Error ? e.message : "error"}`, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <AppleAccountView
        loading={loading || contactsLoading || !identityResolved}
        contactsError={contactsErrored}
        accounts={accounts}
        entityCals={entityCals}
        busy={busy}
        onAddAccount={() => openCalendarDrawer(null)}
        onOpenContacts={() => onOpenContacts?.()}
        onToggleContacts={toggleContacts}
        onToggleCalendar={toggleCalendar}
        onEditCalendar={openCalendarDrawer}
      />
      <AppleCalendarLoginDrawer
        open={drawerOpen}
        connection={editing}
        onClose={() => {
          setDrawerOpen(false);
          reload();
        }}
      />
    </>
  );
}
