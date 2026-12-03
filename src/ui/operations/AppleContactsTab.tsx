"use client";

/* AppleContactsTab — Settings → Systems → Apple Contacts.

   This tab routes between connection states; the connected-state surface
   itself lives in AppleSyncStatusPanel (extracted so the panel restructure
   doesn't collide with the ConnectForm here). The honest state comes from
   useAppleSync().connectionState, which disambiguates the cases an
   RLS-scoped read can't tell apart:
     • loading           — still resolving
     • connected         — render <AppleSyncStatusPanel> + the review pile
     • error             — honest error/retry card (NOT a blank Connect form)
     • hidden_other_login— connected under a DIFFERENT SPRKS login: say so,
                           with an opt-in to connect a separate account here
     • not_connected     — the Connect form (Apple ID + app-specific password)

   Briefs: apple-contacts-sync-status-panel-2026-06-15.md (this panel),
   apple-contacts-sync-two-way.md §6.4 (Settings location). */

import { useState } from "react";
import { useAppleSync } from "@/lib/supabase/useAppleSync";
import { useToast } from "@/ui/Toast";
import { AppleImportReview } from "@/ui/operations/AppleImportReview";
import { AppleSyncStatusPanel } from "@/ui/operations/AppleSyncStatusPanel";
import { formatAppPassword, normalizeAppPassword, appPasswordStatus } from "@/lib/apple/appPassword";

function ConnectForm({
  onConnect,
}: {
  onConnect: (appleId: string, password: string) => Promise<void>;
}) {
  const [appleId, setAppleId] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);

  const pwStatus = appPasswordStatus(password);

  return (
    <div className="max-w-[640px]">
      <div className="text-[13px] font-medium text-gray-900 mb-2">Connect iCloud Contacts</div>
      <div className="text-[12px] text-gray-600 mb-4 leading-relaxed">
        SPRKS pulls your iCloud addressbook via CardDAV. You need an{" "}
        <span className="font-medium">app-specific password</span> — generate one at{" "}
        <span className="font-mono text-[11px] bg-gray-50 px-1 py-0.5 rounded">appleid.apple.com</span>{" "}
        → Sign-In and Security → App-Specific Passwords. Your regular Apple password
        will not work (2FA blocks it). The password is encrypted at rest in our database
        and only the server-side import + push routes can read it.
      </div>
      <div className="space-y-3">
        <label className="block">
          <span className="text-[11px] font-medium text-gray-700 uppercase tracking-wider">Apple ID</span>
          <input
            type="email"
            value={appleId}
            onChange={(e) => setAppleId(e.target.value)}
            placeholder="redacted@example.invalid"
            disabled={busy}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md text-[13px] bg-white focus:outline-none focus:border-blue-400"
          />
        </label>
        <label className="block">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-gray-700 uppercase tracking-wider">
              App-specific password
            </span>
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              className="text-[11px] text-gray-500 hover:text-gray-700"
            >
              {showPw ? "Hide" : "Show"}
            </button>
          </div>
          <input
            type={showPw ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(formatAppPassword(e.target.value))}
            placeholder="xxxx-xxxx-xxxx-xxxx"
            disabled={busy}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md text-[13px] font-mono bg-white focus:outline-none focus:border-blue-400"
          />
          {pwStatus.ok ? (
            <div className="mt-1 flex items-center gap-1 text-[11px] text-emerald-600">
              <span aria-hidden="true">✓</span>
              <span>Looks right — 16 letters</span>
            </div>
          ) : (
            <div className="mt-1 text-[11px] text-gray-500">{pwStatus.message}</div>
          )}
          <div className="mt-1 text-[11px] text-gray-500">
            Tip: copy the code from Apple and paste it — don&apos;t type it (l, I and 1 look identical).
          </div>
        </label>
        <div className="pt-2">
          <button
            type="button"
            disabled={busy || !appleId.trim() || !pwStatus.ok}
            onClick={async () => {
              setBusy(true);
              try {
                await onConnect(appleId.trim(), normalizeAppPassword(password));
                setPassword("");
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-2 rounded-md bg-gray-900 text-white text-[12px] font-medium hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busy ? "Connecting…" : "Connect"}
          </button>
        </div>
      </div>
      <div className="mt-6 text-[11px] text-gray-500 leading-relaxed">
        <span className="font-medium text-gray-600">What gets synced:</span>{" "}
        contact names, phones, emails, addresses, and the structured TYPE field. Tags,
        KYC documents, financial events, reliability scores, and AI notes stay in SPRKS
        and never reach Apple. See the brief in Knowledge Base for the full ownership
        table.
      </div>
    </div>
  );
}

export function AppleContactsTab({
  onOpenIntegrations,
}: {
  onOpenIntegrations?: () => void;
}) {
  const sync = useAppleSync();
  const toast = useToast();
  const [connectAnyway, setConnectAnyway] = useState(false);

  const connect = (
    <ConnectForm
      onConnect={async (appleId, password) => {
        const result = await sync.actions.connect(appleId, password);
        if (result.ok) {
          toast.show(
            `Connected ${appleId}. Run "Import now" to pull your addressbook.`,
            "success",
          );
        } else if (result.error === "auth_failed") {
          toast.show(
            "Apple rejected the sign-in. Check the Apple ID is exactly right, then paste a FRESH app-specific password (copy it, don't type — l, I and 1 look alike).",
            "warn",
          );
        } else {
          toast.show(
            `Connect failed — ${result.error ?? "unknown"} ${result.detail ?? ""}`.trim(),
            "warn",
          );
        }
      }}
    />
  );

  if (sync.loading || (!sync.credential && sync.connectionState === "loading")) {
    return (
      <div className="p-6 text-[12px] text-gray-500">Loading Apple sync status…</div>
    );
  }

  const cred = sync.credential;

  /* Connected → the full status panel (live progress + manifest + history +
     calendar) with the review pile below it. */
  if (cred) {
    const pendingCount = sync.pendingImports.length;
    return (
      <div className="p-6 space-y-6">
        <AppleSyncStatusPanel sync={sync} onOpenIntegrations={onOpenIntegrations} />
        {pendingCount > 0 && (
          <div className="max-w-[720px]">
            <div className="text-[13px] font-medium text-gray-900 mb-2">
              Review pile — {pendingCount} contact{pendingCount === 1 ? "" : "s"} waiting
            </div>
            <AppleImportReview />
          </div>
        )}
      </div>
    );
  }

  /* Read error → honest error/retry card, NOT a misleading Connect form (AC-1). */
  if (sync.connectionState === "error") {
    return (
      <div className="p-6 max-w-[640px]">
        <div className="border border-amber-200 bg-amber-50 rounded-md p-4">
          <div className="text-[13px] font-medium text-amber-900 mb-1">
            Couldn&apos;t load your Apple sync status
          </div>
          <div className="text-[12px] text-amber-800 leading-relaxed mb-3">
            This is usually a temporary connection issue — your data is safe. Retry, or
            check back in a moment.
          </div>
          <button
            type="button"
            onClick={() => sync.refresh()}
            className="px-3 py-1.5 rounded-md border border-amber-300 bg-white text-amber-800 text-[12px] font-medium hover:bg-amber-100"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  /* Connected under a DIFFERENT SPRKS login → say so instead of a blank
     Connect form (AC-2). Ben can still connect a separate account here. */
  if (sync.connectionState === "hidden_other_login") {
    return (
      <div className="p-6 max-w-[640px]">
        <div className="border border-blue-200 bg-blue-50 rounded-md p-4 mb-4">
          <div className="text-[13px] font-medium text-blue-900 mb-1">
            Connected under a different login
          </div>
          <div className="text-[12px] text-blue-800 leading-relaxed">
            An iCloud connection already exists under a different SPRKS login. Switch to
            that account to manage it, accept contacts, or run an import. You can also
            connect a separate Apple account under this login below.
          </div>
        </div>
        {connectAnyway ? (
          connect
        ) : (
          <button
            type="button"
            onClick={() => setConnectAnyway(true)}
            className="px-3 py-1.5 rounded-md border border-gray-200 text-gray-700 text-[12px] font-medium hover:bg-gray-50"
          >
            Connect a different Apple account here
          </button>
        )}
      </div>
    );
  }

  /* not_connected → the Connect form (owned by the password-field session). */
  return <div className="p-6">{connect}</div>;
}
