"use client";

/* AppleCalendarLoginDrawer — add or edit an iCloud CalDAV connection.
 * Per briefs/appointments-workflow-anchored.md §4.9.
 *
 * Fields:
 *   - Nickname            (label on the row, e.g. "Ben — BR/OJ office")
 *   - Apple ID            (iCloud email, e.g. redacted@example.invalid)
 *   - App-specific password — Apple won't accept the regular password
 *                            over CalDAV when 2FA is on (and 2FA is
 *                            effectively required today). Operator
 *                            generates one at appleid.apple.com.
 *   - Owner entity        (BR / OJ / GD — which entity this calendar
 *                          binds to; drives default OUT-push target.
 *                          Optional for personal accounts.)
 *   - Selected calendar   (after Test, one iCloud account can have many
 *                          calendars; operator picks the one to sync.)
 *
 * Actions:
 *   - Test connection     POSTs to /api/integration-connections/test;
 *                         must pass before Save is enabled. Returns the
 *                         discovered calendar list which we cache + show.
 *   - Save                Persists via upsertAppleCalendarConnection.
 *   - Disconnect (edit)   Deletes the row.
 *
 * Pattern mirrors RapnetLoginDrawer. */

import { useEffect, useMemo, useState } from "react";
import { confirmDialog } from "@/ui/confirm";
import { defaultEntities } from "@/data/entity-config";
import {
  newAppleCalendarConnectionId,
  upsertAppleCalendarConnection,
  deleteAppleCalendarConnection,
  checkAppleReuseAvailability,
  reuseTestAppleLogin,
  reuseSaveAppleLogin,
  type AppleCalendarConnection,
  type AppleCalendar,
} from "@/lib/supabase/appleCalendarRepo";
import { useToast } from "@/ui/Toast";

const inputCls =
  "w-full px-2 py-1.5 text-[12px] border border-gray-200 rounded bg-white focus:outline-none focus:ring-1 focus:ring-gray-400 text-gray-900";

type Props = {
  open: boolean;
  connection: AppleCalendarConnection | null; /* null = add mode */
  onClose: () => void;
};

type DraftState = {
  label: string;
  ownerEntity: string;
  appleId: string;
  appPassword: string;
  /** Replace stored password? Default true in add mode, false in edit
   *  mode so we never silently blank out a working password. */
  updatePassword: boolean;
  /** Discovered calendars from the most-recent Test (cached on the row
   *  so an edit shows the picker even without re-testing). */
  calendars: AppleCalendar[];
  selectedCalendarUrl: string;
};

function emptyDraft(): DraftState {
  return {
    label: "",
    ownerEntity: "",
    appleId: "",
    appPassword: "",
    updatePassword: true,
    calendars: [],
    selectedCalendarUrl: "",
  };
}

function draftFromConnection(c: AppleCalendarConnection): DraftState {
  return {
    label: c.label,
    ownerEntity: c.ownerEntity ?? "",
    appleId: c.appleId ?? "",
    appPassword: "",
    updatePassword: false,
    calendars: c.calendars,
    selectedCalendarUrl: c.selectedCalendarUrl ?? "",
  };
}

export function AppleCalendarLoginDrawer({ open, connection, onClose }: Props) {
  const toast = useToast();
  const isEdit = !!connection;
  const [draft, setDraft] = useState<DraftState>(() =>
    connection ? draftFromConnection(connection) : emptyDraft(),
  );
  const [testStatus, setTestStatus] = useState<
    "idle" | "testing" | "ok" | "error"
  >(connection?.lastTestStatus === "ok" ? "ok"
    : connection?.lastTestStatus === "error" ? "error"
    : "idle");
  const [testError, setTestError] = useState<string | undefined>(
    connection?.lastTestError,
  );
  const [saving, setSaving] = useState(false);

  /* One STABLE connection id for the whole drawer session. The earlier code
     minted a fresh id in BOTH runTest and handleSave, so an add-mode connect
     wrote the tested row under one id and the saved row under another —
     leaving an orphan "connected" row behind. A single workingId fixes that,
     and the reuse-login flow depends on it (the server writes the personal row
     under this exact id). */
  const [workingId, setWorkingId] = useState<string>(
    () => connection?.id ?? newAppleCalendarConnectionId(),
  );

  /* Phase 1 reuse: is there a saved Apple Contacts login we can reuse for the
     signed-in user's OWN personal calendar? usedSavedLogin flips true once the
     operator takes that shortcut — at which point the connection is locked to
     personal (an entity calendar must carry its own explicit credential). */
  const [savedLogin, setSavedLogin] = useState<{
    available: boolean;
    appleId?: string;
  }>({ available: false });
  const [usedSavedLogin, setUsedSavedLogin] = useState(false);
  const [reuseBusy, setReuseBusy] = useState(false);

  /* Reset on open with a different connection. */
  useEffect(() => {
    if (!open) return;
    setWorkingId(connection?.id ?? newAppleCalendarConnectionId());
    setUsedSavedLogin(false);
    if (connection) {
      setDraft(draftFromConnection(connection));
      setTestStatus(connection.lastTestStatus === "ok" ? "ok"
        : connection.lastTestStatus === "error" ? "error"
        : "idle");
      setTestError(connection.lastTestError);
    } else {
      setDraft(emptyDraft());
      setTestStatus("idle");
      setTestError(undefined);
    }
  }, [open, connection]);

  /* Probe reuse availability when the drawer opens. Cheap, fails soft to
     unavailable, so a backend hiccup just hides the shortcut. */
  useEffect(() => {
    if (!open) {
      setSavedLogin({ available: false });
      return;
    }
    let alive = true;
    void checkAppleReuseAvailability().then((r) => {
      if (alive) setSavedLogin(r);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  const entityOptions = useMemo(
    () =>
      defaultEntities
        .filter((e) => !e.isArchived)
        .map((e) => ({ id: e.id, code: e.code, name: e.name })),
    [],
  );

  /* Save is gated until Test passes OR (in edit mode) the operator
     leaves both credentials + the picker untouched (label/entity edit
     only). New-mode requires a successful test. */
  const credentialsTouched =
    draft.appPassword.length > 0 ||
    (!isEdit && draft.appleId.length > 0) ||
    (isEdit && connection && draft.appleId !== (connection.appleId ?? ""));
  const canSave =
    draft.label.trim().length > 0 &&
    draft.appleId.trim().length > 0 &&
    (!credentialsTouched || testStatus === "ok") &&
    (draft.calendars.length === 0 || draft.selectedCalendarUrl.length > 0) &&
    /* A reused login MUST resolve to a chosen calendar — the reuse-save route
       rejects an empty selection, so don't let Save look enabled when a reuse
       found zero calendars. */
    (!usedSavedLogin || draft.selectedCalendarUrl.length > 0);

  const runTest = async () => {
    if (!draft.appleId.trim() || (!isEdit && !draft.appPassword.trim())) {
      toast.show("Enter Apple ID + app-specific password first.");
      return;
    }
    setTestStatus("testing");
    setTestError(undefined);

    /* Tests only run server-side (CORS + private creds), so we persist
       the row first with status=disconnected so the test endpoint has
       something to read, then POST the test. */
    const id = workingId;
    try {
      await upsertAppleCalendarConnection({
        id,
        label: draft.label.trim() || `Apple Calendar (${draft.appleId})`,
        ownerEntity: draft.ownerEntity || null,
        appleId: draft.appleId.trim(),
        ...(draft.appPassword ? { appPassword: draft.appPassword } : {}),
      });
      const res = await fetch("/api/integration-connections/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        status?: "connected" | "error";
        reason?: string;
        calendars?: AppleCalendar[];
      };
      if (res.ok && json.status === "connected") {
        setTestStatus("ok");
        setTestError(undefined);
        if (json.calendars && json.calendars.length > 0) {
          setDraft((d) => ({
            ...d,
            calendars: json.calendars!,
            /* Auto-pick the first calendar if only one returned, else
               leave selection to the operator. */
            selectedCalendarUrl:
              json.calendars!.length === 1
                ? json.calendars![0].url
                : d.selectedCalendarUrl,
          }));
          toast.show(
            `Connected to iCloud · ${json.calendars.length} calendar${json.calendars.length === 1 ? "" : "s"} found`,
          );
        } else {
          toast.show("Connected to iCloud — no calendars found");
        }
      } else {
        setTestStatus("error");
        setTestError(json.reason ?? `HTTP ${res.status}`);
        toast.show(`Connection failed: ${json.reason ?? `HTTP ${res.status}`}`);
      }
    } catch (err) {
      setTestStatus("error");
      const msg = err instanceof Error ? err.message : "unknown error";
      setTestError(msg);
      toast.show(`Connection failed: ${msg}`);
    }
  };

  /* Reuse the saved Apple Contacts login for the user's OWN personal calendar
     — zero re-entry. The server runs the CalDAV test with the stored
     credential; the password never reaches the browser. On success the draft
     locks to personal and the calendar picker appears. */
  const runReuse = async () => {
    setReuseBusy(true);
    setTestError(undefined);
    try {
      const r = await reuseTestAppleLogin();
      if (r.status === "connected") {
        setUsedSavedLogin(true);
        setTestStatus("ok");
        setDraft((d) => ({
          ...d,
          ownerEntity: "", // reuse is personal-only
          appleId: r.appleId ?? d.appleId,
          appPassword: "",
          updatePassword: false,
          label: d.label.trim() || `Apple Calendar (${r.appleId ?? "personal"})`,
          calendars: r.calendars,
          selectedCalendarUrl:
            r.calendars.length === 1 ? r.calendars[0].url : d.selectedCalendarUrl,
        }));
        toast.show(
          r.calendars.length > 0
            ? `Connected with your saved Apple login · ${r.calendars.length} calendar${r.calendars.length === 1 ? "" : "s"} found`
            : "Connected with your saved Apple login — no calendars found",
        );
      } else {
        toast.show(r.reason ?? "Couldn't reuse your saved Apple login.");
      }
    } catch (err) {
      toast.show(`Reuse failed: ${err instanceof Error ? err.message : "unknown"}`);
    } finally {
      setReuseBusy(false);
    }
  };

  /* Switching a reused (personal) login onto an entity is NOT allowed — an
     entity calendar must carry its own explicit credential (the safeguard).
     Drop the reuse and require a manually-entered password. The workingId stays
     put: reuse is add-mode only (no row written until Save) and the server-side
     /save guard is what actually blocks a personal credential reaching an
     entity row, so there's no row to "protect" by re-minting an id. */
  const handleEntityChange = (value: string) => {
    if (value !== "" && usedSavedLogin) {
      setUsedSavedLogin(false);
      setTestStatus("idle");
      setTestError(undefined);
      setDraft((d) => ({
        ...d,
        ownerEntity: value,
        appleId: "",
        appPassword: "",
        updatePassword: true,
        calendars: [],
        selectedCalendarUrl: "",
      }));
      toast.show("Entity calendars need their own Apple login — enter the app-specific password.");
      return;
    }
    setDraft((d) => ({ ...d, ownerEntity: value }));
  };

  /* Abandon the reused login and fall back to entering a credential by hand. */
  const handleUseDifferentLogin = () => {
    setUsedSavedLogin(false);
    setTestStatus("idle");
    setTestError(undefined);
    setDraft((d) => ({
      ...d,
      appleId: "",
      appPassword: "",
      updatePassword: true,
      calendars: [],
      selectedCalendarUrl: "",
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      if (usedSavedLogin && draft.ownerEntity === "") {
        /* Reuse path: the server re-reads + re-encrypts the stored credential,
           re-confirms the picked calendar, and forces personal scope. The
           browser never carries the password. */
        await reuseSaveAppleLogin({
          id: workingId,
          label: draft.label.trim() || `Apple Calendar (${draft.appleId})`,
          selectedCalendarUrl: draft.selectedCalendarUrl,
        });
        toast.show(isEdit ? "Calendar connection updated" : "Calendar connection saved");
        onClose();
        return;
      }
      await upsertAppleCalendarConnection({
        id: workingId,
        label: draft.label.trim() || `Apple Calendar (${draft.appleId})`,
        ownerEntity: draft.ownerEntity || null,
        appleId: draft.appleId.trim(),
        ...(draft.appPassword ? { appPassword: draft.appPassword } : {}),
        calendars: draft.calendars,
        selectedCalendarUrl: draft.selectedCalendarUrl || undefined,
        status: testStatus === "ok" ? "connected" : connection?.status ?? "disconnected",
        lastTestedAt: testStatus === "ok" ? new Date().toISOString() : connection?.lastTestedAt ?? null,
        lastTestStatus: testStatus === "ok" ? "ok"
          : testStatus === "error" ? "error"
          : connection?.lastTestStatus,
        lastTestError: testStatus === "error" ? testError : undefined,
      });
      toast.show(isEdit ? "Calendar connection updated" : "Calendar connection saved");
      onClose();
    } catch (err) {
      toast.show(`Save failed: ${err instanceof Error ? err.message : "unknown"}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = () => {
    if (!connection) return;
    confirmDialog({
      title: "Disconnect this calendar?",
      body: "The stored credentials are removed. Your iCloud account is unchanged — no events are deleted on either side.",
      tone: "red",
      confirmLabel: "Disconnect",
      onConfirm: async () => {
        try {
          await deleteAppleCalendarConnection(connection.id);
          toast.show("Calendar disconnected");
          onClose();
        } catch (err) {
          toast.show(`Disconnect failed: ${err instanceof Error ? err.message : "unknown"}`);
        }
      },
    });
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex"
      onClick={onClose}
    >
      <div className="flex-1 bg-black/30 backdrop-blur-[1px]" />
      <div
        className="w-[420px] bg-white shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-gray-100 flex items-center gap-2">
          <div className="text-[13px] font-semibold text-gray-900">
            {isEdit ? "Apple Calendar — Edit" : "Connect Apple Calendar"}
          </div>
          <button
            onClick={onClose}
            className="ml-auto text-[11px] text-gray-400 hover:text-gray-600 px-1.5 py-0.5"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5">
          {/* Reuse saved Apple login — personal calendars only (safeguard:
              entity calendars must carry their own explicit credential). */}
          {usedSavedLogin ? (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-emerald-800">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Using your saved Apple login
              </div>
              <div className="text-[11px] text-emerald-700 mt-0.5 font-mono">
                {draft.appleId || savedLogin.appleId}
              </div>
              <div className="text-[10.5px] text-emerald-700/80 mt-1 leading-snug">
                Your personal iCloud calendar — no password to re-enter. Pick a calendar below.
              </div>
              <button
                type="button"
                onClick={handleUseDifferentLogin}
                className="mt-1.5 text-[11px] text-emerald-800 underline hover:no-underline"
              >
                Use a different login
              </button>
            </div>
          ) : (
            /* Reuse is offered only when ADDING a connection — editing an
               existing one keeps its own id + manual Replace flow, so reuse can
               never spawn a duplicate row or re-point an existing connection. */
            !isEdit &&
            savedLogin.available &&
            draft.ownerEntity === "" && (
              <div className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2.5">
                <button
                  type="button"
                  onClick={runReuse}
                  disabled={reuseBusy}
                  className="w-full px-3 py-1.5 rounded-md text-[12px] font-medium border border-gray-900 bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-50"
                >
                  {reuseBusy
                    ? "Connecting…"
                    : `Use my saved Apple login${savedLogin.appleId ? ` — ${savedLogin.appleId}` : ""}`}
                </button>
                <div className="text-[10.5px] text-gray-500 mt-1.5 leading-snug">
                  Connects your personal iCloud calendar with the login you already
                  saved for Contacts — no password to re-enter.
                </div>
                <div className="flex items-center gap-2 mt-2.5 mb-0.5">
                  <div className="flex-1 h-px bg-gray-200" />
                  <span className="text-[10px] text-gray-400 uppercase tracking-wider">
                    or connect a different login
                  </span>
                  <div className="flex-1 h-px bg-gray-200" />
                </div>
              </div>
            )
          )}

          {/* Label */}
          <div>
            <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
              Nickname
            </label>
            <input
              value={draft.label}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
              placeholder="e.g. Ben — BR/OJ office calendar"
              className={inputCls}
            />
          </div>

          {/* Apple ID + app-specific password — hidden when reusing the saved
              login (the server holds the credential; it never comes here). */}
          {!usedSavedLogin && (
            <>
          {/* Apple ID */}
          <div>
            <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
              Apple ID (iCloud email)
            </label>
            <input
              value={draft.appleId}
              onChange={(e) => setDraft({ ...draft, appleId: e.target.value })}
              placeholder="redacted@example.invalid"
              type="email"
              autoComplete="off"
              className={inputCls}
            />
          </div>

          {/* App-specific password */}
          <div>
            <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
              App-specific password
            </label>
            {isEdit && !draft.updatePassword ? (
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-gray-600 font-mono">••••-••••-••••-••••</span>
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, updatePassword: true })}
                  className="text-[11px] text-blue-700 hover:underline"
                >
                  Replace
                </button>
              </div>
            ) : (
              <input
                value={draft.appPassword}
                onChange={(e) => setDraft({ ...draft, appPassword: e.target.value })}
                placeholder="xxxx-xxxx-xxxx-xxxx"
                type="password"
                autoComplete="off"
                className={`${inputCls} font-mono`}
              />
            )}
            <div className="text-[10.5px] text-gray-500 mt-1 leading-snug">
              Apple won&apos;t accept your regular password over CalDAV.
              Generate one at{" "}
              <a
                href="https://appleid.apple.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-700 underline"
              >
                appleid.apple.com
              </a>
              {" "}→ Sign-In &amp; Security → App-Specific Passwords → Generate.
            </div>
          </div>
            </>
          )}

          {/* Owner entity (optional) */}
          <div>
            <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
              Bind to entity (optional)
            </label>
            <select
              value={draft.ownerEntity}
              onChange={(e) => handleEntityChange(e.target.value)}
              disabled={usedSavedLogin}
              className={`${inputCls} disabled:opacity-60 disabled:bg-gray-50 disabled:cursor-not-allowed`}
            >
              <option value="">No entity — personal calendar</option>
              {entityOptions.map((e) => (
                <option key={e.id} value={e.id.toLowerCase()}>
                  {e.name} ({e.code})
                </option>
              ))}
            </select>
            <div className="text-[10.5px] text-gray-500 mt-1 leading-snug">
              {usedSavedLogin
                ? "Reused logins are personal-only. To bind a calendar to an entity, use a different login and enter that entity's own app-specific password."
                : "Confirmed appointments for this entity push OUT to the selected calendar."}
            </div>
          </div>

          {/* Test connection — hidden when reusing (already connected server-side) */}
          {!usedSavedLogin && (
          <div className="border-t border-gray-100 pt-3">
            <button
              type="button"
              onClick={runTest}
              disabled={testStatus === "testing"}
              className="w-full px-3 py-1.5 rounded-md text-[12px] font-medium border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-50"
            >
              {testStatus === "testing" ? "Testing…" : "Test connection"}
            </button>
            {testStatus === "ok" && (
              <div className="mt-2 text-[11px] text-emerald-700 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Connected — {draft.calendars.length} calendar{draft.calendars.length === 1 ? "" : "s"} found.
              </div>
            )}
            {testStatus === "error" && testError && (
              <div className="mt-2 text-[11px] text-red-700 leading-snug">
                {testError}
              </div>
            )}
          </div>
          )}

          {/* Calendar picker (after test) */}
          {draft.calendars.length > 0 && (
            <div>
              <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                Sync this calendar
              </label>
              <select
                value={draft.selectedCalendarUrl}
                onChange={(e) => setDraft({ ...draft, selectedCalendarUrl: e.target.value })}
                className={inputCls}
              >
                <option value="">— Pick a calendar —</option>
                {draft.calendars.map((c) => (
                  <option key={c.url} value={c.url}>
                    {c.displayName}
                  </option>
                ))}
              </select>
              <div className="text-[10.5px] text-gray-500 mt-1">
                SPRKS will push confirmed appointments to this calendar and read personal events from it as read-only ghost blocks.
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-gray-100 flex items-center gap-2">
          <button
            onClick={handleSave}
            disabled={!canSave || saving}
            className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[12px] font-medium disabled:opacity-40"
          >
            {saving ? "Saving…" : isEdit ? "Save changes" : "Save connection"}
          </button>
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md text-[12px] text-gray-500 hover:bg-gray-100"
          >
            Cancel
          </button>
          {isEdit && (
            <button
              onClick={handleDisconnect}
              className="ml-auto px-3 py-1.5 rounded-md text-[12px] text-red-600 hover:bg-red-50 border border-red-200"
            >
              Disconnect
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
